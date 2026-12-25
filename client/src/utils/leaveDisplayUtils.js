/**
 * Shared display, badge, and filtering helpers for Leave Management across
 * Super Admin, Department Admin, and Faculty portals.
 */

export function toLocalDayStart(value) {
    if (!value) return null;
    if (value instanceof Date) {
        if (Number.isNaN(value.getTime())) return null;
        return new Date(value.getFullYear(), value.getMonth(), value.getDate());
    }
    const str = String(value).trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
        const [y, m, d] = str.split('-').map(Number);
        return new Date(y, m - 1, d);
    }
    const dt = new Date(str);
    if (Number.isNaN(dt.getTime())) return null;
    return new Date(dt.getFullYear(), dt.getMonth(), dt.getDate());
}

export function getDayAnchor(offsetDays = 0) {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), now.getDate() + offsetDays);
}

/**
 * Returns a priority tag when a leave covers Today or Tomorrow.
 */
export function getLeavePeriodTag(leave) {
    const start = toLocalDayStart(leave?.leave_start);
    const end = toLocalDayStart(leave?.leave_end || leave?.leave_start);
    if (!start || !end) return null;

    const today = getDayAnchor(0);
    if (start <= today && end >= today) {
        return { key: 'today', label: 'Today', bg: '#fee2e2', color: '#b91c1c', border: '#fecaca' };
    }
    const tomorrow = getDayAnchor(1);
    if (start <= tomorrow && end >= tomorrow) {
        return { key: 'tomorrow', label: 'Tomorrow', bg: '#fef3c7', color: '#b45309', border: '#fde68a' };
    }
    return null;
}

export function filterLeavesByOption(leaves, filterOption = 'all') {
    if (!Array.isArray(leaves)) return [];
    if (!filterOption || filterOption === 'all') return leaves;

    const today = getDayAnchor(0);
    const tomorrow = getDayAnchor(1);
    const next3Days = getDayAnchor(2);
    const startOfMonth = new Date(today.getFullYear(), today.getMonth(), 1);
    const endOfMonth = new Date(today.getFullYear(), today.getMonth() + 1, 0);
    const startOfLastMonth = new Date(today.getFullYear(), today.getMonth() - 1, 1);
    const endOfLastMonth = new Date(today.getFullYear(), today.getMonth(), 0);

    return leaves.filter((l) => {
        const lStart = toLocalDayStart(l.leave_start);
        const lEnd = toLocalDayStart(l.leave_end || l.leave_start);
        if (!lStart || !lEnd) return false;

        switch (filterOption) {
            case 'today':
                return lStart <= today && lEnd >= today;
            case 'tomorrow':
                return lStart <= tomorrow && lEnd >= tomorrow;
            case 'next3days':
                return lStart <= next3Days && lEnd >= today;
            case 'this_month':
                return lStart <= endOfMonth && lEnd >= startOfMonth;
            case 'last_month':
                return lStart <= endOfLastMonth && lEnd >= startOfLastMonth;
            default:
                return true;
        }
    });
}

export function formatAppliedOn(appliedAt) {
    if (!appliedAt) return '—';
    const dt = new Date(appliedAt);
    if (Number.isNaN(dt.getTime())) return '—';
    return dt.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

export function formatLeaveRange(leaveStart, leaveEnd) {
    const start = toLocalDayStart(leaveStart);
    const end = toLocalDayStart(leaveEnd || leaveStart);
    if (!start || !end) return '—';
    const startLabel = start.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
    const endLabel = end.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
    return start.getTime() === end.getTime() ? endLabel : `${startLabel} – ${endLabel}`;
}
