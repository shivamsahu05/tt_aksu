import React, { useMemo, useState } from 'react';
import api from '../../utils/api';
import { toast } from 'react-toastify';
import { formatFloorShort } from '../../utils/roomsExcelExport';

const formatItemSectionLabel = (it) => {
    const prefix = it.term_type === 'yearly' ? `Year ${it.semester}` : it.semester;
    const secStr = String(it.section_name || '').trim().toUpperCase();
    const showSec = secStr && !(Number(it.total_sections) === 1 && secStr === 'A');
    const mapSec = (s) => (s.length === 1 && s >= 'A' && s <= 'Z' ? `B${s.charCodeAt(0) - 64}` : s);
    return `${prefix || ''} ${it.program_name || ''}${showSec ? ` ${mapSec(secStr)}` : ''}`.trim();
};

const MergedSubjectsRoomCard = ({
    mergedSubjectGroups = [],
    allCampusRooms = [],
    selectedMergedSubjRooms = {},
    setSelectedMergedSubjRooms,
    selectedBuilding = 'all',
    onSaved = null,
}) => {
    const [savingLocal, setSavingLocal] = useState(false);

    const eligibleCampusRooms = useMemo(() => {
        return [...allCampusRooms].sort((a, b) => {
            const bldgPriorityA = (selectedBuilding && selectedBuilding !== 'all' && String(a.building_id) === String(selectedBuilding)) ? 0 : 1;
            const bldgPriorityB = (selectedBuilding && selectedBuilding !== 'all' && String(b.building_id) === String(selectedBuilding)) ? 0 : 1;
            if (bldgPriorityA !== bldgPriorityB) return bldgPriorityA - bldgPriorityB;
            const bCmp = String(a.building_name || '').localeCompare(String(b.building_name || ''), undefined, { numeric: true, sensitivity: 'base' });
            if (bCmp !== 0) return bCmp;
            return String(a.room_number || '').localeCompare(String(b.room_number || ''), undefined, { numeric: true, sensitivity: 'base' });
        });
    }, [allCampusRooms, selectedBuilding]);

    const getGroupRoomOptions = (allocType) => {
        const isLab = String(allocType || 'theory').toLowerCase() === 'lab';
        return eligibleCampusRooms.filter(r => (
            isLab ? (r.room_type === 'lab' || r.room_type === 'both') : (r.room_type !== 'lab' || r.room_type === 'both')
        ));
    };

    const handleSaveMergedRoomsOnly = async () => {
        if (!mergedSubjectGroups.length) return;
        try {
            setSavingLocal(true);
            const allocations = mergedSubjectGroups.map(grp => {
                const val = selectedMergedSubjRooms[grp.id] !== undefined
                    ? selectedMergedSubjRooms[grp.id]
                    : (grp.room_id ? String(grp.room_id) : 'none');
                return {
                    group_id: grp.id,
                    room_id: (val && val !== 'none') ? Number(val) : null
                };
            });
            const res = await api.post('/subjects/merged-groups/save-rooms', { allocations });
            if (res.data?.success) {
                toast.success('Merged subject room allotments saved!');
                if (onSaved) onSaved();
            }
        } catch (error) {
            toast.error(error.response?.data?.message || 'Failed to save merged subject rooms');
        } finally {
            setSavingLocal(false);
        }
    };

    if (!mergedSubjectGroups || mergedSubjectGroups.length === 0) {
        return null;
    }

    return (
        <div className="card border-0 shadow-sm mt-4" id="merged-subjects-room-section">
            <div className="card-header bg-white py-3 d-flex justify-content-between align-items-center flex-wrap gap-2">
                <div>
                    <h5 className="fw-bold mb-0 d-flex align-items-center gap-2">
                        <i className="bi bi-layers-half text-primary"></i>
                        Merged Subjects Room Allotment
                        <span className="badge bg-primary bg-opacity-10 text-primary rounded-pill">
                            {mergedSubjectGroups.length}
                        </span>
                    </h5>
                    <div className="small text-muted">
                        Combined classes merged for a single subject — pick any Classroom or Lab across any campus Building (total strength shown automatically).
                    </div>
                </div>
                <button
                    type="button"
                    className="btn btn-primary btn-sm rounded-pill px-3 fw-semibold shadow-sm"
                    disabled={savingLocal}
                    onClick={handleSaveMergedRoomsOnly}
                >
                    <i className="bi bi-save me-1"></i>
                    {savingLocal ? 'Saving...' : 'Save Merged Subject Rooms'}
                </button>
            </div>
            <div className="card-body p-0">
                <div className="table-responsive">
                    <table className="table table-hover align-middle mb-0">
                        <thead className="bg-light text-muted small text-uppercase">
                            <tr>
                                <th className="px-4 py-3" style={{ width: '50px' }}>#</th>
                                <th className="py-3">Merged Subject &amp; Classes</th>
                                <th className="py-3 text-center" style={{ width: '160px' }}>Combined Strength</th>
                                <th className="px-4 py-3" style={{ minWidth: '340px' }}>Allotted Room (Any Building)</th>
                            </tr>
                        </thead>
                        <tbody>
                            {mergedSubjectGroups.map((grp, idx) => {
                                const curRoomVal = selectedMergedSubjRooms[grp.id] !== undefined
                                    ? String(selectedMergedSubjRooms[grp.id])
                                    : (grp.room_id ? String(grp.room_id) : 'none');
                                const options = getGroupRoomOptions(grp.allocation_type);
                                const selectedRoomObj = (curRoomVal && curRoomVal !== 'none')
                                    ? allCampusRooms.find(r => String(r.id) === String(curRoomVal))
                                    : null;
                                const capOk = !selectedRoomObj || Number(selectedRoomObj.capacity) === 0 || Number(selectedRoomObj.capacity) >= Number(grp.total_strength || 0);
                                const isLab = grp.allocation_type === 'lab';

                                return (
                                    <tr key={grp.id}>
                                        <td className="px-4 text-muted fw-medium">{idx + 1}</td>
                                        <td>
                                            <div className="fw-bold text-dark d-flex align-items-center gap-2 flex-wrap">
                                                <span>{grp.group_name || 'Merged Subject'}</span>
                                                <span className={`badge ${isLab ? 'bg-info text-dark' : 'bg-primary'} rounded-pill`} style={{ fontSize: '0.68rem' }}>
                                                    {String(grp.allocation_type || 'theory').toUpperCase()}
                                                </span>
                                            </div>
                                            <div className="d-flex flex-wrap gap-1 mt-1">
                                                {(grp.items || []).map(it => (
                                                    <span
                                                        key={it.item_id}
                                                        className="badge bg-light text-dark border"
                                                        style={{ fontSize: '0.72rem' }}
                                                    >
                                                        {formatItemSectionLabel(it)}
                                                        <span className="text-primary ms-1">({it.student_strength || 0})</span>
                                                        {it.department_short_code && <span className="text-muted ms-1">[{it.department_short_code}]</span>}
                                                        {it.teacher_short_name && <span className="text-success ms-1">• {it.teacher_short_name}</span>}
                                                    </span>
                                                ))}
                                            </div>
                                        </td>
                                        <td className="text-center">
                                            <span className="badge bg-dark text-white rounded-pill px-3 py-2" style={{ fontSize: '0.82rem' }}>
                                                <i className="bi bi-people-fill me-1"></i>
                                                {grp.total_strength || 0} Students
                                            </span>
                                            <div className="small text-muted mt-1" style={{ fontSize: '0.7rem' }}>
                                                {(grp.items || []).map(it => it.student_strength || 0).join(' + ')}
                                            </div>
                                        </td>
                                        <td className="px-4">
                                            <select
                                                className={`form-select form-select-sm fw-semibold mb-1 ${selectedRoomObj ? (capOk ? 'border-success' : 'border-warning') : 'border-primary'}`}
                                                value={curRoomVal}
                                                onChange={(e) => setSelectedMergedSubjRooms({
                                                    ...selectedMergedSubjRooms,
                                                    [grp.id]: e.target.value
                                                })}
                                            >
                                                <option value="none">Auto / Let Timetable Generator Pick Best Fitting Room</option>
                                                {options.map(r => {
                                                    const fShort = formatFloorShort(r.floor);
                                                    const bName = r.building_name || 'Main Block';
                                                    const ownTag = r.department_short_code ? ` [${r.department_short_code}]` : ' [Shared]';
                                                    const fits = Number(r.capacity || 0) >= Number(grp.total_strength || 0);
                                                    return (
                                                        <option key={r.id} value={String(r.id)}>
                                                            {Number(r.is_smart_room) === 1 ? '🌟 ' : ''}{r.room_number}{fShort ? ` (${fShort})` : ''} ({bName}) - Cap: {r.capacity || 'N/A'}{ownTag}{fits ? ' ✓' : ''}
                                                        </option>
                                                    );
                                                })}
                                            </select>
                                            {selectedRoomObj && (
                                                <div className="d-flex flex-wrap gap-1 align-items-center">
                                                    <span className="badge bg-info bg-opacity-10 text-info-emphasis border border-info-subtle" style={{ fontSize: '0.7rem' }}>
                                                        <i className="bi bi-building me-1"></i>
                                                        {selectedRoomObj.building_name}{selectedRoomObj.floor ? ` · ${formatFloorShort(selectedRoomObj.floor)}` : ''}
                                                    </span>
                                                    {Number(selectedRoomObj.capacity) > 0 && (
                                                        <span className={`badge ${capOk ? 'bg-success bg-opacity-10 text-success border border-success-subtle' : 'bg-danger bg-opacity-10 text-danger border border-danger-subtle'}`} style={{ fontSize: '0.7rem' }}>
                                                            {capOk
                                                                ? `✓ Fits ${grp.total_strength} / Cap: ${selectedRoomObj.capacity}`
                                                                : `⚠ Cap ${selectedRoomObj.capacity} < ${grp.total_strength} students`}
                                                        </span>
                                                    )}
                                                </div>
                                            )}
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
            </div>
        </div>
    );
};

export default MergedSubjectsRoomCard;
