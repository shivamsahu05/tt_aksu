import React, { useState, useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import api from '../../utils/api';
import PageHeader from '../../components/common/PageHeader';
import InteractiveStatCard from '../../components/common/InteractiveStatCard';
import { useAuth } from '../../context/AuthContext';
import { formatTeacherClassLabel, renderTeacherRoomBadge } from '../../utils/roomDisplayUtils';

const toLocalDateStr = (d) => {
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
};

const matchesId = (a, b) => a != null && b != null && Number(a) === Number(b);

const isLabRow = (c) => {
    if (!c) return false;
    const aType = String(c.allocation_type || '').toLowerCase();
    const sType = String(c.subject_type || '').toLowerCase();
    return aType === 'lab' || Boolean(c.lab_group_id) || sType === 'lab' || sType === 'practical';
};

/**
 * Merges consecutive slots of the same lab session (or same slot across merged sections)
 * into a single clean row with full Start - End range (e.g. P6-P7, 13:20 - 15:00).
 */
const formatScheduleRows = (rawList) => {
    if (!Array.isArray(rawList) || rawList.length === 0) return [];
    const sorted = [...rawList].sort((a, b) => (Number(a.slot_order) || 0) - (Number(b.slot_order) || 0));

    // Step 1: Merge simultaneous merged-section entries into one row per (slot_order, subject_id, room_id)
    const slotMerged = [];
    for (const row of sorted) {
        const existing = slotMerged.find(x =>
            Number(x.slot_order) === Number(row.slot_order) &&
            Number(x.subject_id) === Number(row.subject_id) &&
            Number(x.room_id || 0) === Number(row.room_id || 0) &&
            Boolean(x.is_on_leave) === Boolean(row.is_on_leave) &&
            Number(x.replacement_teacher_id || 0) === Number(row.replacement_teacher_id || 0)
        );
        if (existing) {
            const label = formatTeacherClassLabel(row);
            if (label && !existing._classLabels.includes(label)) {
                existing._classLabels.push(label);
            }
        } else {
            const label = formatTeacherClassLabel(row);
            slotMerged.push({
                ...row,
                _classLabels: label ? [label] : [],
                _startSlot: Number(row.slot_order) || null,
                _endSlot: Number(row.slot_order) || null,
                _endTime: row.end_time || row.start_time,
                _periodCount: 1,
            });
        }
    }

    // Step 2: Merge consecutive Lab slots sharing the same lab_group_id (or consecutive same lab + room + section)
    const consolidated = [];
    for (const item of slotMerged) {
        const prev = consolidated[consolidated.length - 1];
        const prevIsLab = prev && isLabRow(prev);
        const curIsLab = isLabRow(item);
        const sameLabGroup = Boolean(prev?.lab_group_id && item.lab_group_id && prev.lab_group_id === item.lab_group_id);
        const sameConsecutiveLab =
            prevIsLab &&
            curIsLab &&
            Number(item._startSlot) === Number(prev._endSlot) + 1 &&
            Number(item.subject_id) === Number(prev.subject_id) &&
            Number(item.section_id) === Number(prev.section_id) &&
            Number(item.room_id || 0) === Number(prev.room_id || 0);

        if (prev && (sameLabGroup || sameConsecutiveLab) && Boolean(prev.is_on_leave) === Boolean(item.is_on_leave) && Number(prev.replacement_teacher_id || 0) === Number(item.replacement_teacher_id || 0)) {
            prev._endSlot = item._endSlot;
            prev._endTime = item._endTime || prev._endTime;
            prev._periodCount += 1;
        } else {
            consolidated.push(item);
        }
    }

    return consolidated;
};

const FacultyDashboard = () => {
    const { user } = useAuth();
    const [stats, setStats] = useState({ todaysClasses: [], tomorrowsClasses: [], activeSessionName: '' });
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

                setStats({
                    todaysClasses,
                    tomorrowsClasses,
                    todayHoliday,
                    tomorrowHoliday,
                    activeSessionName: activeSession?.name || ''
                });
            } catch (error) {
                console.error(error);
            } finally {
                setLoading(false);
            }
        };
        fetchStats();
    }, [user]);

    const renderClassTable = (rawClasses, title, subtitleBadge, iconClass, iconTheme, emptyMessage, sectionRef) => {
        const classes = formatScheduleRows(rawClasses);
        return (
            <div ref={sectionRef} className="card shadow-sm rounded-4 overflow-hidden mb-4 faculty-section-card">
                <div className="card-header py-3 px-4 d-flex flex-wrap justify-content-between align-items-center gap-2 faculty-section-header">
                    <div className="d-flex align-items-center gap-3">
                        <span
                            className="d-inline-flex align-items-center justify-content-center faculty-section-icon"
                            style={{ background: iconTheme.gradient, boxShadow: `0 6px 16px ${iconTheme.shadow}`, color: '#ffffff' }}
                        >
                            <i className={`bi ${iconClass}`}></i>
                        </span>
                        <div>
                            <h6 className="mb-0 fw-bold text-dark">{title}</h6>
                            <small className="faculty-subtext">
                                {classes.length > 0
                                    ? `${classes.length} session${classes.length > 1 ? 's' : ''} (${rawClasses.length} period${rawClasses.length > 1 ? 's' : ''})`
                                    : 'No active classes'}
                            </small>
                        </div>
                    </div>
                    {subtitleBadge && (
                        <span className="badge bg-light text-dark border px-3 py-2 fw-semibold" style={{ fontSize: '0.78rem' }}>
                            {subtitleBadge}
                        </span>
                    )}
                </div>

                <div className="card-body p-0">
                    {classes.length > 0 ? (
                        <div className="table-responsive">
                            <table className="table table-bordered table-hover align-middle mb-0 faculty-dash-table">
                                <thead>
                                    <tr>
                                        <th style={{ width: '90px' }} className="text-center">Period</th>
                                        <th style={{ width: '155px' }}>Time Slot</th>
                                        <th style={{ minWidth: '185px' }}>Class &amp; Dept</th>
                                        <th style={{ minWidth: '240px' }}>Subject</th>
                                        <th style={{ width: '165px' }} className="text-center">Room &amp; Block</th>
                                        <th style={{ width: '170px' }} className="text-center">Status</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {classes.map((c, idx) => {
                                        const isSubbing = matchesId(c.replacement_teacher_id, effectiveTeacherId);
                                        const isOnLeave = c.is_on_leave && matchesId(c.teacher_id, effectiveTeacherId);
                                        const isLab = isLabRow(c);
                                        const isOnline = Number(c.is_online) === 1;
                                        const periodLabel = c._startSlot
                                            ? (c._endSlot && c._endSlot !== c._startSlot ? `P${c._startSlot}–P${c._endSlot}` : `P${c._startSlot}`)
                                            : `#${idx + 1}`;
                                        const startStr = c.start_time ? String(c.start_time).substring(0, 5) : '--:--';
                                        const endStr = c._endTime ? String(c._endTime).substring(0, 5) : '';
                                        const timeRange = endStr && endStr !== startStr ? `${startStr} - ${endStr}` : startStr;
                                        const classLabel = c._classLabels.length > 1
                                            ? c._classLabels.join(' & ')
                                            : (c._classLabels[0] || c.program_name || 'N/A');

                                        return (
                                            <tr key={`${c.id}_${idx}`} className={isLab ? 'faculty-lab-row' : ''}>
                                                <td className="text-center fw-bold">
                                                    <span className={`badge rounded-pill px-2 py-1 ${isLab ? 'faculty-pill-lab' : 'faculty-pill-theory'}`}>
                                                        {periodLabel}
                                                    </span>
                                                </td>
                                                <td className="fw-bold text-primary text-nowrap">
                                                    <i className="bi bi-clock me-1 faculty-subtext" style={{ fontSize: '0.82rem' }}></i>
                                                    {timeRange}
                                                </td>
                                                <td>
                                                    <div className="fw-semibold text-dark">{classLabel}</div>
                                                    {c.department_code && (
                                                        <span className="badge bg-light text-dark border mt-1" style={{ fontSize: '0.68rem' }}>
                                                            {c.department_code}
                                                        </span>
                                                    )}
                                                </td>
                                                <td>
                                                    <div className="fw-semibold text-dark d-flex flex-wrap align-items-center gap-2">
                                                        <span>{c.subject_name || c.subject_code}</span>
                                                        <span
                                                            className={`badge px-2 py-1 ${isLab ? 'faculty-pill-lab' : 'faculty-pill-theory'}`}
                                                            style={{ fontSize: '0.68rem' }}
                                                        >
                                                            {isLab ? 'LAB' : 'THEORY'}
                                                        </span>
                                                        {isOnline && (
                                                            <span className="badge bg-primary text-white" style={{ fontSize: '0.68rem' }}>
                                                                <i className="bi bi-wifi me-1"></i>ONLINE
                                                            </span>
                                                        )}
                                                    </div>
                                                    {c.subject_code && c.subject_name && c.subject_code !== c.subject_name && (
                                                        <div className="small text-muted mt-1">{c.subject_code}</div>
                                                    )}
                                                </td>
                                                <td className="text-center fw-semibold">
                                                    {c.room_number
                                                        ? renderTeacherRoomBadge(c)
                                                        : (isOnline
                                                            ? <span className="badge bg-primary bg-opacity-10 text-primary border border-primary border-opacity-25">Online</span>
                                                            : <span className="text-muted">—</span>)}
                                                </td>
                                                <td className="text-center">
                                                    {isSubbing ? (
                                                        <span className="badge bg-info text-dark px-2 py-1">Substitute for {c.teacher_name}</span>
                                                    ) : isOnLeave ? (
                                                        c.replacement_teacher_name
                                                            ? <span className="badge bg-warning text-dark px-2 py-1">Engaged by {c.replacement_teacher_name}</span>
                                                            : <span className="badge bg-danger px-2 py-1">On Leave (No Sub)</span>
                                                    ) : (
                                                        <span className="badge bg-success bg-opacity-10 text-success border border-success border-opacity-25 px-2 py-1">
                                                            <i className="bi bi-check-circle-fill me-1" style={{ fontSize: '0.7rem' }}></i>Regular
                                                        </span>
                                                    )}
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                    ) : (
                        <div className="text-center py-5 text-muted px-3">
                            <i className="bi bi-calendar-check fs-1 text-success opacity-50 mb-3 d-block"></i>
                            <p className="mb-0 fw-medium">{emptyMessage}</p>
                        </div>
                    )}
                </div>
            </div>
        );
    };

    const todaySectionRef = useRef(null);
    const tomorrowSectionRef = useRef(null);

    if (loading) return <div className="text-center p-5"><div className="spinner-border text-primary"></div></div>;

    const todayStr = new Intl.DateTimeFormat('en-IN', { weekday: 'long', day: '2-digit', month: 'short' }).format(new Date());
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    const tomorrowStr = new Intl.DateTimeFormat('en-IN', { weekday: 'long', day: '2-digit', month: 'short' }).format(tomorrow);

    const todaySessionsCount = formatScheduleRows(stats.todaysClasses).length;
    const tomorrowSessionsCount = formatScheduleRows(stats.tomorrowsClasses).length;

    return (
        <div className="faculty-dashboard-page">
            <style>{`
                .faculty-dashboard-page .faculty-section-card {
                    border: 1px solid #cbd5e1;
                    background-color: #ffffff;
                }
                .faculty-dashboard-page .faculty-section-header {
                    background-color: #ffffff;
                    border-bottom: 2px solid #e2e8f0;
                }
                .faculty-dashboard-page .faculty-section-icon {
                    width: 40px;
                    height: 40px;
                    border-radius: 12px;
                    font-size: 1.05rem;
                    transition: transform 250ms ease;
                }
                .faculty-dashboard-page .faculty-section-header:hover .faculty-section-icon {
                    transform: scale(1.07) rotate(-3deg);
                }
                .faculty-dashboard-page .faculty-subtext {
                    color: #64748b;
                }
                .faculty-dashboard-page .faculty-pill-lab {
                    background-color: #ccfbf1;
                    color: #065f46;
                    border: 1px solid #14b8a6;
                }
                .faculty-dashboard-page .faculty-pill-theory {
                    background-color: #e0e7ff;
                    color: #3730a3;
                    border: 1px solid #a5b4fc;
                }
                .faculty-dash-table {
                    border-collapse: collapse !important;
                }
                .faculty-dash-table thead th {
                    background-color: #f1f5f9 !important;
                    color: #1e293b !important;
                    font-size: 0.78rem !important;
                    font-weight: 700 !important;
                    text-transform: uppercase;
                    letter-spacing: 0.04em;
                    border: 1px solid #cbd5e1 !important;
                    border-bottom: 2px solid #64748b !important;
                    padding: 12px 14px !important;
                }
                .faculty-dash-table tbody td {
                    border: 1px solid #cbd5e1 !important;
                    padding: 12px 14px !important;
                    vertical-align: middle;
                }
                .faculty-dash-table tbody tr.faculty-lab-row td {
                    background-color: #f0fdfa !important;
                }
                .faculty-dash-table tbody tr:hover td {
                    background-color: #f8fafc !important;
                }
                .faculty-dash-table tbody tr.faculty-lab-row:hover td {
                    background-color: #e6fffa !important;
                }
                [data-theme="dark"] .faculty-dashboard-page .faculty-section-card {
                    border-color: var(--app-border) !important;
                    background-color: var(--app-surface) !important;
                }
                [data-theme="dark"] .faculty-dashboard-page .faculty-section-header {
                    background-color: var(--app-surface) !important;
                    border-bottom-color: var(--app-border) !important;
                }
                [data-theme="dark"] .faculty-dashboard-page .faculty-subtext {
                    color: #94a3b8 !important;
                }
                [data-theme="dark"] .faculty-dashboard-page .faculty-pill-lab {
                    background-color: rgba(20, 184, 166, 0.22);
                    color: #5eead4;
                    border-color: rgba(45, 212, 191, 0.45);
                }
                [data-theme="dark"] .faculty-dashboard-page .faculty-pill-theory {
                    background-color: rgba(99, 102, 241, 0.22);
                    color: #c7d2fe;
                    border-color: rgba(129, 140, 248, 0.45);
                }
                [data-theme="dark"] .faculty-dash-table thead th {
                    background-color: #1a2235 !important;
                    color: #e2e8f0 !important;
                    border-color: rgba(148, 163, 184, 0.25) !important;
                    border-bottom-color: rgba(148, 163, 184, 0.45) !important;
                }
                [data-theme="dark"] .faculty-dash-table tbody td {
                    border-color: rgba(148, 163, 184, 0.22) !important;
                    background-color: #111827 !important;
                    color: #e2e8f0 !important;
                }
                [data-theme="dark"] .faculty-dash-table tbody tr.faculty-lab-row td {
                    background-color: rgba(20, 184, 166, 0.11) !important;
                }
                [data-theme="dark"] .faculty-dash-table tbody tr:hover td {
                    background-color: rgba(255, 255, 255, 0.04) !important;
                }
                [data-theme="dark"] .faculty-dash-table tbody tr.faculty-lab-row:hover td {
                    background-color: rgba(20, 184, 166, 0.19) !important;
                }
                [data-theme="dark"] .faculty-dashboard-page .badge.bg-warning {
                    color: #111827 !important;
                }
            `}</style>

            <PageHeader
                title={user?.full_name || user?.name || user?.username}
                subtitle={
                    <>
                        <span className="fw-semibold text-primary">@{user?.username}</span>
                        <span className="faculty-subtext ms-2">| Faculty Portal</span>
                        {stats.activeSessionName && (
                            <span className="badge bg-primary bg-opacity-10 text-primary border border-primary border-opacity-25 ms-2">
                                Session: {stats.activeSessionName}
                            </span>
                        )}
                    </>
                }
                icon="bi-person-workspace"
                rightContent={
                    <div className="d-flex flex-wrap gap-2">
                        <Link to="/faculty/timetable" className="btn btn-outline-primary btn-sm fw-semibold">
                            <i className="bi bi-calendar3 me-1"></i> Full Timetable
                        </Link>
                        <Link to="/faculty/leaves" className="btn btn-primary btn-sm fw-semibold">
                            <i className="bi bi-calendar-minus me-1"></i> Apply Leave
                        </Link>
                    </div>
                }
            />

            {/* Admin-Style Interactive Summary Cards */}
            <div className="row g-3 mb-4">
                <div className="col-12 col-sm-6 col-lg-4">
                    <InteractiveStatCard
                        icon="bi-calendar-day-fill"
                        label="Today's Classes"
                        value={todaySessionsCount}
                        valueSuffix={`(${stats.todaysClasses.length} periods)`}
                        sub={stats.todayHoliday ? `Holiday: ${stats.todayHoliday.name}` : `${todayStr} • Click to view`}
                        gradient="linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%)"
                        shadow="rgba(99, 102, 241, 0.30)"
                        dotColor={stats.todayHoliday ? '#f59e0b' : '#818cf8'}
                        onClick={() => todaySectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
                    />
                </div>
                <div className="col-12 col-sm-6 col-lg-4">
                    <InteractiveStatCard
                        icon="bi-calendar-plus-fill"
                        label="Tomorrow's Classes"
                        value={tomorrowSessionsCount}
                        valueSuffix={`(${stats.tomorrowsClasses.length} periods)`}
                        sub={stats.tomorrowHoliday ? `Holiday: ${stats.tomorrowHoliday.name}` : `${tomorrowStr} • Click to view`}
                        gradient="linear-gradient(135deg, #14b8a6 0%, #2dd4bf 100%)"
                        shadow="rgba(20, 184, 166, 0.30)"
                        dotColor={stats.tomorrowHoliday ? '#f59e0b' : '#2dd4bf'}
                        onClick={() => tomorrowSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
                    />
                </div>
                <div className="col-12 col-lg-4">
                    <InteractiveStatCard
                        icon="bi-mortarboard-fill"
                        label="Academic Session"
                        value={stats.activeSessionName || 'Current Session'}
                        valueFontSize="24px"
                        sub="Active University Schedule"
                        gradient="linear-gradient(135deg, #10b981 0%, #34d399 100%)"
                        shadow="rgba(16, 185, 129, 0.30)"
                        dotColor="var(--success)"
                    />
                </div>
            </div>

            <div className="row g-4">
                <div className="col-12">
                    {renderClassTable(
                        stats.todaysClasses,
                        `My Classes Today`,
                        todayStr,
                        'bi-calendar2-week-fill',
                        { gradient: 'linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%)', shadow: 'rgba(99, 102, 241, 0.30)' },
                        stats.todayHoliday ? `Official Holiday: ${stats.todayHoliday.name} (No classes scheduled today)` : 'You have no classes scheduled for today.',
                        todaySectionRef
                    )}
                </div>
                <div className="col-12">
                    {renderClassTable(
                        stats.tomorrowsClasses,
                        `My Classes Tomorrow`,
                        tomorrowStr,
                        'bi-calendar2-event-fill',
                        { gradient: 'linear-gradient(135deg, #14b8a6 0%, #2dd4bf 100%)', shadow: 'rgba(20, 184, 166, 0.30)' },
                        stats.tomorrowHoliday ? `Official Holiday: ${stats.tomorrowHoliday.name} (No classes scheduled tomorrow)` : 'You have no classes scheduled for tomorrow.',
                        tomorrowSectionRef
                    )}
                </div>
            </div>
        </div>
    );
};

export default FacultyDashboard;
