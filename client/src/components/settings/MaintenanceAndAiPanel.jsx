import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import api from '../../utils/api';
import { toast } from 'react-toastify';
import { useAuth } from '../../context/AuthContext';

const PanelCard = ({ title, description, children, icon, accentColor }) => (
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

const AI_MODELS = [
    {
        key: 'class_merge',
        endpoint: '/settings/ai/class-merge-analysis',
        title: 'Class Merge & Split Analysis',
        subtitle: 'Analyze student strength and subject commonality to suggest which classes/sections should be merged or split.',
        scoreLabel: 'Batch Fit Score',
        icon: 'bi-diagram-3-fill',
        color: '#8b5cf6',
        badgeBg: '#f3e8ff'
    },
    {
        key: 'micro_optimization',
        endpoint: '/settings/ai/micro-optimizations',
        title: 'Timetable Micro-Optimizations',
        subtitle: 'Scan existing timetables for minor adjustments to reduce faculty idle time or fix scattered student schedules.',
        scoreLabel: 'Compactness Score',
        icon: 'bi-calendar-check-fill',
        color: '#10b981',
        badgeBg: '#ecfdf5'
    },
    {
        key: 'room_reallocation',
        endpoint: '/settings/ai/room-reallocation',
        title: 'Smart Room Reallocation',
        subtitle: 'Detect sub-optimal room usage (e.g., small classes in large halls) and suggest room swaps.',
        scoreLabel: 'Utilization Score',
        icon: 'bi-building-fill-gear',
        color: '#3b82f6',
        badgeBg: '#eff6ff'
    }
];

const TrendSparkChart = ({ points = [], color = '#4f46e5' }) => {
    if (!points || points.length === 0) {
        return (
            <div className="text-center text-muted small py-3 bg-light rounded border">
                No previous runs logged yet. Run this analysis once or twice to track score trends over time!
            </div>
        );
    }

    const width = 560;
    const height = 135;
    const padX = 28;
    const padY = 20;
    const innerW = width - padX * 2;
    const innerH = height - padY * 2;
    const stepX = points.length > 1 ? innerW / (points.length - 1) : 0;

    const coords = points.map((pt, idx) => {
        const val = Math.max(0, Math.min(100, Number(pt.score_metric || 0)));
        const x = points.length === 1 ? width / 2 : padX + idx * stepX;
        const y = padY + innerH - (val / 100) * innerH;
        return { x, y, val, pt };
    });

    const polylinePoints = coords.map(c => `${c.x},${c.y}`).join(' ');
    const areaPoints = coords.length > 1
        ? `${coords[0].x},${padY + innerH} ${polylinePoints} ${coords[coords.length - 1].x},${padY + innerH}`
        : null;

    return (
        <div className="border rounded p-3 bg-white">
            <div className="d-flex justify-content-between align-items-center mb-2">
                <span className="small fw-bold text-dark">
                    <i className="bi bi-graph-up-arrow me-1" style={{ color }}></i>Historical Score &amp; Issue Trend ({points.length} run{points.length > 1 ? 's' : ''})
                </span>
                <span className="small text-muted">0% – 100% scale</span>
            </div>
            <svg viewBox={`0 0 ${width} ${height}`} style={{ width: '100%', height: '140px', overflow: 'visible' }}>
                {[0, 50, 100].map(g => {
                    const gy = padY + innerH - (g / 100) * innerH;
                    return (
                        <g key={g}>
                            <line x1={padX} y1={gy} x2={width - padX} y2={gy} stroke="#e2e8f0" strokeDasharray="4 4" />
                            <text x={2} y={gy + 4} fontSize="10" fill="#94a3b8">{g}%</text>
                        </g>
                    );
                })}
                {areaPoints && (
                    <polygon points={areaPoints} fill={`${color}18`} />
                )}
                {coords.length > 1 && (
                    <polyline fill="none" stroke={color} strokeWidth="2.5" points={polylinePoints} />
                )}
                {coords.map((c, idx) => (
                    <g key={c.pt.id || idx}>
                        <circle cx={c.x} cy={c.y} r="4.5" fill="#ffffff" stroke={color} strokeWidth="2.5" />
                        <text x={c.x} y={c.y - 9} textAnchor="middle" fontSize="10" fontWeight="700" fill={color}>
                            {Math.round(c.val)}%
                        </text>
                    </g>
                ))}
            </svg>
            <div className="d-flex flex-wrap gap-2 mt-2">
                {points.slice(-5).map((pt, i) => (
                    <span key={pt.id || i} className="badge bg-light text-dark border fw-normal" style={{ fontSize: '0.72rem' }}>
                        Run #{i + 1}: <strong>{Math.round(Number(pt.score_metric || 0))}%</strong> ({pt.issue_count} issues) • {new Date(pt.created_at).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })}
                    </span>
                ))}
            </div>
        </div>
    );
};

const MaintenanceAndAiPanel = ({ selectedDepartment = '' }) => {
    const { user } = useAuth();
    const navigate = useNavigate();

    // Duplicate Cleanup State
    const [isAnalyzingDup, setIsAnalyzingDup] = useState(false);
    const [dupResult, setDupResult] = useState(null);

    // AI Models + Trend State
    const [trends, setTrends] = useState({ class_merge: [], micro_optimization: [], room_reallocation: [] });
    const [runningKey, setRunningKey] = useState('');
    const [activeModalModel, setActiveModalModel] = useState(null); // { config, data }
    const [modalFilter, setModalFilter] = useState('ALL');
    const [modalSearch, setModalSearch] = useState('');

    useEffect(() => {
        fetchTrends();
    }, [selectedDepartment]);

    const fetchTrends = async () => {
        try {
            const deptQ = selectedDepartment ? `?department_id=${selectedDepartment}` : '';
            const res = await api.get(`/settings/ai/trends${deptQ}`);
            if (res.data?.success) {
                setTrends(res.data.data || { class_merge: [], micro_optimization: [], room_reallocation: [] });
            }
        } catch {
            // non-fatal if trends table not initialized yet
        }
    };

    const handleAnalyzeDuplicates = async () => {
        setIsAnalyzingDup(true);
        try {
            const deptQ = selectedDepartment ? `?department_id=${selectedDepartment}` : '';
            const res = await api.get(`/settings/analyze-duplicates${deptQ}`);
            if (res.data.success) {
                setDupResult(res.data);
                if (res.data.total === 0) {
                    const Swal = (await import('sweetalert2')).default;
                    Swal.fire('No Duplicates', 'No duplicate records found in your scope.', 'info');
                }
            }
        } catch (error) {
            toast.error(error.response?.data?.message || 'Failed to analyze duplicates');
        } finally {
            setIsAnalyzingDup(false);
        }
    };

    const handleCleanupDuplicates = async () => {
        const Swal = (await import('sweetalert2')).default;
        const result = await Swal.fire({
            title: 'Are you sure?',
            text: 'This action will permanently delete the detected duplicate records.',
            icon: 'warning',
            showCancelButton: true,
            confirmButtonColor: '#ef4444',
            cancelButtonColor: '#6b7280',
            confirmButtonText: 'Confirm & Clean'
        });

        if (result.isConfirmed) {
            try {
                const deptQ = selectedDepartment ? `?department_id=${selectedDepartment}` : '';
                const res = await api.delete(`/settings/cleanup-duplicates${deptQ}`);
                if (res.data.success) {
                    setDupResult(null);
                    Swal.fire('Cleaned!', res.data.message, 'success');
                }
            } catch (error) {
                Swal.fire('Error', error.response?.data?.message || 'Failed to cleanup duplicate data', 'error');
            }
        }
    };

    const handleRunAiAnalysis = async (modelCfg) => {
        setRunningKey(modelCfg.key);
        try {
            const deptQ = selectedDepartment ? `?department_id=${selectedDepartment}` : '';
            const res = await api.get(`${modelCfg.endpoint}${deptQ}`);
            if (res.data?.success) {
                setActiveModalModel({ config: modelCfg, data: res.data });
                setModalFilter('ALL');
                setModalSearch('');
                setTrends(prev => ({
                    ...prev,
                    [modelCfg.key]: res.data.trend || prev[modelCfg.key] || []
                }));
            }
        } catch (error) {
            toast.error(error.response?.data?.message || `Failed to run ${modelCfg.title}`);
        } finally {
            setRunningKey('');
        }
    };

    const portalBase = user?.role === 'SUPER_ADMIN'
        ? '/admin'
        : (user?.role === 'DEPARTMENT_ADMIN' ? '/department' : '/faculty');

    const getQuickActionRoute = (modelKey) => {
        if (modelKey === 'class_merge') return `${portalBase}/classes`;
        if (modelKey === 'micro_optimization') return user?.role === 'FACULTY' ? '/faculty/timetable-manager' : `${portalBase}/timetable`;
        return `${portalBase}/rooms`;
    };

    const filteredRecommendations = useMemo(() => {
        if (!activeModalModel?.data?.recommendations) return [];
        const recs = activeModalModel.data.recommendations;
        const q = modalSearch.trim().toLowerCase();
        return recs.filter(r => {
            if (modalFilter !== 'ALL' && r.type !== modalFilter) return false;
            if (!q) return true;
            return JSON.stringify(r).toLowerCase().includes(q);
        });
    }, [activeModalModel, modalFilter, modalSearch]);

    const recommendationTypes = useMemo(() => {
        const recs = activeModalModel?.data?.recommendations || [];
        return [...new Set(recs.map(r => r.type).filter(Boolean))];
    }, [activeModalModel]);

    return (
        <>
            {/* ── System Maintenance ── */}
            <PanelCard
                title="System Maintenance"
                description="Tools to keep your database clean and optimized"
                icon="tools"
                accentColor="#7c3aed"
            >
                <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                    <div style={{ display: 'flex', alignItems: 'flex-start', gap: '16px', flexWrap: 'wrap' }}>
                        <div style={{ flex: 1, minWidth: '240px' }}>
                            <h6 style={{ fontSize: '14px', fontWeight: 600, color: 'var(--text-primary)', marginBottom: '4px' }}>Cleanup Duplicate Data</h6>
                            <p style={{ fontSize: '12.5px', color: 'var(--text-muted)', margin: 0 }}>
                                Automatically identify and safely remove exact duplicate entries in teachers, classes, and timetable records.
                            </p>
                        </div>
                        <button
                            type="button"
                            className="btn btn-outline-primary"
                            disabled={isAnalyzingDup}
                            onClick={handleAnalyzeDuplicates}
                        >
                            {isAnalyzingDup ? (
                                <><span className="spinner-border spinner-border-sm me-2" role="status" />Analyzing...</>
                            ) : (
                                <><i className="bi bi-search" style={{ marginRight: '6px' }} />Analyze Duplicates</>
                            )}
                        </button>
                    </div>

                    {dupResult && dupResult.total > 0 && (
                        <div style={{ background: 'rgba(239, 68, 68, 0.05)', border: '1px solid rgba(239, 68, 68, 0.2)', borderRadius: 'var(--radius-md)', padding: '16px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px' }}>
                            <div>
                                <h6 style={{ color: '#dc2626', fontWeight: 600, fontSize: '14px', marginBottom: '8px' }}>
                                    <i className="bi bi-exclamation-triangle-fill me-2" />
                                    {dupResult.total} Duplicates Found
                                </h6>
                                <ul style={{ margin: 0, paddingLeft: '20px', fontSize: '13px', color: 'var(--text-secondary)' }}>
                                    {dupResult.details.teachers > 0 && <li>{dupResult.details.teachers} duplicate teachers</li>}
                                    {dupResult.details.classes > 0 && <li>{dupResult.details.classes} duplicate classes</li>}
                                    {dupResult.details.timetable > 0 && <li>{dupResult.details.timetable} duplicate timetable entries</li>}
                                </ul>
                            </div>
                            <button type="button" className="btn btn-danger" onClick={handleCleanupDuplicates}>
                                <i className="bi bi-trash" style={{ marginRight: '6px' }} />
                                Confirm &amp; Clean
                            </button>
                        </div>
                    )}
                </div>
            </PanelCard>

            {/* ── AI Suggestions, Analytics & Trend Models ── */}
            <PanelCard
                title="AI Suggestions & Analytics (Live Models)"
                description="Smart data-driven insights and historical trends for timetable optimization and resource management"
                icon="magic"
                accentColor="#f59e0b"
            >
                <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                    {/* Trend Summary Strip across all 3 models */}
                    <div className="row g-3 mb-1">
                        {AI_MODELS.map(m => {
                            const list = trends[m.key] || [];
                            const latest = list[list.length - 1];
                            const prev = list.length >= 2 ? list[list.length - 2] : null;
                            const delta = latest && prev ? Math.round(Number(latest.score_metric) - Number(prev.score_metric)) : null;
                            return (
                                <div key={m.key} className="col-md-4">
                                    <div className="border rounded p-3 h-100" style={{ backgroundColor: m.badgeBg }}>
                                        <div className="d-flex justify-content-between align-items-center mb-1">
                                            <span className="small fw-bold" style={{ color: m.color }}>
                                                <i className={`bi ${m.icon} me-1`}></i>{m.scoreLabel}
                                            </span>
                                            {delta !== null && (
                                                <span className={`badge ${delta >= 0 ? 'bg-success' : 'bg-danger'}`} style={{ fontSize: '0.68rem' }}>
                                                    {delta >= 0 ? `+${delta}%` : `${delta}%`}
                                                </span>
                                            )}
                                        </div>
                                        <div className="fs-4 fw-bold text-dark">
                                            {latest ? `${Math.round(Number(latest.score_metric))}%` : 'Not Run'}
                                        </div>
                                        <div className="small text-muted">
                                            {latest ? `${latest.issue_count} insight(s) • ${list.length} tracked run(s)` : 'Click Run Analysis below to track'}
                                        </div>
                                    </div>
                                </div>
                            );
                        })}
                    </div>

                    {AI_MODELS.map(m => (
                        <div key={m.key} style={{ display: 'flex', alignItems: 'flex-start', gap: '16px', padding: '14px', border: '1px solid var(--app-border-2)', borderRadius: 'var(--radius-md)', flexWrap: 'wrap' }}>
                            <div style={{ fontSize: '24px', color: m.color, marginTop: '-2px' }}><i className={`bi ${m.icon}`}></i></div>
                            <div style={{ flex: 1, minWidth: '240px' }}>
                                <h6 style={{ fontSize: '14px', fontWeight: 600, color: 'var(--text-primary)', marginBottom: '4px' }}>{m.title}</h6>
                                <p style={{ fontSize: '12.5px', color: 'var(--text-muted)', margin: 0, marginBottom: '10px' }}>{m.subtitle}</p>
                                <button
                                    type="button"
                                    className="btn btn-sm btn-outline-primary fw-semibold"
                                    disabled={runningKey === m.key}
                                    onClick={() => handleRunAiAnalysis(m)}
                                >
                                    {runningKey === m.key ? (
                                        <><span className="spinner-border spinner-border-sm me-2" role="status" />Analyzing...</>
                                    ) : (
                                        <><i className="bi bi-play-circle me-1"></i> Run Analysis &amp; View Trends</>
                                    )}
                                </button>
                            </div>
                        </div>
                    ))}
                </div>
            </PanelCard>

            {/* ── Interactive AI Analysis & Trend Modal ── */}
            {activeModalModel && (
                <div className="modal fade show d-block" style={{ backgroundColor: 'rgba(15, 23, 42, 0.55)' }} tabIndex="-1">
                    <div className="modal-dialog modal-xl modal-dialog-centered modal-dialog-scrollable">
                        <div className="modal-content border-0 shadow-lg">
                            <div className="modal-header border-bottom">
                                <h5 className="modal-title fw-bold d-flex align-items-center gap-2">
                                    <i className={`bi ${activeModalModel.config.icon}`} style={{ color: activeModalModel.config.color }}></i>
                                    <span>{activeModalModel.config.title}</span>
                                    {activeModalModel.data?.summary?.session_name && (
                                        <span className="badge bg-light text-dark border small fw-normal">
                                            Session: {activeModalModel.data.summary.session_name}
                                        </span>
                                    )}
                                </h5>
                                <button type="button" className="btn-close" onClick={() => setActiveModalModel(null)}></button>
                            </div>
                            <div className="modal-body p-4">
                                {/* Summary KPIs */}
                                <div className="row g-3 mb-4">
                                    <div className="col-sm-3">
                                        <div className="border rounded p-3 bg-light">
                                            <div className="small text-muted">{activeModalModel.config.scoreLabel}</div>
                                            <div className="fs-3 fw-bold" style={{ color: activeModalModel.config.color }}>
                                                {activeModalModel.data?.summary?.score ?? 100}%
                                            </div>
                                        </div>
                                    </div>
                                    <div className="col-sm-3">
                                        <div className="border rounded p-3 bg-light">
                                            <div className="small text-muted">Items Scanned</div>
                                            <div className="fs-3 fw-bold text-dark">
                                                {activeModalModel.data?.summary?.total_scanned ?? 0}
                                            </div>
                                        </div>
                                    </div>
                                    <div className="col-sm-3">
                                        <div className="border rounded p-3 bg-light">
                                            <div className="small text-muted">Suggestions Found</div>
                                            <div className="fs-3 fw-bold text-primary">
                                                {activeModalModel.data?.recommendations?.length ?? 0}
                                            </div>
                                        </div>
                                    </div>
                                    <div className="col-sm-3">
                                        <div className="border rounded p-3 bg-light">
                                            <div className="small text-muted">
                                                {activeModalModel.config.key === 'class_merge'
                                                    ? 'Est. Weekly Slots Saved'
                                                    : activeModalModel.config.key === 'micro_optimization'
                                                        ? 'Faculty / Student Gaps'
                                                        : 'Mismatch / Undersized'}
                                            </div>
                                            <div className="fs-3 fw-bold text-dark">
                                                {activeModalModel.config.key === 'class_merge'
                                                    ? (activeModalModel.data?.summary?.est_slots_saved ?? 0)
                                                    : activeModalModel.config.key === 'micro_optimization'
                                                        ? `${activeModalModel.data?.summary?.faculty_gaps ?? 0} / ${activeModalModel.data?.summary?.student_gaps ?? 0}`
                                                        : `${activeModalModel.data?.summary?.underutilized ?? 0} / ${activeModalModel.data?.summary?.building_mismatch ?? 0}`}
                                            </div>
                                        </div>
                                    </div>
                                </div>

                                {/* Trend Visualization */}
                                <div className="mb-4">
                                    <TrendSparkChart
                                        points={activeModalModel.data?.trend || []}
                                        color={activeModalModel.config.color}
                                    />
                                </div>

                                {/* Search & Type Filter */}
                                <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
                                    <div className="d-flex flex-wrap gap-1">
                                        <button
                                            type="button"
                                            className={`btn btn-sm ${modalFilter === 'ALL' ? 'btn-primary' : 'btn-outline-secondary'}`}
                                            onClick={() => setModalFilter('ALL')}
                                        >
                                            All ({activeModalModel.data?.recommendations?.length || 0})
                                        </button>
                                        {recommendationTypes.map(t => (
                                            <button
                                                key={t}
                                                type="button"
                                                className={`btn btn-sm ${modalFilter === t ? 'btn-primary' : 'btn-outline-secondary'}`}
                                                onClick={() => setModalFilter(t)}
                                            >
                                                {t.replace(/_/g, ' ')}
                                            </button>
                                        ))}
                                    </div>
                                    <input
                                        type="text"
                                        className="form-control form-control-sm"
                                        style={{ maxWidth: '250px' }}
                                        placeholder="Search class, teacher, room..."
                                        value={modalSearch}
                                        onChange={e => setModalSearch(e.target.value)}
                                    />
                                </div>

                                {/* Detailed Recommendations */}
                                {filteredRecommendations.length === 0 ? (
                                    <div className="text-center py-4 bg-light rounded border text-muted">
                                        <i className="bi bi-check-circle-fill text-success fs-3 d-block mb-2"></i>
                                        No optimization issues matched your filter — looking great!
                                    </div>
                                ) : (
                                    <div className="table-responsive border rounded" style={{ maxHeight: '320px', overflowY: 'auto' }}>
                                        <table className="table table-hover table-sm align-middle mb-0 small">
                                            <thead className="table-light" style={{ position: 'sticky', top: 0 }}>
                                                {activeModalModel.config.key === 'class_merge' && (
                                                    <tr>
                                                        <th>Type</th>
                                                        <th>Dept</th>
                                                        <th>Class / Section</th>
                                                        <th>Partner / Action</th>
                                                        <th>Strength</th>
                                                        <th>Insight</th>
                                                    </tr>
                                                )}
                                                {activeModalModel.config.key === 'micro_optimization' && (
                                                    <tr>
                                                        <th>Type</th>
                                                        <th>Dept</th>
                                                        <th>Teacher / Class</th>
                                                        <th>Day</th>
                                                        <th>Gap / Sparse Info</th>
                                                        <th>Recommendation</th>
                                                    </tr>
                                                )}
                                                {activeModalModel.config.key === 'room_reallocation' && (
                                                    <tr>
                                                        <th>Issue</th>
                                                        <th>Dept</th>
                                                        <th>Class &amp; Slot</th>
                                                        <th>Current Room</th>
                                                        <th>Usage</th>
                                                        <th>Suggested Room</th>
                                                    </tr>
                                                )}
                                            </thead>
                                            <tbody>
                                                {filteredRecommendations.map((rec, idx) => (
                                                    <tr key={idx}>
                                                        <td>
                                                            <span className={`badge ${['SPLIT', 'OVERCROWDED', 'FACULTY_GAP'].includes(rec.type) ? 'bg-warning text-dark' : 'bg-info text-dark'}`}>
                                                                {rec.type}
                                                            </span>
                                                        </td>
                                                        <td className="fw-semibold">{rec.department_code}</td>
                                                        {activeModalModel.config.key === 'class_merge' && (
                                                            <>
                                                                <td className="fw-semibold">{rec.class_label}</td>
                                                                <td>{rec.partner_label}</td>
                                                                <td>{rec.combined_strength} / {rec.max_capacity}</td>
                                                                <td className="text-muted">{rec.reason}</td>
                                                            </>
                                                        )}
                                                        {activeModalModel.config.key === 'micro_optimization' && (
                                                            <>
                                                                <td className="fw-semibold">{rec.target_name}</td>
                                                                <td>{rec.day_name}</td>
                                                                <td><span className="badge bg-light text-dark border">{rec.gap_periods}</span></td>
                                                                <td className="text-muted">{rec.suggestion}</td>
                                                            </>
                                                        )}
                                                        {activeModalModel.config.key === 'room_reallocation' && (
                                                            <>
                                                                <td>
                                                                    <div className="fw-semibold">{rec.class_label}</div>
                                                                    <div className="text-muted" style={{ fontSize: '0.72rem' }}>{rec.day_slot}</div>
                                                                </td>
                                                                <td>{rec.current_room}</td>
                                                                <td>{rec.student_strength} ({rec.utilization_pct}%)</td>
                                                                <td className="text-primary fw-medium">{rec.suggested_room}</td>
                                                            </>
                                                        )}
                                                    </tr>
                                                ))}
                                            </tbody>
                                        </table>
                                    </div>
                                )}
                            </div>
                            <div className="modal-footer bg-light d-flex justify-content-between">
                                <button
                                    type="button"
                                    className="btn btn-outline-primary btn-sm"
                                    onClick={() => {
                                        const dest = getQuickActionRoute(activeModalModel.config.key);
                                        setActiveModalModel(null);
                                        navigate(dest);
                                    }}
                                >
                                    <i className="bi bi-box-arrow-up-right me-1"></i>Open Related Module
                                </button>
                                <button type="button" className="btn btn-secondary btn-sm" onClick={() => setActiveModalModel(null)}>Close</button>
                            </div>
                        </div>
                    </div>
                </div>
            )}
        </>
    );
};

export default MaintenanceAndAiPanel;
