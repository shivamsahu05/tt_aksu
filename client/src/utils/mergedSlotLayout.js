const cleanSubjName = (name) =>
    String(name || '')
        .replace(/^(SEC|MDC|VAC|AEC|C|M|DSE|GE|CC|DSC)[-\s\d:]+/i, '')
        .trim()
        .toLowerCase();

export const buildMergedSubjectMap = (list) => {
    const m = new Map();
    (list || []).forEach((e) => {
        const key = `${cleanSubjName(e.subject_name || e.subject_code)}_${e.teacher_id}_${e.room_id}`;
        if (!m.has(key)) m.set(key, []);
        m.get(key).push(e);
    });
    return m;
};

/**
 * Computes layout items for merged-section table cells (TimetableManager & TimetableReports).
 * Preserves fixed partner section ordering (Section 1 top, Section 2 bottom) and emits
 * clean `{ type: 'dash' }` placeholders whenever one merged partner is free while another has a class/lab.
 */
export const buildMergedSlotLayout = ({
    allEntries = [],
    nextAllRaw = [],
    allSectionIds = [],
    pairedNextSlot = null,
    isLabFn,
}) => {
    const subjectMap = buildMergedSubjectMap(allEntries);

    const spansIntoNext = (entries) =>
        Boolean(
            pairedNextSlot &&
                entries.some(
                    (e) =>
                        isLabFn(e) &&
                        nextAllRaw.some(
                            (nt) =>
                                (e.lab_group_id && nt.lab_group_id === e.lab_group_id) ||
                                (nt.subject_id === e.subject_id && nt.section_id === e.section_id)
                        )
                )
        );

    const spanningIds = new Set(
        Array.from(subjectMap.values())
            .filter(spansIntoNext)
            .flatMap((es) =>
                es.flatMap((e) =>
                    nextAllRaw
                        .filter(
                            (nt) =>
                                (e.lab_group_id && nt.lab_group_id === e.lab_group_id) ||
                                (nt.subject_id === e.subject_id && nt.section_id === e.section_id)
                        )
                        .map((nt) => nt.id)
                )
            )
    );

    const nextOnlyEntries = nextAllRaw.filter((nt) => !spanningIds.has(nt.id));
    const nextSubjectMap = buildMergedSubjectMap(nextOnlyEntries);
    const useTwoColSubGrid =
        Boolean(pairedNextSlot) &&
        (Array.from(subjectMap.values()).some((es) => !spansIntoNext(es)) || nextSubjectMap.size > 0);

    // 2-Column Sub-Grid (colSpan === 2 when a 2-slot Lab coexists with 1-slot classes or empty halves)
    if (useTwoColSubGrid) {
        const items = [];
        const allLeftCards = Array.from(subjectMap.entries());
        const allRightCards = Array.from(nextSubjectMap.entries());

        // Check if any spanning card covers ALL sections (shared lab + extra unshared edge?) or per-section alignment is needed
        const coveredBothLeft = allSectionIds.every((secId) => allEntries.some((e) => e.section_id === secId));
        const coveredBothRight = allSectionIds.every(
            (secId) =>
                nextAllRaw.some((e) => e.section_id === secId)
        );

        if (coveredBothLeft && coveredBothRight) {
            allLeftCards.forEach(([k, entries], cardIdx) => {
                items.push({
                    type: 'card',
                    key: `r1_${k}_${cardIdx}`,
                    entries,
                    isNextSlot: false,
                    gridCol: spansIntoNext(entries) ? '1 / -1' : '1',
                    gridRow: null,
                });
            });
            allRightCards.forEach(([k, entries], cardIdx) => {
                items.push({
                    type: 'card',
                    key: `r2_${k}_${cardIdx}`,
                    entries,
                    isNextSlot: true,
                    gridCol: '2',
                    gridRow: null,
                });
            });
            return { useTwoColSubGrid: true, items, subjectMap };
        }

        // Fixed partner row alignment: Row (idx + 1) = section `secId`
        const placedSharedLeftKeys = new Set();
        const placedSharedRightKeys = new Set();
        let nextRow = 1;

        allSectionIds.forEach((secId) => {
            const rowNum = nextRow;
            const secSpanCards = allLeftCards.filter(
                ([, es]) => spansIntoNext(es) && es.some((e) => e.section_id === secId)
            );
            const secLeftOnlyCards = allLeftCards.filter(
                ([, es]) => !spansIntoNext(es) && es.some((e) => e.section_id === secId)
            );
            const secRightCards = allRightCards.filter(([, es]) => es.some((e) => e.section_id === secId));

            const isSharedSpan = secSpanCards.some(([, es]) => new Set(es.map((e) => e.section_id)).size >= allSectionIds.length);
            if (isSharedSpan) {
                secSpanCards.forEach(([k, es], idx) => {
                    if (placedSharedLeftKeys.has(k)) return;
                    placedSharedLeftKeys.add(k);
                    items.push({
                        type: 'card',
                        key: `span_${k}_${idx}`,
                        entries: es,
                        isNextSlot: false,
                        gridCol: '1 / -1',
                        gridRow: String(rowNum),
                    });
                    nextRow += 1;
                });
                return;
            }

            if (secSpanCards.length > 0) {
                secSpanCards.forEach(([k, es], idx) => {
                    items.push({
                        type: 'card',
                        key: `span_${secId}_${k}_${idx}`,
                        entries: es,
                        isNextSlot: false,
                        gridCol: '1 / -1',
                        gridRow: String(rowNum),
                    });
                });
                nextRow += 1;
                return;
            }

            if (secLeftOnlyCards.length > 0) {
                secLeftOnlyCards.forEach(([k, es], idx) => {
                    const isSharedL = new Set(es.map((e) => e.section_id)).size >= allSectionIds.length;
                    if (isSharedL && placedSharedLeftKeys.has(k)) return;
                    if (isSharedL) placedSharedLeftKeys.add(k);
                    items.push({
                        type: 'card',
                        key: `l_${secId}_${k}_${idx}`,
                        entries: es,
                        isNextSlot: false,
                        gridCol: '1',
                        gridRow: String(rowNum),
                    });
                });
            } else {
                items.push({
                    type: 'dash',
                    key: `dash_l_${secId}`,
                    sectionId: secId,
                    gridCol: '1',
                    gridRow: String(rowNum),
                });
            }

            if (secRightCards.length > 0) {
                secRightCards.forEach(([k, es], idx) => {
                    const isSharedR = new Set(es.map((e) => e.section_id)).size >= allSectionIds.length;
                    if (isSharedR && placedSharedRightKeys.has(k)) return;
                    if (isSharedR) placedSharedRightKeys.add(k);
                    items.push({
                        type: 'card',
                        key: `r_${secId}_${k}_${idx}`,
                        entries: es,
                        isNextSlot: true,
                        gridCol: '2',
                        gridRow: String(rowNum),
                    });
                });
            } else {
                items.push({
                    type: 'dash',
                    key: `dash_r_${secId}`,
                    sectionId: secId,
                    gridCol: '2',
                    gridRow: String(rowNum),
                });
            }
            nextRow += 1;
        });

        return { useTwoColSubGrid: true, items, subjectMap };
    }

    // Standard single-column or full-span Lab cell
    const everySectionActive =
        allSectionIds.length > 0 && allSectionIds.every((secId) => allEntries.some((e) => e.section_id === secId));

    if (everySectionActive || allSectionIds.length <= 1) {
        return {
            useTwoColSubGrid: false,
            items: Array.from(subjectMap.entries()).map(([k, entries], cardIdx) => ({
                type: 'card',
                key: `std_${k}_${cardIdx}`,
                entries,
                isNextSlot: false,
            })),
            subjectMap,
        };
    }

    // Partial merged slot: preserve exact partner section ordering and show horizontal dash for free section(s)
    const items = [];
    allSectionIds.forEach((secId) => {
        const secCards = Array.from(subjectMap.entries()).filter(([, es]) => es.some((e) => e.section_id === secId));
        if (secCards.length > 0) {
            secCards.forEach(([k, entries], idx) => {
                items.push({
                    type: 'card',
                    key: `sec_${secId}_${k}_${idx}`,
                    entries,
                    isNextSlot: false,
                    sectionId: secId,
                });
            });
        } else {
            items.push({
                type: 'dash',
                key: `dash_${secId}`,
                sectionId: secId,
            });
        }
    });

    return { useTwoColSubGrid: false, items, subjectMap };
};
