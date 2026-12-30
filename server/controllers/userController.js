import db from '../config/db.js';
import bcrypt from 'bcryptjs';
import fs from 'fs';
import * as xlsx from 'xlsx';
import { archiveUploadedFile } from '../middlewares/uploadMiddleware.js';
import { parseUserPermissions, getMissingContactFields } from '../utils/userContactValidation.js';
xlsx.set_fs(fs);

// @route   GET /api/users
export const getUsers = async (req, res, next) => {
    try {
        let query = `
            SELECT u.id, u.username, u.email, u.mobile, u.is_active, u.failed_login_attempts, u.created_at, u.accessible_departments, u.permissions, u.can_regenerate_timetable, u.role, u.department_id, u.teacher_id, d.name as department_name, d.short_code as department_code, t.full_name as teacher_name
            FROM users u
            LEFT JOIN departments d ON u.department_id = d.id
            LEFT JOIN teachers t ON u.teacher_id = t.id
        `;
        let params = [];
        if (req.user.role === 'DEPARTMENT_ADMIN') {
            const [adminRows] = await db.query('SELECT can_regenerate_timetable FROM users WHERE id = ? LIMIT 1', [req.user.id]);
            const isLeadHod = adminRows.length > 0 && Number(adminRows[0].can_regenerate_timetable) === 1;
            if (isLeadHod) {
                query += ` WHERE u.department_id = ? AND u.role IN ('DEPARTMENT_ADMIN', 'FACULTY') `;
            } else {
                query += ` WHERE u.department_id = ? AND u.role = 'FACULTY' `;
            }
            params.push(req.user.department_id);
        }
        query += ` ORDER BY u.created_at DESC `;
        const [users] = await db.query(query, params);
        res.json({ success: true, data: users });
    } catch (error) {
        next(error);
    }
};

// @route   POST /api/users
export const createUser = async (req, res, next) => {
    try {
        let { username, email, password, role, department_id, accessible_departments, mobile, teacher_id } = req.body;
        
        if (req.user.role === 'DEPARTMENT_ADMIN') {
            if (role === 'SUPER_ADMIN') {
                return res.status(403).json({ success: false, message: 'Department Admin cannot create a Super Admin user.' });
            }
            role = 'FACULTY';
            department_id = req.user.department_id;
        }
        
        if (!username || !email || !password || !role) {
            return res.status(400).json({ success: false, message: 'Username, email, password, and role are required' });
        }
        if (role === 'FACULTY' && !teacher_id) {
            return res.status(400).json({ success: false, message: 'Please verify and link a valid Faculty Employee ID' });
        }
        
        const [existing] = await db.query('SELECT id FROM users WHERE username = ? OR email = ?', [username, email]);
        if (existing.length > 0) {
            return res.status(400).json({ success: false, message: 'Username or email already exists' });
        }
        
        if (mobile) {
            const [existingMobile] = await db.query('SELECT id FROM users WHERE mobile = ?', [mobile]);
            if (existingMobile.length > 0) {
                return res.status(400).json({ success: false, message: 'Mobile number already in use' });
            }
        }

        const hashedPassword = await bcrypt.hash(password, 10);
        const finalDepartmentId = role === 'SUPER_ADMIN' ? null : (department_id || null);
        
        await db.query(`
            INSERT INTO users (username, email, password_hash, role, department_id, accessible_departments, mobile, teacher_id)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `, [username, email, hashedPassword, role, finalDepartmentId, accessible_departments ? JSON.stringify(accessible_departments) : null, mobile || null, teacher_id || null]);

        await db.query(`INSERT INTO audit_logs (user_id, action, table_name, new_value) VALUES (?, ?, ?, ?)`, 
            [req.user.id, 'create', 'users', JSON.stringify({ username, email, role, department_id: finalDepartmentId, accessible_departments, mobile, teacher_id })]);

        res.status(201).json({ success: true, message: 'User created successfully' });
    } catch (error) {
        next(error);
    }
};

// @route   PUT /api/users/:id
export const updateUser = async (req, res, next) => {
    try {
        const { id } = req.params;
        let { email, role, department_id, is_active, accessible_departments, permissions, can_regenerate_timetable, mobile, teacher_id } = req.body;

        if (req.user.role === 'DEPARTMENT_ADMIN') {
            const [targetUser] = await db.query('SELECT id, department_id, role FROM users WHERE id = ?', [id]);
            if (targetUser.length === 0 || targetUser[0].department_id !== req.user.department_id || targetUser[0].role === 'SUPER_ADMIN') {
                return res.status(403).json({ success: false, message: 'Forbidden. Cannot modify users from other departments or Super Admin.' });
            }
            const [adminRows] = await db.query('SELECT can_regenerate_timetable FROM users WHERE id = ? LIMIT 1', [req.user.id]);
            const isLeadHod = adminRows.length > 0 && Number(adminRows[0].can_regenerate_timetable) === 1;
            if (targetUser[0].role === 'DEPARTMENT_ADMIN' && !isLeadHod) {
                return res.status(403).json({ success: false, message: 'Forbidden. Only Super Admin or Lead HOD can manage other HOD accounts.' });
            }
            if (Number(targetUser[0].id) === Number(req.user.id) && is_active !== undefined && Number(is_active) === 0) {
                return res.status(403).json({ success: false, message: 'Forbidden. You cannot deactivate your own account.' });
            }
            if (permissions !== undefined && !isLeadHod) {
                return res.status(403).json({ success: false, message: 'Forbidden. Only Super Admin or the designated Lead HOD can manage user permissions.' });
            }
            role = targetUser[0].role === 'DEPARTMENT_ADMIN' ? 'DEPARTMENT_ADMIN' : 'FACULTY';
            department_id = req.user.department_id;
            can_regenerate_timetable = undefined; // Only Super Admin can set Lead HOD flag
        }

        const finalDepartmentId = role === 'SUPER_ADMIN' ? null : (department_id || null);

        if (mobile) {
            const [existingMobile] = await db.query('SELECT id FROM users WHERE mobile = ? AND id != ?', [mobile, id]);
            if (existingMobile.length > 0) {
                return res.status(400).json({ success: false, message: 'Mobile number already in use' });
            }
        }

        const [existingUsers] = await db.query('SELECT id, username, email, mobile, permissions, accessible_departments, can_regenerate_timetable FROM users WHERE id = ?', [id]);
        if (existingUsers.length === 0) {
            return res.status(404).json({ success: false, message: 'User not found.' });
        }
        const serializeJsonColumn = (val) => {
            if (val === undefined || val === null || val === '') return null;
            if (typeof val === 'string') return val;
            return JSON.stringify(val);
        };

        const existingUser = existingUsers[0];
        const finalEmail = email !== undefined ? email : existingUser.email;
        const finalMobile = mobile !== undefined ? mobile : existingUser.mobile;
        const finalAccessibleDepts = serializeJsonColumn(
            accessible_departments !== undefined ? accessible_departments : existingUser.accessible_departments
        );
        const finalPermissions = serializeJsonColumn(
            permissions !== undefined ? permissions : existingUser.permissions
        );

        if (role === 'FACULTY' && permissions !== undefined) {
            const requestedPerms = parseUserPermissions(permissions);
            if (requestedPerms.length > 0) {
                const missingFields = getMissingContactFields({ email: finalEmail, mobile: finalMobile });
                if (missingFields.length > 0) {
                    return res.status(400).json({
                        success: false,
                        missing_contact_fields: missingFields,
                        message: `Missing required contact info (${missingFields.join(' and ')}). Please update this user's Email ID and Mobile Number first before granting permissions (required for Email OTP verification).`
                    });
                }
            }
        }

        let finalCanRegen = Number(existingUser.can_regenerate_timetable || 0);
        if (req.user.role === 'SUPER_ADMIN' && can_regenerate_timetable !== undefined) {
            finalCanRegen = (role === 'DEPARTMENT_ADMIN' && finalDepartmentId && (can_regenerate_timetable === 1 || can_regenerate_timetable === true || can_regenerate_timetable === '1')) ? 1 : 0;
        } else if (role !== 'DEPARTMENT_ADMIN') {
            finalCanRegen = 0;
        }

        // Enforce strictly 1 Lead HOD per department
        if (finalCanRegen === 1 && finalDepartmentId) {
            await db.query("UPDATE users SET can_regenerate_timetable = 0 WHERE department_id = ? AND id != ?", [finalDepartmentId, id]);
        }

        let updateQuery = `UPDATE users SET email = ?, role = ?, department_id = ?, is_active = ?, accessible_departments = ?, permissions = ?, can_regenerate_timetable = ?, mobile = ?, teacher_id = ?`;
        const queryParams = [email, role, finalDepartmentId, is_active, finalAccessibleDepts, finalPermissions, finalCanRegen, mobile || null, teacher_id || null];
        
        if (is_active === 1 || is_active === true || is_active === "1") {
            updateQuery += `, failed_login_attempts = 0`;
        }
        
        updateQuery += ` WHERE id = ?`;
        queryParams.push(id);

        await db.query(updateQuery, queryParams);

        await db.query(`INSERT INTO audit_logs (user_id, action, table_name, record_id, new_value) VALUES (?, ?, ?, ?, ?)`, 
            [req.user.id, 'update', 'users', id, JSON.stringify({ email, role, department_id: finalDepartmentId, is_active, accessible_departments, permissions, mobile, teacher_id })]);

        res.json({ success: true, message: 'User updated successfully' });
    } catch (error) {
        next(error);
    }
};

// @route   PUT /api/users/:id/password
export const changePassword = async (req, res, next) => {
    try {
        const { id } = req.params;
        const { new_password, employee_code } = req.body;

        const [user] = await db.query(`SELECT role, teacher_id, department_id FROM users WHERE id = ?`, [id]);
        if (user.length === 0) return res.status(404).json({ success: false, message: 'User not found' });

        if (req.user.role === 'DEPARTMENT_ADMIN') {
            if (user[0].department_id !== req.user.department_id || user[0].role === 'SUPER_ADMIN') {
                return res.status(403).json({ success: false, message: 'Forbidden. Cannot reset password for users in other departments or Super Admin.' });
            }
            const [adminRows] = await db.query('SELECT can_regenerate_timetable FROM users WHERE id = ? LIMIT 1', [req.user.id]);
            const isLeadHod = adminRows.length > 0 && Number(adminRows[0].can_regenerate_timetable) === 1;
            if (user[0].role === 'DEPARTMENT_ADMIN' && !isLeadHod) {
                return res.status(403).json({ success: false, message: 'Forbidden. Only Super Admin or the designated Lead HOD can reset another HOD password.' });
            }
        }

        if (user[0].role === 'FACULTY') {
            if (!employee_code) {
                return res.status(400).json({ success: false, message: 'Employee ID is required to reset password for Faculty.' });
            }
            const [teacher] = await db.query(`SELECT id FROM teachers WHERE employee_code = ?`, [employee_code]);
            if (teacher.length === 0 || teacher[0].id !== user[0].teacher_id) {
                return res.status(400).json({ success: false, message: 'Invalid Employee ID for this user.' });
            }
        }

        const hashedPassword = await bcrypt.hash(new_password, 10);

        await db.query(`UPDATE users SET password_hash = ? WHERE id = ?`, [hashedPassword, id]);

        await db.query(`INSERT INTO audit_logs (user_id, action, table_name, record_id, new_value) VALUES (?, ?, ?, ?, ?)`, 
            [req.user.id, 'password_change', 'users', id, JSON.stringify({ action: 'password_reset' })]);

        res.json({ success: true, message: 'Password updated successfully' });
    } catch (error) {
        next(error);
    }
};

// @route   DELETE /api/users/:id
export const deleteUser = async (req, res, next) => {
    try {
        const { id } = req.params;
        if (id == req.user.id) {
            return res.status(400).json({ success: false, message: 'Cannot delete your own account' });
        }
        if (req.user.role === 'DEPARTMENT_ADMIN') {
            const [adminRows] = await db.query('SELECT can_regenerate_timetable FROM users WHERE id = ? LIMIT 1', [req.user.id]);
            const isLeadHod = adminRows.length > 0 && Number(adminRows[0].can_regenerate_timetable) === 1;
            if (!isLeadHod) {
                return res.status(403).json({ success: false, message: 'Forbidden. Only Super Admin or the designated Lead HOD can delete users.' });
            }
            const [targetUser] = await db.query('SELECT id, role, department_id FROM users WHERE id = ? LIMIT 1', [id]);
            if (targetUser.length === 0) {
                return res.status(404).json({ success: false, message: 'User not found' });
            }
            if (targetUser[0].department_id !== req.user.department_id || targetUser[0].role === 'SUPER_ADMIN') {
                return res.status(403).json({ success: false, message: 'Forbidden. Cannot delete users outside your department or Super Admin.' });
            }
        }
        await db.query(`DELETE FROM users WHERE id = ?`, [id]);
        await db.query(`INSERT INTO audit_logs (user_id, action, table_name, record_id) VALUES (?, ?, ?, ?)`, 
            [req.user.id, 'delete', 'users', id]);
            
        res.json({ success: true, message: 'User deleted successfully' });
    } catch (error) {
        next(error);
    }
};

// @route   POST /api/users/upload
export const uploadUsers = async (req, res, next) => {
    try {
        if (!req.file) {
            return res.status(400).json({ success: false, message: 'No file uploaded' });
        }

        const workbook = xlsx.readFile(req.file.path);
        const sheetName = workbook.SheetNames[0];
        const results = xlsx.utils.sheet_to_json(workbook.Sheets[sheetName]);

        if (!results || results.length === 0) {
            if (fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
            return res.status(400).json({ success: false, message: 'The uploaded file is empty.' });
        }

        // Check if user uploaded the unmodified sample template
        const isSampleTemplate = results.some(row => {
            const uname = (row.username || '').toString().toLowerCase();
            const em = (row.email || '').toString().toLowerCase();
            return uname === 'shivam001' || em.includes('sample@college.edu') || uname === 'johndoe' || uname === 'janedoe';
        });
        if (isSampleTemplate) {
            if (fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
            return res.status(400).json({
                success: false,
                message: 'This appears to be the sample template! Please replace the sample rows with your actual staff details before uploading.'
            });
        }

        const uploadMode = (req.body.uploadMode || 'mixed').toLowerCase(); // 'mixed', 'insert', 'update'
        let addedCount = 0;
        let updatedCount = 0;
        let errorCount = 0;
        let errors = [];

        // Flexible key resolver for CSV/Excel headers (case-insensitive & space-insensitive)
        const getVal = (row, ...keys) => {
            for (const key of keys) {
                if (row[key] !== undefined && row[key] !== null) {
                    const str = String(row[key]).trim();
                    if (str !== '') return str;
                }
                const found = Object.keys(row).find(k => k.trim().toLowerCase().replace(/[\s_-]+/g, '') === key.toLowerCase().replace(/[\s_-]+/g, ''));
                if (found && row[found] !== undefined && row[found] !== null) {
                    const str = String(row[found]).trim();
                    if (str !== '') return str;
                }
            }
            return '';
        };

        for (let i = 0; i < results.length; i++) {
            const row = results[i];
            const rowNum = i + 2;
            try {
                let username = getVal(row, 'username', 'user_name');
                const email = getVal(row, 'email', 'email_id', 'e-mail');
                let password = getVal(row, 'password');
                let rawRole = getVal(row, 'role').toUpperCase();
                const mobile = getVal(row, 'mobile', 'mobile_number', 'phone', 'contact');
                const departmentCode = getVal(row, 'department_code', 'dept_code', 'department');
                const employeeCode = getVal(row, 'employee_code', 'employee_id', 'emp_code', 'emp_id');

                // Skip completely blank rows
                if (!email && !username && !employeeCode && !mobile) {
                    continue;
                }

                // Teacher matching by employee code (if provided)
                let finalTeacherId = null;
                let teacherObj = null;
                if (employeeCode) {
                    const cleanEmp = employeeCode.replace(/\s+/g, '').toLowerCase();
                    const [teacher] = await db.query(`
                        SELECT id, full_name, employee_code, email, mobile, department_id 
                        FROM teachers 
                        WHERE LOWER(REPLACE(employee_code, ' ', '')) = ?
                           OR LOWER(REPLACE(employee_code, ' ', '')) = CONCAT('e', ?)
                           OR LOWER(employee_code) LIKE CONCAT('%', ?, '%')
                        LIMIT 1
                    `, [cleanEmp, cleanEmp, cleanEmp]);
                    if (teacher.length > 0) {
                        teacherObj = teacher[0];
                        finalTeacherId = teacherObj.id;
                    }
                }

                // Check if user already exists in DB
                let existingUser = null;
                if (email) {
                    const [byEmail] = await db.query('SELECT * FROM users WHERE LOWER(email) = LOWER(?) LIMIT 1', [email]);
                    if (byEmail.length > 0) existingUser = byEmail[0];
                }
                if (!existingUser && username) {
                    const [byUsername] = await db.query('SELECT * FROM users WHERE LOWER(username) = LOWER(?) LIMIT 1', [username]);
                    if (byUsername.length > 0) existingUser = byUsername[0];
                }
                if (!existingUser && finalTeacherId) {
                    const [byTeacher] = await db.query('SELECT * FROM users WHERE teacher_id = ? LIMIT 1', [finalTeacherId]);
                    if (byTeacher.length > 0) existingUser = byTeacher[0];
                }
                if (!existingUser && mobile) {
                    const [byMobile] = await db.query('SELECT * FROM users WHERE mobile = ? LIMIT 1', [mobile]);
                    if (byMobile.length > 0) existingUser = byMobile[0];
                }

                // Enforce upload mode constraints
                const displayIdentifier = username || email || (teacherObj ? teacherObj.full_name : employeeCode) || `Row ${rowNum}`;
                if (uploadMode === 'insert' && existingUser) {
                    throw new Error(`User already exists (${existingUser.email || existingUser.username})`);
                }
                if (uploadMode === 'update' && !existingUser) {
                    throw new Error(`User not found for update (${displayIdentifier})`);
                }

                // Fuzzy role resolution
                let role = existingUser ? existingUser.role : 'FACULTY';
                if (rawRole) {
                    if (rawRole.includes('SUPER') || rawRole.includes('SUPER_ADMIN')) {
                        role = 'SUPER_ADMIN';
                    } else if (rawRole.includes('DEPT') || rawRole.includes('DEPARTMENT') || rawRole.includes('ADMIN') || rawRole.includes('HOD')) {
                        role = 'DEPARTMENT_ADMIN';
                    } else if (rawRole.includes('FAC') || rawRole.includes('TEACHER') || rawRole.includes('PROF') || rawRole === 'FACULTY') {
                        role = 'FACULTY';
                    } else if (['SUPER_ADMIN', 'DEPARTMENT_ADMIN', 'FACULTY'].includes(rawRole)) {
                        role = rawRole;
                    } else {
                        throw new Error(`Invalid role '${rawRole}'`);
                    }
                }

                // Department resolution
                let finalDepartmentId = existingUser ? existingUser.department_id : null;
                if (req.user.role === 'DEPARTMENT_ADMIN') {
                    if (role === 'SUPER_ADMIN') {
                        throw new Error('Department Admin cannot create or promote to Super Admin');
                    }
                    role = 'FACULTY';
                    finalDepartmentId = req.user.department_id;
                } else if (departmentCode) {
                    const cleanDept = departmentCode.replace(/\s+/g, '').toLowerCase();
                    const [dept] = await db.query(`
                        SELECT id FROM departments 
                        WHERE LOWER(REPLACE(short_code, ' ', '')) = ? 
                           OR LOWER(REPLACE(name, ' ', '')) = ?
                           OR LOWER(short_code) LIKE CONCAT('%', ?, '%')
                           OR LOWER(name) LIKE CONCAT('%', ?, '%')
                        LIMIT 1
                    `, [cleanDept, cleanDept, cleanDept, cleanDept]);
                    if (dept.length > 0) {
                        finalDepartmentId = dept[0].id;
                    } else {
                        throw new Error(`Department code '${departmentCode}' not found`);
                    }
                } else if (teacherObj && !finalDepartmentId) {
                    finalDepartmentId = teacherObj.department_id;
                }

                if (employeeCode && !teacherObj && role === 'FACULTY') {
                    throw new Error(`Employee code '${employeeCode}' not found in teachers`);
                }

                if (existingUser) {
                    // =================== UPDATE EXISTING USER ===================
                    const targetEmail = email || existingUser.email;
                    const targetUsername = username || existingUser.username;
                    const targetRole = role;
                    const targetDeptId = finalDepartmentId !== null ? finalDepartmentId : existingUser.department_id;
                    const targetMobile = mobile ? mobile : existingUser.mobile;
                    const targetTeacherId = finalTeacherId !== null ? finalTeacherId : existingUser.teacher_id;

                    // Ensure email uniqueness against other users
                    if (targetEmail && targetEmail.toLowerCase() !== existingUser.email.toLowerCase()) {
                        const [dupEmail] = await db.query('SELECT id FROM users WHERE LOWER(email) = LOWER(?) AND id != ?', [targetEmail, existingUser.id]);
                        if (dupEmail.length > 0) throw new Error(`Email '${targetEmail}' is already used by another user`);
                    }

                    // Ensure username uniqueness against other users
                    if (targetUsername && targetUsername.toLowerCase() !== existingUser.username.toLowerCase()) {
                        const [dupUser] = await db.query('SELECT id FROM users WHERE LOWER(username) = LOWER(?) AND id != ?', [targetUsername, existingUser.id]);
                        if (dupUser.length > 0) throw new Error(`Username '${targetUsername}' is already used by another user`);
                    }

                    // Ensure mobile uniqueness against other users (if provided)
                    if (targetMobile && targetMobile !== existingUser.mobile) {
                        const [dupMob] = await db.query('SELECT id FROM users WHERE mobile = ? AND id != ?', [targetMobile, existingUser.id]);
                        if (dupMob.length > 0) throw new Error(`Mobile number '${targetMobile}' is already used by another user`);
                    }

                    if (password) {
                        const hashedPassword = await bcrypt.hash(password, 10);
                        await db.query(`
                            UPDATE users 
                            SET username = ?, email = ?, password_hash = ?, role = ?, department_id = ?, mobile = ?, teacher_id = ?
                            WHERE id = ?
                        `, [targetUsername, targetEmail, hashedPassword, targetRole, targetDeptId, targetMobile || null, targetTeacherId, existingUser.id]);
                    } else {
                        await db.query(`
                            UPDATE users 
                            SET username = ?, email = ?, role = ?, department_id = ?, mobile = ?, teacher_id = ?
                            WHERE id = ?
                        `, [targetUsername, targetEmail, targetRole, targetDeptId, targetMobile || null, targetTeacherId, existingUser.id]);
                    }

                    await db.query(`INSERT INTO audit_logs (user_id, action, table_name, record_id, new_value) VALUES (?, 'bulk_update', 'users', ?, ?)`,
                        [req.user.id, existingUser.id, JSON.stringify({ email: targetEmail, role: targetRole, department_id: targetDeptId, mobile: targetMobile })]);

                    updatedCount++;
                } else {
                    // =================== INSERT NEW USER ===================
                    if (!email) {
                        throw new Error('Email is required for new users');
                    }

                    const [existingEmail] = await db.query('SELECT id FROM users WHERE LOWER(email) = LOWER(?)', [email]);
                    if (existingEmail.length > 0) {
                        throw new Error('Email already exists');
                    }

                    if (mobile) {
                        const [existingMobile] = await db.query('SELECT id FROM users WHERE mobile = ?', [mobile]);
                        if (existingMobile.length > 0) {
                            throw new Error('Mobile number already exists');
                        }
                    }

                    // Auto-generate username if empty
                    if (!username) {
                        if (teacherObj) {
                            const firstName = (teacherObj.full_name.split(' ')[0] || 'faculty').replace(/[^a-zA-Z]/g, '');
                            const empDigits = (teacherObj.employee_code.replace(/[^0-9a-zA-Z]/g, '') || '001').slice(-3);
                            username = (firstName.toLowerCase() + empDigits).toLowerCase();
                        } else if (email) {
                            username = email.split('@')[0].toLowerCase().replace(/[^a-zA-Z0-9_.]/g, '');
                        } else {
                            username = 'user_' + Date.now();
                        }
                    }

                    // Ensure username is unique
                    let uniqueUsername = username;
                    let uSuffix = 1;
                    while (true) {
                        const [existingU] = await db.query('SELECT id FROM users WHERE username = ?', [uniqueUsername]);
                        if (existingU.length === 0) break;
                        uniqueUsername = `${username}_${uSuffix++}`;
                    }
                    username = uniqueUsername;

                    // Generate default password if not provided
                    if (!password) {
                        const firstName = username.split(' ')[0] || 'User';
                        const empDigits = (employeeCode || '001').replace(/[^0-9a-zA-Z]/g, '').slice(-3) || '001';
                        password = firstName.charAt(0).toUpperCase() + firstName.slice(1).toLowerCase() + '@' + empDigits + '#';
                    }

                    const hashedPassword = await bcrypt.hash(password, 10);

                    const [insertRes] = await db.query(`
                        INSERT INTO users (username, email, password_hash, role, department_id, mobile, teacher_id)
                        VALUES (?, ?, ?, ?, ?, ?, ?)
                    `, [username, email, hashedPassword, role, finalDepartmentId, mobile || null, finalTeacherId]);

                    await db.query(`INSERT INTO audit_logs (user_id, action, table_name, record_id, new_value) VALUES (?, 'bulk_create', 'users', ?, ?)`,
                        [req.user.id, insertRes.insertId, JSON.stringify({ username, email, role, department_id: finalDepartmentId, mobile })]);

                    addedCount++;
                }
            } catch (error) {
                errorCount++;
                errors.push(`Row ${rowNum} (${row.username || row.email || 'unknown'}): ${error.message}`);
            }
        }

        // Archive uploaded file to history
        try {
            archiveUploadedFile(req, 'users');
        } catch (e) {
            console.error('Error archiving user file:', e);
        }

        // Clean up temp file if not already archived/moved
        if (req.file && fs.existsSync(req.file.path)) {
            try { fs.unlinkSync(req.file.path); } catch (e) { }
        }

        res.json({
            success: true,
            message: `Upload complete. Added: ${addedCount}, Updated: ${updatedCount}, Errors: ${errorCount}`,
            added: addedCount,
            updated: updatedCount,
            errorsCount: errorCount,
            errors: errors.length > 0 ? errors : undefined
        });
    } catch (error) {
        if (req.file && fs.existsSync(req.file.path)) {
            try { fs.unlinkSync(req.file.path); } catch (e) { }
        }
        next(error);
    }
};
