import React, { useState, useEffect, useRef, useMemo } from 'react';
import api from '../../utils/api';
import PageHeader from '../../components/common/PageHeader';
import { useReactToPrint } from 'react-to-print';
import XLSX from 'xlsx-js-style';
import { exportTimetableReportPDF } from '../../utils/reportPdfExport';
import { buildMergedSlotLayout } from '../../utils/mergedSlotLayout';
import { useLocation } from 'react-router-dom';
import logoImg from '../../assets/logo.png';
import Swal from 'sweetalert2';
import { toast } from 'react-toastify';
import { formatRoomName, formatHomeRoomName, renderRoomBadge, renderHomeRoomLabel, formatTeacherClassLabel, renderTeacherRoomBadge } from '../../utils/roomDisplayUtils';


const LAB_SLOT_STYLE = {
    bg: '#ccfbf1',
    border: '#14b8a6',
    text: '#065f46'
};

const getSubjectColor = (subjectStr) => {
    if (!subjectStr) return { bg: 'var(--bs-primary-bg-subtle)', border: 'var(--bs-primary-border-subtle)', text: 'var(--bs-primary-text-emphasis)' };
    let hash = 0;
    for (let i = 0; i < subjectStr.length; i++) {
        hash = subjectStr.charCodeAt(i) + ((hash << 5) - hash);
    }
    // Keep hue outside the [135..199] green/teal band so ALL Labs share one visually distinct color
    const rawHue = Math.abs(hash % 295);
    const hue = rawHue < 135 ? rawHue : rawHue + 65;
    return {
        bg: `hsl(${hue}, 82%, 95%)`,
        border: `hsl(${hue}, 75%, 84%)`,
        text: `hsl(${hue}, 82%, 25%)`
    };
};

const isLabEntry = (e) => {
    if (!e || isLibraryEntry(e) || isRemedialEntry(e) || isSelfLearningEntry(e) || isEngageEntry(e)) return false;
    const aType = String(e.allocation_type || '').toLowerCase().trim();
    const sType = String(e.subject_type || '').toLowerCase().trim();
    const rType = String(e.room_type || '').toLowerCase().trim();
    if (aType === 'lab') return true;
    if (Boolean(e.lab_group_id)) return true;
    if (aType === 'theory') return sType === 'both' && rType === 'lab';
    return sType === 'lab' || sType === 'practical' || rType === 'lab' || Number(e.p_credit || e.weekly_practicals || 0) > 0;
};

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
    // Primary check: the scheduler sets isLibrary=true on placeholder library slots
    if (e.isLibrary === true) return true;
    const code = String(e.subject_code || '').toUpperCase().trim();
    const name = String(e.subject_name || '').toLowerCase().trim();
    // Only exact matches: subject_code must be exactly 'LIB' or subject_name exactly 'library period'
    // Do NOT use substring matching on name as it would match 'Library and information services' (LIS)
    return code === 'LIB' || name === 'library period' || name === 'library';
};



const TimetableReports = () => {
    const location = useLocation();
    const [sessions, setSessions] = useState([]);
    const [departments, setDepartments] = useState([]);

    const getShortSubjectName = (name) => {
        if (!name) return '';
        const clean = String(name).trim();
        if (clean.length <= 15) return clean;
        const stopWords = new Set(['and', 'of', 'in', 'for', 'the', 'a', 'to', 'lab']);
        const words = clean.replace(/[^a-zA-Z0-9 ]/g, ' ').split(/\s+/);
        const acronym = words
            .filter(w => w.length > 0 && !stopWords.has(w.toLowerCase()))
            .map(w => w[0].toUpperCase())
            .join('');
        return acronym.length > 0 ? acronym : clean.substring(0, 15) + '...';
    };

    const [selectedSession, setSelectedSession] = useState('');
    const [reportType, setReportType] = useState('department'); // department, all_classes, teacher, all_teachers, room, all_rooms
    const [selectedFilterDept, setSelectedFilterDept] = useState(''); // filter for class, teacher, room
    const [selectedTarget, setSelectedTarget] = useState(''); // department_id, teacher_id, or room_id
    const [orientation, setOrientation] = useState('landscape');
    const orientationRef = useRef(orientation);
    useEffect(() => { orientationRef.current = orientation; }, [orientation]);

    const [showExcelMenu, setShowExcelMenu] = useState(false);
    const [exportingRawExcel, setExportingRawExcel] = useState(false);
    const [exportingPdf, setExportingPdf] = useState(false);
    const excelMenuRef = useRef(null);

    useEffect(() => {
        const handleClickOutside = (ev) => {
            if (excelMenuRef.current && !excelMenuRef.current.contains(ev.target)) {
                setShowExcelMenu(false);
            }
        };
        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, []);

    const [departmentSections, setDepartmentSections] = useState([]);

    const [targets, setTargets] = useState([]); // List of teachers/rooms/departments based on type

    const [timetable, setTimetable] = useState([]);
    const [loading, setLoading] = useState(false);

    const [schema, setSchema] = useState({ days: [], slots: [] });

    const printRef = useRef();

    useEffect(() => {
        const fetchInitial = async () => {
            try {
                const [sessRes, deptRes, schemaRes] = await Promise.all([
                    api.get('/sessions?limit=100'),
                    api.get('/departments?limit=100'),
                    api.get('/timetable/schema')
                ]);
                const queryParams = new URLSearchParams(location.search);
                const urlSession = queryParams.get('session_id');
                const urlDept = queryParams.get('department_id');

                if (sessRes.data.success) {
                    setSessions(sessRes.data.data);
                    if (urlSession) {
                        setSelectedSession(urlSession);
                    } else {
                        const active = sessRes.data.data.find(s => s.is_active);
                        if (active) setSelectedSession(active.id.toString());
                    }
                }
                if (deptRes.data.success) {
                    setDepartments(deptRes.data.data);
                    if (urlDept) {
                        setReportType('department');
                        setSelectedTarget(urlDept);
                    }
                }
                if (schemaRes.data.success) setSchema(schemaRes.data.data);
            } catch (error) {
                console.error("Failed to fetch initial data for reports");
            }
        };
        fetchInitial();
    }, []);

    useEffect(() => {
        const loadTargets = async () => {
            if (reportType === 'department' || reportType === 'all_classes' || reportType === 'all_labs') {
                setTargets(departments);
                setSelectedTarget(prev => departments.some(d => String(d.id) === String(prev)) ? String(prev) : '');
            } else if (reportType === 'all_departments' || reportType === 'all_teachers' || reportType === 'all_rooms') {
                setTargets([]);
                setSelectedTarget('');
            } else if (reportType === 'class') {
                let url = selectedSession ? `/classes/all-sections?session_id=${selectedSession}` : `/classes/all-sections`;
                if (selectedFilterDept) {
                    url += (url.includes('?') ? '&' : '?') + `department_id=${selectedFilterDept}`;
                }
                const res = await api.get(url);
                if (res.data.success) {
                    setTargets(res.data.data);
                    setSelectedTarget(prev => res.data.data.some(item => String(item.id) === String(prev)) ? String(prev) : '');
                }
            } else if (reportType === 'teacher') {
                let url = '/teachers?limit=1000';
                if (selectedFilterDept) url += `&department_id=${selectedFilterDept}`;
                const res = await api.get(url);
                if (res.data.success) {
                    setTargets(res.data.data);
                    setSelectedTarget(prev => res.data.data.some(item => String(item.id) === String(prev)) ? String(prev) : '');
                }
            } else if (reportType === 'room') {
                let url = '/rooms?limit=1000';
                if (selectedFilterDept) url += `&department=${selectedFilterDept}`;
                const res = await api.get(url);
                if (res.data.success) {
                    setTargets(res.data.data);
                    setSelectedTarget(prev => res.data.data.some(item => String(item.id) === String(prev)) ? String(prev) : '');
                }
            }
        };
        loadTargets();
    }, [reportType, departments, selectedSession, selectedFilterDept]);

    useEffect(() => {
        const fetchTimetable = async () => {
            if (!selectedSession || (!selectedTarget && !['all_teachers', 'all_rooms', 'all_departments'].includes(reportType))) {
                setTimetable([]);
                return;
            }
            setLoading(true);
            try {
                let url = `/timetable?session_id=${selectedSession}`;
                if (reportType === 'department' || reportType === 'all_classes' || reportType === 'all_labs') url += `&department_id=${selectedTarget}`;
                else if (reportType === 'class') url += `&section_id=${selectedTarget}`;
                else if (reportType === 'teacher') url += `&teacher_id=${selectedTarget}`;
                else if (reportType === 'room') url += `&room_id=${selectedTarget}`;
                else if (reportType === 'all_teachers' || reportType === 'all_rooms') {
                    if (selectedFilterDept) url += `&department_id=${selectedFilterDept}`;
                }

                const res = await api.get(url);
                if (res.data.success) {
                    setTimetable(res.data.data);
                }

                if (reportType === 'department') {
                    const secRes = await api.get(`/classes/all-sections?department_id=${selectedTarget}&session_id=${selectedSession}`);
                    if (secRes.data.success) {
                        setDepartmentSections(secRes.data.data);
                    }
                } else if (reportType === 'all_departments') {
                    const secRes = await api.get(`/classes/all-sections?session_id=${selectedSession}`);
                    if (secRes.data.success) {
                        setDepartmentSections(secRes.data.data);
                    }
                } else {
                    setDepartmentSections([]);
                }
            } catch (error) {
                console.error("Failed to load report timetable");
            } finally {
                setLoading(false);
            }
        };
        fetchTimetable();
    }, [selectedSession, reportType, selectedTarget]);

    const handlePrint = useReactToPrint({
        contentRef: printRef,
        documentTitle: `Timetable_Report_${reportType}`,
        pageStyle: () => `@page { size: ${orientationRef.current}; margin: 5mm; }`,
    });

    const getGroupFacultyLegend = (group) => {
        if (!group?.isMasterGrid) return '';
        const uniqueTeachersMap = new Map();
        (group.entries || []).forEach(t => {
            if (isLibraryEntry(t) || isSelfLearningEntry(t)) return;
            const tNameLower = String(t.teacher_name || '').trim().toLowerCase();
            if (tNameLower === 'class teacher' || tNameLower === 'online') return;
            if (t.teacher_name && t.teacher_short_name) {
                uniqueTeachersMap.set(t.teacher_short_name, t.teacher_name);
            }
        });
        if (uniqueTeachersMap.size === 0) return '';
        const teacherList = Array.from(uniqueTeachersMap.entries()).sort((a, b) => a[0].localeCompare(b[0]));
        return 'Faculty Legend: ' + teacherList.map(([short, full]) => `${short} = ${full}`).join('  |  ');
    };

    const handleDownloadPDF = async () => {
        if (!printRef.current || exportingPdf) return;
        setExportingPdf(true);
        try {
            await exportTimetableReportPDF({
                printEl: printRef.current,
                orientation,
                fileName: `Timetable_Report_${reportType}.pdf`,
            });
        } catch (err) {
            console.error('PDF export failed:', err);
            toast.error('Failed to generate A3 PDF. Please try Print or retry.');
        } finally {
            setExportingPdf(false);
        }
    };

    const handleExportExcel = async () => {
        const result = await Swal.fire({
            title: groupedTimetables.length > 1 ? 'Export Multiple Files?' : 'Download Designing Excel?',
            text: groupedTimetables.length > 1
                ? `This will generate and download ${groupedTimetables.length} separate Excel files. Do you want to proceed?`
                : 'Do you want to download this timetable in Designing Excel format (.xlsx)?',
            icon: 'question',
            showCancelButton: true,
            confirmButtonText: groupedTimetables.length > 1 ? 'Yes, download all' : 'Yes, download',
            cancelButtonText: 'Cancel'
        });
        if (!result.isConfirmed) return;

        const tables = document.querySelectorAll('.report-table');
        const dateStr = new Date().toLocaleDateString('en-GB');
        const timeStr = new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true });

        groupedTimetables.forEach((group, idx) => {
            const wb = XLSX.utils.book_new();
            const table = tables[idx];
            if (!table) return;
            let rawName = group.title.replace(/^Department of\s+/i, '').replace(/\s*Master Timetable$/i, '');
            let sheetName = rawName.substring(0, 31).replace(/[\\/*?:[\]]/g, '').trim() || `Sheet_1`;

            // Create initial worksheet with title and subtitle rows
            const ws = XLSX.utils.aoa_to_sheet([
                ["AKS University"],
                [group.title],
                [`Report Type: ${reportType.toUpperCase()} | Generated on: ${generatedDateStr} | Printed on: ${dateStr}, ${timeStr}`],
                [] // Empty spacer row
            ]);

            // Add HTML table DOM at A5 (5th row, 0-indexed r: 4)
            XLSX.utils.sheet_add_dom(ws, table, { origin: "A5" });

            const legendText = getGroupFacultyLegend(group);
            let legendRowIdx = null;
            if (legendText) {
                const preRange = XLSX.utils.decode_range(ws['!ref']);
                legendRowIdx = preRange.e.r + 1;
                XLSX.utils.sheet_add_aoa(ws, [[legendText]], { origin: { r: legendRowIdx, c: 0 } });
            }

            const range = XLSX.utils.decode_range(ws['!ref']);

            // Ensure merges array exists and merge Title & Subtitle across all table columns
            if (!ws['!merges']) ws['!merges'] = [];
            ws['!merges'].push(
                { s: { r: 0, c: 0 }, e: { r: 0, c: range.e.c } },
                { s: { r: 1, c: 0 }, e: { r: 1, c: range.e.c } },
                { s: { r: 2, c: 0 }, e: { r: 2, c: range.e.c } }
            );
            if (legendRowIdx !== null) {
                ws['!merges'].push({ s: { r: legendRowIdx, c: 0 }, e: { r: legendRowIdx, c: range.e.c } });
            }

            const periodStartC = group.isMasterGrid ? 2 : 1;
            const periodEndC = group.isMasterGrid ? range.e.c - 2 : range.e.c;
            const breakColIndices = new Set();
            schema.slots.forEach((s, slotIdx) => {
                if (s.slot_type === 'break') breakColIndices.add(periodStartC + slotIdx);
            });
            const dataRowEnd = legendRowIdx !== null ? legendRowIdx - 1 : range.e.r;
            const emptyDayRows = new Set();
            for (let R = 5; R <= dataRowEnd; ++R) {
                let hasAnySlot = false;
                for (let C = periodStartC; C <= periodEndC; ++C) {
                    if (breakColIndices.has(C)) continue;
                    const addr = XLSX.utils.encode_cell({ r: R, c: C });
                    const v = ws[addr]?.v ? String(ws[addr].v).trim() : '';
                    if (v !== '' && v !== '-') {
                        hasAnySlot = true;
                        break;
                    }
                }
                if (!hasAnySlot) emptyDayRows.add(R);
            }

            // Apply Styles across all rows and columns
            for (let R = range.s.r; R <= range.e.r; ++R) {
                for (let C = range.s.c; C <= range.e.c; ++C) {
                    const cellAddress = XLSX.utils.encode_cell({ r: R, c: C });
                    if (!ws[cellAddress]) {
                        ws[cellAddress] = { t: 's', v: '' };
                    }

                    const cell = ws[cellAddress];
                    let val = cell.v ? String(cell.v).trim() : '';
                    if (R >= 5 && emptyDayRows.has(R) && C >= periodStartC && C <= periodEndC && !breakColIndices.has(C) && val === '') {
                        cell.t = 's';
                        cell.v = '──────────';
                        val = cell.v;
                    }

                    if (R === 0) {
                        cell.s = {
                            font: { name: 'Calibri', sz: 18, bold: true, color: { rgb: "1E3A8A" } },
                            fill: { fgColor: { rgb: "EFF6FF" } },
                            alignment: { vertical: 'center', horizontal: 'center' }
                        };
                    }
                    // Row 1: Title Banner
                    else if (R === 1) {
                        cell.s = {
                            font: { name: 'Calibri', sz: 16, bold: true, color: { rgb: "FFFFFF" } },
                            fill: { fgColor: { rgb: "1E3A8A" } },
                            alignment: { vertical: 'center', horizontal: 'center' }
                        };
                    }
                    // Row 2: Subtitle Ribbon
                    else if (R === 2) {
                        cell.s = {
                            font: { name: 'Calibri', sz: 12, bold: true, color: { rgb: "1E3A8A" } },
                            fill: { fgColor: { rgb: "EFF6FF" } },
                            alignment: { vertical: 'center', horizontal: 'center' }
                        };
                    }
                    // Row 3: Spacer
                    else if (R === 3) {
                        cell.s = {
                            fill: { fgColor: { rgb: "FFFFFF" } }
                        };
                    }
                    // Row 4: Table Headers (DAY, CLASS, P1, P2...)
                    else if (R === 4) {
                        cell.s = {
                            font: { name: 'Calibri', sz: 13, bold: true, color: { rgb: "FFFFFF" } },
                            fill: { fgColor: { rgb: "1E3A8A" } },
                            alignment: { vertical: 'center', horizontal: 'center', wrapText: true },
                            border: {
                                top: { style: 'medium', color: { rgb: '1E3A8A' } },
                                bottom: { style: 'medium', color: { rgb: '1E3A8A' } },
                                left: { style: 'thin', color: { rgb: '1E3A8A' } },
                                right: { style: 'thin', color: { rgb: '1E3A8A' } }
                            }
                        };
                    }
                    // Data Rows (R > 3)
                    else {
                        let style = {
                            font: { name: 'Calibri', sz: 12 },
                            alignment: { vertical: 'center', horizontal: 'center', wrapText: true },
                            border: {
                                top: { style: 'thin', color: { rgb: 'E5E7EB' } },
                                bottom: { style: 'thin', color: { rgb: 'E5E7EB' } },
                                left: { style: 'thin', color: { rgb: 'E5E7EB' } },
                                right: { style: 'thin', color: { rgb: 'E5E7EB' } }
                            }
                        };

                        // Empty day row horizontal line indicator
                        if (emptyDayRows.has(R) && C >= periodStartC && C <= periodEndC && !breakColIndices.has(C)) {
                            style.fill = { fgColor: { rgb: "F1F5F9" } };
                            style.font = { name: 'Calibri', sz: 11, bold: true, color: { rgb: "64748B" } };
                        }
                        // First column (Day/Class name)
                        else if (C === 0 || (group.isMasterGrid && C === 1)) {
                            style.font.bold = true;
                            style.font.color = { rgb: "1E3A8A" };
                            style.fill = { fgColor: { rgb: "F8FAFC" } };
                            if (C === 0 && group.isMasterGrid && val.length > 2 && val !== 'DAY') {
                                style.alignment.textRotation = 90; // Vertical text
                            }
                        }
                        // MasterGrid Room / Strn-Cap columns
                        else if (group.isMasterGrid && C === range.e.c - 1) {
                            const isOnlineRoom = val.toUpperCase() === 'ONLINE';
                            style.fill = { fgColor: { rgb: isOnlineRoom ? "DBEAFE" : "F8FAFC" } };
                            style.font = { name: 'Calibri', sz: 11.5, bold: true, color: { rgb: isOnlineRoom ? "1D4ED8" : "475569" } };
                        }
                        else if (group.isMasterGrid && C === range.e.c) {
                            style.fill = { fgColor: { rgb: "F8FAFC" } };
                            style.font = { name: 'Calibri', sz: 11.5, bold: true, color: { rgb: "0F172A" } };
                        }
                        // Break / Lunch
                        else if (val.toUpperCase().includes('LUNCH') || val.toUpperCase() === 'BREAK') {
                            style.fill = { fgColor: { rgb: "FEF08A" } };
                            style.font.bold = true;
                            style.font.color = { rgb: "92400E" };
                        }
                        // Self Learning / Library
                        else if (val.toUpperCase().includes('SELF LEARNING') || val.toUpperCase() === 'LIBRARY' || val.toUpperCase().startsWith('LIBRARY')) {
                            style.fill = { fgColor: { rgb: "E8F4F8" } };
                            style.font.bold = true;
                            style.font.color = { rgb: "1A6B8A" };
                        }
                        // Remedial
                        else if (val.toUpperCase().includes('REMEDIAL')) {
                            style.fill = { fgColor: { rgb: "FFF3E0" } };
                            style.font.bold = true;
                            style.font.color = { rgb: "E65100" };
                        }
                        // Engage Class
                        else if (val.toUpperCase().includes('ENGAGE CLASS')) {
                            style.fill = { fgColor: { rgb: "F3E8FF" } };
                            style.font.bold = true;
                            style.font.color = { rgb: "5B21B6" };
                        }
                        // Unified distinct color & larger font for ALL Labs (1-slot & 2-slot)
                        else if (/\bLAB\b/i.test(val)) {
                            style.fill = { fgColor: { rgb: "CCFBF1" } };
                            style.font = { name: 'Calibri', sz: 13.5, bold: true, color: { rgb: "065F46" } };
                        }
                        // Theory (standard subject entry)
                        else if (val !== '' && val !== '-' && val !== 'DAY' && val !== 'CLASS') {
                            style.fill = { fgColor: { rgb: "EFF6FF" } };
                            style.font = { name: 'Calibri', sz: 11.5, bold: true, color: { rgb: "1E293B" } };
                        }
                        // Empty cells
                        else {
                            style.fill = { fgColor: { rgb: "FFFFFF" } };
                        }

                        cell.s = style;
                    }
                }
            }

            // Set row heights
            ws['!rows'] = [
                { hpt: 38 }, // Title Banner
                { hpt: 26 }, // Subtitle Ribbon
                { hpt: 10 }, // Spacer
                { hpt: 28 }  // Header Row
            ];
            for (let r = 4; r <= range.e.r; r++) {
                ws['!rows'].push({ hpt: 45 });
            }

            // Set optimal column widths
            ws['!cols'] = [{ wch: 16 }];
            if (group.isMasterGrid) ws['!cols'].push({ wch: 28 });
            for (let i = 0; i < schema.slots.length; i++) {
                ws['!cols'].push({ wch: 24 });
            }

            XLSX.utils.book_append_sheet(wb, ws, sheetName);

            let fileName = group.title.replace(/[\\/*?:[\]]/g, '').trim();
            XLSX.writeFile(wb, `${fileName}.xlsx`);
        });
    };

    const handleExportCombinedDesigningExcel = async () => {
        const tables = document.querySelectorAll('.report-table');
        if (!tables.length || groupedTimetables.length === 0) {
            return toast.warning('Select All Departments (Master) or a department first to export Designing Excel.');
        }

        const confirmResult = await Swal.fire({
            title: 'Download Designing Excel?',
            text: `This will download the combined Designing Format workbook (${groupedTimetables.length} sheets). Do you want to proceed?`,
            icon: 'question',
            showCancelButton: true,
            confirmButtonText: 'Yes, download',
            cancelButtonText: 'Cancel'
        });
        if (!confirmResult.isConfirmed) return;

        const wb = XLSX.utils.book_new();
        const usedSheetNames = new Set();
        const dateStr = new Date().toLocaleDateString('en-GB');
        const timeStr = new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true });

        groupedTimetables.forEach((group, idx) => {
            const table = tables[idx];
            if (!table) return;

            let rawName = group.title.replace(/^Department of\s+/i, '').replace(/\s*Master Timetable$/i, '');
            let baseName = rawName.substring(0, 27).replace(/[\\/*?:[\]]/g, '').trim() || `Dept_${idx + 1}`;
            let sheetName = baseName;
            let suffix = 1;
            while (usedSheetNames.has(sheetName)) {
                sheetName = `${baseName.substring(0, 25)}_${suffix++}`;
            }
            usedSheetNames.add(sheetName);

            const ws = XLSX.utils.aoa_to_sheet([
                ["AKS University"],
                [group.title],
                [`Report Type: ${reportType.toUpperCase()} | Generated on: ${generatedDateStr} | Printed on: ${dateStr}, ${timeStr}`],
                []
            ]);

            XLSX.utils.sheet_add_dom(ws, table, { origin: "A5" });

            const legendText = getGroupFacultyLegend(group);
            let legendRowIdx = null;
            if (legendText) {
                const preRange = XLSX.utils.decode_range(ws['!ref']);
                legendRowIdx = preRange.e.r + 1;
                XLSX.utils.sheet_add_aoa(ws, [[legendText]], { origin: { r: legendRowIdx, c: 0 } });
            }

            const range = XLSX.utils.decode_range(ws['!ref']);
            if (!ws['!merges']) ws['!merges'] = [];
            ws['!merges'].push(
                { s: { r: 0, c: 0 }, e: { r: 0, c: range.e.c } },
                { s: { r: 1, c: 0 }, e: { r: 1, c: range.e.c } },
                { s: { r: 2, c: 0 }, e: { r: 2, c: range.e.c } }
            );
            if (legendRowIdx !== null) {
                ws['!merges'].push({ s: { r: legendRowIdx, c: 0 }, e: { r: legendRowIdx, c: range.e.c } });
            }

            const periodStartC = group.isMasterGrid ? 2 : 1;
            const periodEndC = group.isMasterGrid ? range.e.c - 2 : range.e.c;
            const breakColIndices = new Set();
            schema.slots.forEach((s, slotIdx) => {
                if (s.slot_type === 'break') breakColIndices.add(periodStartC + slotIdx);
            });
            const dataRowEnd = legendRowIdx !== null ? legendRowIdx - 1 : range.e.r;
            const emptyDayRows = new Set();
            for (let R = 5; R <= dataRowEnd; ++R) {
                let hasAnySlot = false;
                for (let C = periodStartC; C <= periodEndC; ++C) {
                    if (breakColIndices.has(C)) continue;
                    const addr = XLSX.utils.encode_cell({ r: R, c: C });
                    const v = ws[addr]?.v ? String(ws[addr].v).trim() : '';
                    if (v !== '' && v !== '-') {
                        hasAnySlot = true;
                        break;
                    }
                }
                if (!hasAnySlot) emptyDayRows.add(R);
            }

            for (let R = range.s.r; R <= range.e.r; ++R) {
                for (let C = range.s.c; C <= range.e.c; ++C) {
                    const cellAddress = XLSX.utils.encode_cell({ r: R, c: C });
                    if (!ws[cellAddress]) ws[cellAddress] = { t: 's', v: '' };
                    const cell = ws[cellAddress];
                    let val = cell.v ? String(cell.v).trim() : '';
                    if (R >= 5 && emptyDayRows.has(R) && C >= periodStartC && C <= periodEndC && !breakColIndices.has(C) && val === '') {
                        cell.t = 's';
                        cell.v = '──────────';
                        val = cell.v;
                    }

                    if (R === 0) {
                        cell.s = { font: { name: 'Calibri', sz: 18, bold: true, color: { rgb: "1E3A8A" } }, fill: { fgColor: { rgb: "EFF6FF" } }, alignment: { vertical: 'center', horizontal: 'center' } };
                    } else if (R === 1) {
                        cell.s = { font: { name: 'Calibri', sz: 16, bold: true, color: { rgb: "FFFFFF" } }, fill: { fgColor: { rgb: "1E3A8A" } }, alignment: { vertical: 'center', horizontal: 'center' } };
                    } else if (R === 2) {
                        cell.s = { font: { name: 'Calibri', sz: 12, bold: true, color: { rgb: "1E3A8A" } }, fill: { fgColor: { rgb: "EFF6FF" } }, alignment: { vertical: 'center', horizontal: 'center' } };
                    } else if (R === 3) {
                        cell.s = { fill: { fgColor: { rgb: "FFFFFF" } } };
                    } else if (R === 4) {
                        cell.s = {
                            font: { name: 'Calibri', sz: 13, bold: true, color: { rgb: "FFFFFF" } },
                            fill: { fgColor: { rgb: "1E3A8A" } },
                            alignment: { vertical: 'center', horizontal: 'center', wrapText: true },
                            border: { top: { style: 'medium', color: { rgb: '1E3A8A' } }, bottom: { style: 'medium', color: { rgb: '1E3A8A' } }, left: { style: 'thin', color: { rgb: '1E3A8A' } }, right: { style: 'thin', color: { rgb: '1E3A8A' } } }
                        };
                    } else {
                        let style = {
                            font: { name: 'Calibri', sz: 12 },
                            alignment: { vertical: 'center', horizontal: 'center', wrapText: true },
                            border: { top: { style: 'thin', color: { rgb: 'E5E7EB' } }, bottom: { style: 'thin', color: { rgb: 'E5E7EB' } }, left: { style: 'thin', color: { rgb: 'E5E7EB' } }, right: { style: 'thin', color: { rgb: 'E5E7EB' } } }
                        };
                        if (emptyDayRows.has(R) && C >= periodStartC && C <= periodEndC && !breakColIndices.has(C)) {
                            style.fill = { fgColor: { rgb: "F1F5F9" } };
                            style.font = { name: 'Calibri', sz: 11, bold: true, color: { rgb: "64748B" } };
                        } else if (C === 0 || (group.isMasterGrid && C === 1)) {
                            style.font.bold = true;
                            style.font.color = { rgb: "1E3A8A" };
                            style.fill = { fgColor: { rgb: "F8FAFC" } };
                            if (C === 0 && group.isMasterGrid && val.length > 2 && val !== 'DAY') style.alignment.textRotation = 90;
                        } else if (group.isMasterGrid && C === range.e.c - 1) {
                            const isOnlineRoom = val.toUpperCase() === 'ONLINE';
                            style.fill = { fgColor: { rgb: isOnlineRoom ? "DBEAFE" : "F8FAFC" } };
                            style.font = { name: 'Calibri', sz: 11.5, bold: true, color: { rgb: isOnlineRoom ? "1D4ED8" : "475569" } };
                        } else if (group.isMasterGrid && C === range.e.c) {
                            style.fill = { fgColor: { rgb: "F8FAFC" } };
                            style.font = { name: 'Calibri', sz: 11.5, bold: true, color: { rgb: "0F172A" } };
                        } else if (val.toUpperCase().includes('LUNCH') || val.toUpperCase() === 'BREAK') {
                            style.fill = { fgColor: { rgb: "FEF08A" } };
                            style.font.bold = true;
                            style.font.color = { rgb: "92400E" };
                        } else if (val.toUpperCase().includes('SELF LEARNING') || val.toUpperCase() === 'LIBRARY' || val.toUpperCase().startsWith('LIBRARY')) {
                            style.fill = { fgColor: { rgb: "E8F4F8" } };
                            style.font.bold = true;
                            style.font.color = { rgb: "1A6B8A" };
                        } else if (val.toUpperCase().includes('REMEDIAL')) {
                            style.fill = { fgColor: { rgb: "FFF3E0" } };
                            style.font.bold = true;
                            style.font.color = { rgb: "E65100" };
                        } else if (val.toUpperCase().includes('ENGAGE CLASS')) {
                            style.fill = { fgColor: { rgb: "F3E8FF" } };
                            style.font.bold = true;
                            style.font.color = { rgb: "5B21B6" };
                        } else if (/\bLAB\b/i.test(val)) {
                            style.fill = { fgColor: { rgb: "CCFBF1" } };
                            style.font = { name: 'Calibri', sz: 13.5, bold: true, color: { rgb: "065F46" } };
                        } else if (val !== '' && val !== '-' && val !== 'DAY' && val !== 'CLASS') {
                            style.fill = { fgColor: { rgb: "EFF6FF" } };
                            style.font = { name: 'Calibri', sz: 11.5, bold: true, color: { rgb: "1E293B" } };
                        }
                        if (legendRowIdx !== null && R === legendRowIdx) {
                            style = {
                                font: { name: 'Calibri', sz: 10, bold: true, color: { rgb: "0F172A" } },
                                fill: { fgColor: { rgb: "F8FAFC" } },
                                alignment: { vertical: 'center', horizontal: 'left', wrapText: true },
                                border: { top: { style: 'thin', color: { rgb: 'CBD5E1' } }, bottom: { style: 'thin', color: { rgb: 'CBD5E1' } }, left: { style: 'thin', color: { rgb: 'CBD5E1' } }, right: { style: 'thin', color: { rgb: 'CBD5E1' } } }
                            };
                        }
                        cell.s = style;
                    }
                }
            }

            ws['!rows'] = [{ hpt: 38 }, { hpt: 26 }, { hpt: 10 }, { hpt: 28 }];
            for (let r = 4; r <= range.e.r; r++) ws['!rows'].push({ hpt: 45 });
            ws['!cols'] = [{ wch: 16 }];
            if (group.isMasterGrid) ws['!cols'].push({ wch: 28 });
            for (let i = 0; i < schema.slots.length; i++) ws['!cols'].push({ wch: 24 });

            XLSX.utils.book_append_sheet(wb, ws, sheetName);
        });

        XLSX.writeFile(wb, `All_Departments_Designing_Timetable.xlsx`);
    };

    const handleExportAllDataExcel = async () => {
        if (!selectedSession) {
            return toast.warning('Please select an Academic Session first.');
        }
        const confirmResult = await Swal.fire({
            title: 'Download All Dept Raw Data?',
            text: 'This will download the 22-column ERP Timetable Allotment Excel sheet for all departments. Do you want to proceed?',
            icon: 'question',
            showCancelButton: true,
            confirmButtonText: 'Yes, download',
            cancelButtonText: 'Cancel'
        });
        if (!confirmResult.isConfirmed) return;

        setExportingRawExcel(true);
        try {
            const res = await api.get(`/timetable/export-all-data?session_id=${selectedSession}`);
            if (!res.data?.success) {
                toast.error('Failed to fetch all-department timetable data.');
                return;
            }
            const rows = res.data.data || [];
            if (rows.length === 0) {
                toast.warning('No active timetable entries found for this session.');
                return;
            }

            const sessionLabel = res.data.sessionLabel || '';
            const headers = [
                'SN', 'Department', 'Short name', 'Course', 'Duration', 'Batch', 'Batch Student',
                'Subject Code', 'Subject Name', 'LTP Type', 'L-T-P',
                'Employee Code', 'Employee Name', 'Adjusted Teacher',
                'Class Type', 'Duration From', 'Duration To', 'Day', 'Time',
                'ClassRoom', 'Class Status', 'Class Mode'
            ];

            const bannerRow = Array(headers.length).fill('');
            bannerRow[0] = `Session : ${sessionLabel}`;
            bannerRow[6] = 'TIME TABLE ALLOTMENT';

            const aoa = [bannerRow, headers];
            rows.forEach(r => {
                aoa.push([
                    r.sn,
                    r.department,
                    r.department_short_name,
                    r.course,
                    r.duration,
                    r.batch,
                    r.batch_student,
                    r.subject_code,
                    r.subject_name,
                    r.ltp_type,
                    r.ltp,
                    r.employee_code,
                    r.employee_name,
                    r.adjusted_teacher,
                    r.class_type,
                    r.duration_from,
                    r.duration_to,
                    r.day,
                    r.time,
                    r.classroom,
                    r.class_status,
                    r.class_mode
                ]);
            });

            const wb = XLSX.utils.book_new();
            const ws = XLSX.utils.aoa_to_sheet(aoa);
            ws['!merges'] = [
                { s: { r: 0, c: 0 }, e: { r: 0, c: 5 } },
                { s: { r: 0, c: 6 }, e: { r: 0, c: headers.length - 1 } }
            ];

            const range = XLSX.utils.decode_range(ws['!ref']);
            for (let R = range.s.r; R <= range.e.r; ++R) {
                for (let C = range.s.c; C <= range.e.c; ++C) {
                    const addr = XLSX.utils.encode_cell({ r: R, c: C });
                    if (!ws[addr]) ws[addr] = { t: 's', v: '' };
                    if (R === 0) {
                        ws[addr].s = {
                            font: { name: 'Calibri', sz: 12, bold: true, color: { rgb: '1E3A8A' } },
                            fill: { fgColor: { rgb: 'EFF6FF' } },
                            alignment: { vertical: 'center', horizontal: C < 6 ? 'left' : 'center' }
                        };
                    } else if (R === 1) {
                        ws[addr].s = {
                            font: { name: 'Calibri', sz: 11, bold: true, color: { rgb: 'FFFFFF' } },
                            fill: { fgColor: { rgb: '1E3A8A' } },
                            alignment: { vertical: 'center', horizontal: 'center', wrapText: true },
                            border: {
                                top: { style: 'thin', color: { rgb: '1E3A8A' } },
                                bottom: { style: 'medium', color: { rgb: '1E3A8A' } },
                                left: { style: 'thin', color: { rgb: 'FFFFFF' } },
                                right: { style: 'thin', color: { rgb: 'FFFFFF' } }
                            }
                        };
                    } else {
                        ws[addr].s = {
                            font: { name: 'Calibri', sz: 10, color: { rgb: '0F172A' } },
                            fill: { fgColor: { rgb: R % 2 === 0 ? 'FFFFFF' : 'F8FAFC' } },
                            alignment: {
                                vertical: 'center',
                                horizontal: (C === 0 || C === 2 || C === 6 || C === 10 || C === 15 || C === 16 || C === 20 || C === 21) ? 'center' : 'left'
                            },
                            border: {
                                top: { style: 'thin', color: { rgb: 'E2E8F0' } },
                                bottom: { style: 'thin', color: { rgb: 'E2E8F0' } },
                                left: { style: 'thin', color: { rgb: 'E2E8F0' } },
                                right: { style: 'thin', color: { rgb: 'E2E8F0' } }
                            }
                        };
                    }
                }
            }

            ws['!cols'] = [
                { wch: 6 },  // SN
                { wch: 34 }, // Department
                { wch: 22 }, // Department Short name
                { wch: 22 }, // Course
                { wch: 13 }, // Duration
                { wch: 24 }, // Batch
                { wch: 14 }, // Batch Student
                { wch: 15 }, // Subject Code
                { wch: 36 }, // Subject Name
                { wch: 12 }, // LTP Type
                { wch: 10 }, // L-T-P
                { wch: 15 }, // Employee Code
                { wch: 26 }, // Employee Name
                { wch: 16 }, // Adjusted Teacher
                { wch: 13 }, // Class Type
                { wch: 14 }, // Duration From
                { wch: 14 }, // Duration To
                { wch: 12 }, // Day
                { wch: 22 }, // Time
                { wch: 20 }, // ClassRoom
                { wch: 13 }, // Class Status
                { wch: 12 }  // Class Mode
            ];
            ws['!rows'] = [{ hpt: 24 }, { hpt: 26 }];

            XLSX.utils.book_append_sheet(wb, ws, 'TimeTable_Allotment');
            XLSX.writeFile(wb, `TimeTable_All_Departments_Data_${(sessionLabel || 'Session').replace(/[\\/*?:[\]\s]+/g, '_')}.xlsx`);
            toast.success(`Exported ${rows.length} timetable allotment rows!`);
        } catch (error) {
            toast.error(error.response?.data?.message || 'Failed to export all-department Excel sheet.');
        } finally {
            setExportingRawExcel(false);
        }
    };

    const groupedTimetables = useMemo(() => {
        const visibleTimetable = timetable.filter(t => t.is_hidden !== 1 && t.is_hidden !== true);
        if (!visibleTimetable.length) return [];

        if (reportType === 'teacher' || reportType === 'room') {
            const title = reportType === 'teacher'
                ? `Teacher: ${targets.find(t => String(t.id) === String(selectedTarget))?.full_name || ''}`
                : `Room: ${targets.find(t => String(t.id) === String(selectedTarget))?.room_number || ''}`;
            return [{ title, entries: visibleTimetable }];
        }

        if (reportType === 'class') {
            const sec = targets.find(t => String(t.id) === String(selectedTarget));
            const termLabel = sec?.semester ? (sec.term_type === 'yearly' ? `Year ${sec.semester}` : sec.semester) : 'Not Set';
            const title = sec ? `Class: ${termLabel} ${sec.program_name} ${sec.section_name || ''}` : 'Class Timetable';
            return [{ title, entries: visibleTimetable }];
        }

        if (reportType === 'department') {
            const departmentName = targets.find(t => String(t.id) === String(selectedTarget))?.name || 'Department';
            // Build class_id -> sorted section ids map for B1/B2/B3 naming
            const classIdToSections = {};
            departmentSections.forEach(sec => {
                if (!classIdToSections[sec.class_id]) classIdToSections[sec.class_id] = [];
                classIdToSections[sec.class_id].push(sec.id);
            });
            const getSectionDisplayName = (sec) => {
                const termPrefix = sec.semester ? (sec.term_type === 'yearly' ? `Year ${sec.semester}` : sec.semester) : 'Not Set';
                const siblings = classIdToSections[sec.class_id] || [];
                if (siblings.length <= 1) return `${termPrefix} ${sec.program_name}`;
                const sortedSiblings = [...siblings].sort((a, b) => a - b);
                const idx = sortedSiblings.indexOf(sec.id);
                return `${termPrefix} ${sec.program_name} B${idx + 1}`;
            };
            const getShortMergedName = (sectionsArray) => {
                const names = sectionsArray.map(s => getSectionDisplayName(s));
                const firstParts = names[0].split(' ');
                let commonPrefixLength = 0;
                for (let i = 0; i < firstParts.length; i++) {
                    const prefix = firstParts.slice(0, i + 1).join(' ');
                    if (names.every(n => n.startsWith(prefix))) {
                        commonPrefixLength = prefix.length;
                    } else {
                        break;
                    }
                }
                if (commonPrefixLength > 0) {
                    const prefix = names[0].substring(0, commonPrefixLength);
                    const suffixes = names.map(n => n.substring(commonPrefixLength).trim());
                    return `${prefix} ${suffixes.join(' & ')}`.trim();
                }
                return names.join(' & ');
            };

            const isSecOnlineClass = (s) => {
                if (String(s?.mode || '').trim().toLowerCase() === 'online') return true;
                if (s?.room_number) return false;
                const secEntries = visibleTimetable.filter(t => t.section_id === s?.id && !isLibraryEntry(t) && !isSelfLearningEntry(t));
                if (secEntries.length === 0) return false;
                return secEntries.every(t =>
                    Number(t.is_online) === 1 ||
                    String(t.teacher_name || '').trim().toLowerCase() === 'online' ||
                    String(t.teacher_short_name || '').trim().toUpperCase() === 'ONLINE'
                );
            };
            // Build rows — collapsed merged sections into one entry each
            const processedGroupIds = new Set();
            const classes = [];
            departmentSections.forEach(sec => {
                if (sec.merge_group_id) {
                    if (!processedGroupIds.has(sec.merge_group_id)) {
                        processedGroupIds.add(sec.merge_group_id);
                        const groupSecs = departmentSections.filter(s => s.merge_group_id === sec.merge_group_id);
                        const allOnline = groupSecs.every(isSecOnlineClass);
                        const mergedCap = Array.from(new Map(groupSecs.filter(s => s.room_number).map(s => [s.room_number, s.capacity || 0])).values()).reduce((a, b) => a + b, 0) || 0;
                        const roomParts = [...new Set(groupSecs.map(s => isSecOnlineClass(s) ? 'Online' : formatHomeRoomName(s)))].filter(r => r && r !== '-');
                        classes.push({
                            id: sec.id,
                            mergeGroupId: sec.merge_group_id,
                            allSectionIds: groupSecs.map(s => s.id),
                            name: getShortMergedName(groupSecs),
                            isMerged: true,
                            isOnline: allOnline,
                            room_number: allOnline ? 'Online' : (roomParts.length > 0 ? roomParts.join(' / ') : '-'),
                            home_room_names: groupSecs.map(s => formatRoomName(s)).filter(Boolean),
                            strength: groupSecs.reduce((sum, s) => sum + (s.student_strength || 0), 0),
                            capacity: allOnline ? 0 : mergedCap
                        });
                    }
                } else {
                    const secOnline = isSecOnlineClass(sec);
                    classes.push({
                        id: sec.id,
                        allSectionIds: [sec.id],
                        name: getSectionDisplayName(sec),
                        isMerged: false,
                        isOnline: secOnline,
                        room_number: secOnline ? 'Online' : formatHomeRoomName(sec),
                        home_room_names: [formatRoomName(sec)].filter(Boolean),
                        strength: sec.student_strength || 0,
                        capacity: secOnline ? 0 : (sec.capacity || 0)
                    });
                }
            });
            const cleanDeptName = departmentName.replace(/^Department\s+of\s+/i, '').trim();
            return [{
                title: `Department of ${cleanDeptName} Master Timetable`,
                isMasterGrid: true,
                classes: classes,
                entries: visibleTimetable
            }];
        }

        if (reportType === 'all_departments') {
            const depts = [...new Set(departmentSections.map(s => s.department_id))];
            const results = [];

            depts.forEach(deptId => {
                const departmentName = departments.find(t => t.id === deptId)?.name || 'Department';
                const deptSecs = departmentSections.filter(s => s.department_id === deptId);

                const classIdToSections = {};
                deptSecs.forEach(sec => {
                    if (!classIdToSections[sec.class_id]) classIdToSections[sec.class_id] = [];
                    classIdToSections[sec.class_id].push(sec.id);
                });

                const getSectionDisplayName = (sec) => {
                    const termPrefix = sec.semester ? (sec.term_type === 'yearly' ? `Year ${sec.semester}` : sec.semester) : 'Not Set';
                    const siblings = classIdToSections[sec.class_id] || [];
                    if (siblings.length <= 1) return `${termPrefix} ${sec.program_name}`;
                    const sortedSiblings = [...siblings].sort((a, b) => a - b);
                    const idx = sortedSiblings.indexOf(sec.id);
                    return `${termPrefix} ${sec.program_name} B${idx + 1}`;
                };

                const getShortMergedName = (sectionsArray) => {
                    const names = sectionsArray.map(s => getSectionDisplayName(s));
                    const firstParts = names[0].split(' ');
                    let commonPrefixLength = 0;
                    for (let i = 0; i < firstParts.length; i++) {
                        const prefix = firstParts.slice(0, i + 1).join(' ');
                        if (names.every(n => n.startsWith(prefix))) {
                            commonPrefixLength = prefix.length;
                        } else {
                            break;
                        }
                    }
                    if (commonPrefixLength > 0) {
                        const prefix = names[0].substring(0, commonPrefixLength);
                        const suffixes = names.map(n => n.substring(commonPrefixLength).trim());
                        return `${prefix} ${suffixes.join(' & ')}`.trim();
                    }
                    return names.join(' & ');
                };

                const isSecOnlineClass = (s) => {
                    if (String(s?.mode || '').trim().toLowerCase() === 'online') return true;
                    if (s?.room_number) return false;
                    const secEntries = visibleTimetable.filter(t => t.section_id === s?.id && !isLibraryEntry(t) && !isSelfLearningEntry(t));
                    if (secEntries.length === 0) return false;
                    return secEntries.every(t =>
                        Number(t.is_online) === 1 ||
                        String(t.teacher_name || '').trim().toLowerCase() === 'online' ||
                        String(t.teacher_short_name || '').trim().toUpperCase() === 'ONLINE'
                    );
                };

                const processedGroupIds = new Set();
                const classes = [];
                deptSecs.forEach(sec => {
                    if (sec.merge_group_id) {
                        if (!processedGroupIds.has(sec.merge_group_id)) {
                            processedGroupIds.add(sec.merge_group_id);
                            const groupSecs = deptSecs.filter(s => s.merge_group_id === sec.merge_group_id);
                            const allOnline = groupSecs.every(isSecOnlineClass);
                            const mergedCap = Array.from(new Map(groupSecs.filter(s => s.room_number).map(s => [s.room_number, s.capacity || 0])).values()).reduce((a, b) => a + b, 0) || 0;
                            const roomParts = [...new Set(groupSecs.map(s => isSecOnlineClass(s) ? 'Online' : formatHomeRoomName(s)))].filter(r => r && r !== '-');
                            classes.push({
                                id: sec.id,
                                mergeGroupId: sec.merge_group_id,
                                allSectionIds: groupSecs.map(s => s.id),
                                name: getShortMergedName(groupSecs),
                                isMerged: true,
                                isOnline: allOnline,
                                room_number: allOnline ? 'Online' : (roomParts.length > 0 ? roomParts.join(' / ') : '-'),
                                home_room_names: groupSecs.map(s => formatRoomName(s)).filter(Boolean),
                                strength: groupSecs.reduce((sum, s) => sum + (s.student_strength || 0), 0),
                                capacity: allOnline ? 0 : mergedCap
                            });
                        }
                    } else {
                        const secOnline = isSecOnlineClass(sec);
                        classes.push({
                            id: sec.id,
                            allSectionIds: [sec.id],
                            name: getSectionDisplayName(sec),
                            isMerged: false,
                            isOnline: secOnline,
                            room_number: secOnline ? 'Online' : formatHomeRoomName(sec),
                            home_room_names: [formatRoomName(sec)].filter(Boolean),
                            strength: sec.student_strength || 0,
                            capacity: secOnline ? 0 : (sec.capacity || 0)
                        });
                    }
                });

                if (classes.length > 0) {
                    const cleanDeptName = departmentName.replace(/^Department\s+of\s+/i, '').trim();
                    results.push({
                        title: `Department of ${cleanDeptName} Master Timetable`,
                        isMasterGrid: true,
                        classes: classes,
                        entries: visibleTimetable.filter(t => t.department_id === deptId)
                    });
                }
            });

            return results.sort((a, b) => a.title.localeCompare(b.title));
        }

        if (reportType === 'all_classes') {
            // Build map of section_id -> siblings count for B1/B2/B3 naming
            const classIdToSections = {};
            visibleTimetable.forEach(t => {
                if (!classIdToSections[t.class_id]) classIdToSections[t.class_id] = [];
                if (!classIdToSections[t.class_id].includes(t.section_id)) {
                    classIdToSections[t.class_id].push(t.section_id);
                }
            });
            const getSectionTitle = (t) => {
                const termPrefix = t.semester ? (t.term_type === 'yearly' ? `Year ${t.semester}` : t.semester) : 'Not Set';
                const siblings = classIdToSections[t.class_id] || [];
                if (siblings.length <= 1) return `${termPrefix} ${t.program_name}`;
                const sortedSiblings = [...siblings].sort((a, b) => a - b);
                const idx = sortedSiblings.indexOf(t.section_id);
                return `${termPrefix} ${t.program_name} B${idx + 1}`;
            };
            const map = new Map();
            visibleTimetable.forEach(t => {
                if (!map.has(t.section_id)) {
                    map.set(t.section_id, {
                        title: getSectionTitle(t),
                        entries: []
                    });
                }
                map.get(t.section_id).entries.push(t);
            });
            return Array.from(map.values()).sort((a, b) => a.title.localeCompare(b.title));
        }

        if (reportType === 'all_teachers') {
            const map = new Map();
            visibleTimetable.forEach(t => {
                if (!t.teacher_id || t.teacher_name === 'Class Teacher') return;
                if (!map.has(t.teacher_id)) {
                    map.set(t.teacher_id, {
                        title: `Teacher: ${t.teacher_name} (${t.teacher_short_name})`,
                        entries: []
                    });
                }
                map.get(t.teacher_id).entries.push(t);
            });
            return Array.from(map.values()).sort((a, b) => a.title.localeCompare(b.title));
        }

        if (reportType === 'all_rooms') {
            const map = new Map();
            visibleTimetable.forEach(t => {
                if (!t.room_id) return;
                if (!map.has(t.room_id)) {
                    map.set(t.room_id, {
                        title: `Room: ${t.room_number}`,
                        entries: []
                    });
                }
                map.get(t.room_id).entries.push(t);
            });
            return Array.from(map.values()).sort((a, b) => a.title.localeCompare(b.title));
        }

        if (reportType === 'all_labs') {
            const map = new Map();
            visibleTimetable.forEach(t => {
                const isLab = t.subject_type === 'lab' || (t.subject_type === 'both' && t.lab_group_id);
                if (isLab) {
                    if (!map.has(t.room_id)) {
                        map.set(t.room_id, {
                            title: `Lab Room: ${t.room_number}`,
                            entries: []
                        });
                    }
                    map.get(t.room_id).entries.push(t);
                }
            });
            return Array.from(map.values()).sort((a, b) => a.title.localeCompare(b.title));
        }

        return [];
    }, [timetable, reportType, selectedTarget, targets, departmentSections]);

    const generatedDateStr = useMemo(() => {
        if (!timetable || timetable.length === 0) return 'N/A';
        const dates = timetable.map(t => new Date(t.created_at || t.updated_at).getTime()).filter(t => !isNaN(t));
        if (dates.length > 0) {
            return new Date(Math.max(...dates)).toLocaleString('en-IN');
        }
        return 'N/A';
    }, [timetable]);

    return (
        <div>
            <PageHeader
                title="Timetable Reports"
                subtitle="Generate and export timetables"
                icon="bi-file-earmark-bar-graph"
                rightContent={
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <label className="fw-medium text-muted mb-0" style={{ whiteSpace: 'nowrap', fontSize: '13px' }}>Academic Session:</label>
                        <select
                            className="form-select form-select-sm"
                            value={selectedSession}
                            onChange={e => setSelectedSession(e.target.value)}
                            style={{ minWidth: '180px', borderRadius: '6px' }}
                        >
                            <option value="">Select...</option>
                            {sessions.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                        </select>
                    </div>
                }
            />

            <div className="card border-0 shadow-sm rounded-4 mb-4">
                <div className="card-body">
                    <div className="row g-3">
                        <div className="col-12 col-md-auto">
                            <label className="form-label fw-semibold small">Report Type</label>
                            <select className="form-select" style={{ minWidth: '100%', maxWidth: '100%' }} value={reportType} onChange={e => setReportType(e.target.value)}>
                                <option value="department">Department Master Timetable</option>
                                <option value="all_departments">All Departments (Master)</option>
                                <option value="class">Specific Class</option>
                                <option value="all_classes">All Classes (Individual)</option>
                                <option value="all_labs">All Labs (Master)</option>
                                <option value="teacher">Specific Teacher</option>
                                <option value="all_teachers">All Teachers (Master)</option>
                                <option value="room">Specific Room</option>
                                <option value="all_rooms">All Rooms (Master)</option>
                            </select>
                        </div>
                        {['class', 'teacher', 'all_teachers', 'room', 'all_rooms'].includes(reportType) && (
                            <div className="col-12 col-md-auto">
                                <label className="form-label fw-semibold small">Filter by Department</label>
                                <select
                                    className="form-select"
                                    style={{ minWidth: '100%', maxWidth: '100%' }}
                                    value={selectedFilterDept}
                                    onChange={e => setSelectedFilterDept(e.target.value)}
                                >
                                    <option value="">All Departments</option>
                                    {departments.map(d => (
                                        <option key={d.id} value={d.id}>{d.name}</option>
                                    ))}
                                </select>
                            </div>
                        )}
                        <div className="col-12 col-md-auto">
                            <label className="form-label fw-semibold small">Select Target</label>
                            <select
                                className="form-select"
                                style={{ minWidth: '100%', maxWidth: '100%' }}
                                value={selectedTarget}
                                onChange={e => setSelectedTarget(e.target.value)}
                                disabled={!reportType || ['all_teachers', 'all_rooms', 'all_departments'].includes(reportType)}
                            >
                                {['all_teachers', 'all_rooms', 'all_departments'].includes(reportType) ? (
                                    <option value="">All Targets Selected</option>
                                ) : (
                                    <option value="">{['department', 'all_classes', 'all_labs'].includes(reportType) ? 'Select Department...' : 'Select...'}</option>
                                )}
                                {targets.map(t => (
                                    <option key={t.id} value={t.id}>
                                        {['department', 'all_classes', 'all_labs'].includes(reportType) ? t.name : reportType === 'room' ? t.room_number : reportType === 'class' ? `${t.semester ? (t.term_type === 'yearly' ? `Year ${t.semester}` : t.semester) : 'Not Set'} ${t.program_name} ${t.section_name || ''}` : t.full_name}
                                    </option>
                                ))}
                            </select>
                        </div>
                        <div className="col-12 col-xl d-flex flex-wrap align-items-end gap-2 justify-content-start justify-content-xl-end mt-3 mt-xl-0">
                            <select className="form-select border-secondary flex-grow-1 flex-sm-grow-0" style={{ width: 'auto', minWidth: '120px' }} value={orientation} onChange={(e) => setOrientation(e.target.value)}>
                                <option value="landscape">Landscape</option>
                                <option value="portrait">Portrait</option>
                            </select>
                            <button className="btn btn-outline-primary flex-grow-1 flex-sm-grow-0" onClick={handlePrint} disabled={(!selectedTarget && !['all_teachers', 'all_rooms', 'all_departments'].includes(reportType)) || timetable.length === 0}>
                                <i className="bi bi-printer me-1"></i> Print
                            </button>
                            <button className="btn btn-outline-danger flex-grow-1 flex-sm-grow-0" onClick={handleDownloadPDF} disabled={exportingPdf || (!selectedTarget && !['all_teachers', 'all_rooms', 'all_departments'].includes(reportType)) || timetable.length === 0}>
                                {exportingPdf ? (
                                    <><span className="spinner-border spinner-border-sm me-1"></span> Generating...</>
                                ) : (
                                    <><i className="bi bi-file-pdf me-1"></i> PDF</>
                                )}
                            </button>
                            <div className="position-relative flex-grow-1 flex-sm-grow-0" ref={excelMenuRef}>
                                <button
                                    type="button"
                                    className="btn btn-success w-100 d-flex align-items-center justify-content-center gap-1"
                                    onClick={() => setShowExcelMenu(prev => !prev)}
                                    disabled={!selectedSession || exportingRawExcel}
                                >
                                    {exportingRawExcel ? (
                                        <span className="spinner-border spinner-border-sm me-1"></span>
                                    ) : (
                                        <i className="bi bi-file-excel me-1"></i>
                                    )}
                                    <span>Excel</span>
                                    <i className="bi bi-chevron-down ms-1" style={{ fontSize: '0.75rem' }}></i>
                                </button>
                                {showExcelMenu && (
                                    <div
                                        className="dropdown-menu show shadow-lg border-0 p-2"
                                        style={{ position: 'absolute', right: 0, top: '105%', minWidth: '280px', zIndex: 1050 }}
                                    >
                                        <button
                                            type="button"
                                            className="dropdown-item rounded py-2 d-flex align-items-start gap-2"
                                            disabled={(!selectedTarget && !['all_teachers', 'all_rooms', 'all_departments'].includes(reportType)) || timetable.length === 0}
                                            onClick={() => {
                                                setShowExcelMenu(false);
                                                if (groupedTimetables.length > 1) {
                                                    handleExportCombinedDesigningExcel();
                                                } else {
                                                    handleExportExcel();
                                                }
                                            }}
                                        >
                                            <i className="bi bi-grid-3x3-gap-fill text-success mt-1"></i>
                                            <div>
                                                <div className="fw-semibold text-dark">All Dept Designing Format</div>
                                                <div className="small text-muted">Styled Master Timetable Grid (.xlsx)</div>
                                            </div>
                                        </button>
                                        <div className="dropdown-divider my-1"></div>
                                        <button
                                            type="button"
                                            className="dropdown-item rounded py-2 d-flex align-items-start gap-2"
                                            disabled={!selectedSession || exportingRawExcel}
                                            onClick={() => {
                                                setShowExcelMenu(false);
                                                handleExportAllDataExcel();
                                            }}
                                        >
                                            <i className="bi bi-table text-primary mt-1"></i>
                                            <div>
                                                <div className="fw-semibold text-dark">All Dept Raw Data (Allotment)</div>
                                                <div className="small text-muted">Full 22-column ERP data across all depts</div>
                                            </div>
                                        </button>
                                    </div>
                                )}
                            </div>
                        </div>
                    </div>
                </div>
            </div>

            {loading && <div className="text-center p-5"><div className="spinner-border text-primary"></div></div>}

            {!loading && timetable.length > 0 && schema.days.length > 0 && (
                <div className="card border-0 shadow-sm rounded-4 overflow-hidden">
                    <style>{`
                        .report-scroll-container {
                            max-height: 720px;
                        }
                        @media (max-width: 768px) {
                            .report-scroll-container {
                                max-height: 1200px;
                            }
                        }
                    `}</style>
                    <div className="card-body p-4" ref={printRef}>
                        <style>{`
                            .report-table {
                                border-collapse: collapse !important;
                                border: 1.5px solid #475569 !important;
                            }
                            .report-table th,
                            .report-table td {
                                border: 1px solid #94a3b8 !important;
                            }
                            .report-table thead th {
                                border-top: 1.5px solid #475569 !important;
                                border-bottom: 2px solid #334155 !important;
                                border-left: 1px solid #64748b !important;
                                border-right: 1px solid #64748b !important;
                            }
                            .report-table tbody tr.class-divider-row > td {
                                border-bottom: 1.6px solid #475569 !important;
                            }
                            .report-table tbody tr.day-divider-row > td {
                                border-top: 2.5px solid #0f172a !important;
                            }
                            .report-table .slot-subject-text {
                                font-size: 13px;
                                line-height: 1.2;
                                white-space: nowrap;
                                max-width: 100%;
                                overflow: hidden;
                                text-overflow: ellipsis;
                            }
                            .report-table .slot-meta-text {
                                font-size: 12px;
                                line-height: 1.18;
                                white-space: nowrap;
                                max-width: 100%;
                                overflow: hidden;
                                text-overflow: ellipsis;
                            }
                            .report-table .slot-subject-text.lab-slot-text {
                                font-size: 15px !important;
                                font-weight: 800 !important;
                                letter-spacing: 0.015em;
                            }
                            .report-table .slot-meta-text.lab-slot-meta {
                                font-size: 13px !important;
                                font-weight: 700 !important;
                            }
                            .report-table td.empty-day-cell {
                                background-color: #f8fafc !important;
                                vertical-align: middle !important;
                            }
                            .report-table td.empty-day-cell .empty-day-line {
                                width: 78%;
                                height: 0;
                                margin: 0 auto;
                                border-top: 2px solid #94a3b8;
                                border-radius: 2px;
                            }
                            @media print {
                                @page { size: ${orientation}; margin: 5mm; }
                                body { font-size: 9pt !important; }
                                .page-break-before { page-break-before: always; margin-top: 10px; }
                                .report-table { font-size: 9pt !important; min-width: 100% !important; border: 1.5px solid #334155 !important; }
                                .report-table th, .report-table td { padding: 3px 2px !important; border: 1px solid #64748b !important; }
                                .report-table thead th { border-top: 1.5px solid #334155 !important; border-bottom: 2px solid #0f172a !important; }
                                .report-table tbody tr.class-divider-row > td { border-bottom: 1.6px solid #334155 !important; }
                                .report-table tbody tr.day-divider-row > td { border-top: 2.5px solid #0f172a !important; }
                                .report-table .slot-subject-text { font-size: 9.2pt !important; line-height: 1.15 !important; white-space: nowrap !important; }
                                .report-table .slot-meta-text { font-size: 8.5pt !important; line-height: 1.12 !important; white-space: nowrap !important; }
                                .report-table .slot-subject-text.lab-slot-text { font-size: 10.6pt !important; font-weight: 800 !important; }
                                .report-table .slot-meta-text.lab-slot-meta { font-size: 9.2pt !important; font-weight: 700 !important; }
                                .report-table td.empty-day-cell { background-color: #f1f5f9 !important; }
                                .report-table td.empty-day-cell .empty-day-line { width: 80% !important; border-top: 1.8px solid #64748b !important; }
                                .fw-bold { font-weight: bold !important; }
                                .small { font-size: 7.5pt !important; }
                                * { -webkit-print-color-adjust: exact !important; color-adjust: exact !important; }
                                .report-scroll-container { max-height: none !important; overflow: visible !important; }
                            }
                        `}</style>
                        {groupedTimetables.map((group, groupIdx) => (
                            <div key={groupIdx} className={`mb-5 ${groupIdx > 0 ? 'page-break-before' : ''}`}>
                                  <div className="d-flex flex-column flex-md-row justify-content-between align-items-start align-items-md-center mb-3 d-print-none gap-2">
                                      <h4 className="mb-0 fw-bold d-flex flex-column flex-md-row align-items-start align-items-md-center gap-2">
                                          <span>{group.title}</span>
                                          {generatedDateStr && generatedDateStr !== 'N/A' && (
                                              <span className="badge bg-light text-secondary border fw-normal mt-1 mt-md-0" style={{ fontSize: '0.85rem', whiteSpace: 'normal', textAlign: 'left' }}>Generated: {generatedDateStr}</span>
                                          )}
                                      </h4>
                                      <div className="d-flex gap-2 w-100 w-md-auto justify-content-start justify-content-md-end">
                                        <div className="text-muted small">Generated via AKS TTMS</div>
                                      </div>
                                </div>
                                <div className="d-none d-print-flex justify-content-center align-items-center mb-4" style={{ gap: '20px' }}>
                                    <img src={logoImg} alt="AKS Logo" style={{ width: '80px', height: '80px', objectFit: 'contain' }} />
                                    <div className="text-start">
                                        <h3 className="fw-bold m-0 p-0" style={{ fontSize: '20pt', color: '#1E3A8A' }}>AKS University</h3>
                                        <h5 className="fw-bold mt-1 mb-1" style={{ fontSize: '14pt' }}>{group.title}</h5>
                                        <div className="text-muted" style={{ fontSize: '10pt' }}>Generated on: {generatedDateStr} | Printed on: {new Date().toLocaleString('en-IN')}</div>
                                    </div>
                                </div>
                                <div className="table-responsive pb-2 report-scroll-container" style={{ width: '100%', overflowX: 'auto', overflowY: 'auto' }}>
                                    <table className="table table-bordered text-center align-middle report-table" style={{ minWidth: '1200px', fontSize: '0.85rem' }}>
                                        <thead className="table-light">
                                            <tr>
                                                <th className="bg-light text-dark fw-bold" style={{ width: '60px', fontSize: '1rem' }}>Day</th>
                                                {group.isMasterGrid && <th className="bg-light text-start text-dark fw-bold" style={{ width: '150px', fontSize: '1rem' }}>Class</th>}
                                                {schema.slots.map(s => (
                                                    <th key={s.id} className="text-dark fw-bold px-1 py-2">
                                                        <div className="fw-bold" style={{ fontSize: '0.85rem' }}>{s.slot_type === 'break' ? 'BREAK' : `P${s.slot_order}`}</div>
                                                        <div className="text-dark fw-bold text-nowrap" style={{ fontSize: '0.76rem' }}>
                                                            {s.start_time.substring(0, 5)}{s.end_time ? `-${s.end_time.substring(0, 5)}` : ''}
                                                        </div>
                                                    </th>
                                                ))}
                                                {group.isMasterGrid && <th className="bg-light text-dark fw-bold" style={{ width: '80px' }}>Room</th>}
                                                {group.isMasterGrid && <th className="bg-light text-dark fw-bold" style={{ width: '100px' }}>Strn / Cap</th>}
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {group.isMasterGrid ? (
                                                schema.days.flatMap((day, dayIdx) => {
                                                    if (group.classes.length === 0) return null;
                                                    return group.classes.map((cls, classIdx) => {
                                                        const isFirstClass = classIdx === 0;
                                                        const skipSlotIds = new Set();
                                                        const dayHasSlots = cls.isMerged
                                                            ? cls.allSectionIds.some(secId => group.entries.some(t => t.day_id === day.id && t.section_id === secId))
                                                            : group.entries.some(t => t.day_id === day.id && t.section_id === cls.id);
                                                        const isEmptyDay = !dayHasSlots;
                                                        return (
                                                            <tr key={`${day.id}-${cls.id}`} className={`${dayIdx > 0 && classIdx === 0 ? 'day-divider-row ' : ''}class-divider-row`}>
                                                                {isFirstClass && (
                                                                    <td rowSpan={group.classes.length} className="bg-light p-0 align-top text-center" style={{ width: '60px' }}>
                                                                        <div style={{ position: 'sticky', top: '150px', writingMode: 'vertical-rl', transform: 'rotate(180deg)', fontWeight: 'bold', margin: 'auto', paddingTop: '60px', paddingBottom: '60px', fontSize: '1.4rem' }}>
                                                                            {day.name.toUpperCase()}
                                                                        </div>
                                                                    </td>
                                                                )}
                                                                <td className="fw-bold bg-light align-middle text-start text-nowrap" style={{ whiteSpace: 'nowrap' }}>{cls.name}</td>
                                                                {schema.slots.map((slot, index) => {
                                                                    if (skipSlotIds.has(slot.id)) return null;

                                                                    if (slot.slot_type === 'break') {
                                                                        if (isFirstClass) {
                                                                            return (
                                                                                <td key={slot.id} rowSpan={group.classes.length} className="bg-light text-muted fw-bold p-0 align-top text-center" style={{ width: '60px' }}>
                                                                                    <div style={{ position: 'sticky', top: '150px', writingMode: 'vertical-rl', transform: 'rotate(180deg)', margin: 'auto', paddingTop: '60px', paddingBottom: '60px', fontSize: '1.4rem', fontWeight: 'bold' }}>
                                                                                        LUNCH
                                                                                    </div>
                                                                                </td>
                                                                            );
                                                                        }
                                                                        return null;
                                                                    }
                                                                    if (!cls.isMerged) {
                                                                        const cellEntries = group.entries.filter(t => t.day_id === day.id && t.slot_order === slot.slot_order && t.section_id === cls.id);
                                                                        let colSpan = 1;
                                                                        const labEntry = cellEntries.find(e => isLabEntry(e));
                                                                        if (labEntry) {
                                                                            const nextSlot = schema.slots[index + 1];
                                                                            if (nextSlot && nextSlot.slot_type !== 'break') {
                                                                                const hasNextSlot = group.entries.some(t =>
                                                                                    ((labEntry.lab_group_id && t.lab_group_id === labEntry.lab_group_id) || t.subject_id === labEntry.subject_id) &&
                                                                                    t.day_id === day.id && t.section_id === cls.id && t.time_slot_id === nextSlot.id
                                                                                );
                                                                                if (hasNextSlot) {
                                                                                    colSpan = 2;
                                                                                    skipSlotIds.add(nextSlot.id);
                                                                                }
                                                                            }
                                                                        }

                                                                        if (cellEntries.length === 0) {
                                                                            return (
                                                                                <td
                                                                                    key={slot.id}
                                                                                    colSpan={colSpan}
                                                                                    data-empty-day={isEmptyDay ? '1' : undefined}
                                                                                    className={`p-0 align-middle ${isEmptyDay ? 'empty-day-cell' : ''}`}
                                                                                    style={{ minWidth: `${120 * colSpan}px`, height: '100%' }}
                                                                                >
                                                                                    {isEmptyDay && <div className="empty-day-line" aria-hidden="true"></div>}
                                                                                </td>
                                                                            );
                                                                        }

                                                                        const firstEntry = cellEntries[0];
                                                                        const firstIsLab = isLabEntry(firstEntry);
                                                                        const cellBgColor = firstEntry
                                                                            ? (isLibraryEntry(firstEntry) ? '#e8f4f8' : isRemedialEntry(firstEntry) ? '#fff3e0' : isSelfLearningEntry(firstEntry) ? '#e8f4f8' : isEngageEntry(firstEntry) ? '#f3e8ff' : firstIsLab ? LAB_SLOT_STYLE.bg : getSubjectColor(firstEntry.subject_code).bg)
                                                                            : '';
                                                                        return (
                                                                            <td key={slot.id} colSpan={colSpan} data-is-lab={cellEntries.some(isLabEntry) ? '1' : undefined} className="p-0 align-middle" style={{ minWidth: `${120 * colSpan}px`, height: '100%', backgroundColor: cellBgColor }}>
                                                                                {cellEntries.map((e, idx) => {
                                                                                    const isLib = isLibraryEntry(e);
                                                                                    const isRem = isRemedialEntry(e);
                                                                                    const isSL = isSelfLearningEntry(e);
                                                                                    const isEngage = isEngageEntry(e);
                                                                                    const isLab = !isLib && !isRem && !isSL && !isEngage && isLabEntry(e);
                                                                                    const colorStyle = isLib
                                                                                        ? { bg: '#e8f4f8', border: '#90cce0', text: '#1a6b8a' }
                                                                                        : isRem
                                                                                            ? { bg: '#fff3e0', border: '#ffcc80', text: '#e65100' }
                                                                                            : isSL
                                                                                                ? { bg: '#e8f4f8', border: '#90cce0', text: '#1a6b8a' }
                                                                                                : isEngage
                                                                                                    ? { bg: '#f3e8ff', border: '#c4b5fd', text: '#5b21b6' }
                                                                                                    : isLab
                                                                                                        ? LAB_SLOT_STYLE
                                                                                                        : getSubjectColor(e.subject_code);
                                                                                    const baseName = e.subject_name || e.subject_code;
                                                                                    const shortName = getShortSubjectName(baseName);
                                                                                    const labDisplayName = isLib ? 'Library' : isRem ? 'REMEDIAL' : isSL ? 'Self Learning' : isEngage ? 'Engage Class' : (isLab ? (String(shortName || '').toLowerCase().includes('lab') ? shortName : `${shortName} Lab`) : (e.subject_code || e.subject_name || ''));
                                                                                    
                                                                                    const tags = [];
                                                                                    const isOnlineVirtual = String(e.teacher_name || '').trim().toLowerCase() === 'online' || String(e.teacher_short_name || '').trim().toUpperCase() === 'ONLINE';
                                                                                    if (!isLib && !isRem && !isSL && !isEngage && (Number(e.is_online) === 1 || isOnlineVirtual)) tags.push('ONLINE');
                                                                                    if (!isLib && !isRem && !isSL && !isEngage && isNptelSubject(e)) tags.push('MOOC');
                                                                                    const tagStr = tags.length > 0 ? ` {${tags.join(', ')}}` : '';
                                                                                    const normalizeRoomKey = (rStr) => String(rStr || '').split(' - ')[0].trim().toUpperCase();
                                                                                    const formattedRoom = isLib || isSL ? null : formatRoomName(e);
                                                                                    const assignedHomeKeys = new Set((cls.home_room_names || []).map(normalizeRoomKey).filter(Boolean));
                                                                                    const isSameAsHome = Boolean(formattedRoom && !formattedRoom.includes(' - ') && assignedHomeKeys.has(normalizeRoomKey(formattedRoom)));
                                                                                    const visibleRoom = (formattedRoom && (isLab || !isSameAsHome)) ? formattedRoom : null;
                                                                                    const teacherPart = reportType === 'teacher'
                                                                                        ? ''
                                                                                        : (isRem ? 'Class Teacher' : isOnlineVirtual ? 'Online' : (isSL || isLib) ? '' : (e.teacher_short_name || 'N/A'));
                                                                                    const shouldShowSecondRow = Boolean(teacherPart || visibleRoom);

                                                                                    return (
                                                                                        <div key={idx} data-is-lab={isLab ? '1' : undefined} className={`p-0 px-1 ${idx < cellEntries.length - 1 ? 'border-bottom border-dark-subtle' : ''} d-flex flex-column justify-content-center h-100 py-1`} style={{ minHeight: '34px', backgroundColor: colorStyle.bg }}>
                                                                                            <div className={`fw-bold slot-subject-text ${isLab ? 'lab-slot-text' : ''} d-flex flex-nowrap justify-content-center align-items-center gap-1`} style={{ color: colorStyle.text }} title={baseName}>
                                                                                                <span>{labDisplayName}</span>
                                                                                                {tags.length > 0 && <span className="text-primary">{tagStr}</span>}
                                                                                            </div>
                                                                                            {shouldShowSecondRow && (
                                                                                                <div className={`text-dark fw-bold slot-meta-text ${isLab ? 'lab-slot-meta' : ''} d-flex flex-nowrap justify-content-center align-items-center gap-1`}>
                                                                                                    {teacherPart && <span>{teacherPart}</span>}
                                                                                                    {visibleRoom && <span>{renderRoomBadge(visibleRoom)}</span>}
                                                                                                </div>
                                                                                            )}
                                                                                        </div>
                                                                                    );
                                                                                })}
                                                                            </td>
                                                                        );
                                                                    }

                                                                    // MERGED ROW LOGIC
                                                                    const allEntries = cls.allSectionIds.flatMap(secId =>
                                                                        group.entries.filter(t => t.day_id === day.id && t.slot_order === slot.slot_order && t.section_id === secId)
                                                                    );

                                                                    let colSpan = 1;
                                                                    let pairedNextSlot = null;
                                                                    const labEntry = allEntries.find(e => isLabEntry(e));
                                                                    if (labEntry) {
                                                                        const nextSlot = schema.slots[index + 1];
                                                                        if (nextSlot && nextSlot.slot_type !== 'break') {
                                                                            const hasNextSlot = cls.allSectionIds.some(secId =>
                                                                                group.entries.some(t =>
                                                                                    ((labEntry.lab_group_id && t.lab_group_id === labEntry.lab_group_id) || t.subject_id === labEntry.subject_id) &&
                                                                                    t.day_id === day.id && t.section_id === secId && t.time_slot_id === nextSlot.id
                                                                                )
                                                                            );
                                                                            if (hasNextSlot) { colSpan = 2; pairedNextSlot = nextSlot; skipSlotIds.add(nextSlot.id); }
                                                                        }
                                                                    }

                                                                    if (allEntries.length === 0) {
                                                                        return (
                                                                            <td
                                                                                key={slot.id}
                                                                                colSpan={colSpan}
                                                                                data-empty-day={isEmptyDay ? '1' : undefined}
                                                                                className={`p-0 align-middle ${isEmptyDay ? 'empty-day-cell' : ''}`}
                                                                                style={{ minWidth: `${120 * colSpan}px` }}
                                                                            >
                                                                                {isEmptyDay && <div className="empty-day-line" aria-hidden="true"></div>}
                                                                            </td>
                                                                        );
                                                                    }

                                                                    const nextAllRaw = pairedNextSlot
                                                                        ? cls.allSectionIds.flatMap(secId =>
                                                                            group.entries.filter(t => t.day_id === day.id && t.slot_order === pairedNextSlot.slot_order && t.section_id === secId)
                                                                        )
                                                                        : [];
                                                                    const { useTwoColSubGrid, items: mergedItems } = buildMergedSlotLayout({
                                                                        allEntries,
                                                                        nextAllRaw,
                                                                        allSectionIds: cls.allSectionIds,
                                                                        pairedNextSlot,
                                                                        isLabFn: isLabEntry,
                                                                    });

                                                                    const renderMergedDash = (dashKey, gridCol = null, gridRow = null, addBorderBottom = false) => (
                                                                        <div
                                                                            key={dashKey}
                                                                            data-grid-row={gridRow || undefined}
                                                                            className={`d-flex align-items-center justify-content-center ${addBorderBottom ? 'border-bottom border-dark-subtle' : ''}`}
                                                                            style={{
                                                                                minHeight: '22px',
                                                                                backgroundColor: '#f8fafc',
                                                                                ...(gridCol ? { gridColumn: gridCol } : {}),
                                                                                ...(gridRow ? { gridRow } : {}),
                                                                            }}
                                                                            title="No class scheduled for this section in this slot"
                                                                        >
                                                                            <div style={{ width: '42%', height: 0, minHeight: 0, borderTop: '2px solid #64748b', borderRadius: '2px' }} />
                                                                        </div>
                                                                    );

                                                                    const renderReportCard = (entries, cardKey, gridCol = null, gridRow = null, addBorderBottom = false) => {
                                                                        const e0 = entries[0];
                                                                        const isLib = isLibraryEntry(e0);
                                                                        const isRem = isRemedialEntry(e0);
                                                                        const isSL0 = isSelfLearningEntry(e0);
                                                                        const isEngage0 = isEngageEntry(e0);
                                                                        const isLab = !isLib && !isRem && !isSL0 && !isEngage0 && isLabEntry(e0);
                                                                        const colorStyle = isLib
                                                                            ? { bg: '#e8f4f8', border: '#90cce0', text: '#1a6b8a' }
                                                                            : isRem
                                                                                ? { bg: '#fff3e0', border: '#ffcc80', text: '#e65100' }
                                                                                : isSL0
                                                                                    ? { bg: '#e8f4f8', border: '#90cce0', text: '#1a6b8a' }
                                                                                    : isEngage0
                                                                                        ? { bg: '#f3e8ff', border: '#c4b5fd', text: '#5b21b6' }
                                                                                        : isLab
                                                                                            ? LAB_SLOT_STYLE
                                                                                            : getSubjectColor(e0.subject_code);
                                                                        const baseName0 = e0.subject_name || e0.subject_code;
                                                                        const shortName = getShortSubjectName(baseName0);
                                                                        const displayName = isLib ? 'Library' : isRem ? 'REMEDIAL' : isSL0 ? 'Self Learning' : isEngage0 ? 'Engage Class' : (isLab ? (String(shortName || '').toLowerCase().includes('lab') ? shortName : `${shortName} Lab`) : (e0.subject_code || e0.subject_name || ''));
                                                                        const isShared = entries.length === cls.allSectionIds.length;
                                                                        const rooms = [...new Set(entries.map(e => formatRoomName(e)).filter(Boolean))];
                                                                        const normalizeRoomKey0 = (rStr) => String(rStr || '').split(' - ')[0].trim().toUpperCase();
                                                                        const homeRooms = cls.home_room_names || (cls.room_number ? cls.room_number.split(' / ') : []);
                                                                        const assignedHomeKeys0 = new Set(homeRooms.map(normalizeRoomKey0).filter(Boolean));

                                                                        const tags = [];
                                                                        const isOnlineVirtual0 = String(e0.teacher_name || '').trim().toLowerCase() === 'online' || String(e0.teacher_short_name || '').trim().toUpperCase() === 'ONLINE';
                                                                        if (!isLib && !isRem && !isSL0 && !isEngage0 && (Number(e0.is_online) === 1 || isOnlineVirtual0)) tags.push('ONLINE');
                                                                        if (!isLib && !isRem && !isSL0 && !isEngage0 && isNptelSubject(e0)) tags.push('MOOC');
                                                                        const tagStr = tags.length > 0 ? ` {${tags.join(', ')}}` : '';

                                                                        const displayRooms = (isLib || isSL0) ? [] : rooms.filter(r => {
                                                                            if (isLab) return true;
                                                                            if (r.includes(' - ')) return true;
                                                                            if (!isShared && assignedHomeKeys0.size > 1) return true;
                                                                            return !assignedHomeKeys0.has(normalizeRoomKey0(r));
                                                                        });
                                                                        const teacherPart0 = reportType === 'teacher'
                                                                            ? ''
                                                                            : (isRem ? 'Class Teacher' : isOnlineVirtual0 ? 'Online' : (isSL0 || isLib) ? '' : (e0.teacher_short_name || 'N/A'));
                                                                        const shouldShowSecondRow = Boolean(teacherPart0 || displayRooms.length > 0);

                                                                        return (
                                                                            <div key={cardKey} data-is-lab={isLab ? '1' : undefined} data-grid-row={gridRow || undefined} className={`p-0 px-1 ${addBorderBottom ? 'border-bottom border-dark-subtle' : ''} d-flex flex-column justify-content-center h-100 py-1`}
                                                                                style={{ minHeight: '34px', backgroundColor: colorStyle.bg, ...(gridCol ? { gridColumn: gridCol } : {}), ...(gridRow ? { gridRow } : {}) }}>
                                                                                <div className={`fw-bold slot-subject-text ${isLab ? 'lab-slot-text' : ''} d-flex flex-nowrap justify-content-center align-items-center gap-1`} style={{ color: colorStyle.text }} title={baseName0}>
                                                                                    <span>{displayName}</span>
                                                                                    {tags.length > 0 && <span className="text-primary">{tagStr}</span>}
                                                                                </div>
                                                                                {shouldShowSecondRow && (
                                                                                    <div className={`text-dark fw-bold slot-meta-text ${isLab ? 'lab-slot-meta' : ''} d-flex flex-nowrap justify-content-center align-items-center gap-1`}>
                                                                                        {teacherPart0 && <span>{teacherPart0}</span>}
                                                                                        {displayRooms.length > 0 && (
                                                                                            <span>
                                                                                                {displayRooms.map((r, ri) => <React.Fragment key={ri}>{ri > 0 ? ' ' : ''}{renderRoomBadge(r)}</React.Fragment>)}
                                                                                            </span>
                                                                                        )}
                                                                                    </div>
                                                                                )}
                                                                            </div>
                                                                        );
                                                                    };

                                                                    const cards = useTwoColSubGrid ? (
                                                                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', height: '100%' }}>
                                                                            {mergedItems.map((item) =>
                                                                                item.type === 'dash'
                                                                                    ? renderMergedDash(item.key, item.gridCol, item.gridRow, false)
                                                                                    : renderReportCard(item.entries, item.key, item.gridCol, item.gridRow, false)
                                                                            )}
                                                                        </div>
                                                                    ) : mergedItems.map((item, cardIdx) =>
                                                                        item.type === 'dash'
                                                                            ? renderMergedDash(item.key, null, null, cardIdx < mergedItems.length - 1)
                                                                            : renderReportCard(item.entries, item.key, null, null, cardIdx < mergedItems.length - 1)
                                                                    );

                                                                    const firstCardItem = mergedItems.find(it => it.type === 'card');
                                                                    const firstCardEntry = firstCardItem?.entries?.[0];
                                                                    const firstCardIsLab = isLabEntry(firstCardEntry);
                                                                    const cellBgColor = mergedItems[0]?.type === 'dash'
                                                                        ? '#f8fafc'
                                                                        : (firstCardEntry
                                                                            ? (isLibraryEntry(firstCardEntry) ? '#e8f4f8' : isRemedialEntry(firstCardEntry) ? '#fff3e0' : isSelfLearningEntry(firstCardEntry) ? '#e8f4f8' : isEngageEntry(firstCardEntry) ? '#f3e8ff' : firstCardIsLab ? LAB_SLOT_STYLE.bg : getSubjectColor(firstCardEntry.subject_code).bg)
                                                                            : '');

                                                                    return (
                                                                        <td key={slot.id} colSpan={colSpan} data-is-lab={allEntries.some(isLabEntry) ? '1' : undefined} className="p-0 align-middle" style={{ minWidth: `${120 * colSpan}px`, height: '100%', backgroundColor: cellBgColor }}>
                                                                            {cards}
                                                                        </td>
                                                                    );
                                                                })}
                                                                <td className="bg-light text-center fw-bold align-middle text-muted">
                                                                    {cls.isOnline || cls.room_number === 'Online' ? <span className="text-primary fw-bold">Online</span> : renderHomeRoomLabel(cls.room_number)}
                                                                </td>
                                                                <td className="bg-light text-center align-middle">
                                                                    {cls.isOnline ? (
                                                                        <span className="fw-semibold text-dark d-inline-flex align-items-center justify-content-center gap-1" title="Online Class (No Physical Room Capacity Limit)">
                                                                            <span>{cls.strength} /</span>
                                                                            <span className="d-none">×</span>
                                                                            <svg width="11" height="11" viewBox="0 0 12 12" aria-hidden="true" style={{ display: 'inline-block', verticalAlign: 'middle' }}>
                                                                                <path d="M2.2 2.2L9.8 9.8M9.8 2.2L2.2 9.8" stroke="#dc2626" strokeWidth="2.1" strokeLinecap="round" />
                                                                            </svg>
                                                                        </span>
                                                                    ) : (
                                                                        <><span className={cls.strength > cls.capacity && cls.capacity > 0 ? 'text-danger fw-bold' : ''}>{cls.strength}</span> / {cls.capacity || '-'}</>
                                                                    )}
                                                                </td>
                                                            </tr>
                                                        );
                                                    });
                                                })
                                            ) : (
                                                schema.days.map(day => {
                                                    const skipSlotIds = new Set();
                                                    const dayHasSlots = group.entries.some(t => t.day_id === day.id);
                                                    const isEmptyDay = !dayHasSlots;
                                                    return (
                                                        <tr key={day.id} className="class-divider-row">
                                                            <td className="fw-bold bg-light">{day.name}</td>
                                                            {schema.slots.map((slot, index) => {
                                                                if (skipSlotIds.has(slot.id)) return null;

                                                                if (slot.slot_type === 'break') {
                                                                    return <td key={slot.id} className="bg-light text-muted small">LUNCH</td>;
                                                                }
                                                                const cellEntries = group.entries.filter(t => t.day_id === day.id && t.slot_order === slot.slot_order);

                                                                let colSpan = 1;
                                                                const labEntry = cellEntries.find(e => isLabEntry(e));
                                                                if (labEntry) {
                                                                    const nextSlot = schema.slots[index + 1];
                                                                    if (nextSlot && nextSlot.slot_type !== 'break') {
                                                                        const hasNextSlot = group.entries.some(t =>
                                                                            ((labEntry.lab_group_id && t.lab_group_id === labEntry.lab_group_id) || t.subject_id === labEntry.subject_id) &&
                                                                            t.day_id === day.id && t.time_slot_id === nextSlot.id
                                                                        );
                                                                        if (hasNextSlot) {
                                                                            colSpan = 2;
                                                                            skipSlotIds.add(nextSlot.id);
                                                                        }
                                                                    }
                                                                }

                                                                if (cellEntries.length === 0) {
                                                                    return (
                                                                        <td
                                                                            key={slot.id}
                                                                            colSpan={colSpan}
                                                                            data-empty-day={isEmptyDay ? '1' : undefined}
                                                                            className={`p-1 ${isEmptyDay ? 'empty-day-cell' : ''}`}
                                                                            style={{ minWidth: `${120 * colSpan}px` }}
                                                                        >
                                                                            {isEmptyDay && <div className="empty-day-line" aria-hidden="true"></div>}
                                                                        </td>
                                                                    );
                                                                }

                                                                return (
                                                                    <td key={slot.id} colSpan={colSpan} data-is-lab={cellEntries.some(isLabEntry) ? '1' : undefined} className="p-1" style={{ minWidth: `${120 * colSpan}px` }}>
                                                                        {cellEntries.map((e, idx) => {
                                                                            const isLib = isLibraryEntry(e);
                                                                            const isRem = isRemedialEntry(e);
                                                                            const isSL = isSelfLearningEntry(e);
                                                                            const isEngage = isEngageEntry(e);
                                                                            const isLab = !isLib && !isRem && !isSL && !isEngage && isLabEntry(e);
                                                                            const colorStyle = isLib 
                                                                                ? { bg: '#e8f4f8', border: '#90cce0', text: '#1a6b8a' } 
                                                                                : isRem 
                                                                                    ? { bg: '#fff3e0', border: '#ffcc80', text: '#e65100' } 
                                                                                    : isSL
                                                                                        ? { bg: '#e8f4f8', border: '#90cce0', text: '#1a6b8a' }
                                                                                        : isEngage
                                                                                            ? { bg: '#f3e8ff', border: '#c4b5fd', text: '#5b21b6' }
                                                                                            : isLab
                                                                                                ? LAB_SLOT_STYLE
                                                                                                : getSubjectColor(e.subject_code);
                                                                            
                                                                            const baseName = e.subject_name || e.subject_code;
                                                                            const shortName = getShortSubjectName(baseName);
                                                                            const labDisplayName = isLib ? 'Library' : isRem ? 'REMEDIAL' : isSL ? 'Self Learning' : isEngage ? 'Engage Class' : (isLab ? (String(shortName || '').toLowerCase().includes('lab') ? shortName : `${shortName} Lab`) : (e.subject_code || e.subject_name || ''));

                                                                            const shouldShowTeacher = reportType !== 'teacher';
                                                                            const isOnlineVirtual = String(e.teacher_name || '').trim().toLowerCase() === 'online' || String(e.teacher_short_name || '').trim().toUpperCase() === 'ONLINE';
                                                                            const teacherText = isRem ? 'Class Teacher' : (isSL || isLib || isOnlineVirtual) ? '' : (isLab ? (e.teacher_name || e.teacher_short_name) : e.teacher_short_name);
                                                                            const classLabel = reportType === 'teacher' ? formatTeacherClassLabel(e) : '';

                                                                            return (
                                                                                <div key={idx} data-is-lab={isLab ? '1' : undefined} className={`p-2 rounded ${idx < cellEntries.length - 1 ? 'mb-2' : ''} h-100 d-flex flex-column justify-content-center`} style={{ backgroundColor: colorStyle.bg, border: `1px solid ${colorStyle.border}`, minHeight: '60px' }}>
                                                                                    <div className={`fw-bold slot-subject-text ${isLab ? 'lab-slot-text' : ''}`} style={{ color: colorStyle.text }}>{labDisplayName}</div>
                                                                                    {reportType === 'teacher' && classLabel && (
                                                                                        <div className={`fw-bold text-dark mt-1 slot-meta-text ${isLab ? 'lab-slot-meta' : ''}`}>{classLabel}</div>
                                                                                    )}
                                                                                    {!isLib && shouldShowTeacher && teacherText && (
                                                                                        <div className={`fw-bold text-dark slot-meta-text ${isLab ? 'lab-slot-meta' : ''}`}>{teacherText}</div>
                                                                                    )}
                                                                                    {e.room_number && (
                                                                                        <div className={`fw-bold mt-1 slot-meta-text ${isLab ? 'lab-slot-meta' : ''}`} style={{ color: colorStyle.text }}>
                                                                                            {reportType === 'teacher' ? renderTeacherRoomBadge(e) : renderRoomBadge(formatRoomName(e))}
                                                                                        </div>
                                                                                    )}
                                                                                    {(Number(e.is_online) === 1 || isOnlineVirtual) && (
                                                                                        <span className="badge bg-primary text-white mt-1 d-inline-block shadow-sm" style={{ fontSize: '9px', width: 'fit-content', margin: '0 auto' }}>
                                                                                            <i className="bi bi-wifi me-1"></i>ONLINE
                                                                                        </span>
                                                                                    )}
                                                                                    {isNptelSubject(e) && (
                                                                                        <span className="badge bg-danger text-white mt-1 d-inline-block shadow-sm" style={{ fontSize: '9px', width: 'fit-content', margin: '0 auto' }}>
                                                                                            MOOC / NPTEL
                                                                                        </span>
                                                                                    )}
                                                                                </div>
                                                                            );
                                                                        })}


                                                                    </td>
                                                                );
                                                            })}
                                                        </tr>
                                                    );
                                                })
                                            )}
                                        </tbody>
                                    </table>
                                    {(() => {
                                        const legendText = getGroupFacultyLegend(group);
                                        if (!legendText) return null;
                                        return (
                                            <div className="mt-2 p-2 bg-light border rounded" style={{ pageBreakInside: 'avoid', breakInside: 'avoid' }}>
                                                <div className="fw-bold text-dark" style={{ fontSize: '11px', whiteSpace: 'normal', wordWrap: 'break-word' }}>
                                                    {legendText}
                                                </div>
                                            </div>
                                        );
                                    })()}
                                    {(() => {
                                        const nptelSubjects = Array.from(new Set(
                                            (group.entries || [])
                                                .filter(t => isNptelSubject(t))
                                                .map(t => `${t.subject_name} (${t.subject_code})`)
                                        ));
                                        if (nptelSubjects.length > 0) {
                                            return (
                                                <div className="mt-2 p-2 bg-danger bg-opacity-10 border border-danger border-opacity-25 rounded d-flex align-items-center gap-2">
                                                    <i className="bi bi-laptop text-danger"></i>
                                                    <div style={{ fontSize: '12px' }}>
                                                        <span className="fw-bold text-danger">NPTEL / MOOC Course Note: </span>
                                                        <span className="text-dark">
                                                            Conducted via NPTEL/SWAYAM (MOOC), scheduled for 1 interactive session/week: <strong>{nptelSubjects.join(', ')}</strong>.
                                                        </span>
                                                    </div>
                                                </div>
                                            );
                                        }
                                        return null;
                                    })()}
                                </div>
                            </div>
                        ))}
                    </div>
                </div>
            )}

            {!loading && timetable.length === 0 && (selectedTarget || reportType.startsWith('all_')) && (
                <div className="text-center py-5 text-muted">
                    No timetable found for the selected target.
                </div>
            )}
        </div>
    );
};

export default TimetableReports;
