import db from '../config/db.js';
import nodemailer from 'nodemailer';
import axios from 'axios';

// ==========================================
// API Keys & Config (To be filled later by User)
// ==========================================
const SMS_API_URL = process.env.SMS_API_URL || 'https://api.sms-provider.com/send';
const SMS_API_KEY = process.env.SMS_API_KEY || 'YOUR_SMS_API_KEY';

const WHATSAPP_API_URL = process.env.WHATSAPP_API_URL || 'https://api.whatsapp-provider.com/send';
const WHATSAPP_API_KEY = process.env.WHATSAPP_API_KEY || 'YOUR_WHATSAPP_API_KEY';
// ==========================================

// Helper to get system settings
const getSystemSettings = async () => {
    const [rows] = await db.query('SELECT setting_key, setting_value FROM settings');
    const settings = {};
    rows.forEach(r => {
        settings[r.setting_key] = r.setting_value;
    });
    return settings;
};

// Generic Notification Sender
export const sendNotification = async (type, to, content, subject = '') => {
    const settings = await getSystemSettings();
    
    if (type === 'email' && settings.email_notifications === 'enabled') {
        return sendEmailNotification(to, subject, content);
    }
    
    if (type === 'sms' && settings.sms_notifications === 'enabled') {
        return sendSmsNotification(to, content);
    }
    
    if (type === 'whatsapp' && settings.whatsapp_notifications === 'enabled') {
        return sendWhatsappNotification(to, content);
    }
    
    console.log(`[Notification Service] ${type} is disabled or invalid type.`);
    return false;
};

export const sendEmailDirect = async (email, subject, htmlContent) => {
    return sendEmailNotification(email, subject, htmlContent);
};

// 1. Email Notification Logic
const sendEmailNotification = async (email, subject, htmlContent) => {
    if (!email) return false;
    
    const smtpHost = process.env.SMTP_HOST || 'smtp.hostinger.com';
    const smtpUser = process.env.SMTP_USER || 'support@timetable-aksu.hackvitrasec.com';
    const smtpPass = process.env.SMTP_PASS || '$u770Rt@123';
    const primaryPort = parseInt(process.env.SMTP_PORT || '465', 10);
    const portsToTry = primaryPort === 587 ? [587, 465] : [primaryPort, 587];

    for (const smtpPort of portsToTry) {
        try {
            const transporter = nodemailer.createTransport({
                host: smtpHost,
                port: smtpPort,
                secure: smtpPort === 465,
                auth: { user: smtpUser, pass: smtpPass },
                tls: { rejectUnauthorized: false },
                connectionTimeout: 7000,
                greetingTimeout: 7000,
                socketTimeout: 9000
            });

            await transporter.sendMail({
                from: `"Timetable System" <${smtpUser}>`,
                to: email,
                subject: subject,
                html: htmlContent
            });

            console.log(`[Notification Service] Email sent successfully to ${email} (port ${smtpPort})`);
            return true;
        } catch (error) {
            console.error(`[Notification Service] Email failed to ${email} on port ${smtpPort}:`, error.message);
        }
    }
    return false;
};

// ==========================================
// Centralized SMS & WhatsApp Logger
// ==========================================
export const logSmsRecord = async ({
    recipient_phone,
    faculty_id = null,
    faculty_name = null,
    department_id = null,
    department_name = null,
    timetable_id = null,
    alert_date = null,
    message_type = 'PRE_CLASS_ALERT',
    channel = 'SMS',
    message_content = '',
    status = 'SENT',
    error_message = null,
    gateway_response = null
}) => {
    try {
        const query = `
            INSERT INTO sms_logs (
                recipient_phone, faculty_id, faculty_name, department_id, department_name,
                timetable_id, alert_date, message_type, channel, message_content, status,
                error_message, gateway_response
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `;
        const params = [
            recipient_phone || 'UNKNOWN',
            faculty_id,
            faculty_name,
            department_id,
            department_name,
            timetable_id,
            alert_date || new Date().toISOString().slice(0, 10),
            message_type,
            channel || 'SMS',
            message_content,
            status,
            error_message,
            typeof gateway_response === 'object' ? JSON.stringify(gateway_response) : gateway_response
        ];
        await db.query(query, params);
    } catch (logErr) {
        console.error('[SMS/WA Logger] Failed to insert log record:', logErr.message);
    }
};

// ==========================================
// 2. Renflair SMS Gateway Client & Dispatcher
// ==========================================
export const sendRenflairSms = async (mobile, messageText, meta = {}) => {
    // 0. Skip placeholder 'Class Teacher', 'Online' or dummy faculty entirely (do not dispatch, do not log error)
    const facultyNameLower = (meta.faculty_name || '').toLowerCase().trim();
    if (facultyNameLower.includes('class teacher') || facultyNameLower === 'online' || meta.faculty_id === 1096 || mobile === 'NONE') {
        console.log(`[Renflair SMS] Skipping dispatch and log: Placeholder System Faculty / NONE.`);
        return { success: false, status: 'SKIPPED', message: 'System placeholder ignored' };
    }

    const rawMobile = mobile ? String(mobile).trim() : '';
    const cleanPhone = rawMobile.replace(/\D/g, '').slice(-10);

    // Validate 10-digit mobile number
    if (!cleanPhone || cleanPhone.length !== 10 || !/^[6-9]\d{9}$/.test(cleanPhone)) {
        console.warn(`[Renflair SMS] Invalid mobile number: "${rawMobile}"`);
        await logSmsRecord({
            recipient_phone: rawMobile || 'NONE',
            faculty_id: meta.faculty_id,
            faculty_name: meta.faculty_name,
            department_id: meta.department_id,
            department_name: meta.department_name,
            timetable_id: meta.timetable_id,
            alert_date: meta.alert_date,
            message_type: meta.message_type || 'PRE_CLASS_ALERT',
            channel: 'SMS',
            message_content: messageText,
            status: 'INVALID_NUMBER',
            error_message: `Invalid 10-digit Indian mobile number: ${rawMobile || 'Empty'}`
        });
        return { success: false, status: 'INVALID_NUMBER', message: 'Invalid 10-digit mobile number' };
    }

    // Check system settings with granular feature-level toggles
    const settings = await getSystemSettings();
    const msgType = meta.message_type || 'PRE_CLASS_ALERT';

    // 1. Authentication / Login OTP: controlled by auth_sms_otp (independent of timetable alert settings)
    if (msgType === 'OTP') {
        const isAuthSmsEnabled = settings.auth_sms_otp !== undefined 
            ? settings.auth_sms_otp === 'enabled' 
            : (settings.sms_notifications === 'enabled');

        if (!isAuthSmsEnabled) {
            console.log(`[Renflair SMS] Authentication SMS OTP is disabled in Admin Settings. Blocking send to ${cleanPhone}.`);
            await logSmsRecord({
                recipient_phone: cleanPhone,
                faculty_id: meta.faculty_id,
                faculty_name: meta.faculty_name,
                department_id: meta.department_id,
                department_name: meta.department_name,
                timetable_id: meta.timetable_id,
                alert_date: meta.alert_date,
                message_type: 'OTP',
                channel: 'SMS',
                message_content: messageText,
                status: 'FAILED',
                error_message: 'Authentication SMS OTP is disabled in Admin Settings'
            });
            return { success: false, status: 'FAILED', message: 'Authentication SMS OTP is disabled in Admin Settings' };
        }
    }
    // 2. 10-Minute Pre-Class Alert or Substituted Class Alert: controlled by pre_class_sms_alerts
    else if (msgType === 'PRE_CLASS_ALERT' || msgType === 'SUBSTITUTION_ALERT') {
        const isPreClassEnabled = settings.pre_class_sms_alerts !== undefined 
            ? settings.pre_class_sms_alerts === 'enabled' 
            : (settings.sms_notifications === 'enabled');

        if (!isPreClassEnabled) {
            console.log(`[Renflair SMS] 10-Minute Pre-Class SMS alerts are disabled in Admin Settings. Blocking send to ${cleanPhone}.`);
            await logSmsRecord({
                recipient_phone: cleanPhone,
                faculty_id: meta.faculty_id,
                faculty_name: meta.faculty_name,
                department_id: meta.department_id,
                department_name: meta.department_name,
                timetable_id: meta.timetable_id,
                alert_date: meta.alert_date,
                message_type: msgType,
                channel: 'SMS',
                message_content: messageText,
                status: 'FAILED',
                error_message: '10-Minute Pre-Class SMS alerts are disabled in Admin Settings'
            });
            return { success: false, status: 'FAILED', message: '10-Minute Pre-Class SMS alerts are disabled in Admin Settings' };
        }
    }
    // 3. Daily Schedule SMS: controlled by daily_schedule_sms
    else if (msgType === 'DAILY_SCHEDULE') {
        const isDailyEnabled = settings.daily_schedule_sms !== undefined 
            ? settings.daily_schedule_sms === 'enabled' 
            : (settings.sms_notifications === 'enabled');

        if (!isDailyEnabled) {
            console.log(`[Renflair SMS] Daily Schedule SMS is disabled in Admin Settings. Blocking send to ${cleanPhone}.`);
            await logSmsRecord({
                recipient_phone: cleanPhone,
                faculty_id: meta.faculty_id,
                faculty_name: meta.faculty_name,
                department_id: meta.department_id,
                department_name: meta.department_name,
                timetable_id: meta.timetable_id,
                alert_date: meta.alert_date,
                message_type: 'DAILY_SCHEDULE',
                channel: 'SMS',
                message_content: messageText,
                status: 'FAILED',
                error_message: 'Daily Schedule SMS is disabled in Admin Settings'
            });
            return { success: false, status: 'FAILED', message: 'Daily Schedule SMS is disabled in Admin Settings' };
        }
    }
    // 4. Default / General SMS fallback: controlled by master sms_notifications
    else {
        if (settings.sms_notifications !== 'enabled') {
            console.log(`[Renflair SMS] SMS service is disabled in Admin Settings. Blocking send to ${cleanPhone}.`);
            await logSmsRecord({
                recipient_phone: cleanPhone,
                faculty_id: meta.faculty_id,
                faculty_name: meta.faculty_name,
                department_id: meta.department_id,
                department_name: meta.department_name,
                timetable_id: meta.timetable_id,
                alert_date: meta.alert_date,
                message_type: msgType,
                channel: 'SMS',
                message_content: messageText,
                status: 'FAILED',
                error_message: 'SMS notifications disabled in Admin Settings'
            });
            return { success: false, status: 'FAILED', message: 'SMS notifications disabled in Admin Settings' };
        }
    }

    // Dispatch via Renflair GET API
    const apiKey = process.env.RENFLAIR_API_KEY || 'b4f1e2a715373021061c412851881cf4';
    const renflairUrl = `https://sms.renflair.in/V1.php?API=${encodeURIComponent(apiKey)}&PHONE=${encodeURIComponent(cleanPhone)}&OTP=${encodeURIComponent(messageText)}&TEXT=${encodeURIComponent(messageText)}&MSG=${encodeURIComponent(messageText)}`;

    try {
        console.log(`[Renflair SMS] Dispatching to ${cleanPhone}...`);
        const response = await axios.get(renflairUrl, { timeout: 10000 });
        console.log(`[Renflair SMS] Gateway response for ${cleanPhone}:`, response.data);

        const isOk = response.data?.status !== 'FAILED' && response.data?.status !== 'FAILURE';
        const finalStatus = isOk ? 'DELIVERED' : 'FAILED';
        const errorMsg = isOk ? null : (response.data?.message || 'SMS delivery failed');

        await logSmsRecord({
            recipient_phone: cleanPhone,
            faculty_id: meta.faculty_id,
            faculty_name: meta.faculty_name,
            department_id: meta.department_id,
            department_name: meta.department_name,
            timetable_id: meta.timetable_id,
            alert_date: meta.alert_date,
            message_type: meta.message_type || 'PRE_CLASS_ALERT',
            channel: 'SMS',
            message_content: messageText,
            status: finalStatus,
            error_message: errorMsg,
            gateway_response: response.data
        });

        return { success: isOk, status: finalStatus, message: errorMsg, data: response.data };
    } catch (apiErr) {
        console.error(`[Renflair SMS] Gateway dispatch error for ${cleanPhone}:`, apiErr.message);
        await logSmsRecord({
            recipient_phone: cleanPhone,
            faculty_id: meta.faculty_id,
            faculty_name: meta.faculty_name,
            department_id: meta.department_id,
            department_name: meta.department_name,
            timetable_id: meta.timetable_id,
            alert_date: meta.alert_date,
            message_type: meta.message_type || 'PRE_CLASS_ALERT',
            channel: 'SMS',
            message_content: messageText,
            status: 'FAILED',
            error_message: apiErr.message,
            gateway_response: apiErr.response?.data
        });

        return { success: false, status: 'FAILED', message: apiErr.message };
    }
};

// Renflair OTP SMS Helper (logs under 'OTP')
export const sendRenflairOtp = async (mobile, otp, meta = {}) => {
    return await sendRenflairSms(mobile, otp, { ...meta, message_type: 'OTP', channel: 'SMS' });
};

// Generic SMS Notification
const sendSmsNotification = async (mobile, textContent, meta = {}) => {
    return await sendRenflairSms(mobile, textContent, meta);
};

// ==========================================
// 3. Renflair WhatsApp Gateway Client & Dispatcher
// ==========================================
export const sendRenflairWhatsapp = async (mobile, messageOrOtp, meta = {}) => {
    // 0. Skip placeholder 'Class Teacher', 'Online' or dummy faculty entirely (do not dispatch, do not log error)
    const facultyNameLower = (meta.faculty_name || '').toLowerCase().trim();
    if (facultyNameLower.includes('class teacher') || facultyNameLower === 'online' || meta.faculty_id === 1096 || mobile === 'NONE') {
        console.log(`[Renflair WhatsApp] Skipping dispatch and log: Placeholder System Faculty / NONE.`);
        return { success: false, status: 'SKIPPED', message: 'System placeholder ignored' };
    }

    const rawMobile = mobile ? String(mobile).trim() : '';
    const cleanPhone = rawMobile.replace(/\D/g, '').slice(-10);

    // Validate 10-digit mobile number
    if (!cleanPhone || cleanPhone.length !== 10 || !/^[6-9]\d{9}$/.test(cleanPhone)) {
        console.warn(`[Renflair WhatsApp] Invalid mobile number: "${rawMobile}"`);
        await logSmsRecord({
            recipient_phone: rawMobile || 'NONE',
            faculty_id: meta.faculty_id,
            faculty_name: meta.faculty_name,
            department_id: meta.department_id,
            department_name: meta.department_name,
            timetable_id: meta.timetable_id,
            alert_date: meta.alert_date,
            message_type: meta.message_type || 'OTP',
            channel: 'WHATSAPP',
            message_content: messageOrOtp,
            status: 'INVALID_NUMBER',
            error_message: `Invalid 10-digit Indian mobile number: ${rawMobile || 'Empty'}`
        });
        return { success: false, status: 'INVALID_NUMBER', message: 'Invalid 10-digit mobile number' };
    }

    // Check system settings with granular WhatsApp toggles
    const settings = await getSystemSettings();
    const msgType = meta.message_type || 'OTP';

    // Check Master WhatsApp Gateway switch first
    if (settings.whatsapp_notifications === 'disabled') {
        console.log(`[Renflair WhatsApp] Master WhatsApp Gateway is disabled in Admin Settings. Blocking send to ${cleanPhone}.`);
        await logSmsRecord({
            recipient_phone: cleanPhone,
            faculty_id: meta.faculty_id,
            faculty_name: meta.faculty_name,
            department_id: meta.department_id,
            department_name: meta.department_name,
            timetable_id: meta.timetable_id,
            alert_date: meta.alert_date,
            message_type: msgType,
            channel: 'WHATSAPP',
            message_content: messageOrOtp,
            status: 'FAILED',
            error_message: 'Master WhatsApp Gateway is disabled in Admin Settings'
        });
        return { success: false, status: 'FAILED', message: 'Master WhatsApp Gateway is disabled in Admin Settings' };
    }

    // Check feature-level switches:
    // A. If OTP: controlled by auth_whatsapp_otp
    if (msgType === 'OTP') {
        const isAuthWaEnabled = settings.auth_whatsapp_otp !== undefined 
            ? settings.auth_whatsapp_otp === 'enabled' 
            : (settings.whatsapp_notifications === 'enabled');

        if (!isAuthWaEnabled) {
            console.log(`[Renflair WhatsApp] Authentication WhatsApp OTP is disabled in Admin Settings. Blocking send to ${cleanPhone}.`);
            await logSmsRecord({
                recipient_phone: cleanPhone,
                faculty_id: meta.faculty_id,
                faculty_name: meta.faculty_name,
                department_id: meta.department_id,
                department_name: meta.department_name,
                timetable_id: meta.timetable_id,
                alert_date: meta.alert_date,
                message_type: 'OTP',
                channel: 'WHATSAPP',
                message_content: messageOrOtp,
                status: 'FAILED',
                error_message: 'Authentication WhatsApp OTP is disabled in Admin Settings'
            });
            return { success: false, status: 'FAILED', message: 'Authentication WhatsApp OTP is disabled in Admin Settings' };
        }
    }
    // B. If Pre-Class Alert: controlled by pre_class_whatsapp_alerts
    else if (msgType === 'PRE_CLASS_ALERT' || msgType === 'SUBSTITUTION_ALERT') {
        const isPreClassWaEnabled = settings.pre_class_whatsapp_alerts === 'enabled';

        if (!isPreClassWaEnabled) {
            console.log(`[Renflair WhatsApp] 10-Minute Pre-Class WhatsApp alerts are disabled in Admin Settings. Blocking send to ${cleanPhone}.`);
            await logSmsRecord({
                recipient_phone: cleanPhone,
                faculty_id: meta.faculty_id,
                faculty_name: meta.faculty_name,
                department_id: meta.department_id,
                department_name: meta.department_name,
                timetable_id: meta.timetable_id,
                alert_date: meta.alert_date,
                message_type: msgType,
                channel: 'WHATSAPP',
                message_content: messageOrOtp,
                status: 'FAILED',
                error_message: '10-Minute Pre-Class WhatsApp alerts are disabled in Admin Settings'
            });
            return { success: false, status: 'FAILED', message: '10-Minute Pre-Class WhatsApp alerts are disabled in Admin Settings' };
        }
    }

    // Dispatch via Renflair WhatsApp GET API
    const apiKey = process.env.RENFLAIR_WHATSAPP_API_KEY || process.env.RENFLAIR_API_KEY || 'b4f1e2a715373021061c412851881cf4';
    const encodedPayload = encodeURIComponent(messageOrOtp);
    const waUrl = `https://whatsapp.renflair.in/V1.php?API=${encodeURIComponent(apiKey)}&PHONE=${encodeURIComponent(cleanPhone)}&OTP=${encodedPayload}&TEXT=${encodedPayload}&MSG=${encodedPayload}&COUNTRY=91`;

    try {
        console.log(`[Renflair WhatsApp] Dispatching to ${cleanPhone}...`);
        const response = await axios.get(waUrl, { timeout: 10000 });
        console.log(`[Renflair WhatsApp] Gateway response for ${cleanPhone}:`, response.data);

        const isOk = response.data?.status !== 'FAILED' && response.data?.status !== 'FAILURE';
        const finalStatus = isOk ? 'DELIVERED' : 'FAILED';
        const errorMsg = isOk ? null : (response.data?.message || 'WhatsApp delivery failed');

        await logSmsRecord({
            recipient_phone: cleanPhone,
            faculty_id: meta.faculty_id,
            faculty_name: meta.faculty_name,
            department_id: meta.department_id,
            department_name: meta.department_name,
            timetable_id: meta.timetable_id,
            alert_date: meta.alert_date,
            message_type: msgType,
            channel: 'WHATSAPP',
            message_content: messageOrOtp,
            status: finalStatus,
            error_message: errorMsg,
            gateway_response: response.data
        });

        return { success: isOk, status: finalStatus, message: errorMsg, data: response.data };
    } catch (apiErr) {
        console.error(`[Renflair WhatsApp] Gateway dispatch error for ${cleanPhone}:`, apiErr.message);
        await logSmsRecord({
            recipient_phone: cleanPhone,
            faculty_id: meta.faculty_id,
            faculty_name: meta.faculty_name,
            department_id: meta.department_id,
            department_name: meta.department_name,
            timetable_id: meta.timetable_id,
            alert_date: meta.alert_date,
            message_type: msgType,
            channel: 'WHATSAPP',
            message_content: messageOrOtp,
            status: 'FAILED',
            error_message: apiErr.message,
            gateway_response: apiErr.response?.data
        });

        return { success: false, status: 'FAILED', message: apiErr.message };
    }
};

// Renflair WhatsApp OTP Helper
export const sendRenflairWhatsappOtp = async (mobile, otp, meta = {}) => {
    return await sendRenflairWhatsapp(mobile, otp, { ...meta, message_type: 'OTP', channel: 'WHATSAPP' });
};

// Generic WhatsApp Notification
const sendWhatsappNotification = async (mobile, textContent, meta = {}) => {
    return await sendRenflairWhatsapp(mobile, textContent, { ...meta, channel: 'WHATSAPP' });
};


/**
 * Trigger daily notifications for teachers who have classes today.
 * This can be run by a CRON job every morning at 7:00 AM.
 */
export const sendDailyTimetableNotifications = async () => {
    try {
        const daysOfWeek = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
        const todayIndex = new Date().getDay(); // 0-6
        const todayName = daysOfWeek[todayIndex];

        if (todayName === 'Sunday') return;

        // 1. Get the day_id for today
        const [days] = await db.query('SELECT id FROM days WHERE name = ?', [todayName]);
        if (days.length === 0) return;
        const dayId = days[0].id;

        // 2. Fetch timetable records for today
        const query = `
            SELECT 
                t.id as teacher_id, t.full_name, t.mobile, t.email,
                t.department_id as teacher_dept_id, dept.name as department_name,
                ts.start_time, ts.end_time,
                sub.full_name as subject_name,
                c.program_name, c.semester,
                s.section_name,
                r.room_number
            FROM timetable tt
            JOIN teachers t ON tt.teacher_id = t.id
            JOIN time_slots ts ON tt.time_slot_id = ts.id
            JOIN subjects sub ON tt.subject_id = sub.id
            JOIN sections s ON tt.section_id = s.id
            JOIN classes c ON s.class_id = c.id
            JOIN academic_sessions ses ON c.session_id = ses.id
            LEFT JOIN departments dept ON t.department_id = dept.id
            LEFT JOIN departments class_dept ON c.department_id = class_dept.id
            LEFT JOIN rooms r ON tt.room_id = r.id
            WHERE tt.day_id = ? AND t.is_active = TRUE AND ses.is_active = 1 AND tt.status = 'active' AND COALESCE(class_dept.timetable_enabled, 1) = 1
            ORDER BY t.id, ts.start_time
        `;

        const [classesToday] = await db.query(query, [dayId]);
        if (classesToday.length === 0) return;

        // Group classes by teacher
        const teacherSchedules = {};
        classesToday.forEach(cls => {
            // Skip the 'Class Teacher' placeholder — not a real faculty member
            if (!cls.full_name || cls.full_name.trim().toLowerCase() === 'class teacher') return;

            if (!teacherSchedules[cls.teacher_id]) {
                teacherSchedules[cls.teacher_id] = {
                    full_name: cls.full_name,
                    mobile: cls.mobile,
                    email: cls.email,
                    department_id: cls.teacher_dept_id,
                    department_name: cls.department_name,
                    classes: []
                };
            }
            teacherSchedules[cls.teacher_id].classes.push(cls);
        });

        const settings = await getSystemSettings();
        const enableSms = settings.daily_schedule_sms !== undefined 
            ? settings.daily_schedule_sms === 'enabled' 
            : (settings.sms_notifications === 'enabled');
        const enableEmail = settings.daily_schedule_email !== undefined 
            ? settings.daily_schedule_email === 'enabled' 
            : (settings.email_notifications === 'enabled');

        for (const [teacherId, data] of Object.entries(teacherSchedules)) {
            const { full_name, mobile, email, department_id, department_name, classes } = data;
            
            let textMessage = `[AKS TTMS] Schedule for ${todayName}:\n`;
            classes.forEach((c, index) => {
                const timeStr = `${c.start_time.substring(0,5)} - ${c.end_time.substring(0,5)}`;
                const classStr = `${c.program_name} Sem ${c.semester}`;
                textMessage += `${index + 1}. ${timeStr} | ${c.subject_name} | R:${c.room_number || 'TBA'}\n`;
            });

            if (enableSms && mobile) {
                await sendRenflairSms(mobile, textMessage, {
                    faculty_id: teacherId,
                    faculty_name: full_name,
                    department_id,
                    department_name,
                    message_type: 'DAILY_SCHEDULE'
                });
            }
            if (enableEmail && email) {
                await sendEmailNotification(email, `Your Timetable Schedule for Today (${todayName})`, `<p>${textMessage.replace(/\n/g, '<br/>')}</p>`);
            }
        }
    } catch (error) {
        console.error('[Notification Service] Error in sendDailyTimetableNotifications:', error);
    }
};

/**
 * 10-Min Pre-Class Alert:
 * Background CRON job to check active department timetables (excluding holidays)
 * and send an SMS alert to faculties 10 minutes before their slot starts
 * (handles regular classes and engaged/substituted classes).
 */
export const checkAndSendUpcomingClassAlerts = async (forceTestTime = null) => {
    const stats = {
        scanned: 0,
        smsSent: 0,
        waSent: 0,
        sent: 0,
        failed: 0,
        invalidNumbers: 0,
        skippedHolidays: 0,
        skippedDuplicates: 0,
        timestamp: new Date().toISOString()
    };

    try {
        // Check if 10-Min Pre-Class SMS or WhatsApp alerts are enabled in settings
        const settings = await getSystemSettings();
        const isPreClassSmsEnabled = settings.pre_class_sms_alerts !== undefined 
            ? settings.pre_class_sms_alerts === 'enabled' 
            : (settings.sms_notifications === 'enabled');

        const isPreClassWaEnabled = settings.pre_class_whatsapp_alerts === 'enabled' && settings.whatsapp_notifications !== 'disabled';

        if (!isPreClassSmsEnabled && !isPreClassWaEnabled) {
            return { 
                ...stats, 
                message: '10-Minute Pre-Class alerts (SMS & WhatsApp) are currently Disabled in Admin Settings.' 
            };
        }

        // Resolve current time in Indian Standard Time (IST, UTC+5:30)
        let nowIst;
        if (forceTestTime) {
            nowIst = new Date(forceTestTime);
        } else {
            // Converts system clock to IST Date object safely
            nowIst = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Kolkata' }));
        }

        const daysOfWeek = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
        const todayName = daysOfWeek[nowIst.getDay()];

        // No classes on Sunday
        if (todayName === 'Sunday') {
            return { ...stats, message: 'Sunday - No classes scheduled.' };
        }

        const year = nowIst.getFullYear();
        const month = String(nowIst.getMonth() + 1).padStart(2, '0');
        const date = String(nowIst.getDate()).padStart(2, '0');
        const todayDateStr = `${year}-${month}-${date}`;

        // ── 1. Holiday Checks ──────────────────────────────────────────────
        // A. Universal Holiday (University-wide)
        const [uniHolidays] = await db.query(
            'SELECT id, name FROM holidays WHERE holiday_date = ? AND department_id IS NULL AND is_active = 1',
            [todayDateStr]
        );
        if (uniHolidays.length > 0) {
            console.log(`[Pre-Class Alert] Today (${todayDateStr}) is a University-wide Holiday: ${uniHolidays[0].name}. Skipping all alerts.`);
            stats.skippedHolidays++;
            return { ...stats, message: `University Holiday: ${uniHolidays[0].name}` };
        }

        // B. Department-specific Holidays
        const [deptHolidays] = await db.query(
            'SELECT department_id FROM holidays WHERE holiday_date = ? AND department_id IS NOT NULL AND is_active = 1',
            [todayDateStr]
        );
        const holidayDeptIds = new Set(deptHolidays.map(h => h.department_id));

        // ── 2. Time Window Calculation (10 Minutes Before Slot Starts) ─────
        // We match slots where start_time matches current_time + 10 minutes
        const targetTime = new Date(nowIst.getTime() + 10 * 60000);
        const targetHours = String(targetTime.getHours()).padStart(2, '0');
        const targetMinutes = String(targetTime.getMinutes()).padStart(2, '0');
        const targetHHMM = `${targetHours}:${targetMinutes}`;
        stats.targetTime = targetHHMM;

        // ── 3. Fetch Timetable Slots for Active Sessions & Teachers ────────
        const query = `
            SELECT 
                tt.id as timetable_id,
                tt.teacher_id,
                t.full_name as teacher_name,
                t.mobile as teacher_mobile,
                t.department_id as teacher_dept_id,
                dept.name as teacher_dept_name,
                dept.short_code as teacher_dept_short_code,
                tt.day_id,
                tt.time_slot_id,
                ts.start_time,
                ts.end_time,
                sub.full_name as subject_name,
                sub.short_code as subject_code,
                c.program_name,
                c.semester,
                c.department_id as class_dept_id,
                class_dept.name as class_dept_name,
                class_dept.short_code as class_dept_short_code,
                s.section_name,
                r.room_number
            FROM timetable tt
            JOIN time_slots ts ON tt.time_slot_id = ts.id
            JOIN days d ON tt.day_id = d.id
            JOIN teachers t ON tt.teacher_id = t.id
            JOIN subjects sub ON tt.subject_id = sub.id
            JOIN sections s ON tt.section_id = s.id
            JOIN classes c ON s.class_id = c.id
            JOIN academic_sessions ses ON c.session_id = ses.id
            LEFT JOIN departments dept ON t.department_id = dept.id
            LEFT JOIN departments class_dept ON c.department_id = class_dept.id
            LEFT JOIN rooms r ON tt.room_id = r.id
            WHERE d.name = ?
              AND TIME_FORMAT(ts.start_time, '%H:%i') = ?
              AND ses.is_active = 1
              AND t.is_active = 1
              AND tt.status = 'active'
              AND COALESCE(class_dept.timetable_enabled, 1) = 1
        `;

        const [slots] = await db.query(query, [todayName, targetHHMM]);
        stats.scanned = slots.length;

        if (slots.length === 0) {
            return { ...stats, message: `No active classes starting at ${targetHHMM} on ${todayName}.` };
        }

        console.log(`[Pre-Class Alert] Found ${slots.length} classes starting at ${targetHHMM} on ${todayName}. Evaluating alerts...`);

        // ── 4. Process Each Class Slot ─────────────────────────────────────
        for (const slot of slots) {
            // A. Skip system placeholder accounts ('Class Teacher' / 'Online') — not real faculty
            const tLower = String(slot.teacher_name || '').trim().toLowerCase();
            if (!tLower || tLower === 'class teacher' || tLower === 'online') {
                console.log(`[Pre-Class Alert] Slot #${slot.timetable_id} skipped: System placeholder (${slot.teacher_name || 'N/A'}) is not a real faculty member.`);
                continue;
            }

            // B. Check department holiday
            if (holidayDeptIds.has(slot.class_dept_id) || holidayDeptIds.has(slot.teacher_dept_id)) {
                stats.skippedHolidays++;
                console.log(`[Pre-Class Alert] Slot #${slot.timetable_id} skipped: Department is on holiday.`);
                continue;
            }

            // C. Check Substitution / Engaged Classes
            const [replacements] = await db.query(`
                SELECT r.*,
                       sub_t.full_name as sub_name,
                       sub_t.mobile as sub_mobile,
                       sub_t.department_id as sub_dept_id,
                       sub_dept.name as sub_dept_name,
                       sub_dept.short_code as sub_dept_short_code,
                       abs_t.full_name as absent_teacher_name
                FROM timetable_replacements r
                JOIN teacher_leaves l ON r.leave_id = l.id
                JOIN teachers sub_t ON r.substitute_teacher_id = sub_t.id
                JOIN teachers abs_t ON l.teacher_id = abs_t.id
                LEFT JOIN departments sub_dept ON sub_t.department_id = sub_dept.id
                WHERE (r.timetable_id = ? OR (r.day_id = ? AND r.time_slot_id = ? AND l.teacher_id = ?))
                  AND r.status = 'approved'
                  AND ? BETWEEN l.leave_start AND l.leave_end
                LIMIT 1
            `, [slot.timetable_id, slot.day_id, slot.time_slot_id, slot.teacher_id, todayDateStr]);

            let recipientFacultyId = null;
            let recipientName = null;
            let recipientMobile = null;
            let recipientDeptId = null;
            let recipientDeptName = null;
            let messageType = 'PRE_CLASS_ALERT';
            let isSubstitution = false;
            let absentTeacherName = '';

            if (replacements.length > 0) {
                // ── CASE 1: Engaged / Substituted Class ──
                const rep = replacements[0];
                recipientFacultyId = rep.substitute_teacher_id;
                recipientName = rep.sub_name;
                recipientMobile = rep.sub_mobile;
                recipientDeptId = rep.sub_dept_id;
                recipientDeptName = rep.sub_dept_name || slot.teacher_dept_name;
                messageType = 'SUBSTITUTION_ALERT';
                isSubstitution = true;
                absentTeacherName = rep.absent_teacher_name || 'Faculty';
            } else {
                // ── CASE 2: Regular Class ──
                // Check if regular teacher is on approved leave today
                const [leaves] = await db.query(`
                    SELECT id FROM teacher_leaves 
                    WHERE teacher_id = ? AND status = 'approved' 
                      AND ? BETWEEN leave_start AND leave_end
                    LIMIT 1
                `, [slot.teacher_id, todayDateStr]);

                if (leaves.length > 0) {
                    console.log(`[Pre-Class Alert] Slot #${slot.timetable_id} skipped: Regular teacher ${slot.teacher_name} is on approved leave without substitute.`);
                    continue;
                }

                recipientFacultyId = slot.teacher_id;
                recipientName = slot.teacher_name;
                recipientMobile = slot.teacher_mobile;
                recipientDeptId = slot.teacher_dept_id;
                recipientDeptName = slot.teacher_dept_name;
                messageType = 'PRE_CLASS_ALERT';
            }

            // Skip placeholder Class Teacher or recipient with no mobile
            const cleanRecipient = (recipientName || '').trim();
            if (cleanRecipient.toLowerCase().includes('class teacher') || recipientFacultyId === 1096 || !recipientMobile || recipientMobile === 'NONE') {
                console.log(`[Pre-Class Alert] Slot #${slot.timetable_id} skipped: Recipient "${cleanRecipient}" is a Class Teacher placeholder or has no phone.`);
                continue;
            }

            // ── Formulate Alert Content ──────────────────────────────────
            // Faculty greeting: use teacher's registered name directly as requested
            const greetingName = cleanRecipient;
            const cleanAbsentTeacher = (absentTeacherName || 'Faculty').trim();

            // Class details: e.g. "3 B.Tech CSE", "5 B. Tech CSE B1", "3 BCA (H) B2"
            const secSuffix = slot.section_name ? ` ${slot.section_name}` : '';
            const classDisplay = `${slot.semester} ${slot.program_name}${secSuffix}`.trim();

            // Room: e.g. "Room 204", "Lab 2"
            let roomDisplay = 'Room TBA';
            if (slot.room_number) {
                const rawRoom = String(slot.room_number).trim();
                roomDisplay = /^(room|hall|lab)/i.test(rawRoom) ? rawRoom : `Room ${rawRoom}`;
            }

            // Time: e.g. "10:30 - 11:20"
            const startTime = (slot.start_time || '').slice(0, 5);
            const endTime = (slot.end_time || '').slice(0, 5);
            const timeDisplay = `${startTime} - ${endTime}`;

            // Department: e.g. "Department of CSE"
            const deptCode = slot.class_dept_short_code || slot.teacher_dept_short_code || slot.class_dept_name || slot.teacher_dept_name || 'Academics';
            let deptDisplay = `Department of ${deptCode}`;
            if (/department/i.test(deptCode)) {
                deptDisplay = deptCode;
            }

            // 1. WhatsApp Template (Matches AKS University requested format)
            let waMessage = '';
            if (isSubstitution) {
                waMessage = `🔔 Reminder: Substitution Class in 10 mins!

Hello ${greetingName},
You have a substitution class in 10 mins covering for ${cleanAbsentTeacher}.
🎓 Class: ${classDisplay}
📚 Subject: ${slot.subject_name}
⏰ Time: ${timeDisplay}
📍 Room: ${roomDisplay}

${deptDisplay}
Regards,
Automated from *AKS University*`;
            } else {
                waMessage = `🔔 Reminder: Class in 10 mins!

Hello ${greetingName},
Your next class is about to start.
🎓 Class: ${classDisplay}
📚 Subject: ${slot.subject_name}
⏰ Time: ${timeDisplay}
📍 Room: ${roomDisplay}

${deptDisplay}
Regards,
Automated from *AKS University*`;
            }

            // 2. Concise Plaintext SMS Template (DLT-friendly)
            let smsMessage = '';
            if (isSubstitution) {
                smsMessage = `[AKS TTMS] Engaged Class Alert: Hello ${greetingName}, you have a substitution class in 10 mins at ${timeDisplay} in ${roomDisplay} covering for ${cleanAbsentTeacher}. Subject: ${slot.subject_name} (${classDisplay}).`;
            } else {
                smsMessage = `[AKS TTMS] Class Alert: Hello ${greetingName}, your class starts in 10 mins at ${timeDisplay} in ${roomDisplay}. Subject: ${slot.subject_name} (${classDisplay}).`;
            }

            // ── C. Dispatch via Renflair SMS (if enabled) ──
            if (isPreClassSmsEnabled) {
                const [alreadySentSms] = await db.query(
                    `SELECT id FROM sms_logs 
                     WHERE timetable_id = ? AND alert_date = ? 
                       AND message_type IN ('PRE_CLASS_ALERT', 'SUBSTITUTION_ALERT')
                       AND (channel = 'SMS' OR channel IS NULL)
                       AND status IN ('SENT', 'DELIVERED')
                     LIMIT 1`,
                    [slot.timetable_id, todayDateStr]
                );

                if (alreadySentSms.length > 0) {
                    stats.skippedDuplicates++;
                } else {
                    const sendResult = await sendRenflairSms(recipientMobile, smsMessage, {
                        faculty_id: recipientFacultyId,
                        faculty_name: recipientName,
                        department_id: recipientDeptId,
                        department_name: recipientDeptName,
                        timetable_id: slot.timetable_id,
                        alert_date: todayDateStr,
                        message_type: messageType,
                        channel: 'SMS'
                    });

                    if (sendResult.success) {
                        stats.smsSent++;
                        stats.sent++;
                    } else if (sendResult.status === 'INVALID_NUMBER') {
                        stats.invalidNumbers++;
                    } else {
                        stats.failed++;
                    }
                }
            }

            // ── D. Dispatch via Renflair WhatsApp (if enabled) ──
            if (isPreClassWaEnabled) {
                const [alreadySentWa] = await db.query(
                    `SELECT id FROM sms_logs 
                     WHERE timetable_id = ? AND alert_date = ? 
                       AND message_type IN ('PRE_CLASS_ALERT', 'SUBSTITUTION_ALERT')
                       AND channel = 'WHATSAPP'
                       AND status IN ('SENT', 'DELIVERED')
                     LIMIT 1`,
                    [slot.timetable_id, todayDateStr]
                );

                if (alreadySentWa.length === 0) {
                    const waResult = await sendRenflairWhatsapp(recipientMobile, waMessage, {
                        faculty_id: recipientFacultyId,
                        faculty_name: recipientName,
                        department_id: recipientDeptId,
                        department_name: recipientDeptName,
                        timetable_id: slot.timetable_id,
                        alert_date: todayDateStr,
                        message_type: messageType,
                        channel: 'WHATSAPP'
                    });

                    if (waResult.success) {
                        stats.waSent++;
                        stats.sent++;
                    } else if (waResult.status === 'INVALID_NUMBER') {
                        stats.invalidNumbers++;
                    } else {
                        stats.failed++;
                    }
                }
            }
        }

        console.log(`[Pre-Class Alert] Completed: SMS=${stats.smsSent}, WA=${stats.waSent}, Failed=${stats.failed}.`);
        return stats;
    } catch (error) {
        console.error('[Notification Service] Error in checkAndSendUpcomingClassAlerts:', error);
        return { ...stats, error: error.message };
    }
};

/**
 * Send email notifications to faculties when a new timetable is generated.
 * Message: "New time table is generated, please check. Thank you."
 */
export const sendNewTimetableNotificationEmails = async ({ session_id, scope = 'full', target_id = null }) => {
    try {
        const settings = await getSystemSettings();
        const isEmailEnabled = (settings.new_timetable_email_alerts !== undefined ? settings.new_timetable_email_alerts === 'enabled' : true) 
            && settings.email_notifications !== 'disabled';

        if (!isEmailEnabled) {
            console.log('[Notification Service] New Timetable Email alerts are disabled in Settings. Skipping email dispatch.');
            return { skipped: true, reason: 'Disabled in Settings' };
        }

        // 1. Fetch session details
        const [sessionRows] = await db.query('SELECT name FROM academic_sessions WHERE id = ?', [session_id]);
        const sessionName = sessionRows[0]?.name || 'Current Academic Session';

        // 2. Fetch distinct active teachers involved in this session/department timetable
        let query = `
            SELECT DISTINCT t.id, t.full_name, t.email, dept.name as department_name
            FROM teachers t
            JOIN timetable tt ON tt.teacher_id = t.id
            JOIN sections s ON tt.section_id = s.id
            JOIN classes c ON s.class_id = c.id
            LEFT JOIN departments dept ON t.department_id = dept.id
            LEFT JOIN departments class_dept ON c.department_id = class_dept.id
            WHERE c.session_id = ? 
              AND t.is_active = 1 
              AND tt.status = 'active'
              AND COALESCE(class_dept.timetable_enabled, 1) = 1
              AND t.email IS NOT NULL 
              AND t.email != ''
        `;
        const params = [session_id];

        if (scope === 'department' && target_id) {
            query += ' AND (t.department_id = ? OR c.department_id = ?)';
            params.push(target_id, target_id);
        }

        const [teachers] = await db.query(query, params);
        if (teachers.length === 0) {
            console.log(`[Notification Service] No teachers with email found for session #${session_id}.`);
            return { count: 0 };
        }

        console.log(`[Notification Service] Dispatching new timetable email to ${teachers.length} teachers for session: ${sessionName}...`);

        const institutionName = settings.college_name || 'AKS University';
        const subject = `📢 New Timetable Generated - ${sessionName} | ${institutionName}`;

        for (const teacher of teachers) {
            const recipientName = (teacher.full_name || 'Faculty').trim();
            const htmlContent = `
                <div style="font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; max-width: 600px; margin: 0 auto; background: #ffffff; border: 1px solid #e5e7eb; border-radius: 10px; overflow: hidden; box-shadow: 0 4px 6px -1px rgba(0,0,0,0.05);">
                    <div style="background: linear-gradient(135deg, #1e40af 0%, #3b82f6 100%); padding: 24px; text-align: center; color: #ffffff;">
                        <h2 style="margin: 0; font-size: 20px; font-weight: 700; letter-spacing: 0.5px;">${institutionName}</h2>
                        <p style="margin: 6px 0 0; font-size: 13px; opacity: 0.9;">Automated Timetable Management System</p>
                    </div>
                    <div style="padding: 24px 28px; color: #374151; font-size: 14px; line-height: 1.6;">
                        <p style="margin-top: 0; font-size: 15px;">Hello <strong>${recipientName}</strong>,</p>
                        <div style="background: #eff6ff; border-left: 4px solid #3b82f6; padding: 14px 16px; border-radius: 4px; margin: 18px 0;">
                            <p style="margin: 0; font-size: 14.5px; font-weight: 600; color: #1e40af;">
                                📅 New time table is generated, please check. Thank you.
                            </p>
                        </div>
                        <p style="margin-bottom: 12px;">
                            The timetable for <strong>${sessionName}</strong> has been generated and published. Please log in to the portal to view your class schedule, timings, and allotted lecture rooms.
                        </p>
                        <p style="margin-bottom: 0; font-size: 13px; color: #6b7280;">
                            Department: ${teacher.department_name || 'Academics'}
                        </p>
                    </div>
                    <div style="background: #f9fafb; padding: 14px 24px; border-top: 1px solid #e5e7eb; text-align: center; font-size: 12px; color: #9ca3af;">
                        Automated notification from <strong>${institutionName}</strong>.
                    </div>
                </div>
            `;

            sendEmailNotification(teacher.email, subject, htmlContent)
                .catch(err => console.error(`[Notification Service] Failed to email ${teacher.email}:`, err.message));
        }

        return { success: true, total: teachers.length };
    } catch (err) {
        console.error('[Notification Service] Error in sendNewTimetableNotificationEmails:', err);
        return { success: false, error: err.message };
    }
};

export default {
    sendNotification,
    sendEmailDirect,
    sendRenflairSms,
    sendRenflairOtp,
    sendRenflairWhatsapp,
    sendRenflairWhatsappOtp,
    logSmsRecord,
    sendDailyTimetableNotifications,
    checkAndSendUpcomingClassAlerts,
    sendNewTimetableNotificationEmails
};

