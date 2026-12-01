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
                'SELECT id, username, role, department_id, teacher_id, accessible_departments, permissions, is_active FROM users WHERE id = ? LIMIT 1',
                [decoded.id]
            );
            if (users.length === 0 || users[0].is_active === 0) {
                return res.status(401).json({ success: false, message: 'Not authorized, user account is inactive or missing' });
            }
            const liveUser = users[0];
            const accessibleDepts = parseJsonArray(liveUser.accessible_departments);
            const permissions = parseJsonArray(liveUser.permissions);
            const effectiveDeptId = liveUser.department_id || (accessibleDepts.length > 0 ? Number(accessibleDepts[0]) : null);

            req.user = {
                ...decoded,
                id: liveUser.id,
                username: liveUser.username,
                role: liveUser.role,
                department_id: effectiveDeptId,
                teacher_id: liveUser.teacher_id,
                accessible_departments: accessibleDepts,
                permissions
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
    if (req.user && req.user.role === 'DEPARTMENT_ADMIN') {
        const accessibleDepts = parseJsonArray(req.user.accessible_departments);
        req.departmentId = req.user.department_id || (accessibleDepts.length > 0 ? Number(accessibleDepts[0]) : null) || null;
    }
    next();
};

export const hasPermission = (permission) => {
    return (req, res, next) => {
        if (!req.user) {
            return res.status(401).json({ message: 'Not authorized' });
        }
        
        // Super admin and Dept Admin have full access
        if (['SUPER_ADMIN', 'DEPARTMENT_ADMIN'].includes(req.user.role)) {
            return next();
        }
        
        // Check specific permissions array in JWT payload
        const userPermissions = req.user.permissions || [];
        if (userPermissions.includes(permission)) {
            return next();
        }
        
        return res.status(403).json({ message: 'Forbidden. You do not have permission to access this resource.' });
    };
};
