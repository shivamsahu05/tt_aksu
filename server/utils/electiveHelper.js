/**
 * Helpers & schema migration for Parallel Elective tracks.
 * Supports splitting a class/section across concurrent electives (e.g. 50%/50% or 40%/30%/30%)
 * with per-elective batch codes and group pairing so grouped electives share the exact same time slot
 * across distinct rooms and teachers.
 */

export const parseSectionConfigs = (raw) => {
    if (!raw) return {};
    if (typeof raw === 'object' && !Array.isArray(raw)) return raw;
    try {
        const parsed = JSON.parse(String(raw));
        return (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? parsed : {};
    } catch {
        return {};
    }
};

/**
 * Resolve elective metadata (elective_group, student_count, student_percent, batch_code)
 * for a specific section, respecting per-section overrides if present.
 */
export const resolveElectiveForSection = (electiveMeta, section, parallelGroupSize = 1) => {
    if (!electiveMeta) return null;

    const secIdKey = section?.id ? String(section.id) : '';
    const secConfigs = parseSectionConfigs(electiveMeta.section_configs);
    const secOverride = (secIdKey && secConfigs[secIdKey]) ? secConfigs[secIdKey] : {};

    const group = String(electiveMeta.elective_group || 'STANDALONE').trim().toUpperCase() || 'STANDALONE';
    const rawPct = secOverride.student_percent ?? electiveMeta.student_percent;
    const rawCount = secOverride.student_count ?? electiveMeta.student_count;
    const rawBatchCode = secOverride.batch_code ?? electiveMeta.batch_code;

    const pctNum = (rawPct !== null && rawPct !== undefined && rawPct !== '') ? Number(rawPct) : null;
    const explicitCount = (rawCount !== null && rawCount !== undefined && rawCount !== '') ? Number(rawCount) : null;
    const baseStrength = Number(section?.student_strength || 0) > 0 ? Number(section.student_strength) : 35;

    let effectiveStrength = baseStrength;
    let hasExplicitSplit = false;

    if (explicitCount !== null && !Number.isNaN(explicitCount) && explicitCount > 0) {
        effectiveStrength = Math.round(explicitCount);
        hasExplicitSplit = effectiveStrength !== baseStrength;
    } else if (pctNum !== null && !Number.isNaN(pctNum) && pctNum > 0) {
        effectiveStrength = Math.max(1, Math.round((baseStrength * pctNum) / 100));
        hasExplicitSplit = effectiveStrength !== baseStrength;
    }

    return {
        elective_group: group,
        student_percent: (pctNum !== null && !Number.isNaN(pctNum)) ? pctNum : null,
        student_count: effectiveStrength,
        has_explicit_split: hasExplicitSplit,
        batch_code: rawBatchCode ? String(rawBatchCode).trim() : (section?.batch_code ? String(section.batch_code).trim() : ''),
    };
};

/**
 * Auto-generate clean semester/section Batch Name when no explicit ERP batch_name is provided.
 * Single section -> "<sem> <program_name>" (e.g. "2 BTech CSE (AI/ML)").
 * Multi-section  -> "<sem> <program_name> 1", "<sem> <program_name> 2", ...
 */
export const formatAutoBatchName = ({ semester, program_name, section_name, sectionIndex = 0, totalSections = 1 }) => {
    const sem = (semester !== null && semester !== undefined && String(semester).trim() !== '') ? String(semester).trim() : '';
    const prog = String(program_name || '').trim();
    const base = [sem, prog].filter(Boolean).join(' ').trim();
    if (!base) return '';
    if (Number(totalSections) <= 1) {
        return base;
    }
    const secStr = String(section_name || '').trim();
    const numMatch = secStr.match(/(\d+)$/);
    const suffix = numMatch
        ? numMatch[1]
        : (secStr && secStr.toUpperCase() !== 'A' ? secStr : String(sectionIndex + 1));
    return `${base} ${suffix}`.trim();
};

/**
 * Idempotent schema migration:
 * 1. Add parallel split columns to `class_electives` (defaulting to STANDALONE / Separate Slot).
 * 2. Update `timetable.uq_no_section_clash` to include `subject_id` so parallel electives can occupy
 *    the same (section_id, day_id, time_slot_id) simultaneously.
 * 3. Backfill NULL `sections.batch_name` and `sections.add_date` safely without overwriting ERP values.
 */
export const ensureParallelElectivesSchema = async (db) => {
    // 1. Extend class_electives columns
    const [ceCols] = await db.query('SHOW COLUMNS FROM class_electives');
    const ceFields = new Set(ceCols.map((c) => c.Field));

    if (!ceFields.has('elective_group')) {
        await db.query("ALTER TABLE class_electives ADD COLUMN elective_group VARCHAR(32) NOT NULL DEFAULT 'STANDALONE'");
    } else {
        const egCol = ceCols.find((c) => c.Field === 'elective_group');
        if (egCol && String(egCol.Default || '').toUpperCase() === 'G1') {
            await db.query("ALTER TABLE class_electives MODIFY COLUMN elective_group VARCHAR(32) NOT NULL DEFAULT 'STANDALONE'");
            // One-time reset of legacy defaulted G1 rows so existing electives default to Separate Slot (STANDALONE)
            await db.query("UPDATE class_electives SET elective_group = 'STANDALONE' WHERE elective_group = 'G1' AND student_count IS NULL AND student_percent IS NULL");
        }
    }
    if (!ceFields.has('student_percent')) {
        await db.query('ALTER TABLE class_electives ADD COLUMN student_percent DECIMAL(5,2) NULL DEFAULT NULL');
    }
    if (!ceFields.has('student_count')) {
        await db.query('ALTER TABLE class_electives ADD COLUMN student_count INT UNSIGNED NULL DEFAULT NULL');
    }
    if (!ceFields.has('batch_code')) {
        await db.query('ALTER TABLE class_electives ADD COLUMN batch_code VARCHAR(100) NULL DEFAULT NULL');
    }
    if (!ceFields.has('section_configs')) {
        await db.query('ALTER TABLE class_electives ADD COLUMN section_configs LONGTEXT NULL DEFAULT NULL');
    }

    // 2. Extend timetable.uq_no_section_clash to include subject_id
    const [ttIdx] = await db.query('SHOW INDEX FROM timetable');
    const uqCols = ttIdx
        .filter((i) => i.Key_name === 'uq_no_section_clash')
        .sort((a, b) => a.Seq_in_index - b.Seq_in_index)
        .map((i) => i.Column_name);

    const hasSubjectInUq = uqCols.includes('subject_id');
    if (!hasSubjectInUq && uqCols.length > 0) {
        // Ensure a non-unique index starting with session_id exists for FK support before dropping uq_no_section_clash
        const hasSessionIdx = ttIdx.some(
            (i) => i.Key_name !== 'uq_no_section_clash' && i.Column_name === 'session_id' && i.Seq_in_index === 1
        );
        if (!hasSessionIdx) {
            await db.query('ALTER TABLE timetable ADD INDEX idx_tt_session_fk (session_id)');
        }
        await db.query('ALTER TABLE timetable DROP INDEX uq_no_section_clash');
        await db.query(
            'ALTER TABLE timetable ADD UNIQUE INDEX uq_no_section_clash (session_id, day_id, time_slot_id, section_id, subject_id, status, batch_id)'
        );
    }

    // 3. Auto-fill missing batch_name & add_date on existing sections without overwriting existing ERP values
    try {
        await db.query("UPDATE sections SET add_date = CURDATE() WHERE add_date IS NULL");
        const [missingSecs] = await db.query(`
            SELECT sec.id, sec.class_id, sec.section_name, c.program_name, c.semester,
                   (SELECT COUNT(*) FROM sections s2 WHERE s2.class_id = sec.class_id) as total_sections
            FROM sections sec
            JOIN classes c ON sec.class_id = c.id
            WHERE sec.batch_name IS NULL OR TRIM(sec.batch_name) = ''
            ORDER BY sec.class_id ASC, sec.id ASC
        `);
        if (missingSecs.length > 0) {
            const idxPerClass = new Map();
            for (const row of missingSecs) {
                const sIdx = idxPerClass.get(row.class_id) || 0;
                idxPerClass.set(row.class_id, sIdx + 1);
                const autoName = formatAutoBatchName({
                    semester: row.semester,
                    program_name: row.program_name,
                    section_name: row.section_name,
                    sectionIndex: sIdx,
                    totalSections: row.total_sections
                });
                if (autoName) {
                    await db.query('UPDATE sections SET batch_name = ? WHERE id = ?', [autoName, row.id]);
                }
            }
        }
    } catch (bfErr) {
        console.error('Migration warning (sections batch_name/add_date backfill):', bfErr.message);
    }
};
