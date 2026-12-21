import React, { useState, useEffect } from 'react';
import api from '../../utils/api';
import { toast } from 'react-toastify';
import { safeDelete, showSuccess } from '../../utils/alerts';
import FormModal from '../../components/common/FormModal';
import PageHeader from '../../components/common/PageHeader';
import DataTable from '../../components/common/DataTable';
import ActionButtons from '../../components/common/ActionButtons';
import MergeSectionsModal from '../../components/admin/MergeSectionsModal';
import { useForm, useFieldArray } from 'react-hook-form';
import Swal from 'sweetalert2';
import * as XLSX from 'xlsx';
import { useAuth } from '../../context/AuthContext';
import { exportToExcel } from '../../utils/exportToExcel';

const Classes = () => {
    const { user } = useAuth();
    const isDeptAdmin = user?.role === 'DEPARTMENT_ADMIN';
    const [classes, setClasses] = useState([]);
    const [departments, setDepartments] = useState([]);
    const [sessions, setSessions] = useState([]);
    const [rooms, setRooms] = useState([]);
    const [buildings, setBuildings] = useState([]);
    const [loading, setLoading] = useState(true);
    const [overview, setOverview] = useState({ total: 0, active: 0, inactive: 0, withElectives: 0 });

    // Filters
    const [searchTerm, setSearchTerm] = useState('');
    const [deptFilter, setDeptFilter] = useState('');
    const [sessionFilter, setSessionFilter] = useState('');
    const [termTypeFilter, setTermTypeFilter] = useState('');

    // Pagination
    const [page, setPage] = useState(1);
    const [totalPages, setTotalPages] = useState(1);
    const [showModal, setShowModal] = useState(false);
    const [showMergeGroups, setShowMergeGroups] = useState(false);
    const [showExportDropdown, setShowExportDropdown] = useState(false);
    const [editItem, setEditItem] = useState(null);
    const [selectedIds, setSelectedIds] = useState([]);

    // Bulk Upload state
    const [showBulkUpload, setShowBulkUpload] = useState(false);
    const [bulkFile, setBulkFile] = useState(null);
    const [isUploading, setIsUploading] = useState(false);
    const [uploadMode, setUploadMode] = useState('mixed');
    const [bulkErrors, setBulkErrors] = useState(null);
    const [bulkSummary, setBulkSummary] = useState(null);

    // Super Admin Batch Code / Batch Name Bulk Upload & ERP Table View state
    const [viewMode, setViewMode] = useState('classes'); // 'classes' | 'erp_batches'
    const [erpBatches, setErpBatches] = useState([]);
    const [erpLoading, setErpLoading] = useState(false);
    const [erpPage, setErpPage] = useState(1);
    const [viewErpRow, setViewErpRow] = useState(null);
    const [showBatchBulkModal, setShowBatchBulkModal] = useState(false);
    const [batchBulkFile, setBatchBulkFile] = useState(null);
    const [batchSessionId, setBatchSessionId] = useState('');
    const [batchDeptId, setBatchDeptId] = useState('');
    const [isBatchDownloading, setIsBatchDownloading] = useState(false);
    const [isBatchUploading, setIsBatchUploading] = useState(false);
    const [batchBulkErrors, setBatchBulkErrors] = useState(null);
    const [batchBulkSummary, setBatchBulkSummary] = useState(null);

    const formatDisplayDate = (ymd) => {
        if (!ymd) return '';
        const parts = String(ymd).slice(0, 10).split('-');
        if (parts.length !== 3) return String(ymd);
        const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
        const mIdx = parseInt(parts[1], 10) - 1;
        return `${parts[2]}-${months[mIdx] || parts[1]}-${parts[0]}`;
    };

    const [availableElectives, setAvailableElectives] = useState([]);
    const [selectedElectives, setSelectedElectives] = useState([]);

    const { register, control, handleSubmit, reset, setValue, watch, formState: { errors, isSubmitting } } = useForm({
        defaultValues: {
            term_type: 'semester',
            sections: [{ section_name: 'A', student_strength: 0, home_room_id: '' }]
        }
    });

    const { fields, append, remove } = useFieldArray({
        control,
        name: "sections"
    });

    const fetchDropdowns = async () => {
        try {
            const [deptRes, sessRes, roomRes, bldgRes] = await Promise.all([
                api.get('/departments?limit=100'),
                api.get('/sessions?limit=100'),
                api.get('/rooms?limit=100'),
                api.get('/rooms/buildings')
            ]);
            if (deptRes.data.success) setDepartments(deptRes.data.data);
            if (sessRes.data.success) {
                setSessions(sessRes.data.data);
                // Set default session filter to active session
                const activeSession = sessRes.data.data.find(s => s.is_active);
                if (activeSession) setSessionFilter(activeSession.id.toString());
            }
            if (roomRes.data.success) setRooms(roomRes.data.data);
            if (bldgRes.data.success) setBuildings(bldgRes.data.data);
        } catch (error) {
            console.error('Failed to fetch dropdowns');
        }
    };

    const fetchClasses = async () => {
        try {
            setLoading(true);
            let url = `/classes?page=${page}&limit=10&search=${searchTerm}`;
            if (deptFilter) url += `&department_id=${deptFilter}`;
            if (sessionFilter) url += `&session_id=${sessionFilter}`;
            if (termTypeFilter) url += `&term_type=${termTypeFilter}`;

            const res = await api.get(url);
            if (res.data.success) {
                setClasses(res.data.data);
                setTotalPages(res.data.pagination.totalPages);
                if (res.data.overview) setOverview(res.data.overview);
                setSelectedIds([]);
            }
        } catch (error) {
            toast.error('Failed to fetch classes');
        } finally {
            setLoading(false);
        }
    };

    const fetchErpBatches = async () => {
        if (isDeptAdmin) return;
        try {
            setErpLoading(true);
            const params = { sort: 'department', include_inactive: '1' };
            if (deptFilter) params.department_id = deptFilter;
            if (sessionFilter) params.session_id = sessionFilter;
            if (termTypeFilter) params.term_type = termTypeFilter;
            const res = await api.get('/classes/all-sections', { params });
            if (res.data.success) {
                setErpBatches(res.data.data || []);
            }
        } catch {
            toast.error('Failed to fetch ERP batch details');
        } finally {
            setErpLoading(false);
        }
    };

    useEffect(() => {
        fetchDropdowns();
    }, []);

    useEffect(() => {
        fetchClasses();
        if (!isDeptAdmin && viewMode === 'erp_batches') {
            fetchErpBatches();
        }
    }, [page, searchTerm, deptFilter, sessionFilter, termTypeFilter, viewMode]);

    const watchDept = watch('department_id');
    const watchProgram = watch('program_name');
    const watchSemester = watch('semester');
    const watchTermType = watch('term_type') || 'semester';

    useEffect(() => {
        const fetchElectives = async () => {
            if (watchDept && watchProgram && watchSemester) {
                try {
                    const res = await api.get(`/subjects?is_elective=1&department_id=${watchDept}&program_name=${encodeURIComponent(watchProgram)}&semester=${watchSemester}&limit=100`);
                    if (res.data.success) {
                        setAvailableElectives(res.data.data);
                    }
                } catch (err) {
                    console.error("Failed to fetch electives");
                }
            } else {
                setAvailableElectives([]);
            }
        };
        fetchElectives();
    }, [watchDept, watchProgram, watchSemester]);

    const toggleElective = (id) => {
        setSelectedElectives(prev =>
            prev.includes(id) ? prev.filter(e => e !== id) : [...prev, id]
        );
    };

    const openAddModal = () => {
        setEditItem(null);
        setSelectedElectives([]);
        reset({
            department_id: deptFilter || (isDeptAdmin ? user.department_id : ''),
            session_id: sessionFilter || '',
            building_id: '',
            program_name: '',
            term_type: 'semester',
            semester: '',
            is_active: true,
            sections: [{
                section_name: 'A', student_strength: 0, home_room_id: '', mode: 'Offline',
                batch_code: '', batch_name: '', batch_session: '', batch_start_date: '',
                batch_end_date: '', batch_capacity: '', group_code: '', add_date: '',
                course_name: '', branch_name: ''
            }]
        });
        setShowModal(true);
    };

    const openEditModal = async (classItem) => {
        try {
            // Fetch full class details including sections
            const res = await api.get(`/classes/${classItem.id}`);
            if (res.data.success) {
                const fullClass = res.data.data;
                setEditItem(fullClass);
                setSelectedElectives(fullClass.elective_subject_ids || []);
                reset({
                    department_id: fullClass.department_id,
                    session_id: fullClass.session_id,
                    building_id: fullClass.building_id || '',
                    program_name: fullClass.program_name,
                    term_type: fullClass.term_type || 'semester',
                    semester: fullClass.semester ? fullClass.semester.toString() : '',
                    is_active: fullClass.is_active !== undefined ? Boolean(fullClass.is_active) : true,
                    sections: fullClass.sections.length > 0
                        ? fullClass.sections.map(s => ({
                            section_name: s.section_name,
                            student_strength: s.student_strength,
                            home_room_id: s.home_room_id || '',
                            mode: s.mode || 'Offline',
                            batch_code: s.batch_code || '',
                            batch_name: s.batch_name || '',
                            batch_session: s.batch_session || '',
                            batch_start_date: s.batch_start_date || '',
                            batch_end_date: s.batch_end_date || '',
                            batch_capacity: s.batch_capacity ?? '',
                            group_code: s.group_code || '',
                            add_date: s.add_date || '',
                            course_name: s.course_name || '',
                            branch_name: s.branch_name || ''
                        }))
                        : [{
                            section_name: 'A', student_strength: 0, home_room_id: '', mode: 'Offline',
                            batch_code: '', batch_name: '', batch_session: '', batch_start_date: '',
                            batch_end_date: '', batch_capacity: '', group_code: '', add_date: '',
                            course_name: '', branch_name: ''
                        }]
                });
                setShowModal(true);
            }
        } catch (error) {
            toast.error('Failed to fetch class details');
        }
    };

    const onSubmit = async (data) => {
        try {
            // Ensure numbers
            const payload = {
                ...data,
                department_id: parseInt(data.department_id),
                session_id: parseInt(data.session_id),
                term_type: data.term_type === 'yearly' ? 'yearly' : 'semester',
                semester: data.semester ? parseInt(data.semester) : null,
                sections: data.sections.map(s => ({
                    ...s,
                    student_strength: s.student_strength ? parseInt(s.student_strength) : 0,
                    home_room_id: s.home_room_id ? parseInt(s.home_room_id) : null,
                    mode: s.mode || 'Offline',
                    ...(!isDeptAdmin ? {
                        batch_code: s.batch_code ? s.batch_code.trim() : null,
                        batch_name: s.batch_name ? s.batch_name.trim() : null,
                        batch_session: s.batch_session ? s.batch_session.trim() : null,
                        batch_start_date: s.batch_start_date || null,
                        batch_end_date: s.batch_end_date || null,
                        batch_capacity: s.batch_capacity !== '' && s.batch_capacity !== null && s.batch_capacity !== undefined ? parseInt(s.batch_capacity, 10) : null,
                        group_code: s.group_code ? s.group_code.trim() : null,
                        add_date: s.add_date || null,
                        course_name: s.course_name ? s.course_name.trim() : null,
                        branch_name: s.branch_name ? s.branch_name.trim() : null,
                    } : {})
                })),
                elective_subject_ids: selectedElectives,
                is_active: data.is_active ? 1 : 0
            };

            if (editItem) {
                await api.put(`/classes/${editItem.id}`, payload);
                showSuccess('Class updated successfully');
            } else {
                await api.post('/classes', payload);
                showSuccess('Class added successfully');
            }
            setShowModal(false);
            fetchClasses();
        } catch (error) {
            toast.error(error.response?.data?.message || 'Operation failed');
        }
    };

    const handleDelete = (id, name) => {
        safeDelete(name, async () => {
            try {
                await api.delete(`/classes/${id}`);
                showSuccess('Class deleted successfully');
                fetchClasses();
            } catch (error) {
                toast.error(error.response?.data?.message || 'Failed to delete class');
            }
        });
    };

    const handleSelectAll = (e) => {
        if (e.target.checked) {
            setSelectedIds(classes.map(c => c.id));
        } else {
            setSelectedIds([]);
        }
    };

    const handleSelect = (id) => {
        setSelectedIds(prev => prev.includes(id) ? prev.filter(i => i !== id) : [...prev, id]);
    };

    const handleBulkDelete = () => {
        if (selectedIds.length === 0) return;

        Swal.fire({
            title: `Delete ${selectedIds.length} Classes?`,
            text: "Are you sure? This action cannot be undone.",
            icon: 'warning',
            showCancelButton: true,
            confirmButtonColor: '#d33',
            cancelButtonColor: '#3085d6',
            confirmButtonText: 'Yes, delete them!'
        }).then((result) => {
            if (result.isConfirmed) {
                Swal.fire({
                    title: 'Final Confirmation',
                    text: `You are about to permanently delete ${selectedIds.length} classes. Proceed?`,
                    icon: 'error',
                    showCancelButton: true,
                    confirmButtonColor: '#d33',
                    cancelButtonColor: '#3085d6',
                    confirmButtonText: 'Yes, permanently delete'
                }).then(async (finalResult) => {
                    if (finalResult.isConfirmed) {
                        try {
                            const res = await api.post('/classes/bulk-delete', { ids: selectedIds });
                            if (res.data.success) {
                                toast.success(res.data.message);
                                fetchClasses();
                            }
                        } catch (error) {
                            toast.error(error.response?.data?.message || 'Failed to delete classes');
                        }
                    }
                });
            }
        });
    };

    const handleDeleteByDepartment = async () => {
        const deptOptions = departments.map(d =>
            `<div class="form-check text-start mb-1">
                <input class="form-check-input dept-check" type="checkbox" value="${d.id}" id="dept-${d.id}">
                <label class="form-check-label small" for="dept-${d.id}">${d.name} <span class="text-muted">(${d.short_code})</span></label>
            </div>`
        ).join('');

        const { isConfirmed, value: selectedIds } = await Swal.fire({
            title: '<span style="color:#dc3545"><i class="bi bi-trash3-fill me-2"></i>Delete Classes by Department</span>',
            html: `
                <p class="text-muted small mb-3">Select one or more departments. <strong>All classes and sections</strong> assigned to those departments will be permanently deleted.</p>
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
                const checked = [...document.querySelectorAll('.dept-check:checked')].map(c => parseInt(c.value));
                if (checked.length === 0) {
                    Swal.showValidationMessage('Please select at least one department.');
                    return false;
                }
                return checked;
            }
        });

        if (!isConfirmed || !selectedIds) return;

        const selectedNames = departments.filter(d => selectedIds.includes(d.id)).map(d => d.name).join(', ');

        const { isConfirmed: finalConfirm } = await Swal.fire({
            title: 'Are you absolutely sure?',
            html: `<p class="mb-2">This will <strong>permanently delete ALL classes and sections</strong> from:</p><p class="fw-bold text-danger">${selectedNames}</p><p class="text-muted small">This action <strong>cannot be undone</strong>.</p>`,
            icon: 'warning',
            showCancelButton: true,
            confirmButtonText: 'Yes, Delete Permanently',
            cancelButtonText: 'Cancel',
            confirmButtonColor: '#dc3545',
            cancelButtonColor: '#64748b',
        });

        if (!finalConfirm) return;

        try {
            const res = await api.post('/classes/bulk-delete', { department_ids: selectedIds });
            if (res.data.success) {
                Swal.fire('Deleted!', res.data.message, 'success');
                fetchClasses();
            }
        } catch (error) {
            toast.error(error.response?.data?.message || 'Failed to delete classes');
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
        formData.append('uploadMode', uploadMode);

        try {
            setIsUploading(true);
            setBulkErrors(null);
            setBulkSummary(null);
            const res = await api.post('/classes/bulk-upload', formData, {
                headers: { 'Content-Type': 'multipart/form-data' }
            });

            if (res.data.success) {
                setBulkSummary(res.data.summary);
                if (res.data.errors && res.data.errors.length > 0) {
                    setBulkErrors(res.data.errors);
                    toast.warning(`Upload complete with some errors.`);
                } else {
                    toast.success(res.data.message);
                    // Modal stays open so user can see Added/Skipped summary
                }
                fetchClasses();
            }
        } catch (error) {
            setBulkErrors([error.response?.data?.message || 'Server error during upload']);
        } finally {
            setIsUploading(false);
        }
    };

    // Determine Semesters based on session
    const getSemestersForSession = (sessionId) => {
        if (!sessionId) return [1, 2, 3, 4, 5, 6, 7, 8];
        const session = sessions.find(s => s.id === parseInt(sessionId));
        if (!session) return [1, 2, 3, 4, 5, 6, 7, 8];
        const name = session.name.toLowerCase();
        if (name.includes('jul') || name.includes('aug') || name.includes('odd')) return [1, 3, 5, 7];
        if (name.includes('jan') || name.includes('feb') || name.includes('even')) return [2, 4, 6, 8];
        return [1, 2, 3, 4, 5, 6, 7, 8];
    };

    const formSessionId = watch('session_id');
    const availableSemesters = watchTermType === 'yearly'
        ? [1, 2, 3, 4, 5, 6]
        : getSemestersForSession(formSessionId);
    const filterSemesters = getSemestersForSession(sessionFilter);

    const columns = [
        {
            label: (
                <div className="d-flex align-items-center">
                    <input
                        type="checkbox"
                        className="form-check-input me-3"
                        onChange={handleSelectAll}
                        checked={selectedIds.length === classes.length && classes.length > 0}
                    />
                    <span className="text-muted fw-semibold">#</span>
                </div>
            ),
            className: 'ps-4'
        },
        { label: 'Program Name' },
        { label: 'Department' },
        { label: 'Semester / Year' },
        { label: 'Sections' },
        ...(!isDeptAdmin ? [{ label: 'Batch Code / Name' }] : []),
        { label: 'Academic Session' },
        { label: 'Actions', className: 'text-end pe-4' }
    ];

    const openBatchBulkModal = () => {
        const activeSess = sessions.find(s => s.is_active);
        const defaultSess = (sessionFilter && sessionFilter !== 'yearly')
            ? sessionFilter
            : (activeSess ? activeSess.id.toString() : '');
        setBatchSessionId(defaultSess);
        setBatchDeptId(deptFilter || '');
        setBatchBulkFile(null);
        setBatchBulkErrors(null);
        setBatchBulkSummary(null);
        setShowBatchBulkModal(true);
    };

    const handleDownloadSampleBatchTemplate = () => {
        const rows = [
            ['Department Shortname', 'Session', 'Batch Start Date', 'Batch End Date', 'Batch Code', 'Batch Capacity', 'Group Code', 'Add Date', 'Course Name', 'Branch Name', 'Semester', 'Batch Name'],
            ['CSE', 'B26', '14-Dec-2026', '31-May-2027', 'BB2600556', 80, 'OG12001', '14-Dec-2026', 'B.Tech.', 'CSE', 6, '6B.Tech.(CSE)-1'],
            ['CSE', 'B26', '14-Dec-2026', '31-May-2027', 'BB2600557', 80, 'OG12001', '14-Dec-2026', 'B.Tech.', 'CSE', 6, '6B.Tech.(CSE)-2'],
            ['CSE', 'B26', '14-Dec-2026', '31-May-2027', 'BB2600561', 80, 'OG12001', '14-Dec-2026', 'B.Tech.', 'CSE', 4, '4B.Tech.(CSE)-1'],
            ['CSE', 'B26', '14-Dec-2026', '31-May-2027', 'BB2600563', 80, 'OG12001', '14-Dec-2026', 'B.Tech.', 'CSE(AI&DS)', 4, '4B.Tech.(CSE(AI&DS))-1'],
            ['CSE', 'B26', '14-Dec-2026', '31-May-2027', 'BB2600564', 80, 'OG12001', '14-Dec-2026', 'B.Tech.', 'CSE(AI&DS)', 4, '4B.Tech.(CSE(AI&DS))-2'],
            ['CSE', 'B26', '14-Dec-2026', '31-May-2027', 'BB2600565', 50, 'OG12001', '14-Dec-2026', 'B.Tech.', 'CSE(CCS)', 4, '4B.Tech.(CSE(CCS))-1'],
            ['CSE', 'B26', '14-Dec-2026', '31-May-2027', 'BB2600566', 100, 'OG12001', '14-Dec-2026', 'B.Tech.', 'CSE(AI&ML)', 4, '4B.Tech.(CSE(AI&ML))-1'],
            ['CSE', 'B26', '14-Dec-2026', '31-May-2027', 'BB2600567', 100, 'OG12001', '14-Dec-2026', 'B.Tech.', 'CSE(AI&ML)', 4, '4B.Tech.(CSE(AI&ML))-2'],
        ];
        const ws = XLSX.utils.aoa_to_sheet(rows);
        ws['!cols'] = [
            { wch: 20 }, { wch: 10 }, { wch: 16 }, { wch: 16 },
            { wch: 14 }, { wch: 15 }, { wch: 12 }, { wch: 14 },
            { wch: 14 }, { wch: 16 }, { wch: 10 }, { wch: 26 },
        ];
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, 'Sample_ERP_Batch_Template');
        XLSX.writeFile(wb, 'Class_Batch_Sample_Template.xlsx');
        toast.success('Sample ERP Batch template downloaded.');
    };

    const handleDownloadSessionClassesBatchTemplate = async () => {
        if (!batchSessionId) {
            toast.warning('Please select a Target Academic Session first.');
            return;
        }
        try {
            setIsBatchDownloading(true);
            const params = { session_id: batchSessionId, sort: 'department', include_inactive: '1' };
            if (batchDeptId) params.department_id = batchDeptId;
            const res = await api.get('/classes/all-sections', { params });
            if (!res.data.success) {
                toast.error('Failed to fetch classes for the selected session.');
                return;
            }
            const list = [...(res.data.data || [])];
            if (list.length === 0) {
                toast.warning('No classes found for the selected session / department.');
                return;
            }

            // Strictly group department-wise first (complete one department before starting next)
            list.sort((a, b) => {
                const deptA = (a.department_short_code || a.department_name || '').toLowerCase();
                const deptB = (b.department_short_code || b.department_name || '').toLowerCase();
                if (deptA !== deptB) return deptA.localeCompare(deptB);

                const semA = a.semester ?? 99;
                const semB = b.semester ?? 99;
                if (semA !== semB) return semA - semB;

                const progCmp = (a.program_name || '').localeCompare(b.program_name || '');
                if (progCmp !== 0) return progCmp;

                return (a.section_name || '').localeCompare(b.section_name || '');
            });

            const header = [
                'Department Shortname', 'Class Name', 'Session', 'Batch Start Date', 'Batch End Date',
                'Batch Code', 'Batch Capacity', 'Group Code', 'Add Date', 'Course Name', 'Branch Name',
                'Semester', 'Batch Name', 'Section', 'Class (Active/Inactive)'
            ];
            const sheetRows = list.map(sec => [
                sec.department_short_code || sec.department_name || '',
                sec.program_name || '',
                sec.batch_session || '',
                formatDisplayDate(sec.batch_start_date),
                formatDisplayDate(sec.batch_end_date),
                sec.batch_code || '',
                sec.batch_capacity ?? '',
                sec.group_code || '',
                formatDisplayDate(sec.add_date),
                sec.course_name || '',
                sec.branch_name || '',
                sec.semester ? (sec.term_type === 'yearly' ? `Year ${sec.semester}` : sec.semester) : '',
                sec.batch_name || '',
                sec.section_name || 'A',
                Number(sec.class_is_active) === 0 ? 'Inactive' : 'Active',
            ]);

            const ws = XLSX.utils.aoa_to_sheet([header, ...sheetRows]);
            ws['!cols'] = [
                { wch: 20 }, { wch: 24 }, { wch: 10 }, { wch: 16 }, { wch: 16 },
                { wch: 14 }, { wch: 14 }, { wch: 12 }, { wch: 14 }, { wch: 14 },
                { wch: 18 }, { wch: 10 }, { wch: 26 }, { wch: 10 }, { wch: 22 },
            ];
            const sessObj = sessions.find(s => String(s.id) === String(batchSessionId));
            const deptObj = batchDeptId ? departments.find(d => String(d.id) === String(batchDeptId)) : null;
            const sessSlug = (sessObj?.name || 'Session').replace(/[^a-zA-Z0-9_-]+/g, '_');
            const deptSlug = deptObj ? `_${deptObj.short_code}` : '_AllDepts';
            const wb = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(wb, ws, 'Classes_Batch_Template');
            XLSX.writeFile(wb, `Batch_Template_${sessSlug}${deptSlug}.xlsx`);
            toast.success(`Exported ${sheetRows.length} class/section rows (department-wise).`);
        } catch (err) {
            toast.error('Failed to export classes template.');
        } finally {
            setIsBatchDownloading(false);
        }
    };

    const handleBatchBulkUpload = async (e) => {
        e.preventDefault();
        if (!batchBulkFile) {
            toast.warning('Please select a CSV or Excel file');
            return;
        }
        const formData = new FormData();
        formData.append('file', batchBulkFile);
        if (batchSessionId) {
            formData.append('session_id', batchSessionId);
        }

        try {
            setIsBatchUploading(true);
            setBatchBulkErrors(null);
            setBatchBulkSummary(null);
            const res = await api.post('/classes/bulk-batch-upload', formData, {
                headers: { 'Content-Type': 'multipart/form-data' }
            });
            if (res.data.success) {
                setBatchBulkSummary(res.data.summary);
                if (res.data.errors && res.data.errors.length > 0) {
                    setBatchBulkErrors(res.data.errors);
                    toast.warning('Batch upload completed with some warnings/errors.');
                } else {
                    toast.success(res.data.message);
                }
                fetchClasses();
                if (viewMode === 'erp_batches') fetchErpBatches();
            }
        } catch (error) {
            setBatchBulkErrors([error.response?.data?.message || 'Server error during batch upload']);
        } finally {
            setIsBatchUploading(false);
        }
    };

    const handleExport = async (isTemplate) => {
        try {
            const res = await api.get('/classes', {
                params: {
                    limit: 10000,
                    search: searchTerm,
                    department_id: deptFilter,
                    session_id: sessionFilter,
                }
            });
            
            if (res.data.success) {
                const allClasses = res.data.data;
                
                allClasses.sort((a, b) => {
                    const deptA = (a.department_name || '').toLowerCase();
                    const deptB = (b.department_name || '').toLowerCase();
                    if (deptA < deptB) return -1;
                    if (deptA > deptB) return 1;
                    
                    const progA = (a.program_name || '').toLowerCase();
                    const progB = (b.program_name || '').toLowerCase();
                    if (progA < progB) return -1;
                    if (progA > progB) return 1;
                    return 0;
                });

                const preparedData = allClasses.map(cls => {
                    let secNames = [];
                    let secStrengths = [];
                    let secModes = [];
                    let batchCodes = [];
                    let batchNames = [];
                    let batchSessions = [];
                    let groupCodes = [];
                    let batchCapacities = [];
                    if (cls.section_details) {
                        cls.section_details.split(',').forEach(s => {
                            const parts = s.trim().split(':'); // Name:Strength:Mode
                            if (parts.length >= 1) secNames.push(parts[0]);
                            if (parts.length >= 2) secStrengths.push(parts[1]);
                            if (parts.length >= 3) secModes.push(parts[2]);
                        });
                    }
                    if (!isDeptAdmin && cls.batch_details) {
                        cls.batch_details.split('|||').forEach(b => {
                            const parts = b.split('|~|');
                            if (parts[1]) batchCodes.push(parts[1]);
                            if (parts[2]) batchNames.push(parts[2]);
                            if (parts[3]) batchSessions.push(parts[3]);
                            if (parts[6]) batchCapacities.push(parts[6]);
                            if (parts[7]) groupCodes.push(parts[7]);
                        });
                    }

                    return {
                        program_name: cls.program_name,
                        department_code: cls.department_code || cls.department_name,
                        session_name: cls.session_name,
                        semester: cls.semester ? (cls.term_type === 'yearly' ? `Year ${cls.semester}` : cls.semester) : '',
                        building_name: cls.building_name || '',
                        section_names: isTemplate ? '' : secNames.join(', '),
                        student_strengths: isTemplate ? '' : secStrengths.join(', '),
                        modes: isTemplate ? (secModes.length > 0 ? secModes[0] : 'Offline') : secModes.join(', '),
                        ...(!isDeptAdmin && !isTemplate ? {
                            batch_sessions: batchSessions.join(', '),
                            batch_codes: batchCodes.join(', '),
                            batch_names: batchNames.join(', '),
                            batch_capacities: batchCapacities.join(', '),
                            group_codes: groupCodes.join(', '),
                        } : {}),
                    };
                });

                exportToExcel({
                    filename: isTemplate ? 'Classes_Template_NewYear' : 'Classes_Sections_Data',
                    sheetName: 'Classes',
                    columns: [
                        { header: 'Program Name', key: 'program_name' },
                        { header: 'Department Code', key: 'department_code' },
                        { header: 'Session Name', key: 'session_name' },
                        { header: 'Semester', key: 'semester' },
                        { header: 'Building', key: 'building_name' },
                        { header: 'Section Names', key: 'section_names' },
                        { header: 'Student Strengths', key: 'student_strengths' },
                        { header: 'Modes (Offline/Online)', key: 'modes' },
                        ...(!isDeptAdmin && !isTemplate ? [
                            { header: 'ERP Sessions', key: 'batch_sessions' },
                            { header: 'Batch Codes', key: 'batch_codes' },
                            { header: 'Batch Names', key: 'batch_names' },
                            { header: 'Batch Capacities', key: 'batch_capacities' },
                            { header: 'Group Codes', key: 'group_codes' },
                        ] : []),
                    ],
                    data: preparedData,
                    excludeTitleAndNotes: true,
                });
            }
        } catch (error) {
            console.error('Failed to fetch data for export', error);
        }
    };

    return (
        <div>
            <PageHeader
                title="Classes & Sections"
                subtitle="Manage programs, semesters, and sections"
                icon="bi-diagram-3"
                actionButton={{ label: "Add Class", icon: "bi-plus-lg", onClick: openAddModal }}
            />

            {/* Overview Section */}
            <div className="row g-3 mb-4 px-2 mt-1">
                <div className="col-md-3">
                    <div className="card border-0 shadow-sm rounded-4 h-100 overflow-hidden">
                        <div className="card-body d-flex align-items-center p-4">
                            <div className="bg-primary bg-opacity-10 rounded-circle d-flex align-items-center justify-content-center me-3" style={{ width: '48px', height: '48px' }}>
                                <i className="bi bi-diagram-3 text-primary fs-4"></i>
                            </div>
                            <div>
                                <h6 className="text-muted mb-1 fw-semibold">Total Classes</h6>
                                <h3 className="mb-0 fw-bold">{overview.total}</h3>
                            </div>
                        </div>
                        <div className="bg-primary" style={{ height: '4px', width: '100%' }}></div>
                    </div>
                </div>
                <div className="col-md-3">
                    <div className="card border-0 shadow-sm rounded-4 h-100 overflow-hidden">
                        <div className="card-body d-flex align-items-center p-4">
                            <div className="bg-success bg-opacity-10 rounded-circle d-flex align-items-center justify-content-center me-3" style={{ width: '48px', height: '48px' }}>
                                <i className="bi bi-check-circle text-success fs-4"></i>
                            </div>
                            <div>
                                <h6 className="text-muted mb-1 fw-semibold">Active Classes</h6>
                                <h3 className="mb-0 fw-bold">{overview.active}</h3>
                            </div>
                        </div>
                        <div className="bg-success" style={{ height: '4px', width: '100%' }}></div>
                    </div>
                </div>
                <div className="col-md-3">
                    <div className="card border-0 shadow-sm rounded-4 h-100 overflow-hidden">
                        <div className="card-body d-flex align-items-center p-4">
                            <div className="bg-danger bg-opacity-10 rounded-circle d-flex align-items-center justify-content-center me-3" style={{ width: '48px', height: '48px' }}>
                                <i className="bi bi-x-circle text-danger fs-4"></i>
                            </div>
                            <div>
                                <h6 className="text-muted mb-1 fw-semibold">Inactive Classes</h6>
                                <h3 className="mb-0 fw-bold">{overview.inactive}</h3>
                            </div>
                        </div>
                        <div className="bg-danger" style={{ height: '4px', width: '100%' }}></div>
                    </div>
                </div>
                <div className="col-md-3">
                    <div className="card border-0 shadow-sm rounded-4 h-100 overflow-hidden">
                        <div className="card-body d-flex align-items-center p-4">
                            <div className="bg-warning bg-opacity-10 rounded-circle d-flex align-items-center justify-content-center me-3" style={{ width: '48px', height: '48px' }}>
                                <i className="bi bi-star text-warning fs-4"></i>
                            </div>
                            <div>
                                <h6 className="text-muted mb-1 fw-semibold" style={{ fontSize: '0.85rem' }}>Classes w/ Electives</h6>
                                <h3 className="mb-0 fw-bold">{overview.withElectives} <span className="fs-6 text-muted fw-normal">/ {overview.total}</span></h3>
                            </div>
                        </div>
                        <div className="bg-warning" style={{ height: '4px', width: '100%' }}></div>
                    </div>
                </div>
            </div>

            <div className="d-flex flex-wrap justify-content-between align-items-center mb-3 px-2 gap-2">
                {!isDeptAdmin ? (
                    <div className="btn-group shadow-sm rounded-pill overflow-hidden" role="group">
                        <button
                            type="button"
                            onClick={() => setViewMode('classes')}
                            className={`btn btn-sm px-3 ${viewMode === 'classes' ? 'btn-primary' : 'btn-light border'}`}
                        >
                            <i className="bi bi-diagram-3 me-1"></i>Classes View
                        </button>
                        <button
                            type="button"
                            onClick={() => { setViewMode('erp_batches'); setErpPage(1); }}
                            className={`btn btn-sm px-3 ${viewMode === 'erp_batches' ? 'btn-primary' : 'btn-light border'}`}
                        >
                            <i className="bi bi-table me-1"></i>ERP Batch Table
                        </button>
                    </div>
                ) : <div />}
                <div className="d-flex flex-wrap justify-content-start justify-content-sm-end gap-2">
                <button onClick={() => setShowMergeGroups(true)} className="btn btn-sm btn-info text-white rounded-pill shadow-sm d-inline-flex align-items-center justify-content-center text-nowrap">
                    <i className="bi bi-diagram-2 me-1"></i>
                    <span className="d-none d-sm-inline">Merge Sections</span>
                    <span className="d-sm-none">Merge</span>
                </button>
                {selectedIds.length > 0 && (
                    <button onClick={handleBulkDelete} className="btn btn-sm btn-danger rounded-pill shadow-sm d-inline-flex align-items-center justify-content-center text-nowrap">
                        <i className="bi bi-trash me-1"></i>
                        <span className="d-none d-sm-inline">Delete Selected ({selectedIds.length})</span>
                        <span className="d-sm-none">Del ({selectedIds.length})</span>
                    </button>
                )}
                <button onClick={handleDeleteByDepartment} className="btn btn-sm btn-outline-danger rounded-pill shadow-sm d-inline-flex align-items-center justify-content-center text-nowrap">
                    <i className="bi bi-trash3 me-1"></i>
                    <span className="d-none d-sm-inline">Delete by Department</span>
                    <span className="d-sm-none">Delete</span>
                </button>
                <button onClick={() => { setBulkFile(null); setBulkErrors(null); setBulkSummary(null); setShowBulkUpload(true); }} className="btn btn-sm btn-primary rounded-pill shadow-sm d-inline-flex align-items-center justify-content-center text-nowrap">
                    <i className="bi bi-cloud-upload me-1"></i>
                    <span className="d-none d-sm-inline">Bulk Upload Classes</span>
                    <span className="d-sm-none">Bulk Upload</span>
                </button>
                {!isDeptAdmin && (
                    <button onClick={openBatchBulkModal} className="btn btn-sm btn-outline-primary rounded-pill shadow-sm d-inline-flex align-items-center justify-content-center text-nowrap">
                        <i className="bi bi-upc-scan me-1"></i>
                        <span className="d-none d-sm-inline">Bulk Batch Codes</span>
                        <span className="d-sm-none">Batch Codes</span>
                    </button>
                )}
                <div className="dropdown d-inline-block flex-shrink-0" style={{ position: 'relative' }}>
                    <button 
                        className="btn btn-outline-success rounded-pill shadow-sm dropdown-toggle" 
                        type="button" 
                        onClick={() => setShowExportDropdown(!showExportDropdown)}
                        onBlur={() => setTimeout(() => setShowExportDropdown(false), 200)}
                    >
                        <i className="bi bi-file-earmark-excel me-1"></i>
                        <span className="d-none d-sm-inline"> Export Excel</span>
                        <span className="d-sm-none"> Export</span>
                    </button>
                    {showExportDropdown && (
                        <ul className="dropdown-menu dropdown-menu-end shadow show" style={{ position: 'absolute', right: 0, top: '100%', zIndex: 1050 }}>
                            <li>
                                <button className="dropdown-item py-2" onClick={() => handleExport(false)}>
                                    <div className="d-flex align-items-center">
                                        <i className="bi bi-download me-2 text-success fs-5"></i>
                                        <div>
                                            <strong>Full Data Export</strong>
                                            <div className="small text-muted" style={{whiteSpace: 'normal', maxWidth: '250px'}}>Download complete data with sections and strengths.</div>
                                        </div>
                                    </div>
                                </button>
                            </li>
                            <li><hr className="dropdown-divider" /></li>
                            <li>
                                <button className="dropdown-item py-2" onClick={() => handleExport(true)}>
                                    <div className="d-flex align-items-center">
                                        <i className="bi bi-file-earmark-spreadsheet me-2 text-primary fs-5"></i>
                                        <div>
                                            <strong>Export Template (New Year)</strong>
                                            <div className="small text-muted" style={{whiteSpace: 'normal', maxWidth: '250px'}}>Download format with blank sections to fill for the next session.</div>
                                        </div>
                                    </div>
                                </button>
                            </li>
                    </ul>
                    )}
                </div>
                </div>
            </div>

            <div className="card border-0 shadow-sm rounded-4">
                <div className="card-header border-bottom-0 py-3 d-flex flex-wrap justify-content-between align-items-center gap-3" style={{ background: 'var(--card-bg)' }}>
                    <div className="input-group w-auto flex-grow-1" style={{ maxWidth: '300px' }}>
                        <span className="input-group-text bg-light border-end-0 rounded-start-pill">
                            <i className="bi bi-search text-muted"></i>
                        </span>
                        <input
                            type="text"
                            className="form-control bg-light border-start-0 rounded-end-pill"
                            placeholder="Search program..."
                            value={searchTerm}
                            onChange={(e) => { setSearchTerm(e.target.value); setPage(1); setErpPage(1); }}
                        />
                    </div>
                    <div className="d-flex flex-wrap gap-2 w-auto">
                        <select className="form-select bg-light rounded-pill border-0 px-4 w-auto" value={deptFilter} onChange={(e) => { setDeptFilter(e.target.value); setPage(1); setErpPage(1); }}>
                            <option value="">All Departments</option>
                            {departments.map(dept => (
                                <option key={dept.id} value={dept.id}>{dept.short_code}</option>
                            ))}
                        </select>
                        <select className="form-select bg-light rounded-pill border-0 px-4 w-auto" value={termTypeFilter} onChange={(e) => { setTermTypeFilter(e.target.value); setPage(1); setErpPage(1); }}>
                            <option value="">All Systems</option>
                            <option value="semester">Semester Wise</option>
                            <option value="yearly">Yearly Wise</option>
                        </select>
                        <select className="form-select bg-light rounded-pill border-0 px-4 w-auto" value={sessionFilter} onChange={(e) => { setSessionFilter(e.target.value); setPage(1); setErpPage(1); }}>
                            <option value="">All Sessions</option>
                            <option value="yearly">Yearly Wise (All)</option>
                            {sessions.map(s => (
                                <option key={s.id} value={s.id}>{s.name} {s.is_active ? '(Current)' : ''}</option>
                            ))}
                        </select>
                    </div>
                </div>

                {!isDeptAdmin && viewMode === 'erp_batches' ? (() => {
                    const needle = searchTerm.trim().toLowerCase();
                    const filteredRows = erpBatches.filter(r => {
                        if (!needle) return true;
                        return [
                            r.program_name, r.department_short_code, r.batch_code,
                            r.batch_name, r.batch_session, r.group_code,
                            r.course_name, r.branch_name
                        ].some(v => String(v || '').toLowerCase().includes(needle));
                    });
                    const erpPageSize = 10;
                    const erpTotalPages = Math.max(1, Math.ceil(filteredRows.length / erpPageSize));
                    const safeErpPage = Math.min(erpPage, erpTotalPages);
                    const pagedRows = filteredRows.slice((safeErpPage - 1) * erpPageSize, safeErpPage * erpPageSize);
                    const erpColumns = [
                        { label: '#', className: 'ps-3' },
                        { label: 'Dept' },
                        { label: 'Session' },
                        { label: 'Batch Name' },
                        { label: 'Batch Code' },
                        { label: 'Batch Capacity' },
                        { label: 'Group Code' },
                        { label: 'Course Name' },
                        { label: 'Section' },
                        { label: 'Status' },
                        { label: 'Action', className: 'text-end pe-3' }
                    ];

                    return (
                        <DataTable
                            columns={erpColumns}
                            data={pagedRows}
                            loading={erpLoading}
                            page={safeErpPage}
                            totalPages={erpTotalPages}
                            totalRows={filteredRows.length}
                            setPage={setErpPage}
                            emptyMessage="No batch records found."
                            emptyIcon="bi-table"
                            renderRow={(row, idx) => (
                                <tr key={row.id} style={{ fontSize: '0.84rem' }} className="text-nowrap">
                                    <td className="ps-3 text-muted">{((safeErpPage - 1) * erpPageSize) + idx + 1}</td>
                                    <td><span className="badge bg-light text-dark border">{row.department_short_code}</span></td>
                                    <td>{row.batch_session || <span className="text-muted">—</span>}</td>
                                    <td className="fw-medium" title={row.program_name}>
                                        {row.batch_name || <span className="text-muted fst-italic">Not set ({row.program_name})</span>}
                                    </td>
                                    <td>
                                        {row.batch_code
                                            ? <span className="badge bg-primary bg-opacity-10 text-primary border border-primary border-opacity-25 font-monospace">{row.batch_code}</span>
                                            : <span className="text-muted">—</span>}
                                    </td>
                                    <td>{row.batch_capacity ?? <span className="text-muted">—</span>}</td>
                                    <td className="font-monospace">{row.group_code || <span className="text-muted">—</span>}</td>
                                    <td>{row.course_name || <span className="text-muted">—</span>}</td>
                                    <td><span className="badge bg-light text-dark border">{row.section_name}</span></td>
                                    <td>
                                        {Number(row.class_is_active) === 0
                                            ? <span className="badge bg-danger bg-opacity-10 text-danger">Inactive</span>
                                            : <span className="badge bg-success bg-opacity-10 text-success">Active</span>}
                                    </td>
                                    <td className="text-end pe-3">
                                        <button
                                            type="button"
                                            className="btn btn-sm btn-outline-info rounded-pill px-2 py-0 me-1"
                                            onClick={() => setViewErpRow(row)}
                                            title="View Full ERP Batch Details"
                                        >
                                            <i className="bi bi-eye"></i>
                                        </button>
                                        <button
                                            type="button"
                                            className="btn btn-sm btn-outline-primary rounded-pill px-2 py-0"
                                            onClick={() => openEditModal({ id: row.class_id })}
                                            title="Edit Class & Batch Details"
                                        >
                                            <i className="bi bi-pencil"></i>
                                        </button>
                                    </td>
                                </tr>
                            )}
                        />
                    );
                })() : (
                <DataTable
                    columns={columns}
                    data={classes}
                    loading={loading}
                    page={page}
                    totalPages={totalPages}
                    setPage={setPage}
                    emptyMessage="No classes found."
                    emptyIcon="bi-calendar2-x"
                    renderRow={(cls) => (
                        <tr key={cls.id}>
                            <td className="ps-4">
                                <div className="d-flex align-items-center">
                                    <input
                                        type="checkbox"
                                        className="form-check-input me-3"
                                        checked={selectedIds.includes(cls.id)}
                                        onChange={() => handleSelect(cls.id)}
                                    />
                                    <span className="text-muted fw-medium">{((page - 1) * 10) + (classes.indexOf(cls) + 1)}</span>
                                </div>
                            </td>
                            <td>
                                <div className="d-flex align-items-center gap-2">
                                    <div className="fw-bold text-dark">{cls.program_name}</div>
                                    {cls.is_active === 0 && <span className="badge bg-danger bg-opacity-10 text-danger border border-danger border-opacity-25 rounded-pill px-2">Inactive</span>}
                                </div>
                            </td>
                            <td>
                                <div className="fw-medium text-dark">{cls.department_code}</div>
                                {cls.building_id && cls.building_name && (
                                    <span className="badge bg-secondary mt-1">
                                        <i className="bi bi-building me-1"></i>
                                        {cls.building_name} (Override)
                                    </span>
                                )}
                            </td>
                            <td>
                                {!cls.semester ? (
                                    <span className="badge bg-warning bg-opacity-25 text-dark border border-warning rounded-pill px-3 py-1">
                                        <i className="bi bi-exclamation-circle me-1"></i>Not Set (Edit)
                                    </span>
                                ) : cls.term_type === 'yearly' ? (
                                    <div className="fw-medium text-success bg-success bg-opacity-10 border border-success border-opacity-25 rounded-pill px-3 py-1 d-inline-block">
                                        Year {cls.semester}
                                    </div>
                                ) : (
                                    <div className="fw-medium text-primary bg-primary bg-opacity-10 rounded-pill px-3 py-1 d-inline-block">
                                        Sem {cls.semester}
                                    </div>
                                )}
                            </td>
                            <td>
                                <div className="d-flex align-items-center flex-wrap gap-1">
                                    <span className="badge bg-light text-dark border px-2 mb-1">
                                        {cls.section_count <= 1
                                            ? '1 Section'
                                            : `${cls.section_count} Sections (${Array.from({ length: cls.section_count }, (_, i) => `B${i + 1}`).join(', ')})`}
                                    </span>
                                    <span className="badge bg-info bg-opacity-10 text-info border px-2 mb-1">
                                        <i className="bi bi-people-fill me-1"></i>
                                        Strength: {cls.total_strength || 0}
                                    </span>
                                    {cls.section_details && cls.section_details.split(',').some(s => s.split(':')[2] === 'Online') && (
                                        <span className="badge bg-info text-dark border px-2 mb-1"><i className="bi bi-laptop me-1"></i>Online</span>
                                    )}
                                </div>
                            </td>
                            {!isDeptAdmin && (
                                <td>
                                    {(() => {
                                        const entries = (cls.batch_details || '')
                                            .split('|||')
                                            .map(raw => {
                                                const [secName, bCode, bName, bSession, bStart, bEnd, bCap, gCode, aDate, cName, brName] = raw.split('|~|');
                                                return {
                                                    secName,
                                                    bCode: (bCode || '').trim(),
                                                    bName: (bName || '').trim(),
                                                    bSession: (bSession || '').trim(),
                                                    bStart: (bStart || '').trim(),
                                                    bEnd: (bEnd || '').trim(),
                                                    bCap: (bCap || '').trim(),
                                                    gCode: (gCode || '').trim(),
                                                    aDate: (aDate || '').trim(),
                                                    cName: (cName || '').trim(),
                                                    brName: (brName || '').trim(),
                                                };
                                            })
                                            .filter(e => e.bCode || e.bName || e.bSession || e.gCode || e.bCap || e.cName || e.brName);
                                        if (entries.length === 0) {
                                            return <span className="text-muted small fst-italic">Not set</span>;
                                        }
                                        return (
                                            <div className="d-flex flex-column gap-1">
                                                {entries.map((entry, idx) => (
                                                    <div key={idx} className="d-flex flex-column gap-0 small border-start border-2 border-primary ps-2 py-0">
                                                        <div className="d-flex align-items-center flex-wrap gap-1">
                                                            {entry.bCode && (
                                                                <span className="badge bg-primary bg-opacity-10 text-primary border border-primary border-opacity-25 font-monospace">
                                                                    {entry.bCode}
                                                                </span>
                                                            )}
                                                            {entry.bName && (
                                                                <span className="text-dark fw-medium">{entry.bName}</span>
                                                            )}
                                                            {entry.bSession && (
                                                                <span className="badge bg-secondary bg-opacity-10 text-secondary border">{entry.bSession}</span>
                                                            )}
                                                            {entry.bCap && (
                                                                <span className="badge bg-light text-dark border">Cap: {entry.bCap}</span>
                                                            )}
                                                        </div>
                                                        {(entry.gCode || entry.bStart || entry.bEnd || entry.cName || entry.brName) && (
                                                            <div className="text-muted" style={{ fontSize: '0.72rem' }}>
                                                                {[
                                                                    entry.gCode ? `Grp: ${entry.gCode}` : '',
                                                                    (entry.cName || entry.brName) ? `${entry.cName} ${entry.brName}`.trim() : '',
                                                                    (entry.bStart || entry.bEnd) ? `${formatDisplayDate(entry.bStart) || '?'} → ${formatDisplayDate(entry.bEnd) || '?'}` : ''
                                                                ].filter(Boolean).join(' · ')}
                                                            </div>
                                                        )}
                                                    </div>
                                                ))}
                                            </div>
                                        );
                                    })()}
                                </td>
                            )}
                            <td>
                                <div className="small">{cls.session_name}</div>
                                {cls.session_active === 1 && <span className="badge bg-success bg-opacity-10 text-success rounded-pill px-2 mt-1">Current</span>}
                            </td>
                            <td className="pe-4">
                                <ActionButtons
                                    onEdit={() => openEditModal(cls)}
                                    onDelete={() => handleDelete(cls.id, `${cls.program_name} ${cls.semester ? (cls.term_type === 'yearly' ? `Year ${cls.semester}` : `Sem ${cls.semester}`) : '(Year/Sem Not Set)'}`)}
                                />
                            </td>
                        </tr>
                    )}
                />
                )}
            </div>

            <FormModal
                show={showModal}
                title={editItem ? "Edit Class & Sections" : "Add Class & Sections"}
                onClose={() => setShowModal(false)}
                onSubmit={handleSubmit(onSubmit)}
                isSubmitting={isSubmitting}
                size={!isDeptAdmin ? 'lg' : 'md'}
            >
                {/* Class Details */}
                <h6 className="fw-bold text-primary mb-3"><i className="bi bi-info-circle me-2"></i>Class Information</h6>

                <div className="row">
                    <div className="col-md-6 mb-3">
                        <label className="form-label fw-semibold small">Academic Session <span className="text-danger">*</span></label>
                        <select
                            className={`form-select ${errors.session_id ? 'is-invalid' : ''}`}
                            {...register('session_id', { required: 'Session is required' })}
                        >
                            <option value="">Select Session...</option>
                            {sessions.map(s => (
                                <option key={s.id} value={s.id}>{s.name}</option>
                            ))}
                        </select>
                        {errors.session_id && <div className="invalid-feedback">{errors.session_id.message}</div>}
                    </div>
                    {isDeptAdmin ? null : (
                        <div className="col-md-6 mb-3">
                            <label className="form-label fw-semibold small">Department <span className="text-danger">*</span></label>
                            <select
                                className={`form-select ${errors.department_id ? 'is-invalid' : ''}`}
                                {...register('department_id', { required: !isDeptAdmin ? 'Department is required' : false })}
                            >
                                <option value="">Select Department...</option>
                                {departments.map(dept => (
                                    <option key={dept.id} value={dept.id}>{dept.name} ({dept.short_code})</option>
                                ))}
                            </select>
                            {errors.department_id && <div className="invalid-feedback">{errors.department_id.message}</div>}
                        </div>
                    )}
                </div>

                <div className="row mb-3">
                    <div className="col-md-5 mb-3">
                        <label className="form-label fw-semibold small">Program Name <span className="text-danger">*</span></label>
                        <input
                            type="text"
                            className={`form-control ${errors.program_name ? 'is-invalid' : ''}`}
                            placeholder="e.g., BTech CSE or D.Pharm"
                            {...register('program_name', { required: 'Program name is required' })}
                        />
                        {errors.program_name && <div className="invalid-feedback">{errors.program_name.message}</div>}
                    </div>
                    <div className="col-md-4 mb-3">
                        <label className="form-label fw-semibold small text-nowrap">Course System <span className="text-danger">*</span></label>
                        <select
                            className="form-select"
                            {...register('term_type')}
                            onChange={(e) => {
                                const nextType = e.target.value;
                                setValue('term_type', nextType);
                                setValue('semester', '');
                            }}
                        >
                            <option value="semester">Semester Wise</option>
                            <option value="yearly">Yearly Wise</option>
                        </select>
                    </div>
                    <div className="col-md-3 mb-3">
                        <label className="form-label fw-semibold small">
                            {watchTermType === 'yearly' ? 'Year' : 'Semester'} <span className="text-danger">*</span>
                        </label>
                        <select
                            className={`form-select ${errors.semester ? 'is-invalid' : ''}`}
                            {...register('semester', { required: `${watchTermType === 'yearly' ? 'Year' : 'Semester'} is required` })}
                        >
                            <option value="">Select...</option>
                            {availableSemesters.map(s => (
                                <option key={s} value={s}>
                                    {watchTermType === 'yearly' ? `Year ${s}` : `Semester ${s}`}
                                </option>
                            ))}
                        </select>
                        {errors.semester && <div className="invalid-feedback">{errors.semester.message}</div>}
                    </div>
                </div>

                <div className="row mb-4">
                    <div className="col-md-12 mb-3">
                        <label className="form-label fw-semibold small">Building / Block (Optional)</label>
                        <select
                            className={`form-select ${errors.building_id ? 'is-invalid' : ''}`}
                            {...register('building_id')}
                        >
                            <option value="">Default (Inherit from Department)</option>
                            {buildings.map(b => (
                                <option key={b.id} value={b.id}>{b.name}</option>
                            ))}
                        </select>
                        <div className="form-text small text-muted">
                            <i className="bi bi-info-circle me-1"></i>
                            Leave blank to inherit the department's building.
                        </div>
                    </div>
                </div>

                <div className="row mb-4">
                    <div className="col-6">
                        <div className="form-check form-switch bg-light p-3 rounded-3 border">
                            <input
                                className="form-check-input ms-0 me-3"
                                type="checkbox"
                                role="switch"
                                id="is_active"
                                {...register('is_active')}
                                style={{ transform: 'scale(1.2)' }}
                            />
                            <label className="form-check-label fw-bold text-dark" htmlFor="is_active" style={{ cursor: 'pointer' }}>
                                Class is Active
                                {/* <div className="fw-normal text-muted small mt-1">Inactive classes will not appear in timetable views or be assigned new rooms.</div> */}
                            </label>
                        </div>
                    </div>
                </div>

                {/* Electives */}
                {availableElectives.length > 0 && (
                    <div className="mb-4">
                        <h6 className="fw-bold text-warning mb-2"><i className="bi bi-star me-2"></i>Available Elective Subjects</h6>
                        <div className="d-flex flex-wrap gap-2">
                            {availableElectives.map(subject => (
                                <button
                                    key={subject.id}
                                    type="button"
                                    onClick={() => toggleElective(subject.id)}
                                    className={`btn btn-sm rounded-pill border ${selectedElectives.includes(subject.id) ? 'btn-success text-white border-success' : 'btn-light text-muted'}`}
                                >
                                    {selectedElectives.includes(subject.id) && <i className="bi bi-check2 me-1"></i>}
                                    {subject.full_name} ({subject.short_code}) - <small className="opacity-75">{subject.type || (subject.subject_type === 'lab' ? 'Lab' : 'Theory')}</small>
                                </button>
                            ))}
                        </div>
                    </div>
                )}

                {/* Sections */}
                <div className="d-flex justify-content-between align-items-center mb-3 border-top pt-4">
                    <h6 className="fw-bold text-primary mb-0"><i className="bi bi-people me-2"></i>Sections</h6>
                    <button
                        type="button"
                        className="btn btn-sm btn-outline-primary rounded-pill"
                        onClick={() => append({
                            section_name: '', student_strength: 0, home_room_id: '', mode: 'Offline',
                            batch_code: '', batch_name: '', batch_session: '', batch_start_date: '',
                            batch_end_date: '', batch_capacity: '', group_code: '', add_date: '',
                            course_name: '', branch_name: ''
                        })}
                    >
                        <i className="bi bi-plus-lg me-1"></i> Add Section
                    </button>
                </div>

                <div className="alert alert-info py-2 small mb-3 d-flex align-items-start gap-2 border-0 bg-primary bg-opacity-10 text-primary-emphasis">
                    <i className="bi bi-info-circle-fill mt-1"></i>
                    <div>
                        <strong>Section Naming Rule:</strong> If this class has only <strong>1 Section</strong>, name it <strong>A</strong> (it will be hidden in Timetable Views automatically). If there are multiple sections, name them <strong>B1, B2, B3</strong> etc.
                        {!isDeptAdmin && (
                            <div className="mt-1">
                                <strong>Batch Code & Batch Name (Super Admin Only):</strong> Set semester-specific Batch Codes (e.g. <code>BB2600556</code>) and Batch Names (e.g. <code>6 B tech CSE - 1</code>) below for each section.
                            </div>
                        )}
                    </div>
                </div>

                {fields.map((item, index) => (
                    <div key={item.id} className="bg-light p-2 rounded-3 mb-3 border border-light-subtle">
                        <div className="row g-2 align-items-end">
                            <div className="col-md-3">
                                <label className="form-label fw-semibold small mb-1">Section Name <span className="text-danger">*</span></label>
                                <input
                                    type="text"
                                    className={`form-control form-control-sm ${errors.sections?.[index]?.section_name ? 'is-invalid' : ''}`}
                                    placeholder="e.g., A, B, B1"
                                    {...register(`sections.${index}.section_name`, { required: 'Required' })}
                                />
                            </div>
                            <div className="col-md-2">
                                <label className="form-label fw-semibold small mb-1">Strength</label>
                                <input
                                    type="number"
                                    className="form-control form-control-sm"
                                    placeholder="e.g., 60"
                                    {...register(`sections.${index}.student_strength`)}
                                />
                            </div>
                            <div className="col-md-3">
                                <label className="form-label fw-semibold small mb-1">Mode</label>
                                <select
                                    className="form-select form-select-sm"
                                    {...register(`sections.${index}.mode`)}
                                >
                                    <option value="Offline">Offline</option>
                                    <option value="Online">Online</option>
                                </select>
                            </div>
                            <div className="col-md-3">
                                <label className="form-label fw-semibold small mb-1">Home Room</label>
                                <select
                                    className="form-select form-select-sm bg-light"
                                    disabled
                                    {...register(`sections.${index}.home_room_id`)}
                                >
                                    <option value="">Not Allocated</option>
                                    {rooms.map(room => (
                                        <option key={room.id} value={room.id}>{room.room_number} {room.building && `(${room.building})`}</option>
                                    ))}
                                </select>
                            </div>
                            <div className="col-md-1 text-end">
                                <button
                                    type="button"
                                    className="btn btn-sm btn-light text-danger rounded-circle border mb-1"
                                    onClick={() => remove(index)}
                                    disabled={fields.length === 1}
                                >
                                    <i className="bi bi-trash"></i>
                                </button>
                            </div>
                        </div>
                        {!isDeptAdmin && (
                            <div className="mt-2 pt-2 border-top">
                                <div className="row g-2">
                                    <div className="col-md-3">
                                        <label className="form-label fw-semibold small mb-1 text-primary">Session</label>
                                        <input
                                            type="text"
                                            className="form-control form-control-sm"
                                            placeholder="e.g., B26"
                                            {...register(`sections.${index}.batch_session`)}
                                        />
                                    </div>
                                    <div className="col-md-3">
                                        <label className="form-label fw-semibold small mb-1 text-primary">Batch Code</label>
                                        <input
                                            type="text"
                                            className="form-control form-control-sm font-monospace"
                                            placeholder="e.g., BB2600556"
                                            {...register(`sections.${index}.batch_code`)}
                                        />
                                    </div>
                                    <div className="col-md-3">
                                        <label className="form-label fw-semibold small mb-1 text-primary">Batch Capacity</label>
                                        <input
                                            type="number"
                                            className="form-control form-control-sm"
                                            placeholder="e.g., 80"
                                            {...register(`sections.${index}.batch_capacity`)}
                                        />
                                    </div>
                                    <div className="col-md-3">
                                        <label className="form-label fw-semibold small mb-1 text-primary">Group Code</label>
                                        <input
                                            type="text"
                                            className="form-control form-control-sm font-monospace"
                                            placeholder="e.g., OG12001"
                                            {...register(`sections.${index}.group_code`)}
                                        />
                                    </div>
                                </div>
                                <div className="row g-2 mt-1">
                                    <div className="col-md-4">
                                        <label className="form-label fw-semibold small mb-1 text-primary">Course Name</label>
                                        <input
                                            type="text"
                                            className="form-control form-control-sm"
                                            placeholder="e.g., B.Tech."
                                            {...register(`sections.${index}.course_name`)}
                                        />
                                    </div>
                                    <div className="col-md-4">
                                        <label className="form-label fw-semibold small mb-1 text-primary">Branch Name</label>
                                        <input
                                            type="text"
                                            className="form-control form-control-sm"
                                            placeholder="e.g., CSE(AI&DS)"
                                            {...register(`sections.${index}.branch_name`)}
                                        />
                                    </div>
                                    <div className="col-md-4">
                                        <label className="form-label fw-semibold small mb-1 text-primary">Batch Name</label>
                                        <input
                                            type="text"
                                            className="form-control form-control-sm"
                                            placeholder={`e.g., ${watchSemester || '6'}B.Tech.(CSE)${fields.length > 1 ? `-${index + 1}` : '-1'}`}
                                            {...register(`sections.${index}.batch_name`)}
                                        />
                                    </div>
                                </div>
                                <div className="row g-2 mt-1">
                                    <div className="col-md-4">
                                        <label className="form-label fw-semibold small mb-1 text-primary">Batch Start Date</label>
                                        <input
                                            type="date"
                                            className="form-control form-control-sm"
                                            {...register(`sections.${index}.batch_start_date`)}
                                        />
                                    </div>
                                    <div className="col-md-4">
                                        <label className="form-label fw-semibold small mb-1 text-primary">Batch End Date</label>
                                        <input
                                            type="date"
                                            className="form-control form-control-sm"
                                            {...register(`sections.${index}.batch_end_date`)}
                                        />
                                    </div>
                                    <div className="col-md-4">
                                        <label className="form-label fw-semibold small mb-1 text-primary">Add Date</label>
                                        <input
                                            type="date"
                                            className="form-control form-control-sm"
                                            {...register(`sections.${index}.add_date`)}
                                        />
                                    </div>
                                </div>
                            </div>
                        )}
                    </div>
                ))}
            </FormModal>

            {/* Bulk Upload Modal */}
            <FormModal
                show={showBulkUpload}
                title="Bulk Upload Classes"
                onClose={() => setShowBulkUpload(false)}
                onSubmit={handleBulkUpload}
                isSubmitting={isUploading}
                submitText="Upload"
            >
                <div className="mb-4 text-center">
                    <i className="bi bi-file-earmark-spreadsheet text-success mb-2" style={{ fontSize: '3rem' }}></i>
                    <h5 className="fw-bold text-dark mt-2">Download Template</h5>
                    <p className="text-muted small mb-3">Please use the standard Excel/CSV template for bulk uploading classes.</p>
                    <a href="/templates/class_upload_template.csv" download className="btn btn-sm btn-outline-success rounded-pill px-4">
                        <i className="bi bi-download me-2"></i> Download Template
                    </a>
                </div>

                <div className="alert alert-success py-2 small mb-3 d-flex align-items-start gap-2 border-0 bg-success bg-opacity-10 text-success-emphasis">
                    <i className="bi bi-calendar2-week mt-1"></i>
                    <div>
                        <strong>Note (Semester / Yearly Programs):</strong> In the <strong>Semester</strong> column, enter <code>1, 3, 5...</code> for Semester courses or <strong><code>Year 1</code>, <code>Year 2</code></strong> (e.g. <code>Y1</code>, <code>1st Year</code>) for Yearly courses. If left blank, the class will still be imported so you can set Year/Semester manually later via <strong>Edit</strong>.
                    </div>
                </div>

                <div className="alert alert-info py-2 small mb-3 d-flex align-items-start gap-2 border-0 bg-primary bg-opacity-10 text-primary-emphasis">
                    <i className="bi bi-info-circle-fill mt-1"></i>
                    <div>
                        <strong>Section Naming Rule:</strong> In your Excel/CSV, if a class has only <strong>1 Section</strong>, please name it <strong>A</strong> (it will be hidden in Timetable Views). If multiple sections exist, use <strong>B1, B2, B3</strong> etc.
                    </div>
                </div>

                <div className="alert alert-warning py-2 small mb-4 d-flex align-items-start gap-2 border-0 bg-warning bg-opacity-10 text-warning-emphasis">
                    <i className="bi bi-building-add mt-1"></i>
                    <div>
                        <strong>Building (Optional):</strong> You can optionally provide a Building name in the <strong>Building</strong> column to override the class's default building. Leave empty to inherit from the Department.
                    </div>
                </div>

                <div className="mb-4">
                    <label className="form-label fw-bold text-dark">Upload Mode <span className="text-danger">*</span></label>
                    <div className="d-flex flex-column gap-2 bg-light p-3 rounded border">
                        <div className="form-check">
                            <input className="form-check-input" type="radio" name="uploadMode" id="modeMixed" value="mixed" checked={uploadMode === 'mixed'} onChange={(e) => setUploadMode(e.target.value)} />
                            <label className="form-check-label" htmlFor="modeMixed">
                                <strong>Mixed (Default)</strong> — Update existing classes, Insert new ones
                            </label>
                        </div>
                        <div className="form-check">
                            <input className="form-check-input" type="radio" name="uploadMode" id="modeInsert" value="insert" checked={uploadMode === 'insert'} onChange={(e) => setUploadMode(e.target.value)} />
                            <label className="form-check-label" htmlFor="modeInsert">
                                <strong>Insert Only</strong> — Only add new classes (Throws error if class already exists)
                            </label>
                        </div>
                        <div className="form-check">
                            <input className="form-check-input" type="radio" name="uploadMode" id="modeUpdate" value="update" checked={uploadMode === 'update'} onChange={(e) => setUploadMode(e.target.value)} />
                            <label className="form-check-label" htmlFor="modeUpdate">
                                <strong>Update Only</strong> — Only update existing class strengths (Throws error if class is new)
                            </label>
                        </div>
                    </div>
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
                        Updated: <span className="fw-bold">{bulkSummary.updated}</span>,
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

            {/* Super Admin Bulk Batch Codes & Names Modal */}
            {!isDeptAdmin && (
                <FormModal
                    show={showBatchBulkModal}
                    title="Bulk Upload Batch Codes & Names (ERP)"
                    onClose={() => setShowBatchBulkModal(false)}
                    onSubmit={handleBatchBulkUpload}
                    isSubmitting={isBatchUploading}
                    submitLabel="Upload Batch Data"
                    size="xl"
                >
                    <div className="row g-3 mb-3">
                        <div className="col-md-6">
                            <label className="form-label fw-semibold small">Target Academic Session <span className="text-danger">*</span></label>
                            <select
                                className="form-select bg-light"
                                value={batchSessionId}
                                onChange={(e) => setBatchSessionId(e.target.value)}
                                required
                            >
                                <option value="">Select Session...</option>
                                {sessions.map(s => (
                                    <option key={s.id} value={s.id}>{s.name} {s.is_active ? '(Active)' : ''}</option>
                                ))}
                            </select>
                        </div>
                        <div className="col-md-6">
                            <label className="form-label fw-semibold small">Department Scope (For Export Template)</label>
                            <select
                                className="form-select bg-light"
                                value={batchDeptId}
                                onChange={(e) => setBatchDeptId(e.target.value)}
                            >
                                <option value="">All Departments (Grouped Dept-wise)</option>
                                {departments.map(d => (
                                    <option key={d.id} value={d.id}>{d.short_code} — {d.name}</option>
                                ))}
                            </select>
                        </div>
                    </div>

                    <div className="bg-light border rounded-3 p-3 mb-3 text-center">
                        <h6 className="fw-bold text-dark mb-1">Download Excel Template</h6>
                        <p className="text-muted small mb-3">
                            Download your <strong>already added classes &amp; semesters</strong> sorted department-wise (recommended so you don&apos;t have to re-type classes), or download a <strong>Sample Template</strong> with example rows.
                        </p>
                        <div className="d-flex flex-wrap justify-content-center gap-2">
                            <button
                                type="button"
                                onClick={handleDownloadSessionClassesBatchTemplate}
                                disabled={isBatchDownloading || !batchSessionId}
                                className="btn btn-sm btn-primary rounded-pill px-4 shadow-sm"
                            >
                                <i className={`bi ${isBatchDownloading ? 'bi-hourglass-split' : 'bi-file-earmark-arrow-down'} me-2`}></i>
                                {isBatchDownloading ? 'Preparing...' : 'Download Added Classes Template (.xlsx)'}
                            </button>
                            <button
                                type="button"
                                onClick={handleDownloadSampleBatchTemplate}
                                className="btn btn-sm btn-outline-primary rounded-pill px-4"
                            >
                                <i className="bi bi-download me-2"></i>Download Sample Template (.xlsx)
                            </button>
                        </div>
                    </div>

                    <div className="mb-3">
                        <div className="small fw-bold text-dark mb-2">
                            <i className="bi bi-table me-1 text-primary"></i>ERP Batch Format Preview:
                        </div>
                        <div className="table-responsive border rounded-3">
                            <table className="table table-sm table-bordered mb-0 align-middle text-nowrap" style={{ fontSize: '0.76rem' }}>
                                <thead className="table-light">
                                    <tr>
                                        <th>Dept Shortname</th>
                                        <th>Session</th>
                                        <th>Batch Start Date</th>
                                        <th>Batch End Date</th>
                                        <th>Batch Code</th>
                                        <th>Batch Capacity</th>
                                        <th>Group Code</th>
                                        <th>Add Date</th>
                                        <th>Course Name</th>
                                        <th>Branch Name</th>
                                        <th>Semester</th>
                                        <th>Batch Name</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    <tr>
                                        <td>CSE</td>
                                        <td>B26</td>
                                        <td>14-Dec-2026</td>
                                        <td>31-May-2027</td>
                                        <td className="font-monospace">BB2600556</td>
                                        <td>80</td>
                                        <td className="font-monospace">OG12001</td>
                                        <td>14-Dec-2026</td>
                                        <td>B.Tech.</td>
                                        <td>CSE</td>
                                        <td>6</td>
                                        <td>6B.Tech.(CSE)-1</td>
                                    </tr>
                                    <tr>
                                        <td>CSE</td>
                                        <td>B26</td>
                                        <td>14-Dec-2026</td>
                                        <td>31-May-2027</td>
                                        <td className="font-monospace">BB2600557</td>
                                        <td>80</td>
                                        <td className="font-monospace">OG12001</td>
                                        <td>14-Dec-2026</td>
                                        <td>B.Tech.</td>
                                        <td>CSE</td>
                                        <td>6</td>
                                        <td>6B.Tech.(CSE)-2</td>
                                    </tr>
                                    <tr>
                                        <td>CSE</td>
                                        <td>B26</td>
                                        <td>14-Dec-2026</td>
                                        <td>31-May-2027</td>
                                        <td className="font-monospace">BB2600563</td>
                                        <td>80</td>
                                        <td className="font-monospace">OG12001</td>
                                        <td>14-Dec-2026</td>
                                        <td>B.Tech.</td>
                                        <td>CSE(AI&amp;DS)</td>
                                        <td>4</td>
                                        <td>4B.Tech.(CSE(AI&amp;DS))-1</td>
                                    </tr>
                                    <tr>
                                        <td>CSE</td>
                                        <td>B26</td>
                                        <td>14-Dec-2026</td>
                                        <td>31-May-2027</td>
                                        <td className="font-monospace">BB2600565</td>
                                        <td>50</td>
                                        <td className="font-monospace">OG12001</td>
                                        <td>14-Dec-2026</td>
                                        <td>B.Tech.</td>
                                        <td>CSE(CCS)</td>
                                        <td>4</td>
                                        <td>4B.Tech.(CSE(CCS))-1</td>
                                    </tr>
                                </tbody>
                            </table>
                        </div>
                        <div className="form-text small text-muted mt-2">
                            <i className="bi bi-info-circle me-1"></i>
                            You can upload either the exported <strong>Added Classes Template</strong> (with <code>Department Shortname</code>, <code>Class Name</code>, <code>Section</code>, and optional <code>Class (Active/Inactive)</code>) OR a direct <strong>ERP Sheet</strong> starting with <code>Session</code> ... <code>Batch Name</code>. Blank rows without ERP batch fields are skipped safely.
                        </div>
                    </div>

                    <div className="mb-4">
                        <label className="form-label fw-bold text-dark">Upload Filled Excel / CSV File <span className="text-danger">*</span></label>
                        <input
                            type="file"
                            className="form-control bg-light"
                            accept=".csv, .xlsx, .xls"
                            onChange={(e) => setBatchBulkFile(e.target.files[0])}
                            required
                        />
                    </div>

                    {batchBulkSummary && (
                        <div className="alert alert-info py-2 small mb-3 border-0 shadow-sm">
                            <i className="bi bi-info-circle-fill me-2"></i>
                            Upload complete. Total rows: <span className="fw-bold">{batchBulkSummary.total}</span>,
                            Updated sections: <span className="fw-bold text-success">{batchBulkSummary.updated}</span>,
                            Skipped: <span className="fw-bold">{batchBulkSummary.skipped}</span>,
                            Errors: <span className="fw-bold text-danger">{batchBulkSummary.errors}</span>
                        </div>
                    )}

                    {batchBulkErrors && (
                        <div className="alert alert-danger p-0 overflow-hidden shadow-sm border-0 mt-3 rounded-3">
                            <div className="bg-danger bg-opacity-10 px-3 py-2 border-bottom border-danger border-opacity-25 fw-bold text-danger small">
                                <i className="bi bi-exclamation-octagon-fill me-2"></i> Issues found:
                            </div>
                            <ul className="list-group list-group-flush small" style={{ maxHeight: '200px', overflowY: 'auto' }}>
                                {batchBulkErrors.map((err, i) => (
                                    <li key={i} className="list-group-item bg-transparent text-danger py-1 px-3 border-0">{err}</li>
                                ))}
                            </ul>
                        </div>
                    )}
                </FormModal>
            )}

            {/* Super Admin ERP Batch Details View Modal */}
            {!isDeptAdmin && (
                <FormModal
                    show={Boolean(viewErpRow)}
                    title="ERP Batch Details"
                    onClose={() => setViewErpRow(null)}
                    hideFooter={true}
                    size="lg"
                >
                    {viewErpRow && (
                        <div>
                            <div className="d-flex flex-wrap justify-content-between align-items-center bg-light p-3 rounded-3 border mb-3 gap-2">
                                <div>
                                    <div className="fw-bold fs-6 text-dark">{viewErpRow.program_name}</div>
                                    <div className="small text-muted">
                                        {viewErpRow.department_short_code} ·{' '}
                                        {viewErpRow.semester ? (viewErpRow.term_type === 'yearly' ? `Year ${viewErpRow.semester}` : `Semester ${viewErpRow.semester}`) : 'Year/Sem Not Set'} ·{' '}
                                        Section <strong>{viewErpRow.section_name}</strong> · {viewErpRow.session_name}
                                    </div>
                                </div>
                                {Number(viewErpRow.class_is_active) === 0
                                    ? <span className="badge bg-danger bg-opacity-10 text-danger border border-danger border-opacity-25 px-3 py-2">Inactive</span>
                                    : <span className="badge bg-success bg-opacity-10 text-success border border-success border-opacity-25 px-3 py-2">Active</span>}
                            </div>

                            <div className="row g-3 small">
                                <div className="col-md-4">
                                    <div className="text-muted mb-1">ERP Session</div>
                                    <div className="fw-semibold text-dark">{viewErpRow.batch_session || '—'}</div>
                                </div>
                                <div className="col-md-4">
                                    <div className="text-muted mb-1">Batch Code</div>
                                    <div className="fw-semibold font-monospace text-primary">{viewErpRow.batch_code || '—'}</div>
                                </div>
                                <div className="col-md-4">
                                    <div className="text-muted mb-1">Batch Name</div>
                                    <div className="fw-semibold text-dark">{viewErpRow.batch_name || '—'}</div>
                                </div>

                                <div className="col-md-4">
                                    <div className="text-muted mb-1">Batch Capacity</div>
                                    <div className="fw-semibold text-dark">{viewErpRow.batch_capacity ?? '—'}</div>
                                </div>
                                <div className="col-md-4">
                                    <div className="text-muted mb-1">Group Code</div>
                                    <div className="fw-semibold font-monospace text-dark">{viewErpRow.group_code || '—'}</div>
                                </div>
                                <div className="col-md-4">
                                    <div className="text-muted mb-1">Student Strength / Mode</div>
                                    <div className="fw-semibold text-dark">{viewErpRow.student_strength ?? 0} · {viewErpRow.mode || 'Offline'}</div>
                                </div>

                                <div className="col-md-6">
                                    <div className="text-muted mb-1">Course Name</div>
                                    <div className="fw-semibold text-dark">{viewErpRow.course_name || '—'}</div>
                                </div>
                                <div className="col-md-6">
                                    <div className="text-muted mb-1">Branch Name</div>
                                    <div className="fw-semibold text-dark">{viewErpRow.branch_name || '—'}</div>
                                </div>

                                <div className="col-md-4">
                                    <div className="text-muted mb-1">Batch Start Date</div>
                                    <div className="fw-semibold text-dark">{viewErpRow.batch_start_date ? formatDisplayDate(viewErpRow.batch_start_date) : '—'}</div>
                                </div>
                                <div className="col-md-4">
                                    <div className="text-muted mb-1">Batch End Date</div>
                                    <div className="fw-semibold text-dark">{viewErpRow.batch_end_date ? formatDisplayDate(viewErpRow.batch_end_date) : '—'}</div>
                                </div>
                                <div className="col-md-4">
                                    <div className="text-muted mb-1">Add Date</div>
                                    <div className="fw-semibold text-dark">{viewErpRow.add_date ? formatDisplayDate(viewErpRow.add_date) : '—'}</div>
                                </div>
                            </div>

                            <div className="d-flex justify-content-end gap-2 mt-4 pt-3 border-top">
                                <button
                                    type="button"
                                    className="btn btn-sm btn-outline-secondary rounded-pill px-3"
                                    onClick={() => setViewErpRow(null)}
                                >
                                    Close
                                </button>
                                <button
                                    type="button"
                                    className="btn btn-sm btn-primary rounded-pill px-3"
                                    onClick={() => {
                                        const cid = viewErpRow.class_id;
                                        setViewErpRow(null);
                                        openEditModal({ id: cid });
                                    }}
                                >
                                    <i className="bi bi-pencil me-1"></i>Edit Batch Details
                                </button>
                            </div>
                        </div>
                    )}
                </FormModal>
            )}

            <MergeSectionsModal
                show={showMergeGroups}
                onClose={() => {
                    setShowMergeGroups(false);
                    fetchClasses(); // Refresh classes to see updated merge_group_ids if needed
                }}
                initialDepartmentId={deptFilter}
            />
        </div>
    );
};

export default Classes;
