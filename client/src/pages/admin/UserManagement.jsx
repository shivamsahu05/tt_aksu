import React, { useState, useEffect } from 'react';
import api from '../../utils/api';
import PageHeader from '../../components/common/PageHeader';
import DataTable from '../../components/common/DataTable';
import ActionButtons from '../../components/common/ActionButtons';
import FormModal from '../../components/common/FormModal';
import { toast } from 'react-toastify';
import Swal from 'sweetalert2';
import { useAuth } from '../../context/AuthContext';
import { exportToExcel } from '../../utils/exportToExcel';
import { getMissingContactFields, parsePermissionsList } from '../../utils/userValidation';

const MODULE_PERMISSIONS = [
    { id: 'manage_timetable', label: 'Timetable Manager (Generate & Edit)' },
    { id: 'manage_reports', label: 'Timetable Reports & Analysis' },
    { id: 'manage_daily_timetable', label: 'Daily Class Timetable (Daily Report)' },
    { id: 'manage_allocations', label: 'Teacher–Subject Allocations' },
    { id: 'manage_room_allocator', label: 'Smart Room & Lab Allocator' },
    { id: 'manage_internal_tests', label: 'Internal Tests & Exams' },
    { id: 'manage_leaves', label: 'Leaves Management' },
    { id: 'manage_subjects', label: 'Subjects Management' },
    { id: 'manage_classes', label: 'Classes & Sections' },
    { id: 'manage_rooms', label: 'Rooms & Labs' },
    { id: 'manage_settings', label: 'Maintenance & AI Optimization Settings' }
];

const UserManagement = () => {
    const { user: currentUser } = useAuth();
    const isLeadHod =
        currentUser?.role === 'DEPARTMENT_ADMIN' && Number(currentUser?.can_regenerate_timetable) === 1;
    const canManageModulePermissions =
        currentUser?.role === 'SUPER_ADMIN' || isLeadHod;
    const [users, setUsers] = useState([]);
    const [page, setPage] = useState(1);
    const [searchTerm, setSearchTerm] = useState('');
    const [deptFilter, setDeptFilter] = useState('');
    const [roles] = useState([
        { id: 'SUPER_ADMIN', name: 'Super Admin' },
        { id: 'DEPARTMENT_ADMIN', name: 'Department Admin' },
        { id: 'FACULTY', name: 'Faculty' }
    ]);
    const [departments, setDepartments] = useState([]);
    const [loading, setLoading] = useState(true);
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [isPwdModalOpen, setIsPwdModalOpen] = useState(false);
    const [editingUser, setEditingUser] = useState(null);
    const [showPwd, setShowPwd] = useState(false);
    const [showResetPwd, setShowResetPwd] = useState(false);
    const [verifiedTeacher, setVerifiedTeacher] = useState(null);
    const [isVerifying, setIsVerifying] = useState(false);
    const [isUploading, setIsUploading] = useState(false);
    const fileInputRef = React.useRef(null);
    const [isPermModalOpen, setIsPermModalOpen] = useState(false);
    const [selectedUserPerms, setSelectedUserPerms] = useState([]);
    const [selectedPermDeptId, setSelectedPermDeptId] = useState('');
    const [canRegenTimetable, setCanRegenTimetable] = useState(false);
    const [permSessions, setPermSessions] = useState([]);
    const [permSessionId, setPermSessionId] = useState('');
    const [permUserQuota, setPermUserQuota] = useState(null);
    const [loadingPermQuota, setLoadingPermQuota] = useState(false);
    const [grantBusy, setGrantBusy] = useState(false);
    const [isAnalyseModalOpen, setIsAnalyseModalOpen] = useState(false);
    const [uploadMode, setUploadMode] = useState('mixed');

    const [formData, setFormData] = useState({
        username: '',
        email: '',
        password: '',
        role: '',
        is_active: 1,
        department_id: '',
        mobile: '',
        employee_code: '',
        teacher_id: ''
    });

    const [pwdData, setPwdData] = useState({ new_password: '', employee_code: '' });

    const fetchData = async () => {
        try {
            setLoading(true);
            const [userRes, deptRes, sessRes] = await Promise.all([
                api.get('/users'),
                api.get('/departments?limit=100'),
                api.get('/sessions?limit=50').catch(() => ({ data: { data: [] } }))
            ]);
            setUsers(userRes.data.data);
            if (deptRes.data.success) {
                setDepartments(deptRes.data.data);
            }
            const sessList = sessRes.data?.data || [];
            setPermSessions(sessList);
            if (sessList.length > 0 && !permSessionId) {
                const active = sessList.find(s => Number(s.is_active) === 1) || sessList[0];
                setPermSessionId(String(active.id));
            }
        } catch (error) {
            toast.error('Failed to load users');
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        fetchData();
    }, []);

    const handleAdd = () => {
        setEditingUser(null);
        setShowPwd(false);
        setFormData({
            username: '', email: '', password: '',
            role: currentUser.role === 'DEPARTMENT_ADMIN' ? 'FACULTY' : '',
            is_active: 1,
            department_id: currentUser.role === 'DEPARTMENT_ADMIN' ? currentUser.department_id : '',
            mobile: '', employee_code: '', teacher_id: ''
        });
        setVerifiedTeacher(null);
        setIsModalOpen(true);
    };

    const handleEdit = (user) => {
        setEditingUser(user);
        setFormData({
            username: user.username,
            email: user.email,
            password: '',
            role: user.role || '',
            is_active: user.is_active,
            department_id: user.department_id || '',
            mobile: user.mobile || '',
            employee_code: '',
            teacher_id: user.teacher_id || ''
        });
        if (user.teacher_id && user.teacher_name) {
            setVerifiedTeacher({ id: user.teacher_id, full_name: user.teacher_name, department_name: user.department_name });
        } else {
            setVerifiedTeacher(null);
        }
        setIsModalOpen(true);
    };

    const handlePwdChange = (user) => {
        setEditingUser(user);
        setPwdData({ new_password: '', employee_code: '' });
        setShowResetPwd(false);
        setIsPwdModalOpen(true);
    };

    const fetchUserGenQuota = async (targetUser, deptIdVal, sessionIdVal) => {
        if (!canManageModulePermissions || !targetUser || !deptIdVal || !sessionIdVal) {
            setPermUserQuota(null);
            return;
        }
        try {
            setLoadingPermQuota(true);
            const res = await api.get('/timetable/generation-permissions', {
                params: { session_id: sessionIdVal, department_id: deptIdVal }
            });
            const list = res.data?.data || [];
            const match = list.find(item => Number(item.id) === Number(targetUser.id)) || null;
            setPermUserQuota(match);
        } catch {
            setPermUserQuota(null);
        } finally {
            setLoadingPermQuota(false);
        }
    };

    const showMissingContactAlert = async (targetUser, missingFields) => {
        const listHtml = missingFields.map(f => `<li><strong>${f}</strong></li>`).join('');
        const res = await Swal.fire({
            icon: 'warning',
            title: 'Missing Contact Information!',
            html: `
                <div class="text-start small">
                    <p class="mb-2">Cannot grant delegated permissions to <strong>${targetUser.username}</strong> because required contact details for Email OTP login verification are missing:</p>
                    <ul class="text-danger mb-2 ps-3">${listHtml}</ul>
                    <p class="mb-0 text-muted">Please add their missing Email ID and Mobile Number first, then grant permissions.</p>
                </div>
            `,
            showCancelButton: true,
            confirmButtonColor: '#4f46e5',
            cancelButtonColor: '#6c757d',
            confirmButtonText: 'Add Missing Info (Edit User)',
            cancelButtonText: 'Close'
        });
        if (res.isConfirmed) {
            setIsPermModalOpen(false);
            handleEdit(targetUser);
        }
    };

    const handleGrantQuotaDelta = async (delta) => {
        if (!editingUser) return;
        if (editingUser.role === 'FACULTY' && delta > 0) {
            const missingFields = getMissingContactFields(editingUser);
            if (missingFields.length > 0) {
                await showMissingContactAlert(editingUser, missingFields);
                return;
            }
        }
        const effectiveDeptId = currentUser.role === 'DEPARTMENT_ADMIN'
            ? currentUser.department_id
            : (selectedPermDeptId || editingUser.department_id);
        if (!effectiveDeptId || !permSessionId) {
            toast.warning('Please select both Target Department and Academic Session.');
            return;
        }
        try {
            setGrantBusy(true);
            const res = await api.post('/timetable/grant-regenerate', {
                user_id: editingUser.id,
                department_id: parseInt(effectiveDeptId, 10),
                session_id: parseInt(permSessionId, 10),
                delta
            });
            toast.success(res.data?.message || (delta > 0 ? 'Re-generation permission granted!' : 'Re-generation grant revoked.'));
            await fetchUserGenQuota(editingUser, effectiveDeptId, permSessionId);
        } catch (err) {
            toast.error(err.response?.data?.message || 'Failed to update re-generation grant');
        } finally {
            setGrantBusy(false);
        }
    };

    const handleManagePermissions = (row) => {
        let perms = row.permissions || [];
        if (typeof perms === 'string') {
            try { perms = JSON.parse(perms); } catch (e) { perms = []; }
        }
        if (row.role === 'FACULTY' && perms.length === 0) {
            const missingFields = getMissingContactFields(row);
            if (missingFields.length > 0) {
                showMissingContactAlert(row, missingFields);
                return;
            }
        }
        setEditingUser(row);
        setSelectedUserPerms(perms);
        const effDeptId = row.department_id
            ? String(row.department_id)
            : (currentUser?.role === 'DEPARTMENT_ADMIN' && currentUser?.department_id ? String(currentUser.department_id) : '');
        setSelectedPermDeptId(effDeptId);
        setCanRegenTimetable(row.role === 'DEPARTMENT_ADMIN' && Number(row.can_regenerate_timetable) === 1);
        const defaultSessId = permSessionId || String((permSessions.find(s => Number(s.is_active) === 1) || permSessions[0])?.id || '');
        if (!permSessionId && defaultSessId) setPermSessionId(defaultSessId);
        setPermUserQuota(null);
        setIsPermModalOpen(true);
        if (row.role !== 'SUPER_ADMIN' && effDeptId && defaultSessId) {
            fetchUserGenQuota(row, effDeptId, defaultSessId);
        }
    };

    const handlePermSubmit = async (e) => {
        e.preventDefault();
        if (isLeadHod && editingUser?.role === 'DEPARTMENT_ADMIN') {
            setIsPermModalOpen(false);
            return;
        }
        const effectiveDeptId = currentUser.role === 'DEPARTMENT_ADMIN'
            ? currentUser.department_id
            : (selectedPermDeptId ? parseInt(selectedPermDeptId, 10) : (editingUser.department_id || null));

        if (editingUser.role === 'FACULTY' && selectedUserPerms.length > 0) {
            const missingFields = getMissingContactFields(editingUser);
            if (missingFields.length > 0) {
                await showMissingContactAlert(editingUser, missingFields);
                return;
            }
        }

        if (editingUser.role === 'FACULTY' && selectedUserPerms.length > 0 && !effectiveDeptId) {
            toast.warning('Please select a target department for these delegated permissions.');
            return;
        }

        const deptObj = departments.find(d => String(d.id) === String(effectiveDeptId));
        const deptDisplay = deptObj ? `${deptObj.name}${deptObj.short_code ? ` (${deptObj.short_code})` : ''}` : 'None';
        const permLabelsHtml = editingUser.role === 'DEPARTMENT_ADMIN'
            ? `<li>${canRegenTimetable ? '<strong>Lead Timetable HOD (Unlimited Re-generation &amp; Grant Access)</strong>' : 'Standard HOD (1-Time Timetable Generation + Manual Edits)'}</li>`
            : (selectedUserPerms.length > 0
                ? selectedUserPerms.map(pid => `<li>${MODULE_PERMISSIONS.find(m => m.id === pid)?.label || pid}</li>`).join('')
                : '<li class="text-muted">No special permissions (Standard access only)</li>');

        const confirmResult = await Swal.fire({
            title: 'Confirm Permission Changes?',
            html: `
                <div class="text-start small">
                    <p class="mb-2">Please review and confirm delegated access for <strong>${editingUser.username}</strong>:</p>
                    <div class="mb-2"><strong>Department Scope:</strong> <span class="text-primary">${deptDisplay}</span></div>
                    <div><strong>Permissions:</strong></div>
                    <ul class="mt-1 mb-0 ps-3">${permLabelsHtml}</ul>
                </div>
            `,
            icon: 'question',
            showCancelButton: true,
            confirmButtonColor: '#4f46e5',
            cancelButtonColor: '#6c757d',
            confirmButtonText: 'Yes, Confirm & Save',
            cancelButtonText: 'Cancel'
        });

        if (!confirmResult.isConfirmed) return;

        try {
            await api.put(`/users/${editingUser.id}`, {
                email: editingUser.email,
                role: editingUser.role,
                is_active: editingUser.is_active,
                department_id: editingUser.role === 'SUPER_ADMIN' ? null : effectiveDeptId,
                mobile: editingUser.mobile || null,
                teacher_id: editingUser.teacher_id || null,
                permissions: selectedUserPerms,
                ...(currentUser.role === 'SUPER_ADMIN' && editingUser.role === 'DEPARTMENT_ADMIN'
                    ? { can_regenerate_timetable: canRegenTimetable ? 1 : 0 }
                    : {})
            });
            toast.success("Permissions updated");
            setIsPermModalOpen(false);
            fetchData();
        } catch (error) {
            toast.error(error.response?.data?.message || 'Failed to update permissions');
        }
    };

    const handleDelete = async (id) => {
        if (!window.confirm("Are you sure you want to delete this user?")) return;
        try {
            await api.delete(`/users/${id}`);
            toast.success("User deleted");
            fetchData();
        } catch (error) {
            toast.error(error.response?.data?.message || 'Delete failed');
        }
    };

    const handleToggleBlock = async (user) => {
        const isBlocked = !user.is_active;
        const title = isBlocked ? 'Unblock User Account?' : 'Block User Account?';
        const text = isBlocked
            ? `Are you sure you want to unblock "${user.username}"? This will reset their failed login attempts to 0 and restore login access.`
            : `Are you sure you want to block "${user.username}"? They will not be able to log in.`;
        const confirmButtonText = isBlocked ? 'Yes, Unblock!' : 'Yes, Block!';
        const confirmButtonColor = isBlocked ? '#10b981' : '#ef4444';

        const res = await Swal.fire({
            title,
            text,
            icon: 'warning',
            showCancelButton: true,
            confirmButtonColor,
            cancelButtonColor: '#6c757d',
            confirmButtonText,
            cancelButtonText: 'Cancel'
        });

        if (!res.isConfirmed) return;

        try {
            await api.put(`/users/${user.id}`, {
                email: user.email,
                role: user.role,
                is_active: isBlocked ? 1 : 0,
                department_id: user.department_id || null,
                mobile: user.mobile || null,
                teacher_id: user.teacher_id || null
            });
            toast.success(`User '${user.username}' has been ${isBlocked ? 'unblocked' : 'blocked'}!`);
            fetchData();
        } catch (error) {
            toast.error(error.response?.data?.message || 'Action failed');
        }
    };

    const handleSubmit = async (e) => {
        e.preventDefault();
        if (!formData.role) {
            toast.error("Please select a Role first!");
            return;
        }
        if (formData.role === 'FACULTY' && !formData.teacher_id) {
            toast.error("Please enter Employee ID and click Verify to verify the faculty first!");
            return;
        }
        if (!formData.username || !formData.email || (!editingUser && !formData.password)) {
            toast.error("Username, Email, and Password are all required!");
            return;
        }
        const duplicateUser = users.find(u => u.username.toLowerCase() === (formData.username || '').trim().toLowerCase() && (!editingUser || u.id !== editingUser.id));
        if (duplicateUser) {
            toast.error(`Username '${duplicateUser.username}' is already taken! Please choose a unique username.`);
            return;
        }
        try {
            if (editingUser) {
                const confirmEdit = await Swal.fire({
                    title: 'Confirm Save Changes?',
                    text: `Save updated profile details for "${formData.username}"?`,
                    icon: 'question',
                    showCancelButton: true,
                    confirmButtonColor: '#4f46e5',
                    cancelButtonColor: '#6c757d',
                    confirmButtonText: 'Yes, Save Changes',
                    cancelButtonText: 'Cancel'
                });
                if (!confirmEdit.isConfirmed) return;

                await api.put(`/users/${editingUser.id}`, {
                    email: formData.email,
                    role: formData.role,
                    is_active: formData.is_active,
                    department_id: formData.department_id || null,
                    mobile: formData.mobile || null,
                    teacher_id: formData.teacher_id || null
                });
                toast.success("User updated");
            } else {
                await api.post('/users', {
                    ...formData,
                    department_id: formData.department_id || null,
                    mobile: formData.mobile || null,
                    teacher_id: formData.teacher_id || null
                });
                toast.success("User created");
            }
            setIsModalOpen(false);
            fetchData();
        } catch (error) {
            toast.error(error.response?.data?.message || 'Save failed');
        }
    };

    const handleVerifyTeacher = async () => {
        if (!formData.employee_code) {
            toast.warning('Please enter an Employee ID');
            return;
        }
        setIsVerifying(true);
        try {
            const res = await api.get(`/teachers/verify/${formData.employee_code}`);
            if (res.data.success) {
                const teacher = res.data.data;
                const firstName = (teacher.full_name.split(' ')[0] || 'faculty').replace(/[^a-zA-Z]/g, '');
                const empDigits = (teacher.employee_code.replace(/[^0-9a-zA-Z]/g, '') || '001').slice(-3);
                const autoUsername = (firstName.toLowerCase() + empDigits).toLowerCase();
                const autoPassword = firstName.charAt(0).toUpperCase() + firstName.slice(1).toLowerCase() + '@' + empDigits + '#';

                setVerifiedTeacher(teacher);
                setFormData(prev => ({
                    ...prev,
                    teacher_id: teacher.id,
                    department_id: teacher.department_id || prev.department_id,
                    username: autoUsername,
                    password: autoPassword,
                    email: teacher.email || prev.email || '',
                    mobile: teacher.mobile || prev.mobile || ''
                }));
                toast.success(`Verified: ${teacher.full_name}. Credentials generated!`);
            }
        } catch (error) {
            setVerifiedTeacher(null);
            setFormData(prev => ({ ...prev, teacher_id: '' }));
            toast.error(error.response?.data?.message || 'Teacher not found');
        } finally {
            setIsVerifying(false);
        }
    };

    const handleFileUpload = async (e) => {
        const file = e.target.files[0];
        if (!file) return;

        const uploadData = new FormData();
        uploadData.append('file', file);
        uploadData.append('uploadMode', uploadMode);

        try {
            setIsUploading(true);
            const res = await api.post('/users/upload', uploadData, {
                headers: { 'Content-Type': 'multipart/form-data' }
            });
            if (res.data.success) {
                if (res.data.errors && res.data.errors.length > 0) {
                    Swal.fire({
                        icon: 'warning',
                        title: 'Upload Partially Successful',
                        text: res.data.message,
                        html: `<p class="fw-bold mb-2">${res.data.message}</p><div class="text-start" style="max-height: 250px; overflow-y: auto;"><small class="text-danger">${res.data.errors.join('<br>')}</small></div>`,
                        confirmButtonColor: '#3085d6',
                    });
                } else {
                    Swal.fire({
                        icon: 'success',
                        title: 'Upload Successful',
                        text: res.data.message,
                        timer: 3500,
                        showConfirmButton: true
                    });
                }
                fetchData();
            }
        } catch (error) {
            toast.error(error.response?.data?.message || 'Upload failed');
        } finally {
            setIsUploading(false);
            if (fileInputRef.current) fileInputRef.current.value = '';
        }
    };

    const handleDownloadTemplate = () => {
        let templateContent = "username,email,password,role,mobile,department_code,employee_code\nshivam001,shivam.sample@college.edu,Shivam@001#,FACULTY,9876543210,CSAE,EMP001\nadmin.cs,admin.cs.sample@college.edu,Admin@123#,DEPARTMENT_ADMIN,9876543211,CSAE,";
        if (currentUser.role === 'DEPARTMENT_ADMIN') {
            templateContent = "username,email,password,mobile,employee_code\nshivam001,shivam.sample@college.edu,Shivam@001#,9876543210,EMP001\nrajesh002,rajesh.sample@college.edu,Rajesh@002#,9876543211,EMP002";
        }

        const blob = new Blob([templateContent], { type: 'text/csv' });
        const url = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'users_upload_template.csv';
        a.click();
        window.URL.revokeObjectURL(url);
    };

    const handlePwdSubmit = async (e) => {
        e.preventDefault();
        try {
            await api.put(`/users/${editingUser.id}/password`, pwdData);
            toast.success("Password reset successfully");
            setIsPwdModalOpen(false);
        } catch (error) {
            toast.error(error.response?.data?.message || "Password reset failed");
        }
    };

    const columns = [
        {
            header: '#',
            accessor: 'id',
            render: (_, row) => (page - 1) * 20 + paginatedUsers.indexOf(row) + 1
        },
        { header: 'Username', accessor: 'username', sortable: true },
        { header: 'Email', accessor: 'email', sortable: true },
        {
            header: 'Role',
            accessor: 'role',
            render: (val, row) => {
                let badgeClass = 'bg-secondary';
                if (val === 'SUPER_ADMIN') badgeClass = 'bg-danger';
                else if (val === 'DEPARTMENT_ADMIN') badgeClass = 'bg-primary';
                else if (val === 'FACULTY') badgeClass = 'bg-info';
                return (
                    <div className="d-inline-flex align-items-center flex-wrap gap-1">
                        <span className={`badge ${badgeClass} text-uppercase`}>{val?.replace('_', ' ')}</span>
                        {val === 'DEPARTMENT_ADMIN' && Number(row.can_regenerate_timetable) === 1 && (
                            <span className="badge bg-warning text-dark" title="Designated Lead Timetable HOD (Unlimited Re-generation)">
                                <i className="bi bi-award-fill me-1"></i>Lead TT HOD
                            </span>
                        )}
                    </div>
                );
            }
        },
        {
            header: 'Department',
            accessor: 'department_id',
            render: (val) => {
                if (!val) return <span className="text-muted small">None</span>;
                const dept = departments.find(d => d.id === parseInt(val));
                const dName = dept?.name || `Dept #${val}`;
                const display = dept?.short_code || dName;
                return <span className="badge bg-info bg-opacity-10 text-info border border-info-subtle" title={dName}>{display}</span>;
            }
        },

        {
            header: 'Status',
            accessor: 'is_active',
            render: (val, row) => val ? (
                <span className="badge bg-success d-inline-flex align-items-center gap-1">
                    <i className="bi bi-check-circle-fill"></i> Active
                </span>
            ) : (
                <span className="badge bg-danger d-inline-flex align-items-center gap-1" title={row.failed_login_attempts >= 10 ? "Locked out due to 10+ failed attempts" : "Account Blocked"}>
                    <i className="bi bi-lock-fill"></i> {row.failed_login_attempts >= 10 ? 'Locked (10 Attempts)' : 'Blocked'}
                </span>
            )
        },
        {
            header: 'Created At',
            accessor: 'created_at',
            render: (val) => new Date(val).toLocaleDateString()
        },
        {
            header: 'Actions',
            render: (_, row) => {
                const isSelf = Number(row.id) === Number(currentUser?.id);
                const canManageTarget =
                    currentUser.role === 'SUPER_ADMIN' ||
                    (isLeadHod && !isSelf) ||
                    (currentUser.role === 'DEPARTMENT_ADMIN' && !isLeadHod && row.role === 'FACULTY');
                const canOpenPerms = canManageModulePermissions && (
                    (currentUser.role === 'SUPER_ADMIN' && ['FACULTY', 'DEPARTMENT_ADMIN'].includes(row.role)) ||
                    (isLeadHod && (row.role === 'FACULTY' || (row.role === 'DEPARTMENT_ADMIN' && !isSelf)))
                );
                const canDeleteTarget =
                    (currentUser.role === 'SUPER_ADMIN' && !isSelf) ||
                    (isLeadHod && !isSelf && row.role !== 'SUPER_ADMIN');
                return (
                    <div className="d-flex align-items-center gap-2">
                        {canManageTarget && (
                            <>
                                <button
                                    className={`btn btn-sm ${row.is_active ? 'btn-outline-danger' : 'btn-success text-white'}`}
                                    onClick={() => handleToggleBlock(row)}
                                    title={row.is_active ? "Block User" : "Unblock User"}
                                >
                                    <i className={`bi ${row.is_active ? 'bi-lock-fill' : 'bi-unlock-fill'} me-1`}></i>
                                    {row.is_active ? 'Block' : 'Unblock'}
                                </button>
                                <button className="btn btn-sm btn-outline-warning" onClick={() => handlePwdChange(row)} title="Reset Password">
                                    <i className="bi bi-key"></i>
                                </button>
                            </>
                        )}
                        {canOpenPerms && (
                            <button className="btn btn-sm btn-outline-info" onClick={() => handleManagePermissions(row)} title="Manage Permissions">
                                <i className="bi bi-shield-lock"></i>
                            </button>
                        )}
                        {canManageTarget && (
                            <ActionButtons
                                onEdit={() => handleEdit(row)}
                                onDelete={canDeleteTarget ? () => handleDelete(row.id) : null}
                            />
                        )}
                        {isSelf && currentUser.role === 'DEPARTMENT_ADMIN' && (
                            <span className="badge bg-light text-muted border small">You (Lead HOD)</span>
                        )}
                    </div>
                );
            }
        }
    ];

    const filteredUsers = users.filter(u => {
        const matchesSearch =
            (u.username && u.username.toLowerCase().includes(searchTerm.toLowerCase())) ||
            (u.email && u.email.toLowerCase().includes(searchTerm.toLowerCase())) ||
            (u.role && u.role.toLowerCase().replace('_', ' ').includes(searchTerm.toLowerCase()));

        const matchesDept = deptFilter ? u.department_id === parseInt(deptFilter) : true;

        return matchesSearch && matchesDept;
    });

    const itemsPerPage = 20;
    const totalPages = Math.ceil(filteredUsers.length / itemsPerPage);
    const paginatedUsers = filteredUsers.slice((page - 1) * itemsPerPage, page * itemsPerPage);

    return (
        <div>
            <PageHeader
                title="User Management"
                subtitle="Manage system access and roles"
                icon="bi-people"
                actionButton={{
                    label: "Add User",
                    icon: "bi-person-plus",
                    onClick: handleAdd,
                    className: "btn-primary rounded-pill px-4 shadow-sm"
                }}
            />

            <div className="card shadow-sm border-0 mb-4">
                <div className="card-body">
                    <div className="d-flex justify-content-between align-items-center flex-wrap gap-3">
                        <div className="d-flex align-items-center gap-2">
                            <i className="bi bi-file-earmark-spreadsheet text-success fs-4"></i>
                            <div>
                                <h6 className="mb-0 fw-bold">Bulk Upload Users</h6>
                                <small className="text-muted">Upload or update multiple users at once using an Excel/CSV file</small>
                            </div>
                        </div>
                        <div className="d-flex align-items-center gap-2 flex-wrap">
                            <div className="d-flex align-items-center gap-1 bg-light px-2 py-1 rounded border">
                                <small className="fw-bold text-muted me-1">Upload Mode:</small>
                                <select 
                                    className="form-select form-select-sm border-0 bg-transparent py-0 fw-semibold"
                                    style={{ width: 'auto', cursor: 'pointer' }}
                                    value={uploadMode}
                                    onChange={(e) => setUploadMode(e.target.value)}
                                    title="Choose upload mode for existing and new users"
                                >
                                    <option value="mixed">Mixed (Update Existing, Insert New)</option>
                                    <option value="insert">Insert Only (Errors on existing)</option>
                                    <option value="update">Update Only (Errors on new)</option>
                                </select>
                            </div>
                            <button onClick={handleDownloadTemplate} className="btn btn-outline-primary btn-sm">
                                <i className="bi bi-download me-2"></i>Download Template
                            </button>
                            <div>
                                <input
                                    type="file"
                                    accept=".csv, .xlsx, .xls"
                                    className="d-none"
                                    ref={fileInputRef}
                                    onChange={handleFileUpload}
                                />
                                <button
                                    onClick={() => fileInputRef.current?.click()}
                                    className="btn btn-success btn-sm"
                                    disabled={isUploading}
                                >
                                    {isUploading ? (
                                        <><span className="spinner-border spinner-border-sm me-2"></span>Uploading...</>
                                    ) : (
                                        <><i className="bi bi-upload me-2"></i>Upload File</>
                                    )}
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            </div>

            <div className="d-flex justify-content-end mb-3 gap-2">
                <button
                    onClick={() => setIsAnalyseModalOpen(true)}
                    className="btn btn-outline-info rounded-pill shadow-sm"
                >
                    <i className="bi bi-shield-lock me-2"></i> Analyse Permissions
                </button>
                <button
                    onClick={() => exportToExcel({
                        filename: 'User_Management',
                        sheetName: 'Users',
                        columns: [
                            { header: '#', key: (_, idx) => idx + 1 },
                            { header: 'Username', key: 'username' },
                            { header: 'Email', key: 'email' },
                            { header: 'Role', key: 'role' },
                            { header: 'Department', key: 'department_name' },
                            { header: 'Mobile', key: 'mobile' },
                            { header: 'Status', key: row => row.is_active ? 'Active' : 'Blocked' },
                            { header: 'Created At', key: row => row.created_at ? new Date(row.created_at).toLocaleDateString('en-IN') : '' },
                        ],
                        data: users,
                        notes: [
                            '✅ Included: Username, Email, Role, Department, Mobile, Status, Created Date',
                            '❌ Excluded: Passwords, Login tokens, Linked Teacher ID, Audit logs',
                            'ℹ️ This exports all loaded users. Sensitive credentials are never exported.',
                        ],
                    })}
                    className="btn btn-outline-success rounded-pill shadow-sm"
                >
                    <i className="bi bi-file-earmark-excel me-2"></i> Export Excel
                </button>
            </div>

            <DataTable
                columns={columns}
                data={paginatedUsers}
                loading={loading}
                searchPlaceholder="Search users..."
                searchTerm={searchTerm}
                onSearch={(val) => { setSearchTerm(val); setPage(1); }}
                page={page}
                totalPages={totalPages}
                setPage={setPage}
                rightActions={
                    <select
                        className="form-select form-select-sm"
                        value={deptFilter}
                        onChange={e => {
                            setDeptFilter(e.target.value);
                            setPage(1);
                        }}
                        style={{ minWidth: '180px' }}
                    >
                        <option value="">All Departments</option>
                        {departments.map(d => (
                            <option key={d.id} value={d.id}>{d.name}</option>
                        ))}
                    </select>
                }
                totalRows={filteredUsers.length}
            />

            <FormModal show={isModalOpen} onClose={() => setIsModalOpen(false)} title={editingUser ? "Edit User" : "Add User"} onSubmit={handleSubmit}>
                {currentUser.role === 'SUPER_ADMIN' && (
                    <div className="mb-3">
                        <label className="form-label">Role <span className="text-danger">*</span></label>
                        <select className="form-select text-uppercase" name="role" value={formData.role} onChange={e => setFormData({ ...formData, role: e.target.value })} required>
                            <option value="">Select Role</option>
                            {roles.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
                        </select>
                        {formData.role === 'SUPER_ADMIN' && <div className="form-text text-danger mt-1 fw-medium"><i className="bi bi-exclamation-triangle-fill me-1"></i> Grants full system access (Full Access).</div>}
                        {formData.role === 'DEPARTMENT_ADMIN' && <div className="form-text text-primary mt-1 fw-medium"><i className="bi bi-info-circle-fill me-1"></i> Allows the HOD or Dean of the selected department to manage their timetable.</div>}
                        {formData.role === 'FACULTY' && <div className="form-text text-info mt-1 fw-medium"><i className="bi bi-info-circle-fill me-1"></i> Allows the teacher to view their timetable and receive notifications.</div>}
                    </div>
                )}

                {formData.role === 'DEPARTMENT_ADMIN' && currentUser.role === 'SUPER_ADMIN' && (
                    <div className="mb-3">
                        <label className="form-label">Department <span className="text-danger">*</span></label>
                        <select className="form-select" value={formData.department_id} onChange={e => setFormData({ ...formData, department_id: e.target.value })} required>
                            <option value="">Select Department</option>
                            {departments.map(d => (
                                <option key={d.id} value={d.id}>{d.name} ({d.short_code})</option>
                            ))}
                        </select>
                        <small className="text-muted d-block mb-2">Select the department this user will manage.</small>
                        {(() => {
                            const existingAdmin = users.find(u => u.role === 'DEPARTMENT_ADMIN' && u.department_id == formData.department_id && (!editingUser || u.id !== editingUser.id));
                            if (existingAdmin && formData.department_id) {
                                return (
                                    <div className="alert alert-warning py-2 px-3 small border border-warning mb-2 d-flex align-items-start">
                                        <i className="bi bi-exclamation-triangle-fill fs-5 me-2 text-warning flex-shrink-0 mt-1"></i>
                                        <div>
                                            <strong>Already assigned:</strong> An admin (<b>{existingAdmin.username}</b>) already exists for this department. You can create more than one department admin, but please note an admin is already present.
                                        </div>
                                    </div>
                                );
                            }
                            return null;
                        })()}
                    </div>
                )}

                {formData.role === 'FACULTY' && (
                    <div className="p-3 bg-light rounded-3 mb-3 border border-secondary-subtle">
                        <h6 className="mb-3 text-secondary"><i className="bi bi-person-badge me-2"></i>Faculty Details</h6>
                        <div className="mb-3">
                            <label className="form-label">Employee ID <span className="text-danger">*</span></label>
                            <div className="input-group">
                                <input
                                    type="text"
                                    className="form-control"
                                    value={formData.employee_code}
                                    onChange={e => {
                                        setFormData({ ...formData, employee_code: e.target.value, teacher_id: '' });
                                        setVerifiedTeacher(null);
                                    }}
                                    placeholder="Enter Employee ID (e.g. EMP001)"
                                    disabled={!!editingUser}
                                    required
                                />
                                {!editingUser && (
                                    <button
                                        className="btn btn-primary"
                                        type="button"
                                        onClick={handleVerifyTeacher}
                                        disabled={isVerifying || !formData.employee_code}
                                    >
                                        {isVerifying ? <span className="spinner-border spinner-border-sm"></span> : <><i className="bi bi-check2-circle me-1"></i>Verify</>}
                                    </button>
                                )}
                            </div>
                            {verifiedTeacher && (
                                <div className="mt-2 p-2 bg-success-subtle border border-success rounded small text-success-emphasis fw-medium">
                                    <i className="bi bi-check-circle-fill me-1"></i> <strong>Verified:</strong> {verifiedTeacher.full_name} &bull; Emp ID: {verifiedTeacher.employee_code} &bull; Dept: {verifiedTeacher.department_name}
                                </div>
                            )}
                        </div>
                        <div className="mb-3">
                            <label className="form-label">Mobile Number <span className="text-danger">*</span></label>
                            <input
                                type="text"
                                className="form-control"
                                value={formData.mobile}
                                onChange={e => setFormData({ ...formData, mobile: e.target.value })}
                                placeholder="Enter mobile number"
                                required
                            />
                        </div>
                        {verifiedTeacher && !editingUser && (
                            <div className="alert alert-info py-2 px-3 small border border-info mb-0">
                                <i className="bi bi-info-circle-fill me-2"></i>
                                <strong>Auto-generated credentials below:</strong> Username &amp; default password have been automatically generated. You can change them before saving.
                            </div>
                        )}
                    </div>
                )}

                {formData.role && (
                    <>
                        <div className="mb-3">
                            <label className="form-label">Username <span className="text-danger">*</span></label>
                            <input
                                type="text"
                                className="form-control"
                                name="username"
                                value={formData.username}
                                onChange={e => {
                                    const val = e.target.value;
                                    setFormData(prev => {
                                        const nextData = { ...prev, username: val };
                                        if (!editingUser && prev.role !== 'FACULTY') {
                                            if (val) {
                                                const firstName = val.trim().split(' ')[0];
                                                nextData.password = firstName ? firstName.charAt(0).toUpperCase() + firstName.slice(1).toLowerCase() + '@321#' : '';
                                            } else {
                                                nextData.password = '';
                                            }
                                        }
                                        return nextData;
                                    });
                                }}
                                disabled={!!editingUser}
                                required
                            />
                            {formData.role === 'FACULTY' && verifiedTeacher && !editingUser && (
                                <div className="form-text small text-muted">Auto-generated from Employee Name &amp; ID (e.g. shivam001). Editable.</div>
                            )}
                        </div>
                        <div className="mb-3">
                            <label className="form-label">Email <span className="text-danger">*</span></label>
                            <input type="email" className="form-control" name="email" value={formData.email} onChange={e => setFormData({ ...formData, email: e.target.value })} required />
                        </div>
                        {!editingUser && (
                            <div className="mb-3">
                                <label className="form-label">Password <span className="text-danger">*</span></label>
                                <div className="input-group">
                                    <input
                                        type={showPwd ? "text" : "password"}
                                        className="form-control"
                                        name="password"
                                        value={formData.password}
                                        onChange={e => setFormData({ ...formData, password: e.target.value })}
                                        required={!editingUser}
                                    />
                                    <button
                                        className="btn btn-outline-secondary"
                                        type="button"
                                        onClick={() => setShowPwd(!showPwd)}
                                        tabIndex="-1"
                                    >
                                        <i className={`bi bi-eye${showPwd ? '-slash' : ''}`}></i>
                                    </button>
                                </div>
                                {formData.role === 'FACULTY' && verifiedTeacher && (
                                    <div className="form-text small text-muted">Default auto password generated (e.g. Shivam@001#). Editable.</div>
                                )}
                            </div>
                        )}
                        {['SUPER_ADMIN', 'DEPARTMENT_ADMIN'].includes(formData.role) && (
                            <div className="mb-3">
                                <label className="form-label">Mobile Number (Optional)</label>
                                <input
                                    type="text"
                                    className="form-control"
                                    value={formData.mobile}
                                    onChange={e => setFormData({ ...formData, mobile: e.target.value })}
                                    placeholder="Enter mobile number"
                                />
                            </div>
                        )}
                        {editingUser && (
                            <div className="mb-3">
                                <label className="form-label">Status</label>
                                <select className="form-select" value={formData.is_active} onChange={e => setFormData({ ...formData, is_active: parseInt(e.target.value) })}>
                                    <option value={1}>Active</option>
                                    <option value={0}>Inactive (Locked)</option>
                                </select>
                            </div>
                        )}
                    </>
                )}
            </FormModal>

            <FormModal show={isPwdModalOpen} onClose={() => setIsPwdModalOpen(false)} title="Reset Password" onSubmit={handlePwdSubmit}>
                {editingUser?.role === 'FACULTY' && (
                    <div className="mb-3">
                        <label className="form-label">Employee ID <span className="text-danger">*</span></label>
                        <input
                            type="text"
                            className="form-control"
                            value={pwdData.employee_code}
                            onChange={e => setPwdData({ ...pwdData, employee_code: e.target.value })}
                            required
                            placeholder="Confirm Employee ID"
                        />
                    </div>
                )}
                <div className="mb-3">
                    <label className="form-label">New Password for {editingUser?.username} <span className="text-danger">*</span></label>
                    <div className="input-group">
                        <input
                            type={showResetPwd ? "text" : "password"}
                            className="form-control"
                            value={pwdData.new_password}
                            onChange={e => setPwdData({ new_password: e.target.value })}
                            required
                        />
                        <button
                            className="btn btn-outline-secondary"
                            type="button"
                            onClick={() => setShowResetPwd(!showResetPwd)}
                            tabIndex="-1"
                        >
                            <i className={`bi bi-eye${showResetPwd ? '-slash' : ''}`}></i>
                        </button>
                    </div>
                </div>
            </FormModal>

            <FormModal show={isPermModalOpen} onClose={() => setIsPermModalOpen(false)} title="Manage Permissions" onSubmit={handlePermSubmit}>
                {editingUser && (
                    <div className="mb-3">
                        <p className="form-label mb-3">Assign specific module permissions to <strong>{editingUser.username}</strong></p>

                        {editingUser.role === 'FACULTY' && (() => {
                            const missing = getMissingContactFields(editingUser);
                            if (missing.length > 0) {
                                return (
                                    <div className="alert alert-danger py-2 px-3 small d-flex align-items-center justify-content-between gap-2 mb-3">
                                        <div>
                                            <i className="bi bi-exclamation-triangle-fill me-2"></i>
                                            <strong>Missing {missing.join(' & ')}:</strong> Required for Email OTP verification before saving permissions.
                                        </div>
                                        <button
                                            type="button"
                                            className="btn btn-sm btn-danger text-nowrap"
                                            onClick={() => { setIsPermModalOpen(false); handleEdit(editingUser); }}
                                        >
                                            Add Info
                                        </button>
                                    </div>
                                );
                            }
                            return (
                                <div className="alert alert-info py-2 px-3 small mb-3">
                                    <i className="bi bi-envelope-check-fill me-2"></i>
                                    <strong>Login OTP Enabled:</strong> Granting permissions requires Email OTP verification on login to <strong>{editingUser.email}</strong>.
                                </div>
                            );
                        })()}

                        {editingUser.role !== 'SUPER_ADMIN' && (
                            <div className="mb-3">
                                <label className="form-label small fw-semibold text-muted mb-1">
                                    Target Department Scope <span className="text-danger">*</span>
                                </label>
                                <select
                                    className="form-select form-select-sm"
                                    value={currentUser.role === 'DEPARTMENT_ADMIN' ? String(currentUser.department_id || '') : selectedPermDeptId}
                                    onChange={(e) => {
                                        const nextDeptId = e.target.value;
                                        setSelectedPermDeptId(nextDeptId);
                                        if (editingUser && nextDeptId && permSessionId) {
                                            fetchUserGenQuota(editingUser, nextDeptId, permSessionId);
                                        }
                                    }}
                                    disabled={currentUser.role === 'DEPARTMENT_ADMIN'}
                                >
                                    <option value="">Select Department...</option>
                                    {departments.map(d => (
                                        <option key={d.id} value={String(d.id)}>
                                            {d.name} {d.short_code ? `(${d.short_code})` : ''}
                                        </option>
                                    ))}
                                </select>
                                <div className="form-text small">
                                    Permissions granted below will apply to this department&apos;s Timetable, Reports, Daily Classes &amp; Modules.
                                </div>
                            </div>
                        )}

                        {currentUser.role === 'SUPER_ADMIN' && editingUser.role === 'DEPARTMENT_ADMIN' && (
                            <div className="card border-warning bg-warning bg-opacity-10 mb-3">
                                <div className="card-body py-2 px-3">
                                    <div className="form-check form-switch d-flex align-items-start gap-2 mb-0">
                                        <input
                                            className="form-check-input mt-1 flex-shrink-0"
                                            type="checkbox"
                                            id="leadHodSwitch"
                                            checked={canRegenTimetable}
                                            onChange={(e) => setCanRegenTimetable(e.target.checked)}
                                            style={{ width: '2.4em', height: '1.2em' }}
                                        />
                                        <label className="form-check-label" htmlFor="leadHodSwitch" style={{ cursor: 'pointer' }}>
                                            <div className="fw-bold text-dark">
                                                <i className="bi bi-award-fill text-warning me-1"></i>
                                                Lead Timetable Generator HOD (Unlimited Re-generation)
                                            </div>
                                            <div className="small text-muted">
                                                Strictly 1 HOD per department can hold this access. Allows unlimited timetable re-generation and granting re-generate permission to other HODs/Faculties in this department. Enabling it here automatically replaces any other Lead HOD in this department.
                                            </div>
                                        </label>
                                    </div>
                                </div>
                            </div>
                        )}

                        {canManageModulePermissions && editingUser.role !== 'SUPER_ADMIN' && (
                            <div className="card border-primary bg-primary bg-opacity-10 mb-3">
                                <div className="card-body py-2 px-3">
                                    <div className="d-flex align-items-center justify-content-between flex-wrap gap-2 mb-2">
                                        <div className="fw-bold text-primary small">
                                            <i className="bi bi-arrow-repeat me-1"></i>
                                            Timetable Re-generation Permission (Per Session)
                                        </div>
                                        {permSessions.length > 0 && (
                                            <select
                                                className="form-select form-select-sm w-auto"
                                                value={permSessionId}
                                                onChange={(e) => {
                                                    const nextSess = e.target.value;
                                                    setPermSessionId(nextSess);
                                                    const effDeptId = currentUser.role === 'DEPARTMENT_ADMIN'
                                                        ? currentUser.department_id
                                                        : (selectedPermDeptId || editingUser.department_id);
                                                    fetchUserGenQuota(editingUser, effDeptId, nextSess);
                                                }}
                                            >
                                                {permSessions.map(s => (
                                                    <option key={s.id} value={String(s.id)}>
                                                        {s.name}{Number(s.is_active) === 1 ? ' (Active)' : ''}
                                                    </option>
                                                ))}
                                            </select>
                                        )}
                                    </div>

                                    {editingUser.role === 'DEPARTMENT_ADMIN' && (canRegenTimetable || Number(editingUser.can_regenerate_timetable) === 1) ? (
                                        <div className="small text-success fw-semibold">
                                            <i className="bi bi-check-circle-fill me-1"></i>
                                            Lead HOD has Unlimited Timetable Re-generation access.
                                        </div>
                                    ) : loadingPermQuota ? (
                                        <div className="small text-muted">Loading quota status...</div>
                                    ) : permUserQuota ? (
                                        <div className="d-flex align-items-center justify-content-between flex-wrap gap-2">
                                            <div className="small">
                                                <span className={`badge me-1 ${permUserQuota.initial_used ? 'bg-secondary' : 'bg-info text-dark'}`}>
                                                    {permUserQuota.initial_used ? '1-Time Used' : '1-Time Initial Available'}
                                                </span>
                                                <span className={`badge me-1 ${Number(permUserQuota.grant_balance) > 0 ? 'bg-success' : 'bg-light text-dark border'}`}>
                                                    Grants: {permUserQuota.grant_balance || 0}
                                                </span>
                                                <span className="text-muted">Total Generated: {permUserQuota.used_count || 0}</span>
                                            </div>
                                            <div className="d-flex gap-2">
                                                <button
                                                    type="button"
                                                    className="btn btn-sm btn-success"
                                                    disabled={grantBusy}
                                                    onClick={() => handleGrantQuotaDelta(1)}
                                                >
                                                    <i className="bi bi-plus-circle me-1"></i>+1 Grant Re-generate
                                                </button>
                                                <button
                                                    type="button"
                                                    className="btn btn-sm btn-outline-danger"
                                                    disabled={grantBusy || Number(permUserQuota.grant_balance) <= 0}
                                                    onClick={() => handleGrantQuotaDelta(-1)}
                                                >
                                                    <i className="bi bi-dash-circle me-1"></i>-1 Revoke
                                                </button>
                                            </div>
                                        </div>
                                    ) : (
                                        <div className="small text-muted">
                                            Select a Target Department &amp; Session to manage Timetable Re-generation grants.
                                        </div>
                                    )}
                                </div>
                            </div>
                        )}

                        <div className="list-group">
                            {MODULE_PERMISSIONS.map(perm => {
                                const isAdmin = ['SUPER_ADMIN', 'DEPARTMENT_ADMIN'].includes(editingUser.role);
                                return (
                                    <label key={perm.id} className="list-group-item d-flex gap-3 align-items-center cursor-pointer">
                                        <input
                                            className="form-check-input flex-shrink-0 mt-0"
                                            type="checkbox"
                                            value={perm.id}
                                            checked={isAdmin || selectedUserPerms.includes(perm.id)}
                                            onChange={(e) => {
                                                if (e.target.checked) {
                                                    setSelectedUserPerms([...selectedUserPerms, perm.id]);
                                                } else {
                                                    setSelectedUserPerms(selectedUserPerms.filter(p => p !== perm.id));
                                                }
                                            }}
                                            disabled={isAdmin}
                                            style={{ width: '1.2em', height: '1.2em' }}
                                        />
                                        <div>
                                            <h6 className="mb-0">{perm.label}</h6>
                                            {isAdmin && <small className="text-muted">Admins have full access by default</small>}
                                            {!isAdmin && perm.id === 'manage_timetable' && (
                                                <small className="text-muted d-block">1-time auto-generate per session + unlimited manual edits (Super Admin or Lead HOD can grant additional regenerations).</small>
                                            )}
                                        </div>
                                    </label>
                                );
                            })}
                        </div>
                    </div>
                )}
            </FormModal>
            {/* Analyse Permissions Modal */}
            {isAnalyseModalOpen && (
                <div className="modal fade show d-block" style={{ backgroundColor: 'rgba(0,0,0,0.5)' }}>
                    <div className="modal-dialog modal-dialog-centered modal-lg modal-dialog-scrollable">
                        <div className="modal-content">
                            <div className="modal-header bg-info text-white">
                                <h5 className="modal-title">
                                    <i className="bi bi-shield-lock me-2"></i> Analyse Permissions
                                </h5>
                                <button type="button" className="btn-close btn-close-white" onClick={() => setIsAnalyseModalOpen(false)}></button>
                            </div>
                            <div className="modal-body p-0">
                                <table className="table table-hover mb-0">
                                    <thead className="table-light">
                                        <tr>
                                            <th>Username</th>
                                            <th>Role</th>
                                            <th>Department</th>
                                            <th>Delegated Permissions</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {(() => {
                                            const delegatedFaculty = users.filter(u =>
                                                u.role === 'FACULTY' && parsePermissionsList(u.permissions).length > 0
                                            );
                                            if (delegatedFaculty.length === 0) {
                                                return (
                                                    <tr>
                                                        <td colSpan="4" className="text-center py-4 text-muted">
                                                            No faculty members have been granted special permissions yet.
                                                        </td>
                                                    </tr>
                                                );
                                            }
                                            return delegatedFaculty.map(u => {
                                                const perms = parsePermissionsList(u.permissions);
                                                const dept = departments.find(d => d.id === u.department_id);
                                                const missing = getMissingContactFields(u);
                                                return (
                                                    <tr key={u.id}>
                                                        <td>
                                                            <div>{u.username}</div>
                                                            {missing.length > 0 && (
                                                                <span className="badge bg-danger-subtle text-danger border border-danger-subtle mt-1" style={{ fontSize: '10px' }}>
                                                                    Missing {missing.join(' / ')}
                                                                </span>
                                                            )}
                                                        </td>
                                                        <td><span className="badge bg-info">FACULTY</span></td>
                                                        <td>{dept ? dept.short_code || dept.name : '-'}</td>
                                                        <td>
                                                            <div className="d-flex flex-wrap gap-1">
                                                                {perms.map(p => (
                                                                    <span key={p} className="badge bg-secondary bg-opacity-10 text-secondary border border-secondary-subtle">
                                                                        {MODULE_PERMISSIONS.find(m => m.id === p)?.label || p.replace('manage_', '').replace(/_/g, ' ')}
                                                                    </span>
                                                                ))}
                                                            </div>
                                                        </td>
                                                    </tr>
                                                );
                                            });
                                        })()}
                                    </tbody>
                                </table>
                            </div>
                            <div className="modal-footer">
                                <button type="button" className="btn btn-secondary" onClick={() => setIsAnalyseModalOpen(false)}>Close</button>
                            </div>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default UserManagement;
