import React, { useState, useEffect } from 'react';
import api from '../../utils/api';
import { toast } from 'react-toastify';
import Swal from 'sweetalert2';

const TimetableHistoryModal = ({ show, onHide, selectedSession, selectedDepartment, onViewHistory, onDeactivated }) => {
    const [history, setHistory] = useState([]);
    const [loading, setLoading] = useState(false);
    const [deactivating, setDeactivating] = useState(false);

    // Pagination state
    const [currentPage, setCurrentPage] = useState(1);
    const itemsPerPage = 20;

    useEffect(() => {
        if (show && selectedSession && selectedDepartment) {
            fetchHistory();
        }
    }, [show, selectedSession, selectedDepartment]);

    const fetchHistory = async () => {
        setLoading(true);
        try {
            const timestamp = Date.now();
            const res = await api.get(`/timetable/history?session_id=${selectedSession}&department_id=${selectedDepartment}&_t=${timestamp}`);
            if (res.data.success) {
                setHistory(res.data.data);
                setCurrentPage(1);
            }
        } catch (error) {
            toast.error('Failed to load timetable history');
        } finally {
            setLoading(false);
        }
    };

    const handleDeactivate = async (record) => {
        const result = await Swal.fire({
            title: 'Deactivate Timetable?',
            html: `<p style="color:#374151;font-size:14px;">
                This will <strong>archive (deactivate)</strong> the currently active timetable 
                generated on <strong>${new Date(record.created_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true }).toUpperCase()}</strong>.
                <br/><br/>
                No active timetable will be set. You can re-activate any version from this history.
            </p>`,
            icon: 'warning',
            showCancelButton: true,
            confirmButtonColor: '#dc2626',
            cancelButtonColor: '#6b7280',
            confirmButtonText: 'Yes, Deactivate!',
            cancelButtonText: 'Cancel'
        });

        if (!result.isConfirmed) return;

        setDeactivating(true);
        try {
            const res = await api.post(`/timetable/deactivate/${record.batch_id}`);
            if (res.data.success) {
                toast.success('Timetable deactivated successfully.');
                await fetchHistory(); // Refresh the list
                if (onDeactivated) onDeactivated(); // Notify parent to refresh timetable view
            }
        } catch (error) {
            toast.error(error.response?.data?.message || 'Failed to deactivate timetable.');
        } finally {
            setDeactivating(false);
        }
    };

    if (!show) return null;

    const totalPages = Math.ceil(history.length / itemsPerPage);
    const startIndex = (currentPage - 1) * itemsPerPage;
    const paginatedHistory = history.slice(startIndex, startIndex + itemsPerPage);

    return (
        <div className="modal fade show" style={{ display: 'block', backgroundColor: 'rgba(0,0,0,0.5)' }} tabIndex="-1">
            <div className="modal-dialog modal-lg modal-dialog-centered">
                <div className="modal-content shadow">
                    <div className="modal-header border-bottom-0 bg-light">
                        <h5 className="modal-title fw-bold text-dark">Timetable Generation History</h5>
                        <button type="button" className="btn-close" onClick={onHide}></button>
                    </div>
                    <div className="modal-body p-4">
                        {loading ? (
                            <div className="text-center py-5">
                                <div className="spinner-border text-primary" role="status">
                                    <span className="visually-hidden">Loading...</span>
                                </div>
                                <p className="mt-2 text-muted">Loading history...</p>
                            </div>
                        ) : history.length === 0 ? (
                            <div className="text-center py-5 text-muted">
                                No generated timetables found in history.
                            </div>
                        ) : (
                            <div>
                                <div className="table-responsive">
                                    <table className="table table-hover align-middle">
                                        <thead className="table-light">
                                            <tr>
                                                <th>#</th>
                                                <th>Generation Date &amp; Time</th>
                                                <th>Status</th>
                                                <th>Entries Generated</th>
                                                <th>Actions</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {paginatedHistory.map((record, index) => (
                                                <tr
                                                    key={record.batch_id}
                                                    style={record.status === 'active' ? { background: 'rgba(16,185,129,0.04)', borderLeft: '3px solid #10b981' } : {}}
                                                >
                                                    <td>{startIndex + index + 1}</td>
                                                    <td className="fw-bold">
                                                        {new Date(record.created_at).toLocaleString('en-IN', {
                                                            timeZone: 'Asia/Kolkata',
                                                            day: '2-digit',
                                                            month: 'short',
                                                            year: 'numeric',
                                                            hour: '2-digit',
                                                            minute: '2-digit',
                                                            hour12: true
                                                        }).toUpperCase()}
                                                    </td>
                                                    <td>
                                                        {record.status === 'active' ? (
                                                            <span className="badge bg-success d-inline-flex align-items-center gap-1">
                                                                <i className="bi bi-circle-fill" style={{ fontSize: '8px' }}></i>
                                                                Active
                                                            </span>
                                                        ) : record.status === 'archived' ? (
                                                            <span className="badge bg-secondary">Archived</span>
                                                        ) : (
                                                            <span className="badge bg-dark">{record.status}</span>
                                                        )}
                                                    </td>
                                                    <td>{record.entry_count} slots</td>
                                                    <td>
                                                        <div className="d-flex gap-2 align-items-center flex-wrap">
                                                            {/* View Grid */}
                                                            <button
                                                                className="btn btn-outline-primary btn-sm"
                                                                onClick={() => {
                                                                    onViewHistory(record.batch_id, record.created_at);
                                                                    onHide();
                                                                }}
                                                            >
                                                                <i className="bi bi-eye-fill me-1"></i> View Grid
                                                            </button>

                                                            {/* Deactivate — only for active timetable */}
                                                            {record.status === 'active' && (
                                                                <button
                                                                    className="btn btn-outline-danger btn-sm d-flex align-items-center gap-1"
                                                                    onClick={() => handleDeactivate(record)}
                                                                    disabled={deactivating}
                                                                    title="Deactivate this timetable (set to Archived)"
                                                                >
                                                                    {deactivating ? (
                                                                        <span className="spinner-border spinner-border-sm"></span>
                                                                    ) : (
                                                                        <i className="bi bi-toggle2-off"></i>
                                                                    )}
                                                                    <span>Deactivate</span>
                                                                </button>
                                                            )}
                                                        </div>
                                                    </td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>

                                {/* Info banner if no active timetable */}
                                {!history.some(h => h.status === 'active') && (
                                    <div className="alert alert-warning border-0 d-flex align-items-center gap-2 mt-3 py-2 rounded-3" style={{ fontSize: '13px' }}>
                                        <i className="bi bi-exclamation-triangle-fill text-warning"></i>
                                        <span>No active timetable. Click <strong>"View Grid"</strong> on any archived entry and use <strong>"Activate"</strong> to restore it.</span>
                                    </div>
                                )}

                                {totalPages > 1 && (
                                    <div className="d-flex justify-content-between align-items-center mt-3">
                                        <span className="text-muted small">
                                            Showing {startIndex + 1} to {Math.min(startIndex + itemsPerPage, history.length)} of {history.length} entries
                                        </span>
                                        <nav>
                                            <ul className="pagination pagination-sm mb-0">
                                                <li className={`page-item ${currentPage === 1 ? 'disabled' : ''}`}>
                                                    <button className="page-link" onClick={() => setCurrentPage(prev => Math.max(prev - 1, 1))}>Previous</button>
                                                </li>
                                                {[...Array(totalPages)].map((_, i) => (
                                                    <li key={i + 1} className={`page-item ${currentPage === i + 1 ? 'active' : ''}`}>
                                                        <button className="page-link" onClick={() => setCurrentPage(i + 1)}>{i + 1}</button>
                                                    </li>
                                                ))}
                                                <li className={`page-item ${currentPage === totalPages ? 'disabled' : ''}`}>
                                                    <button className="page-link" onClick={() => setCurrentPage(prev => Math.min(prev + 1, totalPages))}>Next</button>
                                                </li>
                                            </ul>
                                        </nav>
                                    </div>
                                )}
                            </div>
                        )}
                    </div>
                    <div className="modal-footer border-top-0 bg-light">
                        <button type="button" className="btn btn-secondary" onClick={onHide}>Close</button>
                    </div>
                </div>
            </div>
        </div>
    );
};

export default TimetableHistoryModal;
