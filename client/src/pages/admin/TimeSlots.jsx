import React, { useEffect, useState } from 'react';
import api from '../../utils/api';
import { toast } from 'react-toastify';
import { safeDelete, showSuccess } from '../../utils/alerts';
import PageHeader from '../../components/common/PageHeader';
import DataTable from '../../components/common/DataTable';
import ActionButtons from '../../components/common/ActionButtons';
import FormModal from '../../components/common/FormModal';
import Swal from 'sweetalert2';
import { exportToExcel } from '../../utils/exportToExcel';

const TimeSlots = () => {
    const [slots, setSlots] = useState([]);
    const [departments, setDepartments] = useState([]);
    const [selectedDept, setSelectedDept] = useState('');
    const [loading, setLoading] = useState(true);
    const [showModal, setShowModal] = useState(false);
    const [formData, setFormData] = useState({ id: null, slot_order: '', start_time: '', end_time: '', slot_type: 'lecture', department_id: '' });
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [showExportDropdown, setShowExportDropdown] = useState(false);

    const fetchSlots = async () => {
        try {
            setLoading(true);
            const url = selectedDept ? `/timeslots?department_id=${selectedDept}` : '/timeslots';
            const res = await api.get(url);
            setSlots(res.data.data || []);
        } catch (error) {
            toast.error('Failed to fetch time slots');
        } finally {
            setLoading(false);
        }
    };

    const fetchDepartments = async () => {
        try {
            const res = await api.get('/departments');
            setDepartments(res.data.data || []);
        } catch (error) {
            toast.error('Failed to fetch departments');
        }
    };

    useEffect(() => { 
        fetchDepartments();
    }, []);

    useEffect(() => {
        fetchSlots();
    }, [selectedDept]);

    const openAddModal = () => {
        setFormData({ id: null, slot_order: slots.length + 1, start_time: '', end_time: '', slot_type: 'lecture', department_id: selectedDept });
        setShowModal(true);
    };

    const openEditModal = (slot) => {
        const isOverride = selectedDept && slot.department_id === null;
        setFormData({
            id: isOverride ? null : slot.id,
            slot_order: slot.slot_order,
            start_time: slot.start_time.substring(0, 5),
            end_time: slot.end_time.substring(0, 5),
            slot_type: slot.slot_type,
            department_id: isOverride ? selectedDept : (slot.department_id || '')
        });
        setShowModal(true);
    };

    const showRegenAlertIfNeeded = async (resData, defaultMsg) => {
        if (resData?.requires_regeneration) {
            const deptsText = (resData.affected_departments || []).join(', ') || 'affected department(s)';
            await Swal.fire({
                icon: 'warning',
                title: 'Timetable Re-generation Required',
                html: `
                    <div class="text-start small">
                        <p class="mb-2"><strong>${defaultMsg}</strong></p>
                        <p class="mb-0 text-danger">
                            <strong>${deptsText}</strong> already has a generated timetable. Because time slots were changed/added/removed, please <strong>re-generate the timetable</strong> in Timetable Manager so classes reflect the updated slots.
                        </p>
                    </div>
                `,
                confirmButtonColor: '#4f46e5',
                confirmButtonText: 'OK, Got It',
            });
        } else {
            showSuccess(defaultMsg);
        }
    };

    const handleSave = async (e) => {
        e.preventDefault();
        setIsSubmitting(true);
        try {
            let res;
            if (formData.id) {
                res = await api.put(`/timeslots/${formData.id}`, formData);
                setShowModal(false);
                fetchSlots();
                await showRegenAlertIfNeeded(res.data, 'Time slot updated');
            } else {
                res = await api.post('/timeslots', formData);
                setShowModal(false);
                fetchSlots();
                await showRegenAlertIfNeeded(res.data, 'Time slot created');
            }
        } catch (error) {
            toast.error(error.response?.data?.message || 'Error saving time slot');
        } finally {
            setIsSubmitting(false);
        }
    };

    const handleDelete = async (id) => {
        const result = await Swal.fire({
            title: 'Delete Time Slot?',
            text: 'If a TT-OFF department uses this slot, its removed-slot entries will be cleared so you can re-generate cleanly.',
            icon: 'warning',
            showCancelButton: true,
            confirmButtonColor: '#ef4444',
            cancelButtonColor: '#64748b',
            confirmButtonText: 'Delete',
            cancelButtonText: 'Cancel',
        });
        if (result.isConfirmed) {
            try {
                const res = await api.delete(`/timeslots/${id}`);
                fetchSlots();
                await showRegenAlertIfNeeded(res.data, 'Time slot deleted');
            } catch (error) {
                if (error.response?.status === 409 && error.response?.data?.active_tt_blocked) {
                    Swal.fire({
                        icon: 'warning',
                        title: 'Timetable Currently ON',
                        text: error.response.data.message,
                        confirmButtonColor: '#4f46e5',
                    });
                } else {
                    toast.error(error.response?.data?.message || 'Error deleting time slot');
                }
            }
        }
    };

    const handleExportTimeSlots = async (mode = 'all_depts') => {
        setShowExportDropdown(false);
        const toastId = toast.info('Preparing time slots export...', { autoClose: false });
        try {
            const res = await api.get('/timeslots?all=true');
            toast.dismiss(toastId);
            const rawSlots = res.data?.data || [];
            if (rawSlots.length === 0) {
                return toast.warning('No time slots configured to export.');
            }

            const fmtTime = (t) => (t ? String(t).substring(0, 5) : '');
            const commonSlots = rawSlots
                .filter(s => s.department_id === null || s.department_id === undefined)
                .sort((a, b) => a.slot_order - b.slot_order);

            let exportRows = [];

            if (mode === 'all_depts') {
                commonSlots.forEach(s => {
                    exportRows.push({
                        department_name: 'Global / Common',
                        department_code: 'COMMON',
                        slot_order: s.slot_order,
                        start_time: fmtTime(s.start_time),
                        end_time: fmtTime(s.end_time),
                        time_range: `${fmtTime(s.start_time)} - ${fmtTime(s.end_time)}`,
                        slot_type: s.slot_type === 'break' ? 'Break' : 'Lecture',
                        source: 'Global Default'
                    });
                });

                const sortedDepts = [...departments].sort((a, b) => (a.name || '').localeCompare(b.name || ''));
                sortedDepts.forEach(dept => {
                    const deptOverrides = rawSlots.filter(s => String(s.department_id) === String(dept.id));
                    const slotMap = new Map();
                    commonSlots.forEach(cs => slotMap.set(cs.slot_order, { ...cs, _isCustom: false }));
                    deptOverrides.forEach(ds => slotMap.set(ds.slot_order, { ...ds, _isCustom: true }));

                    const effective = Array.from(slotMap.values()).sort((a, b) => a.slot_order - b.slot_order);
                    effective.forEach(s => {
                        exportRows.push({
                            department_name: dept.name,
                            department_code: dept.short_code || '-',
                            slot_order: s.slot_order,
                            start_time: fmtTime(s.start_time),
                            end_time: fmtTime(s.end_time),
                            time_range: `${fmtTime(s.start_time)} - ${fmtTime(s.end_time)}`,
                            slot_type: s.slot_type === 'break' ? 'Break' : 'Lecture',
                            source: s._isCustom ? 'Department Custom' : 'Common Inherited'
                        });
                    });
                });
            } else if (mode === 'raw_only') {
                rawSlots.forEach(s => {
                    exportRows.push({
                        department_name: s.department_name || 'Global / Common',
                        department_code: s.department_code || 'COMMON',
                        slot_order: s.slot_order,
                        start_time: fmtTime(s.start_time),
                        end_time: fmtTime(s.end_time),
                        time_range: `${fmtTime(s.start_time)} - ${fmtTime(s.end_time)}`,
                        slot_type: s.slot_type === 'break' ? 'Break' : 'Lecture',
                        source: s.department_id ? 'Department Custom' : 'Global Default'
                    });
                });
            } else {
                const activeDept = departments.find(d => String(d.id) === String(selectedDept));
                slots.forEach(s => {
                    exportRows.push({
                        department_name: activeDept ? activeDept.name : 'Global / Common',
                        department_code: activeDept ? (activeDept.short_code || '-') : 'COMMON',
                        slot_order: s.slot_order,
                        start_time: fmtTime(s.start_time),
                        end_time: fmtTime(s.end_time),
                        time_range: `${fmtTime(s.start_time)} - ${fmtTime(s.end_time)}`,
                        slot_type: s.slot_type === 'break' ? 'Break' : 'Lecture',
                        source: s.department_id ? 'Department Custom' : (selectedDept ? 'Common Inherited' : 'Global Default')
                    });
                });
            }

            const currentDate = new Date().toISOString().split('T')[0];
            const suffix = mode === 'all_depts' ? 'All_Departments' : (mode === 'raw_only' ? 'Configured_Overrides' : (selectedDept ? 'Filtered_Dept' : 'Common'));

            await exportToExcel({
                filename: `TimeSlots_${suffix}_${currentDate}`,
                sheetName: 'TimeSlots',
                columns: [
                    { header: 'Department', key: 'department_name' },
                    { header: 'Department Short Name', key: 'department_code' },
                    { header: 'Slot Order', key: 'slot_order', type: 'number' },
                    { header: 'Start Time', key: 'start_time' },
                    { header: 'End Time', key: 'end_time' },
                    { header: 'Time Range', key: 'time_range' },
                    { header: 'Slot Type', key: 'slot_type' },
                    { header: 'Config Source', key: 'source' }
                ],
                data: exportRows,
                notes: [
                    '✅ Shows Department, Slot Order, Timings, Type (Lecture/Break), and Config Source',
                    mode === 'all_depts'
                        ? '✅ Displays effective schedule per department (Custom Overrides + Inherited Common Slots)'
                        : '✅ Shows raw configured rows without repeating inherited Common slots'
                ]
            });
        } catch (error) {
            toast.dismiss(toastId);
            toast.error('Failed to export time slots');
        }
    };

    const columns = [
        { label: 'Order', headerStyle: { width: '70px' } },
        { label: 'Time' },
        { label: 'Type', headerStyle: { width: '120px' } },
        { label: 'Actions', headerStyle: { width: '100px', textAlign: 'right' } },
    ];

    return (
        <div>
            <PageHeader
                title="Time Slots"
                subtitle="Configure the period timings used to build the timetable grid"
                icon="bi-clock-fill"
                actionButton={{ label: 'Add Time Slot', icon: 'bi-plus-lg', onClick: openAddModal }}
            />

            <div className="card shadow-sm mb-4">
                <div className="card-body">
                    <div className="row align-items-end g-3 justify-content-between">
                        <div className="col-md-6 col-lg-4">
                            <label className="form-label text-muted small fw-bold mb-1">Filter by Department</label>
                            <select
                                className="form-select form-select-sm"
                                value={selectedDept}
                                onChange={(e) => setSelectedDept(e.target.value)}
                            >
                                <option value="">Global / Common Slots</option>
                                {departments.map(d => (
                                    <option key={d.id} value={d.id}>
                                        {d.name}{Number(d.timetable_enabled) === 0 ? ' (TT OFF)' : ''}
                                    </option>
                                ))}
                            </select>
                        </div>
                        {(() => {
                            const selDeptObj = selectedDept ? departments.find(d => String(d.id) === String(selectedDept)) : null;
                            if (!selDeptObj) return null;
                            const isOff = Number(selDeptObj.timetable_enabled) === 0;
                            return (
                                <div className="col-md-6 col-lg-5">
                                    <div className={`alert py-1 px-3 mb-0 small d-inline-flex align-items-center gap-2 ${isOff ? 'alert-warning border-warning' : 'alert-success border-success-subtle'}`}>
                                        <i className={`bi ${isOff ? 'bi-pause-circle-fill' : 'bi-check-circle-fill'}`} />
                                        <span>
                                            {isOff
                                                ? <><strong>TT OFF:</strong> Existing timetable data is paused — slots can be edited/deleted freely. Re-generate after editing.</>
                                                : <><strong>TT ON:</strong> Department timetable is active.</>}
                                        </span>
                                    </div>
                                </div>
                            );
                        })()}
                        <div className="col-auto">
                            <div className="dropdown d-inline-block" style={{ position: 'relative' }}>
                                <button
                                    type="button"
                                    className="btn btn-sm btn-outline-success rounded-pill shadow-sm dropdown-toggle d-inline-flex align-items-center"
                                    onClick={() => setShowExportDropdown(prev => !prev)}
                                    onBlur={() => setTimeout(() => setShowExportDropdown(false), 200)}
                                >
                                    <i className="bi bi-file-earmark-excel me-1"></i> Export Excel
                                </button>
                                {showExportDropdown && (
                                    <ul className="dropdown-menu dropdown-menu-end shadow show" style={{ position: 'absolute', right: 0, top: '100%', zIndex: 1050, minWidth: '270px' }}>
                                        <li>
                                            <button type="button" className="dropdown-item py-2" onClick={() => handleExportTimeSlots('all_depts')}>
                                                <div className="d-flex align-items-center">
                                                    <i className="bi bi-building-check me-2 text-success fs-5"></i>
                                                    <div>
                                                        <strong>All Departments Schedule</strong>
                                                        <div className="small text-muted" style={{ whiteSpace: 'normal' }}>See every department&apos;s effective time slots &amp; custom overrides.</div>
                                                    </div>
                                                </div>
                                            </button>
                                        </li>
                                        <li><hr className="dropdown-divider" /></li>
                                        <li>
                                            <button type="button" className="dropdown-item py-2" onClick={() => handleExportTimeSlots('raw_only')}>
                                                <div className="d-flex align-items-center">
                                                    <i className="bi bi-table me-2 text-primary fs-5"></i>
                                                    <div>
                                                        <strong>Global &amp; Custom Overrides Only</strong>
                                                        <div className="small text-muted" style={{ whiteSpace: 'normal' }}>Export only defined Common and department-custom rows.</div>
                                                    </div>
                                                </div>
                                            </button>
                                        </li>
                                        {selectedDept && (
                                            <>
                                                <li><hr className="dropdown-divider" /></li>
                                                <li>
                                                    <button type="button" className="dropdown-item py-2" onClick={() => handleExportTimeSlots('current')}>
                                                        <div className="d-flex align-items-center">
                                                            <i className="bi bi-funnel me-2 text-info fs-5"></i>
                                                            <div>
                                                                <strong>Current Selected Department</strong>
                                                                <div className="small text-muted" style={{ whiteSpace: 'normal' }}>Export only the currently filtered department&apos;s slots.</div>
                                                            </div>
                                                        </div>
                                                    </button>
                                                </li>
                                            </>
                                        )}
                                    </ul>
                                )}
                            </div>
                        </div>
                    </div>
                </div>
            </div>

            <DataTable
                columns={columns}
                data={slots}
                loading={loading}
                emptyMessage="No time slots configured. Add your first period to get started."
                emptyIcon="bi-clock"
                hidePagination
                renderRow={(slot) => (
                    <tr key={slot.id}>
                        <td style={{ paddingLeft: '20px' }}>
                            <div style={{
                                width: '28px', height: '28px',
                                borderRadius: '6px',
                                background: slot.slot_type === 'break' ? 'var(--warning-light)' : 'var(--primary-50)',
                                border: `1px solid ${slot.slot_type === 'break' ? 'rgba(245,158,11,0.2)' : 'var(--primary-100)'}`,
                                display: 'flex', alignItems: 'center', justifyContent: 'center',
                                fontSize: '11.5px', fontWeight: 700,
                                color: slot.slot_type === 'break' ? 'var(--warning-dark)' : 'var(--primary-700)'
                            }}>
                                {slot.slot_order}
                            </div>
                        </td>
                        <td>
                            <div style={{ fontWeight: 600, fontSize: '14px', color: 'var(--text-primary)' }}>
                                {slot.start_time.substring(0, 5)} — {slot.end_time.substring(0, 5)}
                            </div>
                        </td>
                        <td>
                            {slot.slot_type === 'lecture' ? (
                                <span className="badge badge-primary">Lecture</span>
                            ) : (
                                <span className="badge badge-warning">Break</span>
                            )}
                        </td>
                        <td style={{ paddingRight: '16px', textAlign: 'right' }}>
                            <div className="d-flex align-items-center justify-content-end gap-2">
                                {selectedDept && slot.department_id === null && (
                                    <span className="badge bg-secondary text-white" style={{ fontSize: '11px', opacity: 0.8 }}>Common</span>
                                )}
                                <ActionButtons
                                    onEdit={() => openEditModal(slot)}
                                    onDelete={(selectedDept && slot.department_id === null) ? undefined : () => handleDelete(slot.id)}
                                />
                            </div>
                        </td>
                    </tr>
                )}
            />

            <FormModal
                show={showModal}
                title={formData.id ? 'Edit Time Slot' : 'Add Time Slot'}
                onClose={() => setShowModal(false)}
                onSubmit={handleSave}
                isSubmitting={isSubmitting}
                size="sm"
            >
                <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                    <div>
                        <label className="form-label">Department</label>
                        <select
                            className="form-select"
                            value={formData.department_id}
                            onChange={e => setFormData({ ...formData, department_id: e.target.value })}
                        >
                            <option value="">Global / Common Slot</option>
                            {departments.map(d => (
                                <option key={d.id} value={d.id}>{d.name}</option>
                            ))}
                        </select>
                        <div className="form-text">If left empty, this slot is considered global.</div>
                    </div>

                    <div>
                        <label className="form-label">Slot Order <span style={{ color: 'var(--danger)' }}>*</span></label>
                        <input
                            type="number"
                            className="form-control"
                            value={formData.slot_order}
                            onChange={e => setFormData({ ...formData, slot_order: e.target.value })}
                            required min="1"
                        />
                        <div className="form-text">Determines column order in the timetable (e.g., 1 = 1st period).</div>
                    </div>

                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                        <div>
                            <label className="form-label">Start Time <span style={{ color: 'var(--danger)' }}>*</span></label>
                            <input
                                type="time"
                                className="form-control"
                                value={formData.start_time}
                                onChange={e => setFormData({ ...formData, start_time: e.target.value })}
                                required
                            />
                        </div>
                        <div>
                            <label className="form-label">End Time <span style={{ color: 'var(--danger)' }}>*</span></label>
                            <input
                                type="time"
                                className="form-control"
                                value={formData.end_time}
                                onChange={e => setFormData({ ...formData, end_time: e.target.value })}
                                required
                            />
                        </div>
                    </div>

                    <div>
                        <label className="form-label">Slot Type <span style={{ color: 'var(--danger)' }}>*</span></label>
                        <select
                            className="form-select"
                            value={formData.slot_type}
                            onChange={e => setFormData({ ...formData, slot_type: e.target.value })}
                            required
                        >
                            <option value="lecture">Lecture / Period</option>
                            <option value="break">Break / Lunch</option>
                        </select>
                    </div>
                </div>
            </FormModal>
        </div>
    );
};

export default TimeSlots;
