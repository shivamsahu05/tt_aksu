import React, { useState, useEffect } from 'react';
import api from '../../utils/api';
import PageHeader from '../../components/common/PageHeader';
import { toast } from 'react-toastify';
import { useAuth } from '../../context/AuthContext';

const SettingsSection = ({ title, description, children, icon, accentColor }) => (
    <div style={{
        background: 'var(--app-surface)',
        border: '1px solid var(--app-border)',
        borderRadius: 'var(--radius-lg)',
        boxShadow: 'var(--shadow-sm)',
        marginBottom: '16px',
        overflow: 'hidden'
    }}>
        <div style={{ padding: '16px 20px', borderBottom: '1px solid var(--app-border-2)', display: 'flex', alignItems: 'center', gap: '10px' }}>
            {icon && (
                <div style={{
                    width: '32px', height: '32px', borderRadius: '8px',
                    background: accentColor ? `${accentColor}18` : 'var(--primary-light)',
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    color: accentColor || 'var(--primary)', fontSize: '15px', flexShrink: 0
                }}>
                    <i className={`bi bi-${icon}`} />
                </div>
            )}
            <div>
                <div style={{ fontFamily: 'Outfit, sans-serif', fontWeight: 700, fontSize: '15px', color: 'var(--text-primary)' }}>{title}</div>
                {description && <div style={{ fontSize: '12.5px', color: 'var(--text-muted)', marginTop: '2px' }}>{description}</div>}
            </div>
        </div>
        <div style={{ padding: '20px' }}>
            {children}
        </div>
    </div>
);

const InfoBanner = ({ children, type = 'warning' }) => {
    const colors = {
        warning: { bg: 'var(--warning-light)', border: 'rgba(245,158,11,0.25)', text: 'var(--warning-dark)', icon: 'info-circle-fill' },
        success: { bg: 'rgba(34,197,94,0.08)', border: 'rgba(34,197,94,0.25)', text: '#16a34a', icon: 'check-circle-fill' },
        danger: { bg: 'rgba(239,68,68,0.07)', border: 'rgba(239,68,68,0.25)', text: '#dc2626', icon: 'exclamation-triangle-fill' },
        info: { bg: 'rgba(99,102,241,0.08)', border: 'rgba(99,102,241,0.25)', text: '#4f46e5', icon: 'info-circle-fill' },
    };
    const c = colors[type];
    return (
        <div style={{ display: 'flex', gap: '8px', padding: '10px 12px', marginTop: '8px', background: c.bg, border: `1px solid ${c.border}`, borderRadius: 'var(--radius-sm)', fontSize: '12.5px', color: c.text }}>
            <i className={`bi bi-${c.icon}`} style={{ marginTop: '1px', flexShrink: 0 }} />
            <div>{children}</div>
        </div>
    );
};

const formatDateTime = (dateString) => {
    if (!dateString) return '—';
    try {
        const d = new Date(dateString);
        return d.toLocaleString('en-IN', {
            day: '2-digit',
            month: 'short',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
            hour12: true
        });
    } catch {
        return dateString;
    }
};

const renderMessageTypeBadge = (type) => {
    switch (type) {
        case 'PRE_CLASS_ALERT':
            return <span className="badge" style={{ background: 'rgba(59, 130, 246, 0.12)', color: '#2563eb', border: '1px solid rgba(59, 130, 246, 0.25)', fontWeight: 600 }}><i className="bi bi-clock-history me-1" />10-Min Pre-Class</span>;
        case 'SUBSTITUTION_ALERT':
            return <span className="badge" style={{ background: 'rgba(147, 51, 234, 0.12)', color: '#7c3aed', border: '1px solid rgba(147, 51, 234, 0.25)', fontWeight: 600 }}><i className="bi bi-person-fill-gear me-1" />Substituted Class</span>;
        case 'OTP':
            return <span className="badge" style={{ background: 'rgba(245, 158, 11, 0.12)', color: '#d97706', border: '1px solid rgba(245, 158, 11, 0.25)', fontWeight: 600 }}><i className="bi bi-shield-lock-fill me-1" />Login OTP</span>;
        case 'DAILY_SCHEDULE':
            return <span className="badge" style={{ background: 'rgba(16, 185, 129, 0.12)', color: '#059669', border: '1px solid rgba(16, 185, 129, 0.25)', fontWeight: 600 }}><i className="bi bi-calendar3 me-1" />Daily Schedule</span>;
        default:
            return <span className="badge bg-secondary">{type || 'General'}</span>;
    }
};

const renderStatusBadge = (status) => {
    switch (status) {
        case 'DELIVERED':
        case 'SENT':
            return <span className="badge" style={{ background: 'rgba(34, 197, 94, 0.12)', color: '#16a34a', border: '1px solid rgba(34, 197, 94, 0.25)', fontWeight: 600 }}><i className="bi bi-check-circle-fill me-1" />Delivered</span>;
        case 'FAILED':
            return <span className="badge" style={{ background: 'rgba(239, 68, 68, 0.12)', color: '#dc2626', border: '1px solid rgba(239, 68, 68, 0.25)', fontWeight: 600 }}><i className="bi bi-x-circle-fill me-1" />Failed</span>;
        case 'INVALID_NUMBER':
            return <span className="badge" style={{ background: 'rgba(245, 158, 11, 0.15)', color: '#b45309', border: '1px solid rgba(245, 158, 11, 0.3)', fontWeight: 600 }}><i className="bi bi-telephone-x-fill me-1" />Invalid Number</span>;
        default:
            return <span className="badge bg-light text-dark">{status}</span>;
    }
};

const Settings = () => {
    const { systemStatus, refreshSystemStatus } = useAuth();
    const [activeTab, setActiveTab] = useState('general'); // 'general' | 'sms'

    const [settings, setSettings] = useState({
        college_name: '',
        academic_year: '',
        default_theme: 'light',
        email_notifications: 'enabled',
        sms_notifications: 'enabled',
        whatsapp_notifications: 'enabled',
        auth_sms_otp: 'enabled',
        auth_email_otp: 'enabled',
        auth_whatsapp_otp: 'disabled',
        pre_class_sms_alerts: 'disabled',
        pre_class_whatsapp_alerts: 'disabled',
        new_timetable_email_alerts: 'enabled',
        maintenance_mode: 'disabled',
        maintenance_roles: 'FACULTY,DEPARTMENT_ADMIN',
        maintenance_title: 'Portal & Timetable Under Scheduled Work',
        maintenance_message: 'We are currently performing scheduled server & timetable maintenance. Your saved data and timetables are completely safe.',
        maintenance_eta: '30 Minutes'
    });
    const [smtpInfo, setSmtpInfo] = useState({ configured: false, host: '', user: '', port: '587' });
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [isAnalyzing, setIsAnalyzing] = useState(false);
    const [analysisResult, setAnalysisResult] = useState(null);

    // SMTP test state
    const [testEmail, setTestEmail] = useState('');
    const [smtpTesting, setSmtpTesting] = useState(false);

    // Session reset state
    const [sessions, setSessions] = useState([]);
    const [selectedSession, setSelectedSession] = useState('');
    const [resetPreview, setResetPreview] = useState(null);
    const [loadingPreview, setLoadingPreview] = useState(false);
    const [includeYearlyInReset, setIncludeYearlyInReset] = useState(false);
    const [clearSemesterStrength, setClearSemesterStrength] = useState(false);
    const [clearYearlyStrength, setClearYearlyStrength] = useState(false);
    const [resetting, setResetting] = useState(false);

    // NS2 External API integration state
    const [regeneratingNs2Key, setRegeneratingNs2Key] = useState(false);
    const [ns2TestBatchCode, setNs2TestBatchCode] = useState('');
    const [ns2Testing, setNs2Testing] = useState(false);
    const [ns2PreviewResult, setNs2PreviewResult] = useState(null);

    useEffect(() => {
        setClearSemesterStrength(false);
        setClearYearlyStrength(false);
        setIncludeYearlyInReset(false);
        if (!selectedSession) {
            setResetPreview(null);
            return;
        }
        let cancelled = false;
        setLoadingPreview(true);
        api.get(`/settings/reset-session-preview?session_id=${selectedSession}`)
            .then(res => {
                if (!cancelled && res.data?.success) {
                    const data = res.data.data;
                    setResetPreview(data);
                    setIncludeYearlyInReset(Boolean(data.rules?.yearly_included_by_default));
                }
            })
            .catch(() => {
                if (!cancelled) setResetPreview(null);
            })
            .finally(() => {
                if (!cancelled) setLoadingPreview(false);
            });
        return () => { cancelled = true; };
    }, [selectedSession]);

    // Departments for dropdowns
    const [departments, setDepartments] = useState([]);

    // ── SMS Analytics & Logs state ─────────────────────────────────────────
    const [smsAnalytics, setSmsAnalytics] = useState(null);
    const [smsLoading, setSmsLoading] = useState(false);
    const [triggeringAlerts, setTriggeringAlerts] = useState(false);
    const [retryingLogId, setRetryingLogId] = useState(null);

    const [smsLogs, setSmsLogs] = useState([]);
    const [smsLogsLoading, setSmsLogsLoading] = useState(false);
    const [smsPagination, setSmsPagination] = useState({ page: 1, limit: 15, total: 0, pages: 1 });
    const [smsFilters, setSmsFilters] = useState({
        status: 'ALL',
        channel: 'ALL',
        department_id: 'ALL',
        message_type: 'ALL',
        search: '',
        startDate: '',
        endDate: ''
    });

    const [selectedMessageLog, setSelectedMessageLog] = useState(null);

    const fetchSmsAnalytics = async () => {
        setSmsLoading(true);
        try {
            const res = await api.get('/settings/sms-analytics');
            if (res.data.success) {
                setSmsAnalytics(res.data.data);
            }
        } catch (error) {
            console.error('Failed to load SMS analytics:', error);
        } finally {
            setSmsLoading(false);
        }
    };

    const fetchSmsLogs = async (page = 1, currentFilters = smsFilters) => {
        setSmsLogsLoading(true);
        try {
            const params = {
                page,
                limit: smsPagination.limit || 15,
                status: currentFilters.status,
                channel: currentFilters.channel,
                department_id: currentFilters.department_id,
                message_type: currentFilters.message_type,
                search: currentFilters.search,
                startDate: currentFilters.startDate,
                endDate: currentFilters.endDate
            };
            const res = await api.get('/settings/sms-logs', { params });
            if (res.data.success) {
                setSmsLogs(res.data.data || []);
                if (res.data.pagination) {
                    setSmsPagination(res.data.pagination);
                }
            }
        } catch (error) {
            console.error('Failed to load SMS logs:', error);
            toast.error('Failed to load SMS logs');
        } finally {
            setSmsLogsLoading(false);
        }
    };

    useEffect(() => {
        const fetchAll = async () => {
            try {
                const [settingsRes, sessionsRes, deptsRes] = await Promise.all([
                    api.get('/settings'),
                    api.get('/sessions?limit=50'),
                    api.get('/departments')
                ]);
                if (settingsRes.data.success && Object.keys(settingsRes.data.data).length > 0) {
                    const d = settingsRes.data.data;
                    setSettings(prev => ({ ...prev, ...d }));
                    setSmtpInfo({
                        configured: !!d._smtp_configured,
                        host: d._smtp_host || '',
                        user: d._smtp_user || '',
                        port: d._smtp_port || '587'
                    });
                }
                if (sessionsRes.data.success) {
                    setSessions(sessionsRes.data.data || []);
                }
                if (deptsRes.data.success) {
                    setDepartments(deptsRes.data.data || []);
                }
                // Pre-load SMS analytics
                fetchSmsAnalytics();
            } catch (error) {
                toast.error('Failed to load settings');
            } finally {
                setLoading(false);
            }
        };
        fetchAll();
    }, []);

    const handleChange = (e) => {
        setSettings({ ...settings, [e.target.name]: e.target.value });
    };

    const handleCopyText = (text, label = 'Copied') => {
        if (!text) return;
        navigator.clipboard?.writeText(text);
        toast.success(`${label} copied to clipboard!`);
    };

    const handleRegenerateNs2Key = async () => {
        const Swal = (await import('sweetalert2')).default;
        const confirm = await Swal.fire({
            title: 'Regenerate NS2 API Key?',
            text: 'Any external portal using the old API key will stop working until updated with the new key.',
            icon: 'warning',
            showCancelButton: true,
            confirmButtonColor: '#4f46e5',
            confirmButtonText: 'Yes, Regenerate Key'
        });
        if (!confirm.isConfirmed) return;
        setRegeneratingNs2Key(true);
        try {
            const res = await api.post('/settings/regenerate-ns2-key');
            if (res.data?.success) {
                setSettings(prev => ({ ...prev, ns2_api_key: res.data.api_key }));
                toast.success('New NS2 API key generated!');
            }
        } catch (err) {
            toast.error(err.response?.data?.message || 'Failed to regenerate NS2 API key');
        } finally {
            setRegeneratingNs2Key(false);
        }
    };

    const handleTestNs2Api = async () => {
        setNs2Testing(true);
        setNs2PreviewResult(null);
        try {
            const code = ns2TestBatchCode.trim();
            const url = code
                ? `/ns2/timetable/${encodeURIComponent(code)}?key_style=title`
                : '/ns2/timetable?key_style=title';
            const res = await api.get(url);
            setNs2PreviewResult(res.data);
            toast.success(`Fetched ${res.data?.count || 0} timetable record(s).`);
        } catch (err) {
            toast.error(err.response?.data?.message || 'Failed to fetch NS2 timetable data');
        } finally {
            setNs2Testing(false);
        }
    };

    // ── Save Settings with 2-step SweetAlert confirmation ──────────────
    const handleSave = async (e) => {
        e.preventDefault();
        const Swal = (await import('sweetalert2')).default;

        // Step 1 – are you sure?
        const step1 = await Swal.fire({
            title: 'Save Settings?',
            text: 'You are about to update system-wide settings. Please confirm.',
            icon: 'question',
            showCancelButton: true,
            confirmButtonColor: '#4f46e5',
            cancelButtonColor: '#6b7280',
            confirmButtonText: 'Yes, proceed',
            cancelButtonText: 'Cancel'
        });
        if (!step1.isConfirmed) return;

        // Step 2 – final confirmation
        const step2 = await Swal.fire({
            title: 'Final Confirmation',
            html: `<p style="color:#374151;font-size:14px;">This will update settings for all users of the system. Are you <strong>absolutely sure</strong>?</p>`,
            icon: 'warning',
            showCancelButton: true,
            confirmButtonColor: '#ef4444',
            cancelButtonColor: '#6b7280',
            confirmButtonText: '✔ Confirm & Save',
            cancelButtonText: 'Cancel'
        });
        if (!step2.isConfirmed) return;

        setSaving(true);
        try {
            await api.put('/settings', settings);
            if (refreshSystemStatus) await refreshSystemStatus();
            toast.success('Settings saved successfully!');
            sessionStorage.removeItem('ttms-theme-override');
            if (settings.default_theme) {
                localStorage.setItem('ttms-default-theme', settings.default_theme);
                window.dispatchEvent(new CustomEvent('default-theme-changed', { detail: settings.default_theme }));
            }
        } catch (error) {
            toast.error('Failed to save settings');
        } finally {
            setSaving(false);
        }
    };

    // ── SMTP Test with 2-step confirmation ─────────────────────────────
    const handleSmtpTest = async () => {
        if (!testEmail || !testEmail.includes('@')) {
            toast.error('Please enter a valid email address for the test');
            return;
        }

        const Swal = (await import('sweetalert2')).default;

        const step1 = await Swal.fire({
            title: 'Send Test Email?',
            html: `<p style="color:#374151;font-size:14px;">A test email will be sent to <strong>${testEmail}</strong> using your SMTP configuration.</p>`,
            icon: 'question',
            showCancelButton: true,
            confirmButtonColor: '#4f46e5',
            cancelButtonColor: '#6b7280',
            confirmButtonText: 'Yes, send it',
        });
        if (!step1.isConfirmed) return;

        const step2 = await Swal.fire({
            title: 'Confirm SMTP Test',
            html: `<p style="color:#374151;font-size:14px;">Sending to: <strong>${testEmail}</strong><br/>Host: <strong>${smtpInfo.host || 'Not configured'}</strong></p>`,
            icon: 'info',
            showCancelButton: true,
            confirmButtonColor: '#059669',
            cancelButtonColor: '#6b7280',
            confirmButtonText: '✔ Send Test Email',
        });
        if (!step2.isConfirmed) return;

        setSmtpTesting(true);
        try {
            const res = await api.post('/settings/test-smtp', { to_email: testEmail });
            if (res.data.success) {
                Swal.fire('Email Sent!', res.data.message, 'success');
            }
        } catch (error) {
            Swal.fire('SMTP Failed', error.response?.data?.message || 'Failed to send test email. Check .env SMTP settings.', 'error');
        } finally {
            setSmtpTesting(false);
        }
    };

    // ── Session Reset with 2-step confirmation ──────────────────────────
    const handleSessionReset = async () => {
        if (!selectedSession) {
            toast.error('Please select a session to reset');
            return;
        }

        const isYearlyOnly = String(selectedSession) === 'yearly';
        const sessionObj = sessions.find(s => String(s.id) === String(selectedSession));
        const sessionName = isYearlyOnly ? 'Yearly Wise Classes (All Sessions)' : (sessionObj?.name || `Session #${selectedSession}`);
        const isContinuation = Boolean(resetPreview?.is_continuation_session);
        const finalIncludeYearly = isYearlyOnly ? true : includeYearlyInReset;
        const willClearSemStrength = !isContinuation && !isYearlyOnly && clearSemesterStrength;
        const willClearYrStrength = !isContinuation && finalIncludeYearly && clearYearlyStrength;

        const Swal = (await import('sweetalert2')).default;

        const yearlyCount = resetPreview?.counts?.yearly_sections ?? 0;
        const roomsToClear = isYearlyOnly
            ? (resetPreview?.counts?.yearly_home_rooms ?? 0)
            : (finalIncludeYearly ? (resetPreview?.counts?.assigned_home_rooms ?? 'all') : (resetPreview?.counts?.semester_home_rooms ?? 0));
        const allocsToClear = isYearlyOnly
            ? (resetPreview?.counts?.yearly_allocations_count ?? 0)
            : (finalIncludeYearly ? (resetPreview?.counts?.allocations_count ?? 'all') : (resetPreview?.counts?.semester_allocations_count ?? 0));

        const yearlySummaryHtml = (!isYearlyOnly && yearlyCount > 0)
            ? `<li style="color:${finalIncludeYearly ? '#b45309' : '#15803d'};"><strong>Yearly Wise Classes (${yearlyCount} sections):</strong> ${
                finalIncludeYearly
                    ? 'Included — Home Rooms &amp; Allocations <strong>WILL be cleared</strong>.'
                    : 'Skipped / Protected — Yearly classrooms, allocations &amp; strengths stay <strong>UNTOUCHED</strong>.'
            }</li>`
            : '';

        const strengthSummaryHtml = isContinuation
            ? `<li style="color:#15803d;"><strong>Student Strength Preserved:</strong> Continuing session (${sessionName}) &amp; Yearly classes retain all existing student strengths.</li>`
            : `<li style="color:${willClearSemStrength || willClearYrStrength ? '#dc2626' : '#15803d'};"><strong>Student Strength:</strong> ${
                (!willClearSemStrength && !willClearYrStrength)
                    ? 'All selected student strengths will be <strong>PRESERVED</strong>.'
                    : [
                        !isYearlyOnly && (willClearSemStrength ? 'Semester class strengths reset to <strong>0</strong>' : 'Semester strengths <strong>preserved</strong>'),
                        finalIncludeYearly && yearlyCount > 0 && (willClearYrStrength ? 'Yearly class strengths reset to <strong>0</strong>' : 'Yearly (July–June) strengths <strong>preserved</strong>')
                    ].filter(Boolean).join('; ')
            }</li>`;

        const step1 = await Swal.fire({
            title: '⚠️ Reset Session Assignments?',
            html: `
                <p style="color:#374151;font-size:14px;text-align:left;">This will <strong>permanently clear</strong> the following for <strong>"${sessionName}"</strong>:</p>
                <ul style="color:#6b7280;font-size:13px;text-align:left;padding-left:20px;margin-top:8px;">
                    <li><strong>Classroom (Home Room)</strong> assignments from selected sections (${roomsToClear})</li>
                    <li><strong>Teacher–Subject</strong> allocations for selected sections (${allocsToClear})</li>
                    ${yearlySummaryHtml}
                    ${strengthSummaryHtml}
                </ul>
                <p style="color:#374151;font-size:13px;margin-top:12px;text-align:left;">The timetable entries and class/section structure are <strong>not deleted</strong>. You will need to re-assign rooms and teachers for the new session.</p>
            `,
            icon: 'warning',
            showCancelButton: true,
            confirmButtonColor: '#f59e0b',
            cancelButtonColor: '#6b7280',
            confirmButtonText: 'Yes, I understand – Proceed',
            cancelButtonText: 'Cancel'
        });
        if (!step1.isConfirmed) return;

        const step2 = await Swal.fire({
            title: '🔴 Final Confirmation',
            html: `
                <p style="color:#dc2626;font-size:14px;font-weight:600;margin-bottom:12px;">This action cannot be undone!</p>
                <p style="color:#374151;font-size:13px;">Type <strong>RESET</strong> below to confirm clearing room &amp; allocation assignments for <strong>"${sessionName}"</strong>:</p>
            `,
            input: 'text',
            inputPlaceholder: 'Type RESET here',
            inputAttributes: { autocomplete: 'off', style: 'text-transform:uppercase;letter-spacing:2px;text-align:center;font-weight:700;' },
            icon: 'error',
            showCancelButton: true,
            confirmButtonColor: '#ef4444',
            cancelButtonColor: '#6b7280',
            confirmButtonText: 'Confirm Reset',
            preConfirm: (value) => {
                if (value.trim().toUpperCase() !== 'RESET') {
                    Swal.showValidationMessage('Please type RESET to confirm');
                    return false;
                }
                return true;
            }
        });
        if (!step2.isConfirmed) return;

        setResetting(true);
        try {
            const res = await api.post('/settings/reset-session-assignments', {
                session_id: isYearlyOnly ? 'yearly' : parseInt(selectedSession),
                include_yearly: finalIncludeYearly,
                clear_semester_strength: willClearSemStrength,
                clear_yearly_strength: willClearYrStrength
            });
            if (res.data.success) {
                const d = res.data.details;
                Swal.fire({
                    title: '✅ Reset Complete',
                    html: `
                        <p style="font-size:14px;color:#374151;">${res.data.message}</p>
                        <hr style="border-color:#e5e7eb;margin:12px 0;"/>
                        <div style="text-align:left;font-size:13px;color:#6b7280;line-height:1.8;">
                            <div>📋 Sections processed: <strong>${d.sections_processed}</strong></div>
                            <div>🏫 Classrooms cleared: <strong>${d.home_rooms_cleared}</strong></div>
                            <div>👨‍🏫 Allocations removed: <strong>${d.allocations_deleted}</strong></div>
                            <div>👥 Student strengths preserved: <strong style="color:#16a34a;">${d.strengths_preserved ?? d.sections_processed}</strong></div>
                            ${d.yearly_sections_skipped > 0 ? `<div>🛡️ Yearly-wise sections skipped/protected: <strong style="color:#16a34a;">${d.yearly_sections_skipped}</strong></div>` : ''}
                            ${(d.semester_strengths_cleared > 0 || d.yearly_strengths_cleared > 0)
                                ? `<div>🧹 Strengths reset to 0: <strong>Sem: ${d.semester_strengths_cleared}, Yearly: ${d.yearly_strengths_cleared}</strong></div>`
                                : ''}
                        </div>
                    `,
                    icon: 'success'
                });
                setSelectedSession('');
                setResetPreview(null);
            }
        } catch (error) {
            Swal.fire('Reset Failed', error.response?.data?.message || 'Something went wrong during reset.', 'error');
        } finally {
            setResetting(false);
        }
    };

    // ── Manual Trigger for 10-Min Pre-Class Alerts ───────────────────────
    const handleTriggerAlerts = async () => {
        const Swal = (await import('sweetalert2')).default;
        const isSmsDisabled = settings.pre_class_sms_alerts === 'disabled';
        const isWaDisabled = (settings.pre_class_whatsapp_alerts || 'disabled') === 'disabled';
        const isAllAlertsDisabled = isSmsDisabled && isWaDisabled;

        const confirm = await Swal.fire({
            title: isAllAlertsDisabled ? '⚠️ 10-Min Alerts are Currently Disabled' : 'Run 10-Min Pre-Class Alert Job?',
            html: `
                <div style="font-size:13.5px;color:#374151;text-align:left;line-height:1.6;">
                    ${isAllAlertsDisabled ? `
                        <div style="padding:10px 14px;background:#fef3c7;border:1px solid #fde68a;border-radius:8px;color:#92400e;margin-bottom:12px;font-size:12.5px;">
                            <strong>Note:</strong> Both 10-Min Pre-Class SMS and WhatsApp Alerts are currently <strong>Disabled</strong> in Settings.
                        </div>
                    ` : ''}
                    <p style="margin-bottom:8px;">This immediately executes the 10-minute pre-class scanner:</p>
                    <ul style="color:#6b7280;padding-left:18px;margin:0;">
                        <li>Scans active timetable slots starting in <strong>10 minutes</strong>.</li>
                        <li>Verifies University & Department-specific holidays.</li>
                        <li>Checks approved faculty substitution / engaged classes.</li>
                        <li>Deduplicates to prevent multiple alerts on the same day.</li>
                        <li>Dispatches alerts via <strong>WhatsApp & SMS APIs</strong> (if enabled).</li>
                    </ul>
                </div>
            `,
            icon: isAllAlertsDisabled ? 'warning' : 'question',
            showCancelButton: true,
            confirmButtonColor: '#4f46e5',
            confirmButtonText: 'Run Check Now',
            cancelButtonText: 'Cancel'
        });

        if (!confirm.isConfirmed) return;

        setTriggeringAlerts(true);
        try {
            const res = await api.post('/settings/trigger-pre-class-alerts');
            if (res.data.success) {
                const stats = res.data.stats || {};
                Swal.fire({
                    title: 'Alert Check Complete',
                    html: `
                        <div style="text-align:left;font-size:13.5px;color:#374151;line-height:1.7;">
                            <div style="margin-bottom:10px;font-weight:600;color:#1e293b;">${res.data.message}</div>
                            <div>🎯 <strong>Target Time Slot:</strong> ${stats.targetTime || '10 mins ahead'}</div>
                            <div>🔍 <strong>Classes Scanned:</strong> ${stats.scanned ?? 0}</div>
                            <div>📱 <strong>SMS Sent:</strong> ${stats.smsSent ?? 0}</div>
                            <div>💬 <strong>WhatsApp Sent:</strong> ${stats.waSent ?? 0}</div>
                            <div>🏖️ <strong>Skipped (Holidays):</strong> ${stats.skippedHolidays ?? 0}</div>
                            <div>⏭️ <strong>Skipped (Already Dispatched):</strong> ${stats.skippedDuplicates ?? 0}</div>
                            <div>⚠️ <strong>Invalid Numbers:</strong> ${stats.invalidNumbers ?? 0}</div>
                            <div>❌ <strong>Failures:</strong> ${stats.failed ?? 0}</div>
                        </div>
                    `,
                    icon: (stats.sent > 0 || (stats.smsSent + stats.waSent) > 0) ? 'success' : 'info'
                });
                fetchSmsAnalytics();
                fetchSmsLogs(1);
            }
        } catch (err) {
            Swal.fire('Error', err.response?.data?.message || 'Failed to trigger pre-class alert check.', 'error');
        } finally {
            setTriggeringAlerts(false);
        }
    };

    // ── Retry Failed SMS or WhatsApp ──────────────────────────────────
    const handleRetrySms = async (log) => {
        const Swal = (await import('sweetalert2')).default;
        const channelName = log.channel === 'WHATSAPP' ? 'WhatsApp' : 'SMS';
        const confirm = await Swal.fire({
            title: `Retry ${channelName} Dispatch?`,
            html: `<p style="font-size:14px;color:#374151;">Resend ${channelName} to <strong>${log.recipient_phone}</strong> (${log.faculty_name || 'Faculty'}) via Renflair API?</p>`,
            icon: 'question',
            showCancelButton: true,
            confirmButtonColor: log.channel === 'WHATSAPP' ? '#16a34a' : '#059669',
            confirmButtonText: 'Yes, Retry Now',
            cancelButtonText: 'Cancel'
        });

        if (!confirm.isConfirmed) return;

        setRetryingLogId(log.id);
        try {
            const res = await api.post(`/settings/sms-logs/${log.id}/retry`);
            if (res.data.success) {
                toast.success(`${channelName} resent successfully!`);
            } else {
                toast.error(res.data.message || 'Retry delivery failed');
            }
            fetchSmsAnalytics();
            fetchSmsLogs(smsPagination.page);
        } catch (err) {
            toast.error(err.response?.data?.message || `Failed to retry ${channelName}`);
        } finally {
            setRetryingLogId(null);
        }
    };

    // ── Filter change handlers ─────────────────────────────────────────
    const handleFilterChange = (key, value) => {
        const newFilters = { ...smsFilters, [key]: value };
        setSmsFilters(newFilters);
        fetchSmsLogs(1, newFilters);
    };

    const resetSmsFilters = () => {
        const defaultFilters = {
            status: 'ALL',
            channel: 'ALL',
            department_id: 'ALL',
            message_type: 'ALL',
            search: '',
            startDate: '',
            endDate: ''
        };
        setSmsFilters(defaultFilters);
        fetchSmsLogs(1, defaultFilters);
    };

    if (loading) {
        return (
            <div>
                <div style={{ marginBottom: '24px' }}>
                    <div className="skeleton" style={{ height: '28px', width: '200px', marginBottom: '8px' }} />
                    <div className="skeleton" style={{ height: '16px', width: '280px' }} />
                </div>
                {[1, 2, 3].map(i => (
                    <div key={i} style={{ background: 'var(--app-surface)', border: '1px solid var(--app-border)', borderRadius: 'var(--radius-lg)', marginBottom: '16px', overflow: 'hidden' }}>
                        <div style={{ padding: '16px 20px', borderBottom: '1px solid var(--app-border-2)' }}>
                            <div className="skeleton" style={{ height: '16px', width: '160px' }} />
                        </div>
                        <div style={{ padding: '20px' }}>
                            <div className="skeleton" style={{ height: '40px', marginBottom: '12px' }} />
                            <div className="skeleton" style={{ height: '40px' }} />
                        </div>
                    </div>
                ))}
            </div>
        );
    }

    return (
        <div>
            <PageHeader
                title="System Settings"
                subtitle="Configure application parameters, notifications, and manage SMS delivery analytics"
                icon="bi-gear-fill"
            />

            {/* ── Tab Switcher ── */}
            <div style={{
                display: 'flex',
                gap: '8px',
                marginBottom: '20px',
                borderBottom: '1px solid var(--app-border)',
                paddingBottom: '12px',
                flexWrap: 'wrap'
            }}>
                <button
                    type="button"
                    className={`btn ${activeTab === 'general' ? 'btn-primary' : 'btn-outline-secondary'}`}
                    onClick={() => setActiveTab('general')}
                    style={{ borderRadius: '8px', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '8px', padding: '8px 18px' }}
                >
                    <i className="bi bi-sliders" /> General Configuration
                </button>
                <button
                    type="button"
                    className={`btn ${activeTab === 'sms' ? 'btn-primary' : 'btn-outline-secondary'}`}
                    onClick={() => {
                        setActiveTab('sms');
                        if (!smsAnalytics) fetchSmsAnalytics();
                        fetchSmsLogs(1);
                    }}
                    style={{ borderRadius: '8px', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '8px', padding: '8px 18px' }}
                >
                    <i className="bi bi-chat-left-dots-fill" /> SMS Alert Engine & Analytics
                    {smsAnalytics?.summary?.failed > 0 && (
                        <span className="badge bg-danger rounded-pill" style={{ fontSize: '11px', padding: '3px 7px' }}>
                            {smsAnalytics.summary.failed} Failed
                        </span>
                    )}
                </button>
            </div>

            {/* ═══════════════════════════════════════════════════════════════ */}
            {/* TAB 1: GENERAL CONFIGURATION                                    */}
            {/* ═══════════════════════════════════════════════════════════════ */}
            {activeTab === 'general' && (
                <div style={{ maxWidth: '850px' }}>
                    {/* ── Institution Information ── */}
                    <SettingsSection
                        title="Institution Information"
                        description="Basic details about your institution shown in reports and exports"
                        icon="building"
                        accentColor="#4f46e5"
                    >
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                            <div>
                                <label className="form-label">College / Institute Name</label>
                                <input type="text" className="form-control" name="college_name" value={settings.college_name} onChange={handleChange} placeholder="e.g., Government Engineering College" />
                                <div className="form-text">Displayed in timetable reports and PDF exports.</div>
                            </div>
                            <div>
                                <label className="form-label">Current Academic Year</label>
                                <input type="text" className="form-control" name="academic_year" value={settings.academic_year} onChange={handleChange} placeholder="e.g., 2026-2027" />
                            </div>
                        </div>
                    </SettingsSection>

                    {/* ── System Preferences ── */}
                    <SettingsSection
                        title="System Preferences"
                        description="Control application behavior and display settings"
                        icon="sliders"
                        accentColor="#0891b2"
                    >
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                            <div>
                                <label className="form-label">Default UI Theme</label>
                                <select className="form-select" name="default_theme" value={settings.default_theme} onChange={handleChange}>
                                    <option value="light">Light Mode</option>
                                    <option value="dark">Dark Mode</option>
                                    <option value="system">Follow System Setting</option>
                                </select>
                                <div className="form-text">The theme toggle in the top navbar overrides this preference per-session.</div>
                            </div>
                        </div>
                    </SettingsSection>

                    {/* ── 1. Admin Login & 2FA Verification (Authentication OTP) ── */}
                    <SettingsSection
                        title="Admin Login & 2FA Verification (Authentication OTP)"
                        description="Configure One-Time Password (OTP) verification channels for Super Admin and Department Admin login"
                        icon="shield-lock-fill"
                        accentColor="#4f46e5"
                    >
                        <InfoBanner type="info">
                            <strong>Independent Authentication Controls:</strong> These settings govern login 2FA verification codes for administrators.
                            You can safely keep <strong>SMS OTP Login Enabled</strong> here even when automated class timetable alerts are turned off, without any conflict.
                        </InfoBanner>

                        <div className="row g-3 mt-1">
                            <div className="col-12 col-md-4">
                                <label className="form-label d-flex align-items-center gap-2">
                                    <i className="bi bi-chat-text text-success" /> SMS OTP Login (Renflair)
                                </label>
                                <select
                                    className="form-select"
                                    name="auth_sms_otp"
                                    value={settings.auth_sms_otp || 'enabled'}
                                    onChange={handleChange}
                                >
                                    <option value="enabled">Enabled (Recommended)</option>
                                    <option value="disabled">Disabled</option>
                                </select>
                                <div className="form-text">Sends 6-digit verification OTP via Renflair SMS.</div>
                            </div>
                            <div className="col-12 col-md-4">
                                <label className="form-label d-flex align-items-center gap-2">
                                    <i className="bi bi-envelope text-primary" /> Email OTP Login (SMTP)
                                </label>
                                <select
                                    className="form-select"
                                    name="auth_email_otp"
                                    value={settings.auth_email_otp || 'enabled'}
                                    onChange={handleChange}
                                >
                                    <option value="enabled">Enabled (Recommended)</option>
                                    <option value="disabled">Disabled</option>
                                </select>
                                <div className="form-text">Sends verification code to registered email address.</div>
                            </div>
                            <div className="col-12 col-md-4">
                                <label className="form-label d-flex align-items-center gap-2">
                                    <i className="bi bi-whatsapp text-success" /> WhatsApp OTP Login
                                </label>
                                <select
                                    className="form-select"
                                    name="auth_whatsapp_otp"
                                    value={settings.auth_whatsapp_otp || 'disabled'}
                                    onChange={handleChange}
                                >
                                    <option value="enabled">Enabled</option>
                                    <option value="disabled">Disabled (Default)</option>
                                </select>
                                <div className="form-text">Sends 6-digit verification OTP via Renflair WhatsApp API.</div>
                            </div>
                        </div>
                    </SettingsSection>

                    {/* ── 2. Timetable Automated Alerts (Pre-Class & Daily Schedules) ── */}
                    <SettingsSection
                        title="Timetable Automated Notifications & Alerts"
                        description="Configure automated SMS, WhatsApp, and Email reminders dispatched to teaching faculties for classes"
                        icon="clock-history"
                        accentColor="#0ea5e9"
                    >
                        <div className="row g-3">
                            <div className="col-12 col-md-6 col-lg-4">
                                <label className="form-label d-flex align-items-center gap-2">
                                    <i className="bi bi-broadcast text-primary" /> 10-Min Pre-Class SMS
                                </label>
                                <select
                                    className="form-select"
                                    name="pre_class_sms_alerts"
                                    value={settings.pre_class_sms_alerts || 'disabled'}
                                    onChange={handleChange}
                                >
                                    <option value="enabled">Enabled</option>
                                    <option value="disabled">Disabled (No Pre-Class SMS)</option>
                                </select>
                                <div className="form-text">
                                    SMS alert to faculty 10 mins before class starts (regular & substitution classes, excluding holidays).
                                </div>
                            </div>
                            <div className="col-12 col-md-6 col-lg-4">
                                <label className="form-label d-flex align-items-center gap-2">
                                    <i className="bi bi-whatsapp text-success" /> 10-Min Pre-Class WhatsApp
                                </label>
                                <select
                                    className="form-select"
                                    name="pre_class_whatsapp_alerts"
                                    value={settings.pre_class_whatsapp_alerts || 'disabled'}
                                    onChange={handleChange}
                                >
                                    <option value="enabled">Enabled</option>
                                    <option value="disabled">Disabled (No WhatsApp Alerts)</option>
                                </select>
                                <div className="form-text">
                                    WhatsApp alert to faculty 10 mins before lecture starts via Renflair WhatsApp API.
                                </div>
                            </div>
                            <div className="col-12 col-md-6 col-lg-4">
                                <label className="form-label d-flex align-items-center gap-2">
                                    <i className="bi bi-envelope-paper-fill text-info" /> New Timetable Email Alert
                                </label>
                                <select
                                    className="form-select"
                                    name="new_timetable_email_alerts"
                                    value={settings.new_timetable_email_alerts || 'enabled'}
                                    onChange={handleChange}
                                >
                                    <option value="enabled">Enabled</option>
                                    <option value="disabled">Disabled</option>
                                </select>
                                <div className="form-text">
                                    Sends automated email to faculties when new timetable is generated: "New time table is generated, please check. Thank you."
                                </div>
                            </div>
                        </div>
                    </SettingsSection>

                    {/* ── 3. Communication Gateways (Master Switches) ── */}
                    <SettingsSection
                        title="Communication Gateways (Master Switches)"
                        description="Global master switches for delivery channels across the system"
                        icon="hdd-network-fill"
                        accentColor="#10b981"
                    >
                        <div className="row g-3">
                            <div className="col-12 col-md-4">
                                <label className="form-label d-flex align-items-center gap-2">
                                    <i className="bi bi-chat-dots-fill text-success" /> Master SMS Gateway (Renflair)
                                </label>
                                <select
                                    className="form-select"
                                    name="sms_notifications"
                                    value={settings.sms_notifications || 'enabled'}
                                    onChange={handleChange}
                                >
                                    <option value="enabled">Enabled</option>
                                    <option value="disabled">Disabled</option>
                                </select>
                                <div className="form-text">Master toggle for all Renflair SMS Gateway API calls.</div>
                            </div>
                            <div className="col-12 col-md-4">
                                <label className="form-label d-flex align-items-center gap-2">
                                    <i className="bi bi-envelope-fill text-primary" /> Master Email Gateway (SMTP)
                                </label>
                                <select
                                    className="form-select"
                                    name="email_notifications"
                                    value={settings.email_notifications}
                                    onChange={handleChange}
                                >
                                    <option value="enabled">Enabled</option>
                                    <option value="disabled">Disabled</option>
                                </select>
                                <div className="form-text">Master toggle for SMTP mail dispatch.</div>
                            </div>
                            <div className="col-12 col-md-4">
                                <label className="form-label d-flex align-items-center gap-2">
                                    <i className="bi bi-whatsapp text-success" /> Master WhatsApp Gateway (Renflair)
                                </label>
                                <select
                                    className="form-select"
                                    name="whatsapp_notifications"
                                    value={settings.whatsapp_notifications || 'enabled'}
                                    onChange={handleChange}
                                >
                                    <option value="enabled">Enabled</option>
                                    <option value="disabled">Disabled</option>
                                </select>
                                <div className="form-text">Master toggle for all Renflair WhatsApp Gateway calls.</div>
                            </div>
                        </div>
                    </SettingsSection>

                    {/* ── 4. Portal Working / Maintenance Page ── */}
                    <SettingsSection
                        title="Portal Working / Maintenance Mode"
                        description="Show an interactive 'Work in Progress' page to selected roles when updating the server or timetable"
                        icon="cone-striped"
                        accentColor="#f59e0b"
                    >
                        {systemStatus?.source === 'env' && systemStatus?.maintenance_mode && (
                            <InfoBanner type="danger">
                                <strong>Server .env Override Active:</strong> <code>MAINTENANCE_MODE=true</code> is currently forced in <code>server/.env</code>. To disable it completely, change <code>MAINTENANCE_MODE=false</code> in <code>server/.env</code> and restart Node.
                            </InfoBanner>
                        )}

                        <div className="row g-3 mt-1">
                            <div className="col-12 col-md-5">
                                <label className="form-label fw-semibold">Portal Status</label>
                                <select
                                    className="form-select"
                                    name="maintenance_mode"
                                    value={settings.maintenance_mode || 'disabled'}
                                    onChange={handleChange}
                                >
                                    <option value="disabled">Online (Normal Portal Access)</option>
                                    <option value="enabled">Working / Maintenance Page Active</option>
                                </select>
                                <div className="form-text">
                                    Turn ON while performing server or timetable maintenance. Click <strong>Save Settings</strong> below to apply.
                                </div>
                            </div>

                            <div className="col-12 col-md-7">
                                <label className="form-label fw-semibold">Show Working Page To (Roles)</label>
                                <div className="d-flex flex-wrap gap-3 p-2 px-3 rounded border bg-light">
                                    {[
                                        { id: 'FACULTY', label: 'Faculty' },
                                        { id: 'DEPARTMENT_ADMIN', label: 'Department Admin (HOD)' },
                                        { id: 'SUPER_ADMIN', label: 'Super Admin' }
                                    ].map(roleOpt => {
                                        const selectedRoles = String(settings.maintenance_roles || 'FACULTY,DEPARTMENT_ADMIN')
                                            .split(',')
                                            .map(r => r.trim())
                                            .filter(Boolean);
                                        const checked = selectedRoles.includes(roleOpt.id);
                                        return (
                                            <div className="form-check mb-0" key={roleOpt.id}>
                                                <input
                                                    className="form-check-input"
                                                    type="checkbox"
                                                    id={`maintRole_${roleOpt.id}`}
                                                    checked={checked}
                                                    onChange={(e) => {
                                                        const nextSet = new Set(selectedRoles);
                                                        if (e.target.checked) nextSet.add(roleOpt.id);
                                                        else nextSet.delete(roleOpt.id);
                                                        setSettings(prev => ({
                                                            ...prev,
                                                            maintenance_roles: Array.from(nextSet).join(',')
                                                        }));
                                                    }}
                                                />
                                                <label className="form-check-label small fw-semibold" htmlFor={`maintRole_${roleOpt.id}`}>
                                                    {roleOpt.label}
                                                </label>
                                            </div>
                                        );
                                    })}
                                </div>
                                <div className="form-text">
                                    Note: <code>/admin/settings</code> always stays accessible to Super Admin so you can turn maintenance off anytime.
                                </div>
                            </div>

                            <div className="col-12 col-md-8">
                                <label className="form-label fw-semibold">Headline</label>
                                <input
                                    type="text"
                                    className="form-control"
                                    name="maintenance_title"
                                    value={settings.maintenance_title || ''}
                                    onChange={handleChange}
                                    placeholder="Portal & Timetable Under Scheduled Work"
                                />
                            </div>

                            <div className="col-12 col-md-4">
                                <label className="form-label fw-semibold">Estimated Completion (ETA)</label>
                                <input
                                    type="text"
                                    className="form-control"
                                    name="maintenance_eta"
                                    value={settings.maintenance_eta || ''}
                                    onChange={handleChange}
                                    placeholder="e.g. 30 Minutes"
                                />
                            </div>

                            <div className="col-12">
                                <label className="form-label fw-semibold">Message Shown on Working Page</label>
                                <textarea
                                    rows="2"
                                    className="form-control"
                                    name="maintenance_message"
                                    value={settings.maintenance_message || ''}
                                    onChange={handleChange}
                                    placeholder="Describe the update briefly..."
                                />
                            </div>

                            <div className="col-12 d-flex flex-wrap align-items-center justify-content-between gap-2 pt-1">
                                <div className="small text-muted">
                                    <i className="bi bi-terminal me-1 text-primary" />
                                    <strong>Server CLI Shortcut:</strong> Add <code>MAINTENANCE_MODE=true</code> in <code>server/.env</code> &amp; restart Node to enable even during DB/backend work.
                                </div>
                                <a
                                    href="/working"
                                    target="_blank"
                                    rel="noreferrer"
                                    className="btn btn-sm btn-outline-primary fw-semibold"
                                >
                                    <i className="bi bi-box-arrow-up-right me-1" />
                                    Open / Preview Working Page (/working)
                                </a>
                            </div>
                        </div>
                    </SettingsSection>

                    {/* ── Save Button ── */}
                    <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginBottom: '16px' }}>
                        <button type="button" className="btn btn-primary" onClick={handleSave} disabled={saving}>
                            {saving ? (
                                <><span className="spinner-border spinner-border-sm me-2" role="status" />Saving...</>
                            ) : (
                                <><i className="bi bi-check-lg me-2" />Save Settings</>
                            )}
                        </button>
                    </div>

                    {/* ── Session Reset ── */}
                    <SettingsSection
                        title="Next Session — Reset Assignments"
                        description="Clear classroom and teacher assignments to prepare for a new academic session"
                        icon="arrow-repeat"
                        accentColor="#dc2626"
                    >
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                            <InfoBanner type="danger">
                                <strong>Destructive action.</strong> This will permanently remove all <strong>classroom (home room)</strong> assignments and <strong>teacher–subject allocations</strong> for the selected session's sections.
                                Use this when starting a new semester so you can re-assign rooms and teachers fresh. The timetable history and class structures are preserved.
                            </InfoBanner>

                            <div>
                                <label className="form-label">Select Session / Target to Reset</label>
                                <select className="form-select" value={selectedSession} onChange={e => setSelectedSession(e.target.value)}>
                                    <option value="">— Choose an academic session or Yearly Wise —</option>
                                    {sessions.map(s => (
                                        <option key={s.id} value={s.id}>
                                            {s.name}{s.is_active ? ' (Active)' : ''}
                                        </option>
                                    ))}
                                    <option value="yearly">Yearly Wise Classes Only (Across All Sessions)</option>
                                </select>
                                <div className="form-text">Select a session (or Yearly Wise separately) whose class-room and teacher assignments you want to clear. Student strengths stay protected for continuing &amp; yearly batches.</div>
                            </div>

                            {loadingPreview && (
                                <div className="p-3 border rounded-3 bg-light text-muted small d-flex align-items-center gap-2">
                                    <span className="spinner-border spinner-border-sm"></span> Checking session structure &amp; strength protection rules...
                                </div>
                            )}

                            {!loadingPreview && resetPreview && (
                                <div className="p-3 border rounded-3" style={{ background: 'var(--app-surface-2)' }}>
                                    <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-2">
                                        <div className="fw-semibold small text-dark">
                                            Session Analysis: <span className="text-primary">{resetPreview.session.name}</span>
                                        </div>
                                        <span className={`badge ${resetPreview.is_yearly_only_target ? 'bg-success bg-opacity-10 text-success border border-success-subtle' : resetPreview.is_continuation_session ? 'bg-info bg-opacity-10 text-info-emphasis border border-info-subtle' : 'bg-warning bg-opacity-10 text-warning-emphasis border border-warning-subtle'}`}>
                                            {resetPreview.is_yearly_only_target
                                                ? 'Yearly Wise Target (Full Year Cycle)'
                                                : resetPreview.is_continuation_session
                                                    ? 'Continuing Cycle (Jan–June / Even Sem)'
                                                    : (resetPreview.session.resolved_cycle === 'annual' ? 'Annual Cycle' : 'Academic Year Start (July–Dec / Odd Sem)')}
                                        </span>
                                    </div>

                                    <div className="d-flex flex-wrap gap-3 small text-muted mb-3">
                                        <span>Sections: <strong className="text-dark">{resetPreview.counts.total_sections}</strong></span>
                                        <span>Semester: <strong className="text-dark">{resetPreview.counts.semester_sections}</strong></span>
                                        <span>Yearly Wise: <strong className="text-dark">{resetPreview.counts.yearly_sections}</strong></span>
                                        <span>Assigned Rooms: <strong className="text-dark">{resetPreview.counts.assigned_home_rooms}</strong></span>
                                        <span>Teacher Allocations: <strong className="text-dark">{resetPreview.counts.allocations_count}</strong></span>
                                    </div>

                                    {!resetPreview.is_yearly_only_target && resetPreview.counts.yearly_sections > 0 && (
                                        <div className="p-2 px-3 rounded-3 mb-2 border bg-white">
                                            <div className="form-check mb-0">
                                                <input
                                                    className="form-check-input"
                                                    type="checkbox"
                                                    id="includeYearlyInResetCheck"
                                                    checked={includeYearlyInReset}
                                                    onChange={e => setIncludeYearlyInReset(e.target.checked)}
                                                />
                                                <label className="form-check-label small fw-semibold text-dark" htmlFor="includeYearlyInResetCheck">
                                                    Include Yearly-wise classes ({resetPreview.counts.yearly_sections} section{resetPreview.counts.yearly_sections > 1 ? 's' : ''}) in this reset?
                                                </label>
                                                <div className="text-muted" style={{ fontSize: '11.5px' }}>
                                                    {includeYearlyInReset
                                                        ? 'Checked: Yearly classes will also have their Home Rooms & Teacher Allocations cleared (student strength stays protected on Jan–June).'
                                                        : 'Unchecked (Recommended for Jan–June): Yearly classes run 1 full year (July → June), so their rooms, allocations & strengths will remain untouched.'}
                                                </div>
                                            </div>
                                        </div>
                                    )}

                                    {resetPreview.is_continuation_session ? (
                                        <InfoBanner type="success">
                                            <strong>Student Strength Protected (JAN – JUNE Rule):</strong> Because this is a continuing mid-year session (Semesters 2, 4, 6, 8, 10 carry the same students from July–Dec) and Yearly-wise courses run 1 full year (July → next June), <strong>all existing student strengths ({resetPreview.counts.semester_with_strength + resetPreview.counts.yearly_with_strength} populated sections) will be preserved</strong> and NOT cleared.
                                        </InfoBanner>
                                    ) : (
                                        <div className="border-top pt-2 mt-2">
                                            <div className="small fw-semibold text-dark mb-2">
                                                Student Strength Options (Preserved by Default):
                                            </div>
                                            {!resetPreview.is_yearly_only_target && (
                                                <div className="form-check mb-2">
                                                    <input
                                                        className="form-check-input"
                                                        type="checkbox"
                                                        id="clearSemStrengthCheck"
                                                        checked={clearSemesterStrength}
                                                        disabled={resetPreview.counts.semester_sections === 0}
                                                        onChange={e => setClearSemesterStrength(e.target.checked)}
                                                    />
                                                    <label className="form-check-label small" htmlFor="clearSemStrengthCheck">
                                                        Also reset <strong>Semester-wise</strong> class student strength to 0 ({resetPreview.counts.semester_sections} sections)
                                                    </label>
                                                </div>
                                            )}
                                            <div className="form-check">
                                                <input
                                                    className="form-check-input"
                                                    type="checkbox"
                                                    id="clearYearlyStrengthCheck"
                                                    checked={clearYearlyStrength}
                                                    disabled={resetPreview.counts.yearly_sections === 0 || (!resetPreview.is_yearly_only_target && !includeYearlyInReset)}
                                                    onChange={e => setClearYearlyStrength(e.target.checked)}
                                                />
                                                <label className="form-check-label small" htmlFor="clearYearlyStrengthCheck">
                                                    Also reset <strong>Yearly-wise</strong> class student strength to 0 ({resetPreview.counts.yearly_sections} sections)
                                                    <span className="text-muted d-block" style={{ fontSize: '11.5px' }}>
                                                        Yearly courses run 1 full year (July → June); keep unchecked to preserve ongoing batch strength.
                                                    </span>
                                                </label>
                                            </div>
                                        </div>
                                    )}
                                </div>
                            )}

                            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                                <button
                                    type="button"
                                    className="btn btn-danger"
                                    onClick={handleSessionReset}
                                    disabled={resetting || !selectedSession}
                                    style={{ minWidth: '180px' }}
                                >
                                    {resetting ? (
                                        <><span className="spinner-border spinner-border-sm me-2" role="status" />Resetting...</>
                                    ) : (
                                        <><i className="bi bi-arrow-repeat me-2" />Reset Assignments</>
                                    )}
                                </button>
                            </div>
                        </div>
                    </SettingsSection>

                    {/* ── System Maintenance ── */}
                    <SettingsSection
                        title="System Maintenance"
                        description="Tools to keep your database clean and optimized"
                        icon="tools"
                        accentColor="#7c3aed"
                    >
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                            <div style={{ display: 'flex', alignItems: 'flex-start', gap: '16px' }}>
                                <div style={{ flex: 1 }}>
                                    <h6 style={{ fontSize: '14px', fontWeight: 600, color: 'var(--text-primary)', marginBottom: '4px' }}>Cleanup Duplicate Data</h6>
                                    <p style={{ fontSize: '12.5px', color: 'var(--text-muted)', margin: 0 }}>
                                        Automatically identify and safely remove exact duplicate entries in teachers, classes, and timetable records.
                                    </p>
                                </div>
                                <button
                                    type="button"
                                    className="btn btn-outline-primary"
                                    disabled={isAnalyzing}
                                    onClick={async () => {
                                        setIsAnalyzing(true);
                                        try {
                                            const res = await api.get('/settings/analyze-duplicates');
                                            if (res.data.success) {
                                                setAnalysisResult(res.data);
                                                if (res.data.total === 0) {
                                                    const Swal = (await import('sweetalert2')).default;
                                                    Swal.fire('No Duplicates', 'No duplicate records found in the system.', 'info');
                                                }
                                            }
                                        } catch (error) {
                                            toast.error('Failed to analyze duplicates');
                                        } finally {
                                            setIsAnalyzing(false);
                                        }
                                    }}
                                >
                                    {isAnalyzing ? (
                                        <><span className="spinner-border spinner-border-sm me-2" role="status" />Analyzing...</>
                                    ) : (
                                        <><i className="bi bi-search" style={{ marginRight: '6px' }} />Analyze Duplicates</>
                                    )}
                                </button>
                            </div>

                            {analysisResult && analysisResult.total > 0 && (
                                <div style={{ background: 'rgba(239, 68, 68, 0.05)', border: '1px solid rgba(239, 68, 68, 0.2)', borderRadius: 'var(--radius-md)', padding: '16px', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                                    <div>
                                        <h6 style={{ color: '#dc2626', fontWeight: 600, fontSize: '14px', marginBottom: '8px' }}>
                                            <i className="bi bi-exclamation-triangle-fill me-2" />
                                            {analysisResult.total} Duplicates Found
                                        </h6>
                                        <ul style={{ margin: 0, paddingLeft: '20px', fontSize: '13px', color: 'var(--text-secondary)' }}>
                                            {analysisResult.details.teachers > 0 && <li>{analysisResult.details.teachers} duplicate teachers</li>}
                                            {analysisResult.details.classes > 0 && <li>{analysisResult.details.classes} duplicate classes</li>}
                                            {analysisResult.details.timetable > 0 && <li>{analysisResult.details.timetable} duplicate timetable entries</li>}
                                        </ul>
                                    </div>
                                    <button
                                        type="button"
                                        className="btn btn-danger"
                                        onClick={async () => {
                                            const Swal = (await import('sweetalert2')).default;
                                            const result = await Swal.fire({
                                                title: 'Are you sure?',
                                                text: 'This action will permanently delete these duplicate records.',
                                                icon: 'warning',
                                                showCancelButton: true,
                                                confirmButtonColor: '#ef4444',
                                                cancelButtonColor: '#6b7280',
                                                confirmButtonText: 'Confirm & Clean'
                                            });

                                            if (result.isConfirmed) {
                                                try {
                                                    const res = await api.delete('/settings/cleanup-duplicates');
                                                    if (res.data.success) {
                                                        setAnalysisResult(null);
                                                        Swal.fire('Cleaned!', res.data.message, 'success');
                                                    }
                                                } catch (error) {
                                                    Swal.fire('Error', 'Failed to cleanup duplicate data', 'error');
                                                }
                                            }
                                        }}
                                    >
                                        <i className="bi bi-trash" style={{ marginRight: '6px' }} />
                                        Confirm & Clean
                                    </button>
                                </div>
                            )}
                        </div>
                    </SettingsSection>

                    {/* ── NS2 Portal Timetable API Integration ── */}
                    <SettingsSection
                        title="NS2 Portal API Integration"
                        description="Share live timetable & batch schedule data securely with external NS2 portals via Batch Code or Department"
                        icon="plug-fill"
                        accentColor="#0ea5e9"
                    >
                        {(() => {
                            const apiOrigin = window.location.origin;
                            const ns2Key = settings.ns2_api_key || '';
                            const sampleBatchUrl = `${apiOrigin}/api/ns2/timetable/${ns2TestBatchCode.trim() || 'BB2600556'}?api_key=${ns2Key}`;
                            const allDeptUrl = `${apiOrigin}/api/ns2/timetable?api_key=${ns2Key}`;
                            const batchesListUrl = `${apiOrigin}/api/ns2/batches?api_key=${ns2Key}`;
                            return (
                                <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                                    <div>
                                        <label className="form-label fw-semibold small mb-1">NS2 Portal API Key (Header: <code>x-api-key</code> or Query: <code>?api_key=</code>)</label>
                                        <div className="input-group input-group-sm">
                                            <input
                                                type="text"
                                                className="form-control font-monospace bg-light"
                                                readOnly
                                                value={ns2Key || 'Restart server once to generate key'}
                                            />
                                            <button
                                                type="button"
                                                className="btn btn-outline-primary"
                                                onClick={() => handleCopyText(ns2Key, 'NS2 API Key')}
                                                disabled={!ns2Key}
                                            >
                                                <i className="bi bi-clipboard me-1"></i>Copy Key
                                            </button>
                                            <button
                                                type="button"
                                                className="btn btn-outline-danger"
                                                onClick={handleRegenerateNs2Key}
                                                disabled={regeneratingNs2Key}
                                            >
                                                <i className="bi bi-arrow-clockwise me-1"></i>{regeneratingNs2Key ? 'Generating...' : 'Regenerate'}
                                            </button>
                                        </div>
                                        {settings._ns2_env_configured && (
                                            <div className="form-text small text-info">
                                                <i className="bi bi-info-circle me-1"></i><code>NS2_API_KEY</code> is also active from server <code>.env</code>.
                                            </div>
                                        )}
                                    </div>

                                    <div className="bg-light p-3 rounded border small">
                                        <div className="fw-bold text-dark mb-2">Available Endpoints:</div>
                                        <div className="mb-2">
                                            <div className="text-muted">1. Fetch Timetable by <strong>Batch Code</strong> (Recommended for NS2):</div>
                                            <div className="d-flex align-items-center gap-2 mt-1">
                                                <code className="flex-grow-1 bg-white p-1 px-2 border rounded text-truncate">{sampleBatchUrl}</code>
                                                <button type="button" className="btn btn-sm btn-outline-secondary py-0 px-2" onClick={() => handleCopyText(sampleBatchUrl, 'Batch API URL')}>Copy</button>
                                            </div>
                                        </div>
                                        <div className="mb-2">
                                            <div className="text-muted">2. Fetch Full / Department Timetable (optional <code>&amp;department_code=CSE</code>):</div>
                                            <div className="d-flex align-items-center gap-2 mt-1">
                                                <code className="flex-grow-1 bg-white p-1 px-2 border rounded text-truncate">{allDeptUrl}</code>
                                                <button type="button" className="btn btn-sm btn-outline-secondary py-0 px-2" onClick={() => handleCopyText(allDeptUrl, 'Timetable API URL')}>Copy</button>
                                            </div>
                                        </div>
                                        <div>
                                            <div className="text-muted">3. List Registered Batches &amp; Batch Codes:</div>
                                            <div className="d-flex align-items-center gap-2 mt-1">
                                                <code className="flex-grow-1 bg-white p-1 px-2 border rounded text-truncate">{batchesListUrl}</code>
                                                <button type="button" className="btn btn-sm btn-outline-secondary py-0 px-2" onClick={() => handleCopyText(batchesListUrl, 'Batches API URL')}>Copy</button>
                                            </div>
                                        </div>
                                        <div className="text-muted mt-2" style={{ fontSize: '11.5px' }}>
                                            Tip: Append <code>&amp;key_style=title</code> if NS2 requires Title Case keys (<code>Course</code>, <code>Branch</code>, <code>Duration</code>, <code>Batch</code>, <code>Batch Student</code>, <code>L-T-P</code>, <code>ClassRoom</code>, etc.).
                                        </div>
                                    </div>

                                    <div className="d-flex flex-wrap align-items-center gap-2">
                                        <input
                                            type="text"
                                            className="form-control form-control-sm"
                                            style={{ maxWidth: '240px' }}
                                            placeholder="Optional Batch Code (e.g. BB2600556)"
                                            value={ns2TestBatchCode}
                                            onChange={(e) => setNs2TestBatchCode(e.target.value)}
                                        />
                                        <button
                                            type="button"
                                            className="btn btn-sm btn-info text-white"
                                            onClick={handleTestNs2Api}
                                            disabled={ns2Testing}
                                        >
                                            <i className="bi bi-lightning-charge me-1"></i>
                                            {ns2Testing ? 'Testing...' : 'Test Live Response'}
                                        </button>
                                    </div>

                                    {ns2PreviewResult && (
                                        <div className="bg-dark text-light p-2 rounded small" style={{ maxHeight: '220px', overflowY: 'auto' }}>
                                            <div className="text-info fw-semibold mb-1">
                                                Records: {ns2PreviewResult.count} | Session: {ns2PreviewResult.session?.name}
                                            </div>
                                            <pre className="mb-0" style={{ fontSize: '11px', whiteSpace: 'pre-wrap' }}>
                                                {JSON.stringify((ns2PreviewResult.data || []).slice(0, 3), null, 2)}
                                            </pre>
                                        </div>
                                    )}
                                </div>
                            );
                        })()}
                    </SettingsSection>

                    {/* ── AI Suggestions & Analytics (Beta) ── */}
                    <SettingsSection
                        title="AI Suggestions & Analytics (Beta)"
                        description="Smart insights for timetable optimization and resource management"
                        icon="magic"
                        accentColor="#f59e0b"
                    >
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
                            <InfoBanner type="info">
                                <strong>Future Feature:</strong> These AI-powered analysis tools are currently in development. They will provide automated recommendations based on your historical data and current allocations.
                            </InfoBanner>

                            <div style={{ display: 'flex', alignItems: 'flex-start', gap: '16px', padding: '12px', border: '1px dashed var(--app-border-2)', borderRadius: 'var(--radius-md)' }}>
                                <div style={{ fontSize: '24px', color: '#8b5cf6', marginTop: '-4px' }}><i className="bi bi-diagram-3-fill"></i></div>
                                <div style={{ flex: 1 }}>
                                    <h6 style={{ fontSize: '14px', fontWeight: 600, color: 'var(--text-primary)', marginBottom: '4px' }}>Class Merge Analysis</h6>
                                    <p style={{ fontSize: '12.5px', color: 'var(--text-muted)', margin: 0, marginBottom: '10px' }}>
                                        Analyze student strength and subject commonality to suggest which classes/sections should be merged or split.
                                    </p>
                                    <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => toast.info('Class Merge Analysis is coming soon!')}>
                                        <i className="bi bi-play-circle me-1"></i> Run Analysis
                                    </button>
                                </div>
                            </div>

                            <div style={{ display: 'flex', alignItems: 'flex-start', gap: '16px', padding: '12px', border: '1px dashed var(--app-border-2)', borderRadius: 'var(--radius-md)' }}>
                                <div style={{ fontSize: '24px', color: '#10b981', marginTop: '-4px' }}><i className="bi bi-calendar-check-fill"></i></div>
                                <div style={{ flex: 1 }}>
                                    <h6 style={{ fontSize: '14px', fontWeight: 600, color: 'var(--text-primary)', marginBottom: '4px' }}>Timetable Micro-Optimizations</h6>
                                    <p style={{ fontSize: '12.5px', color: 'var(--text-muted)', margin: 0, marginBottom: '10px' }}>
                                        Scan existing timetables for minor adjustments to reduce faculty idle time or fix scattered student schedules.
                                    </p>
                                    <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => toast.info('Timetable Optimization is coming soon!')}>
                                        <i className="bi bi-play-circle me-1"></i> Run Analysis
                                    </button>
                                </div>
                            </div>

                            <div style={{ display: 'flex', alignItems: 'flex-start', gap: '16px', padding: '12px', border: '1px dashed var(--app-border-2)', borderRadius: 'var(--radius-md)' }}>
                                <div style={{ fontSize: '24px', color: '#3b82f6', marginTop: '-4px' }}><i className="bi bi-building-fill-gear"></i></div>
                                <div style={{ flex: 1 }}>
                                    <h6 style={{ fontSize: '14px', fontWeight: 600, color: 'var(--text-primary)', marginBottom: '4px' }}>Smart Room Reallocation</h6>
                                    <p style={{ fontSize: '12.5px', color: 'var(--text-muted)', margin: 0, marginBottom: '10px' }}>
                                        Detect sub-optimal room usage (e.g., small classes in large halls) and suggest room swaps.
                                    </p>
                                    <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => toast.info('Smart Room Reallocation is coming soon!')}>
                                        <i className="bi bi-play-circle me-1"></i> Run Analysis
                                    </button>
                                </div>
                            </div>
                        </div>
                    </SettingsSection>
                </div>
            )}

            {/* ═══════════════════════════════════════════════════════════════ */}
            {/* TAB 2: SMS ALERT ENGINE & ANALYTICS                             */}
            {/* ═══════════════════════════════════════════════════════════════ */}
            {activeTab === 'sms' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>

                    {/* ── System Status & Engine Control Card ── */}
                    <div style={{
                        background: 'var(--app-surface)',
                        border: '1px solid var(--app-border)',
                        borderRadius: 'var(--radius-lg)',
                        padding: '20px',
                        boxShadow: 'var(--shadow-sm)'
                    }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '16px' }}>
                            <div>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '8px', flexWrap: 'wrap' }}>
                                    <span style={{ fontSize: '18px', fontWeight: 700, fontFamily: 'Outfit, sans-serif', color: 'var(--text-primary)' }}>
                                        Renflair Automated Notification & Alert Engine
                                    </span>
                                    <span className="badge" style={{ background: 'rgba(16, 185, 129, 0.15)', color: '#059669', border: '1px solid rgba(16, 185, 129, 0.3)', display: 'flex', alignItems: 'center', gap: '5px' }}>
                                        <span style={{ width: '7px', height: '7px', borderRadius: '50%', background: '#10b981', display: 'inline-block' }} />
                                        Gateway Active
                                    </span>
                                    <span className={`badge ${settings.pre_class_sms_alerts === 'enabled' ? 'bg-success-subtle text-success border border-success-subtle' : 'bg-warning-subtle text-warning border border-warning-subtle'}`} style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
                                        <i className="bi bi-clock-history" /> Pre-Class SMS: {settings.pre_class_sms_alerts === 'enabled' ? 'Enabled' : 'Disabled'}
                                    </span>
                                    <span className={`badge ${settings.pre_class_whatsapp_alerts === 'enabled' ? 'bg-success-subtle text-success border border-success-subtle' : 'bg-secondary-subtle text-secondary'}`} style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
                                        <i className="bi bi-whatsapp" /> Pre-Class WhatsApp: {settings.pre_class_whatsapp_alerts === 'enabled' ? 'Enabled' : 'Disabled'}
                                    </span>
                                    <span className={`badge ${settings.auth_sms_otp === 'enabled' ? 'bg-primary-subtle text-primary border border-primary-subtle' : 'bg-secondary-subtle text-secondary'}`} style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
                                        <i className="bi bi-shield-lock-fill" /> Login SMS OTP: {settings.auth_sms_otp === 'enabled' ? 'Enabled' : 'Disabled'}
                                    </span>
                                    <span className={`badge ${settings.auth_whatsapp_otp === 'enabled' ? 'bg-success-subtle text-success border border-success-subtle' : 'bg-secondary-subtle text-secondary'}`} style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
                                        <i className="bi bi-whatsapp" /> Login WhatsApp OTP: {settings.auth_whatsapp_otp === 'enabled' ? 'Enabled' : 'Disabled'}
                                    </span>
                                    <span className={`badge ${settings.sms_notifications === 'enabled' ? 'bg-light text-dark border' : 'bg-danger-subtle text-danger border border-danger-subtle'}`}>
                                        Master SMS: {settings.sms_notifications === 'enabled' ? 'Enabled' : 'Disabled'}
                                    </span>
                                    <span className={`badge ${settings.whatsapp_notifications === 'enabled' ? 'bg-light text-dark border' : 'bg-danger-subtle text-danger border border-danger-subtle'}`}>
                                        Master WhatsApp: {settings.whatsapp_notifications === 'enabled' ? 'Enabled' : 'Disabled'}
                                    </span>
                                </div>
                                <p style={{ fontSize: '13px', color: 'var(--text-secondary)', margin: 0, maxWidth: '750px', lineHeight: 1.5 }}>
                                    Automatic background cron scans timetables every minute for classes starting in <strong>10 minutes</strong>.
                                    Respects universal and department-specific holidays, sends engaged/substitution alerts to substitute teachers, and avoids duplicates.
                                </p>
                            </div>
                            <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
                                <button
                                    type="button"
                                    className={`btn btn-sm ${settings.pre_class_sms_alerts === 'enabled' ? 'btn-outline-danger' : 'btn-outline-success'}`}
                                    onClick={async () => {
                                        const nextVal = settings.pre_class_sms_alerts === 'enabled' ? 'disabled' : 'enabled';
                                        try {
                                            await api.put('/settings', { pre_class_sms_alerts: nextVal });
                                            setSettings(prev => ({ ...prev, pre_class_sms_alerts: nextVal }));
                                            toast.success(`10-Min Pre-Class Alerts ${nextVal === 'enabled' ? 'Enabled' : 'Disabled'}!`);
                                        } catch (err) {
                                            toast.error('Failed to update pre-class alert setting');
                                        }
                                    }}
                                    style={{ display: 'flex', alignItems: 'center', gap: '6px', fontWeight: 600, fontSize: '13px', padding: '6px 12px' }}
                                    title="Quickly turn 10-Min Pre-Class SMS alerts on or off"
                                >
                                    <i className={`bi bi-${settings.pre_class_sms_alerts === 'enabled' ? 'pause-circle' : 'play-circle'}`} />
                                    {settings.pre_class_sms_alerts === 'enabled' ? 'Disable Pre-Class SMS' : 'Enable Pre-Class SMS'}
                                </button>
                                <button
                                    type="button"
                                    className={`btn btn-sm ${settings.pre_class_whatsapp_alerts === 'enabled' ? 'btn-outline-danger' : 'btn-outline-success'}`}
                                    onClick={async () => {
                                        const nextVal = settings.pre_class_whatsapp_alerts === 'enabled' ? 'disabled' : 'enabled';
                                        try {
                                            await api.put('/settings', { pre_class_whatsapp_alerts: nextVal });
                                            setSettings(prev => ({ ...prev, pre_class_whatsapp_alerts: nextVal }));
                                            toast.success(`10-Min Pre-Class WhatsApp ${nextVal === 'enabled' ? 'Enabled' : 'Disabled'}!`);
                                        } catch (err) {
                                            toast.error('Failed to update WhatsApp alert setting');
                                        }
                                    }}
                                    style={{ display: 'flex', alignItems: 'center', gap: '6px', fontWeight: 600, fontSize: '13px', padding: '6px 12px' }}
                                    title="Quickly turn 10-Min Pre-Class WhatsApp alerts on or off"
                                >
                                    <i className={`bi bi-${settings.pre_class_whatsapp_alerts === 'enabled' ? 'pause-circle' : 'whatsapp'}`} />
                                    {settings.pre_class_whatsapp_alerts === 'enabled' ? 'Disable Pre-Class WA' : 'Enable Pre-Class WA'}
                                </button>
                                <button
                                    type="button"
                                    className="btn btn-primary"
                                    disabled={triggeringAlerts}
                                    onClick={handleTriggerAlerts}
                                    style={{ display: 'flex', alignItems: 'center', gap: '6px', fontWeight: 600, fontSize: '13px' }}
                                >
                                    {triggeringAlerts ? (
                                        <><span className="spinner-border spinner-border-sm" /> Running Check...</>
                                    ) : (
                                        <><i className="bi bi-broadcast" /> Run 10-Min Pre-Class Check Now</>
                                    )}
                                </button>
                                <button
                                    type="button"
                                    className="btn btn-outline-secondary"
                                    disabled={smsLoading}
                                    onClick={() => { fetchSmsAnalytics(); fetchSmsLogs(smsPagination.page); }}
                                    title="Refresh Analytics"
                                    style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '13px' }}
                                >
                                    <i className={`bi bi-arrow-clockwise ${smsLoading ? 'spin' : ''}`} /> Refresh
                                </button>
                            </div>
                        </div>
                    </div>

                    {/* ── KPI Metric Cards ── */}
                    {smsAnalytics && (
                        <div style={{
                            display: 'grid',
                            gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))',
                            gap: '16px'
                        }}>
                            {/* Total Sent */}
                            <div style={{
                                background: 'var(--app-surface)',
                                border: '1px solid var(--app-border)',
                                borderRadius: 'var(--radius-lg)',
                                padding: '18px 20px',
                                boxShadow: 'var(--shadow-sm)',
                                position: 'relative',
                                overflow: 'hidden'
                            }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                                    <div>
                                        <div style={{ fontSize: '12px', fontWeight: 600, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                                            Total Dispatched
                                        </div>
                                        <div style={{ fontSize: '28px', fontWeight: 700, color: 'var(--text-primary)', marginTop: '4px', fontFamily: 'Outfit, sans-serif' }}>
                                            {Number(smsAnalytics.summary.total || 0).toLocaleString()}
                                        </div>
                                        <div style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '4px' }}>
                                            Today: <strong>{Number(smsAnalytics.summary.total_today || 0).toLocaleString()}</strong> messages
                                        </div>
                                    </div>
                                    <div style={{
                                        width: '42px', height: '42px', borderRadius: '10px',
                                        background: 'rgba(59, 130, 246, 0.1)', color: '#3b82f6',
                                        display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '20px'
                                    }}>
                                        <i className="bi bi-send-fill" />
                                    </div>
                                </div>
                            </div>

                            {/* Delivered & Success Rate */}
                            <div style={{
                                background: 'var(--app-surface)',
                                border: '1px solid var(--app-border)',
                                borderRadius: 'var(--radius-lg)',
                                padding: '18px 20px',
                                boxShadow: 'var(--shadow-sm)'
                            }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                                    <div>
                                        <div style={{ fontSize: '12px', fontWeight: 600, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                                            Delivered (Success Rate)
                                        </div>
                                        <div style={{ fontSize: '28px', fontWeight: 700, color: '#16a34a', marginTop: '4px', fontFamily: 'Outfit, sans-serif' }}>
                                            {smsAnalytics.summary.successRate ?? 100}%
                                        </div>
                                        <div style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '4px' }}>
                                            Delivered: <strong>{Number(smsAnalytics.summary.delivered || 0).toLocaleString()}</strong> ({Number(smsAnalytics.summary.delivered_today || 0).toLocaleString()} today)
                                        </div>
                                    </div>
                                    <div style={{
                                        width: '42px', height: '42px', borderRadius: '10px',
                                        background: 'rgba(34, 197, 94, 0.1)', color: '#16a34a',
                                        display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '20px'
                                    }}>
                                        <i className="bi bi-patch-check-fill" />
                                    </div>
                                </div>
                            </div>

                            {/* Delivery Failures */}
                            <div style={{
                                background: 'var(--app-surface)',
                                border: '1px solid var(--app-border)',
                                borderRadius: 'var(--radius-lg)',
                                padding: '18px 20px',
                                boxShadow: 'var(--shadow-sm)'
                            }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                                    <div>
                                        <div style={{ fontSize: '12px', fontWeight: 600, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                                            Delivery Failures
                                        </div>
                                        <div style={{ fontSize: '28px', fontWeight: 700, color: Number(smsAnalytics.summary.failed) > 0 ? '#dc2626' : 'var(--text-primary)', marginTop: '4px', fontFamily: 'Outfit, sans-serif' }}>
                                            {Number(smsAnalytics.summary.failed || 0).toLocaleString()}
                                        </div>
                                        <div style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '4px' }}>
                                            Failed Today: <strong className={Number(smsAnalytics.summary.failed_today) > 0 ? 'text-danger' : ''}>{Number(smsAnalytics.summary.failed_today || 0).toLocaleString()}</strong>
                                        </div>
                                    </div>
                                    <div style={{
                                        width: '42px', height: '42px', borderRadius: '10px',
                                        background: 'rgba(239, 68, 68, 0.1)', color: '#dc2626',
                                        display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '20px'
                                    }}>
                                        <i className="bi bi-exclamation-triangle-fill" />
                                    </div>
                                </div>
                            </div>

                            {/* Invalid Phone Numbers */}
                            <div style={{
                                background: 'var(--app-surface)',
                                border: '1px solid var(--app-border)',
                                borderRadius: 'var(--radius-lg)',
                                padding: '18px 20px',
                                boxShadow: 'var(--shadow-sm)'
                            }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                                    <div>
                                        <div style={{ fontSize: '12px', fontWeight: 600, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                                            Invalid Mobile Numbers
                                        </div>
                                        <div style={{ fontSize: '28px', fontWeight: 700, color: Number(smsAnalytics.summary.invalid_numbers) > 0 ? '#d97706' : 'var(--text-primary)', marginTop: '4px', fontFamily: 'Outfit, sans-serif' }}>
                                            {Number(smsAnalytics.summary.invalid_numbers || 0).toLocaleString()}
                                        </div>
                                        <div style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '4px' }}>
                                            Requires faculty phone format update
                                        </div>
                                    </div>
                                    <div style={{
                                        width: '42px', height: '42px', borderRadius: '10px',
                                        background: 'rgba(245, 158, 11, 0.1)', color: '#d97706',
                                        display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '20px'
                                    }}>
                                        <i className="bi bi-telephone-x-fill" />
                                    </div>
                                </div>
                            </div>
                        </div>
                    )}

                    {/* ── 2-Column Analytics: Department Breakdown & Faculty Hotspots ── */}
                    {smsAnalytics && (
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(420px, 1fr))', gap: '16px' }}>

                            {/* Department-wise Failure Breakdown */}
                            <div style={{
                                background: 'var(--app-surface)',
                                border: '1px solid var(--app-border)',
                                borderRadius: 'var(--radius-lg)',
                                padding: '20px',
                                boxShadow: 'var(--shadow-sm)'
                            }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px' }}>
                                    <h6 style={{ fontSize: '14px', fontWeight: 700, color: 'var(--text-primary)', margin: 0, fontFamily: 'Outfit, sans-serif' }}>
                                        <i className="bi bi-building me-2 text-primary" />
                                        Department-wise Delivery Failures
                                    </h6>
                                    <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                                        {smsAnalytics.deptBreakdown?.length || 0} Departments
                                    </span>
                                </div>

                                {(!smsAnalytics.deptBreakdown || smsAnalytics.deptBreakdown.length === 0) ? (
                                    <div style={{ textAlign: 'center', padding: '30px 10px', color: 'var(--text-muted)', fontSize: '13px' }}>
                                        <i className="bi bi-check-circle text-success" style={{ fontSize: '28px', display: 'block', marginBottom: '6px' }} />
                                        No department delivery logs recorded yet.
                                    </div>
                                ) : (
                                    <div style={{ overflowX: 'auto' }}>
                                        <table className="table table-sm align-middle" style={{ marginBottom: 0, fontSize: '12.5px' }}>
                                            <thead>
                                                <tr style={{ color: 'var(--text-muted)', borderBottom: '1px solid var(--app-border-2)' }}>
                                                    <th>Department</th>
                                                    <th className="text-center">Sent</th>
                                                    <th className="text-center">Delivered</th>
                                                    <th className="text-center">Failed</th>
                                                    <th style={{ width: '130px' }}>Failure Rate</th>
                                                </tr>
                                            </thead>
                                            <tbody>
                                                {smsAnalytics.deptBreakdown.map((dept, idx) => (
                                                    <tr key={idx} style={{ borderBottom: '1px solid var(--app-border-2)' }}>
                                                        <td style={{ fontWeight: 600, color: 'var(--text-primary)' }}>
                                                            {dept.department_name}
                                                        </td>
                                                        <td className="text-center">{dept.total_sent}</td>
                                                        <td className="text-center text-success">{dept.delivered}</td>
                                                        <td className="text-center">
                                                            {dept.failed > 0 ? (
                                                                <span className="badge bg-danger-subtle text-danger">{dept.failed}</span>
                                                            ) : '0'}
                                                        </td>
                                                        <td>
                                                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                                                <div style={{ flex: 1, height: '6px', background: 'var(--app-border-2)', borderRadius: '3px', overflow: 'hidden' }}>
                                                                    <div style={{
                                                                        width: `${Math.min(dept.failure_rate, 100)}%`,
                                                                        height: '100%',
                                                                        background: dept.failure_rate > 20 ? '#ef4444' : (dept.failure_rate > 5 ? '#f59e0b' : '#10b981'),
                                                                        borderRadius: '3px'
                                                                    }} />
                                                                </div>
                                                                <span style={{ fontSize: '11.5px', fontWeight: 600, minWidth: '35px', textAlign: 'right', color: dept.failure_rate > 20 ? '#dc2626' : (dept.failure_rate > 5 ? '#d97706' : '#16a34a') }}>
                                                                    {dept.failure_rate}%
                                                                </span>
                                                            </div>
                                                        </td>
                                                    </tr>
                                                ))}
                                            </tbody>
                                        </table>
                                    </div>
                                )}
                            </div>

                            {/* Faculty Failure Hotspots */}
                            <div style={{
                                background: 'var(--app-surface)',
                                border: '1px solid var(--app-border)',
                                borderRadius: 'var(--radius-lg)',
                                padding: '20px',
                                boxShadow: 'var(--shadow-sm)'
                            }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px' }}>
                                    <h6 style={{ fontSize: '14px', fontWeight: 700, color: 'var(--text-primary)', margin: 0, fontFamily: 'Outfit, sans-serif' }}>
                                        <i className="bi bi-person-x-fill me-2 text-danger" />
                                        Faculty Delivery Failure Hotspots
                                    </h6>
                                    <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                                        Faculties with failed SMS
                                    </span>
                                </div>

                                {(!smsAnalytics.facultyFailures || smsAnalytics.facultyFailures.length === 0) ? (
                                    <div style={{ textAlign: 'center', padding: '30px 10px', color: 'var(--text-muted)', fontSize: '13px' }}>
                                        <i className="bi bi-shield-check text-success" style={{ fontSize: '28px', display: 'block', marginBottom: '6px' }} />
                                        Zero faculty delivery failures! All alerts reaching faculties.
                                    </div>
                                ) : (
                                    <div style={{ overflowX: 'auto', maxHeight: '280px' }}>
                                        <table className="table table-sm align-middle" style={{ marginBottom: 0, fontSize: '12.5px' }}>
                                            <thead>
                                                <tr style={{ color: 'var(--text-muted)', borderBottom: '1px solid var(--app-border-2)' }}>
                                                    <th>Faculty & Dept</th>
                                                    <th>Mobile</th>
                                                    <th className="text-center">Failures</th>
                                                    <th>Latest Error</th>
                                                </tr>
                                            </thead>
                                            <tbody>
                                                {smsAnalytics.facultyFailures.map((fac, idx) => (
                                                    <tr key={idx} style={{ borderBottom: '1px solid var(--app-border-2)' }}>
                                                        <td>
                                                            <div style={{ fontWeight: 600, color: 'var(--text-primary)' }}>{fac.faculty_name}</div>
                                                            <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>{fac.department_name}</div>
                                                        </td>
                                                        <td>
                                                            <code style={{ fontSize: '11.5px', color: fac.invalid_count > 0 ? '#dc2626' : 'var(--text-primary)' }}>
                                                                {fac.recipient_phone || 'None'}
                                                            </code>
                                                            {fac.invalid_count > 0 && (
                                                                <span className="badge bg-warning-subtle text-warning ms-1" style={{ fontSize: '10px' }}>Invalid</span>
                                                            )}
                                                        </td>
                                                        <td className="text-center">
                                                            <span className="badge bg-danger rounded-pill" style={{ fontSize: '11px' }}>
                                                                {fac.failure_count}
                                                            </span>
                                                        </td>
                                                        <td style={{ maxWidth: '180px', textOverflow: 'ellipsis', overflow: 'hidden', whiteSpace: 'nowrap', fontSize: '11.5px', color: 'var(--text-muted)' }} title={fac.latest_error}>
                                                            {fac.latest_error || 'Delivery failed'}
                                                        </td>
                                                    </tr>
                                                ))}
                                            </tbody>
                                        </table>
                                    </div>
                                )}
                            </div>

                        </div>
                    )}

                    {/* ── SMS Logs Table & Filtering Section ── */}
                    <div style={{
                        background: 'var(--app-surface)',
                        border: '1px solid var(--app-border)',
                        borderRadius: 'var(--radius-lg)',
                        padding: '20px',
                        boxShadow: 'var(--shadow-sm)'
                    }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px', flexWrap: 'wrap', gap: '10px' }}>
                            <div>
                                <h6 style={{ fontSize: '15px', fontWeight: 700, color: 'var(--text-primary)', margin: 0, fontFamily: 'Outfit, sans-serif' }}>
                                    <i className="bi bi-clock-history me-2 text-primary" />
                                    Live SMS Dispatch & Delivery Logs
                                </h6>
                                <div style={{ fontSize: '12.5px', color: 'var(--text-muted)', marginTop: '2px' }}>
                                    Showing {smsPagination.total} total log records with Renflair gateway responses
                                </div>
                            </div>
                        </div>

                        {/* Filters Bar */}
                        <div style={{
                            display: 'grid',
                            gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
                            gap: '10px',
                            marginBottom: '16px',
                            background: 'var(--app-bg)',
                            padding: '14px',
                            borderRadius: 'var(--radius-md)',
                            border: '1px solid var(--app-border-2)'
                        }}>
                            {/* Search */}
                            <div>
                                <label className="form-label" style={{ fontSize: '11.5px', fontWeight: 600, color: 'var(--text-muted)', marginBottom: '4px' }}>Search</label>
                                <div className="input-group input-group-sm">
                                    <span className="input-group-text"><i className="bi bi-search" /></span>
                                    <input
                                        type="text"
                                        className="form-control"
                                        placeholder="Phone, faculty, text..."
                                        value={smsFilters.search}
                                        onChange={e => handleFilterChange('search', e.target.value)}
                                    />
                                </div>
                            </div>

                            {/* Status Filter */}
                            {/* Delivery Status Filter */}
                            <div>
                                <label className="form-label" style={{ fontSize: '11.5px', fontWeight: 600, color: 'var(--text-muted)', marginBottom: '4px' }}>Delivery Status</label>
                                <select
                                    className="form-select form-select-sm"
                                    value={smsFilters.status}
                                    onChange={e => handleFilterChange('status', e.target.value)}
                                >
                                    <option value="ALL">All Statuses</option>
                                    <option value="DELIVERED">Delivered / Sent</option>
                                    <option value="FAILED">Failed</option>
                                    <option value="INVALID_NUMBER">Invalid Number</option>
                                </select>
                            </div>

                            {/* Channel Filter */}
                            <div>
                                <label className="form-label" style={{ fontSize: '11.5px', fontWeight: 600, color: 'var(--text-muted)', marginBottom: '4px' }}>Channel</label>
                                <select
                                    className="form-select form-select-sm"
                                    value={smsFilters.channel || 'ALL'}
                                    onChange={e => handleFilterChange('channel', e.target.value)}
                                >
                                    <option value="ALL">All Channels</option>
                                    <option value="SMS">SMS (Renflair)</option>
                                    <option value="WHATSAPP">WhatsApp (Renflair)</option>
                                </select>
                            </div>

                            {/* Alert Type Filter */}
                            <div>
                                <label className="form-label" style={{ fontSize: '11.5px', fontWeight: 600, color: 'var(--text-muted)', marginBottom: '4px' }}>Message Type</label>
                                <select
                                    className="form-select form-select-sm"
                                    value={smsFilters.message_type}
                                    onChange={e => handleFilterChange('message_type', e.target.value)}
                                >
                                    <option value="ALL">All Message Types</option>
                                    <option value="PRE_CLASS_ALERT">10-Min Pre-Class Alert</option>
                                    <option value="SUBSTITUTION_ALERT">Substituted Class Alert</option>
                                    <option value="OTP">Login OTP</option>
                                    <option value="DAILY_SCHEDULE">Daily Schedule</option>
                                </select>
                            </div>

                            {/* Department Filter */}
                            <div>
                                <label className="form-label" style={{ fontSize: '11.5px', fontWeight: 600, color: 'var(--text-muted)', marginBottom: '4px' }}>Department</label>
                                <select
                                    className="form-select form-select-sm"
                                    value={smsFilters.department_id}
                                    onChange={e => handleFilterChange('department_id', e.target.value)}
                                >
                                    <option value="ALL">All Departments</option>
                                    {departments.map(d => (
                                        <option key={d.id} value={d.id}>{d.name}</option>
                                    ))}
                                </select>
                            </div>

                            {/* Start Date */}
                            <div>
                                <label className="form-label" style={{ fontSize: '11.5px', fontWeight: 600, color: 'var(--text-muted)', marginBottom: '4px' }}>From Date</label>
                                <input
                                    type="date"
                                    className="form-control form-control-sm"
                                    value={smsFilters.startDate}
                                    onChange={e => handleFilterChange('startDate', e.target.value)}
                                />
                            </div>

                            {/* End Date */}
                            <div>
                                <label className="form-label" style={{ fontSize: '11.5px', fontWeight: 600, color: 'var(--text-muted)', marginBottom: '4px' }}>To Date</label>
                                <div style={{ display: 'flex', gap: '6px' }}>
                                    <input
                                        type="date"
                                        className="form-control form-control-sm"
                                        value={smsFilters.endDate}
                                        onChange={e => handleFilterChange('endDate', e.target.value)}
                                    />
                                    <button
                                        type="button"
                                        className="btn btn-outline-secondary btn-sm"
                                        onClick={resetSmsFilters}
                                        title="Reset Filters"
                                    >
                                        <i className="bi bi-x-lg" />
                                    </button>
                                </div>
                            </div>
                        </div>

                        {/* Logs Table */}
                        <div style={{ overflowX: 'auto', minHeight: '220px' }}>
                            {smsLogsLoading ? (
                                <div style={{ textAlign: 'center', padding: '50px 0', color: 'var(--text-muted)' }}>
                                    <div className="spinner-border text-primary spinner-border-sm me-2" role="status" />
                                    Loading message delivery logs...
                                </div>
                            ) : smsLogs.length === 0 ? (
                                <div style={{ textAlign: 'center', padding: '40px 10px', color: 'var(--text-muted)', fontSize: '13.5px' }}>
                                    <i className="bi bi-inbox" style={{ fontSize: '32px', display: 'block', marginBottom: '8px' }} />
                                    No delivery records found matching current filters.
                                </div>
                            ) : (
                                <table className="table table-hover align-middle" style={{ marginBottom: 0, fontSize: '13px' }}>
                                    <thead style={{ background: 'var(--app-bg)', borderBottom: '1px solid var(--app-border)' }}>
                                        <tr style={{ color: 'var(--text-muted)', fontSize: '12px' }}>
                                            <th>Timestamp</th>
                                            <th>Recipient</th>
                                            <th>Department</th>
                                            <th>Channel</th>
                                            <th>Alert Type</th>
                                            <th>Message Preview</th>
                                            <th>Status</th>
                                            <th>Error / Response</th>
                                            <th className="text-end">Action</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {smsLogs.map((log) => (
                                            <tr key={log.id} style={{ borderBottom: '1px solid var(--app-border-2)' }}>
                                                <td style={{ whiteSpace: 'nowrap', fontSize: '12px', color: 'var(--text-secondary)' }}>
                                                    {formatDateTime(log.created_at)}
                                                </td>
                                                <td>
                                                    <div style={{ fontWeight: 600, color: 'var(--text-primary)' }}>
                                                        {log.faculty_name || 'System / User'}
                                                    </div>
                                                    <div style={{ fontSize: '11.5px', fontFamily: 'monospace', color: 'var(--text-muted)' }}>
                                                        {log.recipient_phone}
                                                    </div>
                                                </td>
                                                <td style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
                                                    <span className="badge bg-light text-dark border" style={{ fontSize: '11.5px', fontWeight: 600 }}>
                                                        {log.department_short_name || log.department_name || 'General'}
                                                    </span>
                                                </td>
                                                <td>
                                                    <span className="badge" style={{
                                                        background: log.channel === 'WHATSAPP' ? 'rgba(34, 197, 94, 0.15)' : 'rgba(59, 130, 246, 0.15)',
                                                        color: log.channel === 'WHATSAPP' ? '#15803d' : '#1d4ed8',
                                                        border: log.channel === 'WHATSAPP' ? '1px solid rgba(34, 197, 94, 0.3)' : '1px solid rgba(59, 130, 246, 0.3)',
                                                        fontSize: '11px',
                                                        display: 'inline-flex',
                                                        alignItems: 'center',
                                                        gap: '4px'
                                                    }}>
                                                        <i className={`bi ${log.channel === 'WHATSAPP' ? 'bi-whatsapp' : 'bi-chat-text'}`} />
                                                        {log.channel === 'WHATSAPP' ? 'WhatsApp' : 'SMS'}
                                                    </span>
                                                </td>
                                                <td>
                                                    {renderMessageTypeBadge(log.message_type)}
                                                </td>
                                                <td style={{ maxWidth: '240px' }}>
                                                    <div
                                                        style={{
                                                            overflow: 'hidden',
                                                            textOverflow: 'ellipsis',
                                                            whiteSpace: 'nowrap',
                                                            color: 'var(--text-secondary)',
                                                            cursor: 'pointer'
                                                        }}
                                                        onClick={() => setSelectedMessageLog(log)}
                                                        title="Click to view full message"
                                                    >
                                                        {log.message_content}
                                                    </div>
                                                </td>
                                                <td>
                                                    {renderStatusBadge(log.status)}
                                                </td>
                                                <td style={{ maxWidth: '180px', fontSize: '12px', color: 'var(--text-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={log.error_message || log.gateway_response || ''}>
                                                    {log.error_message ? (
                                                        <span className="text-danger"><i className="bi bi-exclamation-circle me-1" />{log.error_message}</span>
                                                    ) : log.gateway_response ? (
                                                        <span>{log.gateway_response}</span>
                                                    ) : 'OK'}
                                                </td>
                                                <td className="text-end">
                                                    <div style={{ display: 'flex', gap: '4px', justifyContent: 'flex-end' }}>
                                                        <button
                                                            type="button"
                                                            className="btn btn-sm btn-outline-secondary"
                                                            onClick={() => setSelectedMessageLog(log)}
                                                            title="View details"
                                                            style={{ padding: '2px 8px', fontSize: '11.5px' }}
                                                        >
                                                            <i className="bi bi-eye" />
                                                        </button>
                                                        {(log.status === 'FAILED' || log.status === 'INVALID_NUMBER') && (
                                                            <button
                                                                type="button"
                                                                className="btn btn-sm btn-outline-warning"
                                                                disabled={retryingLogId === log.id}
                                                                onClick={() => handleRetrySms(log)}
                                                                title={`Retry dispatching via ${log.channel === 'WHATSAPP' ? 'WhatsApp' : 'SMS'}`}
                                                                style={{ padding: '2px 8px', fontSize: '11.5px' }}
                                                            >
                                                                {retryingLogId === log.id ? (
                                                                    <span className="spinner-border spinner-border-sm" />
                                                                ) : (
                                                                    <><i className="bi bi-arrow-clockwise" /> Retry</>
                                                                )}
                                                            </button>
                                                        )}
                                                    </div>
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            )}
                        </div>

                        {/* Pagination */}
                        {smsPagination.pages > 1 && (
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '16px', flexWrap: 'wrap', gap: '10px' }}>
                                <div style={{ fontSize: '12.5px', color: 'var(--text-muted)' }}>
                                    Page {smsPagination.page} of {smsPagination.pages} ({smsPagination.total} total logs)
                                </div>
                                <div style={{ display: 'flex', gap: '6px' }}>
                                    <button
                                        type="button"
                                        className="btn btn-sm btn-outline-secondary"
                                        disabled={smsPagination.page <= 1}
                                        onClick={() => fetchSmsLogs(smsPagination.page - 1)}
                                    >
                                        <i className="bi bi-chevron-left me-1" /> Previous
                                    </button>
                                    <button
                                        type="button"
                                        className="btn btn-sm btn-outline-secondary"
                                        disabled={smsPagination.page >= smsPagination.pages}
                                        onClick={() => fetchSmsLogs(smsPagination.page + 1)}
                                    >
                                        Next <i className="bi bi-chevron-right ms-1" />
                                    </button>
                                </div>
                            </div>
                        )}
                    </div>

                </div>
            )}

            {/* ── Message Detail Modal ── */}
            {selectedMessageLog && (
                <div style={{
                    position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
                    backgroundColor: 'rgba(0,0,0,0.5)', zIndex: 1050,
                    display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px'
                }} onClick={() => setSelectedMessageLog(null)}>
                    <div style={{
                        background: 'var(--app-surface)',
                        borderRadius: 'var(--radius-lg)',
                        width: '100%', maxWidth: '560px',
                        border: '1px solid var(--app-border)',
                        boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.2)',
                        overflow: 'hidden'
                    }} onClick={e => e.stopPropagation()}>
                        <div style={{ padding: '16px 20px', borderBottom: '1px solid var(--app-border-2)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                            <div style={{ fontWeight: 700, fontFamily: 'Outfit, sans-serif', fontSize: '15px', color: 'var(--text-primary)' }}>
                                <i className={`bi ${selectedMessageLog.channel === 'WHATSAPP' ? 'bi-whatsapp text-success' : 'bi-chat-text-fill text-primary'} me-2`} />
                                {selectedMessageLog.channel === 'WHATSAPP' ? 'WhatsApp' : 'SMS'} Dispatch Record #{selectedMessageLog.id}
                            </div>
                            <button type="button" className="btn-close" onClick={() => setSelectedMessageLog(null)} />
                        </div>
                        <div style={{ padding: '20px', display: 'flex', flexDirection: 'column', gap: '14px', fontSize: '13px' }}>
                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                                <div>
                                    <div style={{ fontSize: '11.5px', color: 'var(--text-muted)' }}>Recipient Faculty</div>
                                    <div style={{ fontWeight: 600, color: 'var(--text-primary)' }}>{selectedMessageLog.faculty_name || 'System / Admin'}</div>
                                </div>
                                <div>
                                    <div style={{ fontSize: '11.5px', color: 'var(--text-muted)' }}>Mobile Number</div>
                                    <div style={{ fontWeight: 600, fontFamily: 'monospace' }}>{selectedMessageLog.recipient_phone}</div>
                                </div>
                                <div>
                                    <div style={{ fontSize: '11.5px', color: 'var(--text-muted)' }}>Department</div>
                                    <div style={{ fontWeight: 600 }}>{selectedMessageLog.department_short_name || selectedMessageLog.department_name || 'General / Central'}</div>
                                </div>
                                <div>
                                    <div style={{ fontSize: '11.5px', color: 'var(--text-muted)' }}>Alert Type & Status</div>
                                    <div style={{ display: 'flex', gap: '6px', alignItems: 'center', marginTop: '2px' }}>
                                        {renderMessageTypeBadge(selectedMessageLog.message_type)}
                                        {renderStatusBadge(selectedMessageLog.status)}
                                    </div>
                                </div>
                                <div>
                                    <div style={{ fontSize: '11.5px', color: 'var(--text-muted)' }}>Dispatch Time</div>
                                    <div>{formatDateTime(selectedMessageLog.created_at)}</div>
                                </div>
                                {selectedMessageLog.alert_date && (
                                    <div>
                                        <div style={{ fontSize: '11.5px', color: 'var(--text-muted)' }}>Schedule Date</div>
                                        <div>{selectedMessageLog.alert_date}</div>
                                    </div>
                                )}
                            </div>

                            <div>
                                <div style={{ fontSize: '11.5px', color: 'var(--text-muted)', marginBottom: '4px' }}>Message Body</div>
                                <div style={{
                                    background: 'var(--app-bg)',
                                    padding: '12px',
                                    borderRadius: 'var(--radius-sm)',
                                    border: '1px solid var(--app-border-2)',
                                    fontFamily: 'monospace',
                                    fontSize: '12.5px',
                                    lineHeight: 1.5,
                                    whiteSpace: 'pre-wrap'
                                }}>
                                    {selectedMessageLog.message_content}
                                </div>
                            </div>

                            {selectedMessageLog.error_message && (
                                <div>
                                    <div style={{ fontSize: '11.5px', color: '#dc2626', marginBottom: '4px' }}>Error Details</div>
                                    <div style={{ background: 'rgba(239, 68, 68, 0.08)', color: '#dc2626', padding: '10px 12px', borderRadius: 'var(--radius-sm)', border: '1px solid rgba(239, 68, 68, 0.2)', fontSize: '12px' }}>
                                        {selectedMessageLog.error_message}
                                    </div>
                                </div>
                            )}

                            {selectedMessageLog.gateway_response && (
                                <div>
                                    <div style={{ fontSize: '11.5px', color: 'var(--text-muted)', marginBottom: '4px' }}>Gateway Response</div>
                                    <div style={{ background: 'var(--app-bg)', padding: '8px 12px', borderRadius: 'var(--radius-sm)', border: '1px solid var(--app-border-2)', fontSize: '12px', fontFamily: 'monospace' }}>
                                        {selectedMessageLog.gateway_response}
                                    </div>
                                </div>
                            )}
                        </div>
                        <div style={{ padding: '12px 20px', borderTop: '1px solid var(--app-border-2)', display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
                            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setSelectedMessageLog(null)}>
                                Close
                            </button>
                            {(selectedMessageLog.status === 'FAILED' || selectedMessageLog.status === 'INVALID_NUMBER') && (
                                <button
                                    type="button"
                                    className="btn btn-warning btn-sm"
                                    onClick={() => {
                                        const logToRetry = selectedMessageLog;
                                        setSelectedMessageLog(null);
                                        handleRetrySms(logToRetry);
                                    }}
                                >
                                    <i className="bi bi-arrow-clockwise me-1" /> Retry Dispatch
                                </button>
                            )}
                        </div>
                    </div>
                </div>
            )}

        </div>
    );
};

export default Settings;
