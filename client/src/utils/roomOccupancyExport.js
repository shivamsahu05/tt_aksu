import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import XLSX from 'xlsx-js-style';

const buildRoomLabel = (room, isSharedRoom, compactDept) => {
    const deptPart = isSharedRoom
        ? 'Shared'
        : (compactDept ? '' : (room.department_code || room.department_name || ''));
    const bldgPart = room.building || '';
    const subParts = [deptPart, bldgPart].filter(Boolean).join(' - ');
    return subParts ? `${room.room_number}\n(${subParts})` : `${room.room_number}`;
};

/**
 * Export Room Occupancy Matrix to styled multi-page PDF.
 */
export const exportRoomOccupancyPDF = ({
    matricesToRender,
    matrixDays,
    slots,
    orientation,
    selectedDepartment,
    selectedRoomType,
    departments,
    logoBase64
}) => {
    const doc = new jsPDF(orientation, 'mm', 'a3');
    const slotsPerDay = slots.length;
    const isMultiDay = matrixDays.length > 3;

    matricesToRender.forEach((matrix, index) => {
        if (index > 0) doc.addPage();

        const printDate = new Date().toLocaleString('en-IN');
        const dayScopeLabel = matrixDays.length === 1 ? matrixDays[0].name : 'All Days (Week)';

        if (logoBase64) {
            doc.addImage(logoBase64, 'PNG', 14, 8, 14, 14);
            doc.setFontSize(15);
            doc.text('AKS University', 32, 14);
            doc.setFontSize(11);
            doc.text(`${matrix.title} (${dayScopeLabel} | Filter: ${selectedRoomType})`, 32, 20);
        } else {
            doc.setFontSize(15);
            doc.text('AKS University', 14, 12);
            doc.setFontSize(11);
            doc.text(`${matrix.title} (${dayScopeLabel} | Filter: ${selectedRoomType})`, 14, 19);
        }
        doc.setFontSize(8.5);
        doc.text(`Printed on: ${printDate}`, logoBase64 ? 32 : 14, 25);

        const head1 = [
            { content: 'Room', rowSpan: 2, styles: { halign: 'left', valign: 'middle' } },
            { content: 'Cap', rowSpan: 2, styles: { halign: 'center', valign: 'middle' } }
        ];
        const head2 = [];

        matrixDays.forEach(day => {
            head1.push({ content: day.name.toUpperCase(), colSpan: slotsPerDay, styles: { halign: 'center' } });
            slots.forEach(slot => {
                head2.push(slot.slot_type === 'break' ? 'BRK' : `P${slot.slot_order}`);
            });
        });

        const body = [];
        matrix.rooms.forEach((data) => {
            const isSharedRoom = !data.room.department_id;
            const label = buildRoomLabel(data.room, isSharedRoom, Boolean(selectedDepartment));
            const roomLabel = isSharedRoom ? `${label} [SHARED]` : label;
            const row = [roomLabel, data.room.capacity ?? 0];

            matrixDays.forEach(day => {
                slots.forEach(slot => {
                    if (slot.slot_type === 'break') {
                        row.push('BREAK_CELL');
                    } else {
                        const key = `${day.id}_${slot.id}`;
                        const entries = data.slots.get(key) || [];
                        if (entries.length > 0) {
                            row.push([...new Set(entries.map(e => e.subject_code).filter(Boolean))].join(', ') || 'BUSY');
                        } else {
                            row.push('F');
                        }
                    }
                });
            });
            body.push(row);
        });

        autoTable(doc, {
            head: [head1, head2],
            body,
            startY: 29,
            margin: { left: 10, right: 10 },
            theme: 'grid',
            styles: {
                fontSize: isMultiDay ? 5.8 : 7.5,
                cellPadding: isMultiDay ? 0.9 : 1.4,
                halign: 'center',
                valign: 'middle',
                lineWidth: 0.15,
                lineColor: [148, 163, 184]
            },
            headStyles: {
                fillColor: [241, 245, 249],
                textColor: [15, 23, 42],
                fontStyle: 'bold',
                lineWidth: 0.2,
                lineColor: [100, 116, 139]
            },
            columnStyles: {
                0: { cellWidth: isMultiDay ? 26 : 36, halign: 'left', fontStyle: 'bold' },
                1: { cellWidth: isMultiDay ? 9 : 12, halign: 'center' }
            },
            didParseCell: (data) => {
                const colIdx = data.column.index;
                const isRoomOrCapDivider = colIdx === 0 || colIdx === 1;
                const isDayEnd = slotsPerDay > 0 && colIdx >= 2 && ((colIdx - 1) % slotsPerDay === 0);

                if (isRoomOrCapDivider || isDayEnd) {
                    data.cell.styles.lineWidth = { top: 0.15, bottom: 0.15, left: 0.15, right: 0.65 };
                    data.cell.styles.lineColor = [15, 23, 42];
                }

                if (data.section === 'body') {
                    if (colIdx === 0) {
                        const isShared = typeof data.cell.raw === 'string' && data.cell.raw.includes('[SHARED]');
                        data.cell.styles.fillColor = isShared ? [219, 234, 254] : [248, 250, 252];
                        data.cell.styles.textColor = isShared ? [29, 78, 216] : [15, 23, 42];
                    } else if (data.cell.raw === 'BREAK_CELL') {
                        data.cell.text = ['B'];
                        data.cell.styles.fillColor = [226, 232, 240];
                        data.cell.styles.textColor = [71, 85, 105];
                        data.cell.styles.fontStyle = 'bold';
                    } else if (data.cell.raw === 'F') {
                        data.cell.styles.fillColor = [255, 255, 255];
                        data.cell.styles.textColor = [100, 116, 139];
                        data.cell.styles.fontStyle = 'bold';
                    } else if (colIdx >= 2) {
                        data.cell.styles.fillColor = [254, 226, 226];
                        data.cell.styles.textColor = [153, 27, 27];
                        data.cell.styles.fontStyle = 'bold';
                    }
                }
            }
        });
    });

    const deptName = selectedDepartment
        ? (departments.find(d => d.id.toString() === selectedDepartment)?.name || 'Department')
        : 'All_Departments';
    const dayTag = matrixDays.length === 1 ? `_${matrixDays[0].name}` : '_Week';
    doc.save(`Room_Occupancy_Matrix_${deptName.replace(/\s+/g, '_')}${dayTag}.pdf`);
};

/**
 * Export Room Occupancy Matrix to styled multi-sheet Excel with compact Room column & dark separators.
 */
export const exportRoomOccupancyExcel = ({
    matricesToRender,
    matrixDays,
    slots,
    selectedDepartment,
    selectedRoomType
}) => {
    const wb = XLSX.utils.book_new();
    const dateStr = new Date().toLocaleDateString('en-GB');
    const timeStr = new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true });
    const dayScopeLabel = matrixDays.length === 1 ? matrixDays[0].name : 'All Days (Full Week)';
    const slotsPerDay = slots.length;

    const makeBorder = (rightMedium = false) => ({
        top: { style: 'thin', color: { rgb: 'CBD5E1' } },
        bottom: { style: 'thin', color: { rgb: '94A3B8' } },
        left: { style: 'thin', color: { rgb: 'CBD5E1' } },
        right: { style: rightMedium ? 'medium' : 'thin', color: { rgb: rightMedium ? '0F172A' : 'CBD5E1' } }
    });

    matricesToRender.forEach((matrix, index) => {
        const wsData = [];
        const cellMeta = []; // row -> col -> meta string
        const totalCols = 2 + matrixDays.length * slotsPerDay;

        wsData.push(['AKS UNIVERSITY — ROOM OCCUPANCY MATRIX', ...new Array(totalCols - 1).fill('')]);
        wsData.push([`${matrix.title}  |  Day: ${dayScopeLabel}  |  Filter: ${selectedRoomType}  |  Printed: ${dateStr}, ${timeStr}`, ...new Array(totalCols - 1).fill('')]);
        wsData.push(new Array(totalCols).fill(''));

        const headerRow1 = ['Room', 'Cap'];
        const headerRow2 = ['', ''];
        matrixDays.forEach(day => {
            headerRow1.push(day.name.toUpperCase());
            for (let i = 1; i < slotsPerDay; i++) headerRow1.push('');
            slots.forEach(slot => {
                headerRow2.push(slot.slot_type === 'break' ? 'BRK' : `P${slot.slot_order}`);
            });
        });
        wsData.push(headerRow1);
        wsData.push(headerRow2);

        let maxRoomWidth = 14;
        matrix.rooms.forEach((data, rIdx) => {
            const isSharedRoom = !data.room.department_id;
            const deptOrShared = isSharedRoom ? 'Shared' : (selectedDepartment ? '' : (data.room.department_code || data.room.department_name || ''));
            const bldgSuffix = data.room.building || '';
            const details = [deptOrShared, bldgSuffix].filter(Boolean).join(' - ');
            const roomText = details
                ? `${data.room.room_number}${isSharedRoom ? ' [SHARED]' : ''}\n(${details})`
                : `${data.room.room_number}${isSharedRoom ? ' [SHARED]' : ''}`;

            roomText.split('\n').forEach(line => {
                if (line.length + 2 > maxRoomWidth) maxRoomWidth = line.length + 2;
            });

            const row = [roomText, data.room.capacity ?? 0];
            const rowMeta = { 0: isSharedRoom ? 'room_shared' : 'room_normal', 1: 'cap' };

            matrixDays.forEach((day, dIdx) => {
                slots.forEach((slot, sIdx) => {
                    const colIdx = 2 + dIdx * slotsPerDay + sIdx;
                    if (slot.slot_type === 'break') {
                        row.push(rIdx === 0 ? 'B\nR\nE\nA\nK' : '');
                        rowMeta[colIdx] = 'break';
                    } else {
                        const key = `${day.id}_${slot.id}`;
                        const entries = data.slots.get(key) || [];
                        if (entries.length > 0) {
                            row.push([...new Set(entries.map(e => e.subject_code).filter(Boolean))].join(', ') || 'Busy');
                            rowMeta[colIdx] = 'occupied';
                        } else {
                            row.push('F');
                            rowMeta[colIdx] = 'free';
                        }
                    }
                });
            });

            wsData.push(row);
            cellMeta[wsData.length - 1] = rowMeta;
        });

        const ws = XLSX.utils.aoa_to_sheet(wsData);

        const merges = [
            { s: { r: 0, c: 0 }, e: { r: 0, c: totalCols - 1 } },
            { s: { r: 1, c: 0 }, e: { r: 1, c: totalCols - 1 } },
            { s: { r: 3, c: 0 }, e: { r: 4, c: 0 } },
            { s: { r: 3, c: 1 }, e: { r: 4, c: 1 } }
        ];

        let currentC = 2;
        matrixDays.forEach(() => {
            if (slotsPerDay > 1) {
                merges.push({ s: { r: 3, c: currentC }, e: { r: 3, c: currentC + slotsPerDay - 1 } });
            }
            slots.forEach((slot, sIdx) => {
                if (slot.slot_type === 'break' && matrix.rooms.length > 1) {
                    merges.push({ s: { r: 5, c: currentC + sIdx }, e: { r: 5 + matrix.rooms.length - 1, c: currentC + sIdx } });
                }
            });
            currentC += slotsPerDay;
        });
        ws['!merges'] = merges;

        // Compact column widths (tight Room + Cap, proportional Period columns)
        const cols = [
            { wch: Math.min(24, Math.max(14, maxRoomWidth)) },
            { wch: 6 }
        ];
        const periodWch = matrixDays.length === 1 ? 14 : 9;
        matrixDays.forEach(() => {
            slots.forEach(slot => {
                cols.push({ wch: slot.slot_type === 'break' ? 5 : periodWch });
            });
        });
        ws['!cols'] = cols;

        // Proper row heights so 2-line room labels are cleanly visible
        ws['!rows'] = wsData.map((_, rIdx) => {
            if (rIdx === 0) return { hpt: 28 };
            if (rIdx === 1) return { hpt: 22 };
            if (rIdx === 2) return { hpt: 8 };
            if (rIdx === 3 || rIdx === 4) return { hpt: 20 };
            return { hpt: 28 };
        });

        const range = XLSX.utils.decode_range(ws['!ref']);
        for (let R = range.s.r; R <= range.e.r; ++R) {
            for (let C = range.s.c; C <= range.e.c; ++C) {
                const addr = XLSX.utils.encode_cell({ r: R, c: C });
                if (!ws[addr]) ws[addr] = { t: 's', v: '' };
                const cell = ws[addr];
                const isRoomOrCapDivider = C === 0 || C === 1;
                const isDayEnd = slotsPerDay > 0 && C >= 2 && ((C - 1) % slotsPerDay === 0);
                const rightMedium = isRoomOrCapDivider || isDayEnd;

                if (R === 0) {
                    cell.s = {
                        font: { name: 'Calibri', sz: 13, bold: true, color: { rgb: 'FFFFFF' } },
                        fill: { fgColor: { rgb: '1E3A8A' } },
                        alignment: { vertical: 'center', horizontal: 'center', wrapText: true }
                    };
                } else if (R === 1) {
                    cell.s = {
                        font: { name: 'Calibri', sz: 10, bold: true, color: { rgb: '1E3A8A' } },
                        fill: { fgColor: { rgb: 'EEF2FF' } },
                        alignment: { vertical: 'center', horizontal: 'center', wrapText: true },
                        border: { bottom: { style: 'medium', color: { rgb: 'C7D2FE' } } }
                    };
                } else if (R === 2) {
                    cell.s = {};
                } else if (R === 3 || R === 4) {
                    cell.s = {
                        font: { name: 'Calibri', sz: 10, bold: true, color: { rgb: 'FFFFFF' } },
                        fill: { fgColor: { rgb: R === 3 ? '3730A3' : '4338CA' } },
                        alignment: { vertical: 'center', horizontal: 'center', wrapText: true },
                        border: makeBorder(rightMedium)
                    };
                } else {
                    const kind = cellMeta[R]?.[C];
                    if (kind === 'room_shared') {
                        cell.s = {
                            font: { name: 'Calibri', sz: 9.5, bold: true, color: { rgb: '1D4ED8' } },
                            fill: { fgColor: { rgb: 'DBEAFE' } },
                            alignment: { vertical: 'center', horizontal: 'left', wrapText: true },
                            border: makeBorder(true)
                        };
                    } else if (kind === 'room_normal') {
                        cell.s = {
                            font: { name: 'Calibri', sz: 9.5, bold: true, color: { rgb: '0F172A' } },
                            fill: { fgColor: { rgb: 'F8FAFC' } },
                            alignment: { vertical: 'center', horizontal: 'left', wrapText: true },
                            border: makeBorder(true)
                        };
                    } else if (kind === 'cap') {
                        cell.s = {
                            font: { name: 'Calibri', sz: 9.5, bold: true, color: { rgb: '334155' } },
                            fill: { fgColor: { rgb: 'F8FAFC' } },
                            alignment: { vertical: 'center', horizontal: 'center' },
                            border: makeBorder(true)
                        };
                    } else if (kind === 'break') {
                        cell.s = {
                            font: { name: 'Calibri', sz: 9, bold: true, color: { rgb: '64748B' } },
                            fill: { fgColor: { rgb: 'E2E8F0' } },
                            alignment: { vertical: 'center', horizontal: 'center', wrapText: true },
                            border: makeBorder(rightMedium)
                        };
                    } else if (kind === 'occupied') {
                        cell.s = {
                            font: { name: 'Calibri', sz: 9, bold: true, color: { rgb: '991B1B' } },
                            fill: { fgColor: { rgb: 'FEE2E2' } },
                            alignment: { vertical: 'center', horizontal: 'center', wrapText: true },
                            border: makeBorder(rightMedium)
                        };
                    } else {
                        cell.s = {
                            font: { name: 'Calibri', sz: 9, bold: true, color: { rgb: '64748B' } },
                            fill: { fgColor: { rgb: 'FFFFFF' } },
                            alignment: { vertical: 'center', horizontal: 'center' },
                            border: makeBorder(rightMedium)
                        };
                    }
                }
            }
        }

        let sheetName = matrix.title.replace('Room Occupancy Matrix - ', '').substring(0, 31).replace(/[\\/?*[\]]/g, '');
        if (wb.SheetNames.includes(sheetName)) sheetName = sheetName.substring(0, 27) + `_${index}`;
        XLSX.utils.book_append_sheet(wb, ws, sheetName);
    });

    const dayTag = matrixDays.length === 1 ? `_${matrixDays[0].name}` : '_Week';
    XLSX.writeFile(wb, `Room_Occupancy_Matrix${dayTag}.xlsx`);
};
