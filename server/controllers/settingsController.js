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
        const scopedDeptId = req.departmentId || (req.query.department_id ? Number(req.query.department_id) : null);
        let duplicateCounts = {
            teachers: 0,
            classes: 0,
            timetable: 0
        };

        // 1. Count duplicate teachers (scoped to department when dept user/faculty runs)
        const [teachersResult] = await db.query(
            `SELECT COUNT(t1.id) as count
             FROM teachers t1
             INNER JOIN teachers t2
               ON t1.id > t2.id
              AND t1.full_name = t2.full_name
             WHERE t1.id NOT IN (SELECT teacher_id FROM timetable WHERE teacher_id IS NOT NULL)
               ${scopedDeptId ? 'AND t1.department_id = ? AND t2.department_id = ?' : ''}`,
            scopedDeptId ? [scopedDeptId, scopedDeptId] : []
        );
        duplicateCounts.teachers = teachersResult[0]?.count || 0;

        // 2. Count duplicate classes
        const [classesResult] = await db.query(
            `SELECT COUNT(c1.id) as count
             FROM classes c1
             INNER JOIN classes c2
               ON c1.id > c2.id
              AND c1.program_name = c2.program_name
              AND c1.semester = c2.semester
              AND c1.session_id = c2.session_id
              AND (c1.department_id = c2.department_id OR (c1.department_id IS NULL AND c2.department_id IS NULL))
             WHERE c1.id NOT IN (SELECT class_id FROM sections WHERE class_id IS NOT NULL)
               ${scopedDeptId ? 'AND c1.department_id = ?' : ''}`,
            scopedDeptId ? [scopedDeptId] : []
        );
        duplicateCounts.classes = classesResult[0]?.count || 0;

        // 3. Count duplicate timetable entries
        const [timetableResult] = await db.query(
            `SELECT COUNT(t1.id) as count
             FROM timetable t1
             INNER JOIN timetable t2
               ON t1.id > t2.id
              AND t1.session_id = t2.session_id
              AND t1.section_id = t2.section_id
              AND t1.day_id = t2.day_id
              AND t1.time_slot_id = t2.time_slot_id
              AND t1.status = 'active' AND t2.status = 'active'
             ${scopedDeptId ? 'JOIN sections sec1 ON t1.section_id = sec1.id JOIN classes c1 ON sec1.class_id = c1.id WHERE c1.department_id = ?' : ''}`,
            scopedDeptId ? [scopedDeptId] : []
        );
        duplicateCounts.timetable = timetableResult[0]?.count || 0;

        const totalDuplicates = Object.values(duplicateCounts).reduce((a, b) => a + b, 0);

        res.json({ 
            success: true, 
            scoped_department_id: scopedDeptId,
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
        const scopedDeptId = req.departmentId || (req.query.department_id ? Number(req.query.department_id) : null);
        let deletedCounts = {
            teachers: 0,
            subjects: 0,
            classes: 0,
            timetable: 0
        };

        // 1. Cleanup duplicate teachers (same full_name, keep min id, safely unreferenced)
        const [teachersResult] = await db.query(
            `DELETE t1 FROM teachers t1
             INNER JOIN teachers t2
               ON t1.id > t2.id
              AND t1.full_name = t2.full_name
             WHERE t1.id NOT IN (SELECT teacher_id FROM timetable WHERE teacher_id IS NOT NULL)
               ${scopedDeptId ? 'AND t1.department_id = ? AND t2.department_id = ?' : ''}`,
            scopedDeptId ? [scopedDeptId, scopedDeptId] : []
        );
        deletedCounts.teachers = teachersResult.affectedRows;

        // 3. Cleanup duplicate classes (same program_name, semester, session_id, dept)
        const [classesResult] = await db.query(
            `DELETE c1 FROM classes c1
             INNER JOIN classes c2
               ON c1.id > c2.id
              AND c1.program_name = c2.program_name
              AND c1.semester = c2.semester
              AND c1.session_id = c2.session_id
              AND (c1.department_id = c2.department_id OR (c1.department_id IS NULL AND c2.department_id IS NULL))
             WHERE c1.id NOT IN (SELECT class_id FROM sections WHERE class_id IS NOT NULL)
               ${scopedDeptId ? 'AND c1.department_id = ?' : ''}`,
            scopedDeptId ? [scopedDeptId] : []
        );
        deletedCounts.classes = classesResult.affectedRows;

        // 4. Cleanup duplicate timetable entries (same session, day, slot, section)
        const [timetableResult] = await db.query(
            `DELETE t1 FROM timetable t1
             INNER JOIN timetable t2
               ON t1.id > t2.id
              AND t1.session_id = t2.session_id
              AND t1.section_id = t2.section_id
              AND t1.day_id = t2.day_id
              AND t1.time_slot_id = t2.time_slot_id
              AND t1.status = 'active' AND t2.status = 'active'
             ${scopedDeptId ? 'JOIN sections sec1 ON t1.section_id = sec1.id JOIN classes c1 ON sec1.class_id = c1.id WHERE c1.department_id = ?' : ''}`,
            scopedDeptId ? [scopedDeptId] : []
        );
        deletedCounts.timetable = timetableResult.affectedRows;

        const totalDeleted = Object.values(deletedCounts).reduce((a, b) => a + b, 0);

        await db.query('INSERT INTO audit_logs (user_id, action, table_name, new_value) VALUES (?, ?, ?, ?)', 
            [req.user.id, 'cleanup_duplicates', 'system', JSON.stringify({ ...deletedCounts, department_id: scopedDeptId })]);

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

// ═══════════════════════════════════════════════════════════════════════════════
// AI SUGGESTIONS, ANALYTICS & TREND ENGINE
// ═══════════════════════════════════════════════════════════════════════════════

const resolveAiScope = async (req) => {
    const scopedDeptId = req.departmentId || (req.query.department_id ? Number(req.query.department_id) : null);
    let sessionId = req.query.session_id ? Number(req.query.session_id) : null;
    let sessionName = '';
    if (sessionId) {
        const [rows] = await db.query('SELECT id, name FROM academic_sessions WHERE id = ? LIMIT 1', [sessionId]);
        sessionName = rows[0]?.name || '';
    } else {
        const [rows] = await db.query('SELECT id, name FROM academic_sessions ORDER BY is_active DESC, id DESC LIMIT 1');
        sessionId = rows[0]?.id || null;
        sessionName = rows[0]?.name || '';
    }
    return { scopedDeptId, sessionId, sessionName };
};

const saveAndFetchAiTrend = async (analysisType, deptId, sessionId, userId, scoreMetric, issueCount, totalScanned, summaryObj) => {
    try {
        await db.query(
            `INSERT INTO ai_analysis_runs (analysis_type, department_id, session_id, user_id, score_metric, issue_count, total_scanned, summary_json)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            [analysisType, deptId || null, sessionId || null, userId || null, Number(scoreMetric || 0), Number(issueCount || 0), Number(totalScanned || 0), JSON.stringify(summaryObj || {})]
        );
        const [trendRows] = await db.query(
            `SELECT r.id, r.score_metric, r.issue_count, r.total_scanned, r.created_at, u.username as run_by
             FROM ai_analysis_runs r
             LEFT JOIN users u ON r.user_id = u.id
             WHERE r.analysis_type = ?
               AND ${deptId ? 'r.department_id = ?' : 'r.department_id IS NULL'}
             ORDER BY r.created_at DESC
             LIMIT 12`,
            deptId ? [analysisType, deptId] : [analysisType]
        );
        return trendRows.reverse();
    } catch (e) {
        return [];
    }
};

// @route   GET /api/settings/ai/trends
export const getAiAnalysisTrends = async (req, res, next) => {
    try {
        const scopedDeptId = req.departmentId || (req.query.department_id ? Number(req.query.department_id) : null);
        const types = ['class_merge', 'micro_optimization', 'room_reallocation'];
        const trends = {};
        for (const t of types) {
            try {
                const [rows] = await db.query(
                    `SELECT r.id, r.score_metric, r.issue_count, r.total_scanned, r.created_at, u.username as run_by
                     FROM ai_analysis_runs r
                     LEFT JOIN users u ON r.user_id = u.id
                     WHERE r.analysis_type = ?
                       AND ${scopedDeptId ? 'r.department_id = ?' : 'r.department_id IS NULL'}
                     ORDER BY r.created_at DESC
                     LIMIT 10`,
                    scopedDeptId ? [t, scopedDeptId] : [t]
                );
                trends[t] = rows.reverse();
            } catch {
                trends[t] = [];
            }
        }
        res.json({ success: true, data: trends });
    } catch (error) {
        next(error);
    }
};

// @route   GET /api/settings/ai/class-merge-analysis
export const runClassMergeAnalysis = async (req, res, next) => {
    try {
        const { scopedDeptId, sessionId, sessionName } = await resolveAiScope(req);
        if (!sessionId) return res.json({ success: true, summary: { score: 100, total_scanned: 0, merge_candidates: 0, split_candidates: 0, est_slots_saved: 0 }, recommendations: [], trend: [] });

        const [sections] = await db.query(
            `SELECT sec.id as section_id, sec.section_name, sec.student_strength, sec.merge_group_id,
                    c.id as class_id, c.department_id, c.program_name, c.semester, c.term_type,
                    d.short_code as department_code, d.name as department_name
             FROM sections sec
             JOIN classes c ON sec.class_id = c.id
             LEFT JOIN departments d ON c.department_id = d.id
             WHERE c.session_id = ? AND c.is_active = 1
               ${scopedDeptId ? 'AND c.department_id = ?' : ''}
             ORDER BY d.short_code ASC, c.semester ASC, c.program_name ASC, sec.section_name ASC`,
            scopedDeptId ? [sessionId, scopedDeptId] : [sessionId]
        );

        const sectionIds = sections.map(s => s.section_id);
        const subjMap = new Map(); // section_id -> Map(subject_id -> { name, code, l_credit })
        if (sectionIds.length > 0) {
            const [allocRows] = await db.query(
                `SELECT ss.section_id, ss.subject_id, sub.full_name, sub.short_code, sub.l_credit, sub.t_credit, ss.allocation_type
                 FROM section_subjects ss
                 JOIN subjects sub ON ss.subject_id = sub.id
                 WHERE ss.section_id IN (?)`,
                [sectionIds]
            );
            allocRows.forEach(a => {
                if (!subjMap.has(a.section_id)) subjMap.set(a.section_id, new Map());
                subjMap.get(a.section_id).set(a.subject_id, { name: a.full_name, code: a.short_code, credits: (Number(a.l_credit || 0) + Number(a.t_credit || 0)) || 1 });
            });
        }

        const [capRows] = await db.query(
            `SELECT MAX(capacity) as max_cap FROM rooms WHERE is_active = 1 AND room_type IN ('theory', 'hall') ${scopedDeptId ? 'AND (department_id IS NULL OR department_id = ?)' : ''}`,
            scopedDeptId ? [scopedDeptId] : []
        );
        const maxTheoryCap = Math.max(60, Number(capRows[0]?.max_cap || 80));

        const unmergedSections = sections.filter(s => !s.merge_group_id);
        const recommendations = [];

        // Check Split Candidates (single class bigger than largest available classroom)
        for (const sec of sections) {
            if (Number(sec.student_strength || 0) > maxTheoryCap) {
                recommendations.push({
                    type: 'SPLIT',
                    department_code: sec.department_code || 'DEPT',
                    semester: sec.semester,
                    class_label: `${sec.semester || ''} ${sec.program_name}${sec.section_name && sec.section_name !== 'A' ? ` (${sec.section_name})` : ''}`.trim(),
                    partner_label: 'Split into B1 / B2',
                    overlap_pct: 100,
                    combined_strength: sec.student_strength,
                    max_capacity: maxTheoryCap,
                    est_slots_saved: 0,
                    reason: `Strength (${sec.student_strength}) exceeds largest classroom capacity (${maxTheoryCap}).`
                });
            }
        }

        // Check Merge Candidates (same dept + same semester, unmerged, >=2 shared subjects and combined strength fits largest room)
        const groups = new Map();
        for (const sec of unmergedSections) {
            const gKey = `${sec.department_id}_${sec.semester}`;
            if (!groups.has(gKey)) groups.set(gKey, []);
            groups.get(gKey).push(sec);
        }

        let estSlotsSaved = 0;
        for (const [, grp] of groups.entries()) {
            for (let i = 0; i < grp.length; i++) {
                for (let j = i + 1; j < grp.length; j++) {
                    const a = grp[i];
                    const b = grp[j];
                    const setA = subjMap.get(a.section_id) || new Map();
                    const setB = subjMap.get(b.section_id) || new Map();
                    if (setA.size === 0 || setB.size === 0) continue;

                    const common = [];
                    let savedForPair = 0;
                    for (const [subId, info] of setA.entries()) {
                        if (setB.has(subId)) {
                            common.push(info.code || info.name);
                            savedForPair += Math.max(1, info.credits);
                        }
                    }
                    const minSize = Math.min(setA.size, setB.size);
                    const overlapPct = Math.round((common.length / Math.max(1, minSize)) * 100);
                    const combinedStrength = Number(a.student_strength || 0) + Number(b.student_strength || 0);

                    if ((common.length >= 2 || overlapPct >= 50) && combinedStrength <= maxTheoryCap) {
                        estSlotsSaved += savedForPair;
                        const labelA = `${a.semester || ''} ${a.program_name}${a.section_name && a.section_name !== 'A' ? ` (${a.section_name})` : ''}`.trim();
                        const labelB = `${b.semester || ''} ${b.program_name}${b.section_name && b.section_name !== 'A' ? ` (${b.section_name})` : ''}`.trim();
                        recommendations.push({
                            type: 'MERGE',
                            department_code: a.department_code || 'DEPT',
                            semester: a.semester,
                            class_label: labelA,
                            partner_label: labelB,
                            common_subjects: common.slice(0, 6),
                            overlap_pct: overlapPct,
                            combined_strength: combinedStrength,
                            max_capacity: maxTheoryCap,
                            est_slots_saved: savedForPair,
                            reason: `${common.length} common subject(s) (${overlapPct}% overlap), combined strength ${combinedStrength}/${maxTheoryCap}.`
                        });
                    }
                }
            }
        }

        const mergeCount = recommendations.filter(r => r.type === 'MERGE').length;
        const splitCount = recommendations.filter(r => r.type === 'SPLIT').length;
        const score = Math.max(0, Math.min(100, Math.round(100 - (recommendations.length / Math.max(1, sections.length)) * 45)));

        const summary = {
            session_name: sessionName,
            score,
            total_scanned: sections.length,
            already_merged: sections.filter(s => Boolean(s.merge_group_id)).length,
            merge_candidates: mergeCount,
            split_candidates: splitCount,
            est_slots_saved: estSlotsSaved,
            max_theory_capacity: maxTheoryCap
        };

        const trend = await saveAndFetchAiTrend('class_merge', scopedDeptId, sessionId, req.user.id, score, recommendations.length, sections.length, summary);
        res.json({ success: true, summary, recommendations: recommendations.slice(0, 100), trend });
    } catch (error) {
        next(error);
    }
};

// @route   GET /api/settings/ai/micro-optimizations
export const runMicroOptimizationAnalysis = async (req, res, next) => {
    try {
        const { scopedDeptId, sessionId, sessionName } = await resolveAiScope(req);
        if (!sessionId) return res.json({ success: true, summary: { score: 100, total_scanned: 0, faculty_gaps: 0, student_gaps: 0, sparse_days: 0 }, recommendations: [], trend: [] });

        const [entries] = await db.query(
            `SELECT t.id, t.section_id, t.teacher_id, t.day_id, t.time_slot_id, t.subject_id,
                    d.name as day_name, d.day_order,
                    ts.slot_order, ts.start_time, ts.end_time, ts.slot_type,
                    tch.full_name as teacher_name, tch.short_name as teacher_short_name,
                    c.program_name, c.semester, sec.section_name, dept.short_code as department_code,
                    sub.short_code as subject_code
             FROM timetable t
             JOIN sections sec ON t.section_id = sec.id
             JOIN classes c ON sec.class_id = c.id
             LEFT JOIN departments dept ON c.department_id = dept.id
             LEFT JOIN teachers tch ON t.teacher_id = tch.id
             JOIN subjects sub ON t.subject_id = sub.id
             JOIN days d ON t.day_id = d.id
             JOIN time_slots ts ON t.time_slot_id = ts.id
             WHERE t.session_id = ? AND t.status = 'active' AND ts.slot_type != 'break'
               ${scopedDeptId ? 'AND c.department_id = ?' : ''}`,
            scopedDeptId ? [sessionId, scopedDeptId] : [sessionId]
        );

        const [allSlots] = await db.query(
            `SELECT DISTINCT slot_order, start_time, end_time
             FROM time_slots
             WHERE slot_type != 'break'
             ORDER BY slot_order ASC`
        );
        const lectureOrders = allSlots.map(s => Number(s.slot_order));

        const recommendations = [];
        let facultyGaps = 0;
        let studentGaps = 0;
        let sparseDays = 0;

        // 1. Faculty idle gap scan (per teacher per day)
        const byTeacherDay = new Map();
        for (const e of entries) {
            if (!e.teacher_id || /class\s*teacher/i.test(e.teacher_name || '')) continue;
            const k = `${e.teacher_id}_${e.day_id}`;
            if (!byTeacherDay.has(k)) byTeacherDay.set(k, []);
            byTeacherDay.get(k).push(e);
        }
        for (const [, list] of byTeacherDay.entries()) {
            const orders = [...new Set(list.map(x => Number(x.slot_order)))].sort((a, b) => a - b);
            if (orders.length < 2) continue;
            const minO = orders[0];
            const maxO = orders[orders.length - 1];
            const missingOrders = lectureOrders.filter(o => o > minO && o < maxO && !orders.includes(o));
            if (missingOrders.length > 0) {
                facultyGaps += missingOrders.length;
                recommendations.push({
                    type: 'FACULTY_GAP',
                    department_code: list[0].department_code || 'DEPT',
                    target_name: `${list[0].teacher_name} (${list[0].teacher_short_name || ''})`,
                    day_name: list[0].day_name,
                    class_count: orders.length,
                    gap_count: missingOrders.length,
                    gap_periods: missingOrders.map(o => `P${o}`).join(', '),
                    suggestion: `Faculty has ${missingOrders.length} idle period(s) (${missingOrders.map(o => `P${o}`).join(', ')}) between classes; move ${orders.length <= 2 ? 'earlier/later' : 'edge class'} adjacent.`
                });
            }
        }

        // 2. Student section gaps & sparse 1-slot days
        const bySectionDay = new Map();
        for (const e of entries) {
            const k = `${e.section_id}_${e.day_id}`;
            if (!bySectionDay.has(k)) bySectionDay.set(k, []);
            bySectionDay.get(k).push(e);
        }
        for (const [, list] of bySectionDay.entries()) {
            const orders = [...new Set(list.map(x => Number(x.slot_order)))].sort((a, b) => a - b);
            const clsLabel = `${list[0].semester || ''} ${list[0].program_name}${list[0].section_name && list[0].section_name !== 'A' ? ` (${list[0].section_name})` : ''}`.trim();
            if (orders.length === 1) {
                sparseDays++;
                recommendations.push({
                    type: 'SPARSE_DAY',
                    department_code: list[0].department_code || 'DEPT',
                    target_name: clsLabel,
                    day_name: list[0].day_name,
                    class_count: 1,
                    gap_count: 1,
                    gap_periods: `Only P${orders[0]}`,
                    suggestion: `Single-class day (${list[0].subject_code}). Consolidate onto another active day or fill with Self Learning / Library.`
                });
                continue;
            }
            const minO = orders[0];
            const maxO = orders[orders.length - 1];
            const missingOrders = lectureOrders.filter(o => o > minO && o < maxO && !orders.includes(o));
            if (missingOrders.length > 0) {
                studentGaps += missingOrders.length;
                recommendations.push({
                    type: 'STUDENT_GAP',
                    department_code: list[0].department_code || 'DEPT',
                    target_name: clsLabel,
                    day_name: list[0].day_name,
                    class_count: orders.length,
                    gap_count: missingOrders.length,
                    gap_periods: missingOrders.map(o => `P${o}`).join(', '),
                    suggestion: `Students wait during free period(s) ${missingOrders.map(o => `P${o}`).join(', ')}; pull adjacent class inward or assign Library / Remedial.`
                });
            }
        }

        const totalScheduleBlocks = Math.max(1, bySectionDay.size);
        const totalIssues = recommendations.length;
        const score = Math.max(0, Math.min(100, Math.round(100 - ((studentGaps * 2 + sparseDays * 2 + facultyGaps) / Math.max(1, totalScheduleBlocks + byTeacherDay.size)) * 35)));

        const summary = {
            session_name: sessionName,
            score,
            total_scanned: entries.length,
            faculty_gaps: facultyGaps,
            student_gaps: studentGaps,
            sparse_days: sparseDays
        };

        const trend = await saveAndFetchAiTrend('micro_optimization', scopedDeptId, sessionId, req.user.id, score, totalIssues, entries.length, summary);
        res.json({ success: true, summary, recommendations: recommendations.slice(0, 120), trend });
    } catch (error) {
        next(error);
    }
};

// @route   GET /api/settings/ai/room-reallocation
export const runRoomReallocationAnalysis = async (req, res, next) => {
    try {
        const { scopedDeptId, sessionId, sessionName } = await resolveAiScope(req);
        if (!sessionId) return res.json({ success: true, summary: { score: 100, total_scanned: 0, underutilized: 0, overcrowded: 0, building_mismatch: 0 }, recommendations: [], trend: [] });

        const [entries] = await db.query(
            `SELECT t.id, t.section_id, t.room_id, t.day_id, t.time_slot_id, t.lab_group_id,
                    r.room_number, r.capacity as room_capacity, r.room_type, r.building_id as room_building_id,
                    rb.name as room_building_name,
                    sec.student_strength, sec.section_name,
                    c.program_name, c.semester, COALESCE(c.building_id, d.building_id) as class_building_id,
                    cb.name as class_building_name, d.short_code as department_code,
                    d_day.name as day_name, ts.slot_order, ts.start_time
             FROM timetable t
             JOIN rooms r ON t.room_id = r.id
             LEFT JOIN buildings rb ON r.building_id = rb.id
             JOIN sections sec ON t.section_id = sec.id
             JOIN classes c ON sec.class_id = c.id
             LEFT JOIN departments d ON c.department_id = d.id
             LEFT JOIN buildings cb ON COALESCE(c.building_id, d.building_id) = cb.id
             JOIN days d_day ON t.day_id = d_day.id
             JOIN time_slots ts ON t.time_slot_id = ts.id
             WHERE t.session_id = ? AND t.status = 'active' AND t.room_id IS NOT NULL
               ${scopedDeptId ? 'AND c.department_id = ?' : ''}`,
            scopedDeptId ? [sessionId, scopedDeptId] : [sessionId]
        );

        const [allRooms] = await db.query(
            `SELECT r.id, r.room_number, r.capacity, r.room_type, r.building_id, r.department_id, b.name as building_name
             FROM rooms r
             LEFT JOIN buildings b ON r.building_id = b.id
             WHERE r.is_active = 1 AND r.room_type != 'office' AND r.is_office = 0`
        );

        // Track ALL occupied rooms globally for this session so swap suggestions are genuinely conflict-free
        const [occupiedAll] = await db.query(
            `SELECT DISTINCT room_id, day_id, time_slot_id
             FROM timetable
             WHERE session_id = ? AND status = 'active' AND room_id IS NOT NULL`,
            [sessionId]
        );
        const occupiedSet = new Set(occupiedAll.map(o => `${o.room_id}_${o.day_id}_${o.time_slot_id}`));

        // Group merged classes sharing one room+day+slot
        const roomSlotGroups = new Map();
        for (const e of entries) {
            const k = `${e.room_id}_${e.day_id}_${e.time_slot_id}`;
            if (!roomSlotGroups.has(k)) roomSlotGroups.set(k, []);
            roomSlotGroups.get(k).push(e);
        }

        const recommendations = [];
        let underutilized = 0;
        let overcrowded = 0;
        let buildingMismatch = 0;
        let utilSum = 0;
        let utilCount = 0;

        for (const [, grp] of roomSlotGroups.entries()) {
            const rep = grp[0];
            const totalStudents = grp.reduce((s, item) => s + Number(item.student_strength || 0), 0);
            const cap = Number(rep.room_capacity || 0);
            if (cap <= 0 || totalStudents <= 0) continue;

            const utilPct = Math.round((totalStudents / cap) * 100);
            utilSum += Math.min(100, utilPct);
            utilCount++;

            const classLabel = grp
                .map(g => `${g.semester || ''} ${g.program_name}${g.section_name && g.section_name !== 'A' ? ` (${g.section_name})` : ''}`.trim())
                .join(' + ');

            const isLabRoom = rep.room_type === 'lab';
            const compatibleRooms = allRooms.filter(r =>
                r.id !== rep.room_id &&
                !occupiedSet.has(`${r.id}_${rep.day_id}_${rep.time_slot_id}`) &&
                (isLabRoom ? r.room_type === 'lab' : ['theory', 'hall'].includes(r.room_type))
            );

            if (totalStudents > cap) {
                overcrowded++;
                const bigger = compatibleRooms
                    .filter(r => r.capacity >= totalStudents)
                    .sort((a, b) => (Number(a.building_id) === Number(rep.class_building_id) ? 0 : 1) - (Number(b.building_id) === Number(rep.class_building_id) ? 0 : 1) || a.capacity - b.capacity)[0];
                recommendations.push({
                    type: 'OVERCROWDED',
                    department_code: rep.department_code || 'DEPT',
                    class_label: classLabel,
                    day_slot: `${rep.day_name} P${rep.slot_order} (${String(rep.start_time).slice(0, 5)})`,
                    current_room: `${rep.room_number} (Cap: ${cap})`,
                    student_strength: totalStudents,
                    utilization_pct: utilPct,
                    suggested_room: bigger ? `${bigger.room_number} (Cap: ${bigger.capacity}, ${bigger.building_name || ''})` : 'Split batch or assign larger hall'
                });
            } else if (cap >= 45 && utilPct < 45) {
                underutilized++;
                const smaller = compatibleRooms
                    .filter(r => r.capacity >= totalStudents && r.capacity < cap)
                    .sort((a, b) => (Number(a.building_id) === Number(rep.class_building_id) ? 0 : 1) - (Number(b.building_id) === Number(rep.class_building_id) ? 0 : 1) || b.capacity - a.capacity)[0];
                recommendations.push({
                    type: 'OVER_SIZED',
                    department_code: rep.department_code || 'DEPT',
                    class_label: classLabel,
                    day_slot: `${rep.day_name} P${rep.slot_order} (${String(rep.start_time).slice(0, 5)})`,
                    current_room: `${rep.room_number} (Cap: ${cap})`,
                    student_strength: totalStudents,
                    utilization_pct: utilPct,
                    suggested_room: smaller ? `${smaller.room_number} (Cap: ${smaller.capacity}, ${smaller.building_name || ''})` : 'Swap with larger class'
                });
            } else if (rep.class_building_id && rep.room_building_id && Number(rep.class_building_id) !== Number(rep.room_building_id)) {
                buildingMismatch++;
                const homeBldgRoom = compatibleRooms
                    .filter(r => Number(r.building_id) === Number(rep.class_building_id) && r.capacity >= totalStudents)
                    .sort((a, b) => a.capacity - b.capacity)[0];
                recommendations.push({
                    type: 'BUILDING_MISMATCH',
                    department_code: rep.department_code || 'DEPT',
                    class_label: classLabel,
                    day_slot: `${rep.day_name} P${rep.slot_order} (${String(rep.start_time).slice(0, 5)})`,
                    current_room: `${rep.room_number} (${rep.room_building_name || 'Other Block'})`,
                    student_strength: totalStudents,
                    utilization_pct: utilPct,
                    suggested_room: homeBldgRoom ? `${homeBldgRoom.room_number} (${homeBldgRoom.building_name || 'Home Block'}, Cap: ${homeBldgRoom.capacity})` : `Move to ${rep.class_building_name || 'home building'}`
                });
            }
        }

        const avgUtilPct = utilCount > 0 ? Math.round(utilSum / utilCount) : 100;
        const summary = {
            session_name: sessionName,
            score: avgUtilPct,
            total_scanned: roomSlotGroups.size,
            underutilized,
            overcrowded,
            building_mismatch: buildingMismatch
        };

        const trend = await saveAndFetchAiTrend('room_reallocation', scopedDeptId, sessionId, req.user.id, avgUtilPct, recommendations.length, roomSlotGroups.size, summary);
        res.json({ success: true, summary, recommendations: recommendations.slice(0, 120), trend });
    } catch (error) {
        next(error);
    }
};
