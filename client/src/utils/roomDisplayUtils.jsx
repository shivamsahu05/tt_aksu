import React from 'react';

/**
 * Formats a scheduled entry or section room relative to the class's active building.
 * Returns "<room> - <building>" when the room is in a different building than the class.
 */
export const formatRoomName = (entry) => {
    if (!entry || !entry.room_number) return null;
    if (
        entry.room_building_id &&
        entry.class_building_id &&
        Number(entry.room_building_id) !== Number(entry.class_building_id)
    ) {
        return `${entry.room_number} - ${entry.room_building_name || 'Other Block'}`;
    }
    return entry.room_number;
};

/**
 * Formats a section's home room relative to its department building (and class override building).
 * Returns "<room> - <building>" when the class or home room is in a different building than the department.
 */
export const formatHomeRoomName = (sec) => {
    if (!sec || !sec.room_number) return '-';
    const effectiveHomeBuildingId = sec.room_building_id || sec.class_building_id;
    const effectiveHomeBuildingName = sec.room_building_name || sec.class_building_name;
    if (
        (sec.dept_building_id && effectiveHomeBuildingId && Number(sec.dept_building_id) !== Number(effectiveHomeBuildingId)) ||
        (sec.room_building_id && sec.class_building_id && Number(sec.room_building_id) !== Number(sec.class_building_id))
    ) {
        return `${sec.room_number} - ${effectiveHomeBuildingName || 'Other Block'}`;
    }
    return sec.room_number;
};

/**
 * Renders a room badge for timetable slot cells ([room] + warning pill when cross-building).
 */
export const renderRoomBadge = (rStr) => {
    if (!rStr || rStr === '-') return null;
    if (rStr.includes(' - ')) {
        const idx = rStr.indexOf(' - ');
        const room = rStr.slice(0, idx);
        const block = rStr.slice(idx + 3);
        return (
            <span className="d-inline-flex flex-wrap align-items-center justify-content-center">
                <span>[{room}]</span>
                <span
                    className="badge bg-warning text-dark border border-warning ms-1 px-1 py-0 shadow-sm"
                    style={{ fontSize: '0.65rem', lineHeight: '1.2' }}
                >
                    {block}
                </span>
            </span>
        );
    }
    return <span>[{rStr}]</span>;
};

/**
 * Renders slash-separated home room labels for the table Room column without brackets.
 */
export const renderHomeRoomLabel = (roomLabel) => {
    if (!roomLabel || roomLabel === '-') return '-';
    return String(roomLabel)
        .split(' / ')
        .map((rl, idx) => {
            if (!rl || rl === '-') {
                return <React.Fragment key={idx}>{idx > 0 ? ' / ' : ''}{rl}</React.Fragment>;
            }
            if (rl.includes(' - ')) {
                const idxSplit = rl.indexOf(' - ');
                const room = rl.slice(0, idxSplit);
                const block = rl.slice(idxSplit + 3);
                return (
                    <React.Fragment key={idx}>
                        {idx > 0 ? ' / ' : ''}
                        <span className="d-inline-flex flex-wrap align-items-center justify-content-center gap-1">
                            <span>{room} -</span>
                            <span
                                className="badge bg-warning text-dark border border-warning px-1 py-0 shadow-sm"
                                style={{ fontSize: '0.65rem', lineHeight: '1.2' }}
                            >
                                {block}
                            </span>
                        </span>
                    </React.Fragment>
                );
            }
            return <React.Fragment key={idx}>{idx > 0 ? ' / ' : ''}{rl}</React.Fragment>;
        });
};

/**
 * Formats class + semester + batch/section label for a teacher's personal timetable slot
 * (e.g. "4 BTech CSE B1" for multi-section classes, or "4 BTech CSE" for single-section).
 */
export const formatTeacherClassLabel = (entry) => {
    if (!entry) return '';
    if (entry.is_merged && entry.merged_class_name) {
        return entry.merged_class_name;
    }
    const termPrefix = entry.semester
        ? (entry.term_type === 'yearly' ? `Y${entry.semester}` : String(entry.semester))
        : '';
    const prog = entry.program_name || '';
    const base = [termPrefix, prog].filter(Boolean).join(' ').trim();
    const totalSecs = Number(entry.total_sections || 1);
    const rawSec = String(entry.section_name || '').trim();
    if (totalSecs > 1) {
        const batchSuffix = /^B\d+$/i.test(rawSec)
            ? rawSec.toUpperCase()
            : (entry.section_seq ? `B${entry.section_seq}` : rawSec);
        return batchSuffix ? `${base} ${batchSuffix}`.trim() : base;
    }
    if (rawSec && rawSec.toUpperCase() !== 'A') {
        return `${base} ${rawSec}`.trim();
    }
    return base;
};

/**
 * Renders room + building pill badge for teacher personal timetable slots.
 * Highlights cross-building or cross-department rooms clearly with a warning block badge.
 */
export const renderTeacherRoomBadge = (entry) => {
    if (!entry || !entry.room_number) return null;
    const room = entry.room_number;
    const block = entry.room_building_name || '';
    const isCrossBuilding = Boolean(
        (entry.teacher_building_id && entry.room_building_id && Number(entry.teacher_building_id) !== Number(entry.room_building_id)) ||
        (entry.class_building_id && entry.room_building_id && Number(entry.class_building_id) !== Number(entry.room_building_id)) ||
        (entry.department_id && entry.class_department_id && Number(entry.department_id) !== Number(entry.class_department_id))
    );

    return (
        <span className="d-inline-flex flex-wrap align-items-center justify-content-center gap-1">
            <span>[{room}]</span>{' '}
            {block && (
                <span
                    className={
                        isCrossBuilding
                            ? 'badge bg-warning text-dark border border-warning px-1 py-0 shadow-sm'
                            : 'badge bg-light text-secondary border px-1 py-0'
                    }
                    style={{ fontSize: '0.65rem', lineHeight: '1.2' }}
                    title={isCrossBuilding ? `Other Building / Dept: ${block}` : block}
                >
                    {block}
                </span>
            )}
        </span>
    );
};
