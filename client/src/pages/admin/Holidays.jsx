import React, { useState, useEffect, useRef } from 'react';
import { useAuth } from '../../context/AuthContext';
import api from '../../utils/api';
import PageHeader from '../../components/common/PageHeader';
import DataTable from '../../components/common/DataTable';
import ActionButtons from '../../components/common/ActionButtons';
import StatusBadge from '../../components/common/StatusBadge';
import FormModal from '../../components/common/FormModal';
import { toast } from 'react-toastify';
import Swal from 'sweetalert2';

// Calendar-style Year Picker with decade navigation, direct typing, and optional "All Years"
const YearPicker = ({ value, onChange, allowAll = false, size = 'md', required = false }) => {
    const currentYear = new Date().getFullYear();
    const numericVal = value ? parseInt(value, 10) : null;
    const [open, setOpen] = useState(false);
    const [decadeStart, setDecadeStart] = useState(() => {
        const base = numericVal && !isNaN(numericVal) ? numericVal : currentYear;
        return Math.floor(base / 12) * 12;
    });
    const wrapperRef = useRef(null);

    useEffect(() => {
        if (numericVal && !isNaN(numericVal)) {
            setDecadeStart(Math.floor(numericVal / 12) * 12);
        }
    }, [numericVal]);

    useEffect(() => {
        if (!open) return;
        const handleClickOutside = (e) => {
            if (wrapperRef.current && !wrapperRef.current.contains(e.target)) {
                setOpen(false);
            }
        };
        const handleEsc = (e) => {
            if (e.key === 'Escape') setOpen(false);
        };
        document.addEventListener('mousedown', handleClickOutside);
        document.addEventListener('keydown', handleEsc);
        return () => {
            document.removeEventListener('mousedown', handleClickOutside);
            document.removeEventListener('keydown', handleEsc);
        };
    }, [open]);

    const yearsGrid = Array.from({ length: 12 }, (_, idx) => decadeStart + idx);
    const inputGroupClass = size === 'sm' ? 'input-group input-group-sm' : 'input-group';

    return (
        <div ref={wrapperRef} className="position-relative">
            <div className={inputGroupClass}>
                {allowAll ? (
                    <button
                        type="button"
                        className="form-select text-start d-flex align-items-center justify-content-between bg-white"
                        onClick={() => setOpen(prev => !prev)}
                        style={{ cursor: 'pointer' }}
                    >
                        <span className={value ? 'text-dark fw-medium' : 'text-muted'}>
                            {value ? value : 'All Years'}
                        </span>
                    </button>
                ) : (
                    <input
                        type="number"
                        className="form-control"
                        min="2000"
                        max="2100"
                        value={value}
                        onChange={(e) => onChange(e.target.value)}
                        required={required}
                    />
                )}
                <button
                    type="button"
                    className="btn btn-outline-secondary d-flex align-items-center"
                    onClick={() => setOpen(prev => !prev)}
                    title="Open Year Calendar"
                >
                    <i className="bi bi-calendar3"></i>
                </button>
            </div>

            {open && (
                <div
                    className="card border shadow-lg rounded-3 position-absolute mt-1 p-2 bg-white"
                    style={{ width: '248px', zIndex: 1080, left: 0 }}
                >
                    <div className="d-flex align-items-center justify-content-between mb-2 px-1">
                        <button
                            type="button"
                            className="btn btn-sm btn-light border px-2 py-0"
                            onClick={() => setDecadeStart(prev => prev - 12)}
                            title="Previous 12 years"
                        >
                            <i className="bi bi-chevron-left"></i>
                        </button>
                        <span className="fw-bold small text-dark">
                            {decadeStart} – {decadeStart + 11}
                        </span>
                        <button
                            type="button"
                            className="btn btn-sm btn-light border px-2 py-0"
                            onClick={() => setDecadeStart(prev => prev + 12)}
                            title="Next 12 years"
                        >
                            <i className="bi bi-chevron-right"></i>
                        </button>
                    </div>

                    <div className="row g-1 mb-2">
                        {yearsGrid.map(yr => {
                            const isSelected = numericVal === yr;
                            const isCurrent = currentYear === yr;
                            return (
                                <div key={yr} className="col-4">
                                    <button
                                        type="button"
                                        onClick={() => {
                                            onChange(yr);
                                            setOpen(false);
                                        }}
                                        className={`btn btn-sm w-100 fw-semibold ${
                                            isSelected
                                                ? 'btn-primary text-white'
                                                : isCurrent
                                                    ? 'btn-outline-primary'
                                                    : 'btn-light text-dark'
                                        }`}
                                        style={{ fontSize: '12px', padding: '5px 0' }}
                                    >
                                        {yr}
                                    </button>
                                </div>
                            );
                        })}
                    </div>

                    <div className="d-flex gap-1 border-top pt-2">
                        <button
                            type="button"
                            className="btn btn-sm btn-outline-primary flex-grow-1"
                            style={{ fontSize: '11px' }}
                            onClick={() => {
                                onChange(currentYear);
                                setOpen(false);
                            }}
                        >
                            This Year ({currentYear})
                        </button>
                        {allowAll && (
                            <button
                                type="button"
                                className="btn btn-sm btn-outline-secondary flex-grow-1"
                                style={{ fontSize: '11px' }}
                                onClick={() => {
                                    onChange('');
                                    setOpen(false);
                                }}
                            >
                                All Years
                            </button>
                        )}
                    </div>
                </div>
            )}
        </div>
    );
};

const Holidays = () => {
    const { user } = useAuth();
    const isDepartmentAdmin = user?.role === 'DEPARTMENT_ADMIN';
    const deptId = user?.department_id;
    const [holidays, setHolidays] = useState([]);
    const [departments, setDepartments] = useState([]);
    const myDepartment = departments.find(d => Number(d.id) === Number(deptId));
    const [sessions, setSessions] = useState([]);
    const [selectedSession, setSelectedSession] = useState('');
    const [selectedYear, setSelectedYear] = useState(new Date().getFullYear());
    const [filterDepartment, setFilterDepartment] = useState('');
    const [filterStatus, setFilterStatus] = useState('');
    const [searchQuery, setSearchQuery] = useState('');

    const [loading, setLoading] = useState(true);
    const [modalOpen, setModalOpen] = useState(false);
    const [submitting, setSubmitting] = useState(false);
    const [isEditMode, setIsEditMode] = useState(false);
    const [page, setPage] = useState(1);

    // Bulk upload state
    const [bulkModalOpen, setBulkModalOpen] = useState(false);
    const [bulkFile, setBulkFile] = useState(null);
    const [bulkDeptScope, setBulkDeptScope] = useState('auto');
    const [bulkUploading, setBulkUploading] = useState(false);
    const [bulkResult, setBulkResult] = useState(null);
    const fileInputRef = useRef(null);

    const [formData, setFormData] = useState({
        id: '',
        name: '',
        session_id: '',
        year: new Date().getFullYear(),
        from_date: '',
        to_date: '',
        department_id: '',
        description: '',
        is_active: true
    });

    useEffect(() => {
        fetchInitialData();
    }, []);

    useEffect(() => {
        if (selectedSession) {
            fetchHolidays();
        }
    }, [selectedSession, selectedYear, filterDepartment]);

    useEffect(() => {
        setPage(1);
    }, [filterDepartment, filterStatus, selectedSession, selectedYear, searchQuery]);

    const fetchInitialData = async () => {
        setLoading(true);
        try {
            const [deptRes, sessionRes] = await Promise.all([
                api.get('/departments?limit=100'),
                api.get('/sessions')
            ]);
            setDepartments(deptRes.data.data || deptRes.data || []);

            const fetchedSessions = sessionRes.data.data || sessionRes.data || [];
            setSessions(fetchedSessions);
            const activeSession = fetchedSessions.find(s => s.is_active);
            if (activeSession) {
                setSelectedSession(activeSession.id);
            } else if (fetchedSessions.length > 0) {
                setSelectedSession(fetchedSessions[0].id);
            }
        } catch (error) {
            toast.error('Failed to load initial data');
        } finally {
            setLoading(false);
        }
    };

    const fetchHolidays = async () => {
        setLoading(true);
        try {
            let url = `/holidays?session_id=${selectedSession}`;
            if (selectedYear) url += `&year=${selectedYear}`;
            if (filterDepartment) url += `&department_id=${filterDepartment}`;
            if (searchQuery) url += `&search=${encodeURIComponent(searchQuery)}`;

            const res = await api.get(url);
            if (res.data.success) {
                setHolidays(res.data.data || []);
            }
        } catch (error) {
            toast.error('Failed to load holidays');
        } finally {
            setLoading(false);
        }
    };

    const handleSearchSubmit = (e) => {
        e.preventDefault();
        fetchHolidays();
    };

    const handleOpenModal = () => {
        setIsEditMode(false);
        const now = new Date();
        const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
        setFormData({
            id: '',
            name: '',
            session_id: selectedSession,
            year: selectedYear || now.getFullYear(),
            from_date: todayStr,
            to_date: todayStr,
            department_id: isDepartmentAdmin ? deptId : '',
            description: '',
            is_active: true
        });
        setModalOpen(true);
    };

    const handleEdit = (holiday) => {
        setIsEditMode(true);
        let formattedDate = '';
        if (holiday.holiday_date) {
            formattedDate = holiday.holiday_date.substring(0, 10);
        }
        setFormData({
            id: holiday.id,
            name: holiday.name || '',
            session_id: holiday.session_id,
            year: holiday.year || (formattedDate ? parseInt(formattedDate.split('-')[0]) : new Date().getFullYear()),
            from_date: formattedDate,
            to_date: formattedDate,
            department_id: holiday.department_id || '',
            description: holiday.description || '',
            is_active: holiday.is_active !== undefined ? Boolean(holiday.is_active) : true
        });
        setModalOpen(true);
    };

    const parseLocalYmd = (dateStr) => {
        if (!dateStr) return null;
        const clean = String(dateStr).substring(0, 10);
        const parts = clean.split('-').map(Number);
        if (parts.length !== 3 || parts.some(isNaN)) return new Date(dateStr);
        return new Date(parts[0], parts[1] - 1, parts[2]);
    };

    const handleDelete = async (holiday) => {
        const displayDate = parseLocalYmd(holiday.holiday_date)?.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) || holiday.holiday_date;
        const result = await Swal.fire({
            title: 'Delete Holiday?',
            text: `Are you sure you want to remove "${holiday.name}" (${displayDate})?`,
            icon: 'warning',
            showCancelButton: true,
            confirmButtonColor: '#ef4444',
            cancelButtonColor: '#6b7280',
            confirmButtonText: 'Yes, delete it!'
        });

        if (result.isConfirmed) {
            try {
                const res = await api.delete(`/holidays/${holiday.id}`);
                if (res.data.success) {
                    toast.success('Holiday deleted successfully');
                    fetchHolidays();
                }
            } catch (error) {
                toast.error(error.response?.data?.message || 'Failed to delete holiday');
            }
        }
    };

    const handleFromDateChange = (e) => {
        const dateVal = e.target.value;
        const yearVal = dateVal ? parseInt(dateVal.split('-')[0], 10) : formData.year;
        setFormData(prev => ({
            ...prev,
            from_date: dateVal,
            to_date: (!prev.to_date || prev.to_date < dateVal) ? dateVal : prev.to_date,
            year: yearVal
        }));
    };

    const handleToDateChange = (e) => {
        setFormData(prev => ({
            ...prev,
            to_date: e.target.value
        }));
    };

    const getSelectedDayCount = () => {
        if (!formData.from_date) return 0;
        const toVal = formData.to_date || formData.from_date;
        const [y1, m1, d1] = formData.from_date.split('-').map(Number);
        const [y2, m2, d2] = toVal.split('-').map(Number);
        if (!y1 || !m1 || !d1 || !y2 || !m2 || !d2) return 0;
        const startMs = Date.UTC(y1, m1 - 1, d1);
        const endMs = Date.UTC(y2, m2 - 1, d2);
        return Math.round((endMs - startMs) / 86400000) + 1;
    };

    const handleSubmit = async (e) => {
        if (e && e.preventDefault) e.preventDefault();
        if (!formData.name.trim()) return toast.warning('Please enter a holiday name');
        if (!formData.from_date) return toast.warning('Please select From Date');
        const effectiveToDate = formData.to_date || formData.from_date;
        if (effectiveToDate < formData.from_date) {
            return toast.warning('To Date cannot be earlier than From Date');
        }
        if (!formData.session_id) return toast.warning('Please select an academic session');

        setSubmitting(true);
        try {
            const payload = {
                ...formData,
                from_date: formData.from_date,
                to_date: effectiveToDate,
                holiday_date: formData.from_date,
                year: parseInt(formData.year, 10) || new Date().getFullYear(),
                department_id: isDepartmentAdmin ? deptId : (formData.department_id ? parseInt(formData.department_id, 10) : null),
                is_active: formData.is_active ? 1 : 0
            };

            if (isEditMode) {
                const res = await api.put(`/holidays/${formData.id}`, payload);
                if (res.data.success) {
                    toast.success(res.data.message || 'Holiday updated successfully');
                    setModalOpen(false);
                    fetchHolidays();
                }
            } else {
                const res = await api.post('/holidays', payload);
                if (res.data.success) {
                    toast.success(res.data.message || 'Holiday created successfully');
                    setModalOpen(false);
                    fetchHolidays();
                }
            }
        } catch (error) {
            toast.error(error.response?.data?.message || 'Failed to save holiday');
        } finally {
            setSubmitting(false);
        }
    };

    // ── Bulk Upload Handlers ───────────────────────────────────────────────
    const handleDownloadTemplate = async () => {
        try {
            const res = await api.get('/holidays/download-template', {
                responseType: 'blob'
            });
            const url = URL.createObjectURL(new Blob([res.data], { type: 'text/csv' }));
            const a = document.createElement('a');
            a.href = url;
            a.download = 'holidays_bulk_template.csv';
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            URL.revokeObjectURL(url);
            toast.success('Template downloaded! Fill it and upload.');
        } catch (err) {
            toast.error('Failed to download template');
        }
    };

    const handleOpenBulkModal = () => {
        setBulkFile(null);
        setBulkDeptScope('auto');
        setBulkResult(null);
        setBulkModalOpen(true);
        if (fileInputRef.current) fileInputRef.current.value = '';
    };

    const handleBulkFileChange = (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        const ext = file.name.split('.').pop().toLowerCase();
        if (!['csv', 'xlsx', 'xls'].includes(ext)) {
            toast.error('Only CSV or Excel (.xlsx/.xls) files are allowed!');
            e.target.value = '';
            return;
        }
        setBulkFile(file);
        setBulkResult(null);
    };

    const handleBulkUpload = async () => {
        if (!bulkFile) return toast.warning('Please select a file to upload.');
        if (!selectedSession) return toast.warning('Please select an academic session first.');

        const confirm = await Swal.fire({
            title: 'Confirm Bulk Upload?',
            html: `<p style="color:#374151;font-size:14px;">This will import holidays from <strong>${bulkFile.name}</strong> for the selected session and year.<br/>Duplicate entries will be automatically skipped.</p>`,
            icon: 'question',
            showCancelButton: true,
            confirmButtonColor: '#4f46e5',
            cancelButtonColor: '#6b7280',
            confirmButtonText: 'Yes, Upload!',
        });
        if (!confirm.isConfirmed) return;

        setBulkUploading(true);
        setBulkResult(null);
        try {
            const formPayload = new FormData();
            formPayload.append('file', bulkFile);
            formPayload.append('session_id', selectedSession);
            if (selectedYear) formPayload.append('year', selectedYear);
            if (!isDepartmentAdmin && bulkDeptScope) formPayload.append('department_id', bulkDeptScope);

            const res = await api.post('/holidays/bulk-upload', formPayload, {
                headers: { 'Content-Type': 'multipart/form-data' }
            });

            if (res.data.success) {
                setBulkResult(res.data.data);
                toast.success(res.data.message);
                fetchHolidays();
                if (fileInputRef.current) fileInputRef.current.value = '';
                setBulkFile(null);
            }
        } catch (error) {
            toast.error(error.response?.data?.message || 'Bulk upload failed.');
        } finally {
            setBulkUploading(false);
        }
    };

    // Toggle holiday Active/Inactive status
    const handleToggleStatus = async (holiday) => {
        try {
            const res = await api.patch(`/holidays/${holiday.id}/toggle`);
            if (res.data.success) {
                toast.success(res.data.message);
                setHolidays(prev => prev.map(h => h.id === holiday.id ? { ...h, is_active: res.data.is_active } : h));
            }
        } catch (error) {
            toast.error(error.response?.data?.message || 'Failed to update holiday status');
        }
    };

    // Derived Statistics
    const nowLocal = new Date();
    const today = `${nowLocal.getFullYear()}-${String(nowLocal.getMonth() + 1).padStart(2, '0')}-${String(nowLocal.getDate()).padStart(2, '0')}`;
    const totalCount = holidays.length;
    const universalCount = holidays.filter(h => !h.department_id).length;
    const deptSpecificCount = holidays.filter(h => h.department_id).length;
    const upcomingCount = holidays.filter(h => h.is_active !== 0 && h.holiday_date && h.holiday_date.substring(0, 10) >= today).length;

    // Filtered items in local memory for search & status
    const filteredHolidays = holidays.filter(h => {
        if (filterStatus === 'active' && h.is_active === 0) return false;
        if (filterStatus === 'inactive' && h.is_active !== 0) return false;
        if (!searchQuery) return true;
        const q = searchQuery.toLowerCase();
        return (
            (h.name && h.name.toLowerCase().includes(q)) ||
            (h.description && h.description.toLowerCase().includes(q)) ||
            (h.department_name && h.department_name.toLowerCase().includes(q))
        );
    });

    const pageSize = 10;
    const totalPages = Math.ceil(filteredHolidays.length / pageSize) || 1;
    const paginatedHolidays = filteredHolidays.slice((page - 1) * pageSize, page * pageSize);

    const columns = [
        {
            header: 'Date & Day',
            label: 'Date & Day',
            accessor: 'holiday_date',
            sortable: true,
            render: (val, row) => {
                const item = row || (typeof val === 'object' && val !== null ? val : {});
                const dateVal = typeof val === 'string' ? val : (item.holiday_date || '');
                if (!dateVal) return '-';
                const dateObj = parseLocalYmd(dateVal);
                const dayName = isNaN(dateObj?.getTime()) ? '' : dateObj.toLocaleDateString('en-IN', { weekday: 'short' });
                const dateStr = isNaN(dateObj?.getTime()) ? dateVal : dateObj.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
                const isPast = typeof dateVal === 'string' && dateVal.substring(0, 10) < today;

                return (
                    <div className="d-flex align-items-center gap-2">
                        <div
                            className="d-flex flex-column align-items-center justify-content-center rounded-3 px-2 py-1"
                            style={{
                                minWidth: '54px',
                                background: isPast ? 'var(--app-surface-2, #f3f4f6)' : 'rgba(99, 102, 241, 0.1)',
                                border: '1px solid ' + (isPast ? '#e5e7eb' : 'rgba(99, 102, 241, 0.25)')
                            }}
                        >
                            <span className="fw-bold" style={{ fontSize: '13px', color: isPast ? '#6b7280' : 'var(--primary-600, #4f46e5)' }}>
                                {isNaN(dateObj.getTime()) ? '-' : dateObj.getDate()}
                            </span>
                            <span style={{ fontSize: '10px', textTransform: 'uppercase', color: 'var(--text-muted, #9ca3af)', fontWeight: 600 }}>
                                {dayName}
                            </span>
                        </div>
                        <div>
                            <div className="fw-semibold text-dark" style={{ fontSize: '13px' }}>{dateStr}</div>
                            {isPast && <span className="badge bg-secondary-subtle text-secondary py-0" style={{ fontSize: '10px' }}>Passed</span>}
                        </div>
                    </div>
                );
            }
        },
        {
            header: 'Holiday Details',
            label: 'Holiday Details',
            accessor: 'name',
            render: (val, row) => {
                const item = row || (typeof val === 'object' && val !== null ? val : {});
                const title = typeof val === 'string' ? val : (item.name || 'Holiday');
                return (
                    <div>
                        <div className="fw-bold text-dark fs-6 d-flex align-items-center gap-2">
                            <span>🏖️ {title}</span>
                        </div>
                        {item.description && (
                            <div className="small text-muted mt-1" style={{ maxWidth: '320px', lineHeight: 1.4 }}>
                                {item.description}
                            </div>
                        )}
                    </div>
                );
            }
        },
        {
            header: 'Applicable Scope',
            label: 'Applicable Scope',
            accessor: 'department_id',
            render: (val, row) => {
                const item = row || (typeof val === 'object' && val !== null ? val : {});
                if (!item.department_id) {
                    return (
                        <span className="badge bg-success-subtle text-success border border-success-subtle px-2 py-1 d-inline-flex align-items-center gap-1 rounded-pill">
                            <i className="bi bi-globe2"></i> All Departments (University-wide)
                        </span>
                    );
                }
                return (
                    <span className="badge bg-primary-subtle text-primary border border-primary-subtle px-2 py-1 d-inline-flex align-items-center gap-1 rounded-pill">
                        <i className="bi bi-building"></i> {item.department_name || `Dept #${item.department_id}`}
                    </span>
                );
            }
        },
        {
            header: 'Session & Year',
            label: 'Session & Year',
            accessor: 'session_name',
            render: (val, row) => {
                const item = row || (typeof val === 'object' && val !== null ? val : {});
                return (
                    <div className="small">
                        <span className="badge bg-light text-dark border me-1">{item.session_name || (typeof val === 'string' ? val : '')}</span>
                        <span className="badge bg-dark text-white">{item.year}</span>
                    </div>
                );
            }
        },
        {
            header: 'Status',
            label: 'Status',
            accessor: 'is_active',
            render: (val, row) => {
                const item = row || (typeof val === 'object' && val !== null ? val : {});
                const isActive = item.is_active !== 0;
                return <StatusBadge active={isActive} />;
            }
        },
        {
            header: 'Actions',
            label: 'Actions',
            accessor: 'id',
            render: (val, row) => {
                const item = row || (typeof val === 'object' && val !== null ? val : {});
                // If department admin, cannot modify university-wide holidays
                const canModify = !isDepartmentAdmin || (Number(item.department_id) === Number(deptId));

                if (!canModify) {
                    return (
                        <span className="badge bg-light text-muted border px-2 py-1" title="Managed by University Admin">
                            <i className="bi bi-lock-fill me-1"></i> Read-only
                        </span>
                    );
                }

                const isActive = item.is_active !== 0;
                return (
                    <ActionButtons
                        onEdit={() => handleEdit(item)}
                        onDelete={() => handleDelete(item)}
                        customButtons={[
                            {
                                onClick: () => handleToggleStatus(item),
                                icon: isActive ? 'bi-pause-circle' : 'bi-play-circle',
                                title: isActive ? 'Mark Inactive' : 'Mark Active',
                                color: isActive ? 'warning' : 'success'
                            }
                        ]}
                    />
                );
            }
        }
    ];

    return (
        <div className="container-fluid py-4 px-3 px-md-4">
            <PageHeader
                title="Academic Holidays"
                subtitle={isDepartmentAdmin ? "View university holidays and manage departmental holidays." : "Manage academic holidays, vacations, and university off-days."}
                icon="bi-calendar-event-fill"
                actionButton={{
                    label: "Add Holiday",
                    icon: "bi-plus-lg",
                    onClick: handleOpenModal
                }}
            />

            {/* Quick Summary Cards */}
            <div className="row g-3 mb-4">
                <div className="col-6 col-md-3">
                    <div className="card border-0 shadow-sm rounded-4 p-3 h-100 bg-white">
                        <div className="d-flex align-items-center justify-content-between">
                            <div>
                                <div className="text-muted small fw-semibold text-uppercase">Total Holidays</div>
                                <div className="fs-3 fw-bold text-dark mt-1">{totalCount}</div>
                            </div>
                            <div className="rounded-circle d-flex align-items-center justify-content-center bg-primary-subtle text-primary" style={{ width: '48px', height: '48px' }}>
                                <i className="bi bi-calendar-check fs-4"></i>
                            </div>
                        </div>
                    </div>
                </div>
                <div className="col-6 col-md-3">
                    <div className="card border-0 shadow-sm rounded-4 p-3 h-100 bg-white">
                        <div className="d-flex align-items-center justify-content-between">
                            <div>
                                <div className="text-muted small fw-semibold text-uppercase">Upcoming</div>
                                <div className="fs-3 fw-bold text-warning mt-1">{upcomingCount}</div>
                            </div>
                            <div className="rounded-circle d-flex align-items-center justify-content-center bg-warning-subtle text-warning" style={{ width: '48px', height: '48px' }}>
                                <i className="bi bi-hourglass-split fs-4"></i>
                            </div>
                        </div>
                    </div>
                </div>
                <div className="col-6 col-md-3">
                    <div className="card border-0 shadow-sm rounded-4 p-3 h-100 bg-white">
                        <div className="d-flex align-items-center justify-content-between">
                            <div>
                                <div className="text-muted small fw-semibold text-uppercase">University Wide</div>
                                <div className="fs-3 fw-bold text-success mt-1">{universalCount}</div>
                            </div>
                            <div className="rounded-circle d-flex align-items-center justify-content-center bg-success-subtle text-success" style={{ width: '48px', height: '48px' }}>
                                <i className="bi bi-globe fs-4"></i>
                            </div>
                        </div>
                    </div>
                </div>
                <div className="col-6 col-md-3">
                    <div className="card border-0 shadow-sm rounded-4 p-3 h-100 bg-white">
                        <div className="d-flex align-items-center justify-content-between">
                            <div>
                                <div className="text-muted small fw-semibold text-uppercase">Departmental</div>
                                <div className="fs-3 fw-bold text-info mt-1">{deptSpecificCount}</div>
                            </div>
                            <div className="rounded-circle d-flex align-items-center justify-content-center bg-info-subtle text-info" style={{ width: '48px', height: '48px' }}>
                                <i className="bi bi-buildings fs-4"></i>
                            </div>
                        </div>
                    </div>
                </div>
            </div>

            {/* ── Bulk Upload Banner ── */}
            <div className="card border-0 shadow-sm rounded-4 mb-4 overflow-hidden" style={{ background: 'linear-gradient(135deg, #f0f4ff 0%, #e8f4fd 100%)', border: '1px solid rgba(99,102,241,0.15)' }}>
                <div className="card-body p-3">
                    <div className="d-flex flex-column flex-sm-row align-items-start align-items-sm-center gap-3 justify-content-between">
                        <div className="d-flex align-items-center gap-3">
                            <div className="rounded-3 d-flex align-items-center justify-content-center bg-primary text-white" style={{ width: '44px', height: '44px', flexShrink: 0 }}>
                                <i className="bi bi-cloud-upload-fill fs-5"></i>
                            </div>
                            <div>
                                <div className="fw-bold text-dark" style={{ fontSize: '14px' }}>Bulk Upload Holidays</div>
                                <div className="text-muted" style={{ fontSize: '12px' }}>
                                    Download the CSV template, fill in holiday details year-wise, and upload in one go.
                                </div>
                            </div>
                        </div>
                        <div className="d-flex gap-2 flex-shrink-0">
                            <button
                                className="btn btn-outline-primary btn-sm d-flex align-items-center gap-2"
                                onClick={handleDownloadTemplate}
                                title="Download CSV Template"
                                style={{ borderRadius: '8px', fontWeight: 600, whiteSpace: 'nowrap' }}
                            >
                                <i className="bi bi-download"></i>
                                <span className="d-none d-sm-inline">Download Template</span>
                                <span className="d-sm-none">Template</span>
                            </button>
                            <button
                                className="btn btn-primary btn-sm d-flex align-items-center gap-2"
                                onClick={handleOpenBulkModal}
                                title="Bulk Upload Holidays"
                                style={{ borderRadius: '8px', fontWeight: 600, whiteSpace: 'nowrap' }}
                            >
                                <i className="bi bi-upload"></i>
                                <span className="d-none d-sm-inline">Bulk Upload</span>
                                <span className="d-sm-none">Upload</span>
                            </button>
                        </div>
                    </div>
                </div>
            </div>

            {/* Filters Bar */}
            <div className="card border-0 shadow-sm rounded-4 mb-4 bg-white">
                <div className="card-body p-3">
                    <div className="row g-3 align-items-center">
                        <div className="col-12 col-sm-6 col-md-3">
                            <label className="form-label small fw-semibold text-muted mb-1">Academic Session</label>
                            <select
                                className="form-select form-select-sm"
                                value={selectedSession}
                                onChange={(e) => setSelectedSession(e.target.value)}
                            >
                                {sessions.map(s => (
                                    <option key={s.id} value={s.id}>
                                        {s.name} {s.is_active ? '(Active)' : ''}
                                    </option>
                                ))}
                            </select>
                        </div>
                        <div className="col-12 col-sm-6 col-md-2">
                            <label className="form-label small fw-semibold text-muted mb-1">Year</label>
                            <YearPicker
                                value={selectedYear}
                                onChange={(yr) => setSelectedYear(yr)}
                                allowAll={true}
                                size="sm"
                            />
                        </div>
                        {!isDepartmentAdmin && (
                            <div className="col-12 col-sm-6 col-md-2">
                                <label className="form-label small fw-semibold text-muted mb-1">Department Scope</label>
                                <select
                                    className="form-select form-select-sm"
                                    value={filterDepartment}
                                    onChange={(e) => setFilterDepartment(e.target.value)}
                                >
                                    <option value="">All Scopes</option>
                                    <option value="global">University-wide Only</option>
                                    {departments.map(d => (
                                        <option key={d.id} value={d.id}>{d.name}</option>
                                    ))}
                                </select>
                            </div>
                        )}
                        <div className="col-12 col-sm-6 col-md-2">
                            <label className="form-label small fw-semibold text-muted mb-1">Status</label>
                            <select
                                className="form-select form-select-sm"
                                value={filterStatus}
                                onChange={(e) => setFilterStatus(e.target.value)}
                            >
                                <option value="">All Status</option>
                                <option value="active">Active Only</option>
                                <option value="inactive">Inactive Only</option>
                            </select>
                        </div>
                        <div className={`col-12 col-sm-6 ${isDepartmentAdmin ? 'col-md-5' : 'col-md-3'} ms-auto`}>
                            <label className="form-label small fw-semibold text-muted mb-1">Search Holiday</label>
                            <form onSubmit={handleSearchSubmit} className="input-group input-group-sm">
                                <input
                                    type="text"
                                    className="form-control"
                                    placeholder="Search by title or description..."
                                    value={searchQuery}
                                    onChange={(e) => setSearchQuery(e.target.value)}
                                />
                                <button className="btn btn-outline-secondary" type="submit">
                                    <i className="bi bi-search"></i>
                                </button>
                                {searchQuery && (
                                    <button
                                        className="btn btn-outline-danger"
                                        type="button"
                                        onClick={() => { setSearchQuery(''); fetchHolidays(); }}
                                    >
                                        <i className="bi bi-x"></i>
                                    </button>
                                )}
                            </form>
                        </div>
                    </div>
                </div>
            </div>

            {/* Table */}
            <div className="card border-0 shadow-sm rounded-4 overflow-hidden bg-white">
                <DataTable
                    columns={columns}
                    data={paginatedHolidays}
                    loading={loading}
                    page={page}
                    totalPages={totalPages}
                    totalRows={filteredHolidays.length}
                    setPage={setPage}
                    emptyMessage="No holidays found for this session / year."
                />
            </div>

            {/* Add / Edit Form Modal */}
            <FormModal
                show={modalOpen}
                onClose={() => setModalOpen(false)}
                title={isEditMode ? "Edit Holiday" : "Declare New Holiday"}
                onSubmit={handleSubmit}
                isSubmitting={submitting}
                submitLabel={isEditMode ? "Save Changes" : "Create Holiday"}
                size="md"
            >
                <div className="mb-3">
                    <label className="form-label fw-semibold">Holiday Name / Title <span className="text-danger">*</span></label>
                    <input
                        type="text"
                        className="form-control"
                        placeholder="e.g. Diwali Vacation, Gandhi Jayanti, Annual Sports Day"
                        value={formData.name}
                        onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                        required
                    />
                </div>

                <div className="row g-3 mb-2">
                    <div className="col-md-6">
                        <label className="form-label fw-semibold">From Date <span className="text-danger">*</span></label>
                        <input
                            type="date"
                            className="form-control"
                            value={formData.from_date}
                            onChange={handleFromDateChange}
                            required
                        />
                    </div>
                    <div className="col-md-6">
                        <label className="form-label fw-semibold">To Date <span className="text-danger">*</span></label>
                        <input
                            type="date"
                            className="form-control"
                            value={formData.to_date}
                            min={formData.from_date || undefined}
                            onChange={handleToDateChange}
                            required
                        />
                    </div>
                </div>

                {(() => {
                    const dayCount = getSelectedDayCount();
                    if (!formData.from_date) return null;
                    if (dayCount < 1) {
                        return (
                            <div className="mb-3 small text-danger fw-medium">
                                <i className="bi bi-exclamation-triangle-fill me-1"></i>
                                To Date cannot be earlier than From Date.
                            </div>
                        );
                    }
                    return (
                        <div className="mb-3">
                            <span className="badge bg-primary bg-opacity-10 text-primary border border-primary border-opacity-25 px-2 py-1 fw-medium">
                                <i className="bi bi-calendar-range me-1"></i>
                                {dayCount === 1
                                    ? 'Single Day Holiday (1 day)'
                                    : `${dayCount} Days Holiday Range (${formData.from_date} to ${formData.to_date})`}
                            </span>
                            {isEditMode && dayCount > 1 && (
                                <span className="text-muted small ms-2">
                                    Updates current date &amp; adds remaining days.
                                </span>
                            )}
                        </div>
                    );
                })()}

                <div className="row g-3 mb-3">
                    <div className="col-md-8">
                        <label className="form-label fw-semibold">Academic Session <span className="text-danger">*</span></label>
                        <select
                            className="form-select"
                            value={formData.session_id}
                            onChange={(e) => setFormData({ ...formData, session_id: e.target.value })}
                            required
                        >
                            <option value="">Select Session</option>
                            {sessions.map(s => (
                                <option key={s.id} value={s.id}>{s.name} {s.is_active ? '(Active)' : ''}</option>
                            ))}
                        </select>
                    </div>
                    <div className="col-md-4">
                        <label className="form-label fw-semibold">Year <span className="text-danger">*</span></label>
                        <YearPicker
                            value={formData.year}
                            onChange={(yr) => setFormData({ ...formData, year: yr })}
                            allowAll={false}
                            required={true}
                        />
                    </div>
                </div>

                <div className="mb-3">
                    <label className="form-label fw-semibold">Applicable Scope</label>
                    {isDepartmentAdmin ? (
                        <input
                            type="text"
                            className="form-control bg-light"
                            value={myDepartment ? `${myDepartment.name} (${myDepartment.short_code})` : 'My Department'}
                            disabled
                        />
                    ) : (
                        <select
                            className="form-select"
                            value={formData.department_id}
                            onChange={(e) => setFormData({ ...formData, department_id: e.target.value })}
                        >
                            <option value="">All Departments (University-wide)</option>
                            {departments.map(d => (
                                <option key={d.id} value={d.id}>{d.name}</option>
                            ))}
                        </select>
                    )}
                    <div className="form-text small">
                        {isDepartmentAdmin ? "Applies to your department." : "Leave as 'All Departments' for university holidays."}
                    </div>
                </div>

                <div className="mb-3">
                    <label className="form-label fw-semibold">Description / Remarks (Optional)</label>
                    <textarea
                        className="form-control"
                        rows="3"
                        placeholder="Add reason or official order reference..."
                        value={formData.description}
                        onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                    ></textarea>
                </div>

                <div className="card bg-light border-0 rounded-4">
                    <div className="card-body py-2 px-3">
                        <div className="form-check form-switch mb-0 d-flex align-items-center justify-content-between">
                            <label className="form-check-label fw-semibold small m-0" htmlFor="isHolidayActiveSwitch" style={{ cursor: 'pointer' }}>
                                Active Holiday <span className="text-muted fw-normal">(Inactive holidays are ignored by timetable &amp; alerts)</span>
                            </label>
                            <input
                                className="form-check-input m-0"
                                type="checkbox"
                                id="isHolidayActiveSwitch"
                                checked={Boolean(formData.is_active)}
                                onChange={(e) => setFormData({ ...formData, is_active: e.target.checked })}
                                style={{ cursor: 'pointer' }}
                            />
                        </div>
                    </div>
                </div>
            </FormModal>

            {/* ── Bulk Upload Modal ── */}
            {bulkModalOpen && (
                <div className="modal d-block" style={{ background: 'rgba(0,0,0,0.5)', zIndex: 1055 }} onClick={(e) => { if (e.target === e.currentTarget) setBulkModalOpen(false); }}>
                    <div className="modal-dialog modal-lg modal-dialog-centered">
                        <div className="modal-content border-0 shadow-lg rounded-4">
                            {/* Header */}
                            <div className="modal-header border-0 pb-0" style={{ background: 'linear-gradient(135deg, #4f46e5 0%, #7c3aed 100%)', borderRadius: '16px 16px 0 0' }}>
                                <div className="d-flex align-items-center gap-3 py-2">
                                    <div className="rounded-circle d-flex align-items-center justify-content-center bg-white bg-opacity-25" style={{ width: '40px', height: '40px' }}>
                                        <i className="bi bi-cloud-upload-fill text-white fs-5"></i>
                                    </div>
                                    <div>
                                        <h5 className="modal-title text-white fw-bold mb-0">Bulk Upload Holidays</h5>
                                        <div className="text-white opacity-75" style={{ fontSize: '12px' }}>Upload CSV or Excel file with holiday data</div>
                                    </div>
                                </div>
                                <button type="button" className="btn-close btn-close-white ms-auto" onClick={() => setBulkModalOpen(false)}></button>
                            </div>

                            <div className="modal-body p-4">
                                {/* Step 1 - Template */}
                                <div className="mb-4 p-3 rounded-3" style={{ background: '#f0fdf4', border: '1px solid #bbf7d0' }}>
                                    <div className="d-flex align-items-start gap-3">
                                        <div className="rounded-circle bg-success text-white d-flex align-items-center justify-content-center fw-bold" style={{ width: '28px', height: '28px', flexShrink: 0, fontSize: '13px' }}>1</div>
                                        <div className="flex-grow-1">
                                            <div className="fw-semibold text-success-emphasis mb-1">Download & Fill Template</div>
                                            <div className="text-muted small mb-2">
                                                Use our pre-formatted CSV template. Columns: <code>name</code>, <code>from_date</code> (YYYY-MM-DD), <code>to_date</code> (YYYY-MM-DD, optional for single day), <code>department_scope</code>, <code>description</code>.
                                                <div className="mt-1 text-success-emphasis">
                                                    <i className="bi bi-info-circle me-1"></i>
                                                    Date ranges (<code>from_date</code> to <code>to_date</code>) automatically create holidays for every day in the range.
                                                </div>
                                                {isDepartmentAdmin ? (
                                                    <div className="mt-1 text-primary fw-medium">
                                                        <i className="bi bi-building me-1"></i>
                                                        Your uploaded holidays will apply only to <strong>{myDepartment ? `${myDepartment.name} (${myDepartment.short_code})` : 'your department'}</strong>.
                                                    </div>
                                                ) : (
                                                    departments.length > 0 && (
                                                        <div className="mt-1 text-muted">
                                                            <strong>Valid <code>department_scope</code> values:</strong> <code>University-wide</code> or dept code: {departments.map(d => <code key={d.id} className="me-1">{d.short_code}</code>)}
                                                        </div>
                                                    )
                                                )}
                                            </div>
                                            <button className="btn btn-success btn-sm d-inline-flex align-items-center gap-2" onClick={handleDownloadTemplate} style={{ borderRadius: '8px', fontWeight: 600 }}>
                                                <i className="bi bi-download"></i> Download CSV Template
                                            </button>
                                        </div>
                                    </div>
                                </div>

                                {/* Step 2 - Configure scope */}
                                <div className="row g-3 mb-4">
                                    <div className="col-12 col-md-5">
                                        <label className="form-label fw-semibold small">Academic Session <span className="text-danger">*</span></label>
                                        <select className="form-select form-select-sm" value={selectedSession} onChange={(e) => setSelectedSession(e.target.value)}>
                                            {sessions.map(s => (
                                                <option key={s.id} value={s.id}>{s.name} {s.is_active ? '(Active)' : ''}</option>
                                            ))}
                                        </select>
                                        <div className="form-text">Holidays will be linked to this session.</div>
                                    </div>
                                    <div className="col-12 col-md-3">
                                        <label className="form-label fw-semibold small">Year Filter (Optional)</label>
                                        <YearPicker
                                            value={selectedYear}
                                            onChange={(yr) => setSelectedYear(yr)}
                                            allowAll={true}
                                            size="sm"
                                        />
                                        <div className="form-text">Only rows matching this year will be imported.</div>
                                    </div>
                                    <div className="col-12 col-md-4">
                                        <label className="form-label fw-semibold small">Department Scope</label>
                                        {isDepartmentAdmin ? (
                                            <>
                                                <input
                                                    type="text"
                                                    className="form-control form-control-sm bg-light"
                                                    value={myDepartment ? `${myDepartment.name} (${myDepartment.short_code})` : 'My Department'}
                                                    disabled
                                                />
                                                <div className="form-text">Locked to your department.</div>
                                            </>
                                        ) : (
                                            <>
                                                <select className="form-select form-select-sm" value={bulkDeptScope} onChange={(e) => setBulkDeptScope(e.target.value)}>
                                                    <option value="auto">Use CSV/File Scope (Auto)</option>
                                                    <option value="global">Force University-wide (All Rows)</option>
                                                    {departments.map(d => (
                                                        <option key={d.id} value={d.id}>Force: {d.name} ({d.short_code})</option>
                                                    ))}
                                                </select>
                                                <div className="form-text">
                                                    {bulkDeptScope === 'auto'
                                                        ? 'Reads department_scope column per row.'
                                                        : 'Overrides department_scope for all rows.'}
                                                </div>
                                            </>
                                        )}
                                    </div>
                                </div>

                                {/* Step 3 - Upload file */}
                                <div className="mb-4">
                                    <label className="form-label fw-semibold small">Step 2: Select File to Upload <span className="text-danger">*</span></label>
                                    <div
                                        className="border rounded-3 p-4 text-center position-relative"
                                        style={{
                                            borderStyle: 'dashed !important',
                                            borderColor: bulkFile ? '#4f46e5' : '#d1d5db',
                                            background: bulkFile ? 'rgba(79,70,229,0.04)' : '#fafafa',
                                            cursor: 'pointer',
                                            borderWidth: '2px',
                                            borderStyle: 'dashed'
                                        }}
                                        onClick={() => fileInputRef.current?.click()}
                                    >
                                        {bulkFile ? (
                                            <div className="d-flex align-items-center justify-content-center gap-3">
                                                <i className="bi bi-file-earmark-spreadsheet-fill text-success fs-3"></i>
                                                <div className="text-start">
                                                    <div className="fw-semibold text-dark">{bulkFile.name}</div>
                                                    <div className="text-muted small">{(bulkFile.size / 1024).toFixed(1)} KB</div>
                                                </div>
                                                <button className="btn btn-sm btn-outline-danger ms-2" onClick={(e) => { e.stopPropagation(); setBulkFile(null); if (fileInputRef.current) fileInputRef.current.value = ''; }}>
                                                    <i className="bi bi-x"></i>
                                                </button>
                                            </div>
                                        ) : (
                                            <>
                                                <i className="bi bi-cloud-arrow-up text-primary fs-1 mb-2 d-block"></i>
                                                <div className="fw-semibold text-dark mb-1">Click to select or drag & drop</div>
                                                <div className="text-muted small">Supports: CSV, XLSX, XLS (max 5 MB)</div>
                                            </>
                                        )}
                                        <input
                                            ref={fileInputRef}
                                            type="file"
                                            accept=".csv,.xlsx,.xls"
                                            onChange={handleBulkFileChange}
                                            className="position-absolute top-0 start-0 w-100 h-100 opacity-0"
                                            style={{ cursor: 'pointer' }}
                                        />
                                    </div>
                                </div>

                                {/* Result Summary */}
                                {bulkResult && (
                                    <div className="mb-3 p-3 rounded-3" style={{ background: bulkResult.inserted > 0 ? '#f0fdf4' : '#fff7ed', border: `1px solid ${bulkResult.inserted > 0 ? '#bbf7d0' : '#fed7aa'}` }}>
                                        <div className="fw-bold mb-2" style={{ color: bulkResult.inserted > 0 ? '#166534' : '#9a3412' }}>
                                            <i className={`bi bi-${bulkResult.inserted > 0 ? 'check-circle-fill' : 'exclamation-circle-fill'} me-2`}></i>
                                            Upload Result
                                        </div>
                                        <div className="d-flex gap-4 mb-2">
                                            <div className="text-center">
                                                <div className="fs-4 fw-bold text-success">{bulkResult.inserted}</div>
                                                <div className="small text-muted">Added</div>
                                            </div>
                                            <div className="text-center">
                                                <div className="fs-4 fw-bold text-warning">{bulkResult.skipped}</div>
                                                <div className="small text-muted">Skipped</div>
                                            </div>
                                        </div>
                                        {bulkResult.errors?.length > 0 && (
                                            <details className="mt-2">
                                                <summary className="small fw-semibold text-muted" style={{ cursor: 'pointer' }}>
                                                    View skipped details ({bulkResult.errors.length})
                                                </summary>
                                                <div className="mt-2 small" style={{ maxHeight: '120px', overflowY: 'auto' }}>
                                                    {bulkResult.errors.map((e, i) => (
                                                        <div key={i} className="text-danger py-1 border-bottom">
                                                            <strong>{e.row}</strong>: {e.reason}
                                                        </div>
                                                    ))}
                                                </div>
                                            </details>
                                        )}
                                    </div>
                                )}
                            </div>

                            {/* Footer */}
                            <div className="modal-footer border-0 pt-0 px-4 pb-4">
                                <button className="btn btn-light" onClick={() => setBulkModalOpen(false)} style={{ borderRadius: '8px' }}>
                                    Close
                                </button>
                                <button
                                    className="btn btn-primary d-flex align-items-center gap-2"
                                    onClick={handleBulkUpload}
                                    disabled={!bulkFile || bulkUploading}
                                    style={{ borderRadius: '8px', fontWeight: 600 }}
                                >
                                    {bulkUploading ? (
                                        <><span className="spinner-border spinner-border-sm"></span> Uploading...</>
                                    ) : (
                                        <><i className="bi bi-cloud-upload"></i> Upload Holidays</>
                                    )}
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default Holidays;
