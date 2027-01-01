import db from '../config/db.js';
import ConflictEngine from './ConflictEngine.js';
import { GreedyHeuristicStrategy } from './SchedulingStrategy.js';
import { getTimeSlotsForDepartment } from '../utils/timeSlotHelper.js';
import { doesPrefTargetMatch, evaluateTeacherSlotPref } from '../utils/preferenceHelper.js';
import { ensureSystemTeachers } from '../utils/systemTeachers.js';
import { ensureCombinedTheoryColumn } from '../utils/allocationSchemaHelper.js';
import { ensureRoomDepartmentPreferencesTable } from '../controllers/teacherPreferenceController.js';
import { ensureMergedSubjectTables } from '../utils/subjectMergeHelper.js';

class TimetableEngine {
    constructor() {
        this.db = db;
    }

    async loadContext(sessionId, options = {}) {
        const context = {
            settings: {},
            days: [],
            timeSlots: [],
            teachers: new Map(),
            rooms: new Map(),
            sections: new Map(),
            subjects: new Map(),
            classElectives: new Map(), // `${class_id}_${subject_id}` -> elective split metadata
            allocations: new Map(),
            allocationsList: [],
            timetable: [], // Active timetable entries
            teacherPreferences: new Map(), // teacher_id -> [preferences]
            roomPreferences: new Map(), // room_id -> [department slot preferences]
            mergedSubjectGroups: new Map(), // group_id -> { id, allocation_type, room_id, items: [...] }
            allocMergeGroupMap: new Map(), // `${section_id}_${subject_id}_${allocation_type}` -> groupObj
            libraryAllotments: [] // library allotments: { class_ids, days, start_time, end_time }
        };

        // 1. Settings
        const [settingsRows] = await this.db.query('SELECT setting_key, setting_value FROM settings');
        settingsRows.forEach(row => context.settings[row.setting_key] = row.setting_value);

        // Teacher Preferences
        const [preferences] = await this.db.query('SELECT * FROM teacher_preferences');
        preferences.forEach(p => {
            if (!context.teacherPreferences.has(p.teacher_id)) {
                context.teacherPreferences.set(p.teacher_id, []);
            }
            context.teacherPreferences.get(p.teacher_id).push(p);
        });

        // Shared Room Department Preferences
        await ensureRoomDepartmentPreferencesTable();
        const [roomPrefs] = await this.db.query('SELECT * FROM room_department_preferences');
        roomPrefs.forEach(rp => {
            const rid = Number(rp.room_id);
            if (!context.roomPreferences.has(rid)) {
                context.roomPreferences.set(rid, []);
            }
            context.roomPreferences.get(rid).push(rp);
        });

        // Merged Subject Groups (cross-class / cross-dept same-subject joint scheduling)
        await ensureMergedSubjectTables(this.db);
        const [msgRows] = await this.db.query('SELECT * FROM merged_subject_groups WHERE session_id = ?', [sessionId]);
        if (msgRows.length > 0) {
            const msgIds = msgRows.map(g => g.id);
            const [msgiRows] = await this.db.query('SELECT * FROM merged_subject_group_items WHERE group_id IN (?)', [msgIds]);
            msgRows.forEach(g => {
                const gObj = {
                    ...g,
                    items: msgiRows.filter(it => Number(it.group_id) === Number(g.id))
                };
                context.mergedSubjectGroups.set(Number(g.id), gObj);
                gObj.items.forEach(it => {
                    const mKey = `${it.section_id}_${it.subject_id}_${String(it.allocation_type || 'theory').toLowerCase()}`;
                    context.allocMergeGroupMap.set(mKey, gObj);
                });
            });
        }

        // 2. Days & Slots (TimeSlots will be department-aware later in the strategy, but we can load global default or all)
        const [days] = await this.db.query('SELECT * FROM days ORDER BY day_order ASC');
        context.days = days;

        let deptIdForSlots = null;
        if (options.scope === 'department' && options.targetId) {
            deptIdForSlots = options.targetId;
        } else if (options.scope === 'class' && options.targetId) {
            const [cls] = await this.db.query('SELECT department_id FROM classes WHERE id = ?', [options.targetId]);
            if (cls.length > 0) deptIdForSlots = cls[0].department_id;
        }

        const slots = await getTimeSlotsForDepartment(deptIdForSlots, false);
        context.timeSlots = slots;

        // 3. Teachers
        const [teachers] = await this.db.query('SELECT * FROM teachers WHERE is_active = 1');
        teachers.forEach(t => context.teachers.set(t.id, t));

        // 4. Rooms
        const [rooms] = await this.db.query(`
            SELECT r.*, b.name as building_name, b.name as building, d.short_code as department_code, d.name as department_name
            FROM rooms r
            LEFT JOIN buildings b ON r.building_id = b.id
            LEFT JOIN departments d ON r.department_id = d.id
            WHERE r.is_active = 1
        `);
        const [roomDeptRows] = await this.db.query('SELECT room_id, department_id FROM room_departments');
        rooms.forEach(r => {
            const extraIds = roomDeptRows.filter(rd => rd.room_id === r.id).map(rd => rd.department_id);
            const allIds = [...new Set([...(r.department_id ? [r.department_id] : []), ...extraIds])];
            r.department_ids = allIds;
            context.rooms.set(r.id, r);
        });

        // 5. Sections
        const [sections] = await this.db.query(`
            SELECT s.*, c.session_id, c.department_id, c.class_teacher_id, c.program_name, c.semester, c.term_type,
                   COALESCE(c.building_id, d.building_id) as building_id,
                   c.building_id as class_override_building_id,
                   d.building_id as dept_building_id,
                   d.short_code as dept_short_code,
                   d.name as dept_name
            FROM sections s 
            JOIN classes c ON s.class_id = c.id 
            LEFT JOIN departments d ON c.department_id = d.id
            WHERE c.session_id = ?
        `, [sessionId]);

        // 5a. Estimate missing student strengths based on program average or merge group distribution
        const programStrengths = new Map();
        const mergeGroupCounts = new Map();
        
        // Count sections per merge group
        sections.forEach(s => {
            if (s.merge_group_id) {
                mergeGroupCounts.set(s.merge_group_id, (mergeGroupCounts.get(s.merge_group_id) || 0) + 1);
            }
        });

        // First pass: gather valid strengths for each program
        sections.forEach(s => {
            if (s.program_name && s.student_strength > 0) {
                if (!programStrengths.has(s.program_name)) {
                    programStrengths.set(s.program_name, { total: 0, count: 0 });
                }
                const stats = programStrengths.get(s.program_name);
                stats.total += s.student_strength;
                stats.count += 1;
            }
        });

        // Second pass: apply estimated strengths to sections missing them
        sections.forEach(s => {
            if (!s.student_strength || s.student_strength <= 0) {
                if (s.merge_group_id) {
                    // For merged sections with unknown strength, estimate so the combined group fits standard university rooms (e.g. 50-60 total)
                    const count = mergeGroupCounts.get(s.merge_group_id) || 2;
                    s.student_strength = Math.min(30, Math.round(60 / count));
                    s.estimated_strength = true;
                } else if (s.program_name && programStrengths.has(s.program_name)) {
                    const stats = programStrengths.get(s.program_name);
                    s.student_strength = Math.round(stats.total / stats.count);
                    s.estimated_strength = true;
                } else {
                    // Default section strength for realistic university scheduling
                    s.student_strength = 35; 
                    s.estimated_strength = true;
                }
            }
            context.sections.set(s.id, s);
        });

        // 6. Subjects
        const [subjects] = await this.db.query('SELECT * FROM subjects WHERE is_active = 1');
        subjects.forEach(s => context.subjects.set(s.id, s));

        // 6a. Parallel Elective Split Configurations
        const [ceRows] = await this.db.query(`
            SELECT ce.class_id, ce.subject_id,
                   COALESCE(ce.elective_group, 'G1') as elective_group,
                   ce.student_percent, ce.student_count, ce.batch_code, ce.section_configs
            FROM class_electives ce
            JOIN classes c ON ce.class_id = c.id
            WHERE c.session_id = ?
        `, [sessionId]);
        ceRows.forEach(ce => {
            context.classElectives.set(`${ce.class_id}_${ce.subject_id}`, ce);
        });

        // 7. Allocations (Teacher -> Subject -> Section mappings)
        await ensureCombinedTheoryColumn(this.db);
        const [allocations] = await this.db.query(`
            SELECT ss.*, sub.subject_type, sub.l_credit, sub.t_credit,
                   (COALESCE(sub.l_credit, 0) + COALESCE(sub.t_credit, 0)) as weekly_lectures,
                   sub.p_credit as weekly_practicals, sub.full_name as subject_name,
                   sub.short_code as subject_code, sub.is_nptel, sub.nptel_mode, sub.is_elective, sec.section_name, c.session_id
            FROM section_subjects ss
            JOIN subjects sub ON ss.subject_id = sub.id
            JOIN sections sec ON ss.section_id = sec.id
            JOIN classes c ON sec.class_id = c.id
            WHERE c.session_id = ?
        `, [sessionId]);
        
        context.allocationsByKey = new Map();
        allocations.forEach(a => {
            const pairKey = `${a.section_id}_${a.subject_id}`;
            const typedKey = `${pairKey}_${a.allocation_type || 'theory'}`;
            context.allocations.set(typedKey, a);
            if (!context.allocationsByKey.has(pairKey)) context.allocationsByKey.set(pairKey, []);
            context.allocationsByKey.get(pairKey).push(a);
            context.allocationsList.push(a);
        });

        // 8. Existing Timetable (to respect locked/published entries or for partial generation)
        const [existingTimetable] = await this.db.query(`
            SELECT * FROM timetable WHERE session_id = ? AND status = 'active'
        `, [sessionId]);
        context.timetable = existingTimetable;

        // 9. Library Allotments
        const [libraryAllotments] = await this.db.query(`
            SELECT la.class_ids, la.days, la.start_time, la.end_time
            FROM library_allotments la
            WHERE la.session_id = ?
        `, [sessionId]);
        context.libraryAllotments = libraryAllotments.map(la => ({
            classIds: (la.class_ids || '').split(',').map(Number).filter(Boolean),
            days: (la.days || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean),
            startTime: la.start_time,
            endTime: la.end_time
        }));

        // 10. Ensure & attach system placeholder teacher IDs ('Class Teacher' & 'Online')
        const sysTeachers = await ensureSystemTeachers(this.db);
        context.dummyTeacherId = sysTeachers.classTeacherId;
        context.onlineTeacherId = sysTeachers.onlineTeacherId;
        context.dummyTeacherIds = sysTeachers.dummyTeacherIds;

        return context;
    }

    /**
     * Generates a timetable for a given session.
     * @param {number} sessionId 
     * @param {Object} options - { overwrite: boolean, scope: 'full' | 'department' | 'class', targetId: number }
     */
    async generate(sessionId, options = { overwrite: true }) {
        const connection = await this.db.getConnection();
        try {
            await connection.beginTransaction();

            // Ensure "Remedial Class" subject exists globally
            const [remedialCheck] = await connection.query(`SELECT id FROM subjects WHERE short_code = 'REMEDIAL'`);
            let remedialSubjectId;
            const [dept] = await connection.query(`SELECT id FROM departments LIMIT 1`);
            const deptId = dept.length > 0 ? dept[0].id : 1;
            
            if (remedialCheck.length === 0) {
                const [insertRes] = await connection.query(`
                    INSERT INTO subjects (department_id, full_name, short_code, subject_type, total_credits, l_credit, t_credit, p_credit, is_active, is_elective)
                    VALUES (?, 'Remedial Class', 'REMEDIAL', 'theory', 0, 1, 0, 0, 1, 0)
                `, [deptId]);
                remedialSubjectId = insertRes.insertId;
            } else {
                remedialSubjectId = remedialCheck[0].id;
            }

            // Ensure system placeholder teachers ('Class Teacher' & 'Online') exist cleanly with department_id = NULL
            const sysTeachers = await ensureSystemTeachers(connection);
            const dummyTeacherId = sysTeachers.classTeacherId;

            // Ensure "Library Period" subject exists (used as a gap-fill placeholder in rare edge cases)
            const [libraryCheck] = await connection.query(`SELECT id FROM subjects WHERE short_code = 'LIB'`);
            let librarySubjectId;
            if (libraryCheck.length === 0) {
                const [libInsert] = await connection.query(`
                    INSERT INTO subjects (department_id, full_name, short_code, subject_type, total_credits, l_credit, t_credit, p_credit, is_active, is_elective)
                    VALUES (?, 'Library Period', 'LIB', 'theory', 0, 0, 0, 0, 1, 0)
                `, [deptId]);
                librarySubjectId = libInsert.insertId;
            } else {
                librarySubjectId = libraryCheck[0].id;
            }

            // Ensure "Self Learning" subject exists (fills internal empty gaps)
            const [selfLearningCheck] = await connection.query(`SELECT id FROM subjects WHERE short_code = 'SL'`);
            let selfLearningSubjectId;
            if (selfLearningCheck.length === 0) {
                const [slInsert] = await connection.query(`
                    INSERT INTO subjects (department_id, full_name, short_code, subject_type, total_credits, l_credit, t_credit, p_credit, is_active, is_elective)
                    VALUES (?, 'Self Learning', 'SL', 'theory', 0, 0, 0, 0, 1, 0)
                `, [deptId]);
                selfLearningSubjectId = slInsert.insertId;
            } else {
                selfLearningSubjectId = selfLearningCheck[0].id;
            }

            // Ensure "Engage Class" subject exists (for manual gap fill / substitution)
            const [engageCheck] = await connection.query(`SELECT id FROM subjects WHERE short_code = 'ENGAGE'`);
            if (engageCheck.length === 0) {
                await connection.query(`
                    INSERT INTO subjects (department_id, full_name, short_code, subject_type, total_credits, l_credit, t_credit, p_credit, is_active, is_elective)
                    VALUES (?, 'Engage Class', 'ENGAGE', 'theory', 0, 0, 0, 0, 1, 0)
                `, [deptId]);
            }

            const context = await this.loadContext(sessionId, options);
            context.remedialSubjectId = remedialSubjectId;
            context.dummyTeacherId = dummyTeacherId;
            context.onlineTeacherId = sysTeachers.onlineTeacherId;
            context.dummyTeacherIds = sysTeachers.dummyTeacherIds;
            context.librarySubjectId = librarySubjectId;
            context.selfLearningSubjectId = selfLearningSubjectId;

            // Filtering based on generation scope
            // For MVP, we'll assume full generation or specific class generation by filtering allocations
            let targetAllocations = context.allocationsList.filter(a => a.teacher_id !== null);
            if (options.scope === 'class' && options.targetId) {
                const targetClassId = parseInt(options.targetId);
                // Find sections for this class
                let targetSectionIds = Array.from(context.sections.values())
                    .filter(s => s.class_id === targetClassId)
                    .map(s => s.id);

                // If any section is in a merge group, include all partner sections from the merge group so shared classes generate together
                const mergeGroupIds = new Set(
                    targetSectionIds.map(id => context.sections.get(id)?.merge_group_id).filter(Boolean)
                );
                if (mergeGroupIds.size > 0) {
                    const partnerSectionIds = Array.from(context.sections.values())
                        .filter(s => mergeGroupIds.has(s.merge_group_id))
                        .map(s => s.id);
                    targetSectionIds = [...new Set([...targetSectionIds, ...partnerSectionIds])];
                }

                targetAllocations = targetAllocations.filter(a => targetSectionIds.includes(a.section_id));
                
                // Keep existing timetable entries for OTHER classes
                context.timetable = context.timetable.filter(t => !targetSectionIds.includes(t.section_id));

                // CRITICAL: Scope context.sections to ONLY target and partner sections
                const scopedSections = new Map();
                for (const [id, sec] of context.sections.entries()) {
                    if (targetSectionIds.includes(id)) {
                        scopedSections.set(id, sec);
                    }
                }
                context.sections = scopedSections;
            } else if (options.scope === 'department' && options.targetId) {
                const targetDeptId = parseInt(options.targetId);
                // Find sections for this department
                let targetSectionIds = Array.from(context.sections.values())
                    .filter(s => s.department_id === targetDeptId)
                    .map(s => s.id);

                // If any section is in a merge group, include partner sections so shared classes generate together
                const mergeGroupIds = new Set(
                    targetSectionIds.map(id => context.sections.get(id)?.merge_group_id).filter(Boolean)
                );
                if (mergeGroupIds.size > 0) {
                    const partnerSectionIds = Array.from(context.sections.values())
                        .filter(s => mergeGroupIds.has(s.merge_group_id))
                        .map(s => s.id);
                    targetSectionIds = [...new Set([...targetSectionIds, ...partnerSectionIds])];
                }

                targetAllocations = targetAllocations.filter(a => targetSectionIds.includes(a.section_id));
                
                context.timetable = context.timetable.filter(t => !targetSectionIds.includes(t.section_id));

                // CRITICAL: Scope context.sections to ONLY target department's sections
                const scopedSections = new Map();
                for (const [id, sec] of context.sections.entries()) {
                    if (targetSectionIds.includes(id)) {
                        scopedSections.set(id, sec);
                    }
                }
                context.sections = scopedSections;
            } else if (options.overwrite && !options.resume) {
                context.timetable = []; // Clear current context if overwriting full session
            }

            // Create engine & strategy
            const conflictEngine = new ConflictEngine(context);
            const strategy = new GreedyHeuristicStrategy(conflictEngine);

            // Pass the target allocations to generate
            const generationContext = { ...context, allocations: targetAllocations, resume: options.resume, sessionId };
            const newEntries = strategy.generate(generationContext);

            // If overwrite, archive existing from DB instead of deleting
            if (options.overwrite && options.scope === 'full') {
                await connection.query("UPDATE timetable SET status = 'archived' WHERE session_id = ? AND status = 'active'", [sessionId]);
            } else if (options.overwrite && options.scope === 'class' && options.targetId) {
                const targetClassId = parseInt(options.targetId);
                const [targetSecRows] = await connection.query("SELECT id FROM sections WHERE class_id = ?", [targetClassId]);
                let targetSectionIds = targetSecRows.map(s => s.id);
                if (targetSectionIds.length > 0) {
                    const [mergeRows] = await connection.query(`
                        SELECT id FROM sections 
                        WHERE merge_group_id IN (
                            SELECT DISTINCT merge_group_id FROM sections WHERE id IN (?) AND merge_group_id IS NOT NULL
                        )
                    `, [targetSectionIds]);
                    if (mergeRows.length > 0) {
                        targetSectionIds = [...new Set([...targetSectionIds, ...mergeRows.map(r => r.id)])];
                    }
                    await connection.query("UPDATE timetable SET status = 'archived' WHERE section_id IN (?) AND status = 'active'", [targetSectionIds]);
                }
            } else if (options.overwrite && options.scope === 'department' && options.targetId) {
                const targetDeptId = parseInt(options.targetId);
                const [targetSecRows] = await connection.query(`
                    SELECT s.id FROM sections s 
                    JOIN classes c ON s.class_id = c.id 
                    WHERE c.department_id = ?
                `, [targetDeptId]);
                let targetSectionIds = targetSecRows.map(s => s.id);
                if (targetSectionIds.length > 0) {
                    const [mergeRows] = await connection.query(`
                        SELECT id FROM sections 
                        WHERE merge_group_id IN (
                            SELECT DISTINCT merge_group_id FROM sections WHERE id IN (?) AND merge_group_id IS NOT NULL
                        )
                    `, [targetSectionIds]);
                    if (mergeRows.length > 0) {
                        targetSectionIds = [...new Set([...targetSectionIds, ...mergeRows.map(r => r.id)])];
                    }
                    await connection.query("UPDATE timetable SET status = 'archived' WHERE section_id IN (?) AND status = 'active'", [targetSectionIds]);
                }
            }

            // Batch insert new entries
            if (newEntries.length > 0) {
                let batchId;
                if (typeof crypto !== 'undefined' && crypto.randomUUID) {
                    batchId = crypto.randomUUID();
                } else {
                    const { v4: uuidv4 } = await import('uuid');
                    batchId = uuidv4();
                }

                const values = newEntries.map(e => [
                    e.session_id, e.section_id, e.subject_id, e.teacher_id, 
                    e.room_id || null, e.is_online ? 1 : 0, e.day_id, e.time_slot_id, e.lab_group_id || null, 
                    options.userId || null, batchId
                ]);
                
                await connection.query(`
                    INSERT INTO timetable 
                    (session_id, section_id, subject_id, teacher_id, room_id, is_online, day_id, time_slot_id, lab_group_id, created_by, batch_id) 
                    VALUES ?
                `, [values]);
            }

            await connection.commit();
            return { success: true, count: newEntries.length };
        } catch (error) {
            await connection.rollback();
            throw error;
        } finally {
            connection.release();
        }
    }

    /**
     * Regenerates timetable for a specific single day respecting constraints and unavailable classes/teachers.
     * Supports `options.mode = 'minimal'` (default: keep unaffected classes untouched, only remove/relocate impacted slots)
     * or `options.mode = 'full'` (rebuild entire day cleanly from allocations).
     */
    async generateDaily(sessionId, dayId, options = {}) {
        const connection = await this.db.getConnection();
        try {
            await connection.beginTransaction();

            const context = await this.loadContext(sessionId);
            const targetDayId = parseInt(dayId);
            const mode = options.mode === 'full' ? 'full' : 'minimal';

            // Load internal tests for the given date if targetDate is provided
            context.internalTests = [];
            if (options.targetDate) {
                const [tests] = await connection.query(`
                    SELECT room_id, start_time, end_time 
                    FROM internal_tests 
                    WHERE test_date = ?
                `, [options.targetDate]);
                context.internalTests = tests;
            }

            // Resolve Library and system placeholder teacher IDs (same as full generation)
            const [libCheckD] = await connection.query(`SELECT id FROM subjects WHERE short_code = 'LIB'`);
            if (libCheckD.length > 0) context.librarySubjectId = libCheckD[0].id;
            const sysTeachersD = await ensureSystemTeachers(connection);
            context.dummyTeacherId = sysTeachersD.classTeacherId;
            context.onlineTeacherId = sysTeachersD.onlineTeacherId;
            context.dummyTeacherIds = sysTeachersD.dummyTeacherIds;

            let scopedSectionIds = Array.from(context.sections.keys());
            let targetAllocations = context.allocationsList.filter(a => a.teacher_id !== null);

            if (options.scope === 'department' && options.targetId) {
                const targetDeptId = parseInt(options.targetId);
                let targetSectionIds = Array.from(context.sections.values())
                    .filter(s => s.department_id === targetDeptId)
                    .map(s => s.id);

                const mergeGroupIds = new Set(
                    targetSectionIds.map(id => context.sections.get(id)?.merge_group_id).filter(Boolean)
                );
                if (mergeGroupIds.size > 0) {
                    const partnerSectionIds = Array.from(context.sections.values())
                        .filter(s => mergeGroupIds.has(s.merge_group_id))
                        .map(s => s.id);
                    targetSectionIds = [...new Set([...targetSectionIds, ...partnerSectionIds])];
                }

                scopedSectionIds = targetSectionIds;
                targetAllocations = targetAllocations.filter(a => targetSectionIds.includes(a.section_id));

                // CRITICAL: Scope context.sections
                const scopedSections = new Map();
                for (const [id, sec] of context.sections.entries()) {
                    if (targetSectionIds.includes(id)) {
                        scopedSections.set(id, sec);
                    }
                }
                context.sections = scopedSections;
            }

            const unavClasses = new Set((options.unavailable_classes || []).map(Number));
            const unavTeachers = new Set((options.unavailable_teachers || []).map(Number));

            // Filter existing active entries for targetDayId & scoped sections
            const existingDayEntries = context.timetable.filter(
                t => t.day_id === targetDayId && scopedSectionIds.includes(t.section_id) && t.status === 'active'
            );

            // Minimal-Change Daily Update when today already has scheduled slots
            if (mode === 'minimal' && existingDayEntries.length > 0) {
                const validSlots = [...context.timeSlots]
                    .filter(s => s.slot_type !== 'break')
                    .sort((a, b) => a.slot_order - b.slot_order);

                const hasInternalTestConflict = (entry) => {
                    if (!entry.room_id || !context.internalTests || context.internalTests.length === 0) return false;
                    const slotObj = context.timeSlots.find(s => s.id === entry.time_slot_id);
                    if (!slotObj) return false;
                    return context.internalTests.some(test =>
                        Number(test.room_id) === Number(entry.room_id) &&
                        slotObj.start_time < test.end_time &&
                        slotObj.end_time > test.start_time
                    );
                };

                // Group existing entries into clusters (2-slot lab_group_id or shared block stays grouped; 1-slot stays single)
                const clusterMap = new Map();
                for (const entry of existingDayEntries) {
                    const key = entry.lab_group_id
                        ? `lab_${entry.section_id}_${entry.lab_group_id}`
                        : `single_${entry.id}`;
                    if (!clusterMap.has(key)) clusterMap.set(key, []);
                    clusterMap.get(key).push(entry);
                }

                const removedIds = new Set();
                const relocatedClusters = [];
                const pinnedEntries = [];

                for (const [, cluster] of clusterMap.entries()) {
                    const rep = cluster[0];
                    const sec = context.sections.get(rep.section_id);
                    const isUnavClass = unavClasses.has(rep.section_id) || (sec && unavClasses.has(sec.class_id));
                    const isUnavTeacher = rep.teacher_id && unavTeachers.has(Number(rep.teacher_id));

                    if (isUnavClass || isUnavTeacher) {
                        cluster.forEach(e => removedIds.add(e.id));
                        continue;
                    }

                    const isLab = Boolean(rep.lab_group_id);
                    const tPrefs = rep.teacher_id ? (context.teacherPreferences?.get(Number(rep.teacher_id)) || []) : [];
                    const dayPrefs = tPrefs.filter(p => p.day_id === targetDayId);
                    const applicableDayPrefs = dayPrefs.filter(p => doesPrefTargetMatch(p, rep.subject_id, rep.section_id) !== 'other');

                    const hardBlocked = cluster.some(e =>
                        hasInternalTestConflict(e) ||
                        applicableDayPrefs.some(p => p.time_slot_id === e.time_slot_id && p.preference_type === 'unavailable')
                    );

                    // Check if teacher's priority constraints (or another subject claiming this slot) call for relocating ONLY this cluster
                    let prefMismatch = false;
                    const claimedByOtherSubject = cluster.some(e => {
                        const ev = evaluateTeacherSlotPref(dayPrefs, targetDayId, e.time_slot_id, rep.subject_id, rep.section_id, isLab ? 'lab' : 'theory');
                        return ev.isReservedForOther;
                    });
                    if (claimedByOtherSubject) prefMismatch = true;

                    if (!prefMismatch && isLab) {
                        const has1SlotLab = applicableDayPrefs.some(p => p.preference_type === 'preferred_lab_1slot');
                        const has2SlotLab = applicableDayPrefs.some(p => p.preference_type === 'preferred_lab');
                        const onTheorySlot = cluster.some(e => applicableDayPrefs.some(p => p.time_slot_id === e.time_slot_id && p.preference_type === 'preferred_theory'));
                        if (has1SlotLab) {
                            const matched1 = cluster.length === 1 && applicableDayPrefs.some(p => p.time_slot_id === cluster[0].time_slot_id && p.preference_type === 'preferred_lab_1slot');
                            if (!matched1) prefMismatch = true;
                        } else if (has2SlotLab) {
                            const matched2 = cluster.every(e => applicableDayPrefs.some(p => p.time_slot_id === e.time_slot_id && p.preference_type === 'preferred_lab'));
                            if (!matched2) prefMismatch = true;
                        } else if (onTheorySlot) {
                            prefMismatch = true;
                        }
                    } else if (!prefMismatch) {
                        const hasTheoryPref = applicableDayPrefs.some(p => p.preference_type === 'preferred_theory' || p.preference_type === 'preferred_theory_block');
                        const onLabSlot = cluster.some(e => applicableDayPrefs.some(p => p.time_slot_id === e.time_slot_id && (p.preference_type === 'preferred_lab' || p.preference_type === 'preferred_lab_1slot')));
                        if (hasTheoryPref) {
                            const matchedTheory = applicableDayPrefs.some(p => p.time_slot_id === cluster[0].time_slot_id && (p.preference_type === 'preferred_theory' || p.preference_type === 'preferred_theory_block'));
                            if (!matchedTheory) prefMismatch = true;
                        } else if (onLabSlot) {
                            prefMismatch = true;
                        }
                    }

                    if (hardBlocked || prefMismatch) {
                        relocatedClusters.push({ cluster, isLab, hardBlocked });
                    } else {
                        cluster.forEach(e => pinnedEntries.push(e));
                    }
                }

                // Working timetable contains all untouched entries (other days + pinned entries on targetDayId)
                const workingTimetable = context.timetable.filter(t => {
                    if (t.day_id !== targetDayId || !scopedSectionIds.includes(t.section_id)) return true;
                    return pinnedEntries.some(p => p.id === t.id);
                });
                const conflictEngine = new ConflictEngine({ ...context, timetable: workingTimetable });

                const findLabOrTheoryRoom = (rep, slotId1, slotId2 = null) => {
                    if (rep.is_online === 1 || !rep.room_id) return rep.room_id;
                    const sec = context.sections.get(rep.section_id);
                    const reqCap = sec?.student_strength || 0;
                    const reqType = rep.lab_group_id ? 'lab' : 'theory';
                    const isRoomFree = (rId) => {
                        const conflict1 = workingTimetable.some(e => e.status === 'active' && e.room_id === rId && e.day_id === targetDayId && e.time_slot_id === slotId1);
                        if (conflict1) return false;
                        if (slotId2 && workingTimetable.some(e => e.status === 'active' && e.room_id === rId && e.day_id === targetDayId && e.time_slot_id === slotId2)) return false;
                        return true;
                    };
                    if (isRoomFree(rep.room_id)) return rep.room_id;
                    const matchingRooms = Array.from(context.rooms.values())
                        .filter(r => r.room_type !== 'office' && (r.room_type === reqType || r.room_type === 'both') && isRoomFree(r.id))
                        .sort((a, b) => {
                            const aBldg = sec?.building_id && Number(a.building_id) === Number(sec.building_id) ? 0 : 1;
                            const bBldg = sec?.building_id && Number(b.building_id) === Number(sec.building_id) ? 0 : 1;
                            if (aBldg !== bBldg) return aBldg - bBldg;
                            const aCap = a.capacity >= reqCap ? 0 : 1;
                            const bCap = b.capacity >= reqCap ? 0 : 1;
                            if (aCap !== bCap) return aCap - bCap;
                            return a.capacity - b.capacity;
                        });
                    return matchingRooms[0]?.id || null;
                };

                const toArchiveIds = new Set(removedIds);
                const newInsertedEntries = [];

                for (const { cluster, isLab, hardBlocked } of relocatedClusters) {
                    const rep = cluster[0];
                    const tPrefs = rep.teacher_id ? (context.teacherPreferences?.get(Number(rep.teacher_id)) || []) : [];
                    const dayPrefs = tPrefs.filter(p => p.day_id === targetDayId);
                    const wants1SlotLab = isLab && dayPrefs.some(p =>
                        p.preference_type === 'preferred_lab_1slot' &&
                        doesPrefTargetMatch(p, rep.subject_id, rep.section_id) !== 'other'
                    );

                    let placedEntries = null;

                    if (isLab && wants1SlotLab) {
                        const candidates = validSlots
                            .map(slot => {
                                const ev = evaluateTeacherSlotPref(dayPrefs, targetDayId, slot.id, rep.subject_id, rep.section_id, 'lab');
                                if (ev.isUnavailable) return null;
                                let score = 0;
                                if (ev.isPreferredLab1Slot) score += ev.matchScope === 'exact' ? 50000 : 40000;
                                else if (ev.isPreferredExact) score += 35000;
                                else if (ev.isPreferredGeneral) score += 15000;
                                if (ev.isReservedForOther) score -= 20000;
                                return { slot, score };
                            })
                            .filter(Boolean)
                            .sort((a, b) => b.score - a.score);

                        for (const { slot } of candidates) {
                            const rId = rep.is_online === 1 ? null : findLabOrTheoryRoom(rep, slot.id, null);
                            if (rep.is_online !== 1 && !rId) continue;
                            const prop = {
                                session_id: rep.session_id, section_id: rep.section_id, subject_id: rep.subject_id,
                                teacher_id: rep.teacher_id, room_id: rId, day_id: targetDayId, time_slot_id: slot.id,
                                status: 'active', lab_group_id: rep.lab_group_id, is_online: rep.is_online || 0
                            };
                            if (conflictEngine.validateAssignment(prop).valid) {
                                placedEntries = [prop];
                                break;
                            }
                        }
                    } else if (isLab) {
                        const pairCandidates = [];
                        for (let sIdx = 0; sIdx < validSlots.length - 1; sIdx++) {
                            const s1 = validSlots[sIdx];
                            const s2 = validSlots[sIdx + 1];
                            if (s2.slot_order - s1.slot_order !== 1) continue;
                            const ev1 = evaluateTeacherSlotPref(dayPrefs, targetDayId, s1.id, rep.subject_id, rep.section_id, 'lab');
                            const ev2 = evaluateTeacherSlotPref(dayPrefs, targetDayId, s2.id, rep.subject_id, rep.section_id, 'lab');
                            if (ev1.isUnavailable || ev2.isUnavailable) continue;
                            let score = 0;
                            if (ev1.isPreferredExact && ev2.isPreferredExact) score += 45000;
                            else if (ev1.isPreferredExact || ev2.isPreferredExact) score += 35000;
                            else if (ev1.isPreferredGeneral && ev2.isPreferredGeneral) score += 30000;
                            else if (ev1.isPreferredGeneral || ev2.isPreferredGeneral) score += 15000;
                            if (ev1.isReservedForOther || ev2.isReservedForOther) score -= 20000;
                            if (ev1.isWrongType || ev2.isWrongType) score -= 15000;
                            pairCandidates.push({ s1, s2, score });
                        }
                        pairCandidates.sort((a, b) => b.score - a.score);

                        for (const { s1, s2 } of pairCandidates) {
                            const rId = rep.is_online === 1 ? null : findLabOrTheoryRoom(rep, s1.id, s2.id);
                            if (rep.is_online !== 1 && !rId) continue;
                            const p1 = {
                                session_id: rep.session_id, section_id: rep.section_id, subject_id: rep.subject_id,
                                teacher_id: rep.teacher_id, room_id: rId, day_id: targetDayId, time_slot_id: s1.id,
                                status: 'active', lab_group_id: rep.lab_group_id, is_online: rep.is_online || 0
                            };
                            const p2 = { ...p1, time_slot_id: s2.id };
                            if (conflictEngine.validateAssignment(p1).valid) {
                                workingTimetable.push(p1);
                                const v2 = conflictEngine.validateAssignment(p2);
                                workingTimetable.pop();
                                if (v2.valid) {
                                    placedEntries = [p1, p2];
                                    break;
                                }
                            }
                        }
                    } else {
                        const slotCandidates = validSlots
                            .map(slot => {
                                const ev = evaluateTeacherSlotPref(dayPrefs, targetDayId, slot.id, rep.subject_id, rep.section_id, 'theory');
                                if (ev.isUnavailable) return null;
                                let score = 0;
                                if (ev.isPreferredExact) score += 35000;
                                else if (ev.isPreferredGeneral) score += 25000;
                                if (ev.isReservedForOther) score -= 20000;
                                if (ev.isWrongType) score -= 15000;
                                return { slot, score };
                            })
                            .filter(Boolean)
                            .sort((a, b) => b.score - a.score);

                        for (const { slot } of slotCandidates) {
                            const rId = rep.is_online === 1 ? null : findLabOrTheoryRoom(rep, slot.id, null);
                            if (rep.is_online !== 1 && !rId) continue;
                            const prop = {
                                session_id: rep.session_id, section_id: rep.section_id, subject_id: rep.subject_id,
                                teacher_id: rep.teacher_id, room_id: rId, day_id: targetDayId, time_slot_id: slot.id,
                                status: 'active', lab_group_id: null, is_online: rep.is_online || 0
                            };
                            if (conflictEngine.validateAssignment(prop).valid) {
                                placedEntries = [prop];
                                break;
                            }
                        }
                    }

                    if (placedEntries && placedEntries.length > 0) {
                        cluster.forEach(e => toArchiveIds.add(e.id));
                        placedEntries.forEach(pe => {
                            workingTimetable.push(pe);
                            newInsertedEntries.push(pe);
                        });
                        conflictEngine.updateContext(workingTimetable);
                    } else if (hardBlocked) {
                        cluster.forEach(e => toArchiveIds.add(e.id));
                    } else {
                        // Safe fallback: preference relocation had no open clash-free slot, keep existing slots untouched
                        cluster.forEach(e => workingTimetable.push(e));
                        conflictEngine.updateContext(workingTimetable);
                    }
                }

                const archiveList = Array.from(toArchiveIds);
                if (archiveList.length > 0) {
                    await connection.query("UPDATE timetable SET status = 'archived' WHERE id IN (?)", [archiveList]);
                }

                if (newInsertedEntries.length > 0) {
                    let batchId;
                    if (typeof crypto !== 'undefined' && crypto.randomUUID) {
                        batchId = crypto.randomUUID();
                    } else {
                        const { v4: uuidv4 } = await import('uuid');
                        batchId = uuidv4();
                    }
                    const values = newInsertedEntries.map(e => [
                        e.session_id, e.section_id, e.subject_id, e.teacher_id,
                        e.room_id, e.day_id, e.time_slot_id, e.lab_group_id || null,
                        options.userId || null, batchId
                    ]);
                    await connection.query(`
                        INSERT INTO timetable 
                        (session_id, section_id, subject_id, teacher_id, room_id, day_id, time_slot_id, lab_group_id, created_by, batch_id) 
                        VALUES ?
                    `, [values]);
                }

                await connection.commit();
                return {
                    success: true,
                    mode: 'minimal',
                    count: newInsertedEntries.length,
                    keptCount: existingDayEntries.length - archiveList.length,
                    archivedCount: archiveList.length
                };
            }

            // Full Day Rebuild path (either mode === 'full' or no existing entries for this day)
            if (unavClasses.size > 0) {
                targetAllocations = targetAllocations.filter(a => {
                    const sec = context.sections.get(a.section_id);
                    return sec && !unavClasses.has(sec.class_id) && !unavClasses.has(sec.id);
                });
                for (const [id, sec] of context.sections.entries()) {
                    if (unavClasses.has(sec.class_id) || unavClasses.has(sec.id)) {
                        context.sections.delete(id);
                    }
                }
            }

            if (unavTeachers.size > 0) {
                targetAllocations = targetAllocations.filter(a => !unavTeachers.has(a.teacher_id));
            }

            // Filter days to ONLY targetDayId
            context.days = context.days.filter(d => d.id === targetDayId);

            // Archive existing active slots for this specific day
            if (options.scope === 'department' && options.targetId) {
                const targetSectionIds = Array.from(context.sections.values())
                    .filter(s => s.department_id === parseInt(options.targetId))
                    .map(s => s.id);
                if (targetSectionIds.length > 0) {
                    await connection.query("UPDATE timetable SET status = 'archived' WHERE session_id = ? AND day_id = ? AND section_id IN (?) AND status = 'active'", [sessionId, targetDayId, targetSectionIds]);
                    context.timetable = context.timetable.filter(t => !(t.day_id === targetDayId && targetSectionIds.includes(t.section_id)));
                }
            } else {
                await connection.query("UPDATE timetable SET status = 'archived' WHERE session_id = ? AND day_id = ? AND status = 'active'", [sessionId, targetDayId]);
                context.timetable = context.timetable.filter(t => t.day_id !== targetDayId);
            }

            // Generate slots for this day
            const conflictEngine = new ConflictEngine(context);
            const strategy = new GreedyHeuristicStrategy(conflictEngine);
            const generationContext = { ...context, allocations: targetAllocations };
            const newEntries = strategy.generate(generationContext);

            if (newEntries.length > 0) {
                let batchId;
                if (typeof crypto !== 'undefined' && crypto.randomUUID) {
                    batchId = crypto.randomUUID();
                } else {
                    const { v4: uuidv4 } = await import('uuid');
                    batchId = uuidv4();
                }

                const values = newEntries.map(e => [
                    e.session_id, e.section_id, e.subject_id, e.teacher_id, 
                    e.room_id, e.day_id, e.time_slot_id, e.lab_group_id || null, 
                    options.userId || null, batchId
                ]);
                
                await connection.query(`
                    INSERT INTO timetable 
                    (session_id, section_id, subject_id, teacher_id, room_id, day_id, time_slot_id, lab_group_id, created_by, batch_id) 
                    VALUES ?
                `, [values]);
            }

            await connection.commit();
            return { success: true, mode: 'full', count: newEntries.length, keptCount: 0, archivedCount: existingDayEntries.length };
        } catch (error) {
            await connection.rollback();
            throw error;
        } finally {
            connection.release();
        }
    }

    /**
     * Validates a manual move/swap.
     */
    async validateMove(sessionId, proposal, ignoreTimetableId) {
        const options = {};
        if (proposal.section_id) {
            options.scope = 'class';
            const [sec] = await this.db.query('SELECT class_id FROM sections WHERE id = ?', [proposal.section_id]);
            if (sec.length > 0) options.targetId = sec[0].class_id;
        }
        const context = await this.loadContext(sessionId, options);
        if (!context.dummyTeacherId) {
            const sysT = await ensureSystemTeachers(this.db);
            context.dummyTeacherId = sysT.classTeacherId;
            context.onlineTeacherId = sysT.onlineTeacherId;
            context.dummyTeacherIds = sysT.dummyTeacherIds;
        }
        const subj = context.subjects.get(Number(proposal.subject_id));
        const subjCode = String(subj?.short_code || '').toUpperCase().trim();
        const enrichedProposal = {
            ...proposal,
            isSpecial: ['REMEDIAL', 'REM', 'LIB', 'SL', 'ENGAGE', 'MENTORING'].includes(subjCode)
        };
        const conflictEngine = new ConflictEngine(context);
        return conflictEngine.validateAssignment(enrichedProposal, ignoreTimetableId);
    }
}

export default new TimetableEngine();
