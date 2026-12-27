import XLSX from 'xlsx-js-style';
import { formatRoomName, formatHomeRoomName } from './roomDisplayUtils';

const isNptelSubject = (item) => {
    if (!item) return false;
    return Number(item.is_nptel) === 1 ||
        String(item.subject_code || '').toUpperCase().includes('NPTEL') ||
        String(item.subject_name || '').toUpperCase().includes('NPTEL') ||
        String(item.subject_code || '').toUpperCase().includes('MOOC') ||
        String(item.subject_name || '').toUpperCase().includes('MOOC') ||
        String(item.subject_code || '').toUpperCase().includes('SWAYAM') ||
        String(item.subject_name || '').toUpperCase().includes('SWAYAM');
};

const isRemedialEntry = (e) => {
    if (!e) return false;
    const name = String(e.subject_name || '').toLowerCase();
    const code = String(e.subject_code || '').toUpperCase();
    return name.includes('remedial') || code === 'REM' || code === 'REMEDIAL';
};

const isSelfLearningEntry = (e) => {
    if (!e) return false;
    const name = String(e.subject_name || '').toLowerCase();
    const code = String(e.subject_code || '').toUpperCase();
    return name.includes('self learning') || code === 'SL';
};

const isEngageEntry = (e) => {
    if (!e) return false;
    const name = String(e.subject_name || '').toLowerCase();
    const code = String(e.subject_code || '').toUpperCase();
    return name.includes('engage') || code === 'ENGAGE';
};

const isLibraryEntry = (e) => {
    if (!e) return false;
    if (e.isLibrary === true) return true;
    const code = String(e.subject_code || '').toUpperCase().trim();
    const name = String(e.subject_name || '').toLowerCase().trim();
    return code === 'LIB' || name === 'library period' || name === 'library';
};

const SLOT_PALETTE = {
    engaged: { fill: 'FEF08A', font: '78350F', border: 'D97706', bold: true },
    on_leave: { fill: 'FEE2E2', font: '991B1B', border: 'EF4444', bold: true },
    lab: { fill: 'D1FAE5', font: '065F46', border: '34D399', bold: false },
    theory: { fill: 'DBEAFE', font: '1E3A8A', border: '93C5FD', bold: false },
    sl_lib: { fill: 'E0F2FE', font: '0369A1', border: '7DD3FC', bold: false },
    remedial: { fill: 'FFEDD5', font: '9A3412', border: 'FDBA74', bold: false },
    engage_subj: { fill: 'F3E8FF', font: '6B21A8', border: 'D8B4FE', bold: false },
    break: { fill: 'FEF3C7', font: '92400E', border: 'F59E0B', bold: true },
    empty: { fill: 'F8FAFC', font: '94A3B8', border: 'CBD5E1', bold: false }
};

const thinBorder = (rgb = 'CBD5E1') => ({
    top: { style: 'thin', color: { rgb } },
    bottom: { style: 'thin', color: { rgb } },
    left: { style: 'thin', color: { rgb } },
    right: { style: 'thin', color: { rgb } }
});

const countWrappedLines = (text, colWidth) => {
    if (!text) return 1;
    const effectiveWidth = Math.max(8, (colWidth || 18) - 2);
    return String(text)
        .split('\n')
        .reduce((acc, line) => acc + Math.max(1, Math.ceil(line.length / effectiveWidth)), 0);
};

/**
 * Generates a color-coded, merged-lab, cleanly sized Excel workbook for Daily Timetable.
 */
export const exportDailyTimetableExcel = ({
    schema,
    sectionsToExport,
    timetable,
    deptName,
    date,
    dayName,
    generatedDateStr
}) => {
    const aoaData = [];
    const cellKindMatrix = []; // rowIdx -> colIdx -> palette key or role
    const merges = [];

    const totalCols = schema.slots.length + 3; // Class + Slots + Room + Strength
    const now = new Date();
    const downloadDateTime = now.toLocaleString('en-IN', {
        day: '2-digit', month: '2-digit', year: 'numeric',
        hour: '2-digit', minute: '2-digit', second: '2-digit',
        hour12: true
    });

    // Row 0: Banner Title
    const titleRow = ['AKS UNIVERSITY — DAILY TIMETABLE & ENGAGEMENTS REPORT'];
    while (titleRow.length < totalCols) titleRow.push('');
    aoaData.push(titleRow);
    cellKindMatrix.push({});
    merges.push({ s: { r: 0, c: 0 }, e: { r: 0, c: totalCols - 1 } });

    // Row 1: Metadata Bar
    const subtitleRow = [
        `Department: ${deptName}`,
        `Date: ${date}${dayName ? ` (${dayName})` : ''}`,
        `Generated: ${generatedDateStr}  |  Downloaded: ${downloadDateTime}`
    ];
    while (subtitleRow.length < totalCols) subtitleRow.push('');
    aoaData.push(subtitleRow);
    cellKindMatrix.push({});
    if (totalCols > 3) {
        merges.push({ s: { r: 1, c: 2 }, e: { r: 1, c: totalCols - 1 } });
    }

    // Row 2: Spacer
    aoaData.push(new Array(totalCols).fill(''));
    cellKindMatrix.push({});

    // Row 3: Table Headers
    const headers = ['Class & Section'];
    schema.slots.forEach(slot => {
        if (slot.slot_type === 'break') {
            headers.push(`LUNCH BREAK\n${slot.start_time.substring(0, 5)} - ${slot.end_time.substring(0, 5)}`);
        } else {
            headers.push(`P${slot.slot_order}\n${slot.start_time.substring(0, 5)} - ${slot.end_time.substring(0, 5)}`);
        }
    });
    headers.push('Home Room', 'Strength / Cap');
    aoaData.push(headers);
    cellKindMatrix.push({});

    // Section display name lookup
    const classIdToSections = {};
    sectionsToExport.forEach(s => {
        if (!classIdToSections[s.class_id]) classIdToSections[s.class_id] = [];
        classIdToSections[s.class_id].push(s.id);
    });
    const getSectionDisplayName = (cls) => {
        const siblings = classIdToSections[cls.class_id] || [];
        if (siblings.length <= 1) return `${cls.semester} ${cls.program_name}`;
        const sortedSiblings = [...siblings].sort((a, b) => a - b);
        const idx = sortedSiblings.indexOf(cls.id);
        return `${cls.semester} ${cls.program_name} B${idx + 1}`;
    };

    const getCellKind = (entry) => {
        if (!entry) return 'empty';
        if (entry.replacement_teacher_name) return 'engaged';
        if (entry.is_on_leave) return 'on_leave';
        if (isLibraryEntry(entry) || isSelfLearningEntry(entry)) return 'sl_lib';
        if (isRemedialEntry(entry)) return 'remedial';
        if (isEngageEntry(entry)) return 'engage_subj';
        const isLab = entry.subject_type === 'lab' || (entry.subject_type === 'both' && entry.lab_group_id);
        return isLab ? 'lab' : 'theory';
    };

    const formatSlotCellText = (entry, cls) => {
        const isLib = isLibraryEntry(entry);
        const isSL = isSelfLearningEntry(entry);
        const isRem = isRemedialEntry(entry);
        const isEngageSubj = isEngageEntry(entry);
        const isLab = !isLib && !isSL && !isRem && !isEngageSubj &&
            (entry.subject_type === 'lab' || (entry.subject_type === 'both' && entry.lab_group_id));

        const subjectLabel = isLib
            ? 'Library'
            : isSL
                ? 'Self Learning'
                : isRem
                    ? 'REMEDIAL'
                    : isEngageSubj
                        ? 'Engage Class'
                        : `${entry.subject_code || entry.subject_name || ''}${isLab && !String(entry.subject_code || '').toLowerCase().includes('lab') ? ' (Lab)' : ''}`;

        const entryRoomStr = formatRoomName(entry);
        const clsHomeRoomStr = formatRoomName(cls);
        const showRoom = !isLib && entryRoomStr && (isLab || entryRoomStr !== clsHomeRoomStr || entryRoomStr.includes(' - '));
        const roomSuffix = showRoom ? ` [${entryRoomStr}]` : '';

        const tagParts = [];
        if (Number(entry.is_online) === 1) tagParts.push('ONLINE');
        if (isNptelSubject(entry)) tagParts.push('MOOC');
        const tagSuffix = tagParts.length > 0 ? ` {${tagParts.join(', ')}}` : '';

        const teacherLabel = isRem
            ? 'Class Teacher'
            : (isLib || isSL)
                ? ''
                : (entry.teacher_name || entry.teacher_short_name || 'N/A');

        const lines = [`${subjectLabel}${roomSuffix}${tagSuffix}`];
        if (teacherLabel) lines.push(teacherLabel);
        if (entry.replacement_teacher_name) {
            lines.push(`★ ENGAGED: ${entry.replacement_teacher_name}`);
        } else if (entry.is_on_leave) {
            lines.push('[ON LEAVE]');
        }
        return lines.join('\n');
    };

    // Data Rows (R >= 4)
    sectionsToExport.forEach(cls => {
        const rowIdx = aoaData.length;
        const rowArr = [getSectionDisplayName(cls)];
        const rowKinds = { 0: 'class_col' };
        const skipSlotIndexes = new Set();

        schema.slots.forEach((slot, sIdx) => {
            const colIdx = sIdx + 1;
            if (skipSlotIndexes.has(sIdx)) {
                rowArr.push('');
                return;
            }

            if (slot.slot_type === 'break') {
                rowArr.push('Lunch Break');
                rowKinds[colIdx] = 'break';
                return;
            }

            const slotEntries = timetable.filter(t => t.section_id === cls.id && t.slot_order === slot.slot_order);
            if (slotEntries.length === 0) {
                rowArr.push('-');
                rowKinds[colIdx] = 'empty';
                return;
            }

            const entry = slotEntries[0];
            const kind = getCellKind(entry);
            rowKinds[colIdx] = kind;
            rowArr.push(slotEntries.map(e => formatSlotCellText(e, cls)).join('\n---\n'));

            // Merge consecutive slots sharing the same lab_group_id + same engagement status
            const labItem = slotEntries.find(e => e.lab_group_id);
            if (labItem && slotEntries.length === 1) {
                let endSIdx = sIdx;
                for (let nextIdx = sIdx + 1; nextIdx < schema.slots.length; nextIdx++) {
                    const nextSlot = schema.slots[nextIdx];
                    if (nextSlot.slot_type === 'break') break;
                    const nextEntry = timetable.find(t => t.section_id === cls.id && t.slot_order === nextSlot.slot_order);
                    if (
                        nextEntry &&
                        nextEntry.lab_group_id === labItem.lab_group_id &&
                        (nextEntry.replacement_teacher_name || '') === (labItem.replacement_teacher_name || '')
                    ) {
                        skipSlotIndexes.add(nextIdx);
                        rowKinds[nextIdx + 1] = kind;
                        endSIdx = nextIdx;
                    } else {
                        break;
                    }
                }
                if (endSIdx > sIdx) {
                    merges.push({ s: { r: rowIdx, c: colIdx }, e: { r: rowIdx, c: endSIdx + 1 } });
                }
            }
        });

        rowArr.push(formatHomeRoomName(cls) || '—');
        rowKinds[schema.slots.length + 1] = 'meta_col';
        rowArr.push(`${cls.student_strength || '-'} / ${cls.capacity || '-'}`);
        rowKinds[schema.slots.length + 2] = 'meta_col';

        aoaData.push(rowArr);
        cellKindMatrix.push(rowKinds);
    });

    if (aoaData.length <= 4) {
        return false;
    }

    const ws = XLSX.utils.aoa_to_sheet(aoaData);
    ws['!merges'] = merges;

    // Column widths
    const colWidths = [{ wch: 28 }];
    schema.slots.forEach(slot => {
        colWidths.push({ wch: slot.slot_type === 'break' ? 16 : 21 });
    });
    colWidths.push({ wch: 15 }, { wch: 16 });
    ws['!cols'] = colWidths;

    // Calculate dynamic row heights so wrapped text is NEVER clipped
    const rowHeights = aoaData.map((rowArr, rIdx) => {
        if (rIdx === 0) return { hpt: 32 };
        if (rIdx === 1) return { hpt: 28 };
        if (rIdx === 2) return { hpt: 10 };
        if (rIdx === 3) return { hpt: 34 };

        let maxLines = 2;
        rowArr.forEach((val, cIdx) => {
            if (!val) return;
            // Check if cell is horizontally merged to compute wider effective width
            const mergeObj = merges.find(m => m.s.r === rIdx && m.s.c === cIdx);
            let effW = colWidths[cIdx]?.wch || 20;
            if (mergeObj) {
                effW = 0;
                for (let mc = mergeObj.s.c; mc <= mergeObj.e.c; mc++) {
                    effW += colWidths[mc]?.wch || 20;
                }
            }
            const lines = countWrappedLines(val, effW);
            if (lines > maxLines) maxLines = lines;
        });
        return { hpt: Math.max(38, maxLines * 14.5 + 14) };
    });
    ws['!rows'] = rowHeights;

    // Apply per-cell styles
    const range = XLSX.utils.decode_range(ws['!ref']);
    for (let R = range.s.r; R <= range.e.r; ++R) {
        for (let C = range.s.c; C <= range.e.c; ++C) {
            const addr = XLSX.utils.encode_cell({ r: R, c: C });
            if (!ws[addr]) ws[addr] = { t: 's', v: '' };
            const cell = ws[addr];

            if (R === 0) {
                cell.s = {
                    font: { name: 'Calibri', sz: 14, bold: true, color: { rgb: 'FFFFFF' } },
                    fill: { fgColor: { rgb: '1E3A8A' } },
                    alignment: { vertical: 'center', horizontal: 'center', wrapText: true }
                };
            } else if (R === 1) {
                cell.s = {
                    font: { name: 'Calibri', sz: 10.5, bold: true, color: { rgb: '1E3A8A' } },
                    fill: { fgColor: { rgb: 'EEF2FF' } },
                    alignment: { vertical: 'center', horizontal: C < 2 ? 'left' : 'right', wrapText: true },
                    border: { bottom: { style: 'medium', color: { rgb: 'C7D2FE' } } }
                };
            } else if (R === 2) {
                cell.s = {};
            } else if (R === 3) {
                cell.s = {
                    font: { name: 'Calibri', sz: 10.5, bold: true, color: { rgb: 'FFFFFF' } },
                    fill: { fgColor: { rgb: '3730A3' } },
                    alignment: { vertical: 'center', horizontal: 'center', wrapText: true },
                    border: thinBorder('312E81')
                };
            } else {
                const kind = cellKindMatrix[R]?.[C];
                if (kind === 'class_col') {
                    cell.s = {
                        font: { name: 'Calibri', sz: 10.5, bold: true, color: { rgb: '0F172A' } },
                        fill: { fgColor: { rgb: 'F1F5F9' } },
                        alignment: { vertical: 'center', horizontal: 'left', wrapText: true },
                        border: thinBorder('CBD5E1')
                    };
                } else if (kind === 'meta_col') {
                    cell.s = {
                        font: { name: 'Calibri', sz: 10.5, bold: true, color: { rgb: '1E293B' } },
                        fill: { fgColor: { rgb: 'F8FAFC' } },
                        alignment: { vertical: 'center', horizontal: 'center', wrapText: true },
                        border: thinBorder('CBD5E1')
                    };
                } else if (kind && SLOT_PALETTE[kind]) {
                    const p = SLOT_PALETTE[kind];
                    cell.s = {
                        font: {
                            name: 'Calibri',
                            sz: 10,
                            bold: Boolean(p.bold),
                            color: { rgb: p.font }
                        },
                        fill: { fgColor: { rgb: p.fill } },
                        alignment: { vertical: 'center', horizontal: 'center', wrapText: true },
                        border: thinBorder(p.border)
                    };
                } else {
                    cell.s = {
                        font: { name: 'Calibri', sz: 10, color: { rgb: '475569' } },
                        fill: { fgColor: { rgb: 'FFFFFF' } },
                        alignment: { vertical: 'center', horizontal: 'center', wrapText: true },
                        border: thinBorder('E2E8F0')
                    };
                }
            }
        }
    }

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Daily Timetable');
    XLSX.writeFile(wb, `Daily_Timetable_Report_${date}.xlsx`);
    return true;
};
