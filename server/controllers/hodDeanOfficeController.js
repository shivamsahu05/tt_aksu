import db from '../config/db.js';
import { validationResult } from 'express-validator';
import fs from 'fs';
import * as xlsx from 'xlsx';
import { archiveUploadedFile } from '../middlewares/uploadMiddleware.js';

xlsx.set_fs(fs);

const normalizeOfficeRole = (raw) => {
    const val = String(raw || '').trim();
    if (!val) return 'HOD';
    const lower = val.toLowerCase().replace(/\s+/g, ' ');
    if ((lower.includes('hod') && (lower.includes('dean') || lower.includes('deen'))) || lower === 'both') {
        return 'HOD / Dean';
    }
    if (lower === 'dean' || lower === 'deen' || lower.includes('dean') || lower.includes('deen')) {
        return 'Dean';
    }
    if (lower === 'hod' || lower.includes('head of')) {
        return 'HOD';
    }
    if (lower.includes('director')) {
        return 'Director';
    }
    return val.slice(0, 50);
};

const formatBlockName = (raw) => {
    const cleaned = String(raw || '').trim().replace(/\s+/g, ' ');
    if (!cleaned) return '';
    return cleaned
        .split(' ')
        .map(w => (/^(it|cs|ai|rd)$/i.test(w) ? w.toUpperCase() : w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()))
        .join(' ');
};

const formatRoomToken = (raw) => {
    const cleaned = String(raw || '').trim().replace(/\s+/g, ' ');
    if (!cleaned) return '';
    if (/^[a-z]{1,2}[-]?\d+[a-z]?(\([a-z0-9]+\))?$/i.test(cleaned)) {
        return cleaned.toUpperCase();
    }
    return cleaned;
};

const BLOCK_PHRASE = '(?:[a-z0-9]{1,8}\\s+block|block\\s*[a-z0-9]{1,8}|main\\s+building|academic\\s+block|admin(?:istrative)?\\s+block|central\\s+block|library\\s+block|workshop(?:\\s+block)?)';

const parseRoomAndBlock = (rawRoom, rawBlock) => {
    const roomInput = String(rawRoom || '').trim().replace(/\s+/g, ' ');
    const explicitBlock = formatBlockName(rawBlock || '');

    if (!roomInput && !explicitBlock) {
        return { roomNo: null, buildingName: null };
    }
    if (!roomInput && explicitBlock) {
        return { roomNo: explicitBlock.slice(0, 100), buildingName: explicitBlock.slice(0, 100) };
    }

    let extractedBlock = '';
    let extractedRoom = roomInput;

    // 1. "Room (Block)" e.g. "A2 (E Block)" or "E-101 (E Block)"
    const parenMatch = roomInput.match(/^(.+?)\s*\(([^)]+)\)\s*$/);
    if (parenMatch) {
        const inner = parenMatch[2].trim();
        if (/block|building|wing|floor/i.test(inner)) {
            extractedRoom = parenMatch[1].trim();
            extractedBlock = inner;
        }
    }

    // 2. "E Block in B13" or "B13 in E Block"
    if (!extractedBlock) {
        const inPrefixRe = new RegExp(`^(${BLOCK_PHRASE})\\s+in\\s+(.+)$`, 'i');
        const mPrefix = roomInput.match(inPrefixRe);
        if (mPrefix) {
            extractedBlock = mPrefix[1];
            extractedRoom = mPrefix[2];
        } else {
            const inSuffixRe = new RegExp(`^(.+?)\\s+in\\s+(${BLOCK_PHRASE})$`, 'i');
            const mSuffix = roomInput.match(inSuffixRe);
            if (mSuffix) {
                extractedRoom = mSuffix[1];
                extractedBlock = mSuffix[2];
            }
        }
    }

    // 3. "E Block - A2" or "E Block : A2"
    if (!extractedBlock) {
        const prefixRe = new RegExp(`^(${BLOCK_PHRASE})\\s*[-–:|/]\\s*(.+)$`, 'i');
        const m = roomInput.match(prefixRe);
        if (m) {
            extractedBlock = m[1];
            extractedRoom = m[2];
        }
    }

    // 4. "A2 - E Block"
    if (!extractedBlock) {
        const suffixRe = new RegExp(`^(.+?)\\s*[-–:|/]\\s*(${BLOCK_PHRASE})$`, 'i');
        const m = roomInput.match(suffixRe);
        if (m) {
            extractedRoom = m[1];
            extractedBlock = m[2];
        }
    }

    // 5. Space-separated: "D block d2" / "E Block B13"
    if (!extractedBlock) {
        const spaceRe = new RegExp(`^(${BLOCK_PHRASE})\\s+(.+)$`, 'i');
        const m = roomInput.match(spaceRe);
        if (m) {
            extractedBlock = m[1];
            extractedRoom = m[2];
        }
    }

    const finalBlock = formatBlockName(extractedBlock || explicitBlock);
    const finalRoom = formatRoomToken(extractedRoom);
    const displayRoomNo = finalBlock && finalRoom
        ? `${finalBlock} - ${finalRoom}`
        : (finalRoom || finalBlock || null);

    return {
        roomNo: displayRoomNo ? displayRoomNo.slice(0, 100) : null,
        buildingName: finalBlock ? finalBlock.slice(0, 100) : null
    };
};

// @route   GET /api/hod-dean-offices
export const getHodDeanOffices = async (req, res, next) => {
    try {
        const page = parseInt(req.query.page, 10) || 1;
        const limit = parseInt(req.query.limit, 10) || 25;
        const search = (req.query.search || '').trim();
        const roleFilter = (req.query.office_role || '').trim();
        const departmentFilter = req.query.department_id || '';
        const buildingFilter = (req.query.building || '').trim();
        const offset = (page - 1) * limit;

        let baseWhere = 'WHERE 1=1';
        const params = [];

        if (departmentFilter) {
            baseWhere += ' AND h.department_id = ?';
            params.push(departmentFilter);
        }

        if (buildingFilter) {
            baseWhere += ' AND (LOWER(h.building_name) = LOWER(?) OR LOWER(h.room_no) LIKE LOWER(?))';
            params.push(buildingFilter, `%${buildingFilter}%`);
        }

        if (roleFilter) {
            if (roleFilter === 'HOD') {
                baseWhere += " AND (LOWER(h.office_role) LIKE '%hod%')";
            } else if (roleFilter === 'Dean') {
                baseWhere += " AND (LOWER(h.office_role) LIKE '%dean%' OR LOWER(h.office_role) LIKE '%deen%')";
            } else {
                baseWhere += ' AND h.office_role = ?';
                params.push(roleFilter);
            }
        }

        if (search) {
            baseWhere += ` AND (
                h.name LIKE ? OR
                h.designation LIKE ? OR
                h.office_role LIKE ? OR
                h.department_code LIKE ? OR
                h.intercom LIKE ? OR
                h.room_no LIKE ? OR
                d.name LIKE ? OR
                d.short_code LIKE ?
            )`;
            const like = `%${search}%`;
            params.push(like, like, like, like, like, like, like, like);
        }

        const countSql = `
            SELECT COUNT(*) as total,
                   SUM(CASE WHEN LOWER(h.office_role) LIKE '%dean%' OR LOWER(h.office_role) LIKE '%deen%' THEN 1 ELSE 0 END) as dean_count,
                   SUM(CASE WHEN LOWER(h.office_role) LIKE '%hod%' THEN 1 ELSE 0 END) as hod_count,
                   SUM(CASE WHEN h.is_active = 1 THEN 1 ELSE 0 END) as active_count,
                   COUNT(DISTINCT COALESCE(NULLIF(h.department_code, ''), CAST(h.department_id AS CHAR))) as dept_count
            FROM hod_dean_offices h
            LEFT JOIN departments d ON h.department_id = d.id
            ${baseWhere}
        `;
        const [[statsRow]] = await db.query(countSql, params);
        const totalRows = parseInt(statsRow?.total || 0, 10);

        const dataSql = `
            SELECT h.*,
                   d.name as department_name,
                   COALESCE(NULLIF(h.department_code, ''), d.short_code) as display_department_code
            FROM hod_dean_offices h
            LEFT JOIN departments d ON h.department_id = d.id
            ${baseWhere}
            ORDER BY COALESCE(NULLIF(h.department_code, ''), d.short_code, 'ZZZ') ASC,
                     CASE WHEN LOWER(h.office_role) LIKE '%dean%' THEN 0 ELSE 1 END ASC,
                     h.name ASC
            LIMIT ? OFFSET ?
        `;
        const [rows] = await db.query(dataSql, [...params, limit, offset]);

        res.json({
            success: true,
            data: rows,
            stats: {
                total: totalRows,
                dean_count: parseInt(statsRow?.dean_count || 0, 10),
                hod_count: parseInt(statsRow?.hod_count || 0, 10),
                active_count: parseInt(statsRow?.active_count || 0, 10),
                dept_count: parseInt(statsRow?.dept_count || 0, 10)
            },
            pagination: {
                page,
                limit,
                totalRows,
                totalPages: Math.max(1, Math.ceil(totalRows / limit))
            }
        });
    } catch (error) {
        next(error);
    }
};

// @route   POST /api/hod-dean-offices
export const createHodDeanOffice = async (req, res, next) => {
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return res.status(400).json({ success: false, errors: errors.array() });
        }

        const { department_id, department_code, name, designation, office_role, intercom, room_no, building_name, is_active } = req.body;

        let finalDeptId = req.departmentId ? parseInt(req.departmentId, 10) : (department_id ? parseInt(department_id, 10) : null);
        let finalDeptCode = (department_code || '').trim();

        if (finalDeptId) {
            const [depts] = await db.query('SELECT id, short_code FROM departments WHERE id = ?', [finalDeptId]);
            if (depts.length > 0 && !finalDeptCode) {
                finalDeptCode = depts[0].short_code || '';
            }
        } else if (finalDeptCode) {
            const [depts] = await db.query('SELECT id, short_code FROM departments WHERE LOWER(short_code) = LOWER(?) OR LOWER(name) = LOWER(?) LIMIT 1', [finalDeptCode, finalDeptCode]);
            if (depts.length > 0) {
                finalDeptId = depts[0].id;
                finalDeptCode = depts[0].short_code || finalDeptCode;
            }
        }

        const cleanName = String(name || '').trim();
        const cleanRole = normalizeOfficeRole(office_role);
        const cleanDesig = designation ? String(designation).trim().slice(0, 120) : null;
        const cleanIntercom = intercom ? String(intercom).trim().slice(0, 50) : null;
        const { roomNo: cleanRoom, buildingName: cleanBuilding } = parseRoomAndBlock(room_no, building_name);
        const activeVal = is_active !== undefined ? (is_active ? 1 : 0) : 1;

        const [result] = await db.query(
            `INSERT INTO hod_dean_offices (department_id, department_code, name, designation, office_role, intercom, room_no, building_name, is_active)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [finalDeptId, finalDeptCode || null, cleanName, cleanDesig, cleanRole, cleanIntercom, cleanRoom, cleanBuilding, activeVal]
        );

        res.status(201).json({ success: true, message: 'HOD / Dean office record added successfully', id: result.insertId });
    } catch (error) {
        next(error);
    }
};

// @route   PUT /api/hod-dean-offices/:id
export const updateHodDeanOffice = async (req, res, next) => {
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return res.status(400).json({ success: false, errors: errors.array() });
        }

        const { id } = req.params;
        const [existing] = await db.query('SELECT * FROM hod_dean_offices WHERE id = ?', [id]);
        if (existing.length === 0) {
            return res.status(404).json({ success: false, message: 'Record not found' });
        }
        if (req.departmentId && Number(existing[0].department_id) !== Number(req.departmentId)) {
            return res.status(403).json({ success: false, message: 'Access denied to another department record' });
        }

        const { department_id, department_code, name, designation, office_role, intercom, room_no, building_name, is_active } = req.body;
        let finalDeptId = req.departmentId ? parseInt(req.departmentId, 10) : (department_id ? parseInt(department_id, 10) : null);
        let finalDeptCode = (department_code || '').trim();

        if (finalDeptId) {
            const [depts] = await db.query('SELECT id, short_code FROM departments WHERE id = ?', [finalDeptId]);
            if (depts.length > 0 && !finalDeptCode) {
                finalDeptCode = depts[0].short_code || '';
            }
        } else if (finalDeptCode) {
            const [depts] = await db.query('SELECT id, short_code FROM departments WHERE LOWER(short_code) = LOWER(?) OR LOWER(name) = LOWER(?) LIMIT 1', [finalDeptCode, finalDeptCode]);
            if (depts.length > 0) {
                finalDeptId = depts[0].id;
                finalDeptCode = depts[0].short_code || finalDeptCode;
            }
        }

        const cleanName = String(name || '').trim();
        const cleanRole = normalizeOfficeRole(office_role);
        const cleanDesig = designation ? String(designation).trim().slice(0, 120) : null;
        const cleanIntercom = intercom ? String(intercom).trim().slice(0, 50) : null;
        const { roomNo: cleanRoom, buildingName: cleanBuilding } = parseRoomAndBlock(room_no, building_name);
        const activeVal = is_active !== undefined ? (is_active ? 1 : 0) : 1;

        await db.query(
            `UPDATE hod_dean_offices
             SET department_id = ?, department_code = ?, name = ?, designation = ?, office_role = ?, intercom = ?, room_no = ?, building_name = ?, is_active = ?
             WHERE id = ?`,
            [finalDeptId, finalDeptCode || null, cleanName, cleanDesig, cleanRole, cleanIntercom, cleanRoom, cleanBuilding, activeVal, id]
        );

        res.json({ success: true, message: 'HOD / Dean office record updated successfully' });
    } catch (error) {
        next(error);
    }
};

// @route   DELETE /api/hod-dean-offices/:id
export const deleteHodDeanOffice = async (req, res, next) => {
    try {
        const { id } = req.params;
        const [existing] = await db.query('SELECT id, department_id FROM hod_dean_offices WHERE id = ?', [id]);
        if (existing.length === 0) {
            return res.status(404).json({ success: false, message: 'Record not found' });
        }
        if (req.departmentId && Number(existing[0].department_id) !== Number(req.departmentId)) {
            return res.status(403).json({ success: false, message: 'Access denied to another department record' });
        }
        await db.query('DELETE FROM hod_dean_offices WHERE id = ?', [id]);
        res.json({ success: true, message: 'Record deleted successfully' });
    } catch (error) {
        next(error);
    }
};

// @route   PATCH /api/hod-dean-offices/:id/toggle-status
export const toggleHodDeanStatus = async (req, res, next) => {
    try {
        const { id } = req.params;
        const [existing] = await db.query('SELECT id, is_active FROM hod_dean_offices WHERE id = ?', [id]);
        if (existing.length === 0) {
            return res.status(404).json({ success: false, message: 'Record not found' });
        }
        const nextStatus = Number(existing[0].is_active) === 1 ? 0 : 1;
        await db.query('UPDATE hod_dean_offices SET is_active = ? WHERE id = ?', [nextStatus, id]);
        res.json({ success: true, is_active: nextStatus, message: `Office marked as ${nextStatus ? 'Active' : 'Inactive'}` });
    } catch (error) {
        next(error);
    }
};

// @route   POST /api/hod-dean-offices/bulk-delete
export const bulkDeleteHodDeanOffices = async (req, res, next) => {
    try {
        const { ids } = req.body;
        if (!Array.isArray(ids) || ids.length === 0) {
            return res.status(400).json({ success: false, message: 'No records selected' });
        }
        const cleanIds = ids.map(Number).filter(id => !isNaN(id) && id > 0);
        if (cleanIds.length === 0) {
            return res.status(400).json({ success: false, message: 'Invalid record IDs' });
        }
        const placeholders = cleanIds.map(() => '?').join(',');
        let sql = `DELETE FROM hod_dean_offices WHERE id IN (${placeholders})`;
        const params = [...cleanIds];
        if (req.departmentId) {
            sql += ' AND department_id = ?';
            params.push(req.departmentId);
        }
        const [result] = await db.query(sql, params);
        res.json({ success: true, message: `Deleted ${result.affectedRows} record(s).` });
    } catch (error) {
        next(error);
    }
};

// @route   POST /api/hod-dean-offices/bulk
export const bulkUploadHodDeanOffices = async (req, res, next) => {
    try {
        if (!req.file) {
            return res.status(400).json({ success: false, message: 'No file uploaded' });
        }

        let results = [];
        const errors = [];

        try {
            const workbook = xlsx.readFile(req.file.path);
            const sheetName = workbook.SheetNames[0];
            results = xlsx.utils.sheet_to_json(workbook.Sheets[sheetName], { defval: '' });
        } catch (e) {
            if (fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
            return res.status(400).json({ success: false, message: 'Failed to parse CSV/Excel file.' });
        }

        const [depts] = await db.query('SELECT id, name, short_code FROM departments');
        const deptMap = {};
        const deptById = {};
        depts.forEach(d => {
            deptById[d.id] = d;
            if (d.short_code) deptMap[d.short_code.trim().toLowerCase()] = d;
            if (d.name) deptMap[d.name.trim().toLowerCase()] = d;
            if (d.short_code) deptMap[d.short_code.trim().toLowerCase().replace(/[^a-z0-9]/g, '')] = d;
            if (d.name) deptMap[d.name.trim().toLowerCase().replace(/[^a-z0-9]/g, '')] = d;
        });

        let inserted = 0;
        let skipped = 0;

        const pickVal = (normRow, aliases) => {
            for (const key of aliases) {
                if (normRow[key] !== undefined && normRow[key] !== '') return normRow[key];
            }
            return '';
        };

        for (let i = 0; i < results.length; i++) {
            const rawRow = results[i];
            const rowIndex = i + 2;

            try {
                const normRow = {};
                Object.keys(rawRow).forEach(k => {
                    normRow[String(k || '').trim().toLowerCase().replace(/\s+/g, ' ')] = String(rawRow[k] ?? '').trim();
                });

                // Skip completely blank rows
                if (Object.values(normRow).every(v => !v)) {
                    continue;
                }

                const rawDeptCode = pickVal(normRow, ['department code', 'dept code', 'department', 'dept', 'department_code']);
                const name = pickVal(normRow, ['name', 'full name', 'hod / dean name', 'dean / hod name', 'faculty name']);
                const designation = pickVal(normRow, ['designation', 'post', 'title']);
                const rawRole = pickVal(normRow, ['dean / hod', 'dean/hod', 'hod / dean', 'hod/dean', 'deen / hod', 'deen/hod', 'role', 'office role', 'office_role']);
                const intercom = pickVal(normRow, ['intercom', 'intercom no', 'ext', 'extension', 'phone', 'dntercom']);
                const rawRoom = pickVal(normRow, ['room no (block in room name)', 'room no (with block)', 'room no (block)', 'room no', 'room number', 'room', 'office room', 'room_no']);
                const rawBlock = pickVal(normRow, ['block', 'building', 'building_name', 'block name']);

                if (!name) {
                    errors.push(`Row ${rowIndex}: Missing required 'Name'.`);
                    continue;
                }

                let deptId = null;
                let finalDeptCode = rawDeptCode;

                if (rawDeptCode) {
                    const matched = deptMap[rawDeptCode.toLowerCase()] || deptMap[rawDeptCode.toLowerCase().replace(/[^a-z0-9]/g, '')];
                    if (matched) {
                        deptId = matched.id;
                        finalDeptCode = matched.short_code || rawDeptCode;
                    }
                }

                const cleanRole = normalizeOfficeRole(rawRole);
                const { roomNo: finalRoomNo, buildingName: finalBuilding } = parseRoomAndBlock(rawRoom, rawBlock);

                // Avoid duplicate exact entry
                const [existing] = await db.query(
                    `SELECT id FROM hod_dean_offices
                     WHERE LOWER(name) = LOWER(?) AND LOWER(office_role) = LOWER(?) AND COALESCE(LOWER(department_code), '') = COALESCE(LOWER(?), '')
                     LIMIT 1`,
                    [name, cleanRole, finalDeptCode || '']
                );
                if (existing.length > 0) {
                    errors.push(`Row ${rowIndex}: Record for '${name}' (${cleanRole}) in '${finalDeptCode || 'General'}' already exists.`);
                    skipped++;
                    continue;
                }

                await db.query(
                    `INSERT INTO hod_dean_offices (department_id, department_code, name, designation, office_role, intercom, room_no, building_name, is_active)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)`,
                    [deptId, finalDeptCode || null, name, designation || null, cleanRole, intercom || null, finalRoomNo, finalBuilding]
                );
                inserted++;
            } catch (err) {
                errors.push(`Row ${rowIndex}: Server error - ${err.message}`);
            }
        }

        archiveUploadedFile(req, 'hod_dean_offices');

        res.json({
            success: true,
            summary: { total: results.length, inserted, skipped, errors: errors.length },
            message: `Bulk upload complete. Added ${inserted} HOD / Dean office record(s).`,
            errors: errors.length > 0 ? errors : null
        });
    } catch (error) {
        archiveUploadedFile(req, 'hod_dean_offices_error');
        next(error);
    }
};
