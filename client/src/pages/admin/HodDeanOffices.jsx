import { useState, useEffect, useMemo } from 'react';
import api from '../../utils/api';
import { toast } from 'react-toastify';
import { safeDelete, showSuccess } from '../../utils/alerts';
import FormModal from '../../components/common/FormModal';
import PageHeader from '../../components/common/PageHeader';
import DataTable from '../../components/common/DataTable';
import ActionButtons from '../../components/common/ActionButtons';
import { useForm } from 'react-hook-form';
import Swal from 'sweetalert2';
import * as XLSX from 'xlsx';
import { exportToExcel } from '../../utils/exportToExcel';

const TEMPLATE_COLUMNS = [
    { header: 'Department Code', key: 'department_code' },
    { header: 'Name', key: 'name' },
    { header: 'Designation', key: 'designation' },
    { header: 'Dean / HOD', key: 'office_role' },
    { header: 'Intercom', key: 'intercom' },
    { header: 'Room No (Block in Room Name)', key: 'room_no' }
];

const TEMPLATE_SAMPLE_ROWS = [
    {
        department_code: 'CSE',
        name: 'Dr. Akhilesh A. Waoo',
        designation: 'Professor & Head',
        office_role: 'HOD',
        intercom: '201',
        room_no: 'E Block - A2'
    },
    {
        department_code: 'FET',
        name: 'Prof. G.K. Pradhan',
        designation: 'Professor & Dean',
        office_role: 'Dean',
        intercom: '104',
        room_no: 'E Block in B13'
    },
    {
        department_code: 'AGST',
        name: 'Dr. S.S. Tomar',
        designation: 'Professor & Dean / HOD',
        office_role: 'HOD / Dean',
        intercom: '305',
        room_no: 'D Block D2'
    }
];

const HodDeanOffices = () => {
    const [offices, setOffices] = useState([]);
    const [stats, setStats] = useState({ total: 0, dean_count: 0, hod_count: 0, dept_count: 0 });
    const [departments, setDepartments] = useState([]);
    const [rooms, setRooms] = useState([]);
    const [loading, setLoading] = useState(true);

    const [searchTerm, setSearchTerm] = useState('');
    const [deptFilter, setDeptFilter] = useState('');
    const [roleFilter, setRoleFilter] = useState('');
    const [buildingFilter, setBuildingFilter] = useState('');
    const [page, setPage] = useState(1);
    const [totalPages, setTotalPages] = useState(1);
    const [totalRows, setTotalRows] = useState(0);

    const [selectedIds, setSelectedIds] = useState([]);
    const [showModal, setShowModal] = useState(false);
    const [editItem, setEditItem] = useState(null);

    const [showBulkUpload, setShowBulkUpload] = useState(false);
    const [bulkFile, setBulkFile] = useState(null);
    const [isUploading, setIsUploading] = useState(false);
    const [bulkErrors, setBulkErrors] = useState(null);
    const [bulkSummary, setBulkSummary] = useState(null);
    const [showExportDropdown, setShowExportDropdown] = useState(false);

    const { register, handleSubmit, reset, setValue, watch, formState: { errors, isSubmitting } } = useForm({
        defaultValues: {
            department_id: '',
            department_code: '',
            name: '',
            designation: '',
            office_role: 'HOD',
            intercom: '',
            building_name: '',
            room_no: '',
            is_active: true
        }
    });

    const selectedModalDeptId = watch('department_id');
    const selectedModalBuilding = watch('building_name');

    const fetchDepartments = async () => {
        try {
            const res = await api.get('/departments?limit=200');
            if (res.data.success) setDepartments(res.data.data || []);
        } catch (err) {
            console.error('Failed to fetch departments', err);
        }
    };

    const fetchRooms = async () => {
        try {
            const res = await api.get('/rooms?limit=2000');
            if (res.data.success) setRooms(res.data.data || []);
        } catch (err) {
            console.error('Failed to fetch rooms', err);
        }
    };

    const fetchOffices = async () => {
        try {
            setLoading(true);
            let url = `/hod-dean-offices?page=${page}&limit=25&search=${encodeURIComponent(searchTerm)}`;
            if (deptFilter) url += `&department_id=${deptFilter}`;
            if (roleFilter) url += `&office_role=${encodeURIComponent(roleFilter)}`;
            if (buildingFilter) url += `&building=${encodeURIComponent(buildingFilter)}`;

            const res = await api.get(url);
            if (res.data.success) {
                setOffices(res.data.data || []);
                if (res.data.stats) setStats(res.data.stats);
                setTotalPages(res.data.pagination?.totalPages || 1);
                setTotalRows(res.data.pagination?.totalRows || 0);
                setSelectedIds([]);
            }
        } catch {
            toast.error('Failed to fetch HOD / Dean office records');
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        fetchDepartments();
        fetchRooms();
    }, []);

    useEffect(() => {
        fetchOffices();
    }, [page, searchTerm, deptFilter, roleFilter, buildingFilter]);

    const buildingOptions = useMemo(() => {
        const set = new Set();
        rooms.forEach(r => { if (r.building) set.add(String(r.building).trim()); });
        offices.forEach(o => { if (o.building_name) set.add(String(o.building_name).trim()); });
        return Array.from(set).filter(Boolean).sort((a, b) => a.localeCompare(b));
    }, [rooms, offices]);

    const roomSuggestions = useMemo(() => {
        const effectiveDeptId = selectedModalDeptId;
        return [...rooms]
            .filter(r => !selectedModalBuilding || String(r.building || '').toLowerCase() === selectedModalBuilding.toLowerCase())
            .sort((a, b) => {
                const aOffice = Number(a.is_office) === 1 || a.room_type === 'office' ? 0 : 1;
                const bOffice = Number(b.is_office) === 1 || b.room_type === 'office' ? 0 : 1;
                if (aOffice !== bOffice) return aOffice - bOffice;
                const aSameDept = effectiveDeptId && (Number(a.department_id) === Number(effectiveDeptId) || (Array.isArray(a.department_ids) && a.department_ids.includes(Number(effectiveDeptId)))) ? 0 : 1;
                const bSameDept = effectiveDeptId && (Number(b.department_id) === Number(effectiveDeptId) || (Array.isArray(b.department_ids) && b.department_ids.includes(Number(effectiveDeptId)))) ? 0 : 1;
                if (aSameDept !== bSameDept) return aSameDept - bSameDept;
                return String(a.room_number || '').localeCompare(String(b.room_number || ''));
            })
            .map(r => (r.building ? `${r.building} - ${r.room_number}` : String(r.room_number || '')));
    }, [rooms, selectedModalDeptId, selectedModalBuilding]);

    const openAddModal = () => {
        setEditItem(null);
        reset({
            department_id: '',
            department_code: '',
            name: '',
            designation: '',
            office_role: 'HOD',
            intercom: '',
            building_name: '',
            room_no: '',
            is_active: true
        });
        setShowModal(true);
    };

    const openEditModal = (row) => {
        setEditItem(row);
        reset({
            department_id: row.department_id || '',
            department_code: row.department_code || row.display_department_code || '',
            name: row.name || '',
            designation: row.designation || '',
            office_role: row.office_role || 'HOD',
            intercom: row.intercom || '',
            building_name: row.building_name || '',
            room_no: row.room_no || '',
            is_active: Number(row.is_active) === 1 || row.is_active === true
        });
        setShowModal(true);
    };

    const handleDepartmentSelectChange = (e) => {
        const val = e.target.value;
        setValue('department_id', val);
        const matched = departments.find(d => String(d.id) === String(val));
        if (matched?.short_code) {
            setValue('department_code', matched.short_code);
        }
    };

    const onSubmit = async (data) => {
        try {
            const payload = {
                ...data,
                department_id: data.department_id ? Number(data.department_id) : null,
                is_active: data.is_active ? 1 : 0
            };
            if (editItem) {
                await api.put(`/hod-dean-offices/${editItem.id}`, payload);
                showSuccess('HOD / Dean office updated');
            } else {
                await api.post('/hod-dean-offices', payload);
                showSuccess('HOD / Dean office added');
            }
            setShowModal(false);
            fetchOffices();
        } catch (error) {
            toast.error(error.response?.data?.message || error.response?.data?.errors?.[0]?.msg || 'Operation failed');
        }
    };

    const handleDelete = (id, name) => {
        safeDelete(`Office Record (${name})`, async () => {
            try {
                await api.delete(`/hod-dean-offices/${id}`);
                showSuccess('Record deleted');
                fetchOffices();
            } catch (error) {
                toast.error(error.response?.data?.message || 'Failed to delete');
            }
        });
    };

    const handleBulkDelete = async () => {
        if (selectedIds.length === 0) return;
        const { isConfirmed } = await Swal.fire({
            title: `Delete ${selectedIds.length} record(s)?`,
            text: 'Selected HOD / Dean office records will be permanently removed.',
            icon: 'warning',
            showCancelButton: true,
            confirmButtonColor: '#dc3545',
            confirmButtonText: 'Yes, Delete'
        });
        if (!isConfirmed) return;
        try {
            const res = await api.post('/hod-dean-offices/bulk-delete', { ids: selectedIds });
            if (res.data.success) {
                showSuccess(res.data.message);
                setSelectedIds([]);
                fetchOffices();
            }
        } catch (error) {
            toast.error(error.response?.data?.message || 'Bulk delete failed');
        }
    };

    const handleToggleStatus = async (row) => {
        try {
            const res = await api.patch(`/hod-dean-offices/${row.id}/toggle-status`);
            if (res.data.success) {
                toast.success(res.data.message);
                fetchOffices();
            }
        } catch (err) {
            toast.error(err.response?.data?.message || 'Failed to update status');
        }
    };

    const handleDownloadTemplate = () => {
        const headers = TEMPLATE_COLUMNS.map(c => c.header);
        const data = TEMPLATE_SAMPLE_ROWS.map(row => TEMPLATE_COLUMNS.map(c => row[c.key] ?? ''));
        const ws = XLSX.utils.aoa_to_sheet([headers, ...data]);
        ws['!cols'] = [
            { wch: 18 },
            { wch: 26 },
            { wch: 24 },
            { wch: 14 },
            { wch: 14 },
            { wch: 30 }
        ];
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, 'HOD_Dean_Offices');
        XLSX.writeFile(wb, 'hod_dean_office_template.csv');
    };

    const handleExportExcel = async (isTemplateOnly = false) => {
        setShowExportDropdown(false);
        const columns = TEMPLATE_COLUMNS;

        if (isTemplateOnly) {
            await exportToExcel({
                filename: 'HOD_Dean_Office_Template',
                sheetName: 'HOD_Dean_Offices',
                columns,
                data: TEMPLATE_SAMPLE_ROWS,
                excludeTitleAndNotes: true
            });
            return;
        }

        const toastId = toast.info('Preparing export...', { autoClose: false });
        try {
            let url = `/hod-dean-offices?page=1&limit=5000&search=${encodeURIComponent(searchTerm)}`;
            if (deptFilter) url += `&department_id=${deptFilter}`;
            if (roleFilter) url += `&office_role=${encodeURIComponent(roleFilter)}`;
            if (buildingFilter) url += `&building=${encodeURIComponent(buildingFilter)}`;
            const res = await api.get(url);
            toast.dismiss(toastId);

            const rows = res.data?.data || [];
            if (rows.length === 0) return toast.warning('No records found to export.');

            const currentDate = new Date().toISOString().split('T')[0];
            await exportToExcel({
                filename: `HOD_Dean_Offices_${currentDate}`,
                sheetName: 'HOD_Dean_Offices',
                columns,
                data: rows.map(r => ({
                    department_code: r.display_department_code || r.department_code || '',
                    name: r.name || '',
                    designation: r.designation || '',
                    office_role: r.office_role || 'HOD',
                    intercom: r.intercom || '',
                    room_no: r.room_no || ''
                })),
                excludeTitleAndNotes: true
            });
        } catch {
            toast.dismiss(toastId);
            toast.error('Failed to export records');
        }
    };

    const handleBulkUpload = async (e) => {
        e.preventDefault();
        if (!bulkFile) {
            toast.warning('Please select an Excel or CSV file');
            return;
        }
        const formData = new FormData();
        formData.append('file', bulkFile);
        try {
            setIsUploading(true);
            setBulkErrors(null);
            setBulkSummary(null);
            const res = await api.post('/hod-dean-offices/bulk', formData, {
                headers: { 'Content-Type': 'multipart/form-data' }
            });
            if (res.data.success) {
                setBulkSummary(res.data.summary);
                if (res.data.errors && res.data.errors.length > 0) {
                    setBulkErrors(res.data.errors);
                    toast.warning('Upload finished with some warnings/errors.');
                } else {
                    toast.success(res.data.message);
                    setShowBulkUpload(false);
                }
                fetchOffices();
            }
        } catch (error) {
            setBulkErrors([error.response?.data?.message || 'Server error during bulk upload']);
        } finally {
            setIsUploading(false);
        }
    };

    const toggleSelectAll = (e) => {
        if (e.target.checked) {
            setSelectedIds(offices.map(o => o.id));
        } else {
            setSelectedIds([]);
        }
    };

    const toggleRowSelect = (id) => {
        setSelectedIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);
    };

    const getRoleBadge = (roleStr) => {
        const lower = String(roleStr || '').toLowerCase();
        if (lower.includes('hod') && lower.includes('dean')) {
            return <span className="badge rounded-pill" style={{ backgroundColor: '#ede9fe', color: '#5b21b6', border: '1px solid #c4b5fd' }}>{roleStr}</span>;
        }
        if (lower.includes('dean')) {
            return <span className="badge rounded-pill" style={{ backgroundColor: '#fef3c7', color: '#92400e', border: '1px solid #fcd34d' }}><i className="bi bi-award-fill me-1"></i>{roleStr}</span>;
        }
        if (lower.includes('director')) {
            return <span className="badge rounded-pill" style={{ backgroundColor: '#ccfbf1', color: '#115e59', border: '1px solid #5eead4' }}>{roleStr}</span>;
        }
        return <span className="badge rounded-pill" style={{ backgroundColor: '#e0f2fe', color: '#0369a1', border: '1px solid #bae6fd' }}><i className="bi bi-person-workspace me-1"></i>{roleStr || 'HOD'}</span>;
    };

    const columns = [
        {
            label: (
                <input
                    type="checkbox"
                    className="form-check-input"
                    checked={offices.length > 0 && selectedIds.length === offices.length}
                    onChange={toggleSelectAll}
                />
            ),
            headerStyle: { width: '44px', paddingLeft: '16px' }
        },
        { label: 'Dept Code', headerStyle: { width: '120px' } },
        { label: 'Name & Designation' },
        { label: 'Dean / HOD', headerStyle: { width: '130px' } },
        { label: 'Intercom', headerStyle: { width: '130px' } },
        { label: 'Room No (Block)', headerStyle: { minWidth: '180px' } },
        { label: 'Status', headerStyle: { width: '95px' } },
        { label: 'Actions', headerStyle: { width: '100px', textAlign: 'right' } }
    ];

    return (
        <div>
            <PageHeader
                title="HOD / Dean Offices"
                subtitle="Manage HOD & Dean office directory, intercom extensions, and cabin locations (separate from teaching faculty)"
                icon="bi-briefcase-fill"
                actionButton={{ label: 'Add HOD / Dean Office', icon: 'bi-plus-lg', onClick: openAddModal }}
            />

            <div className="alert alert-info d-flex align-items-center shadow-sm border-0 mb-4 rounded-3" role="alert">
                <i className="bi bi-shield-lock-fill text-info fs-4 me-3"></i>
                <div className="small">
                    <strong>Super Admin Exclusive Directory:</strong> Manages <strong>HOD</strong> &amp; <strong>Dean</strong> offices, intercom extensions, and room locations (with Block) separately from <em>Teaching Teachers / Faculty Members</em>.
                </div>
            </div>

            <div className="d-flex flex-wrap justify-content-start justify-content-sm-end mb-3 px-2 gap-2">
                {selectedIds.length > 0 && (
                    <button onClick={handleBulkDelete} className="btn btn-sm btn-danger rounded-pill shadow-sm d-inline-flex align-items-center">
                        <i className="bi bi-trash3-fill me-1"></i> Delete Selected ({selectedIds.length})
                    </button>
                )}
                <button
                    onClick={() => { setBulkFile(null); setBulkErrors(null); setBulkSummary(null); setShowBulkUpload(true); }}
                    className="btn btn-sm btn-primary rounded-pill shadow-sm d-inline-flex align-items-center"
                >
                    <i className="bi bi-cloud-upload me-1"></i>
                    <span className="d-none d-sm-inline">Bulk Upload</span>
                    <span className="d-sm-none">Upload</span>
                </button>
                <div className="dropdown d-inline-block" style={{ position: 'relative' }}>
                    <button
                        className="btn btn-sm btn-outline-success rounded-pill shadow-sm dropdown-toggle d-inline-flex align-items-center"
                        type="button"
                        onClick={() => setShowExportDropdown(prev => !prev)}
                        onBlur={() => setTimeout(() => setShowExportDropdown(false), 200)}
                    >
                        <i className="bi bi-file-earmark-excel me-1"></i>
                        <span className="d-none d-sm-inline">Export Excel</span>
                        <span className="d-sm-none">Export</span>
                    </button>
                    {showExportDropdown && (
                        <ul className="dropdown-menu dropdown-menu-end shadow show" style={{ position: 'absolute', right: 0, top: '100%', zIndex: 1050 }}>
                            <li>
                                <button className="dropdown-item py-2" onClick={() => handleExportExcel(false)}>
                                    <i className="bi bi-download me-2 text-success"></i>
                                    <strong>Full Data Export (Upload Ready)</strong>
                                </button>
                            </li>
                            <li><hr className="dropdown-divider" /></li>
                            <li>
                                <button className="dropdown-item py-2" onClick={() => handleExportExcel(true)}>
                                    <i className="bi bi-file-earmark-spreadsheet me-2 text-primary"></i>
                                    <strong>Export Template (Sample)</strong>
                                </button>
                            </li>
                        </ul>
                    )}
                </div>
            </div>

            {/* Stats Strip */}
            <div style={{ marginBottom: '24px' }}>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '12px' }}>
                    {[
                        { icon: 'bi-briefcase-fill', label: 'Total Offices', value: stats.total, gradient: 'linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%)', shadow: 'rgba(99,102,241,0.3)' },
                        { icon: 'bi-award-fill', label: 'Dean Offices', value: stats.dean_count, gradient: 'linear-gradient(135deg, #f59e0b 0%, #fbbf24 100%)', shadow: 'rgba(245,158,11,0.3)' },
                        { icon: 'bi-person-workspace', label: 'HOD Offices', value: stats.hod_count, gradient: 'linear-gradient(135deg, #0ea5e9 0%, #38bdf8 100%)', shadow: 'rgba(14,165,233,0.3)' },
                        { icon: 'bi-building-check', label: 'Depts Covered', value: stats.dept_count, gradient: 'linear-gradient(135deg, #10b981 0%, #34d399 100%)', shadow: 'rgba(16,185,129,0.3)' }
                    ].map((st, idx) => (
                        <div key={idx} className="hover-lift" style={{
                            background: 'var(--app-surface, #fff)',
                            border: '1px solid var(--app-border, #e2e8f0)',
                            borderRadius: '14px',
                            padding: '16px',
                            boxShadow: 'var(--shadow-sm, 0 1px 2px rgba(0,0,0,0.05))',
                            position: 'relative',
                            overflow: 'hidden'
                        }}>
                            <div style={{
                                width: '36px', height: '36px', borderRadius: '10px',
                                background: st.gradient, boxShadow: `0 4px 12px ${st.shadow}`,
                                display: 'flex', alignItems: 'center', justifyContent: 'center',
                                color: '#fff', fontSize: '15px', marginBottom: '12px'
                            }}>
                                <i className={`bi ${st.icon}`} />
                            </div>
                            <div style={{ fontSize: '10.5px', fontWeight: 600, letterSpacing: '0.04em', textTransform: 'uppercase', color: 'var(--text-muted, #64748b)', marginBottom: '4px' }}>
                                {st.label}
                            </div>
                            <div style={{ fontFamily: 'Outfit, sans-serif', fontSize: '26px', fontWeight: 700, color: 'var(--text-primary, #0f172a)', lineHeight: 1 }}>
                                {st.value ?? 0}
                            </div>
                        </div>
                    ))}
                </div>
            </div>

            <DataTable
                columns={columns}
                data={offices}
                loading={loading}
                searchTerm={searchTerm}
                onSearch={(val) => { setSearchTerm(val); setPage(1); }}
                searchPlaceholder="Search by name, dept code, intercom, or room..."
                rightActions={
                    <div className="d-flex flex-wrap gap-2 justify-content-md-end">
                        <select className="form-select form-select-sm bg-light rounded-pill border-0 px-3 w-auto" value={roleFilter} onChange={(e) => { setRoleFilter(e.target.value); setPage(1); }}>
                            <option value="">All Roles (Dean &amp; HOD)</option>
                            <option value="HOD">HOD Only</option>
                            <option value="Dean">Dean Only</option>
                            <option value="HOD / Dean">HOD / Dean</option>
                            <option value="Director">Director</option>
                        </select>
                        <select className="form-select form-select-sm bg-light rounded-pill border-0 px-3 w-auto" value={buildingFilter} onChange={(e) => { setBuildingFilter(e.target.value); setPage(1); }}>
                            <option value="">All Blocks</option>
                            {buildingOptions.map(b => (
                                <option key={b} value={b}>{b}</option>
                            ))}
                        </select>
                        <select className="form-select form-select-sm bg-light rounded-pill border-0 px-3 w-auto" value={deptFilter} onChange={(e) => { setDeptFilter(e.target.value); setPage(1); }}>
                            <option value="">All Departments</option>
                            {departments.map(d => (
                                <option key={d.id} value={d.id}>{d.short_code || d.name}</option>
                            ))}
                        </select>
                    </div>
                }
                page={page}
                totalPages={totalPages}
                totalRows={totalRows}
                setPage={setPage}
                emptyMessage="No HOD / Dean office records found. Add manually or bulk upload."
                emptyIcon="bi-briefcase"
                renderRow={(row) => (
                    <tr key={row.id}>
                        <td style={{ paddingLeft: '16px' }}>
                            <input
                                type="checkbox"
                                className="form-check-input"
                                checked={selectedIds.includes(row.id)}
                                onChange={() => toggleRowSelect(row.id)}
                            />
                        </td>
                        <td>
                            <span className="badge bg-primary bg-opacity-10 text-primary fw-bold px-2 py-1" title={row.department_name || row.display_department_code || ''}>
                                {row.display_department_code || '—'}
                            </span>
                        </td>
                        <td>
                            <div className="fw-bold text-dark">{row.name}</div>
                            {row.designation && <div className="small text-muted">{row.designation}</div>}
                        </td>
                        <td>{getRoleBadge(row.office_role)}</td>
                        <td>
                            {row.intercom ? (
                                <span className="font-monospace fw-semibold text-dark">
                                    <i className="bi bi-telephone-fill text-success me-1 small"></i>{row.intercom}
                                </span>
                            ) : (
                                <span className="text-muted small fst-italic">—</span>
                            )}
                        </td>
                        <td>
                            {row.room_no ? (
                                <div className="d-flex flex-wrap align-items-center gap-1">
                                    {row.building_name && (
                                        <span className="badge bg-info bg-opacity-10 text-info border border-info border-opacity-25 px-2 py-1 fw-semibold">
                                            <i className="bi bi-building me-1"></i>{row.building_name}
                                        </span>
                                    )}
                                    <span className="badge bg-light text-dark border px-2 py-1 fw-semibold">
                                        <i className="bi bi-door-open-fill text-primary me-1"></i>
                                        {row.building_name && row.room_no.toLowerCase().startsWith(`${row.building_name.toLowerCase()} - `)
                                            ? row.room_no.slice(row.building_name.length + 3)
                                            : row.room_no}
                                    </span>
                                </div>
                            ) : (
                                <span className="text-muted small fst-italic">Not specified</span>
                            )}
                        </td>
                        <td>
                            <button
                                type="button"
                                onClick={() => handleToggleStatus(row)}
                                className={`badge border-0 ${Number(row.is_active) === 1 ? 'badge-success' : 'badge-danger'}`}
                                style={{ cursor: 'pointer' }}
                                title="Click to toggle Active / Inactive status"
                            >
                                {Number(row.is_active) === 1 ? 'Active' : 'Inactive'}
                            </button>
                        </td>
                        <td style={{ paddingRight: '16px' }}>
                            <ActionButtons
                                onEdit={() => openEditModal(row)}
                                onDelete={() => handleDelete(row.id, row.name)}
                            />
                        </td>
                    </tr>
                )}
            />

            {/* Manual Add / Edit Modal */}
            <FormModal
                show={showModal}
                title={editItem ? 'Edit HOD / Dean Office' : 'Add HOD / Dean Office'}
                onClose={() => setShowModal(false)}
                onSubmit={handleSubmit(onSubmit)}
                isSubmitting={isSubmitting}
            >
                <div className="d-flex flex-column gap-3">
                    <div className="row g-3">
                        <div className="col-md-7">
                            <label className="form-label">Department <span className="text-muted small">(Optional for Central Dean)</span></label>
                            <select
                                className="form-select"
                                value={selectedModalDeptId || ''}
                                onChange={handleDepartmentSelectChange}
                            >
                                <option value="">Custom / Faculty-Wide Office (No Single Dept)</option>
                                {departments.map(d => (
                                    <option key={d.id} value={d.id}>{d.name} ({d.short_code})</option>
                                ))}
                            </select>
                        </div>
                        <div className="col-md-5">
                            <label className="form-label">Department Code</label>
                            <input
                                type="text"
                                className="form-control"
                                placeholder="e.g., CSE, FET, AGST"
                                {...register('department_code')}
                            />
                        </div>
                    </div>

                    <div className="row g-3">
                        <div className="col-md-7">
                            <label className="form-label">Name <span className="text-danger">*</span></label>
                            <input
                                type="text"
                                className={`form-control ${errors.name ? 'is-invalid' : ''}`}
                                placeholder="e.g., Dr. Akhilesh A. Waoo"
                                {...register('name', { required: 'Name is required' })}
                                autoFocus
                            />
                            {errors.name && <div className="invalid-feedback">{errors.name.message}</div>}
                        </div>
                        <div className="col-md-5">
                            <label className="form-label">Dean / HOD <span className="text-danger">*</span></label>
                            <select className={`form-select ${errors.office_role ? 'is-invalid' : ''}`} {...register('office_role', { required: 'Role is required' })}>
                                <option value="HOD">HOD</option>
                                <option value="Dean">Dean</option>
                                <option value="HOD / Dean">HOD / Dean</option>
                                <option value="Director">Director</option>
                            </select>
                            {errors.office_role && <div className="invalid-feedback">{errors.office_role.message}</div>}
                        </div>
                    </div>

                    <div className="row g-3">
                        <div className="col-md-6">
                            <label className="form-label">Designation</label>
                            <input
                                type="text"
                                list="hodDesignationList"
                                className="form-control"
                                placeholder="e.g., Professor & Head"
                                {...register('designation')}
                            />
                            <datalist id="hodDesignationList">
                                <option value="Professor & Head" />
                                <option value="Professor & Dean" />
                                <option value="Director & Head" />
                                <option value="Associate Professor & Head" />
                                <option value="Professor & HOD / Dean" />
                                <option value="Dean Academics" />
                                <option value="Assistant Professor & Incharge" />
                            </datalist>
                        </div>
                        <div className="col-md-6">
                            <label className="form-label">Intercom</label>
                            <input
                                type="text"
                                className="form-control"
                                placeholder="e.g., 201, 104"
                                {...register('intercom')}
                            />
                        </div>
                    </div>

                    <div className="row g-3">
                        <div className="col-md-5">
                            <label className="form-label">Block / Building <span className="text-muted small">(Optional)</span></label>
                            <input
                                type="text"
                                list="hodBuildingList"
                                className="form-control"
                                placeholder="e.g., E Block, B Block, D Block"
                                {...register('building_name')}
                            />
                            <datalist id="hodBuildingList">
                                {buildingOptions.map((b, i) => (
                                    <option key={i} value={b} />
                                ))}
                            </datalist>
                        </div>
                        <div className="col-md-7">
                            <label className="form-label">Room No (Block in Room Name)</label>
                            <input
                                type="text"
                                list="hodRoomSuggestions"
                                className="form-control"
                                placeholder="e.g., E Block - A2, E Block in B13, D Block D2"
                                {...register('room_no')}
                            />
                            <datalist id="hodRoomSuggestions">
                                {roomSuggestions.map((label, i) => (
                                    <option key={i} value={label} />
                                ))}
                            </datalist>
                        </div>
                        <div className="col-12 mt-1">
                            <div className="form-text">
                                Any format works: <code>E Block - A2</code>, <code>E Block in B13</code>, <code>D block d2</code>, or <code>A2 (E Block)</code> — automatically normalized with Block.
                            </div>
                        </div>
                    </div>

                    <div className="form-check form-switch mt-1">
                        <input className="form-check-input" type="checkbox" id="hodOfficeActive" {...register('is_active')} />
                        <label className="form-check-label fw-semibold small" htmlFor="hodOfficeActive">Office Active</label>
                    </div>
                </div>
            </FormModal>

            {/* Bulk Upload Modal */}
            <FormModal
                show={showBulkUpload}
                title="Bulk Upload HOD / Dean Offices"
                onClose={() => setShowBulkUpload(false)}
                onSubmit={handleBulkUpload}
                isSubmitting={isUploading}
                submitText="Upload"
            >
                <div className="mb-4 text-center">
                    <i className="bi bi-file-earmark-spreadsheet text-success mb-2" style={{ fontSize: '3rem' }}></i>
                    <h5 className="fw-bold text-dark mt-2">Download Template</h5>
                    <p className="text-muted small mb-2">Upload multiple HOD / Dean offices using the Excel / CSV template.</p>
                    <p className="small mb-2 fw-semibold">Columns: <code>Department Code</code>, <code>Name</code> (required), <code>Designation</code>, <code>Dean / HOD</code>, <code>Intercom</code>, <code>Room No (Block in Room Name)</code></p>
                    <p className="small mb-3 text-primary fw-semibold">
                        <i className="bi bi-door-open me-1"></i>Supported Room formats: <code>E Block - A2</code>, <code>E Block in B13</code>, <code>D block d2</code>, <code>A2 (E Block)</code>
                        <br />
                        <span className="text-muted fw-normal">Dean / HOD values: <code>HOD</code>, <code>Dean</code>, <code>HOD / Dean</code>, <code>Director</code></span>
                    </p>
                    <button type="button" onClick={handleDownloadTemplate} className="btn btn-sm btn-outline-success rounded-pill px-4">
                        <i className="bi bi-download me-2"></i> Download Template
                    </button>
                </div>

                <div className="mb-3">
                    <label className="form-label fw-bold text-dark">Upload Excel/CSV File <span className="text-danger">*</span></label>
                    <input
                        type="file"
                        className="form-control bg-light"
                        accept=".csv, .xlsx, .xls"
                        onChange={(e) => setBulkFile(e.target.files[0])}
                        required
                    />
                </div>

                {bulkSummary && (
                    <div className="alert alert-info py-2 small mb-3 border-0 shadow-sm">
                        <i className="bi bi-info-circle-fill me-2"></i>
                        Upload complete. Added: <span className="fw-bold">{bulkSummary.inserted}</span>, Skipped: <span className="fw-bold">{bulkSummary.skipped}</span>, Errors: <span className="fw-bold">{bulkSummary.errors}</span>
                    </div>
                )}

                {bulkErrors && (
                    <div className="alert alert-danger p-0 overflow-hidden shadow-sm border-0 mt-3 rounded-3">
                        <div className="bg-danger bg-opacity-10 px-3 py-2 border-bottom border-danger border-opacity-25 fw-bold text-danger small">
                            <i className="bi bi-exclamation-octagon-fill me-2"></i> Errors / Skipped:
                        </div>
                        <ul className="list-group list-group-flush small" style={{ maxHeight: '200px', overflowY: 'auto' }}>
                            {bulkErrors.map((err, i) => (
                                <li key={i} className="list-group-item bg-transparent text-danger py-1 px-3 border-0">{err}</li>
                            ))}
                        </ul>
                    </div>
                )}
            </FormModal>
        </div>
    );
};

export default HodDeanOffices;
