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
