import React from 'react';

const GROUP_OPTIONS = [
    { value: 'STANDALONE', label: 'Separate Slot (Standalone)' },
    { value: 'G1', label: 'Parallel Group 1 (Same Slot)' },
    { value: 'G2', label: 'Parallel Group 2 (Same Slot)' },
    { value: 'G3', label: 'Parallel Group 3 (Same Slot)' }
];

/**
 * Reusable Parallel Elective selector & student-count configurator for Admin and Department Classes modals.
 * Subjects assigned to the same non-STANDALONE elective_group run concurrently in the SAME time slot.
 * Each elective can use either the full class strength or an explicit custom split student count.
 */
const ElectiveSplitConfigurator = ({
    availableElectives = [],
    selectedElectives = [],
    electiveConfigs = [],
    onToggleElective,
    onChangeConfigs,
    totalClassStrength = 0
}) => {
    if (!availableElectives || availableElectives.length === 0) return null;

    const effectiveTotal = Number(totalClassStrength) > 0 ? Number(totalClassStrength) : 0;

    const getConfigForSubject = (subjectId) => {
        const found = electiveConfigs.find((c) => Number(c.subject_id) === Number(subjectId));
        return found || {
            subject_id: subjectId,
            elective_group: 'STANDALONE',
            student_percent: '',
            student_count: '',
            batch_code: ''
        };
    };

    const updateSubjectConfig = (subjectId, patch) => {
        const next = selectedElectives.map((id) => {
            const cur = getConfigForSubject(id);
            if (Number(id) !== Number(subjectId)) return cur;
            return { ...cur, ...patch, subject_id: id };
        });
        onChangeConfigs(next);
    };

    const handleCountChange = (subjectId, rawVal) => {
        if (rawVal === '') {
            updateSubjectConfig(subjectId, { student_count: '', student_percent: '' });
            return;
        }
        const cnt = Math.max(0, parseInt(rawVal, 10) || 0);
        updateSubjectConfig(subjectId, {
            student_count: cnt,
            student_percent: ''
        });
    };

    const handleAllStrength = () => {
        const next = selectedElectives.map((id) => ({
            ...getConfigForSubject(id),
            student_count: effectiveTotal > 0 ? effectiveTotal : '',
            student_percent: ''
        }));
        onChangeConfigs(next);
    };

    const handleAutoEqualSplit = () => {
        const groups = {};
        selectedElectives.forEach((id) => {
            const cfg = getConfigForSubject(id);
            const g = cfg.elective_group || 'G1';
            if (g === 'STANDALONE') return;
            if (!groups[g]) groups[g] = [];
            groups[g].push(id);
        });

        const next = selectedElectives.map((id) => {
            const cur = getConfigForSubject(id);
            const g = cur.elective_group || 'G1';
            if (g === 'STANDALONE') {
                return {
                    ...cur,
                    student_count: effectiveTotal > 0 ? effectiveTotal : cur.student_count,
                    student_percent: ''
                };
            }
            const siblings = groups[g] || [id];
            const idx = siblings.indexOf(id);
            const n = siblings.length;

            let cnt = '';
            if (effectiveTotal > 0) {
                const baseCnt = Math.floor(effectiveTotal / n);
                cnt = idx === 0 ? baseCnt + (effectiveTotal - baseCnt * n) : baseCnt;
            }
            return { ...cur, student_count: cnt, student_percent: '' };
        });
        onChangeConfigs(next);
    };

    // Group summaries for visual feedback
    const groupTotals = {};
    let standaloneCount = 0;
    selectedElectives.forEach((id) => {
        const cfg = getConfigForSubject(id);
        const g = cfg.elective_group || 'STANDALONE';
        if (g === 'STANDALONE') {
            standaloneCount += 1;
            return;
        }
        if (!groupTotals[g]) groupTotals[g] = { count: 0, studentSum: 0, allFull: true, hasAnyCount: false };
        groupTotals[g].count += 1;
        const cntVal = (cfg.student_count !== '' && cfg.student_count !== null && cfg.student_count !== undefined)
            ? Number(cfg.student_count)
            : null;
        if (cntVal !== null && cntVal > 0) {
            groupTotals[g].studentSum += cntVal;
            groupTotals[g].hasAnyCount = true;
            if (effectiveTotal > 0 && cntVal !== effectiveTotal) {
                groupTotals[g].allFull = false;
            }
        }
    });

    const selectedSubjects = selectedElectives
        .map((id) => availableElectives.find((s) => Number(s.id) === Number(id)))
        .filter(Boolean);

    return (
        <div className="mb-4">
            <h6 className="fw-bold text-warning mb-2">
                <i className="bi bi-star me-2"></i>Available Elective Subjects
            </h6>
            <div className="d-flex flex-wrap gap-2">
                {availableElectives.map((subject) => {
                    const isSelected = selectedElectives.includes(subject.id);
                    return (
                        <button
                            key={subject.id}
                            type="button"
                            onClick={() => onToggleElective(subject.id)}
                            className={`btn btn-sm rounded-pill border ${isSelected ? 'btn-success text-white border-success' : 'btn-light text-muted'}`}
                        >
                            {isSelected && <i className="bi bi-check2 me-1"></i>}
                            {subject.full_name} ({subject.short_code}) -{' '}
                            <small className="opacity-75">
                                {subject.type || (subject.subject_type === 'lab' ? 'Lab' : 'Theory')}
                            </small>
                        </button>
                    );
                })}
            </div>

            {selectedSubjects.length > 0 && (
                <div className="mt-3 p-3 rounded-3 border bg-light bg-opacity-75">
                    <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-2">
                        <div>
                            <div className="fw-bold text-dark small">
                                <i className="bi bi-diagram-3-fill text-primary me-1"></i>
                                Parallel Elective Slot &amp; Student Strength
                            </div>
                            <div className="text-muted" style={{ fontSize: '0.75rem' }}>
                                Electives in the <strong>same Parallel Group (e.g. G1)</strong> run simultaneously in the <strong>same time slot</strong> across different rooms &amp; faculty
                                {effectiveTotal > 0 ? ` (Class Strength: ${effectiveTotal} students)` : ''}.
                            </div>
                        </div>
                        {selectedSubjects.length >= 2 && (
                            <div className="d-flex flex-wrap gap-2">
                                <button
                                    type="button"
                                    className="btn btn-sm btn-outline-secondary rounded-pill px-3"
                                    onClick={handleAllStrength}
                                    title="Use full class strength in all selected electives"
                                >
                                    <i className="bi bi-people me-1"></i> All Students{effectiveTotal > 0 ? ` (${effectiveTotal})` : ''}
                                </button>
                                <button
                                    type="button"
                                    className="btn btn-sm btn-outline-primary rounded-pill px-3"
                                    onClick={handleAutoEqualSplit}
                                    title="Split class strength equally across each Parallel Group"
                                >
                                    <i className="bi bi-pie-chart me-1"></i> Split Students
                                </button>
                            </div>
                        )}
                    </div>

                    <div className="table-responsive">
                        <table className="table table-sm table-bordered bg-white align-middle mb-2" style={{ fontSize: '0.82rem' }}>
                            <thead className="table-light">
                                <tr>
                                    <th>Elective Subject</th>
                                    <th style={{ width: '210px' }}>Slot Pairing</th>
                                    <th style={{ width: '130px' }}>Students</th>
                                </tr>
                            </thead>
                            <tbody>
                                {selectedSubjects.map((sub) => {
                                    const cfg = getConfigForSubject(sub.id);
                                    return (
                                        <tr key={sub.id}>
                                            <td>
                                                <div className="fw-semibold text-dark">{sub.full_name}</div>
                                                <span className="badge bg-secondary bg-opacity-10 text-secondary border" style={{ fontSize: '0.7rem' }}>
                                                    {sub.short_code} · {sub.subject_type === 'lab' ? 'Lab' : sub.subject_type === 'both' ? 'Theory+Lab' : 'Theory'}
                                                </span>
                                            </td>
                                            <td>
                                                <select
                                                    className="form-select form-select-sm"
                                                    value={cfg.elective_group || 'STANDALONE'}
                                                    onChange={(e) => updateSubjectConfig(sub.id, { elective_group: e.target.value })}
                                                >
                                                    {GROUP_OPTIONS.map((opt) => (
                                                        <option key={opt.value} value={opt.value}>{opt.label}</option>
                                                    ))}
                                                </select>
                                            </td>
                                            <td>
                                                <input
                                                    type="number"
                                                    min="0"
                                                    className="form-control form-control-sm"
                                                    placeholder={effectiveTotal > 0 ? `All (${effectiveTotal})` : 'All Students'}
                                                    value={cfg.student_count ?? ''}
                                                    onChange={(e) => handleCountChange(sub.id, e.target.value)}
                                                />
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>

                    <div className="d-flex flex-wrap gap-2">
                        {standaloneCount > 0 && (
                            <span className="badge rounded-pill px-3 py-2 border bg-light text-muted" style={{ fontSize: '0.75rem' }}>
                                Separate Slot: {standaloneCount} {standaloneCount === 1 ? 'elective' : 'electives'}
                            </span>
                        )}
                        {Object.entries(groupTotals).map(([grp, info]) => {
                            const isFullEach = !info.hasAnyCount || info.allFull;
                            return (
                                <span
                                    key={grp}
                                    className={`badge rounded-pill px-3 py-2 border ${
                                        info.count >= 2
                                            ? 'bg-success bg-opacity-10 text-success border-success'
                                            : 'bg-light text-muted'
                                    }`}
                                    style={{ fontSize: '0.75rem' }}
                                >
                                    {grp}: {info.count} {info.count >= 2 ? 'parallel electives (same slot)' : 'elective'}
                                    {effectiveTotal > 0 && (
                                        isFullEach
                                            ? ` · All Students (${effectiveTotal} each)`
                                            : ` · Split (${info.studentSum}/${effectiveTotal} students)`
                                    )}
                                </span>
                            );
                        })}
                    </div>
                </div>
            )}
        </div>
    );
};

export default ElectiveSplitConfigurator;
