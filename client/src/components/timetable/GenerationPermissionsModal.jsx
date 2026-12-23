import React, { useState, useEffect } from 'react';
import api from '../../utils/api';
import { toast } from 'react-toastify';

const GenerationPermissionsModal = ({ show, onHide, sessionId, departmentId, departmentName, isSuperAdmin, onUpdated }) => {
    const [loading, setLoading] = useState(false);
    const [users, setUsers] = useState([]);
    const [busyId, setBusyId] = useState(null);

    const loadPermissions = async () => {
        if (!sessionId || !departmentId) return;
        try {
            setLoading(true);
            const res = await api.get('/timetable/generation-permissions', {
                params: { session_id: sessionId, department_id: departmentId }
            });
            if (res.data?.success) {
                setUsers(res.data.data || []);
            }
        } catch (err) {
            toast.error(err.response?.data?.message || 'Failed to load generation permissions');
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        if (show) loadPermissions();
    }, [show, sessionId, departmentId]);

    if (!show) return null;

    const handleSetLeadHod = async (userId) => {
        try {
            setBusyId(`lead_${userId || 'clear'}`);
            const res = await api.post('/timetable/lead-hod', {
                department_id: departmentId,
                user_id: userId || null
            });
            if (res.data?.success) {
                toast.success(res.data.message);
                await loadPermissions();
                if (onUpdated) onUpdated();
            }
        } catch (err) {
            toast.error(err.response?.data?.message || 'Failed to update Lead HOD');
        } finally {
            setBusyId(null);
        }
    };

    const handleGrantDelta = async (userId, delta) => {
        try {
            setBusyId(`grant_${userId}_${delta}`);
            const res = await api.post('/timetable/grant-regenerate', {
                user_id: userId,
                department_id: departmentId,
                session_id: sessionId,
                delta
            });
            if (res.data?.success) {
                toast.success(res.data.message);
                await loadPermissions();
                if (onUpdated) onUpdated();
            }
        } catch (err) {
            toast.error(err.response?.data?.message || 'Failed to update re-generation grant');
        } finally {
            setBusyId(null);
        }
    };

    const leadHod = users.find(u => u.role === 'DEPARTMENT_ADMIN' && Number(u.can_regenerate_timetable) === 1);

    return (
        <div className="modal fade show d-block" style={{ backgroundColor: 'rgba(15, 23, 42, 0.55)', zIndex: 1060 }}>
            <div className="modal-dialog modal-dialog-centered modal-lg modal-dialog-scrollable">
                <div className="modal-content border-0 shadow-lg rounded-4">
                    <div className="modal-header border-bottom">
                        <div>
                            <h5 className="modal-title fw-bold d-flex align-items-center gap-2 mb-0">
                                <i className="bi bi-shield-lock-fill text-primary"></i>
                                Timetable Generation Permissions
                            </h5>
                            <div className="small text-muted mt-1">
                                {departmentName ? `${departmentName} · ` : ''}Session #{sessionId}
                            </div>
                        </div>
                        <button type="button" className="btn-close" onClick={onHide}></button>
                    </div>

                    <div className="modal-body">
                        <div className="alert alert-info border-0 bg-primary bg-opacity-10 text-primary-emphasis small mb-3">
                            <div className="fw-semibold mb-1"><i className="bi bi-info-circle-fill me-1"></i>Generation Control Rules:</div>
                            <ul className="mb-0 ps-3">
                                <li><strong>Lead Timetable HOD (Max 1 per department):</strong> Selected by Super Admin. Has unlimited timetable generation access and can grant re-generation permission to other HODs/Faculties.</li>
                                <li><strong>Other HODs &amp; Permitted Faculties:</strong> Allowed <strong>1-time generation</strong> initially. Manual slot edits always remain open, and additional regenerations require a <strong>+1 Grant</strong> from Super Admin or the Lead HOD.</li>
                            </ul>
                        </div>

                        {isSuperAdmin && (
                            <div className="d-flex flex-wrap justify-content-between align-items-center bg-light border rounded-3 p-2 px-3 mb-3 gap-2 small">
                                <div>
                                    <span className="text-muted">Designated Lead HOD: </span>
                                    {leadHod ? (
                                        <span className="badge bg-warning text-dark">
                                            <i className="bi bi-award-fill me-1"></i>
                                            {leadHod.display_name} ({leadHod.username})
                                        </span>
                                    ) : (
                                        <span className="text-muted fst-italic">None designated yet</span>
                                    )}
                                </div>
                                {leadHod && (
                                    <button
                                        type="button"
                                        className="btn btn-sm btn-outline-secondary rounded-pill py-0"
                                        disabled={busyId !== null}
                                        onClick={() => handleSetLeadHod(null)}
                                    >
                                        Clear Lead HOD
                                    </button>
                                )}
                            </div>
                        )}

                        {loading ? (
                            <div className="text-center py-4">
                                <div className="spinner-border text-primary" role="status"></div>
                            </div>
                        ) : users.length === 0 ? (
                            <div className="text-center py-4 text-muted small">
                                No Department Admins (HODs) or Timetable-permitted Faculty accounts found in this department.
                            </div>
                        ) : (
                            <div className="table-responsive border rounded-3">
                                <table className="table table-hover align-middle mb-0 small">
                                    <thead className="table-light">
                                        <tr>
                                            <th>User</th>
                                            <th>Role</th>
                                            <th>Generation Access</th>
                                            <th>Used</th>
                                            <th className="text-end">Actions</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {users.map(u => {
                                            const isLead = u.role === 'DEPARTMENT_ADMIN' && Number(u.can_regenerate_timetable) === 1;
                                            return (
                                                <tr key={u.id}>
                                                    <td>
                                                        <div className="fw-semibold text-dark">{u.display_name}</div>
                                                        <div className="text-muted" style={{ fontSize: '0.76rem' }}>
                                                            @{u.username}{u.employee_code ? ` · ${u.employee_code}` : ''}
                                                        </div>
                                                    </td>
                                                    <td>
                                                        {u.role === 'DEPARTMENT_ADMIN' ? (
                                                            <span className="badge bg-primary bg-opacity-10 text-primary border border-primary border-opacity-25">
                                                                HOD / Dept Admin
                                                            </span>
                                                        ) : (
                                                            <span className="badge bg-info bg-opacity-10 text-info border border-info border-opacity-25">
                                                                Faculty (Timetable)
                                                            </span>
                                                        )}
                                                    </td>
                                                    <td>
                                                        {isLead ? (
                                                            <span className="badge bg-warning text-dark">
                                                                <i className="bi bi-infinity me-1"></i>Lead HOD (Unlimited)
                                                            </span>
                                                        ) : u.grant_balance > 0 ? (
                                                            <span className="badge bg-success bg-opacity-10 text-success border border-success border-opacity-25">
                                                                Re-generate Grants: {u.grant_balance}
                                                            </span>
                                                        ) : u.initial_used === 0 ? (
                                                            <span className="badge bg-light text-dark border">
                                                                1-Time Initial Available
                                                            </span>
                                                        ) : (
                                                            <span className="badge bg-secondary bg-opacity-10 text-secondary border">
                                                                1-Time Used (Manual Edit Only)
                                                            </span>
                                                        )}
                                                    </td>
                                                    <td>
                                                        <span className="fw-medium">{u.used_count}</span>
                                                        {u.last_generated_at && (
                                                            <div className="text-muted" style={{ fontSize: '0.72rem' }}>
                                                                {new Date(u.last_generated_at).toLocaleDateString('en-IN')}
                                                            </div>
                                                        )}
                                                    </td>
                                                    <td className="text-end">
                                                        <div className="d-inline-flex flex-wrap justify-content-end gap-1">
                                                            {isSuperAdmin && u.role === 'DEPARTMENT_ADMIN' && !isLead && (
                                                                <button
                                                                    type="button"
                                                                    className="btn btn-sm btn-outline-warning text-dark py-0 px-2"
                                                                    disabled={busyId !== null}
                                                                    onClick={() => handleSetLeadHod(u.id)}
                                                                    title="Designate as the 1 Lead Timetable HOD for this department"
                                                                >
                                                                    <i className="bi bi-award me-1"></i>Set Lead HOD
                                                                </button>
                                                            )}
                                                            {!isLead && (
                                                                <>
                                                                    <button
                                                                        type="button"
                                                                        className="btn btn-sm btn-outline-success py-0 px-2"
                                                                        disabled={busyId !== null}
                                                                        onClick={() => handleGrantDelta(u.id, 1)}
                                                                        title="Grant 1 additional timetable re-generation"
                                                                    >
                                                                        +1 Grant
                                                                    </button>
                                                                    {u.grant_balance > 0 && (
                                                                        <button
                                                                            type="button"
                                                                            className="btn btn-sm btn-outline-danger py-0 px-2"
                                                                            disabled={busyId !== null}
                                                                            onClick={() => handleGrantDelta(u.id, -1)}
                                                                            title="Revoke 1 unused grant"
                                                                        >
                                                                            -1
                                                                        </button>
                                                                    )}
                                                                </>
                                                            )}
                                                        </div>
                                                    </td>
                                                </tr>
                                            );
                                        })}
                                    </tbody>
                                </table>
                            </div>
                        )}
                    </div>

                    <div className="modal-footer bg-light border-top">
                        <button type="button" className="btn btn-secondary btn-sm" onClick={onHide}>Close</button>
                    </div>
                </div>
            </div>
        </div>
    );
};

export default GenerationPermissionsModal;
