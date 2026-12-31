import db from '../config/db.js';
import fs from 'fs';
import path from 'path';
import { archiveUploadedFile } from '../middlewares/uploadMiddleware.js';
import xlsx from 'xlsx';

const MONTH_MAP = {
    jan: 1, january: 1,
    feb: 2, february: 2,
    mar: 3, march: 3,
    apr: 4, april: 4,
    may: 5,
    jun: 6, june: 6,
    jul: 7, july: 7,
    aug: 8, august: 8,
    sep: 9, sept: 9, september: 9,
    oct: 10, october: 10,
    nov: 11, november: 11,
    dec: 12, december: 12
};

// Normalize date values (YYYY-MM-DD, DD-MM-YYYY, DD/MM/YYYY, DD-MMM-YYYY, or Excel serial) to YYYY-MM-DD without timezone drift
const normalizeDateString = (rawVal) => {
    if (rawVal === undefined || rawVal === null) return null;
    const str = String(rawVal).trim();
    if (!str) return null;

    let y, m, d;

    // 1. Excel serial number
    if (/^\d+(\.\d+)?$/.test(str)) {
        const excelDate = xlsx.SSF.parse_date_code(Number(str));
        if (!excelDate || !excelDate.y || !excelDate.m || !excelDate.d) return null;
        y = excelDate.y;
        m = excelDate.m;
        d = excelDate.d;
    } else {
        // 2. YYYY-MM-DD or YYYY/MM/DD
        let match = str.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})$/);
        if (match) {
            y = parseInt(match[1], 10);
            m = parseInt(match[2], 10);
            d = parseInt(match[3], 10);
        } else {
            // 3. DD-MM-YYYY or DD/MM/YYYY
            match = str.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
            if (match) {
                const p1 = parseInt(match[1], 10);
                const p2 = parseInt(match[2], 10);
                y = parseInt(match[3], 10);
                if (p2 > 12 && p1 <= 12) {
                    // MM/DD/YYYY fallback
                    m = p1;
                    d = p2;
                } else {
                    // Standard DD/MM/YYYY
                    d = p1;
                    m = p2;
                }
            } else {
                // 4. DD-MMM-YYYY / DD MMM YYYY / DD-MMM-YY
                match = str.match(/^(\d{1,2})[\s\-]+([A-Za-z]{3,9})[\s\-]+(\d{2,4})$/);
                if (match) {
                    d = parseInt(match[1], 10);
                    m = MONTH_MAP[match[2].toLowerCase()];
                    y = parseInt(match[3], 10);
                    if (y < 100) y += 2000;
                }
            }
        }
    }

    if (!y || !m || !d) return null;
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
        return null;
    }

    return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
};

// Expand an inclusive YYYY-MM-DD range into an array of YYYY-MM-DD strings
const expandDateRange = (fromStr, toStr) => {
    const [y1, m1, d1] = fromStr.split('-').map(Number);
    const [y2, m2, d2] = toStr.split('-').map(Number);
    const startMs = Date.UTC(y1, m1 - 1, d1);
    const endMs = Date.UTC(y2, m2 - 1, d2);

    if (endMs < startMs) {
        return { error: 'To Date cannot be earlier than From Date.' };
    }

    const diffDays = Math.round((endMs - startMs) / 86400000) + 1;
    if (diffDays > 366) {
        return { error: 'Holiday date range cannot exceed 366 days at once.' };
    }

    const dates = [];
    for (let ms = startMs; ms <= endMs; ms += 86400000) {
        const dt = new Date(ms);
        const yyyy = String(dt.getUTCFullYear()).padStart(4, '0');
        const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
        const dd = String(dt.getUTCDate()).padStart(2, '0');
        dates.push(`${yyyy}-${mm}-${dd}`);
    }
    return { dates };
};

// RFC-4180 CSV line parser that respects quoted fields containing commas
const parseCsvLine = (line) => {
    const result = [];
    let current = '';
    let inQuotes = false;

    for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"') {
            if (inQuotes && line[i + 1] === '"') {
                current += '"';
                i++;
            } else {
                inQuotes = !inQuotes;
            }
        } else if (ch === ',' && !inQuotes) {
            result.push(current.trim());
            current = '';
        } else {
            current += ch;
        }
    }
    result.push(current.trim());
    return result;
};

// @route   GET /api/holidays
// Fetch holidays with optional filters: session_id, year, department_id
export const getHolidays = async (req, res) => {
    try {
        const { session_id, year, department_id, search, is_active } = req.query;

        let query = `
            SELECT h.*, 
                   DATE_FORMAT(h.holiday_date, '%Y-%m-%d') as holiday_date,
                   s.name as session_name,
                   d.name as department_name, 
                   d.short_code as department_code,
                   u.username as creator_username
            FROM holidays h
            JOIN academic_sessions s ON h.session_id = s.id
            LEFT JOIN departments d ON h.department_id = d.id
            LEFT JOIN users u ON h.created_by = u.id
            WHERE 1=1
        `;
        const params = [];

        if (session_id) {
            const [sessRows] = await db.query('SELECT id, name, start_date, end_date FROM academic_sessions WHERE id = ? LIMIT 1', [session_id]);
            if (sessRows.length > 0) {
                const sRow = sessRows[0];
                const sName = String(sRow.name || '').toLowerCase();
                if (/jan|feb|even/.test(sName)) {
                    query += ' AND (h.session_id = ? OR (MONTH(h.holiday_date) >= 1 AND MONTH(h.holiday_date) <= 6))';
                    params.push(session_id);
                } else if (/jul|aug|odd/.test(sName)) {
                    query += ' AND (h.session_id = ? OR (MONTH(h.holiday_date) >= 7 AND MONTH(h.holiday_date) <= 12))';
                    params.push(session_id);
                } else {
                    query += ' AND h.session_id = ?';
                    params.push(session_id);
                }
            } else {
                query += ' AND h.session_id = ?';
                params.push(session_id);
            }
        }

        if (year) {
            const yr = parseInt(year, 10);
            query += ' AND (h.year = ? OR YEAR(h.holiday_date) = ?)';
            params.push(yr, yr);
        }

        if (req.user && (req.user.role === 'DEPARTMENT_ADMIN' || req.user.role === 'FACULTY')) {
            const deptId = req.departmentId || req.user.department_id;
            if (deptId) {
                // Department admin / delegated faculty sees universal holidays (NULL) + their own department's holidays
                query += ' AND (h.department_id IS NULL OR h.department_id = ?)';
                params.push(deptId);
            } else {
                query += ' AND h.department_id IS NULL';
            }
        } else if (department_id !== undefined && department_id !== '') {
            if (department_id === 'null' || department_id === 'global') {
                query += ' AND h.department_id IS NULL';
            } else {
                const parsed = parseInt(department_id);
                if (!isNaN(parsed)) {
                    query += ' AND (h.department_id = ? OR h.department_id IS NULL)';
                    params.push(parsed);
                }
            }
        }

        if (search) {
            query += ' AND (h.name LIKE ? OR h.description LIKE ?)';
            params.push(`%${search}%`, `%${search}%`);
        }

        if (is_active !== undefined && is_active !== '') {
            query += ' AND h.is_active = ?';
            params.push(parseInt(is_active, 10) ? 1 : 0);
        }

        query += ' ORDER BY h.holiday_date ASC';

        const [holidays] = await db.query(query, params);

        res.json({ success: true, data: holidays });
    } catch (error) {
        console.error('Error fetching holidays:', error);
        res.status(500).json({ success: false, message: 'Server error while fetching holidays' });
    }
};

// @route   POST /api/holidays
// Create a new holiday (supports single date or from_date -> to_date range)
export const createHoliday = async (req, res) => {
    try {
        let { name, session_id, year, holiday_date, from_date, to_date, department_id, description, is_active } = req.body;
        const activeVal = is_active !== undefined ? (is_active === false || is_active === 0 || is_active === '0' ? 0 : 1) : 1;

        if (!name || !name.trim()) {
            return res.status(400).json({ success: false, message: 'Holiday name is required.' });
        }

        const rawFrom = from_date || holiday_date;
        const rawTo = to_date || rawFrom;

        if (!rawFrom) {
            return res.status(400).json({ success: false, message: 'Holiday From Date is required.' });
        }

        const normalizedFrom = normalizeDateString(rawFrom);
        const normalizedTo = normalizeDateString(rawTo);
        if (!normalizedFrom || !normalizedTo) {
            return res.status(400).json({ success: false, message: 'Invalid holiday date format. Please use YYYY-MM-DD.' });
        }

        const rangeResult = expandDateRange(normalizedFrom, normalizedTo);
        if (rangeResult.error) {
            return res.status(400).json({ success: false, message: rangeResult.error });
        }
        const dates = rangeResult.dates;

        // Default or sanitize session_id
        if (!session_id) {
            const [activeSession] = await db.query('SELECT id FROM academic_sessions WHERE is_active = 1 LIMIT 1');
            if (activeSession.length > 0) {
                session_id = activeSession[0].id;
            } else {
                return res.status(400).json({ success: false, message: 'Academic session is required.' });
            }
        }

        // Department scoping - ensure null for global/empty, never NaN
        let finalDeptId = null;
        if (department_id !== undefined && department_id !== null && department_id !== '' && department_id !== 'null' && department_id !== 'global') {
            const parsed = parseInt(department_id);
            finalDeptId = isNaN(parsed) ? null : parsed;
        }

        if (req.user && req.user.role === 'DEPARTMENT_ADMIN') {
            finalDeptId = req.departmentId || req.user.department_id || null;
        }

        // Check existing duplicates across all dates in range (year/calendar-wide per department scope)
        let dupQuery = 'SELECT DATE_FORMAT(holiday_date, "%Y-%m-%d") as holiday_date FROM holidays WHERE holiday_date IN (?)';
        let dupParams = [dates];
        if (finalDeptId === null) {
            dupQuery += ' AND department_id IS NULL';
        } else {
            dupQuery += ' AND department_id = ?';
            dupParams.push(finalDeptId);
        }

        const [existing] = await db.query(dupQuery, dupParams);
        const existingSet = new Set(existing.map(r => r.holiday_date));
        const datesToInsert = dates.filter(d => !existingSet.has(d));

        if (datesToInsert.length === 0) {
            return res.status(400).json({
                success: false,
                message: dates.length === 1
                    ? 'A holiday is already declared for this date and department scope.'
                    : 'Holidays are already declared for all dates in this range and department scope.'
            });
        }

        const createdBy = req.user ? req.user.id : null;
        const trimmedName = name.trim();
        const trimmedDesc = description?.trim() || null;

        const insertValues = datesToInsert.map(d => {
            const rowYear = parseInt(d.split('-')[0], 10) || parseInt(year, 10) || new Date().getFullYear();
            return [trimmedName, session_id, rowYear, finalDeptId, d, trimmedDesc, activeVal, createdBy];
        });

        const [result] = await db.query(
            'INSERT INTO holidays (name, session_id, year, department_id, holiday_date, description, is_active, created_by) VALUES ?',
            [insertValues]
        );

        const skippedCount = dates.length - datesToInsert.length;
        let msg = datesToInsert.length === 1
            ? 'Holiday created successfully'
            : `${datesToInsert.length} holiday days created successfully (${normalizedFrom} to ${normalizedTo})`;
        if (skippedCount > 0) {
            msg += ` — ${skippedCount} duplicate date(s) skipped`;
        }

        res.status(201).json({
            success: true,
            message: msg,
            data: {
                id: result.insertId,
                inserted: datesToInsert.length,
                skipped: skippedCount
            }
        });
    } catch (error) {
        console.error('Error creating holiday:', error);
        res.status(500).json({ success: false, message: error.message || 'Server error while creating holiday' });
    }
};

// @route   PUT /api/holidays/:id
// Update an existing holiday (if a To Date > From Date range is supplied, updates current row and adds remaining days)
export const updateHoliday = async (req, res) => {
    try {
        const { id } = req.params;
        let { name, session_id, year, holiday_date, from_date, to_date, department_id, description, is_active } = req.body;

        const [rows] = await db.query('SELECT * FROM holidays WHERE id = ?', [id]);
        if (rows.length === 0) {
            return res.status(404).json({ success: false, message: 'Holiday not found' });
        }
        const current = rows[0];

        // Permissions check for Department Admin
        if (req.user && req.user.role === 'DEPARTMENT_ADMIN') {
            const userDeptId = req.departmentId || req.user.department_id;
            if (current.department_id === null) {
                return res.status(403).json({ success: false, message: 'Department admin cannot edit university-wide holidays.' });
            }
            if (Number(current.department_id) !== Number(userDeptId)) {
                return res.status(403).json({ success: false, message: 'Unauthorized to edit holidays of other departments.' });
            }
            department_id = userDeptId;
        }

        if (!name || !name.trim()) {
            return res.status(400).json({ success: false, message: 'Holiday name is required.' });
        }

        const rawFrom = from_date || holiday_date;
        const rawTo = to_date || rawFrom;

        if (!rawFrom) {
            return res.status(400).json({ success: false, message: 'Holiday From Date is required.' });
        }

        const normalizedFrom = normalizeDateString(rawFrom);
        const normalizedTo = normalizeDateString(rawTo);
        if (!normalizedFrom || !normalizedTo) {
            return res.status(400).json({ success: false, message: 'Invalid holiday date format. Please use YYYY-MM-DD.' });
        }

        const rangeResult = expandDateRange(normalizedFrom, normalizedTo);
        if (rangeResult.error) {
            return res.status(400).json({ success: false, message: rangeResult.error });
        }
        const dates = rangeResult.dates;

        const primaryYear = parseInt(normalizedFrom.split('-')[0], 10) || parseInt(year, 10) || current.year;
        const targetSessionId = session_id || current.session_id;

        let finalDeptId = null;
        if (department_id !== undefined && department_id !== null && department_id !== '' && department_id !== 'null' && department_id !== 'global') {
            const parsed = parseInt(department_id);
            finalDeptId = isNaN(parsed) ? null : parsed;
        }

        // Check duplicate excluding this ID for primary date (calendar-wide per department scope)
        let dupQuery = 'SELECT id FROM holidays WHERE holiday_date = ? AND id != ?';
        let dupParams = [normalizedFrom, id];
        if (finalDeptId === null) {
            dupQuery += ' AND department_id IS NULL';
        } else {
            dupQuery += ' AND department_id = ?';
            dupParams.push(finalDeptId);
        }

        const [dup] = await db.query(dupQuery, dupParams);
        if (dup.length > 0) {
            return res.status(400).json({
                success: false,
                message: 'Another holiday already exists for this date and department scope.'
            });
        }

        const trimmedName = name.trim();
        const trimmedDesc = description?.trim() || null;
        const activeVal = is_active !== undefined
            ? (is_active === false || is_active === 0 || is_active === '0' ? 0 : 1)
            : (current.is_active !== undefined ? current.is_active : 1);

        await db.query(`
            UPDATE holidays 
            SET name = ?, session_id = ?, year = ?, department_id = ?, holiday_date = ?, description = ?, is_active = ?
            WHERE id = ?
        `, [
            trimmedName,
            targetSessionId,
            primaryYear,
            finalDeptId,
            normalizedFrom,
            trimmedDesc,
            activeVal,
            id
        ]);

        // If extended into a multi-day range, add the remaining dates (skipping any duplicates)
        let extraInserted = 0;
        if (dates.length > 1) {
            const extraDates = dates.slice(1);
            let extraDupQuery = 'SELECT DATE_FORMAT(holiday_date, "%Y-%m-%d") as holiday_date FROM holidays WHERE holiday_date IN (?)';
            let extraDupParams = [extraDates];
            if (finalDeptId === null) {
                extraDupQuery += ' AND department_id IS NULL';
            } else {
                extraDupQuery += ' AND department_id = ?';
                extraDupParams.push(finalDeptId);
            }
            const [existingExtra] = await db.query(extraDupQuery, extraDupParams);
            const existingSet = new Set(existingExtra.map(r => r.holiday_date));
            const extraToInsert = extraDates.filter(d => !existingSet.has(d));

            if (extraToInsert.length > 0) {
                const createdBy = req.user ? req.user.id : current.created_by;
                const extraValues = extraToInsert.map(d => [
                    trimmedName,
                    targetSessionId,
                    parseInt(d.split('-')[0], 10) || primaryYear,
                    finalDeptId,
                    d,
                    trimmedDesc,
                    activeVal,
                    createdBy
                ]);
                await db.query(
                    'INSERT INTO holidays (name, session_id, year, department_id, holiday_date, description, is_active, created_by) VALUES ?',
                    [extraValues]
                );
                extraInserted = extraToInsert.length;
            }
        }

        res.json({
            success: true,
            message: extraInserted > 0
                ? `Holiday updated and ${extraInserted} additional day(s) added (${normalizedFrom} to ${normalizedTo})`
                : 'Holiday updated successfully'
        });
    } catch (error) {
        console.error('Error updating holiday:', error);
        res.status(500).json({ success: false, message: error.message || 'Server error while updating holiday' });
    }
};

// @route   DELETE /api/holidays/:id
// Delete a holiday
export const deleteHoliday = async (req, res) => {
    try {
        const { id } = req.params;

        const [rows] = await db.query('SELECT * FROM holidays WHERE id = ?', [id]);
        if (rows.length === 0) {
            return res.status(404).json({ success: false, message: 'Holiday not found' });
        }
        const current = rows[0];

        if (req.user && req.user.role === 'DEPARTMENT_ADMIN') {
            const userDeptId = req.departmentId || req.user.department_id;
            if (current.department_id === null) {
                return res.status(403).json({ success: false, message: 'Department admin cannot delete university-wide holidays.' });
            }
            if (Number(current.department_id) !== Number(userDeptId)) {
                return res.status(403).json({ success: false, message: 'Unauthorized to delete holidays of other departments.' });
            }
        }

        await db.query('DELETE FROM holidays WHERE id = ?', [id]);
        res.json({ success: true, message: 'Holiday deleted successfully' });
    } catch (error) {
        console.error('Error deleting holiday:', error);
        res.status(500).json({ success: false, message: 'Server error while deleting holiday' });
    }
};

// @route   PATCH /api/holidays/:id/toggle
// Toggle Active / Inactive status of a holiday
export const toggleHolidayStatus = async (req, res) => {
    try {
        const { id } = req.params;
        const [rows] = await db.query('SELECT * FROM holidays WHERE id = ?', [id]);
        if (rows.length === 0) {
            return res.status(404).json({ success: false, message: 'Holiday not found' });
        }
        const current = rows[0];

        if (req.user && req.user.role === 'DEPARTMENT_ADMIN') {
            const userDeptId = req.departmentId || req.user.department_id;
            if (current.department_id === null) {
                return res.status(403).json({ success: false, message: 'Department admin cannot modify university-wide holidays.' });
            }
            if (Number(current.department_id) !== Number(userDeptId)) {
                return res.status(403).json({ success: false, message: 'Unauthorized to modify holidays of other departments.' });
            }
        }

        const nextStatus = req.body?.is_active !== undefined
            ? (req.body.is_active === false || req.body.is_active === 0 || req.body.is_active === '0' ? 0 : 1)
            : (current.is_active === 0 ? 1 : 0);

        await db.query('UPDATE holidays SET is_active = ? WHERE id = ?', [nextStatus, id]);

        res.json({
            success: true,
            is_active: nextStatus,
            message: nextStatus ? 'Holiday activated successfully' : 'Holiday marked inactive successfully'
        });
    } catch (error) {
        console.error('Error toggling holiday status:', error);
        res.status(500).json({ success: false, message: 'Server error while updating holiday status' });
    }
};

// @route   GET /api/holidays/check
// Check if a specific date is an active holiday
export const checkHoliday = async (req, res) => {
    try {
        const { date, session_id, department_id } = req.query;
        if (!date) {
            return res.status(400).json({ success: false, message: 'Date query param is required' });
        }

        let query = `
            SELECT h.*, DATE_FORMAT(h.holiday_date, '%Y-%m-%d') as holiday_date, s.name as session_name, d.name as department_name
            FROM holidays h
            LEFT JOIN academic_sessions s ON h.session_id = s.id
            LEFT JOIN departments d ON h.department_id = d.id
            WHERE h.holiday_date = ? AND h.is_active = 1
        `;
        const params = [date];

        let deptId = null;
        if (req.user?.role === 'DEPARTMENT_ADMIN' || req.user?.role === 'FACULTY') {
            deptId = req.departmentId || req.user.department_id || null;
        } else if (department_id && department_id !== 'null' && department_id !== 'global') {
            const parsed = parseInt(department_id);
            deptId = isNaN(parsed) ? null : parsed;
        }

        if (deptId) {
            query += ' AND (h.department_id IS NULL OR h.department_id = ?)';
            params.push(deptId);
        } else {
            query += ' AND h.department_id IS NULL';
        }

        query += ' LIMIT 1';

        const [rows] = await db.query(query, params);

        if (rows.length > 0) {
            return res.json({ success: true, is_holiday: true, holiday: rows[0] });
        }

        res.json({ success: true, is_holiday: false, holiday: null });
    } catch (error) {
        console.error('Error checking holiday date:', error);
        res.status(500).json({ success: false, message: 'Server error while checking holiday' });
    }
};

// @route   GET /api/holidays/download-template
// Download a CSV template for bulk holiday upload (role-aware & supports From-To date ranges)
export const downloadHolidayTemplate = async (req, res) => {
    try {
        const [departments] = await db.query('SELECT id, name, short_code FROM departments ORDER BY name ASC');
        const isDeptAdmin = req.user?.role === 'DEPARTMENT_ADMIN';
        const userDeptId = req.departmentId || req.user?.department_id;

        let csvLines;
        if (isDeptAdmin) {
            const myDept = departments.find(d => Number(d.id) === Number(userDeptId));
            const deptLabel = myDept ? (myDept.short_code || myDept.name) : 'Department-only';
            csvLines = [
                'name,from_date,to_date,department_scope,description',
                `Department Seminar,2026-11-15,2026-11-15,${deptLabel},Single day seminar for ${myDept ? myDept.name : 'your department'}`,
                `Department Workshop,2026-12-10,2026-12-12,${deptLabel},3-day workshop (From-To date range)`,
                `Guest Lecture,2026-09-05,,${deptLabel},Optional to_date (leave blank for single day)`
            ];
        } else {
            const sampleDept = departments[0];
            const sampleDeptCode = sampleDept ? (sampleDept.short_code || sampleDept.name) : 'CSAE';
            const allCodesText = departments.length > 0
                ? departments.map(d => d.short_code || d.name).join(' / ')
                : 'Department Short Code';
            csvLines = [
                'name,from_date,to_date,department_scope,description',
                'Diwali Vacation,2026-10-18,2026-10-22,University-wide,5-day festival vacation for all departments',
                'Republic Day,2026-01-26,2026-01-26,University-wide,Single day national holiday',
                `Department Seminar,2026-11-15,,${sampleDeptCode},Department holiday (use University-wide or dept code: ${allCodesText})`
            ];
        }

        const csvContent = csvLines.join('\r\n');
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', 'attachment; filename="holidays_bulk_template.csv"');
        res.send('\uFEFF' + csvContent); // BOM for Excel UTF-8 compatibility
    } catch (error) {
        console.error('Error downloading holiday template:', error);
        res.status(500).json({ success: false, message: 'Failed to generate template' });
    }
};

// @route   POST /api/holidays/bulk-upload
// Bulk upload holidays from CSV or XLSX file (supports single dates, From-To ranges, and per-row department_scope)
export const bulkUploadHolidays = async (req, res) => {
    const uploadedFilePath = req.file?.path;

    try {
        if (!req.file) {
            return res.status(400).json({ success: false, message: 'No file uploaded.' });
        }

        const { session_id, year, department_id } = req.body;

        // Resolve session_id
        let resolvedSessionId = session_id;
        if (!resolvedSessionId) {
            const [activeSession] = await db.query('SELECT id FROM academic_sessions WHERE is_active = 1 LIMIT 1');
            if (activeSession.length > 0) {
                resolvedSessionId = activeSession[0].id;
            } else {
                return res.status(400).json({ success: false, message: 'Academic session is required.' });
            }
        }

        // Load departments for department_scope lookup
        const [allDepartments] = await db.query('SELECT id, name, short_code FROM departments');
        const deptById = new Map();
        const deptByKey = new Map();
        for (const d of allDepartments) {
            deptById.set(Number(d.id), d);
            if (d.short_code) deptByKey.set(d.short_code.trim().toLowerCase(), d);
            if (d.name) deptByKey.set(d.name.trim().toLowerCase(), d);
            if (d.name && d.short_code) {
                deptByKey.set(`${d.name.trim().toLowerCase()} (${d.short_code.trim().toLowerCase()})`, d);
            }
        }

        const findDepartmentByText = (rawText) => {
            const clean = String(rawText || '').trim().toLowerCase();
            if (!clean) return null;
            if (deptByKey.has(clean)) return deptByKey.get(clean);
            // Try matching short_code inside parentheses e.g. "Computer Science (CSAE)"
            const parenMatch = clean.match(/\(([^)]+)\)\s*$/);
            if (parenMatch && deptByKey.has(parenMatch[1].trim())) {
                return deptByKey.get(parenMatch[1].trim());
            }
            return null;
        };

        const isDeptAdmin = req.user?.role === 'DEPARTMENT_ADMIN';
        const myDeptId = isDeptAdmin ? Number(req.departmentId || req.user?.department_id) : null;
        if (isDeptAdmin && !myDeptId) {
            return res.status(400).json({ success: false, message: 'Department admin account is not linked to a department.' });
        }
        const myDept = myDeptId ? deptById.get(myDeptId) : null;

        // Determine Super Admin dropdown override mode:
        // 'auto' or '' => read per-row department_scope from file
        // 'global' or 'null' => force University-wide (null) for all rows
        // numeric id => force specific department_id for all rows
        let overrideMode = 'auto';
        let forcedDeptId = null;
        if (isDeptAdmin) {
            overrideMode = 'dept_admin';
            forcedDeptId = myDeptId;
        } else if (department_id === 'global' || department_id === 'null') {
            overrideMode = 'forced';
            forcedDeptId = null;
        } else if (department_id && department_id !== 'auto' && department_id !== '') {
            const parsed = parseInt(department_id, 10);
            if (!isNaN(parsed)) {
                overrideMode = 'forced';
                forcedDeptId = parsed;
            }
        }

        // Parse the file (CSV or XLSX)
        const ext = path.extname(req.file.originalname).toLowerCase();
        let rows = [];

        if (ext === '.csv') {
            const fileContent = fs.readFileSync(uploadedFilePath, 'utf-8').replace(/^\uFEFF/, ''); // strip BOM
            const lines = fileContent.split(/\r?\n/).filter(l => l.trim());
            if (lines.length < 2) {
                return res.status(400).json({ success: false, message: 'CSV file is empty or has no data rows.' });
            }

            // Detect header using RFC-4180 CSV parser
            const headers = parseCsvLine(lines[0]).map(h => h.toLowerCase().replace(/^"|"$/g, '').trim());

            const nameIdx = headers.findIndex(h => ['name', 'holiday_name', 'holiday name', 'title'].includes(h));
            const fromIdx = headers.findIndex(h => ['from_date', 'from date', 'start_date', 'start date', 'from', 'holiday_date', 'holiday date', 'date'].includes(h));
            const toIdx = headers.findIndex(h => ['to_date', 'to date', 'end_date', 'end date', 'to'].includes(h));
            const scopeIdx = headers.findIndex(h => ['department_scope', 'department scope', 'department', 'dept', 'scope', 'department_code', 'dept_code'].includes(h));
            const descIdx = headers.findIndex(h => ['description', 'remarks', 'note', 'notes'].includes(h));

            if (nameIdx === -1 || fromIdx === -1) {
                return res.status(400).json({
                    success: false,
                    message: 'Invalid template format. CSV must have "name" and "from_date" (or "holiday_date") columns.'
                });
            }

            for (let i = 1; i < lines.length; i++) {
                const cols = parseCsvLine(lines[i]);
                const name = cols[nameIdx] || '';
                const fromRaw = cols[fromIdx] || '';
                const toRaw = toIdx >= 0 ? (cols[toIdx] || '') : '';
                const scopeRaw = scopeIdx >= 0 ? (cols[scopeIdx] || '') : '';
                const desc = descIdx >= 0 ? (cols[descIdx] || '') : '';
                if (name || fromRaw) {
                    rows.push({ name, from_date: fromRaw, to_date: toRaw || fromRaw, department_scope: scopeRaw, description: desc });
                }
            }
        } else {
            // Parse XLSX / XLS
            const workbook = xlsx.readFile(uploadedFilePath);
            const sheetName = workbook.SheetNames[0];
            const sheet = workbook.Sheets[sheetName];
            const jsonData = xlsx.utils.sheet_to_json(sheet, { defval: '' });

            for (const row of jsonData) {
                const getVal = (...keys) => {
                    for (const k of keys) {
                        const found = Object.keys(row).find(r => r.toLowerCase().trim() === k.toLowerCase());
                        if (found && row[found] !== undefined && row[found] !== '') return String(row[found]).trim();
                    }
                    return '';
                };

                const name = getVal('name', 'holiday_name', 'holiday name', 'title');
                const fromRaw = getVal('from_date', 'from date', 'start_date', 'start date', 'from', 'holiday_date', 'holiday date', 'date');
                const toRaw = getVal('to_date', 'to date', 'end_date', 'end date', 'to');
                const scopeRaw = getVal('department_scope', 'department scope', 'department', 'dept', 'scope', 'department_code', 'dept_code');
                const desc = getVal('description', 'remarks', 'note', 'notes');

                if (name || fromRaw) {
                    rows.push({ name, from_date: fromRaw, to_date: toRaw || fromRaw, department_scope: scopeRaw, description: desc });
                }
            }
        }

        if (rows.length === 0) {
            return res.status(400).json({ success: false, message: 'No valid rows found in the uploaded file.' });
        }

        const isUniversalScopeText = (txt) => ['university-wide', 'university wide', 'university', 'all', 'all departments', 'global'].includes(txt);
        const isGenericDeptText = (txt) => ['department-only', 'department only', 'department', 'dept', 'self', 'my department'].includes(txt);

        // Process rows (expand each From-To range into daily entries)
        const results = { inserted: 0, skipped: 0, errors: [] };
        const createdBy = req.user ? req.user.id : null;
        const filterYear = year && parseInt(year, 10) ? parseInt(year, 10) : null;

        for (const row of rows) {
            try {
                if (!row.name || !row.name.trim()) {
                    results.errors.push({ row: row.from_date || 'Unnamed Row', reason: 'Holiday name is required.' });
                    results.skipped++;
                    continue;
                }
                if (!row.from_date) {
                    results.errors.push({ row: row.name, reason: 'From Date is missing.' });
                    results.skipped++;
                    continue;
                }

                // Resolve target department_id for this row
                let rowDeptId = null;
                const scopeText = String(row.department_scope || '').trim();
                const scopeLower = scopeText.toLowerCase();

                if (overrideMode === 'dept_admin') {
                    if (!scopeText || isGenericDeptText(scopeLower)) {
                        rowDeptId = myDeptId;
                    } else if (isUniversalScopeText(scopeLower)) {
                        results.errors.push({
                            row: row.name,
                            reason: `Department Admin cannot upload University-wide holidays (use "${myDept?.short_code || 'Department-only'}").`
                        });
                        results.skipped++;
                        continue;
                    } else {
                        const matched = findDepartmentByText(scopeText);
                        if (matched && Number(matched.id) === myDeptId) {
                            rowDeptId = myDeptId;
                        } else if (matched) {
                            results.errors.push({
                                row: row.name,
                                reason: `Unauthorized: You can only upload holidays for ${myDept?.short_code || myDept?.name || 'your department'}, not "${scopeText}".`
                            });
                            results.skipped++;
                            continue;
                        } else {
                            results.errors.push({
                                row: row.name,
                                reason: `Invalid department_scope "${scopeText}" for your department (${myDept?.short_code || myDept?.name}).`
                            });
                            results.skipped++;
                            continue;
                        }
                    }
                } else if (overrideMode === 'forced') {
                    rowDeptId = forcedDeptId;
                } else {
                    // Super Admin Auto mode: interpret per-row department_scope
                    if (!scopeText || isUniversalScopeText(scopeLower)) {
                        rowDeptId = null;
                    } else if (isGenericDeptText(scopeLower)) {
                        results.errors.push({
                            row: row.name,
                            reason: 'Ambiguous scope "Department-only": please write the department code/name (e.g. CSAE, AGST) in department_scope, or select a specific Department Scope in the upload dialog.'
                        });
                        results.skipped++;
                        continue;
                    } else {
                        const matched = findDepartmentByText(scopeText);
                        if (!matched) {
                            results.errors.push({
                                row: row.name,
                                reason: `Department "${scopeText}" not found. Use "University-wide" or a valid department code (${allDepartments.map(d => d.short_code).filter(Boolean).join(', ')}).`
                            });
                            results.skipped++;
                            continue;
                        }
                        rowDeptId = Number(matched.id);
                    }
                }

                const normalizedFrom = normalizeDateString(row.from_date);
                const normalizedTo = normalizeDateString(row.to_date || row.from_date);

                if (!normalizedFrom) {
                    results.errors.push({ row: row.name, reason: `Invalid From Date format: "${row.from_date}"` });
                    results.skipped++;
                    continue;
                }
                if (!normalizedTo) {
                    results.errors.push({ row: row.name, reason: `Invalid To Date format: "${row.to_date}"` });
                    results.skipped++;
                    continue;
                }

                const rangeResult = expandDateRange(normalizedFrom, normalizedTo);
                if (rangeResult.error) {
                    results.errors.push({ row: row.name, reason: `${rangeResult.error} (${normalizedFrom} to ${normalizedTo})` });
                    results.skipped++;
                    continue;
                }

                // Filter dates by selected year if provided
                const validDatesForYear = [];
                for (const d of rangeResult.dates) {
                    const rowYear = parseInt(d.split('-')[0], 10);
                    if (filterYear && rowYear !== filterYear) {
                        results.skipped++;
                        results.errors.push({ row: row.name, reason: `Year mismatch: date ${d} is year ${rowYear}, expected ${filterYear}` });
                    } else {
                        validDatesForYear.push(d);
                    }
                }

                if (validDatesForYear.length === 0) continue;

                // Check existing duplicates for this row's dates & resolved department scope (calendar-wide)
                let dupQuery = 'SELECT DATE_FORMAT(holiday_date, "%Y-%m-%d") as holiday_date FROM holidays WHERE holiday_date IN (?)';
                let dupParams = [validDatesForYear];
                if (rowDeptId === null) {
                    dupQuery += ' AND department_id IS NULL';
                } else {
                    dupQuery += ' AND department_id = ?';
                    dupParams.push(rowDeptId);
                }

                const [existing] = await db.query(dupQuery, dupParams);
                const existingSet = new Set(existing.map(r => r.holiday_date));

                const datesToInsert = [];
                for (const d of validDatesForYear) {
                    if (existingSet.has(d)) {
                        results.skipped++;
                        results.errors.push({ row: row.name, reason: `Duplicate: holiday on ${d} already exists.` });
                    } else {
                        datesToInsert.push(d);
                    }
                }

                if (datesToInsert.length > 0) {
                    const trimmedName = row.name.trim();
                    const trimmedDesc = row.description?.trim() || null;
                    const insertValues = datesToInsert.map(d => [
                        trimmedName,
                        resolvedSessionId,
                        parseInt(d.split('-')[0], 10),
                        rowDeptId,
                        d,
                        trimmedDesc,
                        createdBy
                    ]);

                    await db.query(
                        'INSERT INTO holidays (name, session_id, year, department_id, holiday_date, description, created_by) VALUES ?',
                        [insertValues]
                    );
                    results.inserted += datesToInsert.length;
                }
            } catch (rowError) {
                results.skipped++;
                results.errors.push({ row: row.name || 'Unknown', reason: rowError.message });
            }
        }

        // Archive uploaded file for Super Admin backup history
        archiveUploadedFile(req, 'holidays');

        const message = `Bulk upload complete. ${results.inserted} holiday day(s) added, ${results.skipped} skipped.`;
        res.json({ success: true, message, data: results });

    } catch (error) {
        console.error('Error in bulk upload holidays:', error);
        archiveUploadedFile(req, 'holidays_error');
        try { if (uploadedFilePath && fs.existsSync(uploadedFilePath)) fs.unlinkSync(uploadedFilePath); } catch (_) {}
        res.status(500).json({ success: false, message: error.message || 'Server error during bulk upload.' });
    }
};

