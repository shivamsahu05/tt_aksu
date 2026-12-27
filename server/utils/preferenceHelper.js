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
        : (pType === 'preferred' || pType === 'preferred_theory');

    const isPreferredExact = matchScope === 'exact' && matchesKind;
    const isPreferredGeneral = matchScope === 'general' && matchesKind;
    const isPreferredLab1Slot = pType === 'preferred_lab_1slot' && matchScope !== 'other';
    const isWrongType = matchScope !== 'other' && pType !== 'unavailable' && pType !== 'avoid' && !matchesKind;

    return {
        pref,
        matchScope,
        isUnavailable,
        isPreferredExact,
        isPreferredGeneral,
        isPreferredLab1Slot,
        isReservedForOther,
        isWrongType
    };
};
