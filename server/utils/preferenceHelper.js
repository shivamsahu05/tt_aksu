/**
 * Shared Teacher Preference Matcher (supports General + Subject/Section-scoped preferences)
 *
 * When `pref.subject_id` is null, the preference applies to all subjects taught by the teacher ('general').
 * When `pref.subject_id` is set (and optionally `pref.section_id`), it matches that specific subject/section ('exact')
 * and yields 'other' when evaluated for a different subject or section.
 */

export const doesPrefTargetMatch = (pref, subjectId, sectionId = null) => {
    if (!pref) return null;
    if (!pref.subject_id) return 'general';
    if (subjectId && Number(pref.subject_id) === Number(subjectId)) {
        if (!pref.section_id || !sectionId || Number(pref.section_id) === Number(sectionId)) {
            return 'exact';
        }
    }
    return 'other';
};

export const evaluateTeacherSlotPref = (prefs, dayId, slotId, subjectId, sectionId = null, targetKind = 'theory') => {
    const list = Array.isArray(prefs) ? prefs : [];
    const pref = list.find(p => Number(p.day_id) === Number(dayId) && Number(p.time_slot_id) === Number(slotId));
    if (!pref) {
        return {
            pref: null,
            matchScope: null,
            isUnavailable: false,
            isPreferredExact: false,
            isPreferredGeneral: false,
            isPreferredLab1Slot: false,
            isPreferredTheoryBlock: false,
            isReservedForOther: false,
            isWrongType: false
        };
    }

    const matchScope = doesPrefTargetMatch(pref, subjectId, sectionId);
    const pType = pref.preference_type;
    const isUnavailable = pType === 'unavailable' && matchScope !== 'other';
    const isReservedForOther = matchScope === 'other' && pType !== 'unavailable';

    const matchesKind = targetKind === 'lab'
        ? (pType === 'preferred' || pType === 'preferred_lab' || pType === 'preferred_lab_1slot')
        : (pType === 'preferred' || pType === 'preferred_theory' || pType === 'preferred_theory_block');

    const isPreferredExact = matchScope === 'exact' && matchesKind;
    const isPreferredGeneral = matchScope === 'general' && matchesKind;
    const isPreferredLab1Slot = pType === 'preferred_lab_1slot' && matchScope !== 'other';
    const isPreferredTheoryBlock = pType === 'preferred_theory_block' && matchScope !== 'other';
    const isWrongType = matchScope !== 'other' && pType !== 'unavailable' && pType !== 'avoid' && !matchesKind;

    return {
        pref,
        matchScope,
        isUnavailable,
        isPreferredExact,
        isPreferredGeneral,
        isPreferredLab1Slot,
        isPreferredTheoryBlock,
        isReservedForOther,
        isWrongType
    };
};

/**
 * Determines if a teacher has explicitly configured a Same-Day Combined Theory Block
 * on `dayId` for `(subjectId, sectionId)`:
 *  1) Any 2+ slots marked `'preferred_theory_block'` (exact or general) on `dayId`, OR
 *  2) Any 2+ consecutive non-break slots explicitly scoped to that `(subjectId, sectionId)`
 *     marked `'preferred_theory'` on `dayId` (e.g., 2 or 3 credits bunched together on one day).
 * Note: General (`subject_id = null`) `'preferred_theory'` slots do NOT trigger same-day bunching.
 */
export const getSameDayTheoryBlockInfo = (prefs, dayId, subjectId, sectionId = null, timeSlots = []) => {
    const list = Array.isArray(prefs) ? prefs : [];
    const dayPrefs = list.filter(p => Number(p.day_id) === Number(dayId));
    if (dayPrefs.length < 2) {
        return { isBlockActive: false, count: 0, slotIds: new Set() };
    }

    const explicitBlockPrefs = dayPrefs.filter(p => {
        if (p.preference_type !== 'preferred_theory_block') return false;
        const scope = doesPrefTargetMatch(p, subjectId, sectionId);
        return scope === 'exact' || scope === 'general';
    });
    if (explicitBlockPrefs.length >= 2) {
        return {
            isBlockActive: true,
            count: explicitBlockPrefs.length,
            slotIds: new Set(explicitBlockPrefs.map(p => Number(p.time_slot_id)))
        };
    }

    const exactTheoryPrefs = dayPrefs.filter(p =>
        p.preference_type === 'preferred_theory' &&
        doesPrefTargetMatch(p, subjectId, sectionId) === 'exact'
    );
    if (exactTheoryPrefs.length >= 2) {
        if (!Array.isArray(timeSlots) || timeSlots.length === 0) {
            return {
                isBlockActive: true,
                count: exactTheoryPrefs.length,
                slotIds: new Set(exactTheoryPrefs.map(p => Number(p.time_slot_id)))
            };
        }
        const orderById = new Map(
            timeSlots.filter(s => s.slot_type !== 'break').map(s => [Number(s.id), Number(s.slot_order)])
        );
        const sorted = exactTheoryPrefs
            .map(p => ({ id: Number(p.time_slot_id), order: orderById.get(Number(p.time_slot_id)) }))
            .filter(x => x.order !== undefined)
            .sort((a, b) => a.order - b.order);

        const contiguousIds = [];
        let bestRun = [];
        let curRun = [];
        for (let i = 0; i < sorted.length; i++) {
            if (curRun.length === 0 || sorted[i].order === sorted[i - 1].order + 1) {
                curRun.push(sorted[i].id);
            } else {
                if (curRun.length >= 2) contiguousIds.push(...curRun);
                if (curRun.length > bestRun.length) bestRun = curRun;
                curRun = [sorted[i].id];
            }
        }
        if (curRun.length >= 2) contiguousIds.push(...curRun);
        if (curRun.length > bestRun.length) bestRun = curRun;

        if (bestRun.length >= 2) {
            return {
                isBlockActive: true,
                count: contiguousIds.length,
                slotIds: new Set(contiguousIds)
            };
        }
    }

    return { isBlockActive: false, count: 0, slotIds: new Set() };
};
