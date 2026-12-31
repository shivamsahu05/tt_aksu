import React, { useMemo } from 'react';

export const toLocalDateStr = (d = new Date()) => {
    const dt = d instanceof Date ? d : new Date(d);
    const yyyy = dt.getFullYear();
    const mm = String(dt.getMonth() + 1).padStart(2, '0');
    const dd = String(dt.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
};

const addLocalDays = (baseDate, offsetDays) => {
    const d = new Date(baseDate.getFullYear(), baseDate.getMonth(), baseDate.getDate(), 12, 0, 0);
    d.setDate(d.getDate() + offsetDays);
    return d;
};

const formatShortDate = (d) =>
    new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short' }).format(d);

const formatWeekdayShort = (d) =>
    new Intl.DateTimeFormat('en-IN', { weekday: 'short' }).format(d);

const getWeekdayFullLower = (d) =>
    new Intl.DateTimeFormat('en-US', { weekday: 'long' }).format(d).toLowerCase();

/**
 * Quick date switcher buttons (Today, Tomorrow, and conditional Day After when Tomorrow is a holiday/off)
 * shared across Super Admin, Department Admin, and Faculty Daily Timetable views.
 */
const QuickDateButtons = ({ date, onChangeDate, holidays = [], schemaDays = [] }) => {
    const {
        todayStr,
        tomorrowStr,
        dayAfterStr,
        todayDate,
        tomorrowDate,
        dayAfterDate,
        todayReason,
        tomorrowReason,
    } = useMemo(() => {
        const now = new Date();
        const t0 = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12, 0, 0);
        const t1 = addLocalDays(t0, 1);

        const workingSet = new Set(
            (Array.isArray(schemaDays) ? schemaDays : [])
                .map(d => String(d.name || '').trim().toLowerCase())
                .filter(Boolean)
        );

        const holidayMap = new Map();
        (Array.isArray(holidays) ? holidays : []).forEach(h => {
            if (!h || Number(h.is_active ?? 1) === 0 || !h.holiday_date) return;
            const key = String(h.holiday_date).slice(0, 10);
            if (!holidayMap.has(key)) {
                holidayMap.set(key, h.name || 'Holiday');
            }
        });

        const getNonWorkingReason = (dObj) => {
            const ds = toLocalDateStr(dObj);
            if (holidayMap.has(ds)) return holidayMap.get(ds);
            const weekdayLower = getWeekdayFullLower(dObj);
            if (workingSet.size > 0) {
                if (!workingSet.has(weekdayLower)) {
                    return formatWeekdayShort(dObj) === 'Sun' ? 'Sunday' : 'Weekly Off';
                }
            } else if (dObj.getDay() === 0) {
                return 'Sunday';
            }
            return null;
        };

        const r0 = getNonWorkingReason(t0);
        const r1 = getNonWorkingReason(t1);

        // Only show "Day After" when Tomorrow falls on a holiday / non-working day:
        // picks the first active working day after the holiday/off stretch ends.
        let nextWorking = null;
        if (r1 !== null) {
            for (let offset = 2; offset <= 30; offset += 1) {
                const candidate = addLocalDays(t0, offset);
                if (getNonWorkingReason(candidate) === null) {
                    nextWorking = candidate;
                    break;
                }
            }
        }

        return {
            todayStr: toLocalDateStr(t0),
            tomorrowStr: toLocalDateStr(t1),
            dayAfterStr: nextWorking ? toLocalDateStr(nextWorking) : null,
            todayDate: t0,
            tomorrowDate: t1,
            dayAfterDate: nextWorking,
            todayReason: r0,
            tomorrowReason: r1,
        };
    }, [holidays, schemaDays]);

    const isTodayActive = date === todayStr;
    const isTomorrowActive = date === tomorrowStr;
    const isDayAfterActive = Boolean(dayAfterStr && date === dayAfterStr);

    return (
        <div className="d-flex flex-wrap align-items-center gap-2">
            <button
                type="button"
                onClick={() => onChangeDate(todayStr)}
                className={`btn btn-sm fw-semibold d-inline-flex align-items-center gap-1 rounded-pill px-3 ${
                    isTodayActive ? 'btn-primary shadow-sm' : 'btn-outline-primary'
                }`}
                title={`Switch to Today (${formatWeekdayShort(todayDate)}, ${formatShortDate(todayDate)})${todayReason ? ` • ${todayReason}` : ''}`}
            >
                <i className="bi bi-calendar-check"></i>
                <span>Today</span>
                <span className="opacity-75" style={{ fontSize: '0.74rem' }}>
                    ({formatShortDate(todayDate)})
                </span>
            </button>

            <button
                type="button"
                onClick={() => onChangeDate(tomorrowStr)}
                className={`btn btn-sm fw-semibold d-inline-flex align-items-center gap-1 rounded-pill px-3 ${
                    isTomorrowActive
                        ? (tomorrowReason ? 'btn-warning shadow-sm' : 'btn-primary shadow-sm')
                        : (tomorrowReason ? 'btn-outline-warning' : 'btn-outline-primary')
                }`}
                style={isTomorrowActive && tomorrowReason ? { color: '#111827' } : undefined}
                title={`Switch to Tomorrow (${formatWeekdayShort(tomorrowDate)}, ${formatShortDate(tomorrowDate)})${tomorrowReason ? ` • Holiday / Off: ${tomorrowReason}` : ''}`}
            >
                <i className="bi bi-calendar-plus"></i>
                <span>Tomorrow</span>
                <span className="opacity-75" style={{ fontSize: '0.74rem' }}>
                    ({formatShortDate(tomorrowDate)})
                </span>
                {tomorrowReason && (
                    <span className="badge bg-warning border border-dark border-opacity-10 ms-1" style={{ fontSize: '0.65rem', color: '#111827' }}>
                        {tomorrowReason}
                    </span>
                )}
            </button>

            {dayAfterStr && dayAfterDate && (
                <button
                    type="button"
                    onClick={() => onChangeDate(dayAfterStr)}
                    className={`btn btn-sm fw-semibold d-inline-flex align-items-center gap-1 rounded-pill px-3 ${
                        isDayAfterActive ? 'btn-success shadow-sm' : 'btn-outline-success'
                    }`}
                    title={`Next working day after ${tomorrowReason}: ${formatWeekdayShort(dayAfterDate)}, ${formatShortDate(dayAfterDate)}`}
                >
                    <i className="bi bi-calendar-event-fill"></i>
                    <span>Day After</span>
                    <span className="opacity-75" style={{ fontSize: '0.74rem' }}>
                        ({formatWeekdayShort(dayAfterDate)}, {formatShortDate(dayAfterDate)})
                    </span>
                </button>
            )}
        </div>
    );
};

export default QuickDateButtons;
