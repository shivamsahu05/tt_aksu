import React, { useState, useEffect, useMemo } from 'react';
import { toast } from 'react-toastify';
import Select from 'react-select';
import api from '../../utils/api';

const PAINT_MODES = [
    {
        id: 'preferred_theory',
        label: 'Theory Preferred',
        shortHint: '1-slot preference for Theory classes',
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
    const [selectedTarget, setSelectedTarget] = useState(null); // null = General (All Subjects), or { subject_id, section_id, ... }
    const [paintMode, setPaintMode] = useState('preferred_theory');
    const [labSlotSpan, setLabSlotSpan] = useState(2); // 2 consecutive slots (default) OR 1 single slot
    const [hoveredCell, setHoveredCell] = useState(null); // { dayId, slotId }
    const [loading, setLoading] = useState(false);
    const [saving, setSaving] = useState(false);

    const [viewHistory, setViewHistory] = useState(false);
    const [historyData, setHistoryData] = useState([]);
    const [historyLoading, setHistoryLoading] = useState(false);

    useEffect(() => {
        if (show) {
            fetchInitialData();
        } else {
            setViewHistory(false);
        }
    }, [show, selectedDepartment]);

    useEffect(() => {
        setHistoryData([]);
        setViewHistory(false);
    }, [selectedDepartment]);

    const fetchInitialData = async () => {
        setLoading(true);
        try {
            const url = selectedDepartment ? `/teachers?limit=1000&department_id=${selectedDepartment}` : '/teachers?limit=1000';
            const schemaUrl = selectedDepartment ? `/timetable/schema?department_id=${selectedDepartment}` : '/timetable/schema';
            const [teacherRes, schemaRes] = await Promise.all([
                api.get(url),
                api.get(schemaUrl)
            ]);

            if (teacherRes.data.success) {
                setTeachers(teacherRes.data.data.filter(t => t.is_active === 1 || t.is_active === true));
            }
            if (schemaRes.data.success) {
                const rawSlots = [...(schemaRes.data.data.slots || [])].sort((a, b) => a.slot_order - b.slot_order);
                setDays(schemaRes.data.data.days || []);
                setTimeSlots(rawSlots.filter(s => s.slot_type !== 'break'));
            }
        } catch (error) {
            toast.error('Failed to load required data');
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        setSelectedTarget(null);
        if (selectedTeacher) {
            fetchPreferencesAndAllocations();
        } else {
            setPreferences([]);
            setAllocations([]);
        }
    }, [selectedTeacher, selectedSession]);

    const isDailyMode = Boolean(dailyDayName) || Array.isArray(dailyTeacherIds);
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
            const allocUrl = selectedSession
                ? `/allocations?teacher_id=${selectedTeacher}&session_id=${selectedSession}`
                : `/allocations?teacher_id=${selectedTeacher}`;
            const [prefRes, allocRes] = await Promise.all([
                api.get(`/teachers/preferences/${selectedTeacher}`),
                api.get(allocUrl)
            ]);
            if (prefRes.data.success) setPreferences(prefRes.data.data);
            if (allocRes.data.success) {
                const allocData = allocRes.data.data || [];
                setAllocations(allocData);
                const hasTh = allocData.some(a => ['theory', 'both'].includes(String(a.allocation_type || '').toLowerCase()) || Number(a.weekly_lectures || 0) > 0);
                const hasLb = allocData.some(a => ['lab', 'both'].includes(String(a.allocation_type || '').toLowerCase()) || Number(a.weekly_practicals || 0) > 0);
                if (!hasTh && hasLb) setPaintMode('preferred_lab');
                else setPaintMode('preferred_theory');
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
            preferred_theory: 'Theory Preferred',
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
        const prefIsTheory = pref.preference_type === 'preferred_theory';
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
        if (!hoveredCell || paintMode !== 'preferred_lab') return new Set();
        const slot = timeSlots.find(s => s.id === hoveredCell.slotId);
        if (!slot) return new Set();
        if (labSlotSpan === 1) {
            return new Set([slot.id]);
        }
        const existingPref = preferences.find(p => p.day_id === hoveredCell.dayId && p.time_slot_id === slot.id);
        if (existingPref?.preference_type === 'preferred_lab') {
            return new Set(getExistingLabPairIds(hoveredCell.dayId, slot.id));
        }
        const pair = getConsecutiveLabPair(slot);
        return pair ? new Set([pair[0].id, pair[1].id]) : new Set();
    }, [hoveredCell, paintMode, labSlotSpan, timeSlots, preferences]);

    const handleCellClick = (dayId, slot) => {
        if (!selectedTeacher) {
            toast.warning('Please select a teacher first');
            return;
        }

        const existingPref = preferences.find(p => p.day_id === dayId && p.time_slot_id === slot.id);
        let newPrefs = [...preferences];

        if (paintMode === 'clear') {
            if (!existingPref) return;
            const idsToClear = existingPref.preference_type === 'preferred_lab'
                ? getExistingLabPairIds(dayId, slot.id)
                : [slot.id];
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
        const isDifferentSubjectSlot = Boolean(selectedTarget && pref && pref.subject_id && !isSameTargetAsSelected(pref));
        const base = {
            cursor: 'pointer',
            userSelect: 'none',
            transition: 'all 0.15s ease',
            overflow: 'hidden',
            padding: '6px 4px',
            height: '50px',
            verticalAlign: 'middle',
            outline: isHoveredPair ? '2px dashed #7c3aed' : 'none',
            outlineOffset: '-2px'
        };
        if (!pref) {
            return {
                className: 'bg-white text-muted',
                style: isHoveredPair ? { ...base, backgroundColor: '#f3e8ff', color: '#6b21a8' } : base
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
                : (pref.preference_type === 'preferred_theory' ? 'Theory' : 'Reserved');
            return { isEmpty: false, isMuted: true, title: compactTag || 'Other', sub: kindWord, tag: null };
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
        const theory = scoped.filter(p => p.preference_type === 'preferred_theory').length;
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
            ? teachers.filter(t => dailySet.has(Number(t.id)))
            : teachers;

        return filtered
            .map(t => {
                const isPrimary = deptNum ? Number(t.department_id) === deptNum : true;
                return {
                    ...t,
                    is_primary_dept: isPrimary,
                    is_secondary_dept: !isPrimary
                };
            })
            .sort((a, b) => {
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
        const primaryOpts = visibleTeachers
            .filter(t => t.is_primary_dept)
            .map(t => ({
                value: String(t.id),
                label: `${t.full_name} (${t.designation || 'Faculty'})`,
                teacher: t
            }));
        const secondaryOpts = visibleTeachers
            .filter(t => !t.is_primary_dept)
            .map(t => ({
                value: String(t.id),
                label: `${t.full_name} (${t.department_code || t.department_name || 'Other Dept'})`,
                teacher: t
            }));
        if (secondaryOpts.length === 0) return primaryOpts;
        if (primaryOpts.length === 0) return secondaryOpts;
        return [
            { label: 'Primary Department Faculty', options: primaryOpts },
            { label: 'Other / Visiting Department Faculty', options: secondaryOpts }
        ];
    }, [visibleTeachers]);

    const selectedTeacherOption = useMemo(() => {
        if (!selectedTeacher) return null;
        const found = visibleTeachers.find(t => String(t.id) === String(selectedTeacher));
        if (!found) return null;
        return {
            value: String(found.id),
            label: `${found.full_name} (${found.designation || 'Faculty'})`,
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
                const res = await api.get(url);
                if (res.data.success) {
                    setHistoryData(res.data.data);
                }
            } catch (error) {
                toast.error('Failed to load history');
            } finally {
                setHistoryLoading(false);
            }
        }
        setViewHistory(!viewHistory);
    };

    // Format grouped history rows (merges consecutive 2-slot preferred_lab entries into one readable badge)
    const groupedHistoryRows = useMemo(() => {
        const deptNum = selectedDepartment ? Number(selectedDepartment) : null;
        const dailySet = Array.isArray(dailyTeacherIds) ? new Set(dailyTeacherIds.map(Number)) : null;
        const byTeacher = {};
        for (const curr of historyData) {
            if (!byTeacher[curr.teacher_id]) {
                const tDeptId = curr.teacher_department_id ? Number(curr.teacher_department_id) : null;
                const isVisiting = Boolean(deptNum && tDeptId && tDeptId !== deptNum);
                byTeacher[curr.teacher_id] = {
                    name: curr.full_name,
                    designation: curr.designation,
                    isVisiting,
                    deptCode: curr.teacher_department_code || curr.teacher_department_name || '',
                    isScheduledToday: dailySet ? dailySet.has(Number(curr.teacher_id)) : false,
                    preferredTheory: [],
                    preferredLabRaw: [],
                    preferredAny: [],
                    unavailable: []
                };
            }
            const dayName = days.find(d => d.id === curr.day_id)?.name || '';
            const slot = timeSlots.find(s => s.id === curr.time_slot_id);
            const slotLabel = slot ? `${slot.start_time.slice(0, 5)}-${slot.end_time.slice(0, 5)}` : '';
            const subjTag = getPrefShortTag(curr, true);
            const isTodayMatch = Boolean(dailyDayObj && Number(curr.day_id) === Number(dailyDayObj.id));
            const entry = `${dayName} (${slotLabel})${subjTag ? ` • ${subjTag}` : ''}${isTodayMatch ? ' ★' : ''}`;

            if (curr.preference_type === 'preferred_theory') byTeacher[curr.teacher_id].preferredTheory.push(entry);
            else if (curr.preference_type === 'preferred_lab' || curr.preference_type === 'preferred_lab_1slot') byTeacher[curr.teacher_id].preferredLabRaw.push(curr);
            else if (curr.preference_type === 'preferred') byTeacher[curr.teacher_id].preferredAny.push(entry);
            else if (curr.preference_type === 'unavailable') byTeacher[curr.teacher_id].unavailable.push(entry);
        }

        // Condense preferred_lab rows per day & subject/section into 2-slot windows vs explicit 1-slot lab tags
        const rows = Object.entries(byTeacher).map(([teacherId, data]) => {
            const labByGroup = {};
            const preferredLab = [];
            data.preferredLabRaw.forEach(item => {
                const tag = getPrefShortTag(item, true);
                const isTodayMatch = Boolean(dailyDayObj && Number(item.day_id) === Number(dailyDayObj.id));
                const todayStar = isTodayMatch ? ' ★' : '';
                if (item.preference_type === 'preferred_lab_1slot') {
                    const dName = days.find(d => d.id === Number(item.day_id))?.name || '';
                    const sl = timeSlots.find(s => s.id === Number(item.time_slot_id));
                    if (sl) preferredLab.push(`${dName} (${sl.start_time.slice(0, 5)}-${sl.end_time.slice(0, 5)}) [1-Slot]${tag ? ` • ${tag}` : ''}${todayStar}`);
                } else {
                    const gKey = `${item.day_id}_${item.subject_id || 0}_${item.section_id || 0}`;
                    if (!labByGroup[gKey]) labByGroup[gKey] = { dayId: item.day_id, tag, todayStar, slotIds: [] };
                    labByGroup[gKey].slotIds.push(item.time_slot_id);
                }
            });
            Object.values(labByGroup).forEach(({ dayId, tag, todayStar, slotIds }) => {
                const dayName = days.find(d => d.id === Number(dayId))?.name || '';
                const matchedSlots = timeSlots.filter(s => slotIds.includes(s.id)).sort((a, b) => a.slot_order - b.slot_order);
                let idx = 0;
                while (idx < matchedSlots.length) {
                    const s1 = matchedSlots[idx];
                    const s2 = matchedSlots[idx + 1];
                    const suffix = `${tag ? ` • ${tag}` : ''}${todayStar}`;
                    if (s2 && s2.slot_order - s1.slot_order === 1) {
                        preferredLab.push(`${dayName} (${s1.start_time.slice(0, 5)}-${s2.end_time.slice(0, 5)}) [2-Slot]${suffix}`);
                        idx += 2;
                    } else {
                        preferredLab.push(`${dayName} (${s1.start_time.slice(0, 5)}-${s1.end_time.slice(0, 5)}) [1-Slot]${suffix}`);
                        idx += 1;
                    }
                }
            });
            return [teacherId, { ...data, preferredLab }];
        });

        rows.sort((a, b) => {
            if (a[1].isScheduledToday !== b[1].isScheduledToday) return a[1].isScheduledToday ? -1 : 1;
            return String(a[1].name || '').localeCompare(String(b[1].name || ''));
        });
        return rows;
    }, [historyData, days, timeSlots, selectedDepartment, dailyTeacherIds, dailyDayObj]);

    if (!show) return null;

    return (
        <div className="modal d-block" style={{ backgroundColor: 'rgba(0,0,0,0.5)' }} tabIndex="-1">
            <div className="modal-dialog modal-xl modal-dialog-centered">
                <div className="modal-content">
                    <div className="modal-header align-items-center">
                        <h5 className="modal-title"><i className="bi bi-person-lines-fill me-2"></i>Teacher Priority & Constraints</h5>
                        <div className="ms-auto d-flex align-items-center gap-3">
                            <button type="button" className={`btn btn-sm ${viewHistory ? 'btn-primary' : 'btn-outline-primary'}`} onClick={handleViewHistory}>
                                <i className="bi bi-clock-history me-1"></i> {viewHistory ? 'Back to Editor' : 'View History'}
                            </button>
                            <button type="button" className="btn-close m-0" onClick={onHide}></button>
                        </div>
                    </div>
                    <div className="modal-body">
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
                                    <div className="table-responsive">
                                        <table className="table table-bordered table-striped align-middle">
                                            <thead className="table-light">
                                                <tr>
                                                    <th>Teacher</th>
                                                    <th>Designation</th>
                                                    <th>Theory Preferred</th>
                                                    <th>Lab Preferred</th>
                                                    <th>Any / Unavailable Slots</th>
                                                </tr>
                                            </thead>
                                            <tbody>
                                                {groupedHistoryRows.map(([teacherId, data]) => (
                                                    <tr key={teacherId}>
                                                        <td>
                                                            <button
                                                                type="button"
                                                                className="btn btn-link p-0 fw-bold text-primary text-decoration-none text-start"
                                                                onClick={() => {
                                                                    setSelectedTeacher(String(teacherId));
                                                                    setViewHistory(false);
                                                                }}
                                                                title="Click to edit this teacher's constraints"
                                                            >
                                                                {data.name}
                                                            </button>
                                                            <div className="d-flex flex-wrap gap-1 mt-1">
                                                                {data.isVisiting ? (
                                                                    <span className="badge rounded-pill" style={{ backgroundColor: '#fff7ed', color: '#c2410c', border: '1px solid #fdba74', fontSize: '0.68rem' }}>
                                                                        Visiting{data.deptCode ? ` • ${data.deptCode}` : ''}
                                                                    </span>
                                                                ) : (
                                                                    <span className="badge rounded-pill" style={{ backgroundColor: '#ecfdf5', color: '#047857', border: '1px solid #a7f3d0', fontSize: '0.68rem' }}>
                                                                        Primary
                                                                    </span>
                                                                )}
                                                                {data.isScheduledToday && dailyDayName && (
                                                                    <span className="badge bg-primary bg-opacity-10 text-primary border border-primary border-opacity-25 rounded-pill" style={{ fontSize: '0.68rem' }}>
                                                                        {dailyDayName} Class
                                                                    </span>
                                                                )}
                                                            </div>
                                                        </td>
                                                        <td>{data.designation || 'Faculty'}</td>
                                                        <td>
                                                            {data.preferredTheory.length > 0 ? (
                                                                <div className="d-flex flex-wrap gap-1">
                                                                    {data.preferredTheory.map((p, i) => (
                                                                        <span key={i} className="badge text-white" style={{ backgroundColor: '#4f46e5' }}>{p}</span>
                                                                    ))}
                                                                </div>
                                                            ) : <span className="text-muted small">None</span>}
                                                        </td>
                                                        <td>
                                                            {data.preferredLab.length > 0 ? (
                                                                <div className="d-flex flex-wrap gap-1">
                                                                    {data.preferredLab.map((p, i) => (
                                                                        <span key={i} className="badge text-white" style={{ backgroundColor: '#7c3aed' }}>{p}</span>
                                                                    ))}
                                                                </div>
                                                            ) : <span className="text-muted small">None</span>}
                                                        </td>
                                                        <td>
                                                            <div className="d-flex flex-wrap gap-1">
                                                                {data.preferredAny.map((p, i) => (
                                                                    <span key={`any-${i}`} className="badge bg-success bg-opacity-75 text-white">{p} (Any)</span>
                                                                ))}
                                                                {data.unavailable.map((p, i) => (
                                                                    <span key={`unav-${i}`} className="badge bg-danger bg-opacity-75 text-white">{p} (Unavail)</span>
                                                                ))}
                                                                {data.preferredAny.length === 0 && data.unavailable.length === 0 && (
                                                                    <span className="text-muted small">None</span>
                                                                )}
                                                            </div>
                                                        </td>
                                                    </tr>
                                                ))}
                                                {historyData.length === 0 && (
                                                    <tr>
                                                        <td colSpan="5" className="text-center py-4 text-muted">No constraints or preferences found in this department.</td>
                                                    </tr>
                                                )}
                                            </tbody>
                                        </table>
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
                                                    const isPrim = state.data?.teacher?.is_primary_dept !== false;
                                                    return {
                                                        ...base,
                                                        backgroundColor: state.isSelected
                                                            ? (isPrim ? '#dcfce7' : '#ffedd5')
                                                            : state.isFocused
                                                                ? (isPrim ? '#f0fdf4' : '#fff7ed')
                                                                : (isPrim ? '#ffffff' : '#fffaf5'),
                                                        color: '#0f172a',
                                                        borderLeft: isPrim ? '4px solid #16a34a' : '4px solid #ea580c',
                                                        padding: '8px 12px'
                                                    };
                                                }
                                            }}
                                            formatOptionLabel={({ teacher: t }) => {
                                                const isPrim = t.is_primary_dept !== false;
                                                return (
                                                    <div className="d-flex align-items-center justify-content-between gap-2 flex-wrap">
                                                        <div>
                                                            <span className="fw-semibold" style={{ color: isPrim ? '#065f46' : '#9a3412' }}>{t.full_name}</span>
                                                            {t.short_name && <span className="text-muted small ms-1">({t.short_name})</span>}
                                                        </div>
                                                        <div className="d-flex align-items-center gap-1">
                                                            <span
                                                                className="badge rounded-pill"
                                                                style={{
                                                                    backgroundColor: isPrim ? '#ecfdf5' : '#fff7ed',
                                                                    color: isPrim ? '#047857' : '#c2410c',
                                                                    border: isPrim ? '1px solid #a7f3d0' : '1px solid #fdba74',
                                                                    fontSize: '0.68rem'
                                                                }}
                                                            >
                                                                {isPrim ? `Primary${t.department_code ? ` • ${t.department_code}` : ''}` : `Visiting • ${t.department_code || t.department_name || 'Other Dept'}`}
                                                            </span>
                                                            <span className="badge bg-light text-secondary border" style={{ fontSize: '0.68rem' }}>
                                                                {t.designation || 'Faculty'}
                                                            </span>
                                                        </div>
                                                    </div>
                                                );
                                            }}
                                        />
                                        <div className="d-flex gap-3 mt-1 small" style={{ fontSize: '0.73rem' }}>
                                            <span><span className="badge rounded-pill" style={{ backgroundColor: '#ecfdf5', color: '#047857', border: '1px solid #a7f3d0' }}>Primary</span> This Department</span>
                                            <span><span className="badge rounded-pill" style={{ backgroundColor: '#fff7ed', color: '#c2410c', border: '1px solid #fdba74' }}>Visiting</span> Other Department</span>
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
                                                <div className="text-muted small">No subjects assigned to this teacher{dailyDayObj ? ` on ${dailyDayObj.name}` : ' yet'}.</div>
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
                                                            return ['preferred_theory', 'preferred', 'unavailable'].includes(p.preference_type);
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
                                                                            subject_id: alloc.subject_id,
                                                                            section_id: alloc.section_id,
                                                                            subject_code: alloc.subject_code,
                                                                            subject_name: alloc.subject_name,
                                                                            program_name: alloc.program_name,
                                                                            semester: alloc.semester,
                                                                            section_name: alloc.section_name,
                                                                            total_sections: alloc.total_sections,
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
                                                                <div className="small text-muted mt-1 d-flex align-items-center justify-content-between gap-2">
                                                                    <span className="badge text-white" style={{ backgroundColor: badgeBg }}>
                                                                        {aType === 'lab' ? 'LAB' : (alloc.allocation_type || '').toUpperCase()}
                                                                    </span>
                                                                    {cardPrefCount > 0 && (
                                                                        <span className="badge rounded-pill" style={{ backgroundColor: badgeBg, color: '#fff', fontSize: '0.66rem' }}>
                                                                            {cardPrefCount} custom slot{cardPrefCount > 1 ? 's' : ''}
                                                                        </span>
                                                                    )}
                                                                </div>
                                                            </button>
                                                        );
                                                    })}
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
                        {!viewHistory && (
                            <button type="button" className="btn btn-primary" onClick={handleSave} disabled={!selectedTeacher || saving}>
                                {saving ? <span className="spinner-border spinner-border-sm me-1" role="status" aria-hidden="true"></span> : <i className="bi bi-save me-1"></i>} Save Preferences
                            </button>
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
};

export default TeacherConstraintsModal;
