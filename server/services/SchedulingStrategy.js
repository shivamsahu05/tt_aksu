import { v4 as uuidv4 } from 'uuid';
import { doesPrefTargetMatch, evaluateTeacherSlotPref, getSameDayTheoryBlockInfo } from '../utils/preferenceHelper.js';
import { resolveElectiveForSection } from '../utils/electiveHelper.js';
import { evaluateLabRoomCompatibility } from '../utils/labDomainHelper.js';

/**
 * Base Strategy Interface
 */
export class SchedulingStrategy {
    constructor(conflictEngine) {
        this.conflictEngine = conflictEngine;
    }

    /**
     * @param {Object} context - Loaded data (sections, subjects, allocations, rooms, days, time_slots)
     * @returns {Array} - Generated timetable entries
     */
    generate(context) {
        throw new Error("Method 'generate()' must be implemented.");
    }
}

/**
 * Greedy Heuristic Strategy
 * Allocates Labs first (requiring 2 slots), then Theory.
 * Rules:
 *  - No same subject scheduled twice on the same day (spread across different days)
 *  - Online sections only scheduled in slots starting at 14:10 or later (after 14:00)
 *  - Labs always consume 2 consecutive slots, shown merged in timetable
 */
export class GreedyHeuristicStrategy extends SchedulingStrategy {

    generate(context) {
        const { allocations, days, timeSlots, rooms, settings } = context;

        let newEntries = [];
        this.conflictEngine.updateContext(newEntries); // Start with empty timetable for this scope

        // Filter valid working days and slots
        const validDays = days.filter(d => this.conflictEngine.isValidWorkingTime(d.name, 'lecture'));
        const validSlots = timeSlots.filter(s => s.slot_type !== 'break');
        const breakOrders = new Set(timeSlots.filter(s => s.slot_type === 'break').map(s => s.slot_order));
        const isBreakOrder = (order) => breakOrders.has(order);
        const firstBreakOrder = breakOrders.size > 0 ? Math.min(...breakOrders) : -1;
        const crossesLunchBreak = (ord1, ord2) => {
            if (firstBreakOrder <= 0 || ord1 <= 0 || ord2 <= 0) return false;
            return (ord1 < firstBreakOrder && ord2 > firstBreakOrder) || (ord1 > firstBreakOrder && ord2 < firstBreakOrder);
        };
        const isTwoSlotSplitAcrossLunch = (orders) => {
            if (!orders || orders.length !== 2 || firstBreakOrder <= 0) return false;
            return crossesLunchBreak(orders[0], orders[1]);
        };
        const wouldSplitTwoSlotAcrossLunch = (sectionId, dayId, movingEntry, targetSlotOrder) => {
            if (firstBreakOrder <= 0 || !targetSlotOrder || targetSlotOrder <= 0) return false;
            const regularEntries = newEntries.filter(
                e => e.section_id === sectionId && e.day_id === dayId && !e.isLibrary && !e.isRemedial && !e.isSelfLearning
            );
            const distinctEntries = regularEntries.length > 0
                ? regularEntries
                : newEntries.filter(e => e.section_id === sectionId && e.day_id === dayId);
            if (distinctEntries.length !== 2) return false;
            const other = distinctEntries.find(e => e !== movingEntry);
            if (!other) return false;
            const otherSlot = context.timeSlots.find(s => s.id === other.time_slot_id);
            if (!otherSlot) return false;
            return crossesLunchBreak(targetSlotOrder, otherSlot.slot_order);
        };

        // Compute valid 2-slot lab start orders dynamically (never crossing a break/lunch slot)
        // Standard paired Lab windows: pre-lunch (P1-P2, P3-P4) and post-lunch (P6-P7, P8-P9) — never staggered P2-P3 or P7-P8!
        const sortedSlotsAsc = [...validSlots].sort((a, b) => a.slot_order - b.slot_order);
        const allValidLabStarts = [];
        const preferredLabStartsSet = new Set();
        const postLunchStartCandidates = sortedSlotsAsc.filter(s => breakOrders.size > 0 && s.slot_order > Math.min(...breakOrders)).map(s => s.slot_order);
        const firstPostLunchOrder = postLunchStartCandidates.length > 0 ? postLunchStartCandidates[0] : 6;
        const maxNonBreakSlotOrder = sortedSlotsAsc.length > 0 ? sortedSlotsAsc[sortedSlotsAsc.length - 1].slot_order : 9;
        for (let k = 0; k < sortedSlotsAsc.length - 1; k++) {
            const s1 = sortedSlotsAsc[k];
            const s2 = sortedSlotsAsc[k + 1];
            if (s2.slot_order - s1.slot_order === 1) {
                allValidLabStarts.push(s1.slot_order);
                if ([1, 3, firstPostLunchOrder, firstPostLunchOrder + 2].includes(s1.slot_order)) {
                    preferredLabStartsSet.add(s1.slot_order);
                }
            }
        }
        const validLabStartOrders = preferredLabStartsSet.size > 0 ? Array.from(preferredLabStartsSet) : allValidLabStarts;

        // Slots that are >= 14:10 for online classes
        const ONLINE_MIN_HOUR = 14;
        const ONLINE_MIN_MINUTE = 0;
        const isOnlineSlot = (slot) => {
            const [h, m] = slot.start_time.split(':').map(Number);
            return h > ONLINE_MIN_HOUR || (h === ONLINE_MIN_HOUR && m >= ONLINE_MIN_MINUTE);
        };

        // --- BUNDLING LOGIC ---
        // We bundle allocations into "Blocks":
        // First bundle explicit Merged Subject Groups (across any classes/sections in the session),
        // then bundle Merged Section Groups (`merge_group_id`).
        const getAllocMergedGroup = (alloc, forcedType = null) => {
            if (!alloc || !context.allocMergeGroupMap) return null;
            const aType = forcedType || String(alloc.allocation_type || (Number(alloc.weekly_practicals || 0) > 0 && Number(alloc.weekly_lectures || 0) === 0 ? 'lab' : 'theory')).toLowerCase();
            return context.allocMergeGroupMap.get(`${alloc.section_id}_${alloc.subject_id}_${aType}`) || null;
        };

        const buildBlocks = (allocationsList, forcedType = null) => {
            const blocks = [];
            const subjectMergedMap = new Map();
            const remainingAllocs = [];

            for (const alloc of allocationsList) {
                const sec = context.sections.get(alloc.section_id);
                if (!sec) continue;
                const mGrp = getAllocMergedGroup(alloc, forcedType);
                if (mGrp) {
                    const gKey = Number(mGrp.id);
                    if (!subjectMergedMap.has(gKey)) subjectMergedMap.set(gKey, { group: mGrp, allocs: [] });
                    subjectMergedMap.get(gKey).allocs.push(alloc);
                } else {
                    remainingAllocs.push(alloc);
                }
            }

            for (const { group, allocs } of subjectMergedMap.values()) {
                blocks.push({
                    isShared: true,
                    mergedSubjectGroupId: Number(group.id),
                    mergedSubjectRoomId: group.room_id ? Number(group.room_id) : null,
                    allocations: allocs
                });
            }

            // 1. Group remaining allocations by merge_group_id
            const groups = new Map();
            for (const alloc of remainingAllocs) {
                const sec = context.sections.get(alloc.section_id);
                if (!sec) continue;
                const groupId = sec.merge_group_id || `sec_${alloc.section_id}`;
                if (!groups.has(groupId)) groups.set(groupId, []);
                groups.get(groupId).push(alloc);
            }

            // 2. Process each merge group
            for (const [groupId, groupAllocs] of groups.entries()) {
                const sectionIds = [...new Set(groupAllocs.map(a => a.section_id))];

                const cleanSubjectName = (name) => {
                    if (!name) return '';
                    return String(name).replace(/^(SEC|MDC|VAC|AEC|C|M|DSE|GE|CC|DSC)[-\s\d:]+/i, '').replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
                };

                const subjectGroups = new Map();
                groupAllocs.forEach(alloc => {
                    const cleaned = cleanSubjectName(alloc.subject_name || alloc.subject_id);
                    const allocType = String(alloc.allocation_type || 'theory').toLowerCase();
                    const key = `${cleaned}_${allocType}`;
                    if (!subjectGroups.has(key)) subjectGroups.set(key, []);
                    subjectGroups.get(key).push(alloc);
                });

                for (const [key, allocs] of subjectGroups.entries()) {
                    const uniqueSections = new Set(allocs.map(a => a.section_id));

                    if (uniqueSections.size === sectionIds.length && allocs.length === sectionIds.length) {
                        const uniqueTeachers = new Set(allocs.map(a => a.teacher_id));
                        if (uniqueSections.size > 1 && uniqueTeachers.size === 1) {
                            const repType = String(allocs[0]?.allocation_type || '').toLowerCase();
                            if (repType !== 'lab') {
                                const counts = allocs.map(a => Number(a.weekly_lectures || 0));
                                const minL = Math.min(...counts);
                                const maxL = Math.max(...counts);
                                if (minL !== maxL) {
                                    if (minL > 0) {
                                        blocks.push({ isShared: true, allocations: allocs, explicitLectureCount: minL });
                                    }
                                    allocs.forEach(a => {
                                        const c = Number(a.weekly_lectures || 0);
                                        if (c > minL) {
                                            blocks.push({ isShared: false, allocations: [a], explicitLectureCount: c - minL });
                                        }
                                    });
                                    continue;
                                }
                            }
                            blocks.push({ isShared: true, allocations: allocs });
                        } else {
                            // Different teachers assigned across merged sections: emit separate per-section blocks
                            // so each teacher schedules freely without blocking partner sections (and pairs via post-pass when possible).
                            allocs.forEach(alloc => {
                                blocks.push({ isShared: false, allocations: [alloc] });
                            });
                        }
                    } else {
                        allocs.forEach(alloc => {
                            blocks.push({ isShared: false, allocations: [alloc] });
                        });
                    }
                }
            }
            return blocks;
        };

        const labAllocationsRaw = [];
        const theoryAllocationsRaw = [];
        allocations.forEach(alloc => {
            const name = String(alloc.subject_name || '').toLowerCase();
            const code = String(alloc.subject_code || '').toLowerCase();
            const isNptel = alloc.is_nptel === 1 || alloc.is_nptel === true || Number(alloc.is_nptel) === 1 ||
                /nptel|mooc|swayam/i.test(name) || /nptel|mooc|swayam/i.test(code);
            const aType = String(alloc.allocation_type || '').toLowerCase();
            const sType = String(alloc.subject_type || '').toLowerCase();
            const pCredit = Number(alloc.p_credit || alloc.weekly_practicals || 0);

            const isLab = !isNptel && (
                aType === 'lab' ||
                (aType !== 'theory' && (sType === 'lab' || sType === 'practical' || pCredit > 0 || Boolean(alloc.lab_group_id)))
            );
            if (isLab) labAllocationsRaw.push(alloc);
            else theoryAllocationsRaw.push(alloc);
        });

        const labBlocks = buildBlocks(labAllocationsRaw, 'lab');
        const theoryBlocks = buildBlocks(theoryAllocationsRaw, 'theory');

        const hasBlockOrPrefPriority = (block) => {
            if (block.mergedSubjectGroupId) return 4; // Schedule Merged Subject blocks first while common slots across all classes are free
            let tier = 0;
            for (const alloc of block.allocations) {
                if (Number(alloc.combined_theory_slots || 0) >= 2) {
                    return 3;
                }
                if (!alloc.teacher_id) continue;
                const prefs = context.teacherPreferences?.get(alloc.teacher_id) || [];
                if (prefs.some(p => validDays.some(d => d.id === p.day_id) && p.preference_type === 'preferred_theory_block' && doesPrefTargetMatch(p, alloc.subject_id, alloc.section_id) !== 'other')) {
                    return 3;
                }
                if (validDays.some(d => getSameDayTheoryBlockInfo(prefs, d.id, alloc.subject_id, alloc.section_id, validSlots).isBlockActive)) {
                    return 3;
                }
                if (prefs.some(p => validDays.some(vd => vd.id === p.day_id) && doesPrefTargetMatch(p, alloc.subject_id, alloc.section_id) === 'exact' && ['preferred_theory', 'preferred'].includes(p.preference_type))) {
                    tier = Math.max(tier, 2);
                } else if (prefs.some(p => validDays.some(vd => vd.id === p.day_id) && doesPrefTargetMatch(p, alloc.subject_id, alloc.section_id) === 'general' && ['preferred_theory', 'preferred'].includes(p.preference_type))) {
                    tier = Math.max(tier, 1);
                }
            }
            return tier;
        };

        const isFirstYearSecObj = (sec) => {
            if (!sec) return false;
            const sem = parseInt(sec.semester, 10);
            if (isNaN(sem) || sem <= 0) return false;
            return String(sec.term_type || '').toLowerCase() === 'yearly' ? sem === 1 : sem <= 2;
        };
        const isFirstYearSection = (sectionId) => isFirstYearSecObj(context.sections.get(sectionId));

        theoryBlocks.sort((a, b) => {
            const pA = hasBlockOrPrefPriority(a);
            const pB = hasBlockOrPrefPriority(b);
            if (pA !== pB) return pB - pA;
            const secA = context.sections.get(a.allocations[0].section_id);
            const secB = context.sections.get(b.allocations[0].section_id);
            const fyA = isFirstYearSecObj(secA) ? 1 : 0;
            const fyB = isFirstYearSecObj(secB) ? 1 : 0;
            if (fyA !== fyB) return fyB - fyA;
            const hasHomeA = secA && secA.home_room_id ? 1 : 0;
            const hasHomeB = secB && secB.home_room_id ? 1 : 0;
            return hasHomeB - hasHomeA;
        });
        // --- END BUNDLING LOGIC ---

        // Precompute Parallel Elective group sizes & effective split strength helpers
        const classElectiveGroupSizes = new Map();
        if (context.classElectives) {
            for (const ce of context.classElectives.values()) {
                const grp = String(ce.elective_group || 'G1').trim().toUpperCase();
                if (grp === 'STANDALONE') continue;
                const gk = `${ce.class_id}_${grp}`;
                classElectiveGroupSizes.set(gk, (classElectiveGroupSizes.get(gk) || 0) + 1);
            }
        }
        const getElectiveMetaForAlloc = (alloc) => {
            if (!alloc || !context.classElectives) return null;
            const sec = context.sections.get(alloc.section_id);
            if (!sec) return null;
            const ce = context.classElectives.get(`${sec.class_id}_${alloc.subject_id}`);
            if (!ce) return null;
            const grp = String(ce.elective_group || 'G1').trim().toUpperCase();
            const groupSize = grp === 'STANDALONE' ? 1 : (classElectiveGroupSizes.get(`${sec.class_id}_${grp}`) || 1);
            return resolveElectiveForSection(ce, sec, groupSize);
        };
        const getEffectiveSectionStrength = (alloc) => {
            const sec = context.sections.get(alloc?.section_id);
            const base = sec ? (sec.student_strength || 0) : 0;
            const meta = getElectiveMetaForAlloc(alloc);
            if (meta && meta.has_explicit_split) {
                return meta.student_count;
            }
            return base;
        };

        // Bundle parallel electives in the same (merge_group/section, elective_group) so they schedule simultaneously
        const bundleParallelElectives = (blocksList) => {
            const regular = [];
            const grouped = new Map(); // `${groupScope}_${electiveGroup}` -> block[]

            for (const block of blocksList) {
                const rep = block.allocations[0];
                const isElec = Number(rep?.is_elective) === 1;
                const meta = isElec ? getElectiveMetaForAlloc(rep) : null;
                if (isElec && meta && meta.elective_group && meta.elective_group !== 'STANDALONE') {
                    const sec = context.sections.get(rep.section_id);
                    const scopeKey = sec?.merge_group_id ? `mg_${sec.merge_group_id}` : `sec_${rep.section_id}`;
                    const gKey = `${scopeKey}__${meta.elective_group}`;
                    if (!grouped.has(gKey)) grouped.set(gKey, []);
                    grouped.get(gKey).push(block);
                } else {
                    regular.push(block);
                }
            }

            const parallelBundles = [];
            for (const [, tracks] of grouped.entries()) {
                if (tracks.length >= 2) {
                    // Order largest split strength first so Track 0 can claim home_room_id when beneficial
                    tracks.sort((a, b) => getEffectiveSectionStrength(b.allocations[0]) - getEffectiveSectionStrength(a.allocations[0]));
                    parallelBundles.push({
                        isParallelElective: true,
                        tracks,
                        allocations: tracks[0].allocations
                    });
                } else {
                    regular.push(...tracks);
                }
            }
            // Schedule parallel elective bundles first (hardest joint constraint), then regular blocks
            return { parallelBundles, regularBlocks: regular };
        };

        const { parallelBundles: parallelTheoryBundles, regularBlocks: regularTheoryBlocks } = bundleParallelElectives(theoryBlocks);
        const { parallelBundles: parallelLabBundles, regularBlocks: regularLabBlocks } = bundleParallelElectives(labBlocks);

        // Precompute total weekly lecture slots per section (for credit-based day budget)
        // Parallel electives sharing an elective_group share the same weekly slot(s) instead of adding separately.
        const activeAllocsForBudget = (allocations && allocations.length > 0) ? allocations : (context.allocationsList || []);
        const theoryOnlySlotCount = new Map();
        const totalWeeklySlotCount = new Map();
        const parallelGroupTheoryMax = new Map(); // `${secId}_${grp}` -> max wl
        const parallelGroupTotalMax = new Map();  // `${secId}_${grp}` -> max (wl + wp*2)

        // Precompute how many 1-slot lab preferences exist per allocation so weekly slot budget is accurate
        const countMatching1SlotPrefs = (alloc) => {
            if (!alloc?.teacher_id) return 0;
            const tPrefs = context.teacherPreferences?.get(alloc.teacher_id) || [];
            const matchedDays = new Set();
            tPrefs.forEach(p => {
                if (p.preference_type === 'preferred_lab_1slot' && validDays.some(d => d.id === p.day_id) && doesPrefTargetMatch(p, alloc.subject_id, alloc.section_id) !== 'other') {
                    matchedDays.add(p.day_id);
                }
            });
            return matchedDays.size;
        };

        for (const alloc of activeAllocsForBudget) {
            const nameLower = String(alloc.subject_name || '').toLowerCase();
            const codeLower = String(alloc.subject_code || '').toLowerCase();
            const isNptel = alloc.is_nptel === 1 || alloc.is_nptel === true || Number(alloc.is_nptel) === 1 ||
                /nptel|mooc|swayam/i.test(nameLower) || /nptel|mooc|swayam/i.test(codeLower);
            const wl = isNptel ? 1 : Number(alloc.weekly_lectures || 0);
            const wp = isNptel ? 0 : Number(alloc.weekly_practicals || 0);
            const oneSlotCount = wp > 0 ? Math.min(wp, countMatching1SlotPrefs(alloc)) : 0;
            const labSlots = oneSlotCount + Math.max(0, wp - oneSlotCount) * 2;

            const meta = Number(alloc.is_elective) === 1 ? getElectiveMetaForAlloc(alloc) : null;
            if (meta && meta.elective_group && meta.elective_group !== 'STANDALONE') {
                const gk = `${alloc.section_id}__${meta.elective_group}`;
                parallelGroupTheoryMax.set(gk, Math.max(parallelGroupTheoryMax.get(gk) || 0, wl));
                parallelGroupTotalMax.set(gk, Math.max(parallelGroupTotalMax.get(gk) || 0, wl + labSlots));
                continue;
            }

            const prevTheory = theoryOnlySlotCount.get(alloc.section_id) || 0;
            const prevTotal = totalWeeklySlotCount.get(alloc.section_id) || 0;

            theoryOnlySlotCount.set(alloc.section_id, prevTheory + wl);
            totalWeeklySlotCount.set(alloc.section_id, prevTotal + wl + labSlots);
        }

        for (const [gk, maxWl] of parallelGroupTheoryMax.entries()) {
            const secId = Number(gk.split('__')[0]);
            theoryOnlySlotCount.set(secId, (theoryOnlySlotCount.get(secId) || 0) + maxWl);
        }
        for (const [gk, maxTot] of parallelGroupTotalMax.entries()) {
            const secId = Number(gk.split('__')[0]);
            totalWeeklySlotCount.set(secId, (totalWeeklySlotCount.get(secId) || 0) + maxTot);
        }

        // Precompute slots reserved by each section's own teachers' preferences so OTHER subjects of the same section don't steal them first
        const sectionReservedPrefs = new Map(); // `${secId}_${dayId}_${slotId}` -> Set of `${subjectId}_${teacherId}`
        for (const alloc of activeAllocsForBudget) {
            if (!alloc.teacher_id || !alloc.section_id || !alloc.subject_id) continue;
            const tPrefs = context.teacherPreferences?.get(alloc.teacher_id) || [];
            const isLabAlloc = String(alloc.allocation_type || '').toLowerCase() === 'lab' ||
                (String(alloc.allocation_type || '').toLowerCase() !== 'theory' && (Number(alloc.weekly_practicals || 0) > 0 || String(alloc.subject_type || '').toLowerCase() === 'lab'));
            for (const p of tPrefs) {
                const ev = evaluateTeacherSlotPref([p], p.day_id, p.time_slot_id, alloc.subject_id, alloc.section_id, isLabAlloc ? 'lab' : 'theory');
                if (ev.isPreferredExact || ev.isPreferredGeneral) {
                    const key = `${alloc.section_id}_${p.day_id}_${p.time_slot_id}`;
                    if (!sectionReservedPrefs.has(key)) sectionReservedPrefs.set(key, new Set());
                    sectionReservedPrefs.get(key).add(`${alloc.subject_id}_${alloc.teacher_id}`);
                }
            }
        }
        const isReservedByAnotherAllocInSection = (allocs, dayId, slotId) => {
            for (const alloc of allocs) {
                const set = sectionReservedPrefs.get(`${alloc.section_id}_${dayId}_${slotId}`);
                if (!set || set.size === 0) continue;
                const ownKey = `${alloc.subject_id}_${alloc.teacher_id}`;
                for (const k of set) {
                    if (k !== ownKey) return true;
                }
            }
            return false;
        };

        // Count weekly lab sessions per section to enforce:
        // - Max 1 lab/day usually (2 labs/day only in rare overflow)
        // - Min 2 theory + 1 lab OR Min 3 theory per active day
        const sectionLabSessionsMap = new Map();
        const parallelLabSessGroupMax = new Map();
        for (const alloc of activeAllocsForBudget) {
            const nameLower = String(alloc.subject_name || '').toLowerCase();
            const codeLower = String(alloc.subject_code || '').toLowerCase();
            const isNptel = alloc.is_nptel === 1 || alloc.is_nptel === true || Number(alloc.is_nptel) === 1 ||
                /nptel|mooc|swayam/i.test(nameLower) || /nptel|mooc|swayam/i.test(codeLower);
            const wp = isNptel ? 0 : Number(alloc.weekly_practicals || 0);
            if (wp <= 0) continue;
            const meta = Number(alloc.is_elective) === 1 ? getElectiveMetaForAlloc(alloc) : null;
            if (meta && meta.elective_group && meta.elective_group !== 'STANDALONE') {
                const gk = `${alloc.section_id}__${meta.elective_group}`;
                parallelLabSessGroupMax.set(gk, Math.max(parallelLabSessGroupMax.get(gk) || 0, wp));
                continue;
            }
            sectionLabSessionsMap.set(alloc.section_id, (sectionLabSessionsMap.get(alloc.section_id) || 0) + wp);
        }
        for (const [gk, maxWp] of parallelLabSessGroupMax.entries()) {
            const secId = Number(gk.split('__')[0]);
            sectionLabSessionsMap.set(secId, (sectionLabSessionsMap.get(secId) || 0) + maxWp);
        }

        const sectionDailyBudgetMap = new Map();
        const targetActiveDaysMap = new Map();

        for (const [secId, totalSlots] of totalWeeklySlotCount.entries()) {
            const totalTheory = theoryOnlySlotCount.get(secId) || 0;
            const totalLabs = sectionLabSessionsMap.get(secId) || 0;
            const minDaysByMaxLoad = Math.ceil(totalSlots / 6);
            // Active day targets: either (1 lab + >=2 theory) or (>=3 theory)
            const labDays = Math.min(validDays.length, totalLabs);
            const remTheory = totalTheory - (labDays * 2);
            let idealDays;
            if (remTheory >= 0) {
                idealDays = labDays + Math.floor(remTheory / 3);
            } else {
                idealDays = Math.max(labDays, Math.floor(totalSlots / 3));
            }
            const activeDays = Math.min(validDays.length, Math.max(1, minDaysByMaxLoad, idealDays));
            targetActiveDaysMap.set(secId, activeDays);
        }

        for (const [secId, totalTheory] of theoryOnlySlotCount.entries()) {
            const activeDays = targetActiveDaysMap.get(secId) || Math.max(validDays.length, 1);
            const cap = Math.max(3, Math.ceil(totalTheory / Math.max(activeDays, 1)));
            sectionDailyBudgetMap.set(secId, cap);
        }

        // Precompute preferred spaced day IDs for low-credit sections that need fewer than all working days
        // e.g. 3 active days across 6 days -> Mon, Tue, Thu (or evenly spaced days) instead of scattered 1-slot days
        const preferredActiveDayIdsMap = new Map();
        for (const [secId, activeDays] of targetActiveDaysMap.entries()) {
            if (activeDays > 0 && activeDays < validDays.length) {
                const chosenIndices = new Set();
                if (activeDays === 3 && validDays.length >= 4) {
                    // Monday (0), Tuesday (1), Thursday (3) pattern
                    chosenIndices.add(0);
                    chosenIndices.add(1);
                    chosenIndices.add(3);
                } else {
                    for (let k = 0; k < activeDays; k++) {
                        chosenIndices.add(Math.min(validDays.length - 1, Math.floor((k * validDays.length) / activeDays)));
                    }
                }
                preferredActiveDayIdsMap.set(secId, new Set([...chosenIndices].map(i => validDays[i].id)));
            }
        }

        // --- LIBRARY ALLOTMENT HELPER & 50/50 MORNING-FIRST RESERVATION ---
        const sortedValidSlotsGlobal = [...validSlots].sort((a, b) => a.slot_order - b.slot_order);
        const firstMorningSlot = sortedValidSlotsGlobal.find(s => s.slot_type !== 'break') || null;

        const libraryAllotmentMap = new Map(); // classId -> Map<dayName, Array<{startTime, endTime}>>
        for (const allotment of (context.libraryAllotments || [])) {
            for (const classId of allotment.classIds) {
                if (!libraryAllotmentMap.has(classId)) {
                    libraryAllotmentMap.set(classId, new Map());
                }
                const dayMap = libraryAllotmentMap.get(classId);
                for (const dayName of allotment.days) {
                    const dKey = dayName.toLowerCase();
                    if (!dayMap.has(dKey)) dayMap.set(dKey, []);
                    dayMap.get(dKey).push({
                        startTime: allotment.startTime || null,
                        endTime: allotment.endTime || null
                    });
                }
            }
        }

        const getLibraryWindowsForDay = (secs, dayName) => {
            const windows = [];
            const dKey = String(dayName || '').toLowerCase();
            for (const sec of secs) {
                const dayMap = libraryAllotmentMap.get(sec?.class_id);
                if (dayMap && dayMap.has(dKey)) {
                    windows.push(...dayMap.get(dKey));
                }
            }
            return windows;
        };

        const isSlotWithinLibWindows = (slot, windows) => {
            if (!windows || windows.length === 0) return false;
            return windows.some(w => {
                if (!w.startTime || !w.endTime) return true;
                const sStart = String(slot.start_time || '').slice(0, 5);
                const sEnd = String(slot.end_time || '').slice(0, 5);
                const wStart = String(w.startTime).slice(0, 5);
                const wEnd = String(w.endTime).slice(0, 5);
                if (!sStart || !sEnd || !wStart || !wEnd) return true;
                return sStart >= wStart && sEnd <= wEnd;
            });
        };

        const findLibraryRoom = (dayId, slotId, minCapacity, preferredRoomId, requiredBuildingId, targetDeptId = null) => {
            const isBusy = (rId) =>
                newEntries.some(e => e.room_id === rId && e.day_id === dayId && e.time_slot_id === slotId) ||
                (context.timetable && context.timetable.some(e => e.room_id === rId && e.day_id === dayId && e.time_slot_id === slotId));

            if (preferredRoomId && !isBusy(preferredRoomId)) return preferredRoomId;

            const sameDayUsedRooms = new Set();
            if (Array.isArray(context.sections) || context.sections instanceof Map) {
                for (const e of newEntries) {
                    if (e.day_id === dayId && e.room_id && !e.lab_group_id && !e.isLibrary && !e.isSelfLearning) {
                        const eSec = context.sections.get(e.section_id);
                        if (eSec && eSec.home_room_id === preferredRoomId) {
                            sameDayUsedRooms.add(e.room_id);
                        }
                    }
                }
            }

            let effDeptId = targetDeptId ? Number(targetDeptId) : null;
            if (!effDeptId && preferredRoomId) {
                const prefRoom = context.rooms.get(preferredRoomId);
                if (prefRoom?.department_id) effDeptId = Number(prefRoom.department_id);
                if (!effDeptId) {
                    const ownerSec = Array.from(context.sections.values()).find(s => Number(s.home_room_id) === Number(preferredRoomId));
                    if (ownerSec?.department_id) effDeptId = Number(ownerSec.department_id);
                }
            }

            const candidates = Array.from(context.rooms.values()).filter(r => {
                if (r.room_type === 'lab' || r.room_type === 'office' || Number(r.is_office) === 1) return false;
                if (requiredBuildingId && r.building_id !== requiredBuildingId) return false;
                if (effDeptId) {
                    const rDepts = Array.isArray(r.department_ids) && r.department_ids.length > 0
                        ? r.department_ids.map(Number)
                        : (r.department_id ? [Number(r.department_id)] : []);
                    if (rDepts.length > 0 && !rDepts.includes(effDeptId)) return false;
                }
                if (r.capacity < minCapacity * 0.70) return false;
                return true;
            });
            candidates.sort((a, b) => {
                const usedA = sameDayUsedRooms.has(a.id) ? 0 : 1;
                const usedB = sameDayUsedRooms.has(b.id) ? 0 : 1;
                if (usedA !== usedB) return usedA - usedB;
                if (effDeptId) {
                    const aDepts = Array.isArray(a.department_ids) && a.department_ids.length > 0 ? a.department_ids.map(Number) : (a.department_id ? [Number(a.department_id)] : []);
                    const bDepts = Array.isArray(b.department_ids) && b.department_ids.length > 0 ? b.department_ids.map(Number) : (b.department_id ? [Number(b.department_id)] : []);
                    const aRank = aDepts.includes(effDeptId) ? 0 : 1;
                    const bRank = bDepts.includes(effDeptId) ? 0 : 1;
                    if (aRank !== bRank) return aRank - bRank;
                }
                return a.capacity - b.capacity;
            });
            for (const room of candidates) {
                if (!isBusy(room.id)) return room.id;
            }
            return null;
        };

        const createSpecialEntry = (subjectId, dayId, slotId, isLib, isRem, isSelfLearning, isSharedGap, sec, roomId = null) => {
            const allocForSec = context.allocationsList.find(a => a.section_id === sec.id);
            return {
                session_id: sec.session_id || (allocForSec ? allocForSec.session_id : 1),
                section_id: sec.id,
                subject_id: subjectId,
                teacher_id: context.dummyTeacherId,
                room_id: roomId,
                day_id: dayId,
                time_slot_id: slotId,
                status: 'active',
                is_online: 0,
                isLibrary: isLib,
                isRemedial: isRem,
                isSelfLearning: isSelfLearning || false,
                isShared: isSharedGap
            };
        };

        const groupedLibSections = new Map();
        for (const [, sec] of context.sections.entries()) {
            const groupId = sec.merge_group_id || `sec_${sec.id}`;
            if (!groupedLibSections.has(groupId)) groupedLibSections.set(groupId, []);
            groupedLibSections.get(groupId).push(sec);
        }

        // Pre-split Library classes 50/50 per day:
        // Half (e.g. 9 of 18) get Morning First Slot (P1) reserved BEFORE Theory/Labs so classes follow cleanly from P2!
        // The other half get Last Slot (right after their final class of the day).
        const preferredMorningLibGroupsByDay = new Map(); // dayId -> Set<groupId>
        const morningLibAssignedCountByGroup = new Map(); // groupId -> count

        if (context.librarySubjectId && context.dummyTeacherId && firstMorningSlot) {
            const sortedGroupEntries = Array.from(groupedLibSections.entries()).sort((a, b) => {
                const nameA = String(a[1][0]?.section_name || a[0]);
                const nameB = String(b[1][0]?.section_name || b[0]);
                return nameA.localeCompare(nameB);
            });

            validDays.forEach((day, dayIdx) => {
                const dayName = (day.name || '').toLowerCase();
                const allGroupsWithLibToday = [];
                const morningEligible = [];

                for (const [groupId, secsInGroup] of sortedGroupEntries) {
                    const libWindows = getLibraryWindowsForDay(secsInGroup, dayName);
                    if (libWindows.length === 0) continue;

                    const secIds = secsInGroup.map(s => s.id);
                    const alreadyHasLib = (context.timetable && context.timetable.some(e =>
                        secIds.includes(e.section_id) && e.day_id === day.id &&
                        (e.isLibrary || e.subject_id === context.librarySubjectId)
                    ));
                    if (alreadyHasLib) continue;

                    allGroupsWithLibToday.push({ groupId, secsInGroup, libWindows });

                    const isOnlineGrp = secsInGroup.some(s => s.mode === 'Online');
                    const groupTotalSlots = Math.max(...secsInGroup.map(s => totalWeeklySlotCount.get(s.id) || 0));
                    const isFullWeekClass = groupTotalSlots >= validDays.length * 2;
                    const morningAllowedByWindow = isSlotWithinLibWindows(firstMorningSlot, libWindows);
                    const p1AlreadyTaken = secsInGroup.some(sec =>
                        context.timetable && context.timetable.some(e => e.section_id === sec.id && e.day_id === day.id && e.time_slot_id === firstMorningSlot.id)
                    );

                    if (!isOnlineGrp && isFullWeekClass && morningAllowedByWindow && !p1AlreadyTaken) {
                        morningEligible.push({ groupId, secsInGroup });
                    }
                }

                // Do NOT pre-reserve P1 (09:30) for Library so regular classes start cleanly at P1 (80%+ goal);
                // assignLibrary() places Library at internal gaps or end of day after classes & compactions finish.
                const targetMorningCount = 0;
                if (targetMorningCount > 0) {
                    // Rotate and prefer groups with fewer morning library days so morning/last balances across the week
                    const rotated = [
                        ...morningEligible.slice(dayIdx % morningEligible.length),
                        ...morningEligible.slice(0, dayIdx % morningEligible.length)
                    ].sort((a, b) => (morningLibAssignedCountByGroup.get(a.groupId) || 0) - (morningLibAssignedCountByGroup.get(b.groupId) || 0));

                    const morningSet = new Set();
                    for (let k = 0; k < targetMorningCount; k++) {
                        const { groupId, secsInGroup } = rotated[k];
                        const groupStrength = secsInGroup.reduce((sum, s) => sum + (s.student_strength || 30), 0);
                        const preferredRoom = secsInGroup[0].home_room_id;
                        const requiredBuildingId = secsInGroup[0].building_id || null;
                        const isSharedGap = secsInGroup.length > 1;
                        const roomId = findLibraryRoom(day.id, firstMorningSlot.id, groupStrength, preferredRoom, requiredBuildingId);

                        for (const sec of secsInGroup) {
                            const entry = createSpecialEntry(
                                context.librarySubjectId,
                                day.id,
                                firstMorningSlot.id,
                                true,
                                false,
                                false,
                                isSharedGap,
                                sec,
                                roomId || null
                            );
                            newEntries.push(entry);
                        }
                        morningSet.add(groupId);
                        morningLibAssignedCountByGroup.set(groupId, (morningLibAssignedCountByGroup.get(groupId) || 0) + 1);
                    }
                    preferredMorningLibGroupsByDay.set(day.id, morningSet);
                }
            });
        }

        // Helper: is this section an online section?
        const isOnlineSection = (sectionId) => {
            const section = context.sections.get(sectionId);
            return section && section.mode === 'Online';
        };

        const isOnlineTeacherAssigned = (teacherId) => {
            if (!teacherId) return false;
            if (context.onlineTeacherId && Number(teacherId) === Number(context.onlineTeacherId)) return true;
            const t = context.teachers.get(Number(teacherId)) || context.teachers.get(teacherId);
            if (!t) return false;
            const code = String(t.employee_code || '').trim().toUpperCase();
            const shortN = String(t.short_name || '').trim().toUpperCase();
            const fullN = String(t.full_name || '').trim().toLowerCase();
            return code === 'SYS_ONLINE' || shortN === 'ONLINE' || fullN === 'online' || fullN === 'online virtual class';
        };

        const isOnlineAlloc = (alloc) => {
            if (!alloc) return false;
            return alloc.is_online === 1 || alloc.is_online === true || Number(alloc.is_online) === 1 || isOnlineSection(alloc.section_id) || isOnlineTeacherAssigned(alloc.teacher_id);
        };

        // Helper: exponential day balancing score to guarantee even class distribution across Monday-Saturday
        const getDayBalanceScore = (secDailySlots) => {
            return (5 - secDailySlots) * 5000;
        };

        // Helper: compactness score to ensure CONTINUOUS classes (no empty gaps/holes) for a section on a day
        const getContinuityScore = (sectionId, dayId, proposedSlotOrder) => {
            const section = context.sections.get(sectionId);
            let mergeGroupBonus = 0;
            if (section && section.merge_group_id) {
                const partnerSections = Array.from(context.sections.values()).filter(s => s.merge_group_id === section.merge_group_id && s.id !== sectionId);
                for (const partner of partnerSections) {
                    const partnerEntries = newEntries.filter(e => e.section_id === partner.id && e.day_id === dayId);
                    const partnerOrders = partnerEntries.map(e => {
                        const s = context.timeSlots.find(ts => ts.id === e.time_slot_id);
                        return s ? s.slot_order : -100;
                    });
                    if (partnerOrders.includes(proposedSlotOrder)) {
                        mergeGroupBonus = 35000;
                        break;
                    }
                }
            }

            const sectionEntries = newEntries.filter(e => e.section_id === sectionId && e.day_id === dayId);
            if (sectionEntries.length === 0) {
                return (10 - proposedSlotOrder) * 1000 + mergeGroupBonus; // Prefer earlier slots for the first class of the day
            }
            const existingOrders = sectionEntries.map(e => {
                const s = context.timeSlots.find(ts => ts.id === e.time_slot_id);
                return s ? s.slot_order : -100;
            }).filter(o => o > 0);

            if (existingOrders.length === 0) return 0 + mergeGroupBonus;

            const minOrder = Math.min(...existingOrders);
            const maxOrder = Math.max(...existingOrders);

            if (proposedSlotOrder > minOrder && proposedSlotOrder < maxOrder) {
                return 5000 + mergeGroupBonus; // Filling an internal gap/hole -> highest bonus!
            }

            const sortedValidOrders = validSlots.map(s => s.slot_order).sort((a, b) => a - b);
            const proposedIndex = sortedValidOrders.indexOf(proposedSlotOrder);
            const prevValidOrder = proposedIndex > 0 ? sortedValidOrders[proposedIndex - 1] : -999;
            const nextValidOrder = proposedIndex < sortedValidOrders.length - 1 ? sortedValidOrders[proposedIndex + 1] : -999;

            // If this day currently has only 1 class, pairing it with a 2nd class must keep BOTH on the same side of Lunch!
            if (existingOrders.length === 1) {
                if (crossesLunchBreak(existingOrders[0], proposedSlotOrder)) {
                    return -14000 + mergeGroupBonus;
                }
                if (existingOrders.includes(prevValidOrder) || existingOrders.includes(nextValidOrder)) {
                    return 6000 + mergeGroupBonus;
                }
                const dist = Math.abs(existingOrders[0] - proposedSlotOrder);
                return (-4000 * Math.max(1, dist)) + mergeGroupBonus;
            }

            if (existingOrders.includes(prevValidOrder) || existingOrders.includes(nextValidOrder)) {
                return 3000 + mergeGroupBonus; // Immediately adjacent (no gap!) -> huge bonus!
            }

            // Otherwise, scheduling here creates an empty gap/hole for students!
            // Calculate minimum distance to any existing class order
            let minDist = Math.min(...existingOrders.map(o => Math.abs(o - proposedSlotOrder)));
            return (-6000 * Math.max(1, minDist)) + mergeGroupBonus;
        };

        const getLabContinuityScore = (sectionId, dayId, slot1Order, slot2Order) => {
            const s1 = getContinuityScore(sectionId, dayId, slot1Order);
            const s2 = getContinuityScore(sectionId, dayId, slot2Order);
            return Math.max(s1, s2);
        };

        const isCrossBuildingEntry = (entry) => {
            if (!entry || !entry.room_id || !entry.section_id) return false;
            const sec = context.sections.get(entry.section_id);
            const rm = context.rooms.get(entry.room_id);
            if (!sec?.building_id || !rm?.building_id) return false;
            return Number(rm.building_id) !== Number(sec.building_id);
        };

        const isCrossBuildingAllocBlock = (allocations, isLab) => {
            for (const alloc of (allocations || [])) {
                const sec = context.sections.get(alloc.section_id);
                if (!sec?.building_id) continue;
                const roomId = isLab ? alloc.room_id : (alloc.room_id || sec.home_room_id);
                if (!roomId) continue;
                const rm = context.rooms.get(roomId);
                if (rm?.building_id && Number(rm.building_id) !== Number(sec.building_id)) {
                    return true;
                }
            }
            return false;
        };

        const checkOccupied = (roomId, dayId, slotId, allowedMergeGroupId = null) => {
            const matchAllowedMerge = (e) => {
                if (!allowedMergeGroupId) return false;
                if (Number(e.mergedSubjectGroupId) === Number(allowedMergeGroupId)) return true;
                const eType = e.lab_group_id ? 'lab' : 'theory';
                const eGrp = context.allocMergeGroupMap?.get(`${e.section_id}_${e.subject_id}_${eType}`);
                return Boolean(eGrp && Number(eGrp.id) === Number(allowedMergeGroupId));
            };
            return newEntries.some(e => e.room_id === roomId && e.day_id === dayId && e.time_slot_id === slotId && !matchAllowedMerge(e)) ||
                context.timetable.some(e => e.room_id === roomId && e.day_id === dayId && e.time_slot_id === slotId && !matchAllowedMerge(e));
        };

        const homeRoomIds = new Set(Array.from(context.sections.values()).map(s => s.home_room_id).filter(Boolean));

        // Teacher preference helpers: distinguish Subject/Section-specific vs General, and Theory vs Lab (2-slot & 1-slot)
        const isSlotPreferredForType = (teacherId, dayId, slotId, isLab, subjectId = null, sectionId = null) => {
            if (!teacherId) return false;
            const prefs = context.teacherPreferences?.get(teacherId) || [];
            const ev = evaluateTeacherSlotPref(prefs, dayId, slotId, subjectId, sectionId, isLab ? 'lab' : 'theory');
            return ev.isPreferredExact || ev.isPreferredGeneral;
        };
        const isEntryPinnedByPreference = (entry) => {
            if (!entry || !entry.teacher_id) return false;
            if (entry.isLastResortSameDay || entry.mergedSubjectGroupId) return true;
            if (!entry.lab_group_id && entry.section_id && entry.subject_id) {
                const keyAllocs = context.allocationsByKey?.get(`${entry.section_id}_${entry.subject_id}`) || [];
                if (keyAllocs.some(a => Number(a.combined_theory_slots || 0) >= 2 && String(a.allocation_type || '').toLowerCase() !== 'lab')) {
                    return true;
                }
                const typedAlloc = (context.allocations && typeof context.allocations.get === 'function')
                    ? context.allocations.get(`${entry.section_id}_${entry.subject_id}_theory`)
                    : (Array.isArray(context.allocations)
                        ? context.allocations.find(a =>
                            Number(a.section_id) === Number(entry.section_id) &&
                            Number(a.subject_id) === Number(entry.subject_id) &&
                            String(a.allocation_type || '').toLowerCase() !== 'lab'
                        )
                        : null);
                if (Number(typedAlloc?.combined_theory_slots || 0) >= 2) {
                    return true;
                }
            }
            return isSlotPreferredForType(
                entry.teacher_id,
                entry.day_id,
                entry.time_slot_id,
                Boolean(entry.lab_group_id),
                entry.subject_id,
                entry.section_id
            );
        };

        const getBlockTheoryAllowanceForDay = (allocs, dayId) => {
            let bestCount = 0;
            let bestSlotIds = new Set();
            for (const alloc of allocs) {
                if (!alloc.teacher_id) continue;
                const prefs = context.teacherPreferences?.get(alloc.teacher_id) || [];
                const info = getSameDayTheoryBlockInfo(prefs, dayId, alloc.subject_id, alloc.section_id, validSlots);
                if (info.isBlockActive && info.count > bestCount) {
                    bestCount = info.count;
                    bestSlotIds = info.slotIds;
                }
            }
            return { isBlockActive: bestCount >= 2, count: bestCount, slotIds: bestSlotIds };
        };

        const getSharedRoomDeptSlotPref = (roomId, deptId, dayId, slotId) => {
            if (!roomId || !deptId || !context.roomPreferences) {
                return { isBlocked: false, isPreferredOwn: false, isReservedOther: false };
            }
            const rPrefs = context.roomPreferences.get(Number(roomId)) || [];
            if (rPrefs.length === 0) {
                return { isBlocked: false, isPreferredOwn: false, isReservedOther: false };
            }
            const dNum = Number(deptId);
            const isBlocked = rPrefs.some(
                p => Number(p.department_id) === dNum &&
                     Number(p.day_id) === Number(dayId) &&
                     Number(p.time_slot_id) === Number(slotId) &&
                     p.preference_type === 'unavailable'
            );
            const isPreferredOwn = rPrefs.some(
                p => Number(p.department_id) === dNum &&
                     Number(p.day_id) === Number(dayId) &&
                     Number(p.time_slot_id) === Number(slotId) &&
                     p.preference_type === 'preferred'
            );
            const isReservedOther = !isPreferredOwn && rPrefs.some(
                p => Number(p.department_id) !== dNum &&
                     Number(p.day_id) === Number(dayId) &&
                     Number(p.time_slot_id) === Number(slotId) &&
                     p.preference_type === 'preferred'
            );
            return { isBlocked, isPreferredOwn, isReservedOther };
        };

        const findRoom = (allocOrAllocs, subjectType, dayId, slotId, requiredCapacity, isOnline = false, secondSlotId = null, strict = true, excludeRoomIds = null) => {
            const strictLevel = strict === true ? 2 : (strict === false ? 0 : Number(strict ?? 2));
            const allocs = Array.isArray(allocOrAllocs) ? allocOrAllocs : [allocOrAllocs];
            const primaryAlloc = allocs[0];
            const sectionId = primaryAlloc?.section_id;
            if (isOnline || isOnlineSection(sectionId)) {
                return null;
            }

            const primarySecForPref = context.sections.get(sectionId);
            const mergedGrpForAlloc = primaryAlloc
                ? getAllocMergedGroup(primaryAlloc, subjectType === 'lab' ? 'lab' : 'theory')
                : null;
            const mergedGroupIdForAlloc = mergedGrpForAlloc ? Number(mergedGrpForAlloc.id) : null;
            const mergedExplicitRoomId = mergedGrpForAlloc?.room_id ? Number(mergedGrpForAlloc.room_id) : null;

            const reqDeptForPref = (() => {
                if (subjectType === 'lab' && primaryAlloc?.conduct_in_teacher_dept) {
                    const t = context.teachers.get(primaryAlloc.teacher_id);
                    if (t?.department_id) return t.department_id;
                }
                return primarySecForPref?.department_id || null;
            })();

            const evalRoomPrefAtSlot = (rId) => {
                const p1 = getSharedRoomDeptSlotPref(rId, reqDeptForPref, dayId, slotId);
                if (!secondSlotId) return p1;
                const p2 = getSharedRoomDeptSlotPref(rId, reqDeptForPref, dayId, secondSlotId);
                return {
                    isBlocked: p1.isBlocked || p2.isBlocked,
                    isPreferredOwn: p1.isPreferredOwn || p2.isPreferredOwn,
                    isReservedOther: (p1.isReservedOther && !p1.isPreferredOwn) || (p2.isReservedOther && !p2.isPreferredOwn)
                };
            };

            const isRoomEligibleForType = (room) => {
                if (room.room_type === 'office') return false;
                if (Number(room.is_office) === 1 && subjectType !== 'lab') return false;
                return room.room_type === subjectType || room.room_type === 'both';
            };

            const isFree = (rId, bypassRoomPref = false) => {
                if (!rId) return false;
                if (excludeRoomIds && excludeRoomIds.has(rId)) return false;
                if (!bypassRoomPref && evalRoomPrefAtSlot(rId).isBlocked) return false;
                if (checkOccupied(rId, dayId, slotId, mergedGroupIdForAlloc)) return false;
                if (secondSlotId && checkOccupied(rId, dayId, secondSlotId, mergedGroupIdForAlloc)) return false;
                return true;
            };

            // 0. Explicitly allocated room for a Merged Subject Group (from Smart Room Allocator — honors ANY chosen building/room)
            if (mergedExplicitRoomId) {
                const mRoom = context.rooms.get(mergedExplicitRoomId);
                if (mRoom && isRoomEligibleForType(mRoom) && isFree(mergedExplicitRoomId, true)) {
                    return mergedExplicitRoomId;
                }
                if (strictLevel >= 1) return null;
            }

            // If another partner section (e.g. from another dept in context.timetable) already scheduled this Merged Subject Group
            // into a specific room at (dayId, slotId), join that exact room!
            if (mergedGroupIdForAlloc) {
                const existingPartnerEntry = context.timetable.find(e => {
                    if (e.day_id !== dayId || e.time_slot_id !== slotId || !e.room_id) return false;
                    const eType = e.lab_group_id ? 'lab' : 'theory';
                    const eGrp = context.allocMergeGroupMap?.get(`${e.section_id}_${e.subject_id}_${eType}`);
                    return eGrp && Number(eGrp.id) === mergedGroupIdForAlloc;
                });
                if (existingPartnerEntry && isFree(existingPartnerEntry.room_id, true)) {
                    return existingPartnerEntry.room_id;
                }
            }

            // 1. Explicitly allocated room on any allocation in the block (from Smart Room Allocator / manual override)
            const hasExplicitRoom = allocs.some(a => a && a.room_id);
            if (hasExplicitRoom) {
                for (const a of allocs) {
                    if (a && a.room_id && isFree(a.room_id)) {
                        const rp = evalRoomPrefAtSlot(a.room_id);
                        if (strictLevel >= 2 && rp.isReservedOther) continue;
                        return a.room_id;
                    }
                }
                // strictLevel >= 2: Only try the allocated room across all working days/slots first
                if (strictLevel >= 2) return null;
            }

            // 2. Home room check for theory (check all sections in block)
            if (subjectType === 'theory') {
                for (const a of allocs) {
                    const sec = context.sections.get(a.section_id);
                    if (sec && sec.home_room_id && isFree(sec.home_room_id)) {
                        const rp = evalRoomPrefAtSlot(sec.home_room_id);
                        if (strictLevel >= 2 && rp.isReservedOther) continue;
                        return sec.home_room_id;
                    }
                }
                // strictLevel >= 2: Strictly fill the class's OWN Smart-Allocated Home Room across working days/slots
                // before ever borrowing alternate or shared rooms — EXCEPT when scheduling an unshared class
                // for a merged section whose partner ALREADY occupies that home_room_id at (dayId, slotId)
                // (they share one home room and must split into 2 rooms at the same period!).
                const homeOccupiedByMergedPartner = allocs.length === 1 && primarySecForPref?.merge_group_id && primarySecForPref.home_room_id &&
                    newEntries.some(e =>
                        e.day_id === dayId &&
                        e.time_slot_id === slotId &&
                        Number(e.room_id) === Number(primarySecForPref.home_room_id) &&
                        !e.isShared &&
                        context.sections.get(e.section_id)?.merge_group_id === primarySecForPref.merge_group_id &&
                        e.section_id !== primarySecForPref.id
                    );
                if (strictLevel >= 2 && !homeOccupiedByMergedPartner && allocs.some(a => context.sections.get(a.section_id)?.home_room_id)) {
                    return null;
                }
            }

            const section = context.sections.get(sectionId);
            const secDeptText = `${section?.dept_name || ''} ${section?.dept_short_code || ''}`;
            let reqDeptId = null;
            let requiredBuildingId = null;
            if (section && section.building_id) {
                requiredBuildingId = section.building_id;
            }
            if (subjectType === 'lab' && section) {
                reqDeptId = section.department_id;
                if (primaryAlloc && primaryAlloc.conduct_in_teacher_dept) {
                    const teacher = context.teachers.get(primaryAlloc.teacher_id);
                    if (teacher && teacher.department_id) {
                        reqDeptId = teacher.department_id;
                    }
                }
            }

            const getRoomDepts = (room) => {
                if (Array.isArray(room.department_ids) && room.department_ids.length > 0) return room.department_ids.map(Number);
                return room.department_id ? [Number(room.department_id)] : [];
            };

            const isFirstYearBlock = allocs.some(a => isFirstYearSection(a.section_id));
            const matchesDeptOrShared = (room) => {
                const targetDept = subjectType === 'lab' ? reqDeptId : section?.department_id;
                if (!targetDept) return true;
                const rDepts = getRoomDepts(room);
                if (subjectType === 'theory' && isFirstYearBlock) {
                    // Never move/assign First-Year Theory classes into cross-dept/shared classrooms (e.g. AG+CSE) unless explicitly allocated
                    return rDepts.length === 1 && rDepts[0] === Number(targetDept);
                }
                return rDepts.length === 0 || rDepts.includes(Number(targetDept));
            };

            const evalLabCompat = (room) => {
                if (subjectType !== 'lab') return { isCompatible: true, isDomainMatch: false, exactLabMatch: false };
                const rDeptText = `${room?.department_name || ''} ${room?.department_code || ''}`;
                return evaluateLabRoomCompatibility(room, primaryAlloc, secDeptText, rDeptText);
            };

            // Check if the class's required building has at least one compatible lab for this subject
            // (e.g. CSE has Computer labs in E Block, but Chemistry Lab only exists in B Block)
            let subjectHasCompatibleLabInBuilding = true;
            if (subjectType === 'lab' && requiredBuildingId) {
                subjectHasCompatibleLabInBuilding = false;
                for (const [, room] of context.rooms.entries()) {
                    if (!isRoomEligibleForType(room)) continue;
                    if (Number(room.building_id) !== Number(requiredBuildingId)) continue;
                    const compat = evalLabCompat(room);
                    if (compat.isCompatible && (compat.isDomainMatch || matchesDeptOrShared(room))) {
                        subjectHasCompatibleLabInBuilding = true;
                        break;
                    }
                }
            }

            const matchesBuildingOrCrossDomainLab = (room, compat) => {
                if (!requiredBuildingId) return true;
                if (Number(room.building_id) === Number(requiredBuildingId)) return true;
                // Only allow a cross-building lab during Pass 1-3 if the class's building has ZERO compatible labs for this subject's domain (e.g., Chemistry Lab in B Block)
                return subjectType === 'lab' && !subjectHasCompatibleLabInBuilding && compat.isDomainMatch;
            };

            const rankBuildingRoom = (room) => {
                const rp = evalRoomPrefAtSlot(room.id);
                if (rp.isPreferredOwn) return -1; // Shared Room explicit Priority for THIS department!
                const targetDept = subjectType === 'lab' ? reqDeptId : section?.department_id;
                const rDepts = getRoomDepts(room);
                if (targetDept && rDepts.length === 1 && rDepts[0] === Number(targetDept)) return 0; // Pure own dept room
                if (rp.isReservedOther) return 4; // Yield to another dept's explicit Priority slot
                if (!homeRoomIds.has(room.id) && (rDepts.length === 0 || (targetDept && rDepts.includes(Number(targetDept)) && rDepts.length > 1))) {
                    return 1; // Unallocated shared room (e.g., AG+CSE) available for overflow/moves
                }
                if (targetDept && rDepts.includes(Number(targetDept))) return 2;
                if (rDepts.length === 0) return 2;
                return 3;
            };

            const getRoomFloorRank = (room) => {
                if (!room) return 9;
                const rawFloor = String(room.floor || '').trim().toLowerCase();
                if (rawFloor) {
                    if (rawFloor === 'bf' || rawFloor.includes('basement')) return -1;
                    if (rawFloor === 'gf' || rawFloor.includes('ground') || rawFloor === 'g' || rawFloor === '0') return 0;
                    if (rawFloor === 'ff' || rawFloor.includes('first') || rawFloor === '1' || rawFloor === '1st') return 1;
                    if (rawFloor === 'sf' || rawFloor.includes('second') || rawFloor === '2' || rawFloor === '2nd') return 2;
                    if (rawFloor === 'tf' || rawFloor.includes('third') || rawFloor === '3' || rawFloor === '3rd') return 3;
                    if (rawFloor === '4f' || rawFloor.includes('fourth') || rawFloor === '4' || rawFloor === '4th') return 4;
                    if (rawFloor === '5f' || rawFloor.includes('fifth') || rawFloor === '5' || rawFloor === '5th' || rawFloor.includes('top')) return 5;
                    if (rawFloor === '6f' || rawFloor.includes('sixth') || rawFloor === '6' || rawFloor === '6th') return 6;
                }
                const ch = String(room.room_number || '').trim().toUpperCase().charAt(0);
                if (ch === 'A') return 0;
                if (ch === 'B') return 1;
                if (ch === 'C') return 2;
                if (ch === 'D') return 3;
                if (ch === 'E') return 4;
                if (ch === 'H') return 5;
                return 1;
            };

            const secHomeRoomObj = section?.home_room_id ? context.rooms.get(section.home_room_id) : null;
            const secHomeFloorRank = secHomeRoomObj ? getRoomFloorRank(secHomeRoomObj) : null;
            const secSem = parseInt(section?.semester, 10);
            const isFirstYearSec = !isNaN(secSem) && secSem > 0 && (section?.term_type === 'yearly' ? secSem === 1 : secSem <= 2);
            const isSecondYearSec = !isNaN(secSem) && secSem > 0 && (section?.term_type === 'yearly' ? secSem === 2 : (secSem === 3 || secSem === 4));
            const isAimlSec = /ai\s*\/?\s*ml|aiml|artificial\s*intelligence.*machine\s*learning/i.test(String(section?.program_name || ''));
            const wantsSmartSec = isFirstYearSec || isAimlSec || isSecondYearSec;

            const isSmartPrefRoom = (room) => Number(room?.is_smart_room) === 1 || /\bproject\b/i.test(`${room?.room_number || ''} ${room?.lab_type || ''}`);
            const compareSmartAndFloor = (roomA, roomB) => {
                const floorA = getRoomFloorRank(roomA);
                const floorB = getRoomFloorRank(roomB);
                if (subjectType === 'theory' && secHomeFloorRank !== null) {
                    const diffA = Math.abs(floorA - secHomeFloorRank);
                    const diffB = Math.abs(floorB - secHomeFloorRank);
                    const tierA = diffA === 0 ? 0 : (diffA === 1 ? 1 : 2);
                    const tierB = diffB === 0 ? 0 : (diffB === 1 ? 1 : 2);
                    if (tierA !== tierB) return tierA - tierB;
                }
                if (isFirstYearSec) {
                    const fyA = floorA <= 1 ? 0 : (floorA === 2 ? 1 : 2);
                    const fyB = floorB <= 1 ? 0 : (floorB === 2 ? 1 : 2);
                    if (fyA !== fyB) return fyA - fyB;
                }
                const smartA = isSmartPrefRoom(roomA) ? 1 : 0;
                const smartB = isSmartPrefRoom(roomB) ? 1 : 0;
                if (wantsSmartSec) {
                    if (smartA !== smartB) return smartB - smartA;
                } else {
                    if (smartA !== smartB) return smartA - smartB;
                }
                if (subjectType === 'theory' && secHomeFloorRank !== null) {
                    const dA = Math.abs(floorA - secHomeFloorRank);
                    const dB = Math.abs(floorB - secHomeFloorRank);
                    if (dA !== dB) return dA - dB;
                }
                if (isFirstYearSec && floorA !== floorB) return floorA - floorB;
                return 0;
            };

            const getLabUsageCount = (roomId) => newEntries.filter(e => e.room_id === roomId).length;
            const slotObjByIdForRoom = new Map(validSlots.map(s => [s.id, s]));
            const targetSlotOrdForRoom = slotObjByIdForRoom.get(slotId)?.slot_order || -1;
            const sameDayRoomFreq = new Map();
            const adjacentSameDayRooms = new Set();
            if (subjectType === 'theory' && sectionId && dayId) {
                for (const e of newEntries) {
                    if (e.section_id === sectionId && e.day_id === dayId && e.room_id && !e.lab_group_id && !e.isLibrary && !e.isSelfLearning) {
                        sameDayRoomFreq.set(e.room_id, (sameDayRoomFreq.get(e.room_id) || 0) + 1);
                        const eOrd = slotObjByIdForRoom.get(e.time_slot_id)?.slot_order || -1;
                        if (targetSlotOrdForRoom > 0 && eOrd > 0 && Math.abs(eOrd - targetSlotOrdForRoom) === 1) {
                            adjacentSameDayRooms.add(e.room_id);
                        }
                    }
                }
            }
            const compareSameDayRoomAffinity = (roomA, roomB) => {
                if (subjectType !== 'theory') return 0;
                const adjA = adjacentSameDayRooms.has(roomA.id) ? 1 : 0;
                const adjB = adjacentSameDayRooms.has(roomB.id) ? 1 : 0;
                if (adjA !== adjB) return adjB - adjA;
                const fA = sameDayRoomFreq.get(roomA.id) || 0;
                const fB = sameDayRoomFreq.get(roomB.id) || 0;
                if (fA !== fB) return fB - fA;
                return 0;
            };

            // Pass 1: Matching room type & building (or cross-building domain lab when missing in building), dept/shared preferred, capacity >= requiredCapacity, not home room
            const pass1 = [];
            for (const [roomId, room] of context.rooms.entries()) {
                if (!isRoomEligibleForType(room)) continue;
                const compat = evalLabCompat(room);
                if (!compat.isCompatible) continue;
                if (!matchesBuildingOrCrossDomainLab(room, compat)) continue;
                if (!(matchesDeptOrShared(room) || (!subjectHasCompatibleLabInBuilding && compat.isDomainMatch))) continue;
                if (room.capacity >= requiredCapacity && !homeRoomIds.has(roomId) && isFree(roomId)) {
                    if (strictLevel >= 2 && evalRoomPrefAtSlot(roomId).isReservedOther) continue;
                    pass1.push({ room, compat });
                }
            }
            if (pass1.length > 0) {
                pass1.sort((a, b) => {
                    const bldgA = (!requiredBuildingId || Number(a.room.building_id) === Number(requiredBuildingId)) ? 0 : 1;
                    const bldgB = (!requiredBuildingId || Number(b.room.building_id) === Number(requiredBuildingId)) ? 0 : 1;
                    if (bldgA !== bldgB) return bldgA - bldgB;
                    if (a.compat.isDomainMatch !== b.compat.isDomainMatch) return a.compat.isDomainMatch ? -1 : 1;
                    const affDiff = compareSameDayRoomAffinity(a.room, b.room);
                    if (affDiff !== 0) return affDiff;
                    const rDiff = rankBuildingRoom(a.room) - rankBuildingRoom(b.room);
                    if (rDiff !== 0) return rDiff;
                    const sfDiff = compareSmartAndFloor(a.room, b.room);
                    if (sfDiff !== 0) return sfDiff;
                    if (subjectType === 'lab') {
                        const uDiff = getLabUsageCount(a.room.id) - getLabUsageCount(b.room.id);
                        if (uDiff !== 0) return uDiff;
                    }
                    return a.room.capacity - b.room.capacity;
                });
                return pass1[0].room.id;
            }

            // Check if a home room's owner sections are safely in Lab / Online / another room at (dayId, slotId)
            const isHomeRoomSafelyVacant = (roomId, dId, sId) => {
                const owners = Array.from(context.sections.values()).filter(sec => Number(sec.home_room_id) === Number(roomId));
                if (owners.length === 0) return false;
                return owners.every(owner => {
                    const entryAtSlot = newEntries.find(e => e.section_id === owner.id && e.day_id === dId && e.time_slot_id === sId) ||
                        (context.timetable && context.timetable.find(e => e.section_id === owner.id && e.day_id === dId && e.time_slot_id === sId));
                    const isOwnerOnline = Boolean(
                        entryAtSlot && (entryAtSlot.is_online === 1 || (context.onlineTeacherId && Number(entryAtSlot.teacher_id) === Number(context.onlineTeacherId)))
                    );
                    return Boolean(entryAtSlot && (entryAtSlot.lab_group_id || isOwnerOnline || Number(entryAtSlot.room_id) !== Number(roomId)));
                });
            };

            // Pass 2: Matching room type & building, dept/shared preferred, capacity >= requiredCapacity
            // Prioritize non-home classrooms & home rooms whose owner class is safely in Lab / Online elsewhere!
            // Never steal another class's allocated home_room_id during strictLevel >= 1 unless its owner is safely vacant there.
            const pass2 = [];
            for (const [roomId, room] of context.rooms.entries()) {
                if (!isRoomEligibleForType(room)) continue;
                const compat = evalLabCompat(room);
                if (!compat.isCompatible) continue;
                if (!matchesBuildingOrCrossDomainLab(room, compat)) continue;
                if (!(matchesDeptOrShared(room) || (!subjectHasCompatibleLabInBuilding && compat.isDomainMatch))) continue;
                if (strictLevel >= 1 && homeRoomIds.has(roomId) && !isHomeRoomSafelyVacant(roomId, dayId, slotId)) {
                    continue;
                }
                if (room.capacity >= requiredCapacity && isFree(roomId)) {
                    if (strictLevel >= 2 && evalRoomPrefAtSlot(roomId).isReservedOther) continue;
                    pass2.push({ room, compat });
                }
            }
            if (pass2.length > 0) {
                pass2.sort((a, b) => {
                    const bldgA = (!requiredBuildingId || Number(a.room.building_id) === Number(requiredBuildingId)) ? 0 : 1;
                    const bldgB = (!requiredBuildingId || Number(b.room.building_id) === Number(requiredBuildingId)) ? 0 : 1;
                    if (bldgA !== bldgB) return bldgA - bldgB;
                    if (a.compat.isDomainMatch !== b.compat.isDomainMatch) return a.compat.isDomainMatch ? -1 : 1;
                    const affDiff = compareSameDayRoomAffinity(a.room, b.room);
                    if (affDiff !== 0) return affDiff;
                    const nonHomeA = !homeRoomIds.has(a.room.id) ? 0 : (isHomeRoomSafelyVacant(a.room.id, dayId, slotId) ? 1 : 2);
                    const nonHomeB = !homeRoomIds.has(b.room.id) ? 0 : (isHomeRoomSafelyVacant(b.room.id, dayId, slotId) ? 1 : 2);
                    if (nonHomeA !== nonHomeB) return nonHomeA - nonHomeB;
                    const rDiff = rankBuildingRoom(a.room) - rankBuildingRoom(b.room);
                    if (rDiff !== 0) return rDiff;
                    const sfDiff = compareSmartAndFloor(a.room, b.room);
                    if (sfDiff !== 0) return sfDiff;
                    if (subjectType === 'lab') {
                        const uDiff = getLabUsageCount(a.room.id) - getLabUsageCount(b.room.id);
                        if (uDiff !== 0) return uDiff;
                    }
                    return a.room.capacity - b.room.capacity;
                });
                return pass2[0].room.id;
            }

            // Pass 3 (Graceful Fallback within Building - capacity relaxed):
            // Find the LARGEST AVAILABLE compatible room inside the class's required building before ever considering another building
            const candidateRooms = [];
            for (const [roomId, room] of context.rooms.entries()) {
                if (!isRoomEligibleForType(room)) continue;
                const compat = evalLabCompat(room);
                if (!compat.isCompatible) continue;
                if (!matchesBuildingOrCrossDomainLab(room, compat)) continue;
                if (!(matchesDeptOrShared(room) || (!subjectHasCompatibleLabInBuilding && compat.isDomainMatch))) continue;
                if (strictLevel >= 1 && homeRoomIds.has(roomId) && !isHomeRoomSafelyVacant(roomId, dayId, slotId)) {
                    continue;
                }
                if (isFree(roomId)) {
                    candidateRooms.push({ room, compat });
                }
            }
            if (candidateRooms.length > 0) {
                candidateRooms.sort((a, b) => {
                    const bldgA = (!requiredBuildingId || Number(a.room.building_id) === Number(requiredBuildingId)) ? 0 : 1;
                    const bldgB = (!requiredBuildingId || Number(b.room.building_id) === Number(requiredBuildingId)) ? 0 : 1;
                    if (bldgA !== bldgB) return bldgA - bldgB;
                    if (a.compat.isDomainMatch !== b.compat.isDomainMatch) return a.compat.isDomainMatch ? -1 : 1;
                    const rDiff = rankBuildingRoom(a.room) - rankBuildingRoom(b.room);
                    if (rDiff !== 0) return rDiff;
                    const sfDiff = compareSmartAndFloor(a.room, b.room);
                    if (sfDiff !== 0) return sfDiff;
                    return b.room.capacity - a.room.capacity;
                });
                return candidateRooms[0].room.id;
            }

            // strictLevel >= 1 stops here so the scheduler scans ALL days/slots in the class's building before touching another building!
            if (strictLevel >= 1) return null;

            // Pass 4 (College-Wide Compatible Fallback - last resort only when no slot in the building exists across all working days):
            // Strictly reject incompatible lab types AND other departments' exclusive classrooms AND random campus rooms in another building when theory!
            const targetDeptForP4 = subjectType === 'lab' ? reqDeptId : section?.department_id;
            const anyCandidates = [];
            for (const [roomId, room] of context.rooms.entries()) {
                if (!isRoomEligibleForType(room)) continue;
                const compat = evalLabCompat(room);
                if (!compat.isCompatible) continue;
                if (!(matchesDeptOrShared(room) || (subjectType === 'lab' && compat.isDomainMatch))) continue;
                const inReqBldg = !requiredBuildingId || Number(room.building_id) === Number(requiredBuildingId);
                if (!inReqBldg && subjectType === 'theory') {
                    const rDepts = getRoomDepts(room);
                    // For cross-building theory fallback, only allow rooms explicitly shared with this dept (never random B-Block null-dept rooms!)
                    if (!targetDeptForP4 || !rDepts.includes(Number(targetDeptForP4))) continue;
                }
                if (isFree(roomId)) {
                    anyCandidates.push({ room, compat });
                }
            }
            if (anyCandidates.length > 0) {
                anyCandidates.sort((a, b) => {
                    const bldgA = (!requiredBuildingId || Number(a.room.building_id) === Number(requiredBuildingId)) ? 0 : 1;
                    const bldgB = (!requiredBuildingId || Number(b.room.building_id) === Number(requiredBuildingId)) ? 0 : 1;
                    if (bldgA !== bldgB) return bldgA - bldgB;
                    if (a.compat.isDomainMatch !== b.compat.isDomainMatch) return a.compat.isDomainMatch ? -1 : 1;
                    const rDiff = rankBuildingRoom(a.room) - rankBuildingRoom(b.room);
                    if (rDiff !== 0) return rDiff;
                    const hasCapA = (Number(a.room.capacity) || 0) > 0 ? 0 : 1;
                    const hasCapB = (Number(b.room.capacity) || 0) > 0 ? 0 : 1;
                    if (hasCapA !== hasCapB) return hasCapA - hasCapB;
                    return b.room.capacity - a.room.capacity;
                });
                return anyCandidates[0].room.id;
            }

            return null;
        };

        // Shared ordered room-candidate enumerator for post-processing passes (tries ALL free compatible rooms instead of stopping at findRoom's top 1)
        const listMoveCandidateRoomIds = (sec, subjectType, subjectId, teacherId, minCap, preferredRoomId = null, allowAltSameBldg = true) => {
            const ids = [];
            const pushUnique = (rid) => { if (rid && !ids.includes(rid)) ids.push(rid); };
            if (preferredRoomId) pushUnique(preferredRoomId);
            if (subjectType === 'theory' && sec?.home_room_id) pushUnique(sec.home_room_id);
            if (!allowAltSameBldg) return ids;

            const isFirstYear = isFirstYearSecObj(sec);
            const reqBldgId = preferredRoomId
                ? (context.rooms.get(preferredRoomId)?.building_id || sec?.building_id)
                : sec?.building_id;
            let reqDeptId = sec?.department_id;
            const allocRec = (context.allocationsByKey?.get(`${sec?.id}_${subjectId}`) || [])
                .find(a => (a.allocation_type || 'theory') === subjectType) || null;
            if (subjectType === 'lab' && allocRec?.conduct_in_teacher_dept && teacherId) {
                const tObj = context.teachers.get(Number(teacherId)) || context.teachers.get(teacherId);
                if (tObj?.department_id) reqDeptId = tObj.department_id;
            }
            const secDeptText = `${sec?.dept_name || ''} ${sec?.dept_short_code || ''}`;
            const homeCapForMove = (subjectType === 'theory' && sec?.home_room_id) ? (context.rooms.get(sec.home_room_id)?.capacity || 0) : 0;
            const effectiveMoveMinCap = homeCapForMove > 0 ? Math.min(homeCapForMove * 0.75, (minCap || 0) * 0.70) : (minCap || 0) * 0.70;
            const parseMoveFloorRank = (room) => {
                if (!room) return 9;
                const raw = String(room.floor || '').trim().toLowerCase();
                if (raw) {
                    if (raw === 'bf' || raw.includes('basement')) return -1;
                    if (raw === 'gf' || raw.includes('ground') || raw === 'g' || raw === '0') return 0;
                    if (raw === 'ff' || raw.includes('first') || raw === '1' || raw === '1st') return 1;
                    if (raw === 'sf' || raw.includes('second') || raw === '2' || raw === '2nd') return 2;
                    if (raw === 'tf' || raw.includes('third') || raw === '3' || raw === '3rd') return 3;
                    if (raw === '4f' || raw.includes('fourth') || raw === '4' || raw === '4th') return 4;
                    if (raw === '5f' || raw.includes('fifth') || raw === '5' || raw === '5th' || raw === 'top') return 5;
                    if (raw === '6f' || raw.includes('sixth') || raw === '6' || raw === '6th') return 6;
                }
                const ch = String(room.room_number || '').trim().toUpperCase().charAt(0);
                if (ch === 'A') return 0;
                if (ch === 'B') return 1;
                if (ch === 'C') return 2;
                if (ch === 'D') return 3;
                if (ch === 'E') return 4;
                if (ch === 'H') return 5;
                return 1;
            };
            const homeFloorForMove = (subjectType === 'theory' && sec?.home_room_id && context.rooms.get(sec.home_room_id))
                ? parseMoveFloorRank(context.rooms.get(sec.home_room_id))
                : null;
            const eligible = [];
            for (const [, room] of context.rooms.entries()) {
                if (room.room_type === 'office' || (Number(room.is_office) === 1 && subjectType !== 'lab')) continue;
                if (room.room_type !== subjectType && room.room_type !== 'both') continue;
                const sameBldgCheck = !reqBldgId || Number(room.building_id) === Number(reqBldgId);
                if (!sameBldgCheck && room.capacity < effectiveMoveMinCap) continue;
                if (sameBldgCheck && subjectType === 'lab' && room.capacity < effectiveMoveMinCap) continue;
                if (subjectType === 'lab') {
                    const rDeptText = `${room?.department_name || ''} ${room?.department_code || ''}`;
                    const compat = evaluateLabRoomCompatibility(room, allocRec || { subject_id: subjectId }, secDeptText, rDeptText);
                    if (!compat.isCompatible) continue;
                }
                const rDepts = Array.isArray(room.department_ids) && room.department_ids.length > 0
                    ? room.department_ids.map(Number)
                    : (room.department_id ? [Number(room.department_id)] : []);
                if (reqDeptId && rDepts.length > 0 && !rDepts.includes(Number(reqDeptId))) continue;

                const isSharedCrossDept = rDepts.length === 0 || (reqDeptId && rDepts.includes(Number(reqDeptId)) && rDepts.length > 1);
                if (subjectType === 'theory' && isFirstYear && isSharedCrossDept && room.id !== preferredRoomId && room.id !== sec?.home_room_id) {
                    continue; // Protect First-Year classes from being moved into cross-dept shared rooms (e.g. AG+CSE)
                }

                const sameBldg = !reqBldgId || Number(room.building_id) === Number(reqBldgId);
                // Allow same-building rooms, PLUS explicitly shared cross-dept rooms (where rDepts includes reqDeptId, e.g. AG+CSE) for non-First-Year Theory moves;
                // never spill into unrelated building generic rooms (rDepts empty, e.g. B8 in B Block)!
                if (!sameBldg) {
                    const isExplicitSharedForDept = Boolean(reqDeptId && rDepts.includes(Number(reqDeptId)));
                    if (subjectType !== 'theory' || isFirstYear || !isExplicitSharedForDept || homeRoomIds.has(room.id)) continue;
                }

                const bldgRank = sameBldg ? 0 : 1;
                const isExclusiveOwn = reqDeptId && rDepts.length === 1 && rDepts[0] === Number(reqDeptId);
                const ownRank = isExclusiveOwn ? 0 : (!homeRoomIds.has(room.id) && isSharedCrossDept ? 1 : 2);
                const capOkRank = room.capacity >= (minCap || 0) ? 0 : (room.capacity >= effectiveMoveMinCap ? 1 : 2);
                const floorDiff = homeFloorForMove !== null ? Math.abs(parseMoveFloorRank(room) - homeFloorForMove) : 0;
                const floorTier = homeFloorForMove !== null ? (floorDiff === 0 ? 0 : (floorDiff === 1 ? 1 : 2)) : 0;
                eligible.push({ id: room.id, bldgRank, capOkRank, floorTier, floorDiff, ownRank, cap: room.capacity || 0 });
            }
            eligible.sort((a, b) => a.bldgRank - b.bldgRank || a.capOkRank - b.capOkRank || a.floorTier - b.floorTier || a.ownRank - b.ownRank || a.floorDiff - b.floorDiff || a.cap - b.cap);
            eligible.forEach(x => pushUnique(x.id));
            return ids;
        };

        const isNptelCourse = (block) => {
            return block.allocations.some(a => {
                if (a.is_nptel === 1 || a.is_nptel === true || Number(a.is_nptel) === 1) return true;
                const name = String(a.subject_name || '').toLowerCase();
                const code = String(a.subject_code || '').toLowerCase();
                return /nptel|mooc|swayam/i.test(name) || /nptel|mooc|swayam/i.test(code);
            });
        };

        // 0 & 1. Theory scheduling helper (runs right AFTER scarce Labs claim standard windows)
        const scheduleAllTheory = () => {
            // 0. Schedule Parallel Theory Elective Bundles (2+ electives in the same elective_group share the SAME time slot with distinct rooms & teachers)
            const unplacedSingleTheoryFallback = [];
            for (const pBundle of parallelTheoryBundles) {
                const getTrackReq = (tr) => {
                    if (isNptelCourse(tr)) return 1;
                    return tr.allocations[0]?.weekly_lectures || 0;
                };
                const maxReq = Math.max(...pBundle.tracks.map(getTrackReq));

                for (let i = 0; i < maxReq; i++) {
                    const activeTracks = pBundle.tracks.filter((tr) => i < getTrackReq(tr));
                    if (activeTracks.length === 0) continue;

                    const jointAllocs = activeTracks.flatMap((t) => t.allocations);
                    const jointIsOnline = activeTracks.every((t) => t.allocations.some((a) => isOnlineAlloc(a)) || isNptelCourse(t));
                    let scheduled = false;

                    const validSlotsForBundle = [];
                    for (const day of validDays) {
                        const hasAnyToday = jointAllocs.some((alloc) =>
                            newEntries.some((e) => e.section_id === alloc.section_id && e.subject_id === alloc.subject_id && e.day_id === day.id)
                        );
                        if (hasAnyToday) continue;

                        const secId = jointAllocs[0].section_id;
                        const secDailySlots = new Set(
                            newEntries.filter((e) => e.section_id === secId && e.day_id === day.id && !e.isLibrary).map((e) => e.time_slot_id)
                        ).size;
                        const teacherIds = [...new Set(jointAllocs.map((a) => a.teacher_id))];
                        const teacherDailySlots = newEntries.filter((e) => teacherIds.includes(e.teacher_id) && e.day_id === day.id).length;

                        for (const slot of validSlots) {
                            let anyUnavailable = false;
                            let prefCount = 0;
                            let exactPrefCount = 0;
                            let anyLabReserved = false;

                            for (const alloc of jointAllocs) {
                                const tPrefs = context.teacherPreferences?.get(alloc.teacher_id) || [];
                                const ev = evaluateTeacherSlotPref(tPrefs, day.id, slot.id, alloc.subject_id, alloc.section_id, 'theory');
                                if (ev.isUnavailable) anyUnavailable = true;
                                if (ev.isPreferredExact) exactPrefCount++;
                                if (ev.isPreferredExact || ev.isPreferredGeneral) prefCount++;
                                if (ev.isWrongType) anyLabReserved = true;
                            }
                            if (anyUnavailable) continue;

                            const [startHour] = slot.start_time.split(':').map(Number);
                            validSlotsForBundle.push({
                                day,
                                slot,
                                exactPrefCount,
                                prefCount,
                                anyLabReserved,
                                secDailySlots,
                                teacherDailySlots,
                                startHour
                            });
                        }
                    }

                    validSlotsForBundle.sort((a, b) => {
                        const score = (item) => {
                            let s = 0;
                            const hasPref = item.exactPrefCount > 0 || item.prefCount > 0;
                            s += item.exactPrefCount * (jointIsOnline ? 65000 : 35000);
                            s += item.prefCount * (jointIsOnline ? 40000 : 20000);
                            if (item.anyLabReserved) s -= 15000;
                            if (jointIsOnline && !hasPref) {
                                if (isOnlineSlot(item.slot)) s += 50000; else s -= 30000;
                            }
                            const secId = jointAllocs[0].section_id;
                            s += getContinuityScore(secId, item.day.id, item.slot.slot_order);
                            const secTotalDaily = new Set(
                                newEntries.filter((e) => e.section_id === secId && e.day_id === item.day.id && !e.isLibrary).map((e) => e.time_slot_id)
                            ).size;
                            if (secTotalDaily >= 6) s -= 100000;
                            if (item.secDailySlots === 0) s += 10000;
                            else if (item.secDailySlots === 1) s += 14000;
                            else s += 5000;
                            s += getDayBalanceScore(item.teacherDailySlots) * 0.5;
                            return s;
                        };
                        return score(b) - score(a);
                    });

                    for (const strictPass of [2, 1, 0]) {
                        if (scheduled) break;
                        for (const { day, slot } of validSlotsForBundle) {
                            if (scheduled) break;

                            let allTracksValid = true;
                            let totalPushed = 0;
                            const usedRoomsInSlot = new Set();

                            for (const tr of activeTracks) {
                                const trIsOnline = tr.allocations.some((a) => isOnlineAlloc(a)) || isNptelCourse(tr);
                                const reqCapShared = tr.allocations.reduce((sum, a) => sum + getEffectiveSectionStrength(a), 0);

                                let sharedRoomId = null;
                                if (tr.isShared && !trIsOnline) {
                                    sharedRoomId = findRoom(tr.allocations, 'theory', day.id, slot.id, reqCapShared, trIsOnline, null, strictPass, usedRoomsInSlot);
                                    if (!sharedRoomId) { allTracksValid = false; break; }
                                    usedRoomsInSlot.add(sharedRoomId);
                                }

                                for (const alloc of tr.allocations) {
                                    const reqCapSplit = getEffectiveSectionStrength(alloc);
                                    let roomId = sharedRoomId;
                                    if (!tr.isShared && !trIsOnline) {
                                        roomId = findRoom(alloc, 'theory', day.id, slot.id, reqCapSplit, trIsOnline, null, strictPass, usedRoomsInSlot);
                                        if (!roomId) { allTracksValid = false; break; }
                                        usedRoomsInSlot.add(roomId);
                                    }

                                    const prop = {
                                        session_id: alloc.session_id,
                                        section_id: alloc.section_id,
                                        subject_id: alloc.subject_id,
                                        teacher_id: alloc.teacher_id,
                                        room_id: trIsOnline ? null : roomId,
                                        day_id: day.id,
                                        time_slot_id: slot.id,
                                        status: 'active',
                                        isShared: tr.isShared,
                                        isParallelElective: activeTracks.length > 1,
                                        is_online: trIsOnline ? 1 : 0
                                    };

                                    const val = this.conflictEngine.validateAssignment(prop);
                                    if (val.valid) {
                                        newEntries.push(prop);
                                        totalPushed++;
                                    } else {
                                        allTracksValid = false;
                                        break;
                                    }
                                }
                                if (!allTracksValid) break;
                            }

                            if (allTracksValid) {
                                scheduled = true;
                            } else {
                                for (let p = 0; p < totalPushed; p++) newEntries.pop();
                            }
                        }
                    }

                    // Fallback: if teachers had zero joint free slots across the whole week, try placing remaining tracks individually
                    if (!scheduled) {
                        activeTracks.forEach((tr) => unplacedSingleTheoryFallback.push({ block: tr, lectures: 1 }));
                    }
                }
            }

        // 1. Allocate Regular Theory Lectures (First Priority - ensure daily theory placement)
        const theoryQueue = [
            ...regularTheoryBlocks.map((block) => ({ block, overrideReq: null })),
            ...unplacedSingleTheoryFallback.map(({ block, lectures }) => ({ block, overrideReq: lectures }))
        ];
        const unplacedTheoryItems = [];
        for (const { block, overrideReq } of theoryQueue) {
            let requiredLectures = overrideReq !== null ? overrideReq : (block.explicitLectureCount ?? (block.allocations[0].weekly_lectures || 0));
            const isNptel = isNptelCourse(block);
            if (isNptel && overrideReq === null) {
                requiredLectures = 1; // All NPTEL/MOOC/SWAYAM subjects (including M.Tech online courses and research MOOCs) get exactly 1 single slot per week
            }
            let isSectionOnline = block.allocations.some(a => isOnlineSection(a.section_id));
            let isOnline = block.allocations.some(a => isOnlineAlloc(a));
            const allocCombinedCount = Math.max(0, ...block.allocations.map(a => Number(a.combined_theory_slots || 0)));
            const combinedDayTarget = (!isNptel && allocCombinedCount >= 2)
                ? Math.min(requiredLectures, allocCombinedCount)
                : 0;

                for (let i = 0; i < requiredLectures; i++) {
                    let scheduled = false;
                    const validSlotsForBlock = [];
                    const allowRepeatDay = requiredLectures > validDays.length;
                    const secId0 = block.allocations[0].section_id;

                    // Track how many times any day ALREADY has a repeat theory lecture for this block (allow at most 1 day for 7-credit courses)
                    const alreadyRepeatedAnyDay = validDays.some(d =>
                        newEntries.filter(e => e.section_id === secId0 && e.day_id === d.id && e.subject_id === block.allocations[0].subject_id && !e.lab_group_id).length >= 2
                    );

                    const isHighStrengthClass = block.allocations.some(a => {
                        const s = context.sections.get(a.section_id);
                        return (s?.student_strength || 0) >= 40;
                    });

                    for (const day of validDays) {
                        const sameSubjEntriesToday = newEntries.filter(e =>
                            e.section_id === block.allocations[0].section_id &&
                            e.subject_id === block.allocations[0].subject_id &&
                            e.day_id === day.id &&
                            !e.lab_group_id
                        );
                        const sameSubjTheoryCount = block.allocations.reduce((maxCnt, alloc) => {
                            const cnt = newEntries.filter(e => e.section_id === alloc.section_id && e.subject_id === alloc.subject_id && e.day_id === day.id && !e.lab_group_id).length;
                            return Math.max(maxCnt, cnt);
                        }, 0);
                        const dayBlockInfo = getBlockTheoryAllowanceForDay(block.allocations, day.id);
                        const maxSameDayAllowed = dayBlockInfo.isBlockActive
                            ? Math.min(requiredLectures, dayBlockInfo.count)
                            : (combinedDayTarget >= 2 ? combinedDayTarget : ((allowRepeatDay && !alreadyRepeatedAnyDay) ? 2 : 1));
                        if (sameSubjTheoryCount >= maxSameDayAllowed) continue;

                        const sameSubjOrdersOnDay = sameSubjEntriesToday
                            .map(e => context.timeSlots.find(ts => ts.id === e.time_slot_id)?.slot_order)
                            .filter(Boolean);
                        const freeBlockSlotsCount = dayBlockInfo.isBlockActive
                            ? Array.from(dayBlockInfo.slotIds).filter(sid =>
                                !block.allocations.some(a =>
                                    newEntries.some(e =>
                                        e.day_id === day.id &&
                                        e.time_slot_id === sid &&
                                        (e.section_id === a.section_id || (a.teacher_id && e.teacher_id === a.teacher_id))
                                    )
                                )
                            ).length
                            : 0;

                        // Precompute free contiguous non-break run lengths for Any-Day Combined blocks
                        let getAnyDayContiguousRun = null;
                        if (combinedDayTarget >= 2 && !dayBlockInfo.isBlockActive) {
                            const freeOrderSet = new Set();
                            for (const ts of validSlots) {
                                const busy = block.allocations.some(a => {
                                    const secBusy = newEntries.some(e => e.section_id === a.section_id && e.day_id === day.id && e.time_slot_id === ts.id);
                                    if (secBusy) return true;
                                    const tBusy = a.teacher_id && !isOnlineAlloc(a) && newEntries.some(e => e.teacher_id === a.teacher_id && e.day_id === day.id && e.time_slot_id === ts.id);
                                    if (tBusy) return true;
                                    const tPrefs = context.teacherPreferences?.get(a.teacher_id) || [];
                                    const ev = evaluateTeacherSlotPref(tPrefs, day.id, ts.id, a.subject_id, a.section_id, 'theory');
                                    return ev.isUnavailable;
                                });
                                if (!busy) freeOrderSet.add(Number(ts.slot_order));
                            }
                            getAnyDayContiguousRun = (ord) => {
                                if (!freeOrderSet.has(ord)) return 0;
                                let run = 1;
                                let l = ord - 1;
                                while (freeOrderSet.has(l) && !isBreakOrder(l)) { run++; l--; }
                                let r = ord + 1;
                                while (freeOrderSet.has(r) && !isBreakOrder(r)) { run++; r++; }
                                return run;
                            };
                        }

                        const secDailySlots = newEntries.filter(
                            e => e.section_id === block.allocations[0].section_id && e.day_id === day.id && !e.lab_group_id && !e.isLibrary && !e.isRemedial && !e.isSelfLearning
                        ).length;
                        const secHasLabToday = newEntries.some(
                            e => e.section_id === block.allocations[0].section_id && e.day_id === day.id && Boolean(e.lab_group_id)
                        );

                        const sysDummySet = new Set(
                            [
                                ...(Array.isArray(context.dummyTeacherIds) ? context.dummyTeacherIds : []),
                                context.dummyTeacherId,
                                context.onlineTeacherId
                            ].filter(Boolean).map(Number)
                        );
                        const realTeacherIds = [...new Set(block.allocations.map(a => a.teacher_id))].filter(
                            tid => tid && !sysDummySet.has(Number(tid))
                        );
                        const teacherDailySlots = realTeacherIds.length > 0
                            ? newEntries.filter(e => realTeacherIds.includes(e.teacher_id) && e.day_id === day.id).length
                            : 0;

                        for (const slot of validSlots) {
                            let blockUnavailable = false;
                            let blockPreferredExact = false;
                            let blockPreferred = false;
                            let blockLabReserved = false;
                            let blockReservedForOther = false;
                            for (const alloc of block.allocations) {
                                const teacherPrefs = context.teacherPreferences?.get(alloc.teacher_id) || [];
                                const ev = evaluateTeacherSlotPref(teacherPrefs, day.id, slot.id, alloc.subject_id, alloc.section_id, 'theory');
                                if (ev.isUnavailable) blockUnavailable = true;
                                if (ev.isPreferredExact) blockPreferredExact = true;
                                if (ev.isPreferredExact || ev.isPreferredGeneral) blockPreferred = true;
                                if (ev.isReservedForOther) blockReservedForOther = true;
                                if (ev.isWrongType) blockLabReserved = true;
                            }

                            if (blockUnavailable) continue;
                            const isSameDayBlockSlot = dayBlockInfo.isBlockActive && dayBlockInfo.slotIds.has(Number(slot.id));
                            if (sameSubjTheoryCount >= 1 && dayBlockInfo.isBlockActive && !isSameDayBlockSlot) {
                                continue; // Keep remaining same-day lectures strictly inside the marked Same-Day Theory Block slots
                            }
                            const isAnyDayCombined = !dayBlockInfo.isBlockActive && combinedDayTarget >= 2;
                            const isAdjacentSameSubjOrder = sameSubjTheoryCount >= 1 && sameSubjOrdersOnDay.some(o => Math.abs(o - slot.slot_order) === 1);
                            if (isAnyDayCombined && sameSubjTheoryCount >= 1 && !isAdjacentSameSubjOrder) {
                                continue; // Any-Day Combined lectures on the same day must sit in consecutive adjacent slots
                            }
                            const anyDayFreeRun = getAnyDayContiguousRun ? getAnyDayContiguousRun(Number(slot.slot_order)) : 0;
                            const adjacentSameSubject = isSameDayBlockSlot && isAdjacentSameSubjOrder;
                            const [startHour] = slot.start_time.split(':').map(Number);
                            const reservedByOtherClassAlloc = !blockPreferred && isReservedByAnotherAllocInSection(block.allocations, day.id, slot.id);
                            validSlotsForBlock.push({
                                day,
                                slot,
                                isPreferredExact: blockPreferredExact,
                                isPreferred: blockPreferred,
                                isSameDayBlockSlot,
                                isAnyDayCombined,
                                combinedDayTarget,
                                anyDayFreeRun,
                                sameSubjTheoryCount,
                                adjacentSameSubject,
                                freeBlockSlotsCount,
                                dayBlockTargetCount: dayBlockInfo.isBlockActive
                                    ? Math.min(requiredLectures, dayBlockInfo.count)
                                    : (combinedDayTarget >= 2 ? combinedDayTarget : 0),
                                isReservedForOther: blockReservedForOther,
                                reservedByOtherClassAlloc,
                                isLabReserved: blockLabReserved,
                                secDailySlots,
                                secHasLabToday,
                                teacherDailySlots,
                                startHour
                            });
                        }
                    }

                    validSlotsForBlock.sort((a, b) => {
                        const score = (item) => {
                            let s = 0;
                            if (item.isSameDayBlockSlot) {
                                s += 65000;
                                if (item.sameSubjTheoryCount >= 1) {
                                    s += 180000; // Keep remaining credits on the SAME day inside the marked block
                                    if (item.adjacentSameSubject) s += 55000; // Keep them strictly consecutive with no internal gap
                                } else if (item.freeBlockSlotsCount >= item.dayBlockTargetCount) {
                                    s += 35000; // Prefer day where the entire block fits contiguously
                                }
                            } else if (item.isAnyDayCombined) {
                                if (item.sameSubjTheoryCount >= 1) {
                                    s += 240000; // Complete the consecutive same-day block immediately before opening another day
                                } else if (item.anyDayFreeRun >= item.combinedDayTarget) {
                                    s += 95000; // Pick a day+slot where all 2 or 3 consecutive slots fit cleanly without crossing break
                                } else {
                                    s -= 500000; // Avoid isolated single holes when a contiguous 2/3-slot window is needed
                                }
                                if (item.isPreferredExact) s += 35000;
                                else if (item.isPreferred) s += 25000;
                            } else if (item.isPreferredExact) s += 65000;
                            else if (item.isPreferred) s += 45000;
                            if (item.isReservedForOther && !item.isPreferred) s -= 30000; // Leave slot free for the subject that claimed it
                            if (item.reservedByOtherClassAlloc && !item.isPreferred) s -= 35000; // Do not steal a slot explicitly reserved by another subject/teacher of this section
                            if (item.isLabReserved && !item.isPreferred) s -= 25000; // Keep Lab-preferred windows (incl. 1-slot lab) free for Labs

                            // Full-Online sections & NPTEL/MOOC & Online virtual teacher → strongly prefer post-lunch (>=14:00) ONLY when NO explicit preference is set.
                            // When a faculty or Online placeholder sets a preferred slot (e.g. 09:30), honor that timing!
                            if (isSectionOnline || isNptel || isOnline) {
                                if (item.isPreferred || item.isSameDayBlockSlot) {
                                    s += 120000;
                                } else if (isSectionOnline || isNptel) {
                                    if (isOnlineSlot(item.slot)) s += 50000; else s -= 30000;
                                }
                            }

                            const cont = getContinuityScore(block.allocations[0].section_id, item.day.id, item.slot.slot_order);

                            // Prefer slots where the section's own Smart-Allocated Home Room (or Merged Subject Room) is free & honors Shared Room Priority
                            let hasOwnRoomPrefMatch = false;
                            if (!isOnline && !isSectionOnline && !isNptel) {
                                if (block.mergedSubjectGroupId) {
                                    const hasPartnerHere = context.timetable.some(e => {
                                        if (e.day_id !== item.day.id || e.time_slot_id !== item.slot.id) return false;
                                        const eGrp = context.allocMergeGroupMap?.get(`${e.section_id}_${e.subject_id}_theory`);
                                        return eGrp && Number(eGrp.id) === Number(block.mergedSubjectGroupId);
                                    });
                                    if (hasPartnerHere) s += 500000;
                                }
                                const secForRoomPref = context.sections.get(block.allocations[0].section_id);
                                const ownHomeId = block.mergedSubjectRoomId || secForRoomPref?.home_room_id || block.allocations.find(a => a.room_id)?.room_id;
                                if (ownHomeId) {
                                    const rp = getSharedRoomDeptSlotPref(ownHomeId, secForRoomPref?.department_id, item.day.id, item.slot.id);
                                    if (rp.isBlocked && !block.mergedSubjectRoomId) s -= 120000;
                                    else if (rp.isPreferredOwn) {
                                        s += 95000;
                                        hasOwnRoomPrefMatch = true;
                                        if (item.isPreferred) s += 60000; // Teacher + Room Priority aligned -> top lock!
                                    }
                                    else if (rp.isReservedOther && !block.mergedSubjectRoomId) s -= 32000;

                                    if (!checkOccupied(ownHomeId, item.day.id, item.slot.id, block.mergedSubjectGroupId || null)) {
                                        s += block.mergedSubjectRoomId ? 48000 : 26000;
                                    } else {
                                        s -= block.mergedSubjectRoomId ? 48000 : 26000;
                                    }
                                }
                            }
                            s += (item.isPreferred || hasOwnRoomPrefMatch) ? Math.max(0, cont) : cont;

                            // Cross-building boundary rule:
                            // If this class/day has an other-building room (e.g. Chemistry Lab in B Block for an E Block dept)
                            // and slot is not explicitly pinned by teacher preference, keep cross-building rooms at First or Last slot!
                            const secIdForCross = block.allocations[0].section_id;
                            if (!item.isPreferred) {
                                const dayCrossOrders = newEntries
                                    .filter(e => e.section_id === secIdForCross && e.day_id === item.day.id && !e.isLibrary && !e.isRemedial && !e.isSelfLearning && isCrossBuildingEntry(e))
                                    .map(e => context.timeSlots.find(ts => ts.id === e.time_slot_id)?.slot_order)
                                    .filter(Boolean);
                                if (dayCrossOrders.length > 0) {
                                    const minCross = Math.min(...dayCrossOrders);
                                    const maxCross = Math.max(...dayCrossOrders);
                                    if (minCross <= 2 && item.slot.slot_order < minCross) s -= 85000;
                                    if (maxCross >= 6 && item.slot.slot_order > maxCross) s -= 85000;
                                }
                                if (isCrossBuildingAllocBlock(block.allocations, false)) {
                                    const regOrders = newEntries
                                        .filter(e => e.section_id === secIdForCross && e.day_id === item.day.id && !e.isLibrary && !e.isRemedial && !e.isSelfLearning)
                                        .map(e => context.timeSlots.find(ts => ts.id === e.time_slot_id)?.slot_order)
                                        .filter(Boolean);
                                    if (regOrders.length === 0) {
                                        if (item.slot.slot_order === 1 || item.slot.slot_order >= 6) s += 12000;
                                    } else {
                                        const minReg = Math.min(...regOrders);
                                        const maxReg = Math.max(...regOrders);
                                        if (item.slot.slot_order < minReg || item.slot.slot_order > maxReg) s += 35000;
                                        else s -= 70000;
                                    }
                                }
                            }

                            // Prevent theory from stealing primary lab windows if labs remain unscheduled
                            const sectionHasLabs = labBlocks.some(lb => lb.allocations.some(a => a.section_id === block.allocations[0].section_id));
                            if (sectionHasLabs && preferredLabStartsSet.has(item.slot.slot_order)) {
                                s -= 5000; // Mild penalty: keep these slots open for potential labs!
                            }

                            // --- Credit-budget day distribution & Min/Max Classes ---
                            const secId = block.allocations[0].section_id;
                            const dailyCap = sectionDailyBudgetMap.get(secId) || 5;
                            const secTotalDailySlots = newEntries.filter(e => e.section_id === secId && e.day_id === item.day.id).length;

                            // Merged Group Unshared Theory Pairing & Anti-Gap Heuristic:
                            // When scheduling an unshared subject (!block.isShared) for one half of a merged group:
                            // 1) Strongly reward pairing at the EXACT (day, slot) where a partner section already has an unshared class (separate room).
                            // 2) Penalize sitting alone inside an existing gap between two classes of the partner section (avoiding ---- idle traps).
                            const secObjForMergePair = context.sections.get(secId);
                            if (!block.isShared && secObjForMergePair?.merge_group_id) {
                                const partnerSecs = Array.from(context.sections.values()).filter(
                                    ps => ps.merge_group_id === secObjForMergePair.merge_group_id && ps.id !== secId
                                );
                                let hasPartnerUnsharedSameSlot = false;
                                let createsPartnerInteriorGap = false;
                                for (const ps of partnerSecs) {
                                    const psAtSlot = newEntries.some(e => e.section_id === ps.id && e.day_id === item.day.id && e.time_slot_id === item.slot.id);
                                    if (psAtSlot) {
                                        const psHasUnshared = newEntries.some(e =>
                                            e.section_id === ps.id && e.day_id === item.day.id && e.time_slot_id === item.slot.id &&
                                            !e.isShared && !e.isLibrary && !e.isRemedial && !e.isSelfLearning
                                        );
                                        if (psHasUnshared) hasPartnerUnsharedSameSlot = true;
                                    } else {
                                        const psOrders = newEntries
                                            .filter(e => e.section_id === ps.id && e.day_id === item.day.id && !e.isLibrary && !e.isRemedial && !e.isSelfLearning)
                                            .map(e => context.timeSlots.find(ts => ts.id === e.time_slot_id)?.slot_order)
                                            .filter(Boolean);
                                        if (psOrders.length >= 2 && item.slot.slot_order > Math.min(...psOrders) && item.slot.slot_order < Math.max(...psOrders)) {
                                            createsPartnerInteriorGap = true;
                                        }
                                    }
                                }
                                if (hasPartnerUnsharedSameSlot) s += 165000;
                                else if (createsPartnerInteriorGap) s -= 85000;
                            }

                            // Rare 2-Lab-Day Theory Cap: if this section (or merged group) has 2+ distinct Lab windows
                            // on this day (~4 lab slots), allow at most 1-2 Theory classes and strongly push extra Theory to other days.
                            const secObjForCap = context.sections.get(secId);
                            const grpSecIdsForCap = secObjForCap?.merge_group_id
                                ? Array.from(context.sections.values()).filter(s => s.merge_group_id === secObjForCap.merge_group_id).map(s => s.id)
                                : [secId];
                            const secDistinctLabsOnDay = new Set(
                                newEntries.filter(e => e.section_id === secId && e.day_id === item.day.id && e.lab_group_id).map(e => e.lab_group_id)
                            ).size;
                            const grpLabWindowsOnDay = new Set(
                                newEntries
                                    .filter(e => grpSecIdsForCap.includes(e.section_id) && e.day_id === item.day.id && e.lab_group_id)
                                    .map(e => Math.floor(((context.timeSlots.find(ts => ts.id === e.time_slot_id)?.slot_order || 1) - 1) / 2))
                            ).size;
                            const hasTwoLabsOnDay = secDistinctLabsOnDay >= 2 || grpLabWindowsOnDay >= 2;
                            if (hasTwoLabsOnDay) {
                                if (item.secDailySlots >= 2) s -= 480000;
                                else if (item.secDailySlots === 1) s -= 35000;
                            }

                            if (secTotalDailySlots >= 7) {
                                s -= 250000; // Avoid 8/8 full-day burnout
                            } else if (secTotalDailySlots >= 6) {
                                s -= 150000; // HARD MAX: Never exceed 6 regular classes per day (avoid 8/8 burnout)
                            } else if (secTotalDailySlots >= 5) {
                                s -= 35000; // Soft cap at 5 regular classes to leave room for 1 Lab or breathing room
                            }

                            const prefDaysSet = preferredActiveDayIdsMap.get(secId);
                            if (prefDaysSet) {
                                if (prefDaysSet.has(item.day.id)) s += 6000;
                                else s -= 6000;
                            }

                            if (hasTwoLabsOnDay) {
                                if (item.secDailySlots === 0) s += 2000;
                            } else if (item.secHasLabToday) {
                                if (item.secDailySlots === 0) s += 42000;
                                else if (item.secDailySlots === 1) s += 38000;
                                else if (item.secDailySlots >= dailyCap) s -= 12000 * (item.secDailySlots - dailyCap + 1);
                                else s += 5000;
                            } else if (item.secDailySlots >= dailyCap) {
                                s -= 12000 * (item.secDailySlots - dailyCap + 1); // Progressive penalty to avoid 5-6 theory days starving light days
                            } else if (item.secDailySlots === 0) {
                                const activeDaysUsed = validDays.filter(d => newEntries.some(e => e.section_id === secId && e.day_id === d.id && !e.isLibrary)).length;
                                const maxActiveDays = targetActiveDaysMap.get(secId) || 6;

                                if (activeDaysUsed >= maxActiveDays) {
                                    s -= 90000; // Do not open a new day! Forces clustering to hit min 3 theory or 2 theory + 1 lab.
                                } else {
                                    s += 10000; // Bonus for utilizing allowed active days
                                }
                            } else if (item.secDailySlots === 1) {
                                s += 18000; // High priority: never leave an isolated 1-theory day
                            } else if (item.secDailySlots === 2) {
                                // Encourage reaching 3 theory classes (or 2 theory + 1 lab) cleanly
                                const totalLabsForSec = sectionLabSessionsMap.get(secId) || 0;
                                const targetDays = targetActiveDaysMap.get(secId) || validDays.length;
                                s += (totalLabsForSec < targetDays) ? 11000 : 6000;
                            } else {
                                s += 4000; // Day is already active and under budget
                            }

                            s += getDayBalanceScore(item.teacherDailySlots) * 0.5;

                            // Timing preference: enforce Morning Shift distribution for offline classes:
                            // ~75-80% P1 (09:30, highest for First-Year), ~8-10% P2 (10:20), ~4-5% P3 (11:10), rare P4 (12:00),
                            // avoid ending Theory at last slot (P9 ~16:40) & never start a day at P7+ (>= 14:10).
                            const isMorning = firstBreakOrder > 0 ? item.slot.slot_order < firstBreakOrder : item.startHour < 13;
                            const isFirstYrBlock = block.allocations.some(a => isFirstYearSection(a.section_id));
                            if (!isOnline && !isSectionOnline && !isNptel && !item.isSameDayBlockSlot) {
                                if (item.slot.slot_order === 1) s += isFirstYrBlock ? 42000 : 32000;
                                else if (item.slot.slot_order === 2) s += 13000;
                                else if (item.slot.slot_order === 3) s += 2000;
                                else if (item.slot.slot_order === 4) s -= 6000;
                                else if (item.secDailySlots === 0 && !item.secHasLabToday) {
                                    // Starting an empty offline day post-lunch is strictly penalized (P7+ 14:10 far worse than P6 13:20)
                                    s -= (firstBreakOrder > 0 && item.slot.slot_order > firstBreakOrder + 1) ? 140000 : 65000;
                                } else if (item.slot.slot_order >= maxNonBreakSlotOrder) {
                                    s -= 55000; // Keep last slot (P9 / ~4:30 PM) clear of Theory lectures
                                } else if (item.slot.slot_order >= maxNonBreakSlotOrder - 1) {
                                    s -= 22000; // Prefer finishing Theory by ~15:00 (P7)
                                } else {
                                    s -= 8000;
                                }
                                if (isHighStrengthClass && isMorning) s += 2000;
                            }

                            return s;
                        };
                        return score(b) - score(a);
                    });


                    for (const strictPass of [2, 1, 0]) {
                        if (scheduled) break;
                        for (const { day, slot, isSameDayBlockSlot, dayBlockTargetCount } of validSlotsForBlock) {
                            if (scheduled) break;

                            let blockValid = true;
                            let pushedCount = 0;

                            const reqCapacityShared = block.allocations.reduce((sum, a) => {
                                const s = context.sections.get(a.section_id);
                                return sum + (s ? s.student_strength : 0);
                            }, 0);

                            let sharedRoomId = null;
                            if (block.isShared) {
                                if (!isOnline) sharedRoomId = findRoom(block.allocations, 'theory', day.id, slot.id, reqCapacityShared, isOnline, null, strictPass);
                                if (!sharedRoomId && !isOnline) blockValid = false;
                            }

                            if (blockValid) {
                                for (const alloc of block.allocations) {
                                    const sec = context.sections.get(alloc.section_id);
                                    const reqCapSplit = sec ? sec.student_strength : 0;

                                    let roomId = sharedRoomId;
                                    if (!block.isShared) {
                                        if (!isOnline) roomId = findRoom(alloc, 'theory', day.id, slot.id, reqCapSplit, isOnline, null, strictPass);
                                    }

                                    if (!roomId && !isOnline) { blockValid = false; break; }

                                    const prop = {
                                        session_id: alloc.session_id, section_id: alloc.section_id, subject_id: alloc.subject_id,
                                        teacher_id: alloc.teacher_id, room_id: isOnline ? null : roomId, day_id: day.id, time_slot_id: slot.id, status: 'active',
                                        isShared: block.isShared,
                                        mergedSubjectGroupId: block.mergedSubjectGroupId || undefined,
                                        is_online: isOnline ? 1 : 0,
                                        allowSecondTheorySameDay: Boolean(allowRepeatDay && !alreadyRepeatedAnyDay),
                                        allowSameDayTheoryBlock: dayBlockTargetCount > 0 && Boolean(isSameDayBlockSlot),
                                        combined_theory_slots: allocCombinedCount || undefined,
                                        maxSameDayTheoryCount: dayBlockTargetCount || undefined
                                    };

                                    const val = this.conflictEngine.validateAssignment(prop);
                                    if (val.valid) {
                                        newEntries.push(prop);
                                        pushedCount++;
                                    } else {
                                        blockValid = false;
                                        break;
                                    }
                                }
                            }

                            if (blockValid) {
                                scheduled = true;
                            } else {
                                // Rollback
                                for (let p = 0; p < pushedCount; p++) {
                                    newEntries.pop();
                                }
                            }
                        }
                    }

                    if (!scheduled) {
                        unplacedTheoryItems.push({ block, isSectionOnline, isOnline, isNptel });
                    }
                }
            }

            // Last-Resort Missing Theory Rescue:
            // 1) First try ANY conflict-free day with 0 classes of that subject (including moving an unpinned blocking class)
            // 2) ONLY if impossible on any other day, allow a 2nd lecture on a day that already has 1 (consecutive first, else any free time)
            if (unplacedTheoryItems.length > 0) {
                const tryPlaceOnDaySlot = (item, day, slot, allowSameDayRepeat, strictPass) => {
                    const { block, isOnline } = item;
                    let blockValid = true;
                    let pushedCount = 0;

                    const reqCapacityShared = block.allocations.reduce((sum, a) => {
                        const s = context.sections.get(a.section_id);
                        return sum + (s ? s.student_strength : 0);
                    }, 0);

                    let sharedRoomId = null;
                    if (block.isShared && !isOnline) {
                        sharedRoomId = findRoom(block.allocations, 'theory', day.id, slot.id, reqCapacityShared, isOnline, null, strictPass);
                        if (!sharedRoomId) blockValid = false;
                    }

                    if (blockValid) {
                        for (const alloc of block.allocations) {
                            const sec = context.sections.get(alloc.section_id);
                            const reqCapSplit = sec ? sec.student_strength : 0;
                            let roomId = sharedRoomId;
                            if (!block.isShared && !isOnline) {
                                roomId = findRoom(alloc, 'theory', day.id, slot.id, reqCapSplit, isOnline, null, strictPass);
                            }
                            if (!roomId && !isOnline) { blockValid = false; break; }

                            const existingOnDayCount = newEntries.filter(
                                e => e.section_id === alloc.section_id && e.subject_id === alloc.subject_id && e.day_id === day.id && !e.lab_group_id
                            ).length;

                            const prop = {
                                session_id: alloc.session_id,
                                section_id: alloc.section_id,
                                subject_id: alloc.subject_id,
                                teacher_id: alloc.teacher_id,
                                room_id: isOnline ? null : roomId,
                                day_id: day.id,
                                time_slot_id: slot.id,
                                status: 'active',
                                isShared: block.isShared,
                                is_online: isOnline ? 1 : 0,
                                allowSecondTheorySameDay: allowSameDayRepeat,
                                allowNonAdjacentSameDay: allowSameDayRepeat,
                                maxSameDayTheoryCount: allowSameDayRepeat ? (existingOnDayCount + 1) : undefined,
                                isLastResortSameDay: allowSameDayRepeat
                            };

                            const val = this.conflictEngine.validateAssignment(prop);
                            if (val.valid) {
                                newEntries.push(prop);
                                pushedCount++;
                            } else {
                                blockValid = false;
                                break;
                            }
                        }
                    }

                    if (blockValid) return true;
                    for (let p = 0; p < pushedCount; p++) newEntries.pop();
                    return false;
                };

                const tryRelocateBlockingAndPlace = (item, day, slot, allowSameDayRepeat) => {
                    const { block, isSectionOnline } = item;
                    if (block.allocations.length !== 1) return false;
                    const alloc = block.allocations[0];
                    const hasExplicitOnlinePref = isSlotPreferredForType(alloc.teacher_id, day.id, slot.id, false, alloc.subject_id, alloc.section_id);
                    if (isSectionOnline && !hasExplicitOnlinePref && !isOnlineSlot(slot)) return false;

                    // Ensure this teacher is actually free (not double-booked & not Unavailable) at (day, slot)
                    const tPrefs = context.teacherPreferences?.get(alloc.teacher_id) || [];
                    const evT = evaluateTeacherSlotPref(tPrefs, day.id, slot.id, alloc.subject_id, alloc.section_id, 'theory');
                    if (evT.isUnavailable) return false;
                    if (!isOnlineAlloc(alloc) && newEntries.some(e => e.teacher_id === alloc.teacher_id && e.day_id === day.id && e.time_slot_id === slot.id)) {
                        return false;
                    }

                    const blocking = newEntries.find(e =>
                        e.section_id === alloc.section_id &&
                        e.day_id === day.id &&
                        e.time_slot_id === slot.id &&
                        !e.lab_group_id &&
                        !e.isShared &&
                        !e.isParallelElective &&
                        !e.isLibrary &&
                        !e.isRemedial &&
                        !e.isSelfLearning &&
                        !isEntryPinnedByPreference(e)
                    );
                    if (!blocking) return false;

                    const bIdx = newEntries.indexOf(blocking);
                    const origD = blocking.day_id;
                    const origS = blocking.time_slot_id;
                    const origR = blocking.room_id;

                    newEntries.splice(bIdx, 1);
                    this.conflictEngine.updateContext(newEntries);

                    let movedBlocker = false;
                    const blockerSec = context.sections.get(blocking.section_id);
                    const destDays = [...validDays].sort((a, b) => (a.id === day.id ? -1 : b.id === day.id ? 1 : 0));

                    for (const d2 of destDays) {
                        if (movedBlocker) break;
                        if (d2.id !== day.id && newEntries.some(e => e.section_id === blocking.section_id && e.subject_id === blocking.subject_id && e.day_id === d2.id && !e.lab_group_id)) {
                            continue; // Never create a same-day repeat for blocking subject while moving it
                        }
                        for (const s2 of validSlots) {
                            if (d2.id === day.id && s2.id === slot.id) continue;
                            if (isOnlineSection(blocking.section_id) && !isOnlineSlot(s2)) continue;
                            const bRoom = blocking.is_online === 1
                                ? null
                                : findRoom(
                                    { section_id: blocking.section_id, subject_id: blocking.subject_id, teacher_id: blocking.teacher_id },
                                    'theory', d2.id, s2.id, blockerSec?.student_strength || 30, false, null, 0
                                );
                            if (blocking.is_online !== 1 && !bRoom) continue;

                            const candMove = { ...blocking, day_id: d2.id, time_slot_id: s2.id, room_id: bRoom };
                            if (this.conflictEngine.validateAssignment(candMove).valid) {
                                newEntries.push(candMove);
                                this.conflictEngine.updateContext(newEntries);
                                movedBlocker = true;
                                break;
                            }
                        }
                    }

                    if (movedBlocker) {
                        for (const sp of [2, 1, 0]) {
                            if (tryPlaceOnDaySlot(item, day, slot, allowSameDayRepeat, sp)) {
                                return true;
                            }
                        }
                        // Could not place even after moving blocker; rollback blocker move
                        newEntries.pop();
                    }
                    blocking.day_id = origD;
                    blocking.time_slot_id = origS;
                    blocking.room_id = origR;
                    newEntries.splice(bIdx, 0, blocking);
                    this.conflictEngine.updateContext(newEntries);
                    return false;
                };

                // Relocate a busy teacher's movable theory class on ANOTHER section when our section already has (day, slot) free.
                const tryRelocateTeacherBlockerAndPlace = (item, day, slot, allowSameDayRepeat) => {
                    const { block } = item;
                    if (block.isShared || block.allocations.length !== 1) return false;
                    const alloc = block.allocations[0];
                    if (isOnlineAlloc(alloc)) return false;

                    // Only handle the case where this section is FREE at (day, slot), and ONLY the teacher is busy elsewhere
                    if (newEntries.some(e => e.section_id === alloc.section_id && e.day_id === day.id && e.time_slot_id === slot.id)) {
                        return false;
                    }
                    const tPrefs = context.teacherPreferences?.get(alloc.teacher_id) || [];
                    const evT = evaluateTeacherSlotPref(tPrefs, day.id, slot.id, alloc.subject_id, alloc.section_id, 'theory');
                    if (evT.isUnavailable) return false;

                    const tBlockers = newEntries.filter(e =>
                        e.teacher_id === alloc.teacher_id &&
                        e.day_id === day.id &&
                        e.time_slot_id === slot.id
                    );
                    if (tBlockers.length !== 1) return false;
                    const tBlocker = tBlockers[0];
                    if (
                        tBlocker.section_id === alloc.section_id ||
                        tBlocker.lab_group_id ||
                        tBlocker.isShared ||
                        tBlocker.isParallelElective ||
                        tBlocker.isLibrary ||
                        tBlocker.isRemedial ||
                        tBlocker.isSelfLearning ||
                        isEntryPinnedByPreference(tBlocker)
                    ) {
                        return false;
                    }

                    const bIdx = newEntries.indexOf(tBlocker);
                    const origD = tBlocker.day_id;
                    const origS = tBlocker.time_slot_id;
                    const origR = tBlocker.room_id;

                    newEntries.splice(bIdx, 1);
                    this.conflictEngine.updateContext(newEntries);

                    let movedBlocker = false;
                    const blockerSec = context.sections.get(tBlocker.section_id);
                    const destDays = [...validDays].sort((a, b) => {
                        if (a.id === day.id) return -1;
                        if (b.id === day.id) return 1;
                        const cntA = newEntries.filter(e => e.section_id === tBlocker.section_id && e.day_id === a.id).length;
                        const cntB = newEntries.filter(e => e.section_id === tBlocker.section_id && e.day_id === b.id).length;
                        return cntA - cntB;
                    });

                    for (const d2 of destDays) {
                        if (movedBlocker) break;
                        if (d2.id !== day.id && newEntries.some(e => e.section_id === tBlocker.section_id && e.subject_id === tBlocker.subject_id && e.day_id === d2.id && !e.lab_group_id)) {
                            continue;
                        }
                        const dayOrders = newEntries
                            .filter(e => e.section_id === tBlocker.section_id && e.day_id === d2.id)
                            .map(e => context.timeSlots.find(ts => ts.id === e.time_slot_id)?.slot_order)
                            .filter(Boolean);
                        const orderedDestSlots = [...validSlots].sort((sa, sb) => {
                            const adjA = dayOrders.some(o => Math.abs(o - sa.slot_order) === 1) ? 0 : 1;
                            const adjB = dayOrders.some(o => Math.abs(o - sb.slot_order) === 1) ? 0 : 1;
                            return adjA - adjB || sa.slot_order - sb.slot_order;
                        });
                        for (const s2 of orderedDestSlots) {
                            if (d2.id === day.id && s2.id === slot.id) continue;
                            if (isOnlineSection(tBlocker.section_id) && !isOnlineSlot(s2)) continue;
                            const bRoom = tBlocker.is_online === 1
                                ? null
                                : findRoom(
                                    { section_id: tBlocker.section_id, subject_id: tBlocker.subject_id, teacher_id: tBlocker.teacher_id },
                                    'theory', d2.id, s2.id, blockerSec?.student_strength || 30, false, null, 0
                                );
                            if (tBlocker.is_online !== 1 && !bRoom) continue;

                            const candMove = { ...tBlocker, day_id: d2.id, time_slot_id: s2.id, room_id: bRoom };
                            if (this.conflictEngine.validateAssignment(candMove).valid) {
                                newEntries.push(candMove);
                                this.conflictEngine.updateContext(newEntries);
                                movedBlocker = true;
                                break;
                            }
                        }
                    }

                    if (movedBlocker) {
                        for (const sp of [2, 1, 0]) {
                            if (tryPlaceOnDaySlot(item, day, slot, allowSameDayRepeat, sp)) {
                                return true;
                            }
                        }
                        newEntries.pop();
                    }
                    tBlocker.day_id = origD;
                    tBlocker.time_slot_id = origS;
                    tBlocker.room_id = origR;
                    newEntries.splice(bIdx, 0, tBlocker);
                    this.conflictEngine.updateContext(newEntries);
                    return false;
                };

                let rescuedSeparate = 0;
                let rescuedSameDay = 0;
                for (const item of unplacedTheoryItems) {
                    const { block, isSectionOnline, isNptel } = item;
                    let placed = false;

                    // Tier 1: Strictly prefer a day that does NOT have this subject yet (direct + blocker-shift swap)
                    const freshDays = validDays.filter(d =>
                        !block.allocations.some(a =>
                            newEntries.some(e => e.section_id === a.section_id && e.subject_id === a.subject_id && e.day_id === d.id && !e.lab_group_id)
                        )
                    );

                    for (const strictPass of [2, 1, 0]) {
                        if (placed) break;
                        for (const d of freshDays) {
                            if (placed) break;
                            for (const s of validSlots) {
                                if (isSectionOnline && !isOnlineSlot(s)) {
                                    const prefOnSlot = block.allocations.some(a => isSlotPreferredForType(a.teacher_id, d.id, s.id, false, a.subject_id, a.section_id));
                                    if (!prefOnSlot) continue;
                                }
                                if (tryPlaceOnDaySlot(item, d, s, false, strictPass)) {
                                    placed = true;
                                    rescuedSeparate++;
                                    break;
                                }
                            }
                        }
                    }

                    if (!placed) {
                        for (const d of freshDays) {
                            if (placed) break;
                            for (const s of validSlots) {
                                if (tryRelocateBlockingAndPlace(item, d, s, false) || tryRelocateTeacherBlockerAndPlace(item, d, s, false)) {
                                    placed = true;
                                    rescuedSeparate++;
                                    break;
                                }
                            }
                        }
                    }

                    // Tier 2 (Last Resort): Only when NO separate day is possible anywhere in the week, place on a day that already has 1
                    // Prefer consecutive/adjacent slot on that day first ("ek sath"), then any free slot ("alag alag time").
                    if (!placed) {
                        const repeatDays = validDays
                            .filter(d => !freshDays.includes(d))
                            .sort((a, b) => {
                                const cntA = newEntries.filter(e => e.section_id === block.allocations[0].section_id && e.day_id === a.id).length;
                                const cntB = newEntries.filter(e => e.section_id === block.allocations[0].section_id && e.day_id === b.id).length;
                                return cntA - cntB;
                            });

                        for (const strictPass of [2, 1, 0]) {
                            if (placed) break;
                            for (const d of repeatDays) {
                                if (placed) break;
                                const existingOrders = newEntries
                                    .filter(e => e.section_id === block.allocations[0].section_id && e.subject_id === block.allocations[0].subject_id && e.day_id === d.id && !e.lab_group_id)
                                    .map(e => context.timeSlots.find(ts => ts.id === e.time_slot_id)?.slot_order)
                                    .filter(Boolean);
                                const orderedSlots = [...validSlots].sort((sa, sb) => {
                                    const adjA = existingOrders.some(o => Math.abs(o - sa.slot_order) === 1) ? 0 : 1;
                                    const adjB = existingOrders.some(o => Math.abs(o - sb.slot_order) === 1) ? 0 : 1;
                                    return adjA - adjB || sa.slot_order - sb.slot_order;
                                });
                                for (const s of orderedSlots) {
                                    if (tryPlaceOnDaySlot(item, d, s, true, strictPass)) {
                                        placed = true;
                                        rescuedSameDay++;
                                        break;
                                    }
                                }
                            }
                        }

                        if (!placed) {
                            for (const d of repeatDays) {
                                if (placed) break;
                                const existingOrders = newEntries
                                    .filter(e => e.section_id === block.allocations[0].section_id && e.subject_id === block.allocations[0].subject_id && e.day_id === d.id && !e.lab_group_id)
                                    .map(e => context.timeSlots.find(ts => ts.id === e.time_slot_id)?.slot_order)
                                    .filter(Boolean);
                                const orderedSlots = [...validSlots].sort((sa, sb) => {
                                    const adjA = existingOrders.some(o => Math.abs(o - sa.slot_order) === 1) ? 0 : 1;
                                    const adjB = existingOrders.some(o => Math.abs(o - sb.slot_order) === 1) ? 0 : 1;
                                    return adjA - adjB || sa.slot_order - sb.slot_order;
                                });
                                for (const s of orderedSlots) {
                                    if (tryRelocateBlockingAndPlace(item, d, s, true) || tryRelocateTeacherBlockerAndPlace(item, d, s, true)) {
                                        placed = true;
                                        rescuedSameDay++;
                                        break;
                                    }
                                }
                            }
                        }
                    }

                    if (!placed) {
                        console.warn(`Could not schedule theory lecture for block starting with subject ${block.allocations[0].subject_name}`);
                    }
                }
                if (rescuedSeparate > 0 || rescuedSameDay > 0) {
                    console.log(`[Theory Rescue] Rescued ${rescuedSeparate} separate-day slot(s) and ${rescuedSameDay} last-resort same-day slot(s).`);
                }
            }
        }; // end scheduleAllTheory

        // 1b & 2. Lab scheduling helper (runs FIRST so scarce building labs claim standard non-overlapping windows)
        const scheduleAllLabs = () => {
            // 1b. Schedule Parallel Lab Elective Bundles (2+ elective labs in the same elective_group share the same 2-slot lab window with distinct labs & teachers)
            const unplacedSingleLabFallback = [];
            for (const pBundle of parallelLabBundles) {
                const getLabReq = (tr) => isNptelCourse(tr) ? 0 : (tr.allocations[0]?.weekly_practicals || 0);
                const maxReq = Math.max(...pBundle.tracks.map(getLabReq));

                for (let i = 0; i < maxReq; i++) {
                    const activeTracks = pBundle.tracks.filter((tr) => i < getLabReq(tr));
                    if (activeTracks.length === 0) continue;

                    const jointAllocs = activeTracks.flatMap((t) => t.allocations);
                    const jointIsOnline = activeTracks.every((t) => t.allocations.some((a) => isOnlineAlloc(a)));
                    let scheduled = false;
                    const validPairs = [];

                    for (const day of validDays) {
                        const hasAnyLabToday = jointAllocs.some((alloc) =>
                            newEntries.some((e) => e.section_id === alloc.section_id && e.subject_id === alloc.subject_id && e.day_id === day.id)
                        );
                        if (hasAnyLabToday) continue;

                        for (let s = 0; s < validSlots.length - 1; s++) {
                            const slot1 = validSlots[s];
                            const slot2 = validSlots[s + 1];
                            if (slot2.slot_order - slot1.slot_order !== 1) continue;
                            if (jointIsOnline && !isOnlineSlot(slot1)) {
                                const hasJointPref = jointAllocs.some(a =>
                                    isSlotPreferredForType(a.teacher_id, day.id, slot1.id, true, a.subject_id, a.section_id) ||
                                    isSlotPreferredForType(a.teacher_id, day.id, slot2.id, true, a.subject_id, a.section_id)
                                );
                                if (!hasJointPref) continue;
                            }

                            let anyUnavailable = false;
                            let labMatches = 0;
                            for (const alloc of jointAllocs) {
                                const tPrefs = context.teacherPreferences?.get(alloc.teacher_id) || [];
                                const ev1 = evaluateTeacherSlotPref(tPrefs, day.id, slot1.id, alloc.subject_id, alloc.section_id, 'lab');
                                const ev2 = evaluateTeacherSlotPref(tPrefs, day.id, slot2.id, alloc.subject_id, alloc.section_id, 'lab');
                                if (ev1.isUnavailable || ev2.isUnavailable) anyUnavailable = true;
                                if (ev1.isPreferredExact || ev1.isPreferredGeneral) labMatches++;
                                if (ev2.isPreferredExact || ev2.isPreferredGeneral) labMatches++;
                            }
                            if (anyUnavailable) continue;

                            const secId = jointAllocs[0].section_id;
                            const secDaily = new Set(newEntries.filter((e) => e.section_id === secId && e.day_id === day.id && !e.isLibrary).map((e) => e.time_slot_id)).size;
                            const secLabsOnDay = new Set(newEntries.filter((e) => e.section_id === secId && e.day_id === day.id && e.lab_group_id).map((e) => e.lab_group_id)).size;
                            const secTheoryOnDay = newEntries.filter((e) => e.section_id === secId && e.day_id === day.id && !e.lab_group_id && !e.isLibrary && !e.isRemedial && !e.isSelfLearning).length;
                            validPairs.push({ day, slot1, slot2, labMatches, secDaily, secLabsOnDay, secTheoryOnDay });
                        }
                    }

                    validPairs.sort((a, b) => {
                        const score = (it) => {
                            let s = it.labMatches * 15000;
                            if (it.secLabsOnDay === 0) s += 25000;
                            else if (it.secLabsOnDay === 1) s -= 65000;
                            else s -= 150000;
                            if (it.secTheoryOnDay >= 2) s += 10000;
                            if (preferredLabStartsSet.has(it.slot1.slot_order)) s += 4000;
                            if (it.secDaily >= 5) s -= 100000;
                            if (it.secDaily === 0) s += 8000;
                            return s;
                        };
                        return score(b) - score(a);
                    });

                    for (const strictPass of [2, 1, 0]) {
                        if (scheduled) break;
                        for (const { day, slot1, slot2 } of validPairs) {
                            if (scheduled) break;
                            let allTracksValid = true;
                            let totalPushed = 0;
                            const usedLabsInWindow = new Set();

                            for (const tr of activeTracks) {
                                const trIsOnline = tr.allocations.some((a) => isOnlineAlloc(a));
                                const reqCapShared = tr.allocations.reduce((sum, a) => sum + getEffectiveSectionStrength(a), 0);
                                let sharedRoomId = null;
                                if (tr.isShared && !trIsOnline) {
                                    sharedRoomId = findRoom(tr.allocations, 'lab', day.id, slot1.id, reqCapShared, trIsOnline, slot2.id, strictPass, usedLabsInWindow);
                                    if (!sharedRoomId) { allTracksValid = false; break; }
                                    usedLabsInWindow.add(sharedRoomId);
                                }

                                const labGroupId = uuidv4();
                                for (const alloc of tr.allocations) {
                                    const reqCapSplit = getEffectiveSectionStrength(alloc);
                                    let roomId = sharedRoomId;
                                    if (!tr.isShared && !trIsOnline) {
                                        roomId = findRoom(alloc, 'lab', day.id, slot1.id, reqCapSplit, trIsOnline, slot2.id, strictPass, usedLabsInWindow);
                                        if (!roomId) { allTracksValid = false; break; }
                                        usedLabsInWindow.add(roomId);
                                    }
                                    const prop1 = {
                                        session_id: alloc.session_id,
                                        section_id: alloc.section_id,
                                        subject_id: alloc.subject_id,
                                        teacher_id: alloc.teacher_id,
                                        room_id: trIsOnline ? null : roomId,
                                        day_id: day.id,
                                        time_slot_id: slot1.id,
                                        status: 'active',
                                        lab_group_id: labGroupId,
                                        isShared: tr.isShared,
                                        isParallelElective: activeTracks.length > 1,
                                        is_online: trIsOnline ? 1 : 0
                                    };
                                    const prop2 = { ...prop1, time_slot_id: slot2.id };
                                    if (this.conflictEngine.validateAssignment(prop1).valid) {
                                        newEntries.push(prop1);
                                        if (this.conflictEngine.validateAssignment(prop2).valid) {
                                            newEntries.push(prop2);
                                            totalPushed += 2;
                                        } else {
                                            newEntries.pop();
                                            allTracksValid = false;
                                            break;
                                        }
                                    } else {
                                        allTracksValid = false;
                                        break;
                                    }
                                }
                                if (!allTracksValid) break;
                            }

                            if (allTracksValid) scheduled = true;
                            else for (let p = 0; p < totalPushed; p++) newEntries.pop();
                        }
                    }

                    if (!scheduled) {
                        activeTracks.forEach((tr) => unplacedSingleLabFallback.push({ block: tr, sessions: 1 }));
                    }
                }
            }

            // 2. Allocate Regular Labs (MRV-ordered so constrained teachers/shared labs lock standard E-Block windows first)
            const teacherLoadMap = new Map();
            for (const alloc of activeAllocsForBudget) {
                if (!alloc.teacher_id) continue;
                const load = Number(alloc.weekly_lectures || 0) + Number(alloc.weekly_practicals || 0) * 2;
                teacherLoadMap.set(alloc.teacher_id, (teacherLoadMap.get(alloc.teacher_id) || 0) + load);
            }
            const getLabPriorityScore = (block) => {
                const prefScore = block.allocations.reduce((acc, a) => {
                    const prefs = context.teacherPreferences?.get(a.teacher_id) || [];
                    const relevant = prefs.filter(p => doesPrefTargetMatch(p, a.subject_id, a.section_id) !== 'other').length;
                    return acc + relevant;
                }, 0);
                const maxTeacherLoad = Math.max(0, ...block.allocations.map(a => teacherLoadMap.get(a.teacher_id) || 0));
                const maxSecLabs = Math.max(0, ...block.allocations.map(a => sectionLabSessionsMap.get(a.section_id) || 0));
                const sharedScore = block.isShared ? 1 : 0;
                const mergedSubjBoost = block.mergedSubjectGroupId ? 50000 : 0;
                const totalStr = block.allocations.reduce((s, a) => s + (context.sections.get(a.section_id)?.student_strength || 0), 0);
                return mergedSubjBoost + prefScore * 10000 + sharedScore * 2000 + maxTeacherLoad * 100 + maxSecLabs * 50 + totalStr;
            };
            const sortedRegularLabBlocks = [...regularLabBlocks].sort((a, b) => getLabPriorityScore(b) - getLabPriorityScore(a));
            const labQueue = [
                ...sortedRegularLabBlocks.map((block) => ({ block, overrideReq: null })),
                ...unplacedSingleLabFallback.map(({ block, sessions }) => ({ block, overrideReq: sessions }))
            ];
            for (const { block, overrideReq } of labQueue) {
                let requiredSessions = overrideReq !== null ? overrideReq : (block.allocations[0].weekly_practicals || 0);
                const isNptel = isNptelCourse(block);
                if (isNptel && overrideReq === null) {
                    requiredSessions = 0; // Handled in theory blocks as single slot
                }
                let isSectionOnline = block.allocations.some(a => isOnlineSection(a.section_id));
                let isOnline = block.allocations.some(a => isOnlineAlloc(a));

                for (let i = 0; i < requiredSessions; i++) {
                    let scheduled = false;

                    // Check if the assigned teacher(s) marked any 1-slot Lab preference ('preferred_lab_1slot') matching this subject/section (or general):
                    // if so, attempt to schedule this Lab session into a single slot matching 'preferred_lab_1slot'.
                    const hasSingleSlotLabPref = block.allocations.some(a => {
                        const tPrefs = context.teacherPreferences?.get(a.teacher_id) || [];
                        return tPrefs.some(p =>
                            p.preference_type === 'preferred_lab_1slot' &&
                            validDays.some(d => d.id === p.day_id) &&
                            doesPrefTargetMatch(p, a.subject_id, a.section_id) !== 'other'
                        );
                    });

                    if (hasSingleSlotLabPref) {
                        const singleSlotsForBlock = [];
                        for (const day of validDays) {
                            let hasLabOnDay = false;
                            for (const alloc of block.allocations) {
                                if (newEntries.some(e => e.section_id === alloc.section_id && e.subject_id === alloc.subject_id && e.day_id === day.id)) {
                                    hasLabOnDay = true; break;
                                }
                            }
                            if (hasLabOnDay) continue;

                            for (const slot of validSlots) {
                                let blockUnavailable = false;
                                let matches1SlotLab = false;
                                let exactSubjectMatch = false;
                                for (const alloc of block.allocations) {
                                    const tPrefs = context.teacherPreferences?.get(alloc.teacher_id) || [];
                                    const ev = evaluateTeacherSlotPref(tPrefs, day.id, slot.id, alloc.subject_id, alloc.section_id, 'lab');
                                    if (ev.isUnavailable) blockUnavailable = true;
                                    if (ev.isPreferredLab1Slot) {
                                        matches1SlotLab = true;
                                        if (ev.matchScope === 'exact') exactSubjectMatch = true;
                                    }
                                }
                                if (isSectionOnline && !matches1SlotLab && !isOnlineSlot(slot)) continue;
                                if (blockUnavailable || !matches1SlotLab) continue;

                                const secId = block.allocations[0].section_id;
                                const secAlreadyOccupied = block.allocations.some(a =>
                                    newEntries.some(e => e.section_id === a.section_id && e.day_id === day.id && e.time_slot_id === slot.id)
                                );
                                if (secAlreadyOccupied) continue;
                                const secTotalDailySlots = newEntries.filter(e => e.section_id === secId && e.day_id === day.id && !e.isLibrary).length;
                                if (secTotalDailySlots >= 6) continue;
                                const secLabsOnDay = new Set(newEntries.filter(e => e.section_id === secId && e.day_id === day.id && e.lab_group_id).map(e => e.lab_group_id)).size;
                                const secTheoryOnDay = newEntries.filter(e => e.section_id === secId && e.day_id === day.id && !e.lab_group_id && !e.isLibrary && !e.isRemedial && !e.isSelfLearning).length;
                                const teacherIds = [...new Set(block.allocations.map(a => a.teacher_id))];
                                const teacherDailySlots = newEntries.filter(e => teacherIds.includes(e.teacher_id) && e.day_id === day.id).length;
                                singleSlotsForBlock.push({ day, slot, exactSubjectMatch, secDailySlots: secTotalDailySlots, secLabsOnDay, secTheoryOnDay, teacherDailySlots });
                            }
                        }

                        singleSlotsForBlock.sort((a, b) => {
                            const score1 = (it) => {
                                let s = (it.exactSubjectMatch ? 20000 : 10000);
                                if (it.secLabsOnDay === 0) s += 25000;
                                else if (it.secLabsOnDay === 1) s -= 65000;
                                else s -= 150000;
                                if (it.secTheoryOnDay >= 2) s += 10000;
                                else if (it.secTheoryOnDay === 1) s += 3000;
                                s += getContinuityScore(block.allocations[0].section_id, it.day.id, it.slot.slot_order);
                                s -= it.teacherDailySlots * 500;
                                return s;
                            };
                            return score1(b) - score1(a);
                        });

                        for (const strictPass of [2, 1, 0]) {
                            if (scheduled) break;
                            for (const { day, slot } of singleSlotsForBlock) {
                                if (scheduled) break;
                                let blockValid = true;
                                let pushedCount = 0;

                                const reqCapacityShared = block.allocations.reduce((sum, a) => {
                                    const s = context.sections.get(a.section_id);
                                    return sum + (s ? s.student_strength : 0);
                                }, 0);

                                let sharedRoomId = null;
                                if (block.isShared) {
                                    if (!isOnline) sharedRoomId = findRoom(block.allocations, 'lab', day.id, slot.id, reqCapacityShared, isOnline, null, strictPass);
                                    if (!sharedRoomId && !isOnline) blockValid = false;
                                }

                                if (blockValid) {
                                    const labGroupId = uuidv4();
                                    for (const alloc of block.allocations) {
                                        const sec = context.sections.get(alloc.section_id);
                                        const reqCapSplit = sec ? sec.student_strength : 0;
                                        let roomId = sharedRoomId;
                                        if (!block.isShared && !isOnline) {
                                            roomId = findRoom(alloc, 'lab', day.id, slot.id, reqCapSplit, isOnline, null, strictPass);
                                        }
                                        if (!roomId && !isOnline) { blockValid = false; break; }

                                        const prop = {
                                            session_id: alloc.session_id, section_id: alloc.section_id, subject_id: alloc.subject_id,
                                            teacher_id: alloc.teacher_id, room_id: isOnline ? null : roomId, day_id: day.id, time_slot_id: slot.id,
                                            status: 'active', lab_group_id: labGroupId, isShared: block.isShared,
                                            mergedSubjectGroupId: block.mergedSubjectGroupId || undefined,
                                            is_online: isOnline ? 1 : 0
                                        };
                                        if (this.conflictEngine.validateAssignment(prop).valid) {
                                            newEntries.push(prop);
                                            pushedCount++;
                                        } else {
                                            blockValid = false; break;
                                        }
                                    }
                                }

                                if (blockValid) {
                                    scheduled = true;
                                } else {
                                    for (let p = 0; p < pushedCount; p++) newEntries.pop();
                                }
                            }
                        }
                    }

                    if (scheduled) continue;

                    const validPairsForBlock = [];

                    for (const day of validDays) {
                        let hasLabOnDay = false;
                        for (const alloc of block.allocations) {
                            if (newEntries.some(e => e.section_id === alloc.section_id && e.subject_id === alloc.subject_id && e.day_id === day.id)) {
                                hasLabOnDay = true; break;
                            }
                        }
                        if (hasLabOnDay) continue;

                        for (let s = 0; s < validSlots.length - 1; s++) {
                            const slot1 = validSlots[s];
                            const slot2 = validSlots[s + 1];

                            if (slot2.slot_order - slot1.slot_order !== 1) continue;

                            let blockUnavailable = false;
                            let blockPreferred = false;
                            let exactLabMatches = 0;
                            let labPrefMatches = 0;
                            let blockTheoryReserved = false;
                            let blockReservedForOther = false;

                            for (const alloc of block.allocations) {
                                const teacherPrefs = context.teacherPreferences?.get(alloc.teacher_id) || [];
                                const ev1 = evaluateTeacherSlotPref(teacherPrefs, day.id, slot1.id, alloc.subject_id, alloc.section_id, 'lab');
                                const ev2 = evaluateTeacherSlotPref(teacherPrefs, day.id, slot2.id, alloc.subject_id, alloc.section_id, 'lab');

                                if (ev1.isUnavailable || ev2.isUnavailable) blockUnavailable = true;
                                if (ev1.isPreferredExact) exactLabMatches += 1;
                                if (ev2.isPreferredExact) exactLabMatches += 1;
                                const m1 = ev1.isPreferredExact || ev1.isPreferredGeneral;
                                const m2 = ev2.isPreferredExact || ev2.isPreferredGeneral;
                                if (m1) labPrefMatches += 1;
                                if (m2) labPrefMatches += 1;
                                if (m1 || m2) blockPreferred = true;
                                if (ev1.isWrongType || ev2.isWrongType) blockTheoryReserved = true;
                                if (ev1.isReservedForOther || ev2.isReservedForOther) blockReservedForOther = true;
                            }

                            if (isSectionOnline && !blockPreferred && !isOnlineSlot(slot1)) continue;

                            if (blockUnavailable) continue;
                            const startHour = Number(slot1.start_time.split(':')[0]);
                            const secDailySlots = newEntries.filter(
                                e => e.section_id === block.allocations[0].section_id && e.day_id === day.id && !e.lab_group_id && !e.isLibrary && !e.isRemedial && !e.isSelfLearning
                            ).length;
                            const secHasLabToday = newEntries.some(
                                e => e.section_id === block.allocations[0].section_id && e.day_id === day.id && Boolean(e.lab_group_id)
                            );
                            const teacherIds = [...new Set(block.allocations.map(a => a.teacher_id))];
                            const teacherDailySlots = newEntries.filter(e => teacherIds.includes(e.teacher_id) && e.day_id === day.id).length;
                            const secLabsOnDay = new Set(
                                newEntries.filter(e => e.section_id === block.allocations[0].section_id && e.day_id === day.id && e.lab_group_id)
                                    .map(e => e.lab_group_id)
                            ).size;
                            const secTheoryOnDay = newEntries.filter(
                                e => e.section_id === block.allocations[0].section_id && e.day_id === day.id && !e.lab_group_id && !e.isLibrary && !e.isRemedial && !e.isSelfLearning
                            ).length;
                            const reservedByOtherClassAlloc = !blockPreferred && (
                                isReservedByAnotherAllocInSection(block.allocations, day.id, slot1.id) ||
                                isReservedByAnotherAllocInSection(block.allocations, day.id, slot2.id)
                            );
                            validPairsForBlock.push({
                                day,
                                slot1,
                                slot2,
                                isPreferred: blockPreferred,
                                exactLabMatches,
                                labPrefMatches,
                                isReservedForOther: blockReservedForOther,
                                reservedByOtherClassAlloc,
                                isTheoryReserved: blockTheoryReserved,
                                startHour,
                                secDailySlots,
                                teacherDailySlots,
                                secLabsOnDay,
                                secTheoryOnDay
                            });
                        }
                    }

                    validPairsForBlock.sort((a, b) => {
                        const score = (item) => {
                            let s = 0;
                            if (item.exactLabMatches >= 2) s += 45000;
                            else if (item.exactLabMatches === 1) s += 35000;
                            else if (item.labPrefMatches >= 2) s += 30000;
                            else if (item.isPreferred) s += 15000;
                            if (item.isReservedForOther && !item.isPreferred) s -= 20000;
                            if (item.reservedByOtherClassAlloc && !item.isPreferred) s -= 120000;
                            if (item.isTheoryReserved && !item.isPreferred) s -= 30000; // Avoid overlapping Theory-preferred slots (including Online @ 09:30)
                            // Yield P1/morning window if any section in this lab has a Merged Subject theory group with Room Priority at slot1 or slot2
                            if (context.mergedSubjectGroups && context.mergedSubjectGroups.size > 0 && !item.isPreferred) {
                                const labSecSet = new Set(block.allocations.map(a => a.section_id));
                                for (const [, grp] of context.mergedSubjectGroups.entries()) {
                                    if (grp.allocation_type !== 'theory' || !grp.room_id) continue;
                                    if (!grp.items?.some(it => labSecSet.has(it.section_id))) continue;
                                    const grpDept = context.sections.get(block.allocations[0].section_id)?.department_id;
                                    const p1 = getSharedRoomDeptSlotPref(grp.room_id, grpDept, item.day.id, item.slot1.id);
                                    const p2 = getSharedRoomDeptSlotPref(grp.room_id, grpDept, item.day.id, item.slot2.id);
                                    if (p1.isPreferredOwn || p2.isPreferredOwn) {
                                        s -= 115000;
                                        break;
                                    }
                                }
                            }
                            if (!isOnline && !isSectionOnline) {
                                if (block.mergedSubjectGroupId) {
                                    const hasPartnerLabHere = context.timetable.some(e => {
                                        if (e.day_id !== item.day.id || (e.time_slot_id !== item.slot1.id && e.time_slot_id !== item.slot2.id)) return false;
                                        const eGrp = context.allocMergeGroupMap?.get(`${e.section_id}_${e.subject_id}_lab`);
                                        return eGrp && Number(eGrp.id) === Number(block.mergedSubjectGroupId);
                                    });
                                    if (hasPartnerLabHere) s += 500000;
                                }
                                const labRoomId = block.mergedSubjectRoomId || block.allocations.find(a => a.room_id)?.room_id;
                                const labSec = context.sections.get(block.allocations[0].section_id);
                                const labAlloc0 = block.allocations[0];
                                const labDeptId = (labAlloc0?.conduct_in_teacher_dept && labAlloc0?.teacher_id)
                                    ? (context.teachers.get(labAlloc0.teacher_id)?.department_id || labSec?.department_id)
                                    : labSec?.department_id;
                                if (labRoomId && labDeptId) {
                                    const rp1 = getSharedRoomDeptSlotPref(labRoomId, labDeptId, item.day.id, item.slot1.id);
                                    const rp2 = getSharedRoomDeptSlotPref(labRoomId, labDeptId, item.day.id, item.slot2.id);
                                    if ((rp1.isBlocked || rp2.isBlocked) && !block.mergedSubjectRoomId) s -= 150000;
                                    else if (rp1.isPreferredOwn && rp2.isPreferredOwn) s += 55000;
                                    else if (rp1.isPreferredOwn || rp2.isPreferredOwn) s += 30000;
                                    else if ((rp1.isReservedOther || rp2.isReservedOther) && !block.mergedSubjectRoomId) s -= 35000;

                                    if (block.mergedSubjectRoomId) {
                                        const rFree = !checkOccupied(labRoomId, item.day.id, item.slot1.id, block.mergedSubjectGroupId) &&
                                            !checkOccupied(labRoomId, item.day.id, item.slot2.id, block.mergedSubjectGroupId);
                                        s += rFree ? 48000 : -48000;
                                    }
                                }
                            }
                            if (isOnline || isSectionOnline) {
                                if (item.startHour >= 14) s += 5000; else s -= 5000;
                            }

                            // --- Lab Window Optimization ---
                            // Identify lab windows already used today by this section
                            const windowsUsedToday = newEntries
                                .filter(e => e.section_id === block.allocations[0].section_id && e.day_id === item.day.id && e.lab_group_id)
                                .map(e => context.timeSlots.find(ts => ts.id === e.time_slot_id)?.slot_order)
                                .filter(o => validLabStartOrders.includes(o));

                            if (!windowsUsedToday.includes(item.slot1.slot_order)) {
                                s += 8000; // Strong bonus: Use an unused lab window!
                            }
                            if (preferredLabStartsSet.has(item.slot1.slot_order)) {
                                s += 45000; // Strictly use standard non-overlapping lab blocks (P1-P2, P3-P4, P6-P7, P8-P9)
                            } else if (!item.isPreferred) {
                                s -= 350000; // Never stagger into P2-P3 or P7-P8 unless teacher explicitly marked it
                            }

                            // Prefer morning/pre-lunch windows for offline labs (P1-P2 first, then P3-P4); First-Year classes prioritized at 09:30
                            const isFirstYrLab = block.allocations.some(a => isFirstYearSection(a.section_id));
                            if (!isOnline && !isSectionOnline && !item.isPreferred) {
                                if (item.slot1.slot_order === 1) s += isFirstYrLab ? 18000 : 11000;
                                else if (item.slot1.slot_order === 3) s += 5500;
                                else if (firstBreakOrder > 0 && item.slot1.slot_order > firstBreakOrder) {
                                    s -= (item.slot1.slot_order > firstBreakOrder + 1 ? 35000 : 12000);
                                }
                            }

                            // Merged Group Unshared Lab Pairing Bonus:
                            // When a partner section in the same merge_group_id already has an unshared 2-slot Lab
                            // at (day, [slot1, slot2]), schedule this section's unshared Lab in the SAME window
                            // (separate lab room & teacher) so OS Lab + OSNCB Lab or DLL Lab + ACL Lab run in parallel!
                            const secIdForLabPair = block.allocations[0].section_id;
                            const secObjForLabPair = context.sections.get(secIdForLabPair);
                            const groupSecIdsForLab = secObjForLabPair?.merge_group_id
                                ? Array.from(context.sections.values()).filter(ps => ps.merge_group_id === secObjForLabPair.merge_group_id).map(ps => ps.id)
                                : [secIdForLabPair];
                            const candLabWindowIdx = Math.floor((item.slot1.slot_order - 1) / 2);
                            const groupLabWindowsSet = new Set(
                                newEntries
                                    .filter(e => groupSecIdsForLab.includes(e.section_id) && e.day_id === item.day.id && Boolean(e.lab_group_id))
                                    .map(e => Math.floor(((context.timeSlots.find(ts => ts.id === e.time_slot_id)?.slot_order || 1) - 1) / 2))
                            );
                            let pairedWithPartnerWindow = false;
                            if (!block.isShared && secObjForLabPair?.merge_group_id) {
                                const partners = groupSecIdsForLab.filter(pid => pid !== secIdForLabPair);
                                const partnerHasLabAtWindow = partners.some(pid =>
                                    newEntries.some(e => e.section_id === pid && e.day_id === item.day.id && e.time_slot_id === item.slot1.id && Boolean(e.lab_group_id) && !e.isShared) &&
                                    newEntries.some(e => e.section_id === pid && e.day_id === item.day.id && e.time_slot_id === item.slot2.id && Boolean(e.lab_group_id) && !e.isShared)
                                );
                                const selfBusyAtWindow = newEntries.some(e =>
                                    e.section_id === secIdForLabPair && e.day_id === item.day.id && (e.time_slot_id === item.slot1.id || e.time_slot_id === item.slot2.id)
                                );
                                if (partnerHasLabAtWindow && !selfBusyAtWindow) {
                                    s += 125000;
                                    pairedWithPartnerWindow = true;
                                }
                            }
                            const secId = block.allocations[0].section_id;
                            const secTotalDailySlots = newEntries.filter(e => e.section_id === secId && e.day_id === item.day.id).length;

                            if (secTotalDailySlots >= 6) {
                                s -= 220000; // Never stack a 2-slot lab onto >=6 slots (would hit 8/8 burnout)
                            } else if (secTotalDailySlots >= 5) {
                                s -= 100000; // Soft/Hard cap: avoid pushing a day past 6 regular slots
                            }

                            const prefDaysSet = preferredActiveDayIdsMap.get(secId);
                            if (prefDaysSet) {
                                if (prefDaysSet.has(item.day.id)) s += 12000;
                                else s -= 12000;
                            }

                            // Cross-building lab boundary rule (unless teacher explicitly marked preference):
                            // Place external-building labs (e.g. Chemistry Lab [B Block] for E-Block CSE) at First or Last slot of the day
                            // so students never commute to another building and back mid-day.
                            if (isCrossBuildingAllocBlock(block.allocations, true) && !item.isPreferred) {
                                const regOrders = newEntries
                                    .filter(e => e.section_id === secId && e.day_id === item.day.id && !e.isLibrary && !e.isRemedial && !e.isSelfLearning)
                                    .map(e => context.timeSlots.find(ts => ts.id === e.time_slot_id)?.slot_order)
                                    .filter(Boolean);
                                if (regOrders.length === 0) {
                                    if (item.slot1.slot_order === 1 || item.slot1.slot_order >= 6) s += 18000;
                                    else s -= 12000;
                                } else {
                                    const minReg = Math.min(...regOrders);
                                    const maxReg = Math.max(...regOrders);
                                    if (item.slot2.slot_order < minReg || item.slot1.slot_order > maxReg) {
                                        s += 45000;
                                    } else {
                                        s -= 85000;
                                    }
                                }
                            }

                            // Strongly enforce Max 1 Lab window per day (for the section AND its merge group);
                            // allow a 2nd separate Lab window on the same day ONLY in rare (~2%) overflow cases!
                            if (!pairedWithPartnerWindow) {
                                const effectiveLabsOnDay = Math.max(item.secLabsOnDay, groupLabWindowsSet.size);
                                if (effectiveLabsOnDay === 0) s += 32000;
                                else if (effectiveLabsOnDay === 1) s -= 130000;
                                else s -= 260000;
                            }

                            if (item.secDailySlots === 0) {
                                const activeDaysUsed = validDays.filter(d => newEntries.some(e => e.section_id === secId && e.day_id === d.id && !e.isLibrary)).length;
                                const maxActiveDays = targetActiveDaysMap.get(secId) || 6;

                                if (activeDaysUsed >= maxActiveDays) {
                                    s -= 90000;
                                } else {
                                    s += 10000;
                                }
                            } else if (item.secDailySlots === 1) {
                                s += 14000;
                            } else {
                                s += 5000;
                            }

                            s += getDayBalanceScore(item.teacherDailySlots) * 0.5; // Balance teacher load across days

                            return s;
                        };
                        return score(b) - score(a);
                    });

                    for (const strictPass of [2, 1, 0]) {
                        if (scheduled) break;
                        for (const { day, slot1, slot2 } of validPairsForBlock) {
                            if (scheduled) break;

                            let blockValid = true;
                            let pushedCount = 0;

                            const reqCapacityShared = block.allocations.reduce((sum, a) => {
                                const s = context.sections.get(a.section_id);
                                return sum + (s ? s.student_strength : 0);
                            }, 0);

                            let sharedRoomId = null;
                            if (block.isShared) {
                                if (!isOnline) sharedRoomId = findRoom(block.allocations, 'lab', day.id, slot1.id, reqCapacityShared, isOnline, slot2.id, strictPass);
                                if (!sharedRoomId && !isOnline) blockValid = false;
                            }

                            if (blockValid) {
                                const labGroupId = uuidv4();
                                for (const alloc of block.allocations) {
                                    const sec = context.sections.get(alloc.section_id);
                                    const reqCapSplit = sec ? sec.student_strength : 0;

                                    let roomId1 = sharedRoomId;
                                    if (!block.isShared) {
                                        if (!isOnline) roomId1 = findRoom(alloc, 'lab', day.id, slot1.id, reqCapSplit, isOnline, slot2.id, strictPass);
                                    }

                                    if (!roomId1 && !isOnline) { blockValid = false; break; }

                                    const prop1 = {
                                        session_id: alloc.session_id, section_id: alloc.section_id, subject_id: alloc.subject_id,
                                        teacher_id: alloc.teacher_id, room_id: isOnline ? null : roomId1, day_id: day.id, time_slot_id: slot1.id,
                                        status: 'active', lab_group_id: labGroupId, isShared: block.isShared,
                                        mergedSubjectGroupId: block.mergedSubjectGroupId || undefined,
                                        is_online: isOnline ? 1 : 0
                                    };
                                    const prop2 = { ...prop1, time_slot_id: slot2.id };

                                    const val1 = this.conflictEngine.validateAssignment(prop1);
                                    if (val1.valid) {
                                        newEntries.push(prop1);
                                        const val2 = this.conflictEngine.validateAssignment(prop2);
                                        if (val2.valid) {
                                            newEntries.push(prop2);
                                            pushedCount += 2;
                                        } else {
                                            newEntries.pop(); // rollback prop1
                                            blockValid = false; break;
                                        }
                                    } else {
                                        blockValid = false; break;
                                    }
                                }
                            }

                            if (blockValid) {
                                scheduled = true;
                            } else {
                                // Rollback
                                for (let p = 0; p < pushedCount; p++) {
                                    newEntries.pop();
                                }
                            }
                        }
                    }

                    if (!scheduled) {
                        console.warn(`Could not schedule lab session ${i + 1} for block starting with subject ${block.allocations[0].subject_name}`);
                    }
                }
            }
        }; // end scheduleAllLabs

        // Run scarce constrained Labs FIRST (lock standard building lab windows), then fill Theory around them
        scheduleAllLabs();
        scheduleAllTheory();
        // 3. (Phase 3 removed) Remedial & Library are now handled exclusively in Phase 7
        // after all compaction/swapping has finished, to ensure they only fill INTERNAL gaps.

        // 4. Post-Processing Phase: Compact Daily Schedule & Eliminate Internal Gaps
        // Strategy: For each section on each day, try to pack ALL classes as early (left) as possible.
        // This is done by finding the earliest free slot for each class and shifting it there,
        // respecting teacher/room conflicts.
        const compactAndEliminateGaps = () => {
            const sortedSlots = [...validSlots].sort((a, b) => a.slot_order - b.slot_order);

            for (const day of validDays) {
                for (const [secId, sec] of context.sections.entries()) {
                    let secEntries = newEntries.filter(e => e.section_id === sec.id && e.day_id === day.id);
                    if (secEntries.length <= 1) continue;

                    let changed = true;
                    let iterations = 0;
                    while (changed && iterations < 15) {
                        changed = false;
                        iterations++;

                        secEntries = newEntries.filter(e => e.section_id === sec.id && e.day_id === day.id);
                        const minOrder = Math.min(...secEntries.map(e => context.timeSlots.find(s => s.id === e.time_slot_id)?.slot_order || 999));
                        const scheduledOrders = new Set(secEntries.map(e => context.timeSlots.find(s => s.id === e.time_slot_id)?.slot_order));

                        // 1. Pull Left: Try to move any class to the earliest possible empty slot
                        for (const targetSlot of sortedSlots) {
                            if (targetSlot.slot_type === 'break' || scheduledOrders.has(targetSlot.slot_order)) continue;

                            for (let idx = 0; idx < secEntries.length; idx++) {
                                const candidate = secEntries[idx];
                                if (candidate.isLibrary || candidate.isRemedial || candidate.isSelfLearning || candidate.isShared || candidate.isParallelElective) continue;
                                if (isEntryPinnedByPreference(candidate) && !isSlotPreferredForType(candidate.teacher_id, day.id, targetSlot.id, Boolean(candidate.lab_group_id), candidate.subject_id, candidate.section_id)) continue;
                                const candSlot = context.timeSlots.find(s => s.id === candidate.time_slot_id);
                                if (!candSlot || candSlot.slot_order <= targetSlot.slot_order) continue;

                                if (candidate.lab_group_id) {
                                    const partner = secEntries.find(e => e.lab_group_id === candidate.lab_group_id && e !== candidate);
                                    if (!partner) continue;
                                    const partnerSlot = context.timeSlots.find(s => s.id === partner.time_slot_id);
                                    if (!partnerSlot) continue;

                                    const nextTargetSlot = sortedSlots.find(s => s.slot_order === targetSlot.slot_order + 1);
                                    if (nextTargetSlot && nextTargetSlot.slot_type !== 'break' && !scheduledOrders.has(nextTargetSlot.slot_order)) {
                                        // Safely remove both entries by reference using filter
                                        const filteredWithout = newEntries.filter(e => e !== candidate && e !== partner);
                                        const prop1 = { ...candidate, time_slot_id: targetSlot.id };
                                        const prop2 = { ...partner, time_slot_id: nextTargetSlot.id };

                                        newEntries.splice(0, newEntries.length, ...filteredWithout);
                                        if (this.conflictEngine.validateAssignment(prop1).valid && this.conflictEngine.validateAssignment(prop2).valid) {
                                            newEntries.push(prop1, prop2);
                                            changed = true;
                                            break;
                                        } else {
                                            // Rollback
                                            newEntries.splice(0, newEntries.length, ...filteredWithout, candidate, partner);
                                        }
                                    }
                                } else {
                                    // Guard: never shift full-online section entries to a pre-lunch slot (unless explicitly preferred there).
                                    // Never pull 1 entry of a 2-slot day across Lunch Break.
                                    if (isOnlineSection(candidate.section_id) && !isOnlineSlot(targetSlot) && !isSlotPreferredForType(candidate.teacher_id, day.id, targetSlot.id, false, candidate.subject_id, candidate.section_id)) continue;
                                    if (wouldSplitTwoSlotAcrossLunch(sec.id, day.id, candidate, targetSlot.slot_order)) continue;

                                    const candIndex = newEntries.indexOf(candidate);
                                    newEntries.splice(candIndex, 1);
                                    const prop = { ...candidate, time_slot_id: targetSlot.id };
                                    if (this.conflictEngine.validateAssignment(prop).valid) {
                                        newEntries.push(prop);
                                        changed = true;
                                        break;
                                    } else {
                                        newEntries.push(candidate);
                                    }
                                }
                            }
                            if (changed) break;
                        }
                    }
                }
            }
        };

        compactAndEliminateGaps();

        // 5. Second-pass aggressive Pack-Left:
        // After gap elimination, do one more sweep to push ALL classes to the earliest possible slot on their day.
        // This ensures no section starts its day at slot 4 when slots 1,2,3 are free for them.
        const packLeft = () => {
            const sortedSlotsForPack = [...validSlots].sort((a, b) => a.slot_order - b.slot_order);
            let changed = true;
            let passes = 0;
            while (changed && passes < 20) {
                changed = false;
                passes++;
                for (const day of validDays) {
                    for (const [secId, sec] of context.sections.entries()) {
                        // Get all entries for this section on this day, sorted by current slot order
                        const secEnts = newEntries
                            .filter(e => e.section_id === sec.id && e.day_id === day.id)
                            .sort((a, b) => {
                                const sa = context.timeSlots.find(s => s.id === a.time_slot_id)?.slot_order || 0;
                                const sb = context.timeSlots.find(s => s.id === b.time_slot_id)?.slot_order || 0;
                                return sa - sb;
                            });
                        if (secEnts.length === 0) continue;

                        // For each class (from earliest to latest), try to move it to an earlier free slot
                        for (const entry of secEnts) {
                            if (entry.isLibrary || entry.isRemedial || entry.isSelfLearning || entry.isShared || entry.isParallelElective) continue;
                            const currSlot = context.timeSlots.find(s => s.id === entry.time_slot_id);
                            if (!currSlot) continue;

                            // Skip lab pairs - process only the first slot of the pair
                            if (entry.lab_group_id) {
                                const partner = newEntries.find(e => e.lab_group_id === entry.lab_group_id && e !== entry);
                                if (!partner) continue;
                                const partnerSlot = context.timeSlots.find(s => s.id === partner.time_slot_id);
                                if (!partnerSlot || partnerSlot.slot_order < currSlot.slot_order) continue; // Process only the first of the pair

                                // Try to find an earlier consecutive pair of slots
                                for (const target1 of sortedSlotsForPack) {
                                    if (target1.slot_order >= currSlot.slot_order) break;
                                    if (isBreakOrder(target1.slot_order) || target1.slot_type === 'break') continue;
                                    const target2 = sortedSlotsForPack.find(s => s.slot_order === target1.slot_order + 1);
                                    if (!target2 || isBreakOrder(target2.slot_order) || target2.slot_type === 'break') continue;

                                    // Check that target slots are free for this section
                                    const sectionBusy = newEntries.some(e =>
                                        e !== entry && e !== partner &&
                                        e.section_id === sec.id && e.day_id === day.id &&
                                        (e.time_slot_id === target1.id || e.time_slot_id === target2.id)
                                    );
                                    if (sectionBusy) continue;

                                    // Safely remove both entries by reference using filter
                                    const filteredWithout = newEntries.filter(e => e !== entry && e !== partner);
                                    const prop1 = { ...entry, time_slot_id: target1.id };
                                    const prop2 = { ...partner, time_slot_id: target2.id };

                                    // Validate against state without these entries
                                    const savedEntries = newEntries.splice(0, newEntries.length, ...filteredWithout);
                                    const v1 = this.conflictEngine.validateAssignment(prop1);
                                    if (v1.valid) {
                                        newEntries.push(prop1);
                                        const v2 = this.conflictEngine.validateAssignment(prop2);
                                        if (v2.valid) {
                                            newEntries.push(prop2);
                                            entry.time_slot_id = target1.id;
                                            partner.time_slot_id = target2.id;
                                            changed = true;
                                            break;
                                        } else {
                                            // Rollback: restore original entries
                                            newEntries.splice(0, newEntries.length, ...filteredWithout, entry, partner);
                                        }
                                    } else {
                                        // Rollback
                                        newEntries.splice(0, newEntries.length, ...filteredWithout, entry, partner);
                                    }
                                }
                            } else {
                                // Theory class: try to move to an earlier free slot
                                for (const target of sortedSlotsForPack) {
                                    if (target.slot_order >= currSlot.slot_order) break;
                                    if (isBreakOrder(target.slot_order) || target.slot_type === 'break') continue;

                                    // Guard: don't pull an online/NPTEL entry to a pre-lunch slot (unless explicitly preferred there),
                                    // and don't break a same-side 2-slot day across Lunch Break.
                                    if (entry.is_online === 1 && !isOnlineSlot(target) && !isSlotPreferredForType(entry.teacher_id, day.id, target.id, false, entry.subject_id, entry.section_id)) continue;
                                    if (wouldSplitTwoSlotAcrossLunch(sec.id, day.id, entry, target.slot_order)) continue;

                                    // Check that target slot is free for this section
                                    const sectionBusy = newEntries.some(e =>
                                        e !== entry &&
                                        e.section_id === sec.id && e.day_id === day.id &&
                                        e.time_slot_id === target.id
                                    );
                                    if (sectionBusy) continue;

                                    const idx = newEntries.indexOf(entry);
                                    if (idx === -1) continue;
                                    newEntries.splice(idx, 1);

                                    const prop = { ...entry, time_slot_id: target.id };
                                    const v = this.conflictEngine.validateAssignment(prop);
                                    if (v.valid) {
                                        newEntries.push(prop);
                                        entry.time_slot_id = target.id;
                                        changed = true;
                                        break;
                                    } else {
                                        newEntries.push(entry);
                                    }
                                }
                            }
                        }
                    }
                }
            }
        };

        compactAndEliminateGaps();

        const perfectDayCompaction = () => {
            const validOrders = validSlots.filter(s => s.slot_type !== 'break').map(s => s.slot_order).sort((a, b) => a - b);

            for (const day of validDays) {
                for (const [, sec] of context.sections.entries()) {
                    const allDayEntries = newEntries.filter(e => e.section_id === sec.id && e.day_id === day.id);
                    const partnerIdsForPin = sec.merge_group_id
                        ? Array.from(context.sections.values()).filter(ps => ps.merge_group_id === sec.merge_group_id && ps.id !== sec.id).map(ps => ps.id)
                        : [];
                    const isPairedPartnerLabEntry = (entry) => {
                        if (!entry?.lab_group_id || partnerIdsForPin.length === 0) return false;
                        return partnerIdsForPin.some(pid =>
                            newEntries.some(pe => pe.section_id === pid && pe.day_id === day.id && pe.time_slot_id === entry.time_slot_id && Boolean(pe.lab_group_id))
                        );
                    };
                    const pinnedOrders = new Set(
                        allDayEntries
                            .filter(e => e.isShared || e.isParallelElective || e.isLibrary || e.isRemedial || e.isSelfLearning || isEntryPinnedByPreference(e) || isPairedPartnerLabEntry(e))
                            .map(e => context.timeSlots.find(s => s.id === e.time_slot_id)?.slot_order)
                            .filter(Boolean)
                    );
                    let secEntries = allDayEntries.filter(e => !e.isShared && !e.isParallelElective && !e.isLibrary && !e.isRemedial && !e.isSelfLearning && !isEntryPinnedByPreference(e) && !isPairedPartnerLabEntry(e));
                    if (secEntries.length <= 1 && pinnedOrders.size === 0) continue;
                    if (secEntries.length === 0) continue;

                    // Sort entries by their current slot order to maintain relative sequence
                    secEntries.sort((a, b) => {
                        const sA = context.timeSlots.find(s => s.id === a.time_slot_id)?.slot_order || 0;
                        const sB = context.timeSlots.find(s => s.id === b.time_slot_id)?.slot_order || 0;
                        return sA - sB;
                    });

                    const availableOrders = validOrders.filter(o => !pinnedOrders.has(o));
                    const numClasses = secEntries.length;
                    if (availableOrders.length < numClasses) continue;

                    // Generate all possible contiguous sequences in availableOrders that have zero gaps even with pinnedOrders
                    const possibleSequences = [];
                    for (let i = 0; i <= availableOrders.length - numClasses; i++) {
                        const seq = availableOrders.slice(i, i + numClasses);

                        // Check combined span has zero internal gaps AND 2-slot days never split across Lunch Break
                        const combinedOrders = [...pinnedOrders, ...seq].sort((a, b) => a - b);
                        const cMin = combinedOrders[0];
                        const cMax = combinedOrders[combinedOrders.length - 1];
                        const hasCombinedGap = validOrders.some(o => o > cMin && o < cMax && !combinedOrders.includes(o));
                        if (hasCombinedGap) continue;
                        if (combinedOrders.length === 2 && isTwoSlotSplitAcrossLunch(combinedOrders)) continue;

                        // Rule: If sequence contains a lab, the lab must fall on a valid lab window (1,2 / 3,4 / 6,7 / 8,9)
                        let labValid = true;
                        for (let j = 0; j < numClasses; j++) {
                            const entry = secEntries[j];
                            if (entry.lab_group_id) {
                                const partnerIdx = secEntries.findIndex(e => e.lab_group_id === entry.lab_group_id && e !== entry);
                                if (partnerIdx === -1) continue;
                                if (Math.abs(partnerIdx - j) !== 1) { labValid = false; break; }
                                const firstIdx = Math.min(j, partnerIdx);
                                const firstOrder = seq[firstIdx];
                                const secondOrder = seq[Math.max(j, partnerIdx)];
                                if (secondOrder - firstOrder !== 1) { labValid = false; break; }
                                if (!validLabStartOrders.includes(firstOrder)) { labValid = false; break; }
                            }
                            if (entry.is_online === 1) {
                                const targetSlot = validSlots.find(s => s.slot_order === seq[j]);
                                if (targetSlot && !isOnlineSlot(targetSlot)) { labValid = false; break; }
                            }
                        }

                        if (labValid) possibleSequences.push(seq);
                    }

                    // Check if current combined assignment is already gap-free (and not a 2-slot cross-lunch split)
                    const currentCombined = allDayEntries.map(e => context.timeSlots.find(s => s.id === e.time_slot_id)?.slot_order).filter(Boolean).sort((a, b) => a - b);
                    const curMin = currentCombined[0];
                    const curMax = currentCombined[currentCombined.length - 1];
                    const currentlyHasGap = validOrders.some(o => o > curMin && o < curMax && !currentCombined.includes(o));
                    const currentlyLunchSplit2 = isTwoSlotSplitAcrossLunch(currentCombined);
                    if (!currentlyHasGap && !currentlyLunchSplit2) continue; // Already perfect!

                    // Try to map to one of the possible sequences
                    for (const seq of possibleSequences) {
                        const filteredWithout = newEntries.filter(e => !secEntries.includes(e));
                        const proposedEntries = secEntries.map((e, idx) => {
                            const targetSlot = validSlots.find(s => s.slot_order === seq[idx]);
                            return { ...e, time_slot_id: targetSlot.id };
                        });

                        // Validate all proposed entries sequentially (falling back to alternate same-building rooms if home room is busy)
                        newEntries.splice(0, newEntries.length, ...filteredWithout);
                        this.conflictEngine.updateContext(newEntries);
                        let allValid = true;
                        for (const prop of proposedEntries) {
                            let placedProp = this.conflictEngine.validateAssignment(prop).valid;
                            if (!placedProp && !prop.lab_group_id && prop.is_online !== 1) {
                                const candRooms = listMoveCandidateRoomIds(
                                    sec,
                                    'theory',
                                    prop.subject_id,
                                    prop.teacher_id,
                                    sec.student_strength || 30,
                                    prop.room_id,
                                    true
                                );
                                for (const altRoomId of candRooms) {
                                    if (altRoomId === prop.room_id) continue;
                                    const altProp = { ...prop, room_id: altRoomId };
                                    if (this.conflictEngine.validateAssignment(altProp).valid) {
                                        prop.room_id = altRoomId;
                                        placedProp = true;
                                        break;
                                    }
                                }
                            }
                            if (!placedProp) {
                                allValid = false;
                                break;
                            }
                            newEntries.push(prop);
                            this.conflictEngine.updateContext(newEntries);
                        }

                        if (allValid) {
                            // Success! The entire block is now contiguous.
                            break;
                        } else {
                            // Rollback
                            newEntries.splice(0, newEntries.length, ...filteredWithout, ...secEntries);
                            this.conflictEngine.updateContext(newEntries);
                        }
                    }
                }
            }
        };

        perfectDayCompaction();
        // 6. Advanced Gap Compression & N/A Floating Room Allocation (Post-Processing V2)
        const compressGapsAndOptimize = () => {
            if (!validSlots || validSlots.length === 0) return;
            const sortedValidSlots = [...validSlots].sort((a, b) => a.slot_order - b.slot_order);

            const getSlotByOrder = (order) => sortedValidSlots.find(s => s.slot_order === order);
            const getOrder = (slotId) => {
                const s = sortedValidSlots.find(s => s.id === slotId);
                return s ? s.slot_order : -1;
            };

            let iteration = 0;
            const MAX_ITERATIONS = 5;
            let totalShifted = 0;

            const findAvailableRoom = (entry, targetSlotIds, minCapacity) => {
                const alloc = context.allocationsList.find(a => a.section_id === entry.section_id && a.subject_id === entry.subject_id);
                if (alloc && alloc.room_id) return null; // DO NOT float rooms that have explicit overrides

                const isLab = alloc && (alloc.allocation_type === 'lab' || alloc.subject_type === 'lab' || alloc.p_credit > 0);
                let reqDeptId = null;
                let requiredBuildingId = null;
                const section = context.sections.get(entry.section_id);
                if (section && section.building_id) {
                    requiredBuildingId = section.building_id;
                }

                if (isLab) {
                    reqDeptId = section ? section.department_id : null;
                    if (alloc && alloc.conduct_in_teacher_dept) {
                        const teacher = context.teachers.get(alloc.teacher_id);
                        if (teacher && teacher.department_id) reqDeptId = teacher.department_id;
                    }
                }

                const targetDept = isLab ? reqDeptId : (section ? section.department_id : null);
                const candidates = Array.from(context.rooms.values()).filter(r => {
                    if (r.room_type === 'office') return false;
                    if (Number(r.is_office) === 1 && !isLab) return false;
                    if (requiredBuildingId && r.building_id !== requiredBuildingId) return false;
                    if (isLab && r.room_type !== 'lab') return false;
                    if (!isLab && r.room_type === 'lab') return false;
                    if (targetDept) {
                        const rDepts = Array.isArray(r.department_ids) && r.department_ids.length > 0 ? r.department_ids.map(Number) : (r.department_id ? [Number(r.department_id)] : []);
                        if (rDepts.length > 0 && !rDepts.includes(Number(targetDept))) return false;
                    }
                    if (r.capacity < minCapacity * 0.70) return false;
                    return true;
                });
                candidates.sort((a, b) => {
                    if (targetDept) {
                        const aDepts = Array.isArray(a.department_ids) && a.department_ids.length > 0 ? a.department_ids.map(Number) : (a.department_id ? [Number(a.department_id)] : []);
                        const bDepts = Array.isArray(b.department_ids) && b.department_ids.length > 0 ? b.department_ids.map(Number) : (b.department_id ? [Number(b.department_id)] : []);
                        const aOwn = aDepts.includes(Number(targetDept)) ? 0 : 1;
                        const bOwn = bDepts.includes(Number(targetDept)) ? 0 : 1;
                        if (aOwn !== bOwn) return aOwn - bOwn;
                    }
                    return a.capacity - b.capacity;
                });

                for (const room of candidates) {
                    const tempId = entry.room_id;
                    entry.room_id = room.id;

                    let validBlock = true;
                    for (const tSlot of targetSlotIds) {
                        entry.time_slot_id = tSlot;
                        this.conflictEngine.updateContext(newEntries);
                        if (!this.conflictEngine.validateAssignment(entry).valid) {
                            validBlock = false;
                            break;
                        }
                    }
                    if (validBlock) return room.id;
                    entry.room_id = tempId;
                }
                return null;
            };

            while (iteration < MAX_ITERATIONS) {
                let shiftedThisPass = 0;
                let swappedThisPass = 0;

                for (const [, sec] of context.sections.entries()) {
                    for (const day of validDays) {
                        // Ignore isShared / special blocks here so they are not moved independently, breaking synchronization
                        const allDaySecEntries = newEntries.filter(e => e.section_id === sec.id && e.day_id === day.id);
                        const secEntries = allDaySecEntries.filter(e => !e.isLibrary && !e.isRemedial && !e.isSelfLearning && !e.isShared && !e.isParallelElective);
                        if (secEntries.length === 0 || allDaySecEntries.length < 2) continue;

                        const sessionGroups = new Map();
                        for (const e of secEntries) {
                            const sid = e.lab_group_id || (e.time_slot_id + '_' + e.subject_id);
                            if (!sessionGroups.has(sid)) sessionGroups.set(sid, []);
                            sessionGroups.get(sid).push(e);
                        }

                        const sessions = Array.from(sessionGroups.values());
                        sessions.sort((a, b) => {
                            const minA = Math.min(...a.map(e => getOrder(e.time_slot_id)));
                            const minB = Math.min(...b.map(e => getOrder(e.time_slot_id)));
                            return minB - minA;
                        });

                        for (const group of sessions) {
                            const allOrders = allDaySecEntries.map(e => getOrder(e.time_slot_id));
                            const minDayOrder = Math.min(...allOrders);

                            const groupOrders = group.map(e => getOrder(e.time_slot_id));
                            const groupMinOrder = Math.min(...groupOrders);
                            const groupSize = group.length;
                            const isLabGroup = group.some(g => Boolean(g.lab_group_id));
                            const isOnlineGroup = group.some(g => g.is_online === 1);

                            if (group.some(g => isEntryPinnedByPreference(g))) continue;
                            if (groupMinOrder <= minDayOrder) continue;

                            for (let startOrder = minDayOrder; startOrder <= groupMinOrder - 1; startOrder++) {
                                if (isLabGroup && !validLabStartOrders.includes(startOrder)) continue;
                                if (groupSize === 1 && wouldSplitTwoSlotAcrossLunch(sec.id, day.id, group[0], startOrder)) continue;
                                let canFit = true;
                                const targetSlots = [];

                                for (let offset = 0; offset < groupSize; offset++) {
                                    const checkOrder = startOrder + offset;
                                    if (isBreakOrder(checkOrder)) { canFit = false; break; }
                                    if (allOrders.includes(checkOrder)) { canFit = false; break; }
                                    const s = getSlotByOrder(checkOrder);
                                    if (!s || s.slot_type === 'break') { canFit = false; break; }
                                    if (isOnlineGroup && !isOnlineSlot(s)) { canFit = false; break; }
                                    targetSlots.push(s.id);
                                }
                                if (!canFit) continue;

                                let allValid = true;
                                const backups = group.map(e => ({ id: e.time_slot_id, room: e.room_id }));
                                group.sort((a, b) => getOrder(a.time_slot_id) - getOrder(b.time_slot_id));

                                for (let j = 0; j < groupSize; j++) {
                                    group[j].time_slot_id = targetSlots[j];
                                }
                                this.conflictEngine.updateContext(newEntries);

                                let reqSwap = false;
                                let reqFloating = false;

                                for (let j = 0; j < groupSize; j++) {
                                    const val = this.conflictEngine.validateAssignment(group[j], group[j]);
                                    if (!val.valid) {
                                        allValid = false;
                                        if (val.reason && val.reason.includes('Teacher')) reqSwap = true;
                                        if (val.reason && val.reason.includes('Room')) reqFloating = true;
                                    }
                                }

                                if (allValid) {
                                    shiftedThisPass += groupSize;
                                    break;
                                } else if (reqFloating && !reqSwap) {
                                    const newRoomId = findAvailableRoom(group[0], targetSlots, sec.student_strength || 30);
                                    if (newRoomId) {
                                        group.forEach(g => g.room_id = newRoomId);
                                        shiftedThisPass += groupSize;
                                        break;
                                    }
                                } else if (reqSwap && groupSize === 1) {
                                    const entry = group[0];
                                    const blockingEntry = newEntries.find(e => e.teacher_id === entry.teacher_id && e.day_id === day.id && e.time_slot_id === targetSlots[0] && e.section_id !== entry.section_id);

                                    if (blockingEntry && !blockingEntry.isShared && !blockingEntry.isParallelElective) {
                                        const sectionBClash = newEntries.find(e =>
                                            e.section_id === blockingEntry.section_id &&
                                            e.day_id === day.id &&
                                            e.time_slot_id === backups[0].id &&
                                            e !== blockingEntry
                                        );

                                        if (!sectionBClash) {
                                            const oldBlockerSlot = blockingEntry.time_slot_id;
                                            blockingEntry.time_slot_id = backups[0].id;
                                            this.conflictEngine.updateContext(newEntries);

                                            if (this.conflictEngine.validateAssignment(entry, entry).valid && this.conflictEngine.validateAssignment(blockingEntry, blockingEntry).valid) {
                                                swappedThisPass++;
                                                shiftedThisPass++;
                                                break;
                                            }
                                            blockingEntry.time_slot_id = oldBlockerSlot;
                                        }
                                    }
                                }

                                for (let j = 0; j < groupSize; j++) {
                                    group[j].time_slot_id = backups[j].id;
                                    group[j].room_id = backups[j].room;
                                }
                            }
                        }
                    }
                }
                totalShifted += shiftedThisPass;
                if (shiftedThisPass === 0 && swappedThisPass === 0) break;
                iteration++;
            }
            console.log(`[Gap Compression V2] Passed ${iteration} times. Shifted/Swapped ${totalShifted} classes.`);

            // Prefix Pull-Right: When leading morning slots are empty and a gap sits before afternoon classes,
            // shift the left prefix right by 1+ slots into the gap to eliminate the internal gap!
            let prefixRightClosed = 0;
            const nonBreakOrders = sortedValidSlots.filter(s => s.slot_type !== 'break').map(s => s.slot_order);
            for (const [, sec] of context.sections.entries()) {
                for (const day of validDays) {
                    for (let pass = 0; pass < 3; pass++) {
                        const allDayEntries = newEntries.filter(e => e.section_id === sec.id && e.day_id === day.id);
                        if (allDayEntries.length < 2) break;
                        const occOrders = allDayEntries.map(e => getOrder(e.time_slot_id)).filter(o => o > 0).sort((a, b) => a - b);
                        const minOrd = occOrders[0];
                        const maxOrd = occOrders[occOrders.length - 1];
                        const gapOrders = nonBreakOrders.filter(o => o > minOrd && o < maxOrd && !occOrders.includes(o));
                        if (gapOrders.length === 0) break;

                        const firstGapOrder = gapOrders[0];
                        const prefixEntries = allDayEntries
                            .filter(e => getOrder(e.time_slot_id) < firstGapOrder)
                            .sort((a, b) => getOrder(b.time_slot_id) - getOrder(a.time_slot_id)); // rightmost first

                        if (prefixEntries.length === 0) break;
                        if (prefixEntries.some(e => e.isShared || e.isParallelElective || e.isLibrary || e.isRemedial || e.isSelfLearning || e.lab_group_id || isEntryPinnedByPreference(e))) break;

                        // Only shift right if every prefix entry can advance to the next non-break slot cleanly
                        const targetByEntry = [];
                        let canShiftAll = true;
                        const nextValidOrder = (ord) => {
                            const idx = nonBreakOrders.indexOf(ord);
                            return (idx !== -1 && idx + 1 < nonBreakOrders.length) ? nonBreakOrders[idx + 1] : null;
                        };
                        for (const pe of prefixEntries) {
                            const curOrd = getOrder(pe.time_slot_id);
                            const nOrd = nextValidOrder(curOrd);
                            const tSlot = nOrd ? getSlotByOrder(nOrd) : null;
                            if (!tSlot || (nOrd !== firstGapOrder && occOrders.includes(nOrd) && !prefixEntries.some(x => getOrder(x.time_slot_id) === nOrd))) {
                                canShiftAll = false;
                                break;
                            }
                            targetByEntry.push({ entry: pe, oldSlot: pe.time_slot_id, oldRoom: pe.room_id, newSlot: tSlot.id });
                        }
                        if (!canShiftAll) break;

                        targetByEntry.forEach(t => { t.entry.time_slot_id = t.newSlot; });
                        this.conflictEngine.updateContext(newEntries);
                        let allValid = true;
                        for (const t of targetByEntry) {
                            const v = this.conflictEngine.validateAssignment(t.entry, t.entry);
                            if (!v.valid) {
                                if (v.reason && v.reason.includes('Room')) {
                                    const altRoom = findAvailableRoom(t.entry, [t.newSlot], sec.student_strength || 30);
                                    if (altRoom) {
                                        t.entry.room_id = altRoom;
                                        this.conflictEngine.updateContext(newEntries);
                                        if (this.conflictEngine.validateAssignment(t.entry, t.entry).valid) continue;
                                    }
                                }
                                allValid = false;
                                break;
                            }
                        }
                        if (allValid) {
                            prefixRightClosed++;
                        } else {
                            targetByEntry.forEach(t => { t.entry.time_slot_id = t.oldSlot; t.entry.room_id = t.oldRoom; });
                            this.conflictEngine.updateContext(newEntries);
                            break;
                        }
                    }
                }
            }
            if (prefixRightClosed > 0) console.log(`[Gap Compression V2] Closed ${prefixRightClosed} gap(s) via prefix right-shift.`);
        };

        const eliminateSparseSingleSlotDays = () => {
            if (!validSlots || validSlots.length === 0) return;
            const sortedValidSlots = [...validSlots].sort((a, b) => a.slot_order - b.slot_order);
            const getOrder = (slotId) => {
                const s = sortedValidSlots.find(s => s.id === slotId);
                return s ? s.slot_order : -1;
            };

            let sparseDaysFixed = 0;
            for (let pass = 0; pass < 4; pass++) {
                let fixedThisPass = 0;
                for (const [, sec] of context.sections.entries()) {
                    const totalRegularWeek = newEntries.filter(
                        e => e.section_id === sec.id && !e.isLibrary && !e.isRemedial && !e.isSelfLearning
                    ).length;
                    if (totalRegularWeek <= 1) continue; // Cannot avoid a 1-slot day if only 1 class exists all week

                    const dayCounts = validDays.map(day => {
                        const regs = newEntries.filter(
                            e => e.section_id === sec.id && e.day_id === day.id && !e.isLibrary && !e.isRemedial && !e.isSelfLearning
                        );
                        return { day, cnt: regs.length, regs };
                    });

                    const sparseDays = dayCounts.filter(dc => dc.cnt === 1);
                    if (sparseDays.length === 0) continue;

                    for (const sparse of sparseDays) {
                        // Re-verify still cnt === 1 after prior moves in this pass
                        const currentRegs = newEntries.filter(
                            e => e.section_id === sec.id && e.day_id === sparse.day.id && !e.isLibrary && !e.isRemedial && !e.isSelfLearning
                        );
                        if (currentRegs.length !== 1) continue;

                        const entryToMove = currentRegs[0];
                        if (entryToMove.isParallelElective || isEntryPinnedByPreference(entryToMove)) continue;
                        let moved = false;

                        // Strategy A: Consolidate this lone entry onto another active day (cnt === 1 first, then 2..5)
                        const destDays = validDays
                            .filter(d => d.id !== sparse.day.id)
                            .map(d => ({
                                day: d,
                                cnt: newEntries.filter(e => e.section_id === sec.id && e.day_id === d.id && !e.isLibrary && !e.isRemedial && !e.isSelfLearning).length
                            }))
                            .filter(dc => dc.cnt >= 1 && dc.cnt < 6)
                            .sort((a, b) => {
                                if (a.cnt === 1 && b.cnt !== 1) return -1;
                                if (b.cnt === 1 && a.cnt !== 1) return 1;
                                return a.cnt - b.cnt;
                            });

                        const secGroupId = sec.merge_group_id || null;
                        const relatedEntries = entryToMove.isShared
                            ? newEntries.filter(e =>
                                e.isShared &&
                                e.teacher_id === entryToMove.teacher_id &&
                                e.day_id === entryToMove.day_id &&
                                e.time_slot_id === entryToMove.time_slot_id &&
                                (secGroupId
                                    ? context.sections.get(e.section_id)?.merge_group_id === secGroupId
                                    : e.subject_id === entryToMove.subject_id)
                            )
                            : [entryToMove];

                        // Moving a shared slot must never leave any partner section with a 1-slot day or internal gap on sparse.day
                        let partnerOrigOk = true;
                        if (relatedEntries.length > 1) {
                            for (const re of relatedEntries) {
                                if (re.section_id === sec.id) continue;
                                const remPartner = newEntries.filter(
                                    e => e !== re && e.section_id === re.section_id && e.day_id === sparse.day.id && !e.isLibrary && !e.isRemedial && !e.isSelfLearning
                                );
                                if (remPartner.length === 1) { partnerOrigOk = false; break; }
                                if (remPartner.length >= 2) {
                                    const pOrds = remPartner.map(e => getOrder(e.time_slot_id)).sort((a, b) => a - b);
                                    if (sortedValidSlots.some(sl => !isBreakOrder(sl.slot_order) && sl.slot_order > pOrds[0] && sl.slot_order < pOrds[pOrds.length - 1] && !pOrds.includes(sl.slot_order))) {
                                        partnerOrigOk = false;
                                        break;
                                    }
                                }
                            }
                        }
                        if (!partnerOrigOk) continue;

                        for (const dest of destDays) {
                            if (moved) break;
                            if (relatedEntries.some(re => newEntries.some(e => e !== re && e.section_id === re.section_id && e.day_id === dest.day.id && e.subject_id === re.subject_id))) {
                                continue;
                            }
                            // Skip if moving a shared block would create a 1-slot day on a partner or exceed 6
                            const destDayOccOrders = newEntries
                                .filter(e => e.section_id === sec.id && e.day_id === dest.day.id)
                                .map(e => getOrder(e.time_slot_id))
                                .filter(o => o > 0);
                            const minDest = destDayOccOrders.length ? Math.min(...destDayOccOrders) : 1;
                            const maxDest = destDayOccOrders.length ? Math.max(...destDayOccOrders) : 1;

                            // Prefer slots adjacent to or between existing classes on dest.day
                            const candidateSlots = sortedValidSlots
                                .filter(s => !isBreakOrder(s.slot_order) && s.slot_type !== 'break')
                                .filter(s => !isOnlineSection(sec.id) || isOnlineSlot(s))
                                .filter(s => !relatedEntries.some(re =>
                                    newEntries.some(e => e !== re && e.section_id === re.section_id && e.day_id === dest.day.id && e.time_slot_id === s.id)
                                ))
                                .sort((a, b) => {
                                    const sameSideA = (destDayOccOrders.length === 1 && crossesLunchBreak(destDayOccOrders[0], a.slot_order)) ? 1 : 0;
                                    const sameSideB = (destDayOccOrders.length === 1 && crossesLunchBreak(destDayOccOrders[0], b.slot_order)) ? 1 : 0;
                                    if (sameSideA !== sameSideB) return sameSideA - sameSideB;
                                    const distA = destDayOccOrders.length ? Math.min(...destDayOccOrders.map(o => Math.abs(o - a.slot_order))) : a.slot_order;
                                    const distB = destDayOccOrders.length ? Math.min(...destDayOccOrders.map(o => Math.abs(o - b.slot_order))) : b.slot_order;
                                    const inSpanA = a.slot_order > minDest && a.slot_order < maxDest ? -1 : 0;
                                    const inSpanB = b.slot_order > minDest && b.slot_order < maxDest ? -1 : 0;
                                    if (inSpanA !== inSpanB) return inSpanA - inSpanB;
                                    return distA - distB || a.slot_order - b.slot_order;
                                });

                            for (const s of candidateSlots) {
                                const backups = relatedEntries.map(re => ({ day: re.day_id, slot: re.time_slot_id, room: re.room_id }));
                                relatedEntries.forEach(re => {
                                    re.day_id = dest.day.id;
                                    re.time_slot_id = s.id;
                                });
                                this.conflictEngine.updateContext(newEntries);

                                let allValid = true;
                                for (const re of relatedEntries) {
                                    const v = this.conflictEngine.validateAssignment(re, re);
                                    if (!v.valid) {
                                        if (v.reason && v.reason.includes('Room') && entryToMove.is_online !== 1) {
                                            if (entryToMove.isShared && relatedEntries.length > 1) {
                                                const combStr = relatedEntries.reduce((sum, x) => sum + (context.sections.get(x.section_id)?.student_strength || 0), 0) || 60;
                                                const shRoom = findRoom(relatedEntries, 'theory', dest.day.id, s.id, combStr, false, null, 1) ||
                                                    findRoom(relatedEntries, 'theory', dest.day.id, s.id, combStr, false, null, 0);
                                                if (shRoom) {
                                                    relatedEntries.forEach(x => { x.room_id = shRoom; });
                                                    this.conflictEngine.updateContext(newEntries);
                                                    if (relatedEntries.every(x => this.conflictEngine.validateAssignment(x, x).valid)) break;
                                                }
                                            } else {
                                                const altRoom = findLibraryRoom(dest.day.id, s.id, sec.student_strength || 30, sec.home_room_id, sec.building_id);
                                                if (altRoom) {
                                                    re.room_id = altRoom;
                                                    this.conflictEngine.updateContext(newEntries);
                                                    if (this.conflictEngine.validateAssignment(re, re).valid) continue;
                                                }
                                            }
                                        }
                                        allValid = false;
                                        break;
                                    }
                                }

                                if (allValid) {
                                    moved = true;
                                    fixedThisPass++;
                                    sparseDaysFixed++;
                                    break;
                                } else {
                                    relatedEntries.forEach((re, idx) => {
                                        re.day_id = backups[idx].day;
                                        re.time_slot_id = backups[idx].slot;
                                        re.room_id = backups[idx].room;
                                    });
                                    this.conflictEngine.updateContext(newEntries);
                                }
                            }
                        }

                        // Strategy B: If isolated slot couldn't move out, pull 1 compatible theory class FROM a fuller day (cnt >= 3) onto sparse.day
                        if (!moved) {
                            const heavyDays = validDays
                                .filter(d => d.id !== sparse.day.id)
                                .map(d => {
                                    const regs = newEntries.filter(
                                        e => e.section_id === sec.id && e.day_id === d.id && !e.isLibrary && !e.isRemedial && !e.isSelfLearning
                                    );
                                    return { day: d, cnt: regs.length, regs };
                                })
                                .filter(dc => dc.cnt >= 3)
                                .sort((a, b) => b.cnt - a.cnt);

                            const sparseSlotOrder = getOrder(entryToMove.time_slot_id);
                            const targetSlotsOnSparse = sortedValidSlots
                                .filter(s => !isBreakOrder(s.slot_order) && s.slot_type !== 'break' && s.id !== entryToMove.time_slot_id)
                                .filter(s => !newEntries.some(e => e.section_id === sec.id && e.day_id === sparse.day.id && e.time_slot_id === s.id))
                                .sort((a, b) => {
                                    const crossA = crossesLunchBreak(sparseSlotOrder, a.slot_order) ? 1 : 0;
                                    const crossB = crossesLunchBreak(sparseSlotOrder, b.slot_order) ? 1 : 0;
                                    if (crossA !== crossB) return crossA - crossB;
                                    return Math.abs(a.slot_order - sparseSlotOrder) - Math.abs(b.slot_order - sparseSlotOrder);
                                });

                            for (const heavy of heavyDays) {
                                if (moved) break;
                                const hOrders = heavy.regs.map(r => getOrder(r.time_slot_id));
                                const hMin = Math.min(...hOrders);
                                const hMax = Math.max(...hOrders);
                                const pullCandidates = heavy.regs
                                    .filter(r => !r.lab_group_id && !r.isShared && !r.isParallelElective && !isEntryPinnedByPreference(r))
                                    .sort((a, b) => {
                                        const ordA = getOrder(a.time_slot_id);
                                        const ordB = getOrder(b.time_slot_id);
                                        const edgeA = (ordA === hMin || ordA === hMax) ? 0 : 1;
                                        const edgeB = (ordB === hMin || ordB === hMax) ? 0 : 1;
                                        return edgeA - edgeB;
                                    });

                                for (const cand of pullCandidates) {
                                    if (moved) break;
                                    for (const s of targetSlotsOnSparse) {
                                        if (isOnlineSection(cand.section_id) && !isOnlineSlot(s)) continue;
                                        const oldD = cand.day_id;
                                        const oldS = cand.time_slot_id;
                                        const oldR = cand.room_id;
                                        cand.day_id = sparse.day.id;
                                        cand.time_slot_id = s.id;
                                        this.conflictEngine.updateContext(newEntries);
                                        let v = this.conflictEngine.validateAssignment(cand, cand);
                                        if (!v.valid && v.reason && v.reason.includes('Room') && cand.is_online !== 1) {
                                            const altRoom = findLibraryRoom(sparse.day.id, s.id, sec.student_strength || 30, sec.home_room_id, sec.building_id);
                                            if (altRoom) {
                                                cand.room_id = altRoom;
                                                this.conflictEngine.updateContext(newEntries);
                                                v = this.conflictEngine.validateAssignment(cand, cand);
                                            }
                                        }
                                        if (v.valid) {
                                            moved = true;
                                            fixedThisPass++;
                                            sparseDaysFixed++;
                                            break;
                                        }
                                        cand.day_id = oldD;
                                        cand.time_slot_id = oldS;
                                        cand.room_id = oldR;
                                        this.conflictEngine.updateContext(newEntries);
                                    }
                                }
                            }
                        }
                    }
                }
                if (fixedThisPass === 0) break;
            }
            console.log(`[Sparse Days V2] Eliminated ${sparseDaysFixed} isolated classes.`);
        };

        // 7. Assign Remedial (1/week) and Library (fill remaining gaps)


        const fillInternalGapsFromOtherDays = () => {
            if (!validSlots || validSlots.length === 0) return;
            const sortedValidSlots = [...validSlots].sort((a, b) => a.slot_order - b.slot_order);
            const getOrder = (slotId) => {
                const s = sortedValidSlots.find(s => s.id === slotId);
                return s ? s.slot_order : -1;
            };

            for (const [, sec] of context.sections.entries()) {
                for (const day of validDays) {
                    const secEntries = newEntries.filter(e => e.section_id === sec.id && e.day_id === day.id);
                    if (secEntries.length < 1) continue;

                    const orders = secEntries.map(e => getOrder(e.time_slot_id));
                    const minOrder = Math.min(...orders);
                    const maxOrder = Math.max(...orders);

                    const gaps = [];
                    for (let order = minOrder + 1; order < maxOrder; order++) {
                        if (isBreakOrder(order)) continue;
                        if (!orders.includes(order)) {
                            const slot = sortedValidSlots.find(s => s.slot_order === order);
                            if (slot) gaps.push(slot);
                        }
                    }

                    if (gaps.length === 0) continue;

                    const otherDays = validDays.filter(d => d.id !== day.id);

                    for (const gapSlot of gaps) {
                        let filled = false;

                        const otherDayStats = otherDays.map(d => {
                            const entries = newEntries.filter(e => e.section_id === sec.id && e.day_id === d.id && !e.isLibrary && !e.isRemedial && !e.isSelfLearning);
                            return { day: d, entries, count: entries.length };
                        }).filter(st => st.count >= 3 || st.count === 1) // Never turn a 2-class day into a 1-class day
                            .sort((a, b) => (a.count === 1 ? -1 : b.count === 1 ? 1 : b.count - a.count));

                        for (const stat of otherDayStats) {
                            if (filled) break;
                            if (stat.count === 0) continue;

                            const eOrders = stat.entries.map(e => getOrder(e.time_slot_id));
                            const eMin = Math.min(...eOrders);
                            const eMax = Math.max(...eOrders);

                            const candidatesToMove = stat.entries.filter(e => {
                                const ord = getOrder(e.time_slot_id);
                                return ord === eMin || ord === eMax;
                            });

                            for (const candidate of candidatesToMove) {
                                if (candidate.lab_group_id || candidate.isParallelElective || isEntryPinnedByPreference(candidate)) continue;

                                const secGroupId = sec.merge_group_id || null;
                                const relatedEntries = candidate.isShared
                                    ? newEntries.filter(e =>
                                        e.isShared &&
                                        e.teacher_id === candidate.teacher_id &&
                                        e.day_id === candidate.day_id &&
                                        e.time_slot_id === candidate.time_slot_id &&
                                        (secGroupId
                                            ? context.sections.get(e.section_id)?.merge_group_id === secGroupId
                                            : e.subject_id === candidate.subject_id)
                                    )
                                    : [candidate];

                                let canMoveAll = true;
                                for (const re of relatedEntries) {
                                    const occupied = newEntries.some(e => e !== re && e.section_id === re.section_id && e.day_id === day.id && e.time_slot_id === gapSlot.id);
                                    if (occupied) { canMoveAll = false; break; }
                                    if (newEntries.some(e => e !== re && e.section_id === re.section_id && e.day_id === day.id && e.subject_id === re.subject_id)) {
                                        canMoveAll = false; break;
                                    }
                                    if (re.section_id !== sec.id) {
                                        const remPartner = newEntries.filter(
                                            e => e !== re && e.section_id === re.section_id && e.day_id === stat.day.id && !e.isLibrary && !e.isRemedial && !e.isSelfLearning
                                        );
                                        if (remPartner.length === 1) { canMoveAll = false; break; }
                                        if (remPartner.length >= 2) {
                                            const pOrds = remPartner.map(e => getOrder(e.time_slot_id)).sort((a, b) => a - b);
                                            if (sortedValidSlots.some(sl => !isBreakOrder(sl.slot_order) && sl.slot_order > pOrds[0] && sl.slot_order < pOrds[pOrds.length - 1] && !pOrds.includes(sl.slot_order))) {
                                                canMoveAll = false; break;
                                            }
                                        }
                                    }
                                }

                                if (!canMoveAll) continue;

                                const backups = relatedEntries.map(re => ({ day: re.day_id, slot: re.time_slot_id, room: re.room_id }));

                                relatedEntries.forEach(re => {
                                    re.day_id = day.id;
                                    re.time_slot_id = gapSlot.id;
                                });

                                this.conflictEngine.updateContext(newEntries);

                                let allValid = true;
                                for (const re of relatedEntries) {
                                    const v = this.conflictEngine.validateAssignment(re, re);
                                    if (!v.valid) {
                                        if (v.reason && v.reason.includes('Room') && candidate.is_online !== 1) {
                                            if (candidate.isShared && relatedEntries.length > 1) {
                                                const combStr = relatedEntries.reduce((sum, x) => sum + (context.sections.get(x.section_id)?.student_strength || 0), 0) || 60;
                                                const shRoom = findRoom(relatedEntries, 'theory', day.id, gapSlot.id, combStr, false, null, 1) ||
                                                    findRoom(relatedEntries, 'theory', day.id, gapSlot.id, combStr, false, null, 0);
                                                if (shRoom) {
                                                    relatedEntries.forEach(x => { x.room_id = shRoom; });
                                                    this.conflictEngine.updateContext(newEntries);
                                                    if (relatedEntries.every(x => this.conflictEngine.validateAssignment(x, x).valid)) break;
                                                }
                                            } else {
                                                const altRoom = findRoom(
                                                    { section_id: re.section_id, subject_id: re.subject_id, teacher_id: re.teacher_id },
                                                    'theory', day.id, gapSlot.id, sec.student_strength || 30, false, null, 1
                                                );
                                                if (altRoom) {
                                                    re.room_id = altRoom;
                                                    this.conflictEngine.updateContext(newEntries);
                                                    if (this.conflictEngine.validateAssignment(re, re).valid) continue;
                                                }
                                            }
                                        }
                                        allValid = false;
                                        break;
                                    }
                                }

                                if (allValid) {
                                    filled = true;
                                    break;
                                } else {
                                    relatedEntries.forEach((re, idx) => {
                                        re.day_id = backups[idx].day;
                                        re.time_slot_id = backups[idx].slot;
                                        re.room_id = backups[idx].room;
                                    });
                                    this.conflictEngine.updateContext(newEntries);
                                }
                            }
                        }
                    }

                    // Strategy B: If internal gaps remain (e.g. P1 .. gap .. P4..P9), try relocating an isolated outer edge class
                    // to another day where it attaches cleanly without creating a 1-slot day or gap
                    const postOrders = newEntries
                        .filter(e => e.section_id === sec.id && e.day_id === day.id)
                        .map(e => getOrder(e.time_slot_id))
                        .filter(o => o > 0);
                    if (postOrders.length >= 3) {
                        const pMin = Math.min(...postOrders);
                        const pMax = Math.max(...postOrders);
                        const nextAfterMin = sortedValidSlots.find(s => !isBreakOrder(s.slot_order) && s.slot_order > pMin)?.slot_order;
                        const prevBeforeMax = [...sortedValidSlots].reverse().find(s => !isBreakOrder(s.slot_order) && s.slot_order < pMax)?.slot_order;
                        const edgeOrders = [];
                        if (nextAfterMin && !postOrders.includes(nextAfterMin)) edgeOrders.push(pMin);
                        if (prevBeforeMax && !postOrders.includes(prevBeforeMax)) edgeOrders.push(pMax);

                        for (const edgeOrd of edgeOrders) {
                            const edgeEntry = newEntries.find(
                                e => e.section_id === sec.id && e.day_id === day.id && getOrder(e.time_slot_id) === edgeOrd &&
                                    !e.lab_group_id && !e.isShared && !e.isParallelElective && !e.isLibrary && !e.isRemedial && !e.isSelfLearning && !isEntryPinnedByPreference(e)
                            );
                            if (!edgeEntry) continue;

                            let movedOut = false;
                            for (const destDay of otherDays) {
                                if (movedOut) break;
                                const destRegs = newEntries.filter(e => e.section_id === sec.id && e.day_id === destDay.id);
                                if (destRegs.length === 0 || destRegs.length >= 6) continue;
                                const destOrders = destRegs.map(e => getOrder(e.time_slot_id)).filter(o => o > 0);
                                const candSlots = sortedValidSlots
                                    .filter(s => !isBreakOrder(s.slot_order) && s.slot_type !== 'break' && !destOrders.includes(s.slot_order))
                                    .filter(s => !isOnlineSection(edgeEntry.section_id) || isOnlineSlot(s))
                                    .filter(s => destOrders.some(o => Math.abs(o - s.slot_order) === 1 || (isBreakOrder(Math.round((o + s.slot_order) / 2)) && Math.abs(o - s.slot_order) === 2)))
                                    .sort((a, b) => a.slot_order - b.slot_order);

                                for (const s of candSlots) {
                                    const oldD = edgeEntry.day_id, oldS = edgeEntry.time_slot_id, oldR = edgeEntry.room_id;
                                    edgeEntry.day_id = destDay.id;
                                    edgeEntry.time_slot_id = s.id;
                                    this.conflictEngine.updateContext(newEntries);
                                    let v = this.conflictEngine.validateAssignment(edgeEntry, edgeEntry);
                                    if (!v.valid && v.reason && v.reason.includes('Room') && edgeEntry.is_online !== 1) {
                                        const altRoom = findRoom(
                                            { section_id: sec.id, subject_id: edgeEntry.subject_id, teacher_id: edgeEntry.teacher_id },
                                            'theory', destDay.id, s.id, sec.student_strength || 30, false, null, 1
                                        );
                                        if (altRoom) {
                                            edgeEntry.room_id = altRoom;
                                            this.conflictEngine.updateContext(newEntries);
                                            v = this.conflictEngine.validateAssignment(edgeEntry, edgeEntry);
                                        }
                                    }
                                    if (v.valid) {
                                        movedOut = true;
                                        break;
                                    }
                                    edgeEntry.day_id = oldD; edgeEntry.time_slot_id = oldS; edgeEntry.room_id = oldR;
                                    this.conflictEngine.updateContext(newEntries);
                                }
                            }
                        }
                    }
                }
            }
        };
        fillInternalGapsFromOtherDays();

        const assignLibrary = () => {
            if (!context.librarySubjectId || !context.dummyTeacherId) return;
            const sortedValidSlots = [...validSlots].sort((a, b) => a.slot_order - b.slot_order);
            const getOrder = (slotId) => {
                const s = sortedValidSlots.find(s => s.id === slotId);
                return s ? s.slot_order : -1;
            };

            // 1. Clean up any pre-reserved morning Library that landed on a day where the section ended up with 0 regular classes
            for (let i = newEntries.length - 1; i >= 0; i--) {
                const e = newEntries[i];
                if (!e.isLibrary) continue;
                const hasRegularOnDay = newEntries.some(
                    other => other.section_id === e.section_id && other.day_id === e.day_id && !other.isLibrary && !other.isRemedial && !other.isSelfLearning
                );
                if (!hasRegularOnDay) {
                    newEntries.splice(i, 1);
                }
            }

            // 2. Place Library for all remaining groups (Last-Slot ~50% + any low-load or unplaced morning groups)
            validDays.forEach((day, dayIdx) => {
                const dayName = (day.name || '').toLowerCase();
                const morningSet = preferredMorningLibGroupsByDay.get(day.id) || new Set();
                const pendingGroups = [];

                for (const [groupId, secsInGroup] of groupedLibSections.entries()) {
                    const libWindows = getLibraryWindowsForDay(secsInGroup, dayName);
                    if (libWindows.length === 0) continue;

                    const secIds = secsInGroup.map(s => s.id);
                    const alreadyHasLib = newEntries.some(e =>
                        secIds.includes(e.section_id) &&
                        e.day_id === day.id &&
                        (e.isLibrary || e.subject_id === context.librarySubjectId)
                    ) || (context.timetable && context.timetable.some(e =>
                        secIds.includes(e.section_id) &&
                        e.day_id === day.id &&
                        (e.isLibrary || e.subject_id === context.librarySubjectId)
                    ));
                    if (alreadyHasLib) continue;

                    // Only place Library on days where this group actually has regular classes
                    const hasRegularClasses = newEntries.some(e =>
                        secIds.includes(e.section_id) && e.day_id === day.id && !e.isLibrary && !e.isRemedial && !e.isSelfLearning
                    );
                    if (!hasRegularClasses) continue;

                    pendingGroups.push({ groupId, secsInGroup, libWindows });
                }

                // Total library groups on this day (already placed morning + pending)
                const alreadyMorningCount = morningSet.size;
                const totalWithLibToday = alreadyMorningCount + pendingGroups.length;
                const remainingMorningQuota = Math.max(0, Math.floor(totalWithLibToday / 2) - alreadyMorningCount);
                let extraMorningPlaced = 0;

                // Sort deterministically rotated by dayIdx
                pendingGroups.sort((a, b) => String(a.secsInGroup[0]?.section_name || a.groupId).localeCompare(String(b.secsInGroup[0]?.section_name || b.groupId)));
                if (pendingGroups.length > 0 && dayIdx > 0) {
                    const shift = dayIdx % pendingGroups.length;
                    pendingGroups.push(...pendingGroups.splice(0, shift));
                }

                for (const { groupId, secsInGroup, libWindows } of pendingGroups) {
                    const occupiedSlotIds = new Set();
                    for (const sec of secsInGroup) {
                        newEntries.filter(e => e.section_id === sec.id && e.day_id === day.id)
                            .forEach(e => occupiedSlotIds.add(e.time_slot_id));
                        if (context.timetable) {
                            context.timetable.filter(e => e.section_id === sec.id && e.day_id === day.id)
                                .forEach(e => occupiedSlotIds.add(e.time_slot_id));
                        }
                    }

                    // Never overload a day beyond 6 slots when adding optional Library (avoid 7-8/8 full-day burn-out)
                    if (occupiedSlotIds.size >= 6) continue;

                    const freeSlots = sortedValidSlots.filter(s =>
                        !isBreakOrder(s.slot_order) &&
                        s.slot_type !== 'break' &&
                        !occupiedSlotIds.has(s.id) &&
                        isSlotWithinLibWindows(s, libWindows)
                    );
                    if (freeSlots.length === 0) continue;

                    const nonBreakValidSlots = freeSlots.length >= 0
                        ? sortedValidSlots.filter(s => !isBreakOrder(s.slot_order) && s.slot_type !== 'break')
                        : [];
                    const nonBreakIdxMap = new Map(nonBreakValidSlots.map((s, idx) => [s.slot_order, idx]));

                    const occupiedOrders = [...occupiedSlotIds].map(sid => getOrder(sid)).filter(o => o > 0).sort((a, b) => a - b);
                    const firstClassOrder = occupiedOrders[0];
                    const lastClassOrder = occupiedOrders[occupiedOrders.length - 1];
                    const firstNonBreakIdx = nonBreakIdxMap.get(firstClassOrder);
                    const lastNonBreakIdx = nonBreakIdxMap.get(lastClassOrder);

                    // Library must ONLY sit at First (immediately adjacent before first class) or Last (immediately adjacent after last class)
                    // Never place Library inside an internal gap (Self Learning / Remedial belong there) and never create an empty gap for ANY partner section in a merge group.
                    const isAdjacentForAllPartnerSecs = (candSlotOrder) => {
                        const candIdx = nonBreakIdxMap.get(candSlotOrder);
                        if (candIdx === undefined) return false;
                        return secsInGroup.every(sec => {
                            const secOrds = [
                                ...newEntries.filter(e => e.section_id === sec.id && e.day_id === day.id).map(e => getOrder(e.time_slot_id)),
                                ...(context.timetable ? context.timetable.filter(e => e.section_id === sec.id && e.day_id === day.id).map(e => getOrder(e.time_slot_id)) : [])
                            ].filter(o => o > 0);
                            if (secOrds.length === 0) return true;
                            const secFirstIdx = nonBreakIdxMap.get(Math.min(...secOrds));
                            const secLastIdx = nonBreakIdxMap.get(Math.max(...secOrds));
                            return candIdx === secFirstIdx - 1 || candIdx === secLastIdx + 1;
                        });
                    };

                    const beforeSlots = freeSlots
                        .filter(s => s.slot_order < firstClassOrder && firstNonBreakIdx !== undefined && nonBreakIdxMap.get(s.slot_order) === firstNonBreakIdx - 1 && isAdjacentForAllPartnerSecs(s.slot_order))
                        .sort((a, b) => b.slot_order - a.slot_order);
                    const afterSlots = freeSlots
                        .filter(s => s.slot_order > lastClassOrder && lastNonBreakIdx !== undefined && nonBreakIdxMap.get(s.slot_order) === lastNonBreakIdx + 1 && isAdjacentForAllPartnerSecs(s.slot_order))
                        .sort((a, b) => a.slot_order - b.slot_order);

                    // Prefer placing Library cleanly at the LAST adjacent boundary (`afterSlots`) so regular classes keep 09:30 start;
                    // use `beforeSlots` only as fallback when no valid after-slot exists in Library windows.
                    const isSingleRegularDay = occupiedOrders.length === 1;
                    const singleOrd = occupiedOrders[0];
                    const orderedBefore = isSingleRegularDay
                        ? [...beforeSlots].filter(a => !crossesLunchBreak(singleOrd, a.slot_order))
                        : beforeSlots;
                    const orderedAfter = isSingleRegularDay
                        ? [...afterSlots].filter(a => !crossesLunchBreak(singleOrd, a.slot_order))
                        : afterSlots;
                    const candidates = [...orderedAfter, ...orderedBefore];

                    const groupStrength = secsInGroup.reduce((sum, sec) => sum + (sec.student_strength || 30), 0);
                    const preferredRoom = secsInGroup[0].home_room_id;
                    const requiredBuildingId = secsInGroup[0].building_id || null;
                    const isSharedGap = secsInGroup.length > 1;

                    let placedSlot = null;
                    let placedRoomId = null;

                    for (const candidate of candidates) {
                        const slotOccupiedBySection = secsInGroup.some(sec =>
                            newEntries.some(e => e.section_id === sec.id && e.day_id === day.id && e.time_slot_id === candidate.id) ||
                            (context.timetable && context.timetable.some(e => e.section_id === sec.id && e.day_id === day.id && e.time_slot_id === candidate.id))
                        );
                        if (slotOccupiedBySection) continue;

                        const roomId = findLibraryRoom(day.id, candidate.id, groupStrength, preferredRoom, requiredBuildingId);
                        if (roomId) {
                            placedSlot = candidate;
                            placedRoomId = roomId;
                            break;
                        }
                    }

                    // Fallback: place in the cleanest safe adjacent slot even without dedicated classroom (library room itself hosts them)
                    if (!placedSlot && candidates.length > 0) {
                        placedSlot = candidates.find(candidate =>
                            !secsInGroup.some(sec =>
                                newEntries.some(e => e.section_id === sec.id && e.day_id === day.id && e.time_slot_id === candidate.id) ||
                                (context.timetable && context.timetable.some(e => e.section_id === sec.id && e.day_id === day.id && e.time_slot_id === candidate.id))
                            )
                        ) || null;
                        placedRoomId = null;
                    }

                    if (placedSlot) {
                        for (const sec of secsInGroup) {
                            const entry = createSpecialEntry(context.librarySubjectId, day.id, placedSlot.id, true, false, false, isSharedGap, sec, placedRoomId);
                            newEntries.push(entry);
                        }
                        if (placedSlot.slot_order < firstClassOrder) {
                            extraMorningPlaced++;
                        }
                    }
                }
            });
        };

        const assignRemedialAndSelfLearning = () => {
            // Do NOT auto-generate "Remedial Class" (kept available exclusively for Manual Edit).
            // Only place Self Learning inside unavoidable internal empty gaps.
            if (!context.selfLearningSubjectId || !context.dummyTeacherId) return;
            const sortedValidSlots = [...validSlots].sort((a, b) => a.slot_order - b.slot_order);
            const getOrder = (slotId) => {
                const s = sortedValidSlots.find(s => s.id === slotId);
                return s ? s.slot_order : -1;
            };

            const createEntry = (subjectId, dayId, slotId, isLib, isRem, isSelfLearning, isSharedGap, sec) => {
                const allocForSec = context.allocationsList.find(a => a.section_id === sec.id);
                return {
                    session_id: sec.session_id || (allocForSec ? allocForSec.session_id : 1),
                    section_id: sec.id,
                    subject_id: subjectId,
                    teacher_id: context.dummyTeacherId,
                    room_id: sec.home_room_id || null,
                    day_id: dayId,
                    time_slot_id: slotId,
                    status: 'active',
                    is_online: 0,
                    isLibrary: isLib,
                    isRemedial: isRem,
                    isSelfLearning: isSelfLearning || false,
                    isShared: isSharedGap
                };
            };

            const groupedSections = new Map();
            for (const [secId, sec] of context.sections.entries()) {
                const groupId = sec.merge_group_id || `sec_${sec.id}`;
                if (!groupedSections.has(groupId)) groupedSections.set(groupId, []);
                groupedSections.get(groupId).push(sec);
            }

            const findRoom = (dayId, slotId, minCapacity, preferredRoomId, requiredBuildingId) => {
                if (preferredRoomId) {
                    const isBusy = newEntries.some(e => e.room_id === preferredRoomId && e.day_id === dayId && e.time_slot_id === slotId) ||
                        (context.timetable && context.timetable.some(e => e.room_id === preferredRoomId && e.day_id === dayId && e.time_slot_id === slotId));
                    if (!isBusy) return preferredRoomId;
                }
                const candidates = Array.from(context.rooms.values()).filter(r => {
                    if (r.room_type === 'lab' || r.room_type === 'office' || Number(r.is_office) === 1) return false;
                    if (requiredBuildingId && r.building_id !== requiredBuildingId) return false;
                    if (r.capacity < minCapacity * 0.70) return false;
                    return true;
                });
                candidates.sort((a, b) => a.capacity - b.capacity);
                for (const room of candidates) {
                    const isBusy = newEntries.some(e => e.room_id === room.id && e.day_id === dayId && e.time_slot_id === slotId) ||
                        (context.timetable && context.timetable.some(e => e.room_id === room.id && e.day_id === dayId && e.time_slot_id === slotId));
                    if (!isBusy) return room.id;
                }
                return null;
            };

            // Cleanup before filling any gaps with Self Learning:
            // If any day has an internal gap adjacent to an edge Library slot (e.g. [P1..P3, GAP@P4, Library@P6]),
            // slide Library into the internal gap directly so students finish without a Self Learning + Library split!
            const nonBreakOrderList = sortedValidSlots.filter(s => !isBreakOrder(s.slot_order)).map(s => s.slot_order);
            for (const [, secsInGroup] of groupedSections.entries()) {
                const secIdsInGrp = new Set(secsInGroup.map(s => s.id));
                for (const day of validDays) {
                    const dayLibEntries = newEntries.filter(e => secIdsInGrp.has(e.section_id) && e.day_id === day.id && e.isLibrary);
                    if (dayLibEntries.length === 0) continue;
                    const libOrders = [...new Set(dayLibEntries.map(e => getOrder(e.time_slot_id)).filter(o => o > 0))];
                    if (libOrders.length !== 1) continue;
                    const libOrd = libOrders[0];
                    const regEntriesGrp = newEntries.filter(e => secIdsInGrp.has(e.section_id) && e.day_id === day.id && !e.isLibrary && !e.isRemedial && !e.isSelfLearning);
                    if (regEntriesGrp.length === 0) continue;
                    const regOrds = [...new Set(regEntriesGrp.map(e => getOrder(e.time_slot_id)).filter(o => o > 0))].sort((a, b) => a - b);
                    const minR = regOrds[0], maxR = regOrds[regOrds.length - 1];
                    const libNbIdx = nonBreakOrderList.indexOf(libOrd);
                    if (libNbIdx < 0) continue;

                    let targetGapOrd = null;
                    if (libOrd > maxR && libNbIdx > 0) {
                        const prevNbOrd = nonBreakOrderList[libNbIdx - 1];
                        if (prevNbOrd > maxR && !regOrds.includes(prevNbOrd)) targetGapOrd = prevNbOrd;
                    } else if (libOrd < minR && libNbIdx < nonBreakOrderList.length - 1) {
                        const nextNbOrd = nonBreakOrderList[libNbIdx + 1];
                        if (nextNbOrd < minR && !regOrds.includes(nextNbOrd)) targetGapOrd = nextNbOrd;
                    }
                    if (!targetGapOrd) continue;

                    const targetGapSlot = sortedValidSlots.find(s => s.slot_order === targetGapOrd);
                    if (!targetGapSlot) continue;
                    const gapOccupied = newEntries.some(e => secIdsInGrp.has(e.section_id) && e.day_id === day.id && e.time_slot_id === targetGapSlot.id);
                    if (gapOccupied) continue;

                    const groupStr = secsInGroup.reduce((sum, s) => sum + (s.student_strength || 30), 0);
                    const gapRoom = findRoom(day.id, targetGapSlot.id, groupStr, secsInGroup[0]?.home_room_id, secsInGroup[0]?.building_id || null);
                    dayLibEntries.forEach(le => {
                        le.time_slot_id = targetGapSlot.id;
                        if (gapRoom) le.room_id = gapRoom;
                    });
                }
            }

            for (const [groupId, secsInGroup] of groupedSections.entries()) {
                const sectionGaps = new Map();

                for (const sec of secsInGroup) {
                    let gaps = [];
                    for (const day of validDays) {
                        const allEntries = newEntries.filter(e => e.section_id === sec.id && e.day_id === day.id);

                        if (allEntries.length < 2) continue;

                        const allOrders = allEntries.map(e => getOrder(e.time_slot_id));
                        const minOrder = Math.min(...allOrders);
                        const maxOrder = Math.max(...allOrders);
                        const occupiedOrders = allEntries.map(e => getOrder(e.time_slot_id));

                        for (const slot of sortedValidSlots) {
                            if (slot.slot_order > minOrder && slot.slot_order < maxOrder && !isBreakOrder(slot.slot_order)) {
                                if (!occupiedOrders.includes(slot.slot_order)) {
                                    gaps.push({ day_id: day.id, slot: slot });
                                }
                            }
                        }
                    }
                    sectionGaps.set(sec.id, gaps);
                }

                const gapMap = new Map();
                for (const [secId, gaps] of sectionGaps.entries()) {
                    for (const gap of gaps) {
                        const key = gap.day_id + '-' + gap.slot.id;
                        if (!gapMap.has(key)) gapMap.set(key, { day_id: gap.day_id, slot: gap.slot, secIds: [] });
                        gapMap.get(key).secIds.push(secId);
                    }
                }

                const gapArray = Array.from(gapMap.values());
                // Sort so narrower / middle-of-day internal gaps are handled first cleanly
                gapArray.sort((a, b) => {
                    if (a.day_id !== b.day_id) return a.day_id - b.day_id;
                    return getOrder(a.slot.id) - getOrder(b.slot.id);
                });

                const getSecSLWeekCount = (secId) =>
                    newEntries.filter(e => e.section_id === secId && (e.subject_id === context.selfLearningSubjectId || e.isSelfLearning)).length +
                    (context.timetable ? context.timetable.filter(e => e.section_id === secId && (e.subject_id === context.selfLearningSubjectId || e.isSelfLearning)).length : 0);

                const getSecSLDayCount = (secId, dayId) =>
                    newEntries.filter(e => e.section_id === secId && e.day_id === dayId && (e.subject_id === context.selfLearningSubjectId || e.isSelfLearning)).length +
                    (context.timetable ? context.timetable.filter(e => e.section_id === secId && e.day_id === dayId && (e.subject_id === context.selfLearningSubjectId || e.isSelfLearning)).length : 0);

                // STRICT Self Learning cap:
                // Never exceed max 1 Self Learning per week per section and NEVER place 2 on the same day.
                // Never insert phantom Self Learning on a merged section where only one partner section is free (e.g. while sibling is in Lab).
                for (const slLimit of [1]) {
                    const isEmergencyZeroGap = false;
                    for (const gap of gapArray) {
                        const alreadyFilled = gap.secIds.every(secId =>
                            newEntries.some(e => e.section_id === secId && e.day_id === gap.day_id && e.time_slot_id === gap.slot.id)
                        );
                        if (alreadyFilled) continue;

                        const isSharedGap = gap.secIds.length === secsInGroup.length;
                        if (secsInGroup.length > 1 && !isSharedGap) continue;
                        const assignRemedial = false;

                        const gapSecs = gap.secIds.map(id => context.sections.get(id));
                        const groupStrength = gapSecs.reduce((sum, sec) => sum + (sec.student_strength || 30), 0);
                        const preferredRoom = gapSecs[0].home_room_id;
                        const requiredBuildingId = gapSecs[0].building_id || null;
                        const roomId = findRoom(gap.day_id, gap.slot.id, groupStrength, preferredRoom, requiredBuildingId);

                        for (const secId of gap.secIds) {
                            if (newEntries.some(e => e.section_id === secId && e.day_id === gap.day_id && e.time_slot_id === gap.slot.id)) continue;
                            const secDayCount = newEntries.filter(e => e.section_id === secId && e.day_id === gap.day_id).length;
                            if (!isEmergencyZeroGap && secDayCount >= 7) continue; // Keep total daily slots <= 7 unless an unavoidable empty internal gap remains

                            const sec = context.sections.get(secId);
                            const isRem = false;

                            let useSelfLearning = false;
                            if (!isRem && context.selfLearningSubjectId) {
                                const weekSL = getSecSLWeekCount(secId);
                                const daySL = getSecSLDayCount(secId, gap.day_id);
                                if (weekSL < slLimit && (isEmergencyZeroGap || daySL < 1)) {
                                    useSelfLearning = true;
                                }
                            }

                            if (!isRem && !useSelfLearning) {
                                continue;
                            }

                            const subjId = isRem ? context.remedialSubjectId : context.selfLearningSubjectId;
                            const isLib = false;
                            const isSL = useSelfLearning;

                            const entry = createEntry(subjId, gap.day_id, gap.slot.id, isLib, isRem, isSL, isSharedGap, sec);
                            entry.room_id = roomId || null;
                            newEntries.push(entry);
                        }
                    }
                }
            }
        };

        const fixTwoSlotLunchSplits = () => {
            if (!validSlots || validSlots.length === 0 || firstBreakOrder <= 0) return;
            const sortedValidSlots = [...validSlots].sort((a, b) => a.slot_order - b.slot_order);
            const preLunchSlots = sortedValidSlots.filter(s => s.slot_order < firstBreakOrder);
            const postLunchSlots = sortedValidSlots.filter(s => s.slot_order > firstBreakOrder);
            const getOrder = (slotId) => {
                const s = sortedValidSlots.find(ts => ts.id === slotId);
                return s ? s.slot_order : -1;
            };
            const isMovable = (e) => e && !e.lab_group_id && !e.isShared && !e.isParallelElective && !isEntryPinnedByPreference(e);

            const tryMoveSingle = (entry, targetSlot, sec) => {
                if (!isMovable(entry) || !targetSlot) return false;
                if (isOnlineSection(entry.section_id) && !isOnlineSlot(targetSlot)) return false;
                const occ = newEntries.some(e => e !== entry && e.section_id === entry.section_id && e.day_id === entry.day_id && e.time_slot_id === targetSlot.id);
                if (occ) return false;

                const oldSlotId = entry.time_slot_id;
                const oldRoomId = entry.room_id;
                entry.time_slot_id = targetSlot.id;
                this.conflictEngine.updateContext(newEntries);
                const v = this.conflictEngine.validateAssignment(entry, entry);
                if (v.valid) return true;

                if (v.reason && v.reason.includes('Room') && entry.is_online !== 1) {
                    const tryRoomIds = listMoveCandidateRoomIds(sec, 'theory', entry.subject_id, entry.teacher_id, sec.student_strength || 30, entry.room_id, true);
                    for (const altRoom of tryRoomIds) {
                        entry.room_id = altRoom;
                        this.conflictEngine.updateContext(newEntries);
                        if (this.conflictEngine.validateAssignment(entry, entry).valid) return true;
                    }
                    entry.room_id = oldRoomId;
                }

                // Try a clean 1-to-1 blocker swap if only Teacher conflicted
                if (v.reason && v.reason.includes('Teacher')) {
                    const blocker = newEntries.find(e => e.teacher_id === entry.teacher_id && e.day_id === entry.day_id && e.time_slot_id === targetSlot.id && e !== entry);
                    if (blocker && isMovable(blocker)) {
                        const oldOrder = getOrder(oldSlotId);
                        if (!wouldSplitTwoSlotAcrossLunch(blocker.section_id, blocker.day_id, blocker, oldOrder)) {
                            const secBConflict = newEntries.some(e => e !== blocker && e.section_id === blocker.section_id && e.day_id === blocker.day_id && e.time_slot_id === oldSlotId);
                            if (!secBConflict) {
                                const bOldSlot = blocker.time_slot_id;
                                blocker.time_slot_id = oldSlotId;
                                this.conflictEngine.updateContext(newEntries);
                                if (this.conflictEngine.validateAssignment(entry, entry).valid && this.conflictEngine.validateAssignment(blocker, blocker).valid) {
                                    return true;
                                }
                                blocker.time_slot_id = bOldSlot;
                            }
                        }
                    }
                }

                entry.time_slot_id = oldSlotId;
                entry.room_id = oldRoomId;
                this.conflictEngine.updateContext(newEntries);
                return false;
            };

            let fixedCount = 0;
            for (const [, sec] of context.sections.entries()) {
                for (const day of validDays) {
                    const regEntries = newEntries.filter(
                        e => e.section_id === sec.id && e.day_id === day.id && !e.isLibrary && !e.isRemedial && !e.isSelfLearning
                    );
                    if (regEntries.length !== 2) continue;

                    const ord0 = getOrder(regEntries[0].time_slot_id);
                    const ord1 = getOrder(regEntries[1].time_slot_id);
                    if (!isTwoSlotSplitAcrossLunch([ord0, ord1])) continue;

                    const ePre = ord0 < firstBreakOrder ? regEntries[0] : regEntries[1];
                    const ePost = ord0 < firstBreakOrder ? regEntries[1] : regEntries[0];
                    const preOrd = getOrder(ePre.time_slot_id);
                    const postOrd = getOrder(ePost.time_slot_id);

                    let fixed = false;

                    // 1. Move Post-Lunch class into Pre-Lunch (adjacent to ePre first)
                    const preCandidates = [...preLunchSlots]
                        .filter(s => s.id !== ePre.time_slot_id)
                        .sort((a, b) => Math.abs(a.slot_order - preOrd) - Math.abs(b.slot_order - preOrd) || a.slot_order - b.slot_order);
                    for (const ts of preCandidates) {
                        if (tryMoveSingle(ePost, ts, sec)) {
                            fixed = true;
                            fixedCount++;
                            break;
                        }
                    }
                    if (fixed) continue;

                    // 2. Move Pre-Lunch class into Post-Lunch (adjacent to ePost first)
                    const postCandidates = [...postLunchSlots]
                        .filter(s => s.id !== ePost.time_slot_id)
                        .sort((a, b) => Math.abs(a.slot_order - postOrd) - Math.abs(b.slot_order - postOrd) || a.slot_order - b.slot_order);
                    for (const ts of postCandidates) {
                        if (tryMoveSingle(ePre, ts, sec)) {
                            fixed = true;
                            fixedCount++;
                            break;
                        }
                    }
                    if (fixed) continue;

                    // 3. Move both onto any contiguous same-side pair (Pre-Lunch first, then Post-Lunch)
                    if (isMovable(ePre) && isMovable(ePost)) {
                        const pairWindows = [];
                        for (const list of [preLunchSlots, postLunchSlots]) {
                            for (let idx = 0; idx < list.length - 1; idx++) {
                                if (list[idx + 1].slot_order - list[idx].slot_order === 1) {
                                    pairWindows.push([list[idx], list[idx + 1]]);
                                }
                            }
                        }
                        for (const [s1, s2] of pairWindows) {
                            if ((ePre.is_online === 1 && !isOnlineSlot(s1)) || (ePost.is_online === 1 && !isOnlineSlot(s2))) continue;
                            const old1 = { slot: ePre.time_slot_id, room: ePre.room_id };
                            const old2 = { slot: ePost.time_slot_id, room: ePost.room_id };
                            const rooms1 = ePre.is_online === 1 ? [null] : listMoveCandidateRoomIds(sec, 'theory', ePre.subject_id, ePre.teacher_id, sec.student_strength || 30, old1.room, true);
                            const rooms2 = ePost.is_online === 1 ? [null] : listMoveCandidateRoomIds(sec, 'theory', ePost.subject_id, ePost.teacher_id, sec.student_strength || 30, old2.room, true);
                            let pairPlaced = false;
                            for (const r1 of rooms1) {
                                if (pairPlaced) break;
                                ePre.time_slot_id = s1.id;
                                ePre.room_id = r1;
                                this.conflictEngine.updateContext(newEntries);
                                if (!this.conflictEngine.validateAssignment(ePre, ePre).valid) continue;
                                for (const r2 of rooms2) {
                                    ePost.time_slot_id = s2.id;
                                    ePost.room_id = r2;
                                    this.conflictEngine.updateContext(newEntries);
                                    if (this.conflictEngine.validateAssignment(ePost, ePost).valid) {
                                        pairPlaced = true;
                                        break;
                                    }
                                }
                            }
                            if (pairPlaced) {
                                fixed = true;
                                fixedCount++;
                                break;
                            }
                            ePre.time_slot_id = old1.slot;
                            ePre.room_id = old1.room;
                            ePost.time_slot_id = old2.slot;
                            ePost.room_id = old2.room;
                            this.conflictEngine.updateContext(newEntries);
                        }
                    }
                    if (fixed) continue;

                    // 4. Bring 1 class from a heavier day (>= 4 classes) onto this day so it becomes a 3-class day
                    const heavyDays = validDays
                        .filter(d => d.id !== day.id)
                        .map(d => ({
                            day: d,
                            regs: newEntries.filter(e => e.section_id === sec.id && e.day_id === d.id && !e.isLibrary && !e.isRemedial && !e.isSelfLearning)
                        }))
                        .filter(x => x.regs.length >= 4)
                        .sort((a, b) => b.regs.length - a.regs.length);

                    const fillSlots = sortedValidSlots
                        .filter(s => s.id !== ePre.time_slot_id && s.id !== ePost.time_slot_id)
                        .filter(s => !newEntries.some(e => e.section_id === sec.id && e.day_id === day.id && e.time_slot_id === s.id))
                        .sort((a, b) => {
                            const adjA = Math.min(Math.abs(a.slot_order - preOrd), Math.abs(a.slot_order - postOrd));
                            const adjB = Math.min(Math.abs(b.slot_order - preOrd), Math.abs(b.slot_order - postOrd));
                            return adjA - adjB;
                        });

                    for (const heavy of heavyDays) {
                        if (fixed) break;
                        const hOrders = heavy.regs.map(r => getOrder(r.time_slot_id));
                        const hMin = Math.min(...hOrders);
                        const hMax = Math.max(...hOrders);
                        const pullCands = heavy.regs
                            .filter(r => isMovable(r))
                            .sort((a, b) => {
                                const oa = getOrder(a.time_slot_id);
                                const ob = getOrder(b.time_slot_id);
                                const ea = (oa === hMin || oa === hMax) ? 0 : 1;
                                const eb = (ob === hMin || ob === hMax) ? 0 : 1;
                                return ea - eb;
                            });
                        for (const cand of pullCands) {
                            if (fixed) break;
                            for (const ts of fillSlots) {
                                if (cand.is_online === 1 && !isOnlineSlot(ts)) continue;
                                const oldD = cand.day_id;
                                const oldS = cand.time_slot_id;
                                const oldR = cand.room_id;
                                cand.day_id = day.id;
                                cand.time_slot_id = ts.id;
                                this.conflictEngine.updateContext(newEntries);
                                let v = this.conflictEngine.validateAssignment(cand, cand);
                                if (!v.valid && v.reason && v.reason.includes('Room') && cand.is_online !== 1) {
                                    const altRoom = findLibraryRoom(day.id, ts.id, sec.student_strength || 30, sec.home_room_id, sec.building_id);
                                    if (altRoom) {
                                        cand.room_id = altRoom;
                                        this.conflictEngine.updateContext(newEntries);
                                        v = this.conflictEngine.validateAssignment(cand, cand);
                                    }
                                }
                                if (v.valid) {
                                    fixed = true;
                                    fixedCount++;
                                    break;
                                }
                                cand.day_id = oldD;
                                cand.time_slot_id = oldS;
                                cand.room_id = oldR;
                                this.conflictEngine.updateContext(newEntries);
                            }
                        }
                    }

                    // 5. Cross-Day 1-for-1 Swap to resolve persistent Lunch Split ([P4, P6] -> e.g. [P3, P4] or [P2, P3]):
                    if (!fixed && isMovable(ePost)) {
                        for (const preSlot of [...preLunchSlots].filter(s => s.id !== ePre.time_slot_id).sort((a, b) => Math.abs(a.slot_order - preOrd) - Math.abs(b.slot_order - preOrd))) {
                            if (fixed) break;
                            for (const dayB of validDays) {
                                if (dayB.id === day.id || fixed) continue;
                                const bRegs = newEntries.filter(e => e.section_id === sec.id && e.day_id === dayB.id && !e.isLibrary && !e.isRemedial && !e.isSelfLearning);
                                if (bRegs.some(e => e.subject_id === ePost.subject_id)) continue;
                                const daySubjs = new Set([ePre.subject_id]);
                                for (const eb of bRegs) {
                                    if (!isMovable(eb) || daySubjs.has(eb.subject_id)) continue;
                                    const slotB = sortedValidSlots.find(s => s.id === eb.time_slot_id);
                                    if (!slotB || (eb.is_online === 1 && !isOnlineSlot(preSlot)) || (ePost.is_online === 1 && !isOnlineSlot(slotB))) continue;
                                    const bakPost = { d: ePost.day_id, s: ePost.time_slot_id, r: ePost.room_id };
                                    const bakEb = { d: eb.day_id, s: eb.time_slot_id, r: eb.room_id };
                                    ePost.day_id = -1; ePost.time_slot_id = -1; eb.day_id = -1; eb.time_slot_id = -1;
                                    this.conflictEngine.updateContext(newEntries);
                                    const rSwapA = eb.is_online === 1 ? [null] : listMoveCandidateRoomIds(sec, 'theory', eb.subject_id, eb.teacher_id, sec.student_strength || 30, bakEb.r, true);
                                    const rSwapB = ePost.is_online === 1 ? [null] : listMoveCandidateRoomIds(sec, 'theory', ePost.subject_id, ePost.teacher_id, sec.student_strength || 30, bakPost.r, true);
                                    let swapped = false;
                                    for (const ra of rSwapA) {
                                        if (swapped) break;
                                        eb.day_id = day.id; eb.time_slot_id = preSlot.id; eb.room_id = ra;
                                        this.conflictEngine.updateContext(newEntries);
                                        if (!this.conflictEngine.validateAssignment(eb, eb).valid) continue;
                                        for (const rb of rSwapB) {
                                            ePost.day_id = dayB.id; ePost.time_slot_id = slotB.id; ePost.room_id = rb;
                                            this.conflictEngine.updateContext(newEntries);
                                            if (this.conflictEngine.validateAssignment(ePost, ePost).valid) {
                                                swapped = true;
                                                break;
                                            }
                                        }
                                    }
                                    if (swapped) { fixed = true; fixedCount++; break; }
                                    ePost.day_id = bakPost.d; ePost.time_slot_id = bakPost.s; ePost.room_id = bakPost.r;
                                    eb.day_id = bakEb.d; eb.time_slot_id = bakEb.s; eb.room_id = bakEb.r;
                                    this.conflictEngine.updateContext(newEntries);
                                }
                            }
                        }
                    }
                }
            }
            if (fixedCount > 0) console.log(`[Lunch Split Guard] Fixed ${fixedCount} 2-slot cross-lunch day(s).`);
        };

        const ensureMinDailyTheoryAndLabTargets = () => {
            if (!validSlots || validSlots.length === 0) return;
            const sortedValidSlots = [...validSlots].sort((a, b) => a.slot_order - b.slot_order);
            const getOrder = (slotId) => {
                const s = sortedValidSlots.find(ts => ts.id === slotId);
                return s ? s.slot_order : -1;
            };
            const isMovable = (e) => e && !e.lab_group_id && !e.isShared && !e.isParallelElective && !isEntryPinnedByPreference(e);

            let balancedCount = 0;
            // Run 2 passes so 0T+1L days can pull up to 2 theory classes when donor days have surplus
            for (let pass = 0; pass < 2; pass++) {
                let changedPass = 0;
                for (const [, sec] of context.sections.entries()) {
                    for (const day of validDays) {
                        const regEntries = newEntries.filter(
                            e => e.section_id === sec.id && e.day_id === day.id && !e.isLibrary && !e.isRemedial && !e.isSelfLearning
                        );
                        if (regEntries.length === 0 || regEntries.length >= 6) continue;

                        const labsOnDay = new Set(regEntries.filter(e => e.lab_group_id).map(e => e.lab_group_id)).size;
                        const theoryOnDay = regEntries.filter(e => !e.lab_group_id).length;

                        const needsMoreTheory = (labsOnDay === 0 && theoryOnDay < 3) || (labsOnDay >= 1 && theoryOnDay < 2);
                        if (!needsMoreTheory) continue;

                        const occOrders = regEntries.map(e => getOrder(e.time_slot_id)).filter(o => o > 0);
                        const minO = Math.min(...occOrders);
                        const maxO = Math.max(...occOrders);

                        const donorDays = validDays
                            .filter(d => d.id !== day.id)
                            .map(d => {
                                const regs = newEntries.filter(
                                    e => e.section_id === sec.id && e.day_id === d.id && !e.isLibrary && !e.isRemedial && !e.isSelfLearning
                                );
                                const dLabs = new Set(regs.filter(e => e.lab_group_id).map(e => e.lab_group_id)).size;
                                const dTheory = regs.filter(e => !e.lab_group_id).length;
                                const canSpare = (dLabs === 0 && dTheory >= 4) || (dLabs >= 1 && dTheory >= 3);
                                return { day: d, regs, dTheory, canSpare };
                            })
                            .filter(x => x.canSpare)
                            .sort((a, b) => b.dTheory - a.dTheory);

                        const freeSlotsOnTarget = sortedValidSlots
                            .filter(s => !newEntries.some(e => e.section_id === sec.id && e.day_id === day.id && e.time_slot_id === s.id))
                            .sort((a, b) => {
                                const crossA = (regEntries.length === 1 && crossesLunchBreak(occOrders[0], a.slot_order)) ? 1 : 0;
                                const crossB = (regEntries.length === 1 && crossesLunchBreak(occOrders[0], b.slot_order)) ? 1 : 0;
                                if (crossA !== crossB) return crossA - crossB;
                                const distA = Math.min(Math.abs(a.slot_order - minO), Math.abs(a.slot_order - maxO));
                                const distB = Math.min(Math.abs(b.slot_order - minO), Math.abs(b.slot_order - maxO));
                                return distA - distB;
                            });

                        let pulled = false;
                        for (const donor of donorDays) {
                            if (pulled) break;
                            const dOrders = donor.regs.map(r => getOrder(r.time_slot_id));
                            const dMin = Math.min(...dOrders);
                            const dMax = Math.max(...dOrders);
                            const cands = donor.regs
                                .filter(r => isMovable(r))
                                .sort((a, b) => {
                                    const oa = getOrder(a.time_slot_id);
                                    const ob = getOrder(b.time_slot_id);
                                    const ea = (oa === dMin || oa === dMax) ? 0 : 1;
                                    const eb = (ob === dMin || ob === dMax) ? 0 : 1;
                                    return ea - eb;
                                });
                            for (const cand of cands) {
                                if (pulled) break;
                                for (const ts of freeSlotsOnTarget) {
                                    if (cand.is_online === 1 && !isOnlineSlot(ts)) continue;
                                    const oldD = cand.day_id;
                                    const oldS = cand.time_slot_id;
                                    const oldR = cand.room_id;
                                    cand.day_id = day.id;
                                    cand.time_slot_id = ts.id;
                                    this.conflictEngine.updateContext(newEntries);
                                    let v = this.conflictEngine.validateAssignment(cand, cand);
                                    if (!v.valid && v.reason && v.reason.includes('Room') && cand.is_online !== 1) {
                                        const altRoom = findLibraryRoom(day.id, ts.id, sec.student_strength || 30, sec.home_room_id, sec.building_id);
                                        if (altRoom) {
                                            cand.room_id = altRoom;
                                            this.conflictEngine.updateContext(newEntries);
                                            v = this.conflictEngine.validateAssignment(cand, cand);
                                        }
                                    }
                                    if (v.valid) {
                                        pulled = true;
                                        changedPass++;
                                        balancedCount++;
                                        break;
                                    }
                                    cand.day_id = oldD;
                                    cand.time_slot_id = oldS;
                                    cand.room_id = oldR;
                                    this.conflictEngine.updateContext(newEntries);
                                }
                            }
                        }
                    }
                }
                if (changedPass === 0) break;
            }

            // Consolidate excess 2T+0L days when section exceeds its ideal active days (turns e.g. 2,2,2 into 3,3,0)
            let consolidatedDays = 0;
            for (const [, sec] of context.sections.entries()) {
                const maxIdealDays = targetActiveDaysMap.get(sec.id) || validDays.length;
                for (const day of validDays) {
                    const activeDaysCount = validDays.filter(d =>
                        newEntries.some(e => e.section_id === sec.id && e.day_id === d.id && !e.isLibrary && !e.isRemedial && !e.isSelfLearning)
                    ).length;
                    if (activeDaysCount <= maxIdealDays) break;

                    const regs = newEntries.filter(
                        e => e.section_id === sec.id && e.day_id === day.id && !e.isLibrary && !e.isRemedial && !e.isSelfLearning
                    );
                    if (regs.length !== 2 || regs.some(e => !isMovable(e))) continue;

                    const backups = regs.map(e => ({ entry: e, day: e.day_id, slot: e.time_slot_id, room: e.room_id }));
                    let bothMoved = true;

                    for (const item of backups) {
                        let placed = false;
                        const destDays = validDays
                            .filter(d => d.id !== day.id)
                            .map(d => {
                                const dRegs = newEntries.filter(
                                    e => e.section_id === sec.id && e.day_id === d.id && !e.isLibrary && !e.isRemedial && !e.isSelfLearning
                                );
                                return { day: d, cnt: dRegs.length, tCnt: dRegs.filter(e => !e.lab_group_id).length, dRegs };
                            })
                            .filter(d => d.cnt >= 1 && d.cnt < 5)
                            .sort((a, b) => a.tCnt - b.tCnt || a.cnt - b.cnt);

                        for (const dest of destDays) {
                            if (placed) break;
                            const occO = dest.dRegs.map(r => getOrder(r.time_slot_id)).filter(o => o > 0);
                            const minO = occO.length ? Math.min(...occO) : 1;
                            const maxO = occO.length ? Math.max(...occO) : 1;
                            const candSlots = sortedValidSlots
                                .filter(s => !newEntries.some(e => e.section_id === sec.id && e.day_id === dest.day.id && e.time_slot_id === s.id))
                                .sort((a, b) => Math.min(Math.abs(a.slot_order - minO), Math.abs(a.slot_order - maxO)) - Math.min(Math.abs(b.slot_order - minO), Math.abs(b.slot_order - maxO)));

                            for (const ts of candSlots) {
                                if (item.entry.is_online === 1 && !isOnlineSlot(ts)) continue;
                                item.entry.day_id = dest.day.id;
                                item.entry.time_slot_id = ts.id;
                                this.conflictEngine.updateContext(newEntries);
                                let v = this.conflictEngine.validateAssignment(item.entry, item.entry);
                                if (!v.valid && v.reason && v.reason.includes('Room') && item.entry.is_online !== 1) {
                                    const altRoom = findLibraryRoom(dest.day.id, ts.id, sec.student_strength || 30, sec.home_room_id, sec.building_id);
                                    if (altRoom) {
                                        item.entry.room_id = altRoom;
                                        this.conflictEngine.updateContext(newEntries);
                                        v = this.conflictEngine.validateAssignment(item.entry, item.entry);
                                    }
                                }
                                if (v.valid) { placed = true; break; }
                            }
                        }
                        if (!placed) {
                            bothMoved = false;
                            break;
                        }
                    }

                    if (bothMoved) {
                        consolidatedDays++;
                    } else {
                        backups.forEach(b => {
                            b.entry.day_id = b.day;
                            b.entry.time_slot_id = b.slot;
                            b.entry.room_id = b.room;
                        });
                        this.conflictEngine.updateContext(newEntries);
                    }
                }
            }
            if (balancedCount > 0 || consolidatedDays > 0) {
                console.log(`[Daily Min Target] Topped up ${balancedCount} light day(s), consolidated ${consolidatedDays} excess 2-slot day(s).`);
            }
        };

        // Pair unshared subjects of merged sections into the same (day, slot) in separate rooms,
        // and shift isolated post-lunch 2-slot offline days into pre-lunch when morning slots are empty.
        const pairMergedGroupSplitsAndCompactPostLunch2Slots = () => {
            if (!validSlots || validSlots.length === 0) return;
            const sortedValidSlots = [...validSlots].sort((a, b) => a.slot_order - b.slot_order);
            const preLunchSlots = firstBreakOrder > 0 ? sortedValidSlots.filter(s => s.slot_order < firstBreakOrder) : [];
            const getOrder = (slotId) => {
                const s = sortedValidSlots.find(ts => ts.id === slotId);
                return s ? s.slot_order : -1;
            };
            const isMovable = (e) => e && !e.lab_group_id && !e.isShared && !e.isParallelElective && !isEntryPinnedByPreference(e);

            // 1. Merged-group pairing: if secA has unshared entry at (day, slot) & secB is free there, move secB's unpaired unshared class there in a free room!
            const mergeMap = new Map();
            for (const [, sec] of context.sections.entries()) {
                if (!sec.merge_group_id) continue;
                if (!mergeMap.has(sec.merge_group_id)) mergeMap.set(sec.merge_group_id, []);
                mergeMap.get(sec.merge_group_id).push(sec);
            }

            let pairedCount = 0;
            for (const [, secsInGroup] of mergeMap.entries()) {
                if (secsInGroup.length < 2) continue;
                for (let i = 0; i < secsInGroup.length; i++) {
                    for (let j = 0; j < secsInGroup.length; j++) {
                        if (i === j) continue;
                        const secA = secsInGroup[i];
                        const secB = secsInGroup[j];
                        for (const day of validDays) {
                            const entriesA = newEntries.filter(e => e.section_id === secA.id && e.day_id === day.id && !e.isShared && !e.isLibrary && !e.isRemedial && !e.isSelfLearning);
                            for (const eA of entriesA) {
                                const secBHasAtSlot = newEntries.some(e => e.section_id === secB.id && e.day_id === day.id && e.time_slot_id === eA.time_slot_id);
                                if (secBHasAtSlot) continue;

                                // Find an unpaired unshared theory entry on secB sitting on a day/slot where secA is free
                                const candBList = newEntries.filter(e =>
                                    e.section_id === secB.id &&
                                    isMovable(e) &&
                                    !newEntries.some(ea => ea.section_id === secA.id && ea.day_id === e.day_id && ea.time_slot_id === e.time_slot_id)
                                );
                                for (const candB of candBList) {
                                    const targetSlot = sortedValidSlots.find(s => s.id === eA.time_slot_id);
                                    if (!targetSlot || (candB.is_online === 1 && !isOnlineSlot(targetSlot))) continue;
                                    if (newEntries.some(e => e.section_id === secB.id && e.day_id === day.id && e.subject_id === candB.subject_id && e !== candB)) continue;
                                    // Never strand candB's original day with a single slot or internal gap
                                    const origDayRegs = newEntries.filter(e => e.section_id === secB.id && e.day_id === candB.day_id && e !== candB && !e.isLibrary && !e.isRemedial && !e.isSelfLearning);
                                    if (origDayRegs.length === 1) continue;
                                    if (origDayRegs.length >= 2) {
                                        const remOrds = origDayRegs.map(e => getOrder(e.time_slot_id)).sort((a, b) => a - b);
                                        if (sortedValidSlots.some(s => !isBreakOrder(s.slot_order) && s.slot_order > remOrds[0] && s.slot_order < remOrds[remOrds.length - 1] && !remOrds.includes(s.slot_order))) continue;
                                        if (origDayRegs.length === 2 && crossesLunchBreak(remOrds[0], remOrds[1])) continue;
                                    }

                                    const oldD = candB.day_id;
                                    const oldS = candB.time_slot_id;
                                    const oldR = candB.room_id;
                                    candB.day_id = day.id;
                                    candB.time_slot_id = eA.time_slot_id;
                                    const candRoomIds = candB.is_online === 1
                                        ? [null]
                                        : listMoveCandidateRoomIds(secB, 'theory', candB.subject_id, candB.teacher_id, secB.student_strength || 30, oldR, true);
                                    let pairedOk = false;
                                    for (const rid of candRoomIds) {
                                        candB.room_id = rid;
                                        this.conflictEngine.updateContext(newEntries);
                                        if (this.conflictEngine.validateAssignment(candB, candB).valid) {
                                            pairedOk = true;
                                            break;
                                        }
                                    }
                                    if (pairedOk) {
                                        pairedCount++;
                                        break;
                                    }
                                    candB.day_id = oldD; candB.time_slot_id = oldS; candB.room_id = oldR;
                                    this.conflictEngine.updateContext(newEntries);
                                }
                            }
                        }
                    }
                }
            }

            // 1b. Pairwise relocation: when eA (on secA) and eB (on secB) are both unpaired unshared theory entries
            // whose existing slots cannot accept each other, move BOTH into an open common (day, slot) with 2 rooms!
            for (const [, secsInGroup] of mergeMap.entries()) {
                if (secsInGroup.length < 2) continue;
                for (let i = 0; i < secsInGroup.length; i++) {
                    for (let j = i + 1; j < secsInGroup.length; j++) {
                        const secA = secsInGroup[i];
                        const secB = secsInGroup[j];
                        const unpairedA = newEntries.filter(e =>
                            e.section_id === secA.id && isMovable(e) &&
                            !newEntries.some(eb => eb.section_id === secB.id && eb.day_id === e.day_id && eb.time_slot_id === e.time_slot_id)
                        );
                        for (const eA of unpairedA) {
                            const unpairedB = newEntries.filter(e =>
                                e.section_id === secB.id && isMovable(e) &&
                                !newEntries.some(ea => ea.section_id === secA.id && ea.day_id === e.day_id && ea.time_slot_id === e.time_slot_id)
                            );
                            if (unpairedB.length === 0) break;

                            const remOrdsA = newEntries
                                .filter(e => e.section_id === secA.id && e.day_id === eA.day_id && e !== eA && !e.isLibrary && !e.isRemedial && !e.isSelfLearning)
                                .map(e => getOrder(e.time_slot_id)).sort((a, b) => a - b);
                            if (remOrdsA.length === 1) continue;
                            if (remOrdsA.length >= 2) {
                                if (sortedValidSlots.some(s => !isBreakOrder(s.slot_order) && s.slot_order > remOrdsA[0] && s.slot_order < remOrdsA[remOrdsA.length - 1] && !remOrdsA.includes(s.slot_order))) continue;
                                if (remOrdsA.length === 2 && crossesLunchBreak(remOrdsA[0], remOrdsA[1])) continue;
                            }

                            let pairedMutual = false;
                            for (const eB of unpairedB) {
                                if (pairedMutual) break;
                                const remOrdsB = newEntries
                                    .filter(e => e.section_id === secB.id && e.day_id === eB.day_id && e !== eB && !e.isLibrary && !e.isRemedial && !e.isSelfLearning)
                                    .map(e => getOrder(e.time_slot_id)).sort((a, b) => a - b);
                                if (remOrdsB.length === 1) continue;
                                if (remOrdsB.length >= 2) {
                                    if (sortedValidSlots.some(s => !isBreakOrder(s.slot_order) && s.slot_order > remOrdsB[0] && s.slot_order < remOrdsB[remOrdsB.length - 1] && !remOrdsB.includes(s.slot_order))) continue;
                                    if (remOrdsB.length === 2 && crossesLunchBreak(remOrdsB[0], remOrdsB[1])) continue;
                                }

                                // Candidate common target (day, slot)
                                const cands = [];
                                for (const tDay of validDays) {
                                    if (newEntries.some(e => e.section_id === secA.id && e.day_id === tDay.id && e.subject_id === eA.subject_id && e !== eA)) continue;
                                    if (newEntries.some(e => e.section_id === secB.id && e.day_id === tDay.id && e.subject_id === eB.subject_id && e !== eB)) continue;
                                    const dayRegsA = newEntries.filter(e => e.section_id === secA.id && e.day_id === tDay.id && e !== eA && !e.isLibrary && !e.isRemedial && !e.isSelfLearning);
                                    const dayRegsB = newEntries.filter(e => e.section_id === secB.id && e.day_id === tDay.id && e !== eB && !e.isLibrary && !e.isRemedial && !e.isSelfLearning);
                                    if (dayRegsA.length >= 6 || dayRegsB.length >= 6) continue;
                                    const ordsA = dayRegsA.map(e => getOrder(e.time_slot_id));
                                    const ordsB = dayRegsB.map(e => getOrder(e.time_slot_id));
                                    for (const ts of sortedValidSlots) {
                                        if (eA.is_online === 1 && !isOnlineSlot(ts)) continue;
                                        if (eB.is_online === 1 && !isOnlineSlot(ts)) continue;
                                        if (newEntries.some(e => (e.section_id === secA.id || e.section_id === secB.id) && e.day_id === tDay.id && e.time_slot_id === ts.id)) continue;
                                        // Must attach without internal gaps on BOTH sections
                                        const adjA = ordsA.length === 0 ? ts.slot_order <= 2 : ordsA.some(o => Math.abs(o - ts.slot_order) === 1);
                                        const adjB = ordsB.length === 0 ? ts.slot_order <= 2 : ordsB.some(o => Math.abs(o - ts.slot_order) === 1);
                                        if (!adjA || !adjB) continue;
                                        const morningRank = (firstBreakOrder > 0 && ts.slot_order < firstBreakOrder) ? 0 : 1;
                                        const totalLoad = ordsA.length + ordsB.length;
                                        cands.push({ tDay, ts, score: morningRank * 100 + ts.slot_order * 10 + totalLoad });
                                    }
                                }
                                cands.sort((a, b) => a.score - b.score);

                                const oDA = eA.day_id, oSA = eA.time_slot_id, oRA = eA.room_id;
                                const oDB = eB.day_id, oSB = eB.time_slot_id, oRB = eB.room_id;
                                for (const { tDay, ts } of cands) {
                                    eA.day_id = tDay.id; eA.time_slot_id = ts.id;
                                    eB.day_id = tDay.id; eB.time_slot_id = ts.id;
                                    const roomsA = eA.is_online === 1 ? [null] : listMoveCandidateRoomIds(secA, 'theory', eA.subject_id, eA.teacher_id, secA.student_strength || 30, oRA, true);
                                    const roomsB = eB.is_online === 1 ? [null] : listMoveCandidateRoomIds(secB, 'theory', eB.subject_id, eB.teacher_id, secB.student_strength || 30, oRB, true);
                                    let bothOk = false;
                                    for (const rA of roomsA) {
                                        eA.room_id = rA;
                                        this.conflictEngine.updateContext(newEntries);
                                        if (!this.conflictEngine.validateAssignment(eA, eA).valid) continue;
                                        for (const rB of roomsB) {
                                            if (rA && rB && Number(rA) === Number(rB)) continue;
                                            eB.room_id = rB;
                                            this.conflictEngine.updateContext(newEntries);
                                            if (this.conflictEngine.validateAssignment(eB, eB).valid) {
                                                bothOk = true;
                                                break;
                                            }
                                        }
                                        if (bothOk) break;
                                    }
                                    if (bothOk) {
                                        pairedCount++;
                                        pairedMutual = true;
                                        break;
                                    }
                                    eA.day_id = oDA; eA.time_slot_id = oSA; eA.room_id = oRA;
                                    eB.day_id = oDB; eB.time_slot_id = oSB; eB.room_id = oRB;
                                    this.conflictEngine.updateContext(newEntries);
                                }
                            }
                        }
                    }
                }
            }

            // 1c. Eliminate remaining interior ---- half-gaps for merged sections by shifting an unpaired
            // unshared theory slot out of the middle between a partner section's classes when an adjacent/boundary slot is cleaner!
            for (const [, secsInGroup] of mergeMap.entries()) {
                if (secsInGroup.length < 2) continue;
                for (let i = 0; i < secsInGroup.length; i++) {
                    for (let j = 0; j < secsInGroup.length; j++) {
                        if (i === j) continue;
                        const secA = secsInGroup[i];
                        const secB = secsInGroup[j];
                        for (const day of validDays) {
                            const regsB = newEntries.filter(e => e.section_id === secB.id && e.day_id === day.id && !e.isLibrary && !e.isRemedial && !e.isSelfLearning);
                            if (regsB.length < 2) continue;
                            const ordsB = regsB.map(e => getOrder(e.time_slot_id)).filter(o => o > 0);
                            const minB = Math.min(...ordsB), maxB = Math.max(...ordsB);
                            const interiorUnsharedA = newEntries.filter(e => {
                                if (e.section_id !== secA.id || e.day_id !== day.id || !isMovable(e)) return false;
                                if (newEntries.some(eb => eb.section_id === secB.id && eb.day_id === day.id && eb.time_slot_id === e.time_slot_id)) return false;
                                const o = getOrder(e.time_slot_id);
                                return o > minB && o < maxB;
                            });
                            for (const eA of interiorUnsharedA) {
                                const remA = newEntries.filter(e => e.section_id === secA.id && e.day_id === day.id && e !== eA && !e.isLibrary && !e.isRemedial && !e.isSelfLearning);
                                const remOrdsA = remA.map(e => getOrder(e.time_slot_id)).sort((a, b) => a - b);
                                if (remOrdsA.length === 1) continue;
                                if (remOrdsA.length >= 2 && sortedValidSlots.some(s => !isBreakOrder(s.slot_order) && s.slot_order > remOrdsA[0] && s.slot_order < remOrdsA[remOrdsA.length - 1] && !remOrdsA.includes(s.slot_order))) continue;

                                const oD = eA.day_id, oS = eA.time_slot_id, oR = eA.room_id;
                                let relocatedCleanly = false;
                                const targets = [];
                                for (const tDay of validDays) {
                                    if (tDay.id !== oD && newEntries.some(e => e.section_id === secA.id && e.day_id === tDay.id && e.subject_id === eA.subject_id)) continue;
                                    const tRegsA = newEntries.filter(e => e.section_id === secA.id && e.day_id === tDay.id && e !== eA && !e.isLibrary && !e.isRemedial && !e.isSelfLearning);
                                    if (tRegsA.length === 0 || tRegsA.length >= 6) continue;
                                    const tOrdsA = tRegsA.map(e => getOrder(e.time_slot_id));
                                    const tRegsB = newEntries.filter(e => e.section_id === secB.id && e.day_id === tDay.id && !e.isLibrary && !e.isRemedial && !e.isSelfLearning);
                                    const tOrdsB = tRegsB.map(e => getOrder(e.time_slot_id));
                                    const minTB = tOrdsB.length > 0 ? Math.min(...tOrdsB) : 99;
                                    const maxTB = tOrdsB.length > 0 ? Math.max(...tOrdsB) : -1;

                                    for (const ts of sortedValidSlots) {
                                        if (eA.is_online === 1 && !isOnlineSlot(ts)) continue;
                                        if (newEntries.some(e => e.section_id === secA.id && e.day_id === tDay.id && e.time_slot_id === ts.id)) continue;
                                        if (!tOrdsA.some(o => Math.abs(o - ts.slot_order) === 1)) continue;
                                        const bOccupiedHere = newEntries.some(e => e.section_id === secB.id && e.day_id === tDay.id && e.time_slot_id === ts.id);
                                        if (bOccupiedHere) continue; // Only looking for boundary-clean or unshared-partner slots
                                        const isInteriorOnTargetB = tOrdsB.length >= 2 && ts.slot_order > minTB && ts.slot_order < maxTB;
                                        if (isInteriorOnTargetB) continue; // Don't swap one ---- gap for another ---- gap!
                                        const morningRank = (firstBreakOrder > 0 && ts.slot_order < firstBreakOrder) ? 0 : 1;
                                        targets.push({ tDay, ts, score: morningRank * 50 + ts.slot_order });
                                    }
                                }
                                targets.sort((a, b) => a.score - b.score);
                                for (const { tDay, ts } of targets) {
                                    eA.day_id = tDay.id; eA.time_slot_id = ts.id;
                                    const roomsA = eA.is_online === 1 ? [null] : listMoveCandidateRoomIds(secA, 'theory', eA.subject_id, eA.teacher_id, secA.student_strength || 30, oR, true);
                                    for (const rid of roomsA) {
                                        eA.room_id = rid;
                                        this.conflictEngine.updateContext(newEntries);
                                        if (this.conflictEngine.validateAssignment(eA, eA).valid) {
                                            relocatedCleanly = true;
                                            pairedCount++;
                                            break;
                                        }
                                    }
                                    if (relocatedCleanly) break;
                                    eA.day_id = oD; eA.time_slot_id = oS; eA.room_id = oR;
                                    this.conflictEngine.updateContext(newEntries);
                                }
                            }
                        }
                    }
                }
            }

            // 2. Eliminate afternoon-only days for offline classes when morning slots (P1..P4) have available teachers & free own/shared rooms!
            let movedPostLunchDaysCount = 0;
            if (preLunchSlots.length >= 2) {
                for (const [, sec] of context.sections.entries()) {
                    if (isOnlineSection(sec.id)) continue;
                    for (const day of validDays) {
                        const regs = newEntries.filter(
                            e => e.section_id === sec.id && e.day_id === day.id && !e.isLibrary && !e.isRemedial && !e.isSelfLearning
                        );
                        if (regs.length === 0 || regs.length > preLunchSlots.length) continue;
                        if (regs.some(e => e.is_online === 1 || e.isShared || e.isParallelElective || isEntryPinnedByPreference(e))) continue;

                        const minRegOrd = Math.min(...regs.map(e => getOrder(e.time_slot_id)));
                        if (minRegOrd < firstBreakOrder) continue; // Already has at least 1 class before lunch

                        // Group into sessions (keep 2-slot lab blocks paired together; 1-slot theory standalone)
                        const sessMap = new Map();
                        for (const e of regs) {
                            const sid = e.lab_group_id || (`t_${e.id}_${e.time_slot_id}_${e.subject_id}`);
                            if (!sessMap.has(sid)) sessMap.set(sid, []);
                            sessMap.get(sid).push(e);
                        }
                        const sessions = Array.from(sessMap.values())
                            .sort((a, b) => b.length - a.length || Math.min(...a.map(x => getOrder(x.time_slot_id))) - Math.min(...b.map(x => getOrder(x.time_slot_id))));

                        const backups = regs.map(e => ({ entry: e, slot: e.time_slot_id, room: e.room_id }));
                        const usedPreSlotIds = new Set();
                        let movedAll = true;

                        for (const grp of sessions) {
                            let placedGrp = false;
                            const isLabGrp = grp.some(g => Boolean(g.lab_group_id));
                            const grpSorted = [...grp].sort((a, b) => getOrder(a.time_slot_id) - getOrder(b.time_slot_id));

                            if (isLabGrp && grpSorted.length >= 2) {
                                const origLabRooms = grpSorted.map(g => g.room_id);
                                // Try consecutive pre-lunch lab windows (P1-P2, P3-P4)
                                for (let k = 0; k < preLunchSlots.length - 1; k++) {
                                    const s1 = preLunchSlots[k];
                                    const s2 = preLunchSlots[k + 1];
                                    if (s2.slot_order - s1.slot_order !== 1) continue;
                                    if (usedPreSlotIds.has(s1.id) || usedPreSlotIds.has(s2.id)) continue;

                                    grpSorted[0].room_id = origLabRooms[0];
                                    grpSorted[1].room_id = origLabRooms[1];
                                    grpSorted[0].time_slot_id = s1.id;
                                    grpSorted[1].time_slot_id = s2.id;
                                    this.conflictEngine.updateContext(newEntries);
                                    const v1 = this.conflictEngine.validateAssignment(grpSorted[0], grpSorted[0]);
                                    const v2 = this.conflictEngine.validateAssignment(grpSorted[1], grpSorted[1]);
                                    if (v1.valid && v2.valid) {
                                        usedPreSlotIds.add(s1.id);
                                        usedPreSlotIds.add(s2.id);
                                        placedGrp = true;
                                        break;
                                    }
                                    // Try alternate compatible lab room only if not explicitly allocated in section_subjects
                                    const alloc = context.allocationsList.find(a => a.section_id === sec.id && a.subject_id === grpSorted[0].subject_id && (a.allocation_type === 'lab' || a.subject_type === 'lab'));
                                    if ((!alloc || !alloc.room_id) && ((v1.reason && v1.reason.includes('Room')) || (v2.reason && v2.reason.includes('Room')))) {
                                        const altLabId = findRoom(
                                            { section_id: sec.id, subject_id: grpSorted[0].subject_id, teacher_id: grpSorted[0].teacher_id },
                                            'lab', day.id, s1.id, sec.student_strength || 30, false, s2.id, 1
                                        );
                                        if (altLabId) {
                                            grpSorted[0].room_id = altLabId;
                                            grpSorted[1].room_id = altLabId;
                                            this.conflictEngine.updateContext(newEntries);
                                            if (this.conflictEngine.validateAssignment(grpSorted[0], grpSorted[0]).valid &&
                                                this.conflictEngine.validateAssignment(grpSorted[1], grpSorted[1]).valid) {
                                                usedPreSlotIds.add(s1.id);
                                                usedPreSlotIds.add(s2.id);
                                                placedGrp = true;
                                                break;
                                            }
                                        }
                                    }
                                }
                            } else {
                                // Single-slot theory session -> pick earliest free pre-lunch slot, switching to any free own/shared classroom if home_room is busy
                                const entry = grpSorted[0];
                                const origRoom = entry.room_id;
                                for (const ts of preLunchSlots) {
                                    if (usedPreSlotIds.has(ts.id)) continue;
                                    entry.room_id = origRoom;
                                    entry.time_slot_id = ts.id;
                                    this.conflictEngine.updateContext(newEntries);
                                    const v = this.conflictEngine.validateAssignment(entry, entry);
                                    if (v.valid) {
                                        usedPreSlotIds.add(ts.id);
                                        placedGrp = true;
                                        break;
                                    }
                                    if (v.reason && v.reason.includes('Room')) {
                                        const altRoomId = findRoom(
                                            { section_id: sec.id, subject_id: entry.subject_id, teacher_id: entry.teacher_id },
                                            'theory', day.id, ts.id, sec.student_strength || 30, false, null, 1
                                        );
                                        if (altRoomId) {
                                            entry.room_id = altRoomId;
                                            this.conflictEngine.updateContext(newEntries);
                                            if (this.conflictEngine.validateAssignment(entry, entry).valid) {
                                                usedPreSlotIds.add(ts.id);
                                                placedGrp = true;
                                                break;
                                            }
                                        }
                                    }
                                }
                            }

                            if (!placedGrp) {
                                movedAll = false;
                                break;
                            }
                        }

                        if (movedAll) {
                            movedPostLunchDaysCount++;
                        } else {
                            backups.forEach(b => {
                                b.entry.time_slot_id = b.slot;
                                b.entry.room_id = b.room;
                            });
                            this.conflictEngine.updateContext(newEntries);

                            // Partial rescue: if the day has BOTH post-lunch Lab + Theory (or Lab sitting at P8-P9),
                            // anchor Theory right BEFORE lunch (P4, P3...) in any free own/shared room AND pull Lab up to P6-P7
                            // so the class never starts after lunch and drags until P9!
                            const labRegs = regs.filter(e => Boolean(e.lab_group_id)).sort((a, b) => getOrder(a.time_slot_id) - getOrder(b.time_slot_id));
                            const theoryRegs = regs.filter(e => !e.lab_group_id).sort((a, b) => getOrder(b.time_slot_id) - getOrder(a.time_slot_id));

                            if (labRegs.length === 2 && theoryRegs.length >= 1) {
                                const rescueBackups = regs.map(e => ({ entry: e, slot: e.time_slot_id, room: e.room_id }));
                                // 1. Pull Lab into the earliest post-lunch block (P6-P7) if currently at P8-P9
                                const postPairs = [];
                                const postLunchSlots = sortedValidSlots.filter(s => s.slot_order >= firstBreakOrder);
                                for (let k = 0; k < postLunchSlots.length - 1; k++) {
                                    if (postLunchSlots[k + 1].slot_order - postLunchSlots[k].slot_order === 1 &&
                                        validLabStartOrders.includes(postLunchSlots[k].slot_order)) {
                                        postPairs.push([postLunchSlots[k], postLunchSlots[k + 1]]);
                                    }
                                }
                                // Free theory slots briefly in conflict check by moving theory to pre-lunch ending at P4
                                const preBackwards = [...preLunchSlots].sort((a, b) => b.slot_order - a.slot_order);
                                const theoryTargets = preBackwards.slice(0, theoryRegs.length);
                                let rescuedTheory = theoryTargets.length === theoryRegs.length;

                                const assignTheoryOrder = (entriesToPlace, slotsToFill) => {
                                    const stepBackups = entriesToPlace.map(e => ({ entry: e, slot: e.time_slot_id, room: e.room_id }));
                                    for (let idx = 0; idx < entriesToPlace.length; idx++) {
                                        const tEntry = entriesToPlace[idx];
                                        const targetSlot = slotsToFill[idx];
                                        tEntry.time_slot_id = targetSlot.id;
                                        this.conflictEngine.updateContext(newEntries);
                                        let v = this.conflictEngine.validateAssignment(tEntry, tEntry);
                                        if (!v.valid && v.reason && v.reason.includes('Room')) {
                                            const altRoom = findRoom(
                                                { section_id: sec.id, subject_id: tEntry.subject_id, teacher_id: tEntry.teacher_id },
                                                'theory', day.id, targetSlot.id, sec.student_strength || 30, false, null, 1
                                            );
                                            if (altRoom) {
                                                tEntry.room_id = altRoom;
                                                this.conflictEngine.updateContext(newEntries);
                                                v = this.conflictEngine.validateAssignment(tEntry, tEntry);
                                            }
                                        }
                                        if (!v.valid) {
                                            stepBackups.forEach(b => { b.entry.time_slot_id = b.slot; b.entry.room_id = b.room; });
                                            this.conflictEngine.updateContext(newEntries);
                                            return false;
                                        }
                                    }
                                    return true;
                                };

                                if (rescuedTheory) {
                                    let ok = assignTheoryOrder(theoryRegs, theoryTargets);
                                    if (!ok && theoryRegs.length === 2) {
                                        ok = assignTheoryOrder([theoryRegs[1], theoryRegs[0]], theoryTargets);
                                    }
                                    rescuedTheory = ok;
                                }

                                if (rescuedTheory) {
                                    // Also ensure the remaining Lab sits right after lunch (P6-P7) if currently at P8-P9
                                    const curLabMin = Math.min(...labRegs.map(e => getOrder(e.time_slot_id)));
                                    if (postPairs.length > 0 && curLabMin > postPairs[0][0].slot_order) {
                                        const [p1, p2] = postPairs[0];
                                        const oldLabSlots = labRegs.map(e => e.time_slot_id);
                                        labRegs[0].time_slot_id = p1.id;
                                        labRegs[1].time_slot_id = p2.id;
                                        this.conflictEngine.updateContext(newEntries);
                                        if (!this.conflictEngine.validateAssignment(labRegs[0], labRegs[0]).valid ||
                                            !this.conflictEngine.validateAssignment(labRegs[1], labRegs[1]).valid) {
                                            labRegs[0].time_slot_id = oldLabSlots[0];
                                            labRegs[1].time_slot_id = oldLabSlots[1];
                                            this.conflictEngine.updateContext(newEntries);
                                        }
                                    }
                                    movedPostLunchDaysCount++;
                                } else {
                                    rescueBackups.forEach(b => {
                                        b.entry.time_slot_id = b.slot;
                                        b.entry.room_id = b.room;
                                    });
                                    this.conflictEngine.updateContext(newEntries);
                                }
                            } else if (labRegs.length === 2 && theoryRegs.length === 0) {
                                // Standalone afternoon 2-slot lab: try switching to any free compatible lab in P1-P2 or P3-P4
                                const lBackups = labRegs.map(e => ({ entry: e, slot: e.time_slot_id, room: e.room_id }));
                                let labMovedToMorning = false;
                                for (let k = 0; k < preLunchSlots.length - 1; k++) {
                                    const s1 = preLunchSlots[k];
                                    const s2 = preLunchSlots[k + 1];
                                    if (s2.slot_order - s1.slot_order !== 1) continue;
                                    labRegs[0].time_slot_id = s1.id;
                                    labRegs[1].time_slot_id = s2.id;
                                    this.conflictEngine.updateContext(newEntries);
                                    const altLabId = findRoom(
                                        { section_id: sec.id, subject_id: labRegs[0].subject_id, teacher_id: labRegs[0].teacher_id },
                                        'lab', day.id, s1.id, sec.student_strength || 30, false, s2.id, 1
                                    );
                                    if (altLabId) {
                                        labRegs[0].room_id = altLabId;
                                        labRegs[1].room_id = altLabId;
                                        this.conflictEngine.updateContext(newEntries);
                                        if (this.conflictEngine.validateAssignment(labRegs[0], labRegs[0]).valid &&
                                            this.conflictEngine.validateAssignment(labRegs[1], labRegs[1]).valid) {
                                            labMovedToMorning = true;
                                            movedPostLunchDaysCount++;
                                            break;
                                        }
                                    }
                                    lBackups.forEach(b => {
                                        b.entry.time_slot_id = b.slot;
                                        b.entry.room_id = b.room;
                                    });
                                    this.conflictEngine.updateContext(newEntries);
                                }
                                if (!labMovedToMorning) {
                                    lBackups.forEach(b => {
                                        b.entry.time_slot_id = b.slot;
                                        b.entry.room_id = b.room;
                                    });
                                    this.conflictEngine.updateContext(newEntries);
                                }
                            }
                        }
                    }
                }
            }
            if (pairedCount > 0 || movedPostLunchDaysCount > 0) {
                console.log(`[Merged Pair & Post-Lunch Guard] Paired ${pairedCount} merged unshared slot(s), moved ${movedPostLunchDaysCount} post-lunch-only day(s) to morning.`);
            }
        };

        // Post-processing guard:
        // 1. Keep cross-building sessions (e.g. Chemistry Lab in B Block) at First (when morning <=P4) or Last (when afternoon >=P5) boundary
        //    so students never commute from another building back to home building for trailing slot(s) or sandwich cross-building classes.
        // 2. Ensure every day that visits another building ALSO has at least 2 home-building slots (min 2 E-Block slots on B-Block days).
        const enforceCrossBuildingBoundaries = () => {
            const nonBreakSlots = [...validSlots].filter(s => s.slot_type !== 'break').sort((a, b) => a.slot_order - b.slot_order);
            const getOrder = (slotId) => nonBreakSlots.find(s => s.id === slotId)?.slot_order || 0;
            const getIdx = (order) => nonBreakSlots.findIndex(s => s.slot_order === order);
            let fixedCrossCount = 0;

            for (const day of validDays) {
                for (const [, sec] of context.sections.entries()) {
                    if (!sec?.building_id) continue;
                    for (let pass = 0; pass < 5; pass++) {
                        const regEntries = newEntries.filter(
                            e => e.section_id === sec.id && e.day_id === day.id && !e.isLibrary && !e.isRemedial && !e.isSelfLearning
                        );
                        if (regEntries.length < 2) break;

                        const allCross = regEntries.filter(e => isCrossBuildingEntry(e));
                        if (allCross.length === 0) break;

                        const crossOrders = allCross.map(e => getOrder(e.time_slot_id)).filter(Boolean);
                        const crossMin = Math.min(...crossOrders);
                        const crossMax = Math.max(...crossOrders);
                        const homeEntries = regEntries.filter(e => !isCrossBuildingEntry(e));
                        const homeBefore = homeEntries.filter(e => getOrder(e.time_slot_id) < crossMin);
                        const homeAfter = homeEntries.filter(e => getOrder(e.time_slot_id) > crossMax);

                        const needAfternoonFix = crossMin >= 5 && homeAfter.length > 0;
                        const needMorningFix = crossMax <= 4 && homeBefore.length > 0 && homeAfter.length > 0;
                        const needMinHomeSlots = homeEntries.length < 2;

                        if (!needAfternoonFix && !needMorningFix && !needMinHomeSlots) break;

                        let fixedThisRound = false;
                        const usedOrders = new Set(regEntries.map(e => getOrder(e.time_slot_id)));

                        // Strategy 1: Relocate wrong-side home classes (e.g. P8 MCA after P6-P7 CHEM [B Block]) to before crossMin (P4/P3/...)
                        if (needAfternoonFix || needMorningFix) {
                            const candidatesToMove = (crossMin >= 5 ? homeAfter : homeBefore)
                                .filter(e => !e.lab_group_id && !e.isShared && !e.isParallelElective && !isEntryPinnedByPreference(e));

                            for (const cand of candidatesToMove) {
                                const origSlotId = cand.time_slot_id;
                                const candIdx = newEntries.indexOf(cand);
                                if (candIdx === -1) continue;

                                const homeSideOrders = (crossMin >= 5 ? homeBefore : homeAfter).map(e => getOrder(e.time_slot_id));
                                const targetSlots = nonBreakSlots
                                    .filter(s => {
                                        if (usedOrders.has(s.slot_order)) return false;
                                        if (crossMin >= 5 && s.slot_order >= crossMin) return false;
                                        if (crossMin < 5 && s.slot_order <= crossMax) return false;
                                        if (homeSideOrders.length > 0) {
                                            const sideMin = Math.min(...homeSideOrders);
                                            const sideMax = Math.max(...homeSideOrders);
                                            const sIdx = getIdx(s.slot_order);
                                            const mIdx1 = getIdx(sideMin);
                                            const mIdx2 = getIdx(sideMax);
                                            return Math.abs(sIdx - mIdx1) === 1 || Math.abs(sIdx - mIdx2) === 1 || (sIdx > mIdx1 && sIdx < mIdx2);
                                        }
                                        // If homeBefore is empty and crossMin >= 5, pick P4/P3 right before crossMin (contiguous pre-lunch end)
                                        return true;
                                    })
                                    .sort((a, b) => (crossMin >= 5 ? b.slot_order - a.slot_order : a.slot_order - b.slot_order));

                                for (const ts of targetSlots) {
                                    if (isOnlineSection(cand.section_id) && !isOnlineSlot(ts)) continue;
                                    newEntries.splice(candIdx, 1);
                                    const prop = { ...cand, time_slot_id: ts.id };
                                    this.conflictEngine.updateContext(newEntries);
                                    if (this.conflictEngine.validateAssignment(prop).valid) {
                                        newEntries.push(prop);
                                        this.conflictEngine.updateContext(newEntries);
                                        fixedCrossCount++;
                                        fixedThisRound = true;
                                        break;
                                    }
                                    if (!cand.is_online) {
                                        const altRoomId = findRoom(
                                            { section_id: cand.section_id, subject_id: cand.subject_id, teacher_id: cand.teacher_id },
                                            'theory', day.id, ts.id, sec.student_strength || 30, false, null, 1
                                        );
                                        if (altRoomId) {
                                            const propAlt = { ...cand, time_slot_id: ts.id, room_id: altRoomId };
                                            this.conflictEngine.updateContext(newEntries);
                                            if (this.conflictEngine.validateAssignment(propAlt).valid) {
                                                newEntries.push(propAlt);
                                                this.conflictEngine.updateContext(newEntries);
                                                fixedCrossCount++;
                                                fixedThisRound = true;
                                                break;
                                            }
                                        }
                                    }
                                    newEntries.splice(candIdx, 0, cand);
                                    this.conflictEngine.updateContext(newEntries);
                                }
                                if (fixedThisRound) break;

                                // Strategy 1c: Shift a homeBefore/homeAfter pivot outward by 1 slot to vacate its slot for cand
                                const pivotPool = (crossMin >= 5 ? homeBefore : homeAfter)
                                    .filter(e => !e.lab_group_id && !e.isShared && !e.isParallelElective && !isEntryPinnedByPreference(e));
                                for (const pivot of pivotPool) {
                                    const pivotOrder = getOrder(pivot.time_slot_id);
                                    const pivotIdxInArr = getIdx(pivotOrder);
                                    const outwardSlot = nonBreakSlots[crossMin >= 5 ? pivotIdxInArr - 1 : pivotIdxInArr + 1];
                                    if (!outwardSlot || usedOrders.has(outwardSlot.slot_order)) continue;
                                    if (isOnlineSection(pivot.section_id) && !isOnlineSlot(outwardSlot)) continue;

                                    const savedPivotSlot = pivot.time_slot_id;
                                    const savedCandSlot = cand.time_slot_id;
                                    const withoutBoth = newEntries.filter(e => e !== cand && e !== pivot);
                                    const pProp = { ...pivot, time_slot_id: outwardSlot.id };
                                    const cProp = { ...cand, time_slot_id: savedPivotSlot };

                                    newEntries.splice(0, newEntries.length, ...withoutBoth);
                                    this.conflictEngine.updateContext(newEntries);
                                    if (this.conflictEngine.validateAssignment(pProp).valid) {
                                        newEntries.push(pProp);
                                        this.conflictEngine.updateContext(newEntries);
                                        if (this.conflictEngine.validateAssignment(cProp).valid) {
                                            newEntries.push(cProp);
                                            this.conflictEngine.updateContext(newEntries);
                                            fixedCrossCount++;
                                            fixedThisRound = true;
                                            break;
                                        }
                                    }
                                    pivot.time_slot_id = savedPivotSlot;
                                    cand.time_slot_id = savedCandSlot;
                                    newEntries.splice(0, newEntries.length, ...withoutBoth, pivot, cand);
                                    this.conflictEngine.updateContext(newEntries);
                                }
                                if (fixedThisRound) break;

                                // Fallback Strategy 1b: Move trailing/leading home theory class onto another weekday without breaking continuity
                                const otherDays = validDays.filter(d => d.id !== day.id);
                                for (const destDay of otherDays) {
                                    const alreadyHasSubj = newEntries.some(e => e.section_id === sec.id && e.day_id === destDay.id && e.subject_id === cand.subject_id);
                                    if (alreadyHasSubj) continue;
                                    const destReg = newEntries.filter(e => e.section_id === sec.id && e.day_id === destDay.id && !e.isLibrary && !e.isRemedial && !e.isSelfLearning);
                                    if (destReg.length >= 6 || destReg.length === 0) continue;
                                    const destCross = destReg.filter(e => isCrossBuildingEntry(e)).map(e => getOrder(e.time_slot_id));
                                    const destOrders = destReg.map(e => getOrder(e.time_slot_id)).filter(Boolean);
                                    const destMin = Math.min(...destOrders);
                                    const destMax = Math.max(...destOrders);

                                    const adjSlots = nonBreakSlots.filter(s => {
                                        if (destOrders.includes(s.slot_order)) return false;
                                        if (destCross.length > 0) {
                                            const cMin = Math.min(...destCross);
                                            const cMax = Math.max(...destCross);
                                            if (cMin >= 5 && s.slot_order >= cMin) return false;
                                            if (cMax <= 4 && s.slot_order <= cMax) return false;
                                        }
                                        const sIdx = getIdx(s.slot_order);
                                        return sIdx === getIdx(destMin) - 1 || sIdx === getIdx(destMax) + 1;
                                    });

                                    for (const ts of adjSlots) {
                                        if (cand.is_online === 1 && !isOnlineSlot(ts)) continue;
                                        newEntries.splice(candIdx, 1);
                                        const prop = { ...cand, day_id: destDay.id, time_slot_id: ts.id };
                                        this.conflictEngine.updateContext(newEntries);
                                        if (this.conflictEngine.validateAssignment(prop).valid) {
                                            newEntries.push(prop);
                                            this.conflictEngine.updateContext(newEntries);
                                            fixedCrossCount++;
                                            fixedThisRound = true;
                                            break;
                                        }
                                        newEntries.splice(candIdx, 0, cand);
                                        this.conflictEngine.updateContext(newEntries);
                                    }
                                    if (fixedThisRound) break;
                                }
                                if (fixedThisRound) break;
                                cand.time_slot_id = origSlotId;
                            }
                        }

                        // Strategy 2: Guarantee at least 2 home-building slots on this cross-building day by pulling 1 from a donor day
                        if (!fixedThisRound && homeEntries.length < 2) {
                            const existingHomeOrders = homeEntries.map(e => getOrder(e.time_slot_id)).filter(Boolean);
                            const candidateDestSlots = nonBreakSlots
                                .filter(s => !usedOrders.has(s.slot_order))
                                .filter(s => crossMin >= 5 ? s.slot_order < crossMin : s.slot_order > crossMax)
                                .filter(s => {
                                    if (existingHomeOrders.length === 0) return true;
                                    const sMin = Math.min(...existingHomeOrders);
                                    const sMax = Math.max(...existingHomeOrders);
                                    const sIdx = getIdx(s.slot_order);
                                    return sIdx === getIdx(sMin) - 1 || sIdx === getIdx(sMax) + 1;
                                })
                                .sort((a, b) => (crossMin >= 5 ? b.slot_order - a.slot_order : a.slot_order - b.slot_order));

                            const donorDays = validDays
                                .filter(d => d.id !== day.id)
                                .map(d => {
                                    const dRegs = newEntries.filter(e => e.section_id === sec.id && e.day_id === d.id && !e.isLibrary && !e.isRemedial && !e.isSelfLearning);
                                    const dCross = dRegs.filter(e => isCrossBuildingEntry(e));
                                    const dTheory = dRegs.filter(e => !e.lab_group_id && !isCrossBuildingEntry(e) && !e.isShared && !e.isParallelElective && !isEntryPinnedByPreference(e));
                                    const minReqLeft = dCross.length > 0 ? 3 : 3; // Keep donor day healthy (>= 2 home slots left after pulling 1)
                                    return { day: d, dRegs, dTheory, count: dRegs.length, hasCross: dCross.length > 0, minReqLeft };
                                })
                                .filter(dd => dd.count >= dd.minReqLeft && dd.dTheory.length > 0)
                                .sort((a, b) => (a.hasCross !== b.hasCross ? (a.hasCross ? 1 : -1) : b.count - a.count));

                            for (const donor of donorDays) {
                                // Only move a boundary class (first or last) on donor day so pulling it never leaves an internal gap
                                const dOrders = donor.dRegs.map(e => getOrder(e.time_slot_id)).filter(Boolean);
                                const dMin = Math.min(...dOrders);
                                const dMax = Math.max(...dOrders);
                                const movableDonorTheory = donor.dTheory.filter(e => {
                                    const o = getOrder(e.time_slot_id);
                                    return o === dMin || o === dMax;
                                });
                                for (const pullCand of movableDonorTheory) {
                                    const pullIdx = newEntries.indexOf(pullCand);
                                    if (pullIdx === -1) continue;
                                    const origDay = pullCand.day_id;
                                    const origSlot = pullCand.time_slot_id;
                                    const origRoom = pullCand.room_id;

                                    for (const ts of candidateDestSlots) {
                                        if (pullCand.is_online === 1 && !isOnlineSlot(ts)) continue;
                                        newEntries.splice(pullIdx, 1);
                                        const prop = { ...pullCand, day_id: day.id, time_slot_id: ts.id };
                                        this.conflictEngine.updateContext(newEntries);
                                        if (this.conflictEngine.validateAssignment(prop).valid) {
                                            newEntries.push(prop);
                                            this.conflictEngine.updateContext(newEntries);
                                            fixedCrossCount++;
                                            fixedThisRound = true;
                                            break;
                                        }
                                        if (!pullCand.is_online) {
                                            const altRoomId = findRoom(
                                                { section_id: pullCand.section_id, subject_id: pullCand.subject_id, teacher_id: pullCand.teacher_id },
                                                'theory', day.id, ts.id, sec.student_strength || 30, false, null, 1
                                            );
                                            if (altRoomId) {
                                                const propAlt = { ...pullCand, day_id: day.id, time_slot_id: ts.id, room_id: altRoomId };
                                                this.conflictEngine.updateContext(newEntries);
                                                if (this.conflictEngine.validateAssignment(propAlt).valid) {
                                                    newEntries.push(propAlt);
                                                    this.conflictEngine.updateContext(newEntries);
                                                    fixedCrossCount++;
                                                    fixedThisRound = true;
                                                    break;
                                                }
                                            }
                                        }
                                        pullCand.day_id = origDay;
                                        pullCand.time_slot_id = origSlot;
                                        pullCand.room_id = origRoom;
                                        newEntries.splice(pullIdx, 0, pullCand);
                                        this.conflictEngine.updateContext(newEntries);
                                    }
                                    if (fixedThisRound) break;
                                }
                                if (fixedThisRound) break;
                            }
                        }

                        if (!fixedThisRound) break;
                    }
                }
            }
            if (fixedCrossCount > 0) {
                console.log(`[Cross-Building Boundary Guard] Shifted ${fixedCrossCount} class(es) so other-building sessions stay at First/Last boundary with min 2 home slots.`);
            }
        };

        // Aggressive Morning-Shift Compactor:
        // Pull days starting late (P6+, P4, P3, and optionally P2) forward to start at P1 (09:30) or earliest morning slot,
        // reusing classrooms vacated by other classes in Labs / Online sessions (keeping min 2 classes in the same alternate room when possible).
        const shiftLateStartsToMorning = () => {
            if (!validSlots || validSlots.length === 0) return;
            const sortedValidSlots = [...validSlots].sort((a, b) => a.slot_order - b.slot_order);
            const preLunchSlots = sortedValidSlots.filter(s => s.slot_order < firstBreakOrder);
            const postLunchSlots = sortedValidSlots.filter(s => s.slot_order >= firstBreakOrder);
            const getOrder = (slotId) => sortedValidSlots.find(s => s.id === slotId)?.slot_order || -1;
            const isMovableSingle = (e) => e && !e.isLibrary && !e.isRemedial && !e.isSelfLearning && !e.isShared && !e.mergedSubjectGroupId && !e.isParallelElective && !isEntryPinnedByPreference(e);
            const isMovableClusterItem = (e) => e && !e.isLibrary && !e.isRemedial && !e.isSelfLearning && !e.mergedSubjectGroupId && !e.isParallelElective && !isEntryPinnedByPreference(e);

            const permuteUpTo = (arr, limit = 24) => {
                if (arr.length <= 1) return [arr];
                if (arr.length <= 4) {
                    const out = [];
                    const used = new Array(arr.length).fill(false);
                    const cur = [];
                    const dfs = () => {
                        if (out.length >= limit) return;
                        if (cur.length === arr.length) { out.push([...cur]); return; }
                        for (let i = 0; i < arr.length; i++) {
                            if (used[i]) continue;
                            used[i] = true;
                            cur.push(arr[i]);
                            dfs();
                            cur.pop();
                            used[i] = false;
                        }
                    };
                    dfs();
                    return out;
                }
                const out = [arr];
                for (let sh = 1; sh < arr.length && out.length < limit; sh++) {
                    out.push([...arr.slice(sh), ...arr.slice(0, sh)]);
                }
                return out;
            };

            const buildSessionArrangements = (sessions) => {
                const labs = sessions.filter(grp => Boolean(grp[0]?.lab_group_id) && grp.length === 2);
                const others = sessions.filter(grp => !grp[0]?.lab_group_id || grp.length !== 2);
                const theoryPerms = permuteUpTo(others, 24);
                const arrangements = [];
                if (labs.length === 0) {
                    return theoryPerms;
                }
                // Try placing Labs FIRST (e.g. P1-P2) OR after 1/2/3 theories (e.g. P3-P4 when valid) with every theory permutation
                const insertPositions = new Set([0, 1, 2, others.length]);
                for (const tPerm of theoryPerms) {
                    for (const pos of insertPositions) {
                        if (pos > tPerm.length) continue;
                        arrangements.push([
                            ...tPerm.slice(0, pos),
                            ...labs,
                            ...tPerm.slice(pos)
                        ]);
                    }
                }
                return arrangements;
            };

            const tryPlaceTheoryEntryInSlot = (e, sec, dayId, targetSlot, stickyAltRoomRef) => {
                const oSlot = e.time_slot_id;
                const oRoom = e.room_id;
                e.time_slot_id = targetSlot.id;
                const tryRooms = [];
                if (e.is_online === 1) {
                    tryRooms.push(null);
                } else {
                    if (oRoom) tryRooms.push(oRoom);
                    if (stickyAltRoomRef.id && stickyAltRoomRef.id !== oRoom) tryRooms.push(stickyAltRoomRef.id);
                    const vacOrShared = findRoom({ section_id: sec.id, subject_id: e.subject_id, teacher_id: e.teacher_id }, 'theory', dayId, targetSlot.id, sec.student_strength || 30, false, null, 1);
                    if (vacOrShared && !tryRooms.includes(vacOrShared)) tryRooms.push(vacOrShared);
                    const broadFallback = findRoom({ section_id: sec.id, subject_id: e.subject_id, teacher_id: e.teacher_id }, 'theory', dayId, targetSlot.id, sec.student_strength || 30, false, null, 0);
                    if (broadFallback && !tryRooms.includes(broadFallback)) tryRooms.push(broadFallback);
                    listMoveCandidateRoomIds(sec, 'theory', e.subject_id, e.teacher_id, sec.student_strength || 30, oRoom, true)
                        .forEach(rid => { if (!tryRooms.includes(rid)) tryRooms.push(rid); });
                }
                for (const rId of tryRooms) {
                    e.room_id = rId;
                    this.conflictEngine.updateContext(newEntries);
                    if (this.conflictEngine.validateAssignment(e, e).valid) {
                        if (rId && rId !== sec.home_room_id) stickyAltRoomRef.id = rId;
                        return true;
                    }
                }
                e.time_slot_id = oSlot;
                e.room_id = oRoom;
                this.conflictEngine.updateContext(newEntries);
                return false;
            };

            const tryPlaceLabPairInSlots = (g0, g1, sec, dayId, ts1, ts2, allowSameBldgAltLab) => {
                const oSlot0 = g0.time_slot_id, oSlot1 = g1.time_slot_id;
                const oRoom0 = g0.room_id, oRoom1 = g1.room_id;
                g0.time_slot_id = ts1.id;
                g1.time_slot_id = ts2.id;
                this.conflictEngine.updateContext(newEntries);
                let validPair = this.conflictEngine.validateAssignment(g0, g0).valid &&
                    this.conflictEngine.validateAssignment(g1, g1).valid;

                if (!validPair && g0.is_online !== 1) {
                    const alloc = context.allocationsList.find(a => a.section_id === sec.id && a.subject_id === g0.subject_id && a.allocation_type === 'lab');
                    const canTryAlt = allowSameBldgAltLab || !alloc || !alloc.room_id;
                    if (canTryAlt) {
                        const altLab = findRoom({ section_id: sec.id, subject_id: g0.subject_id, teacher_id: g0.teacher_id }, 'lab', dayId, ts1.id, sec.student_strength || 30, false, ts2.id, 1);
                        const origBldg = oRoom0 ? context.rooms.get(oRoom0)?.building_id : sec.building_id;
                        const altBldg = altLab ? context.rooms.get(altLab)?.building_id : null;
                        if (altLab && (!origBldg || Number(altBldg) === Number(origBldg))) {
                            g0.room_id = altLab;
                            g1.room_id = altLab;
                            this.conflictEngine.updateContext(newEntries);
                            validPair = this.conflictEngine.validateAssignment(g0, g0).valid &&
                                this.conflictEngine.validateAssignment(g1, g1).valid;
                        }
                    }
                }
                if (validPair) return true;
                g0.time_slot_id = oSlot0; g1.time_slot_id = oSlot1;
                g0.room_id = oRoom0; g1.room_id = oRoom1;
                this.conflictEngine.updateContext(newEntries);
                return false;
            };

            // Pack an unshared day's `regs` contiguously starting before `maxStartIdx`
            const tryPackSingleSectionDay = (sec, dayId, regs, maxStartIdx, allowSameBldgAltLab = false) => {
                const sessMap = new Map();
                for (const e of regs) {
                    const k = e.lab_group_id || `s_${e.id || ''}_${e.time_slot_id}_${e.subject_id}`;
                    if (!sessMap.has(k)) sessMap.set(k, []);
                    sessMap.get(k).push(e);
                }
                const baseSessions = Array.from(sessMap.values())
                    .sort((a, b) => Math.min(...a.map(x => getOrder(x.time_slot_id))) - Math.min(...b.map(x => getOrder(x.time_slot_id))));
                const arrangements = buildSessionArrangements(baseSessions);
                const backups = regs.map(e => ({ entry: e, slot: e.time_slot_id, room: e.room_id }));

                for (let startIdx = 0; startIdx < maxStartIdx; startIdx++) {
                    if (startIdx + regs.length > sortedValidSlots.length) break;
                    if (regs.length === 2 && crossesLunchBreak(sortedValidSlots[startIdx].slot_order, sortedValidSlots[startIdx + 1].slot_order)) {
                        continue;
                    }

                    for (const sessions of arrangements) {
                        let ptr = startIdx;
                        let allOk = true;
                        const stickyAltRoomRef = { id: null };

                        for (const grp of sessions) {
                            const grpSorted = [...grp].sort((a, b) => getOrder(a.time_slot_id) - getOrder(b.time_slot_id));
                            const isLab = Boolean(grpSorted[0].lab_group_id) && grpSorted.length === 2;
                            if (isLab) {
                                const ts1 = sortedValidSlots[ptr];
                                const ts2 = sortedValidSlots[ptr + 1];
                                if (!ts1 || !ts2 || ts2.slot_order - ts1.slot_order !== 1 || !validLabStartOrders.includes(ts1.slot_order)) {
                                    allOk = false; break;
                                }
                                if (!tryPlaceLabPairInSlots(grpSorted[0], grpSorted[1], sec, dayId, ts1, ts2, allowSameBldgAltLab)) {
                                    allOk = false; break;
                                }
                                ptr += 2;
                            } else {
                                const ts = sortedValidSlots[ptr];
                                if (!ts) { allOk = false; break; }
                                if (!tryPlaceTheoryEntryInSlot(grpSorted[0], sec, dayId, ts, stickyAltRoomRef)) {
                                    allOk = false; break;
                                }
                                ptr += 1;
                            }
                        }

                        if (allOk) return true;
                        backups.forEach(b => { b.entry.time_slot_id = b.slot; b.entry.room_id = b.room; });
                        this.conflictEngine.updateContext(newEntries);
                    }
                }
                return false;
            };

            let shiftedDaysCount = 0;

            // Phase A: Rescue P6+/P7+ post-lunch days first, then P3+, then P2 -> P1, giving First-Year classes first claim on 09:30 slots/rooms
            const prioritizedSections = Array.from(context.sections.values()).sort((a, b) => {
                const fyA = isFirstYearSecObj(a) ? 1 : 0;
                const fyB = isFirstYearSecObj(b) ? 1 : 0;
                if (fyA !== fyB) return fyB - fyA;
                return (b.student_strength || 0) - (a.student_strength || 0);
            });
            for (const minOrderThreshold of [6, 3, 2]) {
                for (const sec of prioritizedSections) {
                    if (isOnlineSection(sec.id)) continue;
                    for (const day of validDays) {
                        const regs = newEntries.filter(
                            e => e.section_id === sec.id && e.day_id === day.id && !e.isLibrary && !e.isRemedial && !e.isSelfLearning
                        );
                        if (regs.length === 0) continue;
                        const minOrd = Math.min(...regs.map(e => getOrder(e.time_slot_id)));
                        if (minOrd < minOrderThreshold) continue;
                        if (regs.some(e => !isMovableSingle(e))) continue;
                        if (regs.some(e => isCrossBuildingEntry(e))) continue;

                        const curStartIdx = sortedValidSlots.findIndex(s => s.slot_order === minOrd);
                        if (curStartIdx <= 0) continue;

                        if (tryPackSingleSectionDay(sec, day.id, regs, curStartIdx, minOrd >= 3)) {
                            shiftedDaysCount++;
                        } else if (minOrd >= 6 && regs.some(e => e.lab_group_id) && regs.some(e => !e.lab_group_id)) {
                            // Zero-gap Lunch-Bridge Fallback for post-lunch-start days when all morning Labs are full:
                            // Place pre-lunch Theory ending cleanly at P4 (e.g. P3-P4 or P4) and pull Lab right after lunch (P6-P7)
                            const labRegs = regs.filter(e => Boolean(e.lab_group_id)).sort((a, b) => getOrder(a.time_slot_id) - getOrder(b.time_slot_id));
                            const theoryRegs = regs.filter(e => !e.lab_group_id);
                            if (labRegs.length === 2 && theoryRegs.length >= 1 && theoryRegs.length <= preLunchSlots.length && postLunchSlots.length >= 2) {
                                const p1 = postLunchSlots[0], p2 = postLunchSlots[1];
                                const theoryTargets = preLunchSlots.slice(preLunchSlots.length - theoryRegs.length);
                                const backups = regs.map(e => ({ entry: e, slot: e.time_slot_id, room: e.room_id }));
                                let okBridge = false;
                                if (p2 && p2.slot_order - p1.slot_order === 1 && validLabStartOrders.includes(p1.slot_order)) {
                                    for (const tPerm of permuteUpTo(theoryRegs, 12)) {
                                        const stickyRef = { id: null };
                                        let tOk = true;
                                        for (let i = 0; i < tPerm.length; i++) {
                                            if (!tryPlaceTheoryEntryInSlot(tPerm[i], sec, day.id, theoryTargets[i], stickyRef)) {
                                                tOk = false; break;
                                            }
                                        }
                                        if (tOk && tryPlaceLabPairInSlots(labRegs[0], labRegs[1], sec, day.id, p1, p2, true)) {
                                            okBridge = true;
                                            break;
                                        }
                                        backups.forEach(b => { b.entry.time_slot_id = b.slot; b.entry.room_id = b.room; });
                                        this.conflictEngine.updateContext(newEntries);
                                    }
                                }
                                if (okBridge) shiftedDaysCount++;
                            }
                        }
                    }
                }
            }

            // Phase B: Atomic Merged-Group Morning Shift (pulls P2/P3+ merged days to P1 across all partner sections simultaneously)
            const sectionsByMergeGroup = new Map();
            for (const [, sec] of context.sections.entries()) {
                if (!sec.merge_group_id || isOnlineSection(sec.id)) continue;
                if (!sectionsByMergeGroup.has(sec.merge_group_id)) sectionsByMergeGroup.set(sec.merge_group_id, []);
                sectionsByMergeGroup.get(sec.merge_group_id).push(sec);
            }

            for (const [, groupSecs] of sectionsByMergeGroup.entries()) {
                if (groupSecs.length < 2) continue;
                const repSec = groupSecs[0];
                const partnerIds = new Set(groupSecs.map(s => s.id));
                const combinedStrength = groupSecs.reduce((acc, s) => acc + (s.student_strength || 0), 0) || 60;

                for (const day of validDays) {
                    const groupRegs = newEntries.filter(
                        e => partnerIds.has(e.section_id) && e.day_id === day.id && !e.isLibrary && !e.isRemedial && !e.isSelfLearning
                    );
                    if (groupRegs.length === 0) continue;
                    const minOrd = Math.min(...groupRegs.map(e => getOrder(e.time_slot_id)));
                    if (minOrd < 2) continue;
                    if (groupRegs.some(e => !isMovableClusterItem(e))) continue;
                    if (groupRegs.some(e => isCrossBuildingEntry(e))) continue;

                    // All partner sections must occupy the same slot orders so atomic step count matches cleanly
                    const distinctOrders = [...new Set(groupRegs.map(e => getOrder(e.time_slot_id)))].sort((a, b) => a - b);
                    // Group distinctOrders into slot-clusters (linking 2-slot Labs by lab_group_id or paired shared lab)
                    const consumedOrders = new Set();
                    const clusters = [];
                    for (const ord of distinctOrders) {
                        if (consumedOrders.has(ord)) continue;
                        const atOrd = groupRegs.filter(e => getOrder(e.time_slot_id) === ord);
                        const labEntry = atOrd.find(e => Boolean(e.lab_group_id));
                        if (labEntry) {
                            const pairedEntries = groupRegs.filter(e =>
                                (e.lab_group_id === labEntry.lab_group_id) ||
                                (getOrder(e.time_slot_id) === ord + 1 && e.isShared && labEntry.isShared && e.teacher_id === labEntry.teacher_id && Boolean(e.lab_group_id))
                            );
                            const clusterOrders = [...new Set(pairedEntries.map(e => getOrder(e.time_slot_id)))].sort((a, b) => a - b);
                            if (clusterOrders.length === 2 && clusterOrders[1] - clusterOrders[0] === 1) {
                                clusterOrders.forEach(o => consumedOrders.add(o));
                                clusters.push({
                                    isLab: true,
                                    slot1Entries: pairedEntries.filter(e => getOrder(e.time_slot_id) === clusterOrders[0]),
                                    slot2Entries: pairedEntries.filter(e => getOrder(e.time_slot_id) === clusterOrders[1])
                                });
                                continue;
                            }
                        }
                        consumedOrders.add(ord);
                        clusters.push({ isLab: false, entries: atOrd });
                    }

                    const curStartIdx = sortedValidSlots.findIndex(s => s.slot_order === minOrd);
                    if (curStartIdx <= 0) continue;

                    const labClusters = clusters.filter(c => c.isLab);
                    const theoryClusters = clusters.filter(c => !c.isLab);
                    const clusterOrdersToTry = [];
                    if (labClusters.length === 0) {
                        permuteUpTo(theoryClusters, 12).forEach(p => clusterOrdersToTry.push(p));
                    } else {
                        for (const tp of permuteUpTo(theoryClusters, 8)) {
                            for (const pos of new Set([0, 1, 2, tp.length])) {
                                if (pos > tp.length) continue;
                                clusterOrdersToTry.push([...tp.slice(0, pos), ...labClusters, ...tp.slice(pos)]);
                            }
                        }
                    }

                    const backups = groupRegs.map(e => ({ entry: e, slot: e.time_slot_id, room: e.room_id }));
                    let groupShifted = false;

                    for (let startIdx = 0; startIdx < curStartIdx && !groupShifted; startIdx++) {
                        if (startIdx + distinctOrders.length > sortedValidSlots.length) break;
                        if (distinctOrders.length === 2 && crossesLunchBreak(sortedValidSlots[startIdx].slot_order, sortedValidSlots[startIdx + 1].slot_order)) {
                            continue;
                        }

                        for (const cList of clusterOrdersToTry) {
                            let ptr = startIdx;
                            let allOk = true;
                            let stickySharedAltRoomId = null;

                            for (const cl of cList) {
                                if (cl.isLab) {
                                    const ts1 = sortedValidSlots[ptr];
                                    const ts2 = sortedValidSlots[ptr + 1];
                                    if (!ts1 || !ts2 || ts2.slot_order - ts1.slot_order !== 1 || !validLabStartOrders.includes(ts1.slot_order)) {
                                        allOk = false; break;
                                    }
                                    cl.slot1Entries.forEach(e => { e.time_slot_id = ts1.id; });
                                    cl.slot2Entries.forEach(e => { e.time_slot_id = ts2.id; });
                                    this.conflictEngine.updateContext(newEntries);
                                    const pairValid = [...cl.slot1Entries, ...cl.slot2Entries].every(e =>
                                        this.conflictEngine.validateAssignment(e, e).valid
                                    );
                                    if (!pairValid) { allOk = false; break; }
                                    ptr += 2;
                                } else {
                                    const ts = sortedValidSlots[ptr];
                                    if (!ts) { allOk = false; break; }
                                    const sharedEs = cl.entries.filter(e => e.isShared);
                                    const unsharedEs = cl.entries.filter(e => !e.isShared);

                                    // Place shared entries together in one room
                                    if (sharedEs.length > 0) {
                                        const origSharedRoom = sharedEs[0].room_id;
                                        const trySharedRooms = [];
                                        if (sharedEs.every(e => e.is_online === 1)) {
                                            trySharedRooms.push(null);
                                        } else {
                                            if (origSharedRoom) trySharedRooms.push(origSharedRoom);
                                            if (stickySharedAltRoomId && stickySharedAltRoomId !== origSharedRoom) trySharedRooms.push(stickySharedAltRoomId);
                                            const altR = findRoom({ section_id: repSec.id, subject_id: sharedEs[0].subject_id, teacher_id: sharedEs[0].teacher_id }, 'theory', day.id, ts.id, combinedStrength, false, null, 1);
                                            if (altR && !trySharedRooms.includes(altR)) trySharedRooms.push(altR);
                                        }
                                        let sharedOk = false;
                                        for (const rId of trySharedRooms) {
                                            sharedEs.forEach(e => { e.time_slot_id = ts.id; e.room_id = rId; });
                                            this.conflictEngine.updateContext(newEntries);
                                            if (sharedEs.every(e => this.conflictEngine.validateAssignment(e, e).valid)) {
                                                sharedOk = true;
                                                if (rId && rId !== repSec.home_room_id) stickySharedAltRoomId = rId;
                                                break;
                                            }
                                        }
                                        if (!sharedOk) { allOk = false; break; }
                                    }

                                    // Place any unshared per-section entries in parallel at ts
                                    for (const ue of unsharedEs) {
                                        const uSec = context.sections.get(ue.section_id) || repSec;
                                        if (!tryPlaceTheoryEntryInSlot(ue, uSec, day.id, ts, { id: null })) {
                                            allOk = false; break;
                                        }
                                    }
                                    if (!allOk) break;
                                    ptr += 1;
                                }
                            }

                            if (allOk) {
                                groupShifted = true;
                                shiftedDaysCount += groupSecs.length;
                                break;
                            }
                            backups.forEach(b => { b.entry.time_slot_id = b.slot; b.entry.room_id = b.room; });
                            this.conflictEngine.updateContext(newEntries);
                        }
                    }

                    if (!groupShifted) {
                        backups.forEach(b => { b.entry.time_slot_id = b.slot; b.entry.room_id = b.room; });
                        this.conflictEngine.updateContext(newEntries);
                    }
                }
            }

            // Phase C: Cross-Day Swap Rescue for any remaining pure-theory post-lunch-start days (>= P6)
            for (const [, sec] of context.sections.entries()) {
                if (isOnlineSection(sec.id)) continue;
                for (const lateDay of validDays) {
                    const lateRegs = newEntries.filter(
                        e => e.section_id === sec.id && e.day_id === lateDay.id && !e.isLibrary && !e.isRemedial && !e.isSelfLearning
                    );
                    if (lateRegs.length < 2 || lateRegs.length > 4) continue;
                    const lateMinOrd = Math.min(...lateRegs.map(e => getOrder(e.time_slot_id)));
                    if (lateMinOrd < firstBreakOrder) continue;
                    if (lateRegs.some(e => e.lab_group_id || !isMovableSingle(e) || isCrossBuildingEntry(e))) continue;

                    const lateSubjIds = new Set(lateRegs.map(e => e.subject_id));
                    let swapped = false;

                    for (const earlyDay of validDays) {
                        if (earlyDay.id === lateDay.id || swapped) continue;
                        const earlyRegs = newEntries.filter(
                            e => e.section_id === sec.id && e.day_id === earlyDay.id && !e.isLibrary && !e.isRemedial && !e.isSelfLearning
                        );
                        if (earlyRegs.length === 0) continue;
                        const earlyMinOrd = Math.min(...earlyRegs.map(e => getOrder(e.time_slot_id)));
                        if (earlyMinOrd > 1) continue;
                        const earlySubjIds = new Set(earlyRegs.map(e => e.subject_id));

                        for (const eLate of lateRegs) {
                            if (swapped) break;
                            if (earlySubjIds.has(eLate.subject_id)) continue;
                            for (const eEarly of earlyRegs) {
                                if (eEarly.lab_group_id || !isMovableSingle(eEarly) || isCrossBuildingEntry(eEarly)) continue;
                                if (lateSubjIds.has(eEarly.subject_id)) continue;
                                // Must be different teacher so swapping changes morning slot availability
                                if (Number(eLate.teacher_id) === Number(eEarly.teacher_id)) continue;

                                const bLate = { day: eLate.day_id, slot: eLate.time_slot_id, room: eLate.room_id };
                                const bEarly = { day: eEarly.day_id, slot: eEarly.time_slot_id, room: eEarly.room_id };
                                const targetEarlySlot = sortedValidSlots.find(s => s.id === bEarly.slot);

                                // Detach eLate from lateDay, place eLate into earlyDay's vacated slot (allowing alternate same-building room),
                                // then try packing updatedLateRegs cleanly into morning slots (P1..P4) on lateDay!
                                eEarly.day_id = bLate.day;
                                eEarly.time_slot_id = -1;
                                eEarly.room_id = null;
                                eLate.day_id = bEarly.day;
                                const movedLateOk = targetEarlySlot && tryPlaceTheoryEntryInSlot(eLate, sec, bEarly.day, targetEarlySlot, { id: bEarly.room });
                                if (movedLateOk) {
                                    const updatedLateRegs = lateRegs.filter(x => x !== eLate).concat(eEarly);
                                    if (tryPackSingleSectionDay(sec, lateDay.id, updatedLateRegs, 4, true)) {
                                        swapped = true;
                                        shiftedDaysCount++;
                                        break;
                                    }
                                }
                                eLate.day_id = bLate.day; eLate.time_slot_id = bLate.slot; eLate.room_id = bLate.room;
                                eEarly.day_id = bEarly.day; eEarly.time_slot_id = bEarly.slot; eEarly.room_id = bEarly.room;
                                this.conflictEngine.updateContext(newEntries);
                            }
                        }
                    }
                }
            }

            if (shiftedDaysCount > 0) {
                console.log(`[Morning Shift Compactor] Shifted ${shiftedDaysCount} late-starting day(s) earlier into morning slots (reusing Lab/Online vacated classrooms).`);
            }
        };

        // Ensure no section has a day with ONLY 1 Lab (2 slots) and 0 Theory classes (e.g. 4 BCA AI/ML Wed),
        // either by pulling 1 movable Theory class onto that day or merging the Lab into an active Theory day.
        const eliminateStandaloneLabDays = () => {
            const sortedNonBreak = [...validSlots].filter(s => s.slot_type !== 'break').sort((a, b) => a.slot_order - b.slot_order);
            const getOrder = (slotId) => sortedNonBreak.find(s => s.id === slotId)?.slot_order || -1;
            const getIdx = (order) => sortedNonBreak.findIndex(s => s.slot_order === order);
            let fixedStandalone = 0;

            for (const [, sec] of context.sections.entries()) {
                if (isOnlineSection(sec.id)) continue;
                for (const labDay of validDays) {
                    const dayRegs = newEntries.filter(
                        e => e.section_id === sec.id && e.day_id === labDay.id && !e.isLibrary && !e.isRemedial && !e.isSelfLearning
                    );
                    if (dayRegs.length !== 2 || !dayRegs.every(e => Boolean(e.lab_group_id))) continue;

                    const labOrds = dayRegs.map(e => getOrder(e.time_slot_id)).sort((a, b) => a - b);
                    const minIdx = getIdx(labOrds[0]);
                    const maxIdx = getIdx(labOrds[1]);
                    const adjSlots = [
                        sortedNonBreak[minIdx - 1],
                        sortedNonBreak[maxIdx + 1]
                    ].filter(Boolean);

                    // Step 1: Try pulling 1 Theory class from another day (>=3 regular entries) to an adjacent slot
                    let fixed = false;
                    const labSubjIds = new Set(dayRegs.map(e => e.subject_id));
                    const heavyDays = validDays
                        .filter(d => d.id !== labDay.id)
                        .map(d => ({
                            day: d,
                            regs: newEntries.filter(e => e.section_id === sec.id && e.day_id === d.id && !e.isLibrary && !e.isRemedial && !e.isSelfLearning)
                        }))
                        .filter(x => x.regs.length >= 3)
                        .sort((a, b) => b.regs.length - a.regs.length);

                    for (const { day: srcDay, regs: srcRegs } of heavyDays) {
                        if (fixed) break;
                        const srcOrds = srcRegs.map(e => getOrder(e.time_slot_id)).sort((a, b) => a - b);
                        const edgeOrds = new Set([srcOrds[0], srcOrds[srcOrds.length - 1]]);
                        const movableTheories = srcRegs
                            .filter(e => !e.lab_group_id && !e.isShared && !e.isParallelElective && !isEntryPinnedByPreference(e) && !isCrossBuildingEntry(e) && !labSubjIds.has(e.subject_id))
                            // Prefer outer-edge or surplus slots on source day so removing it never leaves an internal gap
                            .sort((a, b) => (edgeOrds.has(getOrder(b.time_slot_id)) ? 1 : 0) - (edgeOrds.has(getOrder(a.time_slot_id)) ? 1 : 0));

                        for (const cand of movableTheories) {
                            if (fixed) break;
                            // Skip middle slots on source day if removing would create an internal gap
                            const candOrd = getOrder(cand.time_slot_id);
                            if (!edgeOrds.has(candOrd)) continue;

                            for (const targetSlot of adjSlots) {
                                const oDay = cand.day_id, oSlot = cand.time_slot_id, oRoom = cand.room_id;
                                cand.day_id = labDay.id;
                                cand.time_slot_id = targetSlot.id;
                                this.conflictEngine.updateContext(newEntries);
                                let ok = this.conflictEngine.validateAssignment(cand, cand).valid;
                                if (!ok && cand.is_online !== 1) {
                                    const altR = findRoom({ section_id: sec.id, subject_id: cand.subject_id, teacher_id: cand.teacher_id }, 'theory', labDay.id, targetSlot.id, sec.student_strength || 30, false, null, 1) ||
                                        findRoom({ section_id: sec.id, subject_id: cand.subject_id, teacher_id: cand.teacher_id }, 'theory', labDay.id, targetSlot.id, sec.student_strength || 30, false, null, 0);
                                    if (altR) {
                                        cand.room_id = altR;
                                        this.conflictEngine.updateContext(newEntries);
                                        ok = this.conflictEngine.validateAssignment(cand, cand).valid;
                                    }
                                }
                                if (ok) {
                                    fixed = true;
                                    fixedStandalone++;
                                    break;
                                }
                                cand.day_id = oDay; cand.time_slot_id = oSlot; cand.room_id = oRoom;
                                this.conflictEngine.updateContext(newEntries);
                            }
                        }
                    }

                    // Step 2: If no theory could be pulled, move the standalone 2-slot Lab onto another active Theory day
                    if (!fixed && dayRegs.every(e => !isEntryPinnedByPreference(e) && !isCrossBuildingEntry(e))) {
                        const l0 = dayRegs[0], l1 = dayRegs[1];
                        const targetDays = validDays
                            .filter(d => d.id !== labDay.id)
                            .map(d => ({
                                day: d,
                                regs: newEntries.filter(e => e.section_id === sec.id && e.day_id === d.id && !e.isLibrary && !e.isRemedial && !e.isSelfLearning)
                            }))
                            .filter(x => x.regs.length >= 2 && x.regs.length <= 5 && !x.regs.some(e => Boolean(e.lab_group_id)))
                            .sort((a, b) => a.regs.length - b.regs.length);

                        for (const { day: destDay, regs: destRegs } of targetDays) {
                            if (fixed) break;
                            const dOrds = destRegs.map(e => getOrder(e.time_slot_id)).sort((a, b) => a - b);
                            const dMinIdx = getIdx(dOrds[0]);
                            const dMaxIdx = getIdx(dOrds[dOrds.length - 1]);
                            const pairWindows = [];
                            if (dMaxIdx + 2 < sortedNonBreak.length) pairWindows.push([sortedNonBreak[dMaxIdx + 1], sortedNonBreak[dMaxIdx + 2]]);
                            if (dMinIdx - 2 >= 0) pairWindows.push([sortedNonBreak[dMinIdx - 2], sortedNonBreak[dMinIdx - 1]]);

                            for (const [s1, s2] of pairWindows) {
                                if (!s1 || !s2 || s2.slot_order - s1.slot_order !== 1 || !validLabStartOrders.includes(s1.slot_order)) continue;
                                const b0 = { d: l0.day_id, s: l0.time_slot_id, r: l0.room_id };
                                const b1 = { d: l1.day_id, s: l1.time_slot_id, r: l1.room_id };
                                l0.day_id = destDay.id; l0.time_slot_id = s1.id;
                                l1.day_id = destDay.id; l1.time_slot_id = s2.id;
                                this.conflictEngine.updateContext(newEntries);
                                let ok = this.conflictEngine.validateAssignment(l0, l0).valid && this.conflictEngine.validateAssignment(l1, l1).valid;
                                if (!ok && l0.is_online !== 1) {
                                    const altL = findRoom({ section_id: sec.id, subject_id: l0.subject_id, teacher_id: l0.teacher_id }, 'lab', destDay.id, s1.id, sec.student_strength || 30, false, s2.id, 1);
                                    const origB = b0.r ? context.rooms.get(b0.r)?.building_id : sec.building_id;
                                    if (altL && (!origB || Number(context.rooms.get(altL)?.building_id) === Number(origB))) {
                                        l0.room_id = altL; l1.room_id = altL;
                                        this.conflictEngine.updateContext(newEntries);
                                        ok = this.conflictEngine.validateAssignment(l0, l0).valid && this.conflictEngine.validateAssignment(l1, l1).valid;
                                    }
                                }
                                if (ok) {
                                    fixed = true;
                                    fixedStandalone++;
                                    break;
                                }
                                l0.day_id = b0.d; l0.time_slot_id = b0.s; l0.room_id = b0.r;
                                l1.day_id = b1.d; l1.time_slot_id = b1.s; l1.room_id = b1.r;
                                this.conflictEngine.updateContext(newEntries);
                            }
                        }
                    }
                }
            }
            if (fixedStandalone > 0) {
                console.log(`[Standalone Lab Guard] Resolved ${fixedStandalone} single-lab-only day(s) by pairing with theory classes.`);
            }
        };

        // Close any post-shift internal gap before P8-P9 Labs (pulling P8-P9 -> P6-P7 in same-building compatible lab when free)
        const closePostShiftLabGaps = () => {
            const sortedNonBreak = [...validSlots].filter(s => s.slot_type !== 'break').sort((a, b) => a.slot_order - b.slot_order);
            const getOrder = (slotId) => sortedNonBreak.find(s => s.id === slotId)?.slot_order || -1;
            const postLunchNonBreak = sortedNonBreak.filter(s => s.slot_order >= firstBreakOrder);
            if (postLunchNonBreak.length < 2) return;
            const p6 = postLunchNonBreak[0], p7 = postLunchNonBreak[1];
            if (p7.slot_order - p6.slot_order !== 1 || !validLabStartOrders.includes(p6.slot_order)) return;

            let pulledCount = 0;
            for (const [, sec] of context.sections.entries()) {
                for (const day of validDays) {
                    const regs = newEntries.filter(
                        e => e.section_id === sec.id && e.day_id === day.id && !e.isLibrary && !e.isRemedial && !e.isSelfLearning
                    );
                    const labRegs = regs.filter(e => Boolean(e.lab_group_id) && !isEntryPinnedByPreference(e) && !isCrossBuildingEntry(e))
                        .sort((a, b) => getOrder(a.time_slot_id) - getOrder(b.time_slot_id));
                    if (labRegs.length !== 2) continue;
                    const lMin = getOrder(labRegs[0].time_slot_id);
                    if (lMin <= p7.slot_order) continue;

                    const occupiedOrders = new Set(regs.map(e => getOrder(e.time_slot_id)));
                    if (occupiedOrders.has(p6.slot_order) || occupiedOrders.has(p7.slot_order)) continue;

                    const [l0, l1] = labRegs;
                    const oS0 = l0.time_slot_id, oS1 = l1.time_slot_id, oR0 = l0.room_id, oR1 = l1.room_id;
                    l0.time_slot_id = p6.id; l1.time_slot_id = p7.id;
                    this.conflictEngine.updateContext(newEntries);
                    let ok = this.conflictEngine.validateAssignment(l0, l0).valid && this.conflictEngine.validateAssignment(l1, l1).valid;
                    if (!ok && l0.is_online !== 1) {
                        const altL = findRoom({ section_id: sec.id, subject_id: l0.subject_id, teacher_id: l0.teacher_id }, 'lab', day.id, p6.id, sec.student_strength || 30, false, p7.id, 1);
                        const origB = oR0 ? context.rooms.get(oR0)?.building_id : sec.building_id;
                        if (altL && (!origB || Number(context.rooms.get(altL)?.building_id) === Number(origB))) {
                            l0.room_id = altL; l1.room_id = altL;
                            this.conflictEngine.updateContext(newEntries);
                            ok = this.conflictEngine.validateAssignment(l0, l0).valid && this.conflictEngine.validateAssignment(l1, l1).valid;
                        }
                    }
                    if (ok) {
                        pulledCount++;
                    } else {
                        l0.time_slot_id = oS0; l1.time_slot_id = oS1; l0.room_id = oR0; l1.room_id = oR1;
                        this.conflictEngine.updateContext(newEntries);
                    }
                }
            }
            if (pulledCount > 0) {
                console.log(`[Post-Shift Gap Guard] Pulled ${pulledCount} trailing late Lab session(s) up to P6-P7 to eliminate internal gaps.`);
            }
        };

        // Aggressively eliminate:
        // 1) Post-lunch-only offline start days (minOrd >= 6, e.g. starting at 13:20/14:10 instead of morning)
        // 2) Trailing P8-P9 Labs that create 2-slot internal afternoon gaps
        // 3) Single internal gaps ([P1, _, P3] or [P1, _, P3-P4] or cross-lunch gap) BEFORE Self Learning fallback runs
        const eliminateInternalGapsAndLateStarts = () => {
            const sortedNonBreak = [...validSlots].filter(s => s.slot_type !== 'break').sort((a, b) => a.slot_order - b.slot_order);
            if (sortedNonBreak.length < 3) return;
            const slotById = new Map(sortedNonBreak.map(s => [s.id, s]));
            const getOrder = (slotId) => slotById.get(slotId)?.slot_order || -1;
            const preLunchSlots = firstBreakOrder > 0 ? sortedNonBreak.filter(s => s.slot_order < firstBreakOrder) : sortedNonBreak;
            const isMovableSingle = (e) => e && !e.isLibrary && !e.isRemedial && !e.isSelfLearning && !e.isShared && !e.mergedSubjectGroupId && !e.isParallelElective && !isEntryPinnedByPreference(e);

            const tryMoveTheoryEntry = (e, sec, targetDayId, targetSlot, allowAltSameBldg = true) => {
                if (!e || e.lab_group_id || !targetSlot) return false;
                if (e.is_online === 1 && !isOnlineSlot(targetSlot) && !isSlotPreferredForType(e.teacher_id, targetDayId, targetSlot.id, false, e.subject_id, e.section_id)) return false;
                const oD = e.day_id, oS = e.time_slot_id, oR = e.room_id;
                e.day_id = targetDayId;
                e.time_slot_id = targetSlot.id;
                const tryRooms = [];
                if (e.is_online === 1) {
                    tryRooms.push(null);
                } else {
                    if (sec.home_room_id) tryRooms.push(sec.home_room_id);
                    if (oR && oR !== sec.home_room_id) tryRooms.push(oR);
                    if (allowAltSameBldg) {
                        for (const lvl of [1, 0]) {
                            const altR = findRoom({ section_id: sec.id, subject_id: e.subject_id, teacher_id: e.teacher_id }, 'theory', targetDayId, targetSlot.id, sec.student_strength || 30, false, null, lvl);
                            const origB = oR ? context.rooms.get(oR)?.building_id : sec.building_id;
                            if (altR && (!origB || Number(context.rooms.get(altR)?.building_id) === Number(origB)) && !tryRooms.includes(altR)) {
                                tryRooms.push(altR);
                            }
                        }
                        listMoveCandidateRoomIds(sec, 'theory', e.subject_id, e.teacher_id, sec.student_strength || 30, oR, true)
                            .forEach(rid => { if (!tryRooms.includes(rid)) tryRooms.push(rid); });
                    }
                }
                for (const rId of tryRooms) {
                    e.room_id = rId;
                    this.conflictEngine.updateContext(newEntries);
                    if (this.conflictEngine.validateAssignment(e, e).valid) {
                        return true;
                    }
                }
                e.day_id = oD; e.time_slot_id = oS; e.room_id = oR;
                this.conflictEngine.updateContext(newEntries);
                return false;
            };

            const tryMoveLabPair = (l0, l1, sec, targetDayId, ts1, ts2) => {
                if (!l0 || !l1 || !ts1 || !ts2 || ts2.slot_order - ts1.slot_order !== 1 || !validLabStartOrders.includes(ts1.slot_order)) return false;
                const b0 = { d: l0.day_id, s: l0.time_slot_id, r: l0.room_id };
                const b1 = { d: l1.day_id, s: l1.time_slot_id, r: l1.room_id };
                l0.day_id = targetDayId; l1.day_id = targetDayId;
                l0.time_slot_id = ts1.id; l1.time_slot_id = ts2.id;

                const tryLabRooms = [];
                if (l0.is_online === 1) {
                    tryLabRooms.push(null);
                } else {
                    if (b0.r) tryLabRooms.push(b0.r);
                    const origB = b0.r ? context.rooms.get(b0.r)?.building_id : sec.building_id;
                    // Try every compatible same-building Lab room sorted by capacity/domain
                    const r1 = findRoom({ section_id: sec.id, subject_id: l0.subject_id, teacher_id: l0.teacher_id }, 'lab', targetDayId, ts1.id, sec.student_strength || 30, false, ts2.id, 1);
                    const r0 = findRoom({ section_id: sec.id, subject_id: l0.subject_id, teacher_id: l0.teacher_id }, 'lab', targetDayId, ts1.id, sec.student_strength || 30, false, ts2.id, 0);
                    [r1, r0].forEach(rid => {
                        if (rid && (!origB || Number(context.rooms.get(rid)?.building_id) === Number(origB)) && !tryLabRooms.includes(rid)) {
                            tryLabRooms.push(rid);
                        }
                    });
                    listMoveCandidateRoomIds(sec, 'lab', l0.subject_id, l0.teacher_id, sec.student_strength || 30, b0.r, true)
                        .forEach(rid => { if (!tryLabRooms.includes(rid)) tryLabRooms.push(rid); });
                }
                for (const rid of tryLabRooms) {
                    l0.room_id = rid; l1.room_id = rid;
                    this.conflictEngine.updateContext(newEntries);
                    if (this.conflictEngine.validateAssignment(l0, l0).valid && this.conflictEngine.validateAssignment(l1, l1).valid) {
                        return true;
                    }
                }
                l0.day_id = b0.d; l0.time_slot_id = b0.s; l0.room_id = b0.r;
                l1.day_id = b1.d; l1.time_slot_id = b1.s; l1.room_id = b1.r;
                this.conflictEngine.updateContext(newEntries);
                return false;
            };

            const getDayGapCount = (secId, dayId) => {
                const dayEs = newEntries.filter(e => e.section_id === secId && e.day_id === dayId && !e.isLibrary && !e.isRemedial && !e.isSelfLearning);
                if (dayEs.length < 2) return 0;
                const ords = [...new Set(dayEs.map(e => getOrder(e.time_slot_id)).filter(o => o > 0))].sort((a, b) => a - b);
                if (ords.length < 2) return 0;
                const minO = ords[0], maxO = ords[ords.length - 1];
                return sortedNonBreak.filter(s => s.slot_order > minO && s.slot_order < maxO && !ords.includes(s.slot_order)).length;
            };

            let fixedLateStarts = 0;
            let fixedGapLabs = 0;
            let fixedInternalGaps = 0;

            // --- PASS 1: Relocate P8-P9 Labs & any Lab causing an internal gap onto P1-P7 (same day or another active day) ---
            for (const [, sec] of context.sections.entries()) {
                if (isOnlineSection(sec.id)) continue;
                for (const day of validDays) {
                    const regs = newEntries.filter(e => e.section_id === sec.id && e.day_id === day.id && !e.isLibrary && !e.isRemedial && !e.isSelfLearning);
                    const labRegs = regs.filter(e => Boolean(e.lab_group_id) && isMovableSingle(e) && !isCrossBuildingEntry(e))
                        .sort((a, b) => getOrder(a.time_slot_id) - getOrder(b.time_slot_id));
                    if (labRegs.length !== 2) continue;

                    const gapsOnDay = getDayGapCount(sec.id, day.id);
                    const minDayOrd = Math.min(...regs.map(e => getOrder(e.time_slot_id)));
                    const labOrd = getOrder(labRegs[0].time_slot_id);
                    const needsLabRelocate = (gapsOnDay > 0 && labOrd >= 7) || minDayOrd >= 6;
                    if (!needsLabRelocate) continue;

                    const [l0, l1] = labRegs;
                    let moved = false;

                    // 1a. Try earlier contiguous windows on the SAME day (P1-P2, P3-P4, P6-P7)
                    const otherOrders = new Set(regs.filter(e => e !== l0 && e !== l1).map(e => getOrder(e.time_slot_id)));
                    for (const [pA, pB] of [[1, 2], [3, 4], [6, 7]]) {
                        if (moved) break;
                        if (otherOrders.has(pA) || otherOrders.has(pB)) continue;
                        const sA = sortedNonBreak.find(s => s.slot_order === pA);
                        const sB = sortedNonBreak.find(s => s.slot_order === pB);
                        if (!sA || !sB) continue;
                        const simulatedOrders = new Set([...otherOrders, pA, pB]);
                        const minS = Math.min(...simulatedOrders), maxS = Math.max(...simulatedOrders);
                        const newGapCnt = sortedNonBreak.filter(s => s.slot_order > minS && s.slot_order < maxS && !simulatedOrders.has(s.slot_order)).length;
                        if (newGapCnt >= gapsOnDay && minDayOrd < 6) continue;
                        if (tryMoveLabPair(l0, l1, sec, day.id, sA, sB)) {
                            moved = true;
                            fixedGapLabs++;
                        }
                    }

                    // 1b. Try moving [l0, l1] onto another active day without creating any gap or > 6 classes
                    if (!moved && (regs.length === 2 || !regs.some(e => e !== l0 && e !== l1 && !e.lab_group_id) === false)) {
                        const destCandidates = validDays
                            .filter(d => d.id !== day.id)
                            .map(d => ({
                                d,
                                dRegs: newEntries.filter(e => e.section_id === sec.id && e.day_id === d.id && !e.isLibrary && !e.isRemedial && !e.isSelfLearning)
                            }))
                            .filter(x => {
                                const remOrigCount = regs.length - 2;
                                // Do not leave original day with an isolated 1-slot class unless we're eliminating a late start
                                if (remOrigCount === 1 && minDayOrd < 6) return false;
                                if (x.dRegs.length < 2 || x.dRegs.length > 4) return false;
                                if (x.dRegs.some(e => Boolean(e.lab_group_id))) return false;
                                if (x.dRegs.some(e => e.subject_id === l0.subject_id)) return false;
                                return true;
                            })
                            .sort((a, b) => a.dRegs.length - b.dRegs.length);

                        for (const { d: destDay, dRegs } of destCandidates) {
                            if (moved) break;
                            const dOrds = dRegs.map(e => getOrder(e.time_slot_id)).sort((a, b) => a - b);
                            const maxDOrd = dOrds[dOrds.length - 1];
                            const minDOrd = dOrds[0];
                            // Only contiguous adjacent lab windows (P6-P7 right after P4, P3-P4 right after P2, or P1-P2 right before P3)
                            const adjPairs = [];
                            if (maxDOrd <= 4) adjPairs.push([6, 7]);
                            if (maxDOrd === 2) adjPairs.push([3, 4]);
                            if (minDOrd === 3) adjPairs.push([1, 2]);
                            for (const [pA, pB] of adjPairs) {
                                if (dOrds.includes(pA) || dOrds.includes(pB)) continue;
                                const sA = sortedNonBreak.find(s => s.slot_order === pA);
                                const sB = sortedNonBreak.find(s => s.slot_order === pB);
                                const simSet = new Set([...dOrds, pA, pB]);
                                const sMin = Math.min(...simSet), sMax = Math.max(...simSet);
                                const newGaps = sortedNonBreak.filter(s => s.slot_order > sMin && s.slot_order < sMax && !simSet.has(s.slot_order)).length;
                                if (newGaps > 0) continue;
                                if (tryMoveLabPair(l0, l1, sec, destDay.id, sA, sB)) {
                                    moved = true;
                                    fixedGapLabs++;
                                    break;
                                }
                            }
                        }
                    }

                    // 1c. 1-Hop Lab Chain Move: free up day P6-P7 (or P3-P4 / P1-P2) by relocating another section's Lab onto a free active-day Lab window!
                    if (!moved && isMovableSingle(l0) && isMovableSingle(l1)) {
                        const secBldg = l0.room_id ? context.rooms.get(l0.room_id)?.building_id : sec.building_id;
                        const origLRoom = l0.room_id;
                        const lateSingleTheory = (minDayOrd >= firstBreakOrder && regs.length === 3)
                            ? regs.find(e => e !== l0 && e !== l1 && !e.lab_group_id && isMovableSingle(e))
                            : null;
                        for (const [pA, pB] of [[6, 7], [3, 4], [1, 2]]) {
                            if (moved) break;
                            const sA = sortedNonBreak.find(s => s.slot_order === pA);
                            const sB = sortedNonBreak.find(s => s.slot_order === pB);
                            if (!sA || !sB) continue;

                            let partnerTheoryTargetOrd = null;
                            if (otherOrders.has(pA) || otherOrders.has(pB)) {
                                if (!lateSingleTheory) continue;
                            }
                            if (lateSingleTheory) {
                                // For [P7 Theory, P8-9 Lab] post-lunch-only days: pair Lab [1,2]+P3 or [3,4]+P2 cleanly in morning!
                                if (pA === 1 && pB === 2) partnerTheoryTargetOrd = 3;
                                else if (pA === 3 && pB === 4) partnerTheoryTargetOrd = 2;
                                else continue;
                            } else {
                                const simOrds = new Set([...otherOrders, pA, pB]);
                                const minS = Math.min(...simOrds), maxS = Math.max(...simOrds);
                                if (sortedNonBreak.some(s => s.slot_order > minS && s.slot_order < maxS && !simOrds.has(s.slot_order))) continue;
                            }

                            const finishPass1cMove = () => {
                                if (!lateSingleTheory || !partnerTheoryTargetOrd) return true;
                                const pSlot = sortedNonBreak.find(s => s.slot_order === partnerTheoryTargetOrd);
                                return Boolean(pSlot && tryMoveTheoryEntry(lateSingleTheory, sec, day.id, pSlot, true));
                            };

                            // Find another section's 2-slot lab currently occupying a compatible lab room at (day, [pA, pB])
                            const blockingLabPairs = [];
                            const seenGroups = new Set();
                            for (const be of newEntries) {
                                if (be.day_id !== day.id || !be.lab_group_id || seenGroups.has(be.lab_group_id)) continue;
                                if (be.time_slot_id !== sA.id && be.time_slot_id !== sB.id) continue;
                                if (be.section_id === sec.id || !isMovableSingle(be) || isCrossBuildingEntry(be)) continue;
                                const bRoom = be.room_id ? context.rooms.get(be.room_id) : null;
                                if (!bRoom || (secBldg && Number(bRoom.building_id) !== Number(secBldg))) continue;
                                const pair = newEntries.filter(x => x.lab_group_id === be.lab_group_id).sort((a, b) => getOrder(a.time_slot_id) - getOrder(b.time_slot_id));
                                if (pair.length !== 2) continue;
                                seenGroups.add(be.lab_group_id);
                                blockingLabPairs.push(pair);
                            }

                            for (const [bl0, bl1] of blockingLabPairs) {
                                if (moved) break;
                                const bSec = context.sections.get(bl0.section_id);
                                if (!bSec) continue;
                                const bOrigRegs = newEntries.filter(e => e.section_id === bSec.id && e.day_id === day.id && !e.isLibrary && !e.isRemedial && !e.isSelfLearning);
                                // Only relocate blocker if leaving (day) keeps >= 2 contiguous non-early-finish classes (or 0)
                                const bRem = bOrigRegs.filter(e => e !== bl0 && e !== bl1);
                                if (bRem.length === 1) continue;
                                if (bRem.length === 2) {
                                    const remMax = Math.max(...bRem.map(e => getOrder(e.time_slot_id)));
                                    const remEnd = String(sortedNonBreak.find(s => s.slot_order === remMax)?.end_time || '').slice(0, 5);
                                    if (remEnd && remEnd <= '11:30') continue;
                                }
                                if (bRem.length >= 2) {
                                    const bOrds = bRem.map(e => getOrder(e.time_slot_id)).sort((a, b) => a - b);
                                    if (sortedNonBreak.some(s => s.slot_order > bOrds[0] && s.slot_order < bOrds[bOrds.length - 1] && !bOrds.includes(s.slot_order))) continue;
                                }

                                const bBackup = { d: bl0.day_id, s0: bl0.time_slot_id, s1: bl1.time_slot_id, r: bl0.room_id };
                                const lBackup = { d: l0.day_id, s0: l0.time_slot_id, s1: l1.time_slot_id, r: l0.room_id };

                                // Try placing blocker onto another active day of bSec at P6-7 / P3-4 / P1-2 (no new gaps)
                                const bDestDays = validDays
                                    .filter(d => d.id !== day.id)
                                    .map(d => ({
                                        d,
                                        dRegs: newEntries.filter(e => e.section_id === bSec.id && e.day_id === d.id && !e.isLibrary && !e.isRemedial && !e.isSelfLearning)
                                    }))
                                    .filter(x => x.dRegs.length >= 2 && x.dRegs.length <= 4 && !x.dRegs.some(e => Boolean(e.lab_group_id)) && !x.dRegs.some(e => e.subject_id === bl0.subject_id))
                                    .sort((a, b) => a.dRegs.length - b.dRegs.length);

                                for (const { d: bDestDay, dRegs: bDestRegs } of bDestDays) {
                                    if (moved) break;
                                    const bdOrds = bDestRegs.map(e => getOrder(e.time_slot_id)).sort((a, b) => a - b);
                                    const bdPairs = [];
                                    if (bdOrds[bdOrds.length - 1] <= 4) bdPairs.push([6, 7]);
                                    if (bdOrds[bdOrds.length - 1] === 2) bdPairs.push([3, 4]);
                                    if (bdOrds[0] === 3) bdPairs.push([1, 2]);
                                    for (const [bpA, bpB] of bdPairs) {
                                        if (bdOrds.includes(bpA) || bdOrds.includes(bpB)) continue;
                                        const bsA = sortedNonBreak.find(s => s.slot_order === bpA);
                                        const bsB = sortedNonBreak.find(s => s.slot_order === bpB);
                                        const simB = new Set([...bdOrds, bpA, bpB]);
                                        const minB = Math.min(...simB), maxB = Math.max(...simB);
                                        if (sortedNonBreak.some(s => s.slot_order > minB && s.slot_order < maxB && !simB.has(s.slot_order))) continue;

                                        if (tryMoveLabPair(bl0, bl1, bSec, bDestDay.id, bsA, bsB)) {
                                            // Freed (day, [sA, sB])! Now try placing [l0, l1] (+ optional lateSingleTheory) into (day, sA, sB)
                                            const tBak = lateSingleTheory ? { d: lateSingleTheory.day_id, s: lateSingleTheory.time_slot_id, r: lateSingleTheory.room_id } : null;
                                            if (tryMoveLabPair(l0, l1, sec, day.id, sA, sB) && finishPass1cMove()) {
                                                moved = true;
                                                fixedGapLabs++;
                                                if (lateSingleTheory) fixedLateStarts++;
                                                break;
                                            }
                                            if (tBak) {
                                                lateSingleTheory.day_id = tBak.d; lateSingleTheory.time_slot_id = tBak.s; lateSingleTheory.room_id = tBak.r;
                                            }
                                            // Rollback blocker
                                            bl0.day_id = bBackup.d; bl1.day_id = bBackup.d;
                                            bl0.time_slot_id = bBackup.s0; bl1.time_slot_id = bBackup.s1;
                                            bl0.room_id = bBackup.r; bl1.room_id = bBackup.r;
                                            l0.room_id = origLRoom; l1.room_id = origLRoom;
                                            this.conflictEngine.updateContext(newEntries);
                                        }
                                    }
                                }
                                if (!moved) {
                                    l0.day_id = lBackup.d; l1.day_id = lBackup.d;
                                    l0.time_slot_id = lBackup.s0; l1.time_slot_id = lBackup.s1;
                                    l0.room_id = lBackup.r; l1.room_id = lBackup.r;
                                    this.conflictEngine.updateContext(newEntries);
                                }
                            }
                        }
                    }

                    // 1d. Atomic Morning Pair Rescue for remaining post-lunch-only [Lab + 1 Theory] days (e.g. Mon [P7 DL, P8-9 DLL Lab])
                    // Try placing (Lab + Theory) atomically on pre-lunch slots of the same day OR an empty morning day (even without P8-9 swap)
                    if (!moved && minDayOrd >= firstBreakOrder && regs.length === 3 && isMovableSingle(l0) && isMovableSingle(l1)) {
                        const soloTh = regs.find(e => e !== l0 && e !== l1 && !e.lab_group_id && isMovableSingle(e));
                        if (soloTh) {
                            const emptyOrMorningDays = [
                                day,
                                ...validDays.filter(d => d.id !== day.id && newEntries.filter(e => e.section_id === sec.id && e.day_id === d.id).length === 0)
                            ];
                            const morningLayouts = [[1, 2, 3], [2, 3, 1], [3, 4, 2], [1, 2, 4]];
                            for (const targetD of emptyOrMorningDays) {
                                if (moved) break;
                                const isSameDayD = targetD.id === day.id;
                                for (const [lpA, lpB, tp] of morningLayouts) {
                                    if (moved) break;
                                    const sA = sortedNonBreak.find(s => s.slot_order === lpA);
                                    const sB = sortedNonBreak.find(s => s.slot_order === lpB);
                                    const sT = sortedNonBreak.find(s => s.slot_order === tp);
                                    if (!sA || !sB || !sT || !validLabStartOrders.includes(lpA)) continue;

                                    const bL = { d: l0.day_id, s0: l0.time_slot_id, s1: l1.time_slot_id, r: l0.room_id };
                                    const bT = { d: soloTh.day_id, s: soloTh.time_slot_id, r: soloTh.room_id };
                                    // Clear original positions when testing same-day morning repack
                                    if (isSameDayD) {
                                        l0.day_id = -1; l0.time_slot_id = -1; l1.day_id = -1; l1.time_slot_id = -1;
                                        soloTh.day_id = -1; soloTh.time_slot_id = -1;
                                        this.conflictEngine.updateContext(newEntries);
                                    }
                                    if (tryMoveLabPair(l0, l1, sec, targetD.id, sA, sB) && tryMoveTheoryEntry(soloTh, sec, targetD.id, sT, true)) {
                                        moved = true;
                                        fixedGapLabs++;
                                        fixedLateStarts++;
                                        break;
                                    }
                                    l0.day_id = bL.d; l1.day_id = bL.d; l0.time_slot_id = bL.s0; l1.time_slot_id = bL.s1; l0.room_id = bL.r; l1.room_id = bL.r;
                                    soloTh.day_id = bT.d; soloTh.time_slot_id = bT.s; soloTh.room_id = bT.r;
                                    this.conflictEngine.updateContext(newEntries);
                                }
                            }
                        }
                    }
                }
            }

            // --- PASS 2: Rescue any remaining offline day starting >= P6 (after Lunch / 13:20 / 14:10) — First-Year prioritized ---
            const pass2OrderedSecs = Array.from(context.sections.values()).sort((a, b) => {
                const fyA = isFirstYearSecObj(a) ? 1 : 0;
                const fyB = isFirstYearSecObj(b) ? 1 : 0;
                return fyB - fyA;
            });
            for (const sec of pass2OrderedSecs) {
                if (isOnlineSection(sec.id)) continue;
                for (const lateDay of validDays) {
                    const lateRegs = newEntries.filter(e => e.section_id === sec.id && e.day_id === lateDay.id && !e.isLibrary && !e.isRemedial && !e.isSelfLearning);
                    if (lateRegs.length === 0) continue;
                    const lateMinOrd = Math.min(...lateRegs.map(e => getOrder(e.time_slot_id)));
                    if (lateMinOrd < firstBreakOrder) continue;
                    if (lateRegs.some(e => !isMovableSingle(e) || isCrossBuildingEntry(e))) continue;

                    let rescued = false;
                    // 2a. If lateDay has pure Theory (1-4 slots) AND section has an EMPTY active day (e.g. Saturday) where morning slots [P2, P3] / [P1..Pk] work cleanly
                    if (!lateRegs.some(e => Boolean(e.lab_group_id)) && lateRegs.length <= preLunchSlots.length) {
                        const emptyDays = validDays.filter(d => d.id !== lateDay.id && newEntries.filter(e => e.section_id === sec.id && e.day_id === d.id).length === 0);
                        for (const empDay of emptyDays) {
                            if (rescued) break;
                            const startCandidates = lateRegs.length === 2 ? [[2, 3], [3, 4]] : [[1, 2, 3, 4].slice(0, lateRegs.length)];
                            for (const ordList of startCandidates) {
                                if (rescued || ordList.length !== lateRegs.length) continue;
                                const targetSlots = ordList.map(o => sortedNonBreak.find(s => s.slot_order === o)).filter(Boolean);
                                if (targetSlots.length !== lateRegs.length) continue;
                                const backups = lateRegs.map(e => ({ e, d: e.day_id, s: e.time_slot_id, r: e.room_id }));
                                const perms = lateRegs.length === 2 ? [[lateRegs[0], lateRegs[1]], [lateRegs[1], lateRegs[0]]] : [lateRegs];
                                for (const perm of perms) {
                                    let okAll = true;
                                    for (let k = 0; k < perm.length; k++) {
                                        if (!tryMoveTheoryEntry(perm[k], sec, empDay.id, targetSlots[k], true)) {
                                            okAll = false;
                                            break;
                                        }
                                    }
                                    if (okAll) {
                                        rescued = true;
                                        fixedLateStarts++;
                                        break;
                                    }
                                    backups.forEach(b => { b.e.day_id = b.d; b.e.time_slot_id = b.s; b.e.room_id = b.r; });
                                    this.conflictEngine.updateContext(newEntries);
                                }
                            }
                        }
                    }

                    // 2b. If lateDay has 1 Theory (e.g. after Lab moved out!) -> merge it into an active morning day (<= 5 slots)
                    if (!rescued && lateRegs.length === 1 && !lateRegs[0].lab_group_id) {
                        const solo = lateRegs[0];
                        for (const dDay of validDays) {
                            if (dDay.id === lateDay.id || rescued) continue;
                            const dRegs = newEntries.filter(e => e.section_id === sec.id && e.day_id === dDay.id && !e.isLibrary && !e.isRemedial && !e.isSelfLearning);
                            if (dRegs.length < 2 || dRegs.length > 4) continue;
                            if (dRegs.some(e => e.subject_id === solo.subject_id)) continue;
                            const dOrds = dRegs.map(e => getOrder(e.time_slot_id)).sort((a, b) => a - b);
                            const nextOrd = dOrds[dOrds.length - 1] + 1;
                            const prevOrd = dOrds[0] - 1;
                            for (const candOrd of [prevOrd, nextOrd].filter(o => o >= 1 && o <= 4)) {
                                const ts = sortedNonBreak.find(s => s.slot_order === candOrd);
                                if (ts && tryMoveTheoryEntry(solo, sec, dDay.id, ts, true)) {
                                    rescued = true;
                                    fixedLateStarts++;
                                    break;
                                }
                            }
                        }
                    }

                    // 2c. Split-Distribute pure-Theory lateDay (<= 3 slots) onto other active days of sec (adjacent, 0 new gaps, <= 5 slots/day)
                    if (!rescued && lateRegs.length >= 2 && lateRegs.length <= 3 && !lateRegs.some(e => Boolean(e.lab_group_id))) {
                        const backups = lateRegs.map(e => ({ e, d: e.day_id, s: e.time_slot_id, r: e.room_id }));
                        let allPlaced = true;
                        for (const le of lateRegs) {
                            let placedLe = false;
                            const destDayList = validDays
                                .filter(d => d.id !== lateDay.id)
                                .map(d => ({
                                    d,
                                    dRegs: newEntries.filter(e => e.section_id === sec.id && e.day_id === d.id && !e.isLibrary && !e.isRemedial && !e.isSelfLearning)
                                }))
                                .filter(x => x.dRegs.length >= 2 && x.dRegs.length <= 5 && !x.dRegs.some(e => e.subject_id === le.subject_id))
                                .sort((a, b) => a.dRegs.length - b.dRegs.length);

                            for (const { d: dDay, dRegs } of destDayList) {
                                if (placedLe) break;
                                const dOrds = dRegs.map(e => getOrder(e.time_slot_id)).sort((a, b) => a - b);
                                const minO = dOrds[0], maxO = dOrds[dOrds.length - 1];
                                const adjOrders = [];
                                if (maxO === 4) adjOrders.push(6);
                                if (maxO < 4) adjOrders.push(maxO + 1);
                                if (minO > 1) adjOrders.push(minO - 1);
                                if (maxO === 6) adjOrders.push(7);
                                for (const ord of adjOrders) {
                                    const ts = sortedNonBreak.find(s => s.slot_order === ord);
                                    if (!ts) continue;
                                    if (tryMoveTheoryEntry(le, sec, dDay.id, ts, true)) {
                                        placedLe = true;
                                        break;
                                    }
                                }
                            }
                            if (!placedLe) {
                                allPlaced = false;
                                break;
                            }
                        }
                        if (allPlaced) {
                            rescued = true;
                            fixedLateStarts++;
                        } else {
                            backups.forEach(b => { b.e.day_id = b.d; b.e.time_slot_id = b.s; b.e.room_id = b.r; });
                            this.conflictEngine.updateContext(newEntries);
                        }
                    }

                    // 2d. Cross-Day 1-for-1 Swap & Senior Pre-Lunch Yield for stubborn >= P6/P7 (14:10) days (First-Year & P7+ prioritized):
                    if (!rescued && !lateRegs.some(e => Boolean(e.lab_group_id))) {
                        const morningTargets = sortedNonBreak.filter(s => s.slot_order >= 1 && s.slot_order <= 4);
                        const postLunchNonBreak = firstBreakOrder > 0
                            ? sortedNonBreak.filter(s => s.slot_order > firstBreakOrder)
                            : [];
                        const sortedLateEntries = [...lateRegs].sort((a, b) => getOrder(a.time_slot_id) - getOrder(b.time_slot_id));

                        // Step 2d-i: Cross-Day Swap between a late-day entry and another day's Theory whose teacher is free on lateDay morning
                        for (const le of sortedLateEntries) {
                            if (rescued) break;
                            const curLateOrds = lateRegs.map(x => getOrder(x.time_slot_id)).filter(o => o > 0);
                            if (Math.min(...curLateOrds) < firstBreakOrder) { rescued = true; break; }

                            for (const tsMorn of morningTargets) {
                                if (rescued) break;
                                const freeAtMorn = !lateRegs.some(x => x.time_slot_id === tsMorn.id);
                                if (!freeAtMorn) continue;

                                for (const dayB of validDays) {
                                    if (dayB.id === lateDay.id || rescued) continue;
                                    const bRegs = newEntries.filter(e => e.section_id === sec.id && e.day_id === dayB.id && !e.isLibrary && !e.isRemedial && !e.isSelfLearning);
                                    const lateSubjSet = new Set(lateRegs.map(x => x.subject_id));
                                    const bSubjSet = new Set(bRegs.map(x => x.subject_id));
                                    if (bSubjSet.has(le.subject_id)) continue;

                                    for (const eb of bRegs) {
                                        if (eb.lab_group_id || !isMovableSingle(eb) || isCrossBuildingEntry(eb)) continue;
                                        if (lateSubjSet.has(eb.subject_id)) continue;

                                        const bakLe = { d: le.day_id, s: le.time_slot_id, r: le.room_id };
                                        const bakEb = { d: eb.day_id, s: eb.time_slot_id, r: eb.room_id };
                                        const remBackups = sortedLateEntries
                                            .filter(x => x !== le)
                                            .map(x => ({ x, d: x.day_id, s: x.time_slot_id, r: x.room_id }));
                                        const slotEbOrig = sortedNonBreak.find(s => s.id === bakEb.s);
                                        if (!slotEbOrig) continue;

                                        le.day_id = -1; le.time_slot_id = -1; le.room_id = null;
                                        eb.day_id = -1; eb.time_slot_id = -1; eb.room_id = null;
                                        this.conflictEngine.updateContext(newEntries);

                                        if (tryMoveTheoryEntry(eb, sec, lateDay.id, tsMorn, true) && tryMoveTheoryEntry(le, sec, dayB.id, slotEbOrig, true)) {
                                            // Pull remaining lateRegs into adjacent morning slots on lateDay if now possible
                                            let nextSlotPtr = 0;
                                            for (const remLe of sortedLateEntries) {
                                                if (remLe === le) continue;
                                                while (nextSlotPtr < morningTargets.length) {
                                                    const candTs = morningTargets[nextSlotPtr++];
                                                    if (newEntries.some(x => x.section_id === sec.id && x.day_id === lateDay.id && x.time_slot_id === candTs.id)) continue;
                                                    if (tryMoveTheoryEntry(remLe, sec, lateDay.id, candTs, true)) break;
                                                }
                                            }
                                            const afterLate = newEntries.filter(x => x.section_id === sec.id && x.day_id === lateDay.id && !x.isLibrary && !x.isRemedial && !x.isSelfLearning);
                                            const afterOrds = afterLate.map(x => getOrder(x.time_slot_id)).sort((a, b) => a - b);
                                            const hasMultiGap = afterOrds.length >= 2 && sortedNonBreak.filter(s => s.slot_order > afterOrds[0] && s.slot_order < afterOrds[afterOrds.length - 1] && !afterOrds.includes(s.slot_order)).length > 1;
                                            if (!hasMultiGap && Math.min(...afterOrds) < firstBreakOrder) {
                                                rescued = true;
                                                fixedLateStarts++;
                                                break;
                                            }
                                            remBackups.forEach(b => { b.x.day_id = b.d; b.x.time_slot_id = b.s; b.x.room_id = b.r; });
                                        }
                                        le.day_id = bakLe.d; le.time_slot_id = bakLe.s; le.room_id = bakLe.r;
                                        eb.day_id = bakEb.d; eb.time_slot_id = bakEb.s; eb.room_id = bakEb.r;
                                        this.conflictEngine.updateContext(newEntries);
                                    }
                                }
                            }
                        }

                        // Step 2d-ii: First-Year Morning Yield — if a First-Year lateDay teacher is blocked at P1/P2 by a higher-sem class whose section
                        // already has >= 3 morning slots on lateDay, move that blocking class onto another free active slot/day of that higher-sem section.
                        if (!rescued && isFirstYearSection(sec.id)) {
                            const fullBackups = sortedLateEntries.map(x => ({ x, d: x.day_id, s: x.time_slot_id, r: x.room_id }));
                            for (const le of sortedLateEntries) {
                                if (rescued || !le.teacher_id) continue;
                                for (const tsMorn of morningTargets) {
                                    if (rescued) break;
                                    const blocker = newEntries.find(b =>
                                        b.teacher_id === le.teacher_id &&
                                        b.day_id === lateDay.id &&
                                        b.time_slot_id === tsMorn.id &&
                                        b.section_id !== sec.id &&
                                        !b.lab_group_id &&
                                        isMovableSingle(b) &&
                                        !isFirstYearSection(b.section_id)
                                    );
                                    if (!blocker) continue;
                                    const bSec = context.sections.get(blocker.section_id);
                                    if (!bSec) continue;
                                    const bDayRegs = newEntries.filter(e => e.section_id === bSec.id && e.day_id === lateDay.id && !e.isLibrary && !e.isRemedial && !e.isSelfLearning);
                                    if (bDayRegs.length < 3) continue;

                                    const bRemOrds = bDayRegs.filter(e => e !== blocker).map(e => getOrder(e.time_slot_id)).sort((a, b) => a - b);
                                    if (bRemOrds.length >= 2 && sortedNonBreak.some(s => s.slot_order > bRemOrds[0] && s.slot_order < bRemOrds[bRemOrds.length - 1] && !bRemOrds.includes(s.slot_order))) {
                                        continue; // Avoid splitting senior section into an internal gap
                                    }

                                    const bOrig = { d: blocker.day_id, s: blocker.time_slot_id, r: blocker.room_id };
                                    // Try moving senior blocker onto an adjacent slot on lateDay (e.g. P4/P6) or another active day of bSec
                                    let blockerMoved = false;
                                    for (const targetD of validDays) {
                                        if (blockerMoved) break;
                                        const bdRegs = newEntries.filter(e => e.section_id === bSec.id && e.day_id === targetD.id && !e.isLibrary && !e.isRemedial && !e.isSelfLearning);
                                        if (targetD.id !== lateDay.id && (bdRegs.length < 2 || bdRegs.length > 4 || bdRegs.some(e => e.subject_id === blocker.subject_id))) continue;
                                        const bdOrds = bdRegs.filter(e => e !== blocker).map(e => getOrder(e.time_slot_id)).sort((a, b) => a - b);
                                        const adjCands = [];
                                        if (bdOrds.length > 0) {
                                            adjCands.push(bdOrds[0] - 1, bdOrds[bdOrds.length - 1] + 1);
                                            if (bdOrds[bdOrds.length - 1] === 4) adjCands.push(6);
                                        }
                                        for (const ord of adjCands) {
                                            const tsTarget = sortedNonBreak.find(s => s.slot_order === ord);
                                            if (!tsTarget || (targetD.id === lateDay.id && tsTarget.id === tsMorn.id)) continue;
                                            if (tryMoveTheoryEntry(blocker, bSec, targetD.id, tsTarget, true)) {
                                                blockerMoved = true;
                                                break;
                                            }
                                        }
                                    }
                                    if (blockerMoved) {
                                        if (tryMoveTheoryEntry(le, sec, lateDay.id, tsMorn, true)) {
                                            let ptr = 0;
                                            for (const remLe of sortedLateEntries) {
                                                if (remLe === le) continue;
                                                while (ptr < morningTargets.length) {
                                                    const candTs = morningTargets[ptr++];
                                                    if (newEntries.some(x => x.section_id === sec.id && x.day_id === lateDay.id && x.time_slot_id === candTs.id)) continue;
                                                    if (tryMoveTheoryEntry(remLe, sec, lateDay.id, candTs, true)) break;
                                                }
                                            }
                                            const afterLate = newEntries.filter(x => x.section_id === sec.id && x.day_id === lateDay.id && !x.isLibrary && !x.isRemedial && !x.isSelfLearning);
                                            const afterOrds = afterLate.map(x => getOrder(x.time_slot_id)).sort((a, b) => a - b);
                                            if (Math.min(...afterOrds) < firstBreakOrder && sortedNonBreak.filter(s => s.slot_order > afterOrds[0] && s.slot_order < afterOrds[afterOrds.length - 1] && !afterOrds.includes(s.slot_order)).length <= 1) {
                                                rescued = true;
                                                fixedLateStarts++;
                                                break;
                                            }
                                        }
                                        fullBackups.forEach(b => { b.x.day_id = b.d; b.x.time_slot_id = b.s; b.x.room_id = b.r; });
                                        blocker.day_id = bOrig.d; blocker.time_slot_id = bOrig.s; blocker.room_id = bOrig.r;
                                        this.conflictEngine.updateContext(newEntries);
                                    }
                                }
                            }
                        }

                        // Step 2d-iii: If still >= P7 (14:10) and P6 (13:20) is available -> shift [P7, P8, P9] down to [P6, P7, P8] so offline class starts at 13:20 instead of 14:10
                        if (!rescued && lateMinOrd > firstBreakOrder + 1 && postLunchNonBreak.length >= lateRegs.length + 1) {
                            const startAtP6 = postLunchNonBreak.slice(0, lateRegs.length);
                            const p6Backups = lateRegs.map(e => ({ e, d: e.day_id, s: e.time_slot_id, r: e.room_id }));
                            const sortedByCur = [...lateRegs].sort((a, b) => getOrder(a.time_slot_id) - getOrder(b.time_slot_id));
                            sortedByCur.forEach(e => { e.time_slot_id = -1; e.room_id = null; });
                            this.conflictEngine.updateContext(newEntries);
                            let p6Ok = true;
                            for (let k = 0; k < sortedByCur.length; k++) {
                                if (!tryMoveTheoryEntry(sortedByCur[k], sec, lateDay.id, startAtP6[k], true)) {
                                    p6Ok = false;
                                    break;
                                }
                            }
                            if (p6Ok) {
                                rescued = true;
                                fixedLateStarts++;
                            } else {
                                p6Backups.forEach(b => { b.e.day_id = b.d; b.e.time_slot_id = b.s; b.e.room_id = b.r; });
                                this.conflictEngine.updateContext(newEntries);
                            }
                        }
                    }
                }
            }

            // --- PASS 3: Eliminate Single Internal Gaps (Prefix Right-Shift, Suffix Left-Shift, Lab Reorder, Cross-Day Swap) ---
            for (let loop = 0; loop < 2; loop++) {
                let changedPass3 = false;
                for (const [, sec] of context.sections.entries()) {
                    if (isOnlineSection(sec.id)) continue;
                    for (const day of validDays) {
                        const regs = newEntries.filter(e => e.section_id === sec.id && e.day_id === day.id && !e.isLibrary && !e.isRemedial && !e.isSelfLearning)
                            .sort((a, b) => getOrder(a.time_slot_id) - getOrder(b.time_slot_id));
                        if (regs.length < 2) continue;
                        const ords = [...new Set(regs.map(e => getOrder(e.time_slot_id)))].sort((a, b) => a - b);
                        const minO = ords[0], maxO = ords[ords.length - 1];
                        const gaps = sortedNonBreak.filter(s => s.slot_order > minO && s.slot_order < maxO && !ords.includes(s.slot_order));
                        if (gaps.length === 0) continue;

                        const firstGap = gaps[0];
                        let closed = false;

                        // 3a. Prefix Right-Shift: e.g. [P1, _, P3] or [P1, _, P3-P4 Lab] -> move P1 -> P2!
                        const prefixEntries = regs.filter(e => getOrder(e.time_slot_id) < firstGap.slot_order);
                        if (prefixEntries.length === 1 && isMovableSingle(prefixEntries[0]) && !prefixEntries[0].lab_group_id) {
                            const pe = prefixEntries[0];
                            if (tryMoveTheoryEntry(pe, sec, day.id, firstGap, true)) {
                                if (getDayGapCount(sec.id, day.id) < gaps.length) {
                                    closed = true;
                                    changedPass3 = true;
                                    fixedInternalGaps++;
                                }
                            }
                        }

                        // 3b. Suffix Left-Shift: try any non-pinned single Theory right of the gap into firstGap with ANY same-building room
                        if (!closed) {
                            const suffixTheories = regs.filter(e => getOrder(e.time_slot_id) > firstGap.slot_order && !e.lab_group_id && isMovableSingle(e))
                                .sort((a, b) => getOrder(b.time_slot_id) - getOrder(a.time_slot_id));
                            for (const se of suffixTheories) {
                                const oS = se.time_slot_id, oR = se.room_id;
                                if (tryMoveTheoryEntry(se, sec, day.id, firstGap, true)) {
                                    if (getDayGapCount(sec.id, day.id) < gaps.length) {
                                        closed = true;
                                        changedPass3 = true;
                                        fixedInternalGaps++;
                                        break;
                                    }
                                    se.time_slot_id = oS; se.room_id = oR;
                                    this.conflictEngine.updateContext(newEntries);
                                }
                            }
                        }

                        // 3c. Cross-Day Swap to fill internal gap: swap an outer entry (after gap) with another day's Theory whose teacher is free at firstGap
                        if (!closed && gaps.length >= 1) {
                            const outerCands = regs.filter(e => getOrder(e.time_slot_id) > firstGap.slot_order && !e.lab_group_id && isMovableSingle(e) && !isCrossBuildingEntry(e));
                            for (const eA of outerCands) {
                                if (closed) break;
                                for (const dayB of validDays) {
                                    if (dayB.id === day.id || closed) continue;
                                    const bRegs = newEntries.filter(e => e.section_id === sec.id && e.day_id === dayB.id && !e.isLibrary && !e.isRemedial && !e.isSelfLearning);
                                    const aSubjIds = new Set(regs.filter(x => x !== eA).map(x => x.subject_id));
                                    const bSubjIds = new Set(bRegs.map(x => x.subject_id));
                                    if (bSubjIds.has(eA.subject_id)) continue;

                                    for (const eB of bRegs) {
                                        if (eB.lab_group_id || !isMovableSingle(eB) || isCrossBuildingEntry(eB)) continue;
                                        if (aSubjIds.has(eB.subject_id)) continue;
                                        const bA = { d: eA.day_id, s: eA.time_slot_id, r: eA.room_id };
                                        const bB = { d: eB.day_id, s: eB.time_slot_id, r: eB.room_id };
                                        const slotB = sortedNonBreak.find(s => s.id === bB.s);
                                        if (!slotB) continue;

                                        // Detach both before testing swap
                                        eA.day_id = -1; eA.time_slot_id = -1; eA.room_id = null;
                                        eB.day_id = -1; eB.time_slot_id = -1; eB.room_id = null;
                                        this.conflictEngine.updateContext(newEntries);

                                        if (tryMoveTheoryEntry(eB, sec, day.id, firstGap, true) && tryMoveTheoryEntry(eA, sec, dayB.id, slotB, true)) {
                                            closed = true;
                                            changedPass3 = true;
                                            fixedInternalGaps++;
                                            break;
                                        }
                                        eA.day_id = bA.d; eA.time_slot_id = bA.s; eA.room_id = bA.r;
                                        eB.day_id = bB.d; eB.time_slot_id = bB.s; eB.room_id = bB.r;
                                        this.conflictEngine.updateContext(newEntries);
                                    }
                                }
                            }
                        }

                        // 3d. One-Way Boundary Pull: pull a single outer-edge Theory from another >=3-class day into firstGap (no new gap / <=11:30 created)
                        if (!closed) {
                            const existingSubjSet = new Set(regs.map(e => e.subject_id));
                            for (const dayB of validDays) {
                                if (dayB.id === day.id || closed) continue;
                                const bRegs = newEntries.filter(e => e.section_id === sec.id && e.day_id === dayB.id && !e.isLibrary && !e.isRemedial && !e.isSelfLearning)
                                    .sort((a, b) => getOrder(a.time_slot_id) - getOrder(b.time_slot_id));
                                if (bRegs.length < 3) continue;
                                const edgeCands = [bRegs[bRegs.length - 1], bRegs[0]];
                                for (const candB of edgeCands) {
                                    if (!candB || candB.lab_group_id || !isMovableSingle(candB) || isCrossBuildingEntry(candB)) continue;
                                    if (existingSubjSet.has(candB.subject_id)) continue;
                                    const remB = bRegs.filter(x => x !== candB);
                                    const remOrds = remB.map(e => getOrder(e.time_slot_id)).sort((a, b) => a - b);
                                    const remMinOrd = Math.min(...remOrds);
                                    if (firstBreakOrder > 0 && remMinOrd >= firstBreakOrder) continue;
                                    if (remB.some(e => Boolean(e.lab_group_id)) && !remB.some(e => !e.lab_group_id)) continue;
                                    if (remOrds.length === 2) {
                                        if (crossesLunchBreak(remOrds[0], remOrds[1])) continue;
                                        const remEnd = String(sortedNonBreak.find(s => s.slot_order === remOrds[1])?.end_time || '').slice(0, 5);
                                        if (remEnd && remEnd <= '11:30') continue;
                                    }
                                    if (sortedNonBreak.some(s => s.slot_order > remOrds[0] && s.slot_order < remOrds[remOrds.length - 1] && !remOrds.includes(s.slot_order))) continue;

                                    if (tryMoveTheoryEntry(candB, sec, day.id, firstGap, true)) {
                                        closed = true;
                                        changedPass3 = true;
                                        fixedInternalGaps++;
                                        break;
                                    }
                                }
                            }
                        }
                    }
                }
                if (!changedPass3) break;
            }

            // --- PASS 3e: Close internal gaps inside Merged Group partner sections by pairing different unshared subjects in parallel rooms ---
            const mgPartnerMap = new Map();
            for (const [, sec] of context.sections.entries()) {
                if (!sec.merge_group_id || isOnlineSection(sec.id)) continue;
                if (!mgPartnerMap.has(sec.merge_group_id)) mgPartnerMap.set(sec.merge_group_id, []);
                mgPartnerMap.get(sec.merge_group_id).push(sec);
            }
            for (const [, groupSecs] of mgPartnerMap.entries()) {
                if (groupSecs.length < 2) continue;
                for (const sec of groupSecs) {
                    for (const day of validDays) {
                        const secRegs = newEntries.filter(e => e.section_id === sec.id && e.day_id === day.id && !e.isLibrary && !e.isRemedial && !e.isSelfLearning)
                            .sort((a, b) => getOrder(a.time_slot_id) - getOrder(b.time_slot_id));
                        if (secRegs.length < 2) continue;
                        const ords = [...new Set(secRegs.map(e => getOrder(e.time_slot_id)))].sort((a, b) => a - b);
                        const gaps = sortedNonBreak.filter(s => s.slot_order > ords[0] && s.slot_order < ords[ords.length - 1] && !ords.includes(s.slot_order));
                        if (gaps.length === 0) continue;

                        const existingSubjSet = new Set(secRegs.map(e => e.subject_id));
                        for (const gapSlot of gaps) {
                            let filledPartnerGap = false;
                            // 1) Try moving an outer unshared movable Theory from the SAME day into gapSlot
                            const outerUnsharedSameDay = secRegs.filter(e => !e.isShared && !e.lab_group_id && !e.isParallelElective && !isEntryPinnedByPreference(e) && !isCrossBuildingEntry(e) && getOrder(e.time_slot_id) !== gapSlot.slot_order);
                            for (const cand of outerUnsharedSameDay) {
                                if (tryMoveTheoryEntry(cand, sec, day.id, gapSlot, true)) {
                                    filledPartnerGap = true;
                                    fixedInternalGaps++;
                                    break;
                                }
                            }
                            if (filledPartnerGap) continue;

                            // 2) Try pulling an unshared movable Theory from another >=3-class day into gapSlot (pairing with partner's unshared class)
                            for (const dayB of validDays) {
                                if (dayB.id === day.id || filledPartnerGap) continue;
                                const bRegs = newEntries.filter(e => e.section_id === sec.id && e.day_id === dayB.id && !e.isLibrary && !e.isRemedial && !e.isSelfLearning)
                                    .sort((a, b) => getOrder(a.time_slot_id) - getOrder(b.time_slot_id));
                                if (bRegs.length < 3) continue;
                                for (const candB of [bRegs[bRegs.length - 1], bRegs[0]]) {
                                    if (!candB || candB.isShared || candB.lab_group_id || candB.isParallelElective || isEntryPinnedByPreference(candB) || isCrossBuildingEntry(candB)) continue;
                                    if (existingSubjSet.has(candB.subject_id)) continue;
                                    const remB = bRegs.filter(x => x !== candB);
                                    const remOrds = remB.map(e => getOrder(e.time_slot_id)).sort((a, b) => a - b);
                                    if (firstBreakOrder > 0 && Math.min(...remOrds) >= firstBreakOrder) continue;
                                    if (remOrds.length === 2 && crossesLunchBreak(remOrds[0], remOrds[1])) continue;
                                    if (remOrds.length === 2) {
                                        const remEnd = String(sortedNonBreak.find(s => s.slot_order === remOrds[1])?.end_time || '').slice(0, 5);
                                        if (remEnd && remEnd <= '11:30') continue;
                                    }
                                    if (sortedNonBreak.some(s => s.slot_order > remOrds[0] && s.slot_order < remOrds[remOrds.length - 1] && !remOrds.includes(s.slot_order))) continue;

                                    if (tryMoveTheoryEntry(candB, sec, day.id, gapSlot, true)) {
                                        existingSubjSet.add(candB.subject_id);
                                        filledPartnerGap = true;
                                        fixedInternalGaps++;
                                        break;
                                    }
                                }
                            }
                        }
                    }
                }
            }

            // --- PASS 3f: Pair remaining DIFFERENT unshared subjects (Theory & Lab) of Merged Group partners into the SAME slot in parallel rooms ---
            // (e.g. CYB has CS-L&N / ACL Lab -> pair with AI/DS B2's unshared subject / DLL Lab in the same window with separate rooms!)
            for (const [, groupSecs] of mgPartnerMap.entries()) {
                if (groupSecs.length < 2) continue;
                for (let i = 0; i < groupSecs.length; i++) {
                    for (let j = 0; j < groupSecs.length; j++) {
                        if (i === j) continue;
                        const secA = groupSecs[i];
                        const secB = groupSecs[j];
                        for (const day of validDays) {
                            const unsharedA = newEntries.filter(e =>
                                e.section_id === secA.id && e.day_id === day.id &&
                                !e.isShared && !e.isLibrary && !e.isRemedial && !e.isSelfLearning
                            );
                            for (const eA of unsharedA) {
                                if (eA.lab_group_id) continue;
                                const targetSlot = sortedNonBreak.find(s => s.id === eA.time_slot_id);
                                if (!targetSlot) continue;
                                const secBHasAtSlot = newEntries.some(e => e.section_id === secB.id && e.day_id === day.id && e.time_slot_id === targetSlot.id);
                                if (secBHasAtSlot) continue;

                                const secBDaySubjs = new Set(newEntries.filter(e => e.section_id === secB.id && e.day_id === day.id && !e.lab_group_id).map(e => e.subject_id));
                                const secBCands = newEntries.filter(e =>
                                    e.section_id === secB.id && !e.isShared && !e.lab_group_id && !e.isParallelElective &&
                                    !e.isLibrary && !e.isRemedial && !e.isSelfLearning && !isEntryPinnedByPreference(e) && !isCrossBuildingEntry(e) &&
                                    !secBDaySubjs.has(e.subject_id) &&
                                    !newEntries.some(ea => ea.section_id === secA.id && ea.day_id === e.day_id && ea.time_slot_id === e.time_slot_id)
                                );
                                for (const candB of secBCands) {
                                    const remB = newEntries.filter(x => x.section_id === secB.id && x.day_id === candB.day_id && x !== candB && !x.isLibrary && !x.isRemedial && !x.isSelfLearning);
                                    if (remB.length === 1) continue;
                                    if (remB.length >= 2) {
                                        const rOrds = remB.map(x => getOrder(x.time_slot_id)).sort((a, b) => a - b);
                                        if (firstBreakOrder > 0 && Math.min(...rOrds) >= firstBreakOrder) continue;
                                        if (rOrds.length === 2 && crossesLunchBreak(rOrds[0], rOrds[1])) continue;
                                        if (rOrds.length === 2) {
                                            const remEnd = String(sortedNonBreak.find(s => s.slot_order === rOrds[1])?.end_time || '').slice(0, 5);
                                            if (remEnd && remEnd <= '11:30') continue;
                                        }
                                        if (sortedNonBreak.some(s => s.slot_order > rOrds[0] && s.slot_order < rOrds[rOrds.length - 1] && !rOrds.includes(s.slot_order))) continue;
                                    }
                                    if (tryMoveTheoryEntry(candB, secB, day.id, targetSlot, true)) {
                                        fixedInternalGaps++;
                                        break;
                                    }
                                }
                            }

                            // Pass 3f-Lab: Pair unshared 2-slot Lab blocks across merged partner sections (e.g. OS Lab + OSNCB Lab or DLL Lab + ACL Lab in same P3-P4/P1-P2)
                            const unsharedLabGroupsA = [...new Set(unsharedA.filter(e => Boolean(e.lab_group_id)).map(e => e.lab_group_id))];
                            for (const lgA of unsharedLabGroupsA) {
                                const pairA = unsharedA.filter(e => e.lab_group_id === lgA).sort((a, b) => getOrder(a.time_slot_id) - getOrder(b.time_slot_id));
                                if (pairA.length !== 2) continue;
                                const sA1 = sortedNonBreak.find(s => s.id === pairA[0].time_slot_id);
                                const sA2 = sortedNonBreak.find(s => s.id === pairA[1].time_slot_id);
                                if (!sA1 || !sA2 || sA2.slot_order - sA1.slot_order !== 1) continue;
                                const secBAtWindow = newEntries.filter(e => e.section_id === secB.id && e.day_id === day.id && (e.time_slot_id === sA1.id || e.time_slot_id === sA2.id));
                                if (secBAtWindow.some(e => e.isShared || Boolean(e.lab_group_id) || e.isParallelElective || isEntryPinnedByPreference(e))) continue;

                                const secBLabGroups = [...new Set(
                                    newEntries
                                        .filter(e => e.section_id === secB.id && e.lab_group_id && !e.isShared && !e.isParallelElective && !isEntryPinnedByPreference(e) && !isCrossBuildingEntry(e) && e.time_slot_id !== sA1.id && e.time_slot_id !== sA2.id)
                                        .map(e => e.lab_group_id)
                                )];
                                for (const lgB of secBLabGroups) {
                                    const pairB = newEntries.filter(e => e.lab_group_id === lgB).sort((a, b) => getOrder(a.time_slot_id) - getOrder(b.time_slot_id));
                                    if (pairB.length !== 2) continue;
                                    // Only move if partner A was NOT having another Lab during pairB's original window (avoids breaking already paired labs)
                                    const partnerHasLabAtOrig = newEntries.some(ea => ea.section_id === secA.id && ea.day_id === pairB[0].day_id && Boolean(ea.lab_group_id) && (ea.time_slot_id === pairB[0].time_slot_id || ea.time_slot_id === pairB[1].time_slot_id));
                                    if (partnerHasLabAtOrig) continue;

                                    if (secBAtWindow.length === 0) {
                                        const remB = newEntries.filter(x => x.section_id === secB.id && x.day_id === pairB[0].day_id && !pairB.includes(x) && !x.isLibrary && !x.isRemedial && !x.isSelfLearning);
                                        if (remB.length === 1) continue;
                                        if (remB.length >= 2) {
                                            const rOrds = remB.map(x => getOrder(x.time_slot_id)).sort((a, b) => a - b);
                                            if (firstBreakOrder > 0 && Math.min(...rOrds) >= firstBreakOrder) continue;
                                            if (rOrds.length === 2 && crossesLunchBreak(rOrds[0], rOrds[1])) continue;
                                            if (sortedNonBreak.some(s => s.slot_order > rOrds[0] && s.slot_order < rOrds[rOrds.length - 1] && !rOrds.includes(s.slot_order))) continue;
                                        }
                                        if (tryMoveLabPair(pairB[0], pairB[1], secB, day.id, sA1, sA2)) {
                                            fixedInternalGaps++;
                                            break;
                                        }
                                    } else if (secBAtWindow.length === 1 && !secBAtWindow[0].lab_group_id) {
                                        // Swap secB's single unshared Theory inside partner's Lab window into pairB's original window (e.g. OSNCB@ThuP3 <-> OSNCB_Lab@FriP3-4)
                                        const blkTh = secBAtWindow[0];
                                        const dayBId = pairB[0].day_id;
                                        if (dayBId !== day.id && newEntries.some(x => x.section_id === secB.id && x.day_id === dayBId && x.subject_id === blkTh.subject_id)) continue;
                                        const bakPair = pairB.map(x => ({ x, d: x.day_id, s: x.time_slot_id, r: x.room_id }));
                                        const bakBlk = { d: blkTh.day_id, s: blkTh.time_slot_id, r: blkTh.room_id };
                                        const origLabSlot = sortedNonBreak.find(s => s.id === bakPair[0].s);
                                        if (!origLabSlot) continue;
                                        pairB.forEach(x => { x.day_id = -1; x.time_slot_id = -1; });
                                        blkTh.day_id = -1; blkTh.time_slot_id = -1;
                                        this.conflictEngine.updateContext(newEntries);
                                        const movedLabOk = tryMoveLabPair(pairB[0], pairB[1], secB, day.id, sA1, sA2);
                                        const movedThOk = movedLabOk && tryMoveTheoryEntry(blkTh, secB, dayBId, origLabSlot, true);
                                        if (movedThOk) {
                                            fixedInternalGaps++;
                                            break;
                                        }
                                        bakPair.forEach(b => { b.x.day_id = b.d; b.x.time_slot_id = b.s; b.x.room_id = b.r; });
                                        blkTh.day_id = bakBlk.d; blkTh.time_slot_id = bakBlk.s; blkTh.room_id = bakBlk.r;
                                        this.conflictEngine.updateContext(newEntries);
                                    }
                                }
                            }
                        }
                    }
                }
            }

            // --- PASS 3g: Eliminate Merged Group Internal Gaps (avoiding Self Learning!) via Shared<->Unshared Reorder & Cross-Day Pairing Swap ---
            for (const [, groupSecs] of mgPartnerMap.entries()) {
                if (groupSecs.length < 2) continue;
                const partnerIds = new Set(groupSecs.map(s => s.id));
                const repSec = groupSecs[0];

                for (const day of validDays) {
                    const groupRegs = newEntries.filter(e => partnerIds.has(e.section_id) && e.day_id === day.id && !e.isLibrary && !e.isRemedial && !e.isSelfLearning);
                    if (groupRegs.length === 0) continue;

                    // Look for any partner secGap that has an internal gap at slot G while another partner secBusy has an unshared Theory at G
                    for (const secGap of groupSecs) {
                        const secRegs = groupRegs.filter(e => e.section_id === secGap.id);
                        if (secRegs.length < 2) continue;
                        const sOrds = [...new Set(secRegs.map(e => getOrder(e.time_slot_id)))].sort((a, b) => a - b);
                        const internalGaps = sortedNonBreak.filter(s => s.slot_order > sOrds[0] && s.slot_order < sOrds[sOrds.length - 1] && !sOrds.includes(s.slot_order));
                        if (internalGaps.length === 0) continue;

                        for (const gapSlot of internalGaps) {
                            const unsharedAtGap = groupRegs.find(e => e.section_id !== secGap.id && !e.isShared && !e.lab_group_id && e.time_slot_id === gapSlot.id && !e.isParallelElective && !isEntryPinnedByPreference(e) && !isCrossBuildingEntry(e));
                            if (!unsharedAtGap) continue;
                            const busySec = context.sections.get(unsharedAtGap.section_id) || repSec;

                            let fixedMgGap = false;

                            // Step 3g-1: Reorder unsharedAtGap OUTSIDE secGap's span by swapping it with an outer Shared Theory cluster on the SAME day!
                            // Prioritize swapping the shared slot on the OPPOSITE side of lunch into `gapSlot` so secGap's remaining slots stay on one side of lunch!
                            const gapSidePre = firstBreakOrder > 0 ? gapSlot.slot_order < firstBreakOrder : true;
                            const outerSharedOrds = [...new Set(
                                groupRegs
                                    .filter(e => e.isShared && !e.lab_group_id && !e.isParallelElective && !isEntryPinnedByPreference(e) && !isCrossBuildingEntry(e))
                                    .map(e => getOrder(e.time_slot_id))
                                    .filter(o => o === sOrds[0] || o === sOrds[sOrds.length - 1])
                            )].sort((a, b) => {
                                const sameSideA = (firstBreakOrder > 0 ? (a < firstBreakOrder) === gapSidePre : true) ? 0 : 1;
                                const sameSideB = (firstBreakOrder > 0 ? (b < firstBreakOrder) === gapSidePre : true) ? 0 : 1;
                                return sameSideB - sameSideA;
                            });
                            for (const shOrd of outerSharedOrds) {
                                if (fixedMgGap) break;
                                const shSlot = sortedNonBreak.find(s => s.slot_order === shOrd);
                                if (!shSlot) continue;
                                const sharedCluster = groupRegs.filter(e => e.isShared && e.time_slot_id === shSlot.id);
                                if (sharedCluster.length !== groupSecs.length) continue;

                                // Check that busySec does not have another entry at shSlot other than sharedCluster, and gapSlot only has unsharedAtGap
                                const shTeacherId = sharedCluster[0].teacher_id;
                                const uTeacherId = unsharedAtGap.teacher_id;
                                const bakU = { s: unsharedAtGap.time_slot_id, r: unsharedAtGap.room_id };
                                const bakSh = sharedCluster.map(x => ({ x, s: x.time_slot_id, r: x.room_id }));

                                unsharedAtGap.time_slot_id = -1; unsharedAtGap.room_id = null;
                                sharedCluster.forEach(x => { x.time_slot_id = -1; x.room_id = null; });
                                this.conflictEngine.updateContext(newEntries);

                                // Try placing sharedCluster into gapSlot and unsharedAtGap into shSlot
                                const shRooms = sharedCluster[0].is_online === 1
                                    ? [null]
                                    : [bakSh[0].r, ...listMoveCandidateRoomIds(repSec, 'theory', sharedCluster[0].subject_id, shTeacherId, groupSecs.reduce((sum, s) => sum + (s.student_strength || 0), 0), bakSh[0].r, true)].filter((v, i, a) => v !== undefined && a.indexOf(v) === i);
                                let shOk = false;
                                for (const sr of shRooms) {
                                    sharedCluster.forEach(x => { x.time_slot_id = gapSlot.id; x.room_id = sr; });
                                    this.conflictEngine.updateContext(newEntries);
                                    if (sharedCluster.every(x => this.conflictEngine.validateAssignment(x, x).valid)) {
                                        shOk = true;
                                        break;
                                    }
                                }
                                if (shOk && tryMoveTheoryEntry(unsharedAtGap, busySec, day.id, shSlot, true)) {
                                    // Ensure neither section now has a cross-lunch 2-slot split or new gap
                                    const okAfter = groupSecs.every(gs => {
                                        const gsRegs = newEntries.filter(e => e.section_id === gs.id && e.day_id === day.id && !e.isLibrary && !e.isRemedial && !e.isSelfLearning);
                                        if (gsRegs.length < 2) return true;
                                        const gOrds = [...new Set(gsRegs.map(e => getOrder(e.time_slot_id)))].sort((a, b) => a - b);
                                        if (gsRegs.length === 2 && crossesLunchBreak(gOrds[0], gOrds[1])) return false;
                                        return !sortedNonBreak.some(s => s.slot_order > gOrds[0] && s.slot_order < gOrds[gOrds.length - 1] && !gOrds.includes(s.slot_order));
                                    });
                                    if (okAfter) {
                                        fixedMgGap = true;
                                        fixedInternalGaps++;
                                        break;
                                    }
                                }
                                unsharedAtGap.time_slot_id = bakU.s; unsharedAtGap.room_id = bakU.r;
                                bakSh.forEach(b => { b.x.time_slot_id = b.s; b.x.room_id = b.r; });
                                this.conflictEngine.updateContext(newEntries);
                            }

                            // Step 3g-2: Cross-Day Shared Swap to allow pairing an unshared class of secGap into gapSlot!
                            // (e.g. if secGap needs to move subject X into Wed gapSlot, but Wed already has Shared X -> swap Shared X with Shared Y on Thu)
                            if (!fixedMgGap) {
                                const daySharedClusters = [];
                                for (const ord of sOrds) {
                                    const cl = groupRegs.filter(e => e.isShared && !e.lab_group_id && !e.isParallelElective && !isEntryPinnedByPreference(e) && getOrder(e.time_slot_id) === ord);
                                    if (cl.length === groupSecs.length) daySharedClusters.push({ cl, ord, subjId: cl[0].subject_id, slot: sortedNonBreak.find(s => s.slot_order === ord) });
                                }
                                const unpairedSecGapTheories = newEntries.filter(e =>
                                    e.section_id === secGap.id && !e.isShared && !e.lab_group_id && !e.isParallelElective &&
                                    !e.isLibrary && !e.isRemedial && !e.isSelfLearning && !isEntryPinnedByPreference(e) && !isCrossBuildingEntry(e) &&
                                    !groupRegs.some(g => g.section_id !== secGap.id && g.day_id === e.day_id && g.time_slot_id === e.time_slot_id)
                                );
                                for (const candG of unpairedSecGapTheories) {
                                    if (fixedMgGap) break;
                                    const dupOnDay = daySharedClusters.find(sc => sc.subjId === candG.subject_id);
                                    if (!dupOnDay || !dupOnDay.slot) continue;
                                    const remCandDay = newEntries.filter(x => x.section_id === secGap.id && x.day_id === candG.day_id && x !== candG && !x.isLibrary && !x.isRemedial && !x.isSelfLearning);
                                    if (remCandDay.length === 1) continue;
                                    if (remCandDay.length >= 2) {
                                        const rOrds = remCandDay.map(x => getOrder(x.time_slot_id)).sort((a, b) => a - b);
                                        if (sortedNonBreak.some(s => s.slot_order > rOrds[0] && s.slot_order < rOrds[rOrds.length - 1] && !rOrds.includes(s.slot_order))) continue;
                                    }

                                    // Find a shared subject Y on another dayB (not already on `day`) to swap with `dupOnDay`
                                    for (const dayB of validDays) {
                                        if (dayB.id === day.id || fixedMgGap) continue;
                                        const daySubjSetA = new Set(groupRegs.map(e => e.subject_id));
                                        const dayBRegs = newEntries.filter(e => partnerIds.has(e.section_id) && e.day_id === dayB.id && !e.isLibrary && !e.isRemedial && !e.isSelfLearning);
                                        const dupSubjIds = new Set(dupOnDay.cl.map(x => x.subject_id));
                                        if (dayBRegs.some(e => dupSubjIds.has(e.subject_id))) continue;
                                        const bOrds = [...new Set(dayBRegs.filter(e => e.isShared && !e.lab_group_id && !e.isParallelElective && !isEntryPinnedByPreference(e)).map(e => getOrder(e.time_slot_id)))];
                                        for (const bo of bOrds) {
                                            const clB = dayBRegs.filter(e => e.isShared && !e.lab_group_id && getOrder(e.time_slot_id) === bo);
                                            if (clB.length !== groupSecs.length || clB.some(x => daySubjSetA.has(x.subject_id))) continue;
                                            const slotB = sortedNonBreak.find(s => s.slot_order === bo);
                                            if (!slotB) continue;

                                            const bakClA = dupOnDay.cl.map(x => ({ x, d: x.day_id, s: x.time_slot_id, r: x.room_id }));
                                            const bakClB = clB.map(x => ({ x, d: x.day_id, s: x.time_slot_id, r: x.room_id }));
                                            const bakG = { d: candG.day_id, s: candG.time_slot_id, r: candG.room_id };
                                            dupOnDay.cl.forEach(x => { x.day_id = -1; x.time_slot_id = -1; });
                                            clB.forEach(x => { x.day_id = -1; x.time_slot_id = -1; });
                                            candG.day_id = -1; candG.time_slot_id = -1;
                                            this.conflictEngine.updateContext(newEntries);

                                            const strComb = groupSecs.reduce((sum, s) => sum + (s.student_strength || 0), 0);
                                            const rA = dupOnDay.cl[0].is_online === 1 ? null : (listMoveCandidateRoomIds(repSec, 'theory', dupOnDay.subjId, dupOnDay.cl[0].teacher_id, strComb, bakClB[0].r, true)[0] || bakClB[0].r);
                                            const rB = clB[0].is_online === 1 ? null : (listMoveCandidateRoomIds(repSec, 'theory', clB[0].subject_id, clB[0].teacher_id, strComb, bakClA[0].r, true)[0] || bakClA[0].r);
                                            dupOnDay.cl.forEach(x => { x.day_id = dayB.id; x.time_slot_id = slotB.id; x.room_id = rA; });
                                            clB.forEach(x => { x.day_id = day.id; x.time_slot_id = dupOnDay.slot.id; x.room_id = rB; });
                                            this.conflictEngine.updateContext(newEntries);
                                            const sharedSwapOk = dupOnDay.cl.every(x => this.conflictEngine.validateAssignment(x, x).valid) && clB.every(x => this.conflictEngine.validateAssignment(x, x).valid);
                                            if (sharedSwapOk && tryMoveTheoryEntry(candG, secGap, day.id, gapSlot, true)) {
                                                fixedMgGap = true;
                                                fixedInternalGaps++;
                                                break;
                                            }
                                            bakClA.forEach(b => { b.x.day_id = b.d; b.x.time_slot_id = b.s; b.x.room_id = b.r; });
                                            bakClB.forEach(b => { b.x.day_id = b.d; b.x.time_slot_id = b.s; b.x.room_id = b.r; });
                                            candG.day_id = bakG.d; candG.time_slot_id = bakG.s; candG.room_id = bakG.r;
                                            this.conflictEngine.updateContext(newEntries);
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }

            // --- PASS 4: Last-Slot (P9 ~4:30 PM) Theory Escape ---
            // Avoid ending an offline class day with Theory at maxNonBreakSlotOrder (prefer finishing <= P7 / 15:00, or placing Lab at the end).
            for (const [, sec] of context.sections.entries()) {
                if (isOnlineSection(sec.id)) continue;
                                for (const day of validDays) {
                    const regs = newEntries.filter(e => e.section_id === sec.id && e.day_id === day.id && !e.isLibrary && !e.isRemedial && !e.isSelfLearning);
                    if (regs.length === 0) continue;
                    const p9Theory = regs.find(e =>
                        getOrder(e.time_slot_id) === maxNonBreakSlotOrder &&
                        !e.lab_group_id &&
                        e.is_online !== 1 &&
                        isMovableSingle(e) &&
                        !isCrossBuildingEntry(e)
                    );
                    if (!p9Theory) continue;

                    let escaped = false;
                    // 4a. Try earlier non-gap contiguous slot on the SAME day (<= P7 first, or P8)
                    const earlierTargets = sortedNonBreak
                        .filter(s => s.slot_order < maxNonBreakSlotOrder && !regs.some(e => e.time_slot_id === s.id))
                        .sort((a, b) => a.slot_order - b.slot_order);
                    for (const ts of earlierTargets) {
                        const simOrds = new Set([...regs.filter(e => e !== p9Theory).map(e => getOrder(e.time_slot_id)), ts.slot_order]);
                        const sMin = Math.min(...simOrds), sMax = Math.max(...simOrds);
                        if (sortedNonBreak.some(s => s.slot_order > sMin && s.slot_order < sMax && !simOrds.has(s.slot_order))) continue;
                        if (tryMoveTheoryEntry(p9Theory, sec, day.id, ts, true)) {
                            escaped = true;
                            fixedInternalGaps++;
                            break;
                        }
                    }

                    // 4b. If day has [P6-P7 Lab, P8 Th, P9 Th], swap [Lab, Ths] -> [pre-lunch/P6 Ths, P8-P9 Lab] so Lab finishes at P9 instead of Theory!
                    if (!escaped && firstBreakOrder > 0) {
                        const dayLabs = regs.filter(e => Boolean(e.lab_group_id) && isMovableSingle(e)).sort((a, b) => getOrder(a.time_slot_id) - getOrder(b.time_slot_id));
                        const dayPostTheories = regs.filter(e => !e.lab_group_id && getOrder(e.time_slot_id) > firstBreakOrder && isMovableSingle(e));
                        if (dayLabs.length === 2 && dayPostTheories.length >= 1 && dayPostTheories.length <= 2) {
                            const labStart = sortedNonBreak.find(s => s.slot_order === maxNonBreakSlotOrder - 1);
                            const labEnd = sortedNonBreak.find(s => s.slot_order === maxNonBreakSlotOrder);
                            const thSlots = sortedNonBreak.filter(s => s.slot_order >= firstBreakOrder && s.slot_order < maxNonBreakSlotOrder - 1);
                            if (labStart && labEnd && preferredLabStartsSet.has(labStart.slot_order) && thSlots.length >= dayPostTheories.length) {
                                const bakAll = regs.map(e => ({ e, d: e.day_id, s: e.time_slot_id, r: e.room_id }));
                                dayLabs[0].time_slot_id = -1; dayLabs[1].time_slot_id = -1;
                                dayPostTheories.forEach(t => { t.time_slot_id = -1; t.room_id = null; });
                                this.conflictEngine.updateContext(newEntries);
                                let okFlip = tryMoveLabPair(dayLabs[0], dayLabs[1], sec, day.id, labStart, labEnd);
                                if (okFlip) {
                                    for (let k = 0; k < dayPostTheories.length; k++) {
                                        if (!tryMoveTheoryEntry(dayPostTheories[k], sec, day.id, thSlots[k], true)) {
                                            okFlip = false;
                                            break;
                                        }
                                    }
                                }
                                if (okFlip) {
                                    escaped = true;
                                    fixedInternalGaps++;
                                } else {
                                    bakAll.forEach(b => { b.e.day_id = b.d; b.e.time_slot_id = b.s; b.e.room_id = b.r; });
                                    this.conflictEngine.updateContext(newEntries);
                                }
                            }
                        }
                    }

                    // 4c. Otherwise move p9Theory onto another active day ending <= P7 (0 new gaps, <= 5 slots/day)
                    if (!escaped && regs.length >= 3) {
                        for (const destDay of validDays) {
                            if (destDay.id === day.id || escaped) continue;
                            const dRegs = newEntries.filter(e => e.section_id === sec.id && e.day_id === destDay.id && !e.isLibrary && !e.isRemedial && !e.isSelfLearning);
                            if (dRegs.length < 2 || dRegs.length >= 6 || dRegs.some(e => e.subject_id === p9Theory.subject_id)) continue;
                            const dOrds = dRegs.map(e => getOrder(e.time_slot_id)).sort((a, b) => a - b);
                            const adjCands = [dOrds[0] - 1, dOrds[dOrds.length - 1] + 1].filter(o => o >= 1 && o <= maxNonBreakSlotOrder - 2);
                            for (const ord of adjCands) {
                                const ts = sortedNonBreak.find(s => s.slot_order === ord);
                                if (ts && tryMoveTheoryEntry(p9Theory, sec, destDay.id, ts, true)) {
                                    escaped = true;
                                    fixedInternalGaps++;
                                    break;
                                }
                            }
                        }
                    }
                }
            }

            // --- PASS 5: Minimum 2 Physical (Offline) Classes on Campus Guard ---
            // If a non-online section day has Online class(es) + ONLY 1 physical Offline class (e.g. P1 IKS Online + P2 PMDS),
            // pull a 2nd offline class from a heavy day (>= 4 offline) OR consolidate that lone offline class onto another active campus day.
            for (const [, sec] of context.sections.entries()) {
                if (isOnlineSection(sec.id)) continue;
                for (const day of validDays) {
                    const allRegs = newEntries.filter(e => e.section_id === sec.id && e.day_id === day.id && !e.isLibrary && !e.isRemedial && !e.isSelfLearning);
                    const offlineRegs = allRegs.filter(e => e.is_online !== 1);
                    if (offlineRegs.length !== 1) continue;
                    if (allRegs.every(e => e.is_online !== 1)) continue; // Pure offline 1-slot days handled earlier

                    const offEntry = offlineRegs[0];
                    let fixedCampusMin = false;

                    // 5a. Pull a movable unshared Theory from a heavy day (>= 4 offline slots) onto adjacent slot on this day
                    const existingSubjSet = new Set(allRegs.map(e => e.subject_id));
                    const curOrd = getOrder(offEntry.time_slot_id);
                    const adjTargets = sortedNonBreak
                        .filter(s => !allRegs.some(e => e.time_slot_id === s.id))
                        .filter(s => Math.abs(s.slot_order - curOrd) === 1 && !crossesLunchBreak(curOrd, s.slot_order))
                        .sort((a, b) => a.slot_order - b.slot_order);

                    if (adjTargets.length > 0) {
                        const heavyDays = validDays
                            .filter(d => d.id !== day.id)
                            .map(d => ({
                                d,
                                regs: newEntries.filter(e => e.section_id === sec.id && e.day_id === d.id && !e.isLibrary && !e.isRemedial && !e.isSelfLearning)
                            }))
                            .filter(x => x.regs.filter(e => e.is_online !== 1).length >= 4)
                            .sort((a, b) => b.regs.length - a.regs.length);

                        for (const heavy of heavyDays) {
                            if (fixedCampusMin) break;
                            const hOrds = heavy.regs.map(r => getOrder(r.time_slot_id));
                            const hMin = Math.min(...hOrds), hMax = Math.max(...hOrds);
                            const pullCands = heavy.regs
                                .filter(r => r.is_online !== 1 && isMovableSingle(r) && !isCrossBuildingEntry(r) && !existingSubjSet.has(r.subject_id))
                                .sort((a, b) => {
                                    const oa = getOrder(a.time_slot_id), ob = getOrder(b.time_slot_id);
                                    const ea = (oa === hMin || oa === hMax) ? 0 : 1;
                                    const eb = (ob === hMin || ob === hMax) ? 0 : 1;
                                    return ea - eb;
                                });
                            for (const cand of pullCands) {
                                if (fixedCampusMin) break;
                                for (const ts of adjTargets) {
                                    if (tryMoveTheoryEntry(cand, sec, day.id, ts, true)) {
                                        fixedCampusMin = true;
                                        fixedInternalGaps++;
                                        break;
                                    }
                                }
                            }
                        }
                    }

                    // 5b. Fallback: move the lone offline Theory onto another active campus day (<= 5 slots/day) so students don't come for 1 lecture
                    if (!fixedCampusMin && !offEntry.lab_group_id && isMovableSingle(offEntry) && !isCrossBuildingEntry(offEntry)) {
                        for (const destDay of validDays) {
                            if (destDay.id === day.id || fixedCampusMin) continue;
                            const dRegs = newEntries.filter(e => e.section_id === sec.id && e.day_id === destDay.id && !e.isLibrary && !e.isRemedial && !e.isSelfLearning);
                            const dOffCount = dRegs.filter(e => e.is_online !== 1).length;
                            if (dOffCount < 1 || dRegs.length >= 6 || dRegs.some(e => e.subject_id === offEntry.subject_id)) continue;
                            const dOrds = dRegs.map(e => getOrder(e.time_slot_id)).sort((a, b) => a - b);
                            const adjCands = [dOrds[0] - 1, dOrds[dOrds.length - 1] + 1].filter(o => o >= 1 && o <= maxNonBreakSlotOrder - 1);
                            for (const ord of adjCands) {
                                const ts = sortedNonBreak.find(s => s.slot_order === ord);
                                if (ts && !crossesLunchBreak(ord, dOrds[ord < dOrds[0] ? 0 : dOrds.length - 1]) && tryMoveTheoryEntry(offEntry, sec, destDay.id, ts, true)) {
                                    fixedCampusMin = true;
                                    fixedInternalGaps++;
                                    break;
                                }
                            }
                        }
                    }
                }
            }

            if (fixedGapLabs > 0 || fixedLateStarts > 0 || fixedInternalGaps > 0) {
                console.log(`[Gap & Late-Start Guard] Relocated ${fixedGapLabs} trailing Lab(s), rescued ${fixedLateStarts} post-lunch start(s), closed ${fixedInternalGaps} internal gap(s).`);
            }
        };

        // Consolidate same-day classrooms so classes reclaim their Home Room whenever free
        // and stay in one consistent alternate room instead of hopping A1 -> D11 -> A1 -> D11.
        const consolidateDayRooms = () => {
            const sortedNonBreak = [...validSlots].filter(s => s.slot_type !== 'break').sort((a, b) => a.slot_order - b.slot_order);
            const slotOrderById = new Map(sortedNonBreak.map(s => [s.id, s.slot_order]));
            let reclaimedHome = 0;
            let unifiedAlt = 0;

            const isRoomOccupiedElsewhere = (roomId, dayId, slotId, ignoredEntries) => {
                const ignoredSet = new Set(ignoredEntries);
                if (newEntries.some(e => !ignoredSet.has(e) && e.room_id === roomId && e.day_id === dayId && e.time_slot_id === slotId)) return true;
                if (context.timetable && context.timetable.some(e => e.room_id === roomId && e.day_id === dayId && e.time_slot_id === slotId)) return true;
                return false;
            };

            const parseRoomFloorRank = (room) => {
                if (!room) return 9;
                const raw = String(room.floor || '').trim().toLowerCase();
                if (raw) {
                    if (raw === 'bf' || raw.includes('basement')) return -1;
                    if (raw === 'gf' || raw.includes('ground') || raw === 'g' || raw === '0') return 0;
                    if (raw === 'ff' || raw.includes('first') || raw === '1' || raw === '1st') return 1;
                    if (raw === 'sf' || raw.includes('second') || raw === '2' || raw === '2nd') return 2;
                    if (raw === 'tf' || raw.includes('third') || raw === '3' || raw === '3rd') return 3;
                    if (raw === '4f' || raw.includes('fourth') || raw === '4' || raw === '4th') return 4;
                    if (raw === '5f' || raw.includes('fifth') || raw === '5' || raw === '5th' || raw === 'top') return 5;
                    if (raw === '6f' || raw.includes('sixth') || raw === '6' || raw === '6th') return 6;
                }
                const ch = String(room.room_number || '').trim().toUpperCase().charAt(0);
                if (ch === 'A') return 0;
                if (ch === 'B') return 1;
                if (ch === 'C') return 2;
                if (ch === 'D') return 3;
                if (ch === 'E') return 4;
                if (ch === 'H') return 5;
                return 1;
            };

            const getEligibleClassrooms = (reqBldgId, deptId, minCap, isFirstYearSec = false, homeRoomIdForFloor = null) => {
                const homeFloor = homeRoomIdForFloor && context.rooms.get(homeRoomIdForFloor)
                    ? parseRoomFloorRank(context.rooms.get(homeRoomIdForFloor))
                    : null;
                const homeCap = homeRoomIdForFloor ? (context.rooms.get(homeRoomIdForFloor)?.capacity || 0) : 0;
                const effCap = homeCap > 0 ? Math.min(homeCap * 0.75, minCap * 0.70) : minCap;
                const rooms = [];
                for (const [, room] of context.rooms.entries()) {
                    if (room.room_type === 'office' || room.room_type === 'lab' || Number(room.is_office) === 1) continue;
                    if (room.room_type !== 'theory' && room.room_type !== 'both') continue;
                    if (reqBldgId && Number(room.building_id) !== Number(reqBldgId)) continue;
                    if (!reqBldgId && room.capacity < effCap) continue;
                    const rDepts = Array.isArray(room.department_ids) && room.department_ids.length > 0
                        ? room.department_ids.map(Number)
                        : (room.department_id ? [Number(room.department_id)] : []);
                    if (deptId && rDepts.length > 0 && !rDepts.includes(Number(deptId))) continue;
                    const isSharedCross = rDepts.length === 0 || (deptId && rDepts.includes(Number(deptId)) && rDepts.length > 1);
                    if (isFirstYearSec && isSharedCross) continue;
                    const capRank = room.capacity >= minCap ? 0 : (room.capacity >= effCap ? 1 : 2);
                    const floorDiff = homeFloor !== null ? Math.abs(parseRoomFloorRank(room) - homeFloor) : 0;
                    const floorTier = homeFloor !== null ? (floorDiff === 0 ? 0 : (floorDiff === 1 ? 1 : 2)) : 0;
                    const ownRank = (deptId && rDepts.length === 1 && rDepts[0] === Number(deptId)) ? 0 : (!homeRoomIds.has(room.id) && isSharedCross ? 1 : 2);
                    rooms.push({ room, capRank, floorTier, floorDiff, isDeptOwn: ownRank });
                }
                rooms.sort((a, b) => a.capRank - b.capRank || a.floorTier - b.floorTier || a.isDeptOwn - b.isDeptOwn || a.floorDiff - b.floorDiff || a.room.capacity - b.room.capacity);
                return rooms.map(x => x.room);
            };

            for (const [, sec] of context.sections.entries()) {
                if (isOnlineSection(sec.id)) continue;
                const partnerIds = sec.merge_group_id
                    ? Array.from(context.sections.values()).filter(s => s.merge_group_id === sec.merge_group_id).map(s => s.id)
                    : [sec.id];

                for (const day of validDays) {
                    const dayTheories = newEntries.filter(
                        e => e.section_id === sec.id && e.day_id === day.id && !e.lab_group_id && !e.isLibrary && !e.isRemedial && !e.isSelfLearning && e.is_online !== 1 && !e.mergedSubjectGroupId
                    ).sort((a, b) => (slotOrderById.get(a.time_slot_id) || 0) - (slotOrderById.get(b.time_slot_id) || 0));
                    if (dayTheories.length === 0) continue;

                    // Helper to find partner entries for a shared class slot (works even when merged courses have distinct subject_ids)
                    const getGroupEntriesForSlot = (entry) => {
                        if (!entry.isShared || partnerIds.length <= 1) return [entry];
                        return newEntries.filter(
                            e => partnerIds.includes(e.section_id) && e.day_id === day.id && e.time_slot_id === entry.time_slot_id && e.teacher_id === entry.teacher_id && e.isShared
                        );
                    };

                    // Step 1: Reclaim Home Room wherever now free
                    if (sec.home_room_id) {
                        for (const entry of dayTheories) {
                            if (Number(entry.room_id) === Number(sec.home_room_id)) continue;
                            const grpEntries = getGroupEntriesForSlot(entry);
                            if (!isRoomOccupiedElsewhere(sec.home_room_id, day.id, entry.time_slot_id, grpEntries)) {
                                const backups = grpEntries.map(e => ({ e, r: e.room_id }));
                                grpEntries.forEach(e => { e.room_id = sec.home_room_id; });
                                this.conflictEngine.updateContext(newEntries);
                                if (grpEntries.every(e => this.conflictEngine.validateAssignment(e, e).valid)) {
                                    reclaimedHome++;
                                    continue;
                                }
                                backups.forEach(b => { b.e.room_id = b.r; });
                                this.conflictEngine.updateContext(newEntries);
                            }

                            // Step 1b: If sec.home_room_id (e.g. D11 for 6 BTech CSE B1) is occupied by a guest class (e.g. 6 CYB whose home room is H7)
                            // while sec sits in an alternate room (e.g. B1), swap rooms so the home owner always sits in its OWN allocated classroom!
                            if (!entry.room_id) continue;
                            const occupants = newEntries.filter(e =>
                                e.room_id === sec.home_room_id && e.day_id === day.id && e.time_slot_id === entry.time_slot_id &&
                                !grpEntries.includes(e) && !e.lab_group_id && !e.isLibrary && !e.isRemedial && !e.isSelfLearning
                            );
                            if (occupants.length === 0) continue;
                            const occSec = context.sections.get(occupants[0].section_id);
                            // Only swap if occupant is a guest (its home_room_id !== sec.home_room_id)
                            if (occSec && Number(occSec.home_room_id) === Number(sec.home_room_id)) continue;
                            if (occupants.some(o => Number(context.sections.get(o.section_id)?.home_room_id) === Number(sec.home_room_id))) continue;

                            const guestHomeRoomId = occSec?.home_room_id;
                            const tryGuestRooms = [];
                            if (guestHomeRoomId && !isRoomOccupiedElsewhere(guestHomeRoomId, day.id, entry.time_slot_id, occupants)) {
                                tryGuestRooms.push(guestHomeRoomId);
                            }
                            tryGuestRooms.push(entry.room_id);

                            const bakGrp = grpEntries.map(e => ({ e, r: e.room_id }));
                            const bakOcc = occupants.map(e => ({ e, r: e.room_id }));
                            let swappedOwner = false;
                            for (const gRoomId of tryGuestRooms) {
                                const gRoomObj = context.rooms.get(gRoomId);
                                const occStrength = occupants.reduce((sum, o) => sum + (context.sections.get(o.section_id)?.student_strength || 0), 0) || 30;
                                if (gRoomObj && gRoomObj.capacity < occStrength * 0.70) continue;
                                // First-Year protection on guest swap
                                const guestIsFY = occupants.some(o => isFirstYearSection(o.section_id));
                                if (guestIsFY && gRoomObj && gRoomId !== guestHomeRoomId) {
                                    const gDepts = Array.isArray(gRoomObj.department_ids) && gRoomObj.department_ids.length > 0
                                        ? gRoomObj.department_ids.map(Number)
                                        : (gRoomObj.department_id ? [Number(gRoomObj.department_id)] : []);
                                    if (gDepts.length !== 1 || gDepts[0] !== Number(occSec?.department_id)) continue;
                                }
                                grpEntries.forEach(e => { e.room_id = sec.home_room_id; });
                                occupants.forEach(o => { o.room_id = gRoomId; });
                                this.conflictEngine.updateContext(newEntries);
                                if (grpEntries.every(e => this.conflictEngine.validateAssignment(e, e).valid) &&
                                    occupants.every(o => this.conflictEngine.validateAssignment(o, o).valid)) {
                                    reclaimedHome++;
                                    swappedOwner = true;
                                    break;
                                }
                                bakGrp.forEach(b => { b.e.room_id = b.r; });
                                bakOcc.forEach(b => { b.e.room_id = b.r; });
                                this.conflictEngine.updateContext(newEntries);
                            }
                            if (!swappedOwner) {
                                bakGrp.forEach(b => { b.e.room_id = b.r; });
                                bakOcc.forEach(b => { b.e.room_id = b.r; });
                                this.conflictEngine.updateContext(newEntries);
                            }
                        }
                    }

                    // Step 2: Consolidate any >= 2 alternate-room Theory entries onto ONE consistent alternate classroom
                    const altTheories = dayTheories.filter(e => !sec.home_room_id || Number(e.room_id) !== Number(sec.home_room_id));
                    if (altTheories.length < 2) continue;
                    const distinctAltRooms = new Set(altTheories.map(e => e.room_id).filter(Boolean));
                    if (distinctAltRooms.size <= 1) continue; // Already in a single alternate room!

                    const minCap = altTheories[0].isShared
                        ? partnerIds.reduce((s, pid) => s + (context.sections.get(pid)?.student_strength || 0), 0)
                        : (sec.student_strength || 30);
                    const hasFirstYearPartner = partnerIds.some(pid => isFirstYearSection(pid));
                    const eligibleRooms = getEligibleClassrooms(sec.building_id, sec.department_id, minCap, hasFirstYearPartner, sec.home_room_id);

                    // Rank rooms that can host the highest number of these alternate-room periods cleanly
                    let bestRoomId = null;
                    let bestMatchCount = 1;
                    let bestContiguous = 0;

                    for (const candRoom of eligibleRooms) {
                        let matchCount = 0;
                        let maxRun = 0;
                        let curRun = 0;
                        let prevOrd = -99;
                        for (const entry of altTheories) {
                            const grpEntries = getGroupEntriesForSlot(entry);
                            const freeHere = !isRoomOccupiedElsewhere(candRoom.id, day.id, entry.time_slot_id, grpEntries);
                            const ord = slotOrderById.get(entry.time_slot_id) || -1;
                            if (freeHere) {
                                matchCount++;
                                curRun = (ord === prevOrd + 1) ? curRun + 1 : 1;
                                if (curRun > maxRun) maxRun = curRun;
                            } else {
                                curRun = 0;
                            }
                            prevOrd = ord;
                        }
                        const alreadyUsedBonus = distinctAltRooms.has(candRoom.id) ? 0.5 : 0;
                        if (matchCount + alreadyUsedBonus > bestMatchCount + (distinctAltRooms.has(bestRoomId) ? 0.5 : 0) ||
                            (matchCount === bestMatchCount && maxRun > bestContiguous)) {
                            bestMatchCount = matchCount;
                            bestContiguous = maxRun;
                            bestRoomId = candRoom.id;
                        }
                    }

                    if (bestRoomId && bestMatchCount >= 2) {
                        for (const entry of altTheories) {
                            if (Number(entry.room_id) === Number(bestRoomId)) continue;
                            const grpEntries = getGroupEntriesForSlot(entry);
                            if (isRoomOccupiedElsewhere(bestRoomId, day.id, entry.time_slot_id, grpEntries)) continue;
                            const backups = grpEntries.map(e => ({ e, r: e.room_id }));
                            grpEntries.forEach(e => { e.room_id = bestRoomId; });
                            this.conflictEngine.updateContext(newEntries);
                            if (grpEntries.every(e => this.conflictEngine.validateAssignment(e, e).valid)) {
                                unifiedAlt++;
                            } else {
                                backups.forEach(b => { b.e.room_id = b.r; });
                                this.conflictEngine.updateContext(newEntries);
                            }
                        }
                    }
                }
            }

            if (reclaimedHome > 0 || unifiedAlt > 0) {
                console.log(`[Room Consolidation] Reclaimed ${reclaimedHome} home-room slot(s) and unified ${unifiedAlt} alternate-room slot(s) to eliminate zig-zag hopping.`);
            }
        };

        // Ensure no 2-slot day finishes at or before 11:30 AM (e.g. P1-P2 = 09:30-11:10 without Library).
        // If Library did not extend the day past 11:30, shift the 2 slots later to P2-P3 (10:20-12:00)
        // or P3-P4 (11:10-12:50) so students are not dismissed before 11:30 AM.
        const adjustTwoSlotEarlyFinishDays = () => {
            const sortedNonBreak = [...validSlots].filter(s => s.slot_type !== 'break').sort((a, b) => a.slot_order - b.slot_order);
            if (sortedNonBreak.length < 3) return;
            const slotById = new Map(sortedNonBreak.map(s => [s.id, s]));
            const getOrder = (slotId) => slotById.get(slotId)?.slot_order || -1;

            const preLunchTwoSlotWindows = [];
            for (let i = 0; i < sortedNonBreak.length - 1; i++) {
                const s1 = sortedNonBreak[i];
                const s2 = sortedNonBreak[i + 1];
                if (s1.slot_order < 2) continue;
                if (s2.slot_order - s1.slot_order !== 1) continue;
                if (crossesLunchBreak(s1.slot_order, s2.slot_order)) continue;
                if (firstBreakOrder > 0 && s2.slot_order > firstBreakOrder) continue;
                const endHHMM = String(s2.end_time || '').slice(0, 5);
                if (endHHMM && endHHMM <= '11:30') continue;
                preLunchTwoSlotWindows.push([s1, s2]);
            }
            if (preLunchTwoSlotWindows.length === 0) return;

            const origRoomMap = new WeakMap();
            const tryMoveSingleEntryToSlot = (e, sec, dayId, targetSlot, preferredSameBuildingRoomId = null) => {
                const oSlot = e.time_slot_id;
                const prevRoom = e.room_id;
                const origRoom = origRoomMap.has(e) ? origRoomMap.get(e) : prevRoom;
                e.time_slot_id = targetSlot.id;
                const tryRooms = [];
                if (e.is_online === 1 || e.isLibrary || e.isSelfLearning) {
                    if (origRoom) tryRooms.push(origRoom);
                    tryRooms.push(null);
                } else {
                    if (origRoom) tryRooms.push(origRoom);
                    if (preferredSameBuildingRoomId && preferredSameBuildingRoomId !== origRoom) tryRooms.push(preferredSameBuildingRoomId);
                    const altSameBldg = findRoom(
                        { section_id: sec.id, subject_id: e.subject_id, teacher_id: e.teacher_id },
                        'theory', dayId, targetSlot.id, sec.student_strength || 30, false, null, 1
                    ) || findRoom(
                        { section_id: sec.id, subject_id: e.subject_id, teacher_id: e.teacher_id },
                        'theory', dayId, targetSlot.id, sec.student_strength || 30, false, null, 0
                    );
                    const origBldg = origRoom ? context.rooms.get(origRoom)?.building_id : sec.building_id;
                    if (altSameBldg && (!origBldg || Number(context.rooms.get(altSameBldg)?.building_id) === Number(origBldg))) {
                        if (!tryRooms.includes(altSameBldg)) tryRooms.push(altSameBldg);
                    }
                    listMoveCandidateRoomIds(sec, 'theory', e.subject_id, e.teacher_id, sec.student_strength || 30, origRoom, true)
                        .forEach(rid => { if (!tryRooms.includes(rid)) tryRooms.push(rid); });
                }
                for (const rId of tryRooms) {
                    e.room_id = rId;
                    this.conflictEngine.updateContext(newEntries);
                    if (this.conflictEngine.validateAssignment(e, e).valid) {
                        return true;
                    }
                }
                e.time_slot_id = oSlot;
                e.room_id = prevRoom;
                this.conflictEngine.updateContext(newEntries);
                return false;
            };

            let adjustedCount = 0;

            // 1. Merged groups whose partner sections have only 2 distinct periods on that day finishing <= 11:30
            const sectionsByMergeGroup = new Map();
            for (const [, sec] of context.sections.entries()) {
                if (!sec.merge_group_id) continue;
                if (!sectionsByMergeGroup.has(sec.merge_group_id)) sectionsByMergeGroup.set(sec.merge_group_id, []);
                sectionsByMergeGroup.get(sec.merge_group_id).push(sec);
            }

            for (const [, groupSecs] of sectionsByMergeGroup.entries()) {
                if (groupSecs.length < 2) continue;
                const repSec = groupSecs[0];
                const partnerIds = new Set(groupSecs.map(s => s.id));
                const combinedStrength = groupSecs.reduce((acc, s) => acc + (s.student_strength || 0), 0) || 60;

                for (const day of validDays) {
                    const dayEntries = newEntries.filter(e => partnerIds.has(e.section_id) && e.day_id === day.id);
                    if (dayEntries.length === 0) continue;
                    const distinctOrders = [...new Set(dayEntries.map(e => getOrder(e.time_slot_id)).filter(o => o > 0))].sort((a, b) => a - b);
                    if (distinctOrders.length !== 2) continue;
                    const lastSlot = sortedNonBreak.find(s => s.slot_order === distinctOrders[1]);
                    if (!lastSlot || String(lastSlot.end_time || '').slice(0, 5) > '11:30') continue;
                    if (dayEntries.some(e => !e.isLibrary && !e.isRemedial && !e.isSelfLearning && (isEntryPinnedByPreference(e) || e.isParallelElective || e.mergedSubjectGroupId))) continue;

                    const isTwoSlotLabDay = dayEntries.every(e => Boolean(e.lab_group_id)) && dayEntries.length >= 2;
                    const g1 = dayEntries.filter(e => getOrder(e.time_slot_id) === distinctOrders[0]);
                    const g2 = dayEntries.filter(e => getOrder(e.time_slot_id) === distinctOrders[1]);
                    const backups = dayEntries.map(e => {
                        origRoomMap.set(e, e.room_id);
                        return { entry: e, slot: e.time_slot_id, room: e.room_id };
                    });

                    const pairPermutations = isTwoSlotLabDay ? [[g1, g2]] : [[g1, g2], [g2, g1]];
                    let moved = false;

                    for (const [s1, s2] of preLunchTwoSlotWindows) {
                        if (moved) break;
                        if (isTwoSlotLabDay && !validLabStartOrders.includes(s1.slot_order)) continue;

                        for (const [firstGroup, secondGroup] of pairPermutations) {
                            dayEntries.forEach(e => { e.time_slot_id = -1; e.room_id = null; });
                            this.conflictEngine.updateContext(newEntries);

                            const assignClusterAt = (entriesAtSlot, targetSlot, pairedLabRoomId = null, nextLabSlot = null) => {
                                const sharedEs = entriesAtSlot.filter(e => e.isShared);
                                const unsharedEs = entriesAtSlot.filter(e => !e.isShared);
                                let chosenSharedRoom = pairedLabRoomId;
                                if (sharedEs.length > 0) {
                                    const origR = origRoomMap.get(sharedEs[0]);
                                    const trySharedRooms = [];
                                    if (sharedEs.every(e => e.is_online === 1 || e.isLibrary)) {
                                        if (origR) trySharedRooms.push(origR);
                                        trySharedRooms.push(null);
                                    } else if (pairedLabRoomId && isTwoSlotLabDay) {
                                        trySharedRooms.push(pairedLabRoomId);
                                    } else {
                                        if (origR) trySharedRooms.push(origR);
                                        const rType = isTwoSlotLabDay ? 'lab' : 'theory';
                                        const altR = findRoom({ section_id: repSec.id, subject_id: sharedEs[0].subject_id, teacher_id: sharedEs[0].teacher_id }, rType, day.id, targetSlot.id, combinedStrength, false, nextLabSlot ? nextLabSlot.id : null, 1);
                                        if (altR && !trySharedRooms.includes(altR)) trySharedRooms.push(altR);
                                        listMoveCandidateRoomIds(repSec, rType, sharedEs[0].subject_id, sharedEs[0].teacher_id, combinedStrength, origR, true)
                                            .forEach(rid => { if (!trySharedRooms.includes(rid)) trySharedRooms.push(rid); });
                                    }
                                    let sOk = false;
                                    for (const rId of trySharedRooms) {
                                        sharedEs.forEach(e => { e.time_slot_id = targetSlot.id; e.room_id = rId; });
                                        this.conflictEngine.updateContext(newEntries);
                                        if (sharedEs.every(e => this.conflictEngine.validateAssignment(e, e).valid)) {
                                            chosenSharedRoom = rId;
                                            sOk = true;
                                            break;
                                        }
                                    }
                                    if (!sOk) return false;
                                }
                                for (const ue of unsharedEs) {
                                    const uSec = context.sections.get(ue.section_id) || repSec;
                                    if (!tryMoveSingleEntryToSlot(ue, uSec, day.id, targetSlot)) return false;
                                }
                                return { ok: true, chosenSharedRoom };
                            };

                            const res1 = assignClusterAt(firstGroup, s1, null, isTwoSlotLabDay ? s2 : null);
                            const res2 = res1 && assignClusterAt(secondGroup, s2, isTwoSlotLabDay ? res1.chosenSharedRoom : null, null);
                            if (res1 && res2) {
                                moved = true;
                                adjustedCount += groupSecs.length;
                                break;
                            }
                            backups.forEach(b => { b.entry.time_slot_id = b.slot; b.entry.room_id = b.room; });
                            this.conflictEngine.updateContext(newEntries);
                        }
                    }
                }
            }

            // 2. Unmerged sections (or merged section with unshared P1 slot + shared P2 slot)
            //    whose active day has only 2 distinct period slots finishing <= 11:30
            for (const [, sec] of context.sections.entries()) {
                for (const day of validDays) {
                    const dayEntries = newEntries.filter(e => e.section_id === sec.id && e.day_id === day.id);
                    if (dayEntries.length === 0) continue;
                    const distinctOrders = [...new Set(dayEntries.map(e => getOrder(e.time_slot_id)).filter(o => o > 0))].sort((a, b) => a - b);
                    if (distinctOrders.length !== 2) continue;
                    const lastSlot = sortedNonBreak.find(s => s.slot_order === distinctOrders[1]);
                    if (!lastSlot || String(lastSlot.end_time || '').slice(0, 5) > '11:30') continue;
                    const g1 = dayEntries.filter(e => getOrder(e.time_slot_id) === distinctOrders[0]);
                    const g2 = dayEntries.filter(e => getOrder(e.time_slot_id) === distinctOrders[1]);
                    const p1Pinned = g1.some(e => !e.isLibrary && !e.isRemedial && !e.isSelfLearning && (isEntryPinnedByPreference(e) || e.isParallelElective || e.mergedSubjectGroupId));
                    const p2Pinned = g2.some(e => !e.isLibrary && !e.isRemedial && !e.isSelfLearning && (isEntryPinnedByPreference(e) || e.isParallelElective || e.mergedSubjectGroupId));

                    // If P1 itself is pinned (e.g. teacher explicitly asked for 09:30), honor P1;
                    // if ONLY P2 is pinned (e.g. teacher asked for 10:20), move ONLY unpinned P1 -> P3 ([P2, P3] ending 12:00)!
                    if (p1Pinned) continue;
                    if (p2Pinned) {
                        const p3Slot = sortedNonBreak.find(s => s.slot_order === distinctOrders[1] + 1);
                        if (
                            g1.length === 1 &&
                            !g1[0].lab_group_id &&
                            !g2.some(e => Boolean(e.lab_group_id)) &&
                            p3Slot &&
                            !crossesLunchBreak(distinctOrders[1], p3Slot.slot_order) &&
                            String(p3Slot.end_time || '').slice(0, 5) > '11:30'
                        ) {
                            origRoomMap.set(g1[0], g1[0].room_id);
                            if (tryMoveSingleEntryToSlot(g1[0], sec, day.id, p3Slot)) {
                                adjustedCount++;
                            }
                        }
                        continue;
                    }

                    if (sec.merge_group_id) {
                        const slot1Entries = g1;
                        const slot2Entries = g2;
                        const p3Slot = sortedNonBreak.find(s => s.slot_order === distinctOrders[1] + 1);
                        if (
                            slot1Entries.length === 1 &&
                            !slot1Entries[0].isShared &&
                            !slot1Entries[0].mergedSubjectGroupId &&
                            !slot1Entries[0].lab_group_id &&
                            !slot2Entries.some(e => e.lab_group_id) &&
                            p3Slot &&
                            !crossesLunchBreak(distinctOrders[1], p3Slot.slot_order) &&
                            String(p3Slot.end_time || '').slice(0, 5) > '11:30'
                        ) {
                            origRoomMap.set(slot1Entries[0], slot1Entries[0].room_id);
                            if (tryMoveSingleEntryToSlot(slot1Entries[0], sec, day.id, p3Slot)) {
                                adjustedCount++;
                            }
                        }
                        continue;
                    }

                    const isTwoSlotLabDay = dayEntries.every(e => Boolean(e.lab_group_id)) && dayEntries.length >= 2;
                    const backups = dayEntries.map(e => {
                        origRoomMap.set(e, e.room_id);
                        return { entry: e, slot: e.time_slot_id, room: e.room_id };
                    });

                    const pairPermutations = isTwoSlotLabDay ? [[g1, g2]] : [[g1, g2], [g2, g1]];
                    let moved = false;

                    for (const [s1, s2] of preLunchTwoSlotWindows) {
                        if (moved) break;
                        if (isTwoSlotLabDay && !validLabStartOrders.includes(s1.slot_order)) continue;

                        if (isTwoSlotLabDay) {
                            const [l0] = g1;
                            const [l1] = g2;
                            const oR0 = origRoomMap.get(l0);
                            l0.time_slot_id = s1.id;
                            l1.time_slot_id = s2.id;
                            l0.room_id = oR0;
                            l1.room_id = oR0;
                            this.conflictEngine.updateContext(newEntries);
                            let labOk = this.conflictEngine.validateAssignment(l0, l0).valid &&
                                this.conflictEngine.validateAssignment(l1, l1).valid;
                            if (!labOk && l0.is_online !== 1) {
                                const tryLabIds = [];
                                const altLab = findRoom({ section_id: sec.id, subject_id: l0.subject_id, teacher_id: l0.teacher_id }, 'lab', day.id, s1.id, sec.student_strength || 30, false, s2.id, 1);
                                const origB = oR0 ? context.rooms.get(oR0)?.building_id : sec.building_id;
                                if (altLab && (!origB || Number(context.rooms.get(altLab)?.building_id) === Number(origB))) {
                                    tryLabIds.push(altLab);
                                }
                                listMoveCandidateRoomIds(sec, 'lab', l0.subject_id, l0.teacher_id, sec.student_strength || 30, oR0, true)
                                    .forEach(rid => { if (!tryLabIds.includes(rid)) tryLabIds.push(rid); });
                                for (const labRid of tryLabIds) {
                                    l0.room_id = labRid;
                                    l1.room_id = labRid;
                                    this.conflictEngine.updateContext(newEntries);
                                    labOk = this.conflictEngine.validateAssignment(l0, l0).valid &&
                                        this.conflictEngine.validateAssignment(l1, l1).valid;
                                    if (labOk) break;
                                }
                            }
                            if (labOk) {
                                moved = true;
                                adjustedCount++;
                                break;
                            }
                            backups.forEach(b => { b.entry.time_slot_id = b.slot; b.entry.room_id = b.room; });
                            this.conflictEngine.updateContext(newEntries);
                        } else {
                            for (const [firstGroup, secondGroup] of pairPermutations) {
                                dayEntries.forEach(e => { e.time_slot_id = -1; e.room_id = null; });
                                this.conflictEngine.updateContext(newEntries);
                                const stickyOk1 = firstGroup.every(e => tryMoveSingleEntryToSlot(e, sec, day.id, s1));
                                const stickyOk2 = stickyOk1 && secondGroup.every(e => tryMoveSingleEntryToSlot(e, sec, day.id, s2));
                                if (stickyOk2) {
                                    moved = true;
                                    adjustedCount++;
                                    break;
                                }
                                backups.forEach(b => { b.entry.time_slot_id = b.slot; b.entry.room_id = b.room; });
                                this.conflictEngine.updateContext(newEntries);
                            }
                        }
                    }
                }
            }

            if (adjustedCount > 0) {
                console.log(`[Post-11:30 Guard] Shifted ${adjustedCount} 2-slot early-finish class day(s) from P1-P2 to P2-P3 / P3-P4 (dismissal after 11:30).`);
            }
        };

        // Helper right before shifting P1-P2 -> P2-P3:
        // If a [P1, P2] (09:30-11:10) day has NO Library yet, try pulling 1 Theory from a heavy (>=4 theory) day onto P3 (11:10-12:00)
        // so the class keeps starting at 09:30 (P1) instead of shifting to 10:20 (P2)!
        const fillEarly2SlotDaysAtP3BeforeShift = () => {
            const sortedNonBreak = [...validSlots].filter(s => s.slot_type !== 'break').sort((a, b) => a.slot_order - b.slot_order);
            const p3Slot = sortedNonBreak.find(s => s.slot_order === 3);
            if (!p3Slot) return;
            const slotById = new Map(sortedNonBreak.map(s => [s.id, s]));
            const getOrder = (slotId) => slotById.get(slotId)?.slot_order || -1;

            for (const [, sec] of context.sections.entries()) {
                if (sec.merge_group_id || isOnlineSection(sec.id)) continue;
                for (const day of validDays) {
                    const dayEntries = newEntries.filter(e => e.section_id === sec.id && e.day_id === day.id);
                    if (dayEntries.length !== 2) continue;
                    const ords = [...new Set(dayEntries.map(e => getOrder(e.time_slot_id)))].sort((a, b) => a - b);
                    if (ords.length !== 2 || ords[0] !== 1 || ords[1] !== 2) continue;
                    const lastSlot = sortedNonBreak.find(s => s.slot_order === 2);
                    if (!lastSlot || String(lastSlot.end_time || '').slice(0, 5) > '11:30') continue;

                    const existingSubjSet = new Set(dayEntries.map(e => e.subject_id));
                    const heavyDays = validDays
                        .filter(d => d.id !== day.id)
                        .map(d => ({
                            d,
                            allDay: newEntries.filter(e => e.section_id === sec.id && e.day_id === d.id && !e.isRemedial && !e.isSelfLearning),
                            regs: newEntries.filter(e => e.section_id === sec.id && e.day_id === d.id && !e.isLibrary && !e.isRemedial && !e.isSelfLearning)
                        }))
                        .filter(x => x.regs.filter(e => !e.lab_group_id && e.is_online !== 1).length >= 4)
                        .sort((a, b) => b.regs.length - a.regs.length);

                    let filledP3 = false;
                    for (const heavy of heavyDays) {
                        if (filledP3) break;
                        const hOrds = heavy.regs.map(r => getOrder(r.time_slot_id));
                        const hMin = Math.min(...hOrds), hMax = Math.max(...hOrds);
                        const pullCands = heavy.regs
                            .filter(r => !r.lab_group_id && r.is_online !== 1 && !r.isShared && !r.mergedSubjectGroupId && !r.isParallelElective && !isEntryPinnedByPreference(r) && !isCrossBuildingEntry(r) && !existingSubjSet.has(r.subject_id))
                            .sort((a, b) => {
                                const oa = getOrder(a.time_slot_id), ob = getOrder(b.time_slot_id);
                                return ((oa === hMin || oa === hMax) ? 0 : 1) - ((ob === hMin || ob === hMax) ? 0 : 1);
                            });
                        for (const cand of pullCands) {
                            if (filledP3) break;
                            // Check ALL remaining entries on `heavy` (including Library!) so removing `cand` never leaves a gap before a trailing Library slot
                            const remHAll = heavy.allDay.filter(r => r !== cand);
                            const remOrds = remHAll.map(r => getOrder(r.time_slot_id)).filter(o => o > 0).sort((a, b) => a - b);
                            if (remOrds.length >= 2 && sortedNonBreak.some(s => s.slot_order > remOrds[0] && s.slot_order < remOrds[remOrds.length - 1] && !remOrds.includes(s.slot_order))) {
                                continue;
                            }
                            const oD = cand.day_id, oS = cand.time_slot_id, oR = cand.room_id;
                            const candRooms = listMoveCandidateRoomIds(sec, 'theory', cand.subject_id, cand.teacher_id, sec.student_strength || 30, oR, true);
                            for (const rid of candRooms) {
                                cand.day_id = day.id; cand.time_slot_id = p3Slot.id; cand.room_id = rid;
                                this.conflictEngine.updateContext(newEntries);
                                if (this.conflictEngine.validateAssignment(cand, cand).valid) {
                                    filledP3 = true;
                                    break;
                                }
                            }
                            if (!filledP3) {
                                cand.day_id = oD; cand.time_slot_id = oS; cand.room_id = oR;
                                this.conflictEngine.updateContext(newEntries);
                            }
                        }
                    }
                }
            }
        };

        // Eliminate any remaining 1-slot isolated unshared theory day left behind after later compaction/lunch guards
        const rescueIsolatedSingleUnsharedDays = () => {
            const sortedNonBreak = [...validSlots].filter(s => s.slot_type !== 'break').sort((a, b) => a.slot_order - b.slot_order);
            const slotById = new Map(sortedNonBreak.map(s => [s.id, s]));
            const getOrder = (slotId) => slotById.get(slotId)?.slot_order || -1;

            for (const [, sec] of context.sections.entries()) {
                if (isOnlineSection(sec.id)) continue;
                for (const day of validDays) {
                    const regs = newEntries.filter(e => e.section_id === sec.id && e.day_id === day.id && !e.isLibrary && !e.isRemedial && !e.isSelfLearning);
                    if (regs.length !== 1) continue;
                    const single = regs[0];
                    if (single.lab_group_id || single.isShared || single.mergedSubjectGroupId || single.isParallelElective || isEntryPinnedByPreference(single)) continue;

                    const oD = single.day_id, oS = single.time_slot_id, oR = single.room_id;
                    const cands = [];
                    for (const tDay of validDays) {
                        if (tDay.id === oD) continue;
                        if (newEntries.some(e => e.section_id === sec.id && e.day_id === tDay.id && e.subject_id === single.subject_id)) continue;
                        const tRegs = newEntries.filter(e => e.section_id === sec.id && e.day_id === tDay.id && !e.isLibrary && !e.isRemedial && !e.isSelfLearning);
                        if (tRegs.length < 2 || tRegs.length >= 6) continue;
                        const tOrds = tRegs.map(e => getOrder(e.time_slot_id)).filter(o => o > 0);
                        for (const ts of sortedNonBreak) {
                            if (single.is_online === 1 && !isOnlineSlot(ts)) continue;
                            if (newEntries.some(e => e.section_id === sec.id && e.day_id === tDay.id && e.time_slot_id === ts.id)) continue;
                            if (!tOrds.some(o => Math.abs(o - ts.slot_order) === 1)) continue;
                            const morningBonus = (firstBreakOrder > 0 && ts.slot_order < firstBreakOrder) ? 0 : 1;
                            cands.push({ tDay, ts, score: morningBonus * 50 + ts.slot_order + tRegs.length });
                        }
                    }
                    cands.sort((a, b) => a.score - b.score);
                    let rescued = false;
                    for (const { tDay, ts } of cands) {
                        single.day_id = tDay.id; single.time_slot_id = ts.id;
                        const rooms = single.is_online === 1 ? [null] : listMoveCandidateRoomIds(sec, 'theory', single.subject_id, single.teacher_id, sec.student_strength || 30, oR, true);
                        for (const rid of rooms) {
                            single.room_id = rid;
                            this.conflictEngine.updateContext(newEntries);
                            if (this.conflictEngine.validateAssignment(single, single).valid) {
                                rescued = true;
                                break;
                            }
                        }
                        if (rescued) break;
                        single.day_id = oD; single.time_slot_id = oS; single.room_id = oR;
                        this.conflictEngine.updateContext(newEntries);
                    }
                }
            }
        };

        // Execute post-processing in exact priority order:
        // 1. Minimize gaps & eliminate 1-slot days BEFORE placing end-of-day Library slots
        compressGapsAndOptimize();
        eliminateSparseSingleSlotDays();
        ensureMinDailyTheoryAndLabTargets();
        fillInternalGapsFromOtherDays();
        compressGapsAndOptimize();
        perfectDayCompaction();
        eliminateSparseSingleSlotDays();
        fixTwoSlotLunchSplits();
        perfectDayCompaction();
        pairMergedGroupSplitsAndCompactPostLunch2Slots();
        enforceCrossBuildingBoundaries();
        shiftLateStartsToMorning();
        eliminateStandaloneLabDays();
        closePostShiftLabGaps();
        // 1a. Eliminate trailing P8-P9 Lab gaps, post-lunch-only late starts (>= 2PM), and internal gaps
        eliminateInternalGapsAndLateStarts();
        fixTwoSlotLunchSplits();
        // 1b. Reclaim home rooms & eliminate zig-zag alternate-room hopping
        consolidateDayRooms();
        // 1c. Rescue any isolated 1-slot unshared day left after compaction guards
        rescueIsolatedSingleUnsharedDays();
        // 2. Place Library slots cleanly at First or Last adjacent boundary (never in internal gaps)
        assignLibrary();
        // 2b. Pull a 3rd class onto P3 for remaining [P1, P2] days where heavy days can spare 1, keeping 09:30 start!
        fillEarly2SlotDaysAtP3BeforeShift();
        // 3. Ensure any 2-slot day still ending at/before 11:30 (without Library/P3) shifts to P2-P3 (10:20-12:00) or P3-P4 (11:10-12:50)
        adjustTwoSlotEarlyFinishDays();
        // 4. Final fallback: fill any unavoidable internal gaps with Self Learning only (never auto-place Remedial Class)
        assignRemedialAndSelfLearning();

        return newEntries;
    }
}