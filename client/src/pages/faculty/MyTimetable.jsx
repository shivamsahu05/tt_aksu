import React, { useState, useEffect, useRef, useMemo } from 'react';
import { useAuth } from '../../context/AuthContext';
import api from '../../utils/api';
import PageHeader from '../../components/common/PageHeader';
import { useReactToPrint } from 'react-to-print';
import XLSX from 'xlsx-js-style';
import { exportTimetableReportPDF } from '../../utils/reportPdfExport';
import { buildMergedSlotLayout } from '../../utils/mergedSlotLayout';
import { useLocation } from 'react-router-dom';
import logoImg from '../../assets/logo.png';
import Swal from 'sweetalert2';
import { formatRoomName, formatHomeRoomName, renderRoomBadge, renderHomeRoomLabel, formatTeacherClassLabel, renderTeacherRoomBadge } from '../../utils/roomDisplayUtils';
import InteractiveStatCard from '../../components/common/InteractiveStatCard';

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

const isEngageEntry = (e) => {
    if (!e) return false;
    const name = String(e.subject_name || '').toLowerCase();
    const code = String(e.subject_code || '').toUpperCase();
    return name.includes('engage') || code === 'ENGAGE';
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



const MyTimetable = () => {
    const { user } = useAuth();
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
    const [reportType, setReportType] = useState('teacher'); 
    const [selectedFilterDept, setSelectedFilterDept] = useState(''); 
    const [selectedTarget, setSelectedTarget] = useState(user?.teacher_id || ''); 
    const [orientation, setOrientation] = useState('landscape');
    const [allotmentTypeFilter, setAllotmentTypeFilter] = useState('all');
    const orientationRef = useRef(orientation);
    useEffect(() => { orientationRef.current = orientation; }, [orientation]);

    const [departmentSections, setDepartmentSections] = useState([]);

    const [targets, setTargets] = useState([]); // List of teachers/rooms/departments based on type

    const [timetable, setTimetable] = useState([]);
    const [allottedSubjects, setAllottedSubjects] = useState([]);
    const [loading, setLoading] = useState(false);
    const [exportingPdf, setExportingPdf] = useState(false);

    const [schema, setSchema] = useState({ days: [], slots: [] });

    const printRef = useRef();
    const allotmentsRef = useRef(null);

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
                    setReportType('teacher');
                    setSelectedTarget(user?.teacher_id);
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
            if (reportType === 'department') {
                try {
                    let myDeptIds = [user?.department_id?.toString()];
                    const tRes = await api.get('/teachers?limit=1000');
                    const myT = tRes.data.data.find(t => t.id.toString() === user?.teacher_id?.toString());
                    
                    if (myT && myT.secondary_departments) {
                        let sec = myT.secondary_departments;
                        if (typeof sec === 'string') {
                            try { sec = JSON.parse(sec); } catch (e) { sec = []; }
                        }
                        if (Array.isArray(sec)) {
                            myDeptIds = [...myDeptIds, ...sec.map(id => id.toString())];
                        }
                    }
                    
                    const myDepts = departments.filter(d => myDeptIds.includes(d.id.toString()));
                    setTargets(myDepts);
                    
                    if (!selectedTarget || !myDepts.find(d => d.id.toString() === selectedTarget.toString())) {
                        setSelectedTarget(myDeptIds.length > 0 ? myDeptIds[0] : null);
                    }
                } catch (e) {
                    setTargets([]);
                }
            } else if (reportType === 'teacher') {
                try {
                    const res = await api.get('/teachers?limit=1000');
                    if (res.data.success) {
                        const tList = res.data.data || [];
                        setTargets(tList);
                        let targetTeacherId = user?.teacher_id || null;
                        if (!targetTeacherId && user?.username) {
                            const normName = String(user.full_name || user.username).replace(/\s+/g, ' ').trim().toLowerCase();
                            const matched = tList.find(t =>
                                String(t.full_name || '').replace(/\s+/g, ' ').trim().toLowerCase() === normName ||
                                (user.mobile && t.mobile && String(t.mobile).trim() === String(user.mobile).trim())
                            );
                            if (matched) targetTeacherId = matched.id;
                        }
                        if (targetTeacherId && String(selectedTarget || '') !== String(targetTeacherId)) {
                            setSelectedTarget(targetTeacherId);
                        }
                    }
                } catch (e) {
                    setTargets([]);
                }
            }
        };
        if (departments.length > 0) {
            loadTargets();
        }
    }, [reportType, departments, user]);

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

                const [res, allocRes] = await Promise.all([
                    api.get(url),
                    reportType === 'teacher' && selectedTarget
                        ? api.get(`/allocations?session_id=${selectedSession}&teacher_id=${selectedTarget}`).catch(() => ({ data: { success: false, data: [] } }))
                        : Promise.resolve({ data: { success: true, data: [] } })
                ]);
                if (res.data.success) {
                    setTimetable(res.data.data);
                }
                if (reportType === 'teacher' && allocRes?.data?.success) {
                    setAllottedSubjects(allocRes.data.data || []);
                } else {
                    setAllottedSubjects([]);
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
            Swal.fire('PDF Export Error', 'Failed to generate A3 PDF. Please try Print or retry.', 'error');
        } finally {
            setExportingPdf(false);
        }
    };

    const handleExportExcel = async () => {
        if (groupedTimetables.length > 1) {
            const result = await Swal.fire({
                title: 'Export Multiple Files?',
                text: `This will generate and download ${groupedTimetables.length} separate Excel files. Do you want to proceed?`,
                icon: 'question',
                showCancelButton: true,
                confirmButtonText: 'Yes, download all',
                cancelButtonText: 'Cancel'
            });
            if (!result.isConfirmed) return;
        }

        const tables = printRef.current ? printRef.current.querySelectorAll('.report-table') : document.querySelectorAll('.report-table');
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
                                left: { style: 'thin', color: { rgb: '94A3B8' } },
                                right: { style: 'thin', color: { rgb: '94A3B8' } }
                            }
                        };
                    }
                    // Data Rows (R > 3)
                    else {
                        let style = {
                            font: { name: 'Calibri', sz: 12 },
                            alignment: { vertical: 'center', horizontal: 'center', wrapText: true },
                            border: {
                                top: { style: 'thin', color: { rgb: '64748B' } },
                                bottom: { style: 'thin', color: { rgb: '64748B' } },
                                left: { style: 'thin', color: { rgb: '64748B' } },
                                right: { style: 'thin', color: { rgb: '64748B' } }
                            }
                        };

                        if (legendRowIdx !== null && R === legendRowIdx) {
                            style.fill = { fgColor: { rgb: "F8FAFC" } };
                            style.font = { name: 'Calibri', sz: 11, bold: true, color: { rgb: "0F172A" } };
                            style.alignment = { vertical: 'center', horizontal: 'left', wrapText: true };
                        }
                        // Empty day row horizontal line indicator
                        else if (emptyDayRows.has(R) && C >= periodStartC && C <= periodEndC && !breakColIndices.has(C)) {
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

    const groupedTimetables = useMemo(() => {
        const visibleTimetable = timetable.filter(t => t.is_hidden !== 1 && t.is_hidden !== true);
        if (!visibleTimetable.length) return [];

        if (reportType === 'teacher' || reportType === 'room') {
            const title = reportType === 'teacher'
                ? `Teacher: ${targets.find(t => t.id.toString() === selectedTarget?.toString())?.full_name || user?.full_name || ''}`
                : `Room: ${targets.find(t => t.id.toString() === selectedTarget?.toString())?.room_number || ''}`;
            return [{ title, entries: visibleTimetable }];
        }

        if (reportType === 'class') {
            const sec = targets.find(t => t.id.toString() === selectedTarget);
            const title = sec ? `Class: ${sec.semester} ${sec.program_name} ${sec.section_name || ''}` : 'Class Timetable';
            return [{ title, entries: visibleTimetable }];
        }

        if (reportType === 'department') {
            const departmentName = targets.find(t => t.id.toString() === selectedTarget?.toString())?.name || 'Department';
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
                    const siblings = classIdToSections[sec.class_id] || [];
                    if (siblings.length <= 1) return `${sec.semester} ${sec.program_name}`;
                    const sortedSiblings = [...siblings].sort((a, b) => a - b);
                    const idx = sortedSiblings.indexOf(sec.id);
                    return `${sec.semester} ${sec.program_name} B${idx + 1}`;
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

                const processedGroupIds = new Set();
                const classes = [];
                deptSecs.forEach(sec => {
                    if (sec.merge_group_id) {
                        if (!processedGroupIds.has(sec.merge_group_id)) {
                            processedGroupIds.add(sec.merge_group_id);
                            const groupSecs = deptSecs.filter(s => s.merge_group_id === sec.merge_group_id);
                            classes.push({
                                id: sec.id,
                                mergeGroupId: sec.merge_group_id,
                                allSectionIds: groupSecs.map(s => s.id),
                                name: getShortMergedName(groupSecs),
                                isMerged: true,
                                room_number: [...new Set(groupSecs.map(s => s.room_number || '-'))].join(' / '),
                                strength: groupSecs.reduce((sum, s) => sum + (s.student_strength || 0), 0),
                                capacity: Array.from(new Map(groupSecs.filter(s => s.room_number).map(s => [s.room_number, s.capacity || 0])).values()).reduce((a, b) => a + b, 0) || 0
                            });
                        }
                    } else {
                        classes.push({
                            id: sec.id,
                            allSectionIds: [sec.id],
                            name: getSectionDisplayName(sec),
                            isMerged: false,
                            room_number: sec.room_number || '-',
                            strength: sec.student_strength || 0,
                            capacity: sec.capacity || 0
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
                const siblings = classIdToSections[t.class_id] || [];
                if (siblings.length <= 1) return `${t.semester} ${t.program_name}`;
                const sortedSiblings = [...siblings].sort((a, b) => a - b);
                const idx = sortedSiblings.indexOf(t.section_id);
                return `${t.semester} ${t.program_name} B${idx + 1}`;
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

    const allotmentSummary = useMemo(() => {
        if (reportType !== 'teacher' || !allottedSubjects || allottedSubjects.length === 0) {
            return {
                rows: [],
                deptBreakdown: [],
                totalTheoryCredits: 0,
                totalLabCredits: 0,
                totalCredits: 0,
                totalTargetPeriods: 0,
                totalScheduledPeriods: 0,
                maxCreditsPerWeek: 0
            };
        }

        const visibleSlots = (timetable || []).filter(t => t.is_hidden !== 1 && t.is_hidden !== true);
        const placeholderCodes = new Set(['LIB', 'SL', 'REM', 'REMEDIAL', 'ENGAGE']);
        const cleanSubj = (s) =>
            String(s || '')
                .replace(/^(SEC|MDC|VAC|AEC|C|M|DSE|GE|CC|DSC)[-\s\d:]+/i, '')
                .replace(/[^a-zA-Z0-9]/g, '')
                .toLowerCase();

        const groupedMap = new Map();
        allottedSubjects.forEach((a) => {
            const codeUpper = String(a.subject_code || '').toUpperCase().trim();
            if (placeholderCodes.has(codeUpper)) return;
            const allocType = String(a.allocation_type || a.subject_type || 'theory').toLowerCase() === 'lab' ? 'lab' : 'theory';
            const groupKey = a.merge_group_id
                ? `mg_${a.merge_group_id}_${cleanSubj(a.subject_name || a.subject_code)}_${allocType}`
                : `sec_${a.section_id}_${a.subject_id}_${allocType}`;

            if (!groupedMap.has(groupKey)) {
                const lCr = Number(a.l_credit || 0);
                const tCr = Number(a.t_credit || 0);
                const pCr = Number(a.p_credit || 0);
                const totCr = Number(a.total_credits || 0);
                const effectiveCredits = allocType === 'lab'
                    ? (pCr > 0 ? pCr : (totCr > 0 ? totCr : 1))
                    : ((lCr + tCr) > 0 ? (lCr + tCr) : totCr);
                const targetPeriods = allocType === 'lab' ? effectiveCredits * 2 : effectiveCredits;

                groupedMap.set(groupKey, {
                    key: groupKey,
                    allocType,
                    subjectName: a.subject_name || a.subject_code || 'Subject',
                    subjectCode: a.subject_code || '',
                    lCredit: lCr,
                    tCredit: tCr,
                    pCredit: pCr,
                    effectiveCredits,
                    targetPeriods,
                    isOnline: Number(a.is_online) === 1 || String(a.section_mode || '').toLowerCase() === 'online',
                    isNptel: Number(a.is_nptel) === 1 || isNptelSubject(a),
                    isElective: Number(a.is_elective) === 1,
                    isMerged: Boolean(a.merge_group_id),
                    sectionIds: new Set([Number(a.section_id)]),
                    subjectIds: new Set([Number(a.subject_id)]),
                    classLabels: [],
                    deptCodes: new Set(),
                    deptNames: new Set(),
                    rooms: new Set(),
                    maxCreditsPerWeek: Number(a.max_credits_per_week || 0),
                });
            }

            const rec = groupedMap.get(groupKey);
            rec.sectionIds.add(Number(a.section_id));
            rec.subjectIds.add(Number(a.subject_id));
            const lbl = formatTeacherClassLabel(a);
            if (lbl && !rec.classLabels.includes(lbl)) rec.classLabels.push(lbl);
            if (a.department_code) rec.deptCodes.add(a.department_code);
            if (a.department_name) rec.deptNames.add(a.department_name);
            if (a.room_number) rec.rooms.add(a.room_number);
            if (Number(a.is_online) === 1) rec.isOnline = true;
        });

        let totalTheoryCredits = 0;
        let totalLabCredits = 0;
        let totalTargetPeriods = 0;
        let totalScheduledPeriods = 0;
        let maxCreditsPerWeek = 0;
        const deptTotalsMap = new Map();

        const rows = Array.from(groupedMap.values()).map((rec) => {
            if (rec.maxCreditsPerWeek > maxCreditsPerWeek) maxCreditsPerWeek = rec.maxCreditsPerWeek;
            // Count unique scheduled (day_id, slot_order) slots so merged sections aren't double-counted
            const slotKeys = new Set();
            visibleSlots.forEach((t) => {
                if (!rec.sectionIds.has(Number(t.section_id)) || !rec.subjectIds.has(Number(t.subject_id))) return;
                const entryIsLab = isLabEntry(t);
                if (rec.allocType === 'lab' && !entryIsLab) return;
                if (rec.allocType === 'theory' && entryIsLab) return;
                slotKeys.add(`${t.day_id}_${t.slot_order}`);
                if (t.room_number) rec.rooms.add(t.room_number);
            });
            const scheduledPeriods = slotKeys.size;
            if (rec.allocType === 'lab') totalLabCredits += rec.effectiveCredits;
            else totalTheoryCredits += rec.effectiveCredits;
            totalTargetPeriods += rec.targetPeriods;
            totalScheduledPeriods += scheduledPeriods;

            const deptNameStr = Array.from(rec.deptNames).join(', ');
            const deptCodeStr = Array.from(rec.deptCodes).join(', ');
            const deptKey = deptNameStr || deptCodeStr || 'Other';
            if (!deptTotalsMap.has(deptKey)) {
                deptTotalsMap.set(deptKey, {
                    name: deptNameStr || deptCodeStr || 'Department',
                    code: deptCodeStr || '',
                    subjectCount: 0,
                    theoryCredits: 0,
                    labCredits: 0,
                    totalCredits: 0,
                    targetPeriods: 0,
                    scheduledPeriods: 0
                });
            }
            const dt = deptTotalsMap.get(deptKey);
            dt.subjectCount += 1;
            if (rec.allocType === 'lab') dt.labCredits += rec.effectiveCredits;
            else dt.theoryCredits += rec.effectiveCredits;
            dt.totalCredits += rec.effectiveCredits;
            dt.targetPeriods += rec.targetPeriods;
            dt.scheduledPeriods += scheduledPeriods;

            return {
                ...rec,
                classDisplay: rec.classLabels.join(' & '),
                deptDisplay: deptCodeStr,
                deptNameDisplay: deptNameStr || deptCodeStr,
                roomDisplay: rec.isOnline ? 'Online' : (Array.from(rec.rooms).join(', ') || '—'),
                scheduledPeriods,
            };
        }).sort((a, b) => a.deptNameDisplay.localeCompare(b.deptNameDisplay) || a.classDisplay.localeCompare(b.classDisplay) || a.subjectName.localeCompare(b.subjectName));

        return {
            rows,
            deptBreakdown: Array.from(deptTotalsMap.values()).sort((a, b) => b.totalCredits - a.totalCredits),
            totalTheoryCredits,
            totalLabCredits,
            totalCredits: totalTheoryCredits + totalLabCredits,
            totalTargetPeriods,
            totalScheduledPeriods,
            maxCreditsPerWeek
        };
    }, [reportType, allottedSubjects, timetable]);

    const handleExportAllotmentsExcel = () => {
        if (!allotmentSummary.rows.length) return;
        const teacherTitle = targets.find(t => t.id.toString() === selectedTarget?.toString())?.full_name || user?.full_name || 'Faculty';
        const headerRow = ['#', 'Class', 'Department', 'Subject Name', 'Subject Code', 'Type', 'Credits', 'L', 'T', 'P', 'Target Periods/Wk', 'Scheduled Periods', 'Room'];
        const dataRows = allotmentSummary.rows.map((r, idx) => [
            idx + 1,
            r.classDisplay,
            r.deptDisplay || '-',
            r.subjectName,
            r.subjectCode || '-',
            r.allocType === 'lab' ? 'Lab' : 'Theory',
            r.effectiveCredits,
            r.allocType === 'theory' ? r.lCredit : 0,
            r.allocType === 'theory' ? r.tCredit : 0,
            r.allocType === 'lab' ? r.pCredit : 0,
            r.targetPeriods,
            r.scheduledPeriods,
            r.roomDisplay
        ]);
        const totalsRow = [
            '', 'TOTAL', '', `${allotmentSummary.rows.length} Assignments`, '', '',
            allotmentSummary.totalCredits, '', '', '',
            allotmentSummary.totalTargetPeriods,
            allotmentSummary.totalScheduledPeriods,
            ''
        ];
        const ws = XLSX.utils.aoa_to_sheet([
            [`AKS University - Allotted Subjects & Credit Load (${teacherTitle})`],
            headerRow,
            ...dataRows,
            totalsRow
        ]);
        ws['!merges'] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: headerRow.length - 1 } }];
        const range = XLSX.utils.decode_range(ws['!ref']);
        for (let R = range.s.r; R <= range.e.r; R++) {
            for (let C = range.s.c; C <= range.e.c; C++) {
                const addr = XLSX.utils.encode_cell({ r: R, c: C });
                if (!ws[addr]) ws[addr] = { t: 's', v: '' };
                if (R === 0) {
                    ws[addr].s = { font: { name: 'Calibri', sz: 14, bold: true, color: { rgb: 'FFFFFF' } }, fill: { fgColor: { rgb: '1E3A8A' } }, alignment: { vertical: 'center', horizontal: 'center' } };
                } else if (R === 1) {
                    ws[addr].s = { font: { name: 'Calibri', sz: 11, bold: true, color: { rgb: 'FFFFFF' } }, fill: { fgColor: { rgb: '334155' } }, alignment: { vertical: 'center', horizontal: 'center' }, border: { top: { style: 'thin', color: { rgb: '64748B' } }, bottom: { style: 'medium', color: { rgb: '0F172A' } }, left: { style: 'thin', color: { rgb: '94A3B8' } }, right: { style: 'thin', color: { rgb: '94A3B8' } } } };
                } else {
                    const isTotalRow = R === range.e.r;
                    ws[addr].s = {
                        font: { name: 'Calibri', sz: 11, bold: isTotalRow, color: { rgb: '0F172A' } },
                        fill: { fgColor: { rgb: isTotalRow ? 'E2E8F0' : (R % 2 === 0 ? 'FFFFFF' : 'F8FAFC') } },
                        alignment: { vertical: 'center', horizontal: (C === 1 || C === 3) ? 'left' : 'center', wrapText: true },
                        border: { top: { style: 'thin', color: { rgb: '64748B' } }, bottom: { style: 'thin', color: { rgb: '64748B' } }, left: { style: 'thin', color: { rgb: '64748B' } }, right: { style: 'thin', color: { rgb: '64748B' } } }
                    };
                }
            }
        }
        ws['!cols'] = [{ wch: 5 }, { wch: 28 }, { wch: 12 }, { wch: 34 }, { wch: 14 }, { wch: 10 }, { wch: 10 }, { wch: 6 }, { wch: 6 }, { wch: 6 }, { wch: 16 }, { wch: 16 }, { wch: 16 }];
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, 'Allotted_Subjects');
        XLSX.writeFile(wb, `Allotted_Subjects_${String(teacherTitle).replace(/[\\/*?:[\]\s]+/g, '_')}.xlsx`);
    };

    return (
        <div className="faculty-timetable-page">
            <style>{`
                .faculty-timetable-page .allotted-jump-btn {
                    border: 1px solid #4f46e5;
                    color: #4338ca;
                    background-color: #eef2ff;
                }
                .faculty-timetable-page .allotted-jump-btn:hover {
                    background-color: #e0e7ff;
                    color: #312e81;
                }
                [data-theme="dark"] .faculty-timetable-page .allotted-jump-btn {
                    border-color: rgba(129, 140, 248, 0.55);
                    color: #c7d2fe;
                    background-color: rgba(79, 70, 229, 0.22);
                }
                [data-theme="dark"] .faculty-timetable-page .allotted-jump-btn:hover {
                    background-color: rgba(79, 70, 229, 0.36);
                    color: #ffffff;
                }
                .faculty-timetable-page .badge.bg-warning {
                    color: #111827 !important;
                }
                .faculty-timetable-page .allotments-card {
                    border: 1px solid #cbd5e1;
                    background-color: #ffffff;
                }
                .faculty-timetable-page .allotments-header {
                    background-color: #ffffff;
                    border-bottom: 2px solid #e2e8f0;
                }
                .faculty-timetable-page .allotments-icon {
                    width: 40px;
                    height: 40px;
                    border-radius: 12px;
                    background: linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%);
                    color: #ffffff;
                    box-shadow: 0 6px 16px rgba(99, 102, 241, 0.28);
                    transition: transform 250ms ease, box-shadow 250ms ease;
                }
                .faculty-timetable-page .allotments-header:hover .allotments-icon {
                    transform: scale(1.06) rotate(-3deg);
                    box-shadow: 0 8px 20px rgba(99, 102, 241, 0.38);
                }
                .faculty-timetable-page .allotments-subtext {
                    color: #64748b;
                }
                .faculty-timetable-page .dept-breakdown-box {
                    background-color: #f8fafc;
                    border: 1px solid #cbd5e1;
                    color: #0f172a;
                }
                .faculty-timetable-page .dept-breakdown-chip {
                    background-color: #ffffff;
                    border: 1px solid #cbd5e1;
                    font-size: 0.82rem;
                }
                .faculty-timetable-page .allotments-table,
                .faculty-timetable-page .allotments-table th,
                .faculty-timetable-page .allotments-table td {
                    border-color: #cbd5e1 !important;
                }
                .faculty-timetable-page .allotments-table thead th {
                    background-color: #f1f5f9 !important;
                    color: #0f172a !important;
                }
                .faculty-timetable-page .allotments-table tbody tr td {
                    background-color: #ffffff !important;
                    color: #0f172a;
                }
                .faculty-timetable-page .allotments-table tbody tr.allotments-row-lab td {
                    background-color: #f0fdfa !important;
                    color: #0f172a;
                }
                .faculty-timetable-page .allotments-table tbody tr:hover td {
                    background-color: #f8fafc !important;
                }
                .faculty-timetable-page .allotments-table tbody tr.allotments-row-lab:hover td {
                    background-color: #e6fffa !important;
                }
                .faculty-timetable-page .allotments-table tfoot td {
                    background-color: #f1f5f9 !important;
                    color: #0f172a !important;
                }
                .faculty-timetable-page .code-pill-badge {
                    background-color: #f1f5f9;
                    color: #1e293b;
                    border: 1px solid #cbd5e1;
                }
                .faculty-timetable-page .dept-code-badge {
                    background-color: rgba(37, 99, 235, 0.1);
                    color: #1d4ed8;
                    border: 1px solid rgba(37, 99, 235, 0.25);
                }
                .faculty-timetable-page .type-badge--lab {
                    background-color: #ccfbf1;
                    color: #065f46;
                    border: 1px solid #14b8a6;
                }
                .faculty-timetable-page .type-badge--theory {
                    background-color: #eef2ff;
                    color: #3730a3;
                    border: 1px solid #c7d2fe;
                }
                .faculty-timetable-page .status-badge--complete {
                    background-color: rgba(22, 163, 74, 0.12);
                    color: #15803d;
                    border: 1px solid rgba(22, 163, 74, 0.3);
                }
                .faculty-timetable-page .status-badge--pending {
                    background-color: rgba(245, 158, 11, 0.22);
                    color: #92400e;
                    border: 1px solid #f59e0b;
                }
                [data-theme="dark"] .faculty-timetable-page .allotments-card {
                    border-color: var(--app-border) !important;
                    background-color: var(--app-surface) !important;
                }
                [data-theme="dark"] .faculty-timetable-page .allotments-header {
                    background-color: var(--app-surface) !important;
                    border-bottom-color: var(--app-border) !important;
                }
                [data-theme="dark"] .faculty-timetable-page .allotments-icon {
                    background: linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%);
                    color: #ffffff;
                    border: none;
                    box-shadow: 0 6px 18px rgba(99, 102, 241, 0.4);
                }
                [data-theme="dark"] .faculty-timetable-page .allotments-subtext {
                    color: #94a3b8 !important;
                }
                [data-theme="dark"] .faculty-timetable-page .dept-breakdown-box {
                    background-color: rgba(255, 255, 255, 0.03);
                    border-color: rgba(148, 163, 184, 0.24);
                    color: #f1f5f9;
                }
                [data-theme="dark"] .faculty-timetable-page .dept-breakdown-chip {
                    background-color: var(--app-surface-2);
                    border-color: rgba(148, 163, 184, 0.28);
                    color: #e2e8f0;
                }
                [data-theme="dark"] .faculty-timetable-page .allotments-table,
                [data-theme="dark"] .faculty-timetable-page .allotments-table th,
                [data-theme="dark"] .faculty-timetable-page .allotments-table td {
                    border-color: rgba(148, 163, 184, 0.24) !important;
                }
                [data-theme="dark"] .faculty-timetable-page .allotments-table thead th {
                    background-color: #1a2235 !important;
                    color: #e2e8f0 !important;
                }
                [data-theme="dark"] .faculty-timetable-page .allotments-table tbody tr td {
                    background-color: #111827 !important;
                    color: #e2e8f0 !important;
                }
                [data-theme="dark"] .faculty-timetable-page .allotments-table tbody tr.allotments-row-lab td {
                    background-color: rgba(20, 184, 166, 0.11) !important;
                    color: #e2e8f0 !important;
                }
                [data-theme="dark"] .faculty-timetable-page .allotments-table tbody tr:hover td {
                    background-color: rgba(255, 255, 255, 0.04) !important;
                }
                [data-theme="dark"] .faculty-timetable-page .allotments-table tbody tr.allotments-row-lab:hover td {
                    background-color: rgba(20, 184, 166, 0.19) !important;
                }
                [data-theme="dark"] .faculty-timetable-page .allotments-table tfoot td {
                    background-color: #1a2235 !important;
                    color: #f8fafc !important;
                }
                [data-theme="dark"] .faculty-timetable-page .code-pill-badge {
                    background-color: rgba(148, 163, 184, 0.16);
                    color: #e2e8f0;
                    border-color: rgba(148, 163, 184, 0.35);
                }
                [data-theme="dark"] .faculty-timetable-page .dept-code-badge {
                    background-color: rgba(96, 165, 250, 0.16);
                    color: #93c5fd;
                    border-color: rgba(96, 165, 250, 0.35);
                }
                [data-theme="dark"] .faculty-timetable-page .type-badge--lab {
                    background-color: rgba(20, 184, 166, 0.22);
                    color: #5eead4;
                    border-color: rgba(45, 212, 191, 0.45);
                }
                [data-theme="dark"] .faculty-timetable-page .type-badge--theory {
                    background-color: rgba(99, 102, 241, 0.22);
                    color: #c7d2fe;
                    border-color: rgba(129, 140, 248, 0.45);
                }
                [data-theme="dark"] .faculty-timetable-page .status-badge--complete {
                    background-color: rgba(34, 197, 94, 0.18);
                    color: #86efac;
                    border-color: rgba(74, 222, 128, 0.4);
                }
                [data-theme="dark"] .faculty-timetable-page .status-badge--pending {
                    background-color: rgba(245, 158, 11, 0.22);
                    color: #fde68a;
                    border-color: rgba(251, 191, 36, 0.45);
                }
            `}</style>
            <PageHeader
                title="Timetable Reports"
                subtitle="Generate and export timetables"
                icon="bi-file-earmark-bar-graph"
                rightContent={
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <label className="fw-medium allotments-subtext mb-0" style={{ whiteSpace: 'nowrap', fontSize: '13px' }}>Academic Session:</label>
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
                            <label className="form-label fw-semibold small">View Timetable</label>
                            <select className="form-select" style={{ minWidth: '100%', maxWidth: '100%' }} value={reportType} onChange={e => { 
                                const type = e.target.value;
                                setReportType(type); 
                                if (type === 'teacher') setSelectedTarget(user?.teacher_id);
                                if (type === 'department') {
                                    const myDeptIds = user?.department_id ? user.department_id.toString().split(',').map(d => d.trim()) : [];
                                    setSelectedTarget(myDeptIds.length > 0 ? myDeptIds[0] : null);
                                }
                            }}>
                                <option value="teacher">My Personal Timetable</option>
                                <option value="department">My Department Master Timetable</option>
                            </select>
                        </div>
                        {reportType === 'department' && targets.length > 1 && (
                            <div className="col-12 col-md-auto">
                                <label className="form-label fw-semibold small">Select Department</label>
                                <select
                                    className="form-select"
                                    style={{ minWidth: '100%', maxWidth: '100%' }}
                                    value={selectedTarget}
                                    onChange={e => setSelectedTarget(e.target.value)}
                                >
                                    {targets.map(t => (
                                        <option key={t.id} value={t.id}>{t.name}</option>
                                    ))}
                                </select>
                            </div>
                        )}
                        {/* Removed Target Selectors for Faculty Privacy */}
                        <div className="col-12 col-xl d-flex flex-wrap align-items-end gap-2 justify-content-start justify-content-xl-end mt-3 mt-xl-0">
                            {reportType === 'teacher' && allotmentSummary.rows.length > 0 && (
                                <button
                                    type="button"
                                    className="btn allotted-jump-btn flex-grow-1 flex-sm-grow-0 fw-semibold"
                                    onClick={() => allotmentsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
                                >
                                    <i className="bi bi-journal-check me-1"></i>
                                    Allotted Subjects ({allotmentSummary.totalCredits} Cr)
                                </button>
                            )}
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
                            <button className="btn btn-outline-success flex-grow-1 flex-sm-grow-0" onClick={handleExportExcel} disabled={(!selectedTarget && !['all_teachers', 'all_rooms', 'all_departments'].includes(reportType)) || timetable.length === 0}>
                                <i className="bi bi-file-excel me-1"></i> Excel
                            </button>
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
                            .report-table .merged-dash-slot {
                                background-color: #f8fafc;
                            }
                            .report-table .slot-meta-ink {
                                color: #0f172a !important;
                            }
                            .report-table .slot-online-tag {
                                color: #1d4ed8 !important;
                            }
                            [data-theme="dark"] .report-table {
                                border-color: rgba(148, 163, 184, 0.45) !important;
                            }
                            [data-theme="dark"] .report-table th,
                            [data-theme="dark"] .report-table td {
                                border-color: rgba(148, 163, 184, 0.28) !important;
                            }
                            [data-theme="dark"] .report-table thead th {
                                background-color: #1a2235 !important;
                                color: #f1f5f9 !important;
                                border-top-color: rgba(148, 163, 184, 0.45) !important;
                                border-bottom-color: rgba(148, 163, 184, 0.55) !important;
                                border-left-color: rgba(148, 163, 184, 0.35) !important;
                                border-right-color: rgba(148, 163, 184, 0.35) !important;
                            }
                            [data-theme="dark"] .report-table tbody tr.class-divider-row > td {
                                border-bottom-color: rgba(148, 163, 184, 0.45) !important;
                            }
                            [data-theme="dark"] .report-table tbody tr.day-divider-row > td {
                                border-top-color: #64748b !important;
                            }
                            [data-theme="dark"] .report-table td.empty-day-cell {
                                background-color: rgba(255, 255, 255, 0.03) !important;
                            }
                            [data-theme="dark"] .report-table .merged-dash-slot {
                                background-color: rgba(255, 255, 255, 0.03) !important;
                            }
                            [data-theme="dark"] .report-table [data-slot-card="1"] .badge.bg-light {
                                background-color: #1e293b !important;
                                color: #e2e8f0 !important;
                                border-color: rgba(148, 163, 184, 0.4) !important;
                            }
                            [data-theme="dark"] .report-table .badge.bg-warning {
                                color: #111827 !important;
                            }
                            @media print {
                                .report-table, .report-table th, .report-table td { color: #0f172a !important; }
                                .report-table th.bg-light, .report-table td.bg-light, .bg-light { background-color: #f8fafc !important; color: #0f172a !important; }
                                .report-table thead th { background-color: #f8fafc !important; color: #0f172a !important; }
                                .text-dark { color: #0f172a !important; }
                                .report-table .merged-dash-slot { background-color: #f8fafc !important; }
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
                                <div className="d-flex flex-column flex-md-row justify-content-between align-items-start align-items-md-center gap-2 mb-3 d-print-none">
                                    <h4 className="mb-0 fw-bold d-flex flex-wrap align-items-center gap-2 gap-md-3">
                                        {group.title}
                                        {generatedDateStr && generatedDateStr !== 'N/A' && (
                                            <span className="badge bg-light text-secondary border fw-normal" style={{ fontSize: '0.85rem' }}>Generated: {generatedDateStr}</span>
                                        )}
                                    </h4>
                                    <div className="text-muted small">Generated via AKS TTMS</div>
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
                                                                                        <div key={idx} data-slot-card="1" data-is-lab={isLab ? '1' : undefined} className={`p-0 px-1 ${idx < cellEntries.length - 1 ? 'border-bottom border-dark-subtle' : ''} d-flex flex-column justify-content-center h-100 py-1`} style={{ minHeight: '34px', backgroundColor: colorStyle.bg }}>
                                                                                            <div className={`fw-bold slot-subject-text ${isLab ? 'lab-slot-text' : ''} d-flex flex-nowrap justify-content-center align-items-center gap-1`} style={{ color: colorStyle.text }} title={baseName}>
                                                                                                <span>{labDisplayName}</span>
                                                                                                {tags.length > 0 && <span className="slot-online-tag">{tagStr}</span>}
                                                                                            </div>
                                                                                            {shouldShowSecondRow && (
                                                                                                <div className={`slot-meta-ink fw-bold slot-meta-text ${isLab ? 'lab-slot-meta' : ''} d-flex flex-nowrap justify-content-center align-items-center gap-1`} title={isRem ? 'Class Teacher' : e.teacher_name}>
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
                                                                            className={`merged-dash-slot d-flex align-items-center justify-content-center ${addBorderBottom ? 'border-bottom border-dark-subtle' : ''}`}
                                                                            style={{
                                                                                minHeight: '22px',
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
                                                                        const shouldShowSecondRow0 = Boolean(teacherPart0 || displayRooms.length > 0);

                                                                        return (
                                                                            <div key={cardKey} data-slot-card="1" data-is-lab={isLab ? '1' : undefined} data-grid-row={gridRow || undefined} className={`p-0 px-1 ${addBorderBottom ? 'border-bottom border-dark-subtle' : ''} d-flex flex-column justify-content-center h-100 py-1`}
                                                                                style={{ minHeight: '34px', backgroundColor: colorStyle.bg, ...(gridCol ? { gridColumn: gridCol } : {}), ...(gridRow ? { gridRow } : {}) }}>
                                                                                <div className={`fw-bold slot-subject-text ${isLab ? 'lab-slot-text' : ''} d-flex flex-nowrap justify-content-center align-items-center gap-1`} style={{ color: colorStyle.text }} title={baseName0}>
                                                                                    <span>{displayName}</span>
                                                                                    {tags.length > 0 && <span className="slot-online-tag">{tagStr}</span>}
                                                                                </div>
                                                                                {shouldShowSecondRow0 && (
                                                                                    <div className={`slot-meta-ink fw-bold slot-meta-text ${isLab ? 'lab-slot-meta' : ''} d-flex flex-nowrap justify-content-center align-items-center gap-1`} title={isRem ? 'Class Teacher' : e0.teacher_name}>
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
                                                                        ? undefined
                                                                        : (firstCardEntry
                                                                            ? (isLibraryEntry(firstCardEntry) ? '#e8f4f8' : isRemedialEntry(firstCardEntry) ? '#fff3e0' : isSelfLearningEntry(firstCardEntry) ? '#e8f4f8' : isEngageEntry(firstCardEntry) ? '#f3e8ff' : firstCardIsLab ? LAB_SLOT_STYLE.bg : getSubjectColor(firstCardEntry.subject_code).bg)
                                                                            : undefined);

                                                                    return (
                                                                        <td key={slot.id} colSpan={colSpan} data-is-lab={allEntries.some(isLabEntry) ? '1' : undefined} className={`p-0 align-middle ${mergedItems[0]?.type === 'dash' ? 'merged-dash-slot' : ''}`} style={{ minWidth: `${120 * colSpan}px`, height: '100%', ...(cellBgColor ? { backgroundColor: cellBgColor } : {}) }}>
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
                                                                    return <td key={slot.id} className="bg-light text-muted fw-bold small">LUNCH</td>;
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
                                                                            const teacherText = isRem ? 'Class Teacher' : (isSL || isLib) ? '' : (isLab ? (e.teacher_name || e.teacher_short_name) : e.teacher_short_name);
                                                                            const classLabel = reportType === 'teacher' ? formatTeacherClassLabel(e) : '';

                                                                            return (
                                                                                <div key={idx} data-slot-card="1" data-is-lab={isLab ? '1' : undefined} className={`p-2 rounded ${idx < cellEntries.length - 1 ? 'mb-2' : ''} h-100 d-flex flex-column justify-content-center`} style={{ backgroundColor: colorStyle.bg, border: `1px solid ${colorStyle.border}`, minHeight: '60px' }}>
                                                                                    <div className={`fw-bold slot-subject-text ${isLab ? 'lab-slot-text' : ''}`} style={{ color: colorStyle.text }}>{labDisplayName}</div>
                                                                                    {reportType === 'teacher' && classLabel && (
                                                                                        <div className={`fw-bold slot-meta-ink mt-1 slot-meta-text ${isLab ? 'lab-slot-meta' : ''}`}>{classLabel}</div>
                                                                                    )}
                                                                                    {!isLib && !isSL && !isOnlineVirtual && shouldShowTeacher && (
                                                                                        <div className={`fw-bold slot-meta-ink slot-meta-text ${isLab ? 'lab-slot-meta' : ''}`}>{teacherText}</div>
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

            {/* Faculty Portal: Allotted Subjects, Classes & Credit Breakdown */}
            {!loading && reportType === 'teacher' && selectedTarget && (
                <div ref={allotmentsRef} id="my-allotted-subjects" className="card allotments-card shadow-sm rounded-4 overflow-hidden mt-4 mb-4 d-print-none">
                    <div className="card-header allotments-header py-3 px-4 d-flex flex-wrap justify-content-between align-items-center gap-3">
                        <div className="d-flex align-items-center gap-2">
                            <span className="d-inline-flex align-items-center justify-content-center rounded-3 allotments-icon">
                                <i className="bi bi-journal-bookmark-fill"></i>
                            </span>
                            <div>
                                <h5 className="mb-0 fw-bold text-dark">My Allotted Subjects &amp; Credit Load</h5>
                                <small className="allotments-subtext">All subjects and classes assigned to you in the selected academic session</small>
                            </div>
                        </div>
                        {allotmentSummary.rows.length > 0 && (
                            <button type="button" className="btn btn-outline-success btn-sm fw-semibold" onClick={handleExportAllotmentsExcel}>
                                <i className="bi bi-file-excel me-1"></i> Export Credits Excel
                            </button>
                        )}
                    </div>

                    <div className="card-body p-4">
                        {/* Interactive Admin-Style Credit Load Cards (click to filter table) */}
                        <div className="row g-3 mb-4">
                            <div className="col-6 col-md-3">
                                <InteractiveStatCard
                                    icon="bi-journal-bookmark-fill"
                                    label="Allotted Subjects"
                                    value={allotmentSummary.rows.length}
                                    sub={`${allotmentSummary.deptBreakdown.length} Department${allotmentSummary.deptBreakdown.length === 1 ? '' : 's'} (Show All)`}
                                    gradient="linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%)"
                                    shadow="rgba(99, 102, 241, 0.30)"
                                    dotColor="#818cf8"
                                    active={allotmentTypeFilter === 'all'}
                                    onClick={() => setAllotmentTypeFilter('all')}
                                />
                            </div>
                            <div className="col-6 col-md-3">
                                <InteractiveStatCard
                                    icon="bi-easel2-fill"
                                    label="Theory Credits (L + T)"
                                    value={`${allotmentSummary.totalTheoryCredits} Cr`}
                                    sub={`${allotmentSummary.rows.filter(r => r.allocType !== 'lab').length} Theory Course${allotmentSummary.rows.filter(r => r.allocType !== 'lab').length === 1 ? '' : 's'}`}
                                    gradient="linear-gradient(135deg, #0ea5e9 0%, #38bdf8 100%)"
                                    shadow="rgba(14, 165, 233, 0.30)"
                                    dotColor="#38bdf8"
                                    active={allotmentTypeFilter === 'theory'}
                                    onClick={() => setAllotmentTypeFilter(prev => prev === 'theory' ? 'all' : 'theory')}
                                />
                            </div>
                            <div className="col-6 col-md-3">
                                <InteractiveStatCard
                                    icon="bi-pc-display"
                                    label="Lab Credits (P)"
                                    value={`${allotmentSummary.totalLabCredits} Cr`}
                                    sub={`${allotmentSummary.rows.filter(r => r.allocType === 'lab').length} Lab Course${allotmentSummary.rows.filter(r => r.allocType === 'lab').length === 1 ? '' : 's'}`}
                                    gradient="linear-gradient(135deg, #14b8a6 0%, #2dd4bf 100%)"
                                    shadow="rgba(20, 184, 166, 0.30)"
                                    dotColor="#2dd4bf"
                                    active={allotmentTypeFilter === 'lab'}
                                    onClick={() => setAllotmentTypeFilter(prev => prev === 'lab' ? 'all' : 'lab')}
                                />
                            </div>
                            <div className="col-6 col-md-3">
                                <InteractiveStatCard
                                    icon="bi-lightning-charge-fill"
                                    label="Total Credits / Weekly Load"
                                    value={`${allotmentSummary.totalCredits} Cr`}
                                    valueSuffix={`(${allotmentSummary.totalScheduledPeriods}/${allotmentSummary.totalTargetPeriods} periods)`}
                                    sub={allotmentSummary.maxCreditsPerWeek > 0 ? `Max Weekly Limit: ${allotmentSummary.maxCreditsPerWeek}` : 'Weekly Assigned Load'}
                                    gradient="linear-gradient(135deg, #10b981 0%, #34d399 100%)"
                                    shadow="rgba(16, 185, 129, 0.30)"
                                    dotColor="var(--success)"
                                    onClick={() => setAllotmentTypeFilter('all')}
                                />
                            </div>
                        </div>

                        {allotmentTypeFilter !== 'all' && (
                            <div className="d-flex align-items-center justify-content-between mb-3 px-3 py-2 rounded-3 dept-breakdown-box">
                                <span className="small fw-semibold">
                                    Filtering table: <span className="text-uppercase fw-bold">{allotmentTypeFilter}</span> courses only
                                </span>
                                <button
                                    type="button"
                                    className="btn btn-sm btn-outline-secondary py-0 px-2"
                                    onClick={() => setAllotmentTypeFilter('all')}
                                >
                                    Show All
                                </button>
                            </div>
                        )}

                        {/* Department-wise Allocation Breakdown (shows across 1, 2, 3+ departments) */}
                        {allotmentSummary.deptBreakdown.length > 0 && (
                            <div className="mb-4 p-3 rounded-3 dept-breakdown-box">
                                <div className="small fw-bold text-dark mb-2">
                                    <i className="bi bi-building-check me-1 text-primary"></i>
                                    Department-wise Allotted Workload ({allotmentSummary.deptBreakdown.length} Department{allotmentSummary.deptBreakdown.length > 1 ? 's' : ''}):
                                </div>
                                <div className="d-flex flex-wrap gap-2">
                                    {allotmentSummary.deptBreakdown.map((d) => (
                                        <div key={d.name} className="px-3 py-2 rounded-3 dept-breakdown-chip d-flex flex-wrap align-items-center gap-2">
                                            <span className="fw-bold text-dark">{d.name}</span>
                                            {d.code && <span className="badge dept-code-badge">{d.code}</span>}
                                            <span className="allotments-subtext">•</span>
                                            <span className="fw-semibold allotments-subtext">{d.subjectCount} Subject{d.subjectCount > 1 ? 's' : ''}</span>
                                            <span className="badge status-badge--complete fw-bold">
                                                {d.totalCredits} Cr ({d.theoryCredits}T + {d.labCredits}P)
                                            </span>
                                        </div>
                                    ))}
                                </div>
                            </div>
                        )}

                        {allotmentSummary.rows.length > 0 ? (
                            <div className="table-responsive">
                                <table className="table table-bordered table-hover align-middle mb-0 allotments-table">
                                    <thead>
                                        <tr>
                                            <th className="text-center fw-bold" style={{ width: '50px' }}>#</th>
                                            <th className="fw-bold" style={{ minWidth: '185px' }}>Department</th>
                                            <th className="fw-bold" style={{ minWidth: '175px' }}>Class</th>
                                            <th className="fw-bold" style={{ minWidth: '220px' }}>Subject</th>
                                            <th className="text-center fw-bold" style={{ width: '95px' }}>Type</th>
                                            <th className="text-center fw-bold" style={{ width: '145px' }}>Credits (L / T / P)</th>
                                            <th className="text-center fw-bold" style={{ width: '135px' }}>Scheduled / Wk</th>
                                            <th className="text-center fw-bold" style={{ width: '115px' }}>Room</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {(() => {
                                            const filteredRows = allotmentSummary.rows.filter(r =>
                                                allotmentTypeFilter === 'all' ||
                                                (allotmentTypeFilter === 'lab' ? r.allocType === 'lab' : r.allocType !== 'lab')
                                            );
                                            if (filteredRows.length === 0) {
                                                return (
                                                    <tr>
                                                        <td colSpan={8} className="text-center py-4 allotments-subtext">
                                                            No {allotmentTypeFilter} courses found for this academic session.
                                                        </td>
                                                    </tr>
                                                );
                                            }
                                            return filteredRows.map((r, idx) => {
                                                const isLab = r.allocType === 'lab';
                                                const isComplete = r.scheduledPeriods >= r.targetPeriods && r.targetPeriods > 0;
                                                return (
                                                    <tr key={r.key} className={isLab ? 'allotments-row-lab' : undefined}>
                                                        <td className="text-center fw-semibold allotments-subtext">{idx + 1}</td>
                                                        <td>
                                                            <div className="fw-semibold text-dark" style={{ fontSize: '0.88rem' }}>{r.deptNameDisplay || '—'}</div>
                                                            {r.deptDisplay && (
                                                                <span className="badge dept-code-badge mt-1" style={{ fontSize: '0.68rem' }}>{r.deptDisplay}</span>
                                                            )}
                                                        </td>
                                                        <td>
                                                            <div className="fw-bold text-dark">{r.classDisplay}</div>
                                                            {r.isMerged && (
                                                                <span className="badge bg-info bg-opacity-10 text-info border border-info border-opacity-25 mt-1" style={{ fontSize: '0.68rem' }}>Merged</span>
                                                            )}
                                                        </td>
                                                        <td>
                                                            <div className="fw-bold text-dark">{r.subjectName}</div>
                                                            <div className="d-flex flex-wrap align-items-center gap-1 mt-1">
                                                                {r.subjectCode && (
                                                                    <span className="badge code-pill-badge" style={{ fontSize: '0.7rem' }}>{r.subjectCode}</span>
                                                                )}
                                                                {r.isOnline && (
                                                                    <span className="badge bg-primary text-white" style={{ fontSize: '0.68rem' }}>ONLINE</span>
                                                                )}
                                                                {r.isNptel && (
                                                                    <span className="badge bg-danger text-white" style={{ fontSize: '0.68rem' }}>MOOC / NPTEL</span>
                                                                )}
                                                                {r.isElective && (
                                                                    <span className="badge bg-warning text-dark" style={{ fontSize: '0.68rem' }}>Elective</span>
                                                                )}
                                                            </div>
                                                        </td>
                                                        <td className="text-center">
                                                            <span className={`badge px-2 py-1 fw-bold ${isLab ? 'type-badge--lab' : 'type-badge--theory'}`}>
                                                                {isLab ? 'LAB' : 'THEORY'}
                                                            </span>
                                                        </td>
                                                        <td className="text-center">
                                                            <div className="fw-bold text-dark">{r.effectiveCredits} Cr</div>
                                                            <div className="small allotments-subtext">
                                                                {isLab ? `P: ${r.pCredit || r.effectiveCredits}` : `L: ${r.lCredit} | T: ${r.tCredit}`}
                                                            </div>
                                                        </td>
                                                        <td className="text-center">
                                                            <span className={`badge px-2 py-1 ${isComplete ? 'status-badge--complete' : 'status-badge--pending'}`}>
                                                                {r.scheduledPeriods} / {r.targetPeriods} periods
                                                            </span>
                                                        </td>
                                                        <td className="text-center fw-semibold">
                                                            {r.roomDisplay === 'Online' ? (
                                                                <span className="text-primary fw-bold">Online</span>
                                                            ) : (
                                                                <span className="badge code-pill-badge">{r.roomDisplay}</span>
                                                            )}
                                                        </td>
                                                    </tr>
                                                );
                                            });
                                        })()}
                                    </tbody>
                                    <tfoot>
                                        <tr>
                                            <td colSpan={5} className="text-end fw-bold text-dark">Total Workload Summary:</td>
                                            <td className="text-center fw-bold text-primary">{allotmentSummary.totalCredits} Credits</td>
                                            <td className="text-center fw-bold text-dark">{allotmentSummary.totalScheduledPeriods} / {allotmentSummary.totalTargetPeriods} periods</td>
                                            <td></td>
                                        </tr>
                                    </tfoot>
                                </table>
                            </div>
                        ) : (
                            <div className="text-center py-4 allotments-subtext">
                                No subjects are currently allotted to your account for this session.
                            </div>
                        )}
                    </div>
                </div>
            )}
        </div>
    );
};

export default MyTimetable;
