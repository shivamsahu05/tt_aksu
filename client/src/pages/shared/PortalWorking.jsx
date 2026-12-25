import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import api from '../../utils/api';
import logoImg from '../../assets/logo.png';
import { toast } from 'react-toastify';

const ROLE_CONFIG = {
    ALL: {
        label: 'All Portals',
        color: '#4f46e5',
        bg: 'rgba(79, 70, 229, 0.10)',
        icon: 'bi-globe2',
        note: 'University-wide timetable & portal updates in progress.'
    },
    FACULTY: {
        label: 'Faculty',
        color: '#0891b2',
        bg: 'rgba(8, 145, 178, 0.10)',
        icon: 'bi-person-workspace',
        note: 'Faculty timetable, leaves & alerts are paused briefly.'
    },
    DEPARTMENT_ADMIN: {
        label: 'Department Admin',
        color: '#7c3aed',
        bg: 'rgba(124, 58, 237, 0.10)',
        icon: 'bi-building-gear',
        note: 'Department timetable & room management paused briefly.'
    },
    SUPER_ADMIN: {
        label: 'Super Admin',
        color: '#dc2626',
        bg: 'rgba(220, 38, 38, 0.10)',
        icon: 'bi-shield-fill-check',
        note: 'Admin portal paused. Settings remains open for recovery.'
    }
};

const PortalWorking = ({ liveBlocked = false }) => {
    const navigate = useNavigate();
    const { user, systemStatus, refreshSystemStatus, logout } = useAuth();

    const defaultRoleTab = user?.role && ROLE_CONFIG[user.role] ? user.role : 'ALL';
    const [selectedRoleTab, setSelectedRoleTab] = useState(defaultRoleTab);
    const [checking, setChecking] = useState(false);
    const [lastCheckInfo, setLastCheckInfo] = useState(null);
    const [autoRefresh, setAutoRefresh] = useState(liveBlocked);
    const [countdown, setCountdown] = useState(30);

    useEffect(() => {
        if (user?.role && ROLE_CONFIG[user.role]) {
            setSelectedRoleTab(user.role);
        }
    }, [user?.role]);

    const handleCheckStatus = useCallback(async (silent = false) => {
        setChecking(true);
        const start = performance.now();
        try {
            const res = await api.get('/system-status');
            const latency = Math.round(performance.now() - start);
            const data = res.data || {};
            setLastCheckInfo({
                time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
                latency,
                online: !data.maintenance_mode
            });
            if (refreshSystemStatus) {
                await refreshSystemStatus();
            }
            const userRoleBlocked = data.maintenance_mode && (!user?.role || (data.roles || []).includes(user.role));
            if (!userRoleBlocked) {
                if (liveBlocked) {
                    toast.success('Portal is back online! Redirecting...');
                    navigate('/dashboard', { replace: true });
                } else if (!silent) {
                    toast.success(`Portal Online (${latency}ms)`);
                }
            } else if (!silent) {
                toast.info('Work still in progress. Checking again shortly.');
            }
        } catch {
            setLastCheckInfo({
                time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
                latency: null,
                online: false,
                error: true
            });
            if (!silent) {
                toast.warning('Server is restarting. Retrying shortly...');
            }
        } finally {
            setChecking(false);
            setCountdown(30);
        }
    }, [liveBlocked, navigate, refreshSystemStatus, user?.role]);

    useEffect(() => {
        if (!autoRefresh) return undefined;
        const timer = setInterval(() => {
            setCountdown(prev => {
                if (prev <= 1) {
                    handleCheckStatus(true);
                    return 30;
                }
                return prev - 1;
            });
        }, 1000);
        return () => clearInterval(timer);
    }, [autoRefresh, handleCheckStatus]);

    const roleMeta = ROLE_CONFIG[selectedRoleTab] || ROLE_CONFIG.ALL;
    const isMaintenanceLive = Boolean(systemStatus?.maintenance_mode);
    const titleText = systemStatus?.title || 'Portal & Timetable Under Scheduled Work';
    const messageText = systemStatus?.message || 'Scheduled server & timetable updates are underway. Your data is safe.';
    const etaText = systemStatus?.eta || '30 Minutes';
    const activeRolesList = Array.isArray(systemStatus?.roles) && systemStatus.roles.length > 0
        ? systemStatus.roles
        : ['FACULTY', 'DEPARTMENT_ADMIN'];

    const copyPreviewLink = () => {
        navigator.clipboard?.writeText(`${window.location.origin}/working`);
        toast.success('Working page link copied!');
    };

    const handleReturnToPortal = () => {
        navigate(user ? '/dashboard' : '/login');
    };

    return (
        <div className="pw-wrapper min-vh-100 d-flex align-items-center justify-content-center py-4 px-3">
            <style>{`
                .pw-wrapper {
                    background:
                        radial-gradient(circle at 15% 15%, rgba(79, 70, 229, 0.14), transparent 42%),
                        radial-gradient(circle at 85% 20%, rgba(14, 165, 233, 0.14), transparent 40%),
                        radial-gradient(circle at 50% 90%, rgba(124, 58, 237, 0.10), transparent 45%),
                        #f8fafc;
                    color: #0f172a;
                }
                .pw-card {
                    background: rgba(255, 255, 255, 0.95);
                    backdrop-filter: blur(16px);
                    border: 1px solid rgba(148, 163, 184, 0.25);
                    border-radius: 24px;
                    box-shadow: 0 24px 60px -15px rgba(15, 23, 42, 0.12);
                    max-width: 860px;
                    width: 100%;
                }
                .pw-gear-lg {
                    animation: pwSpin 10s linear infinite;
                    display: inline-block;
                }
                .pw-gear-sm {
                    animation: pwSpinReverse 7s linear infinite;
                    display: inline-block;
                }
                .pw-pulse-dot {
                    width: 9px;
                    height: 9px;
                    border-radius: 50%;
                    display: inline-block;
                    animation: pwPulse 1.8s ease-in-out infinite;
                }
                .pw-progress-bar {
                    width: 100%;
                    background: linear-gradient(90deg, #4f46e5, #06b6d4, #7c3aed, #4f46e5);
                    background-size: 200% 100%;
                    animation: pwShimmer 2.4s linear infinite;
                }
                @keyframes pwSpin {
                    from { transform: rotate(0deg); }
                    to { transform: rotate(360deg); }
                }
                @keyframes pwSpinReverse {
                    from { transform: rotate(360deg); }
                    to { transform: rotate(0deg); }
                }
                @keyframes pwPulse {
                    0%, 100% { transform: scale(1); opacity: 1; }
                    50% { transform: scale(1.45); opacity: 0.45; }
                }
                @keyframes pwShimmer {
                    0% { background-position: 0% 50%; }
                    100% { background-position: 200% 50%; }
                }
            `}</style>

            <div className="pw-card p-3 p-sm-4 p-lg-5">
                {/* Top Header */}
                <div className="d-flex flex-wrap align-items-center justify-content-between gap-3 pb-3 mb-4 border-bottom">
                    <div className="d-flex align-items-center gap-3">
                        <div
                            className="d-flex align-items-center justify-content-center rounded-4 border bg-white shadow-sm"
                            style={{ width: '48px', height: '48px' }}
                        >
                            <img src={logoImg} alt="AKSU Logo" style={{ width: '32px', height: '32px', objectFit: 'contain' }} />
                        </div>
                        <div>
                            <div className="fw-bold fs-5 text-dark" style={{ letterSpacing: '-0.02em' }}>
                                AKS University Timetable Portal
                            </div>
                            <div className="small text-muted">System Status</div>
                        </div>
                    </div>

                    <div className="d-flex flex-wrap align-items-center gap-2">
                        <span
                            className="rounded-pill px-3 py-2 d-inline-flex align-items-center gap-2 fw-bold"
                            style={{
                                fontSize: '12px',
                                backgroundColor: isMaintenanceLive ? 'rgba(245, 158, 11, 0.16)' : 'rgba(16, 185, 129, 0.14)',
                                color: isMaintenanceLive ? '#b45309' : '#047857',
                                border: `1px solid ${isMaintenanceLive ? 'rgba(245, 158, 11, 0.4)' : 'rgba(16, 185, 129, 0.35)'}`
                            }}
                        >
                            <span
                                className="pw-pulse-dot"
                                style={{ background: isMaintenanceLive ? '#f59e0b' : '#10b981' }}
                            />
                            {isMaintenanceLive ? 'WORK IN PROGRESS' : 'PORTAL ONLINE (PREVIEW)'}
                        </span>
                        <button
                            type="button"
                            className="btn btn-sm btn-outline-secondary rounded-pill px-3"
                            onClick={copyPreviewLink}
                            title="Copy shareable link"
                        >
                            <i className="bi bi-link-45deg me-1" />Copy Link
                        </button>
                    </div>
                </div>

                {/* Main Hero Row */}
                <div className="row g-4 align-items-center mb-4">
                    <div className="col-lg-7">
                        <div
                            className="d-inline-flex align-items-center gap-2 px-3 py-1 rounded-pill mb-3 fw-semibold small"
                            style={{ background: roleMeta.bg, color: roleMeta.color }}
                        >
                            <i className={`bi ${roleMeta.icon}`} />
                            <span>{roleMeta.label}</span>
                            <span className="opacity-50">|</span>
                            <span>ETA: {etaText}</span>
                        </div>

                        <h1 className="fw-bold mb-2" style={{ fontSize: 'clamp(1.5rem, 2.6vw, 2.1rem)', letterSpacing: '-0.03em', lineHeight: 1.2 }}>
                            {titleText}
                        </h1>

                        <p className="text-secondary mb-4" style={{ fontSize: '15px', lineHeight: 1.6 }}>
                            {messageText}
                        </p>

                        <div className="d-flex flex-wrap align-items-center gap-2 mb-2">
                            <button
                                type="button"
                                className="btn btn-primary px-4 py-2 rounded-3 fw-semibold d-inline-flex align-items-center gap-2 shadow-sm"
                                onClick={() => handleCheckStatus(false)}
                                disabled={checking}
                            >
                                {checking ? (
                                    <><span className="spinner-border spinner-border-sm" />Checking...</>
                                ) : (
                                    <><i className="bi bi-arrow-clockwise" />Check Status</>
                                )}
                            </button>

                            <div className="form-check form-switch d-flex align-items-center gap-2 px-3 py-2 rounded-3 border bg-light m-0">
                                <input
                                    className="form-check-input m-0"
                                    type="checkbox"
                                    id="pwAutoCheckSwitch"
                                    checked={autoRefresh}
                                    onChange={(e) => {
                                        setAutoRefresh(e.target.checked);
                                        setCountdown(30);
                                    }}
                                    style={{ cursor: 'pointer' }}
                                />
                                <label className="form-check-label small fw-semibold text-dark" htmlFor="pwAutoCheckSwitch" style={{ cursor: 'pointer' }}>
                                    {autoRefresh ? `Auto (${countdown}s)` : 'Auto-check Off'}
                                </label>
                            </div>
                        </div>

                        {lastCheckInfo && (
                            <div className="small text-muted d-flex flex-wrap align-items-center gap-3 mt-2">
                                <span><i className="bi bi-clock me-1" />{lastCheckInfo.time}</span>
                                {lastCheckInfo.latency !== null && (
                                    <span><i className="bi bi-lightning-charge text-warning me-1" />{lastCheckInfo.latency} ms</span>
                                )}
                                <strong className={lastCheckInfo.online ? 'text-success' : 'text-warning'}>
                                    {lastCheckInfo.error ? 'Restarting' : lastCheckInfo.online ? 'Online' : 'Working'}
                                </strong>
                            </div>
                        )}
                    </div>

                    {/* Visual Card */}
                    <div className="col-lg-5">
                        <div
                            className="rounded-4 p-4 border text-center"
                            style={{
                                background: 'linear-gradient(145deg, #eef2ff 0%, #f0f9ff 55%, #f5f3ff 100%)',
                                borderColor: 'rgba(99, 102, 241, 0.25)'
                            }}
                        >
                            <div className="d-flex justify-content-center align-items-center gap-2 mb-3" style={{ minHeight: '80px' }}>
                                <i className="bi bi-gear-wide-connected text-primary pw-gear-lg" style={{ fontSize: '52px' }} />
                                <i className="bi bi-gear-fill text-info pw-gear-sm" style={{ fontSize: '32px', marginTop: '22px', marginLeft: '-10px' }} />
                            </div>

                            <div className="fw-bold text-dark mb-2">Timetable &amp; Server Maintenance</div>

                            <div className="progress rounded-pill mb-2" style={{ height: '8px', background: 'rgba(148, 163, 184, 0.22)' }}>
                                <div className="progress-bar pw-progress-bar rounded-pill" />
                            </div>
                            <div className="small text-muted">
                                {activeRolesList.map(r => r.replace('_', ' ')).join(' • ')}
                            </div>
                        </div>
                    </div>
                </div>

                {/* Compact Interactive Role Bar */}
                <div className="rounded-4 border bg-light bg-opacity-50 p-3 mb-4 d-flex flex-wrap align-items-center justify-content-between gap-2">
                    <div className="btn-group flex-wrap" role="group" aria-label="Role view switcher">
                        {Object.entries(ROLE_CONFIG).map(([key, cfg]) => {
                            const active = selectedRoleTab === key;
                            return (
                                <button
                                    key={key}
                                    type="button"
                                    className={`btn btn-sm ${active ? 'btn-primary' : 'btn-outline-secondary bg-white'}`}
                                    onClick={() => setSelectedRoleTab(key)}
                                >
                                    <i className={`bi ${cfg.icon} me-1`} />
                                    {cfg.label}
                                </button>
                            );
                        })}
                    </div>
                    <div className="small text-secondary fw-medium">
                        {roleMeta.note}
                    </div>
                </div>

                {/* Footer */}
                <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 pt-3 border-top">
                    <div className="small text-muted">
                        <i className="bi bi-shield-check text-success me-1" />
                        Saved timetables &amp; data remain safe
                    </div>

                    <div className="d-flex flex-wrap gap-2">
                        {user?.role === 'SUPER_ADMIN' && (
                            <button
                                type="button"
                                className="btn btn-sm btn-warning fw-semibold text-dark"
                                onClick={() => navigate('/admin/settings')}
                            >
                                <i className="bi bi-sliders me-1" />Settings
                            </button>
                        )}
                        {(!liveBlocked || !isMaintenanceLive) && (
                            <button
                                type="button"
                                className="btn btn-sm btn-outline-primary fw-semibold"
                                onClick={handleReturnToPortal}
                            >
                                <i className="bi bi-arrow-left me-1" />
                                {user ? 'Dashboard' : 'Login'}
                            </button>
                        )}
                        {user && (
                            <button
                                type="button"
                                className="btn btn-sm btn-outline-danger"
                                onClick={async () => {
                                    await logout();
                                    navigate('/login');
                                }}
                            >
                                <i className="bi bi-box-arrow-right me-1" />Sign Out
                            </button>
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
};

export default PortalWorking;
