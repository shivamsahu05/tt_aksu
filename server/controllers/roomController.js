import db from '../config/db.js';
import { validationResult } from 'express-validator';
import { fetchAllBuildingsWithUsage } from './buildingController.js';

const findOrCreateBuildingId = async (buildingInput) => {
    const buildingName = String(buildingInput || '').replace(/\s+/g, ' ').trim() || 'Main Block';
    const [existingBuilding] = await db.query(
        'SELECT id FROM buildings WHERE LOWER(TRIM(name)) = LOWER(?) LIMIT 1',
        [buildingName]
    );
    if (existingBuilding.length > 0) {
        return existingBuilding[0].id;
    }
    const [bRes] = await db.query('INSERT INTO buildings (name) VALUES (?)', [buildingName]);
    return bRes.insertId;
};

const normalizeFloorLabel = (rawFloor) => {
    const clean = String(rawFloor ?? '').replace(/\s+/g, ' ').trim();
    if (!clean || ['-', 'na', 'n/a', 'null', 'nil', 'none'].includes(clean.toLowerCase())) return null;
    const lower = clean.toLowerCase();
    if (/^(0|gf|g|ground(\s*floor)?|gf\s*-\s*ground(\s*floor)?)$/.test(lower)) return 'Ground Floor';
    if (/^(1|ff|1st(\s*floor)?|first(\s*floor)?|ff\s*-\s*first(\s*floor)?)$/.test(lower)) return 'First Floor';
    if (/^(2|sf|2nd(\s*floor)?|second(\s*floor)?|sf\s*-\s*second(\s*floor)?)$/.test(lower)) return 'Second Floor';
    if (/^(3|tf|3rd(\s*floor)?|third(\s*floor)?|tf\s*-\s*third(\s*floor)?)$/.test(lower)) return 'Third Floor';
    if (/^(4|4f|4th(\s*floor)?|fourth(\s*floor)?|4f\s*-\s*fourth(\s*floor)?)$/.test(lower)) return 'Fourth Floor';
    if (/^(5|5f|5th(\s*floor)?|fifth(\s*floor)?|5f\s*-\s*fifth(\s*floor)?)$/.test(lower)) return 'Fifth Floor';
    if (/^(6|6f|6th(\s*floor)?|sixth(\s*floor)?|6f\s*-\s*sixth(\s*floor)?)$/.test(lower)) return 'Sixth Floor';
    if (/^(basement|b|bf|lgf|bf\s*-\s*basement)$/.test(lower)) return 'Basement';
    return clean.slice(0, 20);
};

const normalizeDeptIds = (body, reqDepartmentId) => {
    if (body.is_shared === true || body.is_shared === 1 || body.is_shared === 'true') {
        return [];
    }
    let parsed = [];
    if (Array.isArray(body.department_ids)) {
        const hasSharedMarker = body.department_ids.some(v => {
            const raw = typeof v === 'object' && v !== null ? (v.value ?? v.id) : v;
            return String(raw).toUpperCase() === 'SHARED';
        });
        if (hasSharedMarker) return [];
        parsed = body.department_ids
            .map(v => parseInt(typeof v === 'object' && v !== null ? (v.value ?? v.id) : v, 10))
            .filter(id => !isNaN(id) && id > 0);
    } else if (body.department_id !== undefined && body.department_id !== null && body.department_id !== '') {
        if (String(body.department_id).toUpperCase() === 'SHARED') return [];
        const single = parseInt(body.department_id, 10);
        if (!isNaN(single) && single > 0) parsed = [single];
    }
    const unique = [...new Set(parsed)];
    if (reqDepartmentId && unique.length > 0) {
        const ownId = parseInt(reqDepartmentId, 10);
        if (!isNaN(ownId) && ownId > 0 && !unique.includes(ownId)) {
            return [ownId, ...unique];
        }
    }
    return unique;
};

const syncRoomDepartments = async (roomId, deptIds) => {
    await db.query('DELETE FROM room_departments WHERE room_id = ?', [roomId]);
    if (Array.isArray(deptIds) && deptIds.length > 0) {
        const values = deptIds.map(dId => [roomId, dId]);
        await db.query('INSERT IGNORE INTO room_departments (room_id, department_id) VALUES ?', [values]);
    }
};

// @route   GET /api/rooms
export const getRooms = async (req, res, next) => {
    try {
        const page = parseInt(req.query.page) || 1;
        const limit = parseInt(req.query.limit) || 10;
        const search = req.query.search || '';
        const building = req.query.building || '';
        const floor = req.query.floor || '';
        const department = req.query.department || '';
        const roomTypeFilter = req.query.type || '';
        const statusFilter = String(req.query.status || '').trim().toLowerCase();
        const offset = (page - 1) * limit;

        let query = 'SELECT r.*, r.room_type = "lab" as is_lab, (r.room_type = "office" OR IFNULL(r.is_office, 0) = 1) as is_office, b.name as building, d.name as department_name, d.short_code as department_code, (SELECT COUNT(DISTINCT IFNULL(sec.merge_group_id, sec.id)) FROM sections sec JOIN classes c ON sec.class_id = c.id JOIN academic_sessions sess ON c.session_id = sess.id WHERE sec.home_room_id = r.id AND c.is_active = 1 AND sess.is_active = 1) as theory_allocation_count, (SELECT COUNT(DISTINCT IFNULL(sec.merge_group_id, sec.id)) FROM section_subjects ss JOIN sections sec ON ss.section_id = sec.id JOIN classes c ON sec.class_id = c.id JOIN academic_sessions sess ON c.session_id = sess.id WHERE ss.room_id = r.id AND c.is_active = 1 AND sess.is_active = 1) as lab_allocation_count FROM rooms r LEFT JOIN buildings b ON r.building_id = b.id LEFT JOIN departments d ON r.department_id = d.id';
        let countQuery = 'SELECT COUNT(*) as total FROM rooms r LEFT JOIN buildings b ON r.building_id = b.id LEFT JOIN departments d ON r.department_id = d.id';
        const params = [];
        const whereConditions = [];

        if (req.departmentId) {
            if (req.query.for_timetable === 'true') {
                whereConditions.push('(r.department_id = ? OR EXISTS (SELECT 1 FROM room_departments rd WHERE rd.room_id = r.id AND rd.department_id = ?) OR r.department_id IS NULL OR r.room_type = "lab")');
                params.push(req.departmentId, req.departmentId);
            } else if (department === 'shared') {
                whereConditions.push('r.department_id IS NULL');
            } else if (department === 'all_accessible') {
                whereConditions.push('(r.department_id = ? OR EXISTS (SELECT 1 FROM room_departments rd WHERE rd.room_id = r.id AND rd.department_id = ?) OR r.department_id IS NULL)');
                params.push(req.departmentId, req.departmentId);
            } else {
                whereConditions.push('(r.department_id = ? OR EXISTS (SELECT 1 FROM room_departments rd WHERE rd.room_id = r.id AND rd.department_id = ?))');
                params.push(req.departmentId, req.departmentId);
            }
        } else if (department) {
            if (department === 'shared') {
                whereConditions.push('r.department_id IS NULL');
            } else {
                whereConditions.push('(r.department_id = ? OR EXISTS (SELECT 1 FROM room_departments rd WHERE rd.room_id = r.id AND rd.department_id = ?))');
                params.push(department, department);
            }
        }

        if (roomTypeFilter === 'theory') {
            whereConditions.push('(r.room_type != "lab" AND r.room_type != "office" AND IFNULL(r.is_office, 0) = 0)');
        } else if (roomTypeFilter === 'lab') {
            whereConditions.push('r.room_type = "lab"');
        } else if (roomTypeFilter === 'office') {
            whereConditions.push('(r.room_type = "office" AND IFNULL(r.is_office, 0) = 1)');
        } else if (roomTypeFilter === 'office_lab') {
            whereConditions.push('(r.room_type = "lab" AND IFNULL(r.is_office, 0) = 1)');
        }

        if (req.query.for_timetable === 'true' || statusFilter === 'active') {
            whereConditions.push('r.is_active = 1');
        } else if (statusFilter === 'inactive') {
            whereConditions.push('r.is_active = 0');
        }

        if (search) {
            whereConditions.push('(r.room_number LIKE ? OR b.name LIKE ?)');
            params.push(`%${search}%`, `%${search}%`);
        }
        
        if (building) {
            whereConditions.push('b.name = ?');
            params.push(building);
        }

        if (floor) {
            if (floor === 'A') {
                whereConditions.push("(LOWER(COALESCE(r.floor, '')) LIKE '%ground%' OR LOWER(TRIM(COALESCE(r.floor, ''))) = 'gf' OR (NULLIF(TRIM(r.floor), '') IS NULL AND r.room_number LIKE 'A%'))");
            } else if (floor === 'B') {
                whereConditions.push("(LOWER(COALESCE(r.floor, '')) LIKE '%first%' OR LOWER(COALESCE(r.floor, '')) LIKE '%1st%' OR LOWER(TRIM(COALESCE(r.floor, ''))) = 'ff' OR (NULLIF(TRIM(r.floor), '') IS NULL AND r.room_number LIKE 'B%'))");
            } else if (floor === 'C') {
                whereConditions.push("(LOWER(COALESCE(r.floor, '')) LIKE '%second%' OR LOWER(COALESCE(r.floor, '')) LIKE '%2nd%' OR LOWER(TRIM(COALESCE(r.floor, ''))) = 'sf' OR (NULLIF(TRIM(r.floor), '') IS NULL AND r.room_number LIKE 'C%'))");
            } else if (floor === 'D') {
                whereConditions.push("(LOWER(COALESCE(r.floor, '')) LIKE '%third%' OR LOWER(COALESCE(r.floor, '')) LIKE '%3rd%' OR LOWER(TRIM(COALESCE(r.floor, ''))) = 'tf' OR (NULLIF(TRIM(r.floor), '') IS NULL AND r.room_number LIKE 'D%'))");
            } else if (floor === 'E_PLUS') {
                whereConditions.push("(LOWER(COALESCE(r.floor, '')) LIKE '%fourth%' OR LOWER(COALESCE(r.floor, '')) LIKE '%4th%' OR LOWER(TRIM(COALESCE(r.floor, ''))) = '4f' OR LOWER(COALESCE(r.floor, '')) LIKE '%fifth%' OR LOWER(COALESCE(r.floor, '')) LIKE '%5th%' OR LOWER(TRIM(COALESCE(r.floor, ''))) = '5f' OR LOWER(COALESCE(r.floor, '')) LIKE '%sixth%' OR LOWER(COALESCE(r.floor, '')) LIKE '%6th%' OR LOWER(TRIM(COALESCE(r.floor, ''))) = '6f' OR (NULLIF(TRIM(r.floor), '') IS NULL AND (r.room_number LIKE 'E%' OR r.room_number LIKE 'F%' OR r.room_number LIKE 'G%' OR r.room_number LIKE 'H%' OR r.room_number LIKE 'I%' OR r.room_number LIKE 'J%' OR r.room_number LIKE 'K%' OR r.room_number LIKE 'L%' OR r.room_number LIKE '6%')))");
            } else if (floor === 'OTHER') {
                whereConditions.push("((LOWER(COALESCE(r.floor, '')) LIKE '%basement%' OR LOWER(TRIM(COALESCE(r.floor, ''))) = 'bf' OR LOWER(COALESCE(r.floor, '')) LIKE '%other%') OR (NULLIF(TRIM(r.floor), '') IS NULL AND r.room_number NOT LIKE 'A%' AND r.room_number NOT LIKE 'B%' AND r.room_number NOT LIKE 'C%' AND r.room_number NOT LIKE 'D%' AND r.room_number NOT LIKE 'E%' AND r.room_number NOT LIKE 'F%' AND r.room_number NOT LIKE 'G%' AND r.room_number NOT LIKE 'H%' AND r.room_number NOT LIKE 'I%' AND r.room_number NOT LIKE 'J%' AND r.room_number NOT LIKE 'K%' AND r.room_number NOT LIKE 'L%' AND r.room_number NOT LIKE '6%'))");
            } else {
                whereConditions.push('(LOWER(COALESCE(r.floor, "")) = LOWER(?) OR (NULLIF(TRIM(r.floor), "") IS NULL AND r.room_number LIKE ?))');
                params.push(floor, `${floor}%`);
            }
        }

        if (whereConditions.length > 0) {
            const whereClause = ' WHERE ' + whereConditions.join(' AND ');
            query += whereClause;
            countQuery += whereClause;
        }
        
        let statsQuery = countQuery.replace('COUNT(*) as total', `
            COUNT(*) as totalRooms,
            SUM(CASE WHEN r.room_type = "lab" THEN 1 ELSE 0 END) as totalLab,
            SUM(CASE WHEN r.room_type != "lab" AND r.room_type != "office" AND IFNULL(r.is_office, 0) = 0 THEN 1 ELSE 0 END) as totalTheory,
            SUM(CASE WHEN r.room_type = "office" OR IFNULL(r.is_office, 0) = 1 THEN 1 ELSE 0 END) as totalOffice,
            SUM(CASE WHEN r.is_active = 0 THEN 1 ELSE 0 END) as totalInactive,
            SUM(CASE WHEN r.id IN (SELECT home_room_id FROM sections sec JOIN classes c ON sec.class_id = c.id JOIN academic_sessions sess ON c.session_id = sess.id WHERE home_room_id IS NOT NULL AND c.is_active = 1 AND sess.is_active = 1) OR r.id IN (SELECT room_id FROM section_subjects ss JOIN sections sec ON ss.section_id = sec.id JOIN classes c ON sec.class_id = c.id JOIN academic_sessions sess ON c.session_id = sess.id WHERE room_id IS NOT NULL AND c.is_active = 1 AND sess.is_active = 1) THEN 1 ELSE 0 END) as assignedRooms,
            SUM(CASE WHEN r.id NOT IN (SELECT home_room_id FROM sections sec JOIN classes c ON sec.class_id = c.id JOIN academic_sessions sess ON c.session_id = sess.id WHERE home_room_id IS NOT NULL AND c.is_active = 1 AND sess.is_active = 1) AND r.id NOT IN (SELECT room_id FROM section_subjects ss JOIN sections sec ON ss.section_id = sec.id JOIN classes c ON sec.class_id = c.id JOIN academic_sessions sess ON c.session_id = sess.id WHERE room_id IS NOT NULL AND c.is_active = 1 AND sess.is_active = 1) THEN 1 ELSE 0 END) as unassignedRooms
        `);

        query += ' ORDER BY r.room_number ASC LIMIT ? OFFSET ?';
        
        const [countResult] = await db.execute(countQuery, params);
        const totalRows = countResult[0].total;
        
        const [statsResult] = await db.execute(statsQuery, params);
        const roomStats = {
            total: parseInt(statsResult[0].totalRooms || 0),
            theory: parseInt(statsResult[0].totalTheory || 0),
            lab: parseInt(statsResult[0].totalLab || 0),
            office: parseInt(statsResult[0].totalOffice || 0),
            inactive: parseInt(statsResult[0].totalInactive || 0),
            assigned: parseInt(statsResult[0].assignedRooms || 0),
            unassigned: parseInt(statsResult[0].unassignedRooms || 0)
        };

        params.push(limit.toString(), offset.toString()); 
        const [rows] = await db.query(query, params.map(p => isNaN(p) ? p : Number(p)));

        if (rows.length > 0) {
            const roomIds = rows.map(r => r.id);
            const placeholders = roomIds.map(() => '?').join(',');
            const [incharges] = await db.query(`
                SELECT ri.room_id, ri.teacher_id, t.full_name as name, t.employee_code as employee_id, t.designation, dt.short_code as dept_code
                FROM room_incharges ri 
                JOIN teachers t ON ri.teacher_id = t.id 
                LEFT JOIN departments dt ON t.department_id = dt.id
                WHERE ri.room_id IN (${placeholders})
            `, roomIds);

            const [roomDepts] = await db.query(`
                SELECT rd.room_id, rd.department_id, d.name, d.short_code
                FROM room_departments rd
                JOIN departments d ON rd.department_id = d.id
                WHERE rd.room_id IN (${placeholders})
                ORDER BY d.short_code ASC, d.name ASC
            `, roomIds);
            
            rows.forEach(r => {
                r.incharge_ids = incharges.filter(i => i.room_id === r.id).map(i => i.teacher_id);
                r.incharges = incharges.filter(i => i.room_id === r.id).map(i => ({
                    value: i.teacher_id,
                    label: `${i.name} (${i.employee_id || 'No ID'})`,
                    name: i.name,
                    employee_id: i.employee_id || 'No ID',
                    designation: i.designation || '',
                    dept_code: i.dept_code || ''
                }));

                let assignedDepts = roomDepts
                    .filter(rd => rd.room_id === r.id)
                    .map(rd => ({ id: rd.department_id, name: rd.name, short_code: rd.short_code }));
                if (assignedDepts.length === 0 && r.department_id) {
                    assignedDepts = [{ id: r.department_id, name: r.department_name, short_code: r.department_code }];
                }
                if (r.department_id) {
                    assignedDepts.sort((a, b) => (a.id === r.department_id ? -1 : b.id === r.department_id ? 1 : 0));
                }
                r.department_ids = assignedDepts.map(d => d.id);
                r.departments = assignedDepts;
                if (assignedDepts.length > 0) {
                    r.department_code = assignedDepts.map(d => d.short_code || d.name).join(' + ');
                    r.department_name = assignedDepts.map(d => d.name).join(' + ');
                }
            });
        }

        res.json({
            success: true,
            data: rows,
            stats: roomStats,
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

// @route   GET /api/rooms/buildings
export const getBuildings = async (req, res, next) => {
    try {
        const data = await fetchAllBuildingsWithUsage();
        res.json({
            success: true,
            data
        });
    } catch (error) {
        next(error);
    }
};

// @route   POST /api/rooms
export const createRoom = async (req, res, next) => {
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return res.status(400).json({ success: false, errors: errors.array() });
        }

        const { room_number, building, floor, capacity, is_lab, is_office, lab_type, is_active, is_smart_room, incharge_ids } = req.body;
        const safeCapacity = (capacity !== undefined && capacity !== null && capacity !== '' && !isNaN(parseInt(capacity, 10)))
            ? Math.max(0, parseInt(capacity, 10))
            : 0;
        const cleanFloor = normalizeFloorLabel(floor);
        const active = is_active !== undefined ? is_active : 1;
        const lab = Number(is_lab) === 1 || is_lab === true ? 1 : 0;
        const office = Number(is_office) === 1 || is_office === true ? 1 : 0;
        const roomTypeVal = lab ? 'lab' : (office ? 'office' : 'theory');
        const cleanLabType = lab && lab_type ? String(lab_type).trim().slice(0, 100) : null;
        const smart = is_smart_room !== undefined ? (is_smart_room ? 1 : 0) : 0;

        const building_id = await findOrCreateBuildingId(building);

        const deptIds = normalizeDeptIds(req.body, req.departmentId);
        const final_department_id = deptIds.length > 0 ? deptIds[0] : null;

        const [existing] = await db.query('SELECT id FROM rooms WHERE room_number = ? AND building_id = ?', [room_number, building_id]);
        if (existing.length > 0) {
            return res.status(409).json({ success: false, message: 'Room number already exists in this building' });
        }

        const [result] = await db.query(
            'INSERT INTO rooms (building_id, room_number, floor, capacity, room_type, lab_type, is_office, is_active, department_id, is_smart_room) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            [building_id, room_number, cleanFloor, safeCapacity, roomTypeVal, cleanLabType, office, active, final_department_id, smart]
        );

        const roomId = result.insertId;
        await syncRoomDepartments(roomId, deptIds);

        if ((lab || office) && Array.isArray(incharge_ids) && incharge_ids.length > 0) {
            const values = incharge_ids.map(t_id => [roomId, t_id]);
            if (values.length > 0) {
                await db.query('INSERT INTO room_incharges (room_id, teacher_id) VALUES ?', [values]);
            }
        }

        res.status(201).json({ success: true, message: 'Room created', id: roomId });
    } catch (error) {
        next(error);
    }
};

// @route   PUT /api/rooms/:id
export const updateRoom = async (req, res, next) => {
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return res.status(400).json({ success: false, errors: errors.array() });
        }

        const { id } = req.params;
        if (req.departmentId) {
            const [scopeRows] = await db.query(
                `SELECT r.id, r.department_id FROM rooms r WHERE r.id = ? LIMIT 1`,
                [id]
            );
            if (scopeRows.length === 0) {
                return res.status(404).json({ success: false, message: 'Room not found' });
            }
            const [rdRows] = await db.query(
                `SELECT 1 FROM room_departments WHERE room_id = ? AND department_id = ? LIMIT 1`,
                [id, req.departmentId]
            );
            const ownsRoom =
                Number(scopeRows[0].department_id) === Number(req.departmentId) ||
                scopeRows[0].department_id === null ||
                rdRows.length > 0;
            if (!ownsRoom) {
                return res.status(403).json({ success: false, message: 'Forbidden. You can only modify rooms assigned to your department or shared rooms.' });
            }
        }
        const { room_number, building, floor, capacity, is_lab, is_office, lab_type, is_active, is_smart_room, incharge_ids } = req.body;
        const safeCapacity = (capacity !== undefined && capacity !== null && capacity !== '' && !isNaN(parseInt(capacity, 10)))
            ? parseInt(capacity, 10)
            : 0;
        const cleanFloor = normalizeFloorLabel(floor);
        const active = is_active !== undefined ? is_active : 1;
        const lab = Number(is_lab) === 1 || is_lab === true ? 1 : 0;
        const office = Number(is_office) === 1 || is_office === true ? 1 : 0;
        const roomTypeVal = lab ? 'lab' : (office ? 'office' : 'theory');
        const cleanLabType = lab && lab_type ? String(lab_type).trim().slice(0, 100) : null;
        const smart = is_smart_room !== undefined ? (is_smart_room ? 1 : 0) : 0;
        const deptIds = normalizeDeptIds(req.body, req.departmentId);
        const final_department_id = deptIds.length > 0 ? deptIds[0] : null;

        const building_id = await findOrCreateBuildingId(building);

        const [existing] = await db.query('SELECT id FROM rooms WHERE room_number = ? AND building_id = ? AND id != ?', [room_number, building_id, id]);
        if (existing.length > 0) {
            return res.status(409).json({ success: false, message: 'Room number already exists in this building' });
        }

        await db.query(
            'UPDATE rooms SET room_number = ?, building_id = ?, floor = ?, capacity = ?, room_type = ?, lab_type = ?, is_office = ?, is_active = ?, department_id = ?, is_smart_room = ? WHERE id = ?',
            [room_number, building_id, cleanFloor, safeCapacity, roomTypeVal, cleanLabType, office, active, final_department_id, smart, id]
        );
        await syncRoomDepartments(id, deptIds);

        await db.query('DELETE FROM room_incharges WHERE room_id = ?', [id]);
        if ((lab || office) && Array.isArray(incharge_ids) && incharge_ids.length > 0) {
            const values = incharge_ids.map(t_id => [id, t_id]);
            if (values.length > 0) {
                await db.query('INSERT INTO room_incharges (room_id, teacher_id) VALUES ?', [values]);
            }
        }

        res.json({ success: true, message: 'Room updated' });
    } catch (error) {
        next(error);
    }
};

// @route   PATCH /api/rooms/:id/toggle-status
export const toggleRoomStatus = async (req, res, next) => {
    try {
        const { id } = req.params;
        const [rooms] = await db.query('SELECT id, room_number, is_active, department_id FROM rooms WHERE id = ? LIMIT 1', [id]);
        if (rooms.length === 0) {
            return res.status(404).json({ success: false, message: 'Room not found' });
        }
        const room = rooms[0];

        if (req.departmentId) {
            const [rdRows] = await db.query(
                'SELECT 1 FROM room_departments WHERE room_id = ? AND department_id = ? LIMIT 1',
                [id, req.departmentId]
            );
            const ownsRoom =
                Number(room.department_id) === Number(req.departmentId) ||
                room.department_id === null ||
                rdRows.length > 0;
            if (!ownsRoom) {
                return res.status(403).json({ success: false, message: 'Forbidden. You can only change status for rooms in your department or shared rooms.' });
            }
        }

        const nextActive = req.body?.is_active !== undefined
            ? (Number(req.body.is_active) === 1 || req.body.is_active === true ? 1 : 0)
            : (Number(room.is_active) === 1 ? 0 : 1);

        await db.query('UPDATE rooms SET is_active = ? WHERE id = ?', [nextActive, id]);

        res.json({
            success: true,
            data: { id: room.id, is_active: nextActive },
            message: `Room ${room.room_number} marked as ${nextActive ? 'Active' : 'Inactive'}`
        });
    } catch (error) {
        next(error);
    }
};

// @route   DELETE /api/rooms/:id
export const deleteRoom = async (req, res, next) => {
    try {
        const { id } = req.params;
        
        const [timetable] = await db.query('SELECT id FROM timetable WHERE room_id = ? LIMIT 1', [id]);
        if (timetable.length > 0) {
            return res.status(409).json({ success: false, message: 'Cannot delete: Room is used in the timetable.' });
        }

        const [result] = await db.query('DELETE FROM rooms WHERE id = ?', [id]);
        
        if (result.affectedRows === 0) {
            return res.status(404).json({ success: false, message: 'Room not found' });
        }

        res.json({ success: true, message: 'Room deleted successfully' });
    } catch (error) {
        if (error.code === 'ER_ROW_IS_REFERENCED_2') {
            return res.status(409).json({ success: false, message: 'Cannot delete: Record is referenced elsewhere.' });
        }
        next(error);
    }
};

import fs from 'fs';
import * as xlsx from 'xlsx';
import { archiveUploadedFile } from '../middlewares/uploadMiddleware.js';
xlsx.set_fs(fs);

// @route   POST /api/rooms/bulk
export const bulkUploadRooms = async (req, res, next) => {
    try {
        if (!req.file) {
            return res.status(400).json({ success: false, message: 'No file uploaded' });
        }

        let results = [];
        const errors = [];
        
        // Fetch existing buildings to minimize inserts
        const [buildings] = await db.query('SELECT id, name FROM buildings');
        const buildingMap = {};
        buildings.forEach(b => {
            buildingMap[b.name.trim().toLowerCase()] = b.id;
        });

        // Fetch departments for Department Code lookup
        const [depts] = await db.query('SELECT id, name, short_code FROM departments');
        const deptMap = {};
        depts.forEach(d => {
            if (d.name) deptMap[d.name.trim().toLowerCase()] = d.id;
            if (d.short_code) deptMap[d.short_code.trim().toLowerCase()] = d.id;
            if (d.name) deptMap[d.name.trim().toLowerCase().replace(/[^a-z0-9]/g, '')] = d.id;
            if (d.short_code) deptMap[d.short_code.trim().toLowerCase().replace(/[^a-z0-9]/g, '')] = d.id;
            deptMap[d.id.toString()] = d.id;
        });

        // Fetch teachers for optional Lab Incharge / Office Faculty lookup
        const [allTeachers] = await db.query('SELECT id, full_name, short_name, employee_code, department_id, secondary_departments FROM teachers WHERE is_active = 1');
        const teacherByCode = new Map();
        const teachersByFullName = new Map();
        const teachersByNormName = new Map();
        const teachersByShortName = new Map();

        const stripHonorificAndClean = (val) => String(val || '')
            .toLowerCase()
            .replace(/^(dr|prof|mr|mrs|ms)\.?\s+/i, '')
            .replace(/[^a-z0-9]/g, '');

        allTeachers.forEach(t => {
            if (t.employee_code) {
                teacherByCode.set(t.employee_code.trim().toLowerCase(), t.id);
                teacherByCode.set(t.employee_code.trim().toLowerCase().replace(/[^a-z0-9]/g, ''), t.id);
            }
            if (t.full_name) {
                const k = t.full_name.trim().toLowerCase().replace(/\s+/g, ' ');
                if (!teachersByFullName.has(k)) teachersByFullName.set(k, []);
                teachersByFullName.get(k).push(t);

                const nk = stripHonorificAndClean(t.full_name);
                if (nk) {
                    if (!teachersByNormName.has(nk)) teachersByNormName.set(nk, []);
                    teachersByNormName.get(nk).push(t);
                }
            }
            if (t.short_name) {
                const k = t.short_name.trim().toLowerCase();
                if (!teachersByShortName.has(k)) teachersByShortName.set(k, []);
                teachersByShortName.get(k).push(t);
                const sk = k.replace(/[^a-z0-9]/g, '');
                if (sk && sk !== k) {
                    if (!teachersByShortName.has(sk)) teachersByShortName.set(sk, []);
                    teachersByShortName.get(sk).push(t);
                }
            }
        });

        const teacherMatchesPrefDepts = (t, prefDeptIds) => {
            if (!prefDeptIds || prefDeptIds.length === 0) return false;
            if (prefDeptIds.includes(Number(t.department_id))) return true;
            if (t.secondary_departments) {
                try {
                    const sec = typeof t.secondary_departments === 'string'
                        ? JSON.parse(t.secondary_departments)
                        : t.secondary_departments;
                    if (Array.isArray(sec) && sec.some(id => prefDeptIds.includes(Number(id)))) return true;
                } catch { /* ignore */ }
            }
            return false;
        };

        const resolveTeacherToken = (token, prefDeptIds = []) => {
            const raw = String(token || '').trim();
            if (!raw) return null;
            // 1. Check employee code inside parentheses e.g. "ROOPESH JAISWAL (E1985)"
            const parenMatch = raw.match(/\(([^)]+)\)\s*$/);
            if (parenMatch) {
                const codeInside = parenMatch[1].trim().toLowerCase();
                if (teacherByCode.has(codeInside)) return teacherByCode.get(codeInside);
            }
            // 2. Direct employee_code match (e.g. "emp001" or "E1985")
            const lower = raw.toLowerCase();
            if (teacherByCode.has(lower)) return teacherByCode.get(lower);

            // 3. Name / Short Name match (strip parenthesized part if present), preferring room's department(s)
            const nameOnly = raw.replace(/\([^)]*\)\s*$/, '').trim().toLowerCase().replace(/\s+/g, ' ');
            const pickPreferred = (list) => {
                if (!list || list.length === 0) return null;
                const preferred = list.find(t => teacherMatchesPrefDepts(t, prefDeptIds));
                return (preferred || list[0]).id;
            };

            const fullMatch = pickPreferred(teachersByFullName.get(nameOnly));
            if (fullMatch) return fullMatch;

            const shortMatch = pickPreferred(teachersByShortName.get(nameOnly));
            if (shortMatch) return shortMatch;

            const normName = stripHonorificAndClean(nameOnly);
            const normFullMatch = pickPreferred(teachersByNormName.get(normName));
            if (normFullMatch) return normFullMatch;

            return pickPreferred(teachersByShortName.get(normName));
        };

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
                    const rowIndex = i + 2; 
                    
                    try {
                        const roomNumber = row['Room Number']?.toString().trim();
                        const buildingName = row['Building']?.toString().trim() || 'Main Block';
                        const floorRaw = (row['Floor'] || row['Floor (Optional)'] || row['floor'])?.toString().trim();
                        const cleanFloor = normalizeFloorLabel(floorRaw);
                        const capacityStr = row['Capacity']?.toString().trim();
                        const typeStr = (row['Type'] || row['Type (theory/lab/both)'] || row['Type (theory/lab/office/office+lab)'])?.toString().trim().toLowerCase();
                        const labTypeRaw = (row['Lab Type (Optional)'] || row['Lab Type'] || row['Lab Specialization'] || row['Lab Name'] || row['lab_type'])?.toString().trim();

                        let type = 'theory';
                        let isOffice = 0;
                        if (typeStr) {
                            const normalizedType = typeStr.replace(/\s+/g, ' ');
                            const hasOffice = /\b(office|cabin|staff\s*room)\b/.test(normalizedType) || normalizedType.includes('office');
                            const hasLab = /\b(lab|laboratory|labratory|labrotary|practical)\b/.test(normalizedType) || normalizedType.includes('lab');
                            if (hasOffice && hasLab) {
                                type = 'lab';
                                isOffice = 1;
                            } else if (hasOffice) {
                                type = 'office';
                                isOffice = 1;
                            } else if (hasLab) {
                                type = 'lab';
                                isOffice = 0;
                            } else if (['theory', 'lecture', 'class', 'classroom', 'class room', 'both', 'hall'].includes(normalizedType)) {
                                type = normalizedType === 'hall' ? 'hall' : 'theory';
                                isOffice = 0;
                            } else {
                                errors.push(`Row ${rowIndex}: Invalid Type '${typeStr}'. Must be Classroom (or theory), Laboratory (or lab/Labratory), Office, or Office + Laboratory.`);
                                continue;
                            }
                        }

                        if (!roomNumber) {
                            errors.push(`Row ${rowIndex}: Missing required field (Room Number)`);
                            continue;
                        }

                        const isEmptyCapacity = !capacityStr || ['-', 'na', 'n/a', 'null', 'nil'].includes(capacityStr.toLowerCase());
                        let capacity = 0;
                        if (!isEmptyCapacity) {
                            capacity = parseInt(capacityStr, 10);
                            if (isNaN(capacity) || capacity < 0) {
                                errors.push(`Row ${rowIndex}: Capacity must be a valid positive number (or leave blank to set later).`);
                                continue;
                            }
                        }

                        const labTypeVal = type === 'lab' && labTypeRaw ? labTypeRaw.slice(0, 100) : null;

                        let buildingId = buildingMap[buildingName.toLowerCase()];
                        if (!buildingId) {
                            const [bRes] = await db.query('INSERT INTO buildings (name) VALUES (?)', [buildingName]);
                            buildingId = bRes.insertId;
                            buildingMap[buildingName.toLowerCase()] = buildingId;
                        }

                        const deptName = (row['Department Code'] || row['Department Codes'] || row['Department'] || row['Department Short Name'] || row['Department Short Code'] || row['Dept Code'] || row['Dept'] || row['department_code'] || row['department'])?.toString().trim();
                        const isExplicitShared = deptName && ['shared', 'common', 'general', 'all'].includes(deptName.toLowerCase());
                        let finalDeptIds = [];
                        if (isExplicitShared) {
                            finalDeptIds = [];
                        } else if (deptName) {
                            const parts = deptName.split(/[+,]/).map(s => s.trim()).filter(Boolean);
                            let invalidDept = null;
                            for (const part of parts) {
                                if (['shared', 'common', 'general', 'all'].includes(part.toLowerCase())) continue;
                                const normalizedPart = part.toLowerCase();
                                const strippedPart = normalizedPart.replace(/[^a-z0-9]/g, '');
                                const resolvedId = deptMap[normalizedPart] || deptMap[strippedPart];
                                if (!resolvedId) {
                                    invalidDept = part;
                                    break;
                                }
                                if (!finalDeptIds.includes(resolvedId)) {
                                    finalDeptIds.push(resolvedId);
                                }
                            }
                            if (invalidDept) {
                                const availableCodes = depts.map(d => d.short_code || d.name).filter(Boolean).join(', ');
                                errors.push(`Row ${rowIndex}: Department '${invalidDept}' not found. Valid codes: ${availableCodes}`);
                                continue;
                            }
                            if (req.departmentId) {
                                const ownId = parseInt(req.departmentId, 10);
                                if (!isNaN(ownId) && ownId > 0 && !finalDeptIds.includes(ownId)) {
                                    finalDeptIds = [ownId, ...finalDeptIds];
                                }
                            }
                        } else if (req.departmentId) {
                            finalDeptIds = [parseInt(req.departmentId, 10)];
                        }

                        const finalDeptId = finalDeptIds.length > 0 ? finalDeptIds[0] : null;

                        // Duplicate check
                        const [existing] = await db.query('SELECT id FROM rooms WHERE room_number = ? AND building_id = ?', [roomNumber, buildingId]);
                        if (existing.length > 0) {
                            errors.push(`Row ${rowIndex}: Room '${roomNumber}' in building '${buildingName}' already exists.`);
                            skippedCount++;
                            continue;
                        }

                        const inchargesRaw = (
                            row['Lab Incharge / Faculty (Optional)'] ||
                            row['Lab Incharge (Optional)'] ||
                            row['Lab Incharges'] ||
                            row['Lab Incharge'] ||
                            row['Incharges'] ||
                            row['Faculty'] ||
                            row['Office Faculty'] ||
                            row['incharges'] ||
                            ''
                        ).toString().trim();

                        const [insRes] = await db.query(
                            'INSERT INTO rooms (room_number, building_id, floor, capacity, room_type, lab_type, is_office, is_active, department_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
                            [roomNumber, buildingId, cleanFloor, capacity, type, labTypeVal, isOffice, 1, finalDeptId]
                        );
                        await syncRoomDepartments(insRes.insertId, finalDeptIds);

                        if (inchargesRaw && (type === 'lab' || isOffice === 1)) {
                            const tokens = inchargesRaw.split(',').map(s => s.trim()).filter(Boolean);
                            const matchedTeacherIds = [];
                            const unmatchedTokens = [];
                            tokens.forEach(tok => {
                                const tid = resolveTeacherToken(tok, finalDeptIds);
                                if (tid) {
                                    if (!matchedTeacherIds.includes(tid)) matchedTeacherIds.push(tid);
                                } else {
                                    unmatchedTokens.push(tok);
                                }
                            });
                            if (matchedTeacherIds.length > 0) {
                                await db.query(
                                    'INSERT IGNORE INTO room_incharges (room_id, teacher_id) VALUES ?',
                                    [matchedTeacherIds.map(tid => [insRes.insertId, tid])]
                                );
                            }
                            if (unmatchedTokens.length > 0) {
                                errors.push(`Row ${rowIndex} (Warning): Room '${roomNumber}' added, but faculty not found: ${unmatchedTokens.join(', ')}`);
                            }
                        }
                        
                        successCount++;
                    } catch (err) {
                        errors.push(`Row ${rowIndex}: Server error - ${err.message}`);
                    }
                }

        archiveUploadedFile(req, 'rooms');

        res.json({
            success: true,
            summary: { total: results.length, inserted: successCount, skipped: skippedCount, errors: errors.length },
            message: `Bulk upload complete. Successfully added ${successCount} rooms.`,
            errors: errors.length > 0 ? errors : null
        });

    } catch (error) {
        archiveUploadedFile(req, 'rooms_error');
        next(error);
    }
};

// @route   POST /api/rooms/bulk-delete
export const deleteRoomsByDepartment = async (req, res, next) => {
    try {
        const { department_ids } = req.body;
        
        let deptIds = [];
        let hasNull = false;
        
        if (req.departmentId) {
            deptIds = [req.departmentId];
        } else if (Array.isArray(department_ids) && department_ids.length > 0) {
            deptIds = department_ids.filter(id => id !== 'null' && id !== null);
            if (department_ids.includes('null') || department_ids.includes(null)) {
                hasNull = true;
            }
        }

        if (deptIds.length === 0 && !hasNull) {
            return res.status(400).json({ success: false, message: 'Department IDs are required' });
        }

        const connection = await db.getConnection();
        try {
            await connection.beginTransaction();

            let whereClause = '';
            const queryParams = [];

            if (deptIds.length > 0 && hasNull) {
                const placeholders = deptIds.map(() => '?').join(',');
                whereClause = `(r.department_id IN (${placeholders}) OR r.department_id IS NULL)`;
                queryParams.push(...deptIds);
            } else if (deptIds.length > 0) {
                const placeholders = deptIds.map(() => '?').join(',');
                whereClause = `r.department_id IN (${placeholders})`;
                queryParams.push(...deptIds);
            } else if (hasNull) {
                whereClause = `r.department_id IS NULL`;
            }

            // Check if any rooms are used in section_subjects
            const [usedInSubjects] = await connection.query(
                `SELECT COUNT(*) as count FROM section_subjects ss JOIN rooms r ON ss.room_id = r.id WHERE ${whereClause}`, 
                queryParams
            );
            
            // Check if any rooms are used as home rooms
            const [usedAsHome] = await connection.query(
                `SELECT COUNT(*) as count FROM sections s JOIN rooms r ON s.home_room_id = r.id WHERE ${whereClause}`, 
                queryParams
            );

            if (usedInSubjects[0].count > 0 || usedAsHome[0].count > 0) {
                await connection.rollback();
                connection.release();
                return res.status(400).json({ 
                    success: false, 
                    message: 'Cannot delete rooms. Some rooms are currently assigned to subjects or sections in the timetable.' 
                });
            }

            // Remove 'r.' prefix for the DELETE query
            const deleteWhereClause = whereClause.replace(/r\./g, '');
            const [result] = await connection.query(`DELETE FROM rooms WHERE ${deleteWhereClause}`, queryParams);
            await connection.commit();
            connection.release();

            res.json({
                success: true,
                message: `Successfully deleted ${result.affectedRows} rooms.`
            });
        } catch (err) {
            await connection.rollback();
            connection.release();
            throw err;
        }
    } catch (error) {
        next(error);
    }
};
