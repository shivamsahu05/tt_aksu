import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useAuth } from '../../context/AuthContext';
import api from '../../utils/api';
import PageHeader from '../../components/common/PageHeader';
import { useReactToPrint } from 'react-to-print';
import logoImg from '../../assets/logo.png';
import { exportRoomOccupancyPDF, exportRoomOccupancyExcel } from '../../utils/roomOccupancyExport';

const TimetableAnalysis = () => {
    const { user } = useAuth();
    const isDeptAdmin = ['DEPARTMENT_ADMIN', 'FACULTY'].includes(user?.role);
    const [sessions, setSessions] = useState([]);
    const [departments, setDepartments] = useState([]);
    const [selectedSession, setSelectedSession] = useState('');
    const [selectedDepartment, setSelectedDepartment] = useState(isDeptAdmin ? user.department_id : '');
    const [schema, setSchema] = useState({ days: [], slots: [] });
    const [rooms, setRooms] = useState([]);
    const [timetable, setTimetable] = useState([]);
    const [orientation, setOrientation] = useState('landscape');
    const orientationRef = useRef(orientation);
    useEffect(() => { orientationRef.current = orientation; }, [orientation]);
    const [loading, setLoading] = useState(false);
    const printRef = useRef();
    const [logoBase64, setLogoBase64] = useState(null);

    // Filters for Deep Analysis
    const [selectedDay, setSelectedDay] = useState('');
    const [selectedSlot, setSelectedSlot] = useState('');
    const [selectedRoomType, setSelectedRoomType] = useState('all'); // all, theory, lab, mixed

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

    useEffect(() => {
        setSelectedRoomType('all');
    }, [selectedDepartment]);

    useEffect(() => {
        const fetchInitial = async () => {
            try {
                const [sessRes, deptRes, schemaRes, roomsRes] = await Promise.all([
                    api.get('/sessions?limit=100'),
                    api.get('/departments?limit=100'),
                    api.get('/timetable/schema'),
                    api.get('/rooms?limit=1000')
                ]);

                if (sessRes.data.success) {
                    setSessions(sessRes.data.data);
                    const active = sessRes.data.data.find(s => s.is_active);
                    if (active) setSelectedSession(active.id.toString());
                }
                if (deptRes.data.success) {
                    setDepartments(deptRes.data.data);
                }
                if (schemaRes.data.success) {
                    setSchema(schemaRes.data.data);
                    if (schemaRes.data.data.days.length > 0) setSelectedDay(schemaRes.data.data.days[0].id.toString());
                    const firstWorkingSlot = schemaRes.data.data.slots.find(s => s.slot_type !== 'break');
                    if (firstWorkingSlot) setSelectedSlot(firstWorkingSlot.id.toString());
                }
                if (roomsRes.data.success) {
                    setRooms(roomsRes.data.data);
                }
            } catch (error) {
                console.error("Failed to fetch initial data for analysis", error);
            }
        };
        fetchInitial();
    }, []);

    useEffect(() => {
        const fetchTimetableAndSchema = async () => {
            if (!selectedSession) return;
            setLoading(true);
            try {
                let url = `/timetable?session_id=${selectedSession}`;
                let schemaUrl = '/timetable/schema';
                if (selectedDepartment) {
                    url += `&department_id=${selectedDepartment}`;
                    schemaUrl += `?department_id=${selectedDepartment}`;
                }
                const [res, schemaRes] = await Promise.all([
                    api.get(url),
                    api.get(schemaUrl)
                ]);
                if (res.data.success) {
                    setTimetable(res.data.data);
                }
                if (schemaRes.data.success && schemaRes.data.data) {
                    setSchema(schemaRes.data.data);
                }
            } catch (error) {
                console.error("Failed to fetch timetable", error);
            } finally {
                setLoading(false);
            }
        };
        fetchTimetableAndSchema();
    }, [selectedSession, selectedDepartment]);

    // Data Processing for Occupancy Matrix
    const roomOccupancyMap = useMemo(() => {
        const map = new Map();
        rooms.forEach(room => {
            if (selectedDepartment) {
                const deptStr = selectedDepartment.toString();
                const primaryMatch = room.department_id?.toString() === deptStr;
                const multiMatch = Array.isArray(room.department_ids) && room.department_ids.map(String).includes(deptStr);
                if (!primaryMatch && !multiMatch) return;
            }
            map.set(room.id, {
                room: room,
                slots: new Map() // key: "dayId_slotId", value: array of entries
            });
        });

        timetable.forEach(entry => {
            if (entry.room_id && map.has(entry.room_id)) {
                const key = `${entry.day_id}_${entry.time_slot_id}`;
                const roomData = map.get(entry.room_id);
                if (!roomData.slots.has(key)) {
                    roomData.slots.set(key, []);
                }
                roomData.slots.get(key).push(entry);
            }
        });

        return map;
    }, [rooms, timetable, selectedDepartment]);

    // Helper to match room types robustly across theory, lab, mixed, both, etc.
    const matchesRoomTypeFilter = (room, filterType) => {
        if (!filterType || filterType === 'all') return true;
        const rType = String(room.room_type || '').toLowerCase();
        if (filterType === 'theory') return rType === 'theory' || rType === 'lecture';
        if (filterType === 'lab') return rType === 'lab';
        if (filterType === 'mixed') return rType === 'mixed' || rType === 'both';
        return rType === String(filterType).toLowerCase();
    };

    // Filtered days for Room Occupancy Matrix (single selected day OR all week days when 'all')
    const matrixDays = useMemo(() => {
        if (!selectedDay || selectedDay === 'all') return schema.days;
        const filtered = schema.days.filter(d => String(d.id) === String(selectedDay));
        return filtered.length > 0 ? filtered : schema.days;
    }, [schema.days, selectedDay]);

    // Computed Free Rooms for Finder
    const freeRooms = useMemo(() => {
        if (!selectedDay || !selectedSlot) return [];

        const isBreak = schema.slots.find(s => s.id.toString() === selectedSlot)?.slot_type === 'break';
        if (isBreak) return []; // No classes during break

        const available = [];

        roomOccupancyMap.forEach(roomData => {
            // Filter by room type if requested
            if (!matchesRoomTypeFilter(roomData.room, selectedRoomType)) return;

            if (selectedDay === 'all') {
                const freeAllWeek = schema.days.every(d => (roomData.slots.get(`${d.id}_${selectedSlot}`) || []).length === 0);
                if (freeAllWeek) available.push(roomData.room);
            } else {
                const key = `${selectedDay}_${selectedSlot}`;
                const entries = roomData.slots.get(key) || [];
                if (entries.length === 0) {
                    available.push(roomData.room);
                }
            }
        });

        return available.sort((a, b) => a.room_number.localeCompare(b.room_number, undefined, { numeric: true }));
    }, [roomOccupancyMap, selectedDay, selectedSlot, selectedRoomType, schema.slots, schema.days]);

    const matricesToRender = useMemo(() => {
        const result = [];
        const roomArray = Array.from(roomOccupancyMap.values()).filter(data => matchesRoomTypeFilter(data.room, selectedRoomType));

        if (selectedDepartment) {
            const dept = departments.find(d => d.id.toString() === selectedDepartment);
            if (roomArray.length > 0) {
                result.push({
                    departmentId: dept ? dept.id : null,
                    title: `Room Occupancy Matrix - ${dept?.name || 'Department'}`,
                    rooms: roomArray
                });
            }
        } else {
            departments.forEach(dept => {
                const deptRooms = roomArray.filter(r => r.room.department_id === dept.id);
                if (deptRooms.length > 0) {
                    result.push({
                        departmentId: dept.id,
                        title: `Room Occupancy Matrix - ${dept.name}`,
                        rooms: deptRooms
                    });
                }
            });

            const sharedRooms = roomArray.filter(r => !r.room.department_id);
            if (sharedRooms.length > 0) {
                result.push({
                    departmentId: 'shared',
                    title: `Room Occupancy Matrix - Shared/General Rooms`,
                    rooms: sharedRooms
                });
            }
        }

        return result;
    }, [roomOccupancyMap, departments, selectedDepartment, selectedRoomType]);

    // Render Helpers
    const getSlotName = (slotId) => {
        const s = schema.slots.find(s => s.id.toString() === slotId.toString());
        if (!s) return '';
        return s.slot_type === 'break' ? 'BREAK' : `P${s.slot_order} (${s.start_time.substring(0, 5)})`;
    };

    const getDayName = (dayId) => {
        if (dayId === 'all') return 'All Days';
        return schema.days.find(d => d.id.toString() === dayId.toString())?.name || '';
    };

    // Export Handlers
    const handlePrint = useReactToPrint({
        contentRef: printRef,
        documentTitle: 'Room_Occupancy_Matrix',
        pageStyle: () => `@page { size: ${orientationRef.current} a3; margin: 5mm; }`,
    });

    const handleDownloadPDF = () => {
        exportRoomOccupancyPDF({
            matricesToRender,
            matrixDays,
            slots: schema.slots,
            orientation,
            selectedDepartment,
            selectedRoomType,
            departments,
            logoBase64
        });
    };

    const handleExportExcel = () => {
        exportRoomOccupancyExcel({
            matricesToRender,
            matrixDays,
            slots: schema.slots,
            selectedDepartment,
            selectedRoomType
        });
    };

    return (
        <div className="container-fluid px-2 px-md-4 py-3 py-md-4">
            <PageHeader
                title="Deep Timetable Analysis"
                icon="bi-graph-up-arrow"
                rightContent={
                    <div className="d-flex align-items-center gap-2 flex-wrap w-100 justify-content-sm-end">
                        <select
                            className="form-select bg-white flex-grow-1 flex-sm-grow-0"
                            style={{ minWidth: '160px', width: 'auto' }}
                            value={selectedSession}
                            onChange={e => setSelectedSession(e.target.value)}
                        >
                            {sessions.map(s => <option key={s.id} value={s.id}>{s.name || s.session_name}</option>)}
                        </select>
                        {!isDeptAdmin && (
                            <select
                                className="form-select bg-white flex-grow-1 flex-sm-grow-0"
                                style={{ minWidth: '160px', width: 'auto' }}
                                value={selectedDepartment}
                                onChange={e => setSelectedDepartment(e.target.value)}
                            >
                                <option value="">All Departments</option>
                                {departments.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
                            </select>
                        )}
                    </div>
                }
            />

            {loading ? (
                <div className="text-center my-5">
                    <div className="spinner-border text-primary" role="status"></div>
                </div>
            ) : (
                <div className="row g-3 g-md-4">
                    {/* Free Rooms Finder */}
                    <div className="col-lg-3 mb-3 mb-md-4">
                        <div className="card shadow-sm h-100">
                            <div className="card-header bg-white border-bottom-0 p-3 p-md-4 pb-0">
                                <h5 className="mb-0 fw-bold"><i className="bi bi-search text-primary me-2"></i>Free Rooms Finder</h5>
                                <p className="text-muted small mt-1">Select a specific time to see which rooms are currently empty.</p>
                            </div>
                            <div className="card-body bg-light rounded m-2 m-md-3 p-2 p-md-3">
                                <div className="mb-3">
                                    <label className="form-label fw-medium small">Day of Week</label>
                                    <select className="form-select" value={selectedDay} onChange={e => setSelectedDay(e.target.value)}>
                                        <option value="all">All Days (Full Week)</option>
                                        {schema.days.map(d => (
                                            <option key={d.id} value={d.id}>{d.name}</option>
                                        ))}
                                    </select>
                                </div>
                                <div className="mb-3">
                                    <label className="form-label fw-medium small">Time Slot</label>
                                    <select className="form-select" value={selectedSlot} onChange={e => setSelectedSlot(e.target.value)}>
                                        {schema.slots.map(s => (
                                            <option key={s.id} value={s.id} disabled={s.slot_type === 'break'}>
                                                {s.slot_type === 'break' ? 'BREAK' : `P${s.slot_order} - ${s.start_time.substring(0, 5)} to ${s.end_time.substring(0, 5)}`}
                                            </option>
                                        ))}
                                    </select>
                                </div>
                                <div className="mb-3">
                                    <label className="form-label fw-medium small">Room Type Filter</label>
                                    <select className="form-select" value={selectedRoomType} onChange={e => setSelectedRoomType(e.target.value)}>
                                        <option value="all">All Types</option>
                                        <option value="theory">Theory Rooms</option>
                                        <option value="lab">Labs</option>
                                        <option value="mixed">Share/Mixed Rooms</option>
                                    </select>
                                </div>
                            </div>

                            <div className="px-2 px-md-3 pb-3 pb-md-4">
                                <div className="d-flex justify-content-between align-items-center mb-3">
                                    <span className="fw-bold">Available Rooms: <span className="badge bg-success rounded-pill ms-1">{freeRooms.length}</span></span>
                                    {selectedDay && selectedSlot && (
                                        <span className="badge bg-primary text-white">
                                            {getDayName(selectedDay)} {getSlotName(selectedSlot)}
                                        </span>
                                    )}
                                </div>

                                <div className="list-group list-group-flush border rounded" style={{ maxHeight: '400px', overflowY: 'auto' }}>
                                    {freeRooms.length === 0 ? (
                                        <div className="list-group-item text-center text-muted p-4">
                                            No rooms available at this time.
                                        </div>
                                    ) : (
                                        freeRooms.map(room => (
                                            <div key={room.id} className="list-group-item d-flex justify-content-between align-items-center py-2 px-2 px-md-3">
                                                <div>
                                                    <div className="fw-bold d-flex flex-wrap align-items-center gap-1">
                                                        <span>{room.room_number}</span>
                                                        {room.building && (
                                                            <span className="badge bg-light text-dark border fw-normal" style={{ fontSize: '0.7rem' }}>
                                                                {room.building}
                                                            </span>
                                                        )}
                                                    </div>
                                                    <div className="small text-muted" style={{ textTransform: 'capitalize' }}>
                                                        {room.room_type} Room
                                                        {room.department_name ? (
                                                            <span className="ms-1 border-start ps-1 border-secondary-subtle" title={room.department_name}>
                                                                {room.department_code || room.department_name}
                                                            </span>
                                                        ) : (
                                                            <span className="ms-1 border-start ps-1 border-secondary-subtle">Shared</span>
                                                        )}
                                                    </div>
                                                </div>
                                                <div className="text-end">
                                                    <span className="badge bg-light text-dark border">
                                                        <i className="bi bi-people-fill me-1 text-muted"></i>{room.capacity}
                                                    </span>
                                                </div>
                                            </div>
                                        ))
                                    )}
                                </div>
                            </div>
                        </div>
                    </div>

                    {/* Room Occupancy Matrix */}
                    <div className="col-lg-9 mb-3 mb-md-4">
                        <div className="card shadow-sm h-100">
                            <div className="card-header bg-white border-bottom-0 p-3 p-md-4 pb-2">
                                <div className="d-flex flex-column flex-md-row justify-content-between align-items-md-center gap-3">
                                    <div>
                                        <h5 className="mb-0 fw-bold"><i className="bi bi-grid-3x3 text-primary me-2"></i>Room Occupancy Matrix</h5>
                                        <p className="text-muted small mt-1 mb-0">
                                            {matrixDays.length === 1
                                                ? `Showing room utilization for ${matrixDays[0].name} (select "All Days" to view the full week).`
                                                : 'A visual heatmap of room utilization across all days and slots.'}
                                        </p>
                                    </div>
                                    {selectedRoomType !== 'all' && (
                                        <span className="badge bg-primary-subtle text-primary border border-primary-subtle px-3 py-2 ms-md-3 d-none d-md-inline-block">
                                            Filtered: {selectedRoomType === 'theory' ? 'Theory Rooms' : selectedRoomType === 'lab' ? 'Computer Labs' : 'Mixed Rooms'}
                                        </span>
                                    )}
                                    <div className="d-flex gap-2 ms-md-auto align-items-center flex-wrap w-100 w-md-auto">
                                        <select className="form-select form-select-sm border-primary text-primary fw-medium" style={{ width: 'auto' }} value={selectedDay} onChange={(e) => setSelectedDay(e.target.value)} title="Filter Matrix by Day">
                                            <option value="all">All Days (Week)</option>
                                            {schema.days.map(d => (
                                                <option key={d.id} value={d.id}>{d.name} Only</option>
                                            ))}
                                        </select>
                                        <select className="form-select form-select-sm border-secondary" style={{ width: 'auto' }} value={orientation} onChange={(e) => setOrientation(e.target.value)}>
                                            <option value="landscape">Landscape</option>
                                            <option value="portrait">Portrait</option>
                                        </select>
                                        <button className="btn btn-sm btn-outline-primary" onClick={handlePrint} title="Print Matrix">
                                            <i className="bi bi-printer"></i><span className="d-none d-md-inline ms-1">Print</span>
                                        </button>
                                        <button className="btn btn-sm btn-outline-danger" onClick={handleDownloadPDF} title="Download PDF">
                                            <i className="bi bi-file-pdf"></i><span className="d-none d-md-inline ms-1">PDF</span>
                                        </button>
                                        <button className="btn btn-sm btn-outline-success" onClick={handleExportExcel} title="Export to Excel">
                                            <i className="bi bi-file-excel"></i><span className="d-none d-md-inline ms-1">Excel</span>
                                        </button>
                                    </div>
                                </div>
                            </div>
                            <div className="card-body p-0" ref={printRef}>
                                <style>{`
                                    .print-text { display: none; }
                                    .analysis-table th.col-room, .analysis-table td.col-room {
                                        border-right: 2.5px solid #1e293b !important;
                                        white-space: nowrap !important;
                                    }
                                    .analysis-table th.col-cap, .analysis-table td.col-cap {
                                        border-right: 2.5px solid #1e293b !important;
                                        white-space: nowrap !important;
                                    }
                                    .analysis-table th.day-end-border, .analysis-table td.day-end-border { border-right: 2.5px solid #1e293b !important; }
                                    @media print {
                                        @page { size: ${orientation} a3; margin: 5mm; }
                                        body { font-size: 7.5pt !important; }
                                        .no-print { display: none !important; }
                                        .print-text { display: block !important; font-size: 6.5pt !important; line-height: 1.1; }
                                        .hide-on-print { display: none !important; }
                                        .analysis-table {
                                            width: 100% !important;
                                            min-width: 0 !important;
                                            table-layout: auto !important;
                                            font-size: ${matrixDays.length > 3 ? '6.5pt' : '8pt'} !important;
                                            border-collapse: collapse !important;
                                        }
                                        .analysis-table th, .analysis-table td { padding: 2px 2px !important; border: 1px solid #94a3b8 !important; }
                                        .analysis-table th { background-color: #f8f9fa !important; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
                                        .analysis-table td { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
                                        .analysis-table th.col-room, .analysis-table td.col-room {
                                            width: 1% !important;
                                            min-width: 0 !important;
                                            max-width: 95px !important;
                                            white-space: nowrap !important;
                                            padding: 2px 6px !important;
                                            border-right: 2.5px solid #000 !important;
                                        }
                                        .analysis-table th.col-cap, .analysis-table td.col-cap {
                                            width: 1% !important;
                                            white-space: nowrap !important;
                                            padding: 2px 4px !important;
                                            border-right: 2.5px solid #000 !important;
                                        }
                                        .table-responsive { overflow: visible !important; max-height: none !important; }
                                        .analysis-table th.day-end-border, .analysis-table td.day-end-border { border-right: 2.5px solid #000 !important; }
                                        .print-matrix-page { page-break-after: always; width: 100% !important; }
                                        .print-matrix-page:last-child { page-break-after: auto; }
                                    }
                                `}</style>

                                {matricesToRender.length === 0 ? (
                                    <div className="text-center py-5 text-muted">
                                        No rooms found matching the selected room type filter.
                                    </div>
                                ) : matricesToRender.map((matrix, mIdx) => (
                                    <div key={matrix.departmentId || mIdx} className="print-matrix-page mb-5">
                                        <div className="d-none d-print-block text-center mb-3 w-100">
                                            <div className="d-flex justify-content-center align-items-center mb-1">
                                                <img src={logoImg} alt="Logo" style={{ width: '34px', height: '34px', objectFit: 'contain', marginRight: '8px' }} />
                                                <h3 className="fw-bold m-0 p-0" style={{ fontSize: '15pt' }}>AKS University</h3>
                                            </div>
                                            <h5 className="fw-bold mt-1 mb-0" style={{ fontSize: '11.5pt' }}>
                                                {matrix.title} ({matrixDays.length === 1 ? matrixDays[0].name : 'Full Week'})
                                            </h5>
                                            <div className="text-muted" style={{ fontSize: '9pt' }}>Printed on: {new Date().toLocaleString('en-IN')}</div>
                                        </div>
                                        <div className="table-responsive" style={{ maxHeight: '800px', overflowY: 'auto', overflowX: 'auto', width: '100%' }}>
                                            <table id={`matrix-table-${mIdx}`} className="table table-bordered table-sm text-center mb-0 analysis-table" style={{ minWidth: matrixDays.length === 1 ? '520px' : '950px', fontSize: '11px', whiteSpace: 'nowrap' }}>
                                                <thead className="table-light" style={{ position: 'sticky', top: 0, zIndex: 12 }}>
                                                    <tr>
                                                        <th className="align-middle col-room" rowSpan={2} style={{ position: 'sticky', left: 0, zIndex: 13, background: '#f8f9fa' }}>Room</th>
                                                        <th className="align-middle col-cap" rowSpan={2} style={{ width: '38px', background: '#f8f9fa' }}>Cap</th>
                                                        {matrixDays.map(day => (
                                                            <th key={day.id} colSpan={schema.slots.length} className="border-start border-end fw-bold text-dark text-uppercase">
                                                                {day.name}
                                                            </th>
                                                        ))}
                                                    </tr>
                                                    <tr>
                                                        {matrixDays.map(day => (
                                                            schema.slots.map(slot => {
                                                                const isBreak = slot.slot_type === 'break';
                                                                const isLastSlot = slot.id === schema.slots[schema.slots.length - 1].id;
                                                                return (
                                                                    <th
                                                                        key={`${day.id}-${slot.id}`}
                                                                        className={"fw-bold text-dark" + (isLastSlot ? " day-end-border" : "")}
                                                                        style={{
                                                                            width: isBreak ? '20px' : '28px',
                                                                            background: isBreak ? '#e9ecef' : '#f8f9fa',
                                                                            verticalAlign: 'middle',
                                                                            padding: '2px 0'
                                                                        }}
                                                                        title={isBreak ? `BREAK (${slot.start_time.substring(0, 5)})` : `P${slot.slot_order} - ${slot.start_time.substring(0, 5)}`}
                                                                    >
                                                                        {isBreak ? (
                                                                            <div className="fw-bold" style={{ lineHeight: '1.1', fontSize: '10px' }}>
                                                                                {'B'.split('').map((char, i) => <div key={i}>{char}</div>)}
                                                                            </div>
                                                                        ) : `P${slot.slot_order}`}
                                                                    </th>
                                                                );
                                                            })
                                                        ))}
                                                    </tr>
                                                </thead>
                                                <tbody>
                                                    {matrix.rooms.map((data, rIdx) => (
                                                        <tr key={data.room.id}>
                                                             <td className="fw-bold text-start bg-white col-room" style={{ position: 'sticky', left: 0, zIndex: 5 }}>
                                                                <div className="text-nowrap d-flex align-items-center gap-1">
                                                                    {data.room.room_number}
                                                                    {!data.room.department_id && (
                                                                        <span
                                                                            title="This is a shared/general room not assigned to any specific department"
                                                                            style={{
                                                                                fontSize: '9px',
                                                                                background: '#0d6efd',
                                                                                color: '#fff',
                                                                                borderRadius: '3px',
                                                                                padding: '1px 4px',
                                                                                fontWeight: 'bold',
                                                                                letterSpacing: '0.5px',
                                                                                whiteSpace: 'nowrap'
                                                                            }}
                                                                        >SHARED</span>
                                                                    )}
                                                                </div>
                                                                {(data.room.department_name || data.room.building) && (
                                                                    <div className="text-muted fw-normal text-truncate" style={{ fontSize: '10px', maxWidth: '105px' }} title={`${data.room.department_name || 'Shared Room'} (${data.room.building || 'N/A'})`}>
                                                                        {data.room.department_id
                                                                            ? `${!selectedDepartment ? `${data.room.department_code || data.room.department_name || ''} ` : ''}(${data.room.building || 'N/A'})`
                                                                            : `Shared (${data.room.building || 'N/A'})`
                                                                        }
                                                                    </div>
                                                                )}
                                                            </td>
                                                            <td className="text-muted bg-white col-cap">{data.room.capacity}</td>
                                                            {matrixDays.map(day => (
                                                                schema.slots.map(slot => {
                                                                    const isLastSlot = slot.id === schema.slots[schema.slots.length - 1].id;
                                                                    if (slot.slot_type === 'break') {
                                                                        if (rIdx === 0) {
                                                                            return (
                                                                                <td
                                                                                    key={`${day.id}_${slot.id}`}
                                                                                    rowSpan={matrix.rooms.length}
                                                                                    title="BREAK"
                                                                                    className={"border-start" + (isLastSlot ? " day-end-border" : "")}
                                                                                    style={{
                                                                                        backgroundColor: '#e9ecef',
                                                                                        cursor: 'default',
                                                                                        padding: '2px 0',
                                                                                        verticalAlign: 'middle'
                                                                                    }}
                                                                                >
                                                                                    <div style={{ fontSize: '12px', color: '#6c757d', fontWeight: 'bold', lineHeight: '1.2', letterSpacing: '2px' }}>
                                                                                        {'BREAK'.split('').map((char, i) => <div key={i}>{char}</div>)}
                                                                                    </div>
                                                                                </td>
                                                                            );
                                                                        }
                                                                        return null;
                                                                    }

                                                                    const key = `${day.id}_${slot.id}`;
                                                                    const entries = data.slots.get(key) || [];
                                                                    const isOccupied = entries.length > 0;

                                                                    let title = 'Free';
                                                                    if (isOccupied) {
                                                                        title = entries.map(e => `${e.subject_name || e.subject_code} (${e.subject_code}) - ${e.program_name || ''} ${e.section_name || ''}`.trim()).join('\n');
                                                                    }

                                                                    return (
                                                                        <td
                                                                            key={key}
                                                                            title={title}
                                                                            className={(isOccupied ? 'border-start' : 'border-start') + (isLastSlot ? " day-end-border" : "")}
                                                                            style={{
                                                                                backgroundColor: isOccupied ? 'rgba(220, 53, 69, 0.2)' : 'transparent',
                                                                                cursor: 'help',
                                                                                padding: '2px'
                                                                            }}
                                                                        >
                                                                            {isOccupied ? (
                                                                                <>
                                                                                    <div className="hide-on-print" style={{ width: '10px', height: '10px', backgroundColor: '#dc3545', margin: 'auto', borderRadius: '2px' }}></div>
                                                                                    <span className="print-text" style={{ fontSize: '8px', color: '#dc3545', fontWeight: 'bold' }}>{[...new Set(entries.map(e => e.subject_code))].join(', ')}</span>
                                                                                </>
                                                                            ) : (
                                                                                <>
                                                                                    <div className="hide-on-print" style={{ width: '4px', height: '4px', backgroundColor: '#6c757d', margin: 'auto', borderRadius: '50%' }}></div>
                                                                                    <span className="print-text" style={{ fontSize: '11px', color: '#0c0e0eff', fontWeight: 'bold' }}>F</span>
                                                                                </>
                                                                            )}
                                                                        </td>
                                                                    );
                                                                })
                                                            ))}
                                                        </tr>
                                                    ))}
                                                </tbody>
                                            </table>
                                        </div>
                                    </div>
                                ))}
                            </div>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default TimetableAnalysis;
