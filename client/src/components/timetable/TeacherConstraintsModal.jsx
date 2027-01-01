import React, { useState, useEffect, useMemo } from 'react';
import { toast } from 'react-toastify';
import Select from 'react-select';
import api from '../../utils/api';
import { formatFloorShort } from '../../utils/roomsExcelExport';

const ROOM_PAINT_MODES = [
    {
        id: 'preferred',
        label: 'Priority (This Dept)',
        shortHint: 'Prefer scheduling this department in this Shared Room at these slots',
        color: '#16a34a',
        bgSoft: '#dcfce7',
        border: '#86efac',
        icon: 'bi-star-fill'
    },
    {
        id: 'unavailable',
        label: 'Leave Free for Other Dept',
        shortHint: 'Block this department in these slots so other sharing departments can use the room',
        color: '#dc2626',
        bgSoft: '#fee2e2',
        border: '#fca5a5',
        icon: 'bi-slash-circle'
    },
    {
        id: 'clear',
        label: 'Clear / Flexible',
        shortHint: 'Reset slot back to normal shared availability',
        color: '#64748b',
        bgSoft: '#f8fafc',
        border: '#cbd5e1',
        icon: 'bi-eraser'
    }
];

const PAINT_MODES = [
    {
        id: 'preferred_theory',
        label: 'Theory Preferred',
        shortHint: 'Preference for Theory classes (1 Slot spread or 2–3 Slots Same-Day combined)',
        color: '#4f46e5',
        bgSoft: '#eef2ff',
        border: '#c7d2fe',
        icon: 'bi-book'
    },
    {
        id: 'preferred_lab',
        label: 'Lab Preferred',
        shortHint: 'Sets preferred time slots for Lab sessions (supports 2 Slots or 1 Slot mode)',
        color: '#7c3aed',
        bgSoft: '#f3e8ff',
        border: '#d8b4fe',
        icon: 'bi-flask'
    },
    {
        id: 'preferred',
        label: 'Preferred (Any)',
        shortHint: 'General preference for both Theory & Lab',
        color: '#16a34a',
        bgSoft: '#dcfce7',
        border: '#86efac',
        icon: 'bi-check-circle'
    },
    {
        id: 'unavailable',
        label: 'Unavailable',
        shortHint: 'Blocks both Theory & Lab',
        color: '#dc2626',
        bgSoft: '#fee2e2',
        border: '#fca5a5',
        icon: 'bi-slash-circle'
    },
    {
        id: 'clear',
        label: 'Clear / Available',
        shortHint: 'Click any slot to reset back to Available',
        color: '#64748b',
        bgSoft: '#f8fafc',
        border: '#cbd5e1',
        icon: 'bi-eraser'
    }
];

const TeacherConstraintsModal = ({ show, onHide, selectedDepartment, selectedSession, dailyTeacherIds = null, dailyDayName = '', dailyEntries = null }) => {
    const [teachers, setTeachers] = useState([]);
    const [days, setDays] = useState([]);
    const [timeSlots, setTimeSlots] = useState([]);

    const [selectedTeacher, setSelectedTeacher] = useState('');
    const [preferences, setPreferences] = useState([]); // Array of {day_id, time_slot_id, preference_type, subject_id?, section_id?}
    const [allocations, setAllocations] = useState([]); // Array of teacher's assigned subjects
    const [deptOnlineAllocs, setDeptOnlineAllocs] = useState([]); // Other Online/MOOC subjects in dept assigned to specific faculty
    const [selectedTarget, setSelectedTarget] = useState(null); // null = General (All Subjects), or { subject_id, section_id, ... }
    const [paintMode, setPaintMode] = useState('preferred_theory');
    const [theorySlotSpan, setTheorySlotSpan] = useState(1); // 1 = spread (normal), 2 or 3 = combined consecutive block on same day
    const [labSlotSpan, setLabSlotSpan] = useState(2); // 2 consecutive slots (default) OR 1 single slot
    const [hoveredCell, setHoveredCell] = useState(null); // { dayId, slotId }
    const [loading, setLoading] = useState(false);
    const [saving, setSaving] = useState(false);

    const [viewHistory, setViewHistory] = useState(false);
    const [historyData, setHistoryData] = useState([]);
    const [historyCombinedBlocks, setHistoryCombinedBlocks] = useState([]);
    const [historyLoading, setHistoryLoading] = useState(false);
    const [historySearch, setHistorySearch] = useState('');
    const [historyFilter, setHistoryFilter] = useState('all'); // 'all' | 'theory' | 'lab' | 'combined' | 'unavailable'
    const [togglingCombined, setTogglingCombined] = useState(false);

    // Shared Room & Lab Priority Tab State
    const [activeTab, setActiveTab] = useState('teacher'); // 'teacher' | 'shared_room'
    const [departmentsList, setDepartmentsList] = useState([]);
    const [roomDeptOverride, setRoomDeptOverride] = useState('');
    const [sharedRooms, setSharedRooms] = useState([]);
    const [selectedSharedRoom, setSelectedSharedRoom] = useState('');
    const [roomPreferences, setRoomPreferences] = useState([]);
    const [roomOtherPrefs, setRoomOtherPrefs] = useState([]);
    const [roomBookings, setRoomBookings] = useState([]);
    const [roomPaintMode, setRoomPaintMode] = useState('preferred');
    const [roomLoading, setRoomLoading] = useState(false);
    const [sharedRoomHistory, setSharedRoomHistory] = useState([]);

    const isDailyMode = Boolean(dailyDayName) || Array.isArray(dailyTeacherIds);
    const effectiveRoomDeptId = useMemo(() => {
        if (selectedDepartment && selectedDepartment !== 'all') return String(selectedDepartment);
        return roomDeptOverride ? String(roomDeptOverride) : '';
    }, [selectedDepartment, roomDeptOverride]);

    useEffect(() => {
        if (show) {
            fetchInitialData();
        } else {
            setViewHistory(false);
            setActiveTab('teacher');
        }
    }, [show, selectedDepartment]);

    useEffect(() => {
        setHistoryData([]);
        setHistoryCombinedBlocks([]);
        setSharedRoomHistory([]);
        setViewHistory(false);
        setSelectedTeacher('');
        setSelectedTarget(null);
        setPreferences([]);
        setAllocations([]);
        setDeptOnlineAllocs([]);
        setSelectedSharedRoom('');
        setSharedRooms([]);
        setRoomPreferences([]);
        setRoomOtherPrefs([]);
        setRoomBookings([]);
    }, [selectedDepartment]);

    const fetchInitialData = async () => {
        setLoading(true);
        try {
            const url = selectedDepartment ? `/teachers?limit=1000&department_id=${selectedDepartment}` : '/teachers?limit=1000';
            const schemaUrl = selectedDepartment ? `/timetable/schema?department_id=${selectedDepartment}` : '/timetable/schema';
            const [teacherRes, sysRes, schemaRes] = await Promise.all([
                api.get(url),
                api.get('/teachers/system').catch(() => ({ data: { success: false, data: [] } })),
                api.get(schemaUrl)
            ]);

            const regularTeachers = teacherRes.data.success
                ? teacherRes.data.data.filter(t => t.is_active === 1 || t.is_active === true)
                : [];
            // Include the Virtual 'Online' placeholder teacher so Online / MOOC subjects assigned to Online can be given preferred slots (e.g. 09:30)
            const sysOnline = (sysRes.data?.data || [])
                .filter(st => {
                    const code = String(st.employee_code || '').trim().toUpperCase();
                    const shortN = String(st.short_name || '').trim().toUpperCase();
                    const fullN = String(st.full_name || '').trim().toLowerCase();
                    return code === 'SYS_ONLINE' || shortN === 'ONLINE' || fullN === 'online' || fullN === 'online virtual class';
                })
                .map(st => ({ ...st, is_online_placeholder: true }));
            const mergedTeachers = [
                ...regularTeachers,
                ...sysOnline.filter(st => !regularTeachers.some(rt => Number(rt.id) === Number(st.id)))
            ];
            setTeachers(mergedTeachers);

            if (schemaRes.data.success) {
                const rawSlots = [...(schemaRes.data.data.slots || [])].sort((a, b) => a.slot_order - b.slot_order);
                setDays(schemaRes.data.data.days || []);
                setTimeSlots(rawSlots.filter(s => s.slot_type !== 'break'));
            }
            if (!selectedDepartment || selectedDepartment === 'all') {
                api.get('/departments?limit=100').then(dRes => {
                    if (dRes.data?.success) {
                        const list = dRes.data.data || [];
                        setDepartmentsList(list);
                        if (list.length > 0 && !roomDeptOverride) {
                            setRoomDeptOverride(String(list[0].id));
                        }
                    }
                }).catch(() => {});
            }
        } catch (error) {
            toast.error('Failed to load required data');
        } finally {
            setLoading(false);
        }
    };

    const fetchSharedRoomsList = async (deptIdStr = effectiveRoomDeptId) => {
        if (!deptIdStr) {
            setSharedRooms([]);
            return;
        }
        try {
            const url = `/teachers/shared-rooms?department_id=${deptIdStr}${selectedSession ? `&session_id=${selectedSession}` : ''}`;
            const res = await api.get(url);
            if (res.data?.success) {
                const list = res.data.data || [];
                setSharedRooms(list);
                if (selectedSharedRoom && !list.some(r => String(r.id) === String(selectedSharedRoom))) {
                    setSelectedSharedRoom('');
                }
            }
        } catch (error) {
            console.error('Failed to load shared rooms:', error);
        }
    };

    const fetchSharedRoomSlotData = async (roomIdStr = selectedSharedRoom, deptIdStr = effectiveRoomDeptId) => {
        if (!roomIdStr || !deptIdStr) {
            setRoomPreferences([]);
            setRoomOtherPrefs([]);
            setRoomBookings([]);
            return;
        }
        setRoomLoading(true);
        try {
            const url = `/teachers/shared-rooms/${roomIdStr}/preferences?department_id=${deptIdStr}${selectedSession ? `&session_id=${selectedSession}` : ''}`;
            const res = await api.get(url);
            if (res.data?.success) {
                setRoomPreferences(res.data.data?.ownPreferences || []);
                setRoomOtherPrefs(res.data.data?.otherPreferences || []);
                setRoomBookings(res.data.data?.bookings || []);
            }
        } catch (error) {
            toast.error(error.response?.data?.message || 'Failed to load shared room constraints');
        } finally {
            setRoomLoading(false);
        }
    };

    useEffect(() => {
        if (show && !isDailyMode && effectiveRoomDeptId) {
            fetchSharedRoomsList(effectiveRoomDeptId);
        }
    }, [show, isDailyMode, effectiveRoomDeptId, selectedSession]);

    useEffect(() => {
        if (show && activeTab === 'shared_room' && selectedSharedRoom && effectiveRoomDeptId) {
            fetchSharedRoomSlotData(selectedSharedRoom, effectiveRoomDeptId);
        } else {
            setRoomPreferences([]);
            setRoomOtherPrefs([]);
            setRoomBookings([]);
        }
    }, [show, activeTab, selectedSharedRoom, effectiveRoomDeptId, selectedSession]);

    useEffect(() => {
        setSelectedTarget(null);
        if (selectedTeacher) {
            fetchPreferencesAndAllocations();
        } else {
            setPreferences([]);
            setAllocations([]);
            setDeptOnlineAllocs([]);
        }
    }, [selectedTeacher, selectedSession, selectedDepartment]);

    const dailyDayObj = useMemo(() => {
        if (!isDailyMode || !dailyDayName || days.length === 0) return null;
        return days.find(d => String(d.name || '').trim().toLowerCase() === String(dailyDayName).trim().toLowerCase()) || null;
    }, [isDailyMode, dailyDayName, days]);

    const visibleDays = useMemo(() => {
        return dailyDayObj ? [dailyDayObj] : days;
    }, [dailyDayObj, days]);

    // In Daily mode, track exact slots/subjects scheduled for the selected teacher on this specific day
    const teacherDailySchedule = useMemo(() => {
        if (!isDailyMode || !Array.isArray(dailyEntries) || !selectedTeacher) return [];
        const tId = Number(selectedTeacher);
        return dailyEntries.filter(e => Number(e.teacher_id) === tId || Number(e.replacement_teacher_id) === tId);
    }, [isDailyMode, dailyEntries, selectedTeacher]);

    const visibleAllocations = useMemo(() => {
        if (!isDailyMode || !Array.isArray(dailyEntries) || teacherDailySchedule.length === 0) {
            return allocations;
        }
        return allocations.filter(alloc => {
            const aType = String(alloc.allocation_type || '').toLowerCase();
            return teacherDailySchedule.some(entry => {
                if (Number(entry.subject_id) !== Number(alloc.subject_id) || Number(entry.section_id) !== Number(alloc.section_id)) return false;
                const entryIsLab = Boolean(entry.lab_group_id);
                if (aType === 'lab') return entryIsLab;
                if (aType === 'theory') return !entryIsLab;
                return true;
            });
        });
    }, [isDailyMode, dailyEntries, teacherDailySchedule, allocations]);

    const scheduledTodaySlotIds = useMemo(() => {
        return new Set(teacherDailySchedule.map(e => Number(e.time_slot_id)).filter(Boolean));
    }, [teacherDailySchedule]);
    const workloadSummary = useMemo(() => {
        const list = visibleAllocations;
        const hasTheory = list.some(
            a => ['theory', 'both'].includes(String(a.allocation_type || '').toLowerCase()) || Number(a.weekly_lectures || 0) > 0
        );
        const hasLab = list.some(
            a => ['lab', 'both'].includes(String(a.allocation_type || '').toLowerCase()) || Number(a.weekly_practicals || 0) > 0
        );
        return { hasTheory, hasLab };
    }, [visibleAllocations]);

    const fetchPreferencesAndAllocations = async () => {
        try {
            const pickedTeacher = visibleTeachers.find(t => String(t.id) === String(selectedTeacher)) ||
                teachers.find(t => String(t.id) === String(selectedTeacher));
            const isVirtualOnlinePicked = Boolean(
                pickedTeacher?.is_virtual_online ||
                pickedTeacher?.is_online_placeholder ||
                String(pickedTeacher?.employee_code || '').toUpperCase() === 'SYS_ONLINE' ||
                String(pickedTeacher?.short_name || '').toUpperCase() === 'ONLINE' ||
                ['online', 'online virtual class'].includes(String(pickedTeacher?.full_name || '').trim().toLowerCase())
            );
            const deptQueryPart = (selectedDepartment && selectedDepartment !== 'all')
                ? `&department_id=${selectedDepartment}`
                : '';
            const allocUrl = selectedSession
                ? `/allocations?teacher_id=${selectedTeacher}&session_id=${selectedSession}${deptQueryPart}`
                : `/allocations?teacher_id=${selectedTeacher}${selectedDepartment && selectedDepartment !== 'all' ? `&department_id=${selectedDepartment}` : ''}`;
            const deptAllocUrl = isVirtualOnlinePicked && selectedSession
                ? `/allocations?session_id=${selectedSession}${deptQueryPart}`
                : null;
            const [prefRes, allocRes, deptAllocRes] = await Promise.all([
                api.get(`/teachers/preferences/${selectedTeacher}`),
                api.get(allocUrl),
                deptAllocUrl ? api.get(deptAllocUrl).catch(() => ({ data: { success: false, data: [] } })) : Promise.resolve(null)
            ]);
            if (prefRes.data.success) setPreferences(prefRes.data.data);
            if (allocRes.data.success) {
                let allocData = allocRes.data.data || [];
                if (selectedDepartment && selectedDepartment !== 'all') {
                    allocData = allocData.filter(a => !a.department_id || Number(a.department_id) === Number(selectedDepartment));
                }
                setAllocations(allocData);
                const hasTh = allocData.some(a => ['theory', 'both'].includes(String(a.allocation_type || '').toLowerCase()) || Number(a.weekly_lectures || 0) > 0);
                const hasLb = allocData.some(a => ['lab', 'both'].includes(String(a.allocation_type || '').toLowerCase()) || Number(a.weekly_practicals || 0) > 0);
                if (!hasTh && hasLb) setPaintMode('preferred_lab');
                else setPaintMode('preferred_theory');
            }
            if (deptAllocRes?.data?.success) {
                const otherOnline = (deptAllocRes.data.data || []).filter(a => {
                    if (Number(a.teacher_id) === Number(selectedTeacher)) return false;
                    const isMooc = Number(a.is_nptel) === 1 || (a.nptel_mode && a.nptel_mode !== 'NONE') || /nptel|mooc|swayam/i.test(`${a.subject_name || ''} ${a.subject_code || ''}`);
                    return Number(a.is_online) === 1 || String(a.section_mode || '').toLowerCase() === 'online' || isMooc;
                });
                setDeptOnlineAllocs(otherOnline);
            } else {
                setDeptOnlineAllocs([]);
            }
        } catch (error) {
            toast.error('Failed to load teacher data');
        }
    };

    // Resolve valid 2-slot consecutive Lab window for a clicked/hovered slot (never crossing lunch break)
    const getConsecutiveLabPair = (slot) => {
        const idx = timeSlots.findIndex(s => s.id === slot.id);
        if (idx === -1) return null;
        if (idx + 1 < timeSlots.length && timeSlots[idx + 1].slot_order - slot.slot_order === 1) {
            return [slot, timeSlots[idx + 1]];
        }
        if (idx - 1 >= 0 && slot.slot_order - timeSlots[idx - 1].slot_order === 1) {
            return [timeSlots[idx - 1], slot];
        }
        return null;
    };

    // Resolve valid N-slot (2 or 3) consecutive Theory window on same side of any break
    const getConsecutiveTheoryWindow = (slot, spanCount) => {
        const idx = timeSlots.findIndex(s => s.id === slot.id);
        if (idx === -1 || spanCount < 2) return [slot];

        // Find contiguous non-break segment containing `idx`
        let segStart = idx;
        while (segStart > 0 && timeSlots[segStart].slot_order - timeSlots[segStart - 1].slot_order === 1) {
            segStart--;
        }
        let segEnd = idx;
        while (segEnd < timeSlots.length - 1 && timeSlots[segEnd + 1].slot_order - timeSlots[segEnd].slot_order === 1) {
            segEnd++;
        }
        if (segEnd - segStart + 1 < spanCount) return null;

        let winStart = idx;
        if (winStart + spanCount - 1 > segEnd) {
            winStart = segEnd - spanCount + 1;
        }
        return timeSlots.slice(winStart, winStart + spanCount);
    };

    // Find contiguous preferred_theory_block slot IDs on a day matching same subject+section
    const getExistingTheoryBlockIds = (dayId, slotId) => {
        const dayBlockPrefs = preferences.filter(p => p.day_id === dayId && p.preference_type === 'preferred_theory_block');
        const prefBySlot = new Map(dayBlockPrefs.map(p => [p.time_slot_id, p]));
        if (!prefBySlot.has(slotId)) return [slotId];

        const anchor = prefBySlot.get(slotId);
        const targetKey = (p) => `${p?.subject_id || 0}_${p?.section_id || 0}`;
        const anchorKey = targetKey(anchor);
        const idx = timeSlots.findIndex(s => s.id === slotId);
        if (idx === -1) return [slotId];

        const ids = [slotId];
        let left = idx - 1;
        while (left >= 0 && timeSlots[left + 1].slot_order - timeSlots[left].slot_order === 1) {
            const p = prefBySlot.get(timeSlots[left].id);
            if (!p || targetKey(p) !== anchorKey) break;
            ids.unshift(timeSlots[left].id);
            left--;
        }
        let right = idx + 1;
        while (right < timeSlots.length && timeSlots[right].slot_order - timeSlots[right - 1].slot_order === 1) {
            const p = prefBySlot.get(timeSlots[right].id);
            if (!p || targetKey(p) !== anchorKey) break;
            ids.push(timeSlots[right].id);
            right++;
        }
        return ids;
    };

    // Find the matching 2-slot partner if a cell is currently marked preferred_lab (matching same subject+section)
    const getExistingLabPairIds = (dayId, slotId) => {
        const dayLabPrefs = preferences.filter(p => p.day_id === dayId && p.preference_type === 'preferred_lab');
        const prefBySlot = new Map(dayLabPrefs.map(p => [p.time_slot_id, p]));
        if (!prefBySlot.has(slotId)) return [slotId];

        const targetKey = (p) => `${p?.subject_id || 0}_${p?.section_id || 0}`;

        // Walk left-to-right across ordered timeSlots to group contiguous same-target preferred_lab slots into 2-slot pairs
        let i = 0;
        while (i < timeSlots.length) {
            const cur = timeSlots[i];
            if (!prefBySlot.has(cur.id)) {
                i++;
                continue;
            }
            const next = timeSlots[i + 1];
            const curPref = prefBySlot.get(cur.id);
            const nextPref = next ? prefBySlot.get(next.id) : null;
            if (next && nextPref && next.slot_order - cur.slot_order === 1 && targetKey(curPref) === targetKey(nextPref)) {
                if (cur.id === slotId || next.id === slotId) {
                    return [cur.id, next.id];
                }
                i += 2;
            } else {
                if (cur.id === slotId) return [cur.id];
                i++;
            }
        }
        return [slotId];
    };

    const getPrefShortTag = (pref, compact = false) => {
        if (!pref || !pref.subject_id) return null;
        const code = pref.subject_code || pref.subject_name || `Subj #${pref.subject_id}`;
        const secStr = String(pref.section_name || '').trim();
        const showSec = secStr && !(Number(pref.total_sections) === 1 && secStr.toUpperCase() === 'A');
        if (compact) {
            if (showSec) return `${code} • ${secStr}`;
            return pref.semester ? `${code} (${pref.semester})` : code;
        }
        const cls = pref.program_name ? `${pref.program_name}${pref.semester ? `(${pref.semester})` : ''}${showSec ? ` ${secStr}` : ''}` : '';
        return cls ? `${code} • ${cls}` : code;
    };

    const getPrefTooltip = (dayName, slot, pref) => {
        if (!pref) return `${dayName} ${slot.start_time.slice(0, 5)}-${slot.end_time.slice(0, 5)}: Click to mark`;
        const fullTag = getPrefShortTag(pref, false);
        const typeMap = {
            preferred_theory: 'Theory Preferred (1 Slot / Spread)',
            preferred_theory_block: 'Theory Combined Block (Consecutive Same-Day)',
            preferred_lab: 'Lab Preferred (2-Slot)',
            preferred_lab_1slot: 'Lab Preferred (1-Slot)',
            preferred: 'Preferred (Any)',
            unavailable: 'Unavailable'
        };
        const label = typeMap[pref.preference_type] || pref.preference_type;
        return `${dayName} (${slot.start_time.slice(0, 5)}-${slot.end_time.slice(0, 5)}) — ${label}${fullTag ? ` | ${fullTag}` : ' | General'}`;
    };

    const isSameTargetAsSelected = (pref) => {
        if (!pref) return false;
        if (!selectedTarget) return !pref.subject_id;
        const sameIds = Number(pref.subject_id || 0) === Number(selectedTarget.subject_id || 0) &&
            Number(pref.section_id || 0) === Number(selectedTarget.section_id || 0);
        if (!sameIds) return false;
        if (pref.preference_type === 'unavailable' || pref.preference_type === 'preferred') return true;
        const targetIsLab = String(selectedTarget.allocation_type || '').toLowerCase() === 'lab';
        const prefIsLab = ['preferred_lab', 'preferred_lab_1slot'].includes(pref.preference_type);
        const prefIsTheory = ['preferred_theory', 'preferred_theory_block'].includes(pref.preference_type);
        if (targetIsLab && prefIsTheory) return false;
        if (!targetIsLab && prefIsLab) return false;
        return true;
    };

    const buildPrefMeta = () => {
        if (!selectedTarget) return { subject_id: null, section_id: null };
        return {
            subject_id: selectedTarget.subject_id,
            section_id: selectedTarget.section_id,
            subject_code: selectedTarget.subject_code,
            subject_name: selectedTarget.subject_name,
            program_name: selectedTarget.program_name,
            semester: selectedTarget.semester,
            section_name: selectedTarget.section_name,
            total_sections: selectedTarget.total_sections
        };
    };

    // Check if there is a break slot immediately after the given lecture slot
    const hasBreakAfterSlot = (slotIdx) => {
        if (slotIdx < 0 || slotIdx >= timeSlots.length - 1) return false;
        return timeSlots[slotIdx + 1].slot_order - timeSlots[slotIdx].slot_order > 1;
    };

    const previewPairSlotIds = useMemo(() => {
        if (!hoveredCell) return new Set();
        const slot = timeSlots.find(s => s.id === hoveredCell.slotId);
        if (!slot) return new Set();

        if (paintMode === 'preferred_lab') {
            if (labSlotSpan === 1) return new Set([slot.id]);
            const existingPref = preferences.find(p => p.day_id === hoveredCell.dayId && p.time_slot_id === slot.id);
            if (existingPref?.preference_type === 'preferred_lab') {
                return new Set(getExistingLabPairIds(hoveredCell.dayId, slot.id));
            }
            const pair = getConsecutiveLabPair(slot);
            return pair ? new Set([pair[0].id, pair[1].id]) : new Set();
        }

        if (paintMode === 'preferred_theory' && theorySlotSpan >= 2) {
            const existingPref = preferences.find(p => p.day_id === hoveredCell.dayId && p.time_slot_id === slot.id);
            if (existingPref?.preference_type === 'preferred_theory_block') {
                return new Set(getExistingTheoryBlockIds(hoveredCell.dayId, slot.id));
            }
            const win = getConsecutiveTheoryWindow(slot, theorySlotSpan);
            return win ? new Set(win.map(s => s.id)) : new Set();
        }

        return new Set();
    }, [hoveredCell, paintMode, labSlotSpan, theorySlotSpan, timeSlots, preferences]);

    const handleCellClick = (dayId, slot) => {
        if (!selectedTeacher) {
            toast.warning('Please select a teacher first');
            return;
        }

        const existingPref = preferences.find(p => p.day_id === dayId && p.time_slot_id === slot.id);
        let newPrefs = [...preferences];

        if (paintMode === 'clear') {
            if (!existingPref) return;
            let idsToClear = [slot.id];
            if (existingPref.preference_type === 'preferred_lab') {
                idsToClear = getExistingLabPairIds(dayId, slot.id);
            } else if (existingPref.preference_type === 'preferred_theory_block') {
                idsToClear = getExistingTheoryBlockIds(dayId, slot.id);
            }
            newPrefs = newPrefs.filter(p => !(p.day_id === dayId && idsToClear.includes(p.time_slot_id)));
            setPreferences(newPrefs);
            return;
        }

        if (paintMode === 'preferred_lab') {
            const targetMeta = buildPrefMeta();
            if (labSlotSpan === 1) {
                // 1-Slot Lab mode: saves 'preferred_lab_1slot' so generator places this Lab into 1 single slot!
                if (existingPref?.preference_type === 'preferred_lab_1slot' && isSameTargetAsSelected(existingPref)) {
                    newPrefs = newPrefs.filter(p => !(p.day_id === dayId && p.time_slot_id === slot.id));
                } else {
                    newPrefs = newPrefs.filter(p => !(p.day_id === dayId && p.time_slot_id === slot.id));
                    newPrefs.push({ day_id: dayId, time_slot_id: slot.id, preference_type: 'preferred_lab_1slot', ...targetMeta });
                }
                setPreferences(newPrefs);
                return;
            }
            // 2-Slot Consecutive Lab mode
            if (existingPref?.preference_type === 'preferred_lab' && isSameTargetAsSelected(existingPref)) {
                const pairIds = getExistingLabPairIds(dayId, slot.id);
                newPrefs = newPrefs.filter(p => !(p.day_id === dayId && pairIds.includes(p.time_slot_id)));
                setPreferences(newPrefs);
                return;
            }
            const pair = getConsecutiveLabPair(slot);
            if (!pair) {
                toast.warning('Labs require 2 consecutive slots without a break in between. Switch to 1 Slot Only mode to mark a single slot.');
                return;
            }
            const [s1, s2] = pair;
            newPrefs = newPrefs.filter(p => !(p.day_id === dayId && (p.time_slot_id === s1.id || p.time_slot_id === s2.id)));
            newPrefs.push(
                { day_id: dayId, time_slot_id: s1.id, preference_type: 'preferred_lab', ...targetMeta },
                { day_id: dayId, time_slot_id: s2.id, preference_type: 'preferred_lab', ...targetMeta }
            );
            setPreferences(newPrefs);
            return;
        }

        if (paintMode === 'preferred_theory' && theorySlotSpan >= 2) {
            const targetMeta = buildPrefMeta();
            if (existingPref?.preference_type === 'preferred_theory_block' && isSameTargetAsSelected(existingPref)) {
                const blockIds = getExistingTheoryBlockIds(dayId, slot.id);
                newPrefs = newPrefs.filter(p => !(p.day_id === dayId && blockIds.includes(p.time_slot_id)));
                setPreferences(newPrefs);
                return;
            }
            const win = getConsecutiveTheoryWindow(slot, theorySlotSpan);
            if (!win || win.length < theorySlotSpan) {
                toast.warning(`Need ${theorySlotSpan} consecutive slots without a break in between. Pick another starting slot or adjust Theory Span.`);
                return;
            }
            const winIds = new Set(win.map(s => s.id));
            newPrefs = newPrefs.filter(p => !(p.day_id === dayId && winIds.has(p.time_slot_id)));
            for (const s of win) {
                newPrefs.push({ day_id: dayId, time_slot_id: s.id, preference_type: 'preferred_theory_block', ...targetMeta });
            }
            setPreferences(newPrefs);
            return;
        }

        // Single-slot modes: preferred_theory, preferred, unavailable
        if (existingPref?.preference_type === paintMode && isSameTargetAsSelected(existingPref)) {
            newPrefs = newPrefs.filter(p => !(p.day_id === dayId && p.time_slot_id === slot.id));
        } else {
            newPrefs = newPrefs.filter(p => !(p.day_id === dayId && p.time_slot_id === slot.id));
            newPrefs.push({ day_id: dayId, time_slot_id: slot.id, preference_type: paintMode, ...buildPrefMeta() });
        }
        setPreferences(newPrefs);
    };

    const handleSave = async () => {
        if (!selectedTeacher) return;
        setSaving(true);
        try {
            const res = await api.post(`/teachers/preferences/${selectedTeacher}`, { preferences });
            if (res.data.success) {
                toast.success('Teacher preferences saved successfully!');
                onHide();
            }
        } catch (error) {
            toast.error(error.response?.data?.message || 'Failed to save preferences');
        } finally {
            setSaving(false);
        }
    };

    const handleRoomCellClick = (dayId, slot) => {
        if (!selectedSharedRoom) {
            toast.warning('Please select a shared room or lab first');
            return;
        }
        const existing = roomPreferences.find(p => Number(p.day_id) === Number(dayId) && Number(p.time_slot_id) === Number(slot.id));
        let next = [...roomPreferences];
        if (roomPaintMode === 'clear') {
            if (!existing) return;
            next = next.filter(p => !(Number(p.day_id) === Number(dayId) && Number(p.time_slot_id) === Number(slot.id)));
        } else if (existing && existing.preference_type === roomPaintMode) {
            next = next.filter(p => !(Number(p.day_id) === Number(dayId) && Number(p.time_slot_id) === Number(slot.id)));
        } else {
            next = next.filter(p => !(Number(p.day_id) === Number(dayId) && Number(p.time_slot_id) === Number(slot.id)));
            next.push({ day_id: dayId, time_slot_id: slot.id, preference_type: roomPaintMode });
        }
        setRoomPreferences(next);
    };

    const handleSaveRoomPreferences = async () => {
        if (!selectedSharedRoom || !effectiveRoomDeptId) return;
        setSaving(true);
        try {
            const res = await api.post(`/teachers/shared-rooms/${selectedSharedRoom}/preferences`, {
                department_id: Number(effectiveRoomDeptId),
                preferences: roomPreferences
            });
            if (res.data?.success) {
                toast.success('Shared room slot constraints saved!');
                await fetchSharedRoomsList(effectiveRoomDeptId);
                onHide();
            }
        } catch (error) {
            toast.error(error.response?.data?.message || 'Failed to save shared room preferences');
        } finally {
            setSaving(false);
        }
    };

    const handleClearRoomPreferences = async () => {
        if (!selectedSharedRoom || !effectiveRoomDeptId || roomPreferences.length === 0) return;
        setSaving(true);
        try {
            const res = await api.post(`/teachers/shared-rooms/${selectedSharedRoom}/preferences`, {
                department_id: Number(effectiveRoomDeptId),
                preferences: []
            });
            if (res.data?.success) {
                setRoomPreferences([]);
                await fetchSharedRoomsList(effectiveRoomDeptId);
                toast.success('Cleared all slot constraints for this shared room!');
            }
        } catch (error) {
            toast.error(error.response?.data?.message || 'Failed to clear shared room constraints');
        } finally {
            setSaving(false);
        }
    };

    const sharedRoomSelectOptions = useMemo(() => {
        const labs = [];
        const classrooms = [];
        sharedRooms.forEach(r => {
            const floorShort = r.floor ? formatFloorShort(r.floor) : '';
            const opt = {
                value: String(r.id),
                label: `${r.room_number}${floorShort ? ` (${floorShort})` : ''} • ${r.building_name} [${r.shared_label}]`,
                room: r
            };
            if (r.room_type === 'lab') labs.push(opt);
            else classrooms.push(opt);
        });
        const groups = [];
        if (labs.length > 0) groups.push({ label: `Shared Laboratories (${labs.length})`, options: labs });
        if (classrooms.length > 0) groups.push({ label: `Shared Classrooms (${classrooms.length})`, options: classrooms });
        return groups;
    }, [sharedRooms]);

    const selectedSharedRoomOption = useMemo(() => {
        if (!selectedSharedRoom) return null;
        const found = sharedRooms.find(r => String(r.id) === String(selectedSharedRoom));
        if (!found) return null;
        const floorShort = found.floor ? formatFloorShort(found.floor) : '';
        return {
            value: String(found.id),
            label: `${found.room_number}${floorShort ? ` (${floorShort})` : ''} • ${found.building_name} [${found.shared_label}]`,
            room: found
        };
    }, [selectedSharedRoom, sharedRooms]);

    const roomPrefStats = useMemo(() => {
        const priority = roomPreferences.filter(p => p.preference_type === 'preferred').length;
        const blocked = roomPreferences.filter(p => p.preference_type === 'unavailable').length;
        const otherPriority = roomOtherPrefs.filter(p => p.preference_type === 'preferred').length;
        const otherBooked = roomBookings.filter(b => String(b.department_id) !== String(effectiveRoomDeptId)).length;
        return { priority, blocked, otherPriority, otherBooked };
    }, [roomPreferences, roomOtherPrefs, roomBookings, effectiveRoomDeptId]);

    const matchesClearScope = (pref, clearAllTeacher = false) => {
        if (clearAllTeacher) return true;
        if (dailyDayObj && Number(pref.day_id) !== Number(dailyDayObj.id)) return false;
        if (selectedTarget) return isSameTargetAsSelected(pref);
        return true;
    };

    const clearableCount = useMemo(() => {
        return preferences.filter(p => matchesClearScope(p, false)).length;
    }, [preferences, dailyDayObj, selectedTarget]);

    const handleClearPreferences = async (clearAllTeacher = false) => {
        if (!selectedTeacher || preferences.length === 0) return;
        const targetPrefs = preferences.filter(p => matchesClearScope(p, clearAllTeacher));
        if (targetPrefs.length === 0) {
            return toast.info('No slots set in the current selection to clear.');
        }

        const nextPrefs = clearAllTeacher ? [] : preferences.filter(p => !matchesClearScope(p, false));
        setSaving(true);
        try {
            const res = await api.post(`/teachers/preferences/${selectedTeacher}`, { preferences: nextPrefs });
            if (res.data.success) {
                setPreferences(nextPrefs);
                const scopeText = clearAllTeacher
                    ? 'All preferences & unavailable slots cleared!'
                    : selectedTarget
                        ? `Cleared ${targetPrefs.length} slot(s) for ${selectedTarget.subject_code}!`
                        : dailyDayObj
                            ? `Cleared ${targetPrefs.length} slot(s) for ${dailyDayObj.name}!`
                            : 'All preferences cleared!';
                toast.success(scopeText);
            }
        } catch (error) {
            toast.error(error.response?.data?.message || 'Failed to clear preferences');
        } finally {
            setSaving(false);
        }
    };

    const getCellStyle = (dayId, slotId) => {
        const pref = preferences.find(p => p.day_id === dayId && p.time_slot_id === slotId);
        const isHoveredPair = hoveredCell?.dayId === dayId && previewPairSlotIds.has(slotId);
        const hoverColor = paintMode === 'preferred_theory' ? '#4f46e5' : '#7c3aed';
        const isDifferentSubjectSlot = Boolean(selectedTarget && pref && pref.subject_id && !isSameTargetAsSelected(pref));
        const base = {
            cursor: 'pointer',
            userSelect: 'none',
            transition: 'all 0.15s ease',
            overflow: 'hidden',
            padding: '6px 4px',
            height: '50px',
            verticalAlign: 'middle',
            outline: isHoveredPair ? `2px dashed ${hoverColor}` : 'none',
            outlineOffset: '-2px'
        };
        if (!pref) {
            return {
                className: 'bg-white text-muted',
                style: isHoveredPair ? { ...base, backgroundColor: paintMode === 'preferred_theory' ? '#e0e7ff' : '#f3e8ff', color: paintMode === 'preferred_theory' ? '#3730a3' : '#6b21a8' } : base
            };
        }
        if (isDifferentSubjectSlot) {
            return {
                className: 'fw-medium',
                style: {
                    ...base,
                    backgroundColor: '#f8fafc',
                    color: '#64748b',
                    border: '1px dashed #cbd5e1'
                }
            };
        }
        if (pref.preference_type === 'preferred_theory_block') {
            return {
                className: 'text-white fw-bold',
                style: { ...base, backgroundColor: '#3730a3', border: '2px solid #c7d2fe' }
            };
        }
        if (pref.preference_type === 'preferred_theory') {
            return {
                className: 'text-white fw-bold',
                style: { ...base, backgroundColor: '#4f46e5' }
            };
        }
        if (pref.preference_type === 'preferred_lab') {
            return {
                className: 'text-white fw-bold',
                style: { ...base, backgroundColor: '#7c3aed' }
            };
        }
        if (pref.preference_type === 'preferred_lab_1slot') {
            return {
                className: 'text-white fw-bold',
                style: { ...base, backgroundColor: '#9333ea', border: '2px solid #f3e8ff' }
            };
        }
        if (pref.preference_type === 'preferred') {
            return {
                className: 'bg-success text-white fw-bold',
                style: base
            };
        }
        if (pref.preference_type === 'unavailable') {
            return {
                className: 'bg-danger text-white fw-bold',
                style: base
            };
        }
        return { className: 'bg-light text-muted', style: base };
    };

    const getCellLabel = (dayId, slotId) => {
        const pref = preferences.find(p => p.day_id === dayId && p.time_slot_id === slotId);
        if (!pref) return { isEmpty: true, title: '—', sub: null, tag: null };
        const compactTag = getPrefShortTag(pref, true);
        if (selectedTarget && pref.subject_id && !isSameTargetAsSelected(pref)) {
            const kindWord = ['preferred_lab', 'preferred_lab_1slot'].includes(pref.preference_type)
                ? 'Lab'
                : (['preferred_theory', 'preferred_theory_block'].includes(pref.preference_type) ? 'Theory' : 'Reserved');
            return { isEmpty: false, isMuted: true, title: compactTag || 'Other', sub: kindWord, tag: null };
        }
        if (pref.preference_type === 'preferred_theory_block') {
            const blkIds = getExistingTheoryBlockIds(dayId, slotId);
            const idx = blkIds.indexOf(slotId);
            const title = blkIds.length >= 2 && idx !== -1 ? `Theory (${idx + 1}/${blkIds.length})` : 'Theory Block';
            return { isEmpty: false, title, sub: 'Same-Day', tag: selectedTarget ? null : compactTag };
        }
        if (pref.preference_type === 'preferred_theory') {
            return { isEmpty: false, title: 'Theory', sub: null, tag: selectedTarget ? null : compactTag };
        }
        if (pref.preference_type === 'preferred_lab_1slot') {
            return { isEmpty: false, title: 'Lab (1-Slot)', sub: null, tag: selectedTarget ? null : compactTag };
        }
        if (pref.preference_type === 'preferred_lab') {
            const pairIds = getExistingLabPairIds(dayId, slotId);
            const title = pairIds.length === 2 ? `Lab (${pairIds[0] === slotId ? '1/2' : '2/2'})` : 'Lab';
            return { isEmpty: false, title, sub: null, tag: selectedTarget ? null : compactTag };
        }
        if (pref.preference_type === 'preferred') return { isEmpty: false, title: 'Preferred', sub: null, tag: selectedTarget ? null : compactTag };
        if (pref.preference_type === 'unavailable') return { isEmpty: false, title: 'Unavailable', sub: null, tag: selectedTarget ? null : compactTag };
        return { isEmpty: true, title: '—', sub: null, tag: null };
    };

    const prefCounts = useMemo(() => {
        const scoped = dailyDayObj
            ? preferences.filter(p => Number(p.day_id) === Number(dailyDayObj.id))
            : preferences;
        const theory = scoped.filter(p => p.preference_type === 'preferred_theory' || p.preference_type === 'preferred_theory_block').length;
        const labSlots = scoped.filter(p => p.preference_type === 'preferred_lab' || p.preference_type === 'preferred_lab_1slot').length;
        const general = scoped.filter(p => p.preference_type === 'preferred').length;
        const unavailable = scoped.filter(p => p.preference_type === 'unavailable').length;
        return { theory, labSlots, general, unavailable };
    }, [preferences, dailyDayObj]);

    // Filter teachers in Daily mode to ONLY teachers who have scheduled classes on that day,
    // and separate Primary Department vs Visiting/Other Department cleanly with distinct colors.
    const visibleTeachers = useMemo(() => {
        const dailySet = Array.isArray(dailyTeacherIds) ? new Set(dailyTeacherIds.map(Number)) : null;
        const deptNum = selectedDepartment ? Number(selectedDepartment) : null;

        const filtered = dailySet
            ? teachers.filter(t => dailySet.has(Number(t.id)) || t.is_online_placeholder)
            : teachers;

        return filtered
            .map(t => {
                const fullLower = String(t.full_name || '').trim().toLowerCase();
                const isVirtualOnline = Boolean(
                    t.is_online_placeholder ||
                    String(t.employee_code || '').toUpperCase() === 'SYS_ONLINE' ||
                    String(t.short_name || '').toUpperCase() === 'ONLINE' ||
                    fullLower === 'online' ||
                    fullLower === 'online virtual class'
                );
                const isPrimary = !isVirtualOnline && (deptNum ? Number(t.department_id) === deptNum : true);
                return {
                    ...t,
                    is_virtual_online: isVirtualOnline,
                    is_primary_dept: isPrimary,
                    is_secondary_dept: !isVirtualOnline && !isPrimary
                };
            })
            .sort((a, b) => {
                if (a.is_virtual_online !== b.is_virtual_online) return a.is_virtual_online ? -1 : 1;
                if (a.is_primary_dept !== b.is_primary_dept) return a.is_primary_dept ? -1 : 1;
                return String(a.full_name || '').localeCompare(String(b.full_name || ''));
            });
    }, [teachers, dailyTeacherIds, selectedDepartment]);

    useEffect(() => {
        if (selectedTeacher && !visibleTeachers.some(t => String(t.id) === String(selectedTeacher))) {
            setSelectedTeacher('');
        }
    }, [visibleTeachers, selectedTeacher]);

    const teacherSelectOptions = useMemo(() => {
        const onlineOpts = visibleTeachers
            .filter(t => t.is_virtual_online)
            .map(t => ({
                value: String(t.id),
                label: 'Online (Virtual / MOOC Courses)',
                teacher: t
            }));
        const primaryOpts = visibleTeachers
            .filter(t => !t.is_virtual_online && t.is_primary_dept)
            .map(t => ({
                value: String(t.id),
                label: `${t.full_name} (${t.designation || 'Faculty'})`,
                teacher: t
            }));
        const secondaryOpts = visibleTeachers
            .filter(t => !t.is_virtual_online && !t.is_primary_dept)
            .map(t => ({
                value: String(t.id),
                label: `${t.full_name} (${t.department_code || t.department_name || 'Other Dept'})`,
                teacher: t
            }));
        const groups = [];
        if (onlineOpts.length > 0) groups.push({ label: 'Online / MOOC Placeholder', options: onlineOpts });
        if (primaryOpts.length > 0) groups.push({ label: 'Primary Department Faculty', options: primaryOpts });
        if (secondaryOpts.length > 0) groups.push({ label: 'Other / Visiting Department Faculty', options: secondaryOpts });
        return groups;
    }, [visibleTeachers]);

    const selectedTeacherOption = useMemo(() => {
        if (!selectedTeacher) return null;
        const found = visibleTeachers.find(t => String(t.id) === String(selectedTeacher));
        if (!found) return null;
        return {
            value: String(found.id),
            label: found.is_virtual_online ? 'Online (Virtual / MOOC Courses)' : `${found.full_name} (${found.designation || 'Faculty'})`,
            teacher: found
        };
    }, [selectedTeacher, visibleTeachers]);

    // Show ONLY relevant click modes based on the selected Subject/Workload card (or overall teacher workload)
    const availablePaintModes = useMemo(() => {
        if (selectedTarget) {
            const targetIsLab = String(selectedTarget.allocation_type || '').toLowerCase() === 'lab';
            return PAINT_MODES.filter(mode => {
                if (mode.id === 'preferred_theory') return !targetIsLab;
                if (mode.id === 'preferred_lab') return targetIsLab;
                if (mode.id === 'preferred') return false;
                return true;
            });
        }
        const noAllocs = visibleAllocations.length === 0;
        const showTheory = noAllocs || workloadSummary.hasTheory || prefCounts.theory > 0;
        const showLab = noAllocs || workloadSummary.hasLab || prefCounts.labSlots > 0;
        const showAny = noAllocs || (workloadSummary.hasTheory && workloadSummary.hasLab) || prefCounts.general > 0;
        return PAINT_MODES.filter(mode => {
            if (mode.id === 'preferred_theory') return showTheory;
            if (mode.id === 'preferred_lab') return showLab;
            if (mode.id === 'preferred') return showAny;
            return true;
        });
    }, [selectedTarget, visibleAllocations.length, workloadSummary, prefCounts]);

    useEffect(() => {
        if (!availablePaintModes.some(m => m.id === paintMode) && availablePaintModes.length > 0) {
            setPaintMode(availablePaintModes[0].id);
        }
    }, [availablePaintModes, paintMode]);

    const handleViewHistory = async () => {
        if (!viewHistory) {
            setHistoryLoading(true);
            try {
                const url = selectedDepartment ? `/teachers/department/${selectedDepartment}/preferences` : '/teachers/department/all/preferences';
                const roomHistUrl = effectiveRoomDeptId
                    ? `/teachers/shared-rooms/history?department_id=${effectiveRoomDeptId}`
                    : '/teachers/shared-rooms/history?department_id=all';
                const [res, roomRes] = await Promise.all([
                    api.get(url),
                    api.get(roomHistUrl).catch(() => ({ data: { success: false, data: [] } }))
                ]);
                if (res.data.success) {
                    setHistoryData(res.data.data || []);
                    setHistoryCombinedBlocks(res.data.combinedBlocks || []);
                }
                if (roomRes.data?.success) {
                    setSharedRoomHistory(roomRes.data.data || []);
                }
            } catch (error) {
                toast.error('Failed to load history');
            } finally {
                setHistoryLoading(false);
            }
        }
        setViewHistory(!viewHistory);
    };

    const handleToggleAnyDayCombined = async (allocId, slotCount) => {
        if (!allocId) return;
        setTogglingCombined(true);
        try {
            const res = await api.patch(`/allocations/${allocId}/combined-block`, {
                combined_theory_slots: slotCount
            });
            if (res.data.success) {
                const savedVal = Number(res.data.combined_theory_slots || 0);
                setAllocations(prev => prev.map(a =>
                    Number(a.id) === Number(allocId) ? { ...a, combined_theory_slots: savedVal } : a
                ));
                setSelectedTarget(prev => (
                    prev && Number(prev.allocation_id) === Number(allocId)
                        ? { ...prev, combined_theory_slots: savedVal }
                        : prev
                ));
                toast.success(res.data.message);
            }
        } catch (error) {
            toast.error(error.response?.data?.message || 'Failed to update combined-slot setting');
        } finally {
            setTogglingCombined(false);
        }
    };

    const handleToggleOnlineMode = async (allocId, nextOnline) => {
        if (!allocId) return;
        setTogglingCombined(true);
        try {
            const res = await api.patch(`/allocations/${allocId}/toggle-online`, {
                is_online: nextOnline ? 1 : 0
            });
            if (res.data.success) {
                const savedVal = Number(res.data.is_online || 0);
                setAllocations(prev => prev.map(a =>
                    Number(a.id) === Number(allocId) ? { ...a, is_online: savedVal } : a
                ));
                setSelectedTarget(prev => (
                    prev && Number(prev.allocation_id) === Number(allocId)
                        ? { ...prev, is_online: savedVal }
                        : prev
                ));
                toast.success(res.data.message);
            }
        } catch (error) {
            toast.error(error.response?.data?.message || 'Failed to update Online/Offline mode');
        } finally {
            setTogglingCombined(false);
        }
    };

    // Format grouped history rows concisely by collapsing identical slots across days (e.g. "Mon–Sat • 11:10–12:00")
    const groupedHistoryRows = useMemo(() => {
        const deptNum = selectedDepartment ? Number(selectedDepartment) : null;
        const dailySet = Array.isArray(dailyTeacherIds) ? new Set(dailyTeacherIds.map(Number)) : null;
        const sortedDaysList = [...days].sort((a, b) => Number(a.day_order || a.id) - Number(b.day_order || b.id));
        const dayMetaById = new Map(
            sortedDaysList.map((d, idx) => [
                Number(d.id),
                { idx, short: String(d.name || '').trim().slice(0, 3), name: d.name }
            ])
        );
        const totalWorkingDaysCount = sortedDaysList.length || 6;

        const formatDayListLabel = (dayIdSet) => {
            const matched = Array.from(dayIdSet)
                .map(id => dayMetaById.get(Number(id)))
                .filter(Boolean)
                .sort((a, b) => a.idx - b.idx);
            if (matched.length === 0) return '';
            if (matched.length >= totalWorkingDaysCount && totalWorkingDaysCount >= 5) {
                return `All Days (${matched[0].short}–${matched[matched.length - 1].short})`;
            }
            const parts = [];
            let i = 0;
            while (i < matched.length) {
                let j = i;
                while (j + 1 < matched.length && matched[j + 1].idx === matched[j].idx + 1) {
                    j++;
                }
                if (j - i + 1 >= 3) {
                    parts.push(`${matched[i].short}–${matched[j].short}`);
                } else {
                    for (let k = i; k <= j; k++) parts.push(matched[k].short);
                }
                i = j + 1;
            }
            return parts.join(', ');
        };

        // Step 1 per-day contiguous merge -> Step 2 cross-day grouping
        const buildCompactEntries = (rawItems, mergeSameDayGeneral = false) => {
            const byDayGroup = new Map();
            for (const item of rawItems) {
                const tag = getPrefShortTag(item, true) || '';
                const isTodayMatch = Boolean(dailyDayObj && Number(item.day_id) === Number(dailyDayObj.id));
                const todayStar = isTodayMatch ? ' ★' : '';
                const pType = item.preference_type;
                const gKey = `${item.day_id}__${pType}__${tag}__${todayStar}`;
                if (!byDayGroup.has(gKey)) {
                    byDayGroup.set(gKey, { dayId: Number(item.day_id), pType, tag, todayStar, slotIds: [] });
                }
                byDayGroup.get(gKey).slotIds.push(Number(item.time_slot_id));
            }

            const dayRuns = [];
            for (const { dayId, pType, tag, todayStar, slotIds } of byDayGroup.values()) {
                const matchedSlots = timeSlots
                    .filter(s => slotIds.includes(Number(s.id)))
                    .sort((a, b) => a.slot_order - b.slot_order);

                const shouldMergeContiguous =
                    pType === 'preferred_theory_block' ||
                    pType === 'preferred_lab' ||
                    (pType === 'preferred_theory' && (Boolean(tag) || mergeSameDayGeneral)) ||
                    pType === 'preferred' ||
                    pType === 'unavailable';

                let idx = 0;
                while (idx < matchedSlots.length) {
                    let endIdx = idx;
                    if (shouldMergeContiguous) {
                        while (
                            endIdx + 1 < matchedSlots.length &&
                            matchedSlots[endIdx + 1].slot_order - matchedSlots[endIdx].slot_order === 1
                        ) {
                            // For 2-slot lab pairs, keep chunked in pairs of 2 when possible
                            if (pType === 'preferred_lab' && endIdx - idx + 1 >= 2) break;
                            endIdx++;
                        }
                    }
                    const s1 = matchedSlots[idx];
                    const s2 = matchedSlots[endIdx];
                    const runLen = endIdx - idx + 1;
                    const timeStr = `${s1.start_time.slice(0, 5)}–${s2.end_time.slice(0, 5)}`;

                    let badgeTag = '';
                    if (pType === 'preferred_lab_1slot') badgeTag = '[1-Slot]';
                    else if (pType === 'preferred_lab') badgeTag = runLen >= 2 ? '[2-Slot]' : '[1-Slot]';
                    else if (pType === 'preferred_theory_block') badgeTag = runLen >= 2 ? `[${runLen}-Slot Same-Day]` : '[Block]';
                    else if (pType === 'preferred_theory' && Boolean(tag) && runLen >= 2) badgeTag = `[${runLen}-Slot Same-Day]`;

                    dayRuns.push({ dayId, timeStr, badgeTag, tag, todayStar, pType });
                    idx = endIdx + 1;
                }
            }

            // Compress identical (timeStr + badgeTag + tag + todayStar) across multiple days
            const groupedCrossDay = new Map();
            for (const run of dayRuns) {
                const cKey = `${run.timeStr}__${run.badgeTag}__${run.tag}__${run.todayStar}__${run.pType}`;
                if (!groupedCrossDay.has(cKey)) {
                    groupedCrossDay.set(cKey, { ...run, dayIds: new Set() });
                }
                groupedCrossDay.get(cKey).dayIds.add(run.dayId);
            }

            return Array.from(groupedCrossDay.values()).map(g => {
                const dayLabel = formatDayListLabel(g.dayIds);
                return {
                    label: `${dayLabel} • ${g.timeStr}`,
                    badgeTag: g.badgeTag,
                    subjTag: g.tag,
                    todayStar: g.todayStar,
                    isBlock: g.pType === 'preferred_theory_block' || Boolean(g.badgeTag?.includes('Same-Day'))
                };
            });
        };

        const byTeacher = {};
        const ensureTeacherBucket = (row) => {
            const tId = row.teacher_id;
            if (!byTeacher[tId]) {
                const tDeptId = row.teacher_department_id ? Number(row.teacher_department_id) : null;
                const fullLower = String(row.full_name || '').trim().toLowerCase();
                const isVirtualOnline = Boolean(
                    String(row.employee_code || '').toUpperCase() === 'SYS_ONLINE' ||
                    String(row.short_name || '').toUpperCase() === 'ONLINE' ||
                    fullLower === 'online' ||
                    fullLower === 'online virtual class'
                );
                const isVisiting = Boolean(!isVirtualOnline && deptNum && tDeptId && tDeptId !== deptNum);
                byTeacher[tId] = {
                    name: row.full_name,
                    designation: row.designation,
                    isVirtualOnline,
                    isVisiting,
                    deptCode: row.teacher_department_code || row.teacher_department_name || '',
                    isScheduledToday: dailySet ? dailySet.has(Number(tId)) : false,
                    preferredTheoryRaw: [],
                    preferredLabRaw: [],
                    preferredAnyRaw: [],
                    unavailableRaw: [],
                    anyDayCombined: []
                };
            }
            return byTeacher[tId];
        };

        for (const curr of historyData) {
            const bucket = ensureTeacherBucket(curr);
            if (curr.preference_type === 'preferred_theory' || curr.preference_type === 'preferred_theory_block') bucket.preferredTheoryRaw.push(curr);
            else if (curr.preference_type === 'preferred_lab' || curr.preference_type === 'preferred_lab_1slot') bucket.preferredLabRaw.push(curr);
            else if (curr.preference_type === 'preferred') bucket.preferredAnyRaw.push(curr);
            else if (curr.preference_type === 'unavailable') bucket.unavailableRaw.push(curr);
        }

        for (const cb of historyCombinedBlocks) {
            const bucket = ensureTeacherBucket(cb);
            const tag = getPrefShortTag(cb, true);
            bucket.anyDayCombined.push({
                slots: Number(cb.combined_theory_slots),
                subjTag: tag || cb.subject_code || cb.subject_name
            });
        }

        const rows = Object.entries(byTeacher).map(([teacherId, data]) => {
            return [teacherId, {
                ...data,
                preferredTheory: buildCompactEntries(data.preferredTheoryRaw, true),
                preferredLab: buildCompactEntries(data.preferredLabRaw, false),
                preferredAny: buildCompactEntries(data.preferredAnyRaw, true),
                unavailable: buildCompactEntries(data.unavailableRaw, true)
            }];
        });

        rows.sort((a, b) => {
            if (a[1].isScheduledToday !== b[1].isScheduledToday) return a[1].isScheduledToday ? -1 : 1;
            return String(a[1].name || '').localeCompare(String(b[1].name || ''));
        });
        return rows;
    }, [historyData, historyCombinedBlocks, days, timeSlots, selectedDepartment, dailyTeacherIds, dailyDayObj]);

    const filteredHistoryRows = useMemo(() => {
        const q = historySearch.trim().toLowerCase();
        return groupedHistoryRows.filter(([, data]) => {
            if (historyFilter === 'theory' && data.preferredTheory.length === 0 && data.anyDayCombined.length === 0) return false;
            if (historyFilter === 'lab' && data.preferredLab.length === 0) return false;
            if (historyFilter === 'combined' && data.anyDayCombined.length === 0 && !data.preferredTheory.some(t => t.isBlock)) return false;
            if (historyFilter === 'unavailable' && data.unavailable.length === 0 && data.preferredAny.length === 0) return false;

            if (!q) return true;
            const hay = [
                data.name,
                data.deptCode,
                ...data.anyDayCombined.map(c => c.subjTag),
                ...data.preferredTheory.map(p => `${p.label} ${p.subjTag}`),
                ...data.preferredLab.map(p => `${p.label} ${p.subjTag}`),
                ...data.preferredAny.map(p => `${p.label} ${p.subjTag}`),
                ...data.unavailable.map(p => `${p.label} ${p.subjTag}`)
            ].join(' ').toLowerCase();
            return hay.includes(q);
        });
    }, [groupedHistoryRows, historySearch, historyFilter]);

    const groupedSharedRoomHistory = useMemo(() => {
        const sortedDaysList = [...days].sort((a, b) => Number(a.day_order || a.id) - Number(b.day_order || b.id));
        const dayMetaById = new Map(
            sortedDaysList.map((d, idx) => [Number(d.id), { idx, short: String(d.name || '').trim().slice(0, 3) }])
        );
        const totalWorkingDaysCount = sortedDaysList.length || 6;

        const compressSlots = (rows) => {
            const byDay = new Map();
            rows.forEach(r => {
                const dId = Number(r.day_id);
                if (!byDay.has(dId)) byDay.set(dId, []);
                byDay.get(dId).push(Number(r.time_slot_id));
            });
            const dayRuns = [];
            for (const [dayId, slotIds] of byDay.entries()) {
                const matched = timeSlots.filter(s => slotIds.includes(Number(s.id))).sort((a, b) => a.slot_order - b.slot_order);
                let i = 0;
                while (i < matched.length) {
                    let j = i;
                    while (j + 1 < matched.length && matched[j + 1].slot_order - matched[j].slot_order === 1) j++;
                    dayRuns.push({ dayId, timeStr: `${matched[i].start_time.slice(0, 5)}–${matched[j].end_time.slice(0, 5)}` });
                    i = j + 1;
                }
            }
            const byTime = new Map();
            dayRuns.forEach(run => {
                if (!byTime.has(run.timeStr)) byTime.set(run.timeStr, new Set());
                byTime.get(run.timeStr).add(run.dayId);
            });
            return Array.from(byTime.entries()).map(([timeStr, dSet]) => {
                const mDays = Array.from(dSet).map(id => dayMetaById.get(id)).filter(Boolean).sort((a, b) => a.idx - b.idx);
                if (mDays.length === 0) return timeStr;
                if (mDays.length >= totalWorkingDaysCount && totalWorkingDaysCount >= 5) {
                    return `All Days • ${timeStr}`;
                }
                const parts = [];
                let k = 0;
                while (k < mDays.length) {
                    let end = k;
                    while (end + 1 < mDays.length && mDays[end + 1].idx === mDays[end].idx + 1) end++;
                    if (end - k + 1 >= 3) parts.push(`${mDays[k].short}–${mDays[end].short}`);
                    else for (let x = k; x <= end; x++) parts.push(mDays[x].short);
                    k = end + 1;
                }
                return `${parts.join(', ')} • ${timeStr}`;
            });
        };

        const map = new Map();
        sharedRoomHistory.forEach(row => {
            const key = `${row.room_id}_${row.department_id}`;
            if (!map.has(key)) {
                map.set(key, {
                    room_id: row.room_id,
                    room_number: row.room_number,
                    room_type: row.room_type,
                    lab_type: row.lab_type,
                    floor: row.floor,
                    building_name: row.building_name,
                    department_id: row.department_id,
                    dept_label: row.department_short_code || row.department_name || `Dept #${row.department_id}`,
                    preferredRaw: [],
                    blockedRaw: []
                });
            }
            const bucket = map.get(key);
            if (row.preference_type === 'unavailable') bucket.blockedRaw.push(row);
            else bucket.preferredRaw.push(row);
        });

        return Array.from(map.values()).map(item => ({
            ...item,
            preferredLabels: compressSlots(item.preferredRaw),
            blockedLabels: compressSlots(item.blockedRaw)
        }));
    }, [sharedRoomHistory, days, timeSlots]);

    if (!show) return null;

    return (
        <div className="modal d-block" style={{ backgroundColor: 'rgba(0,0,0,0.5)' }} tabIndex="-1">
            <div className="modal-dialog modal-xl modal-dialog-centered">
                <div className="modal-content">
                    <div className="modal-header align-items-center">
                        <h5 className="modal-title"><i className="bi bi-sliders me-2"></i>Teacher &amp; Shared Room Priority &amp; Constraints</h5>
                        <div className="ms-auto d-flex align-items-center gap-3">
                            <button type="button" className={`btn btn-sm ${viewHistory ? 'btn-primary' : 'btn-outline-primary'}`} onClick={handleViewHistory}>
                                <i className="bi bi-clock-history me-1"></i> {viewHistory ? 'Back to Editor' : 'View History'}
                            </button>
                            <button type="button" className="btn-close m-0" onClick={onHide}></button>
                        </div>
                    </div>
                    <div className="modal-body">
                        {!loading && !viewHistory && !isDailyMode && (
                            <div className="d-flex flex-wrap gap-2 mb-3 pb-2 border-bottom">
                                <button
                                    type="button"
                                    onClick={() => setActiveTab('teacher')}
                                    className={`btn btn-sm fw-semibold d-inline-flex align-items-center gap-2 px-3 py-2 ${activeTab === 'teacher' ? 'btn-primary shadow-sm' : 'btn-light border text-secondary'}`}
                                >
                                    <i className="bi bi-person-lines-fill"></i>
                                    <span>Teacher Priority &amp; Constraints</span>
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setActiveTab('shared_room')}
                                    className={`btn btn-sm fw-semibold d-inline-flex align-items-center gap-2 px-3 py-2 ${activeTab === 'shared_room' ? 'btn-primary shadow-sm' : 'btn-light border text-secondary'}`}
                                >
                                    <i className="bi bi-building-fill-gear"></i>
                                    <span>Shared Rooms &amp; Labs (Time Slots)</span>
                                    {sharedRooms.length > 0 && (
                                        <span className={`badge rounded-pill ${activeTab === 'shared_room' ? 'bg-white text-primary' : 'bg-secondary bg-opacity-25 text-dark'}`} style={{ fontSize: '0.68rem' }}>
                                            {sharedRooms.length}
                                        </span>
                                    )}
                                </button>
                            </div>
                        )}
                        {loading ? (
                            <div className="text-center py-5">
                                <div className="spinner-border text-primary" role="status">
                                    <span className="visually-hidden">Loading...</span>
                                </div>
                            </div>
                        ) : viewHistory ? (
                            <div>
                                {historyLoading ? (
                                    <div className="text-center py-5"><div className="spinner-border text-primary" role="status"></div></div>
                                ) : (
                                    <>
                                        <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3 p-2 bg-light rounded border">
                                            <div className="d-flex flex-wrap align-items-center gap-1">
                                                {[
                                                    { id: 'all', label: `All (${groupedHistoryRows.length})` },
                                                    { id: 'theory', label: 'Theory' },
                                                    { id: 'lab', label: 'Lab' },
                                                    { id: 'combined', label: 'Combined / Same-Day' },
                                                    { id: 'unavailable', label: 'Any / Unavail' }
                                                ].map(tab => (
                                                    <button
                                                        key={tab.id}
                                                        type="button"
                                                        onClick={() => setHistoryFilter(tab.id)}
                                                        className={`btn btn-sm py-1 px-2 fw-semibold ${historyFilter === tab.id ? 'btn-primary' : 'btn-white bg-white border text-secondary'}`}
                                                        style={{ fontSize: '0.76rem' }}
                                                    >
                                                        {tab.label}
                                                    </button>
                                                ))}
                                            </div>
                                            <div className="input-group input-group-sm" style={{ maxWidth: '260px' }}>
                                                <span className="input-group-text bg-white border-end-0 text-muted"><i className="bi bi-search"></i></span>
                                                <input
                                                    type="text"
                                                    className="form-control border-start-0"
                                                    placeholder="Search teacher or subject..."
                                                    value={historySearch}
                                                    onChange={(e) => setHistorySearch(e.target.value)}
                                                />
                                                {historySearch && (
                                                    <button type="button" className="btn btn-outline-secondary" onClick={() => setHistorySearch('')}>
                                                        <i className="bi bi-x"></i>
                                                    </button>
                                                )}
                                            </div>
                                        </div>

                                        <div className="table-responsive border rounded" style={{ maxHeight: '62vh' }}>
                                            <table className="table table-hover align-middle mb-0" style={{ fontSize: '0.84rem' }}>
                                                <thead className="table-light sticky-top" style={{ zIndex: 2 }}>
                                                    <tr>
                                                        <th style={{ width: '21%' }}>Teacher</th>
                                                        <th style={{ width: '29%' }}>Theory &amp; Combined Blocks</th>
                                                        <th style={{ width: '24%' }}>Lab Preferred</th>
                                                        <th style={{ width: '26%' }}>Any / Unavailable</th>
                                                    </tr>
                                                </thead>
                                                <tbody>
                                                    {filteredHistoryRows.map(([teacherId, data]) => (
                                                        <tr key={teacherId}>
                                                            <td>
                                                                <button
                                                                    type="button"
                                                                    className="btn btn-link p-0 fw-bold text-primary text-decoration-none text-start lh-sm"
                                                                    onClick={() => {
                                                                        setSelectedTeacher(String(teacherId));
                                                                        setViewHistory(false);
                                                                    }}
                                                                    title="Click to edit this teacher's constraints"
                                                                >
                                                                    {data.name}
                                                                </button>
                                                                <div className="d-flex flex-wrap gap-1 mt-1">
                                                                    {data.isVirtualOnline ? (
                                                                        <span className="badge rounded-pill" style={{ backgroundColor: '#e0f2fe', color: '#0369a1', border: '1px solid #7dd3fc', fontSize: '0.67rem' }}>
                                                                            <i className="bi bi-wifi me-1"></i>Online / Virtual
                                                                        </span>
                                                                    ) : data.isVisiting ? (
                                                                        <span className="badge rounded-pill" style={{ backgroundColor: '#fff7ed', color: '#c2410c', border: '1px solid #fdba74', fontSize: '0.67rem' }}>
                                                                            Visiting{data.deptCode ? ` • ${data.deptCode}` : ''}
                                                                        </span>
                                                                    ) : (
                                                                        <span className="badge rounded-pill" style={{ backgroundColor: '#ecfdf5', color: '#047857', border: '1px solid #a7f3d0', fontSize: '0.67rem' }}>
                                                                            Primary
                                                                        </span>
                                                                    )}
                                                                    {data.designation && (
                                                                        <span className="badge rounded-pill bg-light text-secondary border" style={{ fontSize: '0.67rem' }}>
                                                                            {data.designation}
                                                                        </span>
                                                                    )}
                                                                    {data.isScheduledToday && dailyDayName && (
                                                                        <span className="badge bg-primary bg-opacity-10 text-primary border border-primary border-opacity-25 rounded-pill" style={{ fontSize: '0.67rem' }}>
                                                                            {dailyDayName}
                                                                        </span>
                                                                    )}
                                                                </div>
                                                            </td>
                                                            <td>
                                                                <div className="d-flex flex-wrap gap-1">
                                                                    {data.anyDayCombined.map((cb, idx) => (
                                                                        <span
                                                                            key={`cb-${idx}`}
                                                                            className="badge d-inline-flex align-items-center gap-1 fw-semibold"
                                                                            style={{ backgroundColor: '#ccfbf1', color: '#0f766e', border: '1px solid #5eead4', fontSize: '0.72rem' }}
                                                                        >
                                                                            <i className="bi bi-layers-fill"></i>
                                                                            Any Day {cb.slots}-Slot • {cb.subjTag}
                                                                        </span>
                                                                    ))}
                                                                    {data.preferredTheory.map((p, i) => (
                                                                        <span
                                                                            key={`th-${i}`}
                                                                            className="badge fw-semibold"
                                                                            style={p.isBlock
                                                                                ? { backgroundColor: '#3730a3', color: '#ffffff', fontSize: '0.72rem' }
                                                                                : { backgroundColor: '#eef2ff', color: '#3730a3', border: '1px solid #c7d2fe', fontSize: '0.72rem' }}
                                                                        >
                                                                            {p.label}{p.badgeTag ? ` ${p.badgeTag}` : ''}{p.subjTag ? ` • ${p.subjTag}` : ''}{p.todayStar}
                                                                        </span>
                                                                    ))}
                                                                    {data.anyDayCombined.length === 0 && data.preferredTheory.length === 0 && (
                                                                        <span className="text-muted small">—</span>
                                                                    )}
                                                                </div>
                                                            </td>
                                                            <td>
                                                                {data.preferredLab.length > 0 ? (
                                                                    <div className="d-flex flex-wrap gap-1">
                                                                        {data.preferredLab.map((p, i) => (
                                                                            <span
                                                                                key={i}
                                                                                className="badge fw-semibold"
                                                                                style={{ backgroundColor: '#f3e8ff', color: '#6b21a8', border: '1px solid #d8b4fe', fontSize: '0.72rem' }}
                                                                            >
                                                                                {p.label}{p.badgeTag ? ` ${p.badgeTag}` : ''}{p.subjTag ? ` • ${p.subjTag}` : ''}{p.todayStar}
                                                                            </span>
                                                                        ))}
                                                                    </div>
                                                                ) : <span className="text-muted small">—</span>}
                                                            </td>
                                                            <td>
                                                                <div className="d-flex flex-wrap gap-1">
                                                                    {data.preferredAny.map((p, i) => (
                                                                        <span
                                                                            key={`any-${i}`}
                                                                            className="badge fw-semibold"
                                                                            style={{ backgroundColor: '#dcfce7', color: '#166534', border: '1px solid #86efac', fontSize: '0.72rem' }}
                                                                        >
                                                                            {p.label} (Any){p.subjTag ? ` • ${p.subjTag}` : ''}{p.todayStar}
                                                                        </span>
                                                                    ))}
                                                                    {data.unavailable.map((p, i) => (
                                                                        <span
                                                                            key={`unav-${i}`}
                                                                            className="badge fw-semibold"
                                                                            style={{ backgroundColor: '#fee2e2', color: '#991b1b', border: '1px solid #fca5a5', fontSize: '0.72rem' }}
                                                                        >
                                                                            {p.label} (Unavail){p.subjTag ? ` • ${p.subjTag}` : ''}{p.todayStar}
                                                                        </span>
                                                                    ))}
                                                                    {data.preferredAny.length === 0 && data.unavailable.length === 0 && (
                                                                        <span className="text-muted small">—</span>
                                                                    )}
                                                                </div>
                                                            </td>
                                                        </tr>
                                                    ))}
                                                    {filteredHistoryRows.length === 0 && (
                                                        <tr>
                                                            <td colSpan="4" className="text-center py-4 text-muted">
                                                                {groupedHistoryRows.length === 0
                                                                    ? 'No constraints or preferences found in this department.'
                                                                    : 'No teachers match your search/filter.'}
                                                            </td>
                                                        </tr>
                                                    )}
                                                </tbody>
                                            </table>
                                        </div>

                                        {groupedSharedRoomHistory.length > 0 && (
                                            <div className="mt-3">
                                                <h6 className="fw-bold text-dark mb-2">
                                                    <i className="bi bi-building-fill-gear text-primary me-2"></i>
                                                    Shared Rooms &amp; Labs Slot Constraints ({groupedSharedRoomHistory.length})
                                                </h6>
                                                <div className="table-responsive border rounded" style={{ maxHeight: '32vh' }}>
                                                    <table className="table table-hover align-middle mb-0" style={{ fontSize: '0.84rem' }}>
                                                        <thead className="table-light sticky-top">
                                                            <tr>
                                                                <th style={{ width: '24%' }}>Shared Room / Lab</th>
                                                                <th style={{ width: '16%' }}>Department</th>
                                                                <th style={{ width: '30%' }}>Priority Slots (This Dept)</th>
                                                                <th style={{ width: '30%' }}>Leave Free / Blocked (For Other Dept)</th>
                                                            </tr>
                                                        </thead>
                                                        <tbody>
                                                            {groupedSharedRoomHistory.map((item, idx) => (
                                                                <tr key={`${item.room_id}_${item.department_id}_${idx}`}>
                                                                    <td>
                                                                        <button
                                                                            type="button"
                                                                            className="btn btn-link p-0 fw-bold text-primary text-decoration-none text-start"
                                                                            onClick={() => {
                                                                                setActiveTab('shared_room');
                                                                                setSelectedSharedRoom(String(item.room_id));
                                                                                setViewHistory(false);
                                                                            }}
                                                                        >
                                                                            {item.room_number}
                                                                            {item.floor ? ` (${formatFloorShort(item.floor)})` : ''}
                                                                        </button>
                                                                        <div className="small text-muted">
                                                                            {item.building_name} • {item.room_type === 'lab' ? `Lab${item.lab_type ? ` (${item.lab_type})` : ''}` : 'Classroom'}
                                                                        </div>
                                                                    </td>
                                                                    <td>
                                                                        <span className="badge bg-primary bg-opacity-10 text-primary border border-primary border-opacity-25">
                                                                            {item.dept_label}
                                                                        </span>
                                                                    </td>
                                                                    <td>
                                                                        {item.preferredLabels.length > 0 ? (
                                                                            <div className="d-flex flex-wrap gap-1">
                                                                                {item.preferredLabels.map((lbl, i) => (
                                                                                    <span key={i} className="badge bg-success bg-opacity-10 text-success border border-success border-opacity-25" style={{ fontSize: '0.72rem' }}>
                                                                                        {lbl}
                                                                                    </span>
                                                                                ))}
                                                                            </div>
                                                                        ) : <span className="text-muted small">—</span>}
                                                                    </td>
                                                                    <td>
                                                                        {item.blockedLabels.length > 0 ? (
                                                                            <div className="d-flex flex-wrap gap-1">
                                                                                {item.blockedLabels.map((lbl, i) => (
                                                                                    <span key={i} className="badge bg-danger bg-opacity-10 text-danger border border-danger border-opacity-25" style={{ fontSize: '0.72rem' }}>
                                                                                        {lbl}
                                                                                    </span>
                                                                                ))}
                                                                            </div>
                                                                        ) : <span className="text-muted small">—</span>}
                                                                    </td>
                                                                </tr>
                                                            ))}
                                                        </tbody>
                                                    </table>
                                                </div>
                                            </div>
                                        )}
                                    </>
                                )}
                            </div>
                        ) : activeTab === 'shared_room' ? (
                            <div>
                                <div className="alert alert-info d-flex align-items-start mb-3 shadow-sm border-0 border-start border-4 border-info" role="alert" style={{ backgroundColor: '#eff6ff', color: '#1e3a8a' }}>
                                    <i className="bi bi-building-check fs-4 me-3 text-primary flex-shrink-0"></i>
                                    <div className="small">
                                        <strong>Shared Rooms &amp; Labs Priority Control:</strong> Yahan sirf wahi <strong>Shared Classrooms / Shared Labs</strong> dikhte hain jo is department ko assign kiye gaye hain (ya Campus Shared hain).
                                        <span className="d-block mt-1">
                                            <strong className="text-success">Priority (Green):</strong> Is department ko in time slots me is room/lab par priority milegi. &nbsp;|&nbsp;
                                            <strong className="text-danger">Leave Free for Other Dept (Red):</strong> In slots me yeh department is room me schedule nahi hoga taaki dusra department aasani se use kar sake.
                                        </span>
                                    </div>
                                </div>

                                <div className="row mb-3 align-items-end g-3">
                                    {(!selectedDepartment || selectedDepartment === 'all') && (
                                        <div className="col-md-3">
                                            <label className="form-label fw-bold mb-1">Select Department</label>
                                            <select
                                                className="form-select"
                                                value={roomDeptOverride}
                                                onChange={(e) => {
                                                    setRoomDeptOverride(e.target.value);
                                                    setSelectedSharedRoom('');
                                                }}
                                            >
                                                <option value="">-- Choose Department --</option>
                                                {departmentsList.map(d => (
                                                    <option key={d.id} value={d.id}>{d.name} ({d.short_code})</option>
                                                ))}
                                            </select>
                                        </div>
                                    )}
                                    <div className={(!selectedDepartment || selectedDepartment === 'all') ? 'col-md-4' : 'col-md-5'}>
                                        <label className="form-label fw-bold mb-1">
                                            Select Shared Classroom / Lab
                                            <span className="badge bg-secondary bg-opacity-10 text-secondary border ms-2" style={{ fontSize: '0.7rem' }}>
                                                {sharedRooms.length} Available
                                            </span>
                                        </label>
                                        <Select
                                            options={sharedRoomSelectOptions}
                                            value={selectedSharedRoomOption}
                                            onChange={(opt) => setSelectedSharedRoom(opt ? opt.value : '')}
                                            placeholder={sharedRooms.length === 0 ? 'No shared rooms assigned to this department' : '-- Search & Choose Shared Room / Lab --'}
                                            isClearable
                                            isDisabled={sharedRooms.length === 0}
                                            menuPortalTarget={typeof document !== 'undefined' ? document.body : null}
                                            styles={{
                                                menuPortal: (base) => ({ ...base, zIndex: 1090 }),
                                                menu: (base) => ({ ...base, zIndex: 1090 })
                                            }}
                                            formatOptionLabel={({ room: r }) => {
                                                const isLabR = r.room_type === 'lab';
                                                const floorS = r.floor ? formatFloorShort(r.floor) : '';
                                                return (
                                                    <div className="d-flex align-items-center justify-content-between gap-2 flex-wrap">
                                                        <div>
                                                            <i className={`bi ${isLabR ? 'bi-pc-display text-info' : 'bi-easel2 text-primary'} me-2`}></i>
                                                            <span className="fw-bold text-dark">{r.room_number}</span>
                                                            {floorS && <span className="text-muted small ms-1">({floorS})</span>}
                                                            <span className="text-muted small ms-1">• {r.building_name}</span>
                                                        </div>
                                                        <div className="d-flex align-items-center gap-1 flex-wrap">
                                                            <span className="badge rounded-pill" style={{ backgroundColor: isLabR ? '#f3e8ff' : '#eef2ff', color: isLabR ? '#6b21a8' : '#3730a3', fontSize: '0.67rem' }}>
                                                                {isLabR ? `Lab${r.lab_type ? ` · ${r.lab_type}` : ''}` : 'Classroom'}
                                                            </span>
                                                            <span className="badge rounded-pill bg-warning bg-opacity-25 text-dark" style={{ fontSize: '0.67rem' }}>
                                                                {r.shared_label}
                                                            </span>
                                                            {r.pref_count > 0 && (
                                                                <span className="badge rounded-pill bg-success text-white" style={{ fontSize: '0.66rem' }}>
                                                                    {r.pref_count} set
                                                                </span>
                                                            )}
                                                        </div>
                                                    </div>
                                                );
                                            }}
                                        />
                                    </div>
                                    {selectedSharedRoom && (
                                        <div className={(!selectedDepartment || selectedDepartment === 'all') ? 'col-md-5 text-start text-md-end' : 'col-md-7 text-start text-md-end'}>
                                            <div className="d-flex flex-wrap gap-2 justify-content-start justify-content-md-end align-items-center">
                                                <span className="badge rounded-pill px-3 py-2 bg-success bg-opacity-10 text-success border border-success border-opacity-25">
                                                    Priority Slots: {roomPrefStats.priority}
                                                </span>
                                                <span className="badge rounded-pill px-3 py-2 bg-danger bg-opacity-10 text-danger border border-danger border-opacity-25">
                                                    For Other Dept: {roomPrefStats.blocked}
                                                </span>
                                                {roomPrefStats.otherPriority > 0 && (
                                                    <span className="badge rounded-pill px-3 py-2" style={{ backgroundColor: '#fff7ed', color: '#c2410c', border: '1px solid #fdba74' }}>
                                                        Other Dept Priority: {roomPrefStats.otherPriority}
                                                    </span>
                                                )}
                                                {roomPrefStats.otherBooked > 0 && (
                                                    <span className="badge rounded-pill px-3 py-2 bg-primary bg-opacity-10 text-primary border border-primary border-opacity-25">
                                                        Other Dept Booked: {roomPrefStats.otherBooked}
                                                    </span>
                                                )}
                                                {roomPreferences.length > 0 && (
                                                    <button
                                                        type="button"
                                                        className="btn btn-sm btn-outline-danger"
                                                        onClick={handleClearRoomPreferences}
                                                        disabled={saving}
                                                    >
                                                        <i className="bi bi-eraser-fill me-1"></i>Clear Room ({roomPreferences.length})
                                                    </button>
                                                )}
                                            </div>
                                        </div>
                                    )}
                                </div>

                                {selectedSharedRoom ? (
                                    roomLoading ? (
                                        <div className="text-center py-5"><div className="spinner-border text-primary" role="status"></div></div>
                                    ) : (
                                        <>
                                            <div className="mb-3 p-2 bg-white rounded border shadow-sm">
                                                <div className="d-flex flex-wrap align-items-center justify-content-between gap-2">
                                                    <div className="d-flex flex-wrap align-items-center gap-2">
                                                        <span className="small fw-bold text-dark me-1">Click Mode:</span>
                                                        {ROOM_PAINT_MODES.map(mode => {
                                                            const active = roomPaintMode === mode.id;
                                                            return (
                                                                <button
                                                                    key={mode.id}
                                                                    type="button"
                                                                    onClick={() => setRoomPaintMode(mode.id)}
                                                                    className="btn btn-sm fw-semibold d-inline-flex align-items-center gap-1"
                                                                    title={mode.shortHint}
                                                                    style={{
                                                                        backgroundColor: active ? mode.color : mode.bgSoft,
                                                                        color: active ? '#ffffff' : mode.color,
                                                                        border: `1.5px solid ${active ? mode.color : mode.border}`
                                                                    }}
                                                                >
                                                                    <i className={`bi ${mode.icon}`}></i>
                                                                    <span>{mode.label}</span>
                                                                </button>
                                                            );
                                                        })}
                                                    </div>
                                                    {selectedSharedRoomOption?.room && (
                                                        <div className="small text-muted">
                                                            <strong>{selectedSharedRoomOption.room.room_number}</strong> • Cap: <strong>{selectedSharedRoomOption.room.capacity || 'Not set'}</strong> • Shared: <strong>{selectedSharedRoomOption.room.shared_label}</strong>
                                                        </div>
                                                    )}
                                                </div>
                                            </div>

                                            <div className="table-responsive border rounded shadow-sm" style={{ overflowX: 'auto', width: '100%' }}>
                                                <table className="table table-bordered text-center align-middle mb-0" style={{ tableLayout: 'fixed', width: '100%', minWidth: '880px' }}>
                                                    <thead className="bg-light">
                                                        <tr>
                                                            <th style={{ width: '105px' }} className="small fw-bold text-secondary">Day \ Time</th>
                                                            {timeSlots.map((slot, sIdx) => {
                                                                const breakAfter = hasBreakAfterSlot(sIdx);
                                                                return (
                                                                    <th
                                                                        key={slot.id}
                                                                        className="small px-1 py-2"
                                                                        style={{ borderRight: breakAfter ? '3px dashed #f59e0b' : undefined }}
                                                                        title={breakAfter ? 'Lunch Break follows this slot' : undefined}
                                                                    >
                                                                        <div className="fw-semibold text-dark" style={{ fontSize: '0.76rem' }}>
                                                                            {slot.start_time.slice(0, 5)}–{slot.end_time.slice(0, 5)}
                                                                        </div>
                                                                        {breakAfter && (
                                                                            <span className="badge bg-warning bg-opacity-25 text-dark mt-1" style={{ fontSize: '0.58rem' }}>
                                                                                Pre-Break
                                                                            </span>
                                                                        )}
                                                                    </th>
                                                                );
                                                            })}
                                                        </tr>
                                                    </thead>
                                                    <tbody>
                                                        {days.map(day => (
                                                            <tr key={day.id}>
                                                                <th className="bg-light text-start ps-2 small fw-bold text-dark" style={{ whiteSpace: 'nowrap' }}>{day.name}</th>
                                                                {timeSlots.map((slot, sIdx) => {
                                                                    const ownPref = roomPreferences.find(p => Number(p.day_id) === Number(day.id) && Number(p.time_slot_id) === Number(slot.id));
                                                                    const otherPref = roomOtherPrefs.find(p => Number(p.day_id) === Number(day.id) && Number(p.time_slot_id) === Number(slot.id) && p.preference_type === 'preferred');
                                                                    const slotBookingOther = roomBookings.find(b => Number(b.day_id) === Number(day.id) && Number(b.time_slot_id) === Number(slot.id) && String(b.department_id) !== String(effectiveRoomDeptId));
                                                                    const slotBookingOwn = roomBookings.find(b => Number(b.day_id) === Number(day.id) && Number(b.time_slot_id) === Number(slot.id) && String(b.department_id) === String(effectiveRoomDeptId));
                                                                    const breakAfter = hasBreakAfterSlot(sIdx);

                                                                    let bgClass = 'bg-white text-muted';
                                                                    let styleObj = {
                                                                        cursor: 'pointer',
                                                                        userSelect: 'none',
                                                                        padding: '6px 4px',
                                                                        height: '52px',
                                                                        verticalAlign: 'middle',
                                                                        borderRight: breakAfter ? '3px dashed #f59e0b' : undefined
                                                                    };
                                                                    let titleText = 'Flexible';
                                                                    let subText = null;

                                                                    if (ownPref?.preference_type === 'preferred') {
                                                                        bgClass = 'bg-success text-white fw-bold';
                                                                        titleText = 'Priority';
                                                                    } else if (ownPref?.preference_type === 'unavailable') {
                                                                        bgClass = 'bg-danger text-white fw-bold';
                                                                        titleText = 'For Other Dept';
                                                                    } else if (otherPref) {
                                                                        bgClass = 'fw-semibold';
                                                                        styleObj = { ...styleObj, backgroundColor: '#fff7ed', color: '#c2410c' };
                                                                        titleText = `${otherPref.department_short_code || 'Other'} Priority`;
                                                                    } else if (slotBookingOther) {
                                                                        bgClass = 'fw-semibold';
                                                                        styleObj = { ...styleObj, backgroundColor: '#eff6ff', color: '#1d4ed8' };
                                                                        titleText = `${slotBookingOther.department_short_code || 'Other'} Booked`;
                                                                        subText = `${slotBookingOther.semester || ''} ${slotBookingOther.program_name || ''}`.trim();
                                                                    } else {
                                                                        titleText = '—';
                                                                    }

                                                                    if (slotBookingOwn && ownPref) {
                                                                        subText = `Booked (${slotBookingOwn.subject_code || 'Own'})`;
                                                                    } else if (!subText && slotBookingOwn) {
                                                                        subText = `${slotBookingOwn.subject_code || 'Booked'}`;
                                                                    } else if (ownPref && otherPref) {
                                                                        subText = `${otherPref.department_short_code || 'Other'} Prio`;
                                                                    }

                                                                    const tooltipParts = [`${day.name} (${slot.start_time.slice(0, 5)}-${slot.end_time.slice(0, 5)})`];
                                                                    if (ownPref) tooltipParts.push(ownPref.preference_type === 'preferred' ? 'This Dept Priority' : 'Blocked / Leave Free for Other Dept');
                                                                    if (otherPref) tooltipParts.push(`${otherPref.department_name || otherPref.department_short_code} marked Priority here`);
                                                                    if (slotBookingOther) tooltipParts.push(`Active Booking: ${slotBookingOther.department_short_code || ''} ${slotBookingOther.semester || ''} ${slotBookingOther.program_name || ''} (${slotBookingOther.subject_code || ''})`);
                                                                    if (slotBookingOwn) tooltipParts.push(`Your Class Booked: ${slotBookingOwn.semester || ''} ${slotBookingOwn.program_name || ''} (${slotBookingOwn.subject_code || ''})`);

                                                                    return (
                                                                        <td
                                                                            key={slot.id}
                                                                            className={bgClass}
                                                                            style={styleObj}
                                                                            onClick={() => handleRoomCellClick(day.id, slot)}
                                                                            title={tooltipParts.join(' | ')}
                                                                        >
                                                                            <div className="text-truncate mx-auto" style={{ fontSize: titleText === '—' ? '0.85rem' : '0.73rem', opacity: titleText === '—' ? 0.35 : 1 }}>
                                                                                {titleText}
                                                                            </div>
                                                                            {subText && (
                                                                                <div className="text-truncate mx-auto" style={{ fontSize: '0.62rem', opacity: 0.85 }}>
                                                                                    {subText}
                                                                                </div>
                                                                            )}
                                                                        </td>
                                                                    );
                                                                })}
                                                            </tr>
                                                        ))}
                                                    </tbody>
                                                </table>
                                            </div>
                                        </>
                                    )
                                ) : (
                                    <div className="text-center py-5 bg-light rounded text-muted">
                                        <i className="bi bi-building-fill-gear fs-1 d-block mb-3"></i>
                                        <h5>{sharedRooms.length === 0 ? 'No shared classrooms or labs found for this department' : 'Select a shared room or lab to configure time slots'}</h5>
                                        <p className="small mb-0">
                                            {sharedRooms.length === 0
                                                ? 'Assign 2+ departments (or mark a room Shared) in Rooms & Labs to manage shared time slots here.'
                                                : 'Choose a room from the dropdown above to set Priority slots or leave slots free for other departments.'}
                                        </p>
                                    </div>
                                )}
                            </div>
                        ) : (
                            <div>
                                <div className="alert alert-warning d-flex align-items-center mb-3 shadow-sm border-0 border-start border-4 border-warning" role="alert" style={{ backgroundColor: '#fff3cd', color: '#664d03' }}>
                                    <i className="bi bi-exclamation-triangle-fill fs-4 me-3 text-warning flex-shrink-0"></i>
                                    <div>
                                        <strong>Note: </strong>
                                        <span>Only 3–4 teachers per department can mark themselves as unavailable. If too many mark unavailable in the same slot, it can cause scheduling issues.</span>
                                    </div>
                                </div>
                                <div className="row mb-3 align-items-end g-3">
                                    <div className="col-md-5">
                                        <div className="d-flex justify-content-between align-items-center mb-1">
                                            <label className="form-label fw-bold mb-0">
                                                Select Teacher
                                                {Array.isArray(dailyTeacherIds) && (
                                                    <span className="badge bg-primary bg-opacity-10 text-primary border border-primary border-opacity-25 ms-2" style={{ fontSize: '0.72rem' }}>
                                                        {dailyDayName ? `${dailyDayName} Classes: ` : 'Scheduled Today: '}{visibleTeachers.length}
                                                    </span>
                                                )}
                                            </label>
                                        </div>
                                        <Select
                                            options={teacherSelectOptions}
                                            value={selectedTeacherOption}
                                            onChange={(opt) => setSelectedTeacher(opt ? opt.value : '')}
                                            placeholder={visibleTeachers.length === 0 ? `No teachers scheduled on ${dailyDayName || 'this day'}` : '-- Search & Choose a Teacher --'}
                                            isClearable
                                            isDisabled={visibleTeachers.length === 0}
                                            menuPortalTarget={typeof document !== 'undefined' ? document.body : null}
                                            styles={{
                                                menuPortal: (base) => ({ ...base, zIndex: 1090 }),
                                                menu: (base) => ({ ...base, zIndex: 1090 }),
                                                option: (base, state) => {
                                                    const tObj = state.data?.teacher;
                                                    const isOnlinePh = Boolean(tObj?.is_virtual_online);
                                                    const isPrim = tObj?.is_primary_dept !== false;
                                                    return {
                                                        ...base,
                                                        backgroundColor: state.isSelected
                                                            ? (isOnlinePh ? '#dbeafe' : (isPrim ? '#dcfce7' : '#ffedd5'))
                                                            : state.isFocused
                                                                ? (isOnlinePh ? '#eff6ff' : (isPrim ? '#f0fdf4' : '#fff7ed'))
                                                                : (isOnlinePh ? '#f8fafc' : (isPrim ? '#ffffff' : '#fffaf5')),
                                                        color: '#0f172a',
                                                        borderLeft: isOnlinePh ? '4px solid #0284c7' : (isPrim ? '4px solid #16a34a' : '4px solid #ea580c'),
                                                        padding: '8px 12px'
                                                    };
                                                }
                                            }}
                                            formatOptionLabel={({ teacher: t }) => {
                                                const isOnlinePh = Boolean(t.is_virtual_online);
                                                const isPrim = t.is_primary_dept !== false;
                                                return (
                                                    <div className="d-flex align-items-center justify-content-between gap-2 flex-wrap">
                                                        <div>
                                                            <span className="fw-semibold" style={{ color: isOnlinePh ? '#0369a1' : (isPrim ? '#065f46' : '#9a3412') }}>
                                                                {isOnlinePh ? 'Online (Virtual / MOOC Courses)' : t.full_name}
                                                            </span>
                                                            {!isOnlinePh && t.short_name && <span className="text-muted small ms-1">({t.short_name})</span>}
                                                        </div>
                                                        <div className="d-flex align-items-center gap-1">
                                                            <span
                                                                className="badge rounded-pill"
                                                                style={{
                                                                    backgroundColor: isOnlinePh ? '#e0f2fe' : (isPrim ? '#ecfdf5' : '#fff7ed'),
                                                                    color: isOnlinePh ? '#0369a1' : (isPrim ? '#047857' : '#c2410c'),
                                                                    border: isOnlinePh ? '1px solid #7dd3fc' : (isPrim ? '1px solid #a7f3d0' : '1px solid #fdba74'),
                                                                    fontSize: '0.68rem'
                                                                }}
                                                            >
                                                                {isOnlinePh
                                                                    ? 'Virtual / MOOC'
                                                                    : (isPrim ? `Primary${t.department_code ? ` • ${t.department_code}` : ''}` : `Visiting • ${t.department_code || t.department_name || 'Other Dept'}`)}
                                                            </span>
                                                            <span className="badge bg-light text-secondary border" style={{ fontSize: '0.68rem' }}>
                                                                {t.designation || 'Faculty'}
                                                            </span>
                                                        </div>
                                                    </div>
                                                );
                                            }}
                                        />
                                        <div className="d-flex flex-wrap gap-3 mt-1 small" style={{ fontSize: '0.73rem' }}>
                                            <span><span className="badge rounded-pill" style={{ backgroundColor: '#ecfdf5', color: '#047857', border: '1px solid #a7f3d0' }}>Primary</span> This Dept</span>
                                            <span><span className="badge rounded-pill" style={{ backgroundColor: '#fff7ed', color: '#c2410c', border: '1px solid #fdba74' }}>Visiting</span> Other Dept</span>
                                            <span><span className="badge rounded-pill" style={{ backgroundColor: '#e0f2fe', color: '#0369a1', border: '1px solid #7dd3fc' }}>Online</span> MOOC / Virtual</span>
                                        </div>
                                    </div>
                                    {selectedTeacher && (
                                        <div className="col-md-7 text-start text-md-end">
                                            <div className="d-flex flex-wrap gap-2 justify-content-start justify-content-md-end align-items-center">
                                                {(visibleAllocations.length === 0 || workloadSummary.hasTheory || prefCounts.theory > 0) && (
                                                    <span className="badge rounded-pill px-3 py-2" style={{ backgroundColor: '#eef2ff', color: '#4f46e5', border: '1px solid #c7d2fe' }}>
                                                        Theory Pref: {prefCounts.theory}
                                                    </span>
                                                )}
                                                {(visibleAllocations.length === 0 || workloadSummary.hasLab || prefCounts.labSlots > 0) && (
                                                    <span className="badge rounded-pill px-3 py-2" style={{ backgroundColor: '#f3e8ff', color: '#7c3aed', border: '1px solid #d8b4fe' }}>
                                                        Lab Pref (Slots): {prefCounts.labSlots}
                                                    </span>
                                                )}
                                                {prefCounts.general > 0 && (
                                                    <span className="badge rounded-pill px-3 py-2 bg-success bg-opacity-10 text-success border border-success border-opacity-25">
                                                        Any: {prefCounts.general}
                                                    </span>
                                                )}
                                                <span className="badge rounded-pill px-3 py-2 bg-danger bg-opacity-10 text-danger border border-danger border-opacity-25">
                                                    Unavailable: {prefCounts.unavailable}
                                                </span>
                                                {clearableCount > 0 && (
                                                    <button
                                                        type="button"
                                                        className="btn btn-sm btn-outline-danger"
                                                        onClick={() => handleClearPreferences(false)}
                                                        disabled={saving}
                                                        title="Clear marked preferences & unavailable slots immediately"
                                                    >
                                                        <i className="bi bi-eraser-fill me-1"></i>
                                                        {selectedTarget
                                                            ? `Clear Card (${clearableCount})`
                                                            : dailyDayObj
                                                                ? `Clear ${dailyDayObj.name} (${clearableCount})`
                                                                : `Clear All (${clearableCount})`}
                                                    </button>
                                                )}
                                                {preferences.length > clearableCount && (
                                                    <button
                                                        type="button"
                                                        className="btn btn-sm btn-outline-secondary"
                                                        onClick={() => handleClearPreferences(true)}
                                                        disabled={saving}
                                                        title="Clear every preference for this teacher across all days & subjects"
                                                    >
                                                        <i className="bi bi-trash me-1"></i>Clear All ({preferences.length})
                                                    </button>
                                                )}
                                            </div>
                                        </div>
                                    )}
                                </div>

                                {selectedTeacher ? (
                                    <>
                                        <div className="mb-3 p-3 bg-light rounded border">
                                            <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-2">
                                                <div>
                                                    <h6 className="mb-0 text-primary">
                                                        <i className="bi bi-briefcase me-2"></i>
                                                        {dailyDayObj ? `${dailyDayObj.name}'s Assigned Classes` : 'Assigned Workload / Subjects'}
                                                    </h6>
                                                    <div className="text-muted" style={{ fontSize: '0.74rem' }}>
                                                        Click any subject card below to set timing specifically for that subject &amp; batch (or use <strong>All Subjects</strong> for general timing).
                                                    </div>
                                                </div>
                                                {selectedTarget ? (
                                                    <button
                                                        type="button"
                                                        className="btn btn-sm btn-outline-primary"
                                                        onClick={() => setSelectedTarget(null)}
                                                    >
                                                        <i className="bi bi-layers me-1"></i>Switch to All Subjects
                                                    </button>
                                                ) : (
                                                    workloadSummary.hasTheory && workloadSummary.hasLab && (
                                                        <span className="badge bg-info bg-opacity-10 text-primary border border-primary border-opacity-25">
                                                            <i className="bi bi-info-circle me-1"></i>Teaches both Theory &amp; Lab — set separately or per subject
                                                        </span>
                                                    )
                                                )}
                                            </div>
                                            {visibleAllocations.length === 0 ? (
                                                <div className="text-muted small">
                                                    No subjects directly assigned to {selectedTeacherOption?.teacher?.is_virtual_online ? 'Online placeholder' : 'this teacher'}{dailyDayObj ? ` on ${dailyDayObj.name}` : ' yet'}.
                                                    {selectedTeacherOption?.teacher?.is_virtual_online && ' You can set general timing below via All Subjects, or pick a faculty-assigned Online/MOOC subject below.'}
                                                </div>
                                            ) : (
                                                <div className="d-flex flex-wrap gap-2">
                                                    <button
                                                        type="button"
                                                        onClick={() => setSelectedTarget(null)}
                                                        className={`btn btn-sm text-start border p-2 ${!selectedTarget ? 'border-primary border-2 shadow-sm' : 'bg-white'}`}
                                                        style={{
                                                            minWidth: '170px',
                                                            backgroundColor: !selectedTarget ? '#eff6ff' : '#ffffff'
                                                        }}
                                                    >
                                                        <div className="fw-bold text-primary d-flex align-items-center justify-content-between gap-1">
                                                            <span><i className="bi bi-grid-3x3-gap me-1"></i>All Subjects</span>
                                                            {!selectedTarget && <i className="bi bi-check-circle-fill text-primary"></i>}
                                                        </div>
                                                        <div className="small text-muted mt-1">General timing for any class</div>
                                                        <div className="mt-1">
                                                            <span className="badge bg-secondary bg-opacity-10 text-secondary border">
                                                                {preferences.filter(p => !p.subject_id && (!dailyDayObj || Number(p.day_id) === Number(dailyDayObj.id))).length} slot(s)
                                                            </span>
                                                        </div>
                                                    </button>
                                                    {visibleAllocations.map(alloc => {
                                                        const aType = String(alloc.allocation_type || '').toLowerCase();
                                                        const isLabType = aType === 'lab';
                                                        const badgeBg = isLabType ? '#7c3aed' : (aType === 'theory' ? '#4f46e5' : '#0f766e');
                                                        const secStr = String(alloc.section_name || '').trim();
                                                        const showSec = secStr && !(Number(alloc.total_sections) === 1 && secStr.toUpperCase() === 'A');
                                                        const isMoocSubj = Boolean(
                                                            Number(alloc.is_nptel) === 1 ||
                                                            (alloc.nptel_mode && alloc.nptel_mode !== 'NONE') ||
                                                            /nptel|mooc|swayam/i.test(`${alloc.subject_name || ''} ${alloc.subject_code || ''}`)
                                                        );
                                                        const isCardOnline = Boolean(
                                                            selectedTeacherOption?.teacher?.is_virtual_online ||
                                                            Number(alloc.is_online) === 1 ||
                                                            String(alloc.section_mode || '').toLowerCase() === 'online'
                                                        );
                                                        const isSelectedCard = selectedTarget &&
                                                            Number(selectedTarget.subject_id) === Number(alloc.subject_id) &&
                                                            Number(selectedTarget.section_id) === Number(alloc.section_id) &&
                                                            String(selectedTarget.allocation_type || '') === aType;
                                                        const cardPrefCount = preferences.filter(p => {
                                                            if (dailyDayObj && Number(p.day_id) !== Number(dailyDayObj.id)) return false;
                                                            const sameSec = Number(p.subject_id || 0) === Number(alloc.subject_id) &&
                                                                Number(p.section_id || 0) === Number(alloc.section_id);
                                                            if (!sameSec) return false;
                                                            if (isLabType) return ['preferred_lab', 'preferred_lab_1slot', 'unavailable'].includes(p.preference_type);
                                                            return ['preferred_theory', 'preferred_theory_block', 'preferred', 'unavailable'].includes(p.preference_type);
                                                        }).length;

                                                        return (
                                                            <button
                                                                type="button"
                                                                key={alloc.id}
                                                                onClick={() => {
                                                                    if (isSelectedCard) {
                                                                        setSelectedTarget(null);
                                                                    } else {
                                                                        setSelectedTarget({
                                                                            allocation_id: alloc.id,
                                                                            subject_id: alloc.subject_id,
                                                                            section_id: alloc.section_id,
                                                                            subject_code: alloc.subject_code,
                                                                            subject_name: alloc.subject_name,
                                                                            program_name: alloc.program_name,
                                                                            semester: alloc.semester,
                                                                            section_name: alloc.section_name,
                                                                            section_mode: alloc.section_mode,
                                                                            total_sections: alloc.total_sections,
                                                                            weekly_lectures: Number(alloc.weekly_lectures || (Number(alloc.l_credit || 0) + Number(alloc.t_credit || 0)) || 0),
                                                                            combined_theory_slots: Number(alloc.combined_theory_slots || 0),
                                                                            is_online: Number(alloc.is_online || 0),
                                                                            is_mooc: isMoocSubj,
                                                                            allocation_type: aType
                                                                        });
                                                                        setPaintMode(isLabType ? 'preferred_lab' : 'preferred_theory');
                                                                    }
                                                                }}
                                                                className={`btn btn-sm text-start border p-2 ${isSelectedCard ? 'border-2 shadow-sm' : 'bg-white'}`}
                                                                style={{
                                                                    minWidth: '210px',
                                                                    borderColor: isSelectedCard ? badgeBg : undefined,
                                                                    backgroundColor: isSelectedCard ? (isLabType ? '#faf5ff' : '#eef2ff') : '#ffffff'
                                                                }}
                                                            >
                                                                <div className="fw-bold text-dark d-flex align-items-center justify-content-between gap-2">
                                                                    <span>{alloc.subject_name} <span className="text-muted small">({alloc.subject_code})</span></span>
                                                                    {isSelectedCard && <i className="bi bi-check-circle-fill" style={{ color: badgeBg }}></i>}
                                                                </div>
                                                                <div className="small mt-1 text-primary">
                                                                    <i className="bi bi-mortarboard me-1"></i>
                                                                    {alloc.program_name} ({alloc.semester}){showSec ? ` - Sec ${secStr}` : ''}
                                                                </div>
                                                                <div className="small text-muted mt-1 d-flex align-items-center justify-content-between gap-1 flex-wrap">
                                                                    <div className="d-flex align-items-center gap-1 flex-wrap">
                                                                        <span className="badge text-white" style={{ backgroundColor: badgeBg }}>
                                                                            {aType === 'lab' ? 'LAB' : (alloc.allocation_type || '').toUpperCase()}
                                                                        </span>
                                                                        {isCardOnline && (
                                                                            <span className="badge rounded-pill" style={{ backgroundColor: '#e0f2fe', color: '#0369a1', border: '1px solid #7dd3fc', fontSize: '0.64rem' }}>
                                                                                <i className="bi bi-wifi me-1"></i>ONLINE
                                                                            </span>
                                                                        )}
                                                                        {isMoocSubj && (
                                                                            <span className="badge rounded-pill" style={{ backgroundColor: '#fef3c7', color: '#92400e', border: '1px solid #fcd34d', fontSize: '0.64rem' }}>
                                                                                MOOC/NPTEL
                                                                            </span>
                                                                        )}
                                                                    </div>
                                                                    <div className="d-flex align-items-center gap-1">
                                                                        {!isLabType && Number(alloc.combined_theory_slots || 0) >= 2 && (
                                                                            <span
                                                                                className="badge rounded-pill"
                                                                                style={{ backgroundColor: '#ccfbf1', color: '#0f766e', border: '1px solid #5eead4', fontSize: '0.65rem' }}
                                                                            >
                                                                                Any-Day {alloc.combined_theory_slots}-Slot
                                                                            </span>
                                                                        )}
                                                                        {cardPrefCount > 0 && (
                                                                            <span className="badge rounded-pill" style={{ backgroundColor: badgeBg, color: '#fff', fontSize: '0.66rem' }}>
                                                                                {cardPrefCount} slot{cardPrefCount > 1 ? 's' : ''}
                                                                            </span>
                                                                        )}
                                                                    </div>
                                                                </div>
                                                            </button>
                                                        );
                                                    })}
                                                </div>
                                            )}

                                            {selectedTeacherOption?.teacher?.is_virtual_online && deptOnlineAllocs.length > 0 && (
                                                <div className="mt-2 pt-2 border-top">
                                                    <div className="small fw-semibold text-info-emphasis mb-1">
                                                        <i className="bi bi-wifi me-1"></i>Other Faculty Online / MOOC Subjects in Department ({deptOnlineAllocs.length}) — click to configure that teacher&apos;s slot:
                                                    </div>
                                                    <div className="d-flex flex-wrap gap-1">
                                                        {deptOnlineAllocs.map(oa => (
                                                            <button
                                                                key={`oa-${oa.id}`}
                                                                type="button"
                                                                className="btn btn-sm py-1 px-2 border bg-white text-start"
                                                                style={{ fontSize: '0.73rem', borderColor: '#7dd3fc' }}
                                                                onClick={() => {
                                                                    setSelectedTeacher(String(oa.teacher_id));
                                                                }}
                                                                title={`Jump to ${oa.teacher_name} (${oa.subject_code})`}
                                                            >
                                                                <span className="fw-bold text-dark">{oa.subject_code}</span>
                                                                <span className="text-muted ms-1">• {oa.program_name} ({oa.semester})</span>
                                                                <span className="badge ms-1" style={{ backgroundColor: '#e0f2fe', color: '#0369a1' }}>{oa.teacher_name}</span>
                                                            </button>
                                                        ))}
                                                    </div>
                                                </div>
                                            )}

                                            {/* Quick "Online Mode & Run Together (Any Day)" bar for selected Subject */}
                                            {selectedTarget && selectedTarget.allocation_id && (
                                                <div className="mt-2 pt-2 border-top d-flex flex-column gap-2">
                                                    {(!selectedTeacherOption?.teacher?.is_virtual_online || selectedTarget.is_mooc || String(selectedTarget.section_mode || '').toLowerCase() === 'online' || Number(selectedTarget.is_online) === 1) && (
                                                        <div
                                                            className="d-flex flex-wrap align-items-center justify-content-between gap-2 px-2 py-2 rounded"
                                                            style={{ backgroundColor: '#f0f9ff', border: '1px solid #bae6fd' }}
                                                        >
                                                            <div className="d-flex align-items-center gap-2 small flex-wrap">
                                                                <span className="badge rounded-pill" style={{ backgroundColor: '#0284c7', color: '#fff' }}>
                                                                    <i className="bi bi-wifi me-1"></i>Online / MOOC Timing
                                                                </span>
                                                                <span className="text-dark fw-semibold">{selectedTarget.subject_code}:</span>
                                                                <span className="text-muted" style={{ fontSize: '0.76rem' }}>
                                                                    Click any slot in the grid below (e.g. <strong>09:30–10:20</strong>) to schedule this Online/MOOC class at your exact preferred time instead of afternoon.
                                                                </span>
                                                            </div>
                                                            {!selectedTeacherOption?.teacher?.is_virtual_online && String(selectedTarget.section_mode || '').toLowerCase() !== 'online' && (
                                                                <div className="d-inline-flex align-items-center gap-1">
                                                                    <button
                                                                        type="button"
                                                                        disabled={togglingCombined}
                                                                        onClick={() => handleToggleOnlineMode(selectedTarget.allocation_id, 0)}
                                                                        className={`btn btn-sm py-1 px-2 fw-semibold ${Number(selectedTarget.is_online) !== 1 ? 'text-white shadow-sm' : 'bg-white text-dark border'}`}
                                                                        style={Number(selectedTarget.is_online) !== 1 ? { backgroundColor: '#475569', fontSize: '0.74rem' } : { fontSize: '0.74rem' }}
                                                                    >
                                                                        Offline (Room)
                                                                    </button>
                                                                    <button
                                                                        type="button"
                                                                        disabled={togglingCombined}
                                                                        onClick={() => handleToggleOnlineMode(selectedTarget.allocation_id, 1)}
                                                                        className={`btn btn-sm py-1 px-2 fw-semibold ${Number(selectedTarget.is_online) === 1 ? 'text-white shadow-sm' : 'bg-white text-dark border'}`}
                                                                        style={Number(selectedTarget.is_online) === 1 ? { backgroundColor: '#0284c7', fontSize: '0.74rem' } : { fontSize: '0.74rem' }}
                                                                    >
                                                                        <i className="bi bi-wifi me-1"></i>Online (No Room)
                                                                    </button>
                                                                </div>
                                                            )}
                                                        </div>
                                                    )}
                                                    {String(selectedTarget.allocation_type || '').toLowerCase() !== 'lab' && (
                                                        <div
                                                            className="d-flex flex-wrap align-items-center justify-content-between gap-2 px-2 py-2 rounded"
                                                            style={{ backgroundColor: '#f0fdfa', border: '1px solid #99f6e4' }}
                                                        >
                                                            <div className="d-flex align-items-center gap-2 small">
                                                                <span className="badge rounded-pill" style={{ backgroundColor: '#0f766e', color: '#fff' }}>
                                                                    <i className="bi bi-layers-fill me-1"></i>Run Together (Any Day)
                                                                </span>
                                                                <span className="text-dark fw-semibold">
                                                                    {selectedTarget.subject_code}:
                                                                </span>
                                                                <span className="text-muted" style={{ fontSize: '0.76rem' }}>
                                                                    Schedule consecutive slots on whichever day is best free (no fixed day/slot needed).
                                                                </span>
                                                            </div>
                                                            <div className="d-inline-flex align-items-center gap-1">
                                                                {[
                                                                    { val: 0, label: 'Off (1/Day Spread)' },
                                                                    { val: 2, label: '2 Slots Together (Any Day)' },
                                                                    { val: 3, label: '3 Slots Together (Any Day)' }
                                                                ].map(opt => {
                                                                    const curCombined = Number(selectedTarget.combined_theory_slots || 0);
                                                                    const isActive = curCombined === opt.val;
                                                                    return (
                                                                        <button
                                                                            key={opt.val}
                                                                            type="button"
                                                                            disabled={togglingCombined}
                                                                            onClick={() => handleToggleAnyDayCombined(selectedTarget.allocation_id, opt.val)}
                                                                            className={`btn btn-sm py-1 px-2 fw-semibold ${isActive ? 'text-white shadow-sm' : 'bg-white text-dark border'}`}
                                                                            style={isActive
                                                                                ? { backgroundColor: opt.val === 0 ? '#475569' : '#0f766e', fontSize: '0.75rem' }
                                                                                : { fontSize: '0.75rem' }}
                                                                        >
                                                                            {isActive && opt.val >= 2 && <i className="bi bi-check-circle-fill me-1"></i>}
                                                                            {opt.label}
                                                                        </button>
                                                                    );
                                                                })}
                                                            </div>
                                                        </div>
                                                    )}
                                                </div>
                                            )}
                                        </div>

                                        {/* Paint Mode Selector */}
                                        <div className="mb-3 p-2 px-3 bg-white rounded border">
                                            <div className="d-flex flex-wrap align-items-center justify-content-between gap-2">
                                                <div className="d-flex flex-wrap gap-2 align-items-center">
                                                    <span className="small fw-bold text-muted me-1">Click Mode:</span>
                                                    {selectedTarget && (
                                                        <span
                                                            className="badge rounded-pill px-2 py-1"
                                                            style={{
                                                                backgroundColor: String(selectedTarget.allocation_type) === 'lab' ? '#f3e8ff' : '#eef2ff',
                                                                color: String(selectedTarget.allocation_type) === 'lab' ? '#6b21a8' : '#3730a3',
                                                                border: String(selectedTarget.allocation_type) === 'lab' ? '1px solid #d8b4fe' : '1px solid #c7d2fe',
                                                                fontSize: '0.72rem'
                                                            }}
                                                        >
                                                            {selectedTarget.subject_code}{!(Number(selectedTarget.total_sections) === 1 && String(selectedTarget.section_name || '').toUpperCase() === 'A') && selectedTarget.section_name ? ` • ${selectedTarget.section_name}` : ''}
                                                        </span>
                                                    )}
                                                    {availablePaintModes.map(mode => {
                                                        const isActive = paintMode === mode.id;
                                                        return (
                                                            <button
                                                                key={mode.id}
                                                                type="button"
                                                                onClick={() => setPaintMode(mode.id)}
                                                                className="btn btn-sm d-inline-flex align-items-center gap-1 fw-semibold"
                                                                style={{
                                                                    backgroundColor: isActive ? mode.color : mode.bgSoft,
                                                                    color: isActive ? '#ffffff' : mode.color,
                                                                    border: `1.5px solid ${isActive ? mode.color : mode.border}`,
                                                                    boxShadow: isActive ? '0 2px 6px rgba(0,0,0,0.12)' : 'none'
                                                                }}
                                                                title={mode.shortHint}
                                                            >
                                                                <i className={`bi ${mode.icon}`}></i>
                                                                <span>{mode.label}</span>
                                                            </button>
                                                        );
                                                    })}
                                                </div>
                                                {paintMode === 'preferred_theory' && (
                                                    <div className="d-inline-flex align-items-center gap-1 bg-light border rounded px-2 py-1">
                                                        <span className="small fw-semibold text-muted me-1">Theory Span:</span>
                                                        {[
                                                            { val: 1, label: '1 Slot (Spread)' },
                                                            { val: 2, label: '2 Slots Together' },
                                                            { val: 3, label: '3 Slots Together' }
                                                        ].map(opt => {
                                                            const isSpanActive = theorySlotSpan === opt.val;
                                                            const isCreditMatch = selectedTarget?.weekly_lectures === opt.val && opt.val >= 2;
                                                            return (
                                                                <button
                                                                    key={opt.val}
                                                                    type="button"
                                                                    onClick={() => setTheorySlotSpan(opt.val)}
                                                                    className={`btn btn-xs py-0 px-2 fw-semibold ${isSpanActive ? 'text-white' : 'text-dark bg-white border'}`}
                                                                    style={isSpanActive ? { backgroundColor: opt.val >= 2 ? '#3730a3' : '#4f46e5', fontSize: '0.75rem' } : { fontSize: '0.75rem' }}
                                                                    title={opt.val === 1 ? 'Normal 1 lecture per day across different days' : `Schedule ${opt.val} consecutive lectures of this subject together on the SAME day`}
                                                                >
                                                                    {opt.label}{isCreditMatch ? ' ★' : ''}
                                                                </button>
                                                            );
                                                        })}
                                                    </div>
                                                )}
                                                {paintMode === 'preferred_lab' && (
                                                    <div className="d-inline-flex align-items-center gap-1 bg-light border rounded px-2 py-1">
                                                        <span className="small fw-semibold text-muted me-1">Lab Span:</span>
                                                        <button
                                                            type="button"
                                                            onClick={() => setLabSlotSpan(2)}
                                                            className={`btn btn-xs py-0 px-2 fw-semibold ${labSlotSpan === 2 ? 'text-white' : 'text-dark bg-white border'}`}
                                                            style={labSlotSpan === 2 ? { backgroundColor: '#7c3aed', fontSize: '0.75rem' } : { fontSize: '0.75rem' }}
                                                        >
                                                            2 Slots
                                                        </button>
                                                        <button
                                                            type="button"
                                                            onClick={() => setLabSlotSpan(1)}
                                                            className={`btn btn-xs py-0 px-2 fw-semibold ${labSlotSpan === 1 ? 'text-white' : 'text-dark bg-white border'}`}
                                                            style={labSlotSpan === 1 ? { backgroundColor: '#7c3aed', fontSize: '0.75rem' } : { fontSize: '0.75rem' }}
                                                        >
                                                            1 Slot Only
                                                        </button>
                                                    </div>
                                                )}
                                            </div>
                                            {paintMode === 'preferred_theory' && theorySlotSpan >= 2 && (
                                                <div className="mt-2 pt-2 border-top small text-primary d-flex align-items-center gap-2" style={{ fontSize: '0.76rem' }}>
                                                    <i className="bi bi-layers-fill"></i>
                                                    <span>
                                                        <strong>Combined Same-Day Mode ({theorySlotSpan} Slots):</strong> Clicking any slot selects {theorySlotSpan} consecutive periods on that same day so all credits run in one sitting instead of separate days.
                                                    </span>
                                                </div>
                                            )}
                                        </div>

                                        <div className="table-responsive border rounded shadow-sm" style={{ overflowX: 'auto', width: '100%' }}>
                                            <table className="table table-bordered text-center align-middle mb-0" style={{ tableLayout: 'fixed', width: '100%', minWidth: '880px' }}>
                                                <thead className="bg-light">
                                                    <tr>
                                                        <th style={{ width: '105px' }} className="small fw-bold text-secondary">Day \ Time</th>
                                                        {timeSlots.map((slot, sIdx) => {
                                                            const breakAfter = hasBreakAfterSlot(sIdx);
                                                            return (
                                                                <th
                                                                    key={slot.id}
                                                                    className="small px-1 py-2"
                                                                    style={{
                                                                        borderRight: breakAfter ? '3px dashed #f59e0b' : undefined,
                                                                        backgroundColor: scheduledTodaySlotIds.has(Number(slot.id)) ? '#eff6ff' : undefined
                                                                    }}
                                                                    title={breakAfter ? 'Lunch Break follows this slot — Labs do not cross break' : undefined}
                                                                >
                                                                    <div className="fw-semibold text-dark" style={{ fontSize: '0.76rem' }}>
                                                                        {slot.start_time.slice(0, 5)}–{slot.end_time.slice(0, 5)}
                                                                    </div>
                                                                    {scheduledTodaySlotIds.has(Number(slot.id)) && (
                                                                        <span className="badge bg-primary bg-opacity-10 text-primary border border-primary border-opacity-25 mt-1 me-1" style={{ fontSize: '0.56rem' }}>
                                                                            Class Now
                                                                        </span>
                                                                    )}
                                                                    {breakAfter && (
                                                                        <span className="badge bg-warning bg-opacity-25 text-dark mt-1" style={{ fontSize: '0.58rem' }}>
                                                                            Pre-Break
                                                                        </span>
                                                                    )}
                                                                </th>
                                                            );
                                                        })}
                                                    </tr>
                                                </thead>
                                                <tbody onMouseLeave={() => setHoveredCell(null)}>
                                                    {visibleDays.map(day => (
                                                        <tr key={day.id}>
                                                            <th className="bg-light text-start ps-2 small fw-bold text-dark" style={{ whiteSpace: 'nowrap' }}>{day.name}</th>
                                                            {timeSlots.map((slot, sIdx) => {
                                                                const pref = preferences.find(p => p.day_id === day.id && p.time_slot_id === slot.id);
                                                                const cellAppearance = getCellStyle(day.id, slot.id);
                                                                const cellLabel = getCellLabel(day.id, slot.id);
                                                                const breakAfter = hasBreakAfterSlot(sIdx);
                                                                return (
                                                                    <td
                                                                        key={slot.id}
                                                                        className={cellAppearance.className}
                                                                        onClick={() => handleCellClick(day.id, slot)}
                                                                        onMouseEnter={() => setHoveredCell({ dayId: day.id, slotId: slot.id })}
                                                                        title={getPrefTooltip(day.name, slot, pref)}
                                                                        style={{
                                                                            ...cellAppearance.style,
                                                                            borderRight: breakAfter ? '3px dashed #f59e0b' : undefined
                                                                        }}
                                                                    >
                                                                        <div
                                                                            className="text-truncate mx-auto"
                                                                            style={{
                                                                                fontSize: cellLabel.isEmpty ? '0.85rem' : '0.75rem',
                                                                                opacity: cellLabel.isEmpty ? 0.35 : 1,
                                                                                maxWidth: '100%'
                                                                            }}
                                                                        >
                                                                            {cellLabel.title}
                                                                        </div>
                                                                        {cellLabel.sub && (
                                                                            <div className="text-truncate mx-auto" style={{ fontSize: '0.64rem', opacity: 0.85, maxWidth: '100%' }}>
                                                                                {cellLabel.sub}
                                                                            </div>
                                                                        )}
                                                                        {cellLabel.tag && (
                                                                            <div
                                                                                className="text-truncate mx-auto mt-1 px-1 rounded"
                                                                                style={{ fontSize: '0.62rem', backgroundColor: 'rgba(255,255,255,0.22)', maxWidth: '96%' }}
                                                                            >
                                                                                {cellLabel.tag}
                                                                            </div>
                                                                        )}
                                                                    </td>
                                                                );
                                                            })}
                                                        </tr>
                                                    ))}
                                                </tbody>
                                            </table>
                                        </div>
                                    </>
                                ) : (
                                    <div className="text-center py-5 bg-light rounded text-muted">
                                        <i className="bi bi-person-badge fs-1 d-block mb-3"></i>
                                        <h5>Select a teacher to configure their preferences</h5>
                                    </div>
                                )}
                            </div>
                        )}
                    </div>
                    <div className="modal-footer bg-light">
                        <button type="button" className="btn btn-outline-secondary" onClick={onHide}>Close</button>
                        {!viewHistory && activeTab === 'teacher' && (
                            <button type="button" className="btn btn-primary" onClick={handleSave} disabled={!selectedTeacher || saving}>
                                {saving ? <span className="spinner-border spinner-border-sm me-1" role="status" aria-hidden="true"></span> : <i className="bi bi-save me-1"></i>} Save Preferences
                            </button>
                        )}
                        {!viewHistory && activeTab === 'shared_room' && (
                            <button type="button" className="btn btn-primary" onClick={handleSaveRoomPreferences} disabled={!selectedSharedRoom || !effectiveRoomDeptId || saving}>
                                {saving ? <span className="spinner-border spinner-border-sm me-1" role="status" aria-hidden="true"></span> : <i className="bi bi-save me-1"></i>} Save Room Constraints
                            </button>
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
};

export default TeacherConstraintsModal;
