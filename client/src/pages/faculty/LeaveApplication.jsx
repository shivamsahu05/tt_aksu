import React, { useState, useEffect } from 'react';
import api from '../../utils/api';
import PageHeader from '../../components/common/PageHeader';
import { toast } from 'react-toastify';
import FormModal from '../../components/common/FormModal';
import { getLeavePeriodTag, formatAppliedOn, formatLeaveRange } from '../../utils/leaveDisplayUtils';

const LeaveApplication = () => {
    const [leaves, setLeaves] = useState([]);
    const [loading, setLoading] = useState(true);
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [formData, setFormData] = useState({ leave_start: '', leave_end: '', reason: '' });

    const fetchLeaves = async () => {
        try {
            setLoading(true);
            const res = await api.get('/leaves?my_leaves=1');
            if (res.data.success) setLeaves(res.data.data);
        } catch {
            toast.error('Failed to fetch leaves');
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => { fetchLeaves(); }, []);

    const handleChange = (e) => setFormData({ ...formData, [e.target.name]: e.target.value });

    const setQuickDate = (offset) => {
        const d = new Date();
        d.setDate(d.getDate() + offset);
        const dateStr = d.toISOString().split('T')[0];
        setFormData(prev => ({ ...prev, leave_start: dateStr, leave_end: dateStr }));
    };

    const handleSubmit = async (e) => {
        e.preventDefault();
        setIsSubmitting(true);
        try {
            const res = await api.post('/leaves', { ...formData, self_apply: true });
            if (res.data.success) {
                toast.success(res.data.message || 'Leave applied successfully');
                setIsModalOpen(false);
                setFormData({ leave_start: '', leave_end: '', reason: '' });
                fetchLeaves();
            }
        } catch (error) {
            toast.error(error.response?.data?.message || 'Failed to apply leave');
        } finally {
            setIsSubmitting(false);
        }
    };

    const todayOrTomorrowCount = leaves.filter(l => Boolean(getLeavePeriodTag(l))).length;

    return (
        <div>
            <PageHeader
                title="Apply Leave"
                subtitle="Apply for leave and view your recorded leaves"
                icon="bi-calendar-minus-fill"
                actionButton={{ label: 'Apply Leave', icon: 'bi-plus-lg', onClick: () => setIsModalOpen(true) }}
            />

            {/* Summary */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gap: '12px', marginBottom: '24px' }}>
                {[
                    { label: 'Total Recorded Leaves', value: leaves.length },
                    { label: 'Active (Today / Tomorrow)', value: todayOrTomorrowCount },
                ].map(card => (
                    <div key={card.label} className="stat-card">
                        <div className="stat-card-label">{card.label}</div>
                        <div className="stat-card-value">{card.value}</div>
                    </div>
                ))}
            </div>

            {/* Leave History */}
            <div style={{
                background: 'var(--app-surface)',
                border: '1px solid var(--app-border)',
                borderRadius: 'var(--radius-lg)',
                boxShadow: 'var(--shadow-sm)',
                overflow: 'hidden'
            }}>
                <div style={{ padding: '14px 20px', borderBottom: '1px solid var(--app-border-2)' }}>
                    <div style={{ fontFamily: 'Outfit, sans-serif', fontWeight: 700, fontSize: '15px', color: 'var(--text-primary)' }}>Leave History</div>
                </div>

                {loading ? (
                    <div style={{ padding: '40px', textAlign: 'center' }}>
                        <div style={{ width: '32px', height: '32px', border: '3px solid var(--app-border)', borderTopColor: 'var(--primary-600)', borderRadius: '50%', animation: 'spin 0.7s linear infinite', margin: '0 auto' }}/>
                        <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
                    </div>
                ) : leaves.length === 0 ? (
                    <div className="empty-state">
                        <div className="empty-state-icon"><i className="bi bi-calendar-x"/></div>
                        <div className="empty-state-title">No leave requests</div>
                        <p className="empty-state-text">You have not applied for any leave yet.</p>
                    </div>
                ) : (
                    <div style={{ overflowX: 'auto' }}>
                        <table className="table table-hover" style={{ marginBottom: 0 }}>
                            <thead>
                                <tr>
                                    <th style={{ paddingLeft: '20px' }}>Leave Period</th>
                                    <th>Applied On</th>
                                    <th>Reason</th>
                                </tr>
                            </thead>
                            <tbody>
                                {leaves.map(leave => {
                                    const dayTag = getLeavePeriodTag(leave);
                                    return (
                                        <tr key={leave.id}>
                                            <td style={{ paddingLeft: '20px' }}>
                                                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                                                    <span style={{ fontWeight: 600, fontSize: '13.5px', color: 'var(--text-primary)' }}>
                                                        {formatLeaveRange(leave.leave_start, leave.leave_end)}
                                                    </span>
                                                    {dayTag && (
                                                        <span style={{
                                                            fontSize: '10.5px', fontWeight: 700, padding: '2px 7px', borderRadius: '999px',
                                                            background: dayTag.bg, color: dayTag.color, border: `1px solid ${dayTag.border}`,
                                                        }}>
                                                            {dayTag.label}
                                                        </span>
                                                    )}
                                                </div>
                                            </td>
                                            <td style={{ fontSize: '13px', color: 'var(--text-secondary)' }}>
                                                {formatAppliedOn(leave.applied_at)}
                                            </td>
                                            <td style={{ maxWidth: '300px', fontSize: '13px', color: 'var(--text-secondary)' }}>
                                                <div style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                                    {leave.reason || <span style={{ color: 'var(--text-muted)', fontStyle: 'italic' }}>No reason</span>}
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

            <FormModal
                show={isModalOpen}
                title="Apply for Leave"
                onClose={() => setIsModalOpen(false)}
                onSubmit={handleSubmit}
                isSubmitting={isSubmitting}
                submitLabel="Submit Leave"
            >
                <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                    <div style={{
                        display: 'flex', gap: '8px', padding: '10px 12px',
                        background: 'var(--info-light)', border: '1px solid rgba(59,130,246,0.2)',
                        borderRadius: 'var(--radius-sm)', fontSize: '12.5px', color: 'var(--info-dark)'
                    }}>
                        <i className="bi bi-info-circle" style={{ marginTop: '1px', flexShrink: 0 }}/>
                        Your leave is recorded directly and immediately visible to your Department Admin (HOD) and Super Admin.
                    </div>

                    <div className="d-flex justify-content-between align-items-center">
                        <span className="small fw-semibold text-muted">Quick Select:</span>
                        <div className="btn-group btn-group-sm">
                            <button type="button" className="btn btn-outline-primary" onClick={() => setQuickDate(0)}>Today</button>
                            <button type="button" className="btn btn-outline-primary" onClick={() => setQuickDate(1)}>Tomorrow</button>
                            <button type="button" className="btn btn-outline-secondary" onClick={() => setQuickDate(2)}>Day After</button>
                        </div>
                    </div>

                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                        <div>
                            <label className="form-label">Start Date <span style={{ color: 'var(--danger)' }}>*</span></label>
                            <input
                                type="date"
                                className="form-control"
                                name="leave_start"
                                value={formData.leave_start}
                                onChange={handleChange}
                                required
                            />
                        </div>
                        <div>
                            <label className="form-label">End Date <span style={{ color: 'var(--danger)' }}>*</span></label>
                            <input
                                type="date"
                                className="form-control"
                                name="leave_end"
                                value={formData.leave_end}
                                onChange={handleChange}
                                required
                            />
                        </div>
                    </div>

                    <div>
                        <label className="form-label">
                            Reason <span style={{ color: 'var(--text-muted)', fontWeight: 400, fontSize: '12px' }}>(optional)</span>
                        </label>
                        <textarea
                            className="form-control"
                            name="reason"
                            rows="4"
                            placeholder="Describe the reason for your leave..."
                            value={formData.reason}
                            onChange={handleChange}
                            style={{ resize: 'none' }}
                        />
                    </div>
                </div>
            </FormModal>
        </div>
    );
};

export default LeaveApplication;
