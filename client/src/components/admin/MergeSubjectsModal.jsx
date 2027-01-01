import React, { useState, useEffect, useContext, useMemo } from 'react';
import api from '../../utils/api';
import { toast } from 'react-toastify';
import { AuthContext } from '../../context/AuthContext';
import { formatFloorShort } from '../../utils/roomsExcelExport';

const MergeSubjectsModal = ({
    show,
    onClose,
    initialDepartmentId = '',
    initialSessionId = '',
    sessions: propSessions = [],
    isDeptScoped: propIsDeptScoped,
    onMergedChange = null,
}) => {
    const { user } = useContext(AuthContext);
    const isDeptScoped = propIsDeptScoped !== undefined
        ? propIsDeptScoped
        : ['DEPARTMENT_ADMIN', 'FACULTY'].includes(user?.role);

    const [candidates, setCandidates] = useState([]);
    const [mergedGroups, setMergedGroups] = useState([]);
    const [sessionList, setSessionList] = useState(propSessions);
    const [loading, setLoading] = useState(false);
    const [processing, setProcessing] = useState(false);

    const [selectedSessionFilter, setSelectedSessionFilter] = useState('');
    const [selectedDeptFilter, setSelectedDeptFilter] = useState('');
    const [typeFilter, setTypeFilter] = useState('all'); // 'all' | 'theory' | 'lab'
    const [searchTerm, setSearchTerm] = useState('');
    const [selectedKeys, setSelectedKeys] = useState([]); // `${section_id}_${subject_id}_${allocation_type}`
    const [customGroupName, setCustomGroupName] = useState('');

    useEffect(() => {
        if (Array.isArray(propSessions) && propSessions.length > 0) {
            setSessionList(propSessions);
        }
    }, [propSessions]);

    useEffect(() => {
        if (!show) {
            setSelectedKeys([]);
            setCustomGroupName('');
            setSearchTerm('');
            return;
        }
        setSelectedDeptFilter(isDeptScoped ? String(user?.department_id || '') : (initialDepartmentId || ''));

        const resolveDefaultSession = async () => {
            let availSessions = sessionList;
            if (!availSessions || availSessions.length === 0) {
                try {
                    const res = await api.get('/sessions?limit=100');
                    if (res.data?.success) {
                        availSessions = res.data.data || [];
                        setSessionList(availSessions);
                    }
                } catch {
                    availSessions = [];
                }
            }
            if (initialSessionId && initialSessionId !== 'all') {
                setSelectedSessionFilter(String(initialSessionId));
            } else {
                const activeSess = availSessions.find(s => Number(s.is_active) === 1) || availSessions[0];
                setSelectedSessionFilter(activeSess ? String(activeSess.id) : '');
            }
        };
        resolveDefaultSession();
    }, [show]);

    const fetchData = async (sessId = selectedSessionFilter) => {
        if (!sessId || sessId === 'all') {
            setCandidates([]);
            setMergedGroups([]);
            return;
        }
        try {
            setLoading(true);
            const deptParam = (!isDeptScoped && selectedDeptFilter)
                ? `&department_id=${selectedDeptFilter}`
                : (isDeptScoped && user?.department_id ? `&department_id=${user.department_id}` : '');
            const [candRes, grpRes] = await Promise.all([
                api.get(`/subjects/merge-candidates?session_id=${sessId}${deptParam}`),
                api.get(`/subjects/merged-groups?session_id=${sessId}${deptParam}`)
            ]);
            if (candRes.data?.success) setCandidates(candRes.data.data || []);
            if (grpRes.data?.success) setMergedGroups(grpRes.data.data || []);
        } catch (error) {
            toast.error('Failed to load subject merge data');
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        if (show && selectedSessionFilter) {
            fetchData(selectedSessionFilter);
        }
    }, [show, selectedSessionFilter, selectedDeptFilter]);

    const makeKey = (item) => `${item.section_id}_${item.subject_id}_${item.allocation_type}`;

    const formatClassTitle = (item) => {
        const prefix = item.term_type === 'yearly' ? `Year ${item.semester}` : item.semester;
        const secStr = String(item.section_name || '').trim().toUpperCase();
        const showSec = secStr && !(Number(item.total_sections) === 1 && secStr === 'A');
        const mapSec = (s) => (s.length === 1 && s >= 'A' && s <= 'Z' ? `B${s.charCodeAt(0) - 64}` : s);
        return `${prefix || ''} ${item.program_name || ''}${showSec ? ` ${mapSec(secStr)}` : ''}`.trim();
    };

    const selectedItems = useMemo(() => {
        const keySet = new Set(selectedKeys);
        return candidates.filter(c => keySet.has(makeKey(c)));
    }, [candidates, selectedKeys]);

    const combinedSelectedStrength = useMemo(() => {
        const seen = new Set();
        let total = 0;
        selectedItems.forEach(it => {
            if (!seen.has(Number(it.section_id))) {
                seen.add(Number(it.section_id));
                total += Number(it.student_strength || 0);
            }
        });
        return total;
    }, [selectedItems]);

    const availableCandidates = useMemo(() => {
        const needle = searchTerm.trim().toLowerCase();
        return candidates.filter(c => {
            if (c.merged_group_id) return false;
            if (typeFilter !== 'all' && String(c.allocation_type).toLowerCase() !== typeFilter) return false;
            if (needle) {
                const hay = `${c.subject_name || ''} ${c.subject_code || ''} ${formatClassTitle(c)} ${c.department_short_code || ''} ${c.teacher_name || ''}`.toLowerCase();
                if (!hay.includes(needle)) return false;
            }
            return true;
        });
    }, [candidates, typeFilter, searchTerm]);

    const uniqueDepartments = useMemo(() => {
        const map = new Map();
        candidates.forEach(c => {
            if (c.department_id && !map.has(Number(c.department_id))) {
                map.set(Number(c.department_id), {
                    id: Number(c.department_id),
                    name: c.department_name,
                    short_code: c.department_short_code
                });
            }
        });
        return Array.from(map.values()).sort((a, b) => (a.short_code || a.name || '').localeCompare(b.short_code || b.name || ''));
    }, [candidates]);

    const handleToggleItem = (item) => {
        const key = makeKey(item);
        if (selectedKeys.includes(key)) {
            setSelectedKeys(selectedKeys.filter(k => k !== key));
            return;
        }
        if (selectedItems.length > 0) {
            const firstType = selectedItems[0].allocation_type;
            if (firstType !== item.allocation_type) {
                toast.warning(`You can only merge ${firstType.toUpperCase()} with ${firstType.toUpperCase()}. Clear selection or pick same type.`);
                return;
            }
            if (selectedItems.some(s => Number(s.section_id) === Number(item.section_id))) {
                toast.warning(`${formatClassTitle(item)} is already selected in this merge batch.`);
                return;
            }
        }
        setSelectedKeys([...selectedKeys, key]);
    };

    const handleMerge = async () => {
        if (selectedItems.length < 2) {
            return toast.warning('Select at least 2 classes for this subject to merge.');
        }
        try {
            setProcessing(true);
            const payload = {
                session_id: Number(selectedSessionFilter),
                group_name: customGroupName.trim() || undefined,
                items: selectedItems.map(it => ({
                    section_id: it.section_id,
                    subject_id: it.subject_id,
                    allocation_type: it.allocation_type
                }))
            };
            const res = await api.post('/subjects/merge', payload);
            if (res.data?.success) {
                toast.success('Subjects merged! Assign combined Room in Smart Room Allocator.');
                setSelectedKeys([]);
                setCustomGroupName('');
                await fetchData(selectedSessionFilter);
                if (onMergedChange) onMergedChange();
            }
        } catch (error) {
            toast.error(error.response?.data?.message || 'Failed to merge subjects');
        } finally {
            setProcessing(false);
        }
    };

    const handleUnmergeGroup = async (groupId) => {
        try {
            setProcessing(true);
            const res = await api.post('/subjects/unmerge', { group_id: groupId });
            if (res.data?.success) {
                toast.success('Merged subject group unlinked');
                await fetchData(selectedSessionFilter);
                if (onMergedChange) onMergedChange();
            }
        } catch (error) {
            toast.error(error.response?.data?.message || 'Failed to unlink group');
        } finally {
            setProcessing(false);
        }
    };

    const handleUnlinkItem = async (itemId) => {
        try {
            setProcessing(true);
            const res = await api.post('/subjects/unmerge', { item_id: itemId });
            if (res.data?.success) {
                toast.success('Class unlinked from merged subject');
                await fetchData(selectedSessionFilter);
                if (onMergedChange) onMergedChange();
            }
        } catch (error) {
            toast.error(error.response?.data?.message || 'Failed to unlink item');
        } finally {
            setProcessing(false);
        }
    };

    if (!show) return null;

    const activeSubjectHint = selectedItems.length > 0
        ? String(selectedItems[0].subject_name || '').toLowerCase().replace(/[^a-z0-9]/g, '')
        : null;

    return (
        <div className="modal fade show" style={{ display: 'block', backgroundColor: 'rgba(0,0,0,0.55)', zIndex: 1060 }} tabIndex="-1">
            <div className="modal-dialog modal-xl modal-dialog-scrollable">
                <div className="modal-content border-0 shadow-lg">
                    <div className="modal-header bg-light d-flex justify-content-between align-items-center flex-wrap gap-2">
                        <div>
                            <h5 className="modal-title fw-bold m-0 d-flex align-items-center gap-2">
                                <i className="bi bi-layers-half text-primary"></i> Manage Merged Subjects
                            </h5>
                            <div className="small text-muted">Combine the same subject across multiple classes/sections so they schedule in ONE time slot &amp; ONE room.</div>
                        </div>
                        <div className="d-flex align-items-center flex-wrap gap-2">
                            <select
                                className="form-select form-select-sm rounded-pill px-3"
                                style={{ width: '190px' }}
                                value={selectedSessionFilter}
                                onChange={(e) => {
                                    setSelectedSessionFilter(e.target.value);
                                    setSelectedKeys([]);
                                }}
                            >
                                <option value="">Select Session...</option>
                                {sessionList.map(s => (
                                    <option key={s.id} value={String(s.id)}>
                                        {s.name}{Number(s.is_active) === 1 ? ' (Current)' : ''}
                                    </option>
                                ))}
                            </select>

                            {!isDeptScoped && (
                                <select
                                    className="form-select form-select-sm rounded-pill px-3"
                                    style={{ width: '185px' }}
                                    value={selectedDeptFilter}
                                    onChange={(e) => {
                                        setSelectedDeptFilter(e.target.value);
                                        setSelectedKeys([]);
                                    }}
                                >
                                    <option value="">All Departments</option>
                                    {uniqueDepartments.map(d => (
                                        <option key={d.id} value={d.id}>{d.short_code || d.name}</option>
                                    ))}
                                </select>
                            )}

                            <select
                                className="form-select form-select-sm rounded-pill px-3"
                                style={{ width: '125px' }}
                                value={typeFilter}
                                onChange={(e) => setTypeFilter(e.target.value)}
                            >
                                <option value="all">All Types</option>
                                <option value="theory">Theory</option>
                                <option value="lab">Lab</option>
                            </select>

                            <button type="button" className="btn-close" onClick={onClose} disabled={processing}></button>
                        </div>
                    </div>

                    <div className="modal-body p-4 bg-light">
                        {!selectedSessionFilter ? (
                            <div className="text-center py-5 text-muted">Please select an Academic Session above to manage merged subjects.</div>
                        ) : loading ? (
                            <div className="text-center py-5"><div className="spinner-border text-primary"></div></div>
                        ) : (
                            <div className="row g-4">
                                <div className="col-lg-6">
                                    <div className="card border-0 shadow-sm h-100 d-flex flex-column">
                                        <div className="card-header bg-white border-bottom py-3">
                                            <div className="d-flex justify-content-between align-items-center mb-2">
                                                <div>
                                                    <span className="fw-bold">Available Class Subjects</span>
                                                    <div className="text-muted small">Pick 2+ classes taking the same subject simultaneously</div>
                                                </div>
                                                <span className="badge bg-secondary-subtle text-secondary border">{availableCandidates.length}</span>
                                            </div>
                                            <input
                                                type="text"
                                                className="form-control form-control-sm bg-light"
                                                placeholder="Search subject, code, class, or teacher..."
                                                value={searchTerm}
                                                onChange={(e) => setSearchTerm(e.target.value)}
                                            />
                                        </div>
                                        <div className="card-body p-0 flex-grow-1" style={{ maxHeight: '420px', overflowY: 'auto' }}>
                                            {availableCandidates.length === 0 ? (
                                                <div className="text-center py-5 text-muted small">No available subjects match this filter.</div>
                                            ) : (
                                                <ul className="list-group list-group-flush">
                                                    {availableCandidates.map(item => {
                                                        const key = makeKey(item);
                                                        const isChecked = selectedKeys.includes(key);
                                                        const cleanN = String(item.subject_name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
                                                        const isSuggestedMatch = activeSubjectHint && !isChecked && cleanN === activeSubjectHint && selectedItems[0]?.allocation_type === item.allocation_type;
                                                        const isLab = item.allocation_type === 'lab';
                                                        return (
                                                            <label
                                                                key={key}
                                                                className={`list-group-item list-group-item-action d-flex align-items-start gap-2 cursor-pointer py-2 px-3 ${isChecked ? 'bg-primary bg-opacity-10' : isSuggestedMatch ? 'bg-success bg-opacity-10' : ''}`}
                                                            >
                                                                <input
                                                                    type="checkbox"
                                                                    className="form-check-input mt-1 flex-shrink-0"
                                                                    checked={isChecked}
                                                                    onChange={() => handleToggleItem(item)}
                                                                />
                                                                <div className="flex-grow-1 min-w-0">
                                                                    <div className="d-flex justify-content-between align-items-center gap-1 flex-wrap">
                                                                        <span className="fw-bold text-dark small">
                                                                            {item.subject_name} <span className="text-muted">({item.subject_code})</span>
                                                                        </span>
                                                                        <span className={`badge ${isLab ? 'bg-info text-dark' : 'bg-primary'} rounded-pill`} style={{ fontSize: '0.64rem' }}>
                                                                            {item.allocation_type.toUpperCase()}
                                                                        </span>
                                                                    </div>
                                                                    <div className="d-flex flex-wrap gap-1 mt-1">
                                                                        <span className="badge bg-light text-dark border" style={{ fontSize: '0.7rem' }}>
                                                                            {formatClassTitle(item)}
                                                                        </span>
                                                                        <span className="badge bg-info-subtle text-info-emphasis" style={{ fontSize: '0.7rem' }}>
                                                                            Strength: {item.student_strength || 0}
                                                                        </span>
                                                                        {item.department_short_code && (
                                                                            <span className="badge bg-secondary-subtle text-secondary" style={{ fontSize: '0.7rem' }}>
                                                                                {item.department_short_code}
                                                                            </span>
                                                                        )}
                                                                        {item.teacher_name ? (
                                                                            <span className="badge bg-success-subtle text-success" style={{ fontSize: '0.7rem' }}>
                                                                                <i className="bi bi-person me-1"></i>{item.teacher_short_name || item.teacher_name}
                                                                            </span>
                                                                        ) : (
                                                                            <span className="badge bg-warning-subtle text-warning-emphasis" style={{ fontSize: '0.7rem' }}>
                                                                                Faculty Pending
                                                                            </span>
                                                                        )}
                                                                        {isSuggestedMatch && (
                                                                            <span className="badge bg-success text-white" style={{ fontSize: '0.66rem' }}>
                                                                                Match
                                                                            </span>
                                                                        )}
                                                                    </div>
                                                                </div>
                                                            </label>
                                                        );
                                                    })}
                                                </ul>
                                            )}
                                        </div>
                                        <div className="card-footer bg-white border-top p-3">
                                            {selectedItems.length > 0 && (
                                                <div className="mb-2 d-flex flex-column gap-2">
                                                    <div className="d-flex justify-content-between align-items-center small">
                                                        <span className="fw-semibold text-primary">
                                                            {selectedItems.length} Class(es) Selected ({selectedItems[0].allocation_type.toUpperCase()})
                                                        </span>
                                                        <span className="badge bg-primary rounded-pill">
                                                            Total: {combinedSelectedStrength} Students
                                                        </span>
                                                    </div>
                                                    <input
                                                        type="text"
                                                        className="form-control form-control-sm"
                                                        placeholder="Optional group label (e.g., Combined IKS Batch)"
                                                        value={customGroupName}
                                                        onChange={(e) => setCustomGroupName(e.target.value)}
                                                    />
                                                </div>
                                            )}
                                            <div className="d-flex gap-2">
                                                {selectedItems.length > 0 && (
                                                    <button
                                                        type="button"
                                                        className="btn btn-sm btn-outline-secondary"
                                                        onClick={() => setSelectedKeys([])}
                                                        disabled={processing}
                                                    >
                                                        Clear
                                                    </button>
                                                )}
                                                <button
                                                    type="button"
                                                    className="btn btn-sm btn-primary flex-grow-1 fw-bold"
                                                    disabled={selectedItems.length < 2 || processing}
                                                    onClick={handleMerge}
                                                >
                                                    <i className="bi bi-layers-fill me-1"></i>
                                                    {processing ? 'Merging...' : `Merge Selected Subjects (${selectedItems.length})`}
                                                </button>
                                            </div>
                                        </div>
                                    </div>
                                </div>

                                <div className="col-lg-6">
                                    <div className="card border-0 shadow-sm h-100">
                                        <div className="card-header bg-white border-bottom fw-bold py-3 d-flex justify-content-between align-items-center">
                                            <div>
                                                Merged Subject Groups
                                                <div className="text-muted small fw-normal">Scheduled together in 1 time slot &amp; 1 room</div>
                                            </div>
                                            <span className="badge bg-primary-subtle text-primary border">{mergedGroups.length}</span>
                                        </div>
                                        <div className="card-body p-3" style={{ maxHeight: '530px', overflowY: 'auto' }}>
                                            {mergedGroups.length === 0 ? (
                                                <div className="text-center py-5 text-muted small">
                                                    No subjects merged in this session yet. Select 2+ classes on the left to create a Merged Subject group.
                                                </div>
                                            ) : (
                                                <div className="d-flex flex-column gap-3">
                                                    {mergedGroups.map((grp, idx) => (
                                                        <div key={grp.id} className="card border border-primary-subtle shadow-sm">
                                                            <div className="card-header bg-primary bg-opacity-10 py-2 px-3 d-flex justify-content-between align-items-center flex-wrap gap-2">
                                                                <div>
                                                                    <div className="fw-bold text-primary d-flex align-items-center gap-2 flex-wrap">
                                                                        <span><i className="bi bi-layers-fill me-1"></i>#{idx + 1} {grp.group_name || 'Merged Subject'}</span>
                                                                        <span className={`badge ${grp.allocation_type === 'lab' ? 'bg-info text-dark' : 'bg-primary'} rounded-pill`} style={{ fontSize: '0.64rem' }}>
                                                                            {grp.allocation_type.toUpperCase()}
                                                                        </span>
                                                                        <span className="badge bg-dark text-white rounded-pill" style={{ fontSize: '0.66rem' }}>
                                                                            Total: {grp.total_strength} Students
                                                                        </span>
                                                                    </div>
                                                                    <div className="small mt-1 d-flex flex-wrap gap-2 align-items-center">
                                                                        {grp.room_number ? (
                                                                            <span className="badge bg-success text-white">
                                                                                <i className="bi bi-door-open me-1"></i>
                                                                                Room: {grp.room_number}{grp.room_floor ? ` (${formatFloorShort(grp.room_floor)})` : ''} • {grp.room_building_name} (Cap: {grp.room_capacity})
                                                                            </span>
                                                                        ) : (
                                                                            <span className="badge bg-warning text-dark">
                                                                                Room Not Allotted — Assign in Smart Room Allocator
                                                                            </span>
                                                                        )}
                                                                        {grp.teacher_warning && (
                                                                            <span className="badge bg-danger bg-opacity-10 text-danger border border-danger">
                                                                                <i className="bi bi-exclamation-triangle me-1"></i>Different Teachers Assigned
                                                                            </span>
                                                                        )}
                                                                    </div>
                                                                </div>
                                                                <button
                                                                    type="button"
                                                                    className="btn btn-xs btn-outline-danger py-1 px-2"
                                                                    style={{ fontSize: '0.74rem' }}
                                                                    disabled={processing}
                                                                    onClick={() => handleUnmergeGroup(grp.id)}
                                                                >
                                                                    Unmerge All
                                                                </button>
                                                            </div>
                                                            <ul className="list-group list-group-flush">
                                                                {(grp.items || []).map(it => (
                                                                    <li key={it.item_id} className="list-group-item py-2 px-3 d-flex justify-content-between align-items-center gap-2">
                                                                        <div>
                                                                            <div className="fw-semibold small text-dark">
                                                                                {formatClassTitle(it)}
                                                                                <span className="text-muted ms-2">• {it.subject_name} ({it.subject_code})</span>
                                                                            </div>
                                                                            <div className="d-flex flex-wrap gap-1 mt-1">
                                                                                <span className="badge bg-info-subtle text-info-emphasis" style={{ fontSize: '0.68rem' }}>
                                                                                    Strength: {it.student_strength || 0}
                                                                                </span>
                                                                                {it.department_short_code && (
                                                                                    <span className="badge bg-light text-secondary border" style={{ fontSize: '0.68rem' }}>
                                                                                        {it.department_short_code}
                                                                                    </span>
                                                                                )}
                                                                                {it.teacher_name && (
                                                                                    <span className="badge bg-success-subtle text-success" style={{ fontSize: '0.68rem' }}>
                                                                                        {it.teacher_short_name || it.teacher_name}
                                                                                    </span>
                                                                                )}
                                                                            </div>
                                                                        </div>
                                                                        <button
                                                                            type="button"
                                                                            className="btn btn-sm btn-outline-danger py-0 px-2"
                                                                            style={{ fontSize: '0.72rem' }}
                                                                            disabled={processing}
                                                                            onClick={() => handleUnlinkItem(it.item_id)}
                                                                        >
                                                                            Unlink
                                                                        </button>
                                                                    </li>
                                                                ))}
                                                            </ul>
                                                        </div>
                                                    ))}
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                </div>
                            </div>
                        )}
                    </div>
                    <div className="modal-footer bg-white border-top">
                        <button type="button" className="btn btn-secondary btn-sm" onClick={onClose} disabled={processing}>Close</button>
                    </div>
                </div>
            </div>
        </div>
    );
};

export default MergeSubjectsModal;
