import React, { useState, useEffect } from 'react';
import api from '../../utils/api';
import PageHeader from '../../components/common/PageHeader';
import { useAuth } from '../../context/AuthContext';

const toLocalDateStr = (d) => {
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
};

const matchesId = (a, b) => a != null && b != null && Number(a) === Number(b);

const FacultyDashboard = () => {
    const { user } = useAuth();
    const [stats, setStats] = useState({ todaysClasses: [], tomorrowsClasses: [] });
    const [effectiveTeacherId, setEffectiveTeacherId] = useState(user?.teacher_id || null);
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        const fetchStats = async () => {
            try {
                let myTeacherId = user?.teacher_id || null;
                if (!myTeacherId && user?.username) {
                    const tRes = await api.get('/teachers?limit=1000').catch(() => ({ data: { success: false } }));
                    const tList = tRes.data?.data || [];
                    const normName = String(user.full_name || user.username).replace(/\s+/g, ' ').trim().toLowerCase();
                    const found = tList.find(t =>
                        String(t.full_name || '').replace(/\s+/g, ' ').trim().toLowerCase() === normName ||
                        (user.mobile && t.mobile && String(t.mobile).trim() === String(user.mobile).trim())
                    );
                    if (found) myTeacherId = found.id;
                }
                setEffectiveTeacherId(myTeacherId);

                const sessionRes = await api.get('/sessions');
                const activeSession = sessionRes.data.data?.find(s => s.is_active);
                let todaysClasses = [];
                let tomorrowsClasses = [];
                let todayHoliday = null;
                let tomorrowHoliday = null;

                if (activeSession) {
                    const today = new Date();
                    const tomorrow = new Date(today);
                    tomorrow.setDate(tomorrow.getDate() + 1);

                    const todayStr = toLocalDateStr(today);
                    const tomorrowStr = toLocalDateStr(tomorrow);

                    const [ttToday, ttTomorrow] = await Promise.all([
                        api.get(`/timetable/daily?session_id=${activeSession.id}&date=${todayStr}`).catch(() => ({ data: { success: false } })),
                        api.get(`/timetable/daily?session_id=${activeSession.id}&date=${tomorrowStr}`).catch(() => ({ data: { success: false } }))
                    ]);

                    if (ttToday.data.success) {
                        if (myTeacherId) {
                            todaysClasses = (ttToday.data.data || []).filter(c =>
                                matchesId(c.teacher_id, myTeacherId) || matchesId(c.replacement_teacher_id, myTeacherId)
                            );
                        }
                        if (ttToday.data.is_holiday) todayHoliday = ttToday.data.holiday;
                    }
                    if (ttTomorrow.data.success) {
                        if (myTeacherId) {
                            tomorrowsClasses = (ttTomorrow.data.data || []).filter(c =>
                                matchesId(c.teacher_id, myTeacherId) || matchesId(c.replacement_teacher_id, myTeacherId)
                            );
                        }
                        if (ttTomorrow.data.is_holiday) tomorrowHoliday = ttTomorrow.data.holiday;
                    }
                }
                
                setStats({ todaysClasses, tomorrowsClasses, todayHoliday, tomorrowHoliday });
            } catch (error) {
                console.error(error);
            } finally {
                setLoading(false);
            }
        };
        fetchStats();
    }, [user]);

    const renderClassTable = (classes, title, emptyMessage) => (
        <div className="card border-0 shadow-sm rounded-4 h-100 mb-4">
            <div className="card-header bg-white border-bottom-0 py-3 px-4">
                <h6 className="mb-0 fw-bold">{title}</h6>
            </div>
            <div className="card-body px-4 pt-0">
                {classes.length > 0 ? (
                    <div className="table-responsive">
                        <table className="table table-hover align-middle">
                            <thead className="table-light">
                                <tr>
                                    <th>Time</th>
                                    <th>Class</th>
                                    <th>Subject</th>
                                    <th>Room</th>
                                    <th>Status</th>
                                </tr>
                            </thead>
                            <tbody>
                                {classes.map(c => {
                                    const sectionFormat = (c.total_sections === 1 && c.section_name === 'A') ? '' : `(${c.section_name})`;
                                    const isSubbing = matchesId(c.replacement_teacher_id, effectiveTeacherId);
                                    const isOnLeave = c.is_on_leave && matchesId(c.teacher_id, effectiveTeacherId);
                                    
                                    return (
                                        <tr key={c.id}>
                                            <td className="fw-semibold text-primary">{c.start_time.substring(0,5)}</td>
                                            <td>{c.program_name} {sectionFormat}</td>
                                            <td>{c.subject_name || c.subject_code}</td>
                                            <td><span className="badge bg-light text-dark border">{c.room_number}</span></td>
                                            <td>
                                                {isSubbing ? (
                                                    <span className="badge bg-info">Substitute for {c.teacher_name}</span>
                                                ) : isOnLeave ? (
                                                    c.replacement_teacher_name ? 
                                                    <span className="badge bg-warning text-dark">Engaged by {c.replacement_teacher_name}</span> :
                                                    <span className="badge bg-danger">On Leave (No Sub)</span>
                                                ) : (
                                                    <span className="badge bg-success bg-opacity-10 text-success border border-success border-opacity-25">Regular</span>
                                                )}
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                ) : (
                    <div className="text-center py-5 text-muted">
                        <i className="bi bi-calendar-check fs-1 text-success opacity-50 mb-3 d-block"></i>
                        <p className="mb-0">{emptyMessage}</p>
                    </div>
                )}
            </div>
        </div>
    );

    if (loading) return <div className="text-center p-5"><div className="spinner-border text-primary"></div></div>;

    const todayStr = new Intl.DateTimeFormat('en-IN', { weekday: 'long', day: '2-digit', month: 'short' }).format(new Date());
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    const tomorrowStr = new Intl.DateTimeFormat('en-IN', { weekday: 'long', day: '2-digit', month: 'short' }).format(tomorrow);

    return (
        <div>
            <PageHeader 
                title={user?.full_name || user?.name || user?.username} 
                subtitle={
                    <>
                        <span className="fw-semibold text-primary">@{user?.username}</span> 
                        <span className="text-muted ms-2">| Faculty Portal</span>
                    </>
                } 
                icon="bi-person-workspace" 
            />
            
            <div className="row g-4">
                <div className="col-12">
                    {renderClassTable(
                        stats.todaysClasses, 
                        `My Classes Today (${todayStr})`, 
                        stats.todayHoliday ? `🏖️ Official Holiday: ${stats.todayHoliday.name} (No classes scheduled today)` : "You have no classes scheduled for today."
                    )}
                </div>
                <div className="col-12">
                    {renderClassTable(
                        stats.tomorrowsClasses, 
                        `My Classes Tomorrow (${tomorrowStr})`, 
                        stats.tomorrowHoliday ? `🏖️ Official Holiday: ${stats.tomorrowHoliday.name} (No classes scheduled tomorrow)` : "You have no classes scheduled for tomorrow."
                    )}
                </div>
            </div>
        </div>
    );
};

export default FacultyDashboard;
