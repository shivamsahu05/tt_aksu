/**
 * exportToExcel.js
 * ─────────────────────────────────────────────────────────────────────────────
 * Reusable utility to export any dataset to a beautifully styled Excel (.xlsx)
 * file. Shows a SweetAlert2 preview dialog before downloading.
 *
 * Usage:
 *   import { exportToExcel } from '../../utils/exportToExcel';
 *
 *   exportToExcel({
 *     filename: 'Teachers_Export',
 *     sheetName: 'Teachers',
 *     columns: [
 *       { header: 'Full Name',    key: 'full_name' },
 *       { header: 'Department',   key: 'department_name' },
 *       { header: 'Status',       key: row => row.is_active ? 'Active' : 'Inactive' },
 *     ],
 *     data: teachers,            // array of objects
 *     notes: [                   // Optional: notes shown in preview & in sheet
 *       '✅ Includes: Full Name, Short Name, Department, Designation, Status',
 *       '❌ Excluded: Photos, Secondary Departments, Passwords',
 *     ],
 *   });
 */

import XLSX from 'xlsx-js-style';

// ─── Color Palette ─────────────────────────────────────────────────────────────
const COLORS = {
    headerBg:      '3730A3',   // Rich Indigo-800 header background
    headerFg:      'FFFFFF',   // White header text
    headerBorder:  '1E1B4B',   // Deep Indigo border for header
    evenRowBg:     'FFFFFF',   // Clean white for even rows
    oddRowBg:      'F8FAFC',   // Soft slate tint for odd rows
    borderColor:   'CBD5E1',   // Crisp slate-300 border
    notesBg:       'EEF2FF',   // Soft indigo tint for notes/info rows
    notesFg:       '312E81',   // Deep indigo text for notes
    notesAltBg:    'F8FAFC',   // Subtle slate tint for secondary note rows
    titleBg:       '1E1B4B',   // Deep indigo for title banner
    titleFg:       'FFFFFF',
    activeBg:      'DCFCE7',   // Soft green badge bg
    activeFg:      '166534',   // Dark green badge text
    inactiveBg:    'FEE2E2',   // Soft red badge bg
    inactiveFg:    '991B1B',   // Dark red badge text
    textDark:      '0F172A',   // Slate-900 primary text
};

// ─── Helper: cell style builder ────────────────────────────────────────────────
const makeStyle = ({
    bgColor = 'FFFFFF',
    fontColor = COLORS.textDark,
    bold = false,
    italic = false,
    size = 10,
    wrapText = true,
    halign = 'left',
    borderColor = COLORS.borderColor,
    numFmt = null,
} = {}) => {
    const style = {
        font: { name: 'Calibri', sz: size, bold, italic, color: { rgb: fontColor } },
        fill: { fgColor: { rgb: bgColor }, patternType: 'solid' },
        border: {
            top:    { style: 'thin', color: { rgb: borderColor } },
            bottom: { style: 'thin', color: { rgb: borderColor } },
            left:   { style: 'thin', color: { rgb: borderColor } },
            right:  { style: 'thin', color: { rgb: borderColor } },
        },
        alignment: { horizontal: halign, vertical: 'center', wrapText },
    };
    if (numFmt) style.numFmt = numFmt;
    return style;
};

const CENTER_HEADER_RE = /^(s\.?no\.?|sn|short name|employee code|semester|capacity|batch capacity|credits?|l-t-p|l credit|t credit|p credit|nptel\/swayam|mobile|status|class status|is active)$/i;
const STATUS_HEADER_RE = /^(status|class status)$/i;
const BOLD_ACCENT_RE = /^(s\.?no\.?|sn|employee code|short name|full name|subject code)$/i;

// ─── Main Export Function ───────────────────────────────────────────────────────
export const exportToExcel = async ({
    filename,
    sheetName = 'Data',
    columns,
    data,
    notes = [],
    excludeTitleAndNotes = false,
    plainBody = false,
    skipPreview = false,
}) => {
    // Lazy import SweetAlert2
    const Swal = (await import('sweetalert2')).default;

    if (!skipPreview) {
        // ── Build preview HTML ──────────────────────────────────────────────────
        const includeLines = notes.filter(n => n.startsWith('✅'));
        const excludeLines = notes.filter(n => n.startsWith('❌'));
        const otherLines   = notes.filter(n => !n.startsWith('✅') && !n.startsWith('❌'));

        const noteHtml = `
        <div style="text-align:left;font-size:13px;line-height:1.7;">
            <div style="font-weight:700;font-size:14px;color:#1e1b4b;margin-bottom:10px;">
                📊 Export Preview — <span style="color:#4f46e5">${filename}</span>
            </div>
            <div style="background:#f0f0ff;border:1px solid #c7d2fe;border-radius:8px;padding:12px;margin-bottom:10px;">
                <div style="font-weight:600;color:#4f46e5;margin-bottom:6px;">📋 Details</div>
                <div>Sheet: <strong>${sheetName}</strong></div>
                <div>Total Records: <strong>${data.length}</strong></div>
                <div>Columns: <strong>${columns.length}</strong></div>
            </div>
            ${includeLines.length > 0 ? `
            <div style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:8px;padding:10px;margin-bottom:8px;">
                <div style="font-weight:600;color:#15803d;margin-bottom:4px;">Included in Export</div>
                ${includeLines.map(l => `<div style="color:#166534;font-size:12px;">${l}</div>`).join('')}
            </div>` : ''}
            ${excludeLines.length > 0 ? `
            <div style="background:#fef2f2;border:1px solid #fecaca;border-radius:8px;padding:10px;margin-bottom:8px;">
                <div style="font-weight:600;color:#dc2626;margin-bottom:4px;">Not Included</div>
                ${excludeLines.map(l => `<div style="color:#991b1b;font-size:12px;">${l}</div>`).join('')}
            </div>` : ''}
            ${otherLines.length > 0 ? `
            <div style="background:#fffbeb;border:1px solid #fde68a;border-radius:8px;padding:10px;">
                ${otherLines.map(l => `<div style="color:#92400e;font-size:12px;">${l}</div>`).join('')}
            </div>` : ''}
        </div>
    `;

        const result = await Swal.fire({
            title: 'Export to Excel',
            html: noteHtml,
            icon: 'info',
            showCancelButton: true,
            confirmButtonColor: '#4f46e5',
            cancelButtonColor: '#6b7280',
            confirmButtonText: '<i class="bi bi-file-earmark-excel me-2"></i>Download Excel',
            cancelButtonText: 'Cancel',
            width: 500,
        });

        if (!result.isConfirmed) return;
    }

    // ── Build workbook and trigger download ──────────────────────────────────
    const ws = buildStyledWorksheet({
        filename,
        columns,
        data,
        notes,
        excludeTitleAndNotes,
        plainBody,
    });
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, sanitizeSheetName(sheetName, new Set()));

    const safeFilename = filename.replace(/[/\\?%*:|"<>]/g, '_');
    XLSX.writeFile(wb, `${safeFilename}_${new Date().toISOString().split('T')[0]}.xlsx`);

    Swal.fire({
        title: 'Downloaded!',
        text: `${safeFilename}.xlsx has been saved to your downloads folder.`,
        icon: 'success',
        timer: 2500,
        showConfirmButton: false,
        toast: true,
        position: 'top-end',
    });
};

const sanitizeSheetName = (rawName, usedNames) => {
    const cleaned = String(rawName || 'Sheet')
        .replace(/[:\\/?*[\]]/g, ' ')
        .trim()
        .slice(0, 31) || 'Sheet';
    let candidate = cleaned;
    let suffix = 2;
    while (usedNames.has(candidate.toLowerCase())) {
        const tag = ` (${suffix})`;
        candidate = `${cleaned.slice(0, 31 - tag.length)}${tag}`;
        suffix += 1;
    }
    usedNames.add(candidate.toLowerCase());
    return candidate;
};

/**
 * Builds a single styled worksheet from column & row definitions.
 */
const buildStyledWorksheet = ({
    filename = 'Export',
    columns,
    data,
    notes = [],
    excludeTitleAndNotes = false,
    plainBody = false,
}) => {
    const ws = {};
    const totalCols = columns.length;

    const getCellValue = (col, row, ri) => {
        const raw = typeof col.key === 'function' ? col.key(row, ri) : (row[col.key] ?? '');
        return raw === null || raw === undefined ? '' : raw;
    };

    // Estimate column widths upfront so headers & wrapped row heights fit cleanly
    const colWidths = columns.map((col) => {
        const headerStr = String(col.header || '');
        const isSerialCol = /^(s\.?no\.?|sn|sr|l|t|p)$/i.test(headerStr);
        const maxDataLen = data.reduce((max, row, ri) => {
            const valStr = String(getCellValue(col, row, ri));
            const longestLine = valStr.split('\n').reduce((m, line) => Math.max(m, line.length), 0);
            return Math.max(max, longestLine);
        }, 0);
        const minW = isSerialCol ? 6 : 12;
        const maxW = isSerialCol ? 9 : 48;
        return { wch: Math.min(Math.max(headerStr.length + 4, maxDataLen + 3, minW), maxW) };
    });
    const totalTableChars = Math.max(colWidths.reduce((s, c) => s + c.wch, 0), 80);

    const setMergedBannerRow = (rowIdx, text, style) => {
        if (!ws['!merges']) ws['!merges'] = [];
        for (let c = 0; c < totalCols; c++) {
            const ref = XLSX.utils.encode_cell({ r: rowIdx, c });
            ws[ref] = { v: c === 0 ? text : '', t: 's', s: style };
        }
        if (totalCols > 1) {
            ws['!merges'].push({ s: { r: rowIdx, c: 0 }, e: { r: rowIdx, c: totalCols - 1 } });
        }
    };

    // Top title & stacked metadata rows
    let dataStartRow = 0;
    const baseRowHeights = [];

    if (!excludeTitleAndNotes) {
        const displayTitle = filename.replace(/_/g, ' ');
        const exportedAt = new Date().toLocaleString('en-IN', { dateStyle: 'long', timeStyle: 'short' });
        const titleText = `${displayTitle}   |   Exported on ${exportedAt}   |   Records: ${data.length}`;
        setMergedBannerRow(
            0,
            titleText,
            makeStyle({
                bgColor: COLORS.titleBg,
                fontColor: COLORS.titleFg,
                bold: true,
                size: 12,
                wrapText: true,
                halign: 'left',
                borderColor: COLORS.titleBg,
            })
        );
        const titleLines = Math.max(1, Math.ceil(titleText.length / Math.max(totalTableChars - 6, 60)));
        baseRowHeights.push({ hpt: Math.max(28, titleLines * 18 + 10) });

        let nextRow = 1;
        notes.forEach((note, ni) => {
            const noteText = String(note || '').trim();
            if (!noteText) return;
            setMergedBannerRow(
                nextRow,
                noteText,
                makeStyle({
                    bgColor: ni % 2 === 0 ? COLORS.notesBg : COLORS.notesAltBg,
                    fontColor: COLORS.notesFg,
                    italic: false,
                    size: 9.5,
                    wrapText: true,
                    halign: 'left',
                })
            );
            const estLines = Math.max(1, Math.ceil(noteText.length / Math.max(totalTableChars - 8, 70)));
            baseRowHeights.push({ hpt: Math.max(20, estLines * 14 + 8) });
            nextRow += 1;
        });

        dataStartRow = nextRow;
    }

    // Headers row
    const headerRow = dataStartRow;
    columns.forEach((col, ci) => {
        const ref = XLSX.utils.encode_cell({ r: headerRow, c: ci });
        ws[ref] = {
            v: col.header,
            t: 's',
            s: makeStyle({
                bgColor: COLORS.headerBg,
                fontColor: COLORS.headerFg,
                bold: true,
                size: 10.5,
                wrapText: true,
                halign: 'center',
                borderColor: COLORS.headerBorder,
            }),
        };
    });
    baseRowHeights.push({ hpt: 26 });

    // Data rows + dynamic heights
    const dataRowHeights = [];
    data.forEach((row, ri) => {
        const rowIndex = headerRow + 1 + ri;
        const baseBg = plainBody ? 'FFFFFF' : (ri % 2 === 0 ? COLORS.evenRowBg : COLORS.oddRowBg);
        let maxLines = 1;

        columns.forEach((col, ci) => {
            const ref = XLSX.utils.encode_cell({ r: rowIndex, c: ci });
            const headerStr = String(col.header || '');
            const value = getCellValue(col, row, ri);

            const isNum = typeof value === 'number' && !Number.isNaN(value);
            const isStatusCol = !plainBody && STATUS_HEADER_RE.test(headerStr);
            const isCenter = col.align === 'center' || CENTER_HEADER_RE.test(headerStr);
            const isBold = !plainBody && BOLD_ACCENT_RE.test(headerStr);

            let cellBg = baseBg;
            let cellFg = COLORS.textDark;
            let cellBold = isBold;

            if (isStatusCol) {
                const lowerVal = String(value).trim().toLowerCase();
                if (lowerVal === 'active' || lowerVal === 'yes' || lowerVal === 'present') {
                    cellBg = COLORS.activeBg;
                    cellFg = COLORS.activeFg;
                    cellBold = true;
                } else if (lowerVal === 'inactive' || lowerVal === 'deactive' || lowerVal === 'no') {
                    cellBg = COLORS.inactiveBg;
                    cellFg = COLORS.inactiveFg;
                    cellBold = true;
                }
            }

            const strVal = String(value);
            const colCharWidth = Math.max(colWidths[ci]?.wch - 3 || 10, 8);
            const linesInCell = strVal.split('\n').reduce((acc, part) => (
                acc + Math.max(1, Math.ceil(part.length / colCharWidth))
            ), 0);
            if (linesInCell > maxLines) maxLines = linesInCell;

            const isMobileCol = /^mobile$/i.test(headerStr);
            ws[ref] = {
                v: isMobileCol ? strVal : value,
                t: (!isMobileCol && isNum) ? 'n' : 's',
                s: makeStyle({
                    bgColor: cellBg,
                    fontColor: cellFg,
                    bold: cellBold,
                    size: 10,
                    wrapText: true,
                    halign: col.align || (isCenter ? 'center' : 'left'),
                    numFmt: isMobileCol ? '@' : null,
                }),
            };
        });

        dataRowHeights.push({ hpt: Math.min(Math.max(22, maxLines * 14 + 8), 96) });
    });

    const lastRow = headerRow + data.length;
    ws['!ref'] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: lastRow, c: totalCols - 1 } });
    ws['!cols'] = colWidths;
    ws['!rows'] = [...baseRowHeights, ...dataRowHeights];
    return ws;
};

/**
 * Exports multiple worksheets (e.g. one tab per Building/Block) into one .xlsx workbook.
 */
export const exportMultiSheetExcel = async ({
    filename,
    sheets = [],
    excludeTitleAndNotes = true,
    plainBody = true,
}) => {
    const Swal = (await import('sweetalert2')).default;
    const wb = XLSX.utils.book_new();
    const usedNames = new Set();

    sheets.forEach((sheet) => {
        const ws = buildStyledWorksheet({
            filename,
            columns: sheet.columns,
            data: sheet.data,
            notes: sheet.notes || [],
            excludeTitleAndNotes,
            plainBody,
        });
        const uniqueName = sanitizeSheetName(sheet.sheetName, usedNames);
        XLSX.utils.book_append_sheet(wb, ws, uniqueName);
    });

    const safeFilename = filename.replace(/[/\\?%*:|"<>]/g, '_');
    XLSX.writeFile(wb, `${safeFilename}_${new Date().toISOString().split('T')[0]}.xlsx`);

    Swal.fire({
        title: 'Downloaded!',
        text: `${safeFilename}.xlsx (${sheets.length} sheet${sheets.length > 1 ? 's' : ''}) has been saved.`,
        icon: 'success',
        timer: 2500,
        showConfirmButton: false,
        toast: true,
        position: 'top-end',
    });
};
