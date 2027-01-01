import React, { useState, useEffect } from 'react';
import { toast } from 'react-toastify';
import Swal from 'sweetalert2';
import api from '../../utils/api';
import PageHeader from '../../components/common/PageHeader';
import {
    buildBalancedLabSuggestionsMap,
    buildBalancedTheorySuggestionsMap,
    computeBaseTheoryRoomUsage,
    filterExternalDbConflicts,
    getFilteredTheoryRoomPools,
    getFloorLabel,
    getRoomDeptIds,
    getSelectableTheoryRooms,
    getTheoryRoomTier,
    isAimlClass,
    isFirstYearClass,
    isSecondYearClass,
    isTheoryRoom,
    isSharedRoom,
    isRoomAssignedToDept,
    sortClassesForRoomPriority,
    MAX_WEEKLY_LAB_BLOCKS
} from '../../utils/labSuggestionUtils';
import { exportToExcel } from '../../utils/exportToExcel';
import { FLOOR_OPTIONS } from '../../utils/roomsExcelExport';
import MergedSubjectsRoomCard from '../../components/admin/MergedSubjectsRoomCard';

const formatClassName = (sec, sectionCounts = {}) => {
    const mapSection = (secName, total) => {
        if (!secName || total <= 1) return '';
        const trimmed = String(secName).trim().toUpperCase();
        if (trimmed.length === 1 && trimmed >= 'A' && trimmed <= 'Z') {
            return ` B${trimmed.charCodeAt(0) - 64}`;
        }
        return ` ${secName.trim()}`;
    };

    const semLabel = sec.term_type === 'yearly' ? `Year ${sec.semester}` : sec.semester;

    if (sec.isMergedGroup) {
        const names = sec.originalSections.map(s => {
            const key = `${s.program_name}_${s.semester}`;
            const total = sectionCounts[key] || 1;
            return `${s.program_name}${mapSection(s.section_name, total)}`;
        });
        return `${semLabel} ${names.join(' & ')}`;
    }

    const key = `${sec.program_name}_${sec.semester}`;
    const total = sectionCounts[key] || 1;
    return `${semLabel} ${sec.program_name}${mapSection(sec.section_name, total)}`.trim();
};

const normalizeSubjectName = (name) => {
    if (!name) return '';
    return name.toLowerCase().replace(/lab/g, '').replace(/[^a-z0-9]/g, '').trim();
};

const SmartRoomAllocator = () => {
    const [buildings, setBuildings] = useState([]);
    const [departments, setDepartments] = useState([]);
    const [sessions, setSessions] = useState([]);

    const [selectedBuilding, setSelectedBuilding] = useState('all');
    const [selectedFloor, setSelectedFloor] = useState('all');
    const [selectedDepartment, setSelectedDepartment] = useState('all');
    const [selectedSession, setSelectedSession] = useState('');
    const [selectedSemester, setSelectedSemester] = useState('all');
    const [searchTerm, setSearchTerm] = useState('');

    const [sections, setSections] = useState([]);
    const [rooms, setRooms] = useState([]);
    const [fallbackTheoryRooms, setFallbackTheoryRooms] = useState([]);
    const [labRooms, setLabRooms] = useState([]);
    const [allSharedRooms, setAllSharedRooms] = useState([]);
    const [labSubjects, setLabSubjects] = useState([]);
    const [mergedSubjectGroups, setMergedSubjectGroups] = useState([]);
    const [allCampusRooms, setAllCampusRooms] = useState([]);
    const [loading, setLoading] = useState(false);

    // Interactive Selection State
    const [selectedTheoryRooms, setSelectedTheoryRooms] = useState({});
    const [selectedLabRooms, setSelectedLabRooms] = useState({});
    const [selectedMergedSubjRooms, setSelectedMergedSubjRooms] = useState({});
    const [isSaving, setIsSaving] = useState(false);

    const handleRoomSelect = (secId, selectedRoomId, currentRoomId) => {
        // Find if usage is already >= 2 (excluding current assignment)
        // Wait, currentRoomAllocations comes from the state below, we can access it here if we pass the current allocations or use the latest.
        // Actually it's better to calculate usage right here.
        let usage = 0;
        Object.values(selectedTheoryRooms).forEach(roomId => {
            if (roomId === selectedRoomId) usage++;
        });
        // We also need to add db usage? The component uses `currentRoomAllocations`.

        // Let's just do the simplest Swal trigger here:
        setSelectedTheoryRooms({ ...selectedTheoryRooms, [secId]: selectedRoomId });
    };

    // Inline Strength Editing
    const [editingStrength, setEditingStrength] = useState(null);
    const [tempStrength, setTempStrength] = useState('');
    const [isUpdatingStrength, setIsUpdatingStrength] = useState(false);

    // Pre-compute suggestions using useMemo to avoid re-renders and track used rooms
    const sectionSuggestions = React.useMemo(() => {
        if (!sections.length) return [];

        const computedBaseUsage = computeBaseTheoryRoomUsage({
            rooms: [...rooms, ...fallbackTheoryRooms],
            sections
        });

        // 1. Group sections by merge_group_id and count sections per program
        const groups = {};
        const singleSections = [];
        const sectionCounts = {};

        sections.forEach(sec => {
            const key = `${sec.program_name}_${sec.semester}`;
            sectionCounts[key] = (sectionCounts[key] || 0) + 1;

            if (sec.merge_group_id) {
                if (!groups[sec.merge_group_id]) {
                    groups[sec.merge_group_id] = [];
                }
                groups[sec.merge_group_id].push(sec);
            } else {
                singleSections.push({ ...sec, isMergedGroup: false });
            }
        });

        // Convert groups to "grouped sections"
        const mergedGroups = Object.keys(groups).map(groupId => {
            const groupSecs = groups[groupId];
            const totalStrength = groupSecs.reduce((sum, s) => sum + (s.student_strength || 0), 0);

            const item = {
                id: `merge_${groupId}`,
                isMergedGroup: true,
                merge_group_id: groupId,
                originalSections: groupSecs,
                department_id: groupSecs[0].department_id,
                dept_building_id: groupSecs[0].dept_building_id,
                building_id: groupSecs[0].building_id,
                class_building_id: groupSecs[0].class_building_id,
                program_name: groupSecs[0].program_name,
                section_name: 'Merged',
                semester: groupSecs[0].semester,
                term_type: groupSecs[0].term_type,
                student_strength: totalStrength,
                mode: groupSecs.some(s => s.mode === 'Online') ? 'Online' : 'Offline',
                home_room_id: groupSecs[0].home_room_id,
                home_room_number: groupSecs[0].home_room_number
            };
            item.display_name = formatClassName(item, sectionCounts);
            return item;
        });

        const combinedList = sortClassesForRoomPriority([
            ...singleSections.map(s => ({ ...s, display_name: formatClassName(s, sectionCounts) })),
            ...mergedGroups
        ]);

        // Pre-compute globally balanced theory & lab suggestions across all classes in combinedList
        const balancedTheoryMap = buildBalancedTheorySuggestionsMap({
            items: combinedList,
            rooms,
            fallbackTheoryRooms,
            baseRoomUsage: computedBaseUsage,
            selectedBuilding
        });

        const balancedLabsMap = buildBalancedLabSuggestionsMap({
            items: combinedList,
            labRooms,
            rooms,
            labSubjects,
            departments,
            normalizeSubjectName
        });

        // 2. Attach suggestions to each item
        return combinedList.map(item => {
            if (item.mode === 'Online') {
                return { ...item, theorySugg: null, isOnline: true, noStrength: false, labSubjectSuggs: [] };
            }

            const strength = item.student_strength || 0;
            if (strength === 0) {
                return { ...item, theorySugg: null, isOnline: false, noStrength: true, labSubjectSuggs: [] };
            }

            const theorySugg = balancedTheoryMap.get(item.id) || null;
            const labSubjectSuggs = balancedLabsMap.get(item.id) || [];

            return { ...item, theorySugg, noStrength: false, labSubjectSuggs };
        }).sort((a, b) => {
            const termA = a.term_type === 'yearly' ? 1 : 0;
            const termB = b.term_type === 'yearly' ? 1 : 0;
            if (termA !== termB) return termA - termB;
            const semA = (a.semester !== null && a.semester !== undefined && a.semester !== '') ? Number(a.semester) : 999;
            const semB = (b.semester !== null && b.semester !== undefined && b.semester !== '') ? Number(b.semester) : 999;
            if (semA !== semB) return semA - semB;
            return String(a.display_name || a.program_name || '').localeCompare(String(b.display_name || b.program_name || ''));
        });
    }, [sections, rooms, fallbackTheoryRooms, labRooms, labSubjects, departments, selectedBuilding]);

    const semesterOptions = React.useMemo(() => {
        const map = new Map();
        sectionSuggestions.forEach(sec => {
            const tType = sec.term_type === 'yearly' ? 'yearly' : 'semester';
            const semVal = (sec.semester !== null && sec.semester !== undefined && sec.semester !== '') ? Number(sec.semester) : null;
            const key = semVal !== null ? `${tType}_${semVal}` : 'unassigned';
            if (!map.has(key)) {
                const label = semVal !== null
                    ? (tType === 'yearly' ? `Year ${semVal}` : `Semester ${semVal}`)
                    : 'Sem Not Set';
                map.set(key, { value: key, label, termOrder: tType === 'yearly' ? 1 : 0, semOrder: semVal ?? 999 });
            }
        });
        return Array.from(map.values()).sort((a, b) => a.termOrder - b.termOrder || a.semOrder - b.semOrder);
    }, [sectionSuggestions]);

    const displayedSuggestions = React.useMemo(() => {
        const needle = searchTerm.trim().toLowerCase();
        return sectionSuggestions.filter(sec => {
            if (selectedFloor !== 'all') {
                const activeRoomId = selectedTheoryRooms[sec.id] !== undefined
                    ? selectedTheoryRooms[sec.id]
                    : (sec.home_room_id || (sec.theorySugg ? sec.theorySugg.room.id : null));
                const activeRoom = (activeRoomId && activeRoomId !== 'none')
                    ? [...rooms, ...fallbackTheoryRooms].find(r => String(r.id) === String(activeRoomId))
                    : null;
                if (!activeRoom || getFloorLabel(activeRoom) !== selectedFloor) return false;
            }
            if (selectedSemester !== 'all') {
                const tType = sec.term_type === 'yearly' ? 'yearly' : 'semester';
                const semVal = (sec.semester !== null && sec.semester !== undefined && sec.semester !== '') ? Number(sec.semester) : null;
                const key = semVal !== null ? `${tType}_${semVal}` : 'unassigned';
                if (key !== selectedSemester) return false;
            }
            if (needle) {
                const haystack = `${sec.display_name || ''} ${sec.program_name || ''} ${sec.home_room_number || ''}`.toLowerCase();
                if (!haystack.includes(needle)) return false;
            }
            return true;
        });
    }, [sectionSuggestions, selectedFloor, selectedTheoryRooms, rooms, fallbackTheoryRooms, selectedSemester, searchTerm]);

    // Stats Modal State
    const [statsModal, setStatsModal] = useState({ show: false, title: '', type: '', data: [] });
    const [modalBuildingFilter, setModalBuildingFilter] = useState('all');
    const [modalFloorFilter, setModalFloorFilter] = useState('all');
    const [modalTypeFilter, setModalTypeFilter] = useState('all');
    const [modalSearch, setModalSearch] = useState('');

    const openStatsModal = (type, title) => {
        let data = [];
        const roomPools = getFilteredTheoryRoomPools({
            rooms,
            allSharedRooms,
            selectedBuilding,
            selectedDepartment,
            selectedFloor,
            baseRoomUsage,
            currentRoomAllocations
        });

        if (type === 'total') {
            data = sectionSuggestions;
        } else if (type === 'allocated') {
            data = sectionSuggestions.filter(sec => !sec.isOnline && !sec.noStrength && sec.home_room_id);
        } else if (type === 'totalRooms') {
            data = roomPools.totalRooms;
        } else if (type === 'roomsUsed') {
            data = roomPools.usedRooms;
        } else if (type === 'shared') {
            data = roomPools.sharedRooms;
        } else if (type === 'available') {
            data = roomPools.availableRooms;
        }

        setModalBuildingFilter('all');
        setModalFloorFilter('all');
        setModalTypeFilter('all');
        setModalSearch('');
        setStatsModal({ show: true, title, type, data });
    };

    // Lab Suggestion Modal State
    const [showLabModal, setShowLabModal] = useState(false);
    const [activeSection, setActiveSection] = useState(null);
    const [expandedLabSubject, setExpandedLabSubject] = useState(null);

    useEffect(() => {
        fetchInitialData();
    }, []);

    useEffect(() => {
        if (selectedSession && (selectedDepartment || selectedBuilding)) {
            fetchSuggestions();
        }
    }, [selectedDepartment, selectedSession, selectedBuilding]);

    const fetchInitialData = async () => {
        try {
            const [deptRes, sessRes, bldgRes] = await Promise.all([
                api.get('/departments?limit=100'),
                api.get('/sessions'),
                api.get('/rooms/buildings')
            ]);

            setDepartments(deptRes.data.data);
            setSessions(sessRes.data.data);
            setBuildings(bldgRes.data.data);

            const activeSession = sessRes.data.data.find(s => s.is_active);
            if (activeSession) setSelectedSession(activeSession.id);
            else if (sessRes.data.data.length > 0) setSelectedSession(sessRes.data.data[0].id);

            if (deptRes.data.data.length > 0) {
                setSelectedDepartment('all');
            }
        } catch (error) {
            toast.error('Failed to load filters');
        }
    };

    const fetchSuggestions = async () => {
        try {
            setLoading(true);
            const res = await api.get(`/classes/sections-suggestions?department_id=${selectedDepartment}&session_id=${selectedSession}&building_id=${selectedBuilding}`);
            if (res.data.success) {
                setSections(res.data.data.sections);
                setRooms(res.data.data.rooms);
                setFallbackTheoryRooms(res.data.data.fallbackTheoryRooms || []);
                setLabRooms(res.data.data.labRooms || []);
                setAllSharedRooms(res.data.data.allSharedRooms || []);
                setLabSubjects(res.data.data.labSubjects || []);
                setMergedSubjectGroups(res.data.data.mergedSubjectGroups || []);
                setAllCampusRooms(res.data.data.allCampusRooms || []);
                setSelectedMergedSubjRooms({});
            }
        } catch (error) {
            toast.error('Failed to fetch smart room suggestions');
        } finally {
            setLoading(false);
        }
    };

    // Smart Matcher Logic for Labs (Modal view)

    const getLabSuggestions = (strength, section) => {
        const labRooms = rooms.filter(r => {
            if (r.room_type !== 'lab') return false;
            if (section && section.building_id) {
                return r.building_id === section.building_id;
            }
            if (!r.department_id || r.department_id == 0) return true;
            return r.department_id === (section ? section.department_id : selectedDepartment);
        });
        if (labRooms.length === 0) return [];

        const validLabs = labRooms.filter(r => r.capacity >= strength);
        if (validLabs.length > 0) {
            return validLabs.sort((a, b) => a.capacity - b.capacity);
        } else {
            // Fallback: sort largest first
            return labRooms.sort((a, b) => b.capacity - a.capacity);
        }
    };

    const handleViewLabs = (section, focusSubjectId = null) => {
        setActiveSection(section);
        setExpandedLabSubject(focusSubjectId ? `${focusSubjectId}_all` : null);
        setShowLabModal(true);
    };

    const getTheoryConflicts = (roomId, currentSectionId) => {
        if (!roomId) return [];
        return sectionSuggestions.filter(s => {
            if (s.id === currentSectionId) return false;
            const sSelectedId = selectedTheoryRooms[s.id] || s.home_room_id || (s.theorySugg?.room?.id);
            return sSelectedId == roomId;
        }).map(s => s.display_name);
    };

    const getLabConflicts = (roomId, currentSectionId, currentSubjectId) => {
        if (!roomId) return [];
        const conflicts = [];
        sectionSuggestions.forEach(s => {
            if (s.labSubjectSuggs) {
                s.labSubjectSuggs.forEach(subObj => {
                    if (s.id === currentSectionId && subObj.subject.id === currentSubjectId) return;
                    const key = `${s.id}_${subObj.subject.id}_all`;
                    // Default to suggestion if not manually selected
                    const selectedId = selectedLabRooms[key] || subObj.subject.saved_room_id || (subObj.suggestions[0]?.id);
                    if (selectedId == roomId) {
                        conflicts.push(`${s.display_name} (${subObj.subject.short_code})`);
                    }
                });
            }
        });
        return conflicts;
    };

    const saveAllocationsToServer = async (theoryOverrides = selectedTheoryRooms, labOverrides = selectedLabRooms, successMsg = 'Room allocations saved successfully!') => {
        try {
            setIsSaving(true);
            const theoryAllocations = [];
            const labAllocations = [];

            sectionSuggestions.forEach(item => {
                if (!item.noStrength && !item.isOnline) {
                    let theoryRoomId = theoryOverrides[item.id] !== undefined ? theoryOverrides[item.id] : (item.home_room_id || (item.theorySugg?.room?.id) || null);
                    if (theoryRoomId === 'none') theoryRoomId = null;

                    if (item.isMergedGroup) {
                        item.originalSections.forEach(origSec => {
                            theoryAllocations.push({ section_id: origSec.id, room_id: theoryRoomId });
                            if (item.labSubjectSuggs) {
                                item.labSubjectSuggs.forEach(subObj => {
                                    const labRoomId = labOverrides[`${item.id}_${subObj.subject.id}_all`] || subObj.subject.saved_room_id || (subObj.suggestions[0]?.id) || null;
                                    subObj.originalIds.forEach(origSubId => {
                                        const origSecHasSubject = labSubjects.some(sub =>
                                            sub.id === origSubId &&
                                            sub.program_name === origSec.program_name &&
                                            sub.semester === origSec.semester &&
                                            (sub.section_id === null || sub.section_id === origSec.id)
                                        );
                                        if (origSecHasSubject) {
                                            labAllocations.push({
                                                section_id: origSec.id,
                                                subject_id: origSubId,
                                                room_id: labRoomId
                                            });
                                        }
                                    });
                                });
                            }
                        });
                    } else {
                        theoryAllocations.push({ section_id: item.id, room_id: theoryRoomId });
                        if (item.labSubjectSuggs) {
                            item.labSubjectSuggs.forEach(subObj => {
                                const labRoomId = labOverrides[`${item.id}_${subObj.subject.id}_all`] || subObj.subject.saved_room_id || (subObj.suggestions[0]?.id) || null;
                                labAllocations.push({
                                    section_id: item.id,
                                    subject_id: subObj.subject.id,
                                    room_id: labRoomId
                                });
                            });
                        }
                    }
                }
            });

            const mergedSubjectAllocations = mergedSubjectGroups.map(grp => {
                const rawVal = selectedMergedSubjRooms[grp.id] !== undefined
                    ? selectedMergedSubjRooms[grp.id]
                    : (grp.room_id ? String(grp.room_id) : 'none');
                return {
                    group_id: grp.id,
                    room_id: (rawVal && rawVal !== 'none') ? Number(rawVal) : null
                };
            });

            const res = await api.post('/classes/save-room-allocations', {
                theoryAllocations,
                labAllocations,
                mergedSubjectAllocations
            });
            if (res.data.success) {
                toast.success(successMsg);
                setSelectedTheoryRooms({});
                setSelectedLabRooms({});
                setSelectedMergedSubjRooms({});
                fetchSuggestions(); // Refresh data
            }
        } catch (error) {
            toast.error(error.response?.data?.message || 'Failed to save allocations');
        } finally {
            setIsSaving(false);
        }
    };

    const handleSaveAllocations = () => saveAllocationsToServer(selectedTheoryRooms, selectedLabRooms);

    const handleUpdateStrength = async (sectionId) => {
        try {
            if (!tempStrength || isNaN(tempStrength) || parseInt(tempStrength) < 0) {
                toast.error('Please enter a valid positive number');
                return;
            }
            setIsUpdatingStrength(true);
            const res = await api.put(`/classes/sections/${sectionId}/strength`, { student_strength: parseInt(tempStrength) });
            if (res.data.success) {
                toast.success('Section strength updated!');
                setEditingStrength(null);
                fetchSuggestions(); // Refresh to recalculate room allocations
            }
        } catch (error) {
            toast.error(error.response?.data?.message || 'Failed to update strength');
        } finally {
            setIsUpdatingStrength(false);
        }
    };

    const handleClearAll = async () => {
        if (sectionSuggestions.length === 0) return;

        const result = await Swal.fire({
            title: 'Clear All Allocations?',
            text: "This will remove all current room assignments from the database for this department and session. Are you sure?",
            icon: 'warning',
            showCancelButton: true,
            confirmButtonColor: '#d33',
            cancelButtonColor: '#6c757d',
            confirmButtonText: 'Yes, clear all!'
        });

        if (result.isConfirmed) {
            try {
                setIsSaving(true);
                const theoryAllocations = [];
                const labAllocations = [];

                sectionSuggestions.forEach(item => {
                    if (!item.noStrength && !item.isOnline) {
                        if (item.isMergedGroup) {
                            item.originalSections.forEach(origSec => {
                                theoryAllocations.push({ section_id: origSec.id, room_id: null });
                                if (item.labSubjectSuggs) {
                                    item.labSubjectSuggs.forEach(subObj => {
                                        subObj.originalIds.forEach(origSubId => {
                                            const origSecHasSubject = labSubjects.some(sub =>
                                                sub.id === origSubId &&
                                                sub.program_name === origSec.program_name &&
                                                sub.semester === origSec.semester &&
                                                (sub.section_id === null || sub.section_id === origSec.id)
                                            );
                                            if (origSecHasSubject) {
                                                labAllocations.push({
                                                    section_id: origSec.id,
                                                    subject_id: origSubId,
                                                    room_id: null
                                                });
                                            }
                                        });
                                    });
                                }
                            });
                        } else {
                            theoryAllocations.push({ section_id: item.id, room_id: null });
                            if (item.labSubjectSuggs) {
                                item.labSubjectSuggs.forEach(subObj => {
                                    labAllocations.push({
                                        section_id: item.id,
                                        subject_id: subObj.subject.id,
                                        room_id: null
                                    });
                                });
                            }
                        }
                    }
                });

                const res = await api.post('/classes/save-room-allocations', { theoryAllocations, labAllocations });
                if (res.data.success) {
                    Swal.fire('Cleared!', 'All room allocations have been removed.', 'success');
                    setSelectedTheoryRooms({});
                    setSelectedLabRooms({});
                    fetchSuggestions();
                }
            } catch (error) {
                toast.error(error.response?.data?.message || 'Failed to clear allocations');
            } finally {
                setIsSaving(false);
            }
        }
    };

    const handleRefresh = () => {
        setSelectedTheoryRooms({});
        setSelectedLabRooms({});
        fetchSuggestions();
    };

    const handleApplySmartSuggestions = (autoSave = false) => {
        if (!sectionSuggestions.length) return;
        const nextTheory = {};
        const nextLabs = { ...selectedLabRooms };
        sectionSuggestions.forEach(sec => {
            if (sec.isOnline || sec.noStrength) return;
            if (sec.theorySugg?.room?.id) {
                nextTheory[sec.id] = sec.theorySugg.room.id;
            }
            (sec.labSubjectSuggs || []).forEach(subObj => {
                const bestLabId = subObj.suggestions?.[0]?.id;
                if (bestLabId) {
                    nextLabs[`${sec.id}_${subObj.subject.id}_all`] = bestLabId;
                }
            });
        });
        setSelectedTheoryRooms(nextTheory);
        setSelectedLabRooms(nextLabs);
        if (autoSave) {
            saveAllocationsToServer(nextTheory, nextLabs, 'All unused department rooms balanced & saved successfully!');
        } else {
            toast.info('Smart suggestions applied! Click "Save All Allocations" to save to database.');
        }
    };

    const baseRoomUsage = React.useMemo(() => {
        return computeBaseTheoryRoomUsage({
            rooms: [...rooms, ...fallbackTheoryRooms],
            sections
        });
    }, [rooms, fallbackTheoryRooms, sections]);

    const currentRoomAllocations = React.useMemo(() => {
        const counts = {};
        sectionSuggestions.forEach(sec => {
            if (sec.isOnline || sec.noStrength) return;
            const roomId = selectedTheoryRooms[sec.id] !== undefined
                ? selectedTheoryRooms[sec.id]
                : (sec.home_room_id || (sec.theorySugg ? sec.theorySugg.room.id : null));
            if (roomId && roomId !== 'none') counts[roomId] = (counts[roomId] || 0) + 1;
        });
        return counts;
    }, [sectionSuggestions, selectedTheoryRooms]);

    const currentLabLoadMap = React.useMemo(() => {
        const allLabPool = labRooms.length > 0 ? labRooms : rooms.filter(r => r.room_type === 'lab');
        const map = {};
        allLabPool.forEach(r => {
            map[String(r.id)] = Number(r.lab_allocation_count) || 0;
        });

        // Subtract old DB saved entries belonging to the currently displayed classes (exact unit match)
        const subtracted = new Set();
        sectionSuggestions.forEach(sec => {
            if (!sec.isMergedGroup) {
                (sec.labSubjectSuggs || []).forEach(subObj => {
                    const savedId = subObj.subject?.saved_room_id;
                    const k = `${sec.id}_${subObj.subject?.id}_${savedId}`;
                    if (savedId && map[String(savedId)] !== undefined && !subtracted.has(k)) {
                        subtracted.add(k);
                        map[String(savedId)] = Math.max(0, map[String(savedId)] - 1);
                    }
                });
            } else {
                (sec.originalSections || []).forEach(origSec => {
                    const raw = labSubjects.filter(sub =>
                        sub.program_name === origSec.program_name &&
                        sub.semester === origSec.semester &&
                        (!sub.department_id || Number(sub.department_id) === Number(origSec.department_id)) &&
                        (sub.section_id === null || sub.section_id === origSec.id)
                    );
                    raw.forEach(sub => {
                        const k = `${sec.merge_group_id}_${sub.id}_${sub.saved_room_id}`;
                        if (sub.saved_room_id && map[String(sub.saved_room_id)] !== undefined && !subtracted.has(k)) {
                            subtracted.add(k);
                            map[String(sub.saved_room_id)] = Math.max(0, map[String(sub.saved_room_id)] - 1);
                        }
                    });
                });
            }
        });

        // Add live UI/DB selected allocations across displayed classes (weighted by weekly blocks)
        sectionSuggestions.forEach(sec => {
            if (sec.isOnline || sec.noStrength || !sec.labSubjectSuggs) return;
            sec.labSubjectSuggs.forEach(subObj => {
                const key = `${sec.id}_${subObj.subject.id}_all`;
                const curId = selectedLabRooms[key] || subObj.subject.saved_room_id || subObj.suggestions[0]?.id;
                if (curId) {
                    const idKey = String(curId);
                    map[idKey] = (map[idKey] || 0) + (subObj.weeklyBlocks || 1);
                }
            });
        });

        return map;
    }, [sectionSuggestions, labRooms, rooms, labSubjects, selectedLabRooms]);

    const overviewStats = React.useMemo(() => {
        let totalClasses = 0;
        let allocatedClasses = 0;

        sectionSuggestions.forEach(sec => {
            totalClasses++;
            if (!sec.isOnline && sec.home_room_id) {
                allocatedClasses++;
            }
        });

        const roomPools = getFilteredTheoryRoomPools({
            rooms,
            allSharedRooms,
            selectedBuilding,
            selectedDepartment,
            selectedFloor,
            baseRoomUsage,
            currentRoomAllocations
        });

        // Only flag imbalance if a department that actually has offline active classes has BOTH unused rooms & 2+ stacked rooms
        const activeDeptIds = [...new Set(
            sectionSuggestions
                .filter(sec => !sec.isOnline && !sec.noStrength && sec.department_id)
                .map(sec => String(sec.department_id))
        )];
        let imbalancedPendingCount = 0;
        let imbalancedMultiCount = 0;
        activeDeptIds.forEach(dId => {
            const deptPool = getFilteredTheoryRoomPools({
                rooms,
                allSharedRooms,
                selectedBuilding,
                selectedDepartment: dId,
                selectedFloor,
                baseRoomUsage,
                currentRoomAllocations
            });
            const multiCnt = deptPool.usedRooms.filter(
                r => ((baseRoomUsage[r.id] || 0) + (currentRoomAllocations[r.id] || 0)) >= 2
            ).length;
            if (deptPool.availableRooms.length > 0 && multiCnt > 0) {
                imbalancedPendingCount += deptPool.availableRooms.length;
                imbalancedMultiCount += multiCnt;
            }
        });

        // Detect undersized saved lab assignments AND weekly lab slot overloads (> 24 blocks/week per lab)
        const allLabPool = labRooms.length > 0 ? labRooms : rooms.filter(r => r.room_type === 'lab');
        let labMismatchCount = 0;
        let labOverloadCount = 0;
        const overloadedLabNamesMap = new Map();
        sectionSuggestions.forEach(sec => {
            if (sec.isOnline || sec.noStrength || !sec.labSubjectSuggs) return;
            sec.labSubjectSuggs.forEach(subObj => {
                const key = `${sec.id}_${subObj.subject.id}_all`;
                const curId = selectedLabRooms[key] || subObj.subject.saved_room_id || subObj.suggestions[0]?.id;
                if (!curId) return;
                const curLab = allLabPool.find(r => String(r.id) === String(curId));
                const bestLab = subObj.suggestions?.[0];
                const minMargin = subObj.labStrength > 60 ? 0.85 : 0.90;
                if (curLab && bestLab && Number(curLab.capacity) > 0 && Number(curLab.capacity) < subObj.labStrength * minMargin && Number(bestLab.capacity) > Number(curLab.capacity)) {
                    labMismatchCount++;
                }
                const curLoad = currentLabLoadMap[String(curId)] || 0;
                if (curLab && bestLab && curLoad > MAX_WEEKLY_LAB_BLOCKS && String(bestLab.id) !== String(curId)) {
                    labOverloadCount++;
                    overloadedLabNamesMap.set(curLab.room_number, curLoad);
                }
            });
        });

        const overloadedLabSummary = Array.from(overloadedLabNamesMap.entries())
            .map(([name, cnt]) => `${name} (${cnt}/${MAX_WEEKLY_LAB_BLOCKS})`)
            .join(', ');

        const unallocatedClasses = sectionSuggestions.filter(sec => {
            if (sec.isOnline || sec.noStrength) return false;
            const curId = selectedTheoryRooms[sec.id] !== undefined
                ? selectedTheoryRooms[sec.id]
                : (sec.home_room_id || (sec.theorySugg ? sec.theorySugg.room.id : 'none'));
            return !curId || curId === 'none';
        });

        return {
            totalClasses,
            allocatedClasses,
            totalRooms: roomPools.totalRooms.length,
            roomsUsed: roomPools.usedRooms.length,
            availableRooms: roomPools.availableRooms.length,
            availableRoomNumbers: roomPools.availableRooms.map(r => r.room_number),
            unallocatedClassesCount: unallocatedClasses.length,
            unallocatedClassNames: unallocatedClasses.map(s => s.display_name),
            sharedRoomsCount: roomPools.sharedRooms.length,
            multiAllocatedRoomsCount: imbalancedMultiCount,
            imbalancedPendingCount,
            labMismatchCount,
            labOverloadCount,
            overloadedLabSummary
        };
    }, [sectionSuggestions, rooms, labRooms, allSharedRooms, currentRoomAllocations, selectedLabRooms, currentLabLoadMap, baseRoomUsage, selectedBuilding, selectedFloor, selectedDepartment, selectedTheoryRooms]);

    const handleExportAllocations = async () => {
        if (!displayedSuggestions.length) {
            return toast.warning('No allocation data to export.');
        }

        const allLabPool = labRooms.length > 0 ? labRooms : rooms.filter(r => r.room_type === 'lab');

        const prepared = displayedSuggestions.map(sec => {
            const dept = departments.find(d => String(d.id) === String(sec.department_id));
            const currentRoomId = selectedTheoryRooms[sec.id] !== undefined
                ? selectedTheoryRooms[sec.id]
                : (sec.home_room_id || (sec.theorySugg ? sec.theorySugg.room.id : 'none'));
            const roomObj = currentRoomId && currentRoomId !== 'none'
                ? [...rooms, ...fallbackTheoryRooms].find(r => String(r.id) === String(currentRoomId))
                : null;

            let theoryRoomLabel = 'Floating / None';
            if (sec.isOnline) theoryRoomLabel = 'Online (No Room)';
            else if (sec.noStrength) theoryRoomLabel = 'Define Strength First';
            else if (roomObj) theoryRoomLabel = roomObj.room_number;

            const labAllocList = (sec.labSubjectSuggs || []).map(subObj => {
                const key = `${sec.id}_${subObj.subject.id}_all`;
                const labRoomId = selectedLabRooms[key] || subObj.subject.saved_room_id || (subObj.suggestions[0]?.id) || null;
                const labObj = labRoomId ? allLabPool.find(r => String(r.id) === String(labRoomId)) : null;
                const subjLabel = subObj.subject.short_code || subObj.subject.full_name;
                if (!labObj) return `${subjLabel}: Unassigned`;
                const bldg = labObj.building_name ? ` (${labObj.building_name})` : '';
                return `${subjLabel} -> ${labObj.room_number}${bldg}`;
            });

            return {
                department: dept ? `${dept.name}${dept.short_code ? ` (${dept.short_code})` : ''}` : '-',
                class_section: sec.display_name,
                semester: sec.semester ?? '-',
                strength: sec.student_strength || 0,
                mode: sec.isOnline ? 'Online' : 'Offline',
                saved_home_room: sec.home_room_number || 'Not Assigned',
                theory_room: theoryRoomLabel,
                theory_building: roomObj?.building_name || '-',
                theory_capacity: roomObj?.capacity ?? '-',
                room_ownership: roomObj
                    ? ((!roomObj.department_id || roomObj.department_id == 0)
                        ? 'Shared'
                        : (roomObj.department_short_code || roomObj.department_name || 'Own Dept'))
                    : '-',
                smart_room: roomObj ? (Number(roomObj.is_smart_room) === 1 ? 'Yes' : 'No') : '-',
                lab_allocations: labAllocList.length > 0 ? labAllocList.join(' | ') : '-'
            };
        });

        const currentDate = new Date().toISOString().split('T')[0];
        const deptSlug = selectedDepartment && selectedDepartment !== 'all'
            ? (departments.find(d => String(d.id) === String(selectedDepartment))?.short_code || 'Dept')
            : 'All_Depts';

        await exportToExcel({
            filename: `Room_Allocations_${deptSlug}_${currentDate}`,
            sheetName: 'Room_Allocations',
            columns: [
                { header: 'S.No.', key: (_row, idx) => idx + 1, type: 'number', align: 'center' },
                { header: 'Department', key: 'department' },
                { header: 'Class & Section', key: 'class_section' },
                { header: 'Semester', key: 'semester', type: 'number' },
                { header: 'Strength', key: 'strength', type: 'number' },
                { header: 'Mode', key: 'mode' },
                { header: 'Saved Home Room', key: 'saved_home_room' },
                { header: 'Assigned / Suggested Theory Room', key: 'theory_room' },
                { header: 'Theory Building', key: 'theory_building' },
                { header: 'Theory Room Capacity', key: 'theory_capacity', type: 'number' },
                { header: 'Ownership', key: 'room_ownership' },
                { header: 'Smart Room', key: 'smart_room' },
                { header: 'Lab Allocations', key: 'lab_allocations' }
            ],
            data: prepared,
            notes: [
                '✅ Includes Class Strength, Saved Home Room, Current/Suggested Theory Room, Building, Capacity, and Lab Allocations',
                '✅ Reflects current Building, Department, and Session filter selections'
            ]
        });
    };

    return (
        <div className="page-content">
            <PageHeader
                title="Smart Room Allocator"
                subtitle="Intelligently suggest optimal rooms and labs based on class student strength and room capacity"
                icon="bi-lightbulb-fill"
                rightContent={
                    <div className="d-flex align-items-center gap-2">
                        <span className="text-muted small fw-semibold text-uppercase d-none d-sm-inline">Academic Session</span>
                        <select
                            className="form-select form-select-sm bg-white rounded-pill border px-3 shadow-sm w-auto fw-semibold"
                            style={{ minWidth: '175px', color: 'var(--text-primary)' }}
                            value={selectedSession}
                            onChange={(e) => {
                                setSelectedSession(e.target.value);
                                setSelectedSemester('all');
                            }}
                        >
                            {sessions.map(s => (
                                <option key={s.id} value={s.id}>{s.name} {s.is_active ? '(Active)' : ''}</option>
                            ))}
                        </select>
                    </div>
                }
            />

            {sectionSuggestions.length > 0 && !loading && (
                <div className="row g-3 mb-4">
                    <div className="col-md-2 col-6">
                        <div className="card bg-primary bg-opacity-10 border-primary border-opacity-25 h-100 shadow-sm cursor-pointer" onClick={() => openStatsModal('total', 'Total Classes')} style={{ cursor: 'pointer' }}>
                            <div className="card-body py-3 text-center">
                                <h6 className="text-primary opacity-75 mb-1">Total Classes</h6>
                                <h3 className="text-primary mb-0 fw-bold">{overviewStats.totalClasses}</h3>
                                <div className="text-primary opacity-75 mt-1" style={{ fontSize: '0.65rem', lineHeight: '1.2' }}>Active sections</div>
                            </div>
                        </div>
                    </div>
                    <div className="col-md-2 col-6">
                        <div className="card bg-success bg-opacity-10 border-success border-opacity-25 h-100 shadow-sm cursor-pointer" onClick={() => openStatsModal('allocated', 'Allocated Classes')} style={{ cursor: 'pointer' }}>
                            <div className="card-body py-3 text-center">
                                <h6 className="text-success opacity-75 mb-1">Allocated</h6>
                                <h3 className="text-success mb-0 fw-bold">{overviewStats.allocatedClasses}</h3>
                                <div className="text-success opacity-75 mt-1" style={{ fontSize: '0.65rem', lineHeight: '1.2' }}>Saved in database</div>
                            </div>
                        </div>
                    </div>
                    <div className="col-md-2 col-6">
                        <div className="card bg-warning bg-opacity-10 border-warning border-opacity-25 h-100 shadow-sm cursor-pointer" onClick={() => openStatsModal('totalRooms', 'Total Theory Rooms')} style={{ cursor: 'pointer' }}>
                            <div className="card-body py-3 text-center">
                                <h6 className="text-warning-emphasis opacity-75 mb-1">Total Rooms</h6>
                                <h3 className="text-warning-emphasis mb-0 fw-bold">{overviewStats.totalRooms}</h3>
                                <div className="text-warning-emphasis opacity-75 mt-1" style={{ fontSize: '0.65rem', lineHeight: '1.2' }}>Assigned to dept</div>
                            </div>
                        </div>
                    </div>
                    <div className="col-md-2 col-6">
                        <div className="card bg-info bg-opacity-10 border-info border-opacity-25 h-100 shadow-sm cursor-pointer" onClick={() => openStatsModal('roomsUsed', 'Rooms Used')} style={{ cursor: 'pointer' }}>
                            <div className="card-body py-3 text-center">
                                <h6 className="text-info-emphasis opacity-75 mb-1">Rooms Used</h6>
                                <h3 className="text-info-emphasis mb-0 fw-bold">{overviewStats.roomsUsed}</h3>
                                <div className="text-info-emphasis opacity-75 mt-1" style={{ fontSize: '0.65rem', lineHeight: '1.2' }}>Currently allocated</div>
                            </div>
                        </div>
                    </div>
                    <div className="col-md-2 col-6">
                        <div className="card bg-secondary bg-opacity-10 border-secondary border-opacity-25 h-100 shadow-sm cursor-pointer" onClick={() => openStatsModal('available', 'Rooms Pending (Available)')} style={{ cursor: 'pointer' }}>
                            <div className="card-body py-3 text-center">
                                <h6 className="text-secondary opacity-75 mb-1">Rooms Pending</h6>
                                <h3 className="text-secondary mb-0 fw-bold">{overviewStats.availableRooms}</h3>
                                <div className="text-secondary opacity-75 mt-1" style={{ fontSize: '0.65rem', lineHeight: '1.2' }}>Available to use</div>
                            </div>
                        </div>
                    </div>
                    <div className="col-md-2 col-6">
                        <div className="card bg-danger bg-opacity-10 border-danger border-opacity-25 h-100 shadow-sm cursor-pointer" onClick={() => openStatsModal('shared', 'Shared Rooms (Classrooms & Labs)')} style={{ cursor: 'pointer' }}>
                            <div className="card-body py-3 text-center">
                                <h6 className="text-danger opacity-75 mb-1">Shared Rooms</h6>
                                <h3 className="text-danger mb-0 fw-bold">{overviewStats.sharedRoomsCount}</h3>
                                <div className="text-danger opacity-75 mt-1" style={{ fontSize: '0.65rem', lineHeight: '1.2' }}>General &amp; Multi-Dept</div>
                            </div>
                        </div>
                    </div>
                </div>
            )}

            <div className="card mb-4">
                <div className="card-body">
                    <div className="row g-3">
                        <div className="col-xl col-md-4 col-sm-6">
                            <label className="form-label text-muted small fw-semibold text-uppercase mb-2">Building</label>
                            <select
                                className="form-select border-0 bg-light fw-medium"
                                value={selectedBuilding}
                                onChange={(e) => {
                                    setSelectedBuilding(e.target.value);
                                    setSelectedFloor('all');
                                    setSelectedDepartment('all'); // Reset dept when building changes
                                    setSelectedSemester('all');
                                }}
                            >
                                <option value="all">All Buildings</option>
                                {buildings.map(b => (
                                    <option key={b.id} value={b.id}>{b.name}</option>
                                ))}
                            </select>
                        </div>
                        <div className="col-xl col-md-4 col-sm-6">
                            <label className="form-label text-muted small fw-semibold text-uppercase mb-2">Floor</label>
                            <select
                                className="form-select border-0 bg-light fw-medium"
                                value={selectedFloor}
                                onChange={(e) => setSelectedFloor(e.target.value)}
                            >
                                <option value="all">All Floors</option>
                                {FLOOR_OPTIONS.map(opt => (
                                    <option key={opt.short} value={opt.short}>{opt.label}</option>
                                ))}
                            </select>
                        </div>
                        <div className="col-xl col-md-4 col-sm-6">
                            <label className="form-label text-muted small fw-semibold text-uppercase mb-2">Department</label>
                            <select
                                className="form-select border-0 bg-light fw-medium"
                                value={selectedDepartment}
                                onChange={(e) => {
                                    setSelectedDepartment(e.target.value);
                                    setSelectedSemester('all');
                                }}
                            >
                                <option value="all">All Departments</option>
                                {(selectedBuilding === 'all'
                                    ? departments
                                    : departments.filter(d => {
                                        const b = buildings.find(bldg => bldg.id.toString() === selectedBuilding.toString());
                                        return b && b.department_ids && b.department_ids.includes(d.id);
                                    })
                                ).map(d => (
                                    <option key={d.id} value={d.id}>{d.name} ({d.short_code})</option>
                                ))}
                            </select>
                        </div>
                        <div className="col-xl col-md-4 col-sm-6">
                            <label className="form-label text-muted small fw-semibold text-uppercase mb-2">Semester / Year</label>
                            <select
                                className="form-select border-0 bg-light fw-medium"
                                value={selectedSemester}
                                onChange={(e) => setSelectedSemester(e.target.value)}
                            >
                                <option value="all">All Semesters ({sectionSuggestions.length})</option>
                                {semesterOptions.map(opt => (
                                    <option key={opt.value} value={opt.value}>{opt.label}</option>
                                ))}
                            </select>
                        </div>
                        <div className="col-xl col-md-4 col-sm-6">
                            <label className="form-label text-muted small fw-semibold text-uppercase mb-2">Search Class</label>
                            <input
                                type="text"
                                className="form-control border-0 bg-light"
                                placeholder="e.g., MCA, BTech..."
                                value={searchTerm}
                                onChange={(e) => setSearchTerm(e.target.value)}
                            />
                        </div>
                    </div>
                </div>
            </div>

            {sectionSuggestions.length > 0 && !loading && (
                (overviewStats.imbalancedPendingCount > 0 && overviewStats.multiAllocatedRoomsCount > 0) ||
                overviewStats.availableRooms > 0 ||
                overviewStats.unallocatedClassesCount > 0 ||
                overviewStats.labMismatchCount > 0 ||
                overviewStats.labOverloadCount > 0
            ) && (
                <div className="alert alert-warning border-warning shadow-sm d-flex flex-wrap justify-content-between align-items-center gap-3 mb-4">
                    <div className="d-flex align-items-start gap-2">
                        <i className="bi bi-exclamation-triangle-fill fs-5 text-warning-emphasis mt-1"></i>
                        <div>
                            <div className="fw-bold text-dark">
                                {overviewStats.imbalancedPendingCount > 0 && overviewStats.multiAllocatedRoomsCount > 0
                                    ? `${overviewStats.imbalancedPendingCount} Department Classroom(s) Are Pending/Free While ${overviewStats.multiAllocatedRoomsCount} Room(s) Have 2+ Saved Classes`
                                    : overviewStats.availableRooms > 0
                                        ? `${overviewStats.availableRooms} Room(s) Abhi Tak Kisi Class Ko Allot Nahi Hue: ${overviewStats.availableRoomNumbers.slice(0, 6).join(', ')}${overviewStats.availableRoomNumbers.length > 6 ? ` (+${overviewStats.availableRoomNumbers.length - 6} more)` : ''}`
                                        : overviewStats.unallocatedClassesCount > 0
                                            ? `${overviewStats.unallocatedClassesCount} Class(es) Without Theory Room: ${overviewStats.unallocatedClassNames.slice(0, 4).join(', ')}${overviewStats.unallocatedClassNames.length > 4 ? '...' : ''}`
                                            : overviewStats.labOverloadCount > 0
                                                ? `Lab Weekly Slot Overload: ${overviewStats.overloadedLabSummary} Exceeds ${MAX_WEEKLY_LAB_BLOCKS} Slots/Week (${overviewStats.labOverloadCount} lab(s) need rebalancing)`
                                                : `${overviewStats.labMismatchCount} Lab Allocation(s) Are Assigned to Labs Smaller Than Class Strength Margin`}
                            </div>
                            <div className="small text-muted">
                                1st Year ko Ground/1st Floor (A/B) &amp; Smart Rooms, AIML/2nd Year ko Smart/Project Rooms priority milti hai. Click <strong>Auto-Balance &amp; Save Rooms</strong> to apply or inspect unassigned rooms.
                            </div>
                        </div>
                    </div>
                    <div className="d-flex flex-wrap gap-2">
                        {overviewStats.availableRooms > 0 && (
                            <button
                                className="btn btn-sm btn-danger fw-semibold shadow-sm"
                                onClick={() => openStatsModal('available', 'Unassigned / Missing Rooms (Not Yet Allotted)')}
                            >
                                <i className="bi bi-exclamation-circle me-1"></i>
                                Alert: Pending Rooms ({overviewStats.availableRooms})
                            </button>
                        )}
                        <button
                            className="btn btn-sm btn-outline-dark fw-semibold"
                            onClick={() => handleApplySmartSuggestions(false)}
                            disabled={isSaving}
                        >
                            Preview Suggestions
                        </button>
                        <button
                            className="btn btn-sm btn-warning fw-bold text-dark shadow-sm"
                            onClick={() => handleApplySmartSuggestions(true)}
                            disabled={isSaving}
                        >
                            <i className="bi bi-magic me-1"></i>
                            {isSaving ? 'Balancing...' : 'Auto-Balance & Save Rooms'}
                        </button>
                    </div>
                </div>
            )}

            <div className="card shadow-sm border-0 rounded-3">
                <div className="card-header bg-white border-bottom py-3 d-flex flex-wrap justify-content-between align-items-center gap-2">
                    <h5 className="mb-0 fw-bold d-flex align-items-center gap-2">
                        <i className="bi bi-magic text-warning"></i>
                        <span>Room Suggestions</span>
                        {sectionSuggestions.length > 0 && !loading && (
                            <span className="badge bg-primary bg-opacity-10 text-primary border border-primary border-opacity-25 rounded-pill fs-6 fw-semibold px-3 py-1">
                                {displayedSuggestions.length} / {sectionSuggestions.length}
                            </span>
                        )}
                    </h5>
                    {sectionSuggestions.length > 0 && !loading && (
                        <div className="d-flex flex-wrap gap-2">
                            <button
                                className="btn btn-sm btn-outline-success d-inline-flex align-items-center justify-content-center"
                                onClick={handleExportAllocations}
                                disabled={isSaving}
                                title="Export Allocations to Excel"
                            >
                                <i className="bi bi-file-earmark-excel me-md-2"></i>
                                <span className="d-none d-md-inline">Export Excel</span>
                            </button>
                            <button
                                className="btn btn-sm btn-outline-danger d-inline-flex align-items-center justify-content-center"
                                onClick={handleClearAll}
                                disabled={isSaving}
                                title="Clear All Allocations"
                            >
                                <i className="bi bi-eraser me-md-2"></i>
                                <span className="d-none d-md-inline">Clear All</span>
                            </button>
                            <button
                                className="btn btn-sm btn-outline-primary d-inline-flex align-items-center justify-content-center"
                                onClick={() => handleApplySmartSuggestions(false)}
                                disabled={isSaving}
                                title="Auto-assign unused own-department rooms first across all classes"
                            >
                                <i className="bi bi-magic me-md-2"></i>
                                <span className="d-none d-md-inline">Apply Suggestions</span>
                            </button>
                            <button
                                className="btn btn-sm btn-light border d-inline-flex align-items-center justify-content-center"
                                onClick={handleRefresh}
                                disabled={isSaving}
                                title="Refresh"
                            >
                                <i className="bi bi-arrow-clockwise me-md-2"></i>
                                <span className="d-none d-md-inline">Refresh</span>
                            </button>
                            <button
                                className="btn btn-sm btn-primary shadow-sm d-inline-flex align-items-center justify-content-center"
                                onClick={handleSaveAllocations}
                                disabled={isSaving}
                            >
                                <i className="bi bi-save me-1 me-md-2"></i>
                                <span className="d-none d-md-inline">{isSaving ? 'Saving...' : 'Save All Allocations'}</span>
                                <span className="d-inline d-md-none">{isSaving ? '...' : 'Save'}</span>
                            </button>
                        </div>
                    )}
                </div>
                <div className="card-body p-0">
                    {loading ? (
                        <div className="text-center py-5 text-muted">
                            <div className="spinner-border text-primary mb-3" role="status"></div>
                            <p>Analyzing optimal room fits...</p>
                        </div>
                    ) : displayedSuggestions.length === 0 ? (
                        <div className="text-center py-5 text-muted">
                            <i className="bi bi-box-seam fs-1 mb-3 d-block text-secondary opacity-50"></i>
                            <p className="mb-0">No classes found for the selected filters.</p>
                        </div>
                    ) : (
                        <div className="table-responsive">
                            <table className="table table-hover align-middle mb-0">
                                <thead className="table-light">
                                    <tr>
                                        <th className="ps-4 py-3 text-muted" style={{ width: '56px' }}>#</th>
                                        <th className="px-4 py-3">Class &amp; Section</th>
                                        <th className="py-3 text-center">Strength</th>
                                        <th className="py-3">Home Room</th>
                                        <th className="py-3 text-primary">Suggested Theory Room</th>
                                        <th className="py-3 px-4 text-center">Lab Suggestions</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {displayedSuggestions.map((sec, rowIdx) => {
                                        return (
                                            <tr
                                                key={sec.id}
                                                className={`align-middle ${sec.isMergedGroup ? 'table-primary bg-opacity-25' : ''}`}
                                            >
                                                <td className="ps-4 fw-semibold text-muted">{rowIdx + 1}</td>
                                                <td className="px-4">
                                                    <div className="fw-bold text-dark d-flex align-items-center gap-1 flex-wrap">
                                                        <span>{sec.display_name}</span>
                                                        {isFirstYearClass(sec) && <span className="badge bg-success bg-opacity-10 text-success border border-success-subtle" style={{ fontSize: '0.68rem' }}>1st Year Priority</span>}
                                                        {isAimlClass(sec) && <span className="badge bg-primary bg-opacity-10 text-primary border border-primary-subtle" style={{ fontSize: '0.68rem' }}>AIML · Smart Pref</span>}
                                                        {!isFirstYearClass(sec) && !isAimlClass(sec) && isSecondYearClass(sec) && <span className="badge bg-info bg-opacity-10 text-info-emphasis border border-info-subtle" style={{ fontSize: '0.68rem' }}>2nd Year</span>}
                                                    </div>
                                                </td>
                                                <td className="text-center">
                                                    {editingStrength === sec.id ? (
                                                        <div className="input-group input-group-sm mx-auto" style={{ maxWidth: '120px' }}>
                                                            <input
                                                                type="number"
                                                                className="form-control text-center"
                                                                value={tempStrength}
                                                                onChange={(e) => setTempStrength(e.target.value)}
                                                                onKeyDown={(e) => {
                                                                    if (e.key === 'Enter') handleUpdateStrength(sec.id);
                                                                    if (e.key === 'Escape') setEditingStrength(null);
                                                                }}
                                                                autoFocus
                                                            />
                                                            <button
                                                                className="btn btn-success"
                                                                onClick={() => handleUpdateStrength(sec.id)}
                                                                disabled={isUpdatingStrength}
                                                            >
                                                                {isUpdatingStrength ? <span className="spinner-border spinner-border-sm"></span> : <i className="bi bi-check2"></i>}
                                                            </button>
                                                        </div>
                                                    ) : (
                                                        sec.isMergedGroup ? (
                                                            <span className="badge bg-secondary p-2">
                                                                <i className="bi bi-people-fill me-1"></i> {sec.student_strength || 0}
                                                            </span>
                                                        ) : (
                                                            <span
                                                                className="badge bg-secondary p-2"
                                                                style={{ cursor: 'pointer' }}
                                                                onClick={() => {
                                                                    setTempStrength(sec.student_strength || '');
                                                                    setEditingStrength(sec.id);
                                                                }}
                                                                title="Click to update strength"
                                                            >
                                                                <i className="bi bi-people-fill me-1"></i> {sec.student_strength || 0}
                                                                <i className="bi bi-pencil-square ms-2 opacity-75 small"></i>
                                                            </span>
                                                        )
                                                    )}
                                                </td>
                                                <td>
                                                    {sec.home_room_number ? (
                                                        <span className="text-muted fw-medium"><i className="bi bi-geo-alt-fill me-1"></i>{sec.home_room_number}</span>
                                                    ) : (
                                                        <span className="text-muted fst-italic">Not Assigned</span>
                                                    )}
                                                </td>
                                                <td>
                                                    {sec.isOnline ? (
                                                        <span className="text-info small fw-semibold"><i className="bi bi-laptop me-1"></i> Online Mode - No Room Required</span>
                                                    ) : sec.noStrength ? (
                                                        <span className="text-danger small fw-semibold"><i className="bi bi-x-circle-fill me-1"></i> Please define strength first</span>
                                                    ) : (sec.theorySugg || sec.home_room_id) ? (
                                                        <div className="mb-0">
                                                            <select
                                                                className="form-select form-select-sm border-primary mb-1 fw-semibold"
                                                                value={selectedTheoryRooms[sec.id] !== undefined ? selectedTheoryRooms[sec.id] : (sec.home_room_id || (sec.theorySugg ? sec.theorySugg.room.id : 'none'))}
                                                                onChange={(e) => {
                                                                    const val = e.target.value;
                                                                    const currentId = selectedTheoryRooms[sec.id] !== undefined ? selectedTheoryRooms[sec.id] : (sec.home_room_id || (sec.theorySugg ? sec.theorySugg.room.id : 'none'));
                                                                    const usage = currentRoomAllocations ? (currentRoomAllocations[val] || 0) : 0;
                                                                    if (val !== 'none' && usage >= 2 && val != currentId) {
                                                                        Swal.fire({
                                                                            icon: 'warning',
                                                                            title: 'Room Over-allocated',
                                                                            text: 'This room has already been allocated to 2 classes. Allocating it to more classes may cause scheduling conflicts in the timetable. A maximum of 2 classes per room is recommended.',
                                                                            confirmButtonText: 'Okay'
                                                                        });
                                                                    }
                                                                    setSelectedTheoryRooms({ ...selectedTheoryRooms, [sec.id]: val });
                                                                }}
                                                            >
                                                                <option value="none" style={{ backgroundColor: '#fff', color: '#dc3545', fontWeight: 'bold' }}>N/A (No Permanent Room)</option>
                                                                {getSelectableTheoryRooms({
                                                                    rooms,
                                                                    fallbackTheoryRooms,
                                                                    item: sec,
                                                                    selectedBuilding,
                                                                    selectedDepartment,
                                                                    selectedFloor,
                                                                    currentSelectedRoomId: selectedTheoryRooms[sec.id] !== undefined ? selectedTheoryRooms[sec.id] : (sec.home_room_id || (sec.theorySugg ? sec.theorySugg.room.id : 'none'))
                                                                }).map(r => {
                                                                    const isShared = r._tier === 2;
                                                                    const isOtherDept = r._tier === 3;
                                                                    const isMultiDept = r._tier === 1;
                                                                    let buildingText = (!selectedBuilding || selectedBuilding === 'all') && r.building_name ? ` (${r.building_name})` : '';
                                                                    let deptText = '';
                                                                    if (isShared) {
                                                                        deptText = ' [Shared]';
                                                                    } else if (isOtherDept) {
                                                                        deptText = ` [Other Dept: ${r.department_short_code || r.department_name || 'Other'}]`;
                                                                    } else if (isMultiDept || !selectedDepartment || selectedDepartment === 'all') {
                                                                        deptText = ` [${r.department_short_code || 'Own Dept'}]`;
                                                                    }

                                                                    return (
                                                                        <option
                                                                            key={r.id}
                                                                            value={r.id}
                                                                            style={{
                                                                                backgroundColor: isOtherDept ? '#fef2f2' : (isShared ? '#fffbeb' : (isMultiDept ? '#eff6ff' : '#f0fdf4')),
                                                                                color: isOtherDept ? '#b91c1c' : (isShared ? '#b45309' : (isMultiDept ? '#1d4ed8' : '#15803d')),
                                                                                fontWeight: 'bold'
                                                                            }}
                                                                        >
                                                                            {Number(r.is_smart_room) === 1 ? '🌟 ' : ''}{r.room_number}{r._floorLabel ? ` (${r._floorLabel})` : ''}{buildingText} - Cap: {r.capacity}{deptText}
                                                                        </option>
                                                                    );
                                                                })}
                                                            </select>

                                                            {/* Display room type tag, warnings or capacity mismatches */}
                                                            {(() => {
                                                                const currentRoomId = selectedTheoryRooms[sec.id] !== undefined ? selectedTheoryRooms[sec.id] : (sec.home_room_id || (sec.theorySugg ? sec.theorySugg.room.id : 'none'));
                                                                if (currentRoomId === 'none') {
                                                                    return (
                                                                        <div className="mb-1 d-flex gap-1 flex-wrap mt-1">
                                                                            <span className="badge bg-danger bg-opacity-10 text-danger border border-danger small">
                                                                                <i className="bi bi-x-circle me-1"></i> Floating / Any Room
                                                                            </span>
                                                                        </div>
                                                                    );
                                                                }
                                                                const roomObj = [...rooms, ...fallbackTheoryRooms].find(r => r.id == currentRoomId);
                                                                const roomTier = roomObj ? getTheoryRoomTier(roomObj, (selectedDepartment && selectedDepartment !== 'all') ? selectedDepartment : sec.department_id) : 2;
                                                                const isSharedRoomObj = roomTier === 2;
                                                                const isOtherDeptObj = roomTier === 3;
                                                                const isMultiDeptObj = roomTier === 1;
                                                                const conflicts = getTheoryConflicts(currentRoomId, sec.id);

                                                                let bufferRatio = 0.85;
                                                                const semNum = parseInt(sec.semester, 10);
                                                                if (!isNaN(semNum) && semNum >= 6) {
                                                                    bufferRatio = 0.70;
                                                                }
                                                                const adjustedStrength = (sec.student_strength || 0) * bufferRatio;

                                                                return (
                                                                    <>
                                                                        {roomObj && (
                                                                            <div className="mb-1 d-flex gap-1 flex-wrap">
                                                                                {isSharedRoomObj ? (
                                                                                    <span className="badge bg-warning text-dark border border-warning small"><i className="bi bi-diagram-3-fill me-1"></i>Shared Room</span>
                                                                                ) : isOtherDeptObj ? (
                                                                                    <span className="badge bg-danger bg-opacity-10 text-danger border border-danger small"><i className="bi bi-building-exclamation me-1"></i>Other Dept: {roomObj.department_short_code || roomObj.department_name || 'Other'}</span>
                                                                                ) : isMultiDeptObj ? (
                                                                                    <span className="badge bg-info bg-opacity-10 text-info-emphasis border border-info small"><i className="bi bi-building-gear me-1"></i>{roomObj.department_short_code || roomObj.department_name || 'Multi-Dept'}</span>
                                                                                ) : (
                                                                                    <span className="badge bg-success text-white border border-success small"><i className="bi bi-building-check me-1"></i>{roomObj.department_short_code || roomObj.department_name || 'Own Dept'}</span>
                                                                                )}
                                                                                {Number(roomObj.is_smart_room) === 1 && (
                                                                                    <span className="badge bg-primary text-white border border-primary small"><i className="bi bi-projector-fill me-1"></i>Smart Room</span>
                                                                                )}
                                                                            </div>
                                                                        )}
                                                                        {roomObj && roomObj.capacity < adjustedStrength && (
                                                                            <div className="text-danger small fst-italic mt-1"><i className="bi bi-exclamation-triangle me-1"></i>Room capacity is smaller than allowed margin</div>
                                                                        )}
                                                                        {(() => {
                                                                            const uiConflicts = getTheoryConflicts(currentRoomId, sec.id);
                                                                            const filteredDbConflicts = filterExternalDbConflicts(roomObj, sections, uiConflicts);
                                                                            const allConflicts = [...uiConflicts, ...filteredDbConflicts];
                                                                            if (allConflicts.length === 0) return null;

                                                                            return (
                                                                                <div className="alert alert-info small py-1 px-2 mt-1 mb-0 border-0">
                                                                                    <div className="mb-1">
                                                                                        <i className="bi bi-info-circle-fill me-1"></i>
                                                                                        <strong>Current Saved Class Room:</strong> Also allocated to:
                                                                                    </div>
                                                                                    <div className="d-flex flex-wrap gap-1">
                                                                                        {allConflicts.slice(0, 4).map((c, i) => <span key={i} className="badge bg-info bg-opacity-10 text-info-emphasis border border-info-subtle">{c}</span>)}
                                                                                        {allConflicts.length > 4 && <span className="badge bg-secondary bg-opacity-10 text-secondary border border-secondary">+{allConflicts.length - 4} more</span>}
                                                                                    </div>
                                                                                </div>
                                                                            );
                                                                        })()}
                                                                    </>
                                                                );
                                                            })()}
                                                            
                                                            {/* Suggestion Button if overridden by DB */}
                                                            {sec.theorySugg && (selectedTheoryRooms[sec.id] !== undefined ? selectedTheoryRooms[sec.id] : sec.home_room_id) != sec.theorySugg.room.id && (
                                                                <div className="mt-2 text-end">
                                                                    <button 
                                                                        className="btn btn-sm btn-outline-primary py-0 px-2 rounded-pill shadow-sm bg-white" 
                                                                        style={{ fontSize: '0.75rem' }}
                                                                        onClick={() => setSelectedTheoryRooms({ ...selectedTheoryRooms, [sec.id]: sec.theorySugg.room.id })}
                                                                        title="Apply smart suggestion"
                                                                    >
                                                                        <i className="bi bi-magic me-1 text-warning"></i> Suggest: {sec.theorySugg.room.room_number}
                                                                    </button>
                                                                </div>
                                                            )}
                                                        </div>
                                                    ) : (
                                                        <span className="text-danger small"><i className="bi bi-exclamation-circle me-1"></i> No theory rooms available</span>
                                                    )}
                                                </td>
                                                <td className="px-4 text-center">
                                                    {!sec.noStrength && !sec.isOnline && (sec.labSubjectSuggs || []).length > 0 && (
                                                        <div className="d-flex flex-wrap justify-content-center gap-1 mb-2" style={{ maxWidth: '340px', margin: '0 auto' }}>
                                                            {sec.labSubjectSuggs.map(subObj => {
                                                                const key = `${sec.id}_${subObj.subject.id}_all`;
                                                                const curLabId = selectedLabRooms[key] || subObj.subject.saved_room_id || subObj.suggestions?.[0]?.id;
                                                                const allLabPoolChip = labRooms.length > 0 ? labRooms : rooms.filter(r => r.room_type === 'lab');
                                                                const curLabObj = curLabId ? allLabPoolChip.find(r => String(r.id) === String(curLabId)) : null;
                                                                const margin = subObj.labStrength > 60 ? 0.85 : 0.90;
                                                                const isWarn = Boolean(curLabObj && (
                                                                    (Number(curLabObj.capacity) > 0 && Number(curLabObj.capacity) < subObj.labStrength * margin) ||
                                                                    (currentLabLoadMap[String(curLabObj.id)] || 0) > MAX_WEEKLY_LAB_BLOCKS
                                                                ));
                                                                const ownerChipTag = sec.isMergedGroup
                                                                    ? (subObj.isSharedInGroup ? 'Shared' : (subObj.ownerSectionLabel || `${subObj.labStrength} st.`))
                                                                    : '';
                                                                const badgeCls = isWarn
                                                                    ? 'bg-danger bg-opacity-10 text-danger border-danger'
                                                                    : sec.isMergedGroup && !subObj.isSharedInGroup
                                                                        ? 'bg-info bg-opacity-10 text-dark border-info'
                                                                        : 'bg-success bg-opacity-10 text-success border-success';
                                                                return (
                                                                    <button
                                                                        key={subObj.subject.id}
                                                                        type="button"
                                                                        className={`btn btn-sm py-0 px-2 border rounded-pill d-inline-flex align-items-center gap-1 ${badgeCls}`}
                                                                        style={{ fontSize: '0.72rem', lineHeight: '1.5' }}
                                                                        onClick={() => handleViewLabs(sec, subObj.subject.id)}
                                                                        title={`${subObj.subject.full_name} (${subObj.labStrength} students${ownerChipTag ? ` · ${ownerChipTag}` : ''})`}
                                                                    >
                                                                        <span className="fw-bold">{subObj.subject.short_code}</span>
                                                                        {ownerChipTag && <span className="opacity-75">· {ownerChipTag}</span>}
                                                                        <span className="fw-semibold">
                                                                            → {curLabObj ? `${curLabObj.room_number}${getFloorLabel(curLabObj) ? ` (${getFloorLabel(curLabObj)})` : ''} (${curLabObj.capacity})` : 'None'}
                                                                        </span>
                                                                    </button>
                                                                );
                                                            })}
                                                        </div>
                                                    )}
                                                    <button
                                                        className="btn btn-outline-primary btn-sm rounded-pill px-3 fw-medium"
                                                        onClick={() => handleViewLabs(sec)}
                                                        disabled={sec.noStrength || sec.isOnline}
                                                    >
                                                        <i className="bi bi-pc-display me-1"></i> View Labs{(sec.labSubjectSuggs || []).length > 0 ? ` (${sec.labSubjectSuggs.length})` : ''}
                                                    </button>
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                    )}
                </div>
            </div>

            <MergedSubjectsRoomCard
                mergedSubjectGroups={mergedSubjectGroups}
                allCampusRooms={allCampusRooms}
                selectedMergedSubjRooms={selectedMergedSubjRooms}
                setSelectedMergedSubjRooms={setSelectedMergedSubjRooms}
                selectedBuilding={selectedBuilding}
                onSaved={fetchSuggestions}
            />

            {/* Stats Details Modal */}
            {statsModal.show && (() => {
                const isSectionTable = ['total', 'allocated', 'pending', 'online'].includes(statsModal.type);
                const modalBuildings = !isSectionTable
                    ? [...new Set(statsModal.data.map(r => r.building_name).filter(Boolean))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }))
                    : [];
                const modalFloors = !isSectionTable
                    ? [...new Set(statsModal.data.map(r => getFloorLabel(r)).filter(Boolean))]
                    : [];
                const hasAnyLabs = !isSectionTable && statsModal.data.some(r => r.room_type === 'lab');
                const needle = modalSearch.trim().toLowerCase();
                const filteredModalData = isSectionTable
                    ? statsModal.data
                    : statsModal.data.filter(item => {
                        if (modalBuildingFilter !== 'all' && item.building_name !== modalBuildingFilter) return false;
                        if (modalFloorFilter !== 'all' && getFloorLabel(item) !== modalFloorFilter) return false;
                        if (modalTypeFilter === 'theory' && item.room_type === 'lab') return false;
                        if (modalTypeFilter === 'lab' && item.room_type !== 'lab') return false;
                        if (needle) {
                            const hay = `${item.room_number || ''} ${item.building_name || ''} ${item.floor || ''} ${getFloorLabel(item) || ''} ${item.department_short_code || ''} ${item.department_name || ''} ${item.lab_type || ''}`.toLowerCase();
                            if (!hay.includes(needle)) return false;
                        }
                        return true;
                    });

                return (
                <div className="modal fade show" style={{ display: 'block', backgroundColor: 'rgba(0,0,0,0.5)', zIndex: 1050 }} tabIndex="-1">
                    <div className="modal-dialog modal-xl modal-dialog-scrollable modal-dialog-centered">
                        <div className="modal-content border-0 shadow-lg">
                            <div className="modal-header bg-light d-flex justify-content-between align-items-center">
                                <h5 className="modal-title fw-bold m-0 text-dark">
                                    <i className="bi bi-info-circle text-primary me-2"></i> {statsModal.title}
                                    <span className="badge bg-primary bg-opacity-10 text-primary ms-2 fs-6">{filteredModalData.length}</span>
                                </h5>
                                <button type="button" className="btn-close" onClick={() => setStatsModal({ ...statsModal, show: false })}></button>
                            </div>
                            {!isSectionTable && statsModal.data.length > 0 && (
                                <div className="px-4 py-2 bg-white border-bottom d-flex flex-wrap align-items-center gap-2">
                                    {modalBuildings.length > 1 && (
                                        <select
                                            className="form-select form-select-sm w-auto bg-light fw-medium"
                                            value={modalBuildingFilter}
                                            onChange={(e) => setModalBuildingFilter(e.target.value)}
                                        >
                                            <option value="all">All Buildings ({statsModal.data.length})</option>
                                            {modalBuildings.map(b => (
                                                <option key={b} value={b}>{b}</option>
                                            ))}
                                        </select>
                                    )}
                                    {modalFloors.length > 1 && (
                                        <select
                                            className="form-select form-select-sm w-auto bg-light fw-medium"
                                            value={modalFloorFilter}
                                            onChange={(e) => setModalFloorFilter(e.target.value)}
                                        >
                                            <option value="all">All Floors</option>
                                            {FLOOR_OPTIONS.filter(opt => modalFloors.includes(opt.short)).map(opt => (
                                                <option key={opt.short} value={opt.short}>{opt.label}</option>
                                            ))}
                                        </select>
                                    )}
                                    {(statsModal.type === 'shared' || hasAnyLabs) && (
                                        <div className="btn-group btn-group-sm" role="group">
                                            <button
                                                type="button"
                                                className={`btn ${modalTypeFilter === 'all' ? 'btn-primary' : 'btn-outline-secondary'}`}
                                                onClick={() => setModalTypeFilter('all')}
                                            >
                                                All
                                            </button>
                                            <button
                                                type="button"
                                                className={`btn ${modalTypeFilter === 'theory' ? 'btn-primary' : 'btn-outline-secondary'}`}
                                                onClick={() => setModalTypeFilter('theory')}
                                            >
                                                Classrooms
                                            </button>
                                            <button
                                                type="button"
                                                className={`btn ${modalTypeFilter === 'lab' ? 'btn-primary' : 'btn-outline-secondary'}`}
                                                onClick={() => setModalTypeFilter('lab')}
                                            >
                                                Laboratories
                                            </button>
                                        </div>
                                    )}
                                    <input
                                        type="text"
                                        className="form-control form-control-sm bg-light ms-auto"
                                        style={{ maxWidth: '240px' }}
                                        placeholder="Filter room, lab type, block..."
                                        value={modalSearch}
                                        onChange={(e) => setModalSearch(e.target.value)}
                                    />
                                </div>
                            )}
                            <div className="modal-body p-0">
                                {filteredModalData.length === 0 ? (
                                    <div className="text-center py-5 text-muted">No details available.</div>
                                ) : (
                                    <div className="table-responsive">
                                        <table className="table table-hover align-middle mb-0">
                                            <thead className="table-light">
                                                <tr>
                                                    {isSectionTable ? (
                                                        <>
                                                            <th className="px-4 py-3" style={{ width: '60px' }}>S.No.</th>
                                                            <th className="py-3">Class &amp; Section</th>
                                                            <th className="py-3">Strength</th>
                                                            <th className="py-3">Current Status</th>
                                                            <th className="py-3">Room</th>
                                                        </>
                                                    ) : (
                                                        <>
                                                            <th className="px-4 py-3" style={{ width: '60px' }}>S.No.</th>
                                                            <th className="py-3">Room Number</th>
                                                            <th className="py-3">Type</th>
                                                            <th className="py-3">Capacity</th>
                                                            <th className="py-3">Department</th>
                                                            <th className="py-3">Building</th>
                                                            <th className="py-3">Allocated To</th>
                                                        </>
                                                    )}
                                                </tr>
                                            </thead>
                                            <tbody>
                                                {filteredModalData.map((item, idx) => {
                                                    let rowClass = "";
                                                    let allConflicts = [];
                                                    let totalAllocations = 0;
                                                    const roomId = isSectionTable ? item.home_room_id : item.id;
                                                    
                                                    if (roomId) {
                                                        const room = [...rooms, ...fallbackTheoryRooms, ...allSharedRooms].find(r => r.id === roomId);
                                                        if (room) {
                                                            const uiConflicts = sectionSuggestions.filter(s => {
                                                                const sSelectedId = selectedTheoryRooms[s.id] !== undefined ? selectedTheoryRooms[s.id] : (s.home_room_id || (s.theorySugg?.room?.id));
                                                                return sSelectedId == room.id;
                                                            });
                                                            const uiConflictNames = uiConflicts.map(s => s.display_name);
                                                            const filteredDbConflicts = filterExternalDbConflicts(room, sections, uiConflictNames);
                                                            
                                                            allConflicts = [...uiConflictNames, ...filteredDbConflicts];
                                                            totalAllocations = allConflicts.length;
                                                            
                                                            const isShared = !room.department_id || room.department_id == 0;
                                                            
                                                            if (totalAllocations > 1) {
                                                                rowClass = "table-warning";
                                                            } else if (isShared) {
                                                                rowClass = "table-info";
                                                            }
                                                        }
                                                    }

                                                    return (
                                                        <tr key={idx} className={rowClass}>
                                                            {isSectionTable ? (
                                                                <>
                                                                <td className="px-4 py-3 text-muted">{idx + 1}</td>
                                                                <td className="py-3 fw-medium">
                                                                    {item.display_name}
                                                                </td>
                                                                <td className="py-3 text-muted">{item.student_strength || 'N/A'}</td>
                                                                <td className="py-3">
                                                                    {item.isOnline ? (
                                                                        <span className="badge bg-info text-dark">Online</span>
                                                                    ) : item.noStrength ? (
                                                                        <span className="badge bg-secondary">Not Required</span>
                                                                    ) : item.home_room_id ? (
                                                                        <span className="badge bg-success text-white">Allocated</span>
                                                                    ) : (
                                                                        <span className="badge bg-warning text-dark">Pending</span>
                                                                    )}
                                                                </td>
                                                                <td className="py-3 text-muted">
                                                                    {item.home_room_number ? (
                                                                        <div>
                                                                            <span>
                                                                                {item.home_room_number} 
                                                                                <span className="small ms-1 opacity-75">
                                                                                    (Cap: {rooms.find(r => r.id === item.home_room_id)?.capacity || 'N/A'})
                                                                                </span>
                                                                            </span>
                                                                            {totalAllocations > 1 && (
                                                                                <div className="small mt-1 text-danger fw-bold">
                                                                                    Shared with: {allConflicts.filter(c => c !== item.display_name).join(', ')}
                                                                                </div>
                                                                            )}
                                                                        </div>
                                                                    ) : '-'}
                                                                </td>
                                                            </>
                                                        ) : (
                                                            <>
                                                                <td className="px-4 py-3 text-muted">{idx + 1}</td>
                                                                <td className="py-3 fw-medium">
                                                                    <i className={`bi ${item.room_type === 'lab' ? 'bi-pc-display text-info' : 'bi-door-open text-primary'} me-2`}></i>
                                                                    {item.room_number}
                                                                    {Number(item.is_smart_room) === 1 && (
                                                                        <span className="badge bg-primary bg-opacity-10 text-primary border border-primary-subtle ms-2" style={{ fontSize: '0.68rem' }}>Smart</span>
                                                                    )}
                                                                    {getFloorLabel(item) && (
                                                                        <span className="badge bg-light text-secondary border ms-1" style={{ fontSize: '0.68rem' }}>{getFloorLabel(item)}</span>
                                                                    )}
                                                                </td>
                                                                <td className="py-3">
                                                                    {item.room_type === 'lab' ? (
                                                                        <span className="badge bg-info bg-opacity-10 text-info-emphasis border border-info-subtle">
                                                                            Laboratory{item.lab_type ? ` (${item.lab_type})` : ''}
                                                                        </span>
                                                                    ) : (
                                                                        <span className="badge bg-primary bg-opacity-10 text-primary border border-primary-subtle">
                                                                            Classroom
                                                                        </span>
                                                                    )}
                                                                </td>
                                                                <td className="py-3 text-muted">{item.capacity}</td>
                                                                <td className="py-3">
                                                                    {(() => {
                                                                        const dIds = getRoomDeptIds(item);
                                                                        if (dIds.length === 0) {
                                                                            return <span className="badge bg-danger bg-opacity-10 text-danger border border-danger border-opacity-25">Shared (All)</span>;
                                                                        }
                                                                        const label = item.department_short_code || departments?.find(d => d.id == item.department_id)?.short_code || item.department_name || 'Unknown';
                                                                        if (dIds.length > 1) {
                                                                            return <span className="badge bg-info bg-opacity-10 text-info-emphasis border border-info-subtle"><i className="bi bi-diagram-3-fill me-1"></i>{label}</span>;
                                                                        }
                                                                        return <span className="text-muted fw-medium">{label}</span>;
                                                                    })()}
                                                                </td>
                                                                <td className="py-3">
                                                                    <span className="badge bg-light text-dark border">{item.building_name || 'N/A'}</span>
                                                                </td>
                                                                <td className="py-3">
                                                                    <div className="d-flex flex-wrap gap-1">
                                                                        {(() => {
                                                                            const uiConflicts = item.room_type === 'lab' ? [] : getTheoryConflicts(item.id, null);
                                                                            const filteredDbConflicts = item.room_type === 'lab' ? [] : filterExternalDbConflicts(item, sections, uiConflicts);
                                                                            const labAllocs = item.lab_allocated_classes
                                                                                ? String(item.lab_allocated_classes).split(', ').map(s => s.trim()).filter(Boolean)
                                                                                : [];
                                                                            const allModalConflicts = [...new Set([...uiConflicts, ...filteredDbConflicts, ...labAllocs])];
                                                                            if (allModalConflicts.length === 0) return <span className="text-muted fst-italic">None</span>;
                                                                            return allModalConflicts.map((c, i) => (
                                                                                <span key={i} className="badge bg-info bg-opacity-10 text-info-emphasis border border-info-subtle">{c}</span>
                                                                            ));
                                                                        })()}
                                                                    </div>
                                                                </td>
                                                            </>
                                                        )}
                                                        </tr>
                                                    );
                                                })}
                                            </tbody>
                                        </table>
                                    </div>
                                )}
                            </div>
                        </div>
                    </div>
                </div>
                );
            })()}

            {/* Lab Suggestions Modal */}
            {showLabModal && activeSection && (
                <div className="modal fade show d-block" style={{ backgroundColor: 'rgba(0,0,0,0.5)', backdropFilter: 'blur(3px)' }}>
                    <div className="modal-dialog modal-dialog-centered modal-lg">
                        <div className="modal-content border-0 shadow-lg">
                            <div className="modal-header border-bottom-0 pb-0">
                                <div>
                                    <h5 className="modal-title fw-bold">Lab Suggestions</h5>
                                    <h6 className="text-muted small mb-4">For {activeSection?.display_name} (Strength: {activeSection?.student_strength || 0})</h6>
                                </div>
                                <button type="button" className="btn-close" onClick={() => setShowLabModal(false)}></button>
                            </div>
                            <div className="modal-body py-4">
                                {activeSection.labSubjectSuggs && activeSection.labSubjectSuggs.length > 0 ? (
                                    <div className="accordion" id="labSubjectsAccordion">
                                        {activeSection.labSubjectSuggs.map((labSubj, subjIdx) => {
                                            const isExpanded = expandedLabSubject === null ? subjIdx === 0 : expandedLabSubject === labSubj.subject.id + '_all';
                                            const keyForLabHeader = `${activeSection.id}_${labSubj.subject.id}_all`;
                                            const curLabId = selectedLabRooms[keyForLabHeader] || labSubj.subject.saved_room_id || labSubj.suggestions[0]?.id;
                                            const allLabPoolModal = labRooms.length > 0 ? labRooms : rooms.filter(r => r.room_type === 'lab');
                                            const curLabObj = curLabId ? allLabPoolModal.find(r => String(r.id) === String(curLabId)) : null;
                                            const subjMargin = labSubj.labStrength > 60 ? 0.85 : 0.90;
                                            const isCurLabTooSmall = Boolean(curLabObj && Number(curLabObj.capacity) > 0 && Number(curLabObj.capacity) < labSubj.labStrength * subjMargin);
                                            const curLabLoad = curLabId ? (currentLabLoadMap[String(curLabId)] || 0) : 0;
                                            const isCurLabOverloaded = curLabLoad > MAX_WEEKLY_LAB_BLOCKS;
                                            return (
                                                <div className="accordion-item mb-3 border-0 shadow-sm rounded overflow-hidden" key={labSubj.subject.id + '_all'}>
                                                    <h2 className="accordion-header">
                                                        <button
                                                            className={`accordion-button ${!isExpanded ? 'collapsed' : ''} bg-light fw-bold d-flex align-items-center gap-2`}
                                                            type="button"
                                                            onClick={() => setExpandedLabSubject(isExpanded ? 'none' : labSubj.subject.id + '_all')}
                                                        >
                                                            <i className="bi bi-journal-code text-primary fs-5"></i>
                                                            <span>{labSubj.subject.full_name} ({labSubj.subject.short_code})</span>
                                                            <span className="badge bg-secondary bg-opacity-10 text-dark border ms-2" style={{ fontSize: '0.72rem' }}>
                                                                {labSubj.labStrength} students{activeSection.isMergedGroup ? (labSubj.isSharedInGroup ? ' · Shared' : ` · ${labSubj.ownerSectionLabel || 'Single Section'}`) : ''}
                                                            </span>
                                                            {curLabObj && (
                                                                <span className={`badge ${(isCurLabTooSmall || isCurLabOverloaded) ? 'bg-danger text-white' : 'bg-success bg-opacity-10 text-success border border-success-subtle'} ms-auto me-2`} style={{ fontSize: '0.72rem' }}>
                                                                    {curLabObj.room_number}{getFloorLabel(curLabObj) ? ` (${getFloorLabel(curLabObj)})` : ''} (Cap: {curLabObj.capacity}){isCurLabTooSmall ? ' · Too Small' : isCurLabOverloaded ? ` · Overloaded ${curLabLoad}/${MAX_WEEKLY_LAB_BLOCKS}` : ''}
                                                                </span>
                                                            )}
                                                        </button>
                                                    </h2>
                                                    <div className={`accordion-collapse collapse ${isExpanded ? 'show' : ''}`}>
                                                        <div className="accordion-body pb-2 pt-3">
                                                            {labSubj.suggestions.length === 0 ? (
                                                                <div className="alert alert-danger py-2">
                                                                    <i className="bi bi-exclamation-triangle-fill me-2"></i> No matching lab rooms available.
                                                                </div>
                                                            ) : (
                                                                <div>
                                                                    {!labSubj.isFit && (
                                                                        <div className="alert alert-warning py-2 mb-3 small border-0">
                                                                            <i className="bi bi-info-circle-fill me-2"></i> No lab is large enough. Suggesting largest available.
                                                                        </div>
                                                                    )}
                                                                    <div className="row g-3">
                                                                        {labSubj.suggestions.map((lab, idx) => {
                                                                            const defaultLabId = labSubj.subject.saved_room_id || (labSubj.suggestions[0]?.id);
                                                                            const keyForLab = `${activeSection.id}_${labSubj.subject.id}_all`;
                                                                            const isSelected = (selectedLabRooms[keyForLab] == lab.id) ||
                                                                                (!selectedLabRooms[keyForLab] && lab.id == defaultLabId);
                                                                            const conflicts = getLabConflicts(lab.id, activeSection.id, labSubj.subject.id);

                                                                            return (
                                                                                <div className="col-md-6" key={lab.id}>
                                                                                    {(() => {
                                                                                        const isSharedLab = !lab.department_id || lab.department_id == 0;
                                                                                        return (
                                                                                            <div
                                                                                                className={`card h-100 border cursor-pointer ${isSelected ? (isSharedLab ? 'border-warning shadow bg-warning bg-opacity-10' : 'border-success shadow bg-success bg-opacity-10') : (isSharedLab ? 'border-warning-subtle bg-warning-subtle bg-opacity-25' : 'border-success-subtle bg-success-subtle bg-opacity-25')}`}
                                                                                                onClick={() => setSelectedLabRooms({ ...selectedLabRooms, [keyForLab]: lab.id })}
                                                                                                style={{ cursor: 'pointer', borderWidth: isSelected ? '2px' : '1px' }}
                                                                                            >
                                                                                                <div className="card-body p-3">
                                                                                                    <div className="d-flex justify-content-between align-items-center mb-1">
                                                                                                        <div className="fw-bold fs-6 text-dark d-flex align-items-center">
                                                                                                            <div className={`form-check form-check-inline m-0 me-2`}>
                                                                                                                <input className="form-check-input cursor-pointer" type="radio" checked={isSelected} readOnly />
                                                                                                            </div>
                                                                                                            <i className="bi bi-pc-display-horizontal text-primary me-2"></i>{Number(lab.is_smart_room) === 1 ? '🌟 ' : ''}{lab.room_number}{getFloorLabel(lab) ? ` (${getFloorLabel(lab)})` : ''}{lab.building_name ? ` (${lab.building_name})` : ''}
                                                                                                        </div>
                                                                                                        <div className="d-flex gap-1 align-items-center flex-wrap justify-content-end">
                                                                                                            {isSharedLab ? (
                                                                                                                <span className="badge bg-warning text-dark border border-warning small"><i className="bi bi-diagram-3-fill me-1"></i>Shared</span>
                                                                                                            ) : (
                                                                                                                <span className="badge bg-success text-white border border-success small"><i className="bi bi-building-check me-1"></i>{lab.department_short_code || lab.department_name || 'Own Dept'}</span>
                                                                                                            )}
                                                                                                            {lab._isSubjectMatch && (
                                                                                                                <span className="badge bg-info text-dark border border-info small"><i className="bi bi-stars me-1"></i>Subject Match</span>
                                                                                                            )}
                                                                                                            {Number(lab.is_smart_room) === 1 && (
                                                                                                                <span className="badge bg-primary text-white border border-primary small"><i className="bi bi-projector-fill me-1"></i>Smart Room</span>
                                                                                                            )}
                                                                                                            {idx === 0 && <span className="badge bg-secondary rounded-pill" style={{ fontSize: '0.7rem' }}>Best Match</span>}
                                                                                                        </div>
                                                                                                    </div>
                                                                                                    <div className="text-muted small ms-4">
                                                                                                        Capacity: <strong>{lab.capacity}</strong> | Planned: <strong>{conflicts.length + (isSelected ? 1 : 0)}</strong> | DB Usage: <strong>{lab.lab_allocation_count || 0}</strong>{lab.lab_type ? <> | Type: <strong className="text-primary">{lab.lab_type}</strong></> : null}
                                                                                                    </div>
                                                                                                    {Number(lab.capacity) > 0 && Number(lab.capacity) < labSubj.labStrength * (labSubj.labStrength > 60 ? 0.85 : 0.90) && (
                                                                                                        <div className="text-danger small fw-semibold mt-1 ms-4">
                                                                                                            <i className="bi bi-exclamation-triangle-fill me-1"></i>
                                                                                                            Capacity ({lab.capacity}) is smaller than {labSubj.labStrength} students (&gt;{labSubj.labStrength > 60 ? '15%' : '10%'} short)
                                                                                                        </div>
                                                                                                    )}
                                                                                                    {isSelected && conflicts.length > 0 && (
                                                                                                        <div className="text-danger small fw-semibold mt-2 ms-4">
                                                                                                            <div className="mb-1"><i className="bi bi-exclamation-circle-fill me-1"></i>Also allocated to:</div>
                                                                                                            <div className="d-flex flex-wrap gap-1">
                                                                                                                {conflicts.slice(0, 4).map((c, i) => <span key={i} className="badge bg-danger bg-opacity-10 text-danger border border-danger">{c}</span>)}
                                                                                                                {conflicts.length > 4 && <span className="badge bg-secondary bg-opacity-10 text-secondary border border-secondary">+{conflicts.length - 4} more</span>}
                                                                                                            </div>
                                                                                                        </div>
                                                                                                    )}
                                                                                                </div>
                                                                                            </div>
                                                                                        );
                                                                                    })()}
                                                                                </div>
                                                                            );
                                                                        })}
                                                                    </div>
                                                                </div>
                                                            )}
                                                        </div>
                                                    </div>
                                                </div>
                                            );
                                        })}
                                    </div>
                                ) : (
                                    <div className="text-center py-4 text-muted">
                                        <i className="bi bi-journal-x fs-1 mb-2 d-block text-secondary opacity-50"></i>
                                        <p>No lab subjects found for this program and semester.</p>
                                    </div>
                                )}
                            </div>
                            <div className="modal-footer border-top-0 bg-light rounded-bottom d-flex justify-content-between flex-wrap gap-2">
                                <button
                                    type="button"
                                    className="btn btn-outline-primary btn-sm"
                                    onClick={() => {
                                        const updates = { ...selectedLabRooms };
                                        (activeSection.labSubjectSuggs || []).forEach(subObj => {
                                            if (subObj.suggestions?.[0]?.id) {
                                                updates[`${activeSection.id}_${subObj.subject.id}_all`] = subObj.suggestions[0].id;
                                            }
                                        });
                                        setSelectedLabRooms(updates);
                                        toast.info('Balanced Best Match labs selected for this class.');
                                    }}
                                >
                                    <i className="bi bi-magic me-1"></i> Pick Balanced Labs
                                </button>
                                <div className="d-flex gap-2 ms-auto">
                                    <button type="button" className="btn btn-secondary" onClick={() => setShowLabModal(false)}>Close</button>
                                    <button type="button" className="btn btn-primary" onClick={() => {
                                        setShowLabModal(false);
                                        toast.success('Lab selections saved temporarily. Click "Save All Allocations" to confirm.', { autoClose: 3000 });
                                    }}>
                                        <i className="bi bi-check-circle me-1"></i> Save
                                    </button>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default SmartRoomAllocator;
