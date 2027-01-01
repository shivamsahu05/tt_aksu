let tablesReady = false;

export const ensureMergedSubjectTables = async (dbOrConn) => {
    if (tablesReady) return;
    await dbOrConn.query(`
        CREATE TABLE IF NOT EXISTS merged_subject_groups (
            id INT AUTO_INCREMENT PRIMARY KEY,
            session_id INT NOT NULL,
            group_name VARCHAR(150) DEFAULT NULL,
            allocation_type ENUM('theory','lab') NOT NULL DEFAULT 'theory',
            room_id INT DEFAULT NULL,
            created_by INT DEFAULT NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
            INDEX idx_msg_session (session_id),
            INDEX idx_msg_room (room_id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci
    `);
    await dbOrConn.query(`
        CREATE TABLE IF NOT EXISTS merged_subject_group_items (
            id INT AUTO_INCREMENT PRIMARY KEY,
            group_id INT NOT NULL,
            section_id INT NOT NULL,
            subject_id INT NOT NULL,
            allocation_type ENUM('theory','lab') NOT NULL DEFAULT 'theory',
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            UNIQUE KEY uniq_msgi_sec_subj_type (section_id, subject_id, allocation_type),
            INDEX idx_msgi_group (group_id),
            INDEX idx_msgi_sec (section_id),
            INDEX idx_msgi_subj (subject_id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci
    `);
    tablesReady = true;
};

export const fetchMergedSubjectGroups = async (dbOrConn, { sessionId = null, departmentId = null } = {}) => {
    await ensureMergedSubjectTables(dbOrConn);

    const groupParams = [];
    let groupSql = `
        SELECT msg.*,
               r.room_number, r.floor as room_floor, r.capacity as room_capacity, r.room_type,
               r.lab_type as room_lab_type, r.building_id as room_building_id,
               r.is_smart_room as room_is_smart_room,
               b.name as room_building_name
        FROM merged_subject_groups msg
        LEFT JOIN rooms r ON msg.room_id = r.id
        LEFT JOIN buildings b ON r.building_id = b.id
    `;
    if (sessionId) {
        groupSql += ' WHERE msg.session_id = ?';
        groupParams.push(Number(sessionId));
    }
    groupSql += ' ORDER BY msg.id DESC';

    const [groups] = await dbOrConn.query(groupSql, groupParams);
    if (groups.length === 0) return [];

    const groupIds = groups.map(g => g.id);
    const [items] = await dbOrConn.query(`
        SELECT msgi.id as item_id, msgi.group_id, msgi.section_id, msgi.subject_id, msgi.allocation_type,
               sec.section_name, sec.student_strength, sec.class_id, sec.home_room_id,
               (SELECT COUNT(id) FROM sections WHERE class_id = c.id) as total_sections,
               c.session_id, c.department_id, c.program_name, c.semester, c.term_type,
               COALESCE(c.building_id, d.building_id) as class_building_id,
               d.name as department_name, d.short_code as department_short_code,
               sub.full_name as subject_name, sub.short_code as subject_code, sub.subject_type,
               ss.teacher_id, ss.room_id as alloc_room_id,
               t.full_name as teacher_name, t.short_name as teacher_short_name
        FROM merged_subject_group_items msgi
        JOIN sections sec ON msgi.section_id = sec.id
        JOIN classes c ON sec.class_id = c.id
        LEFT JOIN departments d ON c.department_id = d.id
        JOIN subjects sub ON msgi.subject_id = sub.id
        LEFT JOIN section_subjects ss ON ss.section_id = msgi.section_id
             AND ss.subject_id = msgi.subject_id
             AND COALESCE(ss.allocation_type, 'theory') = msgi.allocation_type
        LEFT JOIN teachers t ON ss.teacher_id = t.id
        WHERE msgi.group_id IN (?) AND c.is_active = 1
        ORDER BY d.short_code ASC, c.semester ASC, c.program_name ASC, sec.section_name ASC
    `, [groupIds]);

    const itemsByGroup = new Map();
    items.forEach(item => {
        if (!itemsByGroup.has(item.group_id)) itemsByGroup.set(item.group_id, []);
        itemsByGroup.get(item.group_id).push(item);
    });

    const deptNum = (departmentId && departmentId !== 'all') ? Number(departmentId) : null;
    const result = [];

    for (const g of groups) {
        const gItems = itemsByGroup.get(g.id) || [];
        if (gItems.length === 0) continue;
        if (deptNum && !gItems.some(it => Number(it.department_id) === deptNum)) continue;

        const seenSecIds = new Set();
        let totalStrength = 0;
        gItems.forEach(it => {
            if (!seenSecIds.has(Number(it.section_id))) {
                seenSecIds.add(Number(it.section_id));
                totalStrength += Number(it.student_strength || 0);
            }
        });

        const assignedTeachers = [...new Set(gItems.map(it => it.teacher_id).filter(Boolean).map(Number))];
        const teacherWarning = assignedTeachers.length > 1;

        result.push({
            ...g,
            items: gItems,
            total_strength: totalStrength,
            section_count: seenSecIds.size,
            same_teacher: assignedTeachers.length <= 1,
            teacher_warning: teacherWarning
        });
    }

    return result;
};
