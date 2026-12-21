import crypto from 'crypto';
import db from '../config/db.js';
import nodemailer from 'nodemailer';
import NotificationService from '../services/NotificationService.js';

// @route   GET /api/settings
export const getSettings = async (req, res, next) => {
    try {
        const [settings] = await db.query('SELECT * FROM settings');
        
        // Convert to key-value object
        const settingsObj = {};
        settings.forEach(s => {
            settingsObj[s.setting_key] = s.setting_value;
        });

        if (req.user?.role !== 'SUPER_ADMIN') {
            delete settingsObj.ns2_api_key;
        } else {
            settingsObj._ns2_env_configured = !!process.env.NS2_API_KEY;
        }

        // Attach live SMTP env status (read-only, from .env)
        settingsObj._smtp_configured = !!(
            process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS
        );
        settingsObj._smtp_host = process.env.SMTP_HOST || '';
        settingsObj._smtp_user = process.env.SMTP_USER || '';
        settingsObj._smtp_port = process.env.SMTP_PORT || '587';

        res.json({ success: true, data: settingsObj });
    } catch (error) {
        next(error);
    }
};

// @route   PUT /api/settings
// Update multiple settings at once
export const updateSettings = async (req, res, next) => {
    try {
        const updates = req.body; // e.g. { college_name: "ABC", academic_year: "2026-2027" }
        
        // Strip any private/env keys that shouldn't be saved to DB
        const skipKeys = ['_smtp_configured', '_smtp_host', '_smtp_user', '_smtp_port', '_ns2_env_configured', 'ns2_api_key'];
        
        for (const [key, value] of Object.entries(updates)) {
            if (skipKeys.includes(key)) continue;
            // Check if key exists
            const [existing] = await db.query('SELECT id FROM settings WHERE setting_key = ?', [key]);
            if (existing.length > 0) {
                await db.query('UPDATE settings SET setting_value = ? WHERE setting_key = ?', [value, key]);
            } else {
                await db.query('INSERT INTO settings (setting_key, setting_value) VALUES (?, ?)', [key, value]);
            }
        }

        await db.query(`INSERT INTO audit_logs (user_id, action, table_name, new_value) VALUES (?, ?, ?, ?)`, 
            [req.user.id, 'update_settings', 'settings', JSON.stringify(updates)]);

        res.json({ success: true, message: 'Settings updated successfully' });
    } catch (error) {
        next(error);
    }
};

// @route   POST /api/settings/test-smtp
// Send a test email using current SMTP config from .env
export const testSmtp = async (req, res, next) => {
    try {
        const { to_email } = req.body;

        if (!to_email) {
            return res.status(400).json({ success: false, message: 'Recipient email (to_email) is required' });
        }

        const smtpHost = process.env.SMTP_HOST;
        const smtpUser = process.env.SMTP_USER;
        const smtpPass = process.env.SMTP_PASS;
        const smtpPort = parseInt(process.env.SMTP_PORT || '587', 10);

        if (!smtpHost || !smtpUser || !smtpPass) {
            return res.status(400).json({
                success: false,
                message: 'SMTP is not configured. Please add SMTP_HOST, SMTP_USER, and SMTP_PASS to your .env file and restart the server.'
            });
        }

        const transporter = nodemailer.createTransport({
            host: smtpHost,
            port: smtpPort,
            secure: smtpPort === 465,
            auth: {
                user: smtpUser,
                pass: smtpPass
            },
            tls: { rejectUnauthorized: false }
        });

        // Verify connection first
        await transporter.verify();

        // Send test email
        const mailOptions = {
            from: `"Timetable System" <${smtpUser}>`,
            to: to_email,
            subject: '✅ SMTP Test — Timetable System',
            html: `
                <div style="font-family: Arial, sans-serif; max-width: 500px; margin: 0 auto; padding: 20px; border: 1px solid #e5e7eb; border-radius: 8px;">
                    <h2 style="color: #4f46e5; margin-bottom: 16px;">✅ SMTP Configuration Successful</h2>
                    <p style="color: #374151;">This is a test email sent from your <strong>Timetable Management System</strong> to verify that your SMTP settings are working correctly.</p>
                    <hr style="border-color: #e5e7eb; margin: 16px 0;" />
                    <p style="color: #6b7280; font-size: 13px;">Server: <strong>${smtpHost}:${smtpPort}</strong></p>
                    <p style="color: #6b7280; font-size: 13px;">Sent at: <strong>${new Date().toLocaleString()}</strong></p>
                    <p style="color: #6b7280; font-size: 12px; margin-top: 20px;">If you did not expect this email, please ignore it.</p>
                </div>
            `
        };

        await transporter.sendMail(mailOptions);

        await db.query('INSERT INTO audit_logs (user_id, action, table_name, new_value) VALUES (?, ?, ?, ?)',
            [req.user.id, 'smtp_test', 'settings', JSON.stringify({ to: to_email, host: smtpHost })]);

        res.json({ success: true, message: `Test email sent successfully to ${to_email}` });
    } catch (error) {
        console.error('SMTP test error:', error);
        res.status(500).json({
            success: false,
            message: `SMTP test failed: ${error.message}. Please verify your SMTP credentials in .env.`
        });
    }
};

const detectSessionCycle = (session) => {
    if (!session) return 'odd';
    if (['odd', 'even', 'annual'].includes(session.session_cycle)) {
        return session.session_cycle;
    }
    const lower = String(session.name || '').toLowerCase();
    if (/jan|feb|even/.test(lower)) return 'even';
    if (/jul|aug|odd/.test(lower)) return 'odd';
    if (/annual|yearly/.test(lower)) return 'annual';
    if (session.start_date) {
        const dt = new Date(session.start_date);
        if (!isNaN(dt.getTime())) {
            const m = dt.getMonth() + 1;
            if (m === 12 || (m >= 1 && m <= 5)) return 'even';
            if (m >= 6 && m <= 10) return 'odd';
        }
    }
    return 'odd';
};

// @route   GET /api/settings/reset-session-preview
// Preview section/room/allocation breakdown and strength protection rules before resetting
export const getResetSessionPreview = async (req, res, next) => {
    try {
        const { session_id } = req.query;
        if (!session_id) {
            return res.status(400).json({ success: false, message: 'session_id is required' });
        }

        const isYearlyOnlyTarget = String(session_id) === 'yearly';
        let session = null;
        let resolvedCycle = 'annual';
        let isContinuationSession = false;
        let sections = [];

        if (isYearlyOnlyTarget) {
            session = {
                id: 'yearly',
                name: 'Yearly Wise Classes (All Sessions)',
                start_date: null,
                end_date: null,
                is_active: 1,
                session_cycle: 'annual'
            };
            const [yrSections] = await db.query(`
                SELECT s.id as section_id, s.home_room_id, s.student_strength,
                       c.term_type, c.semester
                FROM sections s
                JOIN classes c ON s.class_id = c.id
                WHERE c.term_type = 'yearly'
            `);
            sections = yrSections;
        } else {
            const [sessions] = await db.query('SELECT * FROM academic_sessions WHERE id = ?', [session_id]);
            if (sessions.length === 0) {
                return res.status(404).json({ success: false, message: 'Session not found' });
            }
            session = sessions[0];
            resolvedCycle = detectSessionCycle(session);
            isContinuationSession = resolvedCycle === 'even';

            const [sessSections] = await db.query(`
                SELECT s.id as section_id, s.home_room_id, s.student_strength,
                       c.term_type, c.semester
                FROM sections s
                JOIN classes c ON s.class_id = c.id
                WHERE c.session_id = ?
            `, [session_id]);
            sections = sessSections;
        }

        let allocationsCount = 0;
        let yearlyAllocationsCount = 0;
        let semesterAllocationsCount = 0;
        const semesterSections = sections.filter(s => (s.term_type || 'semester') !== 'yearly');
        const yearlySections = sections.filter(s => s.term_type === 'yearly');

        if (sections.length > 0) {
            const sectionIds = sections.map(s => s.section_id);
            const [allocCountRows] = await db.query(
                `SELECT ss.section_id FROM section_subjects ss WHERE ss.section_id IN (${sectionIds.map(() => '?').join(',')})`,
                sectionIds
            );
            const yearlySet = new Set(yearlySections.map(s => s.section_id));
            allocationsCount = allocCountRows.length;
            yearlyAllocationsCount = allocCountRows.filter(a => yearlySet.has(a.section_id)).length;
            semesterAllocationsCount = allocationsCount - yearlyAllocationsCount;
        }

        res.json({
            success: true,
            data: {
                session: {
                    id: session.id,
                    name: session.name,
                    start_date: session.start_date,
                    end_date: session.end_date,
                    is_active: session.is_active,
                    session_cycle: session.session_cycle || null,
                    resolved_cycle: resolvedCycle
                },
                is_yearly_only_target: isYearlyOnlyTarget,
                is_continuation_session: isContinuationSession,
                counts: {
                    total_sections: sections.length,
                    semester_sections: semesterSections.length,
                    yearly_sections: yearlySections.length,
                    semester_with_strength: semesterSections.filter(s => Number(s.student_strength || 0) > 0).length,
                    yearly_with_strength: yearlySections.filter(s => Number(s.student_strength || 0) > 0).length,
                    assigned_home_rooms: sections.filter(s => s.home_room_id != null).length,
                    semester_home_rooms: semesterSections.filter(s => s.home_room_id != null).length,
                    yearly_home_rooms: yearlySections.filter(s => s.home_room_id != null).length,
                    allocations_count: allocationsCount,
                    semester_allocations_count: semesterAllocationsCount,
                    yearly_allocations_count: yearlyAllocationsCount
                },
                rules: {
                    strength_preserved_by_default: true,
                    can_clear_semester_strength: !isContinuationSession && !isYearlyOnlyTarget,
                    can_clear_yearly_strength: !isContinuationSession,
                    yearly_included_by_default: isYearlyOnlyTarget || !isContinuationSession
                }
            }
        });
    } catch (error) {
        next(error);
    }
};

// @route   POST /api/settings/reset-session-assignments
// Clear home_room_id from sections + all section_subjects entries for a given session's classes (or 'yearly'),
// while allowing separate control over Yearly-wise classes and protecting student_strength on JAN-JUNE & Yearly courses
export const resetSessionAssignments = async (req, res, next) => {
    try {
        const {
            session_id,
            include_yearly = true,
            clear_semester_strength = false,
            clear_yearly_strength = false
        } = req.body;

        if (!session_id) {
            return res.status(400).json({ success: false, message: 'session_id is required' });
        }

        const isYearlyOnlyTarget = String(session_id) === 'yearly';
        let sessionName = 'Yearly Wise Classes (All Sessions)';
        let resolvedCycle = 'annual';
        let isContinuationSession = false;
        let sections = [];

        if (isYearlyOnlyTarget) {
            const [yrSections] = await db.query(`
                SELECT s.id as section_id, s.section_name, s.home_room_id, s.student_strength,
                       c.program_name, c.term_type, c.semester
                FROM sections s
                JOIN classes c ON s.class_id = c.id
                WHERE c.term_type = 'yearly'
            `);
            sections = yrSections;
        } else {
            const [sessions] = await db.query('SELECT * FROM academic_sessions WHERE id = ?', [session_id]);
            if (sessions.length === 0) {
                return res.status(404).json({ success: false, message: 'Session not found' });
            }
            const session = sessions[0];
            sessionName = session.name;
            resolvedCycle = detectSessionCycle(session);
            // JAN - JUNE (even) continues existing batches (Sem 2/4/6/8/10) & Yearly courses (July -> next June)
            isContinuationSession = resolvedCycle === 'even';

            const [sessSections] = await db.query(`
                SELECT s.id as section_id, s.section_name, s.home_room_id, s.student_strength,
                       c.program_name, c.term_type, c.semester
                FROM sections s
                JOIN classes c ON s.class_id = c.id
                WHERE c.session_id = ?
            `, [session_id]);
            sections = sessSections;
        }

        const semesterSections = sections.filter(s => (s.term_type || 'semester') !== 'yearly');
        const yearlySections = sections.filter(s => s.term_type === 'yearly');
        const targetSections = isYearlyOnlyTarget
            ? yearlySections
            : (include_yearly ? sections : semesterSections);

        const yearlySectionsSkipped = isYearlyOnlyTarget || include_yearly ? 0 : yearlySections.length;

        if (targetSections.length === 0) {
            return res.json({
                success: true,
                message: yearlySectionsSkipped > 0
                    ? `No Semester sections to reset in "${sessionName}". ${yearlySectionsSkipped} Yearly-wise section(s) were kept untouched.`
                    : 'No matching sections found to reset.',
                details: {
                    session_name: sessionName,
                    session_cycle: resolvedCycle,
                    is_continuation_session: isContinuationSession,
                    sections_processed: 0,
                    yearly_sections_skipped: yearlySectionsSkipped,
                    home_rooms_cleared: 0,
                    allocations_deleted: 0,
                    semester_strengths_cleared: 0,
                    yearly_strengths_cleared: 0,
                    strengths_preserved: 0
                }
            });
        }

        const targetIds = targetSections.map(s => s.section_id);
        const targetSemesterIds = targetSections.filter(s => (s.term_type || 'semester') !== 'yearly').map(s => s.section_id);
        const targetYearlyIds = targetSections.filter(s => s.term_type === 'yearly').map(s => s.section_id);

        // 1. Always clear home_room_id ONLY for selected target sections (never blindly zero student_strength)
        const [roomResult] = await db.query(
            `UPDATE sections SET home_room_id = NULL WHERE id IN (${targetIds.map(() => '?').join(',')})`,
            targetIds
        );

        // 2. Clear student_strength ONLY when explicitly requested AND NOT in a continuation (JAN - JUNE) session
        let semesterStrengthsCleared = 0;
        let yearlyStrengthsCleared = 0;

        if (!isContinuationSession && clear_semester_strength === true && targetSemesterIds.length > 0) {
            const [semRes] = await db.query(
                `UPDATE sections SET student_strength = 0 WHERE id IN (${targetSemesterIds.map(() => '?').join(',')})`,
                targetSemesterIds
            );
            semesterStrengthsCleared = semRes.affectedRows;
        }

        if (!isContinuationSession && clear_yearly_strength === true && targetYearlyIds.length > 0) {
            const [yrRes] = await db.query(
                `UPDATE sections SET student_strength = 0 WHERE id IN (${targetYearlyIds.map(() => '?').join(',')})`,
                targetYearlyIds
            );
            yearlyStrengthsCleared = yrRes.affectedRows;
        }

        const strengthsPreserved = targetIds.length - semesterStrengthsCleared - yearlyStrengthsCleared;

        // 3. Delete all teacher-subject allocations (section_subjects) for selected target sections
        const [allocResult] = await db.query(
            `DELETE FROM section_subjects WHERE section_id IN (${targetIds.map(() => '?').join(',')})`,
            targetIds
        );

        const details = {
            session_name: sessionName,
            session_cycle: resolvedCycle,
            is_continuation_session: isContinuationSession,
            include_yearly: Boolean(include_yearly),
            sections_processed: targetIds.length,
            yearly_sections_skipped: yearlySectionsSkipped,
            home_rooms_cleared: roomResult.affectedRows,
            allocations_deleted: allocResult.affectedRows,
            semester_strengths_cleared: semesterStrengthsCleared,
            yearly_strengths_cleared: yearlyStrengthsCleared,
            strengths_preserved: strengthsPreserved
        };

        await db.query('INSERT INTO audit_logs (user_id, action, table_name, new_value) VALUES (?, ?, ?, ?)',
            [req.user.id, 'reset_session_assignments', 'sections', JSON.stringify(details)]);

        res.json({
            success: true,
            message: `Reset complete for "${sessionName}": ${details.home_rooms_cleared} rooms & ${details.allocations_deleted} allocations cleared; ${details.strengths_preserved} strengths preserved${yearlySectionsSkipped > 0 ? `; ${yearlySectionsSkipped} Yearly-wise section(s) skipped/protected` : ''}.`,
            details
        });
    } catch (error) {
        next(error);
    }
};

// @route   GET /api/settings/analyze-duplicates
export const analyzeDuplicates = async (req, res, next) => {
    try {
        let duplicateCounts = {
            teachers: 0,
            classes: 0,
            timetable: 0
        };

        // 1. Count duplicate teachers
        const [teachersResult] = await db.query(`
            SELECT COUNT(t1.id) as count
            FROM teachers t1
            INNER JOIN teachers t2 
            WHERE t1.id > t2.id 
            AND t1.full_name = t2.full_name 
            AND t1.id NOT IN (SELECT teacher_id FROM timetable WHERE teacher_id IS NOT NULL)
        `);
        duplicateCounts.teachers = teachersResult[0]?.count || 0;

        // 2. Count duplicate classes
        const [classesResult] = await db.query(`
            SELECT COUNT(c1.id) as count
            FROM classes c1
            INNER JOIN classes c2 
            WHERE c1.id > c2.id 
            AND c1.program_name = c2.program_name 
            AND c1.semester = c2.semester
            AND (c1.department_id = c2.department_id OR (c1.department_id IS NULL AND c2.department_id IS NULL))
            AND c1.id NOT IN (SELECT class_id FROM sections WHERE class_id IS NOT NULL)
        `);
        duplicateCounts.classes = classesResult[0]?.count || 0;

        // 3. Count duplicate timetable entries
        const [timetableResult] = await db.query(`
            SELECT COUNT(t1.id) as count
            FROM timetable t1
            INNER JOIN timetable t2 
            WHERE t1.id > t2.id 
            AND t1.section_id = t2.section_id 
            AND t1.day_id = t2.day_id 
            AND t1.time_slot_id = t2.time_slot_id
        `);
        duplicateCounts.timetable = timetableResult[0]?.count || 0;

        const totalDuplicates = Object.values(duplicateCounts).reduce((a, b) => a + b, 0);

        res.json({ 
            success: true, 
            message: totalDuplicates > 0 ? `Found ${totalDuplicates} duplicate records.` : 'No duplicate records found.',
            details: duplicateCounts,
            total: totalDuplicates
        });
    } catch (error) {
        next(error);
    }
};

// @route   DELETE /api/settings/cleanup-duplicates
export const cleanupDuplicates = async (req, res, next) => {
    try {
        let deletedCounts = {
            teachers: 0,
            subjects: 0,
            classes: 0,
            timetable: 0
        };

        // 1. Cleanup duplicate teachers (same full_name, keep min id)
        // We only delete if they are not referenced in timetable (to avoid breaking constraints)
        const [teachersResult] = await db.query(`
            DELETE t1 FROM teachers t1
            INNER JOIN teachers t2 
            WHERE t1.id > t2.id 
            AND t1.full_name = t2.full_name 
            AND t1.id NOT IN (SELECT teacher_id FROM timetable WHERE teacher_id IS NOT NULL)
        `);
        deletedCounts.teachers = teachersResult.affectedRows;

        // Subjects cleanup removed as per user request to preserve duplicate subjects

        // 3. Cleanup duplicate classes (same program_name, semester)
        const [classesResult] = await db.query(`
            DELETE c1 FROM classes c1
            INNER JOIN classes c2 
            WHERE c1.id > c2.id 
            AND c1.program_name = c2.program_name 
            AND c1.semester = c2.semester
            AND (c1.department_id = c2.department_id OR (c1.department_id IS NULL AND c2.department_id IS NULL))
            AND c1.id NOT IN (SELECT class_id FROM sections WHERE class_id IS NOT NULL)
        `);
        deletedCounts.classes = classesResult.affectedRows;

        // 4. Cleanup duplicate timetable entries (same day, slot, section, room, etc.)
        const [timetableResult] = await db.query(`
            DELETE t1 FROM timetable t1
            INNER JOIN timetable t2 
            WHERE t1.id > t2.id 
            AND t1.section_id = t2.section_id 
            AND t1.day_id = t2.day_id 
            AND t1.time_slot_id = t2.time_slot_id
        `);
        deletedCounts.timetable = timetableResult.affectedRows;

        const totalDeleted = Object.values(deletedCounts).reduce((a, b) => a + b, 0);

        await db.query('INSERT INTO audit_logs (user_id, action, table_name, new_value) VALUES (?, ?, ?, ?)', 
            [req.user.id, 'cleanup_duplicates', 'system', JSON.stringify(deletedCounts)]);

        res.json({ 
            success: true, 
            message: totalDeleted > 0 ? `Cleaned up ${totalDeleted} duplicate records.` : 'No duplicate records found.',
            details: deletedCounts
        });
    } catch (error) {
        next(error);
    }
};

// @route   POST /api/settings/trigger-daily-notifications
export const triggerDailyNotifications = async (req, res, next) => {
    try {
        await NotificationService.sendDailyTimetableNotifications();
        res.json({ success: true, message: 'Daily timetable notifications triggered successfully.' });
    } catch (error) {
        next(error);
    }
};

// @route   GET /api/settings/sms-analytics
export const getSmsAnalytics = async (req, res, next) => {
    try {
        // Overall Counts (Filter out dummy Class Teacher and NONE phone placeholders)
        const [counts] = await db.query(`
            SELECT 
                COUNT(*) as total,
                SUM(CASE WHEN status IN ('SENT', 'DELIVERED') THEN 1 ELSE 0 END) as delivered,
                SUM(CASE WHEN status = 'FAILED' THEN 1 ELSE 0 END) as failed,
                SUM(CASE WHEN status = 'INVALID_NUMBER' THEN 1 ELSE 0 END) as invalid_numbers,
                SUM(CASE WHEN DATE(created_at) = CURDATE() THEN 1 ELSE 0 END) as total_today,
                SUM(CASE WHEN DATE(created_at) = CURDATE() AND status IN ('SENT', 'DELIVERED') THEN 1 ELSE 0 END) as delivered_today,
                SUM(CASE WHEN DATE(created_at) = CURDATE() AND status IN ('FAILED', 'INVALID_NUMBER') THEN 1 ELSE 0 END) as failed_today
            FROM sms_logs
            WHERE LOWER(COALESCE(faculty_name, '')) NOT LIKE '%class teacher%'
              AND recipient_phone != 'NONE'
        `);

        const summary = counts[0] || {
            total: 0, delivered: 0, failed: 0, invalid_numbers: 0,
            total_today: 0, delivered_today: 0, failed_today: 0
        };
        const total = Number(summary.total) || 0;
        const delivered = Number(summary.delivered) || 0;
        const successRate = total > 0 ? Math.round((delivered / total) * 100) : 100;

        // Department-wise delivery failure rates & totals
        // Use d.short_code for short department names (e.g., CSAE, AGST, Biotech, Electrical)
        const [deptBreakdown] = await db.query(`
            SELECT 
                COALESCE(s.department_id, 0) as department_id,
                COALESCE(NULLIF(d.short_code, ''), d.name, s.department_name, 'General / Admin') as department_name,
                COUNT(*) as total_sent,
                SUM(CASE WHEN s.status IN ('SENT', 'DELIVERED') THEN 1 ELSE 0 END) as delivered,
                SUM(CASE WHEN s.status = 'FAILED' THEN 1 ELSE 0 END) as failed,
                SUM(CASE WHEN s.status = 'INVALID_NUMBER' THEN 1 ELSE 0 END) as invalid_numbers,
                ROUND(
                    (SUM(CASE WHEN s.status IN ('FAILED', 'INVALID_NUMBER') THEN 1 ELSE 0 END) / COUNT(*)) * 100, 1
                ) as failure_rate
            FROM sms_logs s
            LEFT JOIN departments d ON s.department_id = d.id
            WHERE LOWER(COALESCE(s.faculty_name, '')) NOT LIKE '%class teacher%'
              AND s.recipient_phone != 'NONE'
            GROUP BY s.department_id, d.short_code, d.name, s.department_name
            ORDER BY failed DESC, invalid_numbers DESC, total_sent DESC
        `);

        // Faculty-wise failures hotspot (Exclude 'Class Teacher' and 'NONE' placeholder)
        const [facultyFailures] = await db.query(`
            SELECT 
                s.faculty_id,
                COALESCE(s.faculty_name, 'Unknown Faculty') as faculty_name,
                COALESCE(NULLIF(d.short_code, ''), d.name, s.department_name, 'General') as department_name,
                s.recipient_phone,
                COUNT(*) as failure_count,
                SUM(CASE WHEN s.status = 'INVALID_NUMBER' THEN 1 ELSE 0 END) as invalid_count,
                MAX(s.error_message) as latest_error,
                MAX(s.created_at) as last_attempt
            FROM sms_logs s
            LEFT JOIN departments d ON s.department_id = d.id
            WHERE s.status IN ('FAILED', 'INVALID_NUMBER')
              AND LOWER(COALESCE(s.faculty_name, '')) NOT LIKE '%class teacher%'
              AND s.recipient_phone != 'NONE'
            GROUP BY s.faculty_id, s.faculty_name, d.short_code, d.name, s.department_name, s.recipient_phone
            ORDER BY failure_count DESC
            LIMIT 15
        `);

        // Failure Reasons Breakdown
        const [failureReasons] = await db.query(`
            SELECT 
                status,
                COALESCE(error_message, 'Unknown Error') as error_message,
                COUNT(*) as count
            FROM sms_logs
            WHERE status IN ('FAILED', 'INVALID_NUMBER')
              AND LOWER(COALESCE(faculty_name, '')) NOT LIKE '%class teacher%'
              AND recipient_phone != 'NONE'
            GROUP BY status, error_message
            ORDER BY count DESC
            LIMIT 10
        `);

        // 7-Day Trend
        const [trend] = await db.query(`
            SELECT 
                DATE_FORMAT(created_at, '%Y-%m-%d') as log_date,
                COUNT(*) as total,
                SUM(CASE WHEN status IN ('SENT', 'DELIVERED') THEN 1 ELSE 0 END) as delivered,
                SUM(CASE WHEN status IN ('FAILED', 'INVALID_NUMBER') THEN 1 ELSE 0 END) as failed
            FROM sms_logs
            WHERE created_at >= DATE_SUB(CURDATE(), INTERVAL 7 DAY)
              AND LOWER(COALESCE(faculty_name, '')) NOT LIKE '%class teacher%'
              AND recipient_phone != 'NONE'
            GROUP BY DATE_FORMAT(created_at, '%Y-%m-%d')
            ORDER BY log_date ASC
        `);

        res.json({
            success: true,
            data: {
                summary: {
                    ...summary,
                    successRate
                },
                deptBreakdown,
                facultyFailures,
                failureReasons,
                trend
            }
        });
    } catch (error) {
        next(error);
    }
};

// @route   GET /api/settings/sms-logs
export const getSmsLogs = async (req, res, next) => {
    try {
        const {
            status,
            channel,
            department_id,
            message_type,
            search,
            startDate,
            endDate,
            page = 1,
            limit = 20
        } = req.query;

        let query = `
            SELECT 
                s.*,
                COALESCE(NULLIF(d.short_code, ''), d.name, s.department_name, 'General') as department_short_name
            FROM sms_logs s
            LEFT JOIN departments d ON s.department_id = d.id
            WHERE 1=1
              AND LOWER(COALESCE(s.faculty_name, '')) NOT LIKE '%class teacher%'
              AND s.recipient_phone != 'NONE'
        `;
        let countQuery = `
            SELECT COUNT(*) as total 
            FROM sms_logs s
            LEFT JOIN departments d ON s.department_id = d.id
            WHERE 1=1
              AND LOWER(COALESCE(s.faculty_name, '')) NOT LIKE '%class teacher%'
              AND s.recipient_phone != 'NONE'
        `;
        const params = [];
        const countParams = [];

        if (status && status !== 'ALL') {
            query += ' AND s.status = ?';
            countQuery += ' AND s.status = ?';
            params.push(status);
            countParams.push(status);
        }

        if (channel && channel !== 'ALL') {
            query += ' AND s.channel = ?';
            countQuery += ' AND s.channel = ?';
            params.push(channel);
            countParams.push(channel);
        }

        if (department_id && department_id !== 'ALL') {
            query += ' AND s.department_id = ?';
            countQuery += ' AND s.department_id = ?';
            params.push(department_id);
            countParams.push(department_id);
        }

        if (message_type && message_type !== 'ALL') {
            query += ' AND s.message_type = ?';
            countQuery += ' AND s.message_type = ?';
            params.push(message_type);
            countParams.push(message_type);
        }

        if (search) {
            const searchTerm = `%${search}%`;
            query += ' AND (s.recipient_phone LIKE ? OR s.faculty_name LIKE ? OR s.message_content LIKE ? OR s.department_name LIKE ? OR d.short_code LIKE ?)';
            countQuery += ' AND (s.recipient_phone LIKE ? OR s.faculty_name LIKE ? OR s.message_content LIKE ? OR s.department_name LIKE ? OR d.short_code LIKE ?)';
            params.push(searchTerm, searchTerm, searchTerm, searchTerm, searchTerm);
            countParams.push(searchTerm, searchTerm, searchTerm, searchTerm, searchTerm);
        }

        if (startDate) {
            query += ' AND DATE(s.created_at) >= ?';
            countQuery += ' AND DATE(s.created_at) >= ?';
            params.push(startDate);
            countParams.push(startDate);
        }

        if (endDate) {
            query += ' AND DATE(s.created_at) <= ?';
            countQuery += ' AND DATE(s.created_at) <= ?';
            params.push(endDate);
            countParams.push(endDate);
        }

        const [countResult] = await db.query(countQuery, countParams);
        const total = countResult[0]?.total || 0;

        const offset = (parseInt(page) - 1) * parseInt(limit);
        query += ' ORDER BY s.created_at DESC LIMIT ? OFFSET ?';
        params.push(parseInt(limit), parseInt(offset));

        const [logs] = await db.query(query, params);

        res.json({
            success: true,
            data: logs,
            pagination: {
                total,
                page: parseInt(page),
                limit: parseInt(limit),
                pages: Math.ceil(total / parseInt(limit))
            }
        });
    } catch (error) {
        next(error);
    }
};

// @route   POST /api/settings/sms-logs/:id/retry
export const retrySmsLog = async (req, res, next) => {
    try {
        const { id } = req.params;
        const [rows] = await db.query('SELECT * FROM sms_logs WHERE id = ?', [id]);
        if (rows.length === 0) {
            return res.status(404).json({ success: false, message: 'Message log entry not found' });
        }

        const log = rows[0];
        let result;

        if (log.channel === 'WHATSAPP') {
            result = await NotificationService.sendRenflairWhatsapp(log.recipient_phone, log.message_content, {
                faculty_id: log.faculty_id,
                faculty_name: log.faculty_name,
                department_id: log.department_id,
                department_name: log.department_name,
                timetable_id: log.timetable_id,
                alert_date: log.alert_date,
                message_type: log.message_type,
                channel: 'WHATSAPP'
            });
        } else {
            result = await NotificationService.sendRenflairSms(log.recipient_phone, log.message_content, {
                faculty_id: log.faculty_id,
                faculty_name: log.faculty_name,
                department_id: log.department_id,
                department_name: log.department_name,
                timetable_id: log.timetable_id,
                alert_date: log.alert_date,
                message_type: log.message_type,
                channel: 'SMS'
            });
        }

        res.json({
            success: result.success,
            message: result.success 
                ? `${log.channel === 'WHATSAPP' ? 'WhatsApp' : 'SMS'} resent successfully.` 
                : (result.message || 'Retry delivery failed.'),
            result
        });
    } catch (error) {
        next(error);
    }
};

// @route   POST /api/settings/trigger-pre-class-alerts
export const triggerPreClassAlerts = async (req, res, next) => {
    try {
        const { testTime } = req.body;
        const stats = await NotificationService.checkAndSendUpcomingClassAlerts(testTime || null);
        res.json({
            success: true,
            message: '10-minute pre-class alert check completed.',
            stats
        });
    } catch (error) {
        next(error);
    }
};

// @route   POST /api/settings/regenerate-ns2-key
export const regenerateNs2ApiKey = async (req, res, next) => {
    try {
        const newKey = `aksu_ns2_${crypto.randomBytes(20).toString('hex')}`;
        const [existing] = await db.query("SELECT id FROM settings WHERE setting_key = 'ns2_api_key' LIMIT 1");
        if (existing.length > 0) {
            await db.query("UPDATE settings SET setting_value = ? WHERE setting_key = 'ns2_api_key'", [newKey]);
        } else {
            await db.query("INSERT INTO settings (setting_key, setting_value) VALUES ('ns2_api_key', ?)", [newKey]);
        }
        await db.query(
            `INSERT INTO audit_logs (user_id, action, table_name, new_value) VALUES (?, ?, ?, ?)`,
            [req.user.id, 'regenerate_ns2_api_key', 'settings', JSON.stringify({ updated: true })]
        );
        res.json({ success: true, api_key: newKey, message: 'NS2 API key regenerated successfully.' });
    } catch (error) {
        next(error);
    }
};
