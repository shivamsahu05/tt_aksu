import db from '../config/db.js';
import ConflictEngine from '../services/ConflictEngine.js'; // Assuming ConflictEngine exists in services
import { excludeSystemTeachersSql } from '../utils/systemTeachers.js';

// Helper to notify
const notify = async (userId, title, message, type) => {
    await db.query(
        'INSERT INTO notifications (user_id, title, message, type) VALUES (?, ?, ?, ?)',
        [userId, title, message, type]
    );
};

// @route   GET /api/replacements
export const getReplacements = async (req, res, next) => {
    try {
        const { leave_id } = req.query;
        let query = `
            SELECT r.*, t_sub.full_name as substitute_name, t_abs.full_name as absent_teacher,
                   l.leave_start, l.leave_end, d.name as day_name, ts.start_time, ts.end_time,
                   sub.full_name as subject_name
            FROM timetable_replacements r
            LEFT JOIN teacher_leaves l ON r.leave_id = l.id
            LEFT JOIN teachers t_abs ON l.teacher_id = t_abs.id
            JOIN teachers t_sub ON r.substitute_teacher_id = t_sub.id
            LEFT JOIN timetable tt ON r.timetable_id = tt.id
            LEFT JOIN subjects sub ON tt.subject_id = sub.id
            LEFT JOIN days d ON r.day_id = d.id
            LEFT JOIN time_slots ts ON r.time_slot_id = ts.id
        `;
        const params = [];

        if (leave_id) {
            query += ' WHERE r.leave_id = ?';
            params.push(leave_id);
        }

        query += ' ORDER BY r.created_at DESC';

        const [replacements] = await db.query(query, params);
        res.json({ success: true, data: replacements });
    } catch (error) {
        next(error);
    }
};

// Helper: resolve all timetable slot rows & time ranges spanned by a slot (including multi-slot lab_group_id)
const resolveTargetSlotCluster = async (timetable_id, day_id, time_slot_id) => {
    let targetRows = [];
    if (timetable_id) {
        const [baseRows] = await db.query(
            `SELECT t.id, t.session_id, t.day_id, t.time_slot_id, t.lab_group_id, ts.start_time, ts.end_time
             FROM timetable t
             JOIN time_slots ts ON t.time_slot_id = ts.id
             WHERE t.id = ? LIMIT 1`,
            [timetable_id]
        );
        if (baseRows.length > 0) {
            const base = baseRows[0];
            if (base.lab_group_id) {
                const [groupRows] = await db.query(
                    `SELECT t.id, t.session_id, t.day_id, t.time_slot_id, t.lab_group_id, ts.start_time, ts.end_time
                     FROM timetable t
                     JOIN time_slots ts ON t.time_slot_id = ts.id
                     WHERE t.lab_group_id = ? AND t.status = 'active'
                     ORDER BY ts.slot_order ASC, ts.start_time ASC`,
                    [base.lab_group_id]
                );
                if (groupRows.length > 0) targetRows = groupRows;
            }
            if (targetRows.length === 0) targetRows = [base];
        }
    }

    if (targetRows.length === 0 && time_slot_id) {
        const [tsRows] = await db.query(
            'SELECT id as time_slot_id, start_time, end_time FROM time_slots WHERE id = ? LIMIT 1',
            [time_slot_id]
        );
        targetRows = [{
            id: timetable_id ? Number(timetable_id) : null,
            day_id: Number(day_id),
            time_slot_id: Number(time_slot_id),
            start_time: tsRows[0]?.start_time || null,
            end_time: tsRows[0]?.end_time || null
        }];
    }

    const slotIds = [...new Set(targetRows.map(r => Number(r.time_slot_id)).filter(Boolean))];
    const ranges = [];
    const rangeSeen = new Set();
    for (const r of targetRows) {
        if (r.start_time && r.end_time) {
            const key = `${r.start_time}-${r.end_time}`;
            if (!rangeSeen.has(key)) {
                rangeSeen.add(key);
                ranges.push({ start_time: r.start_time, end_time: r.end_time });
            }
        }
    }
    return { targetRows, slotIds, ranges };
};

// @route   GET /api/replacements/suggestions
// Suggests free teachers across ALL departments for every slot spanned (including 2-slot Labs)
export const suggestSubstitutes = async (req, res, next) => {
    try {
        const { session_id, day_id, time_slot_id, absent_teacher_id, department_id, timetable_id, date } = req.query;

        if (!session_id || !day_id || !time_slot_id) {
            return res.status(400).json({ success: false, message: 'Missing required parameters' });
        }

        // Resolve full slot span (e.g., both P6 & P7 if this is a 2-slot Lab)
        const { slotIds: targetSlotIds, ranges: targetRanges } = await resolveTargetSlotCluster(timetable_id, day_id, time_slot_id);
        const effectiveSlotIds = targetSlotIds.length > 0 ? targetSlotIds : [Number(time_slot_id)];

        // Resolve effective target department (dept scope -> query department_id -> slot's class dept -> absent teacher's primary dept)
        let effectiveDeptId = req.departmentId || (department_id ? parseInt(department_id, 10) : null);
        if (!effectiveDeptId && timetable_id) {
            const [ttRows] = await db.query(
                'SELECT c.department_id FROM timetable t JOIN sections sec ON t.section_id = sec.id JOIN classes c ON sec.class_id = c.id WHERE t.id = ? LIMIT 1',
                [timetable_id]
            );
            if (ttRows.length > 0) effectiveDeptId = ttRows[0].department_id;
        }
        if (!effectiveDeptId && absent_teacher_id) {
            const [absRows] = await db.query('SELECT department_id FROM teachers WHERE id = ? LIMIT 1', [absent_teacher_id]);
            if (absRows.length > 0) effectiveDeptId = absRows[0].department_id;
        }

        let teacherSql = `
            SELECT t.id, t.full_name, t.short_name, t.designation, t.department_id, t.secondary_departments,
                   d.short_code as department_code, d.name as department_name
            FROM teachers t
            LEFT JOIN departments d ON t.department_id = d.id
            WHERE t.is_active = 1 AND t.id != ?
              AND ${excludeSystemTeachersSql('t')}
        `;
        const teacherParams = [absent_teacher_id || 0];

        if (effectiveDeptId) {
            teacherSql += ` AND (t.department_id = ? OR (t.secondary_departments IS NOT NULL AND t.secondary_departments != '' AND (JSON_CONTAINS(t.secondary_departments, ?) OR JSON_CONTAINS(t.secondary_departments, ?))))`;
            teacherParams.push(effectiveDeptId, `"${effectiveDeptId}"`, String(effectiveDeptId));
        }

        teacherSql += ' ORDER BY t.full_name ASC';

        const [teachers] = await db.query(teacherSql, teacherParams);

        // Build overlap clause covering exact slot IDs + overlapping start/end times across ALL departments
        const slotPlaceholders = effectiveSlotIds.map(() => '?').join(',');
        const overlapClauses = [`t.time_slot_id IN (${slotPlaceholders})`];
        const overlapParams = [...effectiveSlotIds];
        for (const rg of targetRanges) {
            overlapClauses.push('(ts.start_time < ? AND ts.end_time > ?)');
            overlapParams.push(rg.end_time, rg.start_time);
        }

        // Preload busy teachers across ALL departments in the requested or active sessions for ANY of the spanned slots/times
        const [busyRows] = await db.query(
            `SELECT DISTINCT t.teacher_id
             FROM timetable t
             JOIN time_slots ts ON t.time_slot_id = ts.id
             WHERE (t.session_id = ? OR t.session_id IN (SELECT id FROM academic_sessions WHERE is_active = 1))
               AND t.day_id = ?
               AND t.status = 'active'
               AND t.teacher_id IS NOT NULL
               AND (${overlapClauses.join(' OR ')})`,
            [session_id, day_id, ...overlapParams]
        );
        const busyTeacherIds = new Set(busyRows.map(r => Number(r.teacher_id)));

        const targetDate = date || null;
        const replOverlapClauses = [`r.time_slot_id IN (${slotPlaceholders})`];
        const replOverlapParams = [...effectiveSlotIds];
        for (const rg of targetRanges) {
            replOverlapClauses.push('(ts.start_time < ? AND ts.end_time > ?)');
            replOverlapParams.push(rg.end_time, rg.start_time);
        }

        const [subBusyRows] = await db.query(
            `SELECT DISTINCT r.substitute_teacher_id
             FROM timetable_replacements r
             JOIN time_slots ts ON r.time_slot_id = ts.id
             LEFT JOIN teacher_leaves l ON r.leave_id = l.id
             WHERE r.day_id = ? AND LOWER(r.status) IN ('approved', 'pending')
               AND (${replOverlapClauses.join(' OR ')})
               AND (
                   (r.leave_id IS NOT NULL AND DATE(l.leave_start) <= ${targetDate ? '?' : 'CURDATE()'} AND DATE(l.leave_end) >= ${targetDate ? '?' : 'CURDATE()'})
                   OR (r.leave_id IS NULL AND (r.effective_date IS NULL OR r.effective_date = ${targetDate ? '?' : 'CURDATE()'}))
               )`,
            targetDate ? [day_id, ...replOverlapParams, targetDate, targetDate, targetDate] : [day_id, ...replOverlapParams]
        );
        subBusyRows.forEach(r => busyTeacherIds.add(Number(r.substitute_teacher_id)));

        if (targetDate) {
            const [leaveRows] = await db.query(
                "SELECT DISTINCT teacher_id FROM teacher_leaves WHERE LOWER(status) IN ('approved', 'pending') AND DATE(leave_start) <= ? AND DATE(leave_end) >= ?",
                [targetDate, targetDate]
            );
            leaveRows.forEach(r => busyTeacherIds.add(Number(r.teacher_id)));
        }

        const [workloadRows] = await db.query(
            "SELECT teacher_id, COUNT(*) as cnt FROM timetable WHERE session_id = ? AND status = 'active' AND teacher_id IS NOT NULL GROUP BY teacher_id",
            [session_id]
        );
        const workloadMap = new Map(workloadRows.map(w => [Number(w.teacher_id), Number(w.cnt || 0)]));

        // Load teacher preferences for this day & spanned slot(s) to exclude Unavailable (general only; per-subject unavail doesn't block substituting another subject)
        const isLabSlot = effectiveSlotIds.length > 1;
        const [prefRows] = await db.query(
            `SELECT teacher_id, time_slot_id, preference_type, subject_id
             FROM teacher_preferences
             WHERE day_id = ? AND time_slot_id IN (${slotPlaceholders})`,
            [day_id, ...effectiveSlotIds]
        );
        const prefMap = new Map();
        prefRows.forEach(p => {
            const tId = Number(p.teacher_id);
            if (!prefMap.has(tId)) prefMap.set(tId, []);
            prefMap.get(tId).push(p);
        });

        const suggestions = teachers
            .filter(t => {
                const tId = Number(t.id);
                if (busyTeacherIds.has(tId)) return false;
                const pRows = prefMap.get(tId) || [];
                if (pRows.some(p => p.preference_type === 'unavailable' && !p.subject_id)) return false;
                return true;
            })
            .map(t => {
                const tId = Number(t.id);
                const isPrimaryDept = effectiveDeptId ? Number(t.department_id) === Number(effectiveDeptId) : true;
                const pTypes = (prefMap.get(tId) || []).filter(p => !p.subject_id).map(p => p.preference_type);
                const exactType = isLabSlot ? 'preferred_lab' : 'preferred_theory';
                const hasExactPref = pTypes.includes(exactType) || (isLabSlot ? pTypes.includes('preferred_lab_1slot') : pTypes.includes('preferred_theory_block'));
                const hasGeneralPref = pTypes.includes('preferred');
                return {
                    ...t,
                    is_primary_dept: isPrimaryDept,
                    is_secondary_dept: !isPrimaryDept,
                    is_preferred: hasExactPref || hasGeneralPref,
                    preference_match: pTypes.includes(exactType)
                        ? exactType
                        : (isLabSlot && pTypes.includes('preferred_lab_1slot')
                            ? 'preferred_lab_1slot'
                            : (!isLabSlot && pTypes.includes('preferred_theory_block') ? 'preferred_theory_block' : (hasGeneralPref ? 'preferred' : null))),
                    current_workload: workloadMap.get(tId) || 0
                };
            });

        // Sort: Primary department first -> Type-Preferred match -> Secondary department -> A-Z
        suggestions.sort((a, b) => {
            if (a.is_primary_dept !== b.is_primary_dept) return a.is_primary_dept ? -1 : 1;
            const aRank = (a.preference_match === exactType || (isLabSlot && a.preference_match === 'preferred_lab_1slot') || (!isLabSlot && a.preference_match === 'preferred_theory_block')) ? 2 : (a.is_preferred ? 1 : 0);
            const bRank = (b.preference_match === exactType || (isLabSlot && b.preference_match === 'preferred_lab_1slot') || (!isLabSlot && b.preference_match === 'preferred_theory_block')) ? 2 : (b.is_preferred ? 1 : 0);
            if (aRank !== bRank) return bRank - aRank;
            return String(a.full_name || '').localeCompare(String(b.full_name || ''));
        });

        res.json({ success: true, data: suggestions });
    } catch (error) {
        next(error);
    }
};

// @route   GET /api/replacements/daily-suggestions
// Suggests free teachers for all absent teachers on a specific date
export const getDailySuggestions = async (req, res, next) => {
    try {
        const { date, session_id } = req.query;
        if (!date || !session_id) {
            return res.status(400).json({ success: false, message: 'Missing required parameters' });
        }

        const parts = date.split('-').map(Number);
        const dateObj = new Date(parts[0], parts[1] - 1, parts[2]);
        const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
        const dayName = dayNames[dateObj.getDay()];

        // Find the day_id
        const [dayRows] = await db.query('SELECT id FROM days WHERE name = ? OR name LIKE ? LIMIT 1', [dayName, dayName + '%']);
        if (dayRows.length === 0) return res.json({ success: true, data: [] });
        const day_id = dayRows[0].id;

        // Find all teachers on leave on this date (approved or pending)
        const [leaves] = await db.query(`
            SELECT l.id as leave_id, l.teacher_id, t.full_name as teacher_name
            FROM teacher_leaves l
            JOIN teachers t ON l.teacher_id = t.id
            WHERE LOWER(l.status) IN ('approved', 'pending') 
              AND DATE(l.leave_start) <= ? 
              AND DATE(l.leave_end) >= ?
        `, [date, date]);

        const result = [];

        // For each absent teacher, find their classes and suggest substitutes
        for (let leave of leaves) {
            let [classes] = await db.query(`
                SELECT tt.id as timetable_id, tt.time_slot_id, tt.day_id, tt.section_id, tt.subject_id,
                       sub.subject_code, sub.full_name as subject_name,
                       ts.start_time, ts.end_time, ts.slot_order,
                       cls.program_name, cls.semester, sec.section_name
                FROM timetable tt
                JOIN subjects sub ON tt.subject_id = sub.id
                JOIN time_slots ts ON tt.time_slot_id = ts.id
                JOIN sections sec ON tt.section_id = sec.id
                JOIN classes cls ON sec.class_id = cls.id
                WHERE tt.teacher_id = ? AND tt.day_id = ? AND tt.session_id = ? AND tt.status = 'active'
                ORDER BY ts.slot_order ASC
            `, [leave.teacher_id, day_id, session_id]);

            if (classes.length === 0) {
                [classes] = await db.query(`
                    SELECT tt.id as timetable_id, tt.time_slot_id, tt.day_id, tt.section_id, tt.subject_id,
                           sub.subject_code, sub.full_name as subject_name,
                           ts.start_time, ts.end_time, ts.slot_order,
                           cls.program_name, cls.semester, sec.section_name
                    FROM timetable tt
                    JOIN subjects sub ON tt.subject_id = sub.id
                    JOIN time_slots ts ON tt.time_slot_id = ts.id
                    JOIN sections sec ON tt.section_id = sec.id
                    JOIN classes cls ON sec.class_id = cls.id
                    WHERE tt.teacher_id = ? AND tt.day_id = ? AND tt.status = 'active'
                    ORDER BY ts.slot_order ASC
                `, [leave.teacher_id, day_id]);
            }

            if (classes.length === 0) continue;

            const missingClasses = [];

            for (let cls of classes) {
                // Check if already replaced
                const [replacementsByLeave] = await db.query(`
                    SELECT r.id, t.full_name as substitute_name 
                    FROM timetable_replacements r
                    JOIN teachers t ON r.substitute_teacher_id = t.id
                    WHERE r.leave_id = ? AND r.time_slot_id = ? AND r.day_id = ?
                `, [leave.leave_id, cls.time_slot_id, day_id]);

                const isReplaced = replacementsByLeave.length > 0;
                let suggestions = [];

                if (!isReplaced) {
                    // Find available teachers
                    const [availableTeachers] = await db.query(`
                        SELECT t.id, t.full_name, t.short_name, t.designation,
                        (SELECT COUNT(*) FROM timetable WHERE teacher_id = t.id AND status = 'active') as current_workload
                    FROM teachers t
                        WHERE t.is_active = 1 AND t.id != ?
                          AND ${excludeSystemTeachersSql('t')}
                          AND t.id NOT IN (
                              SELECT teacher_id FROM teacher_leaves 
                              WHERE LOWER(status) IN ('approved', 'pending') AND DATE(leave_start) <= ? AND DATE(leave_end) >= ?
                          )
                          AND t.id NOT IN (
                              SELECT teacher_id FROM timetable 
                              WHERE day_id = ? AND time_slot_id = ? AND status = 'active'
                          )
                          AND t.id NOT IN (
                              SELECT teacher_id FROM teacher_preferences
                              WHERE day_id = ? AND time_slot_id = ? AND preference_type = 'unavailable' AND subject_id IS NULL
                          )
                          AND t.id NOT IN (
                              SELECT r.substitute_teacher_id FROM timetable_replacements r
                              JOIN teacher_leaves l ON r.leave_id = l.id
                              WHERE r.day_id = ? AND r.time_slot_id = ? AND r.status = 'approved'
                                AND DATE(l.leave_start) <= ? AND DATE(l.leave_end) >= ?
                          )
                        ORDER BY current_workload ASC
                    `, [leave.teacher_id, date, date, day_id, cls.time_slot_id, day_id, cls.time_slot_id, day_id, cls.time_slot_id, date, date]);
                    
                    suggestions = availableTeachers;
                }

                missingClasses.push({
                    ...cls,
                    is_replaced: isReplaced,
                    substitute_name: isReplaced ? replacementsByLeave[0].substitute_name : null,
                    suggestions
                });
            }

            result.push({
                leave_id: leave.leave_id,
                teacher_id: leave.teacher_id,
                teacher_name: leave.teacher_name,
                missing_classes: missingClasses
            });
        }

        res.json({ success: true, data: result, day_id });

    } catch (error) {
        console.error("Error in daily-suggestions:", error);
        res.status(500).json({ success: false, message: error.message, stack: error.stack });
    }
};

export const assignReplacement = async (req, res, next) => {
    try {
        let { leave_id, substitute_teacher_id, timetable_id, day_id, time_slot_id, absent_teacher_id, date, is_special_slot } = req.body;

        if (!substitute_teacher_id || !timetable_id || !day_id || !time_slot_id) {
            return res.status(400).json({ success: false, message: 'substitute_teacher_id, timetable_id, day_id, and time_slot_id are required.' });
        }

        // Check whether this slot is Self Learning / Library / no real absent teacher (never insert Class Teacher into teacher_leaves)
        let isSpecialSlot = Boolean(is_special_slot) || !absent_teacher_id;
        const [ttMeta] = await db.query(`
            SELECT t.teacher_id, sub.short_code, sub.full_name as subject_name, tch.full_name as teacher_name
            FROM timetable t
            LEFT JOIN subjects sub ON t.subject_id = sub.id
            LEFT JOIN teachers tch ON t.teacher_id = tch.id
            WHERE t.id = ? LIMIT 1
        `, [timetable_id]);

        if (ttMeta.length > 0) {
            const m = ttMeta[0];
            const sName = String(m.subject_name || '').toLowerCase().trim();
            const sCode = String(m.short_code || '').toUpperCase().trim();
            const tName = String(m.teacher_name || '').toLowerCase();
            if (
                !m.teacher_id ||
                tName.includes('class teacher') ||
                sCode === 'SL' || sCode === 'LIB' ||
                sName.includes('self learning') || sName === 'library' || sName === 'library period'
            ) {
                isSpecialSlot = true;
            }
        }

        if (!isSpecialSlot && !leave_id && !(absent_teacher_id && date)) {
            return res.status(400).json({ success: false, message: 'leave_id is required or absent_teacher_id and date must be provided.' });
        }

        // Expand all slot rows for multi-slot Labs (lab_group_id) so conflicts & engagement cover ALL spanned periods
        const { targetRows: clusterRows, slotIds: targetSlotIds, ranges: targetRanges } = await resolveTargetSlotCluster(timetable_id, day_id, time_slot_id);
        const effectiveSlotIds = targetSlotIds.length > 0 ? targetSlotIds : [Number(time_slot_id)];
        const slotPlaceholders = effectiveSlotIds.map(() => '?').join(',');

        const ttOverlapClauses = [`t.time_slot_id IN (${slotPlaceholders})`];
        const ttOverlapParams = [...effectiveSlotIds];
        for (const rg of targetRanges) {
            ttOverlapClauses.push('(ts.start_time < ? AND ts.end_time > ?)');
            ttOverlapParams.push(rg.end_time, rg.start_time);
        }

        // Check if substitute is already busy across ALL departments in timetable or another replacement at ANY spanned slot
        const [busy] = await db.query(
            `SELECT t.id
             FROM timetable t
             JOIN time_slots ts ON t.time_slot_id = ts.id
             WHERE t.teacher_id = ? AND t.day_id = ? AND t.status = 'active'
               AND t.session_id IN (SELECT id FROM academic_sessions WHERE is_active = 1 UNION SELECT session_id FROM timetable WHERE id = ?)
               AND (${ttOverlapClauses.join(' OR ')})
             LIMIT 1`,
            [substitute_teacher_id, day_id, timetable_id, ...ttOverlapParams]
        );

        if (busy.length > 0) {
            return res.status(409).json({ success: false, message: 'Conflict: Teacher already has a class in one of the required slots across departments.' });
        }

        const effectiveDate = date || null;
        const clusterTimetableIds = [...new Set(clusterRows.map(r => Number(r.id)).filter(Boolean))];
        const excludeTtIds = clusterTimetableIds.length > 0 ? clusterTimetableIds : [Number(timetable_id)];
        const excludePlaceholders = excludeTtIds.map(() => '?').join(',');

        const replOverlapClauses = [`r.time_slot_id IN (${slotPlaceholders})`];
        const replOverlapParams = [...effectiveSlotIds];
        for (const rg of targetRanges) {
            replOverlapClauses.push('(ts.start_time < ? AND ts.end_time > ?)');
            replOverlapParams.push(rg.end_time, rg.start_time);
        }

        const [subBusy] = await db.query(
            `SELECT r.id
             FROM timetable_replacements r
             JOIN time_slots ts ON r.time_slot_id = ts.id
             LEFT JOIN teacher_leaves l ON r.leave_id = l.id
             WHERE r.substitute_teacher_id = ? AND r.day_id = ? AND LOWER(r.status) IN ('approved', 'pending')
               AND r.timetable_id NOT IN (${excludePlaceholders})
               AND (${replOverlapClauses.join(' OR ')})
               AND (
                   (r.leave_id IS NOT NULL AND DATE(l.leave_start) <= ${effectiveDate ? '?' : 'CURDATE()'} AND DATE(l.leave_end) >= ${effectiveDate ? '?' : 'CURDATE()'})
                   OR (r.leave_id IS NULL AND (r.effective_date IS NULL OR r.effective_date = ${effectiveDate ? '?' : 'CURDATE()'}))
               )
             LIMIT 1`,
            effectiveDate
                ? [substitute_teacher_id, day_id, ...excludeTtIds, ...replOverlapParams, effectiveDate, effectiveDate, effectiveDate]
                : [substitute_teacher_id, day_id, ...excludeTtIds, ...replOverlapParams]
        );

        if (subBusy.length > 0) {
            return res.status(409).json({ success: false, message: 'Conflict: Selected teacher is already engaged in another slot at this time.' });
        }

        // Only auto-create a 1-day leave AFTER passing all conflict checks (for regular absent teachers only)
        if (!isSpecialSlot && !leave_id && absent_teacher_id && date) {
            const [leaveResult] = await db.query(`
                INSERT INTO teacher_leaves (teacher_id, leave_start, leave_end, reason, status)
                VALUES (?, ?, ?, 'Auto-generated for daily engagement', 'approved')
            `, [absent_teacher_id, date, date]);
            leave_id = leaveResult.insertId;
        }

        // Ensure nullable leave_id column exists when assigning direct Self Learning / Library engagement
        if (isSpecialSlot && !leave_id) {
            try {
                const [trCols] = await db.query("SHOW COLUMNS FROM timetable_replacements WHERE Field = 'leave_id'");
                if (trCols.length > 0 && trCols[0].Null === 'NO') {
                    await db.query("ALTER TABLE timetable_replacements MODIFY COLUMN leave_id INT(10) UNSIGNED NULL DEFAULT NULL");
                }
            } catch {
                // Handled gracefully if already nullable
            }
        }

        const rowsToEngage = clusterRows.length > 0
            ? clusterRows.map(r => ({ ttId: Number(r.id), slotId: Number(r.time_slot_id), dayId: Number(r.day_id || day_id) }))
            : [{ ttId: Number(timetable_id), slotId: Number(time_slot_id), dayId: Number(day_id) }];

        const insertedIds = [];
        for (const target of rowsToEngage) {
            const [result] = await db.query(`
                INSERT INTO timetable_replacements (leave_id, substitute_teacher_id, timetable_id, day_id, time_slot_id, effective_date, status)
                VALUES (?, ?, ?, ?, ?, ?, 'approved')
            `, [leave_id || null, substitute_teacher_id, target.ttId, target.dayId, target.slotId, effectiveDate]);
            insertedIds.push(result.insertId);
        }

        await db.query(`INSERT INTO audit_logs (user_id, action, table_name, record_id, new_value) VALUES (?, ?, ?, ?, ?)`, 
            [req.user.id, 'assign_replacement', 'timetable_replacements', insertedIds[0] || null, JSON.stringify({ ...req.body, engaged_ids: insertedIds })]);

        // Notify Substitute
        const [subUser] = await db.query('SELECT u.id FROM users u JOIN teachers t ON u.email = t.email WHERE t.id = ?', [substitute_teacher_id]);
        if (subUser.length > 0) {
            await notify(subUser[0].id, 'Substitution Assigned', `You have been assigned as a substitute.`, 'timetable');
        }

        res.status(201).json({ success: true, message: 'Replacement assigned successfully' });
    } catch (error) {
        next(error);
    }
};

// @route   PUT /api/replacements/:id/status
export const updateReplacementStatus = async (req, res, next) => {
    try {
        const { id } = req.params;
        const { status } = req.body; // 'approved', 'rejected'

        await db.query('UPDATE timetable_replacements SET status = ? WHERE id = ?', [status, id]);
        
        await db.query(`INSERT INTO audit_logs (user_id, action, table_name, record_id, new_value) VALUES (?, ?, ?, ?, ?)`, 
            [req.user.id, 'update_replacement_status', 'timetable_replacements', id, JSON.stringify({ status })]);

        res.json({ success: true, message: `Replacement ${status} successfully` });
    } catch (error) {
        next(error);
    }
};

// @route   DELETE /api/replacements/:id
export const deleteReplacement = async (req, res, next) => {
    try {
        const { id } = req.params;

        const [existing] = await db.query('SELECT * FROM timetable_replacements WHERE id = ?', [id]);
        if (existing.length === 0) {
            return res.status(404).json({ success: false, message: 'Replacement not found.' });
        }
        const row = existing[0];

        // If this replacement belongs to a multi-slot Lab (lab_group_id), clear all sibling slot engagements together
        let deletedIds = [row.id];
        if (row.timetable_id) {
            const [ttRow] = await db.query('SELECT lab_group_id FROM timetable WHERE id = ? LIMIT 1', [row.timetable_id]);
            const labGroupId = ttRow[0]?.lab_group_id;
            if (labGroupId) {
                const [sibRepls] = await db.query(
                    `SELECT r.id
                     FROM timetable_replacements r
                     JOIN timetable t ON r.timetable_id = t.id
                     WHERE t.lab_group_id = ? AND r.substitute_teacher_id = ?
                       AND ((r.effective_date IS NULL AND ? IS NULL) OR r.effective_date = ?)`,
                    [labGroupId, row.substitute_teacher_id, row.effective_date, row.effective_date]
                );
                if (sibRepls.length > 0) {
                    deletedIds = [...new Set([row.id, ...sibRepls.map(s => s.id)])];
                }
            }
        }

        await db.query('DELETE FROM timetable_replacements WHERE id IN (?)', [deletedIds]);
        
        await db.query(`INSERT INTO audit_logs (user_id, action, table_name, record_id, old_value) VALUES (?, ?, ?, ?, ?)`, 
            [req.user.id, 'delete_replacement', 'timetable_replacements', id, JSON.stringify({ existing: existing[0], deletedIds })]);

        res.json({ success: true, message: 'Replacement cleared successfully.' });
    } catch (error) {
        next(error);
    }
};

// @route   DELETE /api/replacements/daily/all
export const deleteDailyReplacements = async (req, res, next) => {
    try {
        const { date, department_id } = req.query;
        if (!date) {
            return res.status(400).json({ success: false, message: 'date is required' });
        }

        const dateObj = new Date(date);
        const dayName = dateObj.toLocaleDateString('en-US', { weekday: 'long' });
        
        const [dayResult] = await db.query('SELECT id FROM days WHERE name = ? OR name LIKE ? LIMIT 1', [dayName, dayName + '%']);
        if (dayResult.length === 0) {
            return res.json({ success: true, message: 'No replacements found to clear.' });
        }
        const day_id = dayResult[0].id;

        let query = 'SELECT r.id FROM timetable_replacements r';
        let params = [];
        const effectiveDeptId = req.departmentId || department_id;

        if (effectiveDeptId) {
            query += ` 
                JOIN timetable t ON r.timetable_id = t.id 
                JOIN sections sec ON t.section_id = sec.id 
                JOIN classes c ON sec.class_id = c.id 
                WHERE c.department_id = ? AND r.day_id = ?
            `;
            params.push(effectiveDeptId, day_id);
        } else {
            query += ' WHERE r.day_id = ?';
            params.push(day_id);
        }

        const [replacements] = await db.query(query, params);
        if (replacements.length === 0) {
            return res.json({ success: true, message: 'No engagements found to clear for this date.' });
        }

        const idsToDelete = replacements.map(r => r.id);
        
        await db.query(`DELETE FROM timetable_replacements WHERE id IN (?)`, [idsToDelete]);
        
        await db.query(`INSERT INTO audit_logs (user_id, action, table_name, record_id, old_value) VALUES (?, ?, ?, ?, ?)`, 
            [req.user.id, 'delete_daily_replacements', 'timetable_replacements', null, JSON.stringify({ ids: idsToDelete, date, department_id })]);

        res.json({ success: true, message: `Cleared ${idsToDelete.length} engagements successfully.` });
    } catch (error) {
        next(error);
    }
};
