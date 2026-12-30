import Swal from 'sweetalert2';
import api from './api';
import { exportToExcel } from './exportToExcel';

const TYPE_SORT_ORDER = { theory: 0, both: 1, lab: 2 };

const PLACEHOLDER_SHORT_CODES = new Set(['ENGAGE', 'LIB', 'REM', 'REMEDIAL', 'SL']);
const PLACEHOLDER_NAMES = new Set(['engage class', 'engage', 'library period', 'library', 'remedial class', 'remedial', 'self learning']);

/**
 * Excludes system slot-placeholder entries (Engage, Library, Remedial, Self Learning)
 * that exist only for timetable slot filling rather than curriculum subjects.
 */
const isSlotPlaceholderSubject = (row) => {
    const shortCode = String(row?.short_code || '').trim().toUpperCase();
    const fullName = String(row?.full_name || row?.subject_name || '').trim().toLowerCase();
    return PLACEHOLDER_SHORT_CODES.has(shortCode) || PLACEHOLDER_NAMES.has(fullName);
};

const escapeHtml = (str) =>
    String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');

const parseSemFromFilter = (classFilter, sessionFilter, sessions, getSemesterTypeForSession) => {
    let defaultProgram = '';
    let defaultSemesterMode = 'all';

    if (classFilter) {
        try {
            const parsed = JSON.parse(classFilter);
            if (parsed.program_name) defaultProgram = parsed.program_name;
            if (parsed.semester) defaultSemesterMode = `sem:${parsed.semester}`;
        } catch {
            // ignore invalid JSON filter
        }
    } else if (sessionFilter && sessionFilter !== 'all') {
        const selectedSession = sessions.find((s) => String(s.id) === String(sessionFilter));
        if (selectedSession && typeof getSemesterTypeForSession === 'function') {
            const semType = getSemesterTypeForSession(selectedSession);
            if (semType === 'odd' || semType === 'even') defaultSemesterMode = semType;
        }
    }
    return { defaultProgram, defaultSemesterMode };
};

const getSemesterSortValue = (sem) => {
    const n = Number(sem);
    return Number.isFinite(n) && n > 0 ? n : 999;
};

/**
 * Sorts subjects cleanly by Department -> (Course & Year/Semester) -> Core before Elective -> Name -> Type.
 */
const sortSubjectsForExport = (rows, sortMode = 'course_first') => {
    return [...rows].sort((a, b) => {
        const deptA = (a.department_code || a.department_name || '').toLowerCase();
        const deptB = (b.department_code || b.department_name || '').toLowerCase();
        if (deptA !== deptB) return deptA.localeCompare(deptB);

        const progA = (a.program_name || '').toLowerCase();
        const progB = (b.program_name || '').toLowerCase();
        const semA = getSemesterSortValue(a.semester);
        const semB = getSemesterSortValue(b.semester);

        if (sortMode === 'semester_first') {
            if (semA !== semB) return semA - semB;
            if (progA !== progB) return progA.localeCompare(progB);
        } else {
            if (progA !== progB) return progA.localeCompare(progB);
            if (semA !== semB) return semA - semB;
        }

        const elecA = Number(a.is_elective) === 1 ? 1 : 0;
        const elecB = Number(b.is_elective) === 1 ? 1 : 0;
        if (elecA !== elecB) return elecA - elecB;

        const nameA = (a.full_name || a.subject_name || '').toLowerCase();
        const nameB = (b.full_name || b.subject_name || '').toLowerCase();
        if (nameA !== nameB) return nameA.localeCompare(nameB);

        const tA = TYPE_SORT_ORDER[String(a.subject_type || '').toLowerCase()] ?? 9;
        const tB = TYPE_SORT_ORDER[String(b.subject_type || '').toLowerCase()] ?? 9;
        return tA - tB;
    });
};

/**
 * Opens an interactive filter modal and exports ALL matching subjects (not just the current 10-row page)
 * with colored headings and clean plain data cells matching the Subjects import/curriculum format.
 */
export const openSubjectsExcelExportModal = async ({
    departments = [],
    classes = [],
    sessions = [],
    deptFilter = '',
    classFilter = '',
    sessionFilter = '',
    typeFilter = '',
    searchTerm = '',
    isDeptLocked = false,
    lockedDeptId = '',
    getSemesterTypeForSession,
}) => {
    const fallbackLockedId = departments.length === 1 ? String(departments[0].id) : '';
    const effectiveDefaultDept = isDeptLocked
        ? String(lockedDeptId || fallbackLockedId || deptFilter || '')
        : String(deptFilter || '');

    const { defaultProgram, defaultSemesterMode } = parseSemFromFilter(
        classFilter,
        sessionFilter,
        sessions,
        getSemesterTypeForSession
    );

    const uniquePrograms = Array.from(
        new Map(
            classes
                .filter((c) => c.program_name)
                .map((c) => [`${c.department_id}::${c.program_name}`, { department_id: String(c.department_id), program_name: c.program_name }])
        ).values()
    ).sort((a, b) => a.program_name.localeCompare(b.program_name));

    const maxSemester = Math.max(
        8,
        ...classes.map((c) => Number(c.semester) || 0).filter((n) => n > 0 && n <= 12)
    );
    const semOptions = [];
    for (let s = 1; s <= maxSemester; s += 1) {
        const yearNum = Math.ceil(s / 2);
        semOptions.push({ value: `sem:${s}`, label: `Semester ${s} (Year ${yearNum})` });
    }

    const deptOptionsHtml = isDeptLocked
        ? departments
              .filter((d) => String(d.id) === String(effectiveDefaultDept))
              .map((d) => `<option value="${escapeHtml(d.id)}" selected>${escapeHtml(d.short_code ? `${d.short_code} - ${d.name}` : d.name)}</option>`)
              .join('') || `<option value="${escapeHtml(effectiveDefaultDept)}" selected>Current Department</option>`
        : [
              `<option value="" ${effectiveDefaultDept === '' ? 'selected' : ''}>All Departments (Complete)</option>`,
              ...departments.map((d) => {
                  const sel = String(d.id) === effectiveDefaultDept ? 'selected' : '';
                  const label = d.short_code ? `${d.short_code} - ${d.name}` : d.name;
                  return `<option value="${escapeHtml(d.id)}" ${sel}>${escapeHtml(label)}</option>`;
              }),
          ].join('');

    const html = `
        <div class="text-start" style="font-size:13px;">
            <div class="mb-2">
                <label class="form-label fw-semibold mb-1">Department Scope</label>
                <select id="swal-exp-dept" class="form-select form-select-sm" ${isDeptLocked ? 'disabled' : ''}>
                    ${deptOptionsHtml}
                </select>
            </div>
            <div class="row g-2 mb-2">
                <div class="col-6">
                    <label class="form-label fw-semibold mb-1">Semester / Year</label>
                    <select id="swal-exp-sem" class="form-select form-select-sm">
                        <option value="all" ${defaultSemesterMode === 'all' ? 'selected' : ''}>All Semesters (1 to ${maxSemester})</option>
                        <option value="odd" ${defaultSemesterMode === 'odd' ? 'selected' : ''}>Odd Semesters (1, 3, 5, 7)</option>
                        <option value="even" ${defaultSemesterMode === 'even' ? 'selected' : ''}>Even Semesters (2, 4, 6, 8)</option>
                        ${semOptions.map((opt) => `<option value="${opt.value}" ${defaultSemesterMode === opt.value ? 'selected' : ''}>${escapeHtml(opt.label)}</option>`).join('')}
                    </select>
                </div>
                <div class="col-6">
                    <label class="form-label fw-semibold mb-1">Course (Program)</label>
                    <select id="swal-exp-course" class="form-select form-select-sm">
                        <option value="">All Courses</option>
                    </select>
                </div>
            </div>
            <div class="row g-2 mb-2">
                <div class="col-6">
                    <label class="form-label fw-semibold mb-1">Subject Type</label>
                    <select id="swal-exp-type" class="form-select form-select-sm">
                        <option value="" ${!typeFilter ? 'selected' : ''}>All Types</option>
                        <option value="theory" ${typeFilter === 'theory' ? 'selected' : ''}>Theory Only</option>
                        <option value="lab" ${typeFilter === 'lab' ? 'selected' : ''}>Lab Only</option>
                        <option value="both" ${typeFilter === 'both' ? 'selected' : ''}>Theory + Lab (Both)</option>
                    </select>
                </div>
                <div class="col-6">
                    <label class="form-label fw-semibold mb-1">Status</label>
                    <select id="swal-exp-status" class="form-select form-select-sm">
                        <option value="all" selected>All (Active &amp; Inactive)</option>
                        <option value="1">Active Only</option>
                        <option value="0">Inactive Only</option>
                    </select>
                </div>
            </div>
            <div class="mb-2">
                <label class="form-label fw-semibold mb-1">Arrange / Sort Order</label>
                <select id="swal-exp-sort" class="form-select form-select-sm">
                    <option value="course_first" selected>Dept &rarr; Course &rarr; Year / Semester (1st to Final) &rarr; Subject</option>
                    <option value="semester_first">Dept &rarr; Year / Semester (1st to Final) &rarr; Course &rarr; Subject</option>
                </select>
            </div>
            <div class="form-check mt-2">
                <input class="form-check-input" type="checkbox" id="swal-exp-search" ${searchTerm ? 'checked' : ''} ${!searchTerm ? 'disabled' : ''}>
                <label class="form-check-label small text-muted" for="swal-exp-search">
                    ${searchTerm ? `Apply current search filter ("${escapeHtml(searchTerm)}")` : 'Exports full matching list (not limited to 10 rows)'}
                </label>
            </div>
        </div>
    `;

    const result = await Swal.fire({
        title: 'Export Subjects Excel',
        html,
        icon: 'question',
        showCancelButton: true,
        confirmButtonColor: '#198754',
        cancelButtonColor: '#6b7280',
        confirmButtonText: '<i class="bi bi-file-earmark-excel me-1"></i> Download Excel',
        cancelButtonText: 'Cancel',
        width: 540,
        didOpen: () => {
            const deptSel = document.getElementById('swal-exp-dept');
            const courseSel = document.getElementById('swal-exp-course');
            const populateCourses = (keepProgram) => {
                const selectedDept = deptSel?.value || '';
                const filtered = uniquePrograms.filter((p) => !selectedDept || p.department_id === selectedDept);
                const distinctNames = Array.from(new Set(filtered.map((p) => p.program_name)));
                courseSel.innerHTML = `<option value="">All Courses</option>` +
                    distinctNames.map((name) => `<option value="${escapeHtml(name)}" ${name === keepProgram ? 'selected' : ''}>${escapeHtml(name)}</option>`).join('');
            };
            populateCourses(defaultProgram);
            deptSel?.addEventListener('change', () => populateCourses(''));
        },
        preConfirm: () => ({
            departmentId: document.getElementById('swal-exp-dept')?.value || '',
            semesterMode: document.getElementById('swal-exp-sem')?.value || 'all',
            programName: document.getElementById('swal-exp-course')?.value || '',
            subjectType: document.getElementById('swal-exp-type')?.value || '',
            status: document.getElementById('swal-exp-status')?.value || 'all',
            sortMode: document.getElementById('swal-exp-sort')?.value || 'course_first',
            useSearch: Boolean(document.getElementById('swal-exp-search')?.checked),
        }),
    });

    if (!result.isConfirmed || !result.value) return;

    const opts = result.value;
    const queryParams = new URLSearchParams();
    queryParams.set('page', '1');
    queryParams.set('limit', '10000');

    if (opts.useSearch && searchTerm) queryParams.set('search', searchTerm);
    if (opts.departmentId) queryParams.set('department_id', opts.departmentId);
    if (opts.programName) queryParams.set('program_name', opts.programName);
    if (opts.subjectType) queryParams.set('subject_type', opts.subjectType);
    if (opts.status === '1' || opts.status === '0') queryParams.set('is_active', opts.status);

    if (opts.semesterMode === 'odd' || opts.semesterMode === 'even') {
        queryParams.set('semester_type', opts.semesterMode);
        if (sessionFilter && sessionFilter !== 'all') queryParams.set('session_id', String(sessionFilter));
    } else if (opts.semesterMode.startsWith('sem:')) {
        queryParams.set('semester', opts.semesterMode.replace('sem:', ''));
    }

    Swal.fire({
        title: 'Preparing Excel...',
        text: 'Fetching all matching subjects...',
        allowOutsideClick: false,
        didOpen: () => Swal.showLoading(),
    });

    try {
        const res = await api.get(`/subjects?${queryParams.toString()}`);
        Swal.close();
        if (!res.data?.success) {
            Swal.fire('Export Failed', 'Could not fetch subjects for export.', 'error');
            return;
        }

        const rawRows = (res.data.data || []).filter((row) => !isSlotPlaceholderSubject(row));
        if (rawRows.length === 0) {
            Swal.fire('No Subjects Found', 'No subjects match the selected export filters.', 'info');
            return;
        }

        const sortedRows = sortSubjectsForExport(rawRows, opts.sortMode);

        const deptObj = departments.find((d) => String(d.id) === String(opts.departmentId));
        const deptTag = deptObj ? (deptObj.short_code || deptObj.name).replace(/\s+/g, '_') : 'All_Departments';
        const semTag = opts.semesterMode === 'all' ? 'All_Sem' : opts.semesterMode.replace('sem:', 'Sem_');
        const filename = `Subjects_${deptTag}_${semTag}`;

        await exportToExcel({
            filename,
            sheetName: 'Subjects',
            excludeTitleAndNotes: true,
            plainBody: true,
            skipPreview: true,
            columns: [
                { header: 'Sr', key: (_, idx) => idx + 1, align: 'center', type: 'number' },
                { header: 'Subject Name', key: (row) => row.full_name || row.subject_name || '' },
                { header: 'Short Name', key: (row) => row.short_code || '', align: 'center' },
                { header: 'Subject Code', key: (row) => row.subject_code || '', align: 'center' },
                { header: 'Department Code', key: (row) => row.department_code || row.department_name || '', align: 'center' },
                { header: 'Course', key: (row) => row.program_name || '' },
                { header: 'Type (theory/lab/both)', key: (row) => row.subject_type || '', align: 'center' },
                {
                    header: 'Total Credits',
                    key: (row) => Number(row.total_credits ?? (Number(row.l_credit || 0) + Number(row.t_credit || 0) + Number(row.p_credit || 0))),
                    align: 'center',
                    type: 'number',
                },
                { header: 'L', key: (row) => Number(row.l_credit ?? 0), align: 'center', type: 'number' },
                { header: 'T', key: (row) => Number(row.t_credit ?? 0), align: 'center', type: 'number' },
                { header: 'P', key: (row) => Number(row.p_credit ?? 0), align: 'center', type: 'number' },
                {
                    header: 'Semester',
                    key: (row) => (row.semester !== null && row.semester !== undefined && row.semester !== '' ? Number(row.semester) : ''),
                    align: 'center',
                    type: 'number',
                },
                { header: 'Is Elective', key: (row) => (Number(row.is_elective) === 1 ? 'Yes' : 'No'), align: 'center' },
                { header: 'Active/Inactive', key: (row) => (Number(row.is_active) === 1 ? 'Active' : 'Inactive'), align: 'center' },
            ],
            data: sortedRows,
        });
    } catch (err) {
        Swal.close();
        console.error('Subject Excel export failed:', err);
        Swal.fire('Export Error', 'Failed to export subjects to Excel.', 'error');
    }
};
