import db from '../config/db.js';
import { excludeSystemTeachersSql } from '../utils/systemTeachers.js';
import { ensureCombinedTheoryColumn } from '../utils/allocationSchemaHelper.js';

let prefEnumReady = false;
const ensureTeacherPreferenceSchema = async () => {
    if (prefEnumReady) return;
    try {
        const [cols] = await db.query("SHOW COLUMNS FROM teacher_preferences LIKE 'preference_type'");
        const typeStr = String(cols?.[0]?.Type || '');
        if (!typeStr.includes('preferred_theory_block')) {
            await db.query(
                "ALTER TABLE teacher_preferences MODIFY COLUMN preference_type ENUM('preferred','preferred_theory','preferred_theory_block','preferred_lab','preferred_lab_1slot','avoid','unavailable') NOT NULL DEFAULT 'preferred'"
            );
        }
        prefEnumReady = true;
    } catch (err) {
        console.warn('Could not auto-verify teacher_preferences preference_type enum:', err.message);
    }
};

let roomPrefTableReady = false;
export const ensureRoomDepartmentPreferencesTable = async () => {
    if (roomPrefTableReady) return;
    try {
        await db.query(`
            CREATE TABLE IF NOT EXISTS room_department_preferences (
                id INT AUTO_INCREMENT PRIMARY KEY,
                room_id INT NOT NULL,
                department_id INT NOT NULL,
                day_id INT NOT NULL,
                time_slot_id INT NOT NULL,
                preference_type ENUM('preferred','unavailable') NOT NULL DEFAULT 'preferred',
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                UNIQUE KEY uniq_room_dept_day_slot (room_id, department_id, day_id, time_slot_id),
                INDEX idx_rdp_dept (department_id),
                INDEX idx_rdp_room (room_id)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci
        `);
        roomPrefTableReady = true;
    } catch (err) {
        console.warn('Could not auto-ensure room_department_preferences table:', err.message);
    }
};

const fetchSharedRoomsWithDepts = async (effectiveDeptId = null, sessionId = null) => {
    const [rooms] = await db.query(`
        SELECT r.id, r.room_number, r.floor, r.capacity, r.room_type, r.lab_type, r.is_office, r.is_smart_room,
               r.building_id, b.name as building_name,
               r.department_id, d.name as department_name, d.short_code as department_short_code
        FROM rooms r
        LEFT JOIN buildings b ON r.building_id = b.id
        LEFT JOIN departments d ON r.department_id = d.id
        WHERE r.is_active = 1 AND r.room_type != 'office' AND (IFNULL(r.is_office, 0) = 0 OR r.room_type = 'lab')
        ORDER BY r.room_type DESC, b.name ASC, r.room_number ASC
    `);
    const [rdRows] = await db.query(`
        SELECT rd.room_id, rd.department_id, d.name, d.short_code
        FROM room_departments rd
        JOIN departments d ON rd.department_id = d.id
        ORDER BY d.short_code ASC, d.name ASC
    `);
    const rdByRoom = new Map();
    rdRows.forEach(row => {
        if (!rdByRoom.has(row.room_id)) rdByRoom.set(row.room_id, []);
        rdByRoom.get(row.room_id).push(row);
    });

    // Scope campus-wide shared (department_id IS NULL) rooms strictly to those belonging to
    // this department's building(s) or actively allotted to this department's classes/labs.
    const deptBuildingIds = new Set();
    const deptAllocatedRoomIds = new Set();
    if (effectiveDeptId) {
        const [deptRow] = await db.query('SELECT building_id FROM departments WHERE id = ? LIMIT 1', [effectiveDeptId]);
        if (deptRow[0]?.building_id) deptBuildingIds.add(Number(deptRow[0].building_id));

        const [clsBldgRows] = await db.query(
            `SELECT DISTINCT building_id FROM classes WHERE department_id = ? AND is_active = 1 AND building_id IS NOT NULL${sessionId ? ' AND session_id = ?' : ''}`,
            sessionId ? [effectiveDeptId, sessionId] : [effectiveDeptId]
        );
        clsBldgRows.forEach(r => { if (r.building_id) deptBuildingIds.add(Number(r.building_id)); });

        const [homeAllocRows] = await db.query(
            `SELECT DISTINCT sec.home_room_id as rid
             FROM sections sec
             JOIN classes c ON sec.class_id = c.id
             WHERE c.department_id = ? AND c.is_active = 1 AND sec.home_room_id IS NOT NULL${sessionId ? ' AND c.session_id = ?' : ''}`,
            sessionId ? [effectiveDeptId, sessionId] : [effectiveDeptId]
        );
        homeAllocRows.forEach(r => { if (r.rid) deptAllocatedRoomIds.add(Number(r.rid)); });

        const [labAllocRows] = await db.query(
            `SELECT DISTINCT ss.room_id as rid
             FROM section_subjects ss
             JOIN sections sec ON ss.section_id = sec.id
             JOIN classes c ON sec.class_id = c.id
             WHERE c.department_id = ? AND c.is_active = 1 AND ss.room_id IS NOT NULL${sessionId ? ' AND c.session_id = ?' : ''}`,
            sessionId ? [effectiveDeptId, sessionId] : [effectiveDeptId]
        );
        labAllocRows.forEach(r => { if (r.rid) deptAllocatedRoomIds.add(Number(r.rid)); });
    }

    const sharedRooms = [];
    for (const r of rooms) {
        let assigned = rdByRoom.get(r.id) || [];
        if (assigned.length === 0 && r.department_id) {
            assigned = [{
                department_id: r.department_id,
                name: r.department_name,
                short_code: r.department_short_code
            }];
        }
        const deptIds = [...new Set(assigned.map(a => Number(a.department_id)).filter(Boolean))];
        const isCampusGeneralShared = deptIds.length === 0;
        const isMultiDeptShared = deptIds.length > 1;
        if (!isCampusGeneralShared && !isMultiDeptShared) continue;
        if (effectiveDeptId) {
            if (isMultiDeptShared && !deptIds.includes(Number(effectiveDeptId))) continue;
            if (isCampusGeneralShared) {
                const inDeptBuilding = r.building_id && deptBuildingIds.has(Number(r.building_id));
                const isAllottedToDept = deptAllocatedRoomIds.has(Number(r.id));
                if (!inDeptBuilding && !isAllottedToDept) continue;
            }
        }

        const sharedLabel = isCampusGeneralShared
            ? 'Campus Shared (All Depts)'
            : assigned.map(a => a.short_code || a.name).join(' + ');

        sharedRooms.push({
            id: r.id,
            room_number: r.room_number,
            floor: r.floor || null,
            capacity: Number(r.capacity || 0),
            room_type: r.room_type,
            lab_type: r.lab_type || null,
            is_smart_room: Number(r.is_smart_room) === 1 ? 1 : 0,
            building_id: r.building_id,
            building_name: r.building_name || 'Main Block',
            department_ids: deptIds,
            departments: assigned.map(a => ({ id: Number(a.department_id), name: a.name, short_code: a.short_code })),
            is_general_shared: isCampusGeneralShared,
            shared_label: sharedLabel
        });
    }
    return sharedRooms;
};

const PREF_SELECT_SQL = `
    SELECT p.*,
           s.full_name as subject_name,
           s.short_code as subject_code,
           sec.section_name,
           cls.program_name,
           cls.semester,
           (SELECT COUNT(id) FROM sections WHERE class_id = cls.id) as total_sections
    FROM teacher_preferences p
    LEFT JOIN subjects s ON p.subject_id = s.id
    LEFT JOIN sections sec ON p.section_id = sec.id
    LEFT JOIN classes cls ON sec.class_id = cls.id
`;

export const getTeacherPreferences = async (req, res, next) => {
    try {
        const { id } = req.params;
        const [rows] = await db.query(`${PREF_SELECT_SQL} WHERE p.teacher_id = ?`, [id]);
        
        res.json({
            success: true,
            data: rows
        });
    } catch (error) {
        next(error);
    }
};
export const getDepartmentTeacherPreferences = async (req, res, next) => {
    try {
        const { deptId } = req.params;
        let query = `
            SELECT p.*, t.full_name, t.designation, t.short_name, t.employee_code,
                   t.department_id as teacher_department_id,
                   td.short_code as teacher_department_code,
                   td.name as teacher_department_name,
                   s.full_name as subject_name, s.short_code as subject_code,
                   sec.section_name, cls.program_name, cls.semester,
                   (SELECT COUNT(id) FROM sections WHERE class_id = cls.id) as total_sections
            FROM teacher_preferences p 
            JOIN teachers t ON p.teacher_id = t.id 
            LEFT JOIN departments td ON t.department_id = td.id
            LEFT JOIN subjects s ON p.subject_id = s.id
            LEFT JOIN sections sec ON p.section_id = sec.id
            LEFT JOIN classes cls ON sec.class_id = cls.id
        `;
        const params = [];
        const includeRegularOrOnlineSql = `((${excludeSystemTeachersSql('t')}) OR t.employee_code = 'SYS_ONLINE' OR UPPER(TRIM(COALESCE(t.short_name, ''))) = 'ONLINE' OR LOWER(TRIM(COALESCE(t.full_name, ''))) IN ('online', 'online virtual class'))`;
        if (deptId && deptId !== 'all') {
            const deptNum = Number(deptId);
            const deptStrJson = JSON.stringify(String(deptId));
            const deptNumJson = JSON.stringify(Number.isFinite(deptNum) ? deptNum : String(deptId));
            query += `
                WHERE ${includeRegularOrOnlineSql} AND (
                    (
                        COALESCE(t.employee_code, '') != 'SYS_ONLINE'
                        AND UPPER(TRIM(COALESCE(t.short_name, ''))) != 'ONLINE'
                        AND LOWER(TRIM(COALESCE(t.full_name, ''))) NOT IN ('online', 'online virtual class')
                        AND t.department_id = ?
                    )
                    OR (
                        t.secondary_departments IS NOT NULL
                        AND t.secondary_departments != ''
                        AND t.secondary_departments != '[]'
                        AND (
                            JSON_CONTAINS(t.secondary_departments, ?)
                            OR JSON_CONTAINS(t.secondary_departments, ?)
                        )
                    )
                    OR EXISTS (
                        SELECT 1
                        FROM section_subjects ss
                        JOIN sections xsec ON ss.section_id = xsec.id
                        JOIN classes xcls ON xsec.class_id = xcls.id
                        WHERE ss.teacher_id = t.id AND xcls.department_id = ? AND xcls.is_active = 1
                    )
                )
            `;
            params.push(deptId, deptStrJson, deptNumJson, deptId);
        } else {
            query += ` WHERE ${includeRegularOrOnlineSql} `;
        }
        query += ' ORDER BY t.full_name ASC, p.day_id ASC, p.time_slot_id ASC';
        
        const [rows] = await db.query(query, params);

        await ensureCombinedTheoryColumn(db);
        let combinedQuery = `
            SELECT ss.id as allocation_id, ss.teacher_id, ss.section_id, ss.subject_id, ss.combined_theory_slots,
                   t.full_name, t.designation, t.short_name,
                   t.department_id as teacher_department_id,
                   td.short_code as teacher_department_code,
                   td.name as teacher_department_name,
                   s.full_name as subject_name, s.short_code as subject_code,
                   sec.section_name, cls.program_name, cls.semester,
                   (SELECT COUNT(id) FROM sections WHERE class_id = cls.id) as total_sections
            FROM section_subjects ss
            JOIN teachers t ON ss.teacher_id = t.id
            LEFT JOIN departments td ON t.department_id = td.id
            JOIN subjects s ON ss.subject_id = s.id
            JOIN sections sec ON ss.section_id = sec.id
            JOIN classes cls ON sec.class_id = cls.id
            WHERE ss.combined_theory_slots >= 2 AND cls.is_active = 1 AND ${excludeSystemTeachersSql('t')}
        `;
        const combinedParams = [];
        if (deptId && deptId !== 'all') {
            combinedQuery += ' AND cls.department_id = ?';
            combinedParams.push(deptId);
        }
        combinedQuery += ' ORDER BY t.full_name ASC, cls.semester ASC, s.short_code ASC';
        const [combinedRows] = await db.query(combinedQuery, combinedParams);

        res.json({
            success: true,
            data: rows,
            combinedBlocks: combinedRows
        });
    } catch (error) {
        next(error);
    }
};

export const updateTeacherPreferences = async (req, res, next) => {
    await ensureTeacherPreferenceSchema();
    const connection = await db.getConnection();
    try {
        const { id } = req.params;
        const { preferences } = req.body; // Array of {day_id, time_slot_id, preference_type, subject_id?, section_id?}

        await connection.beginTransaction();

        // Remove old preferences
        await connection.query('DELETE FROM teacher_preferences WHERE teacher_id = ?', [id]);

        // Insert new preferences (deduplicated by day_id + time_slot_id, validated preference_type + optional subject_id/section_id)
        const allowedTypes = new Set(['preferred', 'preferred_theory', 'preferred_theory_block', 'preferred_lab', 'preferred_lab_1slot', 'avoid', 'unavailable']);
        const dedupedMap = new Map();
        if (Array.isArray(preferences)) {
            for (const p of preferences) {
                const dayId = Number(p?.day_id);
                const slotId = Number(p?.time_slot_id);
                if (!dayId || !slotId) continue;
                const rawType = String(p?.preference_type || 'preferred').toLowerCase().trim();
                const prefType = allowedTypes.has(rawType) ? rawType : 'preferred';
                const subjectId = p?.subject_id ? Number(p.subject_id) : null;
                const sectionId = (subjectId && p?.section_id) ? Number(p.section_id) : null;
                dedupedMap.set(`${dayId}_${slotId}`, [id, dayId, slotId, subjectId, sectionId, prefType]);
            }
        }

        if (dedupedMap.size > 0) {
            const values = Array.from(dedupedMap.values());

            await connection.query(`
                INSERT INTO teacher_preferences (teacher_id, day_id, time_slot_id, subject_id, section_id, preference_type) 
                VALUES ?
            `, [values]);
        }

        await connection.commit();

        res.json({
            success: true,
            message: 'Preferences updated successfully'
        });
    } catch (error) {
        await connection.rollback();
        next(error);
    } finally {
        connection.release();
    }
};

// @route   GET /api/teachers/shared-rooms?department_id=...
export const getSharedRoomsForConstraints = async (req, res, next) => {
    try {
        await ensureRoomDepartmentPreferencesTable();
        const rawDept = req.departmentId ? req.departmentId : req.query.department_id;
        const effectiveDeptId = (rawDept && rawDept !== 'all') ? parseInt(rawDept, 10) : null;
        const sessionId = req.query.session_id ? parseInt(req.query.session_id, 10) : null;

        const sharedRooms = await fetchSharedRoomsWithDepts(effectiveDeptId, sessionId);
        if (effectiveDeptId && sharedRooms.length > 0) {
            const roomIds = sharedRooms.map(r => r.id);
            const [counts] = await db.query(
                `SELECT room_id,
                        SUM(CASE WHEN preference_type = 'preferred' THEN 1 ELSE 0 END) as preferred_count,
                        SUM(CASE WHEN preference_type = 'unavailable' THEN 1 ELSE 0 END) as blocked_count
                 FROM room_department_preferences
                 WHERE department_id = ? AND room_id IN (?)
                 GROUP BY room_id`,
                [effectiveDeptId, roomIds]
            );
            const countMap = new Map(counts.map(c => [Number(c.room_id), c]));
            sharedRooms.forEach(r => {
                const c = countMap.get(Number(r.id));
                r.preferred_count = Number(c?.preferred_count || 0);
                r.blocked_count = Number(c?.blocked_count || 0);
                r.pref_count = r.preferred_count + r.blocked_count;
            });
        } else {
            sharedRooms.forEach(r => {
                r.preferred_count = 0;
                r.blocked_count = 0;
                r.pref_count = 0;
            });
        }

        res.json({ success: true, data: sharedRooms });
    } catch (error) {
        next(error);
    }
};

// @route   GET /api/teachers/shared-rooms/history?department_id=...
export const getSharedRoomHistory = async (req, res, next) => {
    try {
        await ensureRoomDepartmentPreferencesTable();
        const rawDept = req.departmentId ? req.departmentId : req.query.department_id;
        const effectiveDeptId = (rawDept && rawDept !== 'all') ? parseInt(rawDept, 10) : null;

        const params = [];
        let whereSql = '';
        if (effectiveDeptId) {
            whereSql = 'WHERE rdp.department_id = ?';
            params.push(effectiveDeptId);
        }

        const [rows] = await db.query(`
            SELECT rdp.*, r.room_number, r.room_type, r.lab_type, r.floor, b.name as building_name,
                   d.name as department_name, d.short_code as department_short_code
            FROM room_department_preferences rdp
            JOIN rooms r ON rdp.room_id = r.id
            LEFT JOIN buildings b ON r.building_id = b.id
            LEFT JOIN departments d ON rdp.department_id = d.id
            ${whereSql}
            ORDER BY r.room_number ASC, rdp.day_id ASC, rdp.time_slot_id ASC
        `, params);

        res.json({ success: true, data: rows });
    } catch (error) {
        next(error);
    }
};

// @route   GET /api/teachers/shared-rooms/:roomId/preferences?department_id=...&session_id=...
export const getSharedRoomPreferences = async (req, res, next) => {
    try {
        await ensureRoomDepartmentPreferencesTable();
        const roomId = parseInt(req.params.roomId, 10);
        const rawDept = req.departmentId ? req.departmentId : req.query.department_id;
        const effectiveDeptId = (rawDept && rawDept !== 'all') ? parseInt(rawDept, 10) : null;
        const sessionId = req.query.session_id ? parseInt(req.query.session_id, 10) : null;

        if (!roomId || !effectiveDeptId) {
            return res.status(400).json({ success: false, message: 'Room ID and Department ID are required.' });
        }

        const accessibleShared = await fetchSharedRoomsWithDepts(effectiveDeptId, sessionId);
        const targetRoom = accessibleShared.find(r => Number(r.id) === roomId);
        if (!targetRoom) {
            return res.status(404).json({ success: false, message: 'Shared room not found or not assigned to this department.' });
        }

        const [allPrefs] = await db.query(`
            SELECT rdp.*, d.name as department_name, d.short_code as department_short_code
            FROM room_department_preferences rdp
            LEFT JOIN departments d ON rdp.department_id = d.id
            WHERE rdp.room_id = ?
            ORDER BY rdp.day_id ASC, rdp.time_slot_id ASC
        `, [roomId]);

        const ownPreferences = allPrefs.filter(p => Number(p.department_id) === effectiveDeptId);
        const otherPreferences = allPrefs.filter(p => Number(p.department_id) !== effectiveDeptId);

        let bookingSql = `
            SELECT tt.day_id, tt.time_slot_id, tt.session_id,
                   c.department_id, c.program_name, c.semester, sec.section_name,
                   d.short_code as department_short_code, d.name as department_name,
                   sub.short_code as subject_code
            FROM timetable tt
            JOIN sections sec ON tt.section_id = sec.id
            JOIN classes c ON sec.class_id = c.id
            LEFT JOIN departments d ON c.department_id = d.id
            LEFT JOIN subjects sub ON tt.subject_id = sub.id
            WHERE tt.room_id = ? AND tt.status = 'active'
        `;
        const bookingParams = [roomId];
        if (sessionId) {
            bookingSql += ' AND tt.session_id = ?';
            bookingParams.push(sessionId);
        }
        const [bookings] = await db.query(bookingSql, bookingParams);

        res.json({
            success: true,
            data: {
                room: targetRoom,
                ownPreferences,
                otherPreferences,
                bookings
            }
        });
    } catch (error) {
        next(error);
    }
};

// @route   POST /api/teachers/shared-rooms/:roomId/preferences
export const updateSharedRoomPreferences = async (req, res, next) => {
    await ensureRoomDepartmentPreferencesTable();
    const connection = await db.getConnection();
    try {
        const roomId = parseInt(req.params.roomId, 10);
        const rawDept = req.departmentId ? req.departmentId : req.body.department_id;
        const effectiveDeptId = (rawDept && rawDept !== 'all') ? parseInt(rawDept, 10) : null;
        const sessionId = req.body.session_id ? parseInt(req.body.session_id, 10) : (req.query.session_id ? parseInt(req.query.session_id, 10) : null);
        const { preferences } = req.body;

        if (!roomId || !effectiveDeptId) {
            return res.status(400).json({ success: false, message: 'Room ID and Department ID are required.' });
        }

        const accessibleShared = await fetchSharedRoomsWithDepts(effectiveDeptId, sessionId);
        const targetRoom = accessibleShared.find(r => Number(r.id) === roomId);
        if (!targetRoom) {
            return res.status(403).json({ success: false, message: 'This room is not a shared room assigned to the selected department.' });
        }

        await connection.beginTransaction();
        await connection.query(
            'DELETE FROM room_department_preferences WHERE room_id = ? AND department_id = ?',
            [roomId, effectiveDeptId]
        );

        const allowedTypes = new Set(['preferred', 'unavailable']);
        const dedupedMap = new Map();
        if (Array.isArray(preferences)) {
            for (const p of preferences) {
                const dayId = Number(p?.day_id);
                const slotId = Number(p?.time_slot_id);
                if (!dayId || !slotId) continue;
                const rawType = String(p?.preference_type || 'preferred').toLowerCase().trim();
                const prefType = allowedTypes.has(rawType) ? rawType : 'preferred';
                dedupedMap.set(`${dayId}_${slotId}`, [roomId, effectiveDeptId, dayId, slotId, prefType]);
            }
        }

        if (dedupedMap.size > 0) {
            await connection.query(
                `INSERT INTO room_department_preferences (room_id, department_id, day_id, time_slot_id, preference_type)
                 VALUES ?`,
                [Array.from(dedupedMap.values())]
            );
        }

        await connection.commit();
        res.json({ success: true, message: 'Shared room slot preferences updated successfully!' });
    } catch (error) {
        await connection.rollback();
        next(error);
    } finally {
        connection.release();
    }
};
