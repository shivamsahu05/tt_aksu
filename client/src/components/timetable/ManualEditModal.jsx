import React, { useState, useEffect, useMemo } from 'react';
import Select from 'react-select';
import { toast } from 'react-toastify';
import Swal from 'sweetalert2';
import api from '../../utils/api';
import { getDesignationShortCode, isLabStaffDesignation } from '../../utils/teacherDesignationUtils';

const selectPortalStyles = {
    menuPortal: (base) => ({ ...base, zIndex: 1085 }),
    menu: (base) => ({ ...base, zIndex: 1085 }),
    control: (base, state) => ({
        ...base,
        borderColor: state.isFocused ? '#86b7fe' : '#dee2e6',
        boxShadow: state.isFocused ? '0 0 0 0.25rem rgba(13, 110, 253, 0.25)' : 'none',
        minHeight: '40px'
    }),
    option: (base, state) => ({
        ...base,
        backgroundColor: state.isSelected
            ? '#eff6ff'
            : state.isFocused
                ? '#f8fafc'
                : 'white',
        color: '#1e293b',
        padding: '8px 12px'
    })
};

const ManualEditModal = ({ show, onHide, entries, editMeta, timetable, departmentId, onSuccess }) => {
    const [teachers, setTeachers] = useState([]);
    const [rooms, setRooms] = useState([]);
    const [allSubjects, setAllSubjects] = useState([]);
    const [classAllocations, setClassAllocations] = useState([]);
    const [loading, setLoading] = useState(false);
    const [saving, setSaving] = useState(false);

    const [suggestions, setSuggestions] = useState([]);
    const [loadingSuggestions, setLoadingSuggestions] = useState(false);
    const [showMoveSection, setShowMoveSection] = useState(false);
    const [selectedMoveSlot, setSelectedMoveSlot] = useState(null);

    const [remoteOccupancy, setRemoteOccupancy] = useState({ occupiedRoomIds: [], occupiedTeacherIds: [] });

    const [formData, setFormData] = useState({
        teacher_id: '',
        room_id: '',
        subject_id: '',
        is_hidden: false
    });

    const primaryEntry = entries && entries.length > 0 ? entries[0] : null;
    const isNewMode = Boolean(primaryEntry && (!primaryEntry.id || primaryEntry.isNew));
    const classDeptId = primaryEntry?.class_department_id || (departmentId ? Number(departmentId) : null);
    const classBuildingId = primaryEntry?.class_building_id ? Number(primaryEntry.class_building_id) : null;

    const ignoreIds = useMemo(() => {
        const ids = (entries || []).map(e => e.id).filter(Boolean);
        if (primaryEntry?.lab_group_id && timetable) {
            timetable.forEach(t => {
                if (t.lab_group_id === primaryEntry.lab_group_id && !ids.includes(t.id)) {
                    ids.push(t.id);
                }
            });
        }
        return ids;
    }, [entries, primaryEntry, timetable]);

    const targetDayId = selectedMoveSlot ? selectedMoveSlot.day_id : primaryEntry?.day_id;
    const targetSlotId = selectedMoveSlot ? selectedMoveSlot.time_slot_id : primaryEntry?.time_slot_id;
    const targetSlotId2 = selectedMoveSlot ? selectedMoveSlot.time_slot_id_2 : null;

    useEffect(() => {
        if (show && primaryEntry) {
            fetchInitialData();
            setFormData({
                teacher_id: primaryEntry.teacher_id || '',
                room_id: primaryEntry.room_id || '',
                subject_id: primaryEntry.subject_id || '',
                is_hidden: primaryEntry.is_hidden === 1 || primaryEntry.is_hidden === true
            });
            setSuggestions([]);
            setShowMoveSection(false);
            setSelectedMoveSlot(null);
        }
    }, [show, entries]);

    // Fetch live university-wide occupancy for the active/selected day & slot
    useEffect(() => {
        if (!show || !primaryEntry?.session_id || !targetDayId || !targetSlotId) return;
        let cancelled = false;

        const fetchOccupancy = async () => {
            try {
                const ignoreStr = ignoreIds.join(',');
                const requests = [
                    api.get(`/timetable/occupancy?session_id=${primaryEntry.session_id}&day_id=${targetDayId}&time_slot_id=${targetSlotId}&ignore_ids=${ignoreStr}`)
                ];
                if (targetSlotId2) {
                    requests.push(
                        api.get(`/timetable/occupancy?session_id=${primaryEntry.session_id}&day_id=${targetDayId}&time_slot_id=${targetSlotId2}&ignore_ids=${ignoreStr}`)
                    );
                }
                const responses = await Promise.all(requests);
                if (cancelled) return;

                const roomSet = new Set();
                const teacherSet = new Set();
                responses.forEach(res => {
                    if (res.data?.success && res.data.data) {
                        (res.data.data.occupiedRoomIds || []).forEach(id => roomSet.add(Number(id)));
                        (res.data.data.occupiedTeacherIds || []).forEach(id => teacherSet.add(Number(id)));
                    }
                });
                setRemoteOccupancy({
                    occupiedRoomIds: Array.from(roomSet),
                    occupiedTeacherIds: Array.from(teacherSet)
                });
            } catch {
                // Local timetable fallback still works if occupancy endpoint fails
            }
        };

        fetchOccupancy();
        return () => { cancelled = true; };
    }, [show, primaryEntry, targetDayId, targetSlotId, targetSlotId2, ignoreIds]);

    const { occupiedRoomIds, occupiedTeacherIds } = useMemo(() => {
        const rSet = new Set(remoteOccupancy.occupiedRoomIds);
        const tSet = new Set(remoteOccupancy.occupiedTeacherIds);

        const sysIdSet = new Set(
            teachers
                .filter(t => ['class teacher', 'online'].includes(String(t.full_name || '').trim().toLowerCase()))
                .map(t => Number(t.id))
        );

        if (show && primaryEntry && timetable) {
            const slotIdsToCheck = [targetSlotId, targetSlotId2].filter(Boolean);
            timetable.forEach(t => {
                if (t.day_id === targetDayId && slotIdsToCheck.includes(t.time_slot_id)) {
                    if (!ignoreIds.includes(t.id)) {
                        if (t.room_id) rSet.add(Number(t.room_id));
                        if (t.teacher_id && !sysIdSet.has(Number(t.teacher_id))) {
                            tSet.add(Number(t.teacher_id));
                        }
                    }
                }
            });
        }
        return { occupiedRoomIds: rSet, occupiedTeacherIds: tSet };
    }, [show, primaryEntry, timetable, teachers, targetDayId, targetSlotId, targetSlotId2, ignoreIds, remoteOccupancy]);

    const fetchInitialData = async () => {
        if (!primaryEntry) return;
        setLoading(true);
        try {
            const uniqueSectionIds = [...new Set(entries.map(e => e.section_id).filter(Boolean))];
            const allocPromises = uniqueSectionIds.map(secId =>
                api.get(`/allocations?section_id=${secId}&session_id=${primaryEntry.session_id}`)
            );

            const [teacherRes, roomRes, subjectRes, ...allocResults] = await Promise.all([
                api.get('/teachers?limit=1000&include_system=true'),
                api.get('/rooms?limit=1000&for_timetable=true'),
                api.get('/subjects?limit=1000'),
                ...allocPromises
            ]);

            if (teacherRes.data.success) {
                setTeachers(teacherRes.data.data.filter(t => t.is_active === 1 || t.is_active === true));
            }
            if (roomRes.data.success) {
                setRooms(roomRes.data.data.filter(r => r.is_active === 1 || r.is_active === true));
            }
            if (subjectRes.data.success) {
                setAllSubjects(subjectRes.data.data.filter(s => s.is_active === 1 || s.is_active === true));
            }

            const combinedAllocs = [];
            allocResults.forEach(r => {
                if (r.data?.success && Array.isArray(r.data.data)) {
                    combinedAllocs.push(...r.data.data);
                }
            });
            setClassAllocations(combinedAllocs);
        } catch (error) {
            toast.error('Failed to load required data');
        } finally {
            setLoading(false);
        }
    };

    const fetchFreeSlots = async (overrideParams = null) => {
        const subjId = overrideParams?.subject_id ?? formData.subject_id;
        const teachId = overrideParams?.teacher_id ?? formData.teacher_id;
        const rmId = overrideParams?.room_id ?? formData.room_id;

        if (!subjId || !teachId || !primaryEntry) {
            if (!overrideParams) toast.warning('Select a subject and teacher first.');
            return;
        }
        setLoadingSuggestions(true);
        try {
            const selSubj = allSubjects.find(s => Number(s.id) === Number(subjId));
            const matchingSubjAllocs = classAllocations.filter(a => Number(a.subject_id) === Number(subjId));
            const teacherAlloc = matchingSubjAllocs.find(a => Number(a.teacher_id) === Number(teachId));
            const curRoomObj = rooms.find(r => Number(r.id) === Number(rmId || primaryEntry?.room_id));

            let allocType = 'theory';
            if (primaryEntry?.lab_group_id) {
                allocType = 'lab';
            } else if (!isNewMode && Number(subjId) === Number(primaryEntry?.subject_id) && curRoomObj?.room_type === 'lab') {
                allocType = 'lab';
            } else if (teacherAlloc?.allocation_type) {
                allocType = teacherAlloc.allocation_type === 'lab' ? 'lab' : 'theory';
            } else if (!isNewMode && Number(subjId) === Number(primaryEntry?.subject_id) && primaryEntry?.allocation_type) {
                allocType = primaryEntry.allocation_type === 'lab' ? 'lab' : 'theory';
            } else if (selSubj?.subject_type === 'lab') {
                allocType = 'lab';
            } else if (!matchingSubjAllocs.some(a => a.allocation_type === 'theory') && matchingSubjAllocs.some(a => a.allocation_type === 'lab')) {
                allocType = 'lab';
            }

            const sectionIdsParam = [...new Set(entries.map(e => e.section_id))].join(',');
            const ignoreParam = ignoreIds.join(',');
            const prefRoomParam = rmId ? `&room_id=${rmId}` : '';

            const res = await api.get(
                `/timetable/suggestions?session_id=${primaryEntry.session_id}&section_id=${primaryEntry.section_id}&section_ids=${sectionIdsParam}&subject_id=${subjId}&teacher_id=${teachId}&allocation_type=${allocType}&ignore_id=${ignoreParam}${prefRoomParam}&include_all=1&for_move=1`
            );
            if (res.data.success) {
                setSuggestions(res.data.data || []);
            }
        } catch (error) {
            toast.error('Failed to load free slot suggestions');
        } finally {
            setLoadingSuggestions(false);
        }
    };

    // Keep suggestions in sync when Move panel is open and Subject/Teacher/Room changes
    useEffect(() => {
        if (show && showMoveSection && formData.subject_id && formData.teacher_id) {
            fetchFreeSlots({ subject_id: formData.subject_id, teacher_id: formData.teacher_id });
        }
    }, [showMoveSection, formData.subject_id, formData.teacher_id]);

    // Build filtered Subject options: ONLY subjects allocated to this class + special utility slots (REMEDIAL/LIB/SL)
    const { subjectGroups, flatSubjectOptions } = useMemo(() => {
        const subjectMap = new Map();

        classAllocations.forEach(alloc => {
            const key = Number(alloc.subject_id);
            if (!subjectMap.has(key)) {
                subjectMap.set(key, {
                    value: key,
                    code: alloc.subject_code,
                    name: alloc.subject_name,
                    subjectType: alloc.subject_type,
                    allocationTypes: new Set(),
                    teachers: new Set(),
                    isSpecial: false
                });
            }
            const item = subjectMap.get(key);
            if (alloc.allocation_type) item.allocationTypes.add(alloc.allocation_type);
            if (alloc.teacher_name) item.teachers.add(alloc.teacher_name);
        });

        const specialCodes = new Set(['REMEDIAL', 'REM', 'LIB', 'SL', 'ENGAGE', 'MENTORING']);
        const specialOptions = [];

        allSubjects.forEach(sub => {
            const codeUpper = String(sub.short_code || '').toUpperCase().trim();
            if (specialCodes.has(codeUpper)) {
                specialOptions.push({
                    value: Number(sub.id),
                    code: sub.short_code,
                    name: sub.full_name,
                    subjectType: sub.subject_type,
                    allocationTypes: new Set([sub.subject_type || 'theory']),
                    teachers: new Set(),
                    isSpecial: true,
                    label: `${sub.short_code} - ${sub.full_name}`
                });
            }
        });

        // Ensure currently selected/existing entry subject is always selectable even if missing from allocations
        if (primaryEntry?.subject_id && !subjectMap.has(Number(primaryEntry.subject_id)) && !specialOptions.some(o => o.value === Number(primaryEntry.subject_id))) {
            const found = allSubjects.find(s => Number(s.id) === Number(primaryEntry.subject_id));
            subjectMap.set(Number(primaryEntry.subject_id), {
                value: Number(primaryEntry.subject_id),
                code: found?.short_code || primaryEntry.subject_code || 'SUB',
                name: found?.full_name || primaryEntry.subject_name || 'Current Subject',
                subjectType: found?.subject_type || primaryEntry.subject_type || 'theory',
                allocationTypes: new Set([primaryEntry.allocation_type || primaryEntry.subject_type || 'theory']),
                teachers: new Set(),
                isSpecial: false
            });
        }

        const classOpts = Array.from(subjectMap.values())
            .map(item => ({
                ...item,
                allocTypesArr: Array.from(item.allocationTypes),
                teachersArr: Array.from(item.teachers),
                label: `${item.code} - ${item.name}`
            }))
            .sort((a, b) => String(a.code || '').localeCompare(String(b.code || '')));

        const groups = [];
        if (classOpts.length > 0) {
            groups.push({ label: `Class Subjects (${classOpts.length})`, options: classOpts });
        }
        if (specialOptions.length > 0) {
            groups.push({ label: 'Special Classes (Self Learning / Remedial / Engage Class / Library)', options: specialOptions });
        }
        return { subjectGroups: groups, flatSubjectOptions: [...classOpts, ...specialOptions] };
    }, [classAllocations, allSubjects, primaryEntry]);

    // Determine lab vs theory teacher roles, subject-aware ordering, & distinct colors
    const { teacherGroups, teacherLookupMap } = useMemo(() => {
        const selectedSubjObj = flatSubjectOptions.find(s => Number(s.value) === Number(formData.subject_id));
        const isSelectedSubjectSpecial = Boolean(selectedSubjObj?.isSpecial);
        const isSelectedSubjectLab = Boolean(
            selectedSubjObj?.allocTypesArr?.includes('lab') && !selectedSubjObj?.allocTypesArr?.includes('theory')
            || selectedSubjObj?.subjectType === 'lab'
            || (!selectedSubjObj && primaryEntry?.lab_group_id)
        );

        const labInchargeIds = new Set();
        const teacherLabNamesMap = new Map();
        rooms.forEach(r => {
            if (r.room_type === 'lab' && Array.isArray(r.incharges)) {
                r.incharges.forEach(inc => {
                    if (inc.teacher_id) {
                        const tid = Number(inc.teacher_id);
                        labInchargeIds.add(tid);
                        if (r.lab_type) {
                            if (!teacherLabNamesMap.has(tid)) teacherLabNamesMap.set(tid, new Set());
                            teacherLabNamesMap.get(tid).add(r.lab_type);
                        }
                    }
                });
            }
        });

        const roomById = new Map(rooms.map(r => [Number(r.id), r]));
        const classLabTeacherIds = new Set();
        const classTheoryTeacherIds = new Set();
        const selectedSubjTeacherIds = new Set();
        const selectedSubjLabTeacherIds = new Set();
        const allClassTeacherIds = new Set();

        classAllocations.forEach(a => {
            if (!a.teacher_id) return;
            const tid = Number(a.teacher_id);
            allClassTeacherIds.add(tid);
            if (a.allocation_type === 'lab') {
                classLabTeacherIds.add(tid);
                const allocRoom = a.room_id ? roomById.get(Number(a.room_id)) : null;
                if (allocRoom?.lab_type) {
                    if (!teacherLabNamesMap.has(tid)) teacherLabNamesMap.set(tid, new Set());
                    teacherLabNamesMap.get(tid).add(allocRoom.lab_type);
                }
            } else {
                classTheoryTeacherIds.add(tid);
            }

            if (formData.subject_id && Number(a.subject_id) === Number(formData.subject_id)) {
                selectedSubjTeacherIds.add(tid);
                if (a.allocation_type === 'lab') selectedSubjLabTeacherIds.add(tid);
            }
        });

        const ownDeptOpts = [];
        const visitingDeptOpts = [];
        const specialTeacherOpts = [];
        const lookupMap = new Map();

        teachers.forEach(t => {
            const tid = Number(t.id);
            const tNameLower = String(t.full_name || '').trim().toLowerCase();
            const isClassTeacherDummy = tNameLower === 'class teacher';
            const isOnlineDummy = tNameLower === 'online';
            const isSystemVirtual = isClassTeacherDummy || isOnlineDummy;
            const isOwnDept = classDeptId ? Number(t.department_id) === Number(classDeptId) : true;
            let secondaryDeptIds = [];
            try {
                if (typeof t.secondary_departments === 'string' && t.secondary_departments.trim()) {
                    secondaryDeptIds = JSON.parse(t.secondary_departments).map(Number);
                } else if (Array.isArray(t.secondary_departments)) {
                    secondaryDeptIds = t.secondary_departments.map(Number);
                }
            } catch {
                secondaryDeptIds = [];
            }

            const isVisitingOwnDept = !isOwnDept && classDeptId && secondaryDeptIds.includes(Number(classDeptId));
            const isAssignedInClass = allClassTeacherIds.has(tid) || (primaryEntry?.teacher_id && Number(primaryEntry.teacher_id) === tid);

            // Include virtual placeholders ('Online', 'Class Teacher') + department teachers + visiting/assigned teachers
            if (!isSystemVirtual && classDeptId && !isOwnDept && !isVisitingOwnDept && !isAssignedInClass) {
                return;
            }

            const desigCode = isOnlineDummy ? 'ONLINE' : (isClassTeacherDummy ? 'CT' : getDesignationShortCode(t.designation));
            const isLabDesignation = !isSystemVirtual && isLabStaffDesignation(t.designation);
            const isAssignedToSubj = selectedSubjTeacherIds.has(tid);
            const isBusy = isSystemVirtual ? false : occupiedTeacherIds.has(tid);
            const labNames = teacherLabNamesMap.has(tid) ? Array.from(teacherLabNamesMap.get(tid)) : [];

            const option = {
                value: tid,
                teacher: t,
                desigCode,
                isOwnDept,
                isVisitingOwnDept,
                isLabDesignation,
                isAssignedToSubj,
                isBusy,
                isClassTeacherDummy,
                isOnlineDummy,
                isSystemVirtual,
                labNames,
                label: `${t.short_name || ''} ${t.full_name} ${desigCode} ${t.designation || ''} ${t.department_code || ''} ${labNames.join(' ')}`
            };

            lookupMap.set(tid, option);

            // Exclude busy/unavailable real teachers from selectable dropdown options
            if (isBusy) return;

            if (isSystemVirtual) specialTeacherOpts.push(option);
            else if (isOwnDept) ownDeptOpts.push(option);
            else visitingDeptOpts.push(option);
        });

        const sortBySubjectMode = (a, b) => {
            if (a.isAssignedToSubj !== b.isAssignedToSubj) return a.isAssignedToSubj ? -1 : 1;
            if (isSelectedSubjectLab) {
                // Lab subject: Lab Staff (LA/LI/etc.) on TOP, Teaching Faculty (AP/Prof/TA) below
                if (a.isLabDesignation !== b.isLabDesignation) return a.isLabDesignation ? -1 : 1;
            } else {
                // Theory subject: Teaching Faculty (AP/Prof/TA) on TOP, Lab Staff (LA/LI/etc.) below
                if (a.isLabDesignation !== b.isLabDesignation) return a.isLabDesignation ? 1 : -1;
            }
            return String(a.teacher.full_name || '').localeCompare(String(b.teacher.full_name || ''));
        };

        ownDeptOpts.sort(sortBySubjectMode);
        visitingDeptOpts.sort((a, b) => {
            const modeCmp = sortBySubjectMode(a, b);
            if (modeCmp !== 0) return modeCmp;
            return String(a.teacher.department_code || 'ZZZ').localeCompare(String(b.teacher.department_code || 'ZZZ'));
        });

        const groups = [];
        if (isSelectedSubjectSpecial && specialTeacherOpts.length > 0) {
            groups.push({
                label: 'Virtual / Placeholder Faculty (No Workload Credit)',
                options: specialTeacherOpts
            });
        }
        if (ownDeptOpts.length > 0) {
            groups.push({
                label: `Own Department — ${isSelectedSubjectLab ? 'Lab Staff (LA/LI) First' : 'Teaching Faculty (AP/TA/Prof) First'} (${ownDeptOpts.length})`,
                options: ownDeptOpts
            });
        }
        if (visitingDeptOpts.length > 0) {
            groups.push({
                label: `Other Primary Dept (Secondary / Visiting Teachers) (${visitingDeptOpts.length})`,
                options: visitingDeptOpts
            });
        }
        if (!isSelectedSubjectSpecial && specialTeacherOpts.length > 0) {
            groups.push({
                label: 'Virtual / Online & Placeholder (No Faculty Credit)',
                options: specialTeacherOpts
            });
        }
        return { teacherGroups: groups, teacherLookupMap: lookupMap };
    }, [teachers, rooms, classAllocations, classDeptId, formData.subject_id, occupiedTeacherIds, primaryEntry, flatSubjectOptions]);

    // Build color-coded Room options grouped cleanly by Block (ONLY Free / Available rooms)
    const { roomGroups, roomLookupMap } = useMemo(() => {
        const selectedSubjObj = flatSubjectOptions.find(s => Number(s.value) === Number(formData.subject_id));
        const matchingSubjAllocs = classAllocations.filter(a => Number(a.subject_id) === Number(formData.subject_id));
        const teacherAlloc = matchingSubjAllocs.find(a => Number(a.teacher_id) === Number(formData.teacher_id));
        const currentRoomObj = rooms.find(r => Number(r.id) === Number(primaryEntry?.room_id || formData.room_id));
        let isLabSlot = false;
        if (primaryEntry?.lab_group_id) {
            isLabSlot = true;
        } else if (!isNewMode && Number(formData.subject_id) === Number(primaryEntry?.subject_id) && currentRoomObj?.room_type === 'lab') {
            isLabSlot = true;
        } else if (teacherAlloc?.allocation_type) {
            isLabSlot = teacherAlloc.allocation_type === 'lab';
        } else if (!isNewMode && Number(formData.subject_id) === Number(primaryEntry?.subject_id) && primaryEntry?.allocation_type) {
            isLabSlot = primaryEntry.allocation_type === 'lab';
        } else if (selectedSubjObj?.subjectType === 'lab') {
            isLabSlot = true;
        } else if (!matchingSubjAllocs.some(a => a.allocation_type === 'theory') && matchingSubjAllocs.some(a => a.allocation_type === 'lab')) {
            isLabSlot = true;
        }
        const expectedLabType = isLabSlot ? (currentRoomObj?.lab_type || null) : null;
        const isSpecialSubj = Boolean(
            selectedSubjObj &&
            ['SL', 'REMEDIAL', 'REM', 'ENGAGE', 'LIB'].includes(String(selectedSubjObj.code || '').toUpperCase().trim())
        );

        const sameBlockOpts = [];
        const otherBlockOpts = [];
        const lookupMap = new Map();
        let classBlockName = '';

        rooms.forEach(r => {
            const rid = Number(r.id);
            const isSameBlock = classBuildingId ? Number(r.building_id) === classBuildingId : true;
            if (isSameBlock && r.building) classBlockName = r.building;

            if (r.room_type === 'office') return;

            const isOccupied = occupiedRoomIds.has(rid);
            const rDeptIds = Array.isArray(r.department_ids) && r.department_ids.length > 0
                ? r.department_ids.map(Number)
                : (r.department_id ? [Number(r.department_id)] : []);
            const isShared = rDeptIds.length === 0;
            const isLabRoom = r.room_type === 'lab';
            const isOfficeRoom = Number(r.is_office) === 1 || r.room_type === 'office';
            const isOwnDept = classDeptId ? rDeptIds.includes(Number(classDeptId)) : false;
            const isCurrentRoom = rid === Number(formData.room_id);

            // Office + Lab rooms are ONLY available for Lab slots, never Theory classes
            if (isOfficeRoom && !isLabSlot) return;

            // Strict separation: Lab slots get Lab rooms; Theory/Classroom slots get Classroom (theory/both) rooms
            if (!isSpecialSubj && !isCurrentRoom) {
                if (isLabSlot && !isLabRoom) return;
                if (!isLabSlot && isLabRoom) return;
                if (!isOwnDept && !isShared) return;
                if (isLabSlot && expectedLabType && r.lab_type) {
                    const eNorm = String(expectedLabType).toLowerCase().trim();
                    const rNorm = String(r.lab_type).toLowerCase().trim();
                    if (rNorm !== eNorm && !rNorm.includes(eNorm) && !eNorm.includes(rNorm)) return;
                }
                if (Number(r.capacity || 0) <= 0) return;
            }

            const option = {
                value: rid,
                room: r,
                isSameBlock,
                isOccupied,
                isShared,
                isLabRoom,
                isOfficeRoom,
                isOwnDept,
                label: `${r.room_number} ${r.building || ''} ${r.room_type} ${isOfficeRoom ? 'Office' : ''} ${r.lab_type || ''} ${isShared ? 'Shared' : (r.department_code || '')}`
            };

            lookupMap.set(rid, option);

            // Exclude occupied/unavailable rooms from selectable dropdown options
            if (isOccupied) return;

            if (isSameBlock) sameBlockOpts.push(option);
            else otherBlockOpts.push(option);
        });

        const sortRooms = (a, b) => {
            const aTypeMatch = isLabSlot ? (a.isLabRoom || a.room.room_type === 'both') : !a.isLabRoom;
            const bTypeMatch = isLabSlot ? (b.isLabRoom || b.room.room_type === 'both') : !b.isLabRoom;
            if (aTypeMatch !== bTypeMatch) return aTypeMatch ? -1 : 1;
            if (a.isShared !== b.isShared) return a.isShared ? -1 : 1;
            if (a.isOwnDept !== b.isOwnDept) return a.isOwnDept ? -1 : 1;
            const bldgCmp = String(a.room.building || '').localeCompare(String(b.room.building || ''));
            if (bldgCmp !== 0) return bldgCmp;
            return String(a.room.room_number || '').localeCompare(String(b.room.room_number || ''));
        };

        sameBlockOpts.sort(sortRooms);
        otherBlockOpts.sort(sortRooms);

        const groups = [];
        if (sameBlockOpts.length > 0) {
            groups.push({
                label: `${classBlockName || 'Class Block'} Available Rooms (${sameBlockOpts.length})`,
                options: sameBlockOpts
            });
        }
        if (otherBlockOpts.length > 0) {
            groups.push({
                label: isLabSlot
                    ? `Other Blocks — Available Labs & Shared Rooms (${otherBlockOpts.length})`
                    : `Other Blocks — Shared Classrooms (${otherBlockOpts.length})`,
                options: otherBlockOpts
            });
        }
        const selectedTeacherObj = teachers.find(t => Number(t.id) === Number(formData.teacher_id));
        const isOnlineSelected = String(selectedTeacherObj?.full_name || '').trim().toLowerCase() === 'online';
        if (isOnlineSelected || isSpecialSubj) {
            const noRoomOpt = {
                value: '',
                room: { id: null, room_number: 'No Physical Room (Online / Virtual)', building: '', room_type: 'virtual', capacity: 0 },
                isVirtualRoom: true,
                isSameBlock: false,
                isOccupied: false,
                isShared: true,
                isLabRoom: false,
                isOfficeRoom: false,
                isOwnDept: true,
                label: 'No Physical Room Online Virtual'
            };
            lookupMap.set('', noRoomOpt);
            lookupMap.set(null, noRoomOpt);
            groups.unshift({
                label: 'Virtual / Online Mode (Optional Physical Classroom)',
                options: [noRoomOpt]
            });
        }
        return { roomGroups: groups, roomLookupMap: lookupMap };
    }, [rooms, teachers, classAllocations, formData.teacher_id, classBuildingId, classDeptId, occupiedRoomIds, flatSubjectOptions, formData.subject_id, formData.room_id, primaryEntry, isNewMode]);

    const applyQuickSpecialClass = (code) => {
        const matchSubj = flatSubjectOptions.find(o => String(o.code || '').toUpperCase().trim() === code);
        if (!matchSubj) {
            toast.warning(`Special subject (${code}) not found. Try regenerating or refreshing.`);
            return;
        }
        const classTeacherOpt = teachers.find(t => String(t.full_name || '').trim().toLowerCase() === 'class teacher');
        const defaultRoomId = formData.room_id
            || (!occupiedRoomIds.has(Number(primaryEntry?.room_id)) ? primaryEntry?.room_id : '')
            || (roomGroups[0]?.options?.[0]?.value || '');

        setFormData(prev => ({
            ...prev,
            subject_id: matchSubj.value,
            teacher_id: classTeacherOpt ? Number(classTeacherOpt.id) : prev.teacher_id,
            room_id: defaultRoomId || prev.room_id
        }));
    };

    const handleSubmit = async () => {
        const selectedSubjObj = flatSubjectOptions.find(o => Number(o.value) === Number(formData.subject_id));
        const selectedTeacherObjSubmit = teachers.find(t => Number(t.id) === Number(formData.teacher_id));
        const isLibSelected = String(selectedSubjObj?.code || '').toUpperCase().trim() === 'LIB';
        const isOnlineTeacherSubmit = String(selectedTeacherObjSubmit?.full_name || '').trim().toLowerCase() === 'online';
        if (!formData.subject_id || !formData.teacher_id || (!formData.room_id && !isLibSelected && !isOnlineTeacherSubmit)) {
            toast.warning('Please select subject, teacher, and room.');
            return;
        }

        const moveText = selectedMoveSlot
            ? ` and move it to ${selectedMoveSlot.dayName} (${selectedMoveSlot.slotName})`
            : '';
        const actionLabel = isNewMode ? 'Assign Slot?' : 'Apply Manual Changes?';
        const actionText = isNewMode
            ? `Assign ${selectedSubjObj?.name || 'selected class'} into ${entries.length > 1 ? 'this merged group slot' : 'this empty/gap slot'}?`
            : `You are about to manually edit ${entries.length > 1 ? 'a merged group of sections' : 'this timetable slot'}${moveText}.`;

        const result = await Swal.fire({
            title: actionLabel,
            text: actionText,
            icon: isNewMode ? 'question' : 'warning',
            showCancelButton: true,
            confirmButtonText: isNewMode ? 'Yes, Assign Slot' : 'Yes, Apply Changes'
        });

        if (!result.isConfirmed) return;

        await performUpdate(false);
    };

    const handleDeleteSlot = async () => {
        if (isNewMode) return;
        const result = await Swal.fire({
            title: 'Remove / Clear this Slot?',
            text: `This will remove ${entries.length > 1 ? 'all merged sections in this slot' : 'this scheduled class'} from the timetable.`,
            icon: 'warning',
            showCancelButton: true,
            confirmButtonColor: '#d33',
            confirmButtonText: 'Yes, Remove Slot'
        });
        if (!result.isConfirmed) return;

        setSaving(true);
        try {
            for (const entry of entries) {
                if (entry.id) await api.delete(`/timetable/${entry.id}`);
            }
            toast.success('Slot removed from timetable.');
            onHide();
            if (onSuccess) onSuccess();
        } catch (error) {
            toast.error(error.response?.data?.message || 'Failed to remove slot');
        } finally {
            setSaving(false);
        }
    };

    const performUpdate = async (force = false) => {
        setSaving(true);
        try {
            const selectedT = teachers.find(t => Number(t.id) === Number(formData.teacher_id));
            const isOnlineTeacherPicked = String(selectedT?.full_name || '').trim().toLowerCase() === 'online';
            const effectiveRoomId = formData.room_id ? Number(formData.room_id) : null;
            const effectiveIsOnline = isOnlineTeacherPicked && !effectiveRoomId ? 1 : (effectiveRoomId ? 0 : undefined);

            if (isNewMode) {
                const sectionIds = [...new Set(entries.map(e => e.section_id).filter(Boolean))];
                const resolvedSessionId = primaryEntry.session_id || editMeta?.session_id || timetable?.[0]?.session_id || undefined;
                await api.post('/timetable', {
                    session_id: resolvedSessionId,
                    section_id: sectionIds[0],
                    section_ids: sectionIds,
                    subject_id: formData.subject_id,
                    teacher_id: formData.teacher_id,
                    room_id: effectiveRoomId,
                    day_id: primaryEntry.day_id,
                    time_slot_id: primaryEntry.time_slot_id,
                    force,
                    is_hidden: formData.is_hidden,
                    ...(effectiveIsOnline !== undefined ? { is_online: effectiveIsOnline } : {}),
                    replace_entry_ids: selectedMoveSlot?.replace_entry_ids || []
                });
                toast.success('Slot assigned successfully!');
            } else {
                const peerIds = entries.map(e => e.id).filter(Boolean);
                for (const entry of entries) {
                    const payload = {
                        subject_id: formData.subject_id,
                        teacher_id: formData.teacher_id,
                        room_id: effectiveRoomId,
                        day_id: selectedMoveSlot ? selectedMoveSlot.day_id : entry.day_id,
                        time_slot_id: selectedMoveSlot ? selectedMoveSlot.time_slot_id : entry.time_slot_id,
                        allow_same_day: Boolean(selectedMoveSlot?.is_same_day_repeat),
                        force: force,
                        is_hidden: formData.is_hidden,
                        ...(effectiveIsOnline !== undefined ? { is_online: effectiveIsOnline } : {}),
                        peer_ids: peerIds,
                        replace_entry_ids: selectedMoveSlot?.replace_entry_ids || []
                    };

                    await api.put(`/timetable/${entry.id}`, payload);
                }
                toast.success('Timetable updated successfully!');
            }
            onHide();
            if (onSuccess) onSuccess();
        } catch (error) {
            if (error.response?.status === 409 && error.response?.data?.isConflict && !force) {
                const conflictResult = await Swal.fire({
                    title: 'Conflict Detected!',
                    text: error.response.data.message + ' Do you want to force this change anyway?',
                    icon: 'error',
                    showCancelButton: true,
                    confirmButtonColor: '#d33',
                    confirmButtonText: 'Yes, Force Update'
                });

                if (conflictResult.isConfirmed) {
                    await performUpdate(true);
                }
            } else {
                toast.error(error.response?.data?.message || 'Failed to save timetable slot');
            }
        } finally {
            setSaving(false);
        }
    };

    if (!show) return null;

    const selectedSubjectOption = flatSubjectOptions.find(o => Number(o.value) === Number(formData.subject_id)) || null;
    const selectedTeacherOption = teacherLookupMap.get(Number(formData.teacher_id)) || null;
    const selectedRoomOption = roomLookupMap.get(formData.room_id ? Number(formData.room_id) : '') || null;

    return (
        <div className="modal fade show d-block" style={{ backgroundColor: 'rgba(0,0,0,0.5)', zIndex: 1050 }}>
            <div className="modal-dialog modal-dialog-centered modal-lg">
                <div className="modal-content border-0 shadow-lg">
                    <div className="modal-header bg-light border-bottom flex-column align-items-start py-3">
                        <div className="d-flex justify-content-between align-items-center w-100">
                            <h5 className="modal-title fw-bold text-dark mb-0">
                                <i className={`bi ${isNewMode ? 'bi-plus-circle-fill text-success' : 'bi-pencil-square text-primary'} me-2`}></i>
                                {isNewMode ? (editMeta?.isGap ? 'Fill Gap Slot' : 'Add Timetable Slot') : 'Manual Edit Slot'}
                            </h5>
                            <button type="button" className="btn-close" onClick={onHide}></button>
                        </div>
                        {editMeta && (
                            <div className="text-muted small mt-2 d-flex flex-wrap gap-3 w-100">
                                <span className="badge bg-white text-dark border fw-medium px-2 py-1">
                                    <i className="bi bi-calendar-day text-primary me-1"></i>{editMeta.day}
                                </span>
                                <span className="badge bg-white text-dark border fw-medium px-2 py-1">
                                    <i className="bi bi-clock text-primary me-1"></i>{editMeta.time}
                                </span>
                                <span className="badge bg-white text-dark border fw-medium px-2 py-1 text-truncate" style={{ maxWidth: '280px' }} title={editMeta.class}>
                                    <i className="bi bi-people text-primary me-1"></i>{editMeta.class}
                                </span>
                            </div>
                        )}
                    </div>

                    <div className="modal-body p-4">
                        {loading ? (
                            <div className="text-center py-4">
                                <div className="spinner-border text-primary" role="status"></div>
                                <div className="mt-2 text-muted">Loading class subjects, faculty & rooms...</div>
                            </div>
                        ) : (
                            <div className="row g-3">
                                {entries && entries.length > 1 && (
                                    <div className="col-12">
                                        <div className="alert alert-info py-2 mb-0" style={{ fontSize: '13px' }}>
                                            <i className="bi bi-info-circle me-2"></i>
                                            {isNewMode ? 'Adding to' : 'Editing'} a merged group ({entries.length} sections). All sections in this group will be updated together.
                                        </div>
                                    </div>
                                )}

                                {/* QUICK FILL SPECIAL / GAP OPTIONS */}
                                <div className="col-12">
                                    <div className="p-2 px-3 rounded border bg-light d-flex align-items-center justify-content-between flex-wrap gap-2">
                                        <span className="small fw-semibold text-secondary">
                                            <i className="bi bi-lightning-charge-fill text-warning me-1"></i>
                                            Quick Fill / Special Period:
                                        </span>
                                        <div className="d-flex flex-wrap gap-1">
                                            {[
                                                { code: 'SL', label: 'Self Learning', cls: 'btn-outline-info' },
                                                { code: 'REMEDIAL', label: 'Remedial Class', cls: 'btn-outline-warning' },
                                                { code: 'ENGAGE', label: 'Engage Class', cls: 'btn-outline-primary' },
                                                { code: 'LIB', label: 'Library', cls: 'btn-outline-success' }
                                            ].map(sp => {
                                                const found = flatSubjectOptions.find(o => String(o.code || '').toUpperCase().trim() === sp.code);
                                                const isActive = found && Number(formData.subject_id) === Number(found.value);
                                                return (
                                                    <button
                                                        key={sp.code}
                                                        type="button"
                                                        className={`btn btn-sm py-0 px-2 rounded-pill ${isActive ? 'btn-primary text-white' : sp.cls}`}
                                                        style={{ fontSize: '0.75rem' }}
                                                        onClick={() => applyQuickSpecialClass(sp.code)}
                                                        title={`Set this slot to ${sp.label}`}
                                                    >
                                                        + {sp.label}
                                                    </button>
                                                );
                                            })}
                                        </div>
                                    </div>
                                </div>

                                {/* SUBJECT SELECTOR */}
                                <div className="col-12">
                                    <label className="form-label fw-semibold text-secondary small mb-1">
                                        Subject <span className="text-muted fw-normal">(Class-allocated subjects only)</span>
                                    </label>
                                    <Select
                                        options={subjectGroups}
                                        value={selectedSubjectOption}
                                        onChange={(opt) => setFormData(prev => ({ ...prev, subject_id: opt ? opt.value : '' }))}
                                        placeholder="Select class subject..."
                                        styles={selectPortalStyles}
                                        menuPortalTarget={document.body}
                                        formatOptionLabel={(opt) => (
                                            <div className="d-flex justify-content-between align-items-center gap-2 flex-wrap">
                                                <div>
                                                    <span className="fw-bold me-1">{opt.code}</span>
                                                    <span>— {opt.name}</span>
                                                    {opt.teachersArr?.length > 0 && (
                                                        <span className="text-muted small ms-2">({opt.teachersArr.join(', ')})</span>
                                                    )}
                                                </div>
                                                <div className="d-flex gap-1">
                                                    {opt.isSpecial ? (
                                                        <span className="badge rounded-pill" style={{ backgroundColor: '#fef3c7', color: '#92400e', fontSize: '0.7rem' }}>Special</span>
                                                    ) : (opt.allocTypesArr?.includes('theory') && opt.allocTypesArr?.includes('lab')) || opt.subjectType === 'both' ? (
                                                        <span className="badge rounded-pill" style={{ backgroundColor: '#eef2ff', color: '#3730a3', border: '1px solid #c7d2fe', fontSize: '0.7rem' }}>Theory + Lab</span>
                                                    ) : opt.allocTypesArr?.includes('lab') || opt.subjectType === 'lab' ? (
                                                        <span className="badge rounded-pill" style={{ backgroundColor: '#f3e8ff', color: '#6b21a8', fontSize: '0.7rem' }}>Lab</span>
                                                    ) : (
                                                        <span className="badge rounded-pill" style={{ backgroundColor: '#e0f2fe', color: '#0369a1', fontSize: '0.7rem' }}>Theory</span>
                                                    )}
                                                </div>
                                            </div>
                                        )}
                                    />
                                </div>

                                {/* TEACHER SELECTOR */}
                                <div className="col-12">
                                    <div className="d-flex justify-content-between align-items-center mb-1 flex-wrap gap-1">
                                        <label className="form-label fw-semibold text-secondary small mb-0">Teacher</label>
                                        <div className="d-flex gap-2" style={{ fontSize: '0.72rem' }}>
                                            <span className="px-2 py-0 rounded-pill" style={{ backgroundColor: '#f3e8ff', color: '#6b21a8', border: '1px solid #d8b4fe' }}>Lab Staff (LA/LI)</span>
                                            <span className="px-2 py-0 rounded-pill" style={{ backgroundColor: '#e0f2fe', color: '#0369a1', border: '1px solid #bae6fd' }}>Faculty (AP/TA/Prof)</span>
                                            <span className="px-2 py-0 rounded-pill" style={{ backgroundColor: '#ffedd5', color: '#9a3412', border: '1px solid #fdba74' }}>Other Dept (Secondary)</span>
                                        </div>
                                    </div>
                                    <Select
                                        options={teacherGroups}
                                        value={selectedTeacherOption}
                                        onChange={(opt) => setFormData(prev => ({ ...prev, teacher_id: opt ? opt.value : '' }))}
                                        placeholder="Search teacher name, short code, designation (AP/LA)..."
                                        styles={selectPortalStyles}
                                        menuPortalTarget={document.body}
                                        formatOptionLabel={(opt) => {
                                            const t = opt.teacher;
                                            const nameColor = !opt.isOwnDept
                                                ? '#c2410c'
                                                : (opt.isLabDesignation ? '#7e22ce' : '#0369a1');
                                            const rowTint = !opt.isOwnDept
                                                ? { backgroundColor: '#fff7ed', borderRadius: '6px', padding: '2px 6px' }
                                                : (opt.isLabDesignation
                                                    ? { backgroundColor: '#faf5ff', borderRadius: '6px', padding: '2px 6px' }
                                                    : {});
                                            return (
                                                <div className="d-flex justify-content-between align-items-center gap-2 flex-wrap" style={rowTint}>
                                                    <div style={{ color: nameColor, fontWeight: 600 }}>
                                                        <span className="fw-bold">{t.short_name || '—'}</span>
                                                        <span className="ms-1">({t.full_name})</span>
                                                    </div>
                                                    <div className="d-flex align-items-center gap-1 flex-wrap">
                                                        {opt.isAssignedToSubj && (
                                                            <span className="badge rounded-pill" style={{ backgroundColor: '#dcfce7', color: '#166534', border: '1px solid #86efac', fontSize: '0.68rem' }}>
                                                                Assigned
                                                            </span>
                                                        )}
                                                        {opt.desigCode && (
                                                            <span
                                                                className="badge rounded-pill"
                                                                title={t.designation || ''}
                                                                style={opt.isLabDesignation
                                                                    ? { backgroundColor: '#f3e8ff', color: '#6b21a8', border: '1px solid #d8b4fe', fontSize: '0.68rem' }
                                                                    : { backgroundColor: '#e0f2fe', color: '#0369a1', border: '1px solid #bae6fd', fontSize: '0.68rem' }
                                                                }
                                                            >
                                                                {opt.desigCode}
                                                            </span>
                                                        )}
                                                        {opt.labNames?.length > 0 && (
                                                            <span className="badge rounded-pill" style={{ backgroundColor: '#ede9fe', color: '#5b21b6', border: '1px solid #c4b5fd', fontSize: '0.68rem' }}>
                                                                {opt.labNames.join(' / ')}
                                                            </span>
                                                        )}
                                                        {!opt.isOwnDept && (
                                                            <span className="badge rounded-pill" style={{ backgroundColor: '#ffedd5', color: '#9a3412', border: '1px solid #fdba74', fontSize: '0.68rem' }}>
                                                                Other Dept: {t.department_code || t.department_name || 'Visiting'} (Secondary)
                                                            </span>
                                                        )}
                                                        {opt.isBusy ? (
                                                            <span className="badge rounded-pill" style={{ backgroundColor: '#fee2e2', color: '#b91c1c', fontSize: '0.68rem' }}>Busy</span>
                                                        ) : (
                                                            <span className="badge rounded-pill" style={{ backgroundColor: '#dcfce7', color: '#15803d', fontSize: '0.68rem' }}>Free</span>
                                                        )}
                                                    </div>
                                                </div>
                                            );
                                        }}
                                    />
                                </div>

                                {/* ROOM SELECTOR */}
                                <div className="col-12">
                                    <div className="d-flex justify-content-between align-items-center mb-1 flex-wrap gap-1">
                                        <label className="form-label fw-semibold text-secondary small mb-0">Room</label>
                                        <div className="d-flex gap-2" style={{ fontSize: '0.72rem' }}>
                                            <span className="px-2 py-0 rounded-pill" style={{ backgroundColor: '#fef3c7', color: '#92400e', border: '1px solid #fcd34d' }}>Block</span>
                                            <span className="px-2 py-0 rounded-pill" style={{ backgroundColor: '#f3e8ff', color: '#6b21a8', border: '1px solid #d8b4fe' }}>Lab</span>
                                            <span className="px-2 py-0 rounded-pill" style={{ backgroundColor: '#e0f2fe', color: '#0369a1', border: '1px solid #bae6fd' }}>Shared</span>
                                            <span className="px-2 py-0 rounded-pill" style={{ backgroundColor: '#dcfce7', color: '#15803d', border: '1px solid #86efac' }}>Free</span>
                                        </div>
                                    </div>
                                    <Select
                                        options={roomGroups}
                                        value={selectedRoomOption}
                                        onChange={(opt) => setFormData(prev => ({ ...prev, room_id: opt ? opt.value : '' }))}
                                        placeholder="Search room number, block, lab type, or Shared..."
                                        styles={selectPortalStyles}
                                        menuPortalTarget={document.body}
                                        formatOptionLabel={(opt) => {
                                            const r = opt.room;
                                            if (opt.isVirtualRoom) {
                                                return (
                                                    <div className="d-flex justify-content-between align-items-center gap-2">
                                                        <span className="fw-bold text-primary">
                                                            <i className="bi bi-wifi me-1"></i>{r.room_number}
                                                        </span>
                                                        <span className="badge rounded-pill bg-primary-subtle text-primary" style={{ fontSize: '0.68rem' }}>
                                                            Online / No Physical Room
                                                        </span>
                                                    </div>
                                                );
                                            }
                                            return (
                                                <div className="d-flex justify-content-between align-items-center gap-2 flex-wrap">
                                                    <div className="d-flex align-items-center gap-2">
                                                        <span className="fw-bold" style={{ color: opt.isOccupied ? '#b91c1c' : '#0f172a' }}>
                                                            {r.room_number}
                                                        </span>
                                                        <span className="text-muted small">(Cap: {r.capacity})</span>
                                                    </div>
                                                    <div className="d-flex align-items-center gap-1 flex-wrap">
                                                        {r.building && (
                                                            <span
                                                                className="badge rounded-pill"
                                                                style={opt.isSameBlock
                                                                    ? { backgroundColor: '#fef3c7', color: '#92400e', border: '1px solid #fcd34d', fontSize: '0.68rem' }
                                                                    : { backgroundColor: '#f1f5f9', color: '#475569', border: '1px solid #cbd5e1', fontSize: '0.68rem' }
                                                                }
                                                            >
                                                                {r.building}
                                                            </span>
                                                        )}
                                                        {opt.isLabRoom ? (
                                                            <>
                                                                <span className="badge rounded-pill" style={{ backgroundColor: '#f3e8ff', color: '#6b21a8', border: '1px solid #d8b4fe', fontSize: '0.68rem' }}>
                                                                    {opt.isOfficeRoom ? 'Office + Lab' : 'Lab'}{r.lab_type ? ` · ${r.lab_type}` : ''}
                                                                </span>
                                                                {opt.isShared ? (
                                                                    <span className="badge rounded-pill" style={{ backgroundColor: '#cffafe', color: '#155e75', border: '1px solid #67e8f9', fontSize: '0.68rem' }}>
                                                                        Shared
                                                                    </span>
                                                                ) : (!r.lab_type && (
                                                                    <span className="badge rounded-pill" style={{ backgroundColor: '#f1f5f9', color: '#334155', border: '1px solid #cbd5e1', fontSize: '0.68rem' }}>
                                                                        {r.department_code || 'Dept'}
                                                                    </span>
                                                                ))}
                                                            </>
                                                        ) : (
                                                            <>
                                                                <span className="badge rounded-pill" style={{ backgroundColor: '#e0f2fe', color: '#0369a1', border: '1px solid #bae6fd', fontSize: '0.68rem' }}>
                                                                    {r.room_type === 'both' ? 'Theory / Lab' : 'Theory'}
                                                                </span>
                                                                {opt.isShared ? (
                                                                    <span className="badge rounded-pill" style={{ backgroundColor: '#cffafe', color: '#155e75', border: '1px solid #67e8f9', fontSize: '0.68rem' }}>
                                                                        Shared
                                                                    </span>
                                                                ) : (
                                                                    <span className="badge rounded-pill" style={{ backgroundColor: '#f1f5f9', color: '#334155', border: '1px solid #cbd5e1', fontSize: '0.68rem' }}>
                                                                        {r.department_code || 'Dept'}
                                                                    </span>
                                                                )}
                                                            </>
                                                        )}
                                                        {opt.isOccupied ? (
                                                            <span className="badge rounded-pill" style={{ backgroundColor: '#fee2e2', color: '#b91c1c', border: '1px solid #fca5a5', fontSize: '0.68rem' }}>
                                                                Occupied
                                                            </span>
                                                        ) : (
                                                            <span className="badge rounded-pill" style={{ backgroundColor: '#dcfce7', color: '#15803d', border: '1px solid #86efac', fontSize: '0.68rem' }}>
                                                                Free
                                                            </span>
                                                        )}
                                                    </div>
                                                </div>
                                            );
                                        }}
                                    />
                                </div>

                                {/* HIDE SWITCH */}
                                <div className="col-12 mt-2">
                                    <div className="form-check form-switch p-3 bg-light rounded border border-warning border-opacity-50">
                                        <input className="form-check-input" type="checkbox" role="switch" id="isHiddenSwitch" name="is_hidden" checked={formData.is_hidden} onChange={(e) => setFormData(prev => ({ ...prev, is_hidden: e.target.checked }))} style={{ cursor: 'pointer' }} />
                                        <label className="form-check-label fw-bold text-dark ms-2" htmlFor="isHiddenSwitch" style={{ cursor: 'pointer' }}>
                                            <i className="bi bi-eye-slash text-warning me-2"></i>
                                            Hide this slot from Reports & Printed Timetable
                                        </label>
                                    </div>
                                </div>

                                {/* MOVE TO ANOTHER FREE SLOT (Edit mode only) */}
                                {!isNewMode && (
                                <div className="col-12 mt-3 border-top pt-3">
                                    <div className="d-flex justify-content-between align-items-center mb-2 flex-wrap gap-2">
                                        <label className="form-label fw-semibold text-primary mb-0" style={{ cursor: 'pointer' }} onClick={() => setShowMoveSection(!showMoveSection)}>
                                            <i className="bi bi-arrows-move me-2"></i>
                                            Move to Another Free Slot
                                            {selectedMoveSlot && (
                                                <span className="badge bg-primary ms-2">
                                                    {selectedMoveSlot.dayName} · {selectedMoveSlot.slotName}
                                                </span>
                                            )}
                                        </label>
                                        <div className="d-flex gap-2">
                                            {selectedMoveSlot && (
                                                <button
                                                    type="button"
                                                    className="btn btn-sm btn-outline-danger"
                                                    onClick={() => setSelectedMoveSlot(null)}
                                                >
                                                    Clear Move
                                                </button>
                                            )}
                                            {showMoveSection && (
                                                <button
                                                    type="button"
                                                    className="btn btn-sm btn-outline-secondary"
                                                    onClick={() => fetchFreeSlots({ room_id: '' })}
                                                    title="Find across all matching rooms in class block"
                                                >
                                                    <i className="bi bi-arrow-clockwise me-1"></i>Refresh All
                                                </button>
                                            )}
                                            <button
                                                type="button"
                                                className="btn btn-sm btn-outline-primary"
                                                onClick={() => {
                                                    const next = !showMoveSection;
                                                    setShowMoveSection(next);
                                                    if (next) fetchFreeSlots();
                                                }}
                                            >
                                                {showMoveSection ? 'Hide' : 'Find Free Slots'}
                                            </button>
                                        </div>
                                    </div>

                                    {showMoveSection && (
                                        <div className="bg-light p-3 rounded border">
                                            {loadingSuggestions ? (
                                                <div className="text-center py-2">
                                                    <span className="spinner-border spinner-border-sm text-primary me-2"></span>
                                                    <span className="small text-muted">Finding conflict-free slots in class block...</span>
                                                </div>
                                            ) : suggestions.length === 0 ? (
                                                <div className="text-muted small text-center py-2">
                                                    No conflict-free alternative slots found for this section, teacher, and selected room.
                                                    {formData.room_id && (
                                                        <button
                                                            type="button"
                                                            className="btn btn-link btn-sm p-0 ms-2 align-baseline"
                                                            onClick={() => fetchFreeSlots({ room_id: '' })}
                                                        >
                                                            Try any available room
                                                        </button>
                                                    )}
                                                </div>
                                            ) : (
                                                <div className="d-flex flex-wrap gap-2" style={{ maxHeight: '190px', overflowY: 'auto' }}>
                                                    {suggestions.map((sugg, idx) => {
                                                        const isSelected = selectedMoveSlot?.day_id === sugg.day.id && selectedMoveSlot?.time_slot_id === sugg.slot1.id;
                                                        const slotLabel = sugg.slot2
                                                            ? `P${sugg.slot1.slot_order}-P${sugg.slot2.slot_order} (${String(sugg.slot1.start_time).slice(0, 5)}-${String(sugg.slot2.end_time).slice(0, 5)})`
                                                            : `P${sugg.slot1.slot_order} (${String(sugg.slot1.start_time).slice(0, 5)}-${String(sugg.slot1.end_time).slice(0, 5)})`;
                                                        const suggSameBldg = classBuildingId && sugg.room?.building_id && Number(sugg.room.building_id) === classBuildingId;
                                                        return (
                                                            <button
                                                                key={idx}
                                                                type="button"
                                                                className={`btn btn-sm ${isSelected ? 'btn-primary' : (sugg.displaces_online ? 'btn-white bg-white border border-warning' : 'btn-white bg-white border')} d-flex align-items-center gap-1 shadow-sm`}
                                                                onClick={async () => {
                                                                    if (isSelected) {
                                                                        setSelectedMoveSlot(null);
                                                                        return;
                                                                    }
                                                                    if (sugg.displaces_online) {
                                                                        const conf = await Swal.fire({
                                                                            title: 'Online Class Running Here!',
                                                                            text: `"${sugg.displaces_online.subject_name} (${sugg.displaces_online.subject_code})" is scheduled as Online (Virtual) in this slot. Do you want to forcefully move here and remove that Online slot? It will return to Unassigned Workloads so you can reschedule it.`,
                                                                            icon: 'warning',
                                                                            showCancelButton: true,
                                                                            confirmButtonColor: '#d97706',
                                                                            confirmButtonText: 'Yes, Replace Online & Select Slot'
                                                                        });
                                                                        if (!conf.isConfirmed) return;
                                                                    }
                                                                    setSelectedMoveSlot({
                                                                        day_id: sugg.day.id,
                                                                        time_slot_id: sugg.slot1.id,
                                                                        time_slot_id_2: sugg.slot2?.id || null,
                                                                        room_id: sugg.room?.id || formData.room_id,
                                                                        is_same_day_repeat: Boolean(sugg.is_same_day_repeat),
                                                                        replace_entry_ids: sugg.displaces_online?.ids || [],
                                                                        dayName: sugg.day.name,
                                                                        slotName: slotLabel
                                                                    });
                                                                    if (sugg.room?.id) {
                                                                        setFormData(prev => ({ ...prev, room_id: sugg.room.id }));
                                                                    }
                                                                }}
                                                            >
                                                                <i className="bi bi-calendar-event"></i>
                                                                <strong>{sugg.day.name}:</strong>
                                                                <span>{slotLabel}</span>
                                                                {sugg.displaces_online && (
                                                                    <span className="badge bg-warning text-dark" style={{ fontSize: '0.68rem' }} title="Online class running here — click to forcefully replace">
                                                                        <i className="bi bi-wifi me-1"></i>Online: {sugg.displaces_online.subject_code} (Alert)
                                                                    </span>
                                                                )}
                                                                {sugg.slot_position && (
                                                                    <span
                                                                        className={`badge border ${sugg.replaces_utility ? 'bg-info-subtle text-info-emphasis border-info-subtle' : (sugg.is_same_day_repeat ? (sugg.is_same_day_consecutive ? 'text-white' : 'bg-secondary-subtle text-dark') : 'bg-light text-secondary')}`}
                                                                        style={sugg.is_same_day_repeat && sugg.is_same_day_consecutive ? { backgroundColor: '#4f46e5', fontSize: '0.68rem' } : { fontSize: '0.68rem' }}
                                                                    >
                                                                        {sugg.slot_position}
                                                                    </span>
                                                                )}
                                                                {sugg.room && (
                                                                    <span className={`badge ${suggSameBldg ? 'bg-success-subtle text-success' : 'bg-warning-subtle text-dark'} ms-1`}>
                                                                        {sugg.room.room_number}
                                                                        {sugg.room.building_name ? ` · ${sugg.room.building_name}` : ''}
                                                                    </span>
                                                                )}
                                                                {sugg.is_relaxed_workload && (
                                                                    <span className="badge bg-warning text-dark" style={{ fontSize: '0.68rem' }} title={sugg.relaxed_note || 'Teacher workload/continuous check relaxed'}>
                                                                        <i className="bi bi-exclamation-triangle me-1"></i>Load Warning
                                                                    </span>
                                                                )}
                                                            </button>
                                                        );
                                                    })}
                                                </div>
                                            )}
                                        </div>
                                    )}
                                </div>
                                )}
                            </div>
                        )}
                    </div>
                    <div className="modal-footer border-top bg-light d-flex justify-content-between">
                        <div>
                            {!isNewMode && (
                                <button type="button" className="btn btn-outline-danger btn-sm" onClick={handleDeleteSlot} disabled={saving || loading}>
                                    <i className="bi bi-trash me-1"></i>Remove Slot
                                </button>
                            )}
                        </div>
                        <div className="d-flex gap-2">
                            <button type="button" className="btn btn-light border" onClick={onHide} disabled={saving}>Cancel</button>
                            <button type="button" className="btn btn-primary px-4" onClick={handleSubmit} disabled={saving || loading}>
                                {saving ? <span className="spinner-border spinner-border-sm me-2"></span> : <i className="bi bi-check2-circle me-2"></i>}
                                {isNewMode ? 'Assign Slot' : 'Save Changes'}
                            </button>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
};

export default ManualEditModal;
