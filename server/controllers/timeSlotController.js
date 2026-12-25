import db from '../config/db.js';
import { validationResult } from 'express-validator';

/**
 * Finds departments that currently have active/saved timetable entries affected by a slot change.
 */
const findAffectedTimetableDepts = async ({ timeSlotId = null, departmentId = null } = {}) => {
    if (timeSlotId) {
        const [rows] = await db.query(
            `SELECT DISTINCT d.id, d.name, d.short_code, COALESCE(d.timetable_enabled, 1) as timetable_enabled
             FROM timetable t
             JOIN sections sec ON t.section_id = sec.id
             JOIN classes c ON sec.class_id = c.id
             LEFT JOIN departments d ON c.department_id = d.id
             WHERE t.time_slot_id = ?`,
            [timeSlotId]
        );
        return rows;
    }

    if (departmentId) {
        const [rows] = await db.query(
            `SELECT DISTINCT d.id, d.name, d.short_code, COALESCE(d.timetable_enabled, 1) as timetable_enabled
             FROM timetable t
             JOIN sections sec ON t.section_id = sec.id
             JOIN classes c ON sec.class_id = c.id
             JOIN departments d ON c.department_id = d.id
             WHERE c.department_id = ? AND t.status = 'active'`,
            [departmentId]
        );
        return rows;
    }

    // Global slot added/updated: find departments that actually have active timetable rows
    const [rows] = await db.query(
        `SELECT DISTINCT d.id, d.name, d.short_code, COALESCE(d.timetable_enabled, 1) as timetable_enabled
         FROM timetable t
         JOIN sections sec ON t.section_id = sec.id
         JOIN classes c ON sec.class_id = c.id
         JOIN departments d ON c.department_id = d.id
         WHERE t.status = 'active'`
    );
    return rows;
};

// @route   GET /api/timeslots
export const getTimeSlots = async (req, res, next) => {
    try {
        let query = `
            SELECT ts.*, d.name as department_name, d.short_code as department_code
            FROM time_slots ts
            LEFT JOIN departments d ON ts.department_id = d.id
        `;
        let params = [];

        if (req.user.role === 'DEPARTMENT_ADMIN') {
            query += ' WHERE ts.department_id = ? OR ts.department_id IS NULL';
            params.push(req.user.department_id);
        } else if (req.query.all === 'true') {
            // Return global slots + all department-specific overrides for full Excel export
        } else if (req.query.department_id && req.query.department_id !== 'common') {
            query += ' WHERE ts.department_id = ? OR ts.department_id IS NULL';
            params.push(req.query.department_id);
        } else {
            query += ' WHERE ts.department_id IS NULL';
        }

        query += req.query.all === 'true'
            ? ' ORDER BY ts.department_id IS NULL DESC, d.name ASC, ts.slot_order ASC'
            : ' ORDER BY ts.slot_order ASC';

        const [rows] = await db.query(query, params);

        let finalRows = rows;
        if (req.query.all !== 'true' && (req.user.role === 'DEPARTMENT_ADMIN' || (req.query.department_id && req.query.department_id !== 'common'))) {
            const deptId = req.user.role === 'DEPARTMENT_ADMIN' ? req.user.department_id : req.query.department_id;
            const slotMap = new Map();

            rows.forEach(row => {
                if (!slotMap.has(row.slot_order)) {
                    slotMap.set(row.slot_order, row);
                } else {
                    if (row.department_id == deptId) {
                        slotMap.set(row.slot_order, row);
                    }
                }
            });

            finalRows = Array.from(slotMap.values());
            finalRows.sort((a, b) => a.slot_order - b.slot_order);
        }

        res.json({ success: true, data: finalRows });
    } catch (error) {
        next(error);
    }
};

// @route   POST /api/timeslots
export const createTimeSlot = async (req, res, next) => {
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return res.status(400).json({ success: false, errors: errors.array() });
        }

        const { slot_order, start_time, end_time, slot_type } = req.body;
        let department_id = req.body.department_id || null;

        if (req.user.role === 'DEPARTMENT_ADMIN') {
            department_id = req.user.department_id;
        }

        const queryParams = [slot_order, department_id];
        let existQuery = 'SELECT id FROM time_slots WHERE slot_order = ? AND ';
        if (department_id) {
            existQuery += 'department_id = ?';
        } else {
            existQuery += 'department_id IS NULL';
            queryParams.pop();
        }

        const [existing] = await db.query(existQuery, queryParams);
        if (existing.length > 0) {
            return res.status(409).json({ success: false, message: 'A time slot with this order already exists for this department.' });
        }

        const [result] = await db.query(
            'INSERT INTO time_slots (slot_order, start_time, end_time, slot_type, department_id) VALUES (?, ?, ?, ?, ?)',
            [slot_order, start_time, end_time, slot_type, department_id]
        );

        const affectedDepts = await findAffectedTimetableDepts({ departmentId: department_id || null });

        res.status(201).json({
            success: true,
            message: 'Time slot created successfully',
            id: result.insertId,
            requires_regeneration: affectedDepts.length > 0,
            affected_departments: affectedDepts.map(d => d.short_code || d.name),
        });
    } catch (error) {
        next(error);
    }
};

// @route   PUT /api/timeslots/:id
export const updateTimeSlot = async (req, res, next) => {
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return res.status(400).json({ success: false, errors: errors.array() });
        }

        const { id } = req.params;
        const { slot_order, start_time, end_time, slot_type } = req.body;
        let department_id = req.body.department_id || null;

        if (req.user.role === 'DEPARTMENT_ADMIN') {
            department_id = req.user.department_id;
        }

        const queryParams = [slot_order, id];
        let existQuery = 'SELECT id FROM time_slots WHERE slot_order = ? AND id != ? AND ';
        if (department_id) {
            existQuery += 'department_id = ?';
            queryParams.push(department_id);
        } else {
            existQuery += 'department_id IS NULL';
        }

        const [existing] = await db.query(existQuery, queryParams);
        if (existing.length > 0) {
            return res.status(409).json({ success: false, message: 'A time slot with this order already exists for this department.' });
        }

        const updateParams = [slot_order, start_time, end_time, slot_type, department_id, id];
        let updateQuery = 'UPDATE time_slots SET slot_order = ?, start_time = ?, end_time = ?, slot_type = ?, department_id = ? WHERE id = ?';

        if (req.user.role === 'DEPARTMENT_ADMIN') {
            updateQuery += ' AND department_id = ?';
            updateParams.push(req.user.department_id);
        }

        const [result] = await db.query(updateQuery, updateParams);

        if (result.affectedRows === 0) {
            return res.status(404).json({ success: false, message: 'Time slot not found' });
        }

        const bySlot = await findAffectedTimetableDepts({ timeSlotId: id });
        const byDept = department_id ? await findAffectedTimetableDepts({ departmentId: department_id }) : [];
        const mergedMap = new Map();
        [...bySlot, ...byDept].forEach(d => {
            if (d?.id) mergedMap.set(Number(d.id), d.short_code || d.name);
        });
        const affectedNames = Array.from(mergedMap.values());

        res.json({
            success: true,
            message: 'Time slot updated successfully',
            requires_regeneration: affectedNames.length > 0,
            affected_departments: affectedNames,
        });
    } catch (error) {
        next(error);
    }
};

// @route   DELETE /api/timeslots/:id
export const deleteTimeSlot = async (req, res, next) => {
    let connection;
    try {
        const { id } = req.params;

        const [slotRows] = await db.query('SELECT * FROM time_slots WHERE id = ? LIMIT 1', [id]);
        if (slotRows.length === 0) {
            return res.status(404).json({ success: false, message: 'Time slot not found' });
        }
        const slot = slotRows[0];

        if (req.user.role === 'DEPARTMENT_ADMIN' && Number(slot.department_id) !== Number(req.user.department_id)) {
            return res.status(403).json({ success: false, message: 'Forbidden. Cannot delete global or another department time slot.' });
        }

        // Check if any department's timetable references this slot
        const refDepts = await findAffectedTimetableDepts({ timeSlotId: id });
        const activeTTDepts = refDepts.filter(d => Number(d.timetable_enabled) === 1);
        const offTTDepts = refDepts.filter(d => Number(d.timetable_enabled) === 0);

        if (activeTTDepts.length > 0) {
            const deptList = activeTTDepts.map(d => d.short_code || d.name || `Dept #${d.id}`).join(', ');
            return res.status(409).json({
                success: false,
                active_tt_blocked: true,
                active_departments: activeTTDepts.map(d => d.short_code || d.name),
                message: `Cannot delete time slot because active timetable(s) of [${deptList}] are currently using it. Turn TT OFF for those department(s) in Timetable Manager first.`
            });
        }

        // All referencing timetables (if any) belong to TT-OFF departments -> allow deletion safely inside a transaction
        connection = await db.getConnection();
        await connection.beginTransaction();

        await connection.query('DELETE FROM teacher_availability WHERE time_slot_id = ?', [id]);
        await connection.query('DELETE FROM timetable WHERE time_slot_id = ?', [id]);

        const [delRes] = await connection.query('DELETE FROM time_slots WHERE id = ?', [id]);
        if (delRes.affectedRows === 0) {
            await connection.rollback();
            return res.status(404).json({ success: false, message: 'Time slot not found' });
        }

        await connection.commit();

        // Also check if the slot's department (or TT-OFF depts) still has remaining generated timetable rows needing regeneration
        let remainingDeptNames = offTTDepts.map(d => d.short_code || d.name).filter(Boolean);
        if (remainingDeptNames.length === 0 && slot.department_id) {
            const deptAffected = await findAffectedTimetableDepts({ departmentId: slot.department_id });
            remainingDeptNames = deptAffected.map(d => d.short_code || d.name).filter(Boolean);
        }

        const requiresRegen = remainingDeptNames.length > 0;
        return res.json({
            success: true,
            message: requiresRegen
                ? `Time slot deleted. Existing entries for that slot were cleared for TT-OFF department(s). Please re-generate timetable.`
                : 'Time slot deleted successfully',
            requires_regeneration: requiresRegen,
            affected_departments: remainingDeptNames,
        });
    } catch (error) {
        if (connection) await connection.rollback().catch(() => {});
        if (error.code === 'ER_ROW_IS_REFERENCED_2') {
            return res.status(409).json({ success: false, message: 'Cannot delete time slot because it is referenced by another record.' });
        }
        next(error);
    } finally {
        if (connection) connection.release();
    }
};
