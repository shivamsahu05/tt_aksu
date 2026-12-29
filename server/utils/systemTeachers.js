/**
 * Shared utilities for system placeholder accounts in the `teachers` table:
 * - 'Class Teacher' (SYS_CT / CLASS TEACHER): placeholder FK for TBA / Remedial / Library / Self Learning slots.
 * - 'Online' (SYS_ONLINE / ONLINE): virtual placeholder for online subjects that must reflect in the timetable
 *   without attributing workload credits to any faculty member or triggering teacher double-booking conflicts.
 *
 * Neither account is a real human faculty member; both are excluded from faculty directories,
 * teacher stats, dashboard free-teacher counts, workload reports, leave/substitution pools, and SMS alerts.
 * Note: `teachers.department_id` is NOT NULL with FK `fk_teacher_dept`, so placeholder rows store a valid
 * existing `department_id` in the DB while SQL exclusion filters hide them from every department.
 */

export const isClassTeacherPlaceholder = (row) => {
    if (!row) return false;
    const name = String(row.full_name || row.teacher_name || '').trim().toLowerCase();
    const short = String(row.short_name || row.teacher_short_name || '').trim().toLowerCase();
    const code = String(row.employee_code || '').trim().toLowerCase();
    return name === 'class teacher' || short === 'class teacher' || code === 'sys_ct';
};

export const isOnlinePlaceholderTeacher = (row) => {
    if (!row) return false;
    const name = String(row.full_name || row.teacher_name || '').trim().toLowerCase();
    const short = String(row.short_name || row.teacher_short_name || '').trim().toLowerCase();
    const code = String(row.employee_code || '').trim().toLowerCase();
    return name === 'online' || name === 'online virtual class' || short === 'online' || code === 'sys_online';
};

export const isSystemTeacher = (row) => isClassTeacherPlaceholder(row) || isOnlinePlaceholderTeacher(row);

/**
 * Returns a SQL boolean predicate that filters out system placeholder accounts for table alias `alias`.
 * @param {string} alias - SQL table alias for `teachers` (defaults to 't')
 * @returns {string}
 */
export const excludeSystemTeachersSql = (alias = 't') => {
    const col = (name) => (alias ? `${alias}.${name}` : name);
    return `(
        LOWER(TRIM(COALESCE(${col('full_name')}, ''))) NOT IN ('class teacher', 'online', 'online virtual class')
        AND LOWER(TRIM(COALESCE(${col('short_name')}, ''))) NOT IN ('class teacher', 'online')
        AND LOWER(TRIM(COALESCE(${col('employee_code')}, ''))) NOT IN ('sys_ct', 'sys_online')
    )`;
};

const getFallbackDepartmentId = async (dbConn) => {
    const [depts] = await dbConn.query('SELECT id FROM departments ORDER BY id ASC LIMIT 1');
    return depts.length > 0 ? Number(depts[0].id) : null;
};

/**
 * Ensures BOTH system placeholder rows ('Class Teacher' and 'Online') exist cleanly in `teachers`
 * using a valid `department_id` FK without failing `NOT NULL` / `fk_teacher_dept` constraints.
 *
 * @param {object} dbConn - MySQL pool or connection
 * @returns {Promise<{classTeacherId: number|null, onlineTeacherId: number|null, dummyTeacherIds: number[], onlineTeacher: object|null, classTeacher: object|null}>}
 */
export const ensureSystemTeachers = async (dbConn) => {
    let fallbackDeptId = null;
    const resolveDeptId = async () => {
        if (fallbackDeptId) return fallbackDeptId;
        fallbackDeptId = await getFallbackDepartmentId(dbConn);
        return fallbackDeptId;
    };

    // 1. Class Teacher placeholder
    const selectCtSql = `
        SELECT id, full_name, short_name, employee_code, department_id, designation, is_active
        FROM teachers
        WHERE LOWER(TRIM(full_name)) = 'class teacher'
           OR LOWER(TRIM(COALESCE(employee_code, ''))) = 'sys_ct'
        ORDER BY id ASC
        LIMIT 1
    `;
    const [ctRows] = await dbConn.query(selectCtSql);

    let classTeacher = ctRows[0] || null;
    if (!classTeacher) {
        const deptId = await resolveDeptId();
        if (deptId) {
            try {
                const [insCt] = await dbConn.query(
                    `INSERT INTO teachers (department_id, full_name, short_name, employee_code, designation, is_active)
                     VALUES (?, 'Class Teacher', 'CLASS TEACHER', 'SYS_CT', 'System Placeholder', 1)`,
                    [deptId]
                );
                classTeacher = {
                    id: insCt.insertId,
                    full_name: 'Class Teacher',
                    short_name: 'CLASS TEACHER',
                    employee_code: 'SYS_CT',
                    department_id: deptId,
                    designation: 'System Placeholder',
                    is_active: 1
                };
            } catch (err) {
                if (err.code === 'ER_DUP_ENTRY') {
                    const [retry] = await dbConn.query(selectCtSql);
                    classTeacher = retry[0] || null;
                } else {
                    throw err;
                }
            }
        }
    } else {
        const needsCtNormalize =
            String(classTeacher.short_name || '').trim().toUpperCase() !== 'CLASS TEACHER' ||
            String(classTeacher.employee_code || '').trim().toUpperCase() !== 'SYS_CT' ||
            Number(classTeacher.is_active) !== 1;
        if (needsCtNormalize) {
            await dbConn.query(
                `UPDATE teachers
                 SET short_name = 'CLASS TEACHER',
                     employee_code = COALESCE(NULLIF(TRIM(employee_code), ''), 'SYS_CT'),
                     is_active = 1
                 WHERE id = ?`,
                [classTeacher.id]
            );
            classTeacher.short_name = 'CLASS TEACHER';
            classTeacher.employee_code = classTeacher.employee_code || 'SYS_CT';
            classTeacher.is_active = 1;
        }
    }

    // 2. Online virtual placeholder
    const selectOnlineSql = `
        SELECT id, full_name, short_name, employee_code, department_id, designation, is_active
        FROM teachers
        WHERE LOWER(TRIM(full_name)) = 'online'
           OR LOWER(TRIM(COALESCE(employee_code, ''))) = 'sys_online'
           OR UPPER(TRIM(COALESCE(short_name, ''))) = 'ONLINE'
        ORDER BY id ASC
        LIMIT 1
    `;
    const [onlineRows] = await dbConn.query(selectOnlineSql);

    let onlineTeacher = onlineRows[0] || null;
    if (!onlineTeacher) {
        const deptId = await resolveDeptId();
        if (deptId) {
            try {
                const [insOn] = await dbConn.query(
                    `INSERT INTO teachers (department_id, full_name, short_name, employee_code, designation, is_active)
                     VALUES (?, 'Online', 'ONLINE', 'SYS_ONLINE', 'Online Virtual Class', 1)`,
                    [deptId]
                );
                onlineTeacher = {
                    id: insOn.insertId,
                    full_name: 'Online',
                    short_name: 'ONLINE',
                    employee_code: 'SYS_ONLINE',
                    department_id: deptId,
                    designation: 'Online Virtual Class',
                    is_active: 1
                };
            } catch (err) {
                if (err.code === 'ER_DUP_ENTRY') {
                    const [retry] = await dbConn.query(selectOnlineSql);
                    onlineTeacher = retry[0] || null;
                } else {
                    throw err;
                }
            }
        }
    } else {
        const needsOnNormalize =
            String(onlineTeacher.full_name || '').trim() !== 'Online' ||
            String(onlineTeacher.short_name || '').trim().toUpperCase() !== 'ONLINE' ||
            String(onlineTeacher.employee_code || '').trim().toUpperCase() !== 'SYS_ONLINE' ||
            Number(onlineTeacher.is_active) !== 1;
        if (needsOnNormalize) {
            await dbConn.query(
                `UPDATE teachers
                 SET full_name = 'Online',
                     short_name = 'ONLINE',
                     employee_code = 'SYS_ONLINE',
                     designation = COALESCE(NULLIF(TRIM(designation), ''), 'Online Virtual Class'),
                     is_active = 1
                 WHERE id = ?`,
                [onlineTeacher.id]
            );
            onlineTeacher.full_name = 'Online';
            onlineTeacher.short_name = 'ONLINE';
            onlineTeacher.employee_code = 'SYS_ONLINE';
            onlineTeacher.is_active = 1;
        }
    }

    const classTeacherId = classTeacher ? Number(classTeacher.id) : null;
    const onlineTeacherId = onlineTeacher ? Number(onlineTeacher.id) : null;
    const dummyTeacherIds = [classTeacherId, onlineTeacherId].filter(Boolean);

    return {
        classTeacherId,
        onlineTeacherId,
        dummyTeacherIds,
        classTeacher,
        onlineTeacher
    };
};
