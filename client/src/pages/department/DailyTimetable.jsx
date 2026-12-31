import React, { useState, useEffect, useRef, useMemo } from 'react';
import Select from 'react-select';
import { useAuth } from '../../context/AuthContext';
import { toast } from 'react-toastify';
import api from '../../utils/api';
import PageHeader from '../../components/common/PageHeader';
import DataTable from '../../components/common/DataTable';
import XLSX from 'xlsx-js-style';
import Swal from 'sweetalert2';
import TeacherConstraintsModal from '../../components/timetable/TeacherConstraintsModal';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { useReactToPrint } from 'react-to-print';
import logoImg from '../../assets/logo.png';
import { formatRoomName, formatHomeRoomName, renderRoomBadge, renderHomeRoomLabel } from '../../utils/roomDisplayUtils';
import { getDesignationShortCode, isLabStaffDesignation, getDesignationBadgeStyle } from '../../utils/teacherDesignationUtils';
import { exportDailyTimetableExcel, exportDailyTimetableRegisterExcel } from '../../utils/dailyTimetableExcel';
import QuickDateButtons, { toLocalDateStr } from '../../components/timetable/QuickDateButtons';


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
    // Only exact matches to avoid matching 'Library and information services' (LIS)
    return code === 'LIB' || name === 'library period' || name === 'library';
};


const DailyTimetable = () => {
    const { user } = useAuth();
    const isDeptAdmin = ['DEPARTMENT_ADMIN', 'FACULTY'].includes(user?.role);
    const [logoBase64, setLogoBase64] = useState(null);
    const [orientation, setOrientation] = useState('landscape');
    const [date, setDate] = useState(() => toLocalDateStr(new Date()));
    const [sessions, setSessions] = useState([]);
    const [selectedSession, setSelectedSession] = useState('');
    const [departments, setDepartments] = useState([]);
    const [selectedDepartment, setSelectedDepartment] = useState(isDeptAdmin ? user.department_id : '');
    const [timetable, setTimetable] = useState([]);
    const [loading, setLoading] = useState(false);
    const [dayName, setDayName] = useState('');
    const [holidayInfo, setHolidayInfo] = useState(null);
    const [holidaysList, setHolidaysList] = useState([]);
    const [schema, setSchema] = useState(null);
    const orientationRef = useRef(orientation);
    useEffect(() => { orientationRef.current = orientation; }, [orientation]);

    const [departmentSections, setDepartmentSections] = useState([]);
    const [currentPage, setCurrentPage] = useState(1);
    const [showExcelMenu, setShowExcelMenu] = useState(false);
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

    const printRef = useRef();

    const generatedDateStr = useMemo(() => {
        if (!timetable || timetable.length === 0) return new Date().toLocaleString('en-IN');
        const dates = timetable.map(t => new Date(t.created_at || t.updated_at).getTime()).filter(t => !isNaN(t));
        if (dates.length > 0) {
            return new Date(Math.max(...dates)).toLocaleString('en-IN');
        }
        return new Date().toLocaleString('en-IN');
    }, [timetable]);

    useEffect(() => {
        const loadLogo = async () => {
            try {
                const response = await fetch(logoImg);
                const blob = await response.blob();
                const reader = new FileReader();
                reader.onloadend = () => { setLogoBase64(reader.result); };
                reader.readAsDataURL(blob);
            } catch (e) { console.error("Error loading logo", e); }
        };
        loadLogo();
    }, []);

    const handlePrint = useReactToPrint({
        contentRef: printRef,
        documentTitle: `Daily_Timetable_Report_${date}`,
        pageStyle: () => `@page { size: ${orientationRef.current}; margin: 5mm; }`,
    });

    const handleDownloadPDF = () => {
        if (timetable.length === 0) return toast.warning('No data to export');
        
        const doc = new jsPDF(orientation === 'landscape' ? 'l' : 'p', 'mm', 'a3');
        const printDate = new Date().toLocaleString('en-IN');
        const tables = document.querySelectorAll('.daily-timetable-table');

        if (tables.length > 0) {
            tables.forEach((table, idx) => {
                if (idx > 0) doc.addPage();
                
                const currentDeptName = table.getAttribute('data-dept') || (selectedDepartment ? (departments.find(d => d.id == selectedDepartment)?.name || 'Department') : 'All Departments');

                let startX = 14;
                if (logoBase64) {
                    doc.addImage(logoBase64, 'PNG', 14, 10, 18, 18);
                    startX = 36;
                }

                doc.setFontSize(18);
                doc.setTextColor(30, 58, 138); // Primary Blue
                doc.text("AKS University", startX, 17);

                doc.setTextColor(0, 0, 0);
                doc.setFontSize(14);
                doc.text(`Daily Engagements & Timetable - ${currentDeptName}`, startX, 24);

                doc.setFontSize(10);
                doc.setTextColor(100, 100, 100);
                doc.text(`Generated on: ${generatedDateStr} | Printed on: ${printDate} | Date: ${date} (${dayName})`, startX, 29);

                autoTable(doc, {
                    html: table,
                    startY: 33,
                    theme: 'grid',
                    useCss: false,
                    margin: { top: 10, right: 8, bottom: 10, left: 8 },
                    styles: {
                        fontSize: 8.5,
                        cellPadding: 2.2,
                        halign: 'center',
                        valign: 'middle',
                        lineColor: [71, 85, 105],
                        lineWidth: 0.35,
                        textColor: [15, 23, 42]
                    },
                    headStyles: {
                        fillColor: [30, 58, 138],
                        textColor: [255, 255, 255],
                        fontStyle: 'bold',
                        lineColor: [30, 41, 59],
                        lineWidth: 0.45,
                        fontSize: 8.5
                    },
                    didParseCell: function (data) {
                        if (data.section === 'head') {
                            if (data.column.index === 0) data.cell.styles.cellWidth = 34;
                            if (data.cell.raw instanceof HTMLElement && data.cell.raw.classList.contains('daily-room-col')) {
                                data.cell.styles.cellWidth = 18;
                            }
                            if (data.cell.raw instanceof HTMLElement && data.cell.raw.classList.contains('daily-strn-col')) {
                                data.cell.styles.cellWidth = 18;
                            }
                        }
                        if (data.section === 'body') {
                            if (data.cell.raw && data.cell.raw instanceof HTMLElement) {
                                let textStr = data.cell.raw.innerText || '';

                                let lines = textStr.split('\n')
                                    .map(l => l.trim())
                                    .filter(l => l.length > 0 && l.toUpperCase() !== 'ENGAGE');

                                const rawHtml = data.cell.raw.outerHTML || '';

                                if (data.column.index === 0) {
                                    data.cell.styles.halign = 'left';
                                    data.cell.styles.fillColor = [248, 250, 252];
                                    data.cell.styles.fontStyle = 'bold';
                                    data.cell.styles.fontSize = 9;
                                } else if (data.cell.raw.classList.contains('daily-room-col') || data.cell.raw.classList.contains('daily-strn-col')) {
                                    data.cell.styles.fillColor = [248, 250, 252];
                                    data.cell.styles.fontSize = 8.5;
                                    if (data.cell.raw.classList.contains('daily-room-col')) {
                                        data.cell.styles.fontStyle = 'bold';
                                    }
                                } else if (rawHtml.includes('bg-warning')) {
                                    data.cell.styles.fillColor = [254, 240, 138];
                                    data.cell.styles.textColor = [120, 53, 15];
                                    if (lines.length >= 2) lines.splice(lines.length - 1, 0, '[ENGAGED]');
                                } else if (rawHtml.includes('table-danger') || rawHtml.includes('btn-danger') || rawHtml.includes('bg-danger')) {
                                    data.cell.styles.fillColor = [254, 226, 226];
                                    data.cell.styles.textColor = [153, 27, 27];
                                    if (lines.length >= 2) lines.push('[ON LEAVE]');
                                } else if (rawHtml.includes('table-success') || rawHtml.includes('bg-success')) {
                                    data.cell.styles.fillColor = [209, 250, 229];
                                    data.cell.styles.textColor = [6, 95, 70];
                                } else if (rawHtml.includes('table-primary')) {
                                    data.cell.styles.fillColor = [219, 234, 254];
                                    data.cell.styles.textColor = [30, 58, 138];
                                } else if (textStr.toUpperCase().includes('LUNCH') || textStr.toUpperCase().includes('BREAK')) {
                                    data.cell.styles.fillColor = [254, 243, 199];
                                    data.cell.styles.textColor = [146, 64, 14];
                                } else if (lines[0] && (lines[0].includes('Library') || lines[0].includes('Self Learning'))) {
                                    data.cell.styles.fillColor = [224, 242, 254];
                                    data.cell.styles.textColor = [3, 105, 161];
                                }

                                data.cell.text = lines;

                                if (data.column.index > 0 && !data.cell.raw.classList.contains('daily-room-col') && !data.cell.raw.classList.contains('daily-strn-col') && lines.length > 0 && lines[0] !== '-' && !textStr.toUpperCase().includes('LUNCH')) {
                                    data.cell.styles.fontSize = 9.5;
                                    data.cell.styles.fontStyle = 'bold';
                                } else if (textStr.toUpperCase().includes('LUNCH')) {
                                    data.cell.styles.fontSize = 9.5;
                                    data.cell.styles.fontStyle = 'bold';
                                }
                            }
                        }
                    },
                    didDrawCell: function (data) {
                        const docCtx = data.doc;
                        const { x, y, width, height } = data.cell;
                        // Draw stronger dark separator line below each class row
                        if (data.section === 'body') {
                            docCtx.setDrawColor(51, 65, 85);
                            docCtx.setLineWidth(0.5);
                            docCtx.line(x, y + height, x + width, y + height);
                        }
                        // Draw crisp dark divider line right before the Room column
                        if (data.cell.raw instanceof HTMLElement && data.cell.raw.classList.contains('daily-room-col')) {
                            docCtx.setDrawColor(30, 41, 59);
                            docCtx.setLineWidth(0.65);
                            docCtx.line(x, y, x, y + height);
                        }
                    }
                });
            });
        }

        doc.save(`Daily_Timetable_Report_${date}.pdf`);
    };



    // Modal State
    const [showEngageModal, setShowEngageModal] = useState(false);
    const [engageData, setEngageData] = useState(null);
    const [substitutes, setSubstitutes] = useState([]);
    const [loadingSubs, setLoadingSubs] = useState(false);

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
    const [selectedSub, setSelectedSub] = useState('');
    const [assigning, setAssigning] = useState(false);

    // Daily Regeneration & Constraints State
    const [showConstraintsModal, setShowConstraintsModal] = useState(false);
    const [showUnavailableModal, setShowUnavailableModal] = useState(false);
    const [showHistoryModal, setShowHistoryModal] = useState(false);
    const [historyList, setHistoryList] = useState([]);
    const [unavailableClasses, setUnavailableClasses] = useState([]);
    const [unavailableTeachers, setUnavailableTeachers] = useState([]);
    const [allTeachers, setAllTeachers] = useState([]);

    useEffect(() => {
        const fetchAllTeachers = async () => {
            if (!selectedDepartment) {
                setAllTeachers([]);
                return;
            }
            try {
                const params = { limit: 1000, department_id: selectedDepartment };
                const res = await api.get('/teachers', { params });
                if (res.data.success) setAllTeachers(res.data.data);
            } catch (err) {
                console.error('Error fetching teachers:', err);
            }
        };
        fetchAllTeachers();
    }, [selectedDepartment]);

    const handleRegenerateToday = async () => {
        if (holidayInfo) {
            return toast.error(`Cannot regenerate: Today (${date}) is declared as an official holiday (${holidayInfo.name}).`);
        }
        if (!selectedDepartment) {
            return toast.warning('Please select a specific Department first to regenerate timetable.');
        }
        if (!selectedSession || !date) {
            return toast.error('Please select an active academic session and date');
        }

        let regenMode = 'minimal';
        const res1 = await Swal.fire({
            title: "Regenerate Today's Timetable?",
            html: `
                <p class="small text-muted mb-3">Choose how to update <strong>${dayName || date}</strong>'s timetable:</p>
                <div class="text-start border rounded p-2 bg-light mb-2">
                    <label class="d-flex align-items-start gap-2 mb-2" style="cursor:pointer;">
                        <input type="radio" name="dailyRegenMode" value="minimal" checked class="mt-1" />
                        <span>
                            <strong class="text-primary">Minimal Update (Recommended)</strong><br/>
                            <small class="text-muted">Keeps all unaffected classes unchanged. Updates ONLY unavailable classes/teachers &amp; changed teacher preferences.</small>
                        </span>
                    </label>
                    <label class="d-flex align-items-start gap-2 mb-0" style="cursor:pointer;">
                        <input type="radio" name="dailyRegenMode" value="full" class="mt-1" />
                        <span>
                            <strong class="text-danger">Full Day Rebuild</strong><br/>
                            <small class="text-muted">Clears &amp; rebuilds every class for ${dayName || date} from scratch.</small>
                        </span>
                    </label>
                </div>
            `,
            icon: "warning",
            showCancelButton: true,
            confirmButtonColor: "#3085d6",
            cancelButtonColor: "#d33",
            confirmButtonText: "Continue (1/2)",
            preConfirm: () => {
                const picked = document.querySelector('input[name="dailyRegenMode"]:checked')?.value;
                regenMode = picked || 'minimal';
                return regenMode;
            }
        });

        if (!res1.isConfirmed) return;

        const res2 = await Swal.fire({
            title: "Final Confirmation (2/2)",
            html: `
                <p class="mb-2">${regenMode === 'minimal' ? 'Minimal update' : 'Full rebuild'} will apply to <strong>${dayName || date}</strong> (${date}).</p>
                <p class="small text-muted mb-2">Please type <strong class="text-danger">REGENERATE</strong> below to confirm:</p>
            `,
            input: 'text',
            inputPlaceholder: 'Type REGENERATE to confirm...',
            icon: "warning",
            showCancelButton: true,
            confirmButtonColor: "#d33",
            cancelButtonColor: "#6c757d",
            confirmButtonText: "Confirm & Regenerate",
            inputValidator: (value) => {
                if (String(value || '').trim().toUpperCase() !== 'REGENERATE') {
                    return 'Please type REGENERATE exactly to confirm!';
                }
            }
        });

        if (!res2.isConfirmed) return;

        try {
            setLoading(true);
            const res = await api.post('/timetable/regenerate-daily', {
                session_id: selectedSession,
                department_id: selectedDepartment || null,
                date: date,
                mode: regenMode,
                unavailable_classes: unavailableClasses,
                unavailable_teachers: unavailableTeachers
            });
            if (res.data.success) {
                toast.success(res.data.message || 'Timetable updated successfully for today');
                fetchDailyTimetable();
            }
        } catch (error) {
            toast.error(error.response?.data?.message || "Failed to regenerate today's timetable");
        } finally {
            setLoading(false);
        }
    };

    const handleOpenHistory = async () => {
        if (!selectedDepartment) {
            return toast.warning('Please select a specific Department first.');
        }
        try {
            const res = await api.get('/timetable/daily-history');
            if (res.data.success) {
                setHistoryList(res.data.data);
                setShowHistoryModal(true);
            }
        } catch (error) {
            toast.error('Failed to load regeneration history');
        }
    };

    useEffect(() => {
        fetchSessions();
        fetchDepartments();
        fetchSchema();
    }, []);

    const fetchSchema = async () => {
        try {
            const res = await api.get(`/timetable/schema${selectedDepartment ? `?department_id=${selectedDepartment}` : ''}`);
            if (res.data.success) setSchema(res.data.data);
        } catch (error) {
            toast.error('Failed to load timetable schema');
        }
    };

    useEffect(() => {
        if (selectedSession && date) {
            fetchDailyTimetable();
        }
        fetchSchema();
    }, [selectedSession, date, selectedDepartment]);

    useEffect(() => {
        if (selectedSession) {
            fetchDepartmentSections();
            fetchSessionHolidays();
        } else {
            setDepartmentSections([]);
            setHolidaysList([]);
        }
    }, [selectedSession, selectedDepartment]);

    const fetchSessionHolidays = async () => {
        try {
            const res = await api.get('/holidays', {
                params: {
                    session_id: selectedSession,
                    is_active: 1,
                    ...(selectedDepartment ? { department_id: selectedDepartment } : {})
                }
            });
            if (res.data.success) {
                setHolidaysList(res.data.data || []);
            }
        } catch (error) {
            setHolidaysList([]);
        }
    };

    const fetchDepartmentSections = async () => {
        try {
            const res = await api.get(`/classes/all-sections?department_id=${selectedDepartment || ""}&session_id=${selectedSession}`);
            if (res.data.success) {
                setDepartmentSections(res.data.data || []);
            }
        } catch (error) {
            console.error('Failed to load department sections');
        }
    };

    const fetchSessions = async () => {
        try {
            const res = await api.get('/sessions');
            setSessions(res.data.data);
            const active = res.data.data.find(s => s.is_active);
            if (active) setSelectedSession(active.id);
            else if (res.data.data.length > 0) setSelectedSession(res.data.data[0].id);
        } catch (error) {
            toast.error('Failed to load sessions');
        }
    };

    const fetchDepartments = async () => {
        try {
            const res = await api.get('/departments?limit=1000');
            setDepartments(res.data.data);
        } catch (error) {
            toast.error('Failed to load departments');
        }
    };

    const fetchAllTeachers = async () => {
        try {
            const res = await api.get('/teachers');
            setAllTeachers(res.data.data);
        } catch (error) {
            toast.error('Failed to load teachers');
        }
    };

    const fetchDailyTimetable = async () => {
        if (!selectedSession || !date) return;
        setLoading(true);
        try {
            let url = `/timetable/daily?date=${date}&session_id=${selectedSession}`;
            if (selectedDepartment) {
                url += `&department_id=${selectedDepartment}`;
            }
            const res = await api.get(url);
            if (res.data.success) {
                setTimetable(res.data.data);
                setCurrentPage(1);
                if (res.data.day_name) setDayName(res.data.day_name);
                setHolidayInfo(res.data.is_holiday ? res.data.holiday : null);
            }
        } catch (error) {
            toast.error('Failed to load daily timetable');
        } finally {
            setLoading(false);
        }
    };

    const handleEngageClick = async (slot) => {
        setEngageData(slot);
        setShowEngageModal(true);
        setSubstitutes([]);
        setSelectedSub('');
        setLoadingSubs(true);
        try {
            const res = await api.get(`/replacements/suggestions`, {
                params: {
                    session_id: selectedSession,
                    day_id: slot.day_id,
                    time_slot_id: slot.time_slot_id,
                    absent_teacher_id: slot.teacher_id || 0,
                    department_id: slot.class_department_id || selectedDepartment || '',
                    timetable_id: slot.id,
                    date
                }
            });
            const validSubs = (res.data.data || []).filter(t =>
                !/class\s*teacher/i.test(t.full_name || '') &&
                !/class\s*teacher/i.test(t.short_name || '') &&
                !/class\s*teacher/i.test(t.designation || '')
            );
            setSubstitutes(validSubs);
        } catch (error) {
            toast.error('Failed to load substitutes');
        } finally {
            setLoadingSubs(false);
        }
    };

    const handleAssignSubstitute = async () => {
        if (!selectedSub) return toast.warning('Please select a substitute teacher');

        try {
            setAssigning(true);
            await api.post('/replacements', {
                leave_id: engageData.leave_id || null, // Will be null for Self Learning / Library or auto-created for absent faculty
                absent_teacher_id: engageData.teacher_id || null,
                is_special_slot: isLibraryEntry(engageData) || isSelfLearningEntry(engageData),
                date: date,
                substitute_teacher_id: selectedSub,
                timetable_id: engageData.id,
                day_id: engageData.day_id,
                time_slot_id: engageData.time_slot_id
            });
            toast.success('Replacement assigned successfully');
            setShowEngageModal(false);
            fetchDailyTimetable();
        } catch (error) {
            toast.error(error.response?.data?.message || 'Failed to assign replacement');
        } finally {
            setAssigning(false);
        }
    };

    const handleClearEngage = async (slot) => {
        if (!slot.replacement_id) return toast.error('No replacement found to clear');

        const result = await Swal.fire({
            title: 'Clear Engage?',
            text: "Are you sure you want to remove the assigned substitute?",
            icon: 'warning',
            showCancelButton: true,
            confirmButtonColor: '#d33',
            cancelButtonColor: '#3085d6',
            confirmButtonText: 'Yes, clear it!'
        });

        if (result.isConfirmed) {
            try {
                setLoading(true);
                const res = await api.delete(`/replacements/${slot.replacement_id}`);
                if (res.data.success) {
                    toast.success('Substitute cleared successfully');
                    fetchDailyTimetable();
                }
            } catch (error) {
                toast.error(error.response?.data?.message || 'Failed to clear substitute');
            } finally {
                setLoading(false);
            }
        }
    };

    const handleClearAllEngagements = async () => {
        const engagedSlots = timetable.filter(t => t.replacement_id);
        
        if (engagedSlots.length === 0) {
            return toast.info('No substitute engagements found to clear.');
        }

        let htmlContent = `
            <div style="text-align: left; max-height: 200px; overflow-y: auto; font-size: 13px; margin-top: 10px; border: 1px solid #ddd; padding: 10px; border-radius: 5px;">
                <p style="margin-bottom: 5px; font-weight: bold;">The following engagements will be cleared:</p>
                <ul style="padding-left: 20px; margin-bottom: 0;">
                    ${engagedSlots.map(t => {
                        const className = `${t.program_name} ${t.semester} ${t.section_name}`;
                        const subName = t.replacement_teacher_name || t.replacement_teacher_short_name || 'Substitute';
                        const origName = t.teacher_name || 'Original Teacher';
                        return `<li><b>${className}</b>: ${origName} ➔ <b style="color: #d33;">${subName}</b></li>`;
                    }).join('')}
                </ul>
            </div>
            <p style="margin-top: 15px; font-size: 14px; margin-bottom: 0;">Are you sure you want to clear ALL these assignments? This action cannot be undone.</p>
        `;

        const result = await Swal.fire({
            title: 'Clear All Engagements?',
            html: htmlContent,
            icon: 'warning',
            showCancelButton: true,
            confirmButtonColor: '#d33',
            cancelButtonColor: '#3085d6',
            confirmButtonText: 'Yes, clear all!'
        });

        if (result.isConfirmed) {
            try {
                setLoading(true);
                let url = `/replacements/daily/all?date=${date}`;
                if (selectedDepartment) {
                    url += `&department_id=${selectedDepartment}`;
                }
                const res = await api.delete(url);
                if (res.data.success) {
                    toast.success(res.data.message || 'All engagements cleared successfully');
                    fetchDailyTimetable();
                }
            } catch (error) {
                toast.error(error.response?.data?.message || 'Failed to clear all engagements');
            } finally {
                setLoading(false);
            }
        }
    };

    const exportToExcel = (formatType = 'register') => {
        if (timetable.length === 0) return toast.warning('No data to export');
        if (!schema?.slots) return toast.warning('Timetable schema not loaded');

        const selectedDeptObj = selectedDepartment
            ? departments.find(d => d.id == selectedDepartment)
            : null;
        const deptName = selectedDeptObj?.name || 'All Departments';
        const deptShortCode = selectedDeptObj?.short_code || (selectedDepartment ? '' : 'All_Depts');
        const sessionObj = sessions.find(s => String(s.id) === String(selectedSession));
        const sessionName = sessionObj?.name || '';

        let sectionsToExport = departmentSections;
        if (!sectionsToExport || sectionsToExport.length === 0) {
            const secMap = new Map();
            timetable.forEach(t => {
                if (!secMap.has(t.section_id)) {
                    secMap.set(t.section_id, {
                        id: t.section_id,
                        class_id: t.class_id || t.section_id,
                        program_name: t.program_name,
                        semester: t.semester,
                        section_name: t.section_name,
                        merge_group_id: t.merge_group_id || null,
                        room_number: t.room_number,
                        room_building_id: t.room_building_id,
                        room_building_name: t.room_building_name,
                        class_building_id: t.class_building_id,
                        student_strength: t.student_strength || '-',
                        capacity: t.capacity || '-'
                    });
                }
            });
            sectionsToExport = Array.from(secMap.values());
        }

        const result = formatType === 'register'
            ? exportDailyTimetableRegisterExcel({
                schema,
                sectionsToExport,
                timetable,
                deptName,
                deptShortCode,
                sessionName,
                date,
                dayName
            })
            : exportDailyTimetableExcel({
                schema,
                sectionsToExport,
                timetable,
                deptName,
                deptShortCode,
                date,
                dayName,
                generatedDateStr
            });
        if (!result) return toast.warning('No data to export');
        toast.success(`Downloaded ${result}`);
    };

    const formatCompactClass = (row) => {
        const prog = (row.program_name || '')
            .replace(/\(/g, '')
            .replace(/\)/g, '')
            .replace(/\//g, '')
            .trim();
        const sec = String(row.section_name || '').trim();
        let suffix = '';
        if (sec === 'B' || sec.toLowerCase() === 'section b') suffix = ' B1';
        else if (sec === 'C' || sec.toLowerCase() === 'section c') suffix = ' B2';
        else if (sec === 'D' || sec.toLowerCase() === 'section d') suffix = ' B3';
        else if (sec && sec !== 'A' && sec.toLowerCase() !== 'section a') suffix = ' ' + sec;
        return `${row.semester} ${prog}${suffix}`;
    };

    const columns = [
        {
            header: 'Time',
            accessor: (row) => <div className="fw-medium">{row.start_time.substring(0, 5)} - {row.end_time.substring(0, 5)}</div>
        },
        {
            header: 'Class & Section',
            accessor: (row) => {
                const compactClass = formatCompactClass(row);
                return (
                    <div>
                        <div className="fw-bold text-dark text-nowrap">{compactClass}</div>
                        {(row.department_code || row.department_name) && (
                            <span className="badge bg-primary bg-opacity-10 text-primary border border-primary border-opacity-25 mt-1 small" style={{ fontSize: '0.72rem' }}>
                                {row.department_code || row.department_name}
                            </span>
                        )}
                    </div>
                );
            }
        },
        {
            header: 'Subject',
            accessor: (row) => (
                <div>
                    <div className="fw-medium text-dark">{row.subject_name}</div>
                    <div className="small text-muted">{row.subject_code} <span className="badge bg-light text-dark border ms-1">{row.subject_type}</span></div>
                </div>
            )
        },
        {
            header: 'Teacher',
            accessor: (row) => row.teacher_name ? (
                <div className="fw-bold text-dark">
                    {row.teacher_name} <span className="small text-dark fw-bold">({row.teacher_short_name})</span>
                </div>
            ) : <span className="text-muted fst-italic">Not Assigned</span>
        },
        {
            header: 'Room',
            accessor: (row) => row.room_number ? (
                <div className="d-flex flex-column align-items-start">
                    <span className="badge bg-light text-dark border fw-bold mb-1">{row.room_number}</span>
                    {row.room_building_name && (row.room_building_id !== row.class_building_id) && (
                        <span className="badge bg-warning text-dark border border-warning shadow-sm mt-1" style={{ fontSize: '0.7rem' }}>
                            <i className="bi bi-building me-1"></i>{row.room_building_name}
                        </span>
                    )}
                </div>
            ) : <span className="text-muted fst-italic">-</span>
        },
        {
            header: 'Status & Engagement',
            accessor: (row) => {
                if (row.replacement_teacher_name) {
                    return (
                        <div className="d-flex align-items-center gap-2">
                            <span className="badge bg-success-light text-success border border-success">Engaged</span>
                            <span className="small fw-medium text-success"><i className="bi bi-person-check me-1"></i>{row.replacement_teacher_name}</span>
                        </div>
                    );
                } else if (row.is_on_leave) {
                    return (
                        <div className="d-flex align-items-center gap-2">
                            <span className="badge bg-danger-light text-danger border border-danger">On Leave</span>
                            <button className="btn btn-sm btn-danger px-3 py-1" onClick={() => handleEngageClick(row)}>Engage Substitute</button>
                        </div>
                    );
                }
                return (
                    <div className="d-flex align-items-center gap-2">
                        <span className="badge bg-light text-secondary border">Scheduled</span>
                        <button className="btn btn-sm btn-outline-primary px-3 py-1" onClick={() => handleEngageClick(row)}>Engage</button>
                    </div>
                );
            }
        }
    ];

    const rowClassName = (row) => {
        if (row.is_on_leave) {
            return row.replacement_teacher_name ? 'table-success' : 'table-danger';
        }
        return '';
    };

    const getFormattedClassRows = () => {
        const classIdToSectionsMap = {};
        departmentSections.forEach(s => {
            if (!classIdToSectionsMap[s.class_id]) classIdToSectionsMap[s.class_id] = [];
            classIdToSectionsMap[s.class_id].push(s.id);
        });
        const getSectionName = (sec) => {
            const siblings = classIdToSectionsMap[sec.class_id] || [];
            if (siblings.length <= 1) return `${sec.semester} ${sec.program_name}`;
            const sorted = [...siblings].sort((a, b) => a - b);
            const idx = sorted.indexOf(sec.id);
            return `${sec.semester} ${sec.program_name} B${idx + 1}`;
        };
        const getShortMergedName = (sectionsArray) => {
            const names = sectionsArray.map(s => getSectionName(s));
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
        const rows = [];
        departmentSections.forEach(sec => {
            if (sec.merge_group_id) {
                if (!processedGroupIds.has(sec.merge_group_id)) {
                    processedGroupIds.add(sec.merge_group_id);
                    const groupSections = departmentSections.filter(s => s.merge_group_id === sec.merge_group_id);
                    const label = getShortMergedName(groupSections);
                    rows.push({
                        id: `merged-${sec.merge_group_id}`,
                        sectionIds: groupSections.map(s => s.id),
                        label: label,
                        isMerged: true,
                        deptName: groupSections[0].department_name || groupSections[0].department_code || 'Unknown Department'
                    });
                }
            } else {
                rows.push({
                    id: `single-${sec.id}`,
                    sectionIds: [sec.id],
                    label: getSectionName(sec),
                    isMerged: false,
                    deptName: sec.department_name || sec.department_code || 'Unknown Department'
                });
            }
        });
        
        const groupedRows = {};
        rows.forEach(row => {
            if (!groupedRows[row.deptName]) groupedRows[row.deptName] = [];
            groupedRows[row.deptName].push(row);
        });
        
        return groupedRows;
    };

    const dailyScheduledTeacherIds = useMemo(() => {
        const ids = new Set();
        (timetable || []).forEach(slot => {
            const isDummy = /^(class\s*teacher|online)$/i.test(String(slot.teacher_name || '').trim()) || /^(class\s*teacher|online)$/i.test(String(slot.teacher_short_name || '').trim());
            if (slot.teacher_id && !isDummy) ids.add(Number(slot.teacher_id));
            if (slot.replacement_teacher_id) ids.add(Number(slot.replacement_teacher_id));
        });
        return Array.from(ids);
    }, [timetable]);

    const filteredTeachersForModal = useMemo(() => {
        const schedSet = new Set(dailyScheduledTeacherIds);
        const deptNum = selectedDepartment ? Number(selectedDepartment) : null;
        return [...allTeachers]
            .filter(t => schedSet.has(Number(t.id)))
            .sort((a, b) => {
                const aPrim = deptNum ? Number(a.department_id) === deptNum : true;
                const bPrim = deptNum ? Number(b.department_id) === deptNum : true;
                if (aPrim !== bPrim) return aPrim ? -1 : 1;
                return String(a.full_name || '').localeCompare(String(b.full_name || ''));
            });
    }, [allTeachers, dailyScheduledTeacherIds, selectedDepartment]);

    return (
        <div className="page-content">
            <PageHeader
                title="Daily Engagements & Timetable"
                subtitle={`Manage daily classes, check faculty leaves, and engage replacements for ${dayName || date}`}
                icon="bi-calendar-day"
                rightContent={
                    <div className="d-flex gap-2 align-items-center">
                        <select className="form-select border-secondary flex-grow-1 flex-sm-grow-0" style={{ width: 'auto' }} value={orientation} onChange={(e) => setOrientation(e.target.value)}>
                            <option value="landscape">Landscape</option>
                            <option value="portrait">Portrait</option>
                        </select>
                        <button className="btn btn-outline-primary flex-grow-1 flex-sm-grow-0" onClick={handlePrint} disabled={timetable.length === 0} title={timetable.length === 0 ? "No Timetable Data" : "Print Timetable"}>
                            <i className="bi bi-printer"></i> <span className="d-none d-md-inline">Print</span>
                        </button>
                        <button className="btn btn-danger flex-grow-1 flex-sm-grow-0" onClick={handleDownloadPDF} disabled={timetable.length === 0} title={timetable.length === 0 ? "No Timetable Data" : "Download PDF"}>
                            <i className="bi bi-file-earmark-pdf"></i> <span className="d-none d-md-inline">PDF</span>
                        </button>
                        <div className="position-relative flex-grow-1 flex-sm-grow-0" ref={excelMenuRef}>
                            <button
                                type="button"
                                className="btn btn-success w-100 d-flex align-items-center justify-content-center gap-1"
                                onClick={() => setShowExcelMenu(prev => !prev)}
                                disabled={timetable.length === 0}
                                title={timetable.length === 0 ? "No Timetable Data" : "Download Excel Format"}
                            >
                                <i className="bi bi-file-earmark-excel"></i>
                                <span className="d-none d-md-inline">Excel</span>
                                <i className="bi bi-chevron-down ms-1" style={{ fontSize: '0.75rem' }}></i>
                            </button>
                            {showExcelMenu && (
                                <div
                                    className="dropdown-menu show shadow-lg border-0 p-2"
                                    style={{ position: 'absolute', right: 0, top: '105%', minWidth: '290px', zIndex: 1050 }}
                                >
                                    <button
                                        type="button"
                                        className="dropdown-item rounded py-2 d-flex align-items-start gap-2"
                                        onClick={() => {
                                            setShowExcelMenu(false);
                                            exportToExcel('register');
                                        }}
                                    >
                                        <i className="bi bi-file-earmark-spreadsheet-fill text-success mt-1"></i>
                                        <div>
                                            <div className="fw-semibold text-dark">AKS Daily Register Format</div>
                                            <div className="small text-muted">Engaged 2-row print layout (Day_Dept_Date.xlsx)</div>
                                        </div>
                                    </button>
                                    <div className="dropdown-divider my-1"></div>
                                    <button
                                        type="button"
                                        className="dropdown-item rounded py-2 d-flex align-items-start gap-2"
                                        onClick={() => {
                                            setShowExcelMenu(false);
                                            exportToExcel('color');
                                        }}
                                    >
                                        <i className="bi bi-grid-3x3-gap-fill text-primary mt-1"></i>
                                        <div>
                                            <div className="fw-semibold text-dark">Color Matrix Format</div>
                                            <div className="small text-muted">Color-coded grid with Room &amp; Strength</div>
                                        </div>
                                    </button>
                                </div>
                            )}
                        </div>
                    </div>
                }
            />

            <div className="card mb-4">
                <div className="card-body">
                    <div className="row g-3 align-items-end">
                        <div className="col-12 col-md-auto" style={{ minWidth: '210px' }}>
                            <label className="form-label">Select Date</label>
                            <input
                                type="date"
                                className="form-control"
                                value={date}
                                onChange={(e) => setDate(e.target.value)}
                            />
                        </div>
                        <div className="col-12 col-md-auto">
                            <label className="form-label d-block">Quick Switch</label>
                            <QuickDateButtons
                                date={date}
                                onChangeDate={setDate}
                                holidays={holidaysList}
                                schemaDays={schema?.days}
                            />
                        </div>
                        {!isDeptAdmin && (
                            <div className="col-12 col-md-3">
                                <label className="form-label">Department</label>
                                <select
                                    className="form-select"
                                    value={selectedDepartment}
                                    onChange={(e) => setSelectedDepartment(e.target.value)}
                                >
                                    <option value="">All Departments</option>
                                    {departments.map(d => (
                                        <option key={d.id} value={d.id}>{d.name}</option>
                                    ))}
                                </select>
                            </div>
                        )}
                        <div className="col-12 col-md d-flex align-items-end">
                            {dayName && (
                                <div className="ms-md-auto bg-light border px-4 py-2 rounded-3 text-center">
                                    <span className="d-block small text-muted text-uppercase fw-bold">Day of Week</span>
                                    <span className="fs-5 fw-bold text-primary">{dayName}</span>
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            </div>

            {/* Holiday Alert Banner */}
            {holidayInfo && (
                <div className="alert border-0 shadow-sm rounded-4 p-3 mb-4 d-flex align-items-center gap-3" style={{ background: 'linear-gradient(135deg, rgba(245, 158, 11, 0.12), rgba(217, 119, 6, 0.08))', borderLeft: '6px solid #f59e0b' }}>
                    <div className="d-flex align-items-center justify-content-center rounded-circle bg-warning text-white" style={{ width: '46px', height: '46px', fontSize: '24px', flexShrink: 0 }}>
                        🏖️
                    </div>
                    <div className="flex-grow-1">
                        <div className="d-flex flex-wrap align-items-center gap-2">
                            <span className="badge bg-warning text-dark fw-bold px-2 py-1">OFFICIAL HOLIDAY</span>
                            <span className="fw-bold text-dark fs-6">{holidayInfo.name}</span>
                            {holidayInfo.department_name && (
                                <span className="badge bg-light text-secondary border">Dept: {holidayInfo.department_name}</span>
                            )}
                        </div>
                        <div className="small text-muted mt-1">
                            {holidayInfo.description ? holidayInfo.description : 'University Holiday declared.'}
                            <span className="ms-2 text-danger fw-semibold">Classes and academic activities are suspended for this day.</span>
                        </div>
                    </div>
                </div>
            )}

            {/* Daily Regeneration & Constraints Toolbar */}
            <div className="card mb-4 border-0 shadow-sm bg-light">
                <div className="card-body py-3 d-flex flex-wrap align-items-center justify-content-between gap-3">
                    <div className="d-flex flex-wrap align-items-center gap-2">
                        <button
                            className="btn btn-sm btn-primary d-flex align-items-center gap-2 fw-semibold"
                            onClick={handleRegenerateToday}
                            disabled={loading || !selectedSession || !selectedDepartment}
                            title={!selectedDepartment ? "Please select a specific Department above to enable this action" : "Regenerate today's timetable"}
                        >
                            <i className="bi bi-arrow-repeat"></i> Today only Regenerate time table
                        </button>
                        <button
                            className="btn btn-sm btn-danger d-flex align-items-center gap-2 fw-semibold"
                            onClick={handleClearAllEngagements}
                            disabled={loading || !selectedSession}
                            title="Clear all assigned substitute engagements for this date"
                        >
                            <i className="bi bi-eraser-fill"></i> Clear All Engagements
                        </button>
                        <button
                            className="btn btn-sm btn-outline-danger d-flex align-items-center gap-2"
                            onClick={() => setShowUnavailableModal(true)}
                            disabled={!selectedDepartment}
                            title={!selectedDepartment ? "Please select a specific Department above to enable this action" : "Configure unavailable classes and teachers"}
                        >
                            <i className="bi bi-person-x"></i> Unavailable Classes & Teachers
                            {(unavailableClasses.length + unavailableTeachers.length) > 0 && (
                                <span className="badge bg-danger ms-1">{unavailableClasses.length + unavailableTeachers.length}</span>
                            )}
                        </button>
                        <button
                            className="btn btn-sm btn-outline-dark d-flex align-items-center gap-2"
                            onClick={() => setShowConstraintsModal(true)}
                            disabled={!selectedDepartment}
                            title={!selectedDepartment ? "Please select a specific Department above to enable this action" : "Configure teacher priority and constraints"}
                        >
                            <i className="bi bi-sliders"></i> Teacher Priority & Constraints
                        </button>
                        <button
                            className="btn btn-sm btn-outline-secondary d-flex align-items-center gap-2"
                            onClick={handleOpenHistory}
                            disabled={!selectedDepartment}
                            title={!selectedDepartment ? "Please select a specific Department above to enable this action" : "View regeneration history"}
                        >
                            <i className="bi bi-clock-history"></i> Regeneration History
                        </button>
                    </div>
                    {!selectedDepartment ? (
                        <div className="small text-danger fw-bold d-flex align-items-center gap-1">
                            <i className="bi bi-exclamation-triangle-fill"></i>
                            <span>Please select a Department above to enable Regeneration & Constraint tools</span>
                        </div>
                    ) : (
                        <div className="small text-muted d-none d-lg-block">
                            <i className="bi bi-info-circle me-1"></i>
                            <strong>Minimal Update</strong> keeps unaffected classes untouched during today's changes.
                        </div>
                    )}
                </div>
            </div>

            <style>{`
                /* Removed sticky positioning to allow class column to scroll naturally */
            `}</style>
            <div className="card">
                {(selectedDepartment || departmentSections.length > 0) ? (
                    // Matrix Grid View
                    <div className="card-body p-0" ref={printRef}>
                        <style>{`
                            .daily-timetable-table {
                                border-collapse: collapse !important;
                                border: 1.5px solid #475569 !important;
                            }
                            .daily-timetable-table th,
                            .daily-timetable-table td {
                                border: 1px solid #64748b !important;
                            }
                            .daily-timetable-table thead th {
                                border-top: 1.5px solid #334155 !important;
                                border-bottom: 2px solid #1e293b !important;
                                border-left: 1px solid #475569 !important;
                                border-right: 1px solid #475569 !important;
                            }
                            .daily-timetable-table tbody tr > td {
                                border-bottom: 1.5px solid #475569 !important;
                            }
                            .daily-timetable-table th.daily-room-col,
                            .daily-timetable-table td.daily-room-col {
                                border-left: 2px solid #1e293b !important;
                            }
                            @media print {
                                @page { size: ${orientation}; margin: 5mm; }
                                * {
                                    -webkit-print-color-adjust: exact !important;
                                    print-color-adjust: exact !important;
                                }
                                .print-friendly-table {
                                    zoom: ${orientation === 'portrait' ? '0.62' : '0.86'};
                                    overflow: visible !important;
                                    max-height: none !important;
                                    height: auto !important;
                                    width: 100% !important;
                                }
                                .daily-timetable-table {
                                    width: 100% !important;
                                    min-width: 0 !important;
                                    border-collapse: collapse !important;
                                    border: 1.8px solid #1e293b !important;
                                }
                                .daily-timetable-table thead {
                                    display: table-header-group !important;
                                    position: static !important;
                                }
                                .daily-timetable-table th,
                                .daily-timetable-table td {
                                    border: 1px solid #475569 !important;
                                }
                                .daily-timetable-table tbody tr > td {
                                    border-bottom: 1.6px solid #334155 !important;
                                }
                                .daily-timetable-table th.daily-room-col,
                                .daily-timetable-table td.daily-room-col {
                                    border-left: 2.2px solid #0f172a !important;
                                }
                                .daily-timetable-table tr {
                                    page-break-inside: avoid !important;
                                    break-inside: avoid !important;
                                }
                            }
                        `}</style>
                        {loading ? (
                            <div className="text-center py-5">
                                <div className="spinner-border text-primary"></div>
                                <div className="mt-2 text-muted small">Loading daily grid...</div>
                            </div>
                        ) : departmentSections.length > 0 && schema?.slots ? (
                            <div className="p-0 p-md-3">
                                {(() => {
                                    const classIdToSectionsMap = {};
                                    departmentSections.forEach(s => {
                                        if (!classIdToSectionsMap[s.class_id]) classIdToSectionsMap[s.class_id] = [];
                                        classIdToSectionsMap[s.class_id].push(s.id);
                                    });
                                    const getSectionName = (sec) => {
                                        const siblings = classIdToSectionsMap[sec.class_id] || [];
                                        if (siblings.length <= 1) return `${sec.semester} ${sec.program_name}`;
                                        const sorted = [...siblings].sort((a, b) => a - b);
                                        const idx = sorted.indexOf(sec.id);
                                        return `${sec.semester} ${sec.program_name} B${idx + 1}`;
                                    };
                                    const getShortMergedName = (sectionsArray) => {
                                        const names = sectionsArray.map(s => getSectionName(s));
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
                                    const rows = [];
                                    departmentSections.forEach(sec => {
                                        if (sec.merge_group_id) {
                                            if (!processedGroupIds.has(sec.merge_group_id)) {
                                                processedGroupIds.add(sec.merge_group_id);
                                                const groupSections = departmentSections.filter(s => s.merge_group_id === sec.merge_group_id);
                                                rows.push({ type: 'merged', groupId: sec.merge_group_id, sections: groupSections });
                                            }
                                        } else {
                                            rows.push({ type: 'single', sections: [sec] });
                                        }
                                    });
                                    const groupedRows = {};
                                    rows.forEach(row => {
                                        const dName = row.sections[0].department_name || row.sections[0].department_code || 'Unknown Department';
                                        if (!groupedRows[dName]) groupedRows[dName] = [];
                                        groupedRows[dName].push(row);
                                    });

                                    return Object.entries(groupedRows).map(([deptName, deptRows], dIndex) => (
                                        <div key={deptName} style={{ pageBreakBefore: dIndex > 0 ? 'always' : 'auto' }} className={dIndex > 0 ? "mt-5" : ""}>
                                            <div className="d-none d-print-flex justify-content-center align-items-center mb-4" style={{ gap: '20px' }}>
                                                <img src={logoImg} alt="AKS Logo" style={{ width: '80px', height: '80px', objectFit: 'contain' }} />
                                                <div className="text-start">
                                                    <h3 className="fw-bold m-0 p-0" style={{ fontSize: '20pt', color: '#1E3A8A' }}>AKS University</h3>
                                                    <h5 className="fw-bold mt-1 mb-1" style={{ fontSize: '14pt' }}>Daily Engagements & Timetable - {deptName}</h5>
                                                    <div className="text-muted" style={{ fontSize: '10pt' }}>Generated on: {generatedDateStr} | Printed on: {new Date().toLocaleString('en-IN')} | Date: {date} ({dayName})</div>
                                                </div>
                                            </div>
                                            
                                            {!selectedDepartment && (
                                                <h5 className="fw-bold text-primary mb-3 d-print-none border-bottom pb-2">{deptName}</h5>
                                            )}

                                            <div className="table-responsive print-friendly-table mb-4" style={{ width: '100%', overflowX: 'auto', overflowY: 'auto', maxHeight: '720px' }}>
                                                <table className="table table-bordered text-center align-middle m-0 daily-timetable-table" style={{ minWidth: '1000px', fontSize: '0.85rem' }} data-dept={deptName}>
                                                    <thead className="table-light" style={{ position: 'sticky', top: 0, zIndex: 2 }}>
                                                        <tr>
                                                            <th className="bg-light text-start sticky-header-md fw-bold text-dark" style={{ width: '165px' }}>Class</th>
                                                            {schema.slots.map(s => (
                                                                <th key={s.id} className="bg-light fw-bold text-dark">
                                                                    <div>{s.slot_type === 'break' ? 'BREAK' : `P${s.slot_order}`}</div>
                                                                    <div className="small fw-bold text-dark text-nowrap" style={{ fontSize: '0.7rem' }}>
                                                                        {s.start_time.substring(0, 5)}-{s.end_time.substring(0, 5)}
                                                                    </div>
                                                                </th>
                                                            ))}
                                                            <th className="bg-light fw-bold text-dark daily-room-col" style={{ width: '78px' }}>Room</th>
                                                            <th className="bg-light fw-bold text-dark daily-strn-col" style={{ width: '82px' }}>Strn / Cap</th>
                                                        </tr>
                                                    </thead>
                                                    <tbody>
                                                        {deptRows.map(row => {
                                                            const skipSlotIds = new Set();
                                                            const skipEngagedSlotIds = new Set();
                                                            const isMerged = row.type === 'merged';
                                                            const primarySec = row.sections[0];
                                                            const allSectionIds = row.sections.map(s => s.id);

                                                            const rowLabel = isMerged
                                                                ? getShortMergedName(row.sections)
                                                                : getSectionName(primarySec);

                                                            const roomLabel = isMerged
                                                                ? [...new Set(row.sections.map(s => formatHomeRoomName(s)))].join(' / ')
                                                                : formatHomeRoomName(primarySec);

                                                            const strengthLabel = isMerged
                                                                ? `${row.sections.reduce((sum, s) => sum + (s.student_strength || 0), 0)} / ${Array.from(new Map(row.sections.filter(s => s.room_number).map(s => [s.room_number, s.capacity || 0])).values()).reduce((a, b) => a + b, 0) || '-'}`
                                                                : `${primarySec.student_strength || '-'} / ${primarySec.capacity || '-'}`;

                                                            return (
                                                                <React.Fragment key={isMerged ? `mg${row.groupId}` : primarySec.id}>
                                                                    <tr>
                                                                        <td className="fw-bold bg-light align-middle text-start text-nowrap sticky-col-md" style={{ fontSize: isMerged ? '0.8rem' : '0.85rem' }}>
                                                                            {rowLabel}
                                                                        </td>
                                                                        {schema.slots.map((slot, index) => {
                                                                            if (skipSlotIds.has(slot.id)) return null;

                                                                            if (slot.slot_type === 'break') {
                                                                                return <td key={slot.id} className="bg-light" style={{ width: '100px' }}></td>;
                                                                            }

                                                                            if (!isMerged) {
                                                                                const cls = primarySec;
                                                                                const slotEntries = timetable.filter(t => t.section_id === cls.id && t.slot_order === slot.slot_order);
                                                                                if (slotEntries.length === 0) return <td key={slot.id} style={{ width: '120px' }}></td>;

                                                                                let colSpan = 1;
                                                                                const labItem = slotEntries.find(e => e.lab_group_id);
                                                                                if (labItem) {
                                                                                    const nextSlot = schema.slots[index + 1];
                                                                                    if (nextSlot && nextSlot.slot_type !== 'break') {
                                                                                        const hasNextSlot = timetable.some(t => t.lab_group_id === labItem.lab_group_id && t.section_id === cls.id && t.time_slot_id === nextSlot.id);
                                                                                        if (hasNextSlot) {
                                                                                            colSpan = 2; skipSlotIds.add(nextSlot.id); skipEngagedSlotIds.add(nextSlot.id);
                                                                                        }
                                                                                    }
                                                                                }

                                                                                const primaryEntry = slotEntries[0];
                                                                                const isMulti = slotEntries.length > 1;
                                                                                const firstIsEngaged = !isMulti && !!primaryEntry.replacement_teacher_name;
                                                                                const firstIsLab = !isMulti && !!primaryEntry.lab_group_id;
                                                                                const firstIsLib = isLibraryEntry(primaryEntry);
                                                                                const firstIsRem = isRemedialEntry(primaryEntry);
                                                                                const firstIsSL = isSelfLearningEntry(primaryEntry);
                                                                                const firstIsEngage = isEngageEntry(primaryEntry);
                                                                                let cellClass = isMulti ? '' : (primaryEntry.is_on_leave ? 'table-danger' : (firstIsLib || firstIsRem || firstIsSL || firstIsEngage ? '' : (firstIsLab ? 'table-success bg-opacity-50' : 'table-primary bg-opacity-10')));
                                                                                const cellStyle = isMulti ? { backgroundColor: '#f8fafc' } : (firstIsEngaged ? {} : (firstIsLib || firstIsSL ? { backgroundColor: '#e8f4f8' } : firstIsRem ? { backgroundColor: '#fff3e0' } : firstIsEngage ? { backgroundColor: '#f3e8ff' } : {}));
                                                                                if (firstIsEngaged) cellClass = 'bg-warning';

                                                                                return (
                                                                                    <td key={slot.id} colSpan={colSpan} className={`p-0 align-middle ${cellClass}`} style={{ width: `${120 * colSpan}px`, height: '100%', ...cellStyle }}>
                                                                                        {slotEntries.map((entry, eIdx) => {
                                                                                            const isLab = entry.lab_group_id;
                                                                                            const baseName = entry.subject_name || entry.subject_code;
                                                                                            const shortName = getShortSubjectName(baseName);
                                                                                            const isLib = isLibraryEntry(entry);
                                                                                            const isRem = isRemedialEntry(entry);
                                                                                            const isSL = isSelfLearningEntry(entry);
                                                                                            const isEngageSubj = isEngageEntry(entry);
                                                                                            const displayName = isLib ? 'Library'
                                                                                                : isRem ? 'REMEDIAL'
                                                                                                : isSL ? 'Self Learning'
                                                                                                : isEngageSubj ? 'Engage Class'
                                                                                                : (isLab ? (String(shortName || '').toLowerCase().includes('lab') ? shortName : `${shortName} Lab`) : (entry.subject_code || entry.subject_name || ''));
                                                                                            const isEngaged = !!entry.replacement_teacher_name;
                                                                                            const origTeacher = isRem ? 'Class Teacher' : (isSL || isLib) ? '' : (isLab ? (entry.teacher_name || entry.teacher_short_name || 'N/A') : (entry.teacher_short_name || 'N/A'));
                                                                                            const subTeacher = entry.replacement_teacher_name || entry.replacement_teacher_short_name || 'N/A';

                                                                                            const isOnlineVirtual = String(entry.teacher_name || '').trim().toLowerCase() === 'online' || String(entry.teacher_short_name || '').trim().toUpperCase() === 'ONLINE';
                                                                                            const tags = [];
                                                                                            if (!isLib && !isRem && !isSL && !isEngageSubj && (Number(entry.is_online) === 1 || isOnlineVirtual)) tags.push('ONLINE');
                                                                                            if (!isLib && !isRem && !isSL && !isEngageSubj && isNptelSubject(entry)) tags.push('MOOC');
                                                                                            const tagStr = tags.length > 0 ? ` {${tags.join(', ')}}` : '';

                                                                                            const entryRoomStr = formatRoomName(entry);
                                                                                            const clsHomeRoomStr = formatRoomName(cls);
                                                                                            const splitLabel = (entry.elective_student_count && Number(entry.elective_student_count) !== Number(cls.student_strength)) ? `${entry.elective_student_count} stu` : null;
                                                                                            const itemBg = isMulti ? (isEngaged ? '#fef08a' : entry.is_on_leave ? '#fee2e2' : '#eff6ff') : undefined;

                                                                                            return (
                                                                                                <div
                                                                                                    key={entry.id || eIdx}
                                                                                                    className={`d-flex flex-column justify-content-center align-items-center p-1 w-100 text-center ${isMulti && eIdx < slotEntries.length - 1 ? 'border-bottom' : ''} ${!isMulti ? 'h-100' : ''}`}
                                                                                                    style={{ minHeight: isMulti ? '44px' : '60px', ...(itemBg ? { backgroundColor: itemBg } : {}) }}
                                                                                                >
                                                                                                    <div className="fw-bold text-dark d-flex flex-wrap justify-content-center align-items-center gap-1" style={{ fontSize: isMulti ? '12px' : '13px', maxWidth: '100%', lineHeight: '1.2' }} title={entry.subject_name}>
                                                                                                        <span>{displayName}</span>
                                                                                                        {splitLabel && isMulti && <span className="badge bg-info bg-opacity-25 text-dark border" style={{ fontSize: '9.5px' }}>{splitLabel}</span>}
                                                                                                        {!isLib && entryRoomStr && (isMulti || isLab || entryRoomStr !== clsHomeRoomStr || entryRoomStr.includes(' - ')) && (
                                                                                                            <span style={{ fontSize: '11px' }}>{renderRoomBadge(entryRoomStr)}</span>
                                                                                                        )}
                                                                                                        {tags.length > 0 && <span className="text-muted fw-normal" style={{ fontSize: '11px' }}>{tagStr}</span>}
                                                                                                    </div>
                                                                                                    {isEngaged ? (
                                                                                                        <>
                                                                                                            <div className="text-dark fw-bold text-truncate d-block" style={{ fontSize: isMulti ? '12px' : '13px' }}>
                                                                                                                {subTeacher}
                                                                                                            </div>
                                                                                                            <button 
                                                                                                                className="btn btn-sm btn-outline-danger px-1 py-0 mt-1 d-block w-100 shadow-sm d-print-none" 
                                                                                                                style={{ fontSize: '11px' }}
                                                                                                                onClick={() => handleClearEngage(entry)}
                                                                                                            >
                                                                                                                Clear
                                                                                                            </button>
                                                                                                        </>
                                                                                                    ) : (
                                                                                                        <>
                                                                                                            {origTeacher && (
                                                                                                                <div className="text-dark fw-bold text-truncate d-block" style={{ fontSize: isMulti ? '12px' : '13px' }} title={entry.teacher_name}>{origTeacher}</div>
                                                                                                            )}
                                                                                                            <button
                                                                                                                className={`btn btn-sm px-2 py-0 mt-1 d-block w-100 shadow-sm d-print-none ${entry.is_on_leave ? 'btn-danger' : 'btn-outline-primary'}`}
                                                                                                                style={{ fontSize: (isLib || isSL || isMulti) ? '11px' : '13px' }}
                                                                                                                onClick={() => handleEngageClick(entry)}
                                                                                                            >
                                                                                                                Engage
                                                                                                            </button>
                                                                                                        </>
                                                                                                    )}
                                                                                                </div>
                                                                                            );
                                                                                        })}
                                                                                    </td>
                                                                                );
                                                                            } else {
                                                                                // MERGED LOGIC
                                                                                const entries = row.sections.flatMap(s => timetable.filter(t => t.section_id === s.id && t.slot_order === slot.slot_order));
                                                                                if (entries.length === 0) return <td key={slot.id} style={{ width: '120px' }}></td>;

                                                                                let colSpan = 1;
                                                                                const subjectMap = new Map();
                                                                                entries.forEach(e => {
                                                                                    const key = `${e.subject_code || e.subject_name}-${e.teacher_id}-${e.is_online}-${e.replacement_teacher_id || 'none'}`;
                                                                                    if (!subjectMap.has(key)) subjectMap.set(key, []);
                                                                                    subjectMap.get(key).push(e);
                                                                                    
                                                                                    if (e.lab_group_id && colSpan === 1) {
                                                                                        const nextSlot = schema.slots[index + 1];
                                                                                        if (nextSlot && nextSlot.slot_type !== 'break') {
                                                                                            const hasNextSlot = timetable.some(t => t.lab_group_id === e.lab_group_id && t.time_slot_id === nextSlot.id);
                                                                                            if (hasNextSlot) {
                                                                                                colSpan = 2; skipSlotIds.add(nextSlot.id); skipEngagedSlotIds.add(nextSlot.id);
                                                                                            }
                                                                                        }
                                                                                    }
                                                                                });

                                                                                const cards = Array.from(subjectMap.values()).map((grp, i) => {
                                                                                    const e0 = grp[0];
                                                                                    const isLib = isLibraryEntry(e0);
                                                                                    const isRem = isRemedialEntry(e0);
                                                                                    const isSL0 = isSelfLearningEntry(e0);
                                                                                    const isEngage0 = isEngageEntry(e0);
                                                                                    const isLab = !isLib && !isRem && !isSL0 && !isEngage0 && (e0.subject_type === 'lab' || (e0.subject_type === 'both' && e0.lab_group_id));
                                                                                    const baseName = e0.subject_name || e0.subject_code;
                                                                                    const shortName = getShortSubjectName(baseName);
                                                                                    const displayName = isLib ? 'Library' : isRem ? 'REMEDIAL' : isSL0 ? 'Self Learning' : isEngage0 ? 'Engage Class' : (isLab ? (String(shortName || '').toLowerCase().includes('lab') ? shortName : `${shortName} Lab`) : (e0.subject_code || e0.subject_name || ''));
                                                                                    const isEngaged = !!e0.replacement_teacher_name;
                                                                                    const origTeacher = isRem ? 'Class Teacher' : (isSL0 || isLib) ? '' : (isLab ? (e0.teacher_name || e0.teacher_short_name || 'N/A') : (e0.teacher_short_name || 'N/A'));
                                                                                    const subTeacher = e0.replacement_teacher_name || e0.replacement_teacher_short_name || 'N/A';
                                                                                    
                                                                                    const isOnlineVirtual0 = String(e0.teacher_name || '').trim().toLowerCase() === 'online' || String(e0.teacher_short_name || '').trim().toUpperCase() === 'ONLINE';
                                                                                    const tags = [];
                                                                                    if (Number(e0.is_online) === 1 || isOnlineVirtual0) tags.push('ONL');
                                                                                    if (isNptelSubject(e0)) tags.push('MOOC');
                                                                                    if (grp.length < row.sections.length && !isLab) {
                                                                                        const bNames = grp.map(g => {
                                                                                            const sec = row.sections.find(s => s.id === g.section_id);
                                                                                            const secName = getSectionName(sec);
                                                                                            const match = secName.match(/B(\d+)/);
                                                                                            if (match) return `B${match[1]}`;
                                                                                            const parenMatch = secName.match(/\(([^)]+)\)/g);
                                                                                            if (parenMatch && parenMatch.length > 0) {
                                                                                                const last = parenMatch[parenMatch.length - 1];
                                                                                                return last.replace(/[()]/g, '');
                                                                                            }
                                                                                            return secName.split(' ').pop();
                                                                                        });
                                                                                        tags.push([...new Set(bNames)].join(','));
                                                                                    }
                                                                                    const tagStr = tags.length > 0 ? ` {${tags.join(', ')}}` : '';
                                                                                    const rooms = [...new Set(grp.map(g => formatRoomName(g)).filter(Boolean))];
                                                                                    const homeRooms = row.sections.map(s => formatRoomName(s)).filter(Boolean);
                                                                                    const isHomeRoom = rooms.length > 0 && rooms.every(r => homeRooms.includes(r));
                                                                                    const shouldShowRoom = !isLib && rooms.length > 0 && (isLab || grp.length < row.sections.length || !isHomeRoom || rooms.some(r => r.includes(' - ')));

                                                                                    return (
                                                                                        <div key={i} className={`d-flex flex-column justify-content-center align-items-center p-1 w-100 ${i > 0 ? 'border-top border-dark border-opacity-25' : ''}`} style={{ minHeight: '60px' }}>
                                                                                            <div className="fw-bold text-dark d-flex flex-wrap justify-content-center align-items-center gap-1" style={{ fontSize: '13px', maxWidth: '100%', lineHeight: '1.2' }} title={e0.subject_name}>
                                                                                                <span>{displayName}</span>
                                                                                                {shouldShowRoom && (
                                                                                                    <span style={{ fontSize: '11px' }}>
                                                                                                        {rooms.map((r, ri) => <React.Fragment key={ri}>{ri > 0 ? ' ' : ''}{renderRoomBadge(r)}</React.Fragment>)}
                                                                                                    </span>
                                                                                                )}
                                                                                                {tags.length > 0 && <span className="text-muted fw-normal" style={{ fontSize: '11px' }}>{tagStr}</span>}
                                                                                            </div>
                                                                                            {isEngaged ? (
                                                                                                <>
                                                                                                    <div className="text-dark fw-bold text-truncate d-block" style={{ fontSize: '13px' }}>
                                                                                                        {subTeacher}
                                                                                                    </div>
                                                                                                    <button 
                                                                                                        className="btn btn-sm btn-outline-danger px-1 py-0 mt-1 d-block w-100 shadow-sm d-print-none" 
                                                                                                        style={{ fontSize: '11px' }}
                                                                                                        onClick={() => handleClearEngage(e0)}
                                                                                                    >
                                                                                                        Clear
                                                                                                    </button>
                                                                                                </>
                                                                                            ) : (
                                                                                                <>
                                                                                                    {origTeacher && (
                                                                                                        <div className="text-dark fw-bold text-truncate d-block" style={{ fontSize: '13px' }} title={e0.teacher_name}>{origTeacher}</div>
                                                                                                    )}
                                                                                                    <button
                                                                                                        className={`btn btn-sm px-2 py-0 mt-1 d-block w-100 shadow-sm d-print-none ${e0.is_on_leave ? 'btn-danger' : 'btn-outline-primary'}`}
                                                                                                        style={{ fontSize: (isLib || isSL0) ? '11px' : '13px' }}
                                                                                                        onClick={() => handleEngageClick(e0)}
                                                                                                    >
                                                                                                        Engage
                                                                                                    </button>
                                                                                                </>
                                                                                            )}
                                                                                        </div>
                                                                                    );
                                                                                });

                                                                                const firstCardEntry = Array.from(subjectMap.values())[0]?.[0];
                                                                                const isLibFirst = isLibraryEntry(firstCardEntry);
                                                                                const isRemFirst = isRemedialEntry(firstCardEntry);
                                                                                const isSLFirst = isSelfLearningEntry(firstCardEntry);
                                                                                const isEngageFirst = isEngageEntry(firstCardEntry);
                                                                                const isLabFirst = firstCardEntry && !isLibFirst && !isRemFirst && !isSLFirst && !isEngageFirst && (firstCardEntry.subject_type === 'lab' || (firstCardEntry.subject_type === 'both' && firstCardEntry.lab_group_id));
                                                                                const hasOnLeaveFirst = firstCardEntry && firstCardEntry.is_on_leave;
                                                                                const isEngagedFirst = firstCardEntry && firstCardEntry.replacement_teacher_name;

                                                                                let tdBgClass = '';
                                                                                let tdBgStyle = {};
                                                                                if (isEngagedFirst) {
                                                                                    tdBgClass = 'bg-warning';
                                                                                } else if (firstCardEntry) {
                                                                                    if (hasOnLeaveFirst) {
                                                                                        tdBgClass = 'bg-danger bg-opacity-25';
                                                                                    } else if (isLibFirst || isSLFirst) {
                                                                                        tdBgStyle = { backgroundColor: '#e8f4f8' };
                                                                                    } else if (isRemFirst) {
                                                                                        tdBgStyle = { backgroundColor: '#fff3e0' };
                                                                                    } else if (isEngageFirst) {
                                                                                        tdBgStyle = { backgroundColor: '#f3e8ff' };
                                                                                    } else {
                                                                                        tdBgClass = isLabFirst ? 'bg-success bg-opacity-50' : 'table-primary bg-opacity-10';
                                                                                    }
                                                                                }

                                                                                return (
                                                                                    <td key={slot.id} colSpan={colSpan} className={`p-0 align-middle ${tdBgClass}`} style={{ width: `${120 * colSpan}px`, height: '100%', ...tdBgStyle }}>
                                                                                        {cards}
                                                                                    </td>
                                                                                );
                                                                            }
                                                                        })}
                                                                        <td className="align-middle bg-light fw-semibold daily-room-col" style={{ fontSize: '0.82rem' }}>{renderHomeRoomLabel(roomLabel)}</td>
                                                                        <td className="align-middle bg-light text-muted small daily-strn-col" style={{ fontSize: '0.8rem' }}>{strengthLabel}</td>
                                                                    </tr>
                                                                </React.Fragment>
                                                            );
                                                        })}
                                                    </tbody>
                                                </table>
                                            </div>
                                        </div>
                                    ));
                                })()}
                            </div>
                        ) : (
                            <div className="text-center py-5 text-muted">
                                <i className="bi bi-calendar-x fs-1 d-block mb-3"></i>
                                {departmentSections.length === 0 ? "No classes found for this department." : "No time slots configured."}
                            </div>
                        )}
                    </div>
                ) : (
                    // List View
                    <DataTable
                        columns={columns}
                        data={timetable.slice((currentPage - 1) * 20, currentPage * 20)}
                        loading={loading}
                        hidePagination={false}
                        page={currentPage}
                        totalPages={Math.ceil(timetable.length / 20) || 1}
                        totalRows={timetable.length}
                        setPage={setCurrentPage}
                        emptyMessage={`No classes scheduled for ${dayName || 'this date'}. Select a department to view the complete grid.`}
                        emptyIcon="bi-calendar-x"
                        renderRow={(row, idx) => (
                            <tr key={idx} className={rowClassName(row)}>
                                {columns.map((col, colIdx) => (
                                    <td key={colIdx} className={col.cellClassName || ''}>
                                        {col.render
                                            ? col.render(typeof col.accessor === 'function' ? col.accessor(row) : row[col.accessor], row)
                                            : typeof col.accessor === 'function'
                                                ? col.accessor(row)
                                                : row[col.accessor]
                                        }
                                    </td>
                                ))}
                            </tr>
                        )}
                    />
                )}
            </div>

            {/* Engage Modal */}
            {showEngageModal && engageData && (
                <div className="modal fade show d-block" style={{ backgroundColor: 'rgba(0,0,0,0.5)' }}>
                    <div className="modal-dialog modal-dialog-centered">
                        <div className="modal-content border-0 shadow-lg">
                            <div className="modal-header border-bottom-0 pb-0">
                                <h5 className="modal-title fw-bold">Engage Replacement Teacher</h5>
                                <button type="button" className="btn-close" onClick={() => setShowEngageModal(false)}></button>
                            </div>
                            <div className="modal-body py-4">
                                {(() => {
                                    const isSpecialSlotModal = isLibraryEntry(engageData) || isSelfLearningEntry(engageData);
                                    const slotTitleLabel = isLibraryEntry(engageData) ? 'Library Period' : (isSelfLearningEntry(engageData) ? 'Self Learning' : null);
                                    const labSiblings = engageData.lab_group_id
                                        ? timetable.filter(t => t.lab_group_id === engageData.lab_group_id).sort((a, b) => (a.slot_order || 0) - (b.slot_order || 0))
                                        : [];
                                    const displayEndTime = labSiblings.length > 1 ? labSiblings[labSiblings.length - 1].end_time : engageData.end_time;
                                    const spanNote = labSiblings.length > 1 ? ` (${labSiblings.length} Slots)` : '';
                                    return (
                                        <div className={`alert border-0 ${isSpecialSlotModal ? 'alert-info' : 'alert-danger'}`}>
                                            <div className="fw-bold mb-1">
                                                {isSpecialSlotModal
                                                    ? `Engage Faculty for: ${slotTitleLabel}`
                                                    : `Teacher on Leave: ${engageData.teacher_name || 'N/A'}`}
                                            </div>
                                            <div className="small">Class: {engageData.program_name} Sem {engageData.semester} - {engageData.section_name}</div>
                                            <div className="small">Subject: {engageData.subject_name} ({engageData.subject_type})</div>
                                            <div className="small">Time: {engageData.start_time} - {displayEndTime}{spanNote}</div>
                                        </div>
                                    );
                                })()}

                                <div className="mb-3 mt-4">
                                    <label className="form-label fw-medium">Available Substitute Teachers</label>
                                    {loadingSubs ? (
                                        <div className="text-center py-3 text-muted">
                                            <div className="spinner-border spinner-border-sm me-2"></div> Finding available teachers...
                                        </div>
                                    ) : substitutes.length === 0 ? (
                                        <div className="alert alert-warning border-0 small">
                                            No free primary or secondary department teachers found for this timeslot.
                                        </div>
                                    ) : (() => {
                                        const toOpt = (sub) => ({
                                            value: String(sub.id),
                                            label: `${sub.full_name} (${sub.short_name || ''}) ${sub.designation || ''} ${sub.department_code || ''}`,
                                            sub
                                        });
                                        const primaryOpts = substitutes
                                            .filter(s => s.is_primary_dept !== false)
                                            .sort((a, b) => String(a.full_name || '').localeCompare(String(b.full_name || '')))
                                            .map(toOpt);
                                        const secondaryOpts = substitutes
                                            .filter(s => s.is_primary_dept === false)
                                            .sort((a, b) => String(a.full_name || '').localeCompare(String(b.full_name || '')))
                                            .map(toOpt);
                                        const groupedOpts = [];
                                        if (primaryOpts.length > 0) groupedOpts.push({ label: `Primary Department (${primaryOpts.length})`, options: primaryOpts });
                                        if (secondaryOpts.length > 0) groupedOpts.push({ label: `Secondary / Visiting Department (${secondaryOpts.length})`, options: secondaryOpts });
                                        const allFlat = [...primaryOpts, ...secondaryOpts];
                                        const selectedOpt = allFlat.find(o => o.value === String(selectedSub)) || null;

                                        return (
                                            <div>
                                                <Select
                                                    options={groupedOpts}
                                                    value={selectedOpt}
                                                    onChange={(opt) => setSelectedSub(opt ? opt.value : '')}
                                                    placeholder="Search & select substitute teacher (A–Z)..."
                                                    isClearable
                                                    menuPortalTarget={document.body}
                                                    styles={{
                                                        menuPortal: (base) => ({ ...base, zIndex: 1090 }),
                                                        menu: (base) => ({ ...base, zIndex: 1090 }),
                                                        option: (base, state) => ({
                                                            ...base,
                                                            backgroundColor: state.isSelected ? '#eff6ff' : state.isFocused ? '#f8fafc' : 'white',
                                                            color: '#1e293b',
                                                            padding: '8px 12px'
                                                        })
                                                    }}
                                                    formatOptionLabel={({ sub }) => {
                                                        const desigCode = getDesignationShortCode(sub.designation);
                                                        const isLab = isLabStaffDesignation(sub.designation);
                                                        const badgeStyle = getDesignationBadgeStyle(sub.designation);
                                                        return (
                                                            <div className="d-flex align-items-center justify-content-between gap-2 flex-wrap">
                                                                <div>
                                                                    <span className="fw-semibold text-dark">{sub.full_name}</span>
                                                                    {sub.short_name && <span className="text-muted small ms-1">({sub.short_name})</span>}
                                                                </div>
                                                                <div className="d-flex align-items-center gap-1 flex-wrap">
                                                                    <span
                                                                        className="badge rounded-pill"
                                                                        style={{ ...badgeStyle, fontSize: '0.7rem' }}
                                                                        title={sub.designation || (isLab ? 'Lab Staff' : 'Faculty')}
                                                                    >
                                                                        {desigCode || (isLab ? 'Lab' : 'Faculty')}
                                                                    </span>
                                                                    {sub.is_primary_dept === false ? (
                                                                        <span
                                                                            className="badge rounded-pill"
                                                                            style={{ backgroundColor: '#fff7ed', color: '#c2410c', border: '1px solid #fdba74', fontSize: '0.7rem' }}
                                                                        >
                                                                            Secondary ({sub.department_code || 'Other'})
                                                                        </span>
                                                                    ) : (
                                                                        <span
                                                                            className="badge rounded-pill"
                                                                            style={{ backgroundColor: '#ecfdf5', color: '#047857', border: '1px solid #a7f3d0', fontSize: '0.7rem' }}
                                                                        >
                                                                            Primary
                                                                        </span>
                                                                    )}
                                                                    <span className="badge bg-light text-dark border" style={{ fontSize: '0.7rem' }}>
                                                                        Load: {sub.current_workload}
                                                                    </span>
                                                                    {sub.is_preferred && (
                                                                        <span
                                                                            className="badge rounded-pill"
                                                                            style={{
                                                                                backgroundColor: sub.preference_match === 'preferred_lab' ? '#f3e8ff' : '#e0e7ff',
                                                                                color: sub.preference_match === 'preferred_lab' ? '#6b21a8' : '#3730a3',
                                                                                border: sub.preference_match === 'preferred_lab' ? '1px solid #d8b4fe' : '1px solid #c7d2fe',
                                                                                fontSize: '0.7rem'
                                                                            }}
                                                                        >
                                                                            {sub.preference_match === 'preferred_lab' ? 'Pref: Lab' : sub.preference_match === 'preferred_theory' ? 'Pref: Theory' : 'Preferred'}
                                                                        </span>
                                                                    )}
                                                                </div>
                                                            </div>
                                                        );
                                                    }}
                                                />
                                                <div className="d-flex flex-wrap gap-2 mt-2 small text-muted" style={{ fontSize: '0.74rem' }}>
                                                    <span><span className="badge rounded-pill" style={{ backgroundColor: '#fef3c7', color: '#92400e', border: '1px solid #fcd34d' }}>Prof / Dean</span> Professor</span>
                                                    <span><span className="badge rounded-pill" style={{ backgroundColor: '#e0f2fe', color: '#0369a1', border: '1px solid #bae6fd' }}>AP / Lec</span> Theory Faculty</span>
                                                    <span><span className="badge rounded-pill" style={{ backgroundColor: '#f3e8ff', color: '#6b21a8', border: '1px solid #d8b4fe' }}>LA / Lab</span> Lab Staff</span>
                                                    <span><span className="badge rounded-pill" style={{ backgroundColor: '#fff7ed', color: '#c2410c', border: '1px solid #fdba74' }}>Secondary</span> Visiting Dept</span>
                                                </div>
                                            </div>
                                        );
                                    })()}
                                </div>
                            </div>
                            <div className="modal-footer border-top-0 bg-light rounded-bottom">
                                <button type="button" className="btn btn-secondary" onClick={() => setShowEngageModal(false)}>Cancel</button>
                                <button
                                    type="button"
                                    className="btn btn-primary px-4"
                                    onClick={handleAssignSubstitute}
                                    disabled={!selectedSub || assigning}
                                >
                                    {assigning ? <><span className="spinner-border spinner-border-sm me-2"></span>Assigning...</> : 'Confirm Engagement'}
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {/* Constraints Modal */}
            <TeacherConstraintsModal
                show={showConstraintsModal}
                onHide={() => setShowConstraintsModal(false)}
                selectedDepartment={selectedDepartment}
                selectedSession={selectedSession}
                dailyTeacherIds={dailyScheduledTeacherIds}
                dailyDayName={dayName}
                dailyEntries={timetable}
            />

            {/* Unavailable Classes & Teachers Modal */}
            {showUnavailableModal && (
                <div className="modal fade show d-block" style={{ backgroundColor: 'rgba(0,0,0,0.5)' }}>
                    <div className="modal-dialog modal-dialog-centered modal-lg">
                        <div className="modal-content border-0 shadow-lg">
                            <div className="modal-header border-bottom">
                                <h5 className="modal-title fw-bold">Unavailable Classes & Teachers (Today Only)</h5>
                                <button type="button" className="btn-close" onClick={() => setShowUnavailableModal(false)}></button>
                            </div>
                            <div className="modal-body py-4">
                                <p className="small text-muted mb-3">
                                    Select any classes or teachers that are unavailable today due to programs, events, or absence. They will be excluded from today's timetable regeneration.
                                </p>
                                <div className="row g-4">
                                    <div className="col-md-6">
                                        <label className="form-label fw-bold small text-uppercase">Unavailable Classes / Sections</label>
                                        <div className="border rounded p-2" style={{ maxHeight: '240px', overflowY: 'auto' }}>
                                            {Object.entries(getFormattedClassRows()).map(([deptName, rows]) => (
                                                <div key={deptName}>
                                                    <div className="text-muted small fw-bold mb-1 mt-2">{deptName}</div>
                                                    {rows.map(row => {
                                                        const isChecked = row.sectionIds.every(id => unavailableClasses.includes(id));
                                                        return (
                                                            <div key={row.id} className="form-check small mb-2">
                                                                <input
                                                                    type="checkbox"
                                                                    className="form-check-input"
                                                                    id={`unav-sec-${row.id}`}
                                                                    checked={isChecked}
                                                                    onChange={(e) => {
                                                                        if (e.target.checked) {
                                                                            const newSet = new Set([...unavailableClasses, ...row.sectionIds]);
                                                                            setUnavailableClasses(Array.from(newSet));
                                                                        } else {
                                                                            setUnavailableClasses(unavailableClasses.filter(id => !row.sectionIds.includes(id)));
                                                                        }
                                                                    }}
                                                                />
                                                                <label className="form-check-label fw-medium" htmlFor={`unav-sec-${row.id}`}>
                                                                    {row.label}
                                                                    {row.isMerged && <span className="badge bg-info-subtle text-info-emphasis border ms-2">Merged</span>}
                                                                </label>
                                                            </div>
                                                        );
                                                    })}
                                                </div>
                                            ))}
                                        </div>
                                    </div>
                                    <div className="col-md-6">
                                        <label className="form-label fw-bold small text-uppercase">
                                            {dayName ? `${dayName}'s Scheduled Teachers` : 'Unavailable Teachers'} ({filteredTeachersForModal.length})
                                        </label>
                                        <div className="border rounded p-2" style={{ maxHeight: '240px', overflowY: 'auto' }}>
                                            {filteredTeachersForModal.length === 0 ? (
                                                <div className="text-muted small py-2">No teachers have scheduled classes on {dayName || 'this date'}.</div>
                                            ) : (
                                                filteredTeachersForModal.map(tch => {
                                                    const isPrim = !selectedDepartment || Number(tch.department_id) === Number(selectedDepartment);
                                                    return (
                                                        <div key={tch.id} className="form-check small mb-1 d-flex align-items-center justify-content-between gap-2 pe-1">
                                                            <div>
                                                                <input
                                                                    type="checkbox"
                                                                    className="form-check-input me-2"
                                                                    id={`unav-tch-${tch.id}`}
                                                                    checked={unavailableTeachers.includes(tch.id)}
                                                                    onChange={(e) => {
                                                                        if (e.target.checked) {
                                                                            setUnavailableTeachers([...unavailableTeachers, tch.id]);
                                                                        } else {
                                                                            setUnavailableTeachers(unavailableTeachers.filter(id => id !== tch.id));
                                                                        }
                                                                    }}
                                                                />
                                                                <label className="form-check-label" htmlFor={`unav-tch-${tch.id}`} style={{ color: isPrim ? '#065f46' : '#9a3412', fontWeight: 500 }}>
                                                                    {tch.full_name} {tch.short_name ? `(${tch.short_name})` : ''}
                                                                </label>
                                                            </div>
                                                            <span
                                                                className="badge rounded-pill"
                                                                style={{
                                                                    backgroundColor: isPrim ? '#ecfdf5' : '#fff7ed',
                                                                    color: isPrim ? '#047857' : '#c2410c',
                                                                    border: isPrim ? '1px solid #a7f3d0' : '1px solid #fdba74',
                                                                    fontSize: '0.65rem'
                                                                }}
                                                            >
                                                                {isPrim ? 'Primary' : (tch.department_code || 'Other Dept')}
                                                            </span>
                                                        </div>
                                                    );
                                                })
                                            )}
                                        </div>
                                    </div>
                                </div>
                            </div>
                            <div className="modal-footer bg-light">
                                <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => { setUnavailableClasses([]); setUnavailableTeachers([]); }}>Clear All</button>
                                <button type="button" className="btn btn-primary btn-sm px-4" onClick={() => setShowUnavailableModal(false)}>Save Exclusions</button>
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {/* Regeneration History Modal */}
            {showHistoryModal && (
                <div className="modal fade show d-block" style={{ backgroundColor: 'rgba(0,0,0,0.5)' }}>
                    <div className="modal-dialog modal-dialog-centered modal-lg">
                        <div className="modal-content border-0 shadow-lg">
                            <div className="modal-header border-bottom">
                                <h5 className="modal-title fw-bold">Daily Timetable Regeneration History</h5>
                                <button type="button" className="btn-close" onClick={() => setShowHistoryModal(false)}></button>
                            </div>
                            <div className="modal-body py-3" style={{ maxHeight: '400px', overflowY: 'auto' }}>
                                {historyList.length === 0 ? (
                                    <div className="text-center py-4 text-muted">No daily regenerations recorded yet.</div>
                                ) : (
                                    <table className="table table-bordered table-sm small align-middle">
                                        <thead className="table-light">
                                            <tr>
                                                <th>Date Regenerated</th>
                                                <th>Target Day</th>
                                                <th>Generated By</th>
                                                <th>Timestamp</th>
                                                <th>Exclusions / Notes</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {historyList.map(item => {
                                                let meta = {};
                                                try { meta = typeof item.new_value === 'string' ? JSON.parse(item.new_value) : item.new_value; } catch (e) {
                                                    console.error('Error parsing meta:', e);
                                                }
                                                return (
                                                    <tr key={item.id}>
                                                        <td className="fw-bold">{meta.date || '-'}</td>
                                                        <td><span className="badge bg-light text-dark border">{meta.dayName || '-'}</span></td>
                                                        <td>{item.generated_by_name || 'System'}</td>
                                                        <td>{new Date(item.created_at).toLocaleString()}</td>
                                                        <td>
                                                            {(meta.unavailable_classes?.length || 0) + (meta.unavailable_teachers?.length || 0) > 0 ? (
                                                                <span className="text-danger">Excl: {meta.unavailable_classes?.length || 0} classes, {meta.unavailable_teachers?.length || 0} teachers</span>
                                                            ) : 'No exclusions'}
                                                        </td>
                                                    </tr>
                                                );
                                            })}
                                        </tbody>
                                    </table>
                                )}
                            </div>
                            <div className="modal-footer bg-light">
                                <button type="button" className="btn btn-secondary btn-sm" onClick={() => setShowHistoryModal(false)}>Close</button>
                            </div>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default DailyTimetable;
