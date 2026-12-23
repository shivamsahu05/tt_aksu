import jwt from 'jsonwebtoken';
import db from '../config/db.js';

const parseJsonArray = (val) => {
    if (Array.isArray(val)) return val;
    if (typeof val === 'string' && val.trim()) {
        try {
            const parsed = JSON.parse(val);
            return Array.isArray(parsed) ? parsed : [];
        } catch {
            return [];
        }
    }
    return [];
};

export const resolveTeacherIdForUser = async (user) => {
    if (!user || user.role !== 'FACULTY' || user.teacher_id) return user?.teacher_id || null;
    try {
        const cleanName = String(user.username || '').replace(/\s+/g, ' ').trim().toLowerCase();
        let matchedId = null;

        if (cleanName && user.department_id) {
            const [byDeptName] = await db.execute(
                `SELECT id FROM teachers WHERE department_id = ? AND LOWER(TRIM(REGEXP_REPLACE(full_name, '[[:space:]]+', ' '))) = ? LIMIT 1`,
                [user.department_id, cleanName]
            ).catch(async () => {
                return db.execute(
                    `SELECT id FROM teachers WHERE department_id = ? AND LOWER(TRIM(full_name)) = ? LIMIT 1`,
                    [user.department_id, cleanName]
                );
            });
            if (byDeptName.length > 0) matchedId = byDeptName[0].id;
        }

        if (!matchedId && user.mobile) {
            const [byMobile] = await db.execute(
                `SELECT id FROM teachers WHERE mobile IS NOT NULL AND mobile != '' AND TRIM(mobile) = TRIM(?) LIMIT 1`,
                [String(user.mobile)]
            );
            if (byMobile.length > 0) matchedId = byMobile[0].id;
        }

        if (!matchedId && cleanName) {
            const [byName] = await db.execute(
                `SELECT id FROM teachers WHERE LOWER(REPLACE(full_name, ' ', '')) = ? LIMIT 1`,
                [cleanName.replace(/\s+/g, '')]
            );
            if (byName.length > 0) matchedId = byName[0].id;
        }

        if (matchedId) {
            await db.execute('UPDATE users SET teacher_id = ? WHERE id = ? AND teacher_id IS NULL', [matchedId, user.id]);
            return matchedId;
        }
    } catch {
        // Fallback silently if teacher lookup fails
    }
    return null;
};

export const protect = async (req, res, next) => {
    let token;

    // Check cookies first
    if (req.cookies && req.cookies.token) {
        token = req.cookies.token;
    } 
    // Check auth header
    else if (req.headers.authorization && req.headers.authorization.startsWith('Bearer')) {
        token = req.headers.authorization.split(' ')[1];
    }

    if (!token) {
        return res.status(401).json({ success: false, message: 'Not authorized, no token' });
    }

    try {
        const decoded = jwt.verify(token, process.env.JWT_SECRET);

        // Always hydrate live role/department scoping from DB so stale JWTs never break or leak after user edits
        try {
            const [users] = await db.execute(
                'SELECT id, username, mobile, role, department_id, teacher_id, accessible_departments, permissions, can_regenerate_timetable, is_active FROM users WHERE id = ? LIMIT 1',
                [decoded.id]
            );
            if (users.length === 0 || users[0].is_active === 0) {
                return res.status(401).json({ success: false, message: 'Not authorized, user account is inactive or missing' });
            }
            const liveUser = users[0];
            const accessibleDepts = parseJsonArray(liveUser.accessible_departments);
            const permissions = parseJsonArray(liveUser.permissions);
            const effectiveDeptId = liveUser.department_id || (accessibleDepts.length > 0 ? Number(accessibleDepts[0]) : null);
            const resolvedTeacherId = liveUser.teacher_id || await resolveTeacherIdForUser({ ...liveUser, department_id: effectiveDeptId });

            req.user = {
                ...decoded,
                id: liveUser.id,
                username: liveUser.username,
                role: liveUser.role,
                department_id: effectiveDeptId,
                teacher_id: resolvedTeacherId,
                accessible_departments: accessibleDepts,
                permissions,
                can_regenerate_timetable: liveUser.role === 'DEPARTMENT_ADMIN' ? Number(liveUser.can_regenerate_timetable || 0) : 0
            };
        } catch (dbErr) {
            // If transient DB hiccup occurs, fall back to decoded JWT claims safely
            req.user = decoded;
        }

        next();
    } catch (error) {
        return res.status(401).json({ success: false, message: 'Not authorized, token failed' });
    }
};

export const requireRole = (...roles) => {
    return (req, res, next) => {
        if (!req.user || !roles.includes(req.user.role)) {
            return res.status(403).json({ success: false, message: 'Forbidden. You do not have permission to perform this action.' });
        }
        next();
    };
};

export const departmentScope = (req, res, next) => {
    if (req.user && (req.user.role === 'DEPARTMENT_ADMIN' || (req.user.role === 'FACULTY' && Array.isArray(req.user.permissions) && req.user.permissions.length > 0))) {
        const accessibleDepts = parseJsonArray(req.user.accessible_departments);
        req.departmentId = req.user.department_id || (accessibleDepts.length > 0 ? Number(accessibleDepts[0]) : null) || null;
    }
    next();
};

export const hasPermission = (...allowedPermissions) => {
    return (req, res, next) => {
        if (!req.user) {
            return res.status(401).json({ success: false, message: 'Not authorized' });
        }
        
        // Super admin and Dept Admin have full access
        if (['SUPER_ADMIN', 'DEPARTMENT_ADMIN'].includes(req.user.role)) {
            return next();
        }
        
        // Check specific permissions array hydrated on req.user
        const userPermissions = req.user.permissions || [];
        if (allowedPermissions.some(p => userPermissions.includes(p))) {
            return next();
        }
        
        return res.status(403).json({ success: false, message: 'Forbidden. You do not have permission to access this resource.' });
    };
};
