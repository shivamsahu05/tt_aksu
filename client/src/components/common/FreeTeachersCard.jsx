import React, { useState, useMemo, useEffect } from 'react';

const PAGE_SIZE = 20;

const FreeTeachersCard = ({ freeTeachers = [], loading = false }) => {
    const [page, setPage] = useState(1);
    const [search, setSearch] = useState('');

    const filtered = useMemo(() => {
        const list = Array.isArray(freeTeachers) ? freeTeachers : [];
        if (!search.trim()) return list;
        const q = search.trim().toLowerCase();
        return list.filter(
            (t) =>
                (t.full_name || '').toLowerCase().includes(q) ||
                (t.short_name || '').toLowerCase().includes(q) ||
                (t.employee_code || '').toLowerCase().includes(q)
        );
    }, [freeTeachers, search]);

    const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
    const safePage = Math.min(page, totalPages);

    useEffect(() => {
        setPage(1);
    }, [search, freeTeachers]);

    const paginated = useMemo(() => {
        const start = (safePage - 1) * PAGE_SIZE;
        return filtered.slice(start, start + PAGE_SIZE);
    }, [filtered, safePage]);

    return (
        <div
            style={{
                marginTop: '24px',
                background: 'var(--app-surface)',
                border: '1px solid var(--app-border)',
                borderRadius: '16px',
                boxShadow: 'var(--shadow-sm)',
                overflow: 'hidden',
            }}
        >
            <div
                style={{
                    padding: '16px 20px',
                    borderBottom: '1px solid var(--app-border-2)',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    gap: '10px',
                }}
            >
                <div>
                    <div
                        style={{
                            fontFamily: 'Outfit, sans-serif',
                            fontWeight: 700,
                            fontSize: '15px',
                            color: 'var(--text-primary)',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '8px',
                        }}
                    >
                        <span>Free Teachers (Zero Workload)</span>
                        <span
                            className="badge bg-success-subtle text-success border border-success-subtle"
                            style={{ fontSize: '11px' }}
                        >
                            {filtered.length} teacher{filtered.length === 1 ? '' : 's'}
                        </span>
                    </div>
                    <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '2px' }}>
                        Teachers with no assigned subjects
                    </div>
                </div>

                {Array.isArray(freeTeachers) && freeTeachers.length > 0 && (
                    <input
                        type="text"
                        className="form-control form-control-sm"
                        style={{ width: '220px', fontSize: '12.5px' }}
                        placeholder="Search name / Emp ID..."
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                    />
                )}
            </div>

            <div style={{ padding: 0, overflowX: 'auto' }}>
                <table className="table table-hover mb-0" style={{ fontSize: '13px' }}>
                    <thead style={{ background: 'var(--app-surface-2)' }}>
                        <tr>
                            <th style={{ color: 'var(--text-muted)', fontWeight: 600, padding: '12px 20px', width: '60px' }}>#</th>
                            <th style={{ color: 'var(--text-muted)', fontWeight: 600, padding: '12px 20px' }}>Name</th>
                            <th style={{ color: 'var(--text-muted)', fontWeight: 600, padding: '12px 20px' }}>Short Name</th>
                            <th style={{ color: 'var(--text-muted)', fontWeight: 600, padding: '12px 20px' }}>Employee Code</th>
                        </tr>
                    </thead>
                    <tbody>
                        {loading ? (
                            <tr>
                                <td colSpan="4" style={{ padding: '20px', textAlign: 'center', color: 'var(--text-muted)' }}>
                                    Loading...
                                </td>
                            </tr>
                        ) : paginated.length > 0 ? (
                            paginated.map((teacher, idx) => (
                                <tr key={teacher.id || `${teacher.employee_code || teacher.full_name}_${idx}`}>
                                    <td style={{ padding: '12px 20px', color: 'var(--text-muted)' }}>
                                        {(safePage - 1) * PAGE_SIZE + idx + 1}
                                    </td>
                                    <td style={{ padding: '12px 20px', fontWeight: 500 }}>{teacher.full_name}</td>
                                    <td style={{ padding: '12px 20px' }}>{teacher.short_name || '-'}</td>
                                    <td style={{ padding: '12px 20px', color: 'var(--text-muted)' }}>
                                        {teacher.employee_code || '-'}
                                    </td>
                                </tr>
                            ))
                        ) : (
                            <tr>
                                <td colSpan="4" style={{ padding: '32px 16px', textAlign: 'center', color: 'var(--text-muted)' }}>
                                    No free teachers found.
                                </td>
                            </tr>
                        )}
                    </tbody>
                </table>
            </div>

            {!loading && filtered.length > PAGE_SIZE && (
                <div
                    style={{
                        padding: '10px 20px',
                        borderTop: '1px solid var(--app-border-2)',
                        background: 'var(--app-surface-2)',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        flexWrap: 'wrap',
                        gap: '8px',
                    }}
                >
                    <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                        Showing {(safePage - 1) * PAGE_SIZE + 1}–{Math.min(safePage * PAGE_SIZE, filtered.length)} of {filtered.length} free teachers
                    </span>
                    <div className="btn-group btn-group-sm">
                        <button
                            type="button"
                            className="btn btn-outline-secondary"
                            disabled={safePage <= 1}
                            onClick={() => setPage((p) => Math.max(1, p - 1))}
                        >
                            Prev
                        </button>
                        <button type="button" className="btn btn-outline-secondary disabled">
                            Page {safePage} / {totalPages}
                        </button>
                        <button
                            type="button"
                            className="btn btn-outline-secondary"
                            disabled={safePage >= totalPages}
                            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                        >
                            Next
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
};

export default FreeTeachersCard;
