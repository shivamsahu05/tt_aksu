import db from '../config/db.js';

// @route   GET /api/holidays
// Fetch holidays with optional filters: session_id, year, department_id
export const getHolidays = async (req, res) => {
    try {
        const { session_id, year, department_id, search } = req.query;

        let query = `
            SELECT h.*, 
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
            query += ' AND h.session_id = ?';
            params.push(session_id);
        }

        if (year) {
            query += ' AND h.year = ?';
            params.push(parseInt(year));
        }

        if (req.user && req.user.role === 'DEPARTMENT_ADMIN') {
            const deptId = req.departmentId || req.user.department_id;
            // Department admin sees universal holidays (NULL) + their own department's holidays
            query += ' AND (h.department_id IS NULL OR h.department_id = ?)';
            params.push(deptId);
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

        query += ' ORDER BY h.holiday_date ASC';

        const [holidays] = await db.query(query, params);

        res.json({ success: true, data: holidays });
    } catch (error) {
        console.error('Error fetching holidays:', error);
        res.status(500).json({ success: false, message: 'Server error while fetching holidays' });
    }
};

// @route   POST /api/holidays
// Create a new holiday
export const createHoliday = async (req, res) => {
    try {
        let { name, session_id, year, holiday_date, department_id, description } = req.body;

        if (!name || !name.trim()) {
            return res.status(400).json({ success: false, message: 'Holiday name is required.' });
        }

        if (!holiday_date) {
            return res.status(400).json({ success: false, message: 'Holiday date is required.' });
        }

        // Default or sanitize session_id
        if (!session_id) {
            const [activeSession] = await db.query('SELECT id FROM academic_sessions WHERE is_active = 1 LIMIT 1');
            if (activeSession.length > 0) {
                session_id = activeSession[0].id;
            } else {
                return res.status(400).json({ success: false, message: 'Academic session is required.' });
            }
        }

        // Default year from holiday_date
        if (!year) {
            const dateParts = holiday_date.split('-');
            year = parseInt(dateParts[0]) || new Date().getFullYear();
        } else {
            year = parseInt(year) || new Date().getFullYear();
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

        // Check duplicate
        let dupQuery = 'SELECT id FROM holidays WHERE session_id = ? AND holiday_date = ?';
        let dupParams = [session_id, holiday_date];
        if (finalDeptId === null) {
            dupQuery += ' AND department_id IS NULL';
        } else {
            dupQuery += ' AND department_id = ?';
            dupParams.push(finalDeptId);
        }

        const [existing] = await db.query(dupQuery, dupParams);
        if (existing.length > 0) {
            return res.status(400).json({ 
                success: false, 
                message: 'A holiday is already declared for this date and department scope.' 
            });
        }

        const createdBy = req.user ? req.user.id : null;

        const [result] = await db.query(`
            INSERT INTO holidays (name, session_id, year, department_id, holiday_date, description, created_by)
            VALUES (?, ?, ?, ?, ?, ?, ?)
        `, [name.trim(), session_id, year, finalDeptId, holiday_date, description?.trim() || null, createdBy]);

        res.status(201).json({
            success: true,
            message: 'Holiday created successfully',
            data: { id: result.insertId }
        });
    } catch (error) {
        console.error('Error creating holiday:', error);
        res.status(500).json({ success: false, message: error.message || 'Server error while creating holiday' });
    }
};

// @route   PUT /api/holidays/:id
// Update an existing holiday
export const updateHoliday = async (req, res) => {
    try {
        const { id } = req.params;
        let { name, session_id, year, holiday_date, department_id, description } = req.body;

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
            if (current.department_id !== userDeptId) {
                return res.status(403).json({ success: false, message: 'Unauthorized to edit holidays of other departments.' });
            }
            department_id = userDeptId;
        }

        if (!name || !name.trim()) {
            return res.status(400).json({ success: false, message: 'Holiday name is required.' });
        }

        if (!holiday_date) {
            return res.status(400).json({ success: false, message: 'Holiday date is required.' });
        }

        if (!year) {
            const dateParts = holiday_date.split('-');
            year = parseInt(dateParts[0]) || current.year;
        } else {
            year = parseInt(year) || current.year;
        }

        let finalDeptId = null;
        if (department_id !== undefined && department_id !== null && department_id !== '' && department_id !== 'null' && department_id !== 'global') {
            const parsed = parseInt(department_id);
            finalDeptId = isNaN(parsed) ? null : parsed;
        }

        // Check duplicate excluding this ID
        let dupQuery = 'SELECT id FROM holidays WHERE session_id = ? AND holiday_date = ? AND id != ?';
        let dupParams = [session_id || current.session_id, holiday_date, id];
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

        await db.query(`
            UPDATE holidays 
            SET name = ?, session_id = ?, year = ?, department_id = ?, holiday_date = ?, description = ?
            WHERE id = ?
        `, [
            name.trim(),
            session_id || current.session_id,
            year,
            finalDeptId,
            holiday_date,
            description?.trim() || null,
            id
        ]);

        res.json({ success: true, message: 'Holiday updated successfully' });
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
            if (current.department_id !== userDeptId) {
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

// @route   GET /api/holidays/check
// Check if a specific date is a holiday
export const checkHoliday = async (req, res) => {
    try {
        const { date, session_id, department_id } = req.query;
        if (!date) {
            return res.status(400).json({ success: false, message: 'Date query param is required' });
        }

        let query = `
            SELECT h.*, s.name as session_name, d.name as department_name
            FROM holidays h
            JOIN academic_sessions s ON h.session_id = s.id
            LEFT JOIN departments d ON h.department_id = d.id
            WHERE h.holiday_date = ?
        `;
        const params = [date];

        if (session_id) {
            query += ' AND h.session_id = ?';
            params.push(session_id);
        }

        let deptId = null;
        if (req.user?.role === 'DEPARTMENT_ADMIN') {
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
