import React from 'react';
import { computeMergedClassesAnalysis } from '../../utils/mergedClassesAnalysis';

const MergedClassesAnalysisModal = ({ show, onClose, matrixData = [] }) => {
    if (!show) return null;

    const groups = computeMergedClassesAnalysis(matrixData);
    const totalMismatches = groups.reduce((s, g) => s + g.mismatchCount, 0);

    return (
        <div className="modal show d-block" style={{ backgroundColor: 'rgba(15, 23, 42, 0.55)', zIndex: 1060 }} tabIndex="-1">
            <div className="modal-dialog modal-xl modal-dialog-centered modal-dialog-scrollable">
                <div className="modal-content border-0 shadow-lg rounded-4 overflow-hidden">
                    <div className="modal-header bg-info bg-opacity-10 border-bottom px-4 py-3">
                        <div>
                            <h5 className="modal-title fw-bold text-dark d-flex align-items-center gap-2">
                                <i className="bi bi-diagram-3-fill text-info"></i>
                                Merged Classes — Teacher Alignment Analysis &amp; Note
                            </h5>
                            <div className="text-muted small">
                                Check common vs different subjects across merged classes before generating the timetable
                            </div>
                        </div>
                        <button type="button" className="btn-close" onClick={onClose}></button>
                    </div>

                    <div className="modal-body p-4">
                        {/* Important Guidance Note */}
                        <div className="alert alert-info border-info border-opacity-25 rounded-4 mb-4 d-flex align-items-start gap-3">
                            <i className="bi bi-info-circle-fill fs-4 text-info mt-1"></i>
                            <div className="small text-dark">
                                <div className="fw-bold mb-1">Important Rule for Merged Classes Allocation:</div>
                                <ul className="mb-0 ps-3">
                                    <li>
                                        <strong>Common / Same Subjects:</strong> Jo classes merged hain, unke <strong>common subjects ko SAME teacher</strong> ko allocate karein — taaki dono classes ka timetable ek saath combine (ek hi classroom aur teacher ke saath) ho sake.
                                    </li>
                                    <li className="mt-1">
                                        <strong>Different / Separate Subjects:</strong> Agar merged classes me koi subject <strong>alag (different)</strong> hai, to use <strong>alag teacher</strong> ko de sakte hain (wo apni separate class me chalega).
                                    </li>
                                </ul>
                            </div>
                        </div>

                        {groups.length === 0 ? (
                            <div className="text-center py-5 bg-light rounded-4 border">
                                <i className="bi bi-layers text-muted" style={{ fontSize: '2.5rem' }}></i>
                                <h6 className="fw-bold text-dark mt-3 mb-1">No Merged Classes in Current Selection</h6>
                                <p className="text-muted small mb-0">
                                    Select a department &amp; session that has merged classes (configured via <strong>Classes → Merge Sections</strong>).
                                </p>
                            </div>
                        ) : (
                            <div className="d-flex flex-column gap-4">
                                <div className="d-flex flex-wrap gap-2">
                                    <span className="badge bg-primary bg-opacity-10 text-primary border border-primary border-opacity-25 rounded-pill px-3 py-2">
                                        Merged Groups Found: {groups.length}
                                    </span>
                                    <span className={`badge rounded-pill px-3 py-2 border ${
                                        totalMismatches > 0
                                            ? 'bg-danger bg-opacity-10 text-danger border-danger border-opacity-25'
                                            : 'bg-success bg-opacity-10 text-success border-success border-opacity-25'
                                    }`}>
                                        {totalMismatches > 0
                                            ? `⚠ ${totalMismatches} Common Subject(s) Have Different Teachers`
                                            : '✓ All Assigned Common Subjects Match Same Teacher'}
                                    </span>
                                </div>

                                {groups.map((grp) => (
                                    <div key={grp.mergeGroupId} className="card border shadow-sm rounded-4 overflow-hidden">
                                        <div className="card-header bg-light py-3 px-4 d-flex flex-wrap justify-content-between align-items-center gap-2">
                                            <div>
                                                <div className="fw-bold text-dark d-flex flex-wrap align-items-center gap-2">
                                                    <span className="badge bg-info text-dark">MERGED</span>
                                                    {grp.members.map((m, idx) => (
                                                        <React.Fragment key={m.section_id}>
                                                            <span>{m.label}</span>
                                                            {idx < grp.members.length - 1 && <span className="text-muted">+</span>}
                                                        </React.Fragment>
                                                    ))}
                                                </div>
                                                <div className="text-muted small mt-1">
                                                    Combined Strength: <strong>{grp.totalStrength}</strong> students · Common Subjects: <strong>{grp.commonSubjects.length}</strong> · Different Subjects: <strong>{grp.uniqueSubjects.length}</strong>
                                                </div>
                                            </div>
                                            <div>
                                                {grp.mismatchCount > 0 ? (
                                                    <span className="badge bg-danger rounded-pill px-3 py-2">
                                                        {grp.mismatchCount} Teacher Mismatch
                                                    </span>
                                                ) : (
                                                    <span className="badge bg-success rounded-pill px-3 py-2">
                                                        Aligned ({grp.matchedCount}/{grp.commonSubjects.length} common matched)
                                                    </span>
                                                )}
                                            </div>
                                        </div>

                                        <div className="card-body p-3 p-md-4">
                                            {/* Common Subjects Table */}
                                            <h6 className="fw-bold text-primary small text-uppercase mb-2">
                                                <i className="bi bi-link-45deg me-1"></i>
                                                Common Subjects (Assign Same Teacher Recommended)
                                            </h6>
                                            {grp.commonSubjects.length === 0 ? (
                                                <div className="text-muted small mb-3 fst-italic">No common subjects detected between these merged classes.</div>
                                            ) : (
                                                <div className="table-responsive mb-3">
                                                    <table className="table table-sm table-bordered align-middle mb-0" style={{ fontSize: '0.84rem' }}>
                                                        <thead className="table-light">
                                                            <tr>
                                                                <th>Subject</th>
                                                                <th>Type</th>
                                                                {grp.members.map((m) => (
                                                                    <th key={m.section_id}>{m.label}</th>
                                                                ))}
                                                                <th>Status / Recommendation</th>
                                                            </tr>
                                                        </thead>
                                                        <tbody>
                                                            {grp.commonSubjects.map((cs) => (
                                                                <tr key={cs.key} className={cs.status === 'mismatch' ? 'table-danger' : cs.status === 'partial' ? 'table-warning' : ''}>
                                                                    <td>
                                                                        <div className="fw-semibold text-dark">{cs.displayName}</div>
                                                                        <span className="text-muted font-monospace" style={{ fontSize: '0.75rem' }}>{cs.shortCode}</span>
                                                                    </td>
                                                                    <td>
                                                                        <span className={`badge bg-${cs.allocType === 'lab' ? 'info' : 'primary'} bg-opacity-10 text-${cs.allocType === 'lab' ? 'info' : 'primary'}`}>
                                                                            {cs.allocType.toUpperCase()}
                                                                        </span>
                                                                    </td>
                                                                    {cs.perMember.map((pm) => (
                                                                        <td key={pm.sectionId}>
                                                                            {pm.entry ? (
                                                                                pm.entry.teacherName ? (
                                                                                    <div>
                                                                                        <div className="fw-medium text-dark">{pm.entry.teacherName}</div>
                                                                                        {pm.entry.teacherShort && (
                                                                                            <span className="badge bg-light text-secondary border" style={{ fontSize: '0.7rem' }}>
                                                                                                {pm.entry.teacherShort}
                                                                                            </span>
                                                                                        )}
                                                                                    </div>
                                                                                ) : (
                                                                                    <span className="badge bg-warning bg-opacity-25 text-dark">Pending Assignment</span>
                                                                                )
                                                                            ) : (
                                                                                <span className="text-muted small">— Not in syllabus</span>
                                                                            )}
                                                                        </td>
                                                                    ))}
                                                                    <td>
                                                                        {cs.status === 'matched' && (
                                                                            <span className="badge bg-success bg-opacity-10 text-success border border-success border-opacity-25">
                                                                                ✓ Same Teacher (Combined)
                                                                            </span>
                                                                        )}
                                                                        {cs.status === 'mismatch' && (
                                                                            <span className="badge bg-danger text-white">
                                                                                ⚠ Different Teachers — Assign Same Teacher
                                                                            </span>
                                                                        )}
                                                                        {cs.status === 'partial' && (
                                                                            <span className="badge bg-warning text-dark">
                                                                                ⏳ Assign Same Teacher to Partner
                                                                            </span>
                                                                        )}
                                                                        {cs.status === 'pending_all' && (
                                                                            <span className="badge bg-secondary bg-opacity-25 text-dark">
                                                                                Unassigned — Pick 1 Teacher for Both
                                                                            </span>
                                                                        )}
                                                                    </td>
                                                                </tr>
                                                            ))}
                                                        </tbody>
                                                    </table>
                                                </div>
                                            )}

                                            {/* Separate / Different Subjects */}
                                            {grp.uniqueSubjects.length > 0 && (
                                                <div>
                                                    <h6 className="fw-bold text-secondary small text-uppercase mb-2">
                                                        <i className="bi bi-diagram-2 me-1"></i>
                                                        Different / Separate Subjects (Can Use Different Teachers)
                                                    </h6>
                                                    <div className="d-flex flex-wrap gap-2">
                                                        {grp.uniqueSubjects.map((us) => (
                                                            <div key={us.key} className="badge bg-light text-dark border px-3 py-2 text-start fw-normal" style={{ fontSize: '0.78rem' }}>
                                                                <span className="fw-semibold">{us.displayName}</span>
                                                                <span className="text-muted ms-1">({us.allocType.toUpperCase()})</span>
                                                                <span className="text-primary ms-2">[{us.memberLabel}]</span>
                                                                <span className="text-muted ms-2">
                                                                    → {us.entry?.teacherShort || us.entry?.teacherName || 'Pending'}
                                                                </span>
                                                            </div>
                                                        ))}
                                                    </div>
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>

                    <div className="modal-footer border-top bg-light px-4 py-3">
                        <button type="button" className="btn btn-secondary rounded-pill px-4" onClick={onClose}>
                            Close
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
};

export default MergedClassesAnalysisModal;
