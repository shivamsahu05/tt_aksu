import db from '../config/db.js';
import { fetchMergedSubjectGroups } from '../utils/subjectMergeHelper.js';
import { validationResult } from 'express-validator';
import fs from 'fs';
import * as xlsx from 'xlsx';
import { archiveUploadedFile } from '../middlewares/uploadMiddleware.js';
import { formatAutoBatchName } from '../utils/electiveHelper.js';
xlsx.set_fs(fs);

const parseFlexDateVal = (val) => {
    if (val === undefined || val === null || val === '') return null;
    if (typeof val === 'number' && Number.isFinite(val) && val > 1000) {
        const parsed = xlsx.SSF.parse_date_code(val);
        if (parsed && parsed.y && parsed.m && parsed.d) {
            return `${String(parsed.y).padStart(4, '0')}-${String(parsed.m).padStart(2, '0')}-${String(parsed.d).padStart(2, '0')}`;
        }
    }
    const str = String(val).trim();
    if (!str) return null;
    if (/^\d{4,5}(\.\d+)?$/.test(str)) {
        const num = Number(str);
        if (num > 1000 && num < 100000) {
            const parsed = xlsx.SSF.parse_date_code(num);
            if (parsed && parsed.y && parsed.m && parsed.d) {
                return `${String(parsed.y).padStart(4, '0')}-${String(parsed.m).padStart(2, '0')}-${String(parsed.d).padStart(2, '0')}`;
            }
        }
    }
    if (/^\d{4}-\d{2}-\d{2}/.test(str)) return str.slice(0, 10);
    const months = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
    const mNamed = str.match(/^(\d{1,2})[-/\s]([A-Za-z]{3,})[-/\s](\d{2,4})$/);
    if (mNamed) {
        const d = parseInt(mNamed[1], 10);
        const m = months[mNamed[2].slice(0, 3).toLowerCase()];
        let y = parseInt(mNamed[3], 10);
        if (y < 100) y += 2000;
        if (m && d >= 1 && d <= 31) {
            return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
        }
    }
    const mNum = str.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})$/);
    if (mNum) {
        const d = parseInt(mNum[1], 10);
        const m = parseInt(mNum[2], 10);
        let y = parseInt(mNum[3], 10);
        if (y < 100) y += 2000;
        if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
            return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
        }
    }
    return null;
};

const parseOptionalInt = (val) => {
    if (val === undefined || val === null || val === '') return null;
    const n = parseInt(String(val).trim(), 10);
    return Number.isNaN(n) || n < 0 ? null : n;
};

// @route   GET /api/classes
export const getClasses = async (req, res, next) => {
    try {
        const page = parseInt(req.query.page) || 1;
        const limit = parseInt(req.query.limit) || 10;
        const search = req.query.search || '';
        let department_id = req.query.department_id;
        if (req.departmentId) {
            department_id = req.departmentId;
        }
        const session_id = req.query.session_id;
        const offset = (page - 1) * limit;

        let query = `
            SELECT c.*, 
                   d.name as department_name, d.short_code as department_code,
                   s.name as session_name, s.is_active as session_active,
                   b.name as building_name,
                   (SELECT COUNT(*) FROM sections WHERE class_id = c.id) as section_count,
                   (SELECT COALESCE(SUM(student_strength), 0) FROM sections WHERE class_id = c.id) as total_strength,
                   (SELECT GROUP_CONCAT(CONCAT(section_name, ':', student_strength, ':', mode)) FROM sections WHERE class_id = c.id) as section_details,
                   (SELECT GROUP_CONCAT(CONCAT_WS('|~|',
                       section_name,
                       COALESCE(batch_code, ''),
                       COALESCE(batch_name, '')
                   ) ORDER BY id ASC SEPARATOR '|||') FROM sections WHERE class_id = c.id) as batch_details
            FROM classes c
            JOIN departments d ON c.department_id = d.id
            JOIN academic_sessions s ON c.session_id = s.id
            LEFT JOIN buildings b ON c.building_id = b.id
        `;
        let countQuery = `
            SELECT 
                COUNT(*) as total,
                SUM(IF(c.is_active=1, 1, 0)) as active_count,
                SUM(IF(c.is_active=0, 1, 0)) as inactive_count,
                SUM(IF((SELECT COUNT(*) FROM class_electives WHERE class_id = c.id) > 0, 1, 0)) as with_electives_count
            FROM classes c
            JOIN departments d ON c.department_id = d.id
        `;
        const params = [];
        const whereConditions = [];

        if (search) {
            whereConditions.push('(c.program_name LIKE ?)');
            params.push(`%${search}%`);
        }
        
        if (department_id) {
            whereConditions.push('c.department_id = ?');
            params.push(department_id);
        }

        const term_type = req.query.term_type;

        if (session_id === 'yearly') {
            whereConditions.push("c.term_type = 'yearly'");
        } else if (session_id) {
            whereConditions.push('c.session_id = ?');
            params.push(session_id);
        }

        if (term_type === 'semester' || term_type === 'yearly') {
            whereConditions.push('c.term_type = ?');
            params.push(term_type);
        }

        const building_id = req.query.building_id;
        if (building_id) {
            whereConditions.push('COALESCE(c.building_id, d.building_id) = ?');
            params.push(building_id);
        }

        if (whereConditions.length > 0) {
            const whereClause = ' WHERE ' + whereConditions.join(' AND ');
            query += whereClause;
            countQuery += whereClause;
        }

        query += ' ORDER BY s.start_date DESC, c.semester ASC, c.program_name ASC LIMIT ? OFFSET ?';
        
        const [countResult] = await db.query(countQuery, params);
        const totalRows = countResult[0].total || 0;
        const activeCount = countResult[0].active_count || 0;
        const inactiveCount = countResult[0].inactive_count || 0;
        const withElectivesCount = countResult[0].with_electives_count || 0;

        params.push(limit.toString(), offset.toString()); 
        const [rows] = await db.query(query, params.map(p => isNaN(p) ? p : Number(p)));

        res.json({
            success: true,
            data: rows,
            overview: {
                total: totalRows,
                active: activeCount,
                inactive: inactiveCount,
                withElectives: withElectivesCount
            },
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

// @route   GET /api/classes/all-sections
export const getAllSections = async (req, res, next) => {
    try {
        let { department_id, session_id } = req.query;
        if (req.departmentId) {
            department_id = req.departmentId;
        }
        let query = `
            SELECT sec.id, sec.section_name, sec.student_strength, sec.home_room_id, sec.mode,
                   sec.batch_code, sec.batch_name, sec.batch_session,
                   DATE_FORMAT(sec.batch_start_date, '%Y-%m-%d') as batch_start_date,
                   DATE_FORMAT(sec.batch_end_date, '%Y-%m-%d') as batch_end_date,
                   sec.batch_capacity, sec.group_code,
                   DATE_FORMAT(sec.add_date, '%Y-%m-%d') as add_date,
                   sec.course_name, sec.branch_name, sec.merge_group_id,
                   c.id as class_id, c.program_name, c.semester, c.term_type, c.is_active as class_is_active, c.department_id, c.session_id,
                   c.building_id as class_override_building_id,
                   COALESCE(c.building_id, d.building_id) as class_building_id,
                   cb.name as class_building_name,
                   d.building_id as dept_building_id,
                   dbldg.name as dept_building_name,
                   d.name as department_name, d.short_code as department_short_code,
                   s.name as session_name,
                   r.room_number, r.capacity, r.building_id as room_building_id,
                   b.name as room_building_name
            FROM sections sec
            JOIN classes c ON sec.class_id = c.id
            LEFT JOIN departments d ON c.department_id = d.id
            LEFT JOIN buildings cb ON COALESCE(c.building_id, d.building_id) = cb.id
            LEFT JOIN buildings dbldg ON d.building_id = dbldg.id
            LEFT JOIN academic_sessions s ON c.session_id = s.id
            LEFT JOIN rooms r ON sec.home_room_id = r.id
            LEFT JOIN buildings b ON r.building_id = b.id
            WHERE 1=1
        `;
        if (req.query.include_inactive !== '1' && req.query.include_inactive !== 'true') {
            query += ' AND c.is_active = 1';
        }
        const params = [];
        
        if (department_id) {
            query += ' AND c.department_id = ?';
            params.push(department_id);
        }
        if (session_id === 'yearly') {
            query += " AND c.term_type = 'yearly'";
        } else if (session_id) {
            query += ' AND c.session_id = ?';
            params.push(session_id);
        }
        if (req.query.term_type === 'semester' || req.query.term_type === 'yearly') {
            query += ' AND c.term_type = ?';
            params.push(req.query.term_type);
        }
        
        if (req.query.sort === 'department') {
            query += ' ORDER BY d.short_code ASC, d.name ASC, c.semester ASC, c.program_name ASC, sec.id ASC';
        } else {
            query += ' ORDER BY c.semester ASC, c.program_name ASC, sec.section_name ASC';
        }
        
        const [rows] = await db.query(query, params);
        res.json({ success: true, data: rows });
    } catch (error) {
        next(error);
    }
};

// @route   GET /api/classes/:id
export const getClassById = async (req, res, next) => {
    try {
        const { id } = req.params;
        const [classRows] = await db.query(`
            SELECT c.*, d.name as department_name, s.name as session_name 
            FROM classes c
            JOIN departments d ON c.department_id = d.id
            JOIN academic_sessions s ON c.session_id = s.id
            WHERE c.id = ?
        `, [id]);

        if (classRows.length === 0) {
            return res.status(404).json({ success: false, message: 'Class not found' });
        }
        if (req.departmentId && classRows[0].department_id !== req.departmentId) {
            return res.status(403).json({ success: false, message: 'Forbidden' });
        }

        const [sections] = await db.query(`
            SELECT s.id, s.class_id, s.section_name, s.student_strength, s.home_room_id, s.mode,
                   s.batch_code, s.batch_name, s.batch_session,
                   DATE_FORMAT(s.batch_start_date, '%Y-%m-%d') as batch_start_date,
                   DATE_FORMAT(s.batch_end_date, '%Y-%m-%d') as batch_end_date,
                   s.batch_capacity, s.group_code,
                   DATE_FORMAT(s.add_date, '%Y-%m-%d') as add_date,
                   s.course_name, s.branch_name, s.merge_group_id,
                   r.room_number 
            FROM sections s 
            LEFT JOIN rooms r ON s.home_room_id = r.id 
            WHERE s.class_id = ?
            ORDER BY s.section_name ASC
        `, [id]);

        const [electives] = await db.query(`
            SELECT ce.subject_id,
                   COALESCE(ce.elective_group, 'STANDALONE') as elective_group,
                   ce.student_percent,
                   ce.student_count,
                   ce.batch_code,
                   ce.section_configs,
                   s.full_name,
                   s.short_code,
                   s.subject_type
            FROM class_electives ce
            LEFT JOIN subjects s ON ce.subject_id = s.id
            WHERE ce.class_id = ?
            ORDER BY ce.elective_group ASC, ce.id ASC
        `, [id]);

        res.json({
            success: true,
            data: {
                ...classRows[0],
                sections,
                elective_subject_ids: electives.map(e => e.subject_id),
                elective_configs: electives.map(e => ({
                    subject_id: e.subject_id,
                    elective_group: e.elective_group || 'STANDALONE',
                    student_percent: e.student_percent !== null && e.student_percent !== undefined ? Number(e.student_percent) : '',
                    student_count: e.student_count !== null && e.student_count !== undefined ? Number(e.student_count) : '',
                    batch_code: e.batch_code || '',
                    section_configs: e.section_configs || null,
                    full_name: e.full_name || '',
                    short_code: e.short_code || '',
                    subject_type: e.subject_type || 'theory'
                }))
            }
        });
    } catch (error) {
        next(error);
    }
};

// @route   POST /api/classes
export const createClass = async (req, res, next) => {
    let connection;
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return res.status(400).json({ success: false, errors: errors.array() });
        }
        connection = await db.getConnection();

        let { department_id, session_id, program_name, semester, term_type = 'semester', sections, elective_subject_ids = [], elective_configs = [], is_active = 1, building_id } = req.body;
        if (req.departmentId) {
            department_id = req.departmentId;
        }
        const finalTermType = term_type === 'yearly' ? 'yearly' : 'semester';
        const finalSemester = (semester !== undefined && semester !== null && semester !== '') ? parseInt(semester, 10) : null;

        const bldg_id = building_id || null;

        await connection.beginTransaction();

        // Duplicate checks
        let dupQuery = 'SELECT id FROM classes WHERE department_id = ? AND session_id = ? AND program_name = ? AND term_type = ?';
        const dupParams = [department_id, session_id, program_name, finalTermType];
        if (finalSemester === null) {
            dupQuery += ' AND semester IS NULL';
        } else {
            dupQuery += ' AND semester = ?';
            dupParams.push(finalSemester);
        }
        const [existing] = await connection.query(dupQuery, dupParams);
        
        if (existing.length > 0) {
            await connection.rollback();
            return res.status(409).json({ success: false, message: 'This class already exists for the selected session.' });
        }

        // Insert Class
        const [result] = await connection.query(
            'INSERT INTO classes (department_id, session_id, program_name, semester, term_type, is_active, building_id) VALUES (?, ?, ?, ?, ?, ?, ?)',
            [department_id, session_id, program_name, finalSemester, finalTermType, is_active ? 1 : 0, bldg_id]
        );
        const classId = result.insertId;

        // Insert Sections
        const canManageBatch = req.user?.role === 'SUPER_ADMIN' && !req.departmentId;
        const todayYMD = new Date().toISOString().slice(0, 10);
        if (sections && sections.length > 0) {
            for (let idx = 0; idx < sections.length; idx++) {
                const sec = sections[idx];
                const autoBatchName = formatAutoBatchName({
                    semester: finalSemester,
                    program_name,
                    section_name: sec.section_name,
                    sectionIndex: idx,
                    totalSections: sections.length
                });
                const batchCode = canManageBatch ? (sec.batch_code ? String(sec.batch_code).trim() : null) : null;
                const batchName = (canManageBatch && sec.batch_name && String(sec.batch_name).trim())
                    ? String(sec.batch_name).trim()
                    : (autoBatchName || null);
                const batchSession = canManageBatch ? (sec.batch_session ? String(sec.batch_session).trim() : null) : null;
                const batchStartDate = canManageBatch ? parseFlexDateVal(sec.batch_start_date) : null;
                const batchEndDate = canManageBatch ? parseFlexDateVal(sec.batch_end_date) : null;
                const batchCapacity = canManageBatch ? parseOptionalInt(sec.batch_capacity) : null;
                const groupCode = canManageBatch ? (sec.group_code ? String(sec.group_code).trim() : null) : null;
                const addDate = todayYMD;
                const courseName = canManageBatch ? (sec.course_name ? String(sec.course_name).trim() : null) : null;
                const branchName = canManageBatch ? (sec.branch_name ? String(sec.branch_name).trim() : null) : null;
                await connection.query(
                    `INSERT INTO sections (
                        class_id, section_name, student_strength, home_room_id, mode,
                        batch_code, batch_name, batch_session, batch_start_date, batch_end_date,
                        batch_capacity, group_code, add_date, course_name, branch_name
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                    [
                        classId, sec.section_name, sec.student_strength || 0, sec.home_room_id || null, sec.mode || 'Offline',
                        batchCode, batchName, batchSession, batchStartDate, batchEndDate,
                        batchCapacity, groupCode, addDate, courseName, branchName
                    ]
                );
            }
        } else {
            // Create default section 'A' with auto Batch Name & today's Add Date
            const autoBatchName = formatAutoBatchName({
                semester: finalSemester,
                program_name,
                section_name: 'A',
                sectionIndex: 0,
                totalSections: 1
            });
            await connection.query(
                'INSERT INTO sections (class_id, section_name, student_strength, home_room_id, mode, batch_name, add_date) VALUES (?, ?, ?, ?, ?, ?, ?)',
                [classId, 'A', 0, null, 'Offline', autoBatchName || null, todayYMD]
            );
        }

        // Insert Electives (prefer detailed elective_configs if supplied, fallback to elective_subject_ids)
        const normalizedElectives = [];
        const seenElectiveIds = new Set();
        if (Array.isArray(elective_configs) && elective_configs.length > 0) {
            for (const cfg of elective_configs) {
                const subId = parseInt(cfg?.subject_id, 10);
                if (!subId || seenElectiveIds.has(subId)) continue;
                seenElectiveIds.add(subId);
                const pct = (cfg.student_percent !== undefined && cfg.student_percent !== null && cfg.student_percent !== '') ? Number(cfg.student_percent) : null;
                const cnt = parseOptionalInt(cfg.student_count);
                const grp = String(cfg.elective_group || 'STANDALONE').trim().toUpperCase().slice(0, 32) || 'STANDALONE';
                const bCode = cfg.batch_code ? String(cfg.batch_code).trim().slice(0, 100) : null;
                const secCfg = cfg.section_configs ? (typeof cfg.section_configs === 'string' ? cfg.section_configs : JSON.stringify(cfg.section_configs)) : null;
                normalizedElectives.push([classId, subId, grp, Number.isFinite(pct) ? pct : null, cnt, bCode, secCfg]);
            }
        } else if (Array.isArray(elective_subject_ids) && elective_subject_ids.length > 0) {
            for (const rawId of elective_subject_ids) {
                const subId = parseInt(rawId, 10);
                if (!subId || seenElectiveIds.has(subId)) continue;
                seenElectiveIds.add(subId);
                normalizedElectives.push([classId, subId, 'STANDALONE', null, null, null, null]);
            }
        }
        if (normalizedElectives.length > 0) {
            for (const rowVals of normalizedElectives) {
                await connection.query(
                    'INSERT INTO class_electives (class_id, subject_id, elective_group, student_percent, student_count, batch_code, section_configs) VALUES (?, ?, ?, ?, ?, ?, ?)',
                    rowVals
                );
            }
        }

        await connection.commit();
        res.status(201).json({ success: true, message: 'Class and sections created', id: classId });
    } catch (error) {
        if (connection) await connection.rollback().catch(() => {});
        next(error);
    } finally {
        if (connection) connection.release();
    }
};

// @route   PUT /api/classes/:id
export const updateClass = async (req, res, next) => {
    let connection;
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return res.status(400).json({ success: false, errors: errors.array() });
        }
        connection = await db.getConnection();

        const { id } = req.params;
        let { department_id, session_id, program_name, semester, term_type = 'semester', sections = [], elective_subject_ids = [], elective_configs = [], is_active = 1, building_id } = req.body;
        if (req.departmentId) {
            department_id = req.departmentId;
        }
        const finalTermType = term_type === 'yearly' ? 'yearly' : 'semester';
        const finalSemester = (semester !== undefined && semester !== null && semester !== '') ? parseInt(semester, 10) : null;

        const bldg_id = building_id || null;

        await connection.beginTransaction();

        // Verify scope
        const [clsCheck] = await connection.query('SELECT department_id FROM classes WHERE id = ?', [id]);
        if (clsCheck.length === 0) {
            await connection.rollback();
            return res.status(404).json({ success: false, message: 'Class not found' });
        }
        if (req.departmentId && clsCheck[0].department_id !== req.departmentId) {
            await connection.rollback();
            return res.status(403).json({ success: false, message: 'Forbidden' });
        }

        // Duplicate checks
        let dupQuery = 'SELECT id FROM classes WHERE department_id = ? AND session_id = ? AND program_name = ? AND term_type = ? AND id != ?';
        const dupParams = [department_id, session_id, program_name, finalTermType, id];
        if (finalSemester === null) {
            dupQuery += ' AND semester IS NULL';
        } else {
            dupQuery += ' AND semester = ?';
            dupParams.push(finalSemester);
        }
        const [existing] = await connection.query(dupQuery, dupParams);
        
        if (existing.length > 0) {
            await connection.rollback();
            return res.status(409).json({ success: false, message: 'This class already exists for the selected session.' });
        }

        // Update Class
        await connection.query(
            'UPDATE classes SET department_id = ?, session_id = ?, program_name = ?, semester = ?, term_type = ?, is_active = ?, building_id = ? WHERE id = ?',
            [department_id, session_id, program_name, finalSemester, finalTermType, is_active ? 1 : 0, bldg_id, id]
        );

        // Update Sections
        // Simple approach: delete existing sections (if not referenced) and re-insert. 
        // But if they have timetable/subject mappings, deleting will fail due to FK constraints.
        // Instead, we sync them. 
        const [existingSections] = await connection.query('SELECT id, section_name, batch_name, DATE_FORMAT(add_date, "%Y-%m-%d") as add_date FROM sections WHERE class_id = ?', [id]);
        
        const newSectionNames = sections.map(s => s.section_name);
        
        for (let ex of existingSections) {
            if (!newSectionNames.includes(ex.section_name)) {
                // Delete if removed
                try {
                    await connection.query('DELETE FROM sections WHERE id = ?', [ex.id]);
                } catch (err) {
                    await connection.rollback();
                    return res.status(409).json({ success: false, message: `Cannot remove section ${ex.section_name} as it is currently in use.` });
                }
            }
        }

        const canManageBatch = req.user?.role === 'SUPER_ADMIN' && !req.departmentId;
        const todayYMD = new Date().toISOString().slice(0, 10);
        for (let idx = 0; idx < sections.length; idx++) {
            const sec = sections[idx];
            const existingSec = existingSections.find(e => e.section_name === sec.section_name);
            const autoBatchName = formatAutoBatchName({
                semester: finalSemester,
                program_name,
                section_name: sec.section_name,
                sectionIndex: idx,
                totalSections: sections.length
            });
            const batchCode = sec.batch_code ? String(sec.batch_code).trim() : null;
            const batchName = (sec.batch_name && String(sec.batch_name).trim())
                ? String(sec.batch_name).trim()
                : ((existingSec?.batch_name && String(existingSec.batch_name).trim()) || autoBatchName || null);
            const batchSession = sec.batch_session ? String(sec.batch_session).trim() : null;
            const batchStartDate = parseFlexDateVal(sec.batch_start_date);
            const batchEndDate = parseFlexDateVal(sec.batch_end_date);
            const batchCapacity = parseOptionalInt(sec.batch_capacity);
            const groupCode = sec.group_code ? String(sec.group_code).trim() : null;
            const addDate = existingSec?.add_date || todayYMD;
            const courseName = sec.course_name ? String(sec.course_name).trim() : null;
            const branchName = sec.branch_name ? String(sec.branch_name).trim() : null;
            if (existingSec) {
                if (canManageBatch) {
                    await connection.query(
                        `UPDATE sections SET
                            student_strength = ?, home_room_id = ?, mode = ?,
                            batch_code = ?, batch_name = ?, batch_session = ?,
                            batch_start_date = ?, batch_end_date = ?, batch_capacity = ?,
                            group_code = ?, add_date = ?, course_name = ?, branch_name = ?
                         WHERE id = ?`,
                        [
                            sec.student_strength || 0, sec.home_room_id || null, sec.mode || 'Offline',
                            batchCode, batchName, batchSession,
                            batchStartDate, batchEndDate, batchCapacity,
                            groupCode, addDate, courseName, branchName, existingSec.id
                        ]
                    );
                } else {
                    await connection.query(
                        'UPDATE sections SET student_strength = ?, home_room_id = ?, mode = ?, batch_name = ?, add_date = ? WHERE id = ?',
                        [sec.student_strength || 0, sec.home_room_id || null, sec.mode || 'Offline', batchName, addDate, existingSec.id]
                    );
                }
            } else {
                await connection.query(
                    `INSERT INTO sections (
                        class_id, section_name, student_strength, home_room_id, mode,
                        batch_code, batch_name, batch_session, batch_start_date, batch_end_date,
                        batch_capacity, group_code, add_date, course_name, branch_name
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                    [
                        id, sec.section_name, sec.student_strength || 0, sec.home_room_id || null, sec.mode || 'Offline',
                        canManageBatch ? batchCode : null,
                        batchName,
                        canManageBatch ? batchSession : null,
                        canManageBatch ? batchStartDate : null,
                        canManageBatch ? batchEndDate : null,
                        canManageBatch ? batchCapacity : null,
                        canManageBatch ? groupCode : null,
                        addDate,
                        canManageBatch ? courseName : null,
                        canManageBatch ? branchName : null
                    ]
                );
            }
        }

        // Update Electives
        await connection.query('DELETE FROM class_electives WHERE class_id = ?', [id]);
        const normalizedElectives = [];
        const seenElectiveIds = new Set();
        if (Array.isArray(elective_configs) && elective_configs.length > 0) {
            for (const cfg of elective_configs) {
                const subId = parseInt(cfg?.subject_id, 10);
                if (!subId || seenElectiveIds.has(subId)) continue;
                seenElectiveIds.add(subId);
                const pct = (cfg.student_percent !== undefined && cfg.student_percent !== null && cfg.student_percent !== '') ? Number(cfg.student_percent) : null;
                const cnt = parseOptionalInt(cfg.student_count);
                const grp = String(cfg.elective_group || 'STANDALONE').trim().toUpperCase().slice(0, 32) || 'STANDALONE';
                const bCode = cfg.batch_code ? String(cfg.batch_code).trim().slice(0, 100) : null;
                const secCfg = cfg.section_configs ? (typeof cfg.section_configs === 'string' ? cfg.section_configs : JSON.stringify(cfg.section_configs)) : null;
                normalizedElectives.push([id, subId, grp, Number.isFinite(pct) ? pct : null, cnt, bCode, secCfg]);
            }
        } else if (Array.isArray(elective_subject_ids) && elective_subject_ids.length > 0) {
            for (const rawId of elective_subject_ids) {
                const subId = parseInt(rawId, 10);
                if (!subId || seenElectiveIds.has(subId)) continue;
                seenElectiveIds.add(subId);
                normalizedElectives.push([id, subId, 'STANDALONE', null, null, null, null]);
            }
        }
        if (normalizedElectives.length > 0) {
            for (const rowVals of normalizedElectives) {
                await connection.query(
                    'INSERT INTO class_electives (class_id, subject_id, elective_group, student_percent, student_count, batch_code, section_configs) VALUES (?, ?, ?, ?, ?, ?, ?)',
                    rowVals
                );
            }
        }

        await connection.commit();
        res.json({ success: true, message: 'Class and sections updated' });
    } catch (error) {
        if (connection) await connection.rollback().catch(() => {});
        next(error);
    } finally {
        if (connection) connection.release();
    }
};

// @route   DELETE /api/classes/:id
export const deleteClass = async (req, res, next) => {
    try {
        const { id } = req.params;
        
        // Verify scope
        const [clsCheck] = await db.query('SELECT department_id FROM classes WHERE id = ?', [id]);
        if (clsCheck.length === 0) return res.status(404).json({ success: false, message: 'Class not found' });
        if (req.departmentId && clsCheck[0].department_id !== req.departmentId) {
            return res.status(403).json({ success: false, message: 'Forbidden' });
        }

        const [result] = await db.query('DELETE FROM classes WHERE id = ?', [id]);
        
        if (result.affectedRows > 0) {
            res.json({ success: true, message: 'Class and its sections deleted successfully' });
        } else {
            res.status(404).json({ success: false, message: 'Class not found' });
        }
    } catch (error) {
        if (error.code === 'ER_ROW_IS_REFERENCED_2') {
            return res.status(409).json({ success: false, message: 'Cannot delete class as it is being referenced elsewhere' });
        }
        next(error);
    }
};

// @route   POST /api/classes/bulk-delete
export const bulkDeleteClasses = async (req, res, next) => {
    try {
        const { ids, department_ids } = req.body;
        
        if ((!Array.isArray(ids) || ids.length === 0) && (!Array.isArray(department_ids) || department_ids.length === 0)) {
            return res.status(400).json({ success: false, message: 'No classes or departments selected for deletion' });
        }
        
        let result;
        if (department_ids && department_ids.length > 0) {
            let deptIds = department_ids;
            if (req.departmentId) {
                if (!department_ids.includes(req.departmentId)) {
                     return res.status(403).json({ success: false, message: 'Forbidden' });
                }
                deptIds = [req.departmentId]; // Force to their own department
            }
            const placeholders = deptIds.map(() => '?').join(',');
            [result] = await db.query(`DELETE FROM classes WHERE department_id IN (${placeholders})`, deptIds);
        } else if (ids && ids.length > 0) {
            if (req.departmentId) {
                const placeholders = ids.map(() => '?').join(',');
                const [clsCheck] = await db.query(`SELECT COUNT(*) as cnt FROM classes WHERE id IN (${placeholders}) AND department_id != ?`, [...ids, req.departmentId]);
                if (clsCheck[0].cnt > 0) {
                    return res.status(403).json({ success: false, message: 'Forbidden: Some classes belong to another department' });
                }
            }
            const placeholders = ids.map(() => '?').join(',');
            [result] = await db.query(`DELETE FROM classes WHERE id IN (${placeholders})`, ids);
        }
        
        res.json({ success: true, message: `${result.affectedRows} classes deleted successfully` });
    } catch (error) {
        if (error.code === 'ER_ROW_IS_REFERENCED_2') {
             return res.status(409).json({ success: false, message: 'Some classes cannot be deleted because they are currently in use.' });
        }
        next(error);
    }
};

// @route   POST /api/classes/bulk-upload
export const bulkUploadClasses = async (req, res, next) => {
    try {
        if (!req.file) {
            return res.status(400).json({ success: false, message: 'No file uploaded' });
        }

        let results = [];
        const errors = [];
        const uploadMode = req.body.uploadMode || 'mixed'; // 'mixed', 'insert', 'update'
        
        const connection = await db.getConnection();
        
        // Fetch mappings
        const [departments] = await connection.query('SELECT id, name, short_code FROM departments WHERE is_active = 1');
        const deptMap = {};
        departments.forEach(d => {
            deptMap[d.name.toLowerCase()] = d.id;
            deptMap[d.short_code.toLowerCase()] = d.id;
        });

        const [sessions] = await connection.query('SELECT id, name FROM academic_sessions');
        const sessionMap = {};
        sessions.forEach(s => {
            sessionMap[s.name.trim().toLowerCase()] = s.id;
        });

        const [buildings] = await connection.query('SELECT id, name FROM buildings');
        const buildingMap = {};
        buildings.forEach(b => {
            buildingMap[b.name.trim().toLowerCase()] = b.id;
        });

        // Fetch existing program names to enforce consistent casing (e.g., 'B.Tech cse' -> 'BTech CSE')
        const [existingPrograms] = await connection.query('SELECT DISTINCT program_name FROM classes');
        const normalizeProg = (p) => (p || '').replace(/\./g, '').replace(/\s+/g, ' ').trim().toUpperCase();
        const programMap = {};
        existingPrograms.forEach(p => {
            programMap[normalizeProg(p.program_name)] = p.program_name;
        });

        // Parse CSV/Excel
        try {
            const workbook = xlsx.readFile(req.file.path);
            const sheetName = workbook.SheetNames[0];
            results = xlsx.utils.sheet_to_json(workbook.Sheets[sheetName], { defval: "" });
        } catch (e) {
            console.error("XLSX Parse Error:", e);
            connection.release();
            if (fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
            return res.status(400).json({ success: false, message: 'Failed to parse file. Please upload a valid CSV or Excel file.', error: e.message });
        }

        let successCount = 0;
        let skippedCount = 0;
        let updatedCount = 0;

        // Normalize helper: lowercase + collapse multiple spaces
        const normalize = (str) => (str || '').toString().trim().toLowerCase().replace(/\s+/g, ' ');

        // Rebuild sessionMap with normalized keys
        const sessionMapNorm = {};
        sessions.forEach(s => {
            sessionMapNorm[normalize(s.name)] = s.id;
        });

        for (let i = 0; i < results.length; i++) {
            const row = results[i];
            const rowIndex = i + 2;

            try {
                const rawProgramName = (row['Program Name'] || '').toString();
                // Strip dots, fix spaces, keep raw casing as fallback
                let cleanProgramName = rawProgramName.replace(/\./g, '').replace(/\s+/g, ' ').trim();
                
                // Map to existing consistent casing if a match is found
                const normProgKey = normalizeProg(cleanProgramName);
                if (programMap[normProgKey]) {
                    cleanProgramName = programMap[normProgKey];
                } else if (cleanProgramName) {
                    programMap[normProgKey] = cleanProgramName; // Save for subsequent rows in this batch
                }

                const programName = cleanProgramName;
                const dept        = (row['Department Code'] || '').toString().trim();
                const sessionName = (row['Session Name'] || '').toString().trim();
                const semesterStr = (row['Semester'] ?? row['Semester / Year'] ?? row['Year'] ?? '').toString().trim();
                const termTypeRaw = (row['Course Type'] ?? row['Term Type'] ?? row['System'] ?? '').toString().trim();
                const buildingRaw = (row['Building'] || '').toString().trim();
                const sectionRaw  = (row['Section Names'] || '').toString().trim();
                const strengthRaw = (row['Student Strengths'] || '').toString().trim();
                const modesRaw    = (row['Modes (Offline/Online)'] || row['Modes'] || '').toString().trim();
                const batchCodesRaw = (row['Batch Codes'] ?? row['Batch Code'] ?? '').toString().trim();
                const batchNamesRaw = (row['Batch Names'] ?? row['Batch Name'] ?? '').toString().trim();
                const batchCapsRaw  = (row['Batch Capacities'] ?? row['Batch Capacity'] ?? '').toString().trim();
                const groupCodesRaw = (row['Group Codes'] ?? row['Group Code'] ?? '').toString().trim();
                const erpSessRaw    = (row['ERP Sessions'] ?? row['ERP Session'] ?? row['Session'] ?? '').toString().trim();

                const sectionNames = sectionRaw
                    ? sectionRaw.split(',').map(s => s.trim()).filter(Boolean)
                    : ['A'];
                const studentStrengthsArr = strengthRaw
                    ? strengthRaw.split(',').map(s => s.trim())
                    : [];
                const modesArr = modesRaw
                    ? modesRaw.split(',').map(s => {
                        const m = s.trim().toLowerCase();
                        return (m === 'online') ? 'Online' : 'Offline';
                    })
                    : [];
                const batchCodesArr = batchCodesRaw ? batchCodesRaw.split(',').map(s => s.trim()) : [];
                const batchNamesArr = batchNamesRaw ? batchNamesRaw.split(',').map(s => s.trim()) : [];
                const batchCapsArr  = batchCapsRaw ? batchCapsRaw.split(',').map(s => parseOptionalInt(s)) : [];
                const groupCodesArr = groupCodesRaw ? groupCodesRaw.split(',').map(s => s.trim()) : [];
                const erpSessArr    = erpSessRaw ? erpSessRaw.split(',').map(s => s.trim()) : [];

                if (!programName && !dept && !sessionName && !semesterStr && !sectionRaw && !strengthRaw && !modesRaw) {
                    // Silently skip completely empty rows
                    continue;
                }

                if (!programName || !dept || !sessionName) {
                    errors.push(`Row ${rowIndex}: Missing required fields (Program Name, Department Code, Session Name)`);
                    continue;
                }

                // Parse Semester or Yearly value (supports blank Semester for manual assignment later)
                const romanMap = {
                    'I': 1, 'II': 2, 'III': 3, 'IV': 4, 'V': 5,
                    'VI': 6, 'VII': 7, 'VIII': 8, 'IX': 9, 'X': 10
                };
                const parseNumOrRoman = (token) => {
                    const clean = (token || '').trim().toUpperCase();
                    if (romanMap[clean]) return romanMap[clean];
                    const n = parseInt(clean, 10);
                    return isNaN(n) ? null : n;
                };

                let termType = /year|yr|annual/i.test(termTypeRaw) ? 'yearly' : 'semester';
                let semester = null;

                if (!semesterStr) {
                    // Blank semester cell -> allow import with semester = null so admin can set manually via Edit
                    if (!termTypeRaw) termType = 'yearly';
                } else {
                    const lowerSem = semesterStr.toLowerCase();
                    // Detect Year formats: "Year 1", "Year 2", "Yr 1", "Y1", "1st Year", "2 Year", "Year II"
                    const yearPrefixMatch = semesterStr.match(/^(?:year|yr|y)\s*[-:.]?\s*([0-9]+|[ivx]+)$/i);
                    const yearSuffixMatch = semesterStr.match(/^(\d+)(?:st|nd|rd|th)?\s*(?:year|yr)$/i);
                    const semPrefixMatch  = semesterStr.match(/^(?:semester|sem|s)\s*[-:.]?\s*([0-9]+|[ivx]+)$/i);

                    if (yearPrefixMatch) {
                        termType = 'yearly';
                        semester = parseNumOrRoman(yearPrefixMatch[1]);
                    } else if (yearSuffixMatch) {
                        termType = 'yearly';
                        semester = parseInt(yearSuffixMatch[1], 10);
                    } else if (semPrefixMatch) {
                        termType = 'semester';
                        semester = parseNumOrRoman(semPrefixMatch[1]);
                    } else if (lowerSem === 'yearly' || lowerSem === 'year' || lowerSem === 'annual') {
                        termType = 'yearly';
                        semester = null;
                    } else {
                        semester = parseNumOrRoman(semesterStr);
                    }

                    if (semester === null && !(lowerSem === 'yearly' || lowerSem === 'year' || lowerSem === 'annual')) {
                        errors.push(`Row ${rowIndex}: Invalid Semester/Year '${semesterStr}'. Use 1–10 (or I–X), 'Year 1'–'Year 6', or leave blank to set manually.`);
                        continue;
                    }
                    if (semester !== null && (semester < 1 || semester > 10)) {
                        errors.push(`Row ${rowIndex}: Semester/Year '${semesterStr}' must be between 1 and 10.`);
                        continue;
                    }
                }

                // Department lookup (by short_code or name, normalized)
                let departmentId = req.departmentId || deptMap[dept.toLowerCase()];
                if (!departmentId) {
                    errors.push(`Row ${rowIndex}: Department '${dept}' not found. Available codes: ${departments.map(d => d.short_code).join(', ')}`);
                    continue;
                }

                // Session lookup with advanced fuzzy matching
                let sessionId = null;
                const cleanSessionInput = sessionName.replace(/[\s.\-]/g, '').toLowerCase();
                
                // 1. Try exact normalized match
                sessionId = sessionMapNorm[normalize(sessionName)];
                
                // 2. Try stripped exact match (e.g. julydecember == julydecember)
                if (!sessionId) {
                    const strippedMatch = sessions.find(s => s.name.replace(/[\s.\-]/g, '').toLowerCase() === cleanSessionInput);
                    if (strippedMatch) sessionId = strippedMatch.id;
                }
                
                // 3. Try partial substring match (e.g. 'julydec' in 'julydecember')
                if (!sessionId) {
                    const partialMatch = sessions.find(s => {
                        const cleanDbSession = s.name.replace(/[\s.\-]/g, '').toLowerCase();
                        return cleanDbSession.includes(cleanSessionInput) || cleanSessionInput.includes(cleanDbSession);
                    });
                    if (partialMatch) sessionId = partialMatch.id;
                }

                if (!sessionId) {
                    const available = sessions.map(s => s.name).join(', ');
                    errors.push(`Row ${rowIndex}: Session '${sessionName}' not found. Available: ${available}`);
                    continue;
                }

                let buildingId = null;
                if (buildingRaw) {
                    const cleanBldg = buildingRaw.trim().toLowerCase();
                    buildingId = buildingMap[cleanBldg];
                    if (!buildingId) {
                        errors.push(`Row ${rowIndex}: Building '${buildingRaw}' not found.`);
                        continue;
                    }
                }

                // Duplicate check
                let dupSql = 'SELECT id FROM classes WHERE department_id = ? AND session_id = ? AND program_name = ? AND term_type = ?';
                const dupArgs = [departmentId, sessionId, programName, termType];
                if (semester === null) {
                    dupSql += ' AND semester IS NULL';
                } else {
                    dupSql += ' AND semester = ?';
                    dupArgs.push(semester);
                }
                const [existing] = await connection.query(dupSql, dupArgs);
                
                if (existing.length > 0 && uploadMode === 'insert') {
                    errors.push(`Row ${rowIndex}: Class already exists (Program: ${programName}, Dept: ${dept}, Session: ${sessionName}, ${termType === 'yearly' ? 'Year' : 'Sem'}: ${semester ?? 'Unset'}). Skipped due to Insert Only mode.`);
                    skippedCount++;
                    continue;
                }
                if (existing.length === 0 && uploadMode === 'update') {
                    errors.push(`Row ${rowIndex}: Class not found (Program: ${programName}, Dept: ${dept}, Session: ${sessionName}, ${termType === 'yearly' ? 'Year' : 'Sem'}: ${semester ?? 'Unset'}). Skipped due to Update Only mode.`);
                    skippedCount++;
                    continue;
                }

                await connection.beginTransaction();

                if (existing.length > 0) {
                    const classId = existing[0].id;
                    
                    if (buildingId) {
                        await connection.query('UPDATE classes SET building_id = ? WHERE id = ?', [buildingId, classId]);
                    }
                    
                    // Update sections when section/strength/batch fields are provided
                    if (sectionRaw || strengthRaw || batchCodesRaw || batchNamesRaw) {
                        const [existingSections] = await connection.query('SELECT id, section_name, batch_code, batch_name, DATE_FORMAT(add_date, "%Y-%m-%d") as add_date FROM sections WHERE class_id = ?', [classId]);
                        const todayYMD = new Date().toISOString().slice(0, 10);

                        for (let sIdx = 0; sIdx < sectionNames.length; sIdx++) {
                            const secName = sectionNames[sIdx];
                            const strength = studentStrengthsArr[sIdx] ? parseInt(studentStrengthsArr[sIdx]) : 0;
                            const mode = modesArr[sIdx] || 'Offline';
                            const autoBn = formatAutoBatchName({
                                semester,
                                program_name: programName,
                                section_name: secName,
                                sectionIndex: sIdx,
                                totalSections: sectionNames.length
                            });
                            const rowBc = batchCodesArr[sIdx] || null;
                            const rowBn = batchNamesArr[sIdx] || null;
                            const rowCap = batchCapsArr[sIdx] ?? null;
                            const rowGc = groupCodesArr[sIdx] || null;
                            const rowEs = erpSessArr[sIdx] || null;

                            const exSec = existingSections.find(s => s.section_name === secName);
                            if (exSec) {
                                const nextBn = rowBn || exSec.batch_name || autoBn || null;
                                const nextBc = rowBc || exSec.batch_code || null;
                                const nextAd = exSec.add_date || todayYMD;
                                await connection.query(
                                    `UPDATE sections SET
                                        student_strength = ?, mode = ?, batch_code = ?, batch_name = ?,
                                        batch_capacity = COALESCE(?, batch_capacity),
                                        group_code = COALESCE(?, group_code),
                                        batch_session = COALESCE(?, batch_session),
                                        add_date = ?
                                     WHERE id = ?`,
                                    [isNaN(strength) ? 0 : strength, mode, nextBc, nextBn, rowCap, rowGc, rowEs, nextAd, exSec.id]
                                );
                            } else {
                                await connection.query(
                                    `INSERT INTO sections (
                                        class_id, section_name, student_strength, home_room_id, mode,
                                        batch_code, batch_name, batch_capacity, group_code, batch_session, add_date
                                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                                    [classId, secName, isNaN(strength) ? 0 : strength, null, mode, rowBc, rowBn || autoBn || null, rowCap, rowGc, rowEs, todayYMD]
                                );
                            }
                        }
                    }
                    await connection.commit();
                    updatedCount++;
                } else {
                    const [result] = await connection.query(
                        'INSERT INTO classes (department_id, session_id, program_name, semester, term_type, building_id) VALUES (?, ?, ?, ?, ?, ?)',
                        [departmentId, sessionId, programName, semester, termType, buildingId]
                    );
                    const classId = result.insertId;
                    const todayYMD = new Date().toISOString().slice(0, 10);

                    for (let sIdx = 0; sIdx < sectionNames.length; sIdx++) {
                        const secName = sectionNames[sIdx];
                        const strength = studentStrengthsArr[sIdx] ? parseInt(studentStrengthsArr[sIdx]) : 0;
                        const mode = modesArr[sIdx] || 'Offline';
                        const autoBn = formatAutoBatchName({
                            semester,
                            program_name: programName,
                            section_name: secName,
                            sectionIndex: sIdx,
                            totalSections: sectionNames.length
                        });
                        const rowBc = batchCodesArr[sIdx] || null;
                        const rowBn = batchNamesArr[sIdx] || autoBn || null;
                        const rowCap = batchCapsArr[sIdx] ?? null;
                        const rowGc = groupCodesArr[sIdx] || null;
                        const rowEs = erpSessArr[sIdx] || null;
                        await connection.query(
                            `INSERT INTO sections (
                                class_id, section_name, student_strength, home_room_id, mode,
                                batch_code, batch_name, batch_capacity, group_code, batch_session, add_date
                            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                            [classId, secName, isNaN(strength) ? 0 : strength, null, mode, rowBc, rowBn, rowCap, rowGc, rowEs, todayYMD]
                        );
                    }
                    await connection.commit();
                    successCount++;
                }
            } catch (err) {
                try { await connection.rollback(); } catch (_) {}
                const dbMsg = err?.sqlMessage || err?.message || 'Unknown error';
                errors.push(`Row ${rowIndex}: ${dbMsg}`);
            }
        }


        connection.release();
        archiveUploadedFile(req, 'classes');

        res.json({
            success: true,
            summary: { total: results.length, inserted: successCount, updated: updatedCount, skipped: skippedCount, errors: errors.length },
            message: `Bulk upload complete. Added ${successCount}, Updated ${updatedCount}.`,
            errors: errors.length > 0 ? errors : null
        });

    } catch (error) {
        // If error, archive it with 'error_classes' just in case? No, on error we might just fallback cleanup
        archiveUploadedFile(req, 'classes_error');
        next(error);
    }
};

// @route   POST /api/classes/bulk-batch-upload (Super Admin only)
// Updates batch_code and batch_name per semester/section from uploaded Excel/CSV
export const bulkBatchUploadClasses = async (req, res, next) => {
    let connection;
    try {
        if (req.user?.role !== 'SUPER_ADMIN' || req.departmentId) {
            if (req.file && fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
            return res.status(403).json({ success: false, message: 'Forbidden: Only Super Admin can bulk update batch codes and names.' });
        }
        if (!req.file) {
            return res.status(400).json({ success: false, message: 'No file uploaded' });
        }

        let results = [];
        try {
            const workbook = xlsx.readFile(req.file.path);
            const sheetName = workbook.SheetNames[0];
            results = xlsx.utils.sheet_to_json(workbook.Sheets[sheetName], { defval: '' });
        } catch (e) {
            if (fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
            return res.status(400).json({ success: false, message: 'Failed to parse file. Please upload a valid CSV or Excel file.', error: e.message });
        }

        connection = await db.getConnection();
        const [departments] = await connection.query('SELECT id, name, short_code FROM departments WHERE is_active = 1');
        const [sessions] = await connection.query('SELECT id, name, is_active FROM academic_sessions ORDER BY start_date DESC');

        const normalize = (str) => (str || '').toString().trim().toLowerCase().replace(/\s+/g, ' ');
        const normalizeCompact = (str) => (str || '').toString().toLowerCase().replace(/[^a-z0-9]/g, '');

        const deptMap = {};
        departments.forEach(d => {
            if (d.short_code) {
                deptMap[d.short_code.trim().toLowerCase()] = d.id;
                deptMap[normalizeCompact(d.short_code)] = d.id;
            }
            if (d.name) {
                deptMap[d.name.trim().toLowerCase()] = d.id;
                deptMap[normalizeCompact(d.name)] = d.id;
            }
        });

        const defaultSessionId = req.body.session_id
            ? parseInt(req.body.session_id, 10)
            : (sessions.find(s => s.is_active)?.id || sessions[0]?.id || null);

        const resolveSessionId = (rawSession) => {
            if (!rawSession) return defaultSessionId;
            const norm = normalize(rawSession);
            const exact = sessions.find(s => normalize(s.name) === norm);
            if (exact) return exact.id;
            const stripped = rawSession.replace(/[\s.\-]/g, '').toLowerCase();
            const strippedMatch = sessions.find(s => s.name.replace(/[\s.\-]/g, '').toLowerCase() === stripped);
            if (strippedMatch) return strippedMatch.id;
            const partial = sessions.find(s => {
                const dbStr = s.name.replace(/[\s.\-]/g, '').toLowerCase();
                return dbStr.includes(stripped) || stripped.includes(dbStr);
            });
            return partial ? partial.id : null;
        };

        const getField = (row, aliases) => {
            const keys = Object.keys(row);
            for (const alias of aliases) {
                const foundKey = keys.find(k => normalize(k) === normalize(alias));
                if (foundKey !== undefined) {
                    const val = row[foundKey];
                    if (val !== undefined && val !== null && String(val).trim() !== '') {
                        return val;
                    }
                }
            }
            return '';
        };
        const getStrField = (row, aliases) => {
            const val = getField(row, aliases);
            return val === '' ? '' : String(val).trim();
        };

        const romanMap = { I: 1, II: 2, III: 3, IV: 4, V: 5, VI: 6, VII: 7, VIII: 8, IX: 9, X: 10 };
        const parseSemAndTerm = (semStr) => {
            if (!semStr) return { semester: null, termType: null };
            const clean = semStr.trim();
            const yearPrefix = clean.match(/^(?:year|yr|y)\s*[-:.]?\s*([0-9]+|[ivx]+)$/i);
            const yearSuffix = clean.match(/^(\d+)(?:st|nd|rd|th)?\s*(?:year|yr)$/i);
            const semPrefix = clean.match(/^(?:semester|sem|s)\s*[-:.]?\s*([0-9]+|[ivx]+)$/i);
            const parseTok = (tok) => {
                const u = tok.trim().toUpperCase();
                if (romanMap[u]) return romanMap[u];
                const n = parseInt(u, 10);
                return Number.isNaN(n) ? null : n;
            };
            if (yearPrefix) return { semester: parseTok(yearPrefix[1]), termType: 'yearly' };
            if (yearSuffix) return { semester: parseInt(yearSuffix[1], 10), termType: 'yearly' };
            if (semPrefix) return { semester: parseTok(semPrefix[1]), termType: 'semester' };
            return { semester: parseTok(clean), termType: null };
        };

        // Preload classes + sections for fast lookup
        const [allClasses] = await connection.query(`
            SELECT c.id, c.department_id, c.session_id, c.program_name, c.semester, c.term_type, c.is_active
            FROM classes c
        `);
        const [allSections] = await connection.query(`
            SELECT id, class_id, section_name, batch_code, batch_name, batch_session,
                   DATE_FORMAT(batch_start_date, '%Y-%m-%d') as batch_start_date,
                   DATE_FORMAT(batch_end_date, '%Y-%m-%d') as batch_end_date,
                   batch_capacity, group_code,
                   DATE_FORMAT(add_date, '%Y-%m-%d') as add_date,
                   course_name, branch_name
            FROM sections
            ORDER BY id ASC
        `);

        const buildProgramCandidates = (className, courseName, branchName, batchName) => {
            const candidates = [];
            const pushCand = (str) => {
                if (!str) return;
                const c = normalizeCompact(str);
                if (c && !candidates.includes(c)) candidates.push(c);
                // Expand common branch/degree aliases (e.g. CCS <-> CYB, Diploma <-> DIP, Hons <-> H)
                const aliasPairs = [
                    ['ccs', 'cyb'],
                    ['diploma', 'dip'],
                    ['bachelorofcomputerapplications', 'bca'],
                    ['masterofcomputerapplications', 'mca'],
                    ['hons', 'h']
                ];
                for (const [from, to] of aliasPairs) {
                    if (c.includes(from)) {
                        const alt = c.replace(new RegExp(from, 'g'), to);
                        if (!candidates.includes(alt)) candidates.push(alt);
                    }
                    if (c.includes(to) && to.length >= 3) {
                        const alt = c.replace(new RegExp(to, 'g'), from);
                        if (!candidates.includes(alt)) candidates.push(alt);
                    }
                }
            };

            if (className) pushCand(className);
            if (courseName || branchName) {
                pushCand(`${courseName} ${branchName}`);
                if (branchName) pushCand(branchName);
            }
            if (batchName) {
                // Fallback from Batch Name e.g. "6B.Tech.(CSE)-1" -> strip leading sem and trailing -1/-2
                const stripped = batchName
                    .replace(/^\s*\d+\s*/i, '')
                    .replace(/[-–]\s*[A-Za-z0-9]+\s*$/i, '')
                    .trim();
                pushCand(stripped);
            }
            return candidates;
        };

        const sectionsByClass = new Map();
        allSections.forEach(s => {
            if (!sectionsByClass.has(s.class_id)) sectionsByClass.set(s.class_id, []);
            sectionsByClass.get(s.class_id).push(s);
        });

        const errors = [];
        let updatedCount = 0;
        let skippedCount = 0;
        const usedSectionIdsByClass = new Map();

        for (let i = 0; i < results.length; i++) {
            const row = results[i];
            const rowIndex = i + 2;

            const className = getStrField(row, ['Class Name', 'Program Name', 'Program', 'Class']);
            const semRaw = getStrField(row, ['Semester', 'Semester / Year', 'Year', 'Sem']);
            const deptRaw = getStrField(row, ['Department Shortname', 'Department Code', 'Dept Shortname', 'Department', 'Dept']);
            const batchSession = getStrField(row, ['Session', 'Batch Session', 'ERP Session']);
            const batchStartRaw = getField(row, ['Batch Start Date', 'Start Date']);
            const batchEndRaw = getField(row, ['Batch End Date', 'End Date']);
            const batchCode = getStrField(row, ['Batch Code', 'BatchCode', 'Batch_Code']);
            const batchCapRaw = getField(row, ['Batch Capacity', 'Capacity']);
            const groupCode = getStrField(row, ['Group Code', 'GroupCode', 'Group_Code']);
            const addDateRaw = getField(row, ['Add Date', 'Added Date']);
            const courseName = getStrField(row, ['Course Name', 'Course']);
            const branchName = getStrField(row, ['Branch Name', 'Branch']);
            const batchName = getStrField(row, ['Batch Name', 'BatchName', 'Batch_Name']);
            const sectionHint = getStrField(row, ['Section', 'Section Name']);
            const sessionRaw = getStrField(row, ['Academic Session', 'Session Name']);
            const classStatusRaw = getStrField(row, ['Class (Active/Inactive)', 'Class (Active/Inavtive)', 'Class Status', 'Status']);

            const hasAnyBatchData = Boolean(
                batchCode || batchName || batchSession || batchStartRaw !== '' || batchEndRaw !== '' ||
                batchCapRaw !== '' || groupCode || addDateRaw !== '' || courseName || branchName
            );

            if (!className && !semRaw && !deptRaw && !hasAnyBatchData) {
                continue;
            }

            if (!className && !courseName && !branchName && !batchName) {
                errors.push(`Row ${rowIndex}: Missing Class Name or Course Name / Branch Name.`);
                continue;
            }
            if (!hasAnyBatchData) {
                // Skip pre-filled template rows with no ERP/batch fields entered yet
                skippedCount++;
                continue;
            }

            let departmentId = null;
            if (deptRaw) {
                departmentId = deptMap[deptRaw.toLowerCase()] || deptMap[normalizeCompact(deptRaw)];
                if (!departmentId) {
                    errors.push(`Row ${rowIndex}: Department '${deptRaw}' not found.`);
                    continue;
                }
            }

            const sessionId = resolveSessionId(sessionRaw);
            if (!sessionId) {
                errors.push(`Row ${rowIndex}: Academic Session '${sessionRaw || 'Active'}' not found.`);
                continue;
            }

            const { semester, termType } = parseSemAndTerm(semRaw);
            if (semRaw && semester === null) {
                errors.push(`Row ${rowIndex}: Invalid Semester/Year '${semRaw}'.`);
                continue;
            }

            const candidates = buildProgramCandidates(className, courseName, branchName, batchName);
            const matchedClasses = allClasses.filter(c => {
                if (departmentId && c.department_id !== departmentId) return false;
                if (c.session_id !== sessionId) return false;
                if (semester !== null && c.semester !== semester) return false;
                if (termType && c.term_type !== termType) return false;
                return candidates.includes(normalizeCompact(c.program_name));
            });

            if (matchedClasses.length === 0) {
                const label = className || `${courseName} ${branchName}`.trim() || batchName;
                errors.push(`Row ${rowIndex}: Class '${label}' (Sem/Yr: ${semRaw || 'Any'}${deptRaw ? `, Dept: ${deptRaw}` : ''}) not found in target session.`);
                skippedCount++;
                continue;
            }

            // Pick class (prefer earliest matching candidate priority, then semester-wise)
            matchedClasses.sort((a, b) => {
                const idxA = candidates.indexOf(normalizeCompact(a.program_name));
                const idxB = candidates.indexOf(normalizeCompact(b.program_name));
                if (idxA !== idxB) return idxA - idxB;
                if (!termType && a.term_type !== b.term_type) {
                    return a.term_type === 'semester' ? -1 : 1;
                }
                return a.id - b.id;
            });
            const targetClass = matchedClasses[0];
            const classSecs = sectionsByClass.get(targetClass.id) || [];
            if (classSecs.length === 0) {
                errors.push(`Row ${rowIndex}: Class '${targetClass.program_name}' has no sections.`);
                skippedCount++;
                continue;
            }

            if (!usedSectionIdsByClass.has(targetClass.id)) {
                usedSectionIdsByClass.set(targetClass.id, new Set());
            }
            const usedSet = usedSectionIdsByClass.get(targetClass.id);

            let targetSec = null;

            // 1. Explicit Section column match
            if (sectionHint) {
                targetSec = classSecs.find(s => normalize(s.section_name) === normalize(sectionHint));
            }

            // 2. Existing batch_name match (when re-uploading updates)
            if (!targetSec && batchName) {
                targetSec = classSecs.find(s => s.batch_name && normalize(s.batch_name) === normalize(batchName));
            }

            // 3. Single section class
            if (!targetSec && classSecs.length === 1) {
                targetSec = classSecs[0];
            }

            // 4. Parse trailing batch/section token from Batch Name (e.g. "6B.Tech.(CSE)-1", "6 B tech CSE - 2", "... (B1)")
            if (!targetSec && batchName) {
                const parenMatch = batchName.match(/\(([^)]+)\)\s*$/);
                const dashMatch = batchName.match(/[-–]\s*([A-Za-z0-9]+)\s*$/);
                const trailingMatch = batchName.match(/\s+([0-9]+|[A-Za-z][0-9]*)\s*$/);
                const token = (parenMatch?.[1] || dashMatch?.[1] || trailingMatch?.[1] || '').trim();
                if (token) {
                    const tokLower = token.toLowerCase();
                    targetSec = classSecs.find(s =>
                        !usedSet.has(s.id) && (
                            s.section_name.toLowerCase() === tokLower ||
                            s.section_name.toLowerCase() === `b${tokLower}`
                        )
                    );
                    if (!targetSec && /^\d+$/.test(token)) {
                        const idx = parseInt(token, 10) - 1;
                        if (idx >= 0 && idx < classSecs.length && !usedSet.has(classSecs[idx].id)) {
                            targetSec = classSecs[idx];
                        }
                    }
                }
            }

            // 5. Fallback: next unassigned section in order
            if (!targetSec) {
                targetSec = classSecs.find(s => !usedSet.has(s.id)) || classSecs[0];
            }

            usedSet.add(targetSec.id);

            const nextCode = batchCode || targetSec.batch_code || null;
            const nextName = batchName || targetSec.batch_name || null;
            const nextSession = batchSession || targetSec.batch_session || null;
            const nextStart = batchStartRaw !== '' ? (parseFlexDateVal(batchStartRaw) ?? targetSec.batch_start_date) : targetSec.batch_start_date;
            const nextEnd = batchEndRaw !== '' ? (parseFlexDateVal(batchEndRaw) ?? targetSec.batch_end_date) : targetSec.batch_end_date;
            const nextCap = batchCapRaw !== '' ? (parseOptionalInt(batchCapRaw) ?? targetSec.batch_capacity) : targetSec.batch_capacity;
            const nextGroup = groupCode || targetSec.group_code || null;
            const nextAdd = addDateRaw !== '' ? (parseFlexDateVal(addDateRaw) ?? targetSec.add_date) : targetSec.add_date;
            const nextCourse = courseName || targetSec.course_name || null;
            const nextBranch = branchName || targetSec.branch_name || null;

            await connection.query(
                `UPDATE sections SET
                    batch_code = ?, batch_name = ?, batch_session = ?,
                    batch_start_date = ?, batch_end_date = ?, batch_capacity = ?,
                    group_code = ?, add_date = ?, course_name = ?, branch_name = ?
                 WHERE id = ?`,
                [
                    nextCode, nextName, nextSession,
                    nextStart, nextEnd, nextCap,
                    nextGroup, nextAdd, nextCourse, nextBranch,
                    targetSec.id
                ]
            );
            targetSec.batch_code = nextCode;
            targetSec.batch_name = nextName;
            targetSec.batch_session = nextSession;
            targetSec.batch_start_date = nextStart;
            targetSec.batch_end_date = nextEnd;
            targetSec.batch_capacity = nextCap;
            targetSec.group_code = nextGroup;
            targetSec.add_date = nextAdd;
            targetSec.course_name = nextCourse;
            targetSec.branch_name = nextBranch;

            if (classStatusRaw) {
                const stLower = classStatusRaw.toLowerCase();
                let nextActive = null;
                if (stLower === 'active' || stLower === '1') nextActive = 1;
                else if (stLower === 'inactive' || stLower === 'deactive' || stLower === '0') nextActive = 0;
                if (nextActive !== null && Number(targetClass.is_active) !== nextActive) {
                    await connection.query('UPDATE classes SET is_active = ? WHERE id = ?', [nextActive, targetClass.id]);
                    targetClass.is_active = nextActive;
                }
            }
            updatedCount++;
        }

        archiveUploadedFile(req, 'class_batches');
        res.json({
            success: true,
            summary: { total: results.length, updated: updatedCount, skipped: skippedCount, errors: errors.length },
            message: `Batch details updated for ${updatedCount} section(s).`,
            errors: errors.length > 0 ? errors : null
        });
    } catch (error) {
        archiveUploadedFile(req, 'class_batches_error');
        next(error);
    } finally {
        if (connection) connection.release();
    }
};

// @route   GET /api/classes/sections-suggestions
// Fetch sections with their strength, and all rooms for a department to facilitate smart room allocation
export const getAllSectionsWithRooms = async (req, res, next) => {
    try {
        let { department_id, session_id, building_id } = req.query;
        if (req.departmentId) department_id = req.departmentId;

        if (!session_id) {
            return res.status(400).json({ success: false, message: 'Session ID is required.' });
        }
        
        let secWhere = 'c.session_id = ? AND c.is_active = 1';
        const secParams = [session_id];
        
        let roomWhere = 'r.is_active = 1';
        const roomParams = [];
        
        let subWhere = 's.is_active = 1 AND s.subject_type IN ("lab", "both")';
        const subParams = [];

        if (department_id && department_id !== 'all') {
            secWhere += ' AND c.department_id = ?';
            secParams.push(department_id);
            
            subWhere += ' AND s.department_id = ?';
            subParams.push(department_id);
        }

        if (building_id && building_id !== 'all') {
            secWhere += ' AND COALESCE(c.building_id, d.building_id) = ?';
            secParams.push(building_id);
            
            // Strictly scope rooms to the selected building
            roomWhere += ' AND r.building_id = ?';
            roomParams.push(building_id);
        }

        if (department_id && department_id !== 'all') {
            // Restrict rooms to this department's own/multi-dept rooms, plus shared rooms (in selected building or dept's buildings)
            if (building_id && building_id !== 'all') {
                roomWhere += ' AND (r.department_id = ? OR EXISTS (SELECT 1 FROM room_departments rd WHERE rd.room_id = r.id AND rd.department_id = ?) OR ((r.department_id IS NULL OR r.department_id = 0 OR r.department_id = "") AND NOT EXISTS (SELECT 1 FROM room_departments rd WHERE rd.room_id = r.id)))';
                roomParams.push(department_id, department_id);
            } else {
                const [deptRows] = await db.query('SELECT building_id FROM departments WHERE id = ?', [department_id]);
                const [bldgRows] = await db.query(
                    'SELECT DISTINCT r.building_id FROM rooms r LEFT JOIN room_departments rd ON r.id = rd.room_id WHERE r.department_id = ? OR rd.department_id = ?',
                    [department_id, department_id]
                );
                const [overrideRows] = await db.query(
                    'SELECT DISTINCT building_id FROM classes WHERE department_id = ? AND session_id = ? AND is_active = 1 AND building_id IS NOT NULL',
                    [department_id, session_id]
                );
                const bldgIds = [...new Set([
                    ...deptRows.map(r => r.building_id),
                    ...bldgRows.map(r => r.building_id),
                    ...overrideRows.map(r => r.building_id)
                ].filter(Boolean))];

                if (bldgIds.length > 0) {
                    const placeholders = bldgIds.map(() => '?').join(',');
                    roomWhere += ` AND (r.department_id = ? OR EXISTS (SELECT 1 FROM room_departments rd WHERE rd.room_id = r.id AND rd.department_id = ?) OR ((r.department_id IS NULL OR r.department_id = 0 OR r.department_id = "") AND NOT EXISTS (SELECT 1 FROM room_departments rd WHERE rd.room_id = r.id) AND r.building_id IN (${placeholders})))`;
                    roomParams.push(department_id, department_id, ...bldgIds);
                } else {
                    roomWhere += ' AND (r.department_id = ? OR EXISTS (SELECT 1 FROM room_departments rd WHERE rd.room_id = r.id AND rd.department_id = ?) OR ((r.department_id IS NULL OR r.department_id = 0 OR r.department_id = "") AND NOT EXISTS (SELECT 1 FROM room_departments rd WHERE rd.room_id = r.id)))';
                    roomParams.push(department_id, department_id);
                }
            }
        }

        // Fetch sections (treat inactive assigned home rooms as unassigned so deactivated rooms in /admin/rooms are released)
        const [sections] = await db.query(`
            SELECT sec.id, sec.class_id, sec.section_name, sec.student_strength,
                   CASE WHEN hr.is_active = 1 THEN sec.home_room_id ELSE NULL END as home_room_id,
                   sec.mode, sec.merge_group_id,
                   c.program_name, c.semester, c.department_id, c.building_id,
                   CASE WHEN hr.is_active = 1 THEN hr.room_number ELSE NULL END as home_room_number,
                   CASE WHEN hr.is_active = 1 THEN hr.floor ELSE NULL END as home_room_floor,
                   d.short_code as dept_short_code,
                   d.building_id as dept_building_id,
                   COALESCE(c.building_id, d.building_id) as class_building_id
            FROM sections sec
            JOIN classes c ON sec.class_id = c.id
            LEFT JOIN rooms hr ON sec.home_room_id = hr.id
            LEFT JOIN departments d ON c.department_id = d.id
            WHERE ${secWhere}
            ORDER BY c.department_id ASC, c.semester ASC, c.program_name ASC, sec.section_name ASC
        `, secParams);

        // Fetch rooms (Theory allocator pool: active non-office rooms; allocation counts scoped to active classes in this session)
        const [rooms] = await db.query(`
            SELECT r.id, r.room_number, r.floor, r.capacity, r.room_type, r.lab_type, r.is_office, r.is_active, r.department_id, d.name as department_name, d.short_code as department_short_code, b.name as building_name, r.building_id, r.is_smart_room,
                   (SELECT COUNT(DISTINCT IFNULL(sec.merge_group_id, sec.id)) FROM sections sec JOIN classes c ON sec.class_id = c.id WHERE sec.home_room_id = r.id AND c.is_active = 1 AND c.session_id = ?) as theory_allocation_count,
                   (SELECT COUNT(DISTINCT CONCAT(IFNULL(sec.merge_group_id, sec.id), '_', ss.subject_id)) FROM section_subjects ss JOIN sections sec ON ss.section_id = sec.id JOIN classes c ON sec.class_id = c.id WHERE ss.room_id = r.id AND c.is_active = 1 AND c.session_id = ?) as lab_allocation_count,
                   (SELECT GROUP_CONCAT(DISTINCT CONCAT(c.semester, ' ', c.program_name, IF(sec.section_name != '', CONCAT(' ', sec.section_name), '')) SEPARATOR ', ') FROM sections sec JOIN classes c ON sec.class_id = c.id WHERE sec.home_room_id = r.id AND c.is_active = 1 AND c.session_id = ?) as theory_allocated_classes
            FROM rooms r
            LEFT JOIN buildings b ON r.building_id = b.id
            LEFT JOIN departments d ON r.department_id = d.id
            WHERE ${roomWhere} AND r.room_type != 'office' AND r.room_type != 'lab' AND IFNULL(r.is_office, 0) = 0
            ORDER BY r.capacity ASC
        `, [session_id, session_id, session_id, ...roomParams]);

        // Fetch other departments' active theory rooms as a last-resort fallback pool (kept separate so Total/Pending Dept Rooms stats stay exact)
        let fallbackTheoryRooms = [];
        if (department_id && department_id !== 'all') {
            const existingIds = new Set(rooms.map(r => r.id));
            let fbWhere = 'r.is_active = 1 AND r.room_type != "office" AND r.room_type != "lab" AND IFNULL(r.is_office, 0) = 0';
            const fbParams = [session_id, session_id, session_id];
            if (building_id && building_id !== 'all') {
                fbWhere += ' AND r.building_id = ?';
                fbParams.push(building_id);
            }
            const [fbRows] = await db.query(`
                SELECT r.id, r.room_number, r.floor, r.capacity, r.room_type, r.lab_type, r.is_office, r.is_active, r.department_id, d.name as department_name, d.short_code as department_short_code, b.name as building_name, r.building_id, r.is_smart_room,
                       (SELECT COUNT(DISTINCT IFNULL(sec.merge_group_id, sec.id)) FROM sections sec JOIN classes c ON sec.class_id = c.id WHERE sec.home_room_id = r.id AND c.is_active = 1 AND c.session_id = ?) as theory_allocation_count,
                       0 as lab_allocation_count,
                       (SELECT GROUP_CONCAT(DISTINCT CONCAT(c.semester, ' ', c.program_name, IF(sec.section_name != '', CONCAT(' ', sec.section_name), '')) SEPARATOR ', ') FROM sections sec JOIN classes c ON sec.class_id = c.id WHERE sec.home_room_id = r.id AND c.is_active = 1 AND c.session_id = ?) as theory_allocated_classes
                FROM rooms r
                LEFT JOIN buildings b ON r.building_id = b.id
                LEFT JOIN departments d ON r.department_id = d.id
                WHERE ${fbWhere}
                ORDER BY r.capacity ASC
            `, fbParams);
            fallbackTheoryRooms = fbRows.filter(r => !existingIds.has(r.id));
        }

        // Fetch all active campus lab rooms across buildings & departments so cross-building shared & subject-matched labs are always available
        const [labRooms] = await db.query(`
            SELECT r.id, r.room_number, r.floor, r.capacity, r.room_type, r.lab_type, r.is_office, r.is_active, r.department_id, d.name as department_name, d.short_code as department_short_code, b.name as building_name, r.building_id, r.is_smart_room,
                   0 as theory_allocation_count,
                   (SELECT COUNT(DISTINCT CONCAT(IFNULL(sec.merge_group_id, sec.id), '_', ss.subject_id)) FROM section_subjects ss JOIN sections sec ON ss.section_id = sec.id JOIN classes c ON sec.class_id = c.id WHERE ss.room_id = r.id AND c.is_active = 1 AND c.session_id = ?) as lab_allocation_count
            FROM rooms r
            LEFT JOIN buildings b ON r.building_id = b.id
            LEFT JOIN departments d ON r.department_id = d.id
            WHERE r.is_active = 1 AND r.room_type = 'lab'
            ORDER BY r.capacity ASC
        `, [session_id]);

        // Fetch all active campus shared classrooms & laboratories across all buildings:
        // includes both general shared (no specific dept) and multi-department rooms/labs (2+ assigned departments)
        const [allSharedRooms] = await db.query(`
            SELECT r.id, r.room_number, r.floor, r.capacity, r.room_type, r.lab_type, r.is_office, r.is_active,
                   r.department_id, d.name as department_name, d.short_code as department_short_code,
                   b.name as building_name, r.building_id, r.is_smart_room,
                   (SELECT COUNT(DISTINCT IFNULL(sec.merge_group_id, sec.id)) FROM sections sec JOIN classes c ON sec.class_id = c.id WHERE sec.home_room_id = r.id AND c.is_active = 1 AND c.session_id = ?) as theory_allocation_count,
                   (SELECT COUNT(DISTINCT CONCAT(IFNULL(sec.merge_group_id, sec.id), '_', ss.subject_id)) FROM section_subjects ss JOIN sections sec ON ss.section_id = sec.id JOIN classes c ON sec.class_id = c.id WHERE ss.room_id = r.id AND c.is_active = 1 AND c.session_id = ?) as lab_allocation_count,
                   (SELECT GROUP_CONCAT(DISTINCT CONCAT(c.semester, ' ', c.program_name, IF(sec.section_name != '', CONCAT(' ', sec.section_name), '')) SEPARATOR ', ') FROM sections sec JOIN classes c ON sec.class_id = c.id WHERE sec.home_room_id = r.id AND c.is_active = 1 AND c.session_id = ?) as theory_allocated_classes,
                   (SELECT GROUP_CONCAT(DISTINCT CONCAT(c.semester, ' ', c.program_name, IF(sec.section_name != '', CONCAT(' ', sec.section_name), ''), ' (', sub.short_code, ')') SEPARATOR ', ') FROM section_subjects ss JOIN sections sec ON ss.section_id = sec.id JOIN classes c ON sec.class_id = c.id JOIN subjects sub ON ss.subject_id = sub.id WHERE ss.room_id = r.id AND c.is_active = 1 AND c.session_id = ?) as lab_allocated_classes
            FROM rooms r
            LEFT JOIN buildings b ON r.building_id = b.id
            LEFT JOIN departments d ON r.department_id = d.id
            WHERE r.is_active = 1
              AND r.room_type != 'office'
              AND IFNULL(r.is_office, 0) = 0
              AND (
                  ((r.department_id IS NULL OR r.department_id = 0 OR r.department_id = '') AND NOT EXISTS (SELECT 1 FROM room_departments rd WHERE rd.room_id = r.id))
                  OR (SELECT COUNT(DISTINCT rd.department_id) FROM room_departments rd WHERE rd.room_id = r.id) > 1
              )
            ORDER BY b.name ASC, r.room_number ASC
        `, [session_id, session_id, session_id, session_id]);

        // Attach multi-department assignments (department_ids + joined labels)
        const [allCampusRooms] = await db.query(`
            SELECT r.id, r.room_number, r.floor, r.capacity, r.room_type, r.lab_type, r.is_office, r.is_active,
                   r.department_id, d.name as department_name, d.short_code as department_short_code,
                   b.name as building_name, r.building_id, r.is_smart_room
            FROM rooms r
            LEFT JOIN buildings b ON r.building_id = b.id
            LEFT JOIN departments d ON r.department_id = d.id
            WHERE r.is_active = 1 AND r.room_type != 'office' AND (IFNULL(r.is_office, 0) = 0 OR r.room_type = 'lab')
            ORDER BY b.name ASC, r.room_number ASC
        `);
        const allRoomIds = [...new Set([
            ...rooms.map(r => r.id),
            ...fallbackTheoryRooms.map(r => r.id),
            ...labRooms.map(r => r.id),
            ...allSharedRooms.map(r => r.id),
            ...allCampusRooms.map(r => r.id)
        ])];
        if (allRoomIds.length > 0) {
            const [rdRows] = await db.query(`
                SELECT rd.room_id, rd.department_id, d.name, d.short_code
                FROM room_departments rd
                JOIN departments d ON rd.department_id = d.id
                WHERE rd.room_id IN (${allRoomIds.map(() => '?').join(',')})
                ORDER BY d.short_code ASC, d.name ASC
            `, allRoomIds);
            const enrich = (r) => {
                let assigned = rdRows.filter(x => x.room_id === r.id);
                if (assigned.length === 0 && r.department_id) {
                    assigned = [{ department_id: r.department_id, name: r.department_name, short_code: r.department_short_code }];
                }
                if (r.department_id) {
                    assigned.sort((a, b) => (a.department_id === r.department_id ? -1 : b.department_id === r.department_id ? 1 : 0));
                }
                r.department_ids = assigned.map(d => d.department_id);
                if (assigned.length > 0) {
                    r.department_short_code = assigned.map(d => d.short_code || d.name).join(' + ');
                    r.department_name = assigned.map(d => d.name).join(' + ');
                }
            };
            rooms.forEach(enrich);
            fallbackTheoryRooms.forEach(enrich);
            labRooms.forEach(enrich);
            allSharedRooms.forEach(enrich);
            allCampusRooms.forEach(enrich);
        }

        // Fetch lab subjects (include p_credit so Smart Room Allocator balances by weekly lab sessions; prefer non-null saved_room_id first)
        // Strictly join ONLY allocation_type = 'lab' rows so 'theory' allocations never leak into lab saved_room_id.
        // Exclude unselected electives so room allocations are not saved for electives not chosen by any active class
        const [labSubjects] = await db.query(`
            SELECT s.id, s.full_name, s.short_code, s.program_name, s.semester, s.department_id, s.p_credit, ss.section_id, ss.room_id as saved_room_id
            FROM subjects s
            LEFT JOIN section_subjects ss ON s.id = ss.subject_id AND (ss.allocation_type = 'lab' OR ss.allocation_type IS NULL)
            WHERE ${subWhere}
              AND (s.is_elective = 0 OR EXISTS (
                  SELECT 1 FROM class_electives ce
                  JOIN classes c ON ce.class_id = c.id
                  WHERE c.session_id = ? AND c.is_active = 1 AND ce.subject_id = s.id
              ))
            ORDER BY s.id ASC, ss.room_id IS NULL ASC
        `, [...subParams, session_id]);

        // Fetch Merged Subject Groups for this session
        const mergedSubjectGroups = await fetchMergedSubjectGroups(db, {
            sessionId: session_id,
            departmentId: department_id
        });

        res.json({
            success: true,
            data: {
                sections,
                rooms,
                fallbackTheoryRooms,
                labRooms,
                allSharedRooms,
                labSubjects,
                mergedSubjectGroups,
                allCampusRooms
            }
        });
    } catch (error) {
        next(error);
    }
};

// @route   POST /api/classes/save-room-allocations
// Save bulk theory and lab room allocations
export const saveRoomAllocations = async (req, res, next) => {
    const conn = await db.getConnection();
    try {
        const { theoryAllocations, labAllocations, mergedSubjectAllocations } = req.body;
        
        await conn.beginTransaction();

        // 1. Save Theory Allocations (Update sections.home_room_id)
        if (theoryAllocations && theoryAllocations.length > 0) {
            for (const alloc of theoryAllocations) {
                // alloc = { section_id: 1, room_id: 5 }
                if (alloc.room_id) {
                    await conn.query('UPDATE sections SET home_room_id = ? WHERE id = ?', [alloc.room_id, alloc.section_id]);
                } else {
                    await conn.query('UPDATE sections SET home_room_id = NULL WHERE id = ?', [alloc.section_id]);
                }
            }
        }

        // 2. Save Lab Allocations (Update section_subjects.room_id)
        if (labAllocations && labAllocations.length > 0) {
            for (const alloc of labAllocations) {
                // alloc = { section_id: 1, subject_id: 2, room_id: 6 }
                if (alloc.room_id) {
                    await conn.query(`
                        INSERT INTO section_subjects (section_id, subject_id, allocation_type, room_id, teacher_id) 
                        VALUES (?, ?, 'lab', ?, NULL)
                        ON DUPLICATE KEY UPDATE room_id = VALUES(room_id)
                    `, [alloc.section_id, alloc.subject_id, alloc.room_id]);
                } else {
                    await conn.query(`
                        UPDATE section_subjects 
                        SET room_id = NULL 
                        WHERE section_id = ? AND subject_id = ? AND allocation_type = 'lab'
                    `, [alloc.section_id, alloc.subject_id]);
                }
            }
        }

        // 3. Save Merged Subject Group Room Allotments (Update merged_subject_groups.room_id)
        if (Array.isArray(mergedSubjectAllocations) && mergedSubjectAllocations.length > 0) {
            for (const mAlloc of mergedSubjectAllocations) {
                const gId = Number(mAlloc?.group_id);
                if (!gId) continue;
                const rId = (mAlloc.room_id && mAlloc.room_id !== 'none') ? Number(mAlloc.room_id) : null;
                await conn.query('UPDATE merged_subject_groups SET room_id = ? WHERE id = ?', [rId, gId]);
            }
        }

        await conn.commit();
        res.json({ success: true, message: 'Room allocations saved successfully!' });
    } catch (error) {
        await conn.rollback();
        next(error);
    } finally {
        conn.release();
    }
};

// @route   PUT /api/classes/sections/:id/strength
export const updateSectionStrength = async (req, res, next) => {
    try {
        const { id } = req.params;
        const { student_strength } = req.body;
        
        if (student_strength === undefined || student_strength < 0) {
            return res.status(400).json({ success: false, message: 'Invalid student strength.' });
        }

        // Add a department check to ensure the user is authorized to edit this section
        if (req.departmentId) {
            const [rows] = await db.query(`
                SELECT c.department_id FROM sections sec
                JOIN classes c ON sec.class_id = c.id
                WHERE sec.id = ?
            `, [id]);
            if (rows.length === 0) {
                return res.status(404).json({ success: false, message: 'Section not found' });
            }
            if (rows[0].department_id !== req.departmentId) {
                return res.status(403).json({ success: false, message: 'Not authorized for this department' });
            }
        }

        await db.query('UPDATE sections SET student_strength = ? WHERE id = ?', [student_strength, id]);

        res.json({ success: true, message: 'Section strength updated successfully!' });
    } catch (error) {
        next(error);
    }
};

// @route   POST /api/classes/merge-sections
export const mergeSections = async (req, res, next) => {
    try {
        const { section_ids } = req.body;
        if (!section_ids || !Array.isArray(section_ids) || section_ids.length < 2) {
            return res.status(400).json({ success: false, message: 'Please select at least 2 sections to merge.' });
        }

        const placeholders = section_ids.map(() => '?').join(',');
        const [secRows] = await db.query(`
            SELECT sec.id, c.department_id, c.session_id, c.term_type
            FROM sections sec
            JOIN classes c ON sec.class_id = c.id
            WHERE sec.id IN (${placeholders})
        `, section_ids);

        if (secRows.length === 0) {
            return res.status(404).json({ success: false, message: 'Sections not found' });
        }

        if (req.departmentId && secRows.some(r => Number(r.department_id) !== Number(req.departmentId))) {
            return res.status(403).json({ success: false, message: 'Not authorized to merge these sections' });
        }

        const uniqueSessions = new Set(secRows.map(r => r.session_id));
        const allYearly = secRows.every(r => r.term_type === 'yearly');
        if (uniqueSessions.size > 1 && !allYearly) {
            return res.status(400).json({
                success: false,
                message: 'Cannot merge sections from different academic sessions. Please select sections from the same session.'
            });
        }

        const mergeGroupId = Math.floor(100000 + Math.random() * 900000).toString();
        await db.query(`UPDATE sections SET merge_group_id = ? WHERE id IN (${placeholders})`, [mergeGroupId, ...section_ids]);

        res.json({ success: true, message: 'Sections merged successfully.' });
    } catch (error) {
        next(error);
    }
};

// @route   POST /api/classes/unmerge-sections
export const unmergeSections = async (req, res, next) => {
    try {
        const { section_ids } = req.body;
        if (!section_ids || !Array.isArray(section_ids) || section_ids.length === 0) {
            return res.status(400).json({ success: false, message: 'Please select sections to unmerge.' });
        }

        if (req.departmentId) {
            const placeholders = section_ids.map(() => '?').join(',');
            const [rows] = await db.query(`
                SELECT DISTINCT c.department_id FROM sections sec
                JOIN classes c ON sec.class_id = c.id
                WHERE sec.id IN (${placeholders})
            `, section_ids);
            
            if (rows.some(r => r.department_id !== req.departmentId)) {
                return res.status(403).json({ success: false, message: 'Not authorized to unmerge these sections' });
            }
        }

        const placeholders = section_ids.map(() => '?').join(',');
        await db.query(`UPDATE sections SET merge_group_id = NULL WHERE id IN (${placeholders})`, section_ids);

        res.json({ success: true, message: 'Sections unmerged successfully.' });
    } catch (error) {
        next(error);
    }
};
