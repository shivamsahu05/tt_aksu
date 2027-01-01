import db from '../config/db.js';
import { validationResult } from 'express-validator';

/**
 * Fetches all campus buildings/blocks with room, department, and class usage counts
 * plus distinct linked department IDs for portal filters.
 */
export const fetchAllBuildingsWithUsage = async () => {
    const [rows] = await db.query(`
        SELECT b.id, b.name,
               (SELECT COUNT(*) FROM rooms r WHERE r.building_id = b.id) as room_count,
               (SELECT COUNT(*) FROM departments d WHERE d.building_id = b.id) as department_count,
               (SELECT COUNT(*) FROM classes c WHERE c.building_id = b.id) as override_class_count,
               (SELECT COUNT(DISTINCT c.id)
                FROM timetable t
                JOIN academic_sessions sess ON t.session_id = sess.id AND sess.is_active = 1
                JOIN rooms r ON t.room_id = r.id
                JOIN sections sec ON t.section_id = sec.id
                JOIN classes c ON sec.class_id = c.id AND c.is_active = 1
                WHERE r.building_id = b.id AND t.status = 'active'
               ) as scheduled_class_count,
               (SELECT COUNT(DISTINCT c.id)
                FROM sections sec
                JOIN rooms r ON sec.home_room_id = r.id
                JOIN classes c ON sec.class_id = c.id AND c.is_active = 1
                JOIN academic_sessions sess ON c.session_id = sess.id AND sess.is_active = 1
                WHERE r.building_id = b.id
               ) as home_room_class_count
        FROM buildings b
        ORDER BY b.name ASC
    `);

    const [roomMappings] = await db.query(`
        SELECT DISTINCT r.building_id, COALESCE(rd.department_id, r.department_id) as department_id
        FROM rooms r
        LEFT JOIN room_departments rd ON r.id = rd.room_id
        WHERE r.department_id IS NOT NULL OR rd.department_id IS NOT NULL
    `);

    const [deptMappings] = await db.query(`
        SELECT id as department_id, building_id
        FROM departments
        WHERE building_id IS NOT NULL
    `);

    return rows.map((b) => {
        const deptSet = new Set();
        roomMappings.forEach((m) => {
            if (Number(m.building_id) === Number(b.id) && m.department_id) {
                deptSet.add(Number(m.department_id));
            }
        });
        deptMappings.forEach((d) => {
            if (Number(d.building_id) === Number(b.id) && d.department_id) {
                deptSet.add(Number(d.department_id));
            }
        });
        const scheduledCount = Number(b.scheduled_class_count || 0);
        const homeRoomCount = Number(b.home_room_class_count || 0);
        return {
            id: b.id,
            name: b.name,
            room_count: Number(b.room_count || 0),
            department_count: Number(b.department_count || 0),
            class_count: scheduledCount > 0 ? scheduledCount : homeRoomCount,
            scheduled_class_count: scheduledCount,
            home_room_class_count: homeRoomCount,
            override_class_count: Number(b.override_class_count || 0),
            department_ids: Array.from(deptSet)
        };
    });
};

// @route   GET /api/buildings
export const getBuildings = async (req, res, next) => {
    try {
        const search = String(req.query.search || '').trim().toLowerCase();
        const page = parseInt(req.query.page, 10);
        const limit = parseInt(req.query.limit, 10);

        let all = await fetchAllBuildingsWithUsage();
        if (search) {
            all = all.filter((b) => String(b.name || '').toLowerCase().includes(search));
        }

        if (!isNaN(page) && page > 0 && !isNaN(limit) && limit > 0) {
            const totalRows = all.length;
            const totalPages = Math.max(1, Math.ceil(totalRows / limit));
            const offset = (page - 1) * limit;
            return res.json({
                success: true,
                data: all.slice(offset, offset + limit),
                all_buildings: all,
                pagination: { page, limit, totalRows, totalPages }
            });
        }

        res.json({ success: true, data: all });
    } catch (error) {
        next(error);
    }
};

// @route   POST /api/buildings
export const createBuilding = async (req, res, next) => {
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return res.status(400).json({ success: false, message: errors.array()[0]?.msg || 'Invalid input', errors: errors.array() });
        }

        const cleanName = String(req.body.name || '').replace(/\s+/g, ' ').trim();
        const [existing] = await db.query(
            'SELECT id FROM buildings WHERE LOWER(TRIM(name)) = LOWER(?) LIMIT 1',
            [cleanName]
        );
        if (existing.length > 0) {
            return res.status(409).json({ success: false, message: `Building / Block "${cleanName}" already exists.` });
        }

        const [result] = await db.query('INSERT INTO buildings (name) VALUES (?)', [cleanName]);
        res.status(201).json({
            success: true,
            message: `Building / Block "${cleanName}" added successfully.`,
            id: result.insertId,
            data: { id: result.insertId, name: cleanName }
        });
    } catch (error) {
        next(error);
    }
};

// @route   PUT /api/buildings/:id
export const updateBuilding = async (req, res, next) => {
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return res.status(400).json({ success: false, message: errors.array()[0]?.msg || 'Invalid input', errors: errors.array() });
        }

        const { id } = req.params;
        const cleanName = String(req.body.name || '').replace(/\s+/g, ' ').trim();

        const [current] = await db.query('SELECT id FROM buildings WHERE id = ? LIMIT 1', [id]);
        if (current.length === 0) {
            return res.status(404).json({ success: false, message: 'Building / Block not found.' });
        }

        const [dup] = await db.query(
            'SELECT id FROM buildings WHERE LOWER(TRIM(name)) = LOWER(?) AND id != ? LIMIT 1',
            [cleanName, id]
        );
        if (dup.length > 0) {
            return res.status(409).json({ success: false, message: `Another Building / Block named "${cleanName}" already exists.` });
        }

        await db.query('UPDATE buildings SET name = ? WHERE id = ?', [cleanName, id]);
        res.json({ success: true, message: `Building / Block updated to "${cleanName}".` });
    } catch (error) {
        next(error);
    }
};

// @route   DELETE /api/buildings/:id
export const deleteBuilding = async (req, res, next) => {
    try {
        const { id } = req.params;
        const [rows] = await db.query('SELECT id, name FROM buildings WHERE id = ? LIMIT 1', [id]);
        if (rows.length === 0) {
            return res.status(404).json({ success: false, message: 'Building / Block not found.' });
        }

        const [[roomRef]] = await db.query('SELECT COUNT(*) as cnt FROM rooms WHERE building_id = ?', [id]);
        const [[deptRef]] = await db.query('SELECT COUNT(*) as cnt FROM departments WHERE building_id = ?', [id]);
        const [[classRef]] = await db.query('SELECT COUNT(*) as cnt FROM classes WHERE building_id = ?', [id]);

        const usedParts = [];
        if (roomRef.cnt > 0) usedParts.push(`${roomRef.cnt} room(s)`);
        if (deptRef.cnt > 0) usedParts.push(`${deptRef.cnt} department(s)`);
        if (classRef.cnt > 0) usedParts.push(`${classRef.cnt} class override(s)`);

        if (usedParts.length > 0) {
            return res.status(409).json({
                success: false,
                message: `Cannot delete "${rows[0].name}" because it is currently assigned to ${usedParts.join(', ')}. Rename it instead or reassign them first.`
            });
        }

        await db.query('DELETE FROM buildings WHERE id = ?', [id]);
        res.json({ success: true, message: `Building / Block "${rows[0].name}" deleted.` });
    } catch (error) {
        next(error);
    }
};
