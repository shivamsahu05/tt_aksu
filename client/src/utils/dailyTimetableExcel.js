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
    deptShortCode,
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
    const fileName = buildDailyExcelFilename({ dayName, deptShortCode, deptName, date, suffix: '_Color' });
    XLSX.writeFile(wb, fileName);
    return fileName;
};

const to12HrTime = (hhmmss) => {
    if (!hhmmss) return '';
    const [hStr, mStr] = String(hhmmss).split(':');
    let h = parseInt(hStr, 10);
    if (isNaN(h)) return String(hhmmss).slice(0, 5);
    if (h > 12) h -= 12;
    else if (h === 0) h = 12;
    return `${String(h).padStart(2, '0')}:${String(mStr || '00').padStart(2, '0')}`;
};

const getShortDay = (dayName, dateStr) => {
    const clean = String(dayName || '').trim();
    if (clean.length >= 3) return clean.slice(0, 1).toUpperCase() + clean.slice(1, 3).toLowerCase();
    if (dateStr) {
        const d = new Date(dateStr);
        if (!isNaN(d.getTime())) {
            return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getDay()];
        }
    }
    return 'Day';
};

const formatDateDDMMYY = (dateStr) => {
    if (!dateStr) return '';
    const m = String(dateStr).match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return { slash: `${m[3]}/${m[2]}/${m[1].slice(2)}`, underscore: `${m[3]}_${m[2]}_${m[1].slice(2)}` };
    return { slash: dateStr, underscore: String(dateStr).replace(/[^a-zA-Z0-9]+/g, '_') };
};

export const buildDailyExcelFilename = ({ dayName, deptShortCode, deptName, date, suffix = '' }) => {
    const shortDay = getShortDay(dayName, date);
    const rawDept = (deptShortCode && String(deptShortCode).trim())
        ? String(deptShortCode).trim()
        : String(deptName || 'Department')
            .replace(/^Department\s+of\s+/i, '')
            .trim();
    const cleanDept = rawDept.replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_|_$/g, '') || 'Dept';
    const { underscore } = formatDateDDMMYY(date);
    return `${shortDay}_${cleanDept}_${underscore}${suffix}.xlsx`;
};

const blackThinBorder = () => ({
    top: { style: 'thin', color: { rgb: '000000' } },
    bottom: { style: 'thin', color: { rgb: '000000' } },
    left: { style: 'thin', color: { rgb: '000000' } },
    right: { style: 'thin', color: { rgb: '000000' } }
});

/**
 * Generates the Official AKS University Daily Register Excel format matching Tue_CS_CSE_29_12_26.xlsx:
 * - Banner header (AKS University, Faculty, Department, Time Table Session, Date & Day)
 * - 12-hour period columns with vertical 'Lunch' break column
 * - 2 rows per class/merged-batch: main timetable row + compact 'Engaged' row below
 * - Red highlight for Engaged / Replacement / Leave entries
 * - Filename: Day_Department_DD_MM_YY.xlsx (e.g. Tue_CSE_29_12_26.xlsx)
 */
export const exportDailyTimetableRegisterExcel = ({
    schema,
    sectionsToExport,
    timetable,
    deptName,
    deptShortCode,
    sessionName,
    date,
    dayName
}) => {
    if (!schema?.slots || schema.slots.length === 0) return false;
    if (!sectionsToExport || sectionsToExport.length === 0) return false;

    const aoaData = [];
    const merges = [];
    const cellMeta = {}; // `${r}_${c}` -> { role, isRed, isRotatedLunch }

    const totalCols = 2 + schema.slots.length; // Day + Class + slots
    const shortDay = getShortDay(dayName, date);
    const fullDay = dayName || shortDay;
    const { slash: dateSlash } = formatDateDDMMYY(date);

    const deptHeader = (() => {
        const clean = String(deptName || 'Department of CS&CSE').trim();
        if (!clean || /^all\s+departments$/i.test(clean)) return 'All Departments';
        return /^department\s+of/i.test(clean) ? clean : `Department of ${clean}`;
    })();
    const isCsRelated = /computer|cse|cs|bca|mca|it|software|e&t/i.test(`${deptHeader} ${deptShortCode || ''}`);
    const facultyHeader = isCsRelated ? 'Faculty of E&T and FCAITS' : 'AKS University, Satna';
    const sessionHeader = sessionName ? `Time Table (${String(sessionName).toUpperCase()})` : 'Daily Time Table';

    // Row 0: University Title
    const r0 = ['AKS University, Satna (M.P.)'];
    while (r0.length < totalCols) r0.push('');
    aoaData.push(r0);
    merges.push({ s: { r: 0, c: 0 }, e: { r: 0, c: totalCols - 1 } });

    // Row 1: Faculty Header
    const r1 = [facultyHeader];
    while (r1.length < totalCols) r1.push('');
    aoaData.push(r1);
    merges.push({ s: { r: 1, c: 0 }, e: { r: 1, c: totalCols - 1 } });

    // Row 2: Department Header
    const r2 = [deptHeader];
    while (r2.length < totalCols) r2.push('');
    aoaData.push(r2);
    merges.push({ s: { r: 2, c: 0 }, e: { r: 2, c: totalCols - 1 } });

    // Row 3: Time Table Session (left) + Date & Day (right)
    const r3 = new Array(totalCols).fill('');
    const leftEndCol = Math.min(4, Math.max(2, totalCols - 5));
    const rightStartCol = Math.max(leftEndCol + 1, totalCols - 4);
    r3[0] = sessionHeader;
    r3[rightStartCol] = `Date & Day:-${dateSlash} & ${fullDay}`;
    aoaData.push(r3);
    merges.push({ s: { r: 3, c: 0 }, e: { r: 3, c: leftEndCol } });
    if (rightStartCol < totalCols - 1) {
        merges.push({ s: { r: 3, c: rightStartCol }, e: { r: 3, c: totalCols - 1 } });
    }

    // Row 4: Table Column Headers
    const headerRow = ['Day', 'Class'];
    schema.slots.forEach(slot => {
        headerRow.push(`${to12HrTime(slot.start_time)} to ${to12HrTime(slot.end_time)}`);
    });
    aoaData.push(headerRow);

    // Group sections into single or merged class rows matching UI display order
    const classIdToSections = {};
    sectionsToExport.forEach(s => {
        if (!classIdToSections[s.class_id]) classIdToSections[s.class_id] = [];
        classIdToSections[s.class_id].push(s.id);
    });
    const getSecLabel = (cls) => {
        const prog = String(cls.program_name || '').trim();
        const siblings = classIdToSections[cls.class_id] || [];
        if (siblings.length <= 1) return `${cls.semester}${prog}`;
        const sorted = [...siblings].sort((a, b) => a - b);
        const idx = sorted.indexOf(cls.id);
        return `${cls.semester}${prog}-B${idx + 1}`;
    };
    const getMergedGroupLabel = (secs) => {
        const names = secs.map(s => getSecLabel(s));
        if (names.length <= 1) return names[0] || '';
        const firstWords = names[0].split(' ');
        let commonLen = 0;
        for (let i = 0; i < firstWords.length; i++) {
            const pref = firstWords.slice(0, i + 1).join(' ');
            if (names.every(n => n.startsWith(pref))) commonLen = pref.length;
            else break;
        }
        if (commonLen > 0) {
            const pref = names[0].substring(0, commonLen);
            const suffixes = names.map(n => n.substring(commonLen).trim());
            return `${pref} ${suffixes.join(' & ')}`.trim();
        }
        return names.join(' & ');
    };

    const processedGroupIds = new Set();
    const classGroups = [];
    sectionsToExport.forEach(sec => {
        if (sec.merge_group_id) {
            if (!processedGroupIds.has(sec.merge_group_id)) {
                processedGroupIds.add(sec.merge_group_id);
                const members = sectionsToExport.filter(s => s.merge_group_id === sec.merge_group_id);
                classGroups.push({ label: getMergedGroupLabel(members), sections: members });
            }
        } else {
            classGroups.push({ label: getSecLabel(sec), sections: [sec] });
        }
    });

    const dedupeEntriesForSlot = (entriesAtSlot) => {
        const map = new Map();
        entriesAtSlot.forEach(e => {
            const key = `${e.subject_id}_${e.teacher_id || 'none'}_${e.room_id || 'none'}_${e.lab_group_id ? 'lab' : 'th'}`;
            if (!map.has(key)) {
                map.set(key, e);
            } else {
                const prev = map.get(key);
                if (!prev.replacement_teacher_name && e.replacement_teacher_name) {
                    map.set(key, e);
                }
            }
        });
        return Array.from(map.values());
    };

    const formatRegisterEntryText = (entry) => {
        if (isLibraryEntry(entry)) return 'Library';
        if (isSelfLearningEntry(entry)) return 'Self Learning';
        if (isRemedialEntry(entry)) return 'Remedial Class';

        const subjFull = String(entry.subject_name || entry.subject_code || '').trim();
        const isLab = entry.subject_type === 'lab' || (entry.subject_type === 'both' && entry.lab_group_id);
        const isOnline = Number(entry.is_online) === 1;
        const roomStr = formatRoomName(entry);
        const teacherFull = String(entry.teacher_name || entry.teacher_short_name || '').trim();

        if (isLab) {
            const subjPart = /\blab\b$/i.test(subjFull) ? subjFull : `${subjFull} LAB`;
            const roomPart = roomStr ? `(${roomStr})` : (isOnline ? '(Online)' : '');
            return `${subjPart}-${teacherFull}${roomPart}`;
        }

        const roomOrMode = roomStr ? ` (${roomStr})` : (isOnline ? ' (Online)' : '');
        if (!teacherFull || teacherFull.toLowerCase() === 'online') {
            return `${subjFull}${roomOrMode || ' (Online)'}`;
        }
        return `${subjFull} - ${teacherFull}${roomOrMode}`;
    };

    // Data Rows (2 rows per class/merged batch)
    classGroups.forEach(group => {
        const rMain = aoaData.length;
        const rEng = rMain + 1;
        const secIds = group.sections.map(s => s.id);

        const mainRow = [shortDay, group.label];
        const engRow = ['', 'Engaged'];
        merges.push({ s: { r: rMain, c: 0 }, e: { r: rEng, c: 0 } });
        cellMeta[`${rMain}_0`] = { role: 'day' };
        cellMeta[`${rMain}_1`] = { role: 'class_label' };
        cellMeta[`${rEng}_1`] = { role: 'engaged_label' };

        const skipSlots = new Set();

        schema.slots.forEach((slot, sIdx) => {
            const colIdx = 2 + sIdx;
            if (skipSlots.has(sIdx)) {
                mainRow.push('');
                engRow.push('');
                return;
            }

            if (slot.slot_type === 'break') {
                mainRow.push('Lunch');
                engRow.push('');
                cellMeta[`${rMain}_${colIdx}`] = { role: 'lunch', isRotatedLunch: true };
                cellMeta[`${rEng}_${colIdx}`] = { role: 'engaged_cell' };
                return;
            }

            const rawEntries = timetable.filter(t => secIds.includes(t.section_id) && t.slot_order === slot.slot_order);
            const slotEntries = dedupeEntriesForSlot(rawEntries);

            if (slotEntries.length === 0) {
                mainRow.push('');
                engRow.push('');
                cellMeta[`${rMain}_${colIdx}`] = { role: 'data' };
                cellMeta[`${rEng}_${colIdx}`] = { role: 'engaged_cell' };
                return;
            }

            const labEntry = slotEntries.find(e => Boolean(e.lab_group_id));
            let endSIdx = sIdx;
            if (labEntry && slotEntries.length === 1) {
                for (let nIdx = sIdx + 1; nIdx < schema.slots.length; nIdx++) {
                    const nSlot = schema.slots[nIdx];
                    if (nSlot.slot_type === 'break') break;
                    const nextMatch = timetable.some(t =>
                        secIds.includes(t.section_id) &&
                        t.slot_order === nSlot.slot_order &&
                        t.lab_group_id === labEntry.lab_group_id
                    );
                    if (nextMatch) {
                        skipSlots.add(nIdx);
                        endSIdx = nIdx;
                    } else {
                        break;
                    }
                }
                if (endSIdx > sIdx) {
                    merges.push({ s: { r: rMain, c: colIdx }, e: { r: rMain, c: 2 + endSIdx } });
                }
            }

            const mainText = slotEntries.map(formatRegisterEntryText).join(' / ');
            const hasManualEngage = slotEntries.some(e => isEngageEntry(e));
            mainRow.push(mainText);
            cellMeta[`${rMain}_${colIdx}`] = { role: 'data', isRed: hasManualEngage };

            // Engaged row text: replacement teacher name(s) or ON LEAVE indicator
            const engagedTeacherNames = [];
            const engagedLeaveOnly = [];
            slotEntries.forEach(e => {
                if (e.replacement_teacher_name) {
                    if (!engagedTeacherNames.includes(e.replacement_teacher_name)) {
                        engagedTeacherNames.push(e.replacement_teacher_name);
                    }
                } else if (isEngageEntry(e)) {
                    const engTeacher = String(e.teacher_name || e.teacher_short_name || '').trim();
                    if (engTeacher && engTeacher.toLowerCase() !== 'class teacher' && !engagedTeacherNames.includes(engTeacher)) {
                        engagedTeacherNames.push(engTeacher);
                    }
                } else if (e.is_on_leave) {
                    if (!engagedLeaveOnly.includes('ON LEAVE')) engagedLeaveOnly.push('ON LEAVE');
                }
            });
            const engagedParts = [...engagedTeacherNames, ...engagedLeaveOnly];
            const engText = engagedParts.join(' / ');
            const hasEngagedFaculty = engagedTeacherNames.length > 0;
            engRow.push(engText);
            if (endSIdx > sIdx && engText) {
                merges.push({ s: { r: rEng, c: colIdx }, e: { r: rEng, c: 2 + endSIdx } });
            }
            for (let mc = colIdx; mc <= 2 + endSIdx; mc++) {
                cellMeta[`${rEng}_${mc}`] = {
                    role: 'engaged_cell',
                    isRed: Boolean(engText),
                    isYellowHighlight: hasEngagedFaculty
                };
            }
        });

        aoaData.push(mainRow);
        aoaData.push(engRow);
    });

    if (aoaData.length <= 5) return false;

    const ws = XLSX.utils.aoa_to_sheet(aoaData);
    ws['!merges'] = merges;

    // Reference sheet widths: Day=6, Class=19, Periods=23.5, Lunch=6
    const colWidths = [{ wch: 6 }, { wch: 19 }];
    schema.slots.forEach(slot => {
        colWidths.push({ wch: slot.slot_type === 'break' ? 6 : 23.5 });
    });
    ws['!cols'] = colWidths;

    // Exact row heights matching Tue_CS_CSE_29_12_26.xlsx
    const rowHeights = aoaData.map((rowArr, rIdx) => {
        if (rIdx <= 3) return { hpt: 18 };
        if (rIdx === 4) return { hpt: 22 };
        if ((rIdx - 5) % 2 === 1) {
            // Engaged row: compact 22pt unless wrapped text needs slightly more
            const hasText = rowArr.some((v, c) => c >= 2 && v);
            return { hpt: hasText ? 26 : 22 };
        }
        let maxLines = 2;
        rowArr.forEach((val, cIdx) => {
            if (!val || cIdx === 0 || cellMeta[`${rIdx}_${cIdx}`]?.isRotatedLunch) return;
            const mergeObj = merges.find(m => m.s.r === rIdx && m.s.c === cIdx);
            let effW = colWidths[cIdx]?.wch || 23;
            if (mergeObj) {
                effW = 0;
                for (let mc = mergeObj.s.c; mc <= mergeObj.e.c; mc++) {
                    effW += colWidths[mc]?.wch || 23;
                }
            }
            const lines = countWrappedLines(val, effW);
            if (lines > maxLines) maxLines = lines;
        });
        return { hpt: Math.max(54, maxLines * 16 + 14) };
    });
    ws['!rows'] = rowHeights;

    ws['!pageSetup'] = {
        orientation: 'landscape',
        fitToWidth: 1,
        fitToHeight: 0,
        paperSize: 9
    };

    const range = XLSX.utils.decode_range(ws['!ref']);
    for (let R = range.s.r; R <= range.e.r; ++R) {
        for (let C = range.s.c; C <= range.e.c; ++C) {
            const addr = XLSX.utils.encode_cell({ r: R, c: C });
            if (!ws[addr]) ws[addr] = { t: 's', v: '' };
            const cell = ws[addr];

            if (R <= 3) {
                const isRow3Right = R === 3 && C >= rightStartCol;
                const isRow3Left = R === 3 && C <= leftEndCol;
                cell.s = {
                    font: { name: 'Times New Roman', sz: 12, bold: true, color: { rgb: '000000' } },
                    fill: { fgColor: { rgb: 'F2F2F2' } },
                    alignment: {
                        vertical: 'center',
                        horizontal: R === 3 ? (isRow3Right ? 'right' : (isRow3Left ? 'left' : 'center')) : 'center',
                        wrapText: true
                    }
                };
            } else if (R === 4) {
                cell.s = {
                    font: { name: 'Times New Roman', sz: 12, bold: true, color: { rgb: '000000' } },
                    fill: { fgColor: { rgb: 'FFFFFF' } },
                    alignment: { vertical: 'center', horizontal: 'center', wrapText: true },
                    border: blackThinBorder()
                };
            } else {
                const meta = cellMeta[`${R}_${C}`] || {};
                const isBold = meta.role === 'class_label' || meta.role === 'engaged_label' || meta.role === 'lunch' || Boolean(meta.isRed && meta.role === 'engaged_cell');
                const colorRgb = meta.isYellowHighlight ? '000000' : (meta.isRed ? 'FF0000' : '000000');
                const fillRgb = meta.isYellowHighlight ? 'FEF08A' : 'FFFFFF';
                cell.s = {
                    font: { name: 'Times New Roman', sz: 12, bold: isBold, color: { rgb: colorRgb } },
                    fill: { fgColor: { rgb: fillRgb } },
                    alignment: {
                        vertical: 'center',
                        horizontal: 'center',
                        wrapText: true,
                        ...(meta.isRotatedLunch ? { textRotation: 90 } : {})
                    },
                    border: blackThinBorder()
                };
            }
        }
    }

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Sheet1');
    const fileName = buildDailyExcelFilename({ dayName, deptShortCode, deptName, date, suffix: '' });
    XLSX.writeFile(wb, fileName);
    return fileName;
};
