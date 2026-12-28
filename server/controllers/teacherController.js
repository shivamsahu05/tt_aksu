import db from '../config/db.js';
import { validationResult } from 'express-validator';
import fs from 'fs';
import path from 'path';
import * as xlsx from 'xlsx';
import { archiveUploadedFile } from '../middlewares/uploadMiddleware.js';
import { generateUniqueShortName, getUsedShortNamesSet } from '../utils/shortNameUtils.js';
import { ensureSystemTeachers, excludeSystemTeachersSql, isSystemTeacher } from '../utils/systemTeachers.js';
xlsx.set_fs(fs);

// @route   GET /api/teachers/system
// Returns virtual/system placeholder accounts ('Online', 'Class Teacher') without exposing them in normal faculty lists
export const getSystemTeachers = async (req, res, next) => {
    try {
        const sys = await ensureSystemTeachers(db);
        const list = [sys.onlineTeacher, sys.classTeacher].filter(Boolean);
        res.json({
            success: true,
            data: list,
            meta: {
                onlineTeacherId: sys.onlineTeacherId,
                classTeacherId: sys.classTeacherId,
                dummyTeacherIds: sys.dummyTeacherIds
            }
        });
    } catch (error) {
        next(error);
    }
};

// @route   GET /api/teachers
export const getTeachers = async (req, res, next) => {
    try {
        await ensureSystemTeachers(db);
        const page = parseInt(req.query.page) || 1;
        const limit = parseInt(req.query.limit) || 10;
        const search = req.query.search || '';
        const includeSystem = req.query.include_system === 'true';
        let department_id = req.query.department_id;
        if (req.departmentId) {
            department_id = req.departmentId;
        }
        const offset = (page - 1) * limit;

        let query = `
            SELECT t.*, d.name as department_name, d.short_code as department_code,
                   COALESCE(NULLIF(TRIM(t.email), ''), u_tid.user_email, u_mob.user_email, '') AS resolved_email,
                   COALESCE(NULLIF(TRIM(t.mobile), ''), u_tid.user_mobile, '') AS resolved_mobile
            FROM teachers t
            LEFT JOIN departments d ON t.department_id = d.id
            LEFT JOIN (
                SELECT teacher_id,
                       MAX(NULLIF(TRIM(email), '')) AS user_email,
                       MAX(NULLIF(TRIM(mobile), '')) AS user_mobile
                FROM users
                WHERE teacher_id IS NOT NULL
                GROUP BY teacher_id
            ) u_tid ON u_tid.teacher_id = t.id
            LEFT JOIN (
                SELECT REPLACE(TRIM(mobile), ' ', '') AS clean_mobile,
                       MAX(NULLIF(TRIM(email), '')) AS user_email
                FROM users
                WHERE mobile IS NOT NULL AND TRIM(mobile) != '' AND role = 'FACULTY'
                GROUP BY REPLACE(TRIM(mobile), ' ', '')
                HAVING COUNT(DISTINCT NULLIF(TRIM(email), '')) = 1
            ) u_mob ON u_tid.user_email IS NULL AND NULLIF(TRIM(t.mobile), '') IS NOT NULL AND u_mob.clean_mobile = REPLACE(TRIM(t.mobile), ' ', '')
        `;
        let countQuery = 'SELECT COUNT(*) as total FROM teachers t';
        const params = [];
        const whereConditions = [];

        if (search) {
            whereConditions.push('(t.full_name LIKE ? OR t.short_name LIKE ? OR t.employee_code LIKE ?)');
            params.push(`%${search}%`, `%${search}%`, `%${search}%`);
        }
        
        const exclude_secondary = req.query.exclude_secondary === 'true';

        if (department_id) {
            if (exclude_secondary) {
                whereConditions.push('t.department_id = ?');
                params.push(department_id);
            } else {
                whereConditions.push('(t.department_id = ? OR (t.secondary_departments IS NOT NULL AND t.secondary_departments != "" AND (JSON_CONTAINS(t.secondary_departments, ?) OR JSON_CONTAINS(t.secondary_departments, ?))))');
                params.push(department_id, `"${department_id}"`, department_id.toString());
            }
        }

        if (req.query.is_free === 'true') {
            whereConditions.push('t.is_active = 1');
            whereConditions.push('t.id NOT IN (SELECT DISTINCT teacher_id FROM section_subjects WHERE teacher_id IS NOT NULL)');
        }

        if (!includeSystem) {
            whereConditions.push(excludeSystemTeachersSql('t'));
        }

        if (whereConditions.length > 0) {
            const whereClause = ' WHERE ' + whereConditions.join(' AND ');
            query += whereClause;
            countQuery += whereClause;
        }

        query += ' ORDER BY t.full_name ASC LIMIT ? OFFSET ?';
        
        const [countResult] = await db.query(countQuery, params);
        const totalRows = countResult[0].total;

        params.push(limit.toString(), offset.toString()); 
        const [rows] = await db.query(query, params.map(p => isNaN(p) ? p : Number(p)));

        const enrichedRows = rows.map(({ resolved_email, resolved_mobile, ...rest }) => ({
            ...rest,
            email: resolved_email || rest.email || '',
            mobile: resolved_mobile || rest.mobile || ''
        }));

        res.json({
            success: true,
            data: enrichedRows,
            pagination: {
                page,
                limit,
                totalRows,
                totalPages: Math.ceil(totalRows / limit)
            }
        });
    } catch (error) {
        next(error);
    }
};

// @route   GET /api/teachers/stats
export const getTeacherStats = async (req, res, next) => {
    try {
        await ensureSystemTeachers(db);
        let department_id = req.query.department_id;
        if (req.departmentId) {
            department_id = req.departmentId;
        }

        const nonSysSql = excludeSystemTeachersSql('teachers');

        // 1. Total University Teachers (excluding system placeholders like Class Teacher & Online)
        const [uniResult] = await db.query(`SELECT COUNT(*) as count FROM teachers WHERE ${nonSysSql}`);
        const total_university = uniResult[0].count;

        let primary_count = 0;
        let secondary_count = 0;
        let active_count = 0;
        let inactive_count = 0;
        let free_count = 0;

        if (department_id) {
            const [prim] = await db.query(`SELECT COUNT(*) as count FROM teachers WHERE department_id = ? AND ${nonSysSql}`, [department_id]);
            primary_count = prim[0].count;

            const [sec] = await db.query(`SELECT COUNT(*) as count FROM teachers WHERE secondary_departments IS NOT NULL AND secondary_departments != "" AND (JSON_CONTAINS(secondary_departments, ?) OR JSON_CONTAINS(secondary_departments, ?)) AND (department_id IS NULL OR department_id != ?) AND ${nonSysSql}`, [department_id.toString(), `"${department_id}"`, department_id]);
            secondary_count = sec[0].count;

            const [act] = await db.query(`SELECT COUNT(*) as count FROM teachers WHERE department_id = ? AND is_active = 1 AND ${nonSysSql}`, [department_id]);
            active_count = act[0].count;

            const [inact] = await db.query(`SELECT COUNT(*) as count FROM teachers WHERE department_id = ? AND is_active = 0 AND ${nonSysSql}`, [department_id]);
            inactive_count = inact[0].count;
            
            const [free] = await db.query(`SELECT COUNT(*) as count FROM teachers WHERE department_id = ? AND is_active = 1 AND ${nonSysSql} AND id NOT IN (SELECT DISTINCT teacher_id FROM section_subjects WHERE teacher_id IS NOT NULL)`, [department_id]);
            free_count = free[0].count;
        } else {
            primary_count = total_university; // All real teachers have a primary dept
            const [sec] = await db.query(`SELECT COUNT(*) as count FROM teachers WHERE secondary_departments IS NOT NULL AND secondary_departments != "[]" AND secondary_departments != "" AND ${nonSysSql}`);
            secondary_count = sec[0].count; // Teachers that have at least one secondary dept

            const [act] = await db.query(`SELECT COUNT(*) as count FROM teachers WHERE is_active = 1 AND ${nonSysSql}`);
            active_count = act[0].count;

            const [inact] = await db.query(`SELECT COUNT(*) as count FROM teachers WHERE is_active = 0 AND ${nonSysSql}`);
            inactive_count = inact[0].count;
            
            const [free] = await db.query(`SELECT COUNT(*) as count FROM teachers WHERE is_active = 1 AND ${nonSysSql} AND id NOT IN (SELECT DISTINCT teacher_id FROM section_subjects WHERE teacher_id IS NOT NULL)`);
            free_count = free[0].count;
        }

        res.json({
            success: true,
            data: {
                total_university,
                primary_count,
                secondary_count,
                active_count,
                inactive_count,
                free_count
            }
        });
    } catch (error) {
        next(error);
    }
};

// @route   POST /api/teachers
export const createTeacher = async (req, res, next) => {
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            if (req.file) fs.unlinkSync(req.file.path);
            return res.status(400).json({ success: false, errors: errors.array() });
        }

        const { department_id, full_name, short_name, designation, expertise, email, mobile, employee_code, is_active, secondary_departments } = req.body;
        const active = is_active !== undefined ? is_active : 1;
        const final_department_id = req.departmentId || department_id;
        
        // Photo handling
        let photoPath = null;
        if (req.file) {
            photoPath = `/uploads/teachers/${req.file.filename}`;
        }

        // Duplicate checks
        const [existingCode] = await db.query('SELECT id FROM teachers WHERE employee_code = ? AND employee_code IS NOT NULL AND employee_code != ""', [employee_code]);
        if (existingCode.length > 0) {
            if (req.file) fs.unlinkSync(req.file.path);
            return res.status(409).json({ success: false, message: 'Employee code already exists' });
        }

        const usedShortNames = await getUsedShortNamesSet(db);
        const rawShort = String(short_name || '').trim().toUpperCase().replace(/\s+/g, '');
        let finalShortName = rawShort;
        if (!finalShortName) {
            finalShortName = generateUniqueShortName(full_name, usedShortNames, null);
        } else {
            if (/\d/.test(finalShortName)) {
                if (req.file) fs.unlinkSync(req.file.path);
                const suggested = generateUniqueShortName(full_name, new Set(usedShortNames), null);
                return res.status(400).json({
                    success: false,
                    message: `Short name '${finalShortName}' must contain letters only (no numbers). Suggested: ${suggested}`
                });
            }
            if (usedShortNames.has(finalShortName)) {
                if (req.file) fs.unlinkSync(req.file.path);
                const [existingShort] = await db.query(
                    'SELECT t.full_name, d.short_code FROM teachers t LEFT JOIN departments d ON t.department_id = d.id WHERE UPPER(TRIM(t.short_name)) = ? LIMIT 1',
                    [finalShortName]
                );
                const owner = existingShort[0]
                    ? `${existingShort[0].full_name}${existingShort[0].short_code ? ` (${existingShort[0].short_code})` : ''}`
                    : 'another teacher';
                const suggested = generateUniqueShortName(full_name, new Set(usedShortNames), null);
                return res.status(409).json({
                    success: false,
                    message: `Short name '${finalShortName}' is already assigned to ${owner}. Try '${suggested}'.`
                });
            }
        }

        // Insert
        // Note: max_daily_load and max_weekly_load have default values (6, 24) in the DB
        const secondaryDeptsJson = secondary_departments ? (typeof secondary_departments === 'string' ? secondary_departments : JSON.stringify(secondary_departments)) : null;
        
        const [result] = await db.query(
            `INSERT INTO teachers (
                department_id, full_name, short_name, designation, expertise, 
                email, mobile, employee_code, photo, is_active, secondary_departments
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
                final_department_id,
                full_name,
                finalShortName,
                designation || null,
                expertise || null,
                email || null,
                mobile || null,
                employee_code,
                photoPath,
                active,
                secondaryDeptsJson
            ]
        );

        res.status(201).json({ success: true, message: 'Teacher created', id: result.insertId });
    } catch (error) {
        if (req.file && fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
        next(error);
    }
};

// @route   PUT /api/teachers/:id
export const updateTeacher = async (req, res, next) => {
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            if (req.file) fs.unlinkSync(req.file.path);
            return res.status(400).json({ success: false, errors: errors.array() });
        }

        const { id } = req.params;
        const { department_id, full_name, short_name, designation, expertise, email, mobile, employee_code, is_active, secondary_departments } = req.body;
        const active = is_active !== undefined ? is_active : 1;

        // Get existing record to manage old photo and preserve primary department for Dept Admin
        const [existingTeacher] = await db.query('SELECT photo, department_id FROM teachers WHERE id = ?', [id]);
        if (existingTeacher.length === 0) {
            if (req.file) fs.unlinkSync(req.file.path);
            return res.status(404).json({ success: false, message: 'Teacher not found' });
        }
        const final_department_id = req.departmentId ? existingTeacher[0].department_id : (department_id || existingTeacher[0].department_id);

        let photoPath = existingTeacher[0].photo;
        if (req.file) {
            photoPath = `/uploads/teachers/${req.file.filename}`;
            // Delete old photo
            if (existingTeacher[0].photo) {
                const oldPath = path.join(process.cwd(), 'public', existingTeacher[0].photo);
                if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath);
            }
        }

        // Duplicate checks
        const [existingCode] = await db.query('SELECT id FROM teachers WHERE employee_code = ? AND id != ? AND employee_code IS NOT NULL AND employee_code != ""', [employee_code, id]);
        if (existingCode.length > 0) {
            if (req.file) fs.unlinkSync(req.file.path);
            return res.status(409).json({ success: false, message: 'Employee code already exists' });
        }

        const usedShortNames = await getUsedShortNamesSet(db, id);
        const rawShort = String(short_name || '').trim().toUpperCase().replace(/\s+/g, '');
        let finalShortName = rawShort;
        if (!finalShortName) {
            finalShortName = generateUniqueShortName(full_name, usedShortNames, null);
        } else {
            if (/\d/.test(finalShortName)) {
                if (req.file) fs.unlinkSync(req.file.path);
                const suggested = generateUniqueShortName(full_name, new Set(usedShortNames), null);
                return res.status(400).json({
                    success: false,
                    message: `Short name '${finalShortName}' must contain letters only (no numbers). Suggested: ${suggested}`
                });
            }
            if (usedShortNames.has(finalShortName)) {
                if (req.file) fs.unlinkSync(req.file.path);
                const [existingShort] = await db.query(
                    'SELECT t.full_name, d.short_code FROM teachers t LEFT JOIN departments d ON t.department_id = d.id WHERE UPPER(TRIM(t.short_name)) = ? AND t.id != ? LIMIT 1',
                    [finalShortName, id]
                );
                const owner = existingShort[0]
                    ? `${existingShort[0].full_name}${existingShort[0].short_code ? ` (${existingShort[0].short_code})` : ''}`
                    : 'another teacher';
                const suggested = generateUniqueShortName(full_name, new Set(usedShortNames), null);
                return res.status(409).json({
                    success: false,
                    message: `Short name '${finalShortName}' is already assigned to ${owner}. Try '${suggested}'.`
                });
            }
        }

        const secondaryDeptsJson = secondary_departments ? (typeof secondary_departments === 'string' ? secondary_departments : JSON.stringify(secondary_departments)) : null;
        
        await db.query(
            `UPDATE teachers SET 
                department_id = ?, full_name = ?, short_name = ?, designation = ?, expertise = ?, 
                email = ?, mobile = ?, employee_code = ?, photo = ?, is_active = ?, secondary_departments = ? 
            WHERE id = ?`,
            [
                final_department_id,
                full_name,
                finalShortName,
                designation || null,
                expertise || null,
                email || null,
                mobile || null,
                employee_code,
                photoPath,
                active,
                secondaryDeptsJson,
                id
            ]
        );

        res.json({ success: true, message: 'Teacher updated' });
    } catch (error) {
        if (req.file && fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
        next(error);
    }
};

// @route   DELETE /api/teachers/:id
export const deleteTeacher = async (req, res, next) => {
    const connection = await db.getConnection();
    try {
        const { id } = req.params;

        const [teacher] = await connection.query('SELECT photo, full_name, short_name, employee_code FROM teachers WHERE id = ?', [id]);
        if (teacher.length === 0) {
            connection.release();
            return res.status(404).json({ success: false, message: 'Teacher not found' });
        }
        if (isSystemTeacher(teacher[0])) {
            connection.release();
            return res.status(400).json({ success: false, message: `"${teacher[0].full_name}" is a protected system placeholder used for timetable scheduling and cannot be deleted.` });
        }

        await connection.beginTransaction();

        // Delete in FK-safe order (children first, parent last)

        // 1. Remove substitute references in replacement records first
        await connection.query('DELETE FROM timetable_replacements WHERE substitute_teacher_id = ?', [id]);

        // 2. Delete timetable entries assigned to this teacher
        await connection.query('DELETE FROM timetable WHERE teacher_id = ?', [id]);

        // 3. Delete section_subjects allocations (theory & lab) for this teacher
        await connection.query('DELETE FROM section_subjects WHERE teacher_id = ?', [id]);

        // 4. Delete subject_teacher mappings
        await connection.query('DELETE FROM subject_teacher WHERE teacher_id = ?', [id]);

        // 5. Delete leave records — their replacement refs are already cleared above
        await connection.query('DELETE FROM teacher_leaves WHERE teacher_id = ?', [id]);

        // 6. Delete teacher availability records
        try { await connection.query('DELETE FROM teacher_availability WHERE teacher_id = ?', [id]); } catch (_) {}

        // 7. Unlink users account (NULL the teacher_id rather than deleting the user)
        await connection.query('UPDATE users SET teacher_id = NULL WHERE teacher_id = ?', [id]);

        // 8. Finally delete the teacher
        await connection.query('DELETE FROM teachers WHERE id = ?', [id]);

        await connection.commit();

        // Delete photo file if exists
        if (teacher[0].photo) {
            try {
                const oldPath = path.join(process.cwd(), 'public', teacher[0].photo);
                if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath);
            } catch (_) {}
        }

        res.json({ success: true, message: `Teacher "${teacher[0].full_name}" and all related records deleted successfully.` });
    } catch (error) {
        try { await connection.rollback(); } catch (_) {}
        next(error);
    } finally {
        connection.release();
    }
};



// @route   POST /api/teachers/bulk
export const bulkUploadTeachers = async (req, res, next) => {
    try {
        if (!req.file) {
            return res.status(400).json({ success: false, message: 'No file uploaded' });
        }

        let results = [];
        const errors = [];
        
        // Fetch all departments to map IDs
        const normalizeDeptKey = (val) => (val || '').toString().replace(/\s+/g, ' ').trim().toLowerCase();
        const [departments] = await db.query('SELECT id, name, short_code FROM departments');
        const deptMap = {};
        const deptById = {};
        departments.forEach(d => {
            deptById[Number(d.id)] = d;
            const normName = normalizeDeptKey(d.name);
            const normCode = normalizeDeptKey(d.short_code);
            if (normName) deptMap[normName] = d.id;
            if (normCode) deptMap[normCode] = d.id;
            if (normName && normCode) {
                deptMap[`${normName} (${normCode})`] = d.id;
            }
        });

        const resolveDeptId = (rawVal) => {
            const norm = normalizeDeptKey(rawVal);
            if (!norm) return null;
            if (deptMap[norm]) return deptMap[norm];
            // Handle formats like "Computer Science (CSAE)" with varying spacing or "Name - CODE"
            const parenMatch = norm.match(/^(.+?)\s*\(([^)]+)\)$/);
            if (parenMatch) {
                return deptMap[normalizeDeptKey(parenMatch[2])] || deptMap[normalizeDeptKey(parenMatch[1])] || null;
            }
            return null;
        };

        const isDeptAdmin = req.user?.role === 'DEPARTMENT_ADMIN';
        let scopedDeptId = isDeptAdmin ? Number(req.departmentId || req.user?.department_id || (Array.isArray(req.user?.accessible_departments) ? req.user.accessible_departments[0] : 0)) : null;
        if (isDeptAdmin && !scopedDeptId && req.user?.id) {
            const [[uRow]] = await db.query('SELECT department_id, accessible_departments FROM users WHERE id = ? LIMIT 1', [req.user.id]);
            let acc = [];
            try { acc = uRow?.accessible_departments ? (typeof uRow.accessible_departments === 'string' ? JSON.parse(uRow.accessible_departments) : uRow.accessible_departments) : []; } catch {}
            scopedDeptId = Number(uRow?.department_id || (Array.isArray(acc) ? acc[0] : 0) || 0) || null;
        }
        if (isDeptAdmin && !scopedDeptId) {
            if (fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
            return res.status(400).json({ success: false, message: 'Department admin account is not linked to a department.' });
        }
        const ownDept = scopedDeptId ? deptById[scopedDeptId] : null;

        try {
            const workbook = xlsx.readFile(req.file.path);
            const sheetName = workbook.SheetNames[0];
            results = xlsx.utils.sheet_to_json(workbook.Sheets[sheetName], { defval: "" });
        } catch (e) {
            if (fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
            return res.status(400).json({ success: false, message: 'Failed to parse file. Please upload a valid CSV or Excel file.' });
        }
        
        let successCount = 0;
        // Track short names globally across all departments + this upload batch
        const usedShortNames = await getUsedShortNamesSet(db);

        const getCol = (row, ...keys) => {
            for (const k of keys) {
                const foundKey = Object.keys(row).find(rk => rk.trim().toLowerCase() === k.toLowerCase());
                if (foundKey !== undefined && row[foundKey] !== undefined && row[foundKey] !== null) {
                    const val = row[foundKey].toString().trim();
                    if (val !== '') return val;
                }
            }
            return '';
        };

        for (let i = 0; i < results.length; i++) {
            const row = results[i];
            const rowIndex = i + 2;
            
            try {
                const name = getCol(row, 'Name', 'Full Name', 'Teacher Name');
                const empId = getCol(row, 'Employee ID', 'Employee Code', 'Emp ID', 'Emp Code') || null;
                const dept = getCol(row, 'Department', 'Primary Department', 'Dept');
                const designation = getCol(row, 'Designation');
                let expertise = null;
                const expertiseRaw = getCol(row, 'Expertise', 'Specialization');
                if (expertiseRaw) {
                    const list = expertiseRaw.split(',').map(s => s.trim()).filter(Boolean);
                    expertise = list.length > 0 ? list.join(', ') : null;
                }
                const mobile = getCol(row, 'Mobile', 'Mobile Number', 'Phone') || null;
                const email = getCol(row, 'Email', 'Email ID') || null;
                const shortNameRaw = getCol(row, 'Short Name', 'ShortName') || null;
                const secDeptRaw = getCol(row, 'Secondary Departments', 'Secondary Department', 'Secondary Dept', 'Secondary Depts');

                if (!name) {
                    errors.push(`Row ${rowIndex}: Missing required field (Name)`);
                    continue;
                }

                let department_id = null;
                if (isDeptAdmin) {
                    if (!dept) {
                        department_id = scopedDeptId;
                    } else {
                        const matchedId = resolveDeptId(dept);
                        if (matchedId && Number(matchedId) === scopedDeptId) {
                            department_id = scopedDeptId;
                        } else if (matchedId) {
                            errors.push(`Row ${rowIndex}: Unauthorized department '${dept}'. You can only upload teachers for '${ownDept?.name || scopedDeptId}'`);
                            continue;
                        } else {
                            errors.push(`Row ${rowIndex}: Department '${dept}' not found. Use '${ownDept?.name}' (${ownDept?.short_code}) or leave blank`);
                            continue;
                        }
                    }
                } else {
                    if (!dept) {
                        errors.push(`Row ${rowIndex}: Missing required field (Department)`);
                        continue;
                    }
                    department_id = resolveDeptId(dept);
                    if (!department_id) {
                        errors.push(`Row ${rowIndex}: Department '${dept}' not found in the system`);
                        continue;
                    }
                }
                
                const finalDesignation = designation || 'Faculty';

                let secondaryDeptsJson = null;
                if (secDeptRaw) {
                    // Check exact full-string match first in case a department name itself contains a comma
                    const directId = resolveDeptId(secDeptRaw);
                    const tokens = directId ? [secDeptRaw] : secDeptRaw.split(/[,;|]+/).map(s => s.trim()).filter(Boolean);
                    const secIds = [];
                    const unknownTokens = [];
                    for (const token of tokens) {
                        const matchedId = resolveDeptId(token);
                        if (!matchedId) {
                            unknownTokens.push(token);
                        } else if (Number(matchedId) !== Number(department_id)) {
                            secIds.push(matchedId.toString());
                        }
                    }
                    if (unknownTokens.length > 0) {
                        errors.push(`Row ${rowIndex}: Secondary department(s) not found and ignored: ${unknownTokens.join(', ')}`);
                    }
                    if (secIds.length > 0) {
                        secondaryDeptsJson = JSON.stringify([...new Set(secIds)]);
                    }
                }

                // Duplicate check for Employee ID (if provided)
                if (empId) {
                    const [existing] = await db.query('SELECT id FROM teachers WHERE employee_code = ? AND employee_code IS NOT NULL AND employee_code != ""', [empId]);
                    if (existing.length > 0) {
                        errors.push(`Row ${rowIndex}: Employee ID '${empId}' already exists — skipped`);
                        continue;
                    }
                }

                // Resolve globally unique alphabetic short name from teacher name (no numbers)
                const finalShortName = generateUniqueShortName(name, usedShortNames, shortNameRaw);

                await db.query(
                    `INSERT INTO teachers (
                        department_id, full_name, short_name, designation, expertise, 
                        email, mobile, employee_code, is_active, secondary_departments
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                    [department_id, name, finalShortName, finalDesignation, expertise, email, mobile, empId, 1, secondaryDeptsJson]
                );
                
                successCount++;
            } catch (err) {
                // Show the real DB error message to help diagnose
                const dbMsg = err?.sqlMessage || err?.message || 'Unknown error';
                errors.push(`Row ${rowIndex}: ${dbMsg}`);
            }
        }


        // Delete file after processing
        archiveUploadedFile(req, 'teachers');

        res.json({
            success: true,
            message: `Bulk upload complete. Successfully added ${successCount} teachers.`,
            errors: errors.length > 0 ? errors : null
        });

    } catch (error) {
        archiveUploadedFile(req, 'teachers_error');
        next(error);
    }
};

// @route   DELETE /api/teachers/bulk-by-department
// Delete all teachers from one or more departments
export const deleteTeachersByDepartment = async (req, res, next) => {
    const connection = await db.getConnection();
    try {
        const { department_ids } = req.body; // array of department IDs
        const targetDeptIds = req.departmentId ? [Number(req.departmentId)] : department_ids;

        if (!targetDeptIds || !Array.isArray(targetDeptIds) || targetDeptIds.length === 0) {
            connection.release();
            return res.status(400).json({ success: false, message: 'At least one department must be selected.' });
        }

        // Fetch all real teacher IDs in those departments (never delete system placeholders)
        const [teacherRows] = await connection.query(
            `SELECT id, photo FROM teachers WHERE department_id IN (?) AND ${excludeSystemTeachersSql('teachers')}`,
            [targetDeptIds]
        );

        if (teacherRows.length === 0) {
            connection.release();
            return res.json({ success: true, message: 'No teachers found in the selected departments.', deleted: 0 });
        }

        const teacherIds = teacherRows.map(t => t.id);

        await connection.beginTransaction();

        // Delete in FK-safe order
        await connection.query('DELETE FROM timetable_replacements WHERE substitute_teacher_id IN (?)', [teacherIds]);
        await connection.query('DELETE FROM timetable WHERE teacher_id IN (?)', [teacherIds]);
        await connection.query('DELETE FROM section_subjects WHERE teacher_id IN (?)', [teacherIds]);
        await connection.query('DELETE FROM subject_teacher WHERE teacher_id IN (?)', [teacherIds]);
        await connection.query('DELETE FROM teacher_leaves WHERE teacher_id IN (?)', [teacherIds]);
        try { await connection.query('DELETE FROM teacher_availability WHERE teacher_id IN (?)', [teacherIds]); } catch (_) {}
        try { await connection.query('DELETE FROM teacher_preferences WHERE teacher_id IN (?)', [teacherIds]); } catch (_) {}
        await connection.query('UPDATE users SET teacher_id = NULL WHERE teacher_id IN (?)', [teacherIds]);
        await connection.query('DELETE FROM teachers WHERE id IN (?)', [teacherIds]);

        await connection.commit();

        // Delete photo files
        teacherRows.forEach(t => {
            if (t.photo) {
                try {
                    const oldPath = path.join(process.cwd(), 'public', t.photo);
                    if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath);
                } catch (_) {}
            }
        });

        res.json({ success: true, message: `Successfully deleted ${teacherIds.length} teacher(s).`, deleted: teacherIds.length });
    } catch (error) {
        try { await connection.rollback(); } catch (_) {}
        next(error);
    } finally {
        connection.release();
    }
};

// @route   GET /api/teachers/verify/:code
export const verifyTeacher = async (req, res, next) => {
    try {
        const code = (req.params.code || '').toString().trim();
        const cleanCode = code.replace(/\s+/g, '').toLowerCase();
        
        const [teacher] = await db.query(`
            SELECT t.id, t.full_name, t.employee_code, t.email, t.mobile, t.department_id, d.name as department_name 
            FROM teachers t 
            LEFT JOIN departments d ON t.department_id = d.id 
            WHERE (
                LOWER(REPLACE(t.employee_code, ' ', '')) = ?
                OR LOWER(REPLACE(t.employee_code, ' ', '')) = CONCAT('e', ?)
                OR LOWER(t.employee_code) LIKE CONCAT('%', ?, '%')
            ) AND ${excludeSystemTeachersSql('t')}
            LIMIT 1
        `, [cleanCode, cleanCode, cleanCode]);
        
        if (teacher.length > 0) {
            res.json({ success: true, data: teacher[0] });
        } else {
            res.status(404).json({ success: false, message: `Teacher not found with Employee ID: ${code}` });
        }
    } catch (error) {
        next(error);
    }
};
