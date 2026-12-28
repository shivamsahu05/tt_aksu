import React, { useState, useEffect, useMemo } from 'react';
import { toast } from 'react-toastify';
import Swal from 'sweetalert2';
import api from '../../utils/api';

const UnassignedWorkloadsModal = ({ show, onHide, selectedSession, selectedDepartment, onAssign }) => {
    const [workloads, setWorkloads] = useState([]);
    const [loading, setLoading] = useState(false);
    const [teachers, setTeachers] = useState([]);
    const [systemTeachers, setSystemTeachers] = useState([]);
    const [allCampusTeachers, setAllCampusTeachers] = useState(false);
    const [teachersLoading, setTeachersLoading] = useState(false);
    const [selectedTeachers, setSelectedTeachers] = useState({});
    const [suggestionsLoading, setSuggestionsLoading] = useState({});
    const [suggestions, setSuggestions] = useState({});
    const [assigning, setAssigning] = useState(false);
    const [expandedId, setExpandedId] = useState(null);
    const [searchTerm, setSearchTerm] = useState('');

    useEffect(() => {
        if (show && selectedSession) {
            setSuggestions({});
            setExpandedId(null);
            fetchUnassigned();
            fetchTeachers(allCampusTeachers);
        }
    }, [show, selectedSession, selectedDepartment]);

    const fetchUnassigned = async () => {
        setLoading(true);
        try {
            const url = selectedDepartment
                ? `/timetable/unassigned?session_id=${selectedSession}&department_id=${selectedDepartment}`
                : `/timetable/unassigned?session_id=${selectedSession}`;
            const res = await api.get(url);
            if (res.data.success) {
                const list = res.data.data || [];
                setWorkloads(list);
                // Seed selectedTeachers with currently allocated teachers while keeping user selections for missing-faculty items
                setSelectedTeachers(prev => {
                    const next = { ...prev };
                    list.forEach(w => {
                        if (w.teacher_id) {
                            next[w.id] = String(w.teacher_id);
                        }
                    });
                    return next;
                });
            }
        } catch {
            toast.error('Failed to load unassigned workloads');
        } finally {
            setLoading(false);
        }
    };

    const fetchTeachers = async (loadAllCampus = false) => {
        setTeachersLoading(true);
        try {
            const params = new URLSearchParams({ session_id: selectedSession });
            if (!loadAllCampus && selectedDepartment && selectedDepartment !== 'all') {
                params.set('department_id', selectedDepartment);
            }
            const [res, sysRes] = await Promise.all([
                api.get(`/allocations/teachers-workload?${params.toString()}`),
                api.get('/teachers/system').catch(() => ({ data: { success: false, data: [] } }))
            ]);
            if (res.data.success) {
                const list = (res.data.data || []).slice().sort((a, b) =>
                    String(a.full_name || '').localeCompare(String(b.full_name || ''))
                );
                setTeachers(list);
            }
            if (sysRes.data?.success) {
                setSystemTeachers((sysRes.data.data || []).filter(t => String(t.full_name || '').trim().toLowerCase() === 'online'));
            }
        } catch (error) {
            console.error('Failed to fetch teachers list', error);
        } finally {
            setTeachersLoading(false);
        }
    };

    const handleToggleAllCampus = () => {
        const nextVal = !allCampusTeachers;
        setAllCampusTeachers(nextVal);
        fetchTeachers(nextVal);
    };

    const getEffectiveTeacherId = (workload) => {
        const picked = selectedTeachers[workload.id];
        if (picked !== undefined && picked !== '') return picked;
        return workload.teacher_id ? String(workload.teacher_id) : '';
    };

    const handleSelectTeacher = (workload, teacherId) => {
        setSelectedTeachers(prev => ({ ...prev, [workload.id]: teacherId }));
        // If suggestions were already fetched for this workload, refresh them immediately for the new faculty selection
        if (suggestions[workload.id] !== undefined) {
            handleFindSlots(workload, teacherId);
        }
    };

    const [includeAllSlots, setIncludeAllSlots] = useState({});

    const handleFindSlots = async (workload, overrideTeacherId = undefined, overrideIncludeAll = undefined) => {
        const effectiveTeacherId = overrideTeacherId !== undefined
            ? overrideTeacherId
            : getEffectiveTeacherId(workload);
        const wantAll = overrideIncludeAll !== undefined
            ? overrideIncludeAll
            : Boolean(includeAllSlots[workload.id]);

        setSuggestionsLoading(prev => ({ ...prev, [workload.id]: true }));
        try {
            const params = new URLSearchParams({
                session_id: selectedSession,
                section_id: workload.section_id,
                subject_id: workload.subject_id,
                allocation_type: workload.allocation_type
            });
            if (effectiveTeacherId) {
                params.set('teacher_id', effectiveTeacherId);
            }
            if (wantAll) {
                params.set('include_all', '1');
            }
            const res = await api.get(`/timetable/suggestions?${params.toString()}`);
            if (res.data.success) {
                setSuggestions(prev => ({
                    ...prev,
                    [workload.id]: {
                        items: res.data.data || [],
                        meta: res.data.meta || null,
                        checkedTeacherId: effectiveTeacherId || null
                    }
                }));
            }
        } catch (error) {
            toast.error(error.response?.data?.message || 'Failed to find suggestions');
        } finally {
            setSuggestionsLoading(prev => ({ ...prev, [workload.id]: false }));
        }
    };

    const handleAssign = async (workload, suggestion) => {
        if (suggestion.displaces_online) {
            const conf = await Swal.fire({
                title: 'Online Class Scheduled Here!',
                text: `"${suggestion.displaces_online.subject_name} (${suggestion.displaces_online.subject_code})" is running as an Online (Virtual) class in this slot. Do you want to forcefully replace it? The replaced Online subject will return to Unassigned Workloads.`,
                icon: 'warning',
                showCancelButton: true,
                confirmButtonColor: '#d97706',
                confirmButtonText: 'Yes, Force Replace & Schedule'
            });
            if (!conf.isConfirmed) return;
        }

        const effectiveTeacherId = getEffectiveTeacherId(workload);
        const bookWithoutTeacher = !effectiveTeacherId;
        const isOnlineVirtual = systemTeachers.some(st => Number(st.id) === Number(effectiveTeacherId));

        setAssigning(true);
        try {
            const slotIds = (workload.allocation_type === 'lab' && suggestion.slot2)
                ? [suggestion.slot1.id, suggestion.slot2.id]
                : [suggestion.slot1.id];

            const needsAllocationUpdate = !bookWithoutTeacher && Boolean(
                workload.missing_teacher || Number(effectiveTeacherId) !== Number(workload.teacher_id)
            );

            await api.post('/timetable', {
                session_id: selectedSession,
                section_id: workload.section_id,
                subject_id: workload.subject_id,
                teacher_id: bookWithoutTeacher ? null : Number(effectiveTeacherId),
                book_without_teacher: bookWithoutTeacher,
                is_online: isOnlineVirtual && !suggestion.room?.id ? 1 : (workload.is_online || 0),
                room_id: suggestion.room?.id || null,
                day_id: suggestion.day.id,
                time_slot_id: suggestion.slot1.id,
                time_slot_ids: slotIds,
                allocation_type: workload.allocation_type,
                assign_allocation: needsAllocationUpdate,
                replace_utility: Boolean(suggestion.replaces_utility),
                replace_entry_ids: suggestion.displaces_online?.ids || [],
                allow_same_day: Boolean(suggestion.is_same_day_repeat)
            });

            toast.success(
                bookWithoutTeacher
                    ? 'Slot booked without faculty (Class Teacher TBA — edit anytime to assign faculty)!'
                    : (needsAllocationUpdate
                        ? 'Faculty assigned and timetable slot scheduled!'
                        : 'Subject slot scheduled successfully!')
            );
            setSuggestions(prev => {
                const next = { ...prev };
                delete next[workload.id];
                return next;
            });
            await fetchUnassigned();
            fetchTeachers(allCampusTeachers);
            if (onAssign) onAssign();
        } catch (error) {
            toast.error(error.response?.data?.message || 'Failed to assign slot');
        } finally {
            setAssigning(false);
        }
    };

    const handleUnbookSlot = async (workload, bookedSlot) => {
        setAssigning(true);
        try {
            await api.delete(`/timetable/${bookedSlot.id}`);
            toast.success('Booked slot removed from timetable.');
            setSuggestions(prev => {
                const next = { ...prev };
                delete next[workload.id];
                return next;
            });
            await fetchUnassigned();
            fetchTeachers(allCampusTeachers);
            if (onAssign) onAssign();
        } catch (error) {
            toast.error(error.response?.data?.message || 'Failed to unbook slot');
        } finally {
            setAssigning(false);
        }
    };

    const handleToggleHideBookedSlot = async (bookedSlot) => {
        setAssigning(true);
        try {
            await api.patch(`/timetable/${bookedSlot.id}/toggle-hidden`, { is_hidden: !bookedSlot.is_hidden });
            toast.success(bookedSlot.is_hidden ? 'Slot is now visible in reports.' : 'Slot hidden from reports (still visible on grid).');
            await fetchUnassigned();
            if (onAssign) onAssign();
        } catch (error) {
            toast.error(error.response?.data?.message || 'Failed to update visibility');
        } finally {
            setAssigning(false);
        }
    };

    const filteredWorkloads = useMemo(() => {
        const q = searchTerm.trim().toLowerCase();
        if (!q) return workloads;
        return workloads.filter(w =>
            `${w.subject_name} ${w.subject_code} ${w.program_name} ${w.semester} ${w.section_name} ${w.teacher_name}`
                .toLowerCase()
                .includes(q)
        );
    }, [workloads, searchTerm]);

    const missingTeacherCount = workloads.filter(w => w.missing_teacher).length;
    const assignedMissingSlotsCount = workloads.length - missingTeacherCount;

    if (!show) return null;

    return (
        <div className="modal fade show d-block" style={{ backgroundColor: 'rgba(0,0,0,0.5)' }} tabIndex="-1">
            <div className="modal-dialog modal-lg modal-dialog-centered modal-dialog-scrollable">
                <div className="modal-content shadow-lg border-0">
                    <div className="modal-header bg-light">
                        <h5 className="modal-title text-primary fw-bold">
                            <i className="bi bi-magic me-2"></i> Unassigned Workloads & Suggestions
                        </h5>
                        <button type="button" className="btn-close" onClick={onHide}></button>
                    </div>

                    <div className="modal-body bg-light p-4">
                        <p className="text-muted mb-3 small">
                            Active class subjects (including selected electives) that are missing a faculty or missing scheduled slots appear below. You can inspect free class/room slots directly, pick a faculty member to assign & schedule in one step, or schedule newly allocated subjects.
                        </p>

                        {!loading && workloads.length > 0 && (
                            <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
                                <div className="d-flex flex-wrap gap-2">
                                    <span className="badge bg-primary-subtle text-primary border border-primary-subtle px-2 py-1">
                                        Total Pending: {workloads.length}
                                    </span>
                                    {assignedMissingSlotsCount > 0 && (
                                        <span className="badge bg-danger-subtle text-danger border border-danger-subtle px-2 py-1">
                                            Faculty Assigned (Missing Slots): {assignedMissingSlotsCount}
                                        </span>
                                    )}
                                    {missingTeacherCount > 0 && (
                                        <span className="badge bg-secondary-subtle text-dark border px-2 py-1">
                                            Needs Faculty: {missingTeacherCount}
                                        </span>
                                    )}
                                </div>
                                <div className="input-group input-group-sm" style={{ maxWidth: '250px' }}>
                                    <span className="input-group-text bg-white"><i className="bi bi-search"></i></span>
                                    <input
                                        type="text"
                                        className="form-control"
                                        placeholder="Filter subject, class, faculty..."
                                        value={searchTerm}
                                        onChange={(e) => setSearchTerm(e.target.value)}
                                    />
                                </div>
                            </div>
                        )}

                        {loading ? (
                            <div className="text-center py-5">
                                <div className="spinner-border text-primary" role="status">
                                    <span className="visually-hidden">Loading...</span>
                                </div>
                                <p className="mt-3 text-muted">Scanning active subjects & allocations...</p>
                            </div>
                        ) : workloads.length === 0 ? (
                            <div className="text-center py-5 bg-white rounded border border-success">
                                <i className="bi bi-check-circle-fill text-success fs-1 d-block mb-3"></i>
                                <h5>All workloads are scheduled!</h5>
                                <p className="text-muted">No unassigned active subjects found for this session/department.</p>
                            </div>
                        ) : filteredWorkloads.length === 0 ? (
                            <div className="text-center py-4 bg-white rounded border">
                                <p className="text-muted mb-0">No workloads match "{searchTerm}".</p>
                            </div>
                        ) : (
                            <div className="accordion">
                                {filteredWorkloads.map((w) => {
                                    const isExpanded = expandedId === w.id;
                                    const chosenTeacherId = getEffectiveTeacherId(w);
                                    const chosenTeacherObj = chosenTeacherId
                                        ? teachers.find(t => String(t.id) === String(chosenTeacherId))
                                        : null;
                                    const suggState = suggestions[w.id];
                                    const missingCount = Math.max(0, (w.effective_required || 0) - (w.scheduled_count || 0));

                                    return (
                                        <div key={w.id} className="accordion-item mb-3 border rounded shadow-sm overflow-hidden">
                                            <h2 className="accordion-header">
                                                <button
                                                    className={`accordion-button ${!isExpanded ? 'collapsed' : ''}`}
                                                    type="button"
                                                    onClick={() => setExpandedId(isExpanded ? null : w.id)}
                                                >
                                                    <div className="d-flex w-100 justify-content-between align-items-center pe-3 gap-2">
                                                        <div>
                                                            <div className="fw-bold text-dark d-flex align-items-center gap-2 flex-wrap">
                                                                <span>{w.subject_name} ({w.subject_code})</span>
                                                                {Number(w.is_elective) === 1 && (
                                                                    <span className="badge bg-info-subtle text-info-emphasis border border-info-subtle" style={{ fontSize: '0.68rem' }}>
                                                                        Elective
                                                                    </span>
                                                                )}
                                                            </div>
                                                            <div className="small text-muted mt-1">
                                                                <i className="bi bi-person-badge me-1"></i>
                                                                <span className={!w.missing_teacher ? '' : 'text-danger fw-semibold'}>
                                                                    {w.teacher_name}
                                                                </span>
                                                                {' • '}
                                                                <i className="bi bi-mortarboard me-1"></i> {w.program_name} {w.semester} ({w.section_name})
                                                                {w.scheduled_count > 0 && (
                                                                    <span className="ms-2 text-secondary">
                                                                        ({w.scheduled_count}/{w.effective_required} scheduled)
                                                                    </span>
                                                                )}
                                                            </div>
                                                        </div>
                                                        <div className="text-end d-flex align-items-center gap-2 flex-shrink-0">
                                                            <span className={`badge ${w.allocation_type === 'lab' ? 'bg-warning text-dark' : 'bg-info text-dark'}`}>
                                                                {w.allocation_type.toUpperCase()}
                                                            </span>
                                                            {w.booked_tba_count > 0 && (
                                                                <span className="badge bg-warning-subtle text-dark border border-warning">
                                                                    {w.booked_tba_count}/{w.effective_required} Booked (TBA)
                                                                </span>
                                                            )}
                                                            {w.missing_teacher ? (
                                                                <span className="badge bg-secondary">Needs Faculty</span>
                                                            ) : (
                                                                <span className="badge bg-danger">
                                                                    Missing {missingCount} slot{missingCount !== 1 ? 's' : ''}
                                                                </span>
                                                            )}
                                                        </div>
                                                    </div>
                                                </button>
                                            </h2>

                                            {isExpanded && (
                                                <div className="accordion-collapse collapse show bg-white">
                                                    <div className="accordion-body">
                                                        {Array.isArray(w.booked_slots) && w.booked_slots.length > 0 && (
                                                            <div className="p-3 mb-3 rounded border border-warning bg-warning bg-opacity-10">
                                                                <div className="fw-semibold small text-dark mb-2 d-flex align-items-center justify-content-between flex-wrap gap-2">
                                                                    <span>
                                                                        <i className="bi bi-calendar-check me-1 text-warning"></i>
                                                                        Currently Booked Slots ({w.booked_slots.length})
                                                                    </span>
                                                                    <span className="text-muted fw-normal" style={{ fontSize: '0.75rem' }}>
                                                                        Shown on timetable in amber dashed highlight • Hide or Unbook anytime
                                                                    </span>
                                                                </div>
                                                                <div className="d-flex flex-column gap-2">
                                                                    {w.booked_slots.map((bs) => (
                                                                        <div
                                                                            key={bs.id}
                                                                            className="d-flex justify-content-between align-items-center bg-white border rounded px-3 py-2 gap-2 flex-wrap"
                                                                            style={{ opacity: bs.is_hidden ? 0.65 : 1 }}
                                                                        >
                                                                            <div className="small">
                                                                                <span className="fw-bold text-dark me-2">{bs.day_name}</span>
                                                                                <span className="text-muted me-2">
                                                                                    {String(bs.start_time || '').slice(0, 5)} - {String(bs.end_time || '').slice(0, 5)}
                                                                                </span>
                                                                                {bs.room_number && (
                                                                                    <span className="badge bg-light text-dark border me-2">
                                                                                        Room {bs.room_number}
                                                                                    </span>
                                                                                )}
                                                                                {bs.is_tba ? (
                                                                                    <span className="badge bg-warning text-dark">
                                                                                        Faculty TBA
                                                                                    </span>
                                                                                ) : (
                                                                                    <span className="badge bg-primary-subtle text-primary border border-primary-subtle">
                                                                                        {bs.teacher_name}
                                                                                    </span>
                                                                                )}
                                                                                {bs.is_hidden && (
                                                                                    <span className="badge bg-secondary ms-2">
                                                                                        <i className="bi bi-eye-slash me-1"></i>Hidden
                                                                                    </span>
                                                                                )}
                                                                            </div>
                                                                            <div className="d-flex gap-1">
                                                                                <button
                                                                                    type="button"
                                                                                    className={`btn btn-xs py-1 px-2 small ${bs.is_hidden ? 'btn-outline-success' : 'btn-outline-warning text-dark'}`}
                                                                                    onClick={() => handleToggleHideBookedSlot(bs)}
                                                                                    disabled={assigning}
                                                                                    title={bs.is_hidden ? 'Show in reports & timetable' : 'Hide from reports'}
                                                                                >
                                                                                    <i className={`bi ${bs.is_hidden ? 'bi-eye' : 'bi-eye-slash'} me-1`}></i>
                                                                                    {bs.is_hidden ? 'Show' : 'Hide'}
                                                                                </button>
                                                                                <button
                                                                                    type="button"
                                                                                    className="btn btn-xs py-1 px-2 small btn-outline-danger"
                                                                                    onClick={() => handleUnbookSlot(w, bs)}
                                                                                    disabled={assigning}
                                                                                    title="Unbook / Remove this slot from timetable"
                                                                                >
                                                                                    <i className="bi bi-x-circle me-1"></i>Unbook
                                                                                </button>
                                                                            </div>
                                                                        </div>
                                                                    ))}
                                                                </div>
                                                            </div>
                                                        )}

                                                        {w.missing_teacher && (
                                                            <div className="p-3 mb-3 rounded border bg-light">
                                                                <div className="d-flex justify-content-between align-items-center mb-2 flex-wrap gap-2">
                                                                    <label className="form-label mb-0 fw-semibold small text-dark">
                                                                        <i className="bi bi-person-plus me-1 text-primary"></i>
                                                                        Select Faculty to Check Availability &amp; Assign (optional for preview)
                                                                    </label>
                                                                    {selectedDepartment && selectedDepartment !== 'all' && (
                                                                        <button
                                                                            type="button"
                                                                            className={`btn btn-xs py-0 px-2 small ${allCampusTeachers ? 'btn-primary' : 'btn-outline-secondary'}`}
                                                                            style={{ fontSize: '0.75rem' }}
                                                                            onClick={handleToggleAllCampus}
                                                                            disabled={teachersLoading}
                                                                        >
                                                                            {allCampusTeachers ? 'Showing All Depts' : 'Include Other Depts'}
                                                                        </button>
                                                                    )}
                                                                </div>
                                                                <select
                                                                    className="form-select form-select-sm"
                                                                    value={chosenTeacherId}
                                                                    onChange={(e) => handleSelectTeacher(w, e.target.value)}
                                                                    disabled={teachersLoading || assigning}
                                                                >
                                                                    <option value="">— Book Without Faculty (Class Teacher / Assign Later via Edit) —</option>
                                                                    {systemTeachers.length > 0 && (
                                                                        <optgroup label="Virtual Mode (No Faculty Workload Credit)">
                                                                            {systemTeachers.map(st => (
                                                                                <option key={st.id} value={String(st.id)}>
                                                                                    {st.full_name} — Virtual / Online Class (No Faculty Credit, Concurrent Slots Allowed)
                                                                                </option>
                                                                            ))}
                                                                        </optgroup>
                                                                    )}
                                                                    <optgroup label="Faculty Members">
                                                                        {teachers.map(t => (
                                                                            <option key={t.id} value={String(t.id)}>
                                                                                {t.full_name} ({t.short_name})
                                                                                {t.designation ? ` — ${t.designation}` : ''}
                                                                                {allCampusTeachers && t.department_name ? ` [${t.department_name}]` : ''}
                                                                                {` • ${Number(t.subject_count || 0)} subj (${Number(t.total_theory_credits || 0)}T/${Number(t.total_lab_credits || 0)}L)`}
                                                                            </option>
                                                                        ))}
                                                                    </optgroup>
                                                                </select>
                                                            </div>
                                                        )}

                                                        <div className="d-flex justify-content-between align-items-center mb-3 flex-wrap gap-2">
                                                            <span className="fw-bold text-primary">
                                                                Smart Suggestions
                                                                {chosenTeacherObj && w.missing_teacher && (
                                                                    <span className="ms-2 badge bg-primary-subtle text-primary fw-normal">
                                                                        Checking for {chosenTeacherObj.short_name || chosenTeacherObj.full_name}
                                                                    </span>
                                                                )}
                                                            </span>
                                                            <button
                                                                className="btn btn-outline-primary btn-sm"
                                                                onClick={() => handleFindSlots(w)}
                                                                disabled={suggestionsLoading[w.id]}
                                                                title={chosenTeacherId ? 'Find conflict-free slots for selected faculty' : 'Preview class & room free slots'}
                                                            >
                                                                {suggestionsLoading[w.id] ? (
                                                                    <span className="spinner-border spinner-border-sm me-1" role="status" aria-hidden="true"></span>
                                                                ) : (
                                                                    <i className="bi bi-search me-1"></i>
                                                                )}
                                                                {chosenTeacherId ? 'Find Conflict-Free Slots' : 'Find Free Class Slots'}
                                                            </button>
                                                        </div>

                                                        {suggState && !suggState.checkedTeacherId && suggState.items.length > 0 && (
                                                            <div className="alert alert-info py-2 mb-3 small d-flex justify-content-between align-items-center flex-wrap gap-2">
                                                                <span>
                                                                    <i className="bi bi-info-circle me-2"></i>
                                                                    Showing <strong>Monday–Saturday</strong> boundary/adjacent free slots for this class &amp; room. Click <strong>Book Slot (Faculty Later)</strong> to reserve now and assign a teacher later via Edit, or select a faculty above.
                                                                </span>
                                                            </div>
                                                        )}

                                                        {suggState && suggState.meta && suggState.meta.total_count > suggState.meta.boundary_count && (
                                                            <div className="d-flex justify-content-end mb-2">
                                                                <button
                                                                    type="button"
                                                                    className="btn btn-link btn-sm p-0 text-decoration-none"
                                                                    onClick={() => {
                                                                        const nextVal = !includeAllSlots[w.id];
                                                                        setIncludeAllSlots(prev => ({ ...prev, [w.id]: nextVal }));
                                                                        handleFindSlots(w, undefined, nextVal);
                                                                    }}
                                                                >
                                                                    {includeAllSlots[w.id]
                                                                        ? 'Show First / Last / Gap Slots Only'
                                                                        : `Include ${suggState.meta.total_count - suggState.meta.boundary_count} non-adjacent / other day slots`}
                                                                </button>
                                                            </div>
                                                        )}

                                                        {suggState && (
                                                            suggState.items.length === 0 ? (
                                                                <div className="alert alert-warning py-2 mb-0">
                                                                    <i className="bi bi-exclamation-triangle me-2"></i>
                                                                    {suggState.checkedTeacherId
                                                                        ? 'No conflict-free slots could be found. The selected faculty or class might be busy, or no matching room is free.'
                                                                        : 'No free class + room slots could be found for this batch.'}
                                                                </div>
                                                            ) : (
                                                                <ul className="list-group list-group-flush border rounded">
                                                                    {suggState.items.slice(0, 30).map((sug, i) => (
                                                                        <li key={i} className="list-group-item d-flex justify-content-between align-items-center py-3 gap-2">
                                                                            <div>
                                                                                <div className="fw-bold text-dark d-flex align-items-center gap-2 flex-wrap">
                                                                                    <span><i className="bi bi-calendar-event me-2 text-primary"></i>{sug.day.name}</span>
                                                                                    {sug.slot_position && (
                                                                                        <span
                                                                                            className={`badge rounded-pill ${sug.is_same_day_repeat ? (sug.is_same_day_consecutive ? 'text-white' : 'bg-warning-subtle text-dark') : (sug.replaces_utility ? 'bg-info text-dark' : 'bg-light text-secondary border')}`}
                                                                                            style={sug.is_same_day_repeat && sug.is_same_day_consecutive ? { backgroundColor: '#4f46e5', fontSize: '0.7rem' } : { fontSize: '0.7rem' }}
                                                                                        >
                                                                                            {sug.slot_position}
                                                                                        </span>
                                                                                    )}
                                                                                    {sug.displaces_online && (
                                                                                        <span className="badge bg-warning text-dark rounded-pill" style={{ fontSize: '0.7rem' }} title="Online class running here — will prompt to replace">
                                                                                            <i className="bi bi-wifi me-1"></i>Online: {sug.displaces_online.subject_code} (Alert)
                                                                                        </span>
                                                                                    )}
                                                                                    {sug.preference_match && (
                                                                                        <span
                                                                                            className="badge rounded-pill"
                                                                                            style={{
                                                                                                backgroundColor: (sug.preference_match === 'preferred_lab' || sug.preference_match === 'preferred_lab_1slot') ? '#f3e8ff' : sug.preference_match === 'preferred_theory' ? '#eef2ff' : '#dcfce7',
                                                                                                color: (sug.preference_match === 'preferred_lab' || sug.preference_match === 'preferred_lab_1slot') ? '#7c3aed' : sug.preference_match === 'preferred_theory' ? '#4f46e5' : '#15803d',
                                                                                                fontSize: '0.7rem'
                                                                                            }}
                                                                                        >
                                                                                            {sug.preference_match === 'preferred_lab_1slot' ? 'Lab Preferred (1-Slot)' : sug.preference_match === 'preferred_lab' ? 'Lab Preferred' : sug.preference_match === 'preferred_theory' ? 'Theory Preferred' : 'Preferred'}
                                                                                        </span>
                                                                                    )}
                                                                                    {sug.relaxed_note && (
                                                                                        <span className="badge bg-warning text-dark rounded-pill" style={{ fontSize: '0.7rem' }}>
                                                                                            <i className="bi bi-exclamation-circle me-1"></i>{sug.relaxed_note}
                                                                                        </span>
                                                                                    )}
                                                                                </div>
                                                                                <div className="small text-muted mt-1">
                                                                                    <i className="bi bi-clock me-1"></i>
                                                                                    {w.allocation_type === 'theory' || !sug.slot2
                                                                                        ? `${sug.slot1.start_time.slice(0, 5)} - ${sug.slot1.end_time.slice(0, 5)}${w.allocation_type === 'lab' ? ' (1-Slot Lab)' : ''}`
                                                                                        : `${sug.slot1.start_time.slice(0, 5)} - ${sug.slot2.end_time.slice(0, 5)} (Consecutive)`
                                                                                    }
                                                                                    <span className="ms-3"><i className="bi bi-geo-alt me-1"></i> Room {sug.room.room_number}</span>
                                                                                </div>
                                                                            </div>
                                                                            <button
                                                                                className={`btn btn-sm flex-shrink-0 ${chosenTeacherId ? 'btn-success' : 'btn-outline-success'}`}
                                                                                onClick={() => handleAssign(w, sug)}
                                                                                disabled={assigning}
                                                                                title={chosenTeacherId ? 'Assign faculty and place slot' : 'Book this slot without faculty (Class Teacher TBA — edit later)'}
                                                                            >
                                                                                {assigning ? (
                                                                                    <span className="spinner-border spinner-border-sm" role="status" aria-hidden="true"></span>
                                                                                ) : (
                                                                                    chosenTeacherId
                                                                                        ? (w.missing_teacher ? 'Assign Faculty & Place' : 'Assign Here')
                                                                                        : 'Book Slot (Faculty Later)'
                                                                                )}
                                                                            </button>
                                                                        </li>
                                                                    ))}
                                                                    {suggState.items.length > 30 && (
                                                                        <li className="list-group-item text-center text-muted small bg-light">
                                                                            And {suggState.items.length - 30} more options available...
                                                                        </li>
                                                                    )}
                                                                </ul>
                                                            )
                                                        )}
                                                    </div>
                                                </div>
                                            )}
                                        </div>
                                    );
                                })}
                            </div>
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
};

export default UnassignedWorkloadsModal;
