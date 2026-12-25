import React, { useState, useEffect } from 'react';
import api from '../../utils/api';
import { toast } from 'react-toastify';
import { safeDelete, showSuccess } from '../../utils/alerts';
import FormModal from '../../components/common/FormModal';
import PageHeader from '../../components/common/PageHeader';
import DataTable from '../../components/common/DataTable';
import ActionButtons from '../../components/common/ActionButtons';
import { useForm, Controller } from 'react-hook-form';
import Swal from 'sweetalert2';
import * as XLSX from 'xlsx';
import Select from 'react-select';
import { exportToExcel } from '../../utils/exportToExcel';
import { getDesignationShortCode, isLabStaffDesignation, getDesignationBadgeStyle } from '../../utils/teacherDesignationUtils';

const Rooms = () => {
    const [rooms, setRooms] = useState([]);
    const [roomStats, setRoomStats] = useState({ theory: 0, lab: 0 });
    const [loading, setLoading] = useState(true);
    const [searchTerm, setSearchTerm] = useState('');
    const [buildingFilter, setBuildingFilter] = useState('');
    const [deptFilter, setDeptFilter] = useState('');
    const [floorFilter, setFloorFilter] = useState('');
    const [typeFilter, setTypeFilter] = useState('');
    const [statusFilter, setStatusFilter] = useState('');
    const [buildings, setBuildings] = useState([]);
    const [page, setPage] = useState(1);
    const [totalPages, setTotalPages] = useState(1);
    const [totalRows, setTotalRows] = useState(0);
    const [showModal, setShowModal] = useState(false);
    const [editItem, setEditItem] = useState(null);

    // Bulk Upload state
    const [showBulkUpload, setShowBulkUpload] = useState(false);
    const [bulkFile, setBulkFile] = useState(null);
    const [isUploading, setIsUploading] = useState(false);
    const [bulkErrors, setBulkErrors] = useState(null);
    const [bulkSummary, setBulkSummary] = useState(null);
    const [showExportDropdown, setShowExportDropdown] = useState(false);

    const [departments, setDepartments] = useState([]);
    const [teachers, setTeachers] = useState([]);

    const { register, handleSubmit, reset, watch, setValue, control, formState: { errors, isSubmitting } } = useForm();

    const isLab = Boolean(watch('is_lab'));
    const isOffice = Boolean(watch('is_office'));
    const rawDeptSelection = watch('department_ids') || [];
    const selectedDeptIds = rawDeptSelection
        .map(d => d.value)
        .filter(v => v !== 'SHARED')
        .map(Number)
        .filter(n => !isNaN(n) && n > 0);

    const fetchBuildings = async () => {
        try {
            const res = await api.get('/rooms/buildings');
            if (res.data.success) setBuildings(res.data.data);
        } catch (error) {
            console.error('Failed to fetch buildings');
        }
    };

    const fetchDepartments = async () => {
        try {
            const res = await api.get('/departments?limit=100');
            if (res.data.success) setDepartments(res.data.data);
        } catch (error) {
            console.error('Failed to fetch departments');
        }
    };

    const fetchTeachers = async () => {
        try {
            const res = await api.get('/teachers?limit=1000');
            if (res.data.success) setTeachers(res.data.data);
        } catch (error) {
            console.error('Failed to fetch teachers');
        }
    };

    const fetchRooms = async () => {
        try {
            setLoading(true);
            let url = `/rooms?page=${page}&limit=50&search=${searchTerm}`;
            if (buildingFilter) url += `&building=${encodeURIComponent(buildingFilter)}`;
            if (deptFilter) url += `&department=${deptFilter}`;
            if (floorFilter) url += `&floor=${floorFilter}`;
            if (typeFilter) url += `&type=${typeFilter}`;
            if (statusFilter) url += `&status=${statusFilter}`;
            const res = await api.get(url);
            if (res.data.success) {
                setRooms(res.data.data);
                if (res.data.stats) setRoomStats(res.data.stats);
                setTotalPages(res.data.pagination.totalPages);
                setTotalRows(res.data.pagination.totalRows);
            }
        } catch (error) {
            toast.error('Failed to fetch rooms');
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => { 
        fetchBuildings();
        fetchDepartments();
        fetchTeachers();
    }, []);

    useEffect(() => { fetchRooms(); }, [page, searchTerm, buildingFilter, floorFilter, deptFilter, typeFilter, statusFilter]);

    const handleSearch = (val) => { setSearchTerm(val); setPage(1); };
    const handleBuildingFilter = (e) => { setBuildingFilter(e.target.value); setPage(1); };
    const handleFloorFilter = (e) => { setFloorFilter(e.target.value); setPage(1); };

    const SHARED_OPTION = { value: 'SHARED', label: '🌐 Shared / All Departments (Common Room)' };

    const deptOptions = [
        ...departments.map(d => ({
            value: d.id,
            label: `${d.name}${d.short_code ? ` (${d.short_code})` : ''}`
        })),
        SHARED_OPTION
    ];

    const handleDeptMultiChange = (selected, actionMeta, onChange) => {
        const list = selected || [];
        if (actionMeta?.option?.value === 'SHARED') {
            onChange([SHARED_OPTION]);
            return;
        }
        onChange(list.filter(o => o.value !== 'SHARED'));
    };

    const buildRoomDeptOptions = (room) => {
        if (Array.isArray(room.departments) && room.departments.length > 0) {
            return room.departments.map(d => ({
                value: d.id,
                label: `${d.name}${d.short_code ? ` (${d.short_code})` : ''}`
            }));
        }
        if (room.department_id) {
            const found = departments.find(d => Number(d.id) === Number(room.department_id));
            return [{
                value: room.department_id,
                label: found
                    ? `${found.name}${found.short_code ? ` (${found.short_code})` : ''}`
                    : (room.department_name || room.department_code || `Dept #${room.department_id}`)
            }];
        }
        return [SHARED_OPTION];
    };

    const openAddModal = () => {
        setEditItem(null);
        reset({ room_number: '', building: '', capacity: 30, is_lab: false, is_office: false, lab_type: '', is_active: true, is_smart_room: false, department_ids: [], incharge_ids: [] });
        setShowModal(true);
    };

    const openEditModal = (room) => {
        setEditItem(room);
        const roomIsLab = Number(room.is_lab) === 1 || room.is_lab === true || room.room_type === 'lab';
        const roomIsOffice = Number(room.is_office) === 1 || room.is_office === true || room.room_type === 'office';
        reset({
            room_number: room.room_number,
            building: room.building || '',
            capacity: Number(room.capacity) > 0 ? room.capacity : '',
            is_lab: roomIsLab,
            is_office: roomIsOffice,
            lab_type: room.lab_type || '',
            is_smart_room: Number(room.is_smart_room) === 1 || room.is_smart_room === true,
            is_active: Number(room.is_active) === 1 || room.is_active === true,
            department_ids: buildRoomDeptOptions(room),
            incharge_ids: room.incharges || []
        });
        setShowModal(true);
    };

    const onSubmit = async (data) => {
        try {
            const deptList = data.department_ids || [];
            const isSharedSelected = deptList.length === 0 || deptList.some(d => d.value === 'SHARED');
            const deptIds = isSharedSelected
                ? []
                : deptList.map(d => Number(d.value)).filter(id => !isNaN(id) && id > 0);
            const parsedCap = data.capacity !== '' && data.capacity !== null && data.capacity !== undefined
                ? parseInt(data.capacity, 10)
                : (editItem ? (Number(editItem.capacity) || 0) : 30);
            const payload = { 
                ...data, 
                capacity: isNaN(parsedCap) ? 0 : parsedCap, 
                is_lab: data.is_lab ? 1 : 0,
                is_office: data.is_office ? 1 : 0,
                lab_type: data.is_lab && data.lab_type ? data.lab_type.trim() : null,
                is_smart_room: data.is_smart_room ? 1 : 0,
                is_active: data.is_active ? 1 : 0,
                is_shared: isSharedSelected,
                department_ids: deptIds,
                department_id: deptIds.length > 0 ? deptIds[0] : '',
                incharge_ids: (data.is_lab || data.is_office) && data.incharge_ids ? data.incharge_ids.map(i => i.value) : []
            };
            if (editItem) {
                await api.put(`/rooms/${editItem.id}`, payload);
                showSuccess('Room updated');
            } else {
                await api.post('/rooms', payload);
                showSuccess('Room added');
            }
            setShowModal(false);
            fetchRooms();
        } catch (error) {
            toast.error(error.response?.data?.message || 'Operation failed');
        }
    };

    const handleToggleRoomStatus = async (room) => {
        const currentlyActive = Number(room.is_active) === 1 || room.is_active === true;
        const actionLabel = currentlyActive ? 'Deactivate' : 'Activate';
        const confirmRes = await Swal.fire({
            title: `${actionLabel} Room "${room.room_number}"?`,
            text: currentlyActive
                ? 'Inactive rooms will be excluded from Smart Room Allocator and Timetable manual slot selection.'
                : 'Active rooms will be available again in Smart Room Allocator and Timetable.',
            icon: 'question',
            showCancelButton: true,
            confirmButtonColor: currentlyActive ? '#f59e0b' : '#10b981',
            cancelButtonColor: '#6c757d',
            confirmButtonText: `Yes, ${actionLabel}`
        });
        if (!confirmRes.isConfirmed) return;
        try {
            const res = await api.patch(`/rooms/${room.id}/toggle-status`);
            showSuccess(res.data?.message || `Room ${currentlyActive ? 'deactivated' : 'activated'}`);
            fetchRooms();
        } catch (error) {
            toast.error(error.response?.data?.message || 'Failed to update room status');
        }
    };

    const handleDelete = (id, number) => {
        safeDelete(`Room ${number}`, async () => {
            try {
                await api.delete(`/rooms/${id}`);
                showSuccess('Room deleted');
                fetchRooms();
            } catch (error) {
                toast.error(error.response?.data?.message || 'Failed to delete');
            }
        });
    };

    const handleDownloadTemplate = () => {
        const headers = ["Room Number", "Building", "Capacity", "Type", "Department Code", "Lab Type (Optional)", "Lab Incharge / Faculty (Optional)"];
        const data = [
            ["101", "Main Block", 60, "Classroom", "CSE", "", ""],
            ["Lab-1", "Main Block", "", "Laboratory", "CSE", "Computer Lab", "E1985, E2665"],
            ["Lab-2", "E Block", 40, "Laboratory", "CSE + EE", "Computer / Electrical Lab", ""],
            ["Cabin-1", "E Block", 2, "Office", "CSE", "", "Aarti Singh Parihar"],
            ["R&D-1", "E Block", 25, "Office + Laboratory", "CSE + EE", "Research / Computer Lab", "RJ, SKP"],
            ["A14", "B Block", 40, "Laboratory", "Shared", "Chemistry Lab", ""],
            ["301", "Main Block", "", "Classroom", "Shared", "", ""]
        ];

        const ws = XLSX.utils.aoa_to_sheet([headers, ...data]);
        ws['!cols'] = [
            { wch: 15 }, // Room Number
            { wch: 20 }, // Building
            { wch: 12 }, // Capacity
            { wch: 15 }, // Type
            { wch: 20 }, // Department Code
            { wch: 24 }, // Lab Type (Optional)
            { wch: 30 }  // Lab Incharge / Faculty (Optional)
        ];

        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, "Rooms");
        XLSX.writeFile(wb, "room_upload_template.csv");
    };

    const handleExportRooms = async (isTemplateOnly = false) => {
        setShowExportDropdown(false);
        if (isTemplateOnly) {
            await exportToExcel({
                filename: 'Rooms_Bulk_Upload_Template',
                sheetName: 'Rooms',
                columns: [
                    { header: 'Room Number', key: 'room_number' },
                    { header: 'Building', key: 'building' },
                    { header: 'Capacity', key: 'capacity' },
                    { header: 'Type', key: 'type' },
                    { header: 'Department Code', key: 'department_code' },
                    { header: 'Lab Type (Optional)', key: 'lab_type' },
                    { header: 'Lab Incharge / Faculty (Optional)', key: 'incharges' }
                ],
                data: [
                    { room_number: '101', building: 'Main Block', capacity: 60, type: 'Classroom', department_code: 'CSE', lab_type: '', incharges: '' },
                    { room_number: 'Lab-1', building: 'Main Block', capacity: '', type: 'Laboratory', department_code: 'CSE', lab_type: 'Computer Lab', incharges: 'E1985, E2665' },
                    { room_number: 'Lab-2', building: 'E Block', capacity: 40, type: 'Laboratory', department_code: 'CSE + EE', lab_type: 'Computer / Electrical Lab', incharges: '' },
                    { room_number: 'Cabin-1', building: 'E Block', capacity: 2, type: 'Office', department_code: 'CSE', lab_type: '', incharges: 'Aarti Singh Parihar' },
                    { room_number: 'R&D-1', building: 'E Block', capacity: 25, type: 'Office + Laboratory', department_code: 'CSE + EE', lab_type: 'Research Lab', incharges: 'RJ, SKP' },
                    { room_number: 'A14', building: 'B Block', capacity: 40, type: 'Laboratory', department_code: 'Shared', lab_type: 'Chemistry Lab', incharges: '' }
                ],
                notes: [
                    '✅ Matches Bulk Upload Rooms column format (Row 1 headers ready for upload)',
                    '✅ Mandatory fields: Room Number, Capacity'
                ],
                excludeTitleAndNotes: true
            });
            return;
        }

        const toastId = toast.info('Preparing rooms export...', { autoClose: false });
        try {
            let url = `/rooms?page=1&limit=5000&search=${encodeURIComponent(searchTerm)}`;
            if (buildingFilter) url += `&building=${encodeURIComponent(buildingFilter)}`;
            if (deptFilter) url += `&department=${deptFilter}`;
            if (floorFilter) url += `&floor=${floorFilter}`;
            if (typeFilter) url += `&type=${typeFilter}`;

            const res = await api.get(url);
            toast.dismiss(toastId);

            const allRooms = res.data?.data || [];
            if (allRooms.length === 0) {
                return toast.warning('No rooms found to export.');
            }

            const prepared = allRooms.map(r => {
                const roomIsLab = Number(r.is_lab) === 1 || r.is_lab === true || r.room_type === 'lab';
                const roomIsOffice = Number(r.is_office) === 1 || r.is_office === true || r.room_type === 'office';
                const typeLabel = roomIsLab && roomIsOffice
                    ? 'Office + Laboratory'
                    : (roomIsLab ? 'Laboratory' : (roomIsOffice ? 'Office' : 'Classroom'));
                return {
                    room_number: r.room_number,
                    building: r.building || 'Main Block',
                    capacity: Number(r.capacity) > 0 ? r.capacity : '',
                    type: typeLabel,
                    department_code: r.department_code || 'Shared',
                    lab_type: roomIsLab ? (r.lab_type || '') : '',
                    department_name: r.department_name || 'Shared / Common',
                    smart_room: (Number(r.is_smart_room) === 1 || r.is_smart_room === true) ? 'Yes' : 'No',
                    incharges: (r.incharges && r.incharges.length > 0) ? r.incharges.map(i => i.label).join(', ') : '',
                    status: (Number(r.is_active) === 1 || r.is_active === true) ? 'Active' : 'Inactive'
                };
            });

            const currentDate = new Date().toISOString().split('T')[0];
            const deptLabel = deptFilter
                ? (departments.find(d => String(d.id) === String(deptFilter))?.short_code || 'Filtered')
                : 'All_Depts';

            await exportToExcel({
                filename: `Rooms_${deptLabel}_${currentDate}`,
                sheetName: 'Rooms',
                columns: [
                    { header: 'Room Number', key: 'room_number' },
                    { header: 'Building', key: 'building' },
                    { header: 'Capacity', key: 'capacity' },
                    { header: 'Type', key: 'type' },
                    { header: 'Department Code', key: 'department_code' },
                    { header: 'Lab Type (Optional)', key: 'lab_type' },
                    { header: 'Department Name', key: 'department_name' },
                    { header: 'Smart Room', key: 'smart_room' },
                    { header: 'Lab Incharge / Faculty (Optional)', key: 'incharges' },
                    { header: 'Status', key: 'status' }
                ],
                data: prepared,
                notes: [
                    '✅ Row 1 headers match Bulk Upload Rooms template (re-upload compatible)',
                    '✅ Includes Smart Room, Lab Type, Lab Incharges, and Status'
                ],
                excludeTitleAndNotes: true
            });
        } catch (error) {
            toast.dismiss(toastId);
            toast.error('Failed to export rooms.');
        }
    };

    const handleBulkUpload = async (e) => {
        e.preventDefault();
        if (!bulkFile) {
            toast.warning('Please select a CSV file');
            return;
        }

        const formData = new FormData();
        formData.append('file', bulkFile);

        try {
            setIsUploading(true);
            setBulkErrors(null);
            setBulkSummary(null);
            const res = await api.post('/rooms/bulk', formData, {
                headers: { 'Content-Type': 'multipart/form-data' }
            });
            
            if (res.data.success) {
                setBulkSummary(res.data.summary);
                if (res.data.errors && res.data.errors.length > 0) {
                    setBulkErrors(res.data.errors);
                    toast.warning(`Upload complete with some errors.`);
                } else {
                    toast.success(res.data.message);
                    setShowBulkUpload(false);
                }
                fetchRooms();
            }
        } catch (error) {
            setBulkErrors([error.response?.data?.message || 'Server error during upload']);
        } finally {
            setIsUploading(false);
        }
    };

    const handleDeleteByDepartment = async () => {
        const deptOptions = [
            `<div class="form-check text-start mb-2 border-bottom pb-2">
                <input class="form-check-input dept-check" type="checkbox" value="null" id="dept-shared">
                <label class="form-check-label small fw-bold text-primary" for="dept-shared"><i class="bi bi-diagram-3-fill me-1"></i>Shared Rooms <span class="text-muted fw-normal">(No specific department)</span></label>
            </div>`,
            ...departments.map(d =>
                `<div class="form-check text-start mb-1">
                    <input class="form-check-input dept-check" type="checkbox" value="${d.id}" id="dept-${d.id}">
                    <label class="form-check-label small" for="dept-${d.id}">${d.name} <span class="text-muted">(${d.short_code})</span></label>
                </div>`
            )
        ].join('');

        const { isConfirmed, value: selectedIds } = await Swal.fire({
            title: '<span style="color:#dc3545"><i class="bi bi-trash3-fill me-2"></i>Delete Rooms by Department</span>',
            html: `
                <p class="text-muted small mb-3">Select one or more departments. <strong>All rooms</strong> assigned to those departments will be permanently deleted.</p>
                <div style="max-height:260px;overflow-y:auto;border:1px solid #e2e8f0;border-radius:10px;padding:12px 16px;text-align:left">
                    ${deptOptions}
                </div>
                <div class="mt-2 text-start">
                    <button type="button" class="btn btn-sm btn-link text-muted p-0" onclick="document.querySelectorAll('.dept-check').forEach(c=>c.checked=true)">Select All</button>
                    &nbsp;|&nbsp;
                    <button type="button" class="btn btn-sm btn-link text-muted p-0" onclick="document.querySelectorAll('.dept-check').forEach(c=>c.checked=false)">Deselect All</button>
                </div>
            `,
            showCancelButton: true,
            confirmButtonText: '<i class="bi bi-trash3-fill me-1"></i> Delete Selected',
            cancelButtonText: 'Cancel',
            confirmButtonColor: '#dc3545',
            cancelButtonColor: '#64748b',
            focusConfirm: false,
            preConfirm: () => {
                const checked = [...document.querySelectorAll('.dept-check:checked')].map(c => c.value === 'null' ? 'null' : parseInt(c.value));
                if (checked.length === 0) {
                    Swal.showValidationMessage('Please select at least one department.');
                    return false;
                }
                return checked;
            }
        });

        if (!isConfirmed || !selectedIds) return;

        const selectedNames = [
            ...(selectedIds.includes('null') ? ['Shared Rooms'] : []),
            ...departments.filter(d => selectedIds.includes(d.id)).map(d => d.name)
        ].join(', ');

        const { isConfirmed: finalConfirm } = await Swal.fire({
            title: 'Are you absolutely sure?',
            html: `<p class="mb-2">This will <strong>permanently delete ALL rooms</strong> from:</p><p class="fw-bold text-danger">${selectedNames}</p><p class="text-muted small">This action <strong>cannot be undone</strong>.</p>`,
            icon: 'warning',
            showCancelButton: true,
            confirmButtonText: 'Yes, Delete Permanently',
            cancelButtonText: 'Cancel',
            confirmButtonColor: '#dc3545',
            cancelButtonColor: '#64748b',
        });

        if (!finalConfirm) return;

        try {
            const res = await api.post('/rooms/bulk-delete', { department_ids: selectedIds });
            if (res.data.success) {
                Swal.fire('Deleted!', res.data.message, 'success');
                fetchRooms();
            }
        } catch (error) {
            toast.error(error.response?.data?.message || 'Failed to delete rooms');
        }
    };

    const columns = [
        { label: 'Room', headerStyle: { paddingLeft: '16px' } },
        { label: 'Building' },
        { label: 'Department' },
        { label: 'Type', headerStyle: { width: '110px' } },
        { label: 'Smart', headerStyle: { width: '90px' } },
        { label: 'Capacity', headerStyle: { width: '110px' } },
        { label: 'Status', headerStyle: { width: '100px' } },
        { label: 'Actions', headerStyle: { width: '100px', textAlign: 'right' } },
    ];

    return (
        <div>
            <PageHeader
                title="Rooms & Labs"
                subtitle="Manage classrooms, laboratories, and other campus facilities"
                icon="bi-building"
                actionButton={{ label: 'Add Room', icon: 'bi-plus-lg', onClick: openAddModal }}
            />

            <div className="alert alert-primary d-flex align-items-center shadow-sm border-0 mb-4 rounded-3" role="alert">
                <i className="bi bi-info-circle-fill text-primary fs-4 me-3"></i>
                <div>
                    <strong className="d-block mb-1">Important Note regarding Shared Rooms:</strong>
                    <span className="small">Shared rooms can accommodate a maximum of 2 classes (one from the primary department and one from another department). Once 2 classes are allotted, the room will be marked as FULL and cannot be allocated further.</span>
                </div>
            </div>

            <div className="d-flex flex-wrap justify-content-start justify-content-sm-end mb-3 px-2 gap-2">
                <button onClick={handleDeleteByDepartment} className="btn btn-sm btn-outline-danger rounded-pill shadow-sm d-inline-flex align-items-center justify-content-center text-nowrap">
                    <i className="bi bi-trash3-fill me-1"></i>
                    <span className="d-none d-sm-inline">Delete by Department</span>
                    <span className="d-sm-none">Delete</span>
                </button>
                <button onClick={() => { setBulkFile(null); setBulkErrors(null); setBulkSummary(null); setShowBulkUpload(true); }} className="btn btn-sm btn-primary rounded-pill shadow-sm d-inline-flex align-items-center justify-content-center text-nowrap">
                    <i className="bi bi-cloud-upload me-1"></i>
                    <span className="d-none d-sm-inline">Bulk Upload Rooms</span>
                    <span className="d-sm-none">Bulk Upload</span>
                </button>
                <div className="dropdown d-inline-block flex-shrink-0" style={{ position: 'relative' }}>
                    <button
                        className="btn btn-sm btn-outline-success rounded-pill shadow-sm dropdown-toggle d-inline-flex align-items-center justify-content-center text-nowrap"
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
                                <button className="dropdown-item py-2" onClick={() => handleExportRooms(false)}>
                                    <div className="d-flex align-items-center">
                                        <i className="bi bi-download me-2 text-success fs-5"></i>
                                        <div>
                                            <strong>Full Data Export (Upload Ready)</strong>
                                            <div className="small text-muted" style={{ whiteSpace: 'normal', maxWidth: '250px' }}>Download all rooms in Bulk Upload format with Smart &amp; Incharge info.</div>
                                        </div>
                                    </div>
                                </button>
                            </li>
                            <li><hr className="dropdown-divider" /></li>
                            <li>
                                <button className="dropdown-item py-2" onClick={() => handleExportRooms(true)}>
                                    <div className="d-flex align-items-center">
                                        <i className="bi bi-file-earmark-spreadsheet me-2 text-primary fs-5"></i>
                                        <div>
                                            <strong>Export Template (Sample)</strong>
                                            <div className="small text-muted" style={{ whiteSpace: 'normal', maxWidth: '250px' }}>Download clean Bulk Upload Rooms template (.xlsx).</div>
                                        </div>
                                    </div>
                                </button>
                            </li>
                        </ul>
                    )}
                </div>
            </div>

            {/* ── Room Stats Overview ── */}
            {roomStats && (
                <div style={{ marginBottom: '24px' }}>
                    <div style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
                        gap: '12px',
                    }}>
                        {[{
                            icon: 'bi-building-fill', label: 'Total Rooms',
                            value: roomStats.total,
                            gradient: 'linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%)', shadow: 'rgba(99,102,241,0.3)'
                        }, {
                            icon: 'bi-easel2', label: 'Classrooms',
                            value: roomStats.theory,
                            gradient: 'linear-gradient(135deg, #0ea5e9 0%, #38bdf8 100%)', shadow: 'rgba(14,165,233,0.3)'
                        }, {
                            icon: 'bi-pc-display', label: 'Laboratories',
                            value: roomStats.lab,
                            gradient: 'linear-gradient(135deg, #14b8a6 0%, #2dd4bf 100%)', shadow: 'rgba(20,184,166,0.3)'
                        }, {
                            icon: 'bi-briefcase-fill', label: 'Offices',
                            value: roomStats.office || 0,
                            gradient: 'linear-gradient(135deg, #8b5cf6 0%, #a78bfa 100%)', shadow: 'rgba(139,92,246,0.3)'
                        }, {
                            icon: 'bi-door-closed-fill', label: 'Assigned',
                            value: roomStats.assigned,
                            gradient: 'linear-gradient(135deg, #22c55e 0%, #4ade80 100%)', shadow: 'rgba(34,197,94,0.3)'
                        }, {
                            icon: 'bi-door-open-fill', label: 'Unassigned',
                            value: roomStats.unassigned,
                            gradient: roomStats.unassigned > 0
                                ? 'linear-gradient(135deg, #f97316 0%, #fb923c 100%)'
                                : 'linear-gradient(135deg, #94a3b8 0%, #cbd5e1 100%)',
                            shadow: roomStats.unassigned > 0
                                ? 'rgba(249,115,22,0.3)'
                                : 'rgba(148,163,184,0.3)'
                        }, {
                            icon: 'bi-slash-circle-fill', label: 'Inactive',
                            value: roomStats.inactive || 0,
                            gradient: (roomStats.inactive || 0) > 0
                                ? 'linear-gradient(135deg, #ef4444 0%, #f87171 100%)'
                                : 'linear-gradient(135deg, #94a3b8 0%, #cbd5e1 100%)',
                            shadow: (roomStats.inactive || 0) > 0
                                ? 'rgba(239,68,68,0.3)'
                                : 'rgba(148,163,184,0.3)'
                        }].map((stat, i) => (
                            <div key={i} className="hover-lift" style={{
                                background: 'var(--app-surface, #fff)',
                                border: '1px solid var(--app-border, #e2e8f0)',
                                borderRadius: '14px',
                                padding: '16px',
                                boxShadow: 'var(--shadow-sm, 0 1px 2px rgba(0,0,0,0.05))',
                                transition: 'all 200ms ease',
                                position: 'relative',
                                overflow: 'hidden'
                            }}>
                                {/* Gradient background blob */}
                                <div style={{
                                    position: 'absolute', top: '-15px', right: '-15px',
                                    width: '70px', height: '70px', borderRadius: '50%',
                                    background: stat.gradient,
                                    opacity: 0.08,
                                    filter: 'blur(10px)'
                                }}/>

                                {/* Icon */}
                                <div style={{
                                    width: '36px', height: '36px',
                                    borderRadius: '10px',
                                    background: stat.gradient,
                                    boxShadow: `0 4px 12px ${stat.shadow}`,
                                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                                    color: '#fff', fontSize: '15px',
                                    marginBottom: '12px',
                                    flexShrink: 0
                                }}>
                                    <i className={`bi ${stat.icon}`}/>
                                </div>

                                {/* Label */}
                                <div style={{
                                    fontSize: '10.5px', fontWeight: 600, letterSpacing: '0.04em',
                                    textTransform: 'uppercase', color: 'var(--text-muted, #64748b)',
                                    marginBottom: '4px'
                                }}>
                                    {stat.label}
                                </div>

                                {/* Value */}
                                <div style={{
                                    fontFamily: 'Outfit, sans-serif',
                                    fontSize: '26px', fontWeight: 700,
                                    color: 'var(--text-primary, #0f172a)',
                                    lineHeight: 1
                                }}>
                                    {stat.value ?? <span style={{ fontSize: '18px', opacity: 0.3 }}>—</span>}
                                </div>
                            </div>
                        ))}
                    </div>
                </div>
            )}

            <DataTable
                columns={columns}
                data={rooms}
                loading={loading}
                searchTerm={searchTerm}
                onSearch={handleSearch}
                rightActions={
                    <div className="d-flex flex-wrap gap-2 justify-content-md-end">
                        <select className="form-select form-select-sm bg-light rounded-pill border-0 px-3 w-auto" value={typeFilter} onChange={(e) => { setTypeFilter(e.target.value); setPage(1); }}>
                            <option value="">All Types</option>
                            <option value="theory">Classroom</option>
                            <option value="lab">Laboratory</option>
                            <option value="office">Office Only</option>
                            <option value="office_lab">Office + Laboratory</option>
                        </select>
                        <select className="form-select form-select-sm bg-light rounded-pill border-0 px-3 w-auto" value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }}>
                            <option value="">All Status</option>
                            <option value="active">Active Only</option>
                            <option value="inactive">Inactive Only</option>
                        </select>
                        <select className="form-select form-select-sm bg-light rounded-pill border-0 px-3 w-auto" value={deptFilter} onChange={(e) => { setDeptFilter(e.target.value); setPage(1); }}>
                            <option value="">All Departments</option>
                            <option value="shared">Shared / General</option>
                            {departments.map(d => (
                                <option key={d.id} value={d.id}>{d.short_code || d.name}</option>
                            ))}
                        </select>
                        <select className="form-select form-select-sm bg-light rounded-pill border-0 px-3 w-auto" value={buildingFilter} onChange={handleBuildingFilter}>
                            <option value="">All Buildings</option>
                            {buildings.map(b => (
                                <option key={b.id} value={b.name}>{b.name}</option>
                            ))}
                        </select>
                        <select className="form-select form-select-sm bg-light rounded-pill border-0 px-3 w-auto" value={floorFilter} onChange={handleFloorFilter}>
                            <option value="">All Floors</option>
                            <option value="A">Ground Floor (A)</option>
                            <option value="B">First Floor (B)</option>
                            <option value="C">Second Floor (C)</option>
                            <option value="D">Third Floor (D)</option>
                            <option value="E_PLUS">Fourth Floor & Above (E+, 6)</option>
                            <option value="OTHER">Other / Fields (e.g. Fld)</option>
                        </select>
                    </div>
                }
                page={page}
                totalPages={totalPages}
                totalRows={totalRows}
                setPage={setPage}
                searchPlaceholder="Search rooms..."
                emptyMessage="No rooms found. Add your first room to get started."
                emptyIcon="bi-building"
                renderRow={(room) => (
                    <tr key={room.id} style={!room.is_active ? { opacity: 0.72, backgroundColor: 'rgba(239, 68, 68, 0.03)' } : undefined}>
                        <td style={{ paddingLeft: '16px' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                                <div style={{
                                    width: '34px', height: '34px',
                                    borderRadius: '8px',
                                    background: room.is_lab ? 'var(--info-light)' : 'var(--primary-50)',
                                    border: `1px solid ${room.is_lab ? 'rgba(59,130,246,0.2)' : 'var(--primary-100)'}`,
                                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                                    color: room.is_lab ? 'var(--info)' : 'var(--accent)',
                                    fontSize: '15px'
                                }}>
                                    <i className={room.is_lab ? 'bi bi-pc-display' : 'bi bi-easel2'}/>
                                </div>
                                <div>
                                    <div style={{ fontWeight: 700, color: 'var(--text-primary)', fontFamily: 'monospace', fontSize: '15px' }}>{room.room_number}</div>
                                </div>
                            </div>
                        </td>
                        <td style={{ color: 'var(--text-secondary)', fontSize: '13.5px' }}>{room.building || <span style={{ color: 'var(--text-muted)', fontStyle: 'italic' }}>Not specified</span>}</td>
                        <td style={{ color: 'var(--text-secondary)', fontSize: '13.5px' }} title={room.department_name || 'Shared'}>
                            {room.department_code || room.department_name
                                ? <span className="fw-semibold text-dark">{room.department_code || room.department_name}</span>
                                : <span style={{ color: 'var(--text-muted)', fontStyle: 'italic' }}>Shared</span>}
                        </td>
                        <td>
                            {(() => {
                                const rLab = Number(room.is_lab) === 1 || room.is_lab === true || room.room_type === 'lab';
                                const rOffice = Number(room.is_office) === 1 || room.is_office === true || room.room_type === 'office';
                                if (rLab && rOffice) {
                                    return (
                                        <span className="badge" style={{ backgroundColor: '#ede9fe', color: '#5b21b6', border: '1px solid #c4b5fd' }} title={room.lab_type ? `Office + Laboratory: ${room.lab_type}` : 'Office + Laboratory (Lab classes only)'}>
                                            <i className="bi bi-briefcase-fill me-1" />Office + Laboratory{room.lab_type ? ` - ${room.lab_type}` : ''}
                                        </span>
                                    );
                                }
                                if (rOffice) {
                                    return (
                                        <span className="badge" style={{ backgroundColor: '#fef3c7', color: '#92400e', border: '1px solid #fcd34d' }} title="Faculty Office (No classes scheduled)">
                                            <i className="bi bi-briefcase-fill me-1" />Office
                                        </span>
                                    );
                                }
                                if (rLab) {
                                    return (
                                        <span className="badge badge-info" title={room.lab_type ? `Laboratory: ${room.lab_type}` : 'Laboratory'}>
                                            <i className="bi bi-pc-display" style={{ marginRight: '4px' }}/>
                                            Laboratory{room.lab_type ? ` - ${room.lab_type}` : ''}
                                        </span>
                                    );
                                }
                                return <span className="badge badge-secondary"><i className="bi bi-easel2" style={{ marginRight: '4px' }}/>Classroom</span>;
                            })()}
                        </td>
                        <td>
                            {room.is_smart_room === 1 ? (
                                <span className="badge" style={{ background: 'linear-gradient(135deg,#f59e0b,#fbbf24)', color: '#fff' }}>
                                    🌟 Smart
                                </span>
                            ) : (
                                <span style={{ color: 'var(--text-muted)', fontSize: '12px' }}>—</span>
                            )}
                        </td>
                        <td style={{ fontSize: '13.5px', color: 'var(--text-secondary)' }}>
                            <i className="bi bi-person" style={{ marginRight: '4px', color: 'var(--text-muted)' }}/>
                            {Number(room.capacity) > 0
                                ? room.capacity
                                : <span className="text-muted fst-italic" title="Capacity not set yet — click Edit to update">Not set</span>}
                        </td>
                        <td>
                            {(() => {
                                const allocCount = room.is_lab ? (room.lab_allocation_count || 0) : (room.theory_allocation_count || 0);
                                if (!room.is_active) {
                                    return <span className="badge badge-danger">Inactive</span>;
                                } else if (allocCount >= 2) {
                                    return <span className="badge badge-danger">Full / Shared ({allocCount})</span>;
                                } else if (allocCount === 1) {
                                    return <span className="badge badge-warning text-dark">Assigned (1)</span>;
                                } else {
                                    return <span className="badge badge-success">Unassigned</span>;
                                }
                            })()}
                        </td>
                        <td style={{ paddingRight: '16px' }}>
                            <ActionButtons
                                customButtons={[{
                                    onClick: () => handleToggleRoomStatus(room),
                                    icon: Number(room.is_active) === 1 ? 'bi-pause-circle' : 'bi-play-circle-fill',
                                    title: Number(room.is_active) === 1 ? 'Mark Inactive' : 'Mark Active',
                                    color: Number(room.is_active) === 1 ? 'warning' : 'success'
                                }]}
                                onEdit={() => openEditModal(room)}
                                onDelete={() => handleDelete(room.id, room.room_number)}
                            />
                        </td>
                    </tr>
                )}
            />

            <FormModal
                show={showModal}
                title={editItem ? 'Edit Room' : 'Add Room'}
                onClose={() => setShowModal(false)}
                onSubmit={handleSubmit(onSubmit)}
                isSubmitting={isSubmitting}
            >
                <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 0.8fr', gap: '12px' }}>
                        <div>
                            <label className="form-label">Room Number <span style={{ color: 'var(--danger)' }}>*</span></label>
                            <input
                                type="text"
                                className={`form-control ${errors.room_number ? 'is-invalid' : ''}`}
                                placeholder="e.g., 101, Lab-4"
                                {...register('room_number', { required: 'Room number is required' })}
                                autoFocus
                            />
                            {errors.room_number && <div className="invalid-feedback">{errors.room_number.message}</div>}
                        </div>
                        <div>
                            <label className="form-label">Building</label>
                            <select className="form-select" {...register('building')}>
                                <option value="">Select Building</option>
                                <option value="A Block">A Block</option>
                                <option value="B Block">B Block</option>
                                <option value="C Block">C Block</option>
                                <option value="D Block">D Block</option>
                                <option value="E Block">E Block</option>
                            </select>
                        </div>
                        <div>
                            <label className="form-label">Seat Capacity {!editItem && <span style={{ color: 'var(--danger)' }}>*</span>}</label>
                            <input
                                type="number"
                                className={`form-control ${errors.capacity ? 'is-invalid' : ''}`}
                                min={editItem ? '0' : '1'}
                                {...register('capacity', {
                                    required: editItem ? false : 'Capacity is required',
                                    min: { value: editItem ? 0 : 1, message: editItem ? 'Min 0' : 'Min 1 seat' }
                                })}
                            />
                            {errors.capacity && <div className="invalid-feedback">{errors.capacity.message}</div>}
                        </div>
                    </div>

                    <div>
                        <label className="form-label">Department(s) <span className="text-muted fw-normal small">(Select 1 or multiple for shared labs)</span></label>
                        <Controller
                            name="department_ids"
                            control={control}
                            render={({ field }) => (
                                <Select
                                    {...field}
                                    isMulti
                                    options={deptOptions}
                                    onChange={(sel, meta) => handleDeptMultiChange(sel, meta, field.onChange)}
                                    placeholder="Choose 1, 2, 3+ departments (or leave blank / Shared at bottom)..."
                                    menuPortalTarget={typeof document !== 'undefined' ? document.body : null}
                                    styles={{ menuPortal: base => ({ ...base, zIndex: 1085 }) }}
                                    classNamePrefix="react-select"
                                />
                            )}
                        />
                        <div className="form-text mt-1">Select 1 department (e.g. CSE), 2-3+ departments (e.g. CSE + EE), or pick <strong>Shared / All Departments</strong> at the bottom.</div>
                    </div>

                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                        <div style={{
                            display: 'flex', alignItems: 'center', gap: '10px',
                            padding: '12px', background: 'var(--app-surface-2)',
                            border: '1px solid var(--app-border)', borderRadius: 'var(--radius-md)'
                        }}>
                            <input type="checkbox" id="isLab" style={{ margin: 0, cursor: 'pointer' }} {...register('is_lab')}/>
                            <label htmlFor="isLab" style={{ cursor: 'pointer', fontSize: '13px', color: 'var(--text-primary)', margin: 0 }}>
                                Is Laboratory?
                            </label>
                        </div>
                        <div style={{
                            display: 'flex', alignItems: 'center', gap: '10px',
                            padding: '12px', background: isOffice ? '#f5f3ff' : 'var(--app-surface-2)',
                            border: `1px solid ${isOffice ? '#c4b5fd' : 'var(--app-border)'}`, borderRadius: 'var(--radius-md)'
                        }}>
                            <input type="checkbox" id="isOffice" style={{ margin: 0, cursor: 'pointer' }} {...register('is_office')}/>
                            <label htmlFor="isOffice" style={{ cursor: 'pointer', fontSize: '13px', color: isOffice ? '#5b21b6' : 'var(--text-primary)', margin: 0, fontWeight: isOffice ? 600 : 400 }}>
                                <i className="bi bi-briefcase-fill me-1"></i>Is Office?
                            </label>
                        </div>
                        <div style={{
                            display: 'flex', alignItems: 'center', gap: '10px',
                            padding: '12px', background: '#fffbeb',
                            border: '1px solid #fcd34d', borderRadius: 'var(--radius-md)'
                        }}>
                            <input type="checkbox" id="isSmartRoom" style={{ margin: 0, cursor: 'pointer' }} {...register('is_smart_room')}/>
                            <label htmlFor="isSmartRoom" style={{ cursor: 'pointer', fontSize: '13px', color: '#92400e', margin: 0, fontWeight: 600 }}>
                                <i className="bi bi-stars me-1 text-warning"></i>Smart Room
                            </label>
                        </div>
                        <div style={{
                            display: 'flex', alignItems: 'center', gap: '10px',
                            padding: '12px', background: 'var(--app-surface-2)',
                            border: '1px solid var(--app-border)', borderRadius: 'var(--radius-md)'
                        }}>
                            <input type="checkbox" id="roomActive" style={{ margin: 0, cursor: 'pointer' }} {...register('is_active')}/>
                            <label htmlFor="roomActive" style={{ cursor: 'pointer', fontSize: '13px', color: 'var(--text-primary)', margin: 0 }}>
                                Room Active
                            </label>
                        </div>
                    </div>

                    {isOffice && (
                        <div style={{ background: '#f5f3ff', border: '1px solid #c4b5fd', borderRadius: 'var(--radius-md)', padding: '10px 14px', fontSize: '12px', color: '#5b21b6' }}>
                            <i className="bi bi-briefcase-fill me-2"></i>
                            {isLab
                                ? <><strong>Office + Lab Mode:</strong> Available for <strong>Lab classes</strong> for the selected department(s), and completely excluded from Theory classrooms.</>
                                : <><strong>Faculty Office Mode:</strong> This room is reserved as a faculty/department office — <strong>no Theory or Lab classes</strong> will be scheduled here.</>}
                        </div>
                    )}

                    {isLab && (
                        <div>
                            <label className="form-label">Lab Specialization / Subject Type (Optional)</label>
                            <input
                                type="text"
                                list="labTypeSuggestionsAdmin"
                                className="form-control"
                                placeholder="e.g., Chemistry Lab, Computer Lab, Electrical Lab, Workshop..."
                                {...register('lab_type')}
                            />
                            <datalist id="labTypeSuggestionsAdmin">
                                <option value="Computer Lab" />
                                <option value="Chemistry Lab" />
                                <option value="Physics Lab" />
                                <option value="Electrical Lab" />
                                <option value="Electronics Lab" />
                                <option value="Mechanical Workshop" />
                                <option value="Civil / Cement Lab" />
                                <option value="Biotech / Bio Lab" />
                                <option value="Agriculture Lab" />
                                <option value="Pharmacy Lab" />
                                <option value="Language Lab" />
                            </datalist>
                            <div className="form-text mt-1">Helpful especially for Shared / multi-dept labs so Smart Room Allocator suggests the exact lab by subject.</div>
                        </div>
                    )}

                    {(isLab || isOffice) && (
                        <div>
                            <label className="form-label">
                                {isOffice && isLab ? 'Lab Incharge(s) / Office Faculty' : (isOffice ? 'Faculty / Staff in Office' : 'Lab Incharge(s)')}
                            </label>
                            <Controller
                                name="incharge_ids"
                                control={control}
                                render={({ field }) => (
                                    <Select
                                        {...field}
                                        isMulti
                                        options={teachers
                                            .filter(t => {
                                                if (selectedDeptIds.length === 0) return true;
                                                if (selectedDeptIds.includes(Number(t.department_id))) return true;
                                                if (t.secondary_departments) {
                                                    try {
                                                        const sec = typeof t.secondary_departments === 'string'
                                                            ? JSON.parse(t.secondary_departments)
                                                            : t.secondary_departments;
                                                        if (Array.isArray(sec) && sec.some(id => selectedDeptIds.includes(Number(id)))) return true;
                                                    } catch { /* ignore */ }
                                                }
                                                return false;
                                            })
                                            .sort((a, b) => {
                                                if (isLab && !isOffice) {
                                                    const aLab = isLabStaffDesignation(a.designation);
                                                    const bLab = isLabStaffDesignation(b.designation);
                                                    if (aLab !== bLab) return aLab ? -1 : 1;
                                                }
                                                return String(a.full_name || a.name || '').localeCompare(String(b.full_name || b.name || ''));
                                            })
                                            .map(t => ({
                                                value: t.id,
                                                name: t.full_name || t.name,
                                                employee_id: t.employee_code || t.employee_id || 'No ID',
                                                designation: t.designation || '',
                                                dept_code: t.department_code || '',
                                                label: `${t.full_name || t.name} (${t.employee_code || t.employee_id || 'No ID'}) ${getDesignationShortCode(t.designation)} ${t.designation || ''}`
                                            }))}
                                        formatOptionLabel={(opt) => {
                                            const desigCode = getDesignationShortCode(opt.designation);
                                            const badgeStyle = getDesignationBadgeStyle(opt.designation);
                                            return (
                                                <div className="d-flex align-items-center justify-content-between gap-2 w-100">
                                                    <div className="text-truncate">
                                                        <span className="fw-semibold">{opt.name || opt.label}</span>
                                                        {opt.name && <span className="text-muted ms-1 small">({opt.employee_id})</span>}
                                                    </div>
                                                    <div className="d-flex align-items-center gap-1 flex-shrink-0">
                                                        {desigCode && (
                                                            <span className="badge rounded-pill" style={{ ...badgeStyle, fontSize: '0.68rem', fontWeight: 600 }}>
                                                                {desigCode}
                                                            </span>
                                                        )}
                                                        {opt.dept_code && (
                                                            <span className="badge rounded-pill bg-light text-secondary border" style={{ fontSize: '0.65rem' }}>
                                                                {opt.dept_code}
                                                            </span>
                                                        )}
                                                    </div>
                                                </div>
                                            );
                                        }}
                                        menuPortalTarget={typeof document !== 'undefined' ? document.body : null}
                                        styles={{ menuPortal: base => ({ ...base, zIndex: 1085 }) }}
                                        placeholder={isOffice ? 'Select faculty / staff members...' : 'Select Lab Incharges...'}
                                        classNamePrefix="react-select"
                                    />
                                )}
                            />
                            <div className="form-text mt-1 d-flex flex-wrap align-items-center gap-2">
                                <span>{selectedDeptIds.length > 0 ? 'Faculty from selected dept(s).' : 'All faculty shown for Shared rooms.'}</span>
                                <span className="badge rounded-pill" style={{ backgroundColor: '#f3e8ff', color: '#6b21a8', border: '1px solid #d8b4fe', fontSize: '0.68rem' }}>Purple = Lab Staff (LA/LI/LT)</span>
                                <span className="badge rounded-pill" style={{ backgroundColor: '#e0f2fe', color: '#0369a1', border: '1px solid #bae6fd', fontSize: '0.68rem' }}>Blue = Teaching (AP/Lec)</span>
                                <span className="badge rounded-pill" style={{ backgroundColor: '#fef3c7', color: '#92400e', border: '1px solid #fcd34d', fontSize: '0.68rem' }}>Amber = Prof / Head</span>
                            </div>
                        </div>
                    )}
                    {/* Smart Room explanation */}
                    <div style={{ background: '#fffbeb', border: '1px solid #fcd34d', borderRadius: 'var(--radius-md)', padding: '10px 14px', fontSize: '12px', color: '#92400e' }}>
                        <i className="bi bi-info-circle me-2 text-warning"></i>
                        <strong>Smart Room</strong> — Mark a room as Smart if it is reserved for specific classes only (e.g., a premium computer lab for a particular course). This helps the timetable generator and allocator prioritize these rooms correctly.
                    </div>
                </div>
            </FormModal>

            {/* Bulk Upload Modal */}
            <FormModal 
                show={showBulkUpload} 
                title="Bulk Upload Rooms" 
                onClose={() => setShowBulkUpload(false)}
                onSubmit={handleBulkUpload}
                isSubmitting={isUploading}
                submitText="Upload"
            >
                <div className="mb-3 p-3 rounded-3" style={{ background: '#fffbeb', border: '1px solid #fcd34d' }}>
                    <div className="d-flex align-items-start gap-2 mb-2">
                        <i className="bi bi-stars text-warning mt-1"></i>
                        <div className="small" style={{ color: '#92400e' }}>
                            <strong>Smart Room Note:</strong> The bulk upload CSV does not include a Smart Room column. After uploading, if any room needs to be marked as <strong>Smart</strong>, please use the <strong>Edit (pencil) button</strong> on that room row to enable it manually.
                        </div>
                    </div>
                    <div className="d-flex align-items-start gap-2">
                        <i className="bi bi-person-badge text-warning mt-1"></i>
                        <div className="small" style={{ color: '#92400e' }}>
                            <strong>Lab Incharge / Faculty Note (Optional):</strong> Use the optional <code>Lab Incharge / Faculty (Optional)</code> column with <strong>Faculty Name</strong>, <strong>Short Name</strong>, or <strong>Employee ID</strong> (comma-separated for multiple, e.g. <code>emp001, emp002</code> or <code>Roopesh Jaiswal, SKP</code>). Leaving it blank is also completely valid.
                        </div>
                    </div>
                </div>

                <div className="mb-4 text-center">
                    <i className="bi bi-file-earmark-spreadsheet text-success mb-2" style={{ fontSize: '3rem' }}></i>
                    <h5 className="fw-bold text-dark mt-2">Download Template</h5>
                    <p className="text-muted small mb-2">Please use the standard Excel/CSV template for bulk uploading rooms.</p>
                    <p className="small mb-2 fw-semibold">Mandatory in Bulk Upload: Room Number <span className="text-muted fw-normal">(Capacity is optional — leave blank if unknown &amp; edit later)</span></p>
                    <p className="small mb-2 text-primary fw-semibold"><i className="bi bi-info-circle me-1"></i>Note: For 'Department Code', enter a short code (e.g. <code>CSE</code>) or multiple departments joined with <code>+</code> (e.g. <code>CSE + EE + ME</code>). Write <code>Shared</code> or leave blank to make it a campus-wide Shared room.</p>
                    <p className="small mb-2 text-secondary fw-semibold"><i className="bi bi-briefcase me-1"></i>Supported 'Type' values: <code>Classroom</code> (or theory), <code>Laboratory</code> (or lab / Labratory), <code>Office</code>, or <code>Office + Laboratory</code>.</p>
                    <p className="small mb-3 text-info-emphasis fw-semibold"><i className="bi bi-pc-display me-1"></i>Optional 'Lab Type': For <code>lab</code> rooms (especially Shared labs), specify what lab it is (e.g. <code>Chemistry Lab</code>, <code>Computer Lab</code>, <code>Workshop</code>) for smart suggestions.</p>
                    <button type="button" onClick={handleDownloadTemplate} className="btn btn-sm btn-outline-success rounded-pill px-4">
                        <i className="bi bi-download me-2"></i> Download Template
                    </button>
                </div>

                <div className="mb-4">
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
                        Upload complete. 
                        Added: <span className="fw-bold">{bulkSummary.inserted}</span>, 
                        Skipped: <span className="fw-bold">{bulkSummary.skipped}</span>, 
                        Errors: <span className="fw-bold">{bulkSummary.errors}</span>
                    </div>
                )}

                {bulkErrors && (
                    <div className="alert alert-danger p-0 overflow-hidden shadow-sm border-0 mt-3 rounded-3">
                        <div className="bg-danger bg-opacity-10 px-3 py-2 border-bottom border-danger border-opacity-25 fw-bold text-danger small">
                            <i className="bi bi-exclamation-octagon-fill me-2"></i> Errors found:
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

export default Rooms;
