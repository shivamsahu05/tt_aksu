import Swal from 'sweetalert2';
import api from './api';
import { exportToExcel, exportMultiSheetExcel } from './exportToExcel';

export const FLOOR_OPTIONS = [
    { value: 'Ground Floor', short: 'GF', label: 'GF - Ground Floor' },
    { value: 'First Floor', short: 'FF', label: 'FF - First Floor' },
    { value: 'Second Floor', short: 'SF', label: 'SF - Second Floor' },
    { value: 'Third Floor', short: 'TF', label: 'TF - Third Floor' },
    { value: 'Fourth Floor', short: '4F', label: '4F - Fourth Floor' },
    { value: 'Fifth Floor', short: '5F', label: '5F - Fifth Floor' },
    { value: 'Sixth Floor', short: '6F', label: '6F - Sixth Floor' },
    { value: 'Basement', short: 'BF', label: 'BF - Basement' },
];

export const FLOOR_FILTER_OPTIONS = [
    { value: 'A', label: 'GF - Ground Floor (A)' },
    { value: 'B', label: 'FF - First Floor (B)' },
    { value: 'C', label: 'SF - Second Floor (C)' },
    { value: 'D', label: 'TF - Third Floor (D)' },
    { value: 'E_PLUS', label: '4F+ - Fourth Floor & Above' },
    { value: 'OTHER', label: 'BF / Other (Basement / Fld)' },
];

export const formatFloorShort = (floorValue) => {
    const clean = String(floorValue || '').trim();
    if (!clean) return '';
    const lower = clean.toLowerCase();
    const found = FLOOR_OPTIONS.find(
        (opt) =>
            opt.value.toLowerCase() === lower ||
            opt.short.toLowerCase() === lower ||
            opt.label.toLowerCase() === lower
    );
    if (found) return found.short;
    if (/ground/.test(lower)) return 'GF';
    if (/first|1st/.test(lower)) return 'FF';
    if (/second|2nd/.test(lower)) return 'SF';
    if (/third|3rd/.test(lower)) return 'TF';
    if (/fourth|4th/.test(lower)) return '4F';
    if (/fifth|5th/.test(lower)) return '5F';
    if (/sixth|6th/.test(lower)) return '6F';
    if (/basement|lgf/.test(lower)) return 'BF';
    return clean;
};

const escapeHtml = (str) =>
    String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');

const FLOOR_RANK_ORDER = { A: 1, B: 2, C: 3, D: 4, E: 5, F: 6, G: 7, H: 8, I: 9, J: 10, K: 11, L: 12 };

const getRoomFloorRank = (roomNo) => {
    const clean = String(roomNo || '').trim().toUpperCase();
    if (!clean) return 99;
    const ch = clean[0];
    if (FLOOR_RANK_ORDER[ch]) return FLOOR_RANK_ORDER[ch];
    if (/^\d/.test(clean)) return 20;
    return 50;
};

/**
 * Sorts rooms cleanly Block-wise (A Block -> B Block -> ... -> Main Block),
 * then Floor-wise, then natural Room Number order (A1, A2, ..., A10).
 */
const sortRoomsBlockWise = (rows) => {
    return [...rows].sort((a, b) => {
        const blockA = String(a.building || 'Main Block').trim();
        const blockB = String(b.building || 'Main Block').trim();
        const blockCmp = blockA.localeCompare(blockB, undefined, { numeric: true, sensitivity: 'base' });
        if (blockCmp !== 0) return blockCmp;

        const floorDiff = getRoomFloorRank(a.room_number) - getRoomFloorRank(b.room_number);
        if (floorDiff !== 0) return floorDiff;

        return String(a.room_number || '').localeCompare(String(b.room_number || ''), undefined, {
            numeric: true,
            sensitivity: 'base',
        });
    });
};

const formatRoomExportRow = (r) => {
    const roomIsLab = Number(r.is_lab) === 1 || r.is_lab === true || r.room_type === 'lab';
    const roomIsOffice = Number(r.is_office) === 1 || r.is_office === true || r.room_type === 'office';
    const typeLabel = roomIsLab && roomIsOffice
        ? 'Office + Laboratory'
        : (roomIsLab ? 'Laboratory' : (roomIsOffice ? 'Office' : 'Classroom'));

    return {
        room_number: r.room_number || '',
        building: r.building || 'Main Block',
        floor: r.floor || '',
        capacity: Number(r.capacity) > 0 ? Number(r.capacity) : '',
        type: typeLabel,
        department_code: r.department_code || 'Shared',
        lab_type: roomIsLab ? (r.lab_type || '') : '',
        department_name: r.department_name || 'Shared / Common',
        smart_room: (Number(r.is_smart_room) === 1 || r.is_smart_room === true) ? 'Yes' : 'No',
        incharges: (r.incharges && r.incharges.length > 0) ? r.incharges.map((i) => i.label).join(', ') : '',
        status: (Number(r.is_active) === 1 || r.is_active === true) ? 'Active' : 'Inactive',
    };
};

const ROOM_EXPORT_COLUMNS = [
    { header: 'Sr', key: (_, idx) => idx + 1, align: 'center', type: 'number' },
    { header: 'Room Number', key: 'room_number' },
    { header: 'Building', key: 'building' },
    { header: 'Floor', key: 'floor' },
    { header: 'Capacity', key: 'capacity', align: 'center', type: 'number' },
    { header: 'Type', key: 'type' },
    { header: 'Department Code', key: 'department_code', align: 'center' },
    { header: 'Lab Type (Optional)', key: 'lab_type' },
    { header: 'Department Name', key: 'department_name' },
    { header: 'Smart Room', key: 'smart_room', align: 'center' },
    { header: 'Lab Incharge / Faculty (Optional)', key: 'incharges' },
    { header: 'Status', key: 'status', align: 'center' },
];

/**
 * Opens an interactive modal for exporting Rooms & Labs block-wise
 * (single block-sorted sheet OR separate Excel tabs per Block) with plain data rows.
 */
export const openRoomsExcelExportModal = async ({
    buildings = [],
    departments = [],
    buildingFilter = '',
    deptFilter = '',
    floorFilter = '',
    typeFilter = '',
    statusFilter = '',
    searchTerm = '',
    isDeptAdmin = false,
}) => {
    const deptOptionsHtml = isDeptAdmin
        ? [
              `<option value="" ${deptFilter === '' ? 'selected' : ''}>My Dept Rooms</option>`,
              `<option value="all_accessible" ${deptFilter === 'all_accessible' ? 'selected' : ''}>My Dept + Shared</option>`,
              `<option value="shared" ${deptFilter === 'shared' ? 'selected' : ''}>Shared Only</option>`,
          ].join('')
        : [
              `<option value="" ${deptFilter === '' ? 'selected' : ''}>All Departments</option>`,
              `<option value="shared" ${deptFilter === 'shared' ? 'selected' : ''}>Shared / General Only</option>`,
              ...departments.map((d) => {
                  const sel = String(d.id) === String(deptFilter) ? 'selected' : '';
                  return `<option value="${escapeHtml(d.id)}" ${sel}>${escapeHtml(d.short_code ? `${d.short_code} - ${d.name}` : d.name)}</option>`;
              }),
          ].join('');

    const html = `
        <div class="text-start" style="font-size:13px;">
            <div class="row g-2 mb-2">
                <div class="col-6">
                    <label class="form-label fw-semibold mb-1">Building / Block Scope</label>
                    <select id="swal-room-building" class="form-select form-select-sm">
                        <option value="" ${!buildingFilter ? 'selected' : ''}>All Blocks (Complete)</option>
                        ${buildings.map((b) => `<option value="${escapeHtml(b.name)}" ${b.name === buildingFilter ? 'selected' : ''}>${escapeHtml(b.name)}</option>`).join('')}
                    </select>
                </div>
                <div class="col-6">
                    <label class="form-label fw-semibold mb-1">Floor</label>
                    <select id="swal-room-floor" class="form-select form-select-sm">
                        <option value="" ${!floorFilter ? 'selected' : ''}>All Floors</option>
                        <option value="A" ${floorFilter === 'A' ? 'selected' : ''}>Ground Floor (A)</option>
                        <option value="B" ${floorFilter === 'B' ? 'selected' : ''}>First Floor (B)</option>
                        <option value="C" ${floorFilter === 'C' ? 'selected' : ''}>Second Floor (C)</option>
                        <option value="D" ${floorFilter === 'D' ? 'selected' : ''}>Third Floor (D)</option>
                        <option value="E_PLUS" ${floorFilter === 'E_PLUS' ? 'selected' : ''}>Fourth Floor &amp; Above (E+, 6)</option>
                        <option value="OTHER" ${floorFilter === 'OTHER' ? 'selected' : ''}>Other</option>
                    </select>
                </div>
            </div>
            <div class="mb-2">
                <label class="form-label fw-semibold mb-1">Department Scope</label>
                <select id="swal-room-dept" class="form-select form-select-sm">
                    ${deptOptionsHtml}
                </select>
            </div>
            <div class="row g-2 mb-2">
                <div class="col-6">
                    <label class="form-label fw-semibold mb-1">Room Type</label>
                    <select id="swal-room-type" class="form-select form-select-sm">
                        <option value="" ${!typeFilter ? 'selected' : ''}>All Types</option>
                        <option value="theory" ${typeFilter === 'theory' ? 'selected' : ''}>Classroom</option>
                        <option value="lab" ${typeFilter === 'lab' ? 'selected' : ''}>Laboratory</option>
                        <option value="office" ${typeFilter === 'office' ? 'selected' : ''}>Office Only</option>
                        <option value="office_lab" ${typeFilter === 'office_lab' ? 'selected' : ''}>Office + Laboratory</option>
                    </select>
                </div>
                <div class="col-6">
                    <label class="form-label fw-semibold mb-1">Status</label>
                    <select id="swal-room-status" class="form-select form-select-sm">
                        <option value="" ${!statusFilter ? 'selected' : ''}>All Status</option>
                        <option value="active" ${statusFilter === 'active' ? 'selected' : ''}>Active Only</option>
                        <option value="inactive" ${statusFilter === 'inactive' ? 'selected' : ''}>Inactive Only</option>
                    </select>
                </div>
            </div>
            <div class="mb-2">
                <label class="form-label fw-semibold mb-1">Block-Wise Sheet Format</label>
                <select id="swal-room-layout" class="form-select form-select-sm">
                    <option value="single_sorted" selected>Single Sheet &mdash; Block-Wise Sorted (A Block &rarr; B Block &rarr; ...)</option>
                    <option value="per_block_sheets">Separate Sheet / Tab per Block (One Tab per Building)</option>
                </select>
            </div>
            <div class="form-check mt-2">
                <input class="form-check-input" type="checkbox" id="swal-room-search" ${searchTerm ? 'checked' : ''} ${!searchTerm ? 'disabled' : ''}>
                <label class="form-check-label small text-muted" for="swal-room-search">
                    ${searchTerm ? `Apply current search filter ("${escapeHtml(searchTerm)}")` : 'Exports all matching rooms (upload-ready headings)'}
                </label>
            </div>
        </div>
    `;

    const result = await Swal.fire({
        title: 'Export Rooms (Block-Wise)',
        html,
        icon: 'question',
        showCancelButton: true,
        confirmButtonColor: '#198754',
        cancelButtonColor: '#6b7280',
        confirmButtonText: '<i class="bi bi-file-earmark-excel me-1"></i> Download Excel',
        cancelButtonText: 'Cancel',
        width: 540,
        preConfirm: () => ({
            building: document.getElementById('swal-room-building')?.value || '',
            floor: document.getElementById('swal-room-floor')?.value || '',
            department: document.getElementById('swal-room-dept')?.value || '',
            type: document.getElementById('swal-room-type')?.value || '',
            status: document.getElementById('swal-room-status')?.value || '',
            layout: document.getElementById('swal-room-layout')?.value || 'single_sorted',
            useSearch: Boolean(document.getElementById('swal-room-search')?.checked),
        }),
    });

    if (!result.isConfirmed || !result.value) return;

    const opts = result.value;
    const params = new URLSearchParams();
    params.set('page', '1');
    params.set('limit', '5000');
    if (opts.useSearch && searchTerm) params.set('search', searchTerm);
    if (opts.building) params.set('building', opts.building);
    if (opts.floor) params.set('floor', opts.floor);
    if (opts.department) params.set('department', opts.department);
    if (opts.type) params.set('type', opts.type);
    if (opts.status) params.set('status', opts.status);

    Swal.fire({
        title: 'Preparing Rooms Excel...',
        text: 'Sorting rooms block-wise...',
        allowOutsideClick: false,
        didOpen: () => Swal.showLoading(),
    });

    try {
        const res = await api.get(`/rooms?${params.toString()}`);
        Swal.close();

        const allRooms = res.data?.data || [];
        if (allRooms.length === 0) {
            Swal.fire('No Rooms Found', 'No rooms match the selected block/filter criteria.', 'info');
            return;
        }

        const sortedRooms = sortRoomsBlockWise(allRooms).map(formatRoomExportRow);

        const blockLabel = opts.building ? opts.building.replace(/\s+/g, '_') : 'All_Blocks';
        const deptObj = departments.find((d) => String(d.id) === String(opts.department));
        const deptLabel = deptObj
            ? (deptObj.short_code || deptObj.name).replace(/\s+/g, '_')
            : (opts.department ? opts.department : 'All_Depts');
        const filename = `Rooms_${blockLabel}_${deptLabel}`;

        if (opts.layout === 'per_block_sheets' && !opts.building) {
            const groupedByBlock = new Map();
            sortedRooms.forEach((row) => {
                const blockName = row.building || 'Main Block';
                if (!groupedByBlock.has(blockName)) groupedByBlock.set(blockName, []);
                groupedByBlock.get(blockName).push(row);
            });

            const sheets = Array.from(groupedByBlock.entries()).map(([blockName, rows]) => ({
                sheetName: blockName,
                columns: ROOM_EXPORT_COLUMNS,
                data: rows,
            }));

            await exportMultiSheetExcel({
                filename,
                sheets,
                excludeTitleAndNotes: true,
                plainBody: true,
            });
            return;
        }

        await exportToExcel({
            filename,
            sheetName: opts.building || 'Rooms_Block_Wise',
            columns: ROOM_EXPORT_COLUMNS,
            data: sortedRooms,
            excludeTitleAndNotes: true,
            plainBody: true,
            skipPreview: true,
        });
    } catch (err) {
        Swal.close();
        console.error('Rooms Excel export failed:', err);
        Swal.fire('Export Error', 'Failed to export rooms to Excel.', 'error');
    }
};
