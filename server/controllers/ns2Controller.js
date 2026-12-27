import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import db from '../config/db.js';
import { resolveTeacherIdForUser } from '../middlewares/authMiddleware.js';
import { parseSectionConfigs, resolveElectiveForSection } from '../utils/electiveHelper.js';

const safeEqualStr = (a, b) => {
    const bufA = Buffer.from(String(a || ''), 'utf8');
    const bufB = Buffer.from(String(b || ''), 'utf8');
    if (bufA.length === 0 || bufA.length !== bufB.length) return false;
    return crypto.timingSafeEqual(bufA, bufB);
};

// Middleware: Authenticate external NS2 portal via x-api-key / ?api_key= OR Admin JWT
export const authenticateNs2 = async (req, res, next) => {
    try {
        const providedKey = req.headers['x-api-key'] || req.query.api_key;
        if (providedKey) {
            const validKeys = [];
            if (process.env.NS2_API_KEY) {
                validKeys.push(String(process.env.NS2_API_KEY).trim());
            }
            const [rows] = await db.query(
                "SELECT setting_value FROM settings WHERE setting_key = 'ns2_api_key' LIMIT 1"
            );
            if (rows.length > 0 && rows[0].setting_value) {
                validKeys.push(String(rows[0].setting_value).trim());
            }
            if (validKeys.some(k => safeEqualStr(String(providedKey).trim(), k))) {
                req.ns2Auth = { type: 'api_key' };
                return next();
            }
            return res.status(401).json({
                success: false,
                message: 'Invalid NS2 API key.'
            });
        }

        // Fallback: allow logged-in SUPER_ADMIN or DEPARTMENT_ADMIN via cookie or Bearer JWT
        let token = null;
        if (req.cookies && req.cookies.token) token = req.cookies.token;
        else if (req.headers.authorization && req.headers.authorization.startsWith('Bearer ')) {
            token = req.headers.authorization.split(' ')[1];
        }

        if (!token) {
            return res.status(401).json({
                success: false,
                message: 'Unauthorized. Provide x-api-key header, api_key query parameter, or Admin Bearer token.'
            });
        }

        const decoded = jwt.verify(token, process.env.JWT_SECRET);
        const [users] = await db.execute(
            'SELECT id, username, mobile, role, department_id, teacher_id, accessible_departments, is_active FROM users WHERE id = ? LIMIT 1',
            [decoded.id]
        );
        if (users.length === 0 || users[0].is_active === 0) {
            return res.status(401).json({ success: false, message: 'Unauthorized user.' });
        }
        const liveUser = users[0];
        if (!['SUPER_ADMIN', 'DEPARTMENT_ADMIN'].includes(liveUser.role)) {
            return res.status(403).json({ success: false, message: 'Forbidden for this role.' });
        }
        await resolveTeacherIdForUser(liveUser);
        req.user = liveUser;
        if (liveUser.role === 'DEPARTMENT_ADMIN') {
            req.departmentId = liveUser.department_id;
        }
        req.ns2Auth = { type: 'jwt', role: liveUser.role };
        next();
    } catch {
        return res.status(401).json({ success: false, message: 'Unauthorized.' });
    }
};

const fmtDateDDMMYYYY = (d) => {
    if (!d) return '';
    if (typeof d === 'string' && /^\d{4}-\d{2}-\d{2}/.test(d)) {
        const [yyyy, mm, dd] = d.slice(0, 10).split('-');
        return `${dd}-${mm}-${yyyy}`;
    }
    const dt = new Date(d);
    if (Number.isNaN(dt.getTime())) return '';
    const dd = String(dt.getDate()).padStart(2, '0');
    const mm = String(dt.getMonth() + 1).padStart(2, '0');
    const yyyy = dt.getFullYear();
    return `${dd}-${mm}-${yyyy}`;
};

const fmtTime12 = (timeStr) => {
    if (!timeStr) return '';
    const [hRaw, mRaw] = String(timeStr).split(':');
    let h = parseInt(hRaw, 10);
    if (Number.isNaN(h)) return String(timeStr).trim();
    const m = String(mRaw || '00').padStart(2, '0');
    const ampm = h >= 12 ? 'PM' : 'AM';
    if (h === 0) h = 12;
    else if (h > 12) h -= 12;
    return `${String(h).padStart(2, '0')}:${m} ${ampm}`;
};

const toTitleStyleRow = (item) => ({
    'Batch Code': item.batch_code,
    'Department': item.department,
    'Department Shortname': item.department_short_name,
    'Course': item.course,
    'Branch': item.branch,
    'Duration': item.duration,
    'Batch': item.batch,
    'Batch Student': item.batch_student,
    'Subject Code': item.subject_code,
    'Subject Name': item.subject_name,
    'LTP Type': item.ltp_type,
    'L-T-P': item.ltp,
    'Employee Code': item.employee_code,
    'Employee Name': item.employee_name,
    'Adjusted Teacher': item.adjusted_teacher,
    'Class Type': item.class_type,
    'Duration From': item.duration_from,
    'Duration To': item.duration_to,
    'Day': item.day,
    'Time': item.time,
    'ClassRoom': item.classroom,
    'Class Status': item.class_status,
    'Class Mode': item.class_mode,
});

// @route   GET /api/ns2/batches
// Returns registered batches (including batch_code metadata) across active/selected session & departments
export const getNs2Batches = async (req, res, next) => {
    try {
        let { session_id, department_id, department_code, batch_code, include_inactive = '1' } = req.query;
        if (req.departmentId) department_id = req.departmentId;

        const params = [];
        let query = `
            SELECT sec.id as section_id, sec.section_name, sec.student_strength, sec.mode,
                   sec.batch_code, sec.batch_name, sec.batch_session,
                   DATE_FORMAT(sec.batch_start_date, '%Y-%m-%d') as batch_start_date,
                   DATE_FORMAT(sec.batch_end_date, '%Y-%m-%d') as batch_end_date,
                   sec.batch_capacity, sec.group_code,
                   DATE_FORMAT(sec.add_date, '%Y-%m-%d') as add_date,
                   sec.course_name, sec.branch_name,
                   c.id as class_id, c.program_name, c.semester, c.term_type, c.is_active as class_is_active,
                   d.id as department_id, d.short_code as department_short_name, d.name as department_name,
                   s.id as session_id, s.name as academic_session,
                   DATE_FORMAT(s.start_date, '%Y-%m-%d') as session_start_date,
                   DATE_FORMAT(s.end_date, '%Y-%m-%d') as session_end_date
            FROM sections sec
            JOIN classes c ON sec.class_id = c.id
            JOIN departments d ON c.department_id = d.id
            JOIN academic_sessions s ON c.session_id = s.id
            WHERE 1=1
        `;

        if (include_inactive !== '1' && include_inactive !== 'true') {
            query += ' AND c.is_active = 1';
        }
        if (session_id) {
            query += ' AND c.session_id = ?';
            params.push(session_id);
        } else if (!batch_code) {
            query += ' AND s.is_active = 1';
        }
        if (department_id) {
            query += ' AND c.department_id = ?';
            params.push(department_id);
        } else if (department_code) {
            query += ' AND LOWER(TRIM(d.short_code)) = LOWER(TRIM(?))';
            params.push(department_code);
        }
        if (batch_code) {
            const codes = String(batch_code).split(',').map(c => c.trim()).filter(Boolean);
            if (codes.length > 0) {
                query += ` AND LOWER(TRIM(sec.batch_code)) IN (${codes.map(() => 'LOWER(?)').join(',')})`;
                params.push(...codes);
            }
        }

        query += ' ORDER BY d.short_code ASC, c.semester ASC, c.program_name ASC, sec.id ASC';

        const [rows] = await db.query(query, params);
        const formatted = rows.map(r => {
            const termLabel = r.term_type === 'yearly' ? 'Year' : 'Semester';
            const duration = r.semester ? `${r.semester}-${termLabel}` : termLabel;
            return {
                batch_code: r.batch_code || '',
                batch_name: r.batch_name || '',
                erp_session: r.batch_session || '',
                academic_session: r.academic_session || '',
                department: r.department_name || '',
                department_short_name: r.department_short_name || '',
                course: (r.course_name && r.course_name.trim()) ? r.course_name.trim() : (r.program_name || ''),
                branch: (r.branch_name && r.branch_name.trim()) ? r.branch_name.trim() : '',
                class_name: r.program_name || '',
                duration,
                semester: r.semester,
                section_name: r.section_name || 'A',
                batch_student: Number(r.student_strength || 0) > 0 ? Number(r.student_strength) : Number(r.batch_capacity || 0),
                batch_capacity: r.batch_capacity,
                group_code: r.group_code || '',
                duration_from: fmtDateDDMMYYYY(r.batch_start_date || r.session_start_date),
                duration_to: fmtDateDDMMYYYY(r.batch_end_date || r.session_end_date),
                add_date: fmtDateDDMMYYYY(r.add_date),
                class_status: Number(r.class_is_active) === 1 ? 'Active' : 'Deactive',
                class_mode: r.mode || 'Offline'
            };
        });

        res.json({
            success: true,
            count: formatted.length,
            data: formatted
        });
    } catch (error) {
        next(error);
    }
};

// @route   GET /api/ns2/timetable
// @route   GET /api/ns2/timetable/:batchCode
// Returns formatted timetable data compatible with NS2 Portal (filterable by batch_code, department, or session)
export const getNs2Timetable = async (req, res, next) => {
    try {
        const paramBatchCode = req.params.batchCode ? String(req.params.batchCode).trim() : '';
        let { session_id, department_id, department_code, batch_code, day, key_style } = req.query;
        if (req.departmentId) department_id = req.departmentId;

        const effectiveBatchCodeRaw = paramBatchCode || (batch_code ? String(batch_code).trim() : '');
        const batchCodes = effectiveBatchCodeRaw
            ? effectiveBatchCodeRaw.split(',').map(c => c.trim()).filter(Boolean)
            : [];

        // If queried by Batch Code (e.g. GET /api/ns2/timetable/BB2600556), resolve matching batch records (including elective batch codes!)
        let matchedBatchRecords = [];
        let matchedElectiveSubjectIds = new Set();
        let matchedOnlyViaElective = false;
        if (batchCodes.length > 0) {
            const bParams = [...batchCodes, ...batchCodes];
            let bQuery = `
                SELECT sec.id as section_id, sec.class_id, sec.section_name, sec.student_strength, sec.mode,
                       sec.batch_code, sec.batch_name, sec.batch_session,
                       DATE_FORMAT(sec.batch_start_date, '%Y-%m-%d') as batch_start_date,
                       DATE_FORMAT(sec.batch_end_date, '%Y-%m-%d') as batch_end_date,
                       sec.batch_capacity, sec.group_code,
                       DATE_FORMAT(sec.add_date, '%Y-%m-%d') as add_date,
                       sec.course_name, sec.branch_name, sec.merge_group_id,
                       c.session_id, c.department_id, c.program_name, c.semester, c.term_type, c.is_active as class_is_active,
                       d.short_code as dept_code, d.name as department_name,
                       s.name as session_name, s.is_active as session_is_active,
                       DATE_FORMAT(s.start_date, '%Y-%m-%d') as session_start_date,
                       DATE_FORMAT(s.end_date, '%Y-%m-%d') as session_end_date
                FROM sections sec
                JOIN classes c ON sec.class_id = c.id
                JOIN departments d ON c.department_id = d.id
                JOIN academic_sessions s ON c.session_id = s.id
                WHERE (
                    LOWER(TRIM(sec.batch_code)) IN (${batchCodes.map(() => 'LOWER(?)').join(',')})
                    OR EXISTS (
                        SELECT 1 FROM class_electives ce
                        WHERE ce.class_id = c.id
                          AND LOWER(TRIM(ce.batch_code)) IN (${batchCodes.map(() => 'LOWER(?)').join(',')})
                    )
                )
            `;
            if (session_id) {
                bQuery += ' AND c.session_id = ?';
                bParams.push(session_id);
            }
            if (department_id) {
                bQuery += ' AND c.department_id = ?';
                bParams.push(department_id);
            } else if (department_code) {
                bQuery += ' AND LOWER(TRIM(d.short_code)) = LOWER(TRIM(?))';
                bParams.push(department_code);
            }
            bQuery += ' ORDER BY s.is_active DESC, sec.id ASC';

            const [foundBatches] = await db.query(bQuery, bParams);
            if (foundBatches.length === 0) {
                return res.status(404).json({
                    success: false,
                    message: `No batch found for batch_code '${effectiveBatchCodeRaw}'.`
                });
            }
            matchedBatchRecords = foundBatches;
            // Detect if any batchCode directly matched class_electives.batch_code rather than sec.batch_code
            const lowerWanted = new Set(batchCodes.map(c => c.toLowerCase()));
            const matchedSectionDirectly = foundBatches.some(b => b.batch_code && lowerWanted.has(String(b.batch_code).trim().toLowerCase()));
            if (!matchedSectionDirectly) {
                const classIds = [...new Set(foundBatches.map(b => b.class_id))];
                const [ceMatches] = await db.query(
                    `SELECT subject_id, batch_code, section_configs FROM class_electives WHERE class_id IN (?)`,
                    [classIds]
                );
                ceMatches.forEach((ce) => {
                    if (ce.batch_code && lowerWanted.has(String(ce.batch_code).trim().toLowerCase())) {
                        matchedElectiveSubjectIds.add(ce.subject_id);
                    }
                    const sc = parseSectionConfigs(ce.section_configs);
                    Object.values(sc).forEach((v) => {
                        if (v?.batch_code && lowerWanted.has(String(v.batch_code).trim().toLowerCase())) {
                            matchedElectiveSubjectIds.add(ce.subject_id);
                        }
                    });
                });
                if (matchedElectiveSubjectIds.size > 0) {
                    matchedOnlyViaElective = true;
                }
            }
            if (!session_id) {
                session_id = foundBatches[0].session_id;
            }
        } else if (!session_id) {
            const [activeSess] = await db.query('SELECT id FROM academic_sessions WHERE is_active = 1 LIMIT 1');
            if (activeSess.length > 0) {
                session_id = activeSess[0].id;
            } else {
                const [latestSess] = await db.query('SELECT id FROM academic_sessions ORDER BY start_date DESC LIMIT 1');
                if (latestSess.length > 0) session_id = latestSess[0].id;
                else return res.status(404).json({ success: false, message: 'No academic session found.' });
            }
        }

        const [sessRows] = await db.query(
            "SELECT id, name, DATE_FORMAT(start_date, '%Y-%m-%d') as start_date, DATE_FORMAT(end_date, '%Y-%m-%d') as end_date FROM academic_sessions WHERE id = ?",
            [session_id]
        );
        if (sessRows.length === 0) {
            return res.status(404).json({ success: false, message: 'Session not found.' });
        }
        const session = sessRows[0];

        const params = [session_id];
        let query = `
            SELECT t.id, t.session_id, t.section_id, t.subject_id, t.teacher_id, t.room_id,
                   t.day_id, t.time_slot_id, t.lab_group_id, t.is_online, t.status as entry_status, t.is_hidden,
                   d.id as department_id, d.name as department_name, d.short_code as dept_code,
                   c.id as class_id, c.program_name, c.semester, c.term_type, c.is_active as class_is_active,
                   sec.section_name, sec.student_strength, sec.merge_group_id,
                   sec.batch_code, sec.batch_name, sec.batch_session,
                   DATE_FORMAT(sec.batch_start_date, '%Y-%m-%d') as batch_start_date,
                   DATE_FORMAT(sec.batch_end_date, '%Y-%m-%d') as batch_end_date,
                   sec.batch_capacity, sec.group_code,
                   DATE_FORMAT(sec.add_date, '%Y-%m-%d') as add_date,
                   sec.course_name, sec.branch_name,
                   sub.subject_code as official_subject_code, sub.short_code as subject_short_code, sub.full_name as subject_name,
                   sub.subject_type, sub.l_credit, sub.t_credit, sub.p_credit, sub.is_elective,
                   ce.elective_group, ce.student_percent as elective_student_percent, ce.student_count as elective_student_count, ce.batch_code as elective_batch_code, ce.section_configs as elective_section_configs,
                   teach.employee_code, teach.full_name as teacher_name, teach.short_name as teacher_short_name,
                   day_join.name as day_name, day_join.day_order,
                   ts.start_time, ts.end_time, ts.slot_order,
                   r.room_number, r.room_type, r.lab_type, b.name as room_building_name,
                   (
                       SELECT ss.allocation_type
                       FROM section_subjects ss
                       WHERE ss.section_id = t.section_id
                         AND ss.subject_id = t.subject_id
                         AND ss.teacher_id = t.teacher_id
                       ORDER BY
                           CASE
                               WHEN t.lab_group_id IS NOT NULL AND ss.allocation_type = 'lab' THEN 1
                               WHEN t.lab_group_id IS NULL AND ss.allocation_type = 'theory' THEN 1
                               ELSE 2
                           END
                       LIMIT 1
                   ) as allocation_type
            FROM timetable t
            JOIN sections sec ON t.section_id = sec.id
            JOIN classes c ON sec.class_id = c.id
            JOIN departments d ON c.department_id = d.id
            JOIN subjects sub ON t.subject_id = sub.id
            LEFT JOIN class_electives ce ON ce.class_id = c.id AND ce.subject_id = t.subject_id
            LEFT JOIN teachers teach ON t.teacher_id = teach.id
            JOIN days day_join ON t.day_id = day_join.id
            JOIN time_slots ts ON t.time_slot_id = ts.id
            LEFT JOIN rooms r ON t.room_id = r.id
            LEFT JOIN buildings b ON r.building_id = b.id
            WHERE t.session_id = ? AND t.status = 'active' AND (t.is_hidden IS NULL OR t.is_hidden = 0)
        `;

        if (department_id) {
            query += ' AND c.department_id = ?';
            params.push(department_id);
        } else if (department_code) {
            query += ' AND LOWER(TRIM(d.short_code)) = LOWER(TRIM(?))';
            params.push(department_code);
        }

        if (matchedBatchRecords.length > 0) {
            const matchedSecIds = matchedBatchRecords.map(b => b.section_id);
            query += ` AND t.section_id IN (${matchedSecIds.map(() => '?').join(',')})`;
            params.push(...matchedSecIds);
            if (matchedOnlyViaElective && matchedElectiveSubjectIds.size > 0) {
                const subIds = [...matchedElectiveSubjectIds];
                query += ` AND t.subject_id IN (${subIds.map(() => '?').join(',')})`;
                params.push(...subIds);
            }
        }

        if (day) {
            query += ' AND LOWER(TRIM(day_join.name)) = LOWER(TRIM(?))';
            params.push(day);
        }

        query += ' ORDER BY d.short_code ASC, day_join.day_order ASC, ts.slot_order ASC, c.semester ASC, c.program_name ASC, sec.id ASC';

        const [rows] = await db.query(query, params);

        const [allClassSecs] = await db.query(`
            SELECT s.id, s.class_id
            FROM sections s
            JOIN classes c ON s.class_id = c.id
            WHERE c.session_id = ?
            ORDER BY s.id ASC
        `, [session_id]);
        const secsByClass = new Map();
        allClassSecs.forEach(s => {
            if (!secsByClass.has(s.class_id)) secsByClass.set(s.class_id, []);
            secsByClass.get(s.class_id).push(s.id);
        });

        const getBatchLabel = (r) => {
            if (r.batch_name && String(r.batch_name).trim()) {
                return String(r.batch_name).trim();
            }
            const sem = r.semester ? `${r.semester}` : '';
            const siblings = secsByClass.get(r.class_id) || [];
            const secSuffix = siblings.length > 1 ? `(${r.section_name || 'B'})` : '';
            return `${sem}${r.program_name || ''}${secSuffix}`.trim();
        };

        const getEffectiveElectiveInfo = (r) => {
            if (Number(r.is_elective) !== 1 || !r.elective_group) return null;
            const sameGrpCount = rows.filter(
                x => x.class_id === r.class_id && x.elective_group === r.elective_group
            ).reduce((acc, x) => acc.add(x.subject_id), new Set()).size;
            return resolveElectiveForSection(
                {
                    elective_group: r.elective_group,
                    student_percent: r.elective_student_percent,
                    student_count: r.elective_student_count,
                    batch_code: r.elective_batch_code,
                    section_configs: r.elective_section_configs
                },
                {
                    id: r.section_id,
                    student_strength: Number(r.student_strength || 0) > 0 ? Number(r.student_strength) : Number(r.batch_capacity || 0),
                    batch_code: r.batch_code
                },
                Math.max(1, sameGrpCount)
            );
        };

        const getEffectiveStrength = (r) => {
            const elecInfo = getEffectiveElectiveInfo(r);
            if (elecInfo && elecInfo.has_explicit_split) return elecInfo.student_count;
            return Number(r.student_strength || 0) > 0 ? Number(r.student_strength) : Number(r.batch_capacity || 0);
        };

        const getEffectiveBatchCode = (r) => {
            const elecInfo = getEffectiveElectiveInfo(r);
            return elecInfo?.batch_code || r.batch_code || '';
        };

        // Step 1: Merge consecutive 2-slot lab entries sharing lab_group_id + section_id + day_id
        const labGroupsMerged = new Map();
        const standaloneRows = [];
        for (const r of rows) {
            if (r.lab_group_id) {
                const lKey = `${r.lab_group_id}_${r.section_id}_${r.day_id}`;
                if (!labGroupsMerged.has(lKey)) {
                    labGroupsMerged.set(lKey, { ...r, _startTime: r.start_time, _endTime: r.end_time });
                } else {
                    const existing = labGroupsMerged.get(lKey);
                    if (r.start_time < existing._startTime) existing._startTime = r.start_time;
                    if (r.end_time > existing._endTime) existing._endTime = r.end_time;
                }
            } else {
                standaloneRows.push({ ...r, _startTime: r.start_time, _endTime: r.end_time });
            }
        }
        const combinedAfterLabs = [...standaloneRows, ...Array.from(labGroupsMerged.values())];

        // Step 2: Merge partner sections if not scoped to a single specific batch_code lookup
        const finalRows = [];
        if (batchCodes.length === 1) {
            for (const r of combinedAfterLabs) {
                const bCode = getEffectiveBatchCode(r);
                finalRows.push({
                    ...r,
                    _batches: [getBatchLabel(r)],
                    _batchCodes: bCode ? [bCode] : [],
                    _totalStrength: getEffectiveStrength(r)
                });
            }
        } else {
            const mergeTracker = new Map();
            for (const r of combinedAfterLabs) {
                const bCode = getEffectiveBatchCode(r);
                if (r.merge_group_id) {
                    const mKey = `${r.merge_group_id}_${r.day_id}_${r._startTime}_${r._endTime}_${r.subject_id}_${r.teacher_id || 'none'}_${r.room_id || 'none'}`;
                    if (!mergeTracker.has(mKey)) {
                        const item = {
                            ...r,
                            _batches: [getBatchLabel(r)],
                            _batchCodes: bCode ? [bCode] : [],
                            _sectionIds: new Set([r.section_id]),
                            _totalStrength: getEffectiveStrength(r)
                        };
                        mergeTracker.set(mKey, item);
                        finalRows.push(item);
                    } else {
                        const item = mergeTracker.get(mKey);
                        if (!item._sectionIds.has(r.section_id)) {
                            item._sectionIds.add(r.section_id);
                            item._batches.push(getBatchLabel(r));
                            if (bCode) item._batchCodes.push(bCode);
                            item._totalStrength += getEffectiveStrength(r);
                        }
                    }
                } else {
                    finalRows.push({
                        ...r,
                        _batches: [getBatchLabel(r)],
                        _batchCodes: bCode ? [bCode] : [],
                        _totalStrength: getEffectiveStrength(r)
                    });
                }
            }
        }

        finalRows.sort((a, b) => {
            const deptCmp = String(a.dept_code || '').localeCompare(String(b.dept_code || ''));
            if (deptCmp !== 0) return deptCmp;
            if ((a.day_order || 0) !== (b.day_order || 0)) return (a.day_order || 0) - (b.day_order || 0);
            const tCmp = String(a._startTime || '').localeCompare(String(b._startTime || ''));
            if (tCmp !== 0) return tCmp;
            return String(a._batches.join('+') || '').localeCompare(String(b._batches.join('+') || ''));
        });

        const formattedData = finalRows.map(r => {
            const subShort = String(r.subject_short_code || '').toUpperCase().trim();
            const subNameLower = String(r.subject_name || '').toLowerCase();
            const isRem = subShort === 'REMEDIAL' || subNameLower.includes('remedial');
            const isSL = subShort === 'SL' || subNameLower.includes('self learning');
            const isLib = subShort === 'LIB' || subNameLower === 'library period' || subNameLower === 'library';
            const isEngage = subShort === 'ENGAGE' || subNameLower.includes('engage class');
            const isLab = !isRem && !isSL && !isLib && !isEngage && (
                r.allocation_type === 'lab' ||
                r.subject_type === 'lab' ||
                Boolean(r.lab_group_id)
            );
            const l = Math.round(Number(r.l_credit || 0));
            const t = Math.round(Number(r.t_credit || 0));
            const p = Math.round(Number(r.p_credit || 0));
            const ltpType = isLab ? 'Practical' : (t > 0 && l === 0 ? 'Tutorial' : 'Lecture');
            const classType = isRem ? 'Remedial' : isSL ? 'Self Learning' : isLib ? 'Library' : isEngage ? 'Engage Class' : 'Regular';
            const termLabel = r.term_type === 'yearly' ? 'Year' : 'Semester';
            const durationStr = r.semester ? `${r.semester}-${termLabel}` : termLabel;

            let classroom = '';
            if (r.room_number) {
                classroom = r.room_building_name ? `${r.room_building_name}/${r.room_number}` : r.room_number;
                if ((isLab || r.room_type === 'lab') && r.lab_type && !String(r.room_number).toLowerCase().includes(String(r.lab_type).toLowerCase())) {
                    classroom = `${classroom}(${r.lab_type})`;
                }
            }

            const courseVal = (r.course_name && String(r.course_name).trim())
                ? String(r.course_name).trim()
                : (r.program_name || '');
            const branchVal = (r.branch_name && String(r.branch_name).trim())
                ? String(r.branch_name).trim()
                : '';

            const normalizedRow = {
                batch_code: r._batchCodes.join('+') || (r.batch_code || ''),
                department: r.department_name || '',
                department_short_name: r.dept_code || '',
                course: courseVal,
                branch: branchVal,
                duration: durationStr,
                batch: r._batches.join('+'),
                batch_student: r._totalStrength,
                subject_code: r.official_subject_code || r.subject_short_code || '',
                subject_name: r.subject_name || '',
                ltp_type: ltpType,
                ltp: `${l}-${t}-${p}`,
                employee_code: r.employee_code || '',
                employee_name: r.teacher_name || r.teacher_short_name || '',
                adjusted_teacher: 'null-null',
                class_type: classType,
                duration_from: fmtDateDDMMYYYY(r.batch_start_date || session.start_date),
                duration_to: fmtDateDDMMYYYY(r.batch_end_date || session.end_date),
                day: r.day_name || '',
                time: `${fmtTime12(r._startTime)} - ${fmtTime12(r._endTime)}`,
                classroom,
                class_status: (r.entry_status === 'active' && Number(r.class_is_active) === 1) ? 'Active' : 'Deactive',
                class_mode: Number(r.is_online) === 1 ? 'Online' : 'Offline'
            };

            return key_style === 'title' ? toTitleStyleRow(normalizedRow) : normalizedRow;
        });

        let batchInfo = null;
        if (matchedBatchRecords.length === 1) {
            const b = matchedBatchRecords[0];
            const termLabel = b.term_type === 'yearly' ? 'Year' : 'Semester';
            batchInfo = {
                batch_code: b.batch_code,
                batch_name: b.batch_name || '',
                erp_session: b.batch_session || '',
                course: (b.course_name && b.course_name.trim()) ? b.course_name.trim() : (b.program_name || ''),
                branch: (b.branch_name && b.branch_name.trim()) ? b.branch_name.trim() : '',
                class_name: b.program_name || '',
                duration: b.semester ? `${b.semester}-${termLabel}` : termLabel,
                department: b.department_name || '',
                department_short_name: b.dept_code || '',
                section_name: b.section_name || 'A',
                batch_student: Number(b.student_strength || 0) > 0 ? Number(b.student_strength) : Number(b.batch_capacity || 0),
                batch_capacity: b.batch_capacity,
                group_code: b.group_code || '',
                duration_from: fmtDateDDMMYYYY(b.batch_start_date || b.session_start_date),
                duration_to: fmtDateDDMMYYYY(b.batch_end_date || b.session_end_date),
                add_date: fmtDateDDMMYYYY(b.add_date),
                class_status: Number(b.class_is_active) === 1 ? 'Active' : 'Deactive',
                class_mode: b.mode || 'Offline'
            };
        }

        res.json({
            success: true,
            session: {
                id: session.id,
                name: session.name,
                duration_from: fmtDateDDMMYYYY(session.start_date),
                duration_to: fmtDateDDMMYYYY(session.end_date)
            },
            ...(batchInfo ? { batch_info: batchInfo } : {}),
            count: formattedData.length,
            data: formattedData
        });
    } catch (error) {
        next(error);
    }
};
