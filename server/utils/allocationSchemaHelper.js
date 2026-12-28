let combinedTheoryColReady = false;

export const ensureCombinedTheoryColumn = async (dbConn) => {
    if (combinedTheoryColReady) return;
    try {
        const [cols] = await dbConn.query("SHOW COLUMNS FROM section_subjects LIKE 'combined_theory_slots'");
        if (!cols || cols.length === 0) {
            await dbConn.query(
                'ALTER TABLE section_subjects ADD COLUMN combined_theory_slots TINYINT UNSIGNED NOT NULL DEFAULT 0'
            );
        }
        combinedTheoryColReady = true;
    } catch (err) {
        console.warn('Could not auto-verify section_subjects.combined_theory_slots:', err.message);
    }
};

export const normalizeCombinedTheorySlots = (val, allocationType = 'theory') => {
    if (String(allocationType || 'theory').toLowerCase() === 'lab') return 0;
    const n = Number(val || 0);
    if (n === 2 || n === 3) return n;
    return 0;
};
