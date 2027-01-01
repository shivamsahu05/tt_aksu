import { doesPrefTargetMatch, getSameDayTheoryBlockInfo } from '../utils/preferenceHelper.js';
import { resolveElectiveForSection } from '../utils/electiveHelper.js';
import { isSystemTeacher } from '../utils/systemTeachers.js';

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
        this.roomPreferences = context.roomPreferences || new Map(); // Map of room_id -> [department slot preferences]
        this.allocMergeGroupMap = context.allocMergeGroupMap || new Map(); // Map of `${section_id}_${subject_id}_${allocType}` -> merged subject group
        // dummyTeacherIds: placeholders ('Class Teacher' and 'Online') allowed to appear in any number
        // of sections simultaneously without double-booking conflicts or faculty workload limits.
        this.dummyTeacherId = context.dummyTeacherId || null;
        this.onlineTeacherId = context.onlineTeacherId || null;
        this.dummyTeacherIds = new Set(
            [
                ...(Array.isArray(context.dummyTeacherIds) ? context.dummyTeacherIds : []),
                context.dummyTeacherId,
                context.onlineTeacherId
            ]
                .filter(Boolean)
                .map(Number)
        );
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

        // Filter active timetable entries that are not the one(s) being edited/replaced
        let activeEntries;
        if (Array.isArray(ignoreTimetableId)) {
            const ignoreSet = new Set(
                ignoreTimetableId.filter(x => x !== null && x !== undefined && typeof x !== 'object').map(Number)
            );
            const ignoreObjSet = new Set(
                ignoreTimetableId.filter(x => x !== null && typeof x === 'object')
            );
            activeEntries = combinedTimetable.filter(
                t => t.status === 'active' && !ignoreSet.has(Number(t.id)) && !ignoreObjSet.has(t)
            );
        } else if (typeof ignoreTimetableId === 'object' && ignoreTimetableId !== null) {
            activeEntries = combinedTimetable.filter(t => t.status === 'active' && t !== ignoreTimetableId);
        } else if (ignoreTimetableId !== null && ignoreTimetableId !== undefined && ignoreTimetableId !== '') {
            const ignoreNum = Number(ignoreTimetableId);
            activeEntries = combinedTimetable.filter(t => t.status === 'active' && Number(t.id) !== ignoreNum);
        } else {
            activeEntries = combinedTimetable.filter(t => t.status === 'active');
        }

        const proposalInferredType = (lab_group_id || proposal.allocation_type === 'lab') ? 'lab' : 'theory';
        const proposalMergedGroup = proposal.mergedSubjectGroupId
            ? { id: Number(proposal.mergedSubjectGroupId) }
            : (this.allocMergeGroupMap.get(`${section_id}_${subject_id}_${proposalInferredType}`) || null);
        const isSameMergedSubjectEntry = (t) => {
            if (!proposalMergedGroup || !t) return false;
            const tType = (t.lab_group_id || t.allocation_type === 'lab') ? 'lab' : 'theory';
            const tGrp = t.mergedSubjectGroupId
                ? { id: Number(t.mergedSubjectGroupId) }
                : this.allocMergeGroupMap.get(`${t.section_id}_${t.subject_id}_${tType}`);
            return Boolean(tGrp && Number(tGrp.id) === Number(proposalMergedGroup.id));
        };

        // 1. Teacher Conflict (Double Booking)
        // Skip conflict, load, and constraint checks for system placeholder teachers ('Class Teacher' & 'Online')
        // so multiple sections can run concurrently without blocking real faculty or counting workload credits.
        const numericTeacherId = teacher_id !== null && teacher_id !== undefined ? Number(teacher_id) : null;
        const teacherRecord = numericTeacherId ? (this.teachers.get(numericTeacherId) || this.teachers.get(teacher_id)) : null;
        const isDummyTeacher = Boolean(
            numericTeacherId && (this.dummyTeacherIds.has(numericTeacherId) || isSystemTeacher(teacherRecord))
        );
        if (!proposal.ignoreTeacherConflict && !isDummyTeacher && teacher_id !== null && teacher_id !== undefined) {
            const teacherClash = activeEntries.find(t => 
                t.teacher_id === teacher_id && 
                t.day_id === day_id && 
                t.time_slot_id === time_slot_id &&
                !((t.room_id === room_id && proposal.isShared) || isSameMergedSubjectEntry(t)) // Allowed if shared block or same Merged Subject group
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
                !((t.teacher_id === teacher_id && proposal.isShared) || isSameMergedSubjectEntry(t)) // Allowed if shared block or same Merged Subject group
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

        // 4.b Shared Room Department Slot Constraint (Leave Free / Blocked for Other Dept)
        if (!proposal.ignoreRoomPreference && room_id && section && section.department_id && this.roomPreferences) {
            const rPrefs = this.roomPreferences.get(Number(room_id)) || [];
            const secDeptId = Number(section.department_id);
            const isBlockedForDept = rPrefs.some(
                p => Number(p.department_id) === secDeptId &&
                     Number(p.day_id) === Number(day_id) &&
                     Number(p.time_slot_id) === Number(time_slot_id) &&
                     p.preference_type === 'unavailable'
            );
            if (isBlockedForDept) {
                return {
                    valid: false,
                    reason: `Room ${room ? room.room_number : room_id} is marked Blocked / Leave Free for other department at this slot.`
                };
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

        // 6. Teacher Availability (Constraints / Preferences — skip for system placeholders)
        if (teacher_id && !isDummyTeacher && !proposal.ignoreTeacherConflict && this.teacherPreferences) {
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
            const sameTheoryEntriesToday = activeEntries.filter(t =>
                t.section_id === section_id &&
                t.day_id === day_id &&
                t.subject_id === subject_id &&
                t.time_slot_id !== time_slot_id &&
                !isEntryLab(t)
            );
            const sameTheoryCountToday = sameTheoryEntriesToday.length;

            const allocFromMap = (this.allocations && typeof this.allocations.get === 'function')
                ? this.allocations.get(`${section_id}_${subject_id}_theory`)
                : (Array.isArray(this.allocations)
                    ? this.allocations.find(a =>
                        Number(a.section_id) === Number(section_id) &&
                        Number(a.subject_id) === Number(subject_id) &&
                        String(a.allocation_type || '').toLowerCase() !== 'lab'
                    )
                    : null);
            const allocListByKey = (this.allocationsByKey && typeof this.allocationsByKey.get === 'function')
                ? (this.allocationsByKey.get(`${section_id}_${subject_id}`) || [])
                : [];
            const allocRecord = allocFromMap || allocListByKey.find(a =>
                Number(a.teacher_id) === Number(teacher_id) && String(a.allocation_type || '').toLowerCase() !== 'lab'
            );
            const allocCombinedCount = Number(allocRecord?.combined_theory_slots || proposal.combined_theory_slots || 0);
            const allocExtraAllowed = allocCombinedCount >= 2 ? Math.max(0, Math.min(4, allocCombinedCount) - 1) : 0;

            const sameDayBlockInfo = (teacher_id && !isDummyTeacher)
                ? getSameDayTheoryBlockInfo(this.teacherPreferences?.get(teacher_id) || [], day_id, subject_id, section_id, this.timeSlots)
                : { isBlockActive: false, count: 0, slotIds: new Set() };
            const blockExtraAllowed = (sameDayBlockInfo.isBlockActive && (sameDayBlockInfo.slotIds.has(Number(time_slot_id)) || proposal.allowSameDayTheoryBlock))
                ? Math.max(0, Math.min(4, sameDayBlockInfo.count) - 1)
                : 0;
            const explicitExtraAllowed = proposal.maxSameDayTheoryCount
                ? Math.max(0, Number(proposal.maxSameDayTheoryCount) - 1)
                : 0;

            // Any-Day Combined mode must place slots consecutively (adjacent slot_order) on that day rather than scattered
            if (sameTheoryCountToday > 0 && allocExtraAllowed > 0 && blockExtraAllowed === 0 && !proposal.allowNonAdjacentSameDay && this.timeSlots.length > 0) {
                const proposedSlotObj = this.timeSlots.find(s => Number(s.id) === Number(time_slot_id));
                const existingOrders = sameTheoryEntriesToday
                    .map(t => this.timeSlots.find(s => Number(s.id) === Number(t.time_slot_id))?.slot_order)
                    .filter(Boolean);
                const isAdjacentToSameSubj = proposedSlotObj && existingOrders.some(o => Math.abs(o - proposedSlotObj.slot_order) === 1);
                if (!isAdjacentToSameSubj) {
                    return { valid: false, reason: `Combined same-day lectures for ${subject.subject_name || subject.subject_code} must be in consecutive slots.` };
                }
            }

            // Default max 1 theory session per subject per day; 7+ credit fallback allows 2;
            // explicit Same-Day Block OR Any-Day Combined allocation allows up to N consecutive lectures on one day
            const maxAllowedSameDayTheory = Math.max(proposal.allowSecondTheorySameDay ? 1 : 0, blockExtraAllowed, allocExtraAllowed, explicitExtraAllowed);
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
