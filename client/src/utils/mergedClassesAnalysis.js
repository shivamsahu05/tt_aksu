const cleanSubjectName = (name) => {
    if (!name) return '';
    return String(name)
        .replace(/^(SEC|MDC|VAC|AEC|C|M|DSE|GE|CC|DSC)[-\s\d:]+/i, '')
        .replace(/[^a-zA-Z0-9]/g, '')
        .toLowerCase();
};

/**
 * Compute per-merge_group_id analysis from allocation matrixData.
 * Mirrors SchedulingStrategy.js bundling: common subjects in merged classes share one combined
 * lecture ONLY when assigned to the SAME teacher; unique subjects can have different teachers.
 */
export const computeMergedClassesAnalysis = (matrixData = []) => {
    const groupMap = new Map();

    for (const cls of matrixData) {
        const secs = cls.sections || [];
        const hasMultipleSecs = secs.length > 1;
        for (const sec of secs) {
            if (!sec.merge_group_id) continue;
            const mgId = String(sec.merge_group_id);
            if (!groupMap.has(mgId)) groupMap.set(mgId, []);
            const semLabel = cls.semester ? `${cls.semester} ` : '';
            const secSuffix = hasMultipleSecs ? ` (${sec.section_name})` : '';
            groupMap.get(mgId).push({
                label: `${semLabel}${cls.program_name}${secSuffix}`.trim(),
                class_id: cls.class_id,
                section_id: sec.section_id,
                student_strength: Number(sec.student_strength || 0),
                subjects: sec.subjects || []
            });
        }
    }

    const groups = [];
    for (const [mergeGroupId, members] of groupMap.entries()) {
        if (members.length < 2) continue;

        const subjectBuckets = new Map();
        for (const member of members) {
            for (const sub of member.subjects) {
                const subType = String(sub.subject_type || 'theory').toLowerCase();
                const needTheory = subType === 'theory' || subType === 'both' || (Number(sub.l_credit || 0) + Number(sub.t_credit || 0)) > 0;
                const needLab = subType === 'lab' || subType === 'both' || Number(sub.p_credit || 0) > 0;

                const types = [];
                if (needTheory) types.push('theory');
                if (needLab) types.push('lab');
                if (types.length === 0) types.push('theory');

                for (const aType of types) {
                    const key = `${cleanSubjectName(sub.full_name || sub.short_code)}__${aType}`;
                    if (!subjectBuckets.has(key)) {
                        subjectBuckets.set(key, {
                            key,
                            allocType: aType,
                            displayName: sub.full_name,
                            shortCode: sub.short_code,
                            entriesBySection: new Map()
                        });
                    }
                    const bucket = subjectBuckets.get(key);
                    const alloc = sub.allocations?.[aType] || null;
                    bucket.entriesBySection.set(member.section_id, {
                        memberLabel: member.label,
                        subjectName: sub.full_name,
                        shortCode: sub.short_code,
                        teacherId: alloc?.teacher_id || null,
                        teacherName: alloc?.teacher_name || null,
                        teacherShort: alloc?.teacher_short_name || null
                    });
                }
            }
        }

        const commonSubjects = [];
        const uniqueSubjects = [];

        for (const bucket of subjectBuckets.values()) {
            const perMember = members.map((m) => ({
                sectionId: m.section_id,
                memberLabel: m.label,
                entry: bucket.entriesBySection.get(m.section_id) || null
            }));
            const presentInCount = perMember.filter((x) => x.entry !== null).length;

            if (presentInCount >= 2) {
                const presentEntries = perMember.filter((x) => x.entry !== null);
                const assignedTeachers = presentEntries.map((x) => x.entry.teacherId).filter(Boolean);
                const uniqueTeacherIds = [...new Set(assignedTeachers)];
                let status = 'pending_all';
                if (assignedTeachers.length === presentEntries.length && uniqueTeacherIds.length === 1) {
                    status = 'matched';
                } else if (uniqueTeacherIds.length > 1) {
                    status = 'mismatch';
                } else if (assignedTeachers.length > 0 && assignedTeachers.length < presentEntries.length) {
                    status = 'partial';
                }
                commonSubjects.push({
                    ...bucket,
                    perMember,
                    status
                });
            } else {
                const single = perMember.find((x) => x.entry !== null);
                uniqueSubjects.push({
                    ...bucket,
                    memberLabel: single?.memberLabel || '',
                    entry: single?.entry
                });
            }
        }

        const mismatchCount = commonSubjects.filter((c) => c.status === 'mismatch').length;
        const partialCount = commonSubjects.filter((c) => c.status === 'partial').length;
        const matchedCount = commonSubjects.filter((c) => c.status === 'matched').length;

        groups.push({
            mergeGroupId,
            members,
            totalStrength: members.reduce((sum, m) => sum + m.student_strength, 0),
            commonSubjects,
            uniqueSubjects,
            mismatchCount,
            partialCount,
            matchedCount
        });
    }

    return groups;
};
