import db from '../config/db.js';
import { excludeSystemTeachersSql } from '../utils/systemTeachers.js';

const notify = async (userId, title, message, type) => {
    try {
        await db.query(
            'INSERT INTO notifications (user_id, title, message, type) VALUES (?, ?, ?, ?)',
            [userId, title, message, type]
        );
    } catch {
        // Non-blocking notification insert
    }
};

const parseSecondaryDeptIds = (raw) => {
    if (!raw) return [];
    if (Array.isArray(raw)) return raw.map(Number).filter(n => !isNaN(n) && n > 0);
    if (typeof raw === 'string' && raw.trim()) {
        try {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) return parsed.map(Number).filter(n => !isNaN(n) && n > 0);
        } catch {
            return raw.split(',').map(s => parseInt(s.trim(), 10)).filter(n => !isNaN(n) && n > 0);
        }
    }
    return [];
};

const teacherBelongsToDept = (teacherRow, deptId) => {
    if (!deptId) return true;
    const target = Number(deptId);
    if (Number(teacherRow.department_id) === target) return true;
    const secIds = parseSecondaryDeptIds(teacherRow.secondary_departments);
    return secIds.includes(target);
};

const resolveTeacherForUser = async (user) => {
    if (!user) return null;
    if (user.teacher_id) {
        const [byId] = await db.query('SELECT id, full_name, department_id, secondary_departments, email FROM teachers WHERE id = ? LIMIT 1', [user.teacher_id]);
        if (byId.length > 0) return byId[0];
    }
    if (user.email) {
        const [byEmail] = await db.query('SELECT id, full_name, department_id, secondary_departments, email FROM teachers WHERE LOWER(email) = LOWER(?) LIMIT 1', [user.email]);
        if (byEmail.length > 0) return byEmail[0];
    }
    const [userRow] = await db.query('SELECT teacher_id, email, mobile FROM users WHERE id = ? LIMIT 1', [user.id]);
    if (userRow.length > 0) {
        if (userRow[0].teacher_id) {
            const [t] = await db.query('SELECT id, full_name, department_id, secondary_departments, email FROM teachers WHERE id = ? LIMIT 1', [userRow[0].teacher_id]);
            if (t.length > 0) return t[0];
        }
        if (userRow[0].email) {
            const [t] = await db.query('SELECT id, full_name, department_id, secondary_departments, email FROM teachers WHERE LOWER(email) = LOWER(?) LIMIT 1', [userRow[0].email]);
            if (t.length > 0) return t[0];
        }
        if (userRow[0].mobile) {
            const [t] = await db.query('SELECT id, full_name, department_id, secondary_departments, email FROM teachers WHERE TRIM(mobile) = TRIM(?) LIMIT 1', [userRow[0].mobile]);
            if (t.length > 0) return t[0];
        }
    }
    return null;
};

// @route   GET /api/leaves
export const getLeaves = async (req, res, next) => {
    try {
        const { status, teacher_id, my_leaves } = req.query;
        let query = `
            SELECT l.*,
                   t.full_name as teacher_name,
                   t.employee_code,
                   t.department_id,
                   t.secondary_departments,
                   d.name as department_name,
                   d.short_code as department_code,
                   u.username as approver_name
            FROM teacher_leaves l
            JOIN teachers t ON l.teacher_id = t.id
            LEFT JOIN departments d ON t.department_id = d.id
            LEFT JOIN users u ON l.approved_by = u.id
        `;
        const params = [];
        const conditions = [];

        if (status) {
            conditions.push('l.status = ?');
            params.push(status);
        }

        const canManageLeaves =
            ['SUPER_ADMIN', 'DEPARTMENT_ADMIN'].includes(req.user.role) ||
            (req.user.role === 'FACULTY' && Array.isArray(req.user.permissions) && req.user.permissions.includes('manage_leaves'));

        // Own-leaves view for regular faculty or explicit ?my_leaves=1
        if (req.user.role === 'FACULTY' && (!canManageLeaves || my_leaves === '1')) {
            const teacher = await resolveTeacherForUser(req.user);
            if (!teacher) return res.json({ success: true, data: [] });
            conditions.push('l.teacher_id = ?');
            params.push(teacher.id);
        } else {
            if (teacher_id) {
                conditions.push('l.teacher_id = ?');
                params.push(teacher_id);
            }

            const filterDeptId = req.departmentId || (req.query.department_id ? parseInt(req.query.department_id, 10) : null);
            if (filterDeptId) {
                conditions.push(`(
                    t.department_id = ?
                    OR (
                        t.secondary_departments IS NOT NULL
                        AND t.secondary_departments != ''
                        AND t.secondary_departments != '[]'
                        AND (JSON_CONTAINS(t.secondary_departments, ?) OR JSON_CONTAINS(t.secondary_departments, ?))
                    )
                )`);
                params.push(filterDeptId, `"${filterDeptId}"`, String(filterDeptId));
            }
        }

        conditions.push(excludeSystemTeachersSql('t'));
        if (conditions.length > 0) {
            query += ' WHERE ' + conditions.join(' AND ');
        }

        // Priority: Today first -> Tomorrow second -> Other future leaves -> Past leaves; newest applied first within tier
        query += `
            ORDER BY
                CASE
                    WHEN DATE(l.leave_start) <= CURDATE() AND DATE(l.leave_end) >= CURDATE() THEN 0
                    WHEN DATE(l.leave_start) <= DATE_ADD(CURDATE(), INTERVAL 1 DAY) AND DATE(l.leave_end) >= DATE_ADD(CURDATE(), INTERVAL 1 DAY) THEN 1
                    WHEN DATE(l.leave_end) > DATE_ADD(CURDATE(), INTERVAL 1 DAY) THEN 2
                    ELSE 3
                END ASC,
                l.applied_at DESC,
                l.leave_start DESC
        `;

        const [leaves] = await db.query(query, params);

        const [allDepts] = await db.query('SELECT id, name, short_code FROM departments');
        const deptMap = new Map(allDepts.map(d => [Number(d.id), d]));

        const enriched = leaves.map(row => {
            const secIds = parseSecondaryDeptIds(row.secondary_departments).filter(id => id !== Number(row.department_id));
            const secDepts = secIds
                .map(id => deptMap.get(id))
                .filter(Boolean)
                .map(d => ({ id: d.id, name: d.name, short_code: d.short_code }));
            return {
                ...row,
                secondary_department_list: secDepts
            };
        });

        res.json({ success: true, data: enriched });
    } catch (error) {
        next(error);
    }
};

// @route   POST /api/leaves
export const applyLeave = async (req, res, next) => {
    try {
        const { leave_start, leave_end, reason, self_apply } = req.body;
        if (!leave_start || !leave_end) {
            return res.status(400).json({ success: false, message: 'leave_start and leave_end are required' });
        }

        const canManageLeaves =
            ['SUPER_ADMIN', 'DEPARTMENT_ADMIN'].includes(req.user.role) ||
            (req.user.role === 'FACULTY' && Array.isArray(req.user.permissions) && req.user.permissions.includes('manage_leaves'));

        const isSelfFacultyRequest = req.user.role === 'FACULTY' && (Boolean(self_apply) || !req.body.teacher_id || !canManageLeaves);

        let targetTeacherId = req.body.teacher_id;
        let teacherInfo = null;

        if (isSelfFacultyRequest) {
            teacherInfo = await resolveTeacherForUser(req.user);
            if (!teacherInfo) {
                return res.status(400).json({ success: false, message: 'Faculty profile not found for this user account' });
            }
            targetTeacherId = teacherInfo.id;
        } else {
            if (!targetTeacherId) {
                return res.status(400).json({ success: false, message: 'Teacher is required' });
            }
            const [tRows] = await db.query('SELECT id, full_name, department_id, secondary_departments, email FROM teachers WHERE id = ? LIMIT 1', [targetTeacherId]);
            if (tRows.length === 0) {
                return res.status(404).json({ success: false, message: 'Teacher not found' });
            }
            teacherInfo = tRows[0];
            if (req.departmentId && !teacherBelongsToDept(teacherInfo, req.departmentId)) {
                return res.status(403).json({ success: false, message: 'Forbidden. Teacher does not belong to your department.' });
            }
        }

        const initialStatus = 'approved';
        const approvedBy = isSelfFacultyRequest ? null : req.user.id;

        const [result] = await db.query(`
            INSERT INTO teacher_leaves (teacher_id, leave_start, leave_end, reason, status, approved_by)
            VALUES (?, ?, ?, ?, ?, ?)
        `, [targetTeacherId, leave_start, leave_end, reason || null, initialStatus, approvedBy]);

        await db.query(`INSERT INTO audit_logs (user_id, action, table_name, record_id, new_value) VALUES (?, ?, ?, ?, ?)`,
            [req.user.id, 'apply_leave', 'teacher_leaves', result.insertId, JSON.stringify({ teacher_id: targetTeacherId, leave_start, leave_end, status: initialStatus })]);

        // Notify Primary & Secondary Department HODs when a faculty applies on their own
        if (isSelfFacultyRequest && teacherInfo) {
            const deptIds = [...new Set([
                Number(teacherInfo.department_id),
                ...parseSecondaryDeptIds(teacherInfo.secondary_departments)
            ].filter(n => !isNaN(n) && n > 0))];
            if (deptIds.length > 0) {
                const [hodUsers] = await db.query(
                    `SELECT id FROM users WHERE role = 'DEPARTMENT_ADMIN' AND is_active = 1 AND department_id IN (?)`,
                    [deptIds]
                );
                for (const hu of hodUsers) {
                    await notify(
                        hu.id,
                        'Faculty Leave Recorded',
                        `${teacherInfo.full_name} applied for leave (${leave_start} to ${leave_end}).`,
                        'leave'
                    );
                }
            }
        }

        res.status(201).json({
            success: true,
            status: initialStatus,
            message: isSelfFacultyRequest ? 'Leave applied successfully' : 'Leave added successfully'
        });
    } catch (error) {
        next(error);
    }
};

// @route   PUT /api/leaves/:id/status
// Body: status ('approved', 'rejected', 'canceled')
export const updateLeaveStatus = async (req, res, next) => {
    try {
        const { id } = req.params;
        const { status } = req.body;

        if (!['approved', 'rejected', 'canceled'].includes(status)) {
            return res.status(400).json({ success: false, message: 'Invalid status' });
        }

        const [leave] = await db.query(
            'SELECT l.*, t.email, t.department_id, t.secondary_departments FROM teacher_leaves l JOIN teachers t ON l.teacher_id = t.id WHERE l.id = ?',
            [id]
        );
        if (leave.length === 0) {
            return res.status(404).json({ success: false, message: 'Leave not found' });
        }

        if (req.departmentId && !teacherBelongsToDept(leave[0], req.departmentId)) {
            return res.status(403).json({ success: false, message: 'Forbidden' });
        }

        await db.query(
            'UPDATE teacher_leaves SET status = ?, approved_by = ? WHERE id = ?',
            [status, req.user.id, id]
        );

        await db.query(`INSERT INTO audit_logs (user_id, action, table_name, record_id, new_value) VALUES (?, ?, ?, ?, ?)`,
            [req.user.id, 'update_leave_status', 'teacher_leaves', id, JSON.stringify({ status })]);

        // Notify Faculty by teacher_id or email
        const [facultyUsers] = await db.query(
            'SELECT id FROM users WHERE teacher_id = ? OR (email IS NOT NULL AND LOWER(email) = LOWER(?)) LIMIT 1',
            [leave[0].teacher_id, leave[0].email || '']
        );
        if (facultyUsers.length > 0) {
            await notify(facultyUsers[0].id, `Leave ${status}`, `Your leave application (${leave[0].leave_start}) has been ${status}.`, 'leave');
        }

        res.json({ success: true, message: `Leave ${status} successfully` });
    } catch (error) {
        next(error);
    }
};

// @route   PUT /api/leaves/:id
export const updateLeave = async (req, res, next) => {
    try {
        const { id } = req.params;
        const { leave_start, leave_end, reason, teacher_id } = req.body;

        const [leave] = await db.query(
            'SELECT l.*, t.department_id, t.secondary_departments FROM teacher_leaves l JOIN teachers t ON l.teacher_id = t.id WHERE l.id = ?',
            [id]
        );
        if (leave.length === 0) return res.status(404).json({ success: false, message: 'Leave not found' });

        if (req.departmentId && !teacherBelongsToDept(leave[0], req.departmentId)) {
            return res.status(403).json({ success: false, message: 'Forbidden' });
        }

        await db.query(`
            UPDATE teacher_leaves 
            SET teacher_id = ?, leave_start = ?, leave_end = ?, reason = ?
            WHERE id = ?
        `, [teacher_id || leave[0].teacher_id, leave_start, leave_end, reason, id]);

        await db.query(`INSERT INTO audit_logs (user_id, action, table_name, record_id, new_value) VALUES (?, ?, ?, ?, ?)`,
            [req.user.id, 'update_leave', 'teacher_leaves', id, JSON.stringify({ leave_start, leave_end })]);

        res.json({ success: true, message: 'Leave updated successfully' });
    } catch (error) {
        next(error);
    }
};

// @route   DELETE /api/leaves/:id
export const deleteLeave = async (req, res, next) => {
    try {
        const { id } = req.params;

        const [leave] = await db.query(
            'SELECT l.*, t.department_id, t.secondary_departments FROM teacher_leaves l JOIN teachers t ON l.teacher_id = t.id WHERE l.id = ?',
            [id]
        );
        if (leave.length === 0) return res.status(404).json({ success: false, message: 'Leave not found' });

        if (req.departmentId && !teacherBelongsToDept(leave[0], req.departmentId)) {
            return res.status(403).json({ success: false, message: 'Forbidden' });
        }

        await db.query('DELETE FROM teacher_leaves WHERE id = ?', [id]);

        await db.query(`INSERT INTO audit_logs (user_id, action, table_name, record_id, new_value) VALUES (?, ?, ?, ?, ?)`,
            [req.user.id, 'delete_leave', 'teacher_leaves', id, JSON.stringify({ deleted: true })]);

        res.json({ success: true, message: 'Leave deleted successfully' });
    } catch (error) {
        next(error);
    }
};
