import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import db from '../config/db.js';
import nodemailer from 'nodemailer';
import axios from 'axios';
import NotificationService from '../services/NotificationService.js';
import { resolveTeacherIdForUser } from '../middlewares/authMiddleware.js';
import { parseUserPermissions, isValidEmail } from '../utils/userContactValidation.js';

const transporter = nodemailer.createTransport({
    host: 'smtp.hostinger.com',
    port: 465,
    secure: true,
    auth: {
        user: 'support@timetable-aksu.hackvitrasec.com',
        pass: '$u770Rt@123'
    },
    connectionTimeout: 8000,
    greetingTimeout: 8000,
});
// @route POST /api/auth/login
export const login = async (req, res, next) => {
    try {
        const { username, password } = req.body;
        
        if (!username || !password) {
            return res.status(400).json({ success: false, message: 'Please provide both username and password.' });
        }

        const [users] = await db.execute(`
            SELECT u.*, COALESCE(t.full_name, u.username) as name, COALESCE(t.full_name, u.username) as full_name, t.designation as designation
            FROM users u
            LEFT JOIN teachers t ON u.teacher_id = t.id
            WHERE u.username = ?
        `, [username]);
        
        if (users.length === 0) {
            return res.status(401).json({ success: false, message: 'Invalid credentials.' });
        }

        const user = users[0];

        // Check if account is blocked
        if (user.is_active === 0) {
            return res.status(403).json({ success: false, message: 'Your account has been blocked due to multiple failed login attempts. Please contact an Administrator.' });
        }

        const isMatch = await bcrypt.compare(password, user.password_hash);

        if (!isMatch) {
            // Increment failed attempts
            const newAttempts = (user.failed_login_attempts || 0) + 1;
            if (newAttempts >= 10) {
                await db.execute('UPDATE users SET is_active = 0, failed_login_attempts = ? WHERE id = ?', [newAttempts, user.id]);
                return res.status(403).json({ success: false, message: 'Your account has been blocked due to multiple failed login attempts. Please contact an Administrator.' });
            } else {
                await db.execute('UPDATE users SET failed_login_attempts = ? WHERE id = ?', [newAttempts, user.id]);
                return res.status(401).json({ success: false, message: `Invalid credentials. Attempt ${newAttempts}/10.` });
            }
        }

        // Reset failed attempts on successful password check
        await db.execute('UPDATE users SET failed_login_attempts = 0 WHERE id = ?', [user.id]);

        const userPermissions = parseUserPermissions(user.permissions);
        const isDelegatedFaculty = user.role === 'FACULTY' && userPermissions.length > 0;

        if (user.role === 'SUPER_ADMIN' || user.role === 'DEPARTMENT_ADMIN' || isDelegatedFaculty) {
            // Check Notification Settings (Separate Login OTP settings from Timetable alerts)
            const [settingsRows] = await db.query(
                'SELECT setting_key, setting_value FROM settings WHERE setting_key IN ("email_notifications", "sms_notifications", "whatsapp_notifications", "auth_sms_otp", "auth_email_otp", "auth_whatsapp_otp")'
            );
            const settingsMap = {};
            settingsRows.forEach(r => {
                settingsMap[r.setting_key] = r.setting_value;
            });

            // Specific auth OTP preferences (independent from timetable alerts)
            const isEmailEnabled = settingsMap.auth_email_otp !== undefined 
                ? settingsMap.auth_email_otp === 'enabled' 
                : (settingsMap.email_notifications !== 'disabled');

            const isSmsEnabled = settingsMap.auth_sms_otp !== undefined 
                ? settingsMap.auth_sms_otp === 'enabled' 
                : (settingsMap.sms_notifications === 'enabled');

            const isWhatsappEnabled = settingsMap.auth_whatsapp_otp !== undefined 
                ? settingsMap.auth_whatsapp_otp === 'enabled' 
                : (settingsMap.whatsapp_notifications === 'enabled');

            if (isDelegatedFaculty && !isValidEmail(user.email) && !user.mobile) {
                return res.status(403).json({
                    success: false,
                    message: 'Your account has delegated permissions, so OTP verification is required. Please ask your Admin or Lead HOD to add your registered Email ID or Mobile number first.'
                });
            }

            let availableChannels = [];
            if (isEmailEnabled && isValidEmail(user.email)) availableChannels.push('email');
            if (isSmsEnabled && user.mobile) availableChannels.push('sms');
            if (isWhatsappEnabled && user.mobile) availableChannels.push('whatsapp');

            if (availableChannels.length === 0) {
                if (!isEmailEnabled && !isSmsEnabled && !isWhatsappEnabled) {
                    return res.status(503).json({ success: false, message: 'Server Maintenance Work is going on. OTP services are temporarily disabled.' });
                }
                return res.status(403).json({
                    success: false,
                    message: 'No active OTP delivery channel matches your registered contact info. Please ask Admin to update your Email or Mobile number.'
                });
            }

            return res.json({ 
                success: true, 
                requiresOtp: true, 
                role: user.role,
                email: user.email, 
                mobile: user.mobile,
                username: user.username, 
                availableChannels,
                channelStatus: {
                    email: isEmailEnabled && isValidEmail(user.email),
                    sms: isSmsEnabled && Boolean(user.mobile),
                    whatsapp: isWhatsappEnabled && Boolean(user.mobile)
                }
            });
        }

        // --- NORMAL LOGIN FOR FACULTY ---
        // Update last login
        await db.execute('UPDATE users SET last_login_at = NOW() WHERE id = ?', [user.id]);
        const resolvedTeacherId = user.teacher_id || await resolveTeacherIdForUser(user);
        let resolvedDesignation = user.designation || null;
        if (!resolvedDesignation && resolvedTeacherId) {
            const [tRow] = await db.execute('SELECT designation FROM teachers WHERE id = ? LIMIT 1', [resolvedTeacherId]);
            if (tRow.length > 0) resolvedDesignation = tRow[0].designation || null;
        }

        const payload = {
            id: user.id,
            username: user.username,
            name: user.name,
            full_name: user.full_name,
            role: user.role,
            department_id: user.department_id,
            teacher_id: resolvedTeacherId,
            designation: resolvedDesignation,
            permissions: user.permissions ? (typeof user.permissions === 'string' ? JSON.parse(user.permissions) : user.permissions) : [],
            accessible_departments: user.accessible_departments ? (typeof user.accessible_departments === 'string' ? JSON.parse(user.accessible_departments) : user.accessible_departments) : [],
            can_regenerate_timetable: user.role === 'DEPARTMENT_ADMIN' ? Number(user.can_regenerate_timetable || 0) : 0
        };

        const token = jwt.sign(payload, process.env.JWT_SECRET, { expiresIn: process.env.JWT_EXPIRES_IN || '8h' });

        // Session cookie: no maxAge / expires => cookie deleted when browser is closed
        // This forces user to re-login when they open a new browser session
        res.cookie('token', token, {
            httpOnly: true,
            secure: process.env.NODE_ENV === 'production',
            sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'strict'
            // maxAge intentionally omitted → becomes a session cookie (cleared on browser close)
        });

        // Log the login activity
        try {
            const ipAddress = req.ip || req.connection.remoteAddress || null;
            await db.query(
                `INSERT INTO audit_logs (user_id, action, table_name, record_id, ip_address) VALUES (?, ?, ?, ?, ?)`,
                [user.id, 'login', 'users', user.id, ipAddress]
            );
        } catch (auditErr) {
            console.error("Failed to insert login audit log:", auditErr);
        }

        return res.json({
            success: true,
            token,
            user: payload
        });
    } catch (error) {
        next(error);
    }
};

// @route POST /api/auth/send-otp
export const sendOtp = async (req, res) => {
    try {
        const { phone, mobile, username, channel } = req.body;
        const inputPhone = phone || mobile;

        let user = null;
        let targetPhone = null;

        // 1. Mobile Number Flow (for Super Admin & Department Admin OTP Login)
        if (inputPhone) {
            const cleanPhone = String(inputPhone).replace(/\D/g, '').slice(-10);
            if (cleanPhone.length !== 10) {
                return res.status(400).json({ success: false, message: 'Please enter a valid 10-digit mobile number.' });
            }
            targetPhone = cleanPhone;

            const [users] = await db.query(`
                SELECT u.*, COALESCE(t.full_name, u.username) as name, COALESCE(t.full_name, u.username) as full_name, t.designation as designation
                FROM users u
                LEFT JOIN teachers t ON u.teacher_id = t.id
                WHERE RIGHT(REPLACE(REPLACE(REPLACE(REPLACE(u.mobile, ' ', ''), '-', ''), '+91', ''), '+', ''), 10) = ?
            `, [cleanPhone]);

            if (users.length === 0) {
                return res.status(404).json({ 
                    success: false, 
                    message: 'No registered user found with this mobile number.' 
                });
            }

            user = users[0];

            // Allow Super Admin, Department Admin, and delegated Faculty with permissions
            const isAuthorizedForMobileOtp =
                user.role === 'SUPER_ADMIN' ||
                user.role === 'DEPARTMENT_ADMIN' ||
                (user.role === 'FACULTY' && parseUserPermissions(user.permissions).length > 0);
            if (!isAuthorizedForMobileOtp) {
                return res.status(403).json({ 
                    success: false, 
                    message: 'Mobile OTP login is only authorized for Admins and delegated Faculty accounts.' 
                });
            }

            if (user.is_active === 0) {
                return res.status(403).json({ 
                    success: false, 
                    message: 'Your account has been blocked. Please contact an Administrator.' 
                });
            }
        } 
        // 2. Fallback to username & channel flow
        else if (username) {
            const [users] = await db.query('SELECT * FROM users WHERE username = ? OR email = ?', [username, username]);
            if (users.length === 0) return res.status(404).json({ success: false, message: 'User not found' });
            user = users[0];
            if (user.mobile) {
                targetPhone = String(user.mobile).replace(/\D/g, '').slice(-10);
            }
        } else {
            return res.status(400).json({ success: false, message: 'Mobile number or username is required.' });
        }

        // Generate 6-digit OTP
        const otpCode = Math.floor(100000 + Math.random() * 900000).toString();
        await db.execute('UPDATE users SET otp_code = ?, otp_expires_at = DATE_ADD(NOW(), INTERVAL 10 MINUTE) WHERE id = ?', [otpCode, user.id]);

        // Check Notification Settings for OTP (Independent from Timetable Alerts)
        const [settingsRows] = await db.query(
            'SELECT setting_key, setting_value FROM settings WHERE setting_key IN ("sms_notifications", "auth_sms_otp", "email_notifications", "auth_email_otp", "whatsapp_notifications", "auth_whatsapp_otp")'
        );
        const settingsMap = {};
        settingsRows.forEach(r => {
            settingsMap[r.setting_key] = r.setting_value;
        });

        const isSmsEnabled = settingsMap.auth_sms_otp !== undefined 
            ? settingsMap.auth_sms_otp === 'enabled' 
            : (settingsMap.sms_notifications === 'enabled');

        const isEmailEnabled = settingsMap.auth_email_otp !== undefined 
            ? settingsMap.auth_email_otp === 'enabled' 
            : (settingsMap.email_notifications !== 'disabled');

        // Email channel
        if (channel === 'email') {
            if (!isEmailEnabled) return res.status(403).json({ success: false, message: 'Authentication Email OTP is disabled in Admin Settings.' });
            if (user.role === 'FACULTY' && parseUserPermissions(user.permissions).length === 0) {
                return res.status(403).json({ success: false, message: 'Email OTP login is only active for Admins and delegated Faculty accounts.' });
            }
            if (!isValidEmail(user.email)) return res.status(400).json({ success: false, message: 'No valid registered email found.' });

            const verificationHeading = user.role === 'FACULTY'
                ? 'Faculty Delegated Access Verification'
                : 'Admin Login Verification';
            const htmlMessage = `
                <div style="font-family: 'Segoe UI', Arial, sans-serif; max-width: 520px; margin: 0 auto; padding: 32px 24px; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 16px; box-shadow: 0 4px 20px rgba(0,0,0,0.05);">
                    <div style="text-align: center; margin-bottom: 24px;">
                        <div style="display: inline-block; padding: 10px 18px; background: #eff6ff; border: 1px solid #dbeafe; border-radius: 30px; color: #1e40af; font-size: 13px; font-weight: 600;">
                            AKS UNIVERSITY • TTMS
                        </div>
                        <h2 style="color: #0f172a; margin: 16px 0 6px 0; font-size: 22px; font-weight: 700;">${verificationHeading}</h2>
                        <p style="color: #64748b; font-size: 14px; margin: 0;">Use the following One-Time Password (OTP) to complete your login.</p>
                    </div>

                    <div style="background: #f8fafc; border: 2px dashed #cbd5e1; border-radius: 12px; padding: 20px; text-align: center; margin: 24px 0;">
                        <span style="display: block; font-size: 12px; font-weight: 600; text-transform: uppercase; letter-spacing: 1.5px; color: #64748b; margin-bottom: 8px;">Your 6-Digit OTP</span>
                        <span style="font-family: 'Courier New', Courier, monospace; font-size: 36px; font-weight: 800; letter-spacing: 8px; color: #4338ca;">${otpCode}</span>
                        <span style="display: block; font-size: 12px; color: #ef4444; font-weight: 500; margin-top: 8px;">⏱ Valid for 10 minutes only</span>
                    </div>

                    <div style="background: #fffbeb; border: 1px solid #fef3c7; border-radius: 8px; padding: 12px 16px; margin-bottom: 24px;">
                        <p style="margin: 0; color: #92400e; font-size: 12.5px; line-height: 1.5;">
                            <strong>Security Alert:</strong> Do not share this OTP with anyone. University administrators or technical support will never ask for your verification code.
                        </p>
                    </div>

                    <div style="border-top: 1px solid #e2e8f0; padding-top: 18px; text-align: center; font-size: 11.5px; color: #94a3b8;">
                        Timetable Management System • AKS University<br/>
                        Developed & Secured by Hackvitrasec Solutions
                    </div>
                </div>
            `;
            const emailSent = await NotificationService.sendEmailDirect(
                user.email,
                `🔐 ${otpCode} is your AKS TTMS ${user.role === 'FACULTY' ? 'Faculty ' : ''}Login OTP`,
                htmlMessage
            );
            if (!emailSent) {
                return res.status(500).json({
                    success: false,
                    message: 'Failed to deliver OTP email via SMTP. Please verify mail server settings or contact Administrator.'
                });
            }
            return res.json({ success: true, message: `OTP sent successfully to registered email (${user.email}).` });
        }

        // SMS channel (via Renflair GET API)
        if (channel === 'sms' || (!channel && targetPhone)) {
            if (!isSmsEnabled) {
                console.log(`[SMS OTP DISABLED IN SETTINGS] SMS OTP is disabled in Settings. Blocking SMS dispatch for ${user.username}.`);
                return res.status(403).json({
                    success: false,
                    message: 'Authentication SMS OTP is currently disabled in Admin Settings.',
                    sms_disabled: true
                });
            }

            if (!targetPhone) {
                return res.status(400).json({ success: false, message: 'No registered mobile number found for this user.' });
            }

            // Dispatch via NotificationService (which logs to sms_logs)
            const sendResult = await NotificationService.sendRenflairOtp(targetPhone, otpCode, {
                faculty_id: user.id,
                faculty_name: user.name || user.username,
                department_id: user.department_id,
                message_type: 'OTP'
            });

            if (sendResult.success) {
                return res.json({
                    success: true,
                    message: `OTP sent successfully via SMS to registered mobile ending with ${targetPhone.slice(-4)}.`,
                    phone: targetPhone,
                    role: user.role
                });
            } else {
                return res.status(500).json({
                    success: false,
                    message: sendResult.message || 'Failed to deliver SMS OTP. Please try another channel or contact administrator.'
                });
            }
        }

        // WhatsApp channel (via Renflair WhatsApp Gateway)
        if (channel === 'whatsapp') {
            const [waSettingsRows] = await db.query(
                'SELECT setting_key, setting_value FROM settings WHERE setting_key IN ("whatsapp_notifications", "auth_whatsapp_otp")'
            );
            const waSettingsMap = {};
            waSettingsRows.forEach(r => { waSettingsMap[r.setting_key] = r.setting_value; });

            const isWaEnabled = waSettingsMap.auth_whatsapp_otp !== undefined 
                ? waSettingsMap.auth_whatsapp_otp === 'enabled' 
                : (waSettingsMap.whatsapp_notifications === 'enabled');

            if (!isWaEnabled) {
                console.log(`[WHATSAPP OTP DISABLED] WhatsApp OTP is disabled in Settings. Blocking dispatch for ${user.username}.`);
                return res.status(403).json({ 
                    success: false, 
                    message: 'Authentication WhatsApp OTP is currently disabled in Admin Settings.',
                    whatsapp_disabled: true 
                });
            }

            if (!targetPhone) {
                return res.status(400).json({ success: false, message: 'No registered mobile found for WhatsApp.' });
            }
            
            const sendResult = await NotificationService.sendRenflairWhatsappOtp(targetPhone, otpCode, {
                faculty_id: user.id,
                faculty_name: user.name || user.username,
                department_id: user.department_id,
                message_type: 'OTP'
            });

            if (sendResult.success) {
                return res.json({ 
                    success: true, 
                    message: `OTP sent successfully via WhatsApp to registered mobile ending with ${targetPhone.slice(-4)}.`,
                    phone: targetPhone,
                    role: user.role
                });
            } else {
                return res.status(500).json({
                    success: false,
                    message: sendResult.message || 'Failed to deliver WhatsApp OTP. Please try another channel or contact administrator.'
                });
            }
        }

        return res.status(400).json({ success: false, message: 'Invalid OTP channel selected.' });
    } catch (error) {
        console.error('Send OTP Error:', error);
        res.status(500).json({ success: false, message: error.message || 'Failed to send OTP' });
    }
};

// @route POST /api/auth/verify-otp
export const verifyOtp = async (req, res, next) => {
    try {
        const { phone, mobile, username, otp } = req.body;
        const inputPhone = phone || mobile;

        if (!otp) {
            return res.status(400).json({ success: false, message: 'Please provide the 6-digit OTP.' });
        }

        let user = null;

        // 1. Mobile verification
        if (inputPhone) {
            const cleanPhone = String(inputPhone).replace(/\D/g, '').slice(-10);
            const [users] = await db.query(`
                SELECT u.*, COALESCE(t.full_name, u.username) as name, COALESCE(t.full_name, u.username) as full_name, t.designation as designation
                FROM users u
                LEFT JOIN teachers t ON u.teacher_id = t.id
                WHERE RIGHT(REPLACE(REPLACE(REPLACE(REPLACE(u.mobile, ' ', ''), '-', ''), '+91', ''), '+', ''), 10) = ?
            `, [cleanPhone]);

            if (users.length === 0) {
                return res.status(401).json({ success: false, message: 'Invalid credentials or mobile number.' });
            }

            user = users[0];

            const isAuthorizedForMobileVerify =
                user.role === 'SUPER_ADMIN' ||
                user.role === 'DEPARTMENT_ADMIN' ||
                (user.role === 'FACULTY' && parseUserPermissions(user.permissions).length > 0);
            if (!isAuthorizedForMobileVerify) {
                return res.status(403).json({ 
                    success: false, 
                    message: 'Mobile OTP login is only authorized for Admins and delegated Faculty accounts.' 
                });
            }
        } 
        // 2. Username verification
        else if (username) {
            const [users] = await db.execute(`
                SELECT u.*, COALESCE(t.full_name, u.username) as name, COALESCE(t.full_name, u.username) as full_name, t.designation as designation
                FROM users u
                LEFT JOIN teachers t ON u.teacher_id = t.id
                WHERE u.username = ? OR u.email = ?
            `, [username, username]);

            if (users.length === 0) {
                return res.status(401).json({ success: false, message: 'Invalid credentials.' });
            }

            user = users[0];
        } else {
            return res.status(400).json({ success: false, message: 'Mobile number or username is required.' });
        }

        // Check if account is blocked
        if (user.is_active === 0) {
            return res.status(403).json({ success: false, message: 'Your account has been blocked due to multiple failed attempts. Please contact an Administrator.' });
        }

        if (!user.otp_code || user.otp_code !== String(otp).trim()) {
            const newAttempts = (user.failed_login_attempts || 0) + 1;
            if (newAttempts >= 10) {
                await db.execute('UPDATE users SET is_active = 0, failed_login_attempts = ? WHERE id = ?', [newAttempts, user.id]);
                return res.status(403).json({ success: false, message: 'Your account has been blocked due to multiple failed OTP attempts. Please contact an Administrator.' });
            } else {
                await db.execute('UPDATE users SET failed_login_attempts = ? WHERE id = ?', [newAttempts, user.id]);
                return res.status(401).json({ success: false, message: `Invalid OTP. Attempt ${newAttempts}/10.` });
            }
        }

        // Check if OTP is expired
        const [expiredCheck] = await db.execute('SELECT 1 FROM users WHERE id = ? AND otp_expires_at > NOW()', [user.id]);
        if (expiredCheck.length === 0) {
            return res.status(401).json({ success: false, message: 'OTP has expired. Please request a new OTP.' });
        }

        // OTP is valid! Clear OTP, reset failed attempts, and update last login
        await db.execute('UPDATE users SET otp_code = NULL, otp_expires_at = NULL, failed_login_attempts = 0, last_login_at = NOW() WHERE id = ?', [user.id]);

        const resolvedTeacherId = user.teacher_id || (user.role === 'FACULTY' ? await resolveTeacherIdForUser(user) : null);
        let resolvedDesignation = user.designation || null;
        if (!resolvedDesignation && resolvedTeacherId) {
            const [tRow] = await db.execute('SELECT designation FROM teachers WHERE id = ? LIMIT 1', [resolvedTeacherId]);
            if (tRow.length > 0) resolvedDesignation = tRow[0].designation || null;
        }

        const payload = {
            id: user.id,
            username: user.username,
            name: user.name,
            full_name: user.full_name,
            role: user.role,
            department_id: user.department_id,
            teacher_id: resolvedTeacherId,
            designation: resolvedDesignation,
            permissions: parseUserPermissions(user.permissions),
            accessible_departments: user.accessible_departments ? (typeof user.accessible_departments === 'string' ? JSON.parse(user.accessible_departments) : user.accessible_departments) : [],
            can_regenerate_timetable: user.role === 'DEPARTMENT_ADMIN' ? Number(user.can_regenerate_timetable || 0) : 0
        };

        const token = jwt.sign(payload, process.env.JWT_SECRET, { expiresIn: process.env.JWT_EXPIRES_IN || '8h' });

        // Session cookie
        res.cookie('token', token, {
            httpOnly: true,
            secure: process.env.NODE_ENV === 'production',
            sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'strict'
        });

        // Log login audit
        try {
            const ipAddress = req.ip || req.connection?.remoteAddress || null;
            await db.query(
                `INSERT INTO audit_logs (user_id, action, table_name, record_id, ip_address) VALUES (?, ?, ?, ?, ?)`,
                [user.id, 'otp_login', 'users', user.id, ipAddress]
            );
        } catch (auditErr) {
            console.error("Failed to insert login audit log:", auditErr);
        }

        return res.json({
            success: true,
            message: 'OTP verified. Logged in successfully.',
            token,
            user: payload
        });
    } catch (error) {
        next(error);
    }
};

// @route POST /api/auth/logout
export const logout = async (req, res) => {
    if (req.user) {
        try {
            const ipAddress = req.ip || req.connection?.remoteAddress || null;
            await db.query(
                `INSERT INTO audit_logs (user_id, action, table_name, record_id, ip_address) VALUES (?, ?, ?, ?, ?)`,
                [req.user.id, 'logout', 'users', req.user.id, ipAddress]
            );
        } catch (auditErr) {
            console.error("Failed to insert logout audit log:", auditErr);
        }
    }
    res.clearCookie('token');
    return res.json({ success: true, message: 'Logged out successfully.' });
};

// @route GET /api/auth/me
export const getMe = async (req, res, next) => {
    try {
        const [users] = await db.execute(`
            SELECT u.id, u.username, u.mobile, COALESCE(t.full_name, u.username) as name, COALESCE(t.full_name, u.username) as full_name, t.designation as designation, u.role, u.department_id, u.teacher_id, u.accessible_departments, u.permissions, u.can_regenerate_timetable 
            FROM users u
            LEFT JOIN teachers t ON u.teacher_id = t.id
            WHERE u.id = ? AND u.is_active = 1
        `, [req.user.id]);

        if (users.length === 0) {
            return res.status(401).json({ success: false, message: 'User not found or inactive.' });
        }

        const user = users[0];
        if (!user.teacher_id && user.role === 'FACULTY') {
            user.teacher_id = await resolveTeacherIdForUser(user);
        }
        if (!user.designation && user.teacher_id) {
            const [tRow] = await db.execute('SELECT designation FROM teachers WHERE id = ? LIMIT 1', [user.teacher_id]);
            if (tRow.length > 0) user.designation = tRow[0].designation || null;
        }
        if(user.accessible_departments && typeof user.accessible_departments === 'string'){
            user.accessible_departments = JSON.parse(user.accessible_departments);
        } else if(!user.accessible_departments) {
            user.accessible_departments = [];
        }
        
        if (user.permissions && typeof user.permissions === 'string') {
            user.permissions = JSON.parse(user.permissions);
        } else if (!user.permissions) {
            user.permissions = [];
        }

        res.json({ success: true, user });
    } catch (error) {
        next(error);
    }
};

// @route POST /api/auth/resend-otp
export const resendOtp = async (req, res) => {
    return sendOtp(req, res);
};
