import crypto from 'crypto';
import db from '../config/db.js';
import TimetableEngine from '../services/TimetableEngine.js';
import { getTimeSlotsForDepartment } from '../utils/timeSlotHelper.js';
import { generateAndSaveTimetableExcel } from '../utils/timetableExcelExport.js';
import NotificationService from '../services/NotificationService.js';
import { getMissingContactFields } from '../utils/userContactValidation.js';
import { doesPrefTargetMatch, evaluateTeacherSlotPref } from '../utils/preferenceHelper.js';
import { resolveElectiveForSection } from '../utils/electiveHelper.js';
import { ensureSystemTeachers, isClassTeacherPlaceholder, isOnlinePlaceholderTeacher } from '../utils/systemTeachers.js';

const isDeptScopedUser = (req) =>
    req.user?.role === 'DEPARTMENT_ADMIN' ||
    (req.user?.role === 'FACULTY' && Array.isArray(req.user?.permissions) && req.user.permissions.length > 0);

// @route   POST /api/timetable/analyze-pre-generation
export const analyzePreGeneration = async (req, res, next) => {
    try {
        let { session_id, scope = 'full', target_id = null } = req.body;
        if (!session_id) return res.status(400).json({ success: false, message: 'Session ID is required.' });

        if (isDeptScopedUser(req)) {
            scope = 'department';
            target_id = req.departmentId || req.user.department_id;
            if (!target_id) {
                return res.status(400).json({ success: false, message: 'Your account is not linked to a department.' });
            }
        }

        // 1. Slots calculation — use time_slots (not periods)
        let deptIdForSlots = null;
        if (scope === 'department' && target_id) {
            deptIdForSlots = target_id;
        } else if (scope === 'class' && target_id) {
            const [cls] = await db.query('SELECT department_id FROM classes WHERE id = ?', [target_id]);
            if (cls.length > 0) deptIdForSlots = cls[0].department_id;
        }
        const slots = await getTimeSlotsForDepartment(deptIdForSlots, true);
        const [days] = await db.query(`SELECT id, name, day_order FROM days WHERE is_active = 1 ORDER BY day_order ASC`);
        const totalPeriodsPerDay = slots.length;
        const totalActiveDays = days.length;

        // 2. Classes scoped by department/class filter
        let classQuery = `
            SELECT c.id, c.name, c.is_merged, c.merged_class_name 
            FROM classes c 
            LEFT JOIN departments d ON c.department_id = d.id 
            WHERE c.session_id = ? AND c.is_active = 1
        `;
        const classParams = [session_id];
        if (scope === 'department' && target_id) {
            classQuery += ' AND c.department_id = ?';
            classParams.push(target_id);
        } else if (scope === 'class' && target_id) {
            classQuery += ' AND c.id = ?';
            classParams.push(target_id);
        }
        const [classes] = await db.query(classQuery, classParams);
        const classMap = new Map(classes.map(c => [c.id, c]));

        let validClassCount = 0;
        let mergedGroups = new Set();
        classes.forEach(c => {
            if (c.is_merged && c.merged_class_name) {
                mergedGroups.add(c.merged_class_name);
            } else {
                validClassCount += 1;
            }
        });
        validClassCount += mergedGroups.size;

        const totalTheoreticalSlots = validClassCount * totalPeriodsPerDay * totalActiveDays;

        // 3. Sections for these classes
        const classIds = classes.map(c => c.id);
        let sectionsList = [];
        if (classIds.length > 0) {
            const [secRows] = await db.query(`SELECT id, section_name, class_id FROM sections WHERE class_id IN (?)`, [classIds]);
            sectionsList = secRows;
        }
        const sectionMap = new Map(sectionsList.map(s => [s.id, s]));

        // 4. Allocations Analysis — scoped
        let allocQuery = `
            SELECT ss.section_id, ss.subject_id, ss.teacher_id, 
                   s.subject_type, s.is_nptel, s.l_credit, s.t_credit, s.p_credit, s.full_name as subject_name, s.short_code,
                   c.name as class_name, sec.section_name,
                   t.short_name as teacher_short_name, t.full_name as teacher_name
            FROM section_subjects ss
            JOIN subjects s ON ss.subject_id = s.id
            JOIN sections sec ON ss.section_id = sec.id
            JOIN classes c ON sec.class_id = c.id
            LEFT JOIN teachers t ON ss.teacher_id = t.id
            WHERE c.session_id = ? AND c.is_active = 1 AND s.is_active = 1
        `;
        const allocParams = [session_id];
        if (scope === 'department' && target_id) {
            allocQuery += ' AND c.department_id = ?';
            allocParams.push(target_id);
        } else if (scope === 'class' && target_id) {
            allocQuery += ' AND c.id = ?';
            allocParams.push(target_id);
        }
        const [allocations] = await db.query(allocQuery, allocParams);

        let theoryCredits = 0;
        let labCredits = 0;
        let nptelCredits = 0;
        let unassignedWarnings = [];
        let totalAssignedSlots = 0; // theory lectures + lab slots

        allocations.forEach(alloc => {
            if (alloc.is_nptel) {
                nptelCredits += 1;
                totalAssignedSlots += 1; // NPTEL = 1 slot/week
            } else {
                if (alloc.subject_type === 'theory' || alloc.subject_type === 'both') {
                    const lc = Number(alloc.l_credit || 0) + Number(alloc.t_credit || 0);
                    theoryCredits += lc;
                    totalAssignedSlots += lc;
                }
                if (alloc.subject_type === 'lab' || alloc.subject_type === 'both') {
                    const pc = alloc.p_credit || 0;
                    labCredits += pc;
                    totalAssignedSlots += Math.ceil(pc / 2) * 2; // each lab = 2 consecutive slots
                }
            }

            if (!alloc.teacher_id) {
                if (!alloc.is_nptel) {
                    unassignedWarnings.push(`${alloc.subject_name} (${alloc.class_name} – ${alloc.section_name})`);
                }
            }
        });

        unassignedWarnings = [...new Set(unassignedWarnings)];

        // 5. Day-wise slot plan: for each day, how many classes are being scheduled and which teachers
        // We compute per-section average = totalAssignedSlots / validClassCount / totalActiveDays
        const slotsPerDayPerClass = totalActiveDays > 0 && validClassCount > 0
            ? (totalAssignedSlots / validClassCount / totalActiveDays).toFixed(1)
            : 0;

        // Build day plan summary — which sections are in play, how many allocs per section
        const sectionAllocCounts = {};
        allocations.forEach(a => {
            const key = a.section_id;
            if (!sectionAllocCounts[key]) sectionAllocCounts[key] = { sectionId: key, sectionName: a.section_name, className: a.class_name, subjectCount: 0, assignedCount: 0 };
            sectionAllocCounts[key].subjectCount++;
            if (a.teacher_id) sectionAllocCounts[key].assignedCount++;
        });

        const dayPlan = days.map(day => ({
            dayName: day.name,
            estimatedSlotsPerClass: Math.round(totalPeriodsPerDay * 0.8), // ~80% of periods filled typically
            totalSections: validClassCount
        }));

        const uniqueTeacherIds = [...new Set(allocations.filter(a => a.teacher_id).map(a => a.teacher_id))];
        const uniqueSubjectCount = [...new Set(allocations.map(a => a.subject_id))].length;

        res.json({
            success: true,
            data: {
                totalTheoreticalSlots,
                totalPeriodsPerDay,
                totalActiveDays,
                classCount: validClassCount,
                totalAssignedSlots,
                slotsPerDayPerClass,
                teacherCount: uniqueTeacherIds.length,
                subjectCount: uniqueSubjectCount,
                sectionCount: sectionsList.length,
                credits: {
                    theory: theoryCredits,
                    lab: labCredits,
                    nptel: nptelCredits
                },
                unassignedWarnings,
                dayPlan,
                slots: slots.map(s => ({ id: s.id, name: s.slot_name, start: s.start_time ? String(s.start_time).substring(0, 5) : '', order: s.slot_order }))
            }
        });
    } catch (error) {
        next(error);
    }
};


// Helper: Fetch designated Lead HOD for a department with resolved full display name
const getLeadHodForDepartment = async (departmentId) => {
    if (!departmentId) return null;
    const [rows] = await db.query(
        `SELECT u.id, u.username,
                COALESCE(
                    t.full_name,
                    (SELECT t2.full_name FROM teachers t2
                     WHERE (u.email IS NOT NULL AND u.email != '' AND LOWER(TRIM(t2.email)) = LOWER(TRIM(u.email)))
                        OR (u.mobile IS NOT NULL AND u.mobile != '' AND TRIM(t2.mobile) = TRIM(u.mobile))
                     LIMIT 1),
                    u.username
                ) as display_name
         FROM users u
         LEFT JOIN teachers t ON u.teacher_id = t.id
         WHERE u.department_id = ? AND u.role = 'DEPARTMENT_ADMIN' AND u.can_regenerate_timetable = 1 AND u.is_active = 1
         LIMIT 1`,
        [departmentId]
    );
    if (rows.length === 0) return null;
    return {
        id: rows[0].id,
        username: rows[0].username,
        display_name: rows[0].display_name || rows[0].username
    };
};

// Helper: Evaluate timetable generation & re-generation eligibility for a user
const evaluateGenerationAccess = async (user, { sessionId, departmentId = null, scope = 'department', targetId = null }) => {
    if (!user) return { canGenerate: false, isUnlimited: false, canManageGrants: false, reason: 'Unauthorized.' };

    if (user.role === 'SUPER_ADMIN') {
        const leadHod = await getLeadHodForDepartment(departmentId);
        return {
            canGenerate: true,
            isUnlimited: true,
            isLeadHod: false,
            canManageGrants: true,
            mode: 'unlimited',
            initialUsed: 0,
            grantBalance: 0,
            usedCount: 0,
            existingSlots: 0,
            leadHod,
            reason: 'Super Admin has unlimited timetable generation access.'
        };
    }

    const isFacultyWithTimetable = user.role === 'FACULTY' && Array.isArray(user.permissions) && user.permissions.includes('manage_timetable');
    if (user.role !== 'DEPARTMENT_ADMIN' && !isFacultyWithTimetable) {
        return {
            canGenerate: false,
            isUnlimited: false,
            isLeadHod: false,
            canManageGrants: false,
            reason: 'You do not have Timetable Manager permission.'
        };
    }

    const effectiveDeptId = departmentId || user.department_id;
    if (!effectiveDeptId) {
        return {
            canGenerate: false,
            isUnlimited: false,
            isLeadHod: false,
            canManageGrants: false,
            reason: 'Your account is not linked to a department.'
        };
    }

    const [deptRows] = await db.query('SELECT timetable_enabled FROM departments WHERE id = ?', [effectiveDeptId]);
    if (deptRows.length > 0 && deptRows[0].timetable_enabled === 0) {
        return {
            canGenerate: false,
            isUnlimited: false,
            isLeadHod: false,
            canManageGrants: false,
            reason: 'Timetable is currently turned OFF for your department by Super Admin.'
        };
    }

    const leadHod = await getLeadHodForDepartment(effectiveDeptId);

    // Fetch live flag from DB for safety
    const [uRows] = await db.query('SELECT can_regenerate_timetable, role FROM users WHERE id = ? LIMIT 1', [user.id]);
    const isLeadHod = uRows.length > 0 && uRows[0].role === 'DEPARTMENT_ADMIN' && Number(uRows[0].can_regenerate_timetable) === 1;

    if (isLeadHod) {
        return {
            canGenerate: true,
            isUnlimited: true,
            isLeadHod: true,
            canManageGrants: true,
            mode: 'lead_hod',
            initialUsed: 0,
            grantBalance: 0,
            usedCount: 0,
            existingSlots: 0,
            leadHod,
            reason: 'Designated Lead HOD: unlimited generation & permission management enabled.'
        };
    }

    if (!sessionId) {
        return {
            canGenerate: false,
            isUnlimited: false,
            isLeadHod: false,
            canManageGrants: false,
            leadHod,
            reason: 'Select an Academic Session to check generation availability.'
        };
    }

    const [qRows] = await db.query(
        'SELECT initial_used, grant_balance, used_count, last_generated_at FROM timetable_generation_quotas WHERE user_id = ? AND department_id = ? AND session_id = ? LIMIT 1',
        [user.id, effectiveDeptId, sessionId]
    );
    const initialUsed = qRows.length > 0 ? Number(qRows[0].initial_used || 0) : 0;
    const grantBalance = qRows.length > 0 ? Number(qRows[0].grant_balance || 0) : 0;
    const usedCount = qRows.length > 0 ? Number(qRows[0].used_count || 0) : 0;

    let slotSql = `
        SELECT COUNT(*) as cnt
        FROM timetable t
        JOIN sections sec ON t.section_id = sec.id
        JOIN classes c ON sec.class_id = c.id
        WHERE t.session_id = ? AND c.department_id = ? AND t.status = 'active'
    `;
    const slotParams = [sessionId, effectiveDeptId];
    if (scope === 'class' && targetId) {
        slotSql += ' AND c.id = ?';
        slotParams.push(targetId);
    }
    const [slotCountRows] = await db.query(slotSql, slotParams);
    const existingSlots = Number(slotCountRows[0]?.cnt || 0);

    if (grantBalance > 0) {
        return {
            canGenerate: true,
            isUnlimited: false,
            isLeadHod: false,
            canManageGrants: false,
            mode: 'grant',
            initialUsed,
            grantBalance,
            usedCount,
            existingSlots,
            leadHod,
            reason: `Re-generation permission granted (${grantBalance} available).`
        };
    }

    if (initialUsed === 0 && existingSlots === 0) {
        return {
            canGenerate: true,
            isUnlimited: false,
            isLeadHod: false,
            canManageGrants: false,
            mode: 'initial',
            initialUsed,
            grantBalance,
            usedCount,
            existingSlots,
            leadHod,
            reason: '1-time initial generation available.'
        };
    }

    const leadHodName = leadHod ? (leadHod.display_name || leadHod.username) : '';
    const reason = initialUsed >= 1
        ? `Your 1-time timetable generation permission is already used for this session. Manual edits are allowed, or ask Super Admin${leadHodName ? ` / Lead HOD (${leadHodName})` : ' / your department Lead HOD'} to grant re-generation permission.`
        : `A timetable already exists for this department/session. Only Super Admin${leadHodName ? ` or Lead HOD (${leadHodName})` : ' or the designated Lead HOD'} can regenerate or grant re-generation permission.`;

    return {
        canGenerate: false,
        isUnlimited: false,
        isLeadHod: false,
        canManageGrants: false,
        mode: 'locked',
        initialUsed,
        grantBalance,
        usedCount,
        existingSlots,
        leadHod,
        reason
    };
};

// @route   GET /api/timetable/generation-status
export const getGenerationStatus = async (req, res, next) => {
    try {
        let { session_id, department_id, scope = 'department', target_id = null } = req.query;
        if (isDeptScopedUser(req)) {
            department_id = req.departmentId || req.user.department_id;
        }
        const status = await evaluateGenerationAccess(req.user, {
            sessionId: session_id ? parseInt(session_id, 10) : null,
            departmentId: department_id ? parseInt(department_id, 10) : null,
            scope,
            targetId: target_id ? parseInt(target_id, 10) : null
        });
        res.json({ success: true, data: status });
    } catch (error) {
        next(error);
    }
};

// @route   GET /api/timetable/generation-permissions
// Lists HODs & timetable-permitted faculty of a department with their lead status and quota for a session
export const getGenerationPermissions = async (req, res, next) => {
    try {
        let { department_id, session_id } = req.query;
        if (isDeptScopedUser(req)) {
            department_id = req.departmentId || req.user.department_id;
            const [uRows] = await db.query('SELECT can_regenerate_timetable, role FROM users WHERE id = ?', [req.user.id]);
            const isLeadHod = uRows.length > 0 && uRows[0].role === 'DEPARTMENT_ADMIN' && Number(uRows[0].can_regenerate_timetable) === 1;
            if (!isLeadHod) {
                return res.status(403).json({ success: false, message: 'Only Super Admin or the designated Lead HOD can manage generation permissions.' });
            }
        }
        if (!department_id) {
            return res.status(400).json({ success: false, message: 'Department ID is required.' });
        }
        if (!session_id) {
            const [activeSess] = await db.query('SELECT id FROM academic_sessions WHERE is_active = 1 LIMIT 1');
            if (activeSess.length > 0) session_id = activeSess[0].id;
            else return res.status(400).json({ success: false, message: 'Session ID is required.' });
        }

        const [users] = await db.query(`
            SELECT u.id, u.username, u.email, u.role, u.department_id, u.permissions, u.can_regenerate_timetable,
                   COALESCE(
                       t.full_name,
                       (SELECT t2.full_name FROM teachers t2
                        WHERE (u.email IS NOT NULL AND u.email != '' AND LOWER(TRIM(t2.email)) = LOWER(TRIM(u.email)))
                           OR (u.mobile IS NOT NULL AND u.mobile != '' AND TRIM(t2.mobile) = TRIM(u.mobile))
                        LIMIT 1),
                       u.username
                   ) as display_name,
                   t.employee_code,
                   COALESCE(q.initial_used, 0) as initial_used,
                   COALESCE(q.grant_balance, 0) as grant_balance,
                   COALESCE(q.used_count, 0) as used_count,
                   q.last_generated_at, q.last_granted_at
            FROM users u
            LEFT JOIN teachers t ON u.teacher_id = t.id
            LEFT JOIN timetable_generation_quotas q
                ON q.user_id = u.id AND q.department_id = ? AND q.session_id = ?
            WHERE u.department_id = ? AND u.is_active = 1
              AND u.role IN ('DEPARTMENT_ADMIN', 'FACULTY')
            ORDER BY u.role ASC, u.can_regenerate_timetable DESC, display_name ASC
        `, [department_id, session_id, department_id]);

        const filtered = users.filter(u => {
            if (u.role === 'DEPARTMENT_ADMIN') return true;
            let perms = [];
            try {
                perms = typeof u.permissions === 'string' ? JSON.parse(u.permissions) : (u.permissions || []);
            } catch { perms = []; }
            return Array.isArray(perms) && perms.includes('manage_timetable');
        }).map(u => ({
            id: u.id,
            username: u.username,
            display_name: u.display_name,
            employee_code: u.employee_code || '',
            role: u.role,
            can_regenerate_timetable: u.role === 'DEPARTMENT_ADMIN' ? Number(u.can_regenerate_timetable || 0) : 0,
            initial_used: Number(u.initial_used || 0),
            grant_balance: Number(u.grant_balance || 0),
            used_count: Number(u.used_count || 0),
            last_generated_at: u.last_generated_at,
            last_granted_at: u.last_granted_at
        }));

        res.json({ success: true, session_id: parseInt(session_id, 10), department_id: parseInt(department_id, 10), data: filtered });
    } catch (error) {
        next(error);
    }
};

// @route   POST /api/timetable/lead-hod (Super Admin only)
// Designates strictly ONE HOD (DEPARTMENT_ADMIN) per department with unlimited timetable generation
export const setLeadTimetableHod = async (req, res, next) => {
    let connection;
    try {
        if (req.user?.role !== 'SUPER_ADMIN') {
            return res.status(403).json({ success: false, message: 'Only Super Admin can designate the Lead Timetable HOD.' });
        }
        const { department_id, user_id } = req.body;
        if (!department_id) {
            return res.status(400).json({ success: false, message: 'Department ID is required.' });
        }

        connection = await db.getConnection();
        await connection.beginTransaction();

        if (user_id) {
            const [targetRows] = await connection.query(
                "SELECT id, username, role, department_id FROM users WHERE id = ? AND is_active = 1 LIMIT 1",
                [user_id]
            );
            if (targetRows.length === 0) {
                await connection.rollback();
                return res.status(404).json({ success: false, message: 'Target HOD user not found or inactive.' });
            }
            const tUser = targetRows[0];
            if (tUser.role !== 'DEPARTMENT_ADMIN' || Number(tUser.department_id) !== Number(department_id)) {
                await connection.rollback();
                return res.status(400).json({ success: false, message: 'Only a Department Admin (HOD) of this department can be designated as Lead Timetable HOD.' });
            }
        }

        await connection.query(
            "UPDATE users SET can_regenerate_timetable = 0 WHERE department_id = ?",
            [department_id]
        );
        if (user_id) {
            await connection.query(
                "UPDATE users SET can_regenerate_timetable = 1 WHERE id = ?",
                [user_id]
            );
        }

        await connection.query(
            `INSERT INTO audit_logs (user_id, action, table_name, new_value) VALUES (?, ?, ?, ?)`,
            [req.user.id, 'set_lead_timetable_hod', 'users', JSON.stringify({ department_id, user_id: user_id || null })]
        );

        await connection.commit();
        res.json({
            success: true,
            message: user_id
                ? 'Lead Timetable HOD designated for this department (1 per department).'
                : 'Lead Timetable HOD designation cleared for this department.'
        });
    } catch (error) {
        if (connection) await connection.rollback().catch(() => {});
        next(error);
    } finally {
        if (connection) connection.release();
    }
};

// @route   POST /api/timetable/grant-regenerate (Super Admin or department's 1 Lead HOD)
// Grants (+1 or +N) or revokes unused extra timetable generation permission for an HOD or Faculty
export const grantRegeneratePermission = async (req, res, next) => {
    try {
        let { user_id, department_id, session_id, delta = 1 } = req.body;
        if (!user_id || !session_id) {
            return res.status(400).json({ success: false, message: 'User ID and Session ID are required.' });
        }

        if (req.user?.role !== 'SUPER_ADMIN') {
            department_id = req.departmentId || req.user.department_id;
            const [uRows] = await db.query('SELECT can_regenerate_timetable, role FROM users WHERE id = ?', [req.user.id]);
            const isLeadHod = uRows.length > 0 && uRows[0].role === 'DEPARTMENT_ADMIN' && Number(uRows[0].can_regenerate_timetable) === 1;
            if (!isLeadHod) {
                return res.status(403).json({ success: false, message: 'Only Super Admin or the designated Lead HOD can grant re-generation permission.' });
            }
        }

        if (!department_id) {
            return res.status(400).json({ success: false, message: 'Department ID is required.' });
        }

        const [targetRows] = await db.query(
            'SELECT id, username, email, mobile, role, department_id, is_active FROM users WHERE id = ? LIMIT 1',
            [user_id]
        );
        if (targetRows.length === 0 || targetRows[0].is_active === 0) {
            return res.status(404).json({ success: false, message: 'Target user not found or inactive.' });
        }
        const targetUser = targetRows[0];
        if (Number(targetUser.department_id) !== Number(department_id)) {
            return res.status(403).json({ success: false, message: 'Target user does not belong to this department.' });
        }

        const numDelta = parseInt(delta, 10);
        if (Number.isNaN(numDelta) || numDelta === 0) {
            return res.status(400).json({ success: false, message: 'Delta must be a non-zero integer.' });
        }

        if (targetUser.role === 'FACULTY' && numDelta > 0) {
            const missingFields = getMissingContactFields(targetUser);
            if (missingFields.length > 0) {
                return res.status(400).json({
                    success: false,
                    missing_contact_fields: missingFields,
                    message: `Cannot grant permission: ${targetUser.username} is missing ${missingFields.join(' and ')}. Please add Email ID and Mobile Number first.`
                });
            }
        }

        const [existing] = await db.query(
            'SELECT id, grant_balance FROM timetable_generation_quotas WHERE user_id = ? AND department_id = ? AND session_id = ? LIMIT 1',
            [user_id, department_id, session_id]
        );

        let nextBalance = Math.max(0, numDelta);
        if (existing.length > 0) {
            nextBalance = Math.max(0, Number(existing[0].grant_balance || 0) + numDelta);
            await db.query(
                'UPDATE timetable_generation_quotas SET grant_balance = ?, last_granted_by = ?, last_granted_at = NOW() WHERE id = ?',
                [nextBalance, req.user.id, existing[0].id]
            );
        } else {
            await db.query(
                `INSERT INTO timetable_generation_quotas (user_id, department_id, session_id, initial_used, grant_balance, used_count, last_granted_by, last_granted_at)
                 VALUES (?, ?, ?, 0, ?, 0, ?, NOW())`,
                [user_id, department_id, session_id, nextBalance, req.user.id]
            );
        }

        await db.query(
            `INSERT INTO audit_logs (user_id, action, table_name, record_id, new_value) VALUES (?, ?, ?, ?, ?)`,
            [req.user.id, 'grant_timetable_regenerate', 'timetable_generation_quotas', user_id, JSON.stringify({ department_id, session_id, delta: numDelta, grant_balance: nextBalance })]
        );

        res.json({
            success: true,
            grant_balance: nextBalance,
            message: numDelta > 0
                ? `Granted re-generation permission to ${targetUser.username} (Available grants: ${nextBalance}).`
                : `Updated grant balance for ${targetUser.username} (Available grants: ${nextBalance}).`
        });
    } catch (error) {
        next(error);
    }
};

// @route   POST /api/timetable/generate
export const generateTimetable = async (req, res, next) => {
    try {
        let { session_id, scope = 'full', target_id = null, overwrite = true, resume = false } = req.body;

        // Reset cancel flag
        global.cancelTimetableGeneration = global.cancelTimetableGeneration || {};
        global.cancelTimetableGeneration[session_id] = false;

        if (!session_id) {
            return res.status(400).json({ success: false, message: 'Session ID is required.' });
        }

        let effectiveDeptId = null;
        if (req.user.role === 'DEPARTMENT_ADMIN' || (req.user.role === 'FACULTY' && req.user.permissions?.includes('manage_timetable'))) {
            effectiveDeptId = req.departmentId || req.user.department_id;
            if (!effectiveDeptId) {
                return res.status(400).json({ success: false, message: 'Your account is not linked to a department.' });
            }
            if (scope === 'class' && target_id) {
                // Verify class belongs to user's department
                const [clsCheck] = await db.query('SELECT department_id FROM classes WHERE id = ? LIMIT 1', [target_id]);
                if (clsCheck.length === 0 || Number(clsCheck[0].department_id) !== Number(effectiveDeptId)) {
                    return res.status(403).json({ success: false, message: 'Forbidden: Class does not belong to your department.' });
                }
            } else {
                scope = 'department';
                target_id = effectiveDeptId;
            }
        } else if (req.user.role !== 'SUPER_ADMIN') {
            return res.status(403).json({ success: false, message: 'Forbidden' });
        } else {
            if (scope === 'department' && target_id) effectiveDeptId = parseInt(target_id, 10);
        }

        const genAccess = await evaluateGenerationAccess(req.user, {
            sessionId: parseInt(session_id, 10),
            departmentId: effectiveDeptId,
            scope,
            targetId: target_id ? parseInt(target_id, 10) : null
        });

        if (!genAccess.canGenerate) {
            return res.status(403).json({
                success: false,
                code: 'GENERATION_LOCKED',
                message: genAccess.reason
            });
        }

        // Log generation start
        await db.query(`INSERT INTO audit_logs (user_id, action, table_name, new_value) VALUES (?, ?, ?, ?)`,
            [req.user.id, 'generation_started', 'timetable', JSON.stringify({ session_id, scope, target_id })]);

        const result = await TimetableEngine.generate(session_id, {
            overwrite,
            resume,
            scope,
            targetId: target_id,
            userId: req.user.id
        });

        // Consume 1-time / grant quota only for non-unlimited users after successful non-cancelled generation
        if (!genAccess.isUnlimited && effectiveDeptId && !global.cancelTimetableGeneration[session_id] && !result?.cancelled && Number(result?.count || 0) > 0) {
            const [qRows] = await db.query(
                'SELECT id, initial_used, grant_balance, used_count FROM timetable_generation_quotas WHERE user_id = ? AND department_id = ? AND session_id = ? LIMIT 1',
                [req.user.id, effectiveDeptId, session_id]
            );
            if (qRows.length > 0) {
                const q = qRows[0];
                if (Number(q.grant_balance) > 0) {
                    await db.query(
                        'UPDATE timetable_generation_quotas SET grant_balance = GREATEST(grant_balance - 1, 0), used_count = used_count + 1, last_generated_at = NOW() WHERE id = ?',
                        [q.id]
                    );
                } else {
                    await db.query(
                        'UPDATE timetable_generation_quotas SET initial_used = 1, used_count = used_count + 1, last_generated_at = NOW() WHERE id = ?',
                        [q.id]
                    );
                }
            } else {
                await db.query(
                    `INSERT INTO timetable_generation_quotas (user_id, department_id, session_id, initial_used, grant_balance, used_count, last_generated_at)
                     VALUES (?, ?, ?, 1, 0, 1, NOW())`,
                    [req.user.id, effectiveDeptId, session_id]
                );
            }
        }

        // Log generation complete
        await db.query(`INSERT INTO audit_logs (user_id, action, table_name, new_value) VALUES (?, ?, ?, ?)`,
            [req.user.id, 'generation_completed', 'timetable', JSON.stringify({ session_id, count: result.count })]);

        // Automatically generate Excel backup for the timetable
        generateAndSaveTimetableExcel(session_id, target_id);

        // Notify faculties via email if enabled in settings
        NotificationService.sendNewTimetableNotificationEmails({ session_id, scope, target_id }).catch(err => {
            console.error('[Timetable Controller] Failed to send new timetable notification emails:', err.message);
        });

        res.json({ success: true, message: `Timetable generated successfully. ${result.count} slots assigned.`, count: result.count });
    } catch (error) {
        // Log generation failed
        try {
            await db.query(`INSERT INTO audit_logs (user_id, action, table_name, new_value) VALUES (?, ?, ?, ?)`,
                [req.user?.id || null, 'generation_failed', 'timetable', JSON.stringify({ error: error.message })]);
        } catch (e) { }
        next(error);
    }
};

// @route   POST /api/timetable/regenerate-daily
export const regenerateDailyTimetable = async (req, res, next) => {
    try {
        const { session_id, date, department_id, unavailable_classes = [], unavailable_teachers = [], mode = 'minimal' } = req.body;

        if (!session_id || !date) {
            return res.status(400).json({ success: false, message: 'Session ID and Date are required.' });
        }

        let target_id = department_id || null;
        let scope = target_id ? 'department' : 'full';

        if (req.user.role === 'DEPARTMENT_ADMIN' || (req.user.role === 'FACULTY' && (req.user.permissions?.includes('manage_daily_timetable') || req.user.permissions?.includes('manage_timetable')))) {
            scope = 'department';
            target_id = req.departmentId || req.user.department_id;
            if (!target_id) {
                return res.status(400).json({ success: false, message: 'Your account is not linked to a department.' });
            }
            const [deptRows] = await db.query('SELECT timetable_enabled FROM departments WHERE id = ?', [target_id]);
            if (deptRows.length > 0 && deptRows[0].timetable_enabled === 0) {
                return res.status(403).json({ success: false, message: 'Timetable is currently turned OFF for your department by Super Admin.' });
            }
        } else if (req.user.role !== 'SUPER_ADMIN') {
            return res.status(403).json({ success: false, message: 'Forbidden' });
        }

        // Check if date is declared as a holiday (year/calendar-wide regardless of active session)
        const [holidayCheck] = await db.query(`
            SELECT h.*, d.name as department_name 
            FROM holidays h
            LEFT JOIN departments d ON h.department_id = d.id
            WHERE h.holiday_date = ? 
              AND h.is_active = 1
              AND (h.department_id IS NULL OR h.department_id = ?)
            LIMIT 1
        `, [date, target_id || null]);

        if (holidayCheck.length > 0) {
            const h = holidayCheck[0];
            return res.status(400).json({
                success: false,
                is_holiday: true,
                message: `Cannot regenerate timetable: ${date} is declared as an official holiday (${h.name}${h.description ? ' - ' + h.description : ''}).`
            });
        }

        const jsDate = new Date(date);
        const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
        const dayName = dayNames[jsDate.getDay()];

        const [dayResult] = await db.query('SELECT id FROM days WHERE name = ?', [dayName]);
        if (dayResult.length === 0) {
            return res.status(400).json({ success: false, message: `No active day found in database for ${dayName}` });
        }
        const day_id = dayResult[0].id;

        await db.query(`INSERT INTO audit_logs (user_id, action, table_name, new_value) VALUES (?, ?, ?, ?)`,
            [req.user.id, 'daily_regeneration', 'timetable', JSON.stringify({ session_id, date, dayName, department_id: target_id, mode, unavailable_classes, unavailable_teachers })]);

        const result = await TimetableEngine.generateDaily(session_id, day_id, {
            scope,
            targetId: target_id,
            unavailable_classes,
            unavailable_teachers,
            mode,
            userId: req.user.id,
            targetDate: date
        });

        // Automatically generate Excel backup for the timetable
        generateAndSaveTimetableExcel(session_id, target_id);

        const summaryMsg = result.mode === 'minimal'
            ? `Minimal daily update (${dayName}, ${date}): ${result.count} slot(s) updated, ${result.keptCount} unaffected classes preserved.`
            : `Today's timetable (${dayName}, ${date}) rebuilt successfully. ${result.count} slots assigned.`;

        res.json({ success: true, message: summaryMsg, ...result });
    } catch (error) {
        next(error);
    }
};

// @route   POST /api/timetable/cancel
export const cancelGeneration = async (req, res, next) => {
    try {
        const { session_id } = req.body;
        if (!session_id) {
            return res.status(400).json({ success: false, message: 'Session ID is required.' });
        }

        global.cancelTimetableGeneration = global.cancelTimetableGeneration || {};
        global.cancelTimetableGeneration[session_id] = true;

        res.json({ success: true, message: 'Generation stop signal sent.' });
    } catch (error) {
        next(error);
    }
};

// @route   GET /api/timetable/daily-history
export const getDailyRegenerationHistory = async (req, res, next) => {
    try {
        const [rows] = await db.query(`
            SELECT a.id, a.user_id, a.action, a.table_name, a.new_value, a.created_at, u.username as generated_by_name 
            FROM audit_logs a 
            LEFT JOIN users u ON a.user_id = u.id 
            WHERE a.action = 'daily_regeneration' AND a.table_name = 'timetable' 
            ORDER BY a.created_at DESC 
            LIMIT 50
        `);
        res.json({ success: true, data: rows });
    } catch (error) {
        next(error);
    }
};

// @route   POST /api/timetable/validate
export const validateMove = async (req, res, next) => {
    try {
        const { session_id, proposal, ignore_timetable_id } = req.body;

        if (!session_id || !proposal) {
            return res.status(400).json({ success: false, message: 'Session ID and proposal are required.' });
        }

        const result = await TimetableEngine.validateMove(session_id, proposal, ignore_timetable_id);
        res.json({ success: true, valid: result.valid, reason: result.reason });
    } catch (error) {
        next(error);
    }
};

// @route   GET /api/timetable/history
// Fetch history of generated timetables
export const getTimetableHistory = async (req, res, next) => {
    try {
        let { session_id, department_id } = req.query;
        if (req.departmentId) department_id = req.departmentId;

        if (!session_id) {
            return res.status(400).json({ success: false, message: 'Session ID is required.' });
        }

        let query = `
            SELECT t.batch_id, MIN(t.created_at) as created_at, COUNT(t.id) as entry_count, t.status
            FROM timetable t
            JOIN sections sec ON t.section_id = sec.id
            JOIN classes c ON sec.class_id = c.id
            WHERE t.session_id = ? AND t.batch_id IS NOT NULL
        `;
        const params = [session_id];

        if (department_id) {
            query += ' AND c.department_id = ?';
            params.push(department_id);
        }

        query += ' GROUP BY t.batch_id, t.status ORDER BY created_at DESC';

        const [rows] = await db.query(query, params);
        res.json({ success: true, data: rows });
    } catch (error) {
        next(error);
    }
};

// @route   GET /api/timetable
// Fetch timetable grid based on filters
export const getTimetable = async (req, res, next) => {
    try {
        let { session_id, section_id, teacher_id, room_id, department_id, batch_id } = req.query;
        if (req.departmentId) department_id = req.departmentId;

        // Enforce faculty cadre isolation when a delegated faculty views a specific other teacher's timetable
        if (req.user?.role === 'FACULTY' && teacher_id && req.user.teacher_id && Number(teacher_id) !== Number(req.user.teacher_id)) {
            const [pairRows] = await db.query(
                'SELECT id, designation FROM teachers WHERE id IN (?, ?)',
                [Number(req.user.teacher_id), Number(teacher_id)]
            );
            const myTeacherRow = pairRows.find(r => Number(r.id) === Number(req.user.teacher_id));
            const targetTeacherRow = pairRows.find(r => Number(r.id) === Number(teacher_id));
            if (myTeacherRow && targetTeacherRow) {
                const isLabCadre = (desig) => /lab|workshop|technician|demonstrator|hardware|welder/i.test(String(desig || ''));
                if (isLabCadre(myTeacherRow.designation) !== isLabCadre(targetTeacherRow.designation)) {
                    return res.status(403).json({
                        success: false,
                        message: isLabCadre(myTeacherRow.designation)
                            ? 'Lab staff faculty can only view Lab staff timetables.'
                            : 'Teaching faculty can only view Teaching faculty timetables.'
                    });
                }
            }
        }

        if (!session_id) {
            const [activeSession] = await db.query('SELECT id FROM academic_sessions WHERE is_active = 1 LIMIT 1');
            if (activeSession.length > 0) {
                session_id = activeSession[0].id;
            } else {
                return res.status(400).json({ success: false, message: 'Session ID is required or no active session found.' });
            }
        }

        let query = `
            SELECT t.*, 
                   sub.full_name as subject_name, sub.short_code as subject_code, sub.subject_type, sub.is_nptel, sub.total_credits, sub.p_credit, sub.l_credit, sub.t_credit, sub.is_elective,
                   ce.elective_group, ce.student_percent as elective_student_percent, ce.student_count as elective_student_count, ce.batch_code as elective_batch_code, ce.section_configs as elective_section_configs,
                   teach.full_name as teacher_name, teach.short_name as teacher_short_name, teach.designation as teacher_designation, teach.department_id,
                   td.building_id as teacher_building_id, tb.name as teacher_building_name,
                   r.room_number, r.room_type, r.building_id as room_building_id, b.name as room_building_name,
                   sec.section_name, sec.student_strength, sec.batch_code as section_batch_code, sec.batch_name, sec.merge_group_id,
                   c.id as class_id, c.program_name, c.semester, c.term_type, c.department_id as class_department_id,
                   d.short_code as class_department_code,
                   (SELECT COUNT(id) FROM sections WHERE class_id = c.id) as total_sections,
                   (SELECT COUNT(id) FROM sections s2 WHERE s2.class_id = c.id AND s2.id <= sec.id) as section_seq,
                   COALESCE(c.building_id, d.building_id) as class_building_id,
                   day_join.name as day_name, day_join.day_order,
                   s.start_time, s.end_time, s.slot_order, s.slot_type,
                   (
                       SELECT ss.allocation_type 
                       FROM section_subjects ss 
                       WHERE ss.section_id = t.section_id 
                         AND ss.subject_id = t.subject_id 
                         AND ss.teacher_id = t.teacher_id 
                       ORDER BY 
                         CASE 
                           WHEN t.lab_group_id IS NOT NULL AND ss.allocation_type = 'lab' THEN 1
                           WHEN t.lab_group_id IS NULL AND ss.allocation_type = 'theory' THEN 1
                           ELSE 2 
                         END
                       LIMIT 1
                   ) as allocation_type
            FROM timetable t
            JOIN subjects sub ON t.subject_id = sub.id
            LEFT JOIN teachers teach ON t.teacher_id = teach.id
            LEFT JOIN departments td ON teach.department_id = td.id
            LEFT JOIN buildings tb ON td.building_id = tb.id
            LEFT JOIN rooms r ON t.room_id = r.id
            LEFT JOIN buildings b ON r.building_id = b.id
            JOIN sections sec ON t.section_id = sec.id
            JOIN classes c ON sec.class_id = c.id
            LEFT JOIN class_electives ce ON ce.class_id = c.id AND ce.subject_id = t.subject_id
            LEFT JOIN departments d ON c.department_id = d.id
            JOIN days day_join ON t.day_id = day_join.id
            JOIN time_slots s ON t.time_slot_id = s.id
            WHERE t.session_id = ?
        `;
        const params = [session_id];

        if (batch_id) {
            query += ' AND t.batch_id = ?';
            params.push(batch_id);
        } else {
            query += " AND t.status = 'active'";
            if (req.user?.role !== 'SUPER_ADMIN') {
                query += ' AND COALESCE(d.timetable_enabled, 1) = 1';
            }
        }

        if (section_id) {
            query += ' AND t.section_id = ?';
            params.push(section_id);
        } else if (teacher_id) {
            query += ' AND t.teacher_id = ?';
            params.push(teacher_id);
        } else if (room_id) {
            query += ' AND t.room_id = ?';
            params.push(room_id);
        } else if (department_id) {
            query += ' AND c.department_id = ?';
            params.push(department_id);
        }

        query += ' ORDER BY day_join.day_order ASC, s.slot_order ASC';

        const [rows] = await db.query(query, params);

        const groupCountMap = new Map();
        rows.forEach((r) => {
            if (Number(r.is_elective) === 1 && r.elective_group && r.elective_group !== 'STANDALONE') {
                const gk = `${r.class_id}_${r.elective_group}`;
                if (!groupCountMap.has(gk)) groupCountMap.set(gk, new Set());
                groupCountMap.get(gk).add(r.subject_id);
            }
        });

        const enrichedRows = rows.map((r) => {
            if (Number(r.is_elective) === 1 && r.elective_group) {
                const gk = `${r.class_id}_${r.elective_group}`;
                const gSize = groupCountMap.get(gk)?.size || 1;
                const resolved = resolveElectiveForSection(
                    {
                        elective_group: r.elective_group,
                        student_percent: r.elective_student_percent,
                        student_count: r.elective_student_count,
                        batch_code: r.elective_batch_code,
                        section_configs: r.elective_section_configs
                    },
                    { id: r.section_id, student_strength: r.student_strength, batch_code: r.section_batch_code },
                    gSize
                );
                return {
                    ...r,
                    effective_student_count: resolved?.student_count ?? r.student_strength,
                    effective_batch_code: resolved?.batch_code || r.section_batch_code || '',
                    elective_split_percent: resolved?.student_percent ?? null
                };
            }
            return r;
        });

        // Fetch generation info for the session (only if active)
        let generationInfo = { current: null, previous: null };
        if (!batch_id) {
            const [auditRows] = await db.query(`
                SELECT created_at 
                FROM audit_logs 
                WHERE action = 'generation_completed' 
                  AND new_value LIKE ? 
                ORDER BY created_at DESC 
                LIMIT 2
            `, [`%"session_id":${session_id}%`]);

            if (auditRows.length > 0) {
                generationInfo.current = auditRows[0].created_at;
                if (auditRows.length > 1) {
                    generationInfo.previous = auditRows[1].created_at;
                }
            }
        }

        res.json({ success: true, data: enrichedRows, generationInfo });
    } catch (error) {
        next(error);
    }
};

// @route   PUT /api/timetable/:id
// Manual edit of a specific slot
export const updateTimetableSlot = async (req, res, next) => {
    try {
        const { id } = req.params;
        const { subject_id, teacher_id, room_id, day_id, time_slot_id, force, is_hidden, peer_ids, is_online, allow_same_day, replace_entry_ids } = req.body;

        // Fetch existing
        const [existing] = await db.query('SELECT * FROM timetable WHERE id = ?', [id]);
        if (existing.length === 0) {
            return res.status(404).json({ success: false, message: 'Timetable entry not found.' });
        }

        const entry = existing[0];

        // Scope check
        if (req.departmentId) {
            const [deptCheck] = await db.query(
                'SELECT c.department_id, COALESCE(d.timetable_enabled, 1) as timetable_enabled FROM sections sec JOIN classes c ON sec.class_id = c.id LEFT JOIN departments d ON c.department_id = d.id WHERE sec.id = ?',
                [entry.section_id]
            );
            if (deptCheck.length > 0 && deptCheck[0].department_id !== req.departmentId) {
                return res.status(403).json({ success: false, message: 'Forbidden' });
            }
            if (deptCheck.length > 0 && deptCheck[0].timetable_enabled === 0) {
                return res.status(403).json({ success: false, message: 'Timetable is currently turned OFF for your department by Super Admin.' });
            }
        }
        const proposal = {
            session_id: entry.session_id,
            section_id: entry.section_id,
            subject_id: subject_id || entry.subject_id,
            teacher_id: teacher_id || entry.teacher_id,
            room_id: room_id !== undefined ? (room_id ? Number(room_id) : null) : entry.room_id,
            day_id: day_id || entry.day_id,
            time_slot_id: time_slot_id || entry.time_slot_id,
            lab_group_id: entry.lab_group_id,
            allowSecondTheorySameDay: Boolean(allow_same_day),
            allowNonAdjacentSameDay: Boolean(allow_same_day)
        };

        let ignoreIds = [Number(id)];
        if (Array.isArray(peer_ids) && peer_ids.length > 0) {
            ignoreIds = Array.from(new Set([...ignoreIds, ...peer_ids.map(Number).filter(Boolean)]));
        }
        if (entry.lab_group_id) {
            const [peerRows] = await db.query('SELECT id FROM timetable WHERE lab_group_id = ?', [entry.lab_group_id]);
            ignoreIds = Array.from(new Set([...ignoreIds, ...peerRows.map(r => r.id)]));
        } else {
            // Find theory merged peers (same slot, teacher, room)
            const [peerRows] = await db.query(
                'SELECT id FROM timetable WHERE day_id = ? AND time_slot_id = ? AND teacher_id = ? AND (room_id = ? OR (room_id IS NULL AND ? IS NULL)) AND status = "active"',
                [entry.day_id, entry.time_slot_id, entry.teacher_id, entry.room_id, entry.room_id]
            );
            ignoreIds = Array.from(new Set([...ignoreIds, ...peerRows.map(r => r.id)]));
        }

        // Determine all target sections & target slot IDs (including 2nd lab slot when moving a lab)
        let targetSectionIdsForMove = [Number(entry.section_id)];
        if (ignoreIds.length > 1) {
            const [ignSecs] = await db.query('SELECT DISTINCT section_id FROM timetable WHERE id IN (?)', [ignoreIds]);
            targetSectionIdsForMove = Array.from(new Set([...targetSectionIdsForMove, ...ignSecs.map(r => Number(r.section_id))]));
        }
        let targetSlotIdsForMove = [Number(proposal.time_slot_id)];
        let labMoveNextSlot = null;
        if (entry.lab_group_id) {
            const [secDept] = await db.query('SELECT c.department_id FROM sections s JOIN classes c ON s.class_id = c.id WHERE s.id = ?', [entry.section_id]);
            const allSlots = await getTimeSlotsForDepartment(secDept[0]?.department_id, true);
            const targetIndex = allSlots.findIndex(s => s.id === Number(proposal.time_slot_id));
            const targetSlot = allSlots[targetIndex];
            const nextSlot = allSlots[targetIndex + 1];
            if (targetIndex !== -1 && nextSlot && nextSlot.slot_order === targetSlot.slot_order + 1) {
                labMoveNextSlot = nextSlot;
                targetSlotIdsForMove.push(Number(nextSlot.id));
            }
        }

        // Auto-treat Library / Self Learning / Remedial on the target slot(s) as replaceable when moving a regular/online class
        const [propSubRow] = await db.query('SELECT short_code FROM subjects WHERE id = ?', [Number(proposal.subject_id)]);
        const propSubCode = String(propSubRow[0]?.short_code || '').toUpperCase().trim();
        const isPropUtility = ['SL', 'REM', 'REMEDIAL', 'LIB'].includes(propSubCode);
        let utilityIdsToReplace = [];
        if (!isPropUtility) {
            const [utilRows] = await db.query(`
                SELECT tt.id
                FROM timetable tt
                JOIN subjects s ON tt.subject_id = s.id
                WHERE tt.session_id = ? AND tt.status = 'active'
                  AND tt.section_id IN (?)
                  AND tt.day_id = ?
                  AND tt.time_slot_id IN (?)
                  AND UPPER(TRIM(COALESCE(s.short_code, ''))) IN ('SL', 'REM', 'REMEDIAL', 'LIB')
            `, [Number(entry.session_id), targetSectionIdsForMove, Number(proposal.day_id), targetSlotIdsForMove]);
            utilityIdsToReplace = utilRows.map(r => Number(r.id)).filter(uid => !ignoreIds.includes(uid));
        }

        // Optional confirmed forceful replacement of an existing Online (Virtual) / displaced class on the target slot
        const reqReplaceIds = Array.isArray(replace_entry_ids)
            ? [...new Set(replace_entry_ids.map(Number).filter(Boolean))]
            : [];
        let validatedReplaceIds = [];
        if (reqReplaceIds.length > 0) {
            const [repRows] = await db.query(
                'SELECT id FROM timetable WHERE id IN (?) AND session_id = ? AND section_id IN (?) AND status = "active"',
                [reqReplaceIds, Number(entry.session_id), targetSectionIdsForMove]
            );
            validatedReplaceIds = repRows.map(r => Number(r.id)).filter(rid => !ignoreIds.includes(rid));
        }

        const idsToDeleteAtTarget = Array.from(new Set([...utilityIdsToReplace, ...validatedReplaceIds]));
        const validationIgnoreIds = Array.from(new Set([...ignoreIds, ...idsToDeleteAtTarget]));

        // Set isShared flag in proposal so that if they move a block as a whole, it validates correctly
        proposal.isShared = ignoreIds.length > 1;

        // If swapping to/from a system placeholder ('Class Teacher' TBA booking or 'Online' virtual slot),
        // allow flexible slot assignment without blocking on section_subjects pre-allocation mismatch.
        const sysTeachersUpd = await ensureSystemTeachers(db);
        const sysIdSetUpd = new Set(sysTeachersUpd.dummyTeacherIds.map(Number));
        if (sysIdSetUpd.has(Number(entry.teacher_id)) || sysIdSetUpd.has(Number(proposal.teacher_id))) {
            proposal.allowUnallocatedPreview = true;
        }
        const nextIsOnline = is_online !== undefined
            ? (is_online ? 1 : 0)
            : (Number(proposal.teacher_id) === Number(sysTeachersUpd.onlineTeacherId) && !proposal.room_id ? 1 : (Number(proposal.room_id) ? 0 : entry.is_online));

        // Validate move unless forced or no scheduling attributes changed
        const isMove = proposal.subject_id !== entry.subject_id ||
            proposal.teacher_id !== entry.teacher_id ||
            proposal.room_id !== entry.room_id ||
            proposal.day_id !== entry.day_id ||
            proposal.time_slot_id !== entry.time_slot_id;

        if (!force && isMove) {
            const validation = await TimetableEngine.validateMove(entry.session_id, proposal, validationIgnoreIds);
            if (!validation.valid) {
                return res.status(409).json({ success: false, message: validation.reason, isConflict: true });
            }
        }

        if (idsToDeleteAtTarget.length > 0 && isMove) {
            await db.query('DELETE FROM timetable WHERE id IN (?)', [idsToDeleteAtTarget]);
        }

        const nextHidden = is_hidden !== undefined ? (is_hidden ? 1 : 0) : entry.is_hidden;

        // Handle 2-slot lab group updates (moving slots OR updating room/teacher/subject across both consecutive slots)
        if (entry.lab_group_id) {
            const [labPeers] = await db.query('SELECT * FROM timetable WHERE lab_group_id = ? ORDER BY id ASC', [entry.lab_group_id]);
            const isSlotMove = proposal.day_id !== entry.day_id || proposal.time_slot_id !== entry.time_slot_id;
            if (isSlotMove && labPeers.length === 2) {
                const nextSlot = labMoveNextSlot;
                if (nextSlot) {
                    await db.query(`
                        UPDATE timetable 
                        SET subject_id = ?, teacher_id = ?, room_id = ?, day_id = ?, time_slot_id = ?, is_hidden = ?, is_online = ?
                        WHERE id = ?
                    `, [proposal.subject_id, proposal.teacher_id, proposal.room_id, proposal.day_id, proposal.time_slot_id, nextHidden, nextIsOnline, labPeers[0].id]);
                    await db.query(`
                        UPDATE timetable 
                        SET subject_id = ?, teacher_id = ?, room_id = ?, day_id = ?, time_slot_id = ?, is_hidden = ?, is_online = ?
                        WHERE id = ?
                    `, [proposal.subject_id, proposal.teacher_id, proposal.room_id, proposal.day_id, nextSlot.id, nextHidden, nextIsOnline, labPeers[1].id]);

                    await db.query(`INSERT INTO audit_logs (user_id, action, table_name, record_id, old_value, new_value) VALUES (?, ?, ?, ?, ?, ?)`,
                        [req.user.id, 'manual_edit', 'timetable', id, JSON.stringify(entry), JSON.stringify(proposal)]);

                    return res.json({ success: true, message: 'Lab session moved successfully.' });
                }
            } else if (!isSlotMove && labPeers.length > 1) {
                await db.query(`
                    UPDATE timetable 
                    SET subject_id = ?, teacher_id = ?, room_id = ?, is_hidden = ?, is_online = ?
                    WHERE lab_group_id = ?
                `, [proposal.subject_id, proposal.teacher_id, proposal.room_id, nextHidden, nextIsOnline, entry.lab_group_id]);

                await db.query(`INSERT INTO audit_logs (user_id, action, table_name, record_id, old_value, new_value) VALUES (?, ?, ?, ?, ?, ?)`,
                    [req.user.id, 'manual_edit', 'timetable', id, JSON.stringify(entry), JSON.stringify(proposal)]);

                return res.json({ success: true, message: 'Lab session updated successfully.' });
            }
        }

        // Apply update
        await db.query(`
            UPDATE timetable 
            SET subject_id = ?, teacher_id = ?, room_id = ?, day_id = ?, time_slot_id = ?, is_hidden = ?, is_online = ?
            WHERE id = ?
        `, [proposal.subject_id, proposal.teacher_id, proposal.room_id, proposal.day_id, proposal.time_slot_id, nextHidden, nextIsOnline, id]);

        // Audit
        await db.query(`INSERT INTO audit_logs (user_id, action, table_name, record_id, old_value, new_value) VALUES (?, ?, ?, ?, ?, ?)`,
            [req.user.id, 'manual_edit', 'timetable', id, JSON.stringify(entry), JSON.stringify(proposal)]);

        res.json({ success: true, message: 'Timetable updated successfully.' });
    } catch (error) {
        next(error);
    }
};

// @route   PATCH /api/timetable/:id/toggle-hidden
export const toggleHiddenSlot = async (req, res, next) => {
    try {
        const { id } = req.params;
        const { is_hidden } = req.body;

        const [existing] = await db.query('SELECT * FROM timetable WHERE id = ?', [id]);
        if (existing.length === 0) {
            return res.status(404).json({ success: false, message: 'Timetable entry not found.' });
        }

        if (req.departmentId) {
            const [deptCheck] = await db.query('SELECT c.department_id FROM sections sec JOIN classes c ON sec.class_id = c.id WHERE sec.id = ?', [existing[0].section_id]);
            if (deptCheck.length > 0 && deptCheck[0].department_id !== req.departmentId) {
                return res.status(403).json({ success: false, message: 'Forbidden' });
            }
        }

        const hiddenVal = is_hidden ? 1 : 0;
        if (existing[0].lab_group_id) {
            await db.query('UPDATE timetable SET is_hidden = ? WHERE lab_group_id = ? AND section_id = ?', [hiddenVal, existing[0].lab_group_id, existing[0].section_id]);
        } else {
            await db.query('UPDATE timetable SET is_hidden = ? WHERE id = ?', [hiddenVal, id]);
        }

        res.json({ success: true, message: 'Slot visibility updated successfully.' });
    } catch (error) {
        next(error);
    }
};

// @route   DELETE /api/timetable/:id
export const deleteTimetableSlot = async (req, res, next) => {
    try {
        const { id } = req.params;

        const [existing] = await db.query('SELECT * FROM timetable WHERE id = ?', [id]);
        if (existing.length > 0) {
            // Scope check
            if (req.departmentId) {
                const [deptCheck] = await db.query('SELECT c.department_id FROM sections sec JOIN classes c ON sec.class_id = c.id WHERE sec.id = ?', [existing[0].section_id]);
                if (deptCheck.length > 0 && deptCheck[0].department_id !== req.departmentId) {
                    return res.status(403).json({ success: false, message: 'Forbidden' });
                }
            }

            if (existing[0].lab_group_id && req.query.single !== 'true') {
                await db.query('DELETE FROM timetable WHERE lab_group_id = ? AND section_id = ?', [existing[0].lab_group_id, existing[0].section_id]);
            } else {
                await db.query('DELETE FROM timetable WHERE id = ?', [id]);
            }
            await db.query(`INSERT INTO audit_logs (user_id, action, table_name, record_id, old_value) VALUES (?, ?, ?, ?, ?)`,
                [req.user.id, 'delete_slot', 'timetable', id, JSON.stringify(existing[0])]);
        }

        res.json({ success: true, message: 'Slot removed.' });
    } catch (error) {
        next(error);
    }
};

// @route   POST /api/timetable/swap
export const swapTimetableSlots = async (req, res, next) => {
    try {
        const { id1, id2 } = req.body; // if id2 is null, it's a move to an empty slot. We need source and target day/slot.

        // Complex swap requires fetching both, validating both simultaneously.
        // For now, returning standard message.
        res.status(501).json({ success: false, message: 'Swap API implemented in the next iteration.' });
    } catch (error) {
        next(error);
    }
};

// @route   GET /api/timetable/schema
// Returns days and timeslots
export const getTimetableSchema = async (req, res, next) => {
    try {
        const [days] = await db.query('SELECT * FROM days ORDER BY day_order ASC');
        const departmentId = req.departmentId || req.query.department_id || null;
        const slots = await getTimeSlotsForDepartment(departmentId, false);
        res.json({ success: true, data: { days, slots } });
    } catch (error) {
        next(error);
    }
};

// @route   POST /api/timetable
// Manual create a specific slot (supports single section_id or merged section_ids array)
export const createTimetableSlot = async (req, res, next) => {
    try {
        let {
            session_id,
            section_id,
            section_ids,
            subject_id,
            teacher_id,
            room_id,
            day_id,
            time_slot_id,
            time_slot_ids,
            allocation_type,
            assign_allocation,
            book_without_teacher,
            replace_utility,
            replace_entry_ids,
            lab_group_id,
            allow_same_day,
            force,
            is_hidden
        } = req.body;

        const targetSections = Array.isArray(section_ids) && section_ids.length > 0
            ? [...new Set(section_ids.map(Number).filter(Boolean))]
            : (section_id ? [Number(section_id)] : []);

        if (targetSections.length === 0) {
            return res.status(400).json({ success: false, message: 'Section is required.' });
        }

        if (!session_id) {
            const [secSessRows] = await db.query(
                'SELECT c.session_id FROM sections s JOIN classes c ON s.class_id = c.id WHERE s.id = ? LIMIT 1',
                [targetSections[0]]
            );
            if (secSessRows.length > 0 && secSessRows[0].session_id) {
                session_id = secSessRows[0].session_id;
            }
        }
        if (!session_id) {
            return res.status(400).json({ success: false, message: 'Session ID is required.' });
        }

        const targetSlots = Array.isArray(time_slot_ids) && time_slot_ids.length > 0
            ? [...new Set(time_slot_ids.map(Number).filter(Boolean))]
            : (time_slot_id ? [Number(time_slot_id)] : []);

        if (targetSlots.length === 0) {
            return res.status(400).json({ success: false, message: 'Time slot is required.' });
        }

        const sysTeachersCreate = await ensureSystemTeachers(db);
        let effectiveTeacherId = teacher_id ? Number(teacher_id) : null;
        const isPlaceholderBooking = Boolean(book_without_teacher && !effectiveTeacherId);
        if (isPlaceholderBooking) {
            effectiveTeacherId = sysTeachersCreate.classTeacherId;
        }
        const isOnlinePlaceholder = Boolean(effectiveTeacherId && Number(effectiveTeacherId) === Number(sysTeachersCreate.onlineTeacherId));
        const nextIsOnlineCreate = req.body.is_online !== undefined
            ? (req.body.is_online ? 1 : 0)
            : (isOnlinePlaceholder && !room_id ? 1 : 0);

        if (!effectiveTeacherId) {
            return res.status(400).json({ success: false, message: 'Please select a faculty member or choose Book Without Faculty.' });
        }

        // Scope check
        if (req.departmentId) {
            const [deptCheck] = await db.query('SELECT c.department_id FROM sections sec JOIN classes c ON sec.class_id = c.id WHERE sec.id IN (?)', [targetSections]);
            if (deptCheck.some(row => row.department_id !== req.departmentId)) {
                return res.status(403).json({ success: false, message: 'Forbidden' });
            }
        }

        // Automatically treat Self Learning / Remedial / Library placeholder rows as replaceable when scheduling a regular/online class
        const [newSubjRow] = await db.query('SELECT short_code FROM subjects WHERE id = ?', [Number(subject_id)]);
        const newSubjCode = String(newSubjRow[0]?.short_code || '').toUpperCase().trim();
        const isInsertingUtility = ['SL', 'REM', 'REMEDIAL', 'LIB'].includes(newSubjCode);

        let utilityIdsToDelete = [];
        if (replace_utility || !isInsertingUtility) {
            const [utilRows] = await db.query(`
                SELECT tt.id
                FROM timetable tt
                JOIN subjects s ON tt.subject_id = s.id
                WHERE tt.session_id = ? AND tt.status = 'active'
                  AND tt.section_id IN (?)
                  AND tt.day_id = ?
                  AND tt.time_slot_id IN (?)
                  AND UPPER(TRIM(COALESCE(s.short_code, ''))) IN ('SL', 'REM', 'REMEDIAL', 'LIB')
            `, [Number(session_id), targetSections, Number(day_id), targetSlots]);
            utilityIdsToDelete = utilRows.map(r => r.id);
        }

        const reqReplaceIdsCreate = Array.isArray(replace_entry_ids)
            ? [...new Set(replace_entry_ids.map(Number).filter(Boolean))]
            : [];
        let validatedReplaceIdsCreate = [];
        if (reqReplaceIdsCreate.length > 0) {
            const [repRows] = await db.query(
                'SELECT id FROM timetable WHERE id IN (?) AND session_id = ? AND section_id IN (?) AND status = "active"',
                [reqReplaceIdsCreate, Number(session_id), targetSections]
            );
            validatedReplaceIdsCreate = repRows.map(r => r.id);
        }

        const allIdsToDeleteBeforeInsert = Array.from(new Set([...utilityIdsToDelete, ...validatedReplaceIdsCreate]));

        const isShared = targetSections.length > 1;
        const effectiveAllocType = allocation_type || (targetSlots.length > 1 ? 'lab' : 'theory');

        if (!force) {
            const ignoreIds = allIdsToDeleteBeforeInsert.length > 0 ? allIdsToDeleteBeforeInsert : null;
            for (const secId of targetSections) {
                for (const slotId of targetSlots) {
                    const proposal = {
                        session_id: Number(session_id),
                        section_id: secId,
                        subject_id: Number(subject_id),
                        teacher_id: effectiveTeacherId,
                        room_id: room_id ? Number(room_id) : null,
                        day_id: Number(day_id),
                        time_slot_id: slotId,
                        allocation_type: effectiveAllocType,
                        isShared,
                        allowSecondTheorySameDay: Boolean(allow_same_day),
                        allowNonAdjacentSameDay: Boolean(allow_same_day),
                        allowUnallocatedPreview: Boolean(assign_allocation || isPlaceholderBooking || isOnlinePlaceholder)
                    };
                    const validation = await TimetableEngine.validateMove(session_id, proposal, ignoreIds);
                    if (!validation.valid) {
                        return res.status(409).json({ success: false, message: validation.reason, isConflict: true });
                    }
                }
            }
        }

        if (allIdsToDeleteBeforeInsert.length > 0) {
            await db.query('DELETE FROM timetable WHERE id IN (?)', [allIdsToDeleteBeforeInsert]);
        }

        // Persist faculty assignment in section_subjects only when a real faculty was chosen
        if (assign_allocation && !isPlaceholderBooking) {
            for (const secId of targetSections) {
                const [existingAlloc] = await db.query(
                    'SELECT id, room_id FROM section_subjects WHERE section_id = ? AND subject_id = ? AND allocation_type = ?',
                    [secId, Number(subject_id), effectiveAllocType]
                );
                if (existingAlloc.length > 0) {
                    const preservedRoom = existingAlloc[0].room_id || (effectiveAllocType === 'lab' && room_id ? Number(room_id) : null);
                    await db.query(
                        'UPDATE section_subjects SET teacher_id = ?, room_id = ? WHERE id = ?',
                        [effectiveTeacherId, preservedRoom, existingAlloc[0].id]
                    );
                } else {
                    const initialRoom = effectiveAllocType === 'lab' && room_id ? Number(room_id) : null;
                    await db.query(
                        'INSERT INTO section_subjects (section_id, subject_id, teacher_id, allocation_type, room_id) VALUES (?, ?, ?, ?, ?)',
                        [secId, Number(subject_id), effectiveTeacherId, effectiveAllocType, initialRoom]
                    );
                }
            }
        }

        const effectiveLabGroupId = lab_group_id || (targetSlots.length > 1 ? crypto.randomUUID() : null);
        const hiddenVal = is_hidden ? 1 : 0;
        const insertedIds = [];
        for (const secId of targetSections) {
            for (const slotId of targetSlots) {
                const [result] = await db.query(`
                    INSERT INTO timetable (session_id, section_id, subject_id, teacher_id, room_id, day_id, time_slot_id, lab_group_id, is_hidden, is_online, created_by)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                `, [session_id, secId, subject_id, effectiveTeacherId, room_id || null, day_id, slotId, effectiveLabGroupId, hiddenVal, nextIsOnlineCreate, req.user.id]);
                insertedIds.push(result.insertId);
            }
        }

        await db.query(`INSERT INTO audit_logs (user_id, action, table_name, record_id, new_value) VALUES (?, ?, ?, ?, ?)`,
            [req.user.id, 'manual_assign', 'timetable', insertedIds[0], JSON.stringify({ session_id, section_ids: targetSections, subject_id, teacher_id: effectiveTeacherId, book_without_teacher: isPlaceholderBooking, room_id, day_id, time_slot_ids: targetSlots, assign_allocation: Boolean(assign_allocation && !isPlaceholderBooking) })]);

        res.json({ success: true, message: isPlaceholderBooking ? 'Slot booked (Faculty Pending — edit anytime to assign faculty).' : 'Slot assigned successfully.', id: insertedIds[0], ids: insertedIds });
    } catch (error) {
        next(error);
    }
};

// @route   GET /api/timetable/daily
// Fetch daily timetable for a specific date, including leaves and replacements
export const getDailyTimetable = async (req, res, next) => {
    try {
        let { date, session_id, department_id } = req.query;
        if (!date) {
            return res.status(400).json({ success: false, message: 'Date is required' });
        }
        if (!session_id) {
            const [activeSession] = await db.query('SELECT id FROM academic_sessions WHERE is_active = 1 LIMIT 1');
            if (activeSession.length > 0) {
                session_id = activeSession[0].id;
            } else {
                return res.status(400).json({ success: false, message: 'Session ID is required or no active session found.' });
            }
        }

        // Determine day of the week
        // JavaScript Date getDay(): 0=Sunday, 1=Monday, ..., 6=Saturday
        // Our 'days' table usually matches standard days. Let's get the name.
        const parts = date.split('-').map(Number);
        const jsDate = new Date(parts[0], parts[1] - 1, parts[2]);
        const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
        const dayName = dayNames[jsDate.getDay()];

        // Check if date is declared as a holiday
        const scopedDeptId = (req.user?.role === 'DEPARTMENT_ADMIN' && req.departmentId) || (req.user?.role === 'FACULTY' && req.departmentId && department_id)
            ? req.departmentId
            : null;
        const targetDeptId = scopedDeptId || (department_id ? parseInt(department_id) : null);
        let holidayQuery = `
            SELECT h.*, s.name as session_name, d.name as department_name 
            FROM holidays h
            LEFT JOIN academic_sessions s ON h.session_id = s.id
            LEFT JOIN departments d ON h.department_id = d.id
            WHERE h.holiday_date = ? AND h.is_active = 1
        `;
        const holidayParams = [date];
        if (targetDeptId) {
            holidayQuery += ' AND (h.department_id IS NULL OR h.department_id = ?)';
            holidayParams.push(targetDeptId);
        } else {
            holidayQuery += ' AND h.department_id IS NULL';
        }
        holidayQuery += ' LIMIT 1';

        const [holidayRows] = await db.query(holidayQuery, holidayParams);
        const isHoliday = holidayRows.length > 0;
        const holidayInfo = isHoliday ? holidayRows[0] : null;

        const [dayResult] = await db.query('SELECT id FROM days WHERE name = ? OR name LIKE ? LIMIT 1', [dayName, dayName + '%']);
        if (dayResult.length === 0) {
            return res.json({ success: true, data: [], is_holiday: isHoliday, holiday: holidayInfo, message: `No active day found for ${dayName}` });
        }
        const day_id = dayResult[0].id;

        // Fetch timetable for that day and session
        let query = `
            SELECT t.id, t.session_id, t.section_id, t.subject_id, t.teacher_id, t.room_id, t.is_online, t.day_id, t.time_slot_id, t.lab_group_id,
                   c.department_id as class_department_id, c.program_name, c.semester, c.term_type, sec.section_name, sec.student_strength,
                   (SELECT COUNT(id) FROM sections WHERE class_id = c.id) as total_sections,
                   sub.full_name as subject_name, sub.short_code as subject_code, sub.subject_type, sub.p_credit, sub.l_credit, sub.t_credit, sub.is_elective,
                   ce.elective_group, ce.student_percent as elective_student_percent, ce.student_count as elective_student_count, ce.batch_code as elective_batch_code,
                   tch.full_name as teacher_name, tch.short_name as teacher_short_name,
                   r.room_number, r.building_id as room_building_id, b.name as room_building_name, d.name as department_name, d.short_code as department_code,
                   COALESCE(c.building_id, d.building_id) as class_building_id,
                   s.start_time, s.end_time, s.slot_order,
                   (
                       SELECT ss.allocation_type 
                       FROM section_subjects ss 
                       WHERE ss.section_id = t.section_id 
                         AND ss.subject_id = t.subject_id 
                         AND ss.teacher_id = t.teacher_id 
                       ORDER BY 
                         CASE 
                           WHEN t.lab_group_id IS NOT NULL AND ss.allocation_type = 'lab' THEN 1
                           WHEN t.lab_group_id IS NULL AND ss.allocation_type = 'theory' THEN 1
                           ELSE 2 
                         END
                       LIMIT 1
                   ) as allocation_type
            FROM timetable t
            JOIN sections sec ON t.section_id = sec.id
            JOIN classes c ON sec.class_id = c.id
            JOIN subjects sub ON t.subject_id = sub.id
            LEFT JOIN class_electives ce ON ce.class_id = c.id AND ce.subject_id = t.subject_id
            LEFT JOIN teachers tch ON t.teacher_id = tch.id
            LEFT JOIN rooms r ON t.room_id = r.id
            LEFT JOIN buildings b ON r.building_id = b.id
            LEFT JOIN departments d ON c.department_id = d.id
            JOIN time_slots s ON t.time_slot_id = s.id
            WHERE t.session_id = ? AND t.day_id = ? AND t.status = 'active'
        `;
        if (req.user?.role !== 'SUPER_ADMIN') {
            query += ' AND COALESCE(d.timetable_enabled, 1) = 1';
        }
        const params = [session_id, day_id];

        if (scopedDeptId) {
            query += ' AND c.department_id = ?';
            params.push(scopedDeptId);
        } else if (department_id) {
            query += ' AND c.department_id = ?';
            params.push(department_id);
        }

        query += ' ORDER BY s.slot_order ASC, c.program_name ASC, c.semester ASC, sec.section_name ASC';

        const [timetable] = await db.query(query, params);

        // Fetch all leaves (both approved and pending) for this date
        const [leaves] = await db.query(`
            SELECT id, teacher_id, leave_start, leave_end, reason, status
            FROM teacher_leaves
            WHERE LOWER(status) IN ('approved', 'pending') AND DATE(leave_start) <= ? AND DATE(leave_end) >= ?
        `, [date, date]);

        const leaveMap = {}; // teacher_id -> leave object
        leaves.forEach(l => leaveMap[l.teacher_id] = l);

        // Fetch all replacements for this day (status approved or pending, matching date if effective_date set)
        const [replacements] = await db.query(`
            SELECT r.id, r.leave_id, r.timetable_id, r.substitute_teacher_id, r.time_slot_id, r.day_id, r.effective_date,
                   t.full_name as substitute_name, t.short_name as substitute_short_name,
                   COALESCE(l.teacher_id, tt.teacher_id) as absent_teacher_id
            FROM timetable_replacements r
            JOIN teachers t ON r.substitute_teacher_id = t.id
            LEFT JOIN teacher_leaves l ON r.leave_id = l.id
            LEFT JOIN timetable tt ON r.timetable_id = tt.id
            WHERE r.day_id = ? AND LOWER(r.status) IN ('approved', 'pending')
              AND (
                  (r.effective_date IS NOT NULL AND DATE(r.effective_date) = ?)
                  OR (r.effective_date IS NULL AND (r.leave_id IS NULL OR (DATE(l.leave_start) <= ? AND DATE(l.leave_end) >= ?)))
              )
        `, [day_id, date, date, date]);

        // Merge Data
        const enrichedTimetable = timetable.map(slot => {
            let is_on_leave = false;
            let leave_id = null;
            let replacement = null;

            if (slot.teacher_id && leaveMap[slot.teacher_id]) {
                is_on_leave = true;
                leave_id = leaveMap[slot.teacher_id].id;
            }

            // Check exact timetable entry match first (covers direct SL / Library engagements cleanly), then leave match
            replacement = replacements.find(r => r.timetable_id && Number(r.timetable_id) === Number(slot.id))
                || replacements.find(r =>
                    (r.leave_id && leave_id && Number(r.leave_id) === Number(leave_id) && Number(r.time_slot_id) === Number(slot.time_slot_id)) ||
                    (!r.timetable_id && slot.teacher_id && r.absent_teacher_id && Number(r.absent_teacher_id) === Number(slot.teacher_id) && Number(r.time_slot_id) === Number(slot.time_slot_id))
                );

            if (replacement && (leave_id || replacement.leave_id)) {
                is_on_leave = true;
            }

            return {
                ...slot,
                is_on_leave,
                leave_id,
                replacement_id: replacement ? replacement.id : null,
                replacement_teacher_id: replacement ? replacement.substitute_teacher_id : null,
                replacement_teacher_name: replacement ? replacement.substitute_name : null,
                replacement_teacher_short_name: replacement ? replacement.substitute_short_name : null,
            };
        });

        res.json({
            success: true,
            data: enrichedTimetable,
            day_name: dayName,
            is_holiday: isHoliday,
            holiday: holidayInfo
        });
    } catch (error) {
        next(error);
    }
};

// @route   GET /api/timetable/unassigned
export const getUnassignedWorkloads = async (req, res, next) => {
    try {
        const { session_id, department_id } = req.query;
        if (!session_id) return res.status(400).json({ success: false, message: 'session_id is required' });

        const deptId = req.departmentId || (department_id && department_id !== 'all' ? department_id : null);
        const utilityCodes = new Set(['SL', 'REM', 'REMEDIAL', 'LIB', 'ENGAGE', 'MENTORING']);
        const normProg = (name) => String(name || '').replace(/\s+[A-Z][0-9]+$/i, '').trim().replace(/[\s.\-]/g, '').toLowerCase();

        // 1. Active sections in active classes for this session/department
        let secQuery = `
            SELECT sec.id as section_id, sec.section_name, sec.class_id, sec.home_room_id, sec.student_strength,
                   c.program_name, c.semester, c.department_id
            FROM sections sec
            JOIN classes c ON sec.class_id = c.id
            WHERE c.session_id = ? AND c.is_active = 1
        `;
        const secParams = [session_id];
        if (deptId) {
            secQuery += ' AND c.department_id = ?';
            secParams.push(deptId);
        }
        secQuery += ' ORDER BY c.semester ASC, c.program_name ASC, sec.section_name ASC';
        const [sections] = await db.query(secQuery, secParams);

        if (sections.length === 0) {
            return res.json({ success: true, data: [] });
        }

        const classIds = [...new Set(sections.map(s => s.class_id))];
        const sectionIds = sections.map(s => s.section_id);
        const deptIds = [...new Set(sections.map(s => s.department_id).filter(Boolean))];

        // 2. Selected electives for active classes
        const [ceRows] = await db.query(
            'SELECT class_id, subject_id, elective_group FROM class_electives WHERE class_id IN (?)',
            [classIds]
        );
        const selectedElectiveSet = new Set(ceRows.map(r => `${r.class_id}_${r.subject_id}`));

        // 3. Active subjects for these departments (plus any active subjects explicitly referenced in section_subjects / class_electives)
        const [subjects] = await db.query(`
            SELECT id, department_id, program_name, semester, full_name, short_code, subject_type,
                   is_nptel, l_credit, t_credit, p_credit, is_elective
            FROM subjects
            WHERE is_active = 1
              AND (department_id IN (?) OR id IN (SELECT DISTINCT subject_id FROM section_subjects WHERE section_id IN (?)))
            ORDER BY full_name ASC
        `, [deptIds, sectionIds]);
        const subjectMap = new Map(subjects.map(s => [s.id, s]));

        // 4. Existing allocations in section_subjects (both teacher-assigned and room-only)
        const [ssRows] = await db.query(`
            SELECT ss.*, COALESCE(t.full_name, 'Faculty Not Assigned') as teacher_name, t.short_name as teacher_short_name, t.designation
            FROM section_subjects ss
            LEFT JOIN teachers t ON ss.teacher_id = t.id
            WHERE ss.section_id IN (?)
        `, [sectionIds]);
        const ssByKey = new Map();
        const explicitSsBySec = new Map();
        ssRows.forEach(ss => {
            const k = `${ss.section_id}_${ss.subject_id}_${ss.allocation_type}`;
            ssByKey.set(k, ss);
            if (!explicitSsBySec.has(ss.section_id)) explicitSsBySec.set(ss.section_id, []);
            explicitSsBySec.get(ss.section_id).push(ss);
        });

        // 5. Active timetable entries for counting scheduled sessions (+ TBA / Online placeholder bookings)
        const sysTeachersUn = await ensureSystemTeachers(db);
        const dummyTeacherId = sysTeachersUn.classTeacherId;
        const onlineTeacherId = sysTeachersUn.onlineTeacherId;

        const [ttRows] = await db.query(`
            SELECT tt.id, tt.section_id, tt.subject_id, tt.teacher_id, tt.room_id, tt.lab_group_id, tt.is_hidden,
                   tt.day_id, tt.time_slot_id,
                   r.room_type, r.room_number,
                   d.name as day_name, d.day_order,
                   ts.slot_order, ts.start_time, ts.end_time,
                   COALESCE(teach.full_name, 'Class Teacher') as tt_teacher_name,
                   COALESCE(teach.short_name, 'TBA') as tt_teacher_short
            FROM timetable tt
            LEFT JOIN rooms r ON tt.room_id = r.id
            LEFT JOIN days d ON tt.day_id = d.id
            LEFT JOIN time_slots ts ON tt.time_slot_id = ts.id
            LEFT JOIN teachers teach ON tt.teacher_id = teach.id
            WHERE tt.session_id = ? AND tt.status = 'active' AND tt.section_id IN (?)
            ORDER BY d.day_order ASC, ts.slot_order ASC
        `, [session_id, sectionIds]);

        const countScheduled = (secId, subId, allocType, teacherId, isOnline) => {
            const distinctKeys = new Set();
            const tbaKeys = new Set();
            const bookedMap = new Map();
            for (const tt of ttRows) {
                if (tt.section_id !== secId || tt.subject_id !== subId) continue;
                const isDummy = dummyTeacherId && Number(tt.teacher_id) === dummyTeacherId;
                const isOnlinePh = onlineTeacherId && Number(tt.teacher_id) === onlineTeacherId;
                if (teacherId && Number(tt.teacher_id) !== Number(teacherId) && !isDummy && !isOnlinePh) continue;
                const isLabMatch = allocType === 'lab' && (tt.lab_group_id !== null || tt.room_type === 'lab');
                const isTheoryMatch = allocType !== 'lab' && tt.lab_group_id === null && (Number(isOnline) === 1 || isOnlinePh || tt.room_id === null || tt.room_type !== 'lab');
                if (!isLabMatch && !isTheoryMatch) continue;

                const k = allocType === 'lab' ? (tt.lab_group_id || `id_${tt.id}`) : `id_${tt.id}`;
                distinctKeys.add(k);
                if (isDummy) tbaKeys.add(k);

                if (!bookedMap.has(k)) {
                    bookedMap.set(k, {
                        id: tt.id,
                        lab_group_id: tt.lab_group_id || null,
                        day_id: tt.day_id,
                        day_name: tt.day_name,
                        day_order: tt.day_order,
                        start_time: tt.start_time,
                        end_time: tt.end_time,
                        room_id: tt.room_id,
                        room_number: tt.room_number || null,
                        teacher_id: tt.teacher_id,
                        teacher_name: isDummy ? 'Class Teacher (TBA)' : (isOnlinePh ? 'Online (Virtual)' : tt.tt_teacher_name),
                        is_tba: Boolean(isDummy),
                        is_hidden: tt.is_hidden === 1 || tt.is_hidden === true
                    });
                } else {
                    const existingSlot = bookedMap.get(k);
                    if (tt.end_time && (!existingSlot.end_time || tt.end_time > existingSlot.end_time)) {
                        existingSlot.end_time = tt.end_time;
                    }
                    if (tt.start_time && (!existingSlot.start_time || tt.start_time < existingSlot.start_time)) {
                        existingSlot.start_time = tt.start_time;
                    }
                }
            }
            const bookedSlots = Array.from(bookedMap.values()).sort(
                (a, b) => Number(a.day_order || a.day_id) - Number(b.day_order || b.day_id) || String(a.start_time || '').localeCompare(String(b.start_time || ''))
            );
            return { scheduledCount: distinctKeys.size, bookedTbaCount: tbaKeys.size, bookedSlots };
        };

        const unassigned = [];

        for (const sec of sections) {
            const secNormProg = normProg(sec.program_name);
            const matchedSubjectIds = new Set();
            const matchedSubjects = [];

            // Match active subjects belonging to this class (core + selected electives)
            const seenSignature = new Set();
            for (const sub of subjects) {
                const sc = String(sub.short_code || '').toUpperCase().trim();
                if (utilityCodes.has(sc)) continue;

                let belongs = false;
                if (Number(sub.is_elective) === 1) {
                    belongs = selectedElectiveSet.has(`${sec.class_id}_${sub.id}`);
                } else if (Number(sub.department_id) === Number(sec.department_id) && Number(sub.semester) === Number(sec.semester)) {
                    if (!sub.program_name || normProg(sub.program_name) === secNormProg) {
                        belongs = true;
                    }
                }

                if (belongs) {
                    const sig = `${String(sub.full_name || '').trim().toLowerCase()}_${sub.subject_type}`;
                    // Prefer a subject that already has a section_subjects row if duplicates exist
                    const hasAlloc = ssByKey.has(`${sec.section_id}_${sub.id}_theory`) || ssByKey.has(`${sec.section_id}_${sub.id}_lab`);
                    if (!seenSignature.has(sig) || hasAlloc) {
                        if (seenSignature.has(sig) && hasAlloc) {
                            const idx = matchedSubjects.findIndex(m => `${String(m.full_name || '').trim().toLowerCase()}_${m.subject_type}` === sig);
                            if (idx >= 0) {
                                matchedSubjectIds.delete(matchedSubjects[idx].id);
                                matchedSubjects.splice(idx, 1);
                            }
                        }
                        seenSignature.add(sig);
                        matchedSubjectIds.add(sub.id);
                        matchedSubjects.push(sub);
                    }
                }
            }

            // Include valid explicit teacher allocations even if cross-dept (never include unselected electives)
            for (const ss of (explicitSsBySec.get(sec.section_id) || [])) {
                if (!ss.teacher_id || matchedSubjectIds.has(ss.subject_id)) continue;
                const sub = subjectMap.get(ss.subject_id);
                if (!sub) continue;
                const sc = String(sub.short_code || '').toUpperCase().trim();
                if (utilityCodes.has(sc)) continue;
                if (Number(sub.is_elective) === 1 && !selectedElectiveSet.has(`${sec.class_id}_${sub.id}`)) continue;
                matchedSubjectIds.add(sub.id);
                matchedSubjects.push(sub);
            }

            for (const sub of matchedSubjects) {
                const isNptel = Number(sub.is_nptel) === 1 || /nptel|mooc|swayam/i.test(`${sub.full_name || ''} ${sub.short_code || ''}`);
                const reqModes = [];
                const theoryCreditsTotal = Number(sub.l_credit || 0) + Number(sub.t_credit || 0);
                if (isNptel) {
                    reqModes.push({ allocation_type: 'theory', effective_required: 1 });
                } else {
                    if ((sub.subject_type === 'theory' || sub.subject_type === 'both') && theoryCreditsTotal > 0) {
                        reqModes.push({ allocation_type: 'theory', effective_required: theoryCreditsTotal });
                    }
                    if ((sub.subject_type === 'lab' || sub.subject_type === 'both') && Number(sub.p_credit || 0) > 0) {
                        reqModes.push({ allocation_type: 'lab', effective_required: Number(sub.p_credit) });
                    }
                }

                for (const mode of reqModes) {
                    const ss = ssByKey.get(`${sec.section_id}_${sub.id}_${mode.allocation_type}`) || null;
                    const teacherId = ss?.teacher_id || null;
                    const { scheduledCount, bookedTbaCount, bookedSlots } = countScheduled(sec.section_id, sub.id, mode.allocation_type, teacherId, ss?.is_online || 0);

                    if (!teacherId || scheduledCount < mode.effective_required || bookedTbaCount > 0) {
                        unassigned.push({
                            id: ss?.id || `unalloc_${sec.section_id}_${sub.id}_${mode.allocation_type}`,
                            section_id: sec.section_id,
                            subject_id: sub.id,
                            teacher_id: teacherId,
                            allocation_type: mode.allocation_type,
                            room_id: ss?.room_id || null,
                            is_online: ss?.is_online || 0,
                            subject_name: sub.full_name,
                            subject_code: sub.short_code,
                            subject_type: sub.subject_type,
                            is_elective: sub.is_elective,
                            is_nptel: sub.is_nptel,
                            weekly_lectures: theoryCreditsTotal,
                            weekly_practicals: sub.p_credit,
                            teacher_name: teacherId ? ss.teacher_name : 'Faculty Not Assigned',
                            designation: ss?.designation || null,
                            section_name: sec.section_name,
                            program_name: sec.program_name,
                            semester: sec.semester,
                            department_id: sec.department_id,
                            scheduled_count: scheduledCount,
                            booked_tba_count: bookedTbaCount,
                            booked_slots: bookedSlots,
                            effective_required: mode.effective_required,
                            missing_teacher: !teacherId,
                            has_allocation_row: Boolean(ss)
                        });
                    }
                }
            }
        }

        unassigned.sort((a, b) => {
            if (a.missing_teacher !== b.missing_teacher) return a.missing_teacher ? 1 : -1;
            if (Number(a.semester) !== Number(b.semester)) return Number(a.semester) - Number(b.semester);
            const progCmp = String(a.program_name || '').localeCompare(String(b.program_name || ''));
            if (progCmp !== 0) return progCmp;
            const secCmp = String(a.section_name || '').localeCompare(String(b.section_name || ''));
            if (secCmp !== 0) return secCmp;
            return String(a.subject_name || '').localeCompare(String(b.subject_name || ''));
        });

        res.json({ success: true, data: unassigned });
    } catch (error) {
        next(error);
    }
};

// @route   GET /api/timetable/occupancy
// University-wide room & teacher occupancy for a specific day + time slot
export const getSlotOccupancy = async (req, res, next) => {
    try {
        const { session_id, day_id, time_slot_id, ignore_ids } = req.query;
        if (!session_id || !day_id || !time_slot_id) {
            return res.status(400).json({ success: false, message: 'session_id, day_id, and time_slot_id are required.' });
        }

        const ignoreList = ignore_ids
            ? String(ignore_ids).split(',').map(Number).filter(Boolean)
            : [];

        let query = `
            SELECT room_id, teacher_id, section_id
            FROM timetable
            WHERE session_id = ? AND day_id = ? AND time_slot_id = ? AND status = 'active'
        `;
        const params = [Number(session_id), Number(day_id), Number(time_slot_id)];
        if (ignoreList.length > 0) {
            query += ' AND id NOT IN (?)';
            params.push(ignoreList);
        }

        const sysTeachersOcc = await ensureSystemTeachers(db);
        const sysIdSetOcc = new Set(sysTeachersOcc.dummyTeacherIds.map(Number));

        const [rows] = await db.query(query, params);
        const occupiedRoomIds = [...new Set(rows.map(r => r.room_id).filter(Boolean))];
        const occupiedTeacherIds = [...new Set(
            rows
                .map(r => r.teacher_id)
                .filter(idVal => Boolean(idVal) && !sysIdSetOcc.has(Number(idVal)))
        )];

        res.json({ success: true, data: { occupiedRoomIds, occupiedTeacherIds } });
    } catch (error) {
        next(error);
    }
};

// @route   GET /api/timetable/suggestions
import ConflictEngine from '../services/ConflictEngine.js';
export const getSlotSuggestions = async (req, res, next) => {
    try {
        const { session_id, section_id, section_ids, subject_id, teacher_id, allocation_type, room_id, ignore_id } = req.query;
        if (!session_id || !section_id || !subject_id || !allocation_type) {
            return res.status(400).json({ success: false, message: 'Missing parameters' });
        }

        const parsedTeacherId = (teacher_id && teacher_id !== 'null' && teacher_id !== 'undefined' && String(teacher_id).trim() !== '')
            ? parseInt(teacher_id)
            : null;

        const targetSectionIds = section_ids
            ? String(section_ids).split(',').map(Number).filter(Boolean)
            : [parseInt(section_id)];

        // Load department-aware time slots for the target section
        let contextOptions = {};
        if (targetSectionIds[0]) {
            const [secClassRow] = await db.query('SELECT class_id FROM sections WHERE id = ?', [targetSectionIds[0]]);
            if (secClassRow.length > 0) {
                contextOptions = { scope: 'class', targetId: secClassRow[0].class_id };
            }
        }

        const context = await TimetableEngine.loadContext(session_id, contextOptions);
        const conflictEngine = new ConflictEngine(context);

        // Treat Self Learning / Remedial / Library placeholder slots on the target section(s) as replaceable
        const utilitySubjectIds = new Set();
        const utilityLabels = new Map();
        for (const sub of context.subjects.values()) {
            const sc = String(sub.short_code || '').toUpperCase().trim();
            if (sc === 'SL' || sc === 'REM' || sc === 'REMEDIAL' || sc === 'LIB') {
                utilitySubjectIds.add(sub.id);
                utilityLabels.set(sub.id, sc === 'SL' ? 'Self Learning' : sc === 'LIB' ? 'Library' : 'Remedial');
            }
        }
        const replaceableIds = new Set();
        const replaceableByDaySlot = new Map();
        context.timetable.forEach(t => {
            if (targetSectionIds.includes(t.section_id) && utilitySubjectIds.has(t.subject_id)) {
                replaceableIds.add(t.id);
                replaceableByDaySlot.set(`${t.day_id}_${t.time_slot_id}`, utilityLabels.get(t.subject_id));
            }
        });

        let ignoreIds = [...replaceableIds];
        if (ignore_id) {
            const explicitIgnores = (Array.isArray(ignore_id) ? ignore_id : String(ignore_id).split(','))
                .map(Number)
                .filter(Boolean);
            ignoreIds.push(...explicitIgnores);
            const ignoredEntries = context.timetable.filter(t => explicitIgnores.includes(t.id));
            ignoredEntries.forEach(ie => {
                if (ie.lab_group_id) {
                    context.timetable.filter(t => t.lab_group_id === ie.lab_group_id).forEach(t => {
                        if (!ignoreIds.includes(t.id)) ignoreIds.push(t.id);
                    });
                } else {
                    context.timetable.filter(t =>
                        t.day_id === ie.day_id &&
                        t.time_slot_id === ie.time_slot_id &&
                        t.teacher_id === ie.teacher_id &&
                        t.room_id === ie.room_id
                    ).forEach(t => {
                        if (!ignoreIds.includes(t.id)) ignoreIds.push(t.id);
                    });
                }
            });
        }
        ignoreIds = [...new Set(ignoreIds)];

        // Also detect active Online (Virtual) entries on the target section(s) so slots with only an Online class
        // can still appear as available-with-confirmation-alert (if moved forcefully, the displaced Online slot returns to Unassigned)
        const baseIgnoreSet = new Set(ignoreIds);
        const onlineByDaySlot = new Map();
        const onlineDisplaceIds = [];
        context.timetable.forEach(t => {
            if (t.status !== 'active' || baseIgnoreSet.has(t.id)) return;
            if (!targetSectionIds.includes(t.section_id)) return;
            if (utilitySubjectIds.has(t.subject_id)) return;
            const isOnlineEntry = Number(t.is_online) === 1 || (context.onlineTeacherId && Number(t.teacher_id) === Number(context.onlineTeacherId));
            if (!isOnlineEntry) return;
            onlineDisplaceIds.push(t.id);
            const k = `${t.day_id}_${t.time_slot_id}`;
            if (!onlineByDaySlot.has(k)) {
                const subObj = context.subjects.get(t.subject_id);
                const tObj = context.teachers.get(t.teacher_id);
                onlineByDaySlot.set(k, {
                    ids: [],
                    subject_id: t.subject_id,
                    subject_code: subObj?.short_code || 'ONLINE',
                    subject_name: subObj?.full_name || 'Online Subject',
                    teacher_name: tObj?.full_name || 'Online (Virtual)'
                });
            }
            onlineByDaySlot.get(k).ids.push(t.id);
        });

        const days = context.days.filter(d => d.is_active !== 0 && conflictEngine.isValidWorkingTime(d.name, 'lecture'));
        const slots = context.timeSlots.filter(s => s.slot_type !== 'break');

        const primarySec = context.sections.get(targetSectionIds[0]);
        const targetBuildingId = primarySec?.building_id ? Number(primarySec.building_id) : null;
        const targetDeptId = primarySec?.department_id ? Number(primarySec.department_id) : null;
        const totalStrength = targetSectionIds.reduce((sum, sId) => {
            const s = context.sections.get(sId);
            return sum + (s?.student_strength || 0);
        }, 0);

        const allocInfo = context.allocations.get(`${targetSectionIds[0]}_${subject_id}_${allocation_type || 'theory'}`)
            || (context.allocationsByKey?.get(`${targetSectionIds[0]}_${subject_id}`)?.[0]);
        const isLabRequest = allocation_type === 'lab';
        const mergedSubjGrp = context.allocMergeGroupMap?.get(`${targetSectionIds[0]}_${subject_id}_${isLabRequest ? 'lab' : 'theory'}`) || null;
        const homeRoomIds = new Set(
            targetSectionIds
                .map(sId => Number(context.sections.get(sId)?.home_room_id))
                .filter(Boolean)
        );
        const rawPreferredRoomId = room_id ? parseInt(room_id)
            : (mergedSubjGrp?.room_id ? Number(mergedSubjGrp.room_id) : (isLabRequest ? (allocInfo?.room_id || null) : (primarySec?.home_room_id || allocInfo?.room_id || null)));
        const rawPrefRoomObj = rawPreferredRoomId ? context.rooms.get(Number(rawPreferredRoomId)) : null;
        // Never treat a pure Lab room as preferredRoomId when scheduling/moving a Theory class (and vice versa)
        const preferredRoomId = (rawPrefRoomObj && (
            (isLabRequest && rawPrefRoomObj.room_type === 'lab') ||
            (!isLabRequest && (rawPrefRoomObj.room_type === 'theory' || rawPrefRoomObj.room_type === 'both')) ||
            rawPrefRoomObj.room_type === 'both'
        ))
            ? Number(rawPreferredRoomId)
            : (isLabRequest ? null : (primarySec?.home_room_id ? Number(primarySec.home_room_id) : null));

        const prefRoomObj = preferredRoomId ? context.rooms.get(Number(preferredRoomId)) : null;
        const allocRoomObj = allocInfo?.room_id ? context.rooms.get(Number(allocInfo.room_id)) : null;
        const expectedLabType = isLabRequest ? (prefRoomObj?.lab_type || allocRoomObj?.lab_type || null) : null;

        const allAllocatedHomeRoomIds = new Set(
            Array.from(context.sections.values())
                .map(s => Number(s?.home_room_id))
                .filter(Boolean)
        );
        const isFirstYearReq = targetSectionIds.some(sId => {
            const s = context.sections.get(sId);
            const sem = parseInt(s?.semester, 10);
            return !isNaN(sem) && sem > 0 && (s?.term_type === 'yearly' ? sem === 1 : sem <= 2);
        });

        const getRoomDeptIds = (r) => Array.isArray(r.department_ids) && r.department_ids.length > 0
            ? r.department_ids.map(Number)
            : (r.department_id ? [Number(r.department_id)] : []);

        const isRoomStrictlyOwnedByDept = (r) => {
            if (!targetDeptId) return false;
            const rDepts = getRoomDeptIds(r);
            return rDepts.length === 1 && rDepts[0] === targetDeptId;
        };

        const isRoomOwnedByDept = (r) => {
            if (!targetDeptId) return false;
            return getRoomDeptIds(r).includes(targetDeptId);
        };

        const isRoomSharedWithDept = (r) => {
            const rDepts = getRoomDeptIds(r);
            return rDepts.length === 0 || (targetDeptId && rDepts.includes(targetDeptId) && rDepts.length > 1);
        };

        const isRoomOwnedOrShared = (r) => {
            const rDepts = getRoomDeptIds(r);
            return rDepts.length === 0 || (targetDeptId && rDepts.includes(targetDeptId));
        };

        const isLabTypeCompatible = (r, expected) => {
            if (!expected) return true;
            const eNorm = String(expected).toLowerCase().trim();
            const rNorm = String(r.lab_type || '').toLowerCase().trim();
            if (!rNorm) return true;
            return rNorm === eNorm || rNorm.includes(eNorm) || eNorm.includes(rNorm);
        };

        // Strictly separate Lab rooms vs Classroom/Theory rooms and keep department-compatible rooms only
        const matchesSlotType = (r) => {
            if (r.room_type === 'office') return false;
            if (Number(r.is_office) === 1 && !isLabRequest) return false;
            if (isLabRequest) {
                return r.room_type === 'lab' || (preferredRoomId && Number(r.id) === Number(preferredRoomId) && r.room_type === 'both');
            }
            return r.room_type === 'theory' || r.room_type === 'both';
        };

        const forMove = req.query.for_move === '1' || req.query.for_move === 'true';
        let allMatchingRooms = Array.from(context.rooms.values()).filter(r => {
            if (!matchesSlotType(r)) return false;
            if (preferredRoomId && Number(r.id) === Number(preferredRoomId)) return true;
            if (homeRoomIds.has(Number(r.id))) return true;
            // First-Year Theory slots/moves should NOT move into multi-dept shared rooms (e.g. AG+CSE) or other departments
            if (!isLabRequest && isFirstYearReq && !isRoomStrictlyOwnedByDept(r)) {
                return false;
            }
            if (!isRoomOwnedOrShared(r)) {
                // For explicit Manual Move on non-First-Year Theory slots, allow any free classroom in the same building as a last-resort fallback
                if (forMove && !isLabRequest && !isFirstYearReq && targetBuildingId && Number(r.building_id) === targetBuildingId) return true;
                return false;
            }
            if (isLabRequest && expectedLabType && !isLabTypeCompatible(r, expectedLabType)) return false;
            return true;
        });

        // Fallback within department/shared rooms matching type if strict filter yielded empty
        if (allMatchingRooms.length === 0) {
            allMatchingRooms = Array.from(context.rooms.values()).filter(r => {
                if (!matchesSlotType(r)) return false;
                if (!isLabRequest && isFirstYearReq) return isRoomStrictlyOwnedByDept(r) || homeRoomIds.has(Number(r.id));
                return isRoomOwnedOrShared(r);
            });
        }

        // Exclude zero-capacity placeholder rooms (e.g. cap=0 legacy rooms) when valid capacity rooms exist
        if (allMatchingRooms.some(r => Number(r.capacity || 0) > 0)) {
            allMatchingRooms = allMatchingRooms.filter(
                r => Number(r.capacity || 0) > 0 || (preferredRoomId && Number(r.id) === Number(preferredRoomId))
            );
        }

        const roomPriorityScore = (r) => {
            if (preferredRoomId && Number(r.id) === Number(preferredRoomId)) return -10000;
            if (!isLabRequest && homeRoomIds.has(Number(r.id))) return -5000;
            let score = 0;
            const sameBuilding = targetBuildingId && Number(r.building_id) === targetBuildingId;
            if (!sameBuilding) score += 1000;
            const isStrictOwn = isRoomStrictlyOwnedByDept(r);
            const isShared = isRoomSharedWithDept(r);
            const isUnallocatedShared = isShared && !allAllocatedHomeRoomIds.has(Number(r.id));
            if (isStrictOwn) score += 0;
            else if (isUnallocatedShared) score += 80; // Unallocated shared classrooms (e.g. AG+CSE) available cleanly for Senior moves
            else if (isRoomOwnedOrShared(r)) score += 150;
            else score += 600;
            if (isLabRequest && r.room_type !== 'lab') score += 300;
            if (!isLabRequest && r.room_type !== 'theory') score += 50;
            if (Number(r.capacity || 0) <= 0) score += 1200;
            else if (r.capacity >= totalStrength) score += 0;
            else if (r.capacity >= Math.floor(totalStrength * 0.7)) score += 350;
            else score += 900;
            return score;
        };

        const buildingRooms = targetBuildingId
            ? allMatchingRooms.filter(r => Number(r.building_id) === targetBuildingId)
            : [];
        const otherRooms = targetBuildingId
            ? allMatchingRooms.filter(r => Number(r.building_id) !== targetBuildingId)
            : allMatchingRooms;

        const rooms = [
            ...(buildingRooms.length > 0 ? buildingRooms : []),
            ...otherRooms
        ];
        // Ensure explicitly preferred room is always included if valid for the slot type
        if (preferredRoomId && prefRoomObj && matchesSlotType(prefRoomObj) && !rooms.some(r => r.id === prefRoomObj.id)) {
            rooms.unshift(prefRoomObj);
        }
        rooms.sort((a, b) => {
            const diff = roomPriorityScore(a) - roomPriorityScore(b);
            if (diff !== 0) return diff;
            const aFits = Number(a.capacity || 0) >= totalStrength;
            const bFits = Number(b.capacity || 0) >= totalStrength;
            if (aFits && bFits) return Number(a.capacity || 0) - Number(b.capacity || 0); // Tightest fit >= strength first
            return Number(b.capacity || 0) - Number(a.capacity || 0); // Largest available fallback if < strength
        });

        const isSharedBlock = targetSectionIds.length > 1;
        const validateBlockAtSlot = (dayId, slotId, rId, relaxedWorkload = false, allowSameDay = false) => {
            for (const secId of targetSectionIds) {
                const proposal = {
                    session_id: parseInt(session_id),
                    section_id: secId,
                    subject_id: parseInt(subject_id),
                    teacher_id: parsedTeacherId,
                    room_id: rId,
                    day_id: dayId,
                    time_slot_id: slotId,
                    allocation_type,
                    isShared: isSharedBlock,
                    allowSecondTheorySameDay: allowSameDay,
                    allowNonAdjacentSameDay: allowSameDay,
                    allowSameDayTheoryBlock: allowSameDay,
                    maxSameDayTheoryCount: allowSameDay ? 4 : undefined,
                    allowUnallocatedPreview: true
                };
                const val = conflictEngine.validateAssignment(proposal, ignoreIds);
                if (!val.valid) {
                    if (relaxedWorkload && parsedTeacherId && val.reason && (
                        val.reason.includes('weekly load') ||
                        val.reason.includes('daily load') ||
                        val.reason.includes('continuous classes')
                    )) {
                        // Allow checking physical freedom (teacher/room/section not busy at this exact slot)
                        const relaxedVal = conflictEngine.validateAssignment({ ...proposal, ignoreTeacherConflict: true }, ignoreIds);
                        if (!relaxedVal.valid) return false;
                        // Still ensure real faculty is NOT actually double-booked at (dayId, slotId) or marked Unavailable
                        const isSysDummySugg = Array.isArray(context.dummyTeacherIds) && context.dummyTeacherIds.includes(Number(parsedTeacherId));
                        if (!isSysDummySugg) {
                            const tBusy = context.timetable.some(t =>
                                t.status === 'active' &&
                                !ignoreIds.includes(t.id) &&
                                Number(t.teacher_id) === Number(parsedTeacherId) &&
                                t.day_id === dayId &&
                                t.time_slot_id === slotId
                            );
                            if (tBusy) return false;
                            const tPrefs = context.teacherPreferences?.get(parsedTeacherId) || [];
                            const unav = tPrefs.some(p => p.day_id === dayId && p.time_slot_id === slotId && p.preference_type === 'unavailable' && doesPrefTargetMatch(p, subject_id, secId) !== 'other');
                            if (unav) return false;
                        }
                        continue;
                    }
                    return false;
                }
            }
            return true;
        };

        const teacherPrefs = parsedTeacherId ? (context.teacherPreferences?.get(parsedTeacherId) || []) : [];
        const hasSingleSlotLabPref = allocation_type === 'lab' && teacherPrefs.some(p =>
            p.preference_type === 'preferred_lab_1slot' &&
            doesPrefTargetMatch(p, subject_id, targetSectionIds[0]) !== 'other'
        );
        const suggestions = [];
        const seenSlotKeys = new Set();

        const isOnlineSuggReq = Boolean(
            (parsedTeacherId && context.onlineTeacherId && Number(parsedTeacherId) === Number(context.onlineTeacherId)) ||
            Number(allocInfo?.is_online) === 1
        );
        const roomCandidatesForSugg = isOnlineSuggReq
            ? [{ id: null, room_number: 'Online (No Room)', building_id: null, capacity: 999 }, ...rooms]
            : rooms;

        const collectSuggestions = (relaxedWorkload, allowSameDay = false, displacesOnlinePass = false) => {
            const getOnlineConflictInfo = (dayId, s1Id, s2Id = null) => {
                if (!displacesOnlinePass) return null;
                const d1 = onlineByDaySlot.get(`${dayId}_${s1Id}`);
                const d2 = s2Id ? onlineByDaySlot.get(`${dayId}_${s2Id}`) : null;
                if (!d1 && !d2) return null;
                const ids = [...new Set([...(d1?.ids || []), ...(d2?.ids || [])])];
                const primary = d1 || d2;
                return { ...primary, ids };
            };
            if (allocation_type === 'theory') {
                const igSet = new Set(ignoreIds);
                for (const day of days) {
                    const existingSameSubjToday = context.timetable.filter(t =>
                        t.status === 'active' &&
                        !igSet.has(t.id) &&
                        Number(t.section_id) === Number(targetSectionIds[0]) &&
                        Number(t.day_id) === Number(day.id) &&
                        Number(t.subject_id) === Number(subject_id) &&
                        !t.lab_group_id
                    );
                    const sameSubjOrders = existingSameSubjToday
                        .map(t => slots.find(s => Number(s.id) === Number(t.time_slot_id))?.slot_order)
                        .filter(Boolean);
                    for (const slot of slots) {
                        const sk = `${day.id}_${slot.id}`;
                        if (seenSlotKeys.has(sk)) continue;
                        for (const room of roomCandidatesForSugg) {
                            if (validateBlockAtSlot(day.id, slot.id, room.id, relaxedWorkload, allowSameDay)) {
                                seenSlotKeys.add(sk);
                                const isRepeatSameDay = allowSameDay && existingSameSubjToday.length > 0;
                                const isSameDayConsecutive = isRepeatSameDay && sameSubjOrders.some(o => Math.abs(o - slot.slot_order) === 1);
                                suggestions.push({
                                    day,
                                    slot1: slot,
                                    room,
                                    is_relaxed_workload: relaxedWorkload,
                                    is_same_day_repeat: isRepeatSameDay,
                                    is_same_day_consecutive: isSameDayConsecutive,
                                    displaces_online: getOnlineConflictInfo(day.id, slot.id)
                                });
                                break;
                            }
                        }
                    }
                }
            } else {
                if (hasSingleSlotLabPref) {
                    for (const day of days) {
                        for (const slot of slots) {
                            const sk = `${day.id}_${slot.id}`;
                            if (seenSlotKeys.has(sk)) continue;
                            const is1SlotPref = teacherPrefs.some(p =>
                                p.day_id === day.id &&
                                p.time_slot_id === slot.id &&
                                p.preference_type === 'preferred_lab_1slot' &&
                                doesPrefTargetMatch(p, subject_id, targetSectionIds[0]) !== 'other'
                            );
                            if (!is1SlotPref) continue;
                            for (const room of roomCandidatesForSugg) {
                                if (validateBlockAtSlot(day.id, slot.id, room.id, relaxedWorkload)) {
                                    seenSlotKeys.add(sk);
                                    suggestions.push({
                                        day,
                                        slot1: slot,
                                        room,
                                        is_relaxed_workload: relaxedWorkload,
                                        displaces_online: getOnlineConflictInfo(day.id, slot.id)
                                    });
                                    break;
                                }
                            }
                        }
                    }
                }
                for (const day of days) {
                    for (let s = 0; s < slots.length - 1; s++) {
                        const slot1 = slots[s];
                        const slot2 = slots[s + 1];
                        if (slot2.slot_order - slot1.slot_order !== 1) continue;
                        const sk = `${day.id}_${slot1.id}_${slot2.id}`;
                        if (seenSlotKeys.has(sk)) continue;

                        for (const room of roomCandidatesForSugg) {
                            if (!validateBlockAtSlot(day.id, slot1.id, room.id, relaxedWorkload)) continue;

                            const pushed = [];
                            for (const secId of targetSectionIds) {
                                const tempRow = {
                                    id: `temp_${secId}`,
                                    session_id: parseInt(session_id),
                                    section_id: secId,
                                    subject_id: parseInt(subject_id),
                                    teacher_id: parsedTeacherId,
                                    room_id: room.id,
                                    day_id: day.id,
                                    time_slot_id: slot1.id,
                                    status: 'active'
                                };
                                context.timetable.push(tempRow);
                                pushed.push(tempRow);
                            }

                            const validSlot2 = validateBlockAtSlot(day.id, slot2.id, room.id, relaxedWorkload);
                            for (let k = 0; k < pushed.length; k++) context.timetable.pop();

                            if (validSlot2) {
                                seenSlotKeys.add(sk);
                                suggestions.push({
                                    day,
                                    slot1,
                                    slot2,
                                    room,
                                    is_relaxed_workload: relaxedWorkload,
                                    displaces_online: getOnlineConflictInfo(day.id, slot1.id, slot2.id)
                                });
                                break;
                            }
                        }
                    }
                }
            }
        };

        collectSuggestions(false, false);
        const allowSameDayQuery = req.query.allow_same_day === '1' || req.query.allow_same_day === 'true';
        const sameBldgWeekdayStrict = suggestions.filter(s =>
            Number(s.room.building_id) === targetBuildingId &&
            Number(s.room.capacity || 0) > 0 &&
            !/sat/i.test(String(s.day.name || ''))
        );
        if (parsedTeacherId && (forMove || suggestions.length === 0 || sameBldgWeekdayStrict.length < 3)) {
            collectSuggestions(true, false);
        }
        // Always include optional Same-Day (Consecutive or Separate Time) Theory slots when moving manually,
        // explicitly requested, or when 0 spread-across-days slots remain for an unassigned workload!
        if (allocation_type === 'theory' && (forMove || allowSameDayQuery || suggestions.length === 0)) {
            collectSuggestions(false, true);
            if (parsedTeacherId && (forMove || suggestions.length === 0)) {
                collectSuggestions(true, true);
            }
        }
        // Include slots currently running only an Online (Virtual) class as confirm-to-replace options
        if (onlineDisplaceIds.length > 0 && !isOnlineSuggReq) {
            ignoreIds = [...new Set([...ignoreIds, ...onlineDisplaceIds])];
            collectSuggestions(false, false, true);
            if (forMove || allowSameDayQuery) {
                collectSuggestions(false, true, true);
            }
        }

        // Map active non-break teaching slots to contiguous 0-based indices so First/Last adjacent detection ignores Lunch Breaks
        const slotIdToTeachingIdx = new Map(slots.map((s, idx) => [s.id, idx]));
        const ignoreSet = new Set(ignoreIds);

        // Compute per-day class windows for prioritizing Active Days (Gap/SL -> First Slot -> Last Slot)
        const dayWindowMap = new Map();
        for (const day of days) {
            const regularDayEntries = context.timetable.filter(t =>
                t.section_id === targetSectionIds[0] &&
                t.day_id === day.id &&
                !replaceableIds.has(t.id) &&
                !ignoreSet.has(t.id)
            );
            const indices = regularDayEntries
                .map(t => slotIdToTeachingIdx.get(t.time_slot_id))
                .filter(idx => idx !== undefined && idx !== null);
            dayWindowMap.set(day.id, {
                hasClasses: indices.length > 0,
                count: indices.length,
                minIdx: indices.length ? Math.min(...indices) : null,
                maxIdx: indices.length ? Math.max(...indices) : null
            });
        }

        const getSlotPositionTag = (sugg) => {
            const rep1 = replaceableByDaySlot.get(`${sugg.day.id}_${sugg.slot1.id}`);
            const rep2 = sugg.slot2 ? replaceableByDaySlot.get(`${sugg.day.id}_${sugg.slot2.id}`) : null;
            if (rep1 || rep2) {
                return { priority: 4, is_boundary_or_gap: true, replaces_utility: rep1 || rep2, slot_position: `Replaces ${rep1 || rep2}` };
            }
            const win = dayWindowMap.get(sugg.day.id);
            if (win?.hasClasses) {
                const idx1 = slotIdToTeachingIdx.get(sugg.slot1.id);
                const idxEnd = sugg.slot2 ? slotIdToTeachingIdx.get(sugg.slot2.id) : idx1;
                if (idx1 > win.minIdx && idxEnd < win.maxIdx) {
                    return { priority: 4, is_boundary_or_gap: true, replaces_utility: null, slot_position: 'Fills Internal Gap' };
                }
                if (idxEnd === win.minIdx - 1) {
                    return { priority: 3, is_boundary_or_gap: true, replaces_utility: null, slot_position: 'First Slot (Before Class)' };
                }
                if (idx1 === win.maxIdx + 1) {
                    return { priority: 3, is_boundary_or_gap: true, replaces_utility: null, slot_position: 'Last Slot (After Class)' };
                }
                return { priority: 1, is_boundary_or_gap: false, replaces_utility: null, slot_position: 'Same Class Day (With Gap)' };
            }
            return { priority: 0, is_boundary_or_gap: false, replaces_utility: null, slot_position: 'Other Free Day' };
        };

        // Keep only boundary / internal gap / utility-replacing / Online-displaceable slots on active class days by default
        // (unless include_all=1 is explicitly requested, or zero boundary slots exist across the week)
        const includeAll = req.query.include_all === '1' || req.query.include_all === 'true';
        const boundaryOnly = suggestions.filter(s => getSlotPositionTag(s).is_boundary_or_gap || Boolean(s.displaces_online));
        const targetSuggestions = (includeAll || boundaryOnly.length === 0) ? suggestions : boundaryOnly;

        const isLabAlloc = allocation_type === 'lab';
        const teacherObj = parsedTeacherId ? context.teachers.get(parsedTeacherId) : null;

        const getPreferenceRank = (sugg) => {
            if (!parsedTeacherId) return 0;
            const kind = isLabAlloc ? 'lab' : 'theory';
            const ev1 = evaluateTeacherSlotPref(teacherPrefs, sugg.day.id, sugg.slot1?.id, subject_id, targetSectionIds[0], kind);
            const ev2 = sugg.slot2 ? evaluateTeacherSlotPref(teacherPrefs, sugg.day.id, sugg.slot2.id, subject_id, targetSectionIds[0], kind) : null;
            if (isLabAlloc) {
                if (!sugg.slot2 && ev1.isPreferredLab1Slot) return ev1.matchScope === 'exact' ? 6 : 4;
                if (ev1.isPreferredExact && (!sugg.slot2 || ev2?.isPreferredExact)) return 5;
                if (ev1.isPreferredExact || ev2?.isPreferredExact) return 4;
                if (ev1.isPreferredGeneral && (!sugg.slot2 || ev2?.isPreferredGeneral)) return 3;
                if (ev1.isPreferredGeneral || ev2?.isPreferredGeneral) return 2;
                if (ev1.isReservedForOther || ev2?.isReservedForOther) return -2;
                if (ev1.isWrongType || ev2?.isWrongType) return -1;
                return 0;
            }
            if (ev1.isPreferredExact) return ev1.isPreferredTheoryBlock ? 6 : 5;
            if (ev1.isPreferredGeneral) return ev1.isPreferredTheoryBlock ? 4 : (ev1.pref?.preference_type === 'preferred_theory' ? 3 : 1);
            if (ev1.isReservedForOther) return -2;
            if (ev1.isWrongType) return -1;
            return 0;
        };

        // Arrange cleanly: genuinely free / utility-replacing slots BEFORE confirm-to-replace Online slots,
        // and 1-per-day options BEFORE same-day repeat fallback options, then Mon -> Sat & Slot Time ASC
        targetSuggestions.sort((a, b) => {
            const onlA = a.displaces_online ? 1 : 0;
            const onlB = b.displaces_online ? 1 : 0;
            if (onlA !== onlB) return onlA - onlB;

            const repA = a.is_same_day_repeat ? 1 : 0;
            const repB = b.is_same_day_repeat ? 1 : 0;
            if (repA !== repB) return repA - repB;
            if (a.is_same_day_repeat && b.is_same_day_repeat) {
                const adjA = a.is_same_day_consecutive ? 0 : 1;
                const adjB = b.is_same_day_consecutive ? 0 : 1;
                if (adjA !== adjB) return adjA - adjB;
            }

            const dayA = Number(a.day.day_order || a.day.id);
            const dayB = Number(b.day.day_order || b.day.id);
            if (dayA !== dayB) return dayA - dayB;

            const isCrossA = targetBuildingId && Number(a.room.building_id) !== targetBuildingId;
            const isCrossB = targetBuildingId && Number(b.room.building_id) !== targetBuildingId;
            if (isCrossA && isCrossB) {
                const posRankA = getSlotPositionTag(a).slot_position === 'Fills Internal Gap' ? 0 : 1;
                const posRankB = getSlotPositionTag(b).slot_position === 'Fills Internal Gap' ? 0 : 1;
                if (posRankA !== posRankB) return posRankB - posRankA;
            }

            const slotA = Number(a.slot1.slot_order || a.slot1.id);
            const slotB = Number(b.slot1.slot_order || b.slot1.id);
            if (slotA !== slotB) return slotA - slotB;

            const posA = getSlotPositionTag(a).priority;
            const posB = getSlotPositionTag(b).priority;
            if (posA !== posB) return posB - posA;

            const aPrefRank = getPreferenceRank(a);
            const bPrefRank = getPreferenceRank(b);
            if (aPrefRank !== bPrefRank) return bPrefRank - aPrefRank;

            return 0;
        });

        const enrichedSuggestions = targetSuggestions.map(s => {
            const rank = getPreferenceRank(s);
            const pos = getSlotPositionTag(s);
            let preference_match = null;
            if (isLabAlloc && !s.slot2 && rank >= 4) preference_match = 'preferred_lab_1slot';
            else if (!isLabAlloc && rank >= 4 && (rank === 6 || rank === 4)) {
                const ev = evaluateTeacherSlotPref(teacherPrefs, s.day.id, s.slot1?.id, subject_id, targetSectionIds[0], 'theory');
                preference_match = ev.isPreferredTheoryBlock ? 'preferred_theory_block' : 'preferred_theory';
            }
            else if (rank >= 2) preference_match = isLabAlloc ? 'preferred_lab' : 'preferred_theory';
            else if (rank === 1) preference_match = 'preferred';
            return {
                ...s,
                preference_match,
                replaces_utility: pos.replaces_utility,
                slot_position: s.is_same_day_repeat
                    ? (s.is_same_day_consecutive ? 'Same-Day (Consecutive)' : 'Same-Day (Alt Time)')
                    : pos.slot_position,
                is_boundary_or_gap: pos.is_boundary_or_gap || Boolean(s.is_same_day_repeat),
                unassigned_preview: !parsedTeacherId,
                relaxed_note: s.is_relaxed_workload
                    ? `Physically Free (${teacherObj?.short_name || 'Faculty'} near max load ${teacherObj?.max_weekly_load || 24}/wk)`
                    : null
            };
        });

        res.json({
            success: true,
            data: enrichedSuggestions,
            meta: {
                boundary_count: boundaryOnly.length,
                total_count: suggestions.length,
                showing_non_adjacent: includeAll || (boundaryOnly.length === 0 && suggestions.length > 0)
            }
        });
    } catch (error) {
        next(error);
    }
};

// @route   GET /api/timetable/gap-analysis?session_id=X&department_id=Y
export const getGapAnalysis = async (req, res, next) => {
    try {
        const { session_id, department_id } = req.query;
        if (!session_id) return res.status(400).json({ success: false, message: 'session_id is required' });

        // Enforce department scope for DEPT_ADMIN / delegated FACULTY
        let deptId = req.departmentId || department_id || null;
        if (!deptId && isDeptScopedUser(req)) deptId = req.user.department_id;

        // 1. Load time slots (non-break, ordered)
        const departmentId = deptId || null;
        const slots = await getTimeSlotsForDepartment(departmentId, false);
        const lectureSlots = slots.filter(s => s.slot_type !== 'break');
        const LUNCH_ORDER = slots.find(s => s.slot_type === 'break')?.slot_order ?? 5;

        // 2. Load days (no is_active column in days table)
        const [days] = await db.query(`SELECT id, name FROM days ORDER BY day_order ASC`);

        // 3. Load sections scoped by department
        let secQuery = `
            SELECT s.id, s.section_name, 
                   CONCAT(c.program_name, ' Sem', c.semester) AS class_name, c.id AS class_id,
                   d.name AS dept_name, d.id AS dept_id
            FROM sections s
            JOIN classes c ON s.class_id = c.id
            JOIN departments d ON c.department_id = d.id
            WHERE c.session_id = ? AND c.is_active = 1
        `;
        const secParams = [session_id];
        if (deptId) { secQuery += ' AND c.department_id = ?'; secParams.push(deptId); }
        secQuery += ' ORDER BY d.name, c.program_name, c.semester, s.section_name';
        const [sections] = await db.query(secQuery, secParams);

        // 4. Load timetable entries for these sections
        const sectionIds = sections.map(s => s.id);
        if (sectionIds.length === 0) {
            return res.json({ success: true, data: [], summary: { totalGaps: 0, sectionsWithGaps: 0, totalSections: 0 } });
        }

        const [ttEntries] = await db.query(`
            SELECT t.id, t.section_id, t.day_id, t.time_slot_id, t.teacher_id, t.room_id, t.subject_id,
                   sub.full_name AS subject_name, sub.short_code AS subject_code,
                   sub.is_elective, sub.subject_type,
                   tea.full_name AS teacher_name, tea.short_name AS teacher_short,
                   r.room_number AS room_name
            FROM timetable t
            LEFT JOIN subjects sub ON t.subject_id = sub.id
            LEFT JOIN teachers tea ON t.teacher_id = tea.id
            LEFT JOIN rooms r ON t.room_id = r.id
            WHERE t.section_id IN (?) AND t.status = 'active'
        `, [sectionIds]);

        // 5. All active entries in this session for teacher/room conflict detection
        const [allEntries] = await db.query(`
            SELECT t.section_id, t.day_id, t.time_slot_id, t.teacher_id, t.room_id,
                   sub.is_elective, sub.short_code AS subject_code
            FROM timetable t
            LEFT JOIN subjects sub ON t.subject_id = sub.id
            WHERE t.session_id = ? AND t.status = 'active'
        `, [session_id]);

        // 6. Load section_subjects (allocations) for teacher conflict checking
        const [allocations] = await db.query(`
            SELECT ss.section_id, ss.subject_id, ss.teacher_id,
                   sub.full_name AS subject_name, sub.short_code AS subject_code, sub.is_elective,
                   tea.full_name AS teacher_name
            FROM section_subjects ss
            JOIN subjects sub ON ss.subject_id = sub.id
            LEFT JOIN teachers tea ON ss.teacher_id = tea.id
            WHERE ss.section_id IN (?)
        `, [sectionIds]);

        // Build lookup maps
        const ttByTeacherDaySlot = {}; // teacher_id -> day_id -> Set<slot_id>
        const ttByRoomDaySlot = {};    // room_id -> day_id -> Set<slot_id>

        for (const e of allEntries) {
            if (e.teacher_id) {
                if (!ttByTeacherDaySlot[e.teacher_id]) ttByTeacherDaySlot[e.teacher_id] = {};
                if (!ttByTeacherDaySlot[e.teacher_id][e.day_id]) ttByTeacherDaySlot[e.teacher_id][e.day_id] = new Set();
                ttByTeacherDaySlot[e.teacher_id][e.day_id].add(e.time_slot_id);
            }
            if (e.room_id) {
                if (!ttByRoomDaySlot[e.room_id]) ttByRoomDaySlot[e.room_id] = {};
                if (!ttByRoomDaySlot[e.room_id][e.day_id]) ttByRoomDaySlot[e.room_id][e.day_id] = new Set();
                ttByRoomDaySlot[e.room_id][e.day_id].add(e.time_slot_id);
            }
        }

        const allocBySec = {};
        for (const a of allocations) {
            if (!allocBySec[a.section_id]) allocBySec[a.section_id] = [];
            allocBySec[a.section_id].push(a);
        }

        // Build per-section timetable: section_id -> day_id -> slot_id -> entry
        const ttBySecDaySlot = {};
        for (const e of ttEntries) {
            if (!ttBySecDaySlot[e.section_id]) ttBySecDaySlot[e.section_id] = {};
            if (!ttBySecDaySlot[e.section_id][e.day_id]) ttBySecDaySlot[e.section_id][e.day_id] = {};
            ttBySecDaySlot[e.section_id][e.day_id][e.time_slot_id] = e;
        }

        const results = [];
        let totalGaps = 0;

        for (const sec of sections) {
            const secGaps = [];
            const secAllocs = (allocBySec[sec.id] || []).filter(a => !a.is_elective);

            for (const day of days) {
                const daySlotMap = (ttBySecDaySlot[sec.id] || {})[day.id] || {};

                // Process the entire day as a single block to detect cross-lunch gaps
                const dayFilled = lectureSlots.filter(s => daySlotMap[s.id]);
                if (dayFilled.length < 2) continue;

                const minOrder = Math.min(...dayFilled.map(s => s.slot_order));
                const maxOrder = Math.max(...dayFilled.map(s => s.slot_order));

                for (const slot of lectureSlots) {
                    if (slot.slot_order <= minOrder || slot.slot_order >= maxOrder) continue;
                    if (daySlotMap[slot.id]) continue; // filled — no gap

                    // --- GAP FOUND — determine why ---
                    const reasonParts = [];

                    // Check if any teacher from this section's allocs is busy
                    const busyTeachers = [];
                    for (const alloc of secAllocs) {
                        if (alloc.teacher_id && ttByTeacherDaySlot[alloc.teacher_id]?.[day.id]?.has(slot.id)) {
                            busyTeachers.push(alloc.teacher_name || `Teacher #${alloc.teacher_id}`);
                        }
                    }
                    if (busyTeachers.length > 0) {
                        reasonParts.push(`Teacher busy: ${[...new Set(busyTeachers)].join(', ')}`);
                    }

                    // Check room availability broadly
                    const roomsBusy = Object.values(ttByRoomDaySlot)
                        .filter(dayMap => dayMap[day.id]?.has(slot.id)).length;
                    const totalRooms = Object.keys(ttByRoomDaySlot).length;
                    const allRoomsOccupied = totalRooms > 0 && roomsBusy >= totalRooms;

                    if (allRoomsOccupied && busyTeachers.length === 0) {
                        reasonParts.push(`All ${totalRooms} rooms occupied in this slot`);
                    }

                    if (secAllocs.length === 0) {
                        reasonParts.push('No theory/lab allocations found for this section');
                    }

                    if (reasonParts.length === 0) {
                        reasonParts.push('Scheduler skipped slot (score-based greedy chose better slots on other days)');
                    }

                    secGaps.push({
                        day: day.name,
                        dayId: day.id,
                        slot: `P${slot.slot_order}`,
                        slotTime: `${String(slot.start_time).substring(0, 5)}–${String(slot.end_time).substring(0, 5)}`,
                        slotId: slot.id,
                        reason: reasonParts.join(' | '),
                        reasonType: busyTeachers.length > 0 ? 'TEACHER_BUSY'
                            : allRoomsOccupied ? 'ROOM_OCCUPIED'
                                : secAllocs.length === 0 ? 'NO_ALLOCATION'
                                    : 'SCHEDULER_SKIPPED'
                    });
                    totalGaps++;
                }
            }
            if (secGaps.length > 0) {
                results.push({
                    sectionId: sec.id,
                    sectionName: sec.section_name,
                    className: sec.class_name,
                    deptName: sec.dept_name,
                    gapCount: secGaps.length,
                    gaps: secGaps,
                });
            }
        }

        results.sort((a, b) => b.gapCount - a.gapCount);

        res.json({
            success: true,
            data: results,
            summary: {
                totalGaps,
                sectionsWithGaps: results.length,
                totalSections: sections.length,
            }
        });
    } catch (error) {
        next(error);
    }
};

// @route   POST /api/timetable/activate/:batch_id
export const activateTimetableHistory = async (req, res, next) => {
    const connection = await db.getConnection();
    try {
        const { batch_id } = req.params;

        if (!batch_id) {
            return res.status(400).json({ success: false, message: 'Batch ID is required.' });
        }

        await connection.beginTransaction();

        if (isDeptScopedUser(req)) {
            const deptId = req.departmentId || req.user.department_id;
            const [deptRows] = await connection.query('SELECT timetable_enabled FROM departments WHERE id = ?', [deptId]);
            if (deptRows.length > 0 && deptRows[0].timetable_enabled === 0) {
                await connection.rollback();
                return res.status(403).json({ success: false, message: 'Timetable is currently turned OFF for your department by Super Admin.' });
            }
            const [batchDeptCheck] = await connection.query(`
                SELECT COUNT(*) as cnt FROM timetable t
                JOIN sections s ON t.section_id = s.id
                JOIN classes c ON s.class_id = c.id
                WHERE t.batch_id = ? AND c.department_id = ?
            `, [batch_id, deptId]);
            if (!batchDeptCheck[0]?.cnt) {
                await connection.rollback();
                return res.status(403).json({ success: false, message: 'You can only activate your own department\'s timetable.' });
            }
        }

        // Get all sections associated with this batch
        const [sections] = await connection.query('SELECT DISTINCT section_id FROM timetable WHERE batch_id = ?', [batch_id]);
        if (sections.length === 0) {
            await connection.rollback();
            return res.status(404).json({ success: false, message: 'Timetable batch not found.' });
        }

        const sectionIds = sections.map(s => s.section_id);

        // Archive currently active timetable for these sections
        await connection.query(`UPDATE timetable SET status = 'archived' WHERE section_id IN (?) AND status = 'active'`, [sectionIds]);

        // Activate the requested batch
        await connection.query(`UPDATE timetable SET status = 'active' WHERE batch_id = ?`, [batch_id]);

        await connection.query(`INSERT INTO audit_logs (user_id, action, table_name, new_value) VALUES (?, ?, ?, ?)`,
            [req.user.id, 'timetable_activated', 'timetable', JSON.stringify({ batch_id })]);

        await connection.commit();
        res.json({ success: true, message: 'Timetable restored and activated successfully.' });
    } catch (error) {
        await connection.rollback();
        next(error);
    } finally {
        connection.release();
    }
};

// @route   POST /api/timetable/deactivate/:batch_id
// Deactivate (archive) the active timetable batch — no active timetable will remain
export const deactivateTimetableHistory = async (req, res, next) => {
    const connection = await db.getConnection();
    try {
        const { batch_id } = req.params;

        if (!batch_id) {
            return res.status(400).json({ success: false, message: 'Batch ID is required.' });
        }

        await connection.beginTransaction();

        if (isDeptScopedUser(req)) {
            const deptId = req.departmentId || req.user.department_id;
            const [deptRows] = await connection.query('SELECT timetable_enabled FROM departments WHERE id = ?', [deptId]);
            if (deptRows.length > 0 && deptRows[0].timetable_enabled === 0) {
                await connection.rollback();
                return res.status(403).json({ success: false, message: 'Timetable is currently turned OFF for your department by Super Admin.' });
            }
            const [batchDeptCheck] = await connection.query(`
                SELECT COUNT(*) as cnt FROM timetable t
                JOIN sections s ON t.section_id = s.id
                JOIN classes c ON s.class_id = c.id
                WHERE t.batch_id = ? AND c.department_id = ?
                `, [batch_id, deptId]);
            if (!batchDeptCheck[0]?.cnt) {
                await connection.rollback();
                return res.status(403).json({ success: false, message: 'You can only deactivate your own department\'s timetable.' });
            }
        }

        // Verify the batch exists and is currently active
        const [batchRows] = await connection.query(
            `SELECT COUNT(*) as cnt FROM timetable WHERE batch_id = ? AND status = 'active'`,
            [batch_id]
        );
        const activeCount = batchRows[0]?.cnt || 0;

        if (Number(activeCount) === 0) {
            await connection.rollback();
            return res.status(400).json({ success: false, message: 'This timetable batch is not currently active.' });
        }

        // Archive (deactivate) the batch
        await connection.query(`UPDATE timetable SET status = 'archived' WHERE batch_id = ? AND status = 'active'`, [batch_id]);

        await connection.query(
            `INSERT INTO audit_logs(user_id, action, table_name, new_value) VALUES(?, ?, ?, ?)`,
            [req.user.id, 'timetable_deactivated', 'timetable', JSON.stringify({ batch_id })]
        );

        await connection.commit();
        res.json({ success: true, message: 'Timetable deactivated successfully. No active timetable is now set.' });
    } catch (error) {
        await connection.rollback();
        next(error);
    } finally {
        connection.release();
    }
};

// @route   GET /api/timetable/export-all-data
// Export flat ERP-style allotment dataset across all departments for a session (Super Admin only)
export const exportAllTimetableData = async (req, res, next) => {
    try {
        let { session_id, department_id } = req.query;
        if (!session_id) {
            const [activeSess] = await db.query('SELECT id FROM academic_sessions WHERE is_active = 1 LIMIT 1');
            if (activeSess.length > 0) session_id = activeSess[0].id;
            else return res.status(400).json({ success: false, message: 'Session ID is required.' });
        }

        const [sessRows] = await db.query('SELECT * FROM academic_sessions WHERE id = ?', [session_id]);
        if (sessRows.length === 0) {
            return res.status(404).json({ success: false, message: 'Session not found.' });
        }
        const session = sessRows[0];

        let query = `
            SELECT t.id, t.session_id, t.section_id, t.subject_id, t.teacher_id, t.room_id,
                t.day_id, t.time_slot_id, t.lab_group_id, t.is_online, t.status as entry_status, t.is_hidden,
                d.id as department_id, d.name as faculty_name, d.short_code as dept_code,
                c.id as class_id, c.program_name, c.semester, c.term_type, c.is_active as class_is_active,
                sec.section_name, sec.student_strength, sec.batch_code, sec.batch_name, sec.merge_group_id,
                sub.subject_code as official_subject_code, sub.short_code as subject_short_code, sub.full_name as subject_name,
                sub.subject_type, sub.l_credit, sub.t_credit, sub.p_credit, sub.is_nptel, sub.is_elective,
                ce.elective_group, ce.student_percent as elective_student_percent, ce.student_count as elective_student_count, ce.batch_code as elective_batch_code, ce.section_configs as elective_section_configs,
                teach.employee_code, teach.full_name as teacher_name, teach.short_name as teacher_short_name,
                day_join.name as day_name, day_join.day_order,
                ts.start_time, ts.end_time, ts.slot_order,
                r.room_number, r.room_type, b.name as room_building_name,
                (
                    SELECT ss.allocation_type
                       FROM section_subjects ss
                       WHERE ss.section_id = t.section_id
                         AND ss.subject_id = t.subject_id
                         AND ss.teacher_id = t.teacher_id
                       ORDER BY
            CASE
                           WHEN t.lab_group_id IS NOT NULL AND ss.allocation_type = 'lab' THEN 1
                           WHEN t.lab_group_id IS NULL AND ss.allocation_type = 'theory' THEN 1
                           ELSE 2
            END
                       LIMIT 1
                   ) as allocation_type
            FROM timetable t
            JOIN sections sec ON t.section_id = sec.id
            JOIN classes c ON sec.class_id = c.id
            LEFT JOIN class_electives ce ON ce.class_id = c.id AND ce.subject_id = t.subject_id
            LEFT JOIN departments d ON c.department_id = d.id
            JOIN subjects sub ON t.subject_id = sub.id
            LEFT JOIN teachers teach ON t.teacher_id = teach.id
            JOIN days day_join ON t.day_id = day_join.id
            JOIN time_slots ts ON t.time_slot_id = ts.id
            LEFT JOIN rooms r ON t.room_id = r.id
            LEFT JOIN buildings b ON r.building_id = b.id
            WHERE t.session_id = ? AND t.status = 'active' AND(t.is_hidden IS NULL OR t.is_hidden = 0)
    `;
        const params = [session_id];
        if (department_id) {
            query += ' AND c.department_id = ?';
            params.push(department_id);
        }
        query += ' ORDER BY d.name ASC, day_join.day_order ASC, ts.slot_order ASC, c.program_name ASC, c.semester ASC, sec.section_name ASC';

        const [rows] = await db.query(query, params);

        // Fetch section sibling counts cleanly for readable batch formatting
        const [allClassSecs] = await db.query(`
            SELECT s.id, s.class_id, s.section_name, s.merge_group_id
            FROM sections s
            JOIN classes c ON s.class_id = c.id
            WHERE c.session_id = ? AND c.is_active = 1
            ORDER BY s.id ASC
        `, [session_id]);
        const secsByClass = new Map();
        allClassSecs.forEach(s => {
            if (!secsByClass.has(s.class_id)) secsByClass.set(s.class_id, []);
            secsByClass.get(s.class_id).push(s.id);
        });

        const fmtDate = (d) => {
            if (!d) return '';
            const dt = new Date(d);
            if (isNaN(dt.getTime())) return '';
            const dd = String(dt.getDate()).padStart(2, '0');
            const mm = String(dt.getMonth() + 1).padStart(2, '0');
            const yyyy = dt.getFullYear();
            return `${ dd } -${ mm } -${ yyyy } `;
        };

        const fmtTime12 = (timeStr) => {
            if (!timeStr) return '';
            const [hRaw, mRaw] = String(timeStr).split(':');
            let h = parseInt(hRaw, 10);
            const m = String(mRaw || '00').padStart(2, '0');
            const ampm = h >= 12 ? 'PM' : 'AM';
            if (h === 0) h = 12;
            else if (h > 12) h -= 12;
            return `${ String(h).padStart(2, '0') }:${ m } ${ ampm } `;
        };

        const getElectiveSplit = (r) => {
            if (Number(r.is_elective) !== 1 || !r.elective_group) return null;
            const sameGrpCount = rows.filter(
                x => x.class_id === r.class_id && x.elective_group === r.elective_group
            ).reduce((acc, x) => acc.add(x.subject_id), new Set()).size;
            return resolveElectiveForSection(
                {
                    elective_group: r.elective_group,
                    student_percent: r.elective_student_percent,
                    student_count: r.elective_student_count,
                    batch_code: r.elective_batch_code,
                    section_configs: r.elective_section_configs
                },
                { id: r.section_id, student_strength: r.student_strength, batch_code: r.batch_code },
                Math.max(1, sameGrpCount)
            );
        };

        const getBatchLabel = (r) => {
            const split = getElectiveSplit(r);
            const elecCode = split?.batch_code && split.batch_code !== (r.batch_code || '') ? ` [${split.batch_code}]` : '';
            if (r.batch_name && String(r.batch_name).trim()) {
                return `${String(r.batch_name).trim()}${elecCode}`;
            }
            const sem = r.semester ? `${ r.semester } ` : '';
            const siblings = secsByClass.get(r.class_id) || [];
            const secSuffix = siblings.length > 1
                ? `(${ r.section_name || 'B' })`
                : '';
return `${ sem }${ r.program_name || '' }${ secSuffix }${elecCode}`.trim();
        };

        const getEffectiveRowStrength = (r) => {
            const split = getElectiveSplit(r);
            if (split && split.has_explicit_split) return split.student_count;
            return Number(r.student_strength || 0);
        };

// Step 1: Merge consecutive 2-slot labs sharing lab_group_id + section_id + day_id
const labGroupsMerged = new Map();
const standaloneRows = [];
for (const r of rows) {
    if (r.lab_group_id) {
        const lKey = `${ r.lab_group_id }_${ r.section_id }_${ r.day_id } `;
        if (!labGroupsMerged.has(lKey)) {
            labGroupsMerged.set(lKey, { ...r, _startTime: r.start_time, _endTime: r.end_time });
        } else {
            const existing = labGroupsMerged.get(lKey);
            if (r.start_time < existing._startTime) existing._startTime = r.start_time;
            if (r.end_time > existing._endTime) existing._endTime = r.end_time;
        }
    } else {
        standaloneRows.push({ ...r, _startTime: r.start_time, _endTime: r.end_time });
    }
}
const combinedAfterLabs = [...standaloneRows, ...Array.from(labGroupsMerged.values())];

// Step 2: Merge partner sections in a merge_group_id OR same room+teacher+subject (Merged Subjects) sharing same day & time
const mergedOutput = [];
const mergeTracker = new Map();
for (const r of combinedAfterLabs) {
    if (r.merge_group_id || (r.room_id && r.teacher_id)) {
        const groupPrefix = r.merge_group_id ? `mg_${r.merge_group_id}` : `ms_${r.subject_id}`;
        const mKey = `${ groupPrefix }_${ r.day_id }_${ r._startTime }_${ r._endTime }_${ r.subject_id }_${ r.teacher_id || 'none' }_${ r.room_id || 'none' } `;
        if (!mergeTracker.has(mKey)) {
            const item = {
                ...r,
                _batches: [getBatchLabel(r)],
                _sectionIds: new Set([r.section_id]),
                _totalStrength: getEffectiveRowStrength(r)
            };
            mergeTracker.set(mKey, item);
            mergedOutput.push(item);
        } else {
            const item = mergeTracker.get(mKey);
            if (!item._sectionIds.has(r.section_id)) {
                item._sectionIds.add(r.section_id);
                item._batches.push(getBatchLabel(r));
                item._totalStrength += getEffectiveRowStrength(r);
            }
        }
    } else {
        mergedOutput.push({
            ...r,
            _batches: [getBatchLabel(r)],
            _totalStrength: getEffectiveRowStrength(r)
        });
    }
}

// Re-sort neatly after lab/merge grouping
mergedOutput.sort((a, b) => {
    const deptCmp = String(a.faculty_name || '').localeCompare(String(b.faculty_name || ''));
    if (deptCmp !== 0) return deptCmp;
    if ((a.day_order || 0) !== (b.day_order || 0)) return (a.day_order || 0) - (b.day_order || 0);
    const tCmp = String(a._startTime || '').localeCompare(String(b._startTime || ''));
    if (tCmp !== 0) return tCmp;
    return String(a._batches.join('+') || '').localeCompare(String(b._batches.join('+') || ''));
});

const durFrom = fmtDate(session.start_date);
const durTo = fmtDate(session.end_date);

const formattedRows = mergedOutput.map((r, idx) => {
    const subShort = String(r.subject_short_code || '').toUpperCase().trim();
    const subNameLower = String(r.subject_name || '').toLowerCase();
    const isRem = subShort === 'REMEDIAL' || subNameLower.includes('remedial');
    const isSL = subShort === 'SL' || subNameLower.includes('self learning');
    const isLib = subShort === 'LIB' || subNameLower === 'library period' || subNameLower === 'library';
    const isEngage = subShort === 'ENGAGE' || subNameLower.includes('engage class');
    const isLab = !isRem && !isSL && !isLib && !isEngage && (
        r.allocation_type === 'lab' ||
        r.subject_type === 'lab' ||
        Boolean(r.lab_group_id)
    );
    const l = Math.round(Number(r.l_credit || 0));
    const t = Math.round(Number(r.t_credit || 0));
    const p = Math.round(Number(r.p_credit || 0));
    const ltpType = isLab ? 'Practical' : (t > 0 && l === 0 ? 'Tutorial' : 'Lecture');
    const classType = isRem ? 'Remedial' : isSL ? 'Self Learning' : isLib ? 'Library' : isEngage ? 'Engage Class' : 'Regular';
    const termLabel = r.term_type === 'yearly' ? 'Year' : 'Semester';
    const durationStr = r.semester ? `${ r.semester } -${ termLabel } ` : termLabel;
    const classroom = r.room_number
        ? (r.room_building_name ? `${ r.room_building_name } / ${r.room_number}` : r.room_number)
        : '';

return {
    sn: idx + 1,
    department: r.faculty_name || '',
    department_short_name: r.dept_code || '',
    course: r.program_name || '',
    duration: durationStr,
    batch: r._batches.join('+'),
    batch_student: r._totalStrength,
    subject_code: r.official_subject_code || r.subject_short_code || '',
    subject_name: r.subject_name || '',
    ltp_type: ltpType,
    ltp: `${l}-${t}-${p}`,
    employee_code: r.employee_code || '',
    employee_name: r.teacher_name || r.teacher_short_name || '',
    adjusted_teacher: 'null-null',
    class_type: classType,
    duration_from: durFrom,
    duration_to: durTo,
    day: r.day_name || '',
    time: `${fmtTime12(r._startTime)} - ${fmtTime12(r._endTime)}`,
    classroom,
    class_status: (r.entry_status === 'active' && r.class_is_active) ? 'Active' : 'Deactive',
    class_mode: Number(r.is_online) === 1 ? 'Online' : 'Offline'
};
});

const startYear = session.start_date ? new Date(session.start_date).getFullYear() : new Date().getFullYear();
const rawEndYear = session.end_date ? new Date(session.end_date).getFullYear() : startYear + 1;
const effectiveEndYear = rawEndYear > startYear ? rawEndYear : startYear + 1;
const endYearShort = String(effectiveEndYear).slice(-2);

res.json({
    success: true,
    sessionLabel: `${startYear}-${endYearShort} (${session.name})`,
    data: formattedRows
});
    } catch (error) {
    next(error);
}
};
