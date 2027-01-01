import db from '../config/db.js';
import { validationResult } from 'express-validator';
import fs from 'fs';
import * as xlsx from 'xlsx';
import { archiveUploadedFile } from '../middlewares/uploadMiddleware.js';
import { ensureMergedSubjectTables, fetchMergedSubjectGroups } from '../utils/subjectMergeHelper.js';
xlsx.set_fs(fs);

// @route   GET /api/subjects
export const getSubjects = async (req, res, next) => {
    try {
        const page = parseInt(req.query.page) || 1;
        const limit = parseInt(req.query.limit) || 10;
        const search = req.query.search || '';
        let department_id = req.query.department_id;
        if (req.departmentId) {
            department_id = req.departmentId;
        }
        const program_name = req.query.program_name;
        const semester = req.query.semester;
        const offset = (page - 1) * limit;

        let query = `
            SELECT s.*, d.name as department_name, d.short_code as department_code,
                   (SELECT GROUP_CONCAT(section_id) FROM subject_section_mapping WHERE subject_id = s.id) as section_ids
            FROM subjects s
            LEFT JOIN departments d ON s.department_id = d.id
        `;
        let countQuery = 'SELECT COUNT(*) as total FROM subjects s';
        const params = [];
        const whereConditions = [];

        if (search) {
            whereConditions.push('(s.full_name LIKE ? OR s.short_code LIKE ? OR s.program_name LIKE ? OR CAST(s.semester AS CHAR) LIKE ?)');
            params.push(`%${search}%`, `%${search}%`, `%${search}%`, `%${search}%`);
        }
        
        if (department_id) {
            whereConditions.push('s.department_id = ?');
            params.push(department_id);
        }

        if (program_name) {
            whereConditions.push(`(
                s.program_name = ? 
                OR EXISTS (
                    SELECT 1 FROM classes c 
                    JOIN sections sec ON sec.class_id = c.id 
                    WHERE c.program_name = ? AND s.program_name = CONCAT(c.program_name, ' ', sec.section_name)
                )
                OR EXISTS (
                    SELECT 1 FROM subject_section_mapping ssm 
                    JOIN sections sec ON ssm.section_id = sec.id 
                    JOIN classes c ON sec.class_id = c.id 
                    WHERE ssm.subject_id = s.id AND c.program_name = ?
                )
            )`);
            params.push(program_name, program_name, program_name);
        }

        if (semester) {
            whereConditions.push(`(
                s.semester = ? 
                OR EXISTS (
                    SELECT 1 FROM subject_section_mapping ssm 
                    JOIN sections sec ON ssm.section_id = sec.id 
                    JOIN classes c ON sec.class_id = c.id 
                    WHERE ssm.subject_id = s.id AND c.semester = ?
                )
            )`);
            params.push(semester, semester);
        }

        if (req.query.is_active !== undefined) {
            whereConditions.push('s.is_active = ?');
            params.push(req.query.is_active);
        }

        if (req.query.is_elective !== undefined) {
            whereConditions.push('s.is_elective = ?');
            params.push(req.query.is_elective);
        }

        if (req.query.is_nptel !== undefined) {
            whereConditions.push('s.is_nptel = ?');
            params.push(req.query.is_nptel);
        }

        if (req.query.allocation_status) {
            let sessionJoin = '';
            let sessionCondition = '';
            if (req.query.session_id) {
                sessionJoin = ' JOIN sections sec ON ss.section_id = sec.id JOIN classes c ON sec.class_id = c.id';
                sessionCondition = ' AND c.session_id = ?';
            }
            if (req.query.allocation_status === 'allocated') {
                whereConditions.push(`EXISTS (SELECT 1 FROM section_subjects ss ${sessionJoin} WHERE ss.subject_id = s.id ${sessionCondition})`);
                if (req.query.session_id) params.push(req.query.session_id);
            } else if (req.query.allocation_status === 'unallocated') {
                whereConditions.push(`NOT EXISTS (SELECT 1 FROM section_subjects ss ${sessionJoin} WHERE ss.subject_id = s.id ${sessionCondition})`);
                if (req.query.session_id) params.push(req.query.session_id);
            }
        }

        if (req.query.is_active_for_session === '1') {
            const sessionId = req.query.session_id ? parseInt(req.query.session_id) : null;
            const sessionFilter = sessionId ? ` AND c.session_id = ${sessionId}` : '';
            whereConditions.push(`s.is_active = 1 AND (s.is_elective = 0 OR EXISTS (
                SELECT 1 FROM class_electives ce 
                JOIN classes c ON ce.class_id = c.id 
                WHERE ce.subject_id = s.id AND c.is_active = 1${sessionFilter}
            ))`);
        }

        if (req.query.subject_type) {
            whereConditions.push('s.subject_type = ?');
            params.push(req.query.subject_type);
        }

        if (req.query.semester_type) {
            const sessIdNum = req.query.session_id ? parseInt(req.query.session_id, 10) : null;
            const sessCond = sessIdNum && !isNaN(sessIdNum) ? ` AND yc.session_id = ${sessIdNum}` : '';
            const yearlyExists = `EXISTS (
                SELECT 1 FROM classes yc WHERE yc.is_active = 1 AND yc.term_type = 'yearly' AND yc.semester = s.semester${sessCond}
                AND (s.program_name IS NULL OR s.program_name = '' OR LOWER(REPLACE(REPLACE(yc.program_name,'.',''),' ','')) = LOWER(REPLACE(REPLACE(s.program_name,'.',''),' ','')))
            )`;
            if (req.query.semester_type === 'odd') {
                whereConditions.push(`(s.semester % 2 != 0 OR s.semester IS NULL OR ${yearlyExists})`);
            } else if (req.query.semester_type === 'even') {
                whereConditions.push(`(s.semester % 2 = 0 OR s.semester IS NULL OR ${yearlyExists})`);
            }
        }

        if (whereConditions.length > 0) {
            const whereClause = ' WHERE ' + whereConditions.join(' AND ');
            query += whereClause;
            countQuery += whereClause;
        }

        query += ' ORDER BY s.full_name ASC LIMIT ? OFFSET ?';
        
        const [countResult] = await db.query(countQuery, params);
        const totalRows = countResult[0].total;

        params.push(limit.toString(), offset.toString()); 
        const [rows] = await db.query(query, params.map(p => isNaN(p) ? p : Number(p)));

        res.json({
            success: true,
            data: rows,
            pagination: {
                page,
                limit,
                totalRows,
                totalPages: Math.ceil(totalRows / limit),
                pages: Math.ceil(totalRows / limit)
            }
        });
    } catch (error) {
        next(error);
    }
};

// @route   GET /api/subjects/stats
export const getSubjectStats = async (req, res, next) => {
    try {
        const dept_id = req.departmentId || req.query.department_id || null;
        const sessionId = req.query.session_id ? parseInt(req.query.session_id) : null;
        const sessionFilter = sessionId ? ` AND c.session_id = ${sessionId}` : '';

        let semTypeCond = '';
        if (req.query.semester_type === 'odd' || req.query.semester_type === 'even') {
            const sessCond = sessionId ? ` AND yc.session_id = ${sessionId}` : '';
            const yearlyExists = `EXISTS (
                SELECT 1 FROM classes yc WHERE yc.is_active = 1 AND yc.term_type = 'yearly' AND yc.semester = s.semester${sessCond}
                AND (s.program_name IS NULL OR s.program_name = '' OR LOWER(REPLACE(REPLACE(yc.program_name,'.',''),' ','')) = LOWER(REPLACE(REPLACE(s.program_name,'.',''),' ','')))
            )`;
            semTypeCond = req.query.semester_type === 'odd'
                ? `(s.semester % 2 != 0 OR s.semester IS NULL OR ${yearlyExists})`
                : `(s.semester % 2 = 0 OR s.semester IS NULL OR ${yearlyExists})`;
        }

        let whereClause = `WHERE s.is_active = 1 AND (s.is_elective = 0 OR EXISTS (
            SELECT 1 FROM class_electives ce 
            JOIN classes c ON ce.class_id = c.id 
            WHERE ce.subject_id = s.id AND c.is_active = 1${sessionFilter}
        ))`;

        if (semTypeCond) {
            whereClause += ` AND ${semTypeCond}`;
        }
        const params = [];
        let allocatedCondition = 'SELECT 1 FROM section_subjects ss WHERE ss.subject_id = s.id LIMIT 1';
        if (req.query.session_id) {
            allocatedCondition = `
                SELECT 1 FROM section_subjects ss 
                JOIN sections sec ON ss.section_id = sec.id 
                JOIN classes c ON sec.class_id = c.id 
                WHERE ss.subject_id = s.id AND c.session_id = ? LIMIT 1
            `;
            // SELECT clause uses allocatedCondition twice before WHERE clause
            params.push(req.query.session_id, req.query.session_id);
        }

        if (dept_id) {
            whereClause += ' AND s.department_id = ?';
            params.push(dept_id);
        }

        // Department-wise breakdown: total, theory, lab, allocated, unallocated
        const [rows] = await db.query(`
            SELECT 
                d.id as dept_id,
                d.name as dept_name,
                d.short_code,
                COUNT(s.id) as total,
                SUM(CASE WHEN (IFNULL(s.l_credit, 0) + IFNULL(s.t_credit, 0)) > 0 THEN 1 ELSE 0 END) as theory,
                SUM(CASE WHEN s.p_credit > 0 THEN 1 ELSE 0 END) as lab,
                SUM(CASE WHEN (IFNULL(s.l_credit, 0) + IFNULL(s.t_credit, 0)) > 0 AND s.p_credit > 0 THEN 1 ELSE 0 END) as both_type,
                SUM(CASE WHEN s.is_nptel = 1 THEN 1 ELSE 0 END) as nptel_count,
                SUM(CASE WHEN s.is_nptel = 1 THEN IFNULL(s.total_credits, 0) ELSE 0 END) as nptel_credits,
                SUM(CASE WHEN s.is_nptel = 1 AND (s.subject_type = 'theory' OR UPPER(IFNULL(s.nptel_mode, 'BOTH')) IN ('THEORY', 'LECTURE')) THEN 1 ELSE 0 END) as nptel_theory,
                SUM(CASE WHEN s.is_nptel = 1 AND (s.subject_type = 'lab' OR UPPER(IFNULL(s.nptel_mode, 'BOTH')) IN ('LAB', 'PRACTICAL')) THEN 1 ELSE 0 END) as nptel_lab,
                SUM(CASE WHEN s.is_nptel = 1 AND (s.subject_type = 'both' AND UPPER(IFNULL(s.nptel_mode, 'BOTH')) NOT IN ('THEORY', 'LECTURE', 'LAB', 'PRACTICAL')) THEN 1 ELSE 0 END) as nptel_both,
                SUM(CASE WHEN EXISTS (
                    ${allocatedCondition}
                ) THEN 1 ELSE 0 END) as allocated,
                SUM(CASE WHEN NOT EXISTS (
                    ${allocatedCondition}
                ) THEN 1 ELSE 0 END) as unallocated
            FROM subjects s
            JOIN departments d ON s.department_id = d.id
            ${whereClause}
            GROUP BY d.id, d.name, d.short_code
            ORDER BY d.name ASC
        `, params);

        // Elective breakdown (all active elective subjects matching dept & semester filter)
        let electiveWhere = 'WHERE s.is_active = 1 AND s.is_elective = 1';
        const electiveParams = [];
        if (semTypeCond) {
            electiveWhere += ` AND ${semTypeCond}`;
        }
        if (dept_id) {
            electiveWhere += ' AND s.department_id = ?';
            electiveParams.push(dept_id);
        }
        const [electiveRows] = await db.query(`
            SELECT 
                d.id as dept_id,
                d.name as dept_name,
                d.short_code,
                COUNT(s.id) as elective_count,
                SUM(CASE WHEN (IFNULL(s.l_credit, 0) + IFNULL(s.t_credit, 0)) > 0 THEN 1 ELSE 0 END) as elective_theory,
                SUM(CASE WHEN s.p_credit > 0 THEN 1 ELSE 0 END) as elective_lab
            FROM subjects s
            JOIN departments d ON s.department_id = d.id
            ${electiveWhere}
            GROUP BY d.id, d.name, d.short_code
        `, electiveParams);

        const deptMap = new Map();
        rows.forEach(r => {
            deptMap.set(r.dept_id, {
                ...r,
                elective_count: 0,
                elective_theory: 0,
                elective_lab: 0
            });
        });
        electiveRows.forEach(er => {
            if (deptMap.has(er.dept_id)) {
                const entry = deptMap.get(er.dept_id);
                entry.elective_count = parseInt(er.elective_count || 0);
                entry.elective_theory = parseInt(er.elective_theory || 0);
                entry.elective_lab = parseInt(er.elective_lab || 0);
            } else {
                deptMap.set(er.dept_id, {
                    dept_id: er.dept_id,
                    dept_name: er.dept_name,
                    short_code: er.short_code,
                    total: 0,
                    theory: 0,
                    lab: 0,
                    both_type: 0,
                    nptel_count: 0,
                    nptel_credits: 0,
                    nptel_theory: 0,
                    nptel_lab: 0,
                    nptel_both: 0,
                    allocated: 0,
                    unallocated: 0,
                    elective_count: parseInt(er.elective_count || 0),
                    elective_theory: parseInt(er.elective_theory || 0),
                    elective_lab: parseInt(er.elective_lab || 0)
                });
            }
        });
        const mergedRows = Array.from(deptMap.values()).sort((a, b) => a.dept_name.localeCompare(b.dept_name));

        // Grand totals
        let absoluteTotalQuery = 'SELECT COUNT(s.id) as count FROM subjects s WHERE s.is_active = 1';
        let absoluteParams = [];
        
        if (semTypeCond) {
            absoluteTotalQuery += ` AND ${semTypeCond}`;
        }
        if (dept_id) {
            absoluteTotalQuery += ' AND s.department_id = ?';
            absoluteParams.push(dept_id);
        }
        const [[{ count: absolute_total }]] = await db.query(absoluteTotalQuery, absoluteParams);

        const totals = mergedRows.reduce((acc, r) => ({
            absolute_total: absolute_total,
            total: acc.total + parseInt(r.total),
            theory: acc.theory + parseInt(r.theory),
            lab: acc.lab + parseInt(r.lab),
            both_type: acc.both_type + parseInt(r.both_type || 0),
            nptel_count: acc.nptel_count + parseInt(r.nptel_count || 0),
            nptel_credits: acc.nptel_credits + parseFloat(r.nptel_credits || 0),
            nptel_theory: acc.nptel_theory + parseInt(r.nptel_theory || 0),
            nptel_lab: acc.nptel_lab + parseInt(r.nptel_lab || 0),
            nptel_both: acc.nptel_both + parseInt(r.nptel_both || 0),
            allocated: acc.allocated + parseInt(r.allocated),
            unallocated: acc.unallocated + parseInt(r.unallocated),
            elective_count: acc.elective_count + parseInt(r.elective_count || 0),
            elective_theory: acc.elective_theory + parseInt(r.elective_theory || 0),
            elective_lab: acc.elective_lab + parseInt(r.elective_lab || 0),
        }), {
            absolute_total: absolute_total,
            total: 0, theory: 0, lab: 0, both_type: 0,
            nptel_count: 0, nptel_credits: 0, nptel_theory: 0, nptel_lab: 0, nptel_both: 0,
            allocated: 0, unallocated: 0,
            elective_count: 0, elective_theory: 0, elective_lab: 0
        });

        res.json({ success: true, data: mergedRows, totals });
    } catch (error) {
        next(error);
    }
};

// @route   POST /api/subjects
export const createSubject = async (req, res, next) => {
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return res.status(400).json({ success: false, errors: errors.array() });
        }

        let { department_id, full_name, short_code, subject_code, subject_type, total_credits, l_credit, t_credit, p_credit, semester, program_name, is_active, is_elective, is_nptel, nptel_mode, sections } = req.body;
        if (req.departmentId) {
            department_id = req.departmentId;
        }
        const active = is_active !== undefined ? is_active : 1;
        const elective = is_elective ? 1 : 0;
        const nptel = is_nptel ? 1 : 0;
        const mode = nptel ? (subject_type === 'theory' ? 'THEORY' : subject_type === 'lab' ? 'LAB' : (nptel_mode || 'BOTH').toUpperCase()) : 'NONE';
        
        // Generate short_code if missing
        if (!short_code) {
            short_code = full_name.split(' ').map(w => w[0]).join('').substring(0, 6).toUpperCase();
        }

        const [result] = await db.query(
            `INSERT INTO subjects (
                department_id, program_name, full_name, short_code, subject_code, subject_type, 
                total_credits, l_credit, t_credit, p_credit, semester, is_elective, is_nptel, nptel_mode, is_active
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [department_id, program_name || null, full_name, short_code, subject_code || null, subject_type, total_credits, l_credit || 0, t_credit || 0, p_credit || 0, semester || null, elective, nptel, mode, active]
        );

        const newSubjectId = result.insertId;

        // Map to specific sections if provided
        if (sections && Array.isArray(sections) && sections.length > 0) {
            const values = sections.map(secId => [newSubjectId, secId]);
            await db.query('INSERT IGNORE INTO subject_section_mapping (subject_id, section_id) VALUES ?', [values]);
        }

        res.status(201).json({ success: true, message: 'Subject created', id: newSubjectId });
    } catch (error) {
        next(error);
    }
};

// @route   PUT /api/subjects/:id
export const updateSubject = async (req, res, next) => {
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return res.status(400).json({ success: false, errors: errors.array() });
        }

        const { id } = req.params;
        let { department_id, full_name, short_code, subject_code, subject_type, total_credits, l_credit, t_credit, p_credit, semester, program_name, is_active, is_elective, is_nptel, nptel_mode, sections } = req.body;
        if (req.departmentId) {
            department_id = req.departmentId;
        }
        const active = is_active !== undefined ? is_active : 1;
        const elective = is_elective ? 1 : 0;
        const nptel = is_nptel ? 1 : 0;
        const mode = nptel ? (subject_type === 'theory' ? 'THEORY' : subject_type === 'lab' ? 'LAB' : (nptel_mode || 'BOTH').toUpperCase()) : 'NONE';

        if (!short_code) {
            short_code = full_name.split(' ').map(w => w[0]).join('').substring(0, 6).toUpperCase();
        }

        // Verify scope
        const [subCheck] = await db.query('SELECT department_id FROM subjects WHERE id = ?', [id]);
        if (subCheck.length === 0) return res.status(404).json({ success: false, message: 'Not found' });
        if (req.departmentId && subCheck[0].department_id !== req.departmentId) {
            return res.status(403).json({ success: false, message: 'Forbidden' });
        }

        await db.query(
            `UPDATE subjects SET 
                department_id = ?, program_name = ?, full_name = ?, short_code = ?, subject_code = ?, subject_type = ?, 
                total_credits = ?, l_credit = ?, t_credit = ?, p_credit = ?, semester = ?, is_elective = ?, is_nptel = ?, nptel_mode = ?, is_active = ? 
            WHERE id = ?`,
            [department_id, program_name || null, full_name, short_code, subject_code || null, subject_type, total_credits, l_credit || 0, t_credit || 0, p_credit || 0, semester || null, elective, nptel, mode, active, id]
        );

        // Update section mappings
        if (sections && Array.isArray(sections)) {
            await db.query('DELETE FROM subject_section_mapping WHERE subject_id = ?', [id]);
            if (sections.length > 0) {
                const values = sections.map(secId => [id, secId]);
                await db.query('INSERT IGNORE INTO subject_section_mapping (subject_id, section_id) VALUES ?', [values]);
            }
        }

        res.json({ success: true, message: 'Subject updated' });
    } catch (error) {
        next(error);
    }
};

// @route   DELETE /api/subjects/:id
export const deleteSubject = async (req, res, next) => {
    try {
        const { id } = req.params;
        
        // Verify scope
        const [subCheck] = await db.query('SELECT department_id FROM subjects WHERE id = ?', [id]);
        if (subCheck.length === 0) return res.status(404).json({ success: false, message: 'Not found' });
        if (req.departmentId && subCheck[0].department_id !== req.departmentId) {
            return res.status(403).json({ success: false, message: 'Forbidden' });
        }

        const [result] = await db.query('DELETE FROM subjects WHERE id = ?', [id]);
        
        if (result.affectedRows > 0) {
            res.json({ success: true, message: 'Subject deleted successfully' });
        } else {
            res.status(404).json({ success: false, message: 'Subject not found' });
        }
    } catch (error) {
        if (error.code === 'ER_ROW_IS_REFERENCED_2') {
            return res.status(409).json({ success: false, message: 'Cannot delete: Subject is referenced in timetable or allocations.' });
        }
        next(error);
    }
};

// @route   POST /api/subjects/bulk
export const bulkUploadSubjects = async (req, res, next) => {
    try {
        if (!req.file) {
            return res.status(400).json({ success: false, message: 'No file uploaded' });
        }

        let results = [];
        const errors = [];
        
        // Fetch all departments to map IDs
        const [departments] = await db.query('SELECT id, name, short_code FROM departments');
        const deptMap = {};
        departments.forEach(d => {
            if (d.name) {
                deptMap[d.name.toLowerCase().trim()] = d.id;
                deptMap[d.name.toLowerCase().replace(/[^a-z0-9]/g, '')] = d.id;
            }
            if (d.short_code) {
                deptMap[d.short_code.toLowerCase().trim()] = d.id;
                deptMap[d.short_code.toLowerCase().replace(/[^a-z0-9]/g, '')] = d.id;
            }
            deptMap[d.id.toString()] = d.id;
        });

        // Fetch all classes for fuzzy matching program names
        const [allClasses] = await db.query('SELECT DISTINCT program_name, department_id FROM classes');

        // Parse CSV/Excel
        try {
            const workbook = xlsx.readFile(req.file.path);
            const sheetName = workbook.SheetNames[0];
            results = xlsx.utils.sheet_to_json(workbook.Sheets[sheetName], { defval: "" });
        } catch (e) {
            if (fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
            return res.status(400).json({ success: false, message: 'Failed to parse file. Please upload a valid CSV or Excel file.' });
        }

        let successCount = 0;
        let skippedCount = 0;

        for (let i = 0; i < results.length; i++) {
                    const row = results[i];
                    const rowIndex = i + 2; // +1 for 0-index, +1 for header
                    
                    try {
                        const name = row['Subject Name']?.toString().trim();
                        const code = row['Subject Code']?.toString().trim();
                        let short_name = row['Short Name']?.toString().trim() || row['Short Code']?.toString().trim();
                        if (!short_name && name) {
                            short_name = name.split(' ').map(w => w[0]).join('').substring(0, 6).toUpperCase();
                        }
                        const dept = (
                            row['Department Code'] || 
                            row['Department'] || 
                            row['Department Short Name'] || 
                            row['Department Short Code'] || 
                            row['Dept Code'] || 
                            row['Dept'] || 
                            row['department_code'] || 
                            row['department']
                        )?.toString().trim();
                        const rawProgramStr = row['Course']?.toString().trim() || row['Program Name']?.toString().trim() || null;
                        const type = (row['Type'] || row['Type (theory/lab/both)'])?.toString().trim().toLowerCase();
                        
                        const l_credit = parseFloat(row['L']?.toString().trim() || row['Lecture Credits']?.toString().trim() || 0);
                        const t_credit = parseFloat(row['T']?.toString().trim() || row['Tutorial Credits']?.toString().trim() || 0);
                        const p_credit = parseFloat(row['P']?.toString().trim() || row['Practical Credits']?.toString().trim() || 0);
                        let total_credits = parseFloat(row['Total Credits']?.toString().trim() || row['Credits']?.toString().trim());
                        if (isNaN(total_credits)) {
                            total_credits = l_credit + t_credit + p_credit; // Theory = L + T, Practical = P
                        }

                        let semesterStr = row['Semester']?.toString().trim() || '';
                        let semester = null;
                        if (semesterStr) {
                            const romanMap = {
                                'I': 1, 'II': 2, 'III': 3, 'IV': 4, 'V': 5,
                                'VI': 6, 'VII': 7, 'VIII': 8, 'IX': 9, 'X': 10
                            };
                            if (romanMap[semesterStr.toUpperCase()]) {
                                semester = romanMap[semesterStr.toUpperCase()];
                            } else {
                                semester = parseInt(semesterStr);
                                if (isNaN(semester)) semester = null;
                            }
                        }

                        let is_elective = 0;
                        const electiveStr = (row['Is Elective'] || row['Elective'])?.toString().trim().toLowerCase();
                        if (electiveStr === 'yes' || electiveStr === 'true' || electiveStr === '1') {
                            is_elective = 1;
                        }

                        let is_nptel = 0;
                        let nptel_mode = 'NONE';
                        const nptelStr = (row['Is NPTEL'] || row['NPTEL'] || row['MOOC'] || row['NPTEL/Swayam'])?.toString().trim().toLowerCase();
                        if (nptelStr === 'yes' || nptelStr === 'true' || nptelStr === '1') {
                            is_nptel = 1;
                            if (type === 'theory') nptel_mode = 'THEORY';
                            else if (type === 'lab') nptel_mode = 'LAB';
                            else {
                                const modeStr = (row['NPTEL Mode (THEORY/LAB/BOTH)'] || row['NPTEL Mode'] || row['MOOC Mode'] || row['NPTEL Type'])?.toString().trim().toUpperCase();
                                if (modeStr === 'THEORY' || modeStr === 'LECTURE') nptel_mode = 'THEORY';
                                else if (modeStr === 'LAB' || modeStr === 'PRACTICAL') nptel_mode = 'LAB';
                                else nptel_mode = 'BOTH';
                            }
                        }

                        let dept_id = req.departmentId || null;
                        if (!dept_id && dept) {
                            const normalizedDept = dept.toLowerCase().trim();
                            const strippedDept = dept.toLowerCase().replace(/[^a-z0-9]/g, '');
                            dept_id = deptMap[normalizedDept] || deptMap[strippedDept] || null;
                        }
                        
                        if (!dept_id) {
                            const availableCodes = departments.map(d => d.short_code).filter(Boolean).join(', ');
                            errors.push(`Row ${rowIndex}: Department '${dept || 'empty'}' not found. Please use valid Department Code (${availableCodes}) or Name.`);
                            continue;
                        }

                        if (!name || !short_name || !type) {
                            errors.push(`Row ${rowIndex}: Missing required fields (Subject Name, Short Name, Type) for Class '${rawProgramStr || 'N/A'}'`);
                            continue;
                        }

                        if (!['theory', 'lab', 'both'].includes(type)) {
                            errors.push(`Row ${rowIndex}: Invalid Type '${type}' for Subject '${name}'. Must be theory, lab, or both.`);
                            continue;
                        }

                        // Validation for Credits vs Type
                        if (type === 'lab' && (l_credit + t_credit) > 0) {
                            errors.push(`Row ${rowIndex}: Subject '${name}' (Class: '${rawProgramStr || 'N/A'}') is a 'Lab' but has Theory credits (L=${l_credit}, T=${t_credit}). Lab subjects should have 0 L/T credits.`);
                            continue;
                        }
                        if (type === 'lab' && p_credit === 0) {
                            errors.push(`Row ${rowIndex}: Subject '${name}' (Class: '${rawProgramStr || 'N/A'}') is a 'Lab' but has 0 Practical credits. Lab subjects must have P > 0.`);
                            continue;
                        }
                        if (type === 'theory' && p_credit > 0) {
                            errors.push(`Row ${rowIndex}: Subject '${name}' (Class: '${rawProgramStr || 'N/A'}') is a 'Theory' but has Practical credits (P=${p_credit}). Theory subjects should have 0 Practical credits.`);
                            continue;
                        }
                        if ((l_credit + t_credit) > 8) {
                            errors.push(`Row ${rowIndex}: Subject '${name}' (Class: '${rawProgramStr || 'N/A'}') has invalid Theory credits (L+T=${l_credit + t_credit}). Maximum allowed is 8.`);
                            continue;
                        }
                        if (p_credit > 3) {
                            errors.push(`Row ${rowIndex}: Subject '${name}' (Class: '${rawProgramStr || 'N/A'}') has invalid Practical credits (P=${p_credit}). Maximum allowed is 3.`);
                            continue;
                        }

                        // Split program_name by + or 'and'
                        const rawPrograms = rawProgramStr ? rawProgramStr.split(/\+|(?: and )/i).map(c => c.trim()).filter(c => c) : [null];

                        for (const rawProgram of rawPrograms) {
                            let program_name = rawProgram;
                            
                            // Fuzzy matching for program_name
                            // Strip section suffixes like B1, B2, B3 (e.g., "BTech CSE (AI/ML) B1" -> "BTech CSE (AI/ML)")
                            if (program_name) {
                                const strippedInput = program_name.replace(/\s+[A-Z][0-9]+$/i, '').trim();
                                const cleanInput = strippedInput.replace(/[\s.\-]/g, '').toLowerCase();
                                const exactMatch = allClasses.find(c =>
                                    c.department_id === dept_id &&
                                    c.program_name &&
                                    c.program_name.replace(/[\s.\-]/g, '').toLowerCase() === cleanInput
                                );
                                if (exactMatch) {
                                    program_name = exactMatch.program_name;
                                } else {
                                    // Partial/substring match as fallback
                                    const partialMatch = allClasses.find(c =>
                                        c.department_id === dept_id &&
                                        c.program_name &&
                                        (
                                            c.program_name.toLowerCase().includes(strippedInput.toLowerCase()) ||
                                            strippedInput.toLowerCase().includes(c.program_name.toLowerCase())
                                        )
                                    );
                                    if (partialMatch) {
                                        program_name = partialMatch.program_name;
                                    }
                                    // else keep original (may not match any class but still insert subject)
                                }
                            }

                            // Duplicate check
                            const checkQuery = `
                                SELECT id, program_name FROM subjects 
                                WHERE full_name = ? AND department_id = ? AND subject_type = ? 
                                AND (program_name = ? OR (program_name IS NULL AND ? IS NULL))
                                AND (semester = ? OR (semester IS NULL AND ? IS NULL))
                            `;
                            const [existing] = await db.query(checkQuery, [name, dept_id, type, program_name, program_name, semester, semester]);
                            
                            if (existing.length > 0) {
                                errors.push(`Row ${rowIndex}: Skipped Duplicate - Subject '${name}' already exists for course '${existing[0].program_name || 'All Courses'}' (Conflict ID: ${existing[0].id}).`);
                                skippedCount++;
                                continue; // Continue to next course in loop
                            }

                            const [result] = await db.query(
                                `INSERT INTO subjects (
                                    department_id, program_name, full_name, short_code, subject_code, subject_type, 
                                    total_credits, l_credit, t_credit, p_credit, semester, is_elective, is_nptel, nptel_mode, is_active
                                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                                [dept_id, program_name, name, short_name, code || null, type, total_credits, l_credit, t_credit, p_credit, semester, is_elective, is_nptel, nptel_mode, 1]
                            );
                            
                            const newSubjectId = result.insertId;

                            // Insert into subject_section_mapping for all sections of the specified program and semester
                            const sectionsQuery = `
                                SELECT sec.id 
                                FROM sections sec
                                JOIN classes c ON sec.class_id = c.id
                                WHERE c.department_id = ? 
                                AND (c.program_name = ? OR ? IS NULL)
                                AND (c.semester = ? OR ? IS NULL)
                            `;
                            const [matchedSections] = await db.query(sectionsQuery, [dept_id, program_name, program_name, semester, semester]);
                            
                            if (matchedSections.length > 0) {
                                const values = matchedSections.map(s => [newSubjectId, s.id]);
                                await db.query('INSERT IGNORE INTO subject_section_mapping (subject_id, section_id) VALUES ?', [values]);
                            }
                            
                            successCount++;
                        }
                    } catch (err) {
                        errors.push(`Row ${rowIndex}: Server error - ${err.message}`);
                    }
                }

        // Delete file after processing
        archiveUploadedFile(req, 'subjects');

        res.json({
            success: true,
            summary: { total: results.length, inserted: successCount, skipped: skippedCount, errors: errors.length },
            message: `Bulk upload complete. Added ${successCount} subjects. Skipped ${skippedCount} duplicates.`,
            errors: errors.length > 0 ? errors : null
        });

    } catch (error) {
        archiveUploadedFile(req, 'subjects_error');
        next(error);
    }
};

// @route   POST /api/subjects/bulk-delete
export const bulkDeleteSubjects = async (req, res, next) => {
    try {
        const { ids } = req.body;
        if (!Array.isArray(ids) || ids.length === 0) {
            return res.status(400).json({ success: false, message: 'No subjects selected for deletion' });
        }
        
        const placeholders = ids.map(() => '?').join(',');
        let query = `DELETE FROM subjects WHERE id IN (${placeholders})`;
        const params = [...ids];
        if (req.departmentId) {
            query += " AND department_id = ?";
            params.push(req.departmentId);
        }
        const [result] = await db.query(query, params);
        
        res.json({ success: true, message: `${result.affectedRows} subjects deleted successfully` });
    } catch (error) {
        if (error.code === 'ER_ROW_IS_REFERENCED_2') {
             return res.status(409).json({ success: false, message: 'Some subjects cannot be deleted because they are currently in use.' });
        }
        next(error);
    }
};

// @route   POST /api/subjects/bulk-delete-by-department
export const deleteSubjectsByDepartment = async (req, res, next) => {
    try {
        const { department_ids, program_name, semester } = req.body;
        
        let deptIds = [];
        if (req.departmentId) {
            deptIds = [req.departmentId];
        } else if (Array.isArray(department_ids) && department_ids.length > 0) {
            deptIds = department_ids;
        }

        if (deptIds.length === 0) {
            return res.status(400).json({ success: false, message: 'Department IDs are required' });
        }

        const placeholders = deptIds.map(() => '?').join(',');
        let query = `DELETE FROM subjects WHERE department_id IN (${placeholders})`;
        const params = [...deptIds];

        if (program_name) {
            query += ` AND program_name = ?`;
            params.push(program_name);
        }
        if (semester) {
            query += ` AND semester = ?`;
            params.push(semester);
        }

        // Ensure none of the subjects are used in timetable before deleting
        // Or we can just try delete and catch the FK constraint error
        const [result] = await db.query(query, params);
        
        res.json({
            success: true,
            message: `Successfully deleted ${result.affectedRows} subjects.`
        });
    } catch (error) {
        if (error.code === 'ER_ROW_IS_REFERENCED_2') {
             return res.status(409).json({ success: false, message: 'Cannot delete subjects. Some subjects are currently assigned to sections or timetables.' });
        }
        next(error);
    }
};

// @route   POST /api/subjects/clear-nptel
export const clearAllNptel = async (req, res, next) => {
    try {
        const deptId = req.departmentId || req.body.department_id || null;
        let query = "UPDATE subjects SET is_nptel = 0, nptel_mode = 'BOTH' WHERE is_nptel = 1";
        const params = [];
        if (deptId) {
            query += " AND department_id = ?";
            params.push(deptId);
        }
        const [result] = await db.query(query, params);
        res.json({
            success: true,
            message: `Successfully reset NPTEL / MOOC flag for ${result.affectedRows} subjects.`,
            affectedRows: result.affectedRows
        });
    } catch (error) {
        next(error);
    }
};

export const getOverviewDetails = async (req, res, next) => {
    try {
        const dept_id = req.departmentId || req.query.department_id || null;
        const sessionId = req.query.session_id ? parseInt(req.query.session_id) : null;
        const sessionFilter = sessionId ? ` AND c.session_id = ${sessionId}` : '';

        let whereClause = `WHERE (s.id IS NULL OR (s.is_active = 1 AND (s.is_elective = 0 OR EXISTS (
            SELECT 1 FROM class_electives ce JOIN classes c ON ce.class_id = c.id WHERE ce.subject_id = s.id AND c.is_active = 1${sessionFilter}
        ))))`;
        if (req.query.semester_type === 'odd') {
            whereClause = `WHERE (s.id IS NULL OR (s.is_active = 1 AND (s.semester % 2 != 0 OR s.semester IS NULL OR EXISTS (
                SELECT 1 FROM classes yc WHERE yc.is_active = 1 AND yc.term_type = 'yearly' AND yc.semester = s.semester${sessionId ? ` AND yc.session_id = ${sessionId}` : ''} AND (s.program_name IS NULL OR s.program_name = '' OR LOWER(REPLACE(REPLACE(yc.program_name,'.',''),' ','')) = LOWER(REPLACE(REPLACE(s.program_name,'.',''),' ','')))
            )) AND (s.is_elective = 0 OR EXISTS (
                SELECT 1 FROM class_electives ce JOIN classes c ON ce.class_id = c.id WHERE ce.subject_id = s.id AND c.is_active = 1${sessionFilter}
            ))))`;
        } else if (req.query.semester_type === 'even') {
            whereClause = `WHERE (s.id IS NULL OR (s.is_active = 1 AND (s.semester % 2 = 0 OR s.semester IS NULL OR EXISTS (
                SELECT 1 FROM classes yc WHERE yc.is_active = 1 AND yc.term_type = 'yearly' AND yc.semester = s.semester${sessionId ? ` AND yc.session_id = ${sessionId}` : ''} AND (s.program_name IS NULL OR s.program_name = '' OR LOWER(REPLACE(REPLACE(yc.program_name,'.',''),' ','')) = LOWER(REPLACE(REPLACE(s.program_name,'.',''),' ','')))
            )) AND (s.is_elective = 0 OR EXISTS (
                SELECT 1 FROM class_electives ce JOIN classes c ON ce.class_id = c.id WHERE ce.subject_id = s.id AND c.is_active = 1${sessionFilter}
            ))))`;
        }
        const paramsDept = [];
        let allocatedCondition = 'SELECT 1 FROM section_subjects ss WHERE ss.subject_id = s.id LIMIT 1';
        if (req.query.session_id) {
            allocatedCondition = `
                SELECT 1 FROM section_subjects ss 
                JOIN sections sec ON ss.section_id = sec.id 
                JOIN classes c ON sec.class_id = c.id 
                WHERE ss.subject_id = s.id AND c.session_id = ? LIMIT 1
            `;
            // SELECT clause uses allocatedCondition twice before WHERE clause
            paramsDept.push(req.query.session_id, req.query.session_id);
        }

        if (dept_id) {
            whereClause += ' AND d.id = ?';
            paramsDept.push(dept_id);
        }

        // 1. Department-wise stats (Total Subjects and Active Electives)
        const [departmentStats] = await db.query(`
            SELECT 
                d.id as dept_id,
                d.name as department_name,
                d.short_code,
                COUNT(s.id) as total_subjects,
                SUM(CASE WHEN s.is_elective = 1 THEN 1 ELSE 0 END) as total_active_electives,
                SUM(CASE WHEN (IFNULL(s.l_credit, 0) + IFNULL(s.t_credit, 0)) > 0 THEN 1 ELSE 0 END) as theory,
                SUM(CASE WHEN s.p_credit > 0 THEN 1 ELSE 0 END) as lab,
                SUM(CASE WHEN s.is_nptel = 1 THEN 1 ELSE 0 END) as nptel,
                SUM(CASE WHEN EXISTS (${allocatedCondition}) THEN 1 ELSE 0 END) as allocated,
                SUM(CASE WHEN NOT EXISTS (${allocatedCondition}) THEN 1 ELSE 0 END) as unallocated
            FROM departments d
            LEFT JOIN subjects s ON s.department_id = d.id
            ${whereClause}
            GROUP BY d.id, d.name, d.short_code
            ORDER BY d.name ASC
        `, paramsDept);

        // 2. NPTEL subjects and their mappings
        let whereNptel = 'WHERE s.is_nptel = 1';
        const paramsNptel = [];
        if (dept_id) {
            whereNptel += ' AND s.department_id = ?';
            paramsNptel.push(dept_id);
        }
        if (req.query.semester_type === 'odd') {
            whereNptel += ' AND (s.semester % 2 != 0 OR s.semester IS NULL)';
        } else if (req.query.semester_type === 'even') {
            whereNptel += ' AND (s.semester % 2 = 0 OR s.semester IS NULL)';
        }

        const [nptelSubjects] = await db.query(`
            SELECT 
                s.id as subject_id,
                s.full_name as subject_name,
                s.nptel_mode,
                d.short_code as department_code,
                c.program_name,
                c.semester,
                sec.section_name
            FROM subjects s
            JOIN departments d ON s.department_id = d.id
            JOIN section_subjects ss ON ss.subject_id = s.id
            JOIN sections sec ON ss.section_id = sec.id
            JOIN classes c ON sec.class_id = c.id
            ${whereNptel}
            ORDER BY d.name ASC, c.program_name ASC, s.full_name ASC
        `, paramsNptel);

        res.json({
            success: true,
            data: {
                departmentStats,
                nptelSubjects
            }
        });
    } catch (error) {
        next(error);
    }
};

// @route   GET /api/subjects/merge-candidates?session_id=...&department_id=...&allocation_type=...
export const getSubjectMergeCandidates = async (req, res, next) => {
    try {
        await ensureMergedSubjectTables(db);
        const sessionId = req.query.session_id && req.query.session_id !== 'all' ? parseInt(req.query.session_id, 10) : null;
        if (!sessionId) {
            return res.json({ success: true, data: [] });
        }
        const rawDept = req.departmentId ? req.departmentId : req.query.department_id;
        const effectiveDeptId = (rawDept && rawDept !== 'all') ? parseInt(rawDept, 10) : null;
        const allocTypeFilter = req.query.allocation_type && ['theory', 'lab'].includes(String(req.query.allocation_type).toLowerCase())
            ? String(req.query.allocation_type).toLowerCase()
            : null;

        const deptSql = effectiveDeptId ? ' AND c.department_id = ?' : '';
        const deptParams = effectiveDeptId ? [effectiveDeptId] : [];

        // 1. Existing allocations (section_subjects) in this session
        const [allocRows] = await db.query(`
            SELECT ss.section_id, ss.subject_id, COALESCE(ss.allocation_type, 'theory') as allocation_type,
                   ss.teacher_id, t.full_name as teacher_name, t.short_name as teacher_short_name,
                   sec.section_name, sec.student_strength, sec.class_id, sec.mode,
                   (SELECT COUNT(id) FROM sections WHERE class_id = c.id) as total_sections,
                   c.session_id, c.department_id, c.program_name, c.semester, c.term_type,
                   d.name as department_name, d.short_code as department_short_code,
                   s.full_name as subject_name, s.short_code as subject_code, s.subject_type,
                   s.l_credit, s.t_credit, s.p_credit,
                   msgi.group_id as merged_group_id
            FROM section_subjects ss
            JOIN sections sec ON ss.section_id = sec.id
            JOIN classes c ON sec.class_id = c.id
            JOIN subjects s ON ss.subject_id = s.id
            LEFT JOIN departments d ON c.department_id = d.id
            LEFT JOIN teachers t ON ss.teacher_id = t.id
            LEFT JOIN merged_subject_group_items msgi ON msgi.section_id = ss.section_id
                 AND msgi.subject_id = ss.subject_id
                 AND msgi.allocation_type = COALESCE(ss.allocation_type, 'theory')
            WHERE c.session_id = ? AND c.is_active = 1 AND s.is_active = 1
              AND UPPER(TRIM(COALESCE(s.short_code, ''))) NOT IN ('SL', 'LIB', 'REMEDIAL', 'REM', 'ENGAGE')
              ${deptSql}
              ${allocTypeFilter ? ' AND COALESCE(ss.allocation_type, "theory") = ?' : ''}
            ORDER BY d.short_code ASC, s.full_name ASC, c.semester ASC, c.program_name ASC, sec.section_name ASC
        `, allocTypeFilter ? [sessionId, ...deptParams, allocTypeFilter] : [sessionId, ...deptParams]);

        // 2. Also include eligible active class-subject mappings not yet in section_subjects
        const [unallocSubjRows] = await db.query(`
            SELECT sec.id as section_id, s.id as subject_id,
                   s.full_name as subject_name, s.short_code as subject_code, s.subject_type,
                   s.l_credit, s.t_credit, s.p_credit, s.is_elective,
                   sec.section_name, sec.student_strength, sec.class_id, sec.mode,
                   (SELECT COUNT(id) FROM sections WHERE class_id = c.id) as total_sections,
                   c.session_id, c.department_id, c.program_name, c.semester, c.term_type,
                   d.name as department_name, d.short_code as department_short_code
            FROM sections sec
            JOIN classes c ON sec.class_id = c.id
            LEFT JOIN departments d ON c.department_id = d.id
            JOIN subjects s ON s.is_active = 1
                 AND s.department_id = c.department_id
                 AND s.semester = c.semester
                 AND (
                     EXISTS (SELECT 1 FROM subject_section_mapping ssm WHERE ssm.subject_id = s.id AND ssm.section_id = sec.id)
                     OR (
                         NOT EXISTS (SELECT 1 FROM subject_section_mapping ssm2 WHERE ssm2.subject_id = s.id)
                         AND (s.program_name = c.program_name OR s.program_name = CONCAT(c.program_name, ' ', sec.section_name))
                     )
                 )
            WHERE c.session_id = ? AND c.is_active = 1
              AND UPPER(TRIM(COALESCE(s.short_code, ''))) NOT IN ('SL', 'LIB', 'REMEDIAL', 'REM', 'ENGAGE')
              AND (s.is_elective = 0 OR EXISTS (
                  SELECT 1 FROM class_electives ce WHERE ce.class_id = c.id AND ce.subject_id = s.id
              ))
              ${deptSql}
        `, [sessionId, ...deptParams]);

        const candidateMap = new Map();
        allocRows.forEach(row => {
            const key = `${row.section_id}_${row.subject_id}_${row.allocation_type}`;
            candidateMap.set(key, { ...row, has_allocation: true });
        });

        const [existingMergeItems] = await db.query('SELECT group_id, section_id, subject_id, allocation_type FROM merged_subject_group_items');
        const mergeLookup = new Map(existingMergeItems.map(m => [`${m.section_id}_${m.subject_id}_${m.allocation_type}`, m.group_id]));

        unallocSubjRows.forEach(row => {
            const needTypes = [];
            const lt = Number(row.l_credit || 0) + Number(row.t_credit || 0);
            const p = Number(row.p_credit || 0);
            if (lt > 0 || row.subject_type === 'theory') needTypes.push('theory');
            if (p > 0 || row.subject_type === 'lab' || row.subject_type === 'both') needTypes.push('lab');
            if (needTypes.length === 0) needTypes.push(row.subject_type === 'lab' ? 'lab' : 'theory');

            needTypes.forEach(aType => {
                if (allocTypeFilter && aType !== allocTypeFilter) return;
                const key = `${row.section_id}_${row.subject_id}_${aType}`;
                if (!candidateMap.has(key)) {
                    candidateMap.set(key, {
                        ...row,
                        allocation_type: aType,
                        teacher_id: null,
                        teacher_name: null,
                        teacher_short_name: null,
                        merged_group_id: mergeLookup.get(key) || null,
                        has_allocation: false
                    });
                }
            });
        });

        const candidates = Array.from(candidateMap.values()).sort((a, b) => {
            const sCmp = String(a.subject_name || '').localeCompare(String(b.subject_name || ''));
            if (sCmp !== 0) return sCmp;
            const dCmp = String(a.department_short_code || '').localeCompare(String(b.department_short_code || ''));
            if (dCmp !== 0) return dCmp;
            return (Number(a.semester) || 0) - (Number(b.semester) || 0) ||
                String(a.program_name || '').localeCompare(String(b.program_name || '')) ||
                String(a.section_name || '').localeCompare(String(b.section_name || ''));
        });

        res.json({ success: true, data: candidates });
    } catch (error) {
        next(error);
    }
};

// @route   GET /api/subjects/merged-groups?session_id=...&department_id=...
export const getMergedSubjectGroups = async (req, res, next) => {
    try {
        const sessionId = req.query.session_id && req.query.session_id !== 'all' ? parseInt(req.query.session_id, 10) : null;
        const rawDept = req.departmentId ? req.departmentId : req.query.department_id;
        const departmentId = (rawDept && rawDept !== 'all') ? parseInt(rawDept, 10) : null;
        const groups = await fetchMergedSubjectGroups(db, { sessionId, departmentId });
        res.json({ success: true, data: groups });
    } catch (error) {
        next(error);
    }
};

// @route   POST /api/subjects/merge
export const mergeSubjects = async (req, res, next) => {
    const conn = await db.getConnection();
    try {
        await ensureMergedSubjectTables(conn);
        const { items, session_id, group_name } = req.body;
        if (!Array.isArray(items) || items.length < 2) {
            return res.status(400).json({ success: false, message: 'Select at least 2 class-subject entries to merge.' });
        }

        const uniqueSecIds = [...new Set(items.map(i => Number(i.section_id)).filter(Boolean))];
        if (uniqueSecIds.length < 2) {
            return res.status(400).json({ success: false, message: 'Please select at least 2 different classes/sections to merge.' });
        }

        const types = [...new Set(items.map(i => String(i.allocation_type || 'theory').toLowerCase()))];
        if (types.length !== 1 || !['theory', 'lab'].includes(types[0])) {
            return res.status(400).json({ success: false, message: 'All merged entries must have the same type (either all Theory or all Lab).' });
        }
        const allocType = types[0];

        const [secRows] = await conn.query(
            `SELECT sec.id, c.session_id, c.department_id FROM sections sec JOIN classes c ON sec.class_id = c.id WHERE sec.id IN (?) AND c.is_active = 1`,
            [uniqueSecIds]
        );
        if (secRows.length !== uniqueSecIds.length) {
            return res.status(404).json({ success: false, message: 'One or more selected classes/sections were not found.' });
        }
        if (req.departmentId && secRows.some(s => Number(s.department_id) !== Number(req.departmentId))) {
            return res.status(403).json({ success: false, message: 'Forbidden: You can only merge subjects for classes in your department.' });
        }

        const sessIds = [...new Set(secRows.map(s => Number(s.session_id)))];
        if (sessIds.length !== 1) {
            return res.status(400).json({ success: false, message: 'All selected classes must belong to the same Academic Session.' });
        }
        const resolvedSessionId = session_id ? Number(session_id) : sessIds[0];

        for (const it of items) {
            const [existing] = await conn.query(
                `SELECT group_id FROM merged_subject_group_items WHERE section_id = ? AND subject_id = ? AND allocation_type = ? LIMIT 1`,
                [Number(it.section_id), Number(it.subject_id), allocType]
            );
            if (existing.length > 0) {
                return res.status(409).json({
                    success: false,
                    message: 'One or more selected class-subject items are already in a Merged Subject group. Unlink them first before creating a new group.'
                });
            }
        }

        const subjIds = [...new Set(items.map(i => Number(i.subject_id)).filter(Boolean))];
        const [subjRows] = await conn.query(`SELECT full_name, short_code FROM subjects WHERE id IN (?) LIMIT 1`, [subjIds]);
        const defaultName = subjRows[0]
            ? `${subjRows[0].full_name} (${subjRows[0].short_code})`
            : 'Merged Subject';
        const finalGroupName = String(group_name || '').trim().slice(0, 150) || defaultName;

        await conn.beginTransaction();
        const [insGroup] = await conn.query(
            `INSERT INTO merged_subject_groups (session_id, group_name, allocation_type, created_by) VALUES (?, ?, ?, ?)`,
            [resolvedSessionId, finalGroupName, allocType, req.user?.id || null]
        );
        const groupId = insGroup.insertId;

        const values = items.map(it => [groupId, Number(it.section_id), Number(it.subject_id), allocType]);
        await conn.query(
            `INSERT INTO merged_subject_group_items (group_id, section_id, subject_id, allocation_type) VALUES ?`,
            [values]
        );

        await conn.commit();
        res.status(201).json({ success: true, message: 'Subjects merged successfully!', id: groupId });
    } catch (error) {
        await conn.rollback();
        next(error);
    } finally {
        conn.release();
    }
};

// @route   POST /api/subjects/unmerge
export const unmergeSubjects = async (req, res, next) => {
    const conn = await db.getConnection();
    try {
        await ensureMergedSubjectTables(conn);
        const { group_id, item_id } = req.body;
        if (!group_id && !item_id) {
            return res.status(400).json({ success: false, message: 'group_id or item_id is required.' });
        }

        await conn.beginTransaction();
        if (group_id) {
            if (req.departmentId) {
                const [deptCheck] = await conn.query(
                    `SELECT COUNT(*) as cnt FROM merged_subject_group_items msgi JOIN sections sec ON msgi.section_id = sec.id JOIN classes c ON sec.class_id = c.id WHERE msgi.group_id = ? AND c.department_id != ?`,
                    [Number(group_id), Number(req.departmentId)]
                );
                if (Number(deptCheck[0]?.cnt || 0) > 0) {
                    await conn.rollback();
                    return res.status(403).json({ success: false, message: 'Only Super Admin can unmerge cross-department groups.' });
                }
            }
            await conn.query('DELETE FROM merged_subject_group_items WHERE group_id = ?', [Number(group_id)]);
            await conn.query('DELETE FROM merged_subject_groups WHERE id = ?', [Number(group_id)]);
        } else if (item_id) {
            const [itemRows] = await conn.query('SELECT group_id FROM merged_subject_group_items WHERE id = ? LIMIT 1', [Number(item_id)]);
            if (itemRows.length > 0) {
                const gId = itemRows[0].group_id;
                await conn.query('DELETE FROM merged_subject_group_items WHERE id = ?', [Number(item_id)]);
                const [rem] = await conn.query('SELECT COUNT(*) as cnt FROM merged_subject_group_items WHERE group_id = ?', [gId]);
                if (Number(rem[0]?.cnt || 0) < 2) {
                    await conn.query('DELETE FROM merged_subject_group_items WHERE group_id = ?', [gId]);
                    await conn.query('DELETE FROM merged_subject_groups WHERE id = ?', [gId]);
                }
            }
        }
        await conn.commit();
        res.json({ success: true, message: 'Merged subject unlinked successfully.' });
    } catch (error) {
        await conn.rollback();
        next(error);
    } finally {
        conn.release();
    }
};

// @route   POST /api/subjects/merged-groups/save-rooms
export const saveMergedSubjectRooms = async (req, res, next) => {
    const conn = await db.getConnection();
    try {
        await ensureMergedSubjectTables(conn);
        const { allocations } = req.body; // [{ group_id, room_id }]
        if (!Array.isArray(allocations)) {
            return res.status(400).json({ success: false, message: 'Invalid allocations payload.' });
        }

        await conn.beginTransaction();
        for (const item of allocations) {
            const gId = Number(item?.group_id);
            if (!gId) continue;
            const rId = (item.room_id && item.room_id !== 'none') ? Number(item.room_id) : null;
            await conn.query('UPDATE merged_subject_groups SET room_id = ? WHERE id = ?', [rId, gId]);
        }
        await conn.commit();
        res.json({ success: true, message: 'Merged subject room allotments saved successfully!' });
    } catch (error) {
        await conn.rollback();
        next(error);
    } finally {
        conn.release();
    }
};
