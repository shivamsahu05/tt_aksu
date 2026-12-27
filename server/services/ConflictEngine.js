import { doesPrefTargetMatch } from '../utils/preferenceHelper.js';
import { resolveElectiveForSection } from '../utils/electiveHelper.js';

class ConflictEngine {
    constructor(context) {
        // Context contains all loaded data for the session being generated/edited
        // This avoids N+1 queries by relying on in-memory data structures.
        this.baseTimetable = context.timetable || []; // Base active slots from context (other scopes/locked)
        this.timetable = context.timetable || []; // Array of active slots
        this.teachers = context.teachers || new Map(); // Map of teacher_id -> Teacher object
        this.rooms = context.rooms || new Map(); // Map of room_id -> Room object
        this.sections = context.sections || new Map(); // Map of section_id -> Section object
        this.subjects = context.subjects || new Map(); // Map of subject_id -> Subject object
        this.classElectives = context.classElectives || new Map(); // `${class_id}_${subject_id}` -> elective split metadata
        this.allocations = context.allocations || new Map(); // Map of section_id_subject_id -> allocation details
        this.allocationsByKey = context.allocationsByKey || new Map(); // Map of section_id_subject_id -> [allocation rows]
        this.timeSlots = context.timeSlots || []; // Array of time slots
        this.settings = context.settings || {}; // Global settings
        this.teacherPreferences = context.teacherPreferences || new Map(); // Map of teacher_id -> [preferences]
        // dummyTeacherId: the placeholder 'Class Teacher' used only for FK constraint satisfaction.
        // This teacher is allowed to appear in any number of sections simultaneously.
        this.dummyTeacherId = context.dummyTeacherId || null;
        this.internalTests = context.internalTests || []; // List of internal tests for the target date
    }

    /**
     * Update the active timetable context with a new/modified entry
     */
    updateContext(newTimetable) {
        this.timetable = newTimetable;
    }

    /**
     * Validates a single proposed slot assignment against all rules.
     * @param {Object} proposal - { session_id, section_id, subject_id, teacher_id, room_id, day_id, time_slot_id, lab_group_id }
     * @param {number} ignoreTimetableId - ID to ignore when checking (useful for edits/swaps)
     * @returns {Object} { valid: boolean, reason: string | null }
     */
    validateAssignment(proposal, ignoreTimetableId = null) {
        const { session_id, section_id, subject_id, teacher_id, room_id, day_id, time_slot_id, lab_group_id } = proposal;

        // Combine base entries from other scopes with current active working set
        const combinedTimetable = (this.timetable === this.baseTimetable)
            ? this.timetable
            : [...this.baseTimetable, ...this.timetable];

        // Filter active timetable entries that are not the one being edited
        let activeEntries;
        if (typeof ignoreTimetableId === 'object' && ignoreTimetableId !== null) {
            activeEntries = combinedTimetable.filter(t => t.status === 'active' && t !== ignoreTimetableId);
        } else {
            const ignoreIds = Array.isArray(ignoreTimetableId)
                ? ignoreTimetableId.map(Number)
                : (ignoreTimetableId !== null && ignoreTimetableId !== undefined ? [Number(ignoreTimetableId)] : []);
            activeEntries = combinedTimetable.filter(t => t.status === 'active' && !ignoreIds.includes(t.id));
        }

        // 1. Teacher Conflict (Double Booking)
        // Skip conflict check for the dummy 'Class Teacher' – it is a placeholder that can
        // appear in any number of sections simultaneously without a real scheduling conflict.
        const isDummyTeacher = this.dummyTeacherId && teacher_id === this.dummyTeacherId;
        if (!proposal.ignoreTeacherConflict && !isDummyTeacher && teacher_id !== null && teacher_id !== undefined) {
            const teacherClash = activeEntries.find(t => 
                t.teacher_id === teacher_id && 
                t.day_id === day_id && 
                t.time_slot_id === time_slot_id &&
                !(t.room_id === room_id && proposal.isShared) // Allowed only if it's explicitly a shared block
            );
            if (teacherClash) {
                const t = this.teachers.get(teacher_id);
                return { valid: false, reason: `Teacher ${t ? t.short_name : teacher_id} is already assigned at this time.` };
            }
        }

        // 2. Room Conflict (skip when room_id is null, e.g. Online / Library without dedicated classroom)
        if (room_id !== null && room_id !== undefined && room_id !== '') {
            const roomClash = activeEntries.find(t =>
                t.room_id === room_id &&
                t.day_id === day_id &&
                t.time_slot_id === time_slot_id &&
                !(t.teacher_id === teacher_id && proposal.isShared) // Allowed only if it's explicitly a shared block
            );
            if (roomClash) {
                const r = this.rooms.get(room_id);
                return { valid: false, reason: `Room ${r ? r.room_number : room_id} is already occupied at this time.` };
            }
        }

        // 2.b Internal Test Conflict
        if (this.internalTests && this.internalTests.length > 0) {
            const timeSlot = this.timeSlots.find(ts => ts.id === time_slot_id);
            if (timeSlot) {
                const tsStart = timeSlot.start_time;
                const tsEnd = timeSlot.end_time;
                const testClash = this.internalTests.find(test => 
                    test.room_id === room_id &&
                    (
                        (test.start_time <= tsStart && test.end_time > tsStart) ||
                        (test.start_time < tsEnd && test.end_time >= tsEnd) ||
                        (test.start_time >= tsStart && test.end_time <= tsEnd)
                    )
                );
                if (testClash) {
                    const r = this.rooms.get(room_id);
                    return { valid: false, reason: `Room ${r ? r.room_number : room_id} is reserved for an Internal Test during this time.` };
                }
            }
        }

        // 3. Section Conflict (allow parallel electives belonging to the SAME non-standalone elective_group)
        const sectionClashes = activeEntries.filter(t => 
            t.section_id === section_id && 
            t.day_id === day_id && 
            t.time_slot_id === time_slot_id
        );
        for (const sectionClash of sectionClashes) {
            if (sectionClash.subject_id === subject_id) {
                return { valid: false, reason: `This section already has this subject scheduled at this time.` };
            }
            if (!this.areParallelElectives(section_id, subject_id, sectionClash.subject_id)) {
                return { valid: false, reason: `This section already has a class scheduled at this time.` };
            }
        }

        // 4. Room Capacity & Type
        const room = this.rooms.get(room_id);
        const section = this.sections.get(section_id);
        const subject = this.subjects.get(subject_id);

        let effectiveStrength = section ? section.student_strength : 0;
        if (section && subject && subject.is_elective) {
            const ce = this.classElectives.get(`${section.class_id}_${subject_id}`);
            if (ce) {
                const grp = String(ce.elective_group || 'G1').trim().toUpperCase();
                let groupSize = 1;
                if (grp !== 'STANDALONE') {
                    groupSize = 0;
                    for (const entry of this.classElectives.values()) {
                        if (entry.class_id === section.class_id && String(entry.elective_group || 'G1').trim().toUpperCase() === grp) {
                            groupSize++;
                        }
                    }
                }
                const resolved = resolveElectiveForSection(ce, section, Math.max(1, groupSize));
                if (resolved) effectiveStrength = resolved.student_count;
            }
        }

        if (proposal.strictCapacity && room && section && room.capacity < effectiveStrength) {
            return { valid: false, reason: `Room ${room.room_number} capacity (${room.capacity}) is less than batch strength (${effectiveStrength}).` };
        }

        if (room && subject) {
            if (room.room_type === 'office' || (Number(room.is_office) === 1 && subject.subject_type !== 'lab')) {
                return { valid: false, reason: `Room ${room.room_number} is marked as an Office and cannot be used for theory classes.` };
            }
            if (subject.subject_type === 'lab' && room.room_type !== 'lab') {
                return { valid: false, reason: `Subject requires a lab, but Room ${room.room_number} is a ${room.room_type}.` };
            }
        }

        // 5. Subject Allocation Validation (bypass for Special utility periods like Self Learning, Remedial, Library, Engage Class)
        const specialCodes = new Set(['REMEDIAL', 'REM', 'LIB', 'SL', 'ENGAGE', 'MENTORING']);
        const subjCodeUpper = String(subject?.short_code || '').toUpperCase().trim();
        const isSpecialSubject = Boolean(proposal.isSpecial || proposal.isRemedial || proposal.isLibrary || proposal.isSelfLearning || specialCodes.has(subjCodeUpper));

        const allocKey = `${section_id}_${subject_id}`;
        if (this.allocations.size > 0 && !isSpecialSubject && !proposal.allowUnallocatedPreview) { // If allocation checking is strictly enforced (manual edits usually enforce this)
            const inferredType = (lab_group_id || proposal.allocation_type === 'lab' || (room && room.room_type === 'lab' && subject?.subject_type !== 'theory'))
                ? 'lab'
                : 'theory';
            const allocList = this.allocationsByKey.get(allocKey) || [];
            const typedAlloc = this.allocations.get(`${allocKey}_${inferredType}`)
                || allocList.find(a => (a.allocation_type || 'theory') === inferredType)
                || allocList.find(a => a.teacher_id === teacher_id)
                || this.allocations.get(allocKey);

            if (!typedAlloc) {
                return { valid: false, reason: `Subject is not allocated to this section.` };
            }
            if (typedAlloc.teacher_id !== teacher_id) {
                return { valid: false, reason: `Teacher mismatch. Allocated teacher differs from requested teacher.` };
            }
        }

        // 6. Teacher Availability (Constraints / Preferences — general or matching subject/section)
        if (teacher_id && !proposal.ignoreTeacherConflict && this.teacherPreferences) {
            const prefs = this.teacherPreferences.get(teacher_id) || [];
            const isUnavailable = prefs.some(
                p => p.day_id === day_id &&
                     p.time_slot_id === time_slot_id &&
                     p.preference_type === 'unavailable' &&
                     doesPrefTargetMatch(p, subject_id, section_id) !== 'other'
            );
            if (isUnavailable) {
                const t = this.teachers.get(teacher_id);
                return { valid: false, reason: `Teacher ${t ? t.short_name : teacher_id} has marked this slot as Unavailable in constraints.` };
            }
        }

        // 7. Teacher Workload Limits (skip for dummy teacher)
        const teacher = this.teachers.get(teacher_id);
        if (teacher && !isDummyTeacher && !proposal.ignoreTeacherConflict) {
            // Count daily load
            const dailyLoad = activeEntries.filter(t => t.teacher_id === teacher_id && t.day_id === day_id).length;
            if (dailyLoad >= teacher.max_daily_load) {
                return { valid: false, reason: `Teacher ${teacher.short_name} exceeds max daily load (${teacher.max_daily_load}).` };
            }

            // Count weekly load
            const weeklyLoad = activeEntries.filter(t => t.teacher_id === teacher_id).length;
            if (weeklyLoad >= teacher.max_weekly_load) {
                return { valid: false, reason: `Teacher ${teacher.short_name} exceeds max weekly load (${teacher.max_weekly_load}).` };
            }
        }

        // 7. Teacher Continuous Load (Fatigue Check — skip for dummy teacher)
        // Teachers should not have more than 3 continuous slots without a break.
        if (teacher && !isDummyTeacher && !proposal.ignoreTeacherConflict && this.timeSlots.length > 0) {
            // Find the slot object for the proposed time_slot_id
            const proposedSlot = this.timeSlots.find(s => s.id === time_slot_id);
            if (proposedSlot && proposedSlot.slot_type !== 'break') {
                // Get all active assignments for this teacher on this day
                const todaysAssignments = activeEntries.filter(t => t.teacher_id === teacher_id && t.day_id === day_id);
                
                // Get the slot_orders of all assigned slots for today, plus the proposed one
                const assignedSlotOrders = todaysAssignments.map(t => {
                    const s = this.timeSlots.find(slot => slot.id === t.time_slot_id);
                    return s ? s.slot_order : null;
                }).filter(order => order !== null);
                
                assignedSlotOrders.push(proposedSlot.slot_order);
                
                // Sort the orders to find consecutive sequences
                assignedSlotOrders.sort((a, b) => a - b);
                
                // Find the longest sequence of consecutive slots
                let maxConsecutive = 1;
                let currentConsecutive = 1;
                
                for (let i = 1; i < assignedSlotOrders.length; i++) {
                    if (assignedSlotOrders[i] === assignedSlotOrders[i - 1] + 1) {
                        // Check if the actual slots between them are breaks.
                        // If they are strictly consecutive in slot_order, they are consecutive in time.
                        // However, if the slot in between is a break, we don't count it as a continuous working slot.
                        // Wait, if slot_order n and n+1 are assigned, it means they are working both.
                        // If there was a break in between, the break would be slot n+1 and the next class would be n+2.
                        // So if they have n and n+1, they are TRULY continuous.
                        currentConsecutive++;
                        if (currentConsecutive > maxConsecutive) {
                            maxConsecutive = currentConsecutive;
                        }
                    } else if (assignedSlotOrders[i] !== assignedSlotOrders[i - 1]) {
                        // Gap encountered, reset
                        currentConsecutive = 1;
                    }
                }
                
                if (maxConsecutive > 3) {
                    return { valid: false, reason: `Teacher ${teacher.short_name} would exceed maximum of 3 continuous classes.` };
                }
            }
        }

        // 8. Single Theory Class Per Day Constraint (applies to 'theory' AND 'both' subjects)
        const isProposedTheory = !lab_group_id && proposal.allocation_type !== 'lab' && subject && (subject.subject_type === 'theory' || subject.subject_type === 'both');
        if (isProposedTheory && !isSpecialSubject) {
            const isEntryLab = (t) => {
                if (t.lab_group_id) return true;
                const tr = this.rooms.get(t.room_id);
                return Boolean(tr && tr.room_type === 'lab' && subject?.subject_type !== 'theory');
            };
            const sameTheoryCountToday = activeEntries.filter(t =>
                t.section_id === section_id &&
                t.day_id === day_id &&
                t.subject_id === subject_id &&
                t.time_slot_id !== time_slot_id &&
                !isEntryLab(t)
            ).length;

            // Default max 1 theory session per subject per day; only 7+ credit fallback allows at most 2 on one day
            const maxAllowedSameDayTheory = proposal.allowSecondTheorySameDay ? 1 : 0;
            if (sameTheoryCountToday > maxAllowedSameDayTheory) {
                return { valid: false, reason: `Theory subject ${subject.subject_name || subject.subject_code} is already scheduled today for this section.` };
            }
        }

        // 9. Lab requirements (needs consecutive slots)

        return { valid: true, reason: null };
    }

    /**
     * Checks whether two distinct subjects are configured as parallel electives
     * in the same non-STANDALONE elective_group for the section's class.
     */
    areParallelElectives(sectionId, subjectIdA, subjectIdB) {
        if (!sectionId || !subjectIdA || !subjectIdB || Number(subjectIdA) === Number(subjectIdB)) return false;
        const sec = this.sections.get(sectionId);
        const subjA = this.subjects.get(subjectIdA);
        const subjB = this.subjects.get(subjectIdB);
        if (!sec || !subjA || !subjB) return false;
        if (!subjA.is_elective || !subjB.is_elective) return false;

        const metaA = this.classElectives.get(`${sec.class_id}_${subjectIdA}`);
        const metaB = this.classElectives.get(`${sec.class_id}_${subjectIdB}`);
        if (!metaA || !metaB) return false;

        const grpA = String(metaA.elective_group || 'G1').trim().toUpperCase();
        const grpB = String(metaB.elective_group || 'G1').trim().toUpperCase();
        return grpA !== 'STANDALONE' && grpA === grpB;
    }

    /**
     * Checks if a specific day/slot is a valid working time.
     */
    isValidWorkingTime(day_name, slot_type) {
        if (slot_type === 'break') return false;
        
        const workingDays = this.settings.working_days ? this.settings.working_days.split(',') : [];
        if (!workingDays.includes(day_name)) return false;

        return true;
    }
}

export default ConflictEngine;
