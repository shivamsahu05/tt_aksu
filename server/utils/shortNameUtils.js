/**
 * Utilities for generating globally unique, alphabetic (digit-free) teacher short names
 * derived from each teacher's full name.
 */

const HONORIFIC_RE = /\b(DR|PROF|MR|MRS|MS|MISS|SHRI|SMT|ER|ENGR)\.?\b/g;

/**
 * Extract uppercase alphabetic tokens from a teacher's full name.
 * Strips honorific prefixes (Dr., Prof., etc.) and punctuation.
 */
export const getNameAlphaWords = (fullName) => {
    const cleaned = String(fullName || '')
        .toUpperCase()
        .replace(HONORIFIC_RE, ' ')
        .replace(/[^A-Z\s]/g, ' ')
        .trim();
    const tokens = cleaned.split(/\s+/).filter(Boolean);
    if (tokens.length > 0) return tokens;

    // Fallback if name only had titles or non-alpha characters
    const fallback = String(fullName || '')
        .toUpperCase()
        .replace(/[^A-Z\s]/g, ' ')
        .trim()
        .split(/\s+/)
        .filter(Boolean);
    return fallback;
};

/**
 * Build ordered candidate short names from a teacher's name letters (no digits).
 * Pattern priority mirrors standard faculty initials (e.g. AKD -> AKDW -> AMKD -> ...).
 */
export const buildShortNameCandidates = (fullName) => {
    const words = getNameAlphaWords(fullName);
    if (words.length === 0) return [];

    const seen = new Set();
    const candidates = [];
    const push = (raw) => {
        const clean = String(raw || '').replace(/[^A-Z]/g, '').slice(0, 12);
        if (clean.length >= 2 && !seen.has(clean)) {
            seen.add(clean);
            candidates.push(clean);
        }
    };

    const initials = words.map((w) => w[0]).join('');

    if (words.length === 1) {
        const w = words[0];
        for (let len = 2; len <= w.length; len++) {
            push(w.slice(0, len));
        }
    } else {
        const first = words[0];
        const last = words[words.length - 1];
        const middleWords = words.slice(1, -1);
        const midInit = middleWords.map((w) => w[0]).join('');

        // 1. Plain initials (e.g., AKD)
        push(initials);

        // 2. Extend last name keeping leading initials (e.g., AKD -> AKDW -> AKDWI)
        for (let l = 2; l <= Math.min(last.length, 6); l++) {
            push(first[0] + midInit + last.slice(0, l));
        }

        // 3. Extend first name keeping remaining initials (e.g., AKAG, SAKP, PRAS)
        for (let f = 2; f <= Math.min(first.length, 6); f++) {
            push(first.slice(0, f) + midInit + last[0]);
        }

        // 4. Extend middle word(s) if 3+ words (e.g., AKUD)
        if (middleWords.length > 0) {
            for (let mi = 0; mi < middleWords.length; mi++) {
                const mw = middleWords[mi];
                for (let ml = 2; ml <= Math.min(mw.length, 4); ml++) {
                    const midStr = middleWords
                        .map((w, idx) => (idx === mi ? w.slice(0, ml) : w[0]))
                        .join('');
                    push(first[0] + midStr + last[0]);
                }
            }
        }

        // 5. Balanced growth combining first + middle + last prefixes (shortest first)
        for (let total = 4; total <= 9; total++) {
            for (let f = 2; f <= Math.min(first.length, total - midInit.length - 1); f++) {
                const l = total - f - midInit.length;
                if (l >= 2 && l <= last.length) {
                    push(first.slice(0, f) + midInit + last.slice(0, l));
                }
            }
        }

        // 6. Broader first + last prefix pairs
        for (let f = 1; f <= first.length; f++) {
            for (let l = 1; l <= last.length; l++) {
                push(first.slice(0, f) + midInit + last.slice(0, l));
            }
        }
    }

    // 7. Alphabetic-only fallback combinations from full name characters (zero digits)
    const letters = words.join('');
    const base = initials.length >= 2 ? initials.slice(0, 3) : letters.slice(0, 3);
    for (let i = 0; i < letters.length; i++) {
        push(base + letters[i]);
    }
    for (let i = 0; i < letters.length; i++) {
        for (let j = i + 1; j < letters.length; j++) {
            push(base + letters[i] + letters[j]);
        }
    }
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    for (const ch of alphabet) {
        push(base + ch);
    }
    for (const c1 of alphabet) {
        for (const c2 of alphabet) {
            push(base + c1 + c2);
            if (candidates.length > 500) return candidates;
        }
    }

    return candidates;
};

/**
 * Resolve a globally unique alphabetic short name for a teacher.
 * @param {string} fullName
 * @param {Set<string>} usedUpperSet - Set of uppercase short names already in use
 * @param {string|null} preferredRaw - Optional caller-supplied short name
 * @returns {string}
 */
export const generateUniqueShortName = (fullName, usedUpperSet, preferredRaw = null) => {
    const preferred = String(preferredRaw || '').trim().toUpperCase().replace(/\s+/g, '');
    if (preferred && !/\d/.test(preferred) && !usedUpperSet.has(preferred)) {
        usedUpperSet.add(preferred);
        return preferred;
    }

    const candidates = buildShortNameCandidates(fullName);
    for (const cand of candidates) {
        if (!usedUpperSet.has(cand)) {
            usedUpperSet.add(cand);
            return cand;
        }
    }

    // Ultra-rare fallback if fullName had no alpha characters at all
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    for (const a of alphabet) {
        for (const b of alphabet) {
            for (const c of alphabet) {
                const code = `F${a}${b}${c}`;
                if (!usedUpperSet.has(code)) {
                    usedUpperSet.add(code);
                    return code;
                }
            }
        }
    }
    return `FAC${Date.now().toString(36).toUpperCase().slice(-4)}`;
};

/**
 * Load all uppercase short names currently in use across the entire university.
 * @param {object} db - MySQL pool/connection
 * @param {number|string|null} excludeTeacherId - Optional teacher ID to exclude (for updates)
 * @returns {Promise<Set<string>>}
 */
export const getUsedShortNamesSet = async (db, excludeTeacherId = null) => {
    const query = excludeTeacherId
        ? 'SELECT short_name FROM teachers WHERE id != ? AND short_name IS NOT NULL AND TRIM(short_name) != ""'
        : 'SELECT short_name FROM teachers WHERE short_name IS NOT NULL AND TRIM(short_name) != ""';
    const params = excludeTeacherId ? [excludeTeacherId] : [];
    const [rows] = await db.query(query, params);
    const set = new Set(
        rows.map((r) => String(r.short_name || '').trim().toUpperCase()).filter(Boolean)
    );
    // Keep virtual system placeholder codes reserved
    set.add('ONLINE');
    set.add('CLASS TEACHER');
    return set;
};

/**
 * Idempotent migration helper:
 * 1. Preserves all clean (digit-free) CSE short names as baseline.
 * 2. Preserves non-colliding clean short names in other departments.
 * 3. Rewrites any duplicate or digit-containing short names using letters from full_name.
 * 4. Replaces per-department uq_teacher_shortname index with global uq_teacher_shortname_global.
 */
export const ensureGloballyUniqueTeacherShortNames = async (db) => {
    const [rows] = await db.query(`
        SELECT t.id, t.department_id, d.short_code AS dept_code, t.full_name, t.short_name
        FROM teachers t
        LEFT JOIN departments d ON t.department_id = d.id
        ORDER BY t.id ASC
    `);

    let updated = 0;

    if (rows && rows.length > 0) {
        const seenCheck = new Set();
        let needsCleanup = false;
        const isSysRow = (r) => {
            const fn = String(r.full_name || '').trim().toLowerCase();
            const sn = String(r.short_name || '').trim().toLowerCase();
            return fn === 'class teacher' || fn === 'online' || sn === 'class teacher' || sn === 'online';
        };
        for (const r of rows) {
            if (isSysRow(r)) continue;
            const sn = String(r.short_name || '').trim().toUpperCase();
            if (
                !sn ||
                /\d/.test(sn) ||
                seenCheck.has(sn) ||
                (r.full_name === 'IBM TRAINER' && sn.startsWith('IBM'))
            ) {
                needsCleanup = true;
                break;
            }
            seenCheck.add(sn);
        }

        if (needsCleanup) {
            const used = new Set(['ONLINE', 'CLASS TEACHER']);
            const keptSet = new Set();

            // Pass 0: Keep system placeholder rows untouched
            for (const r of rows) {
                if (isSysRow(r)) keptSet.add(r.id);
            }

            // Pass 1: Keep all clean (digit-free) CSE short names intact
            for (const r of rows) {
                const sn = String(r.short_name || '').trim().toUpperCase();
                if ((r.dept_code || '').toUpperCase() === 'CSE' && sn && !/\d/.test(sn) && !used.has(sn)) {
                    used.add(sn);
                    keptSet.add(r.id);
                }
            }

            // Pass 2: Keep other clean non-colliding short names; regenerate colliding / digit ones
            const updates = [];
            for (const r of rows) {
                if (keptSet.has(r.id)) continue;
                const sn = String(r.short_name || '').trim().toUpperCase();
                const isClean = sn && !/\d/.test(sn) && !used.has(sn) && !(r.full_name === 'IBM TRAINER' && sn.startsWith('IBM'));
                if (isClean) {
                    used.add(sn);
                    if (sn !== r.short_name) {
                        updates.push({ id: r.id, short_name: sn });
                    }
                    continue;
                }
                const nextShort = generateUniqueShortName(r.full_name, used, null);
                updates.push({ id: r.id, short_name: nextShort });
            }

            if (updates.length > 0) {
                const conn = await db.getConnection();
                try {
                    await conn.beginTransaction();
                    // Two-step update prevents transient UNIQUE constraint errors during swaps
                    for (const u of updates) {
                        await conn.query('UPDATE teachers SET short_name = ? WHERE id = ?', [`__TMP_${u.id}`, u.id]);
                    }
                    for (const u of updates) {
                        await conn.query('UPDATE teachers SET short_name = ? WHERE id = ?', [u.short_name, u.id]);
                    }
                    await conn.commit();
                    updated = updates.length;
                } catch (err) {
                    try { await conn.rollback(); } catch (_) {}
                    throw err;
                } finally {
                    conn.release();
                }
            }
        }
    }

    // Upgrade per-department unique index to global unique index
    try {
        const [indexes] = await db.query('SHOW INDEX FROM teachers');
        const hasDeptIdx = indexes.some((i) => i.Key_name !== 'uq_teacher_shortname' && i.Column_name === 'department_id' && i.Seq_in_index === 1);
        const hasOldDeptIdx = indexes.some((i) => i.Key_name === 'uq_teacher_shortname');
        const hasGlobalIdx = indexes.some((i) => i.Key_name === 'uq_teacher_shortname_global');
        if (!hasDeptIdx) {
            await db.query('ALTER TABLE teachers ADD INDEX idx_teachers_department (department_id)');
        }
        if (hasOldDeptIdx) {
            await db.query('ALTER TABLE teachers DROP INDEX uq_teacher_shortname');
        }
        if (!hasGlobalIdx) {
            await db.query('ALTER TABLE teachers ADD UNIQUE INDEX uq_teacher_shortname_global (short_name)');
        }
    } catch (idxErr) {
        console.error('Migration warning (teachers short_name unique index):', idxErr.message);
    }

    return { updated, total: rows?.length || 0 };
};
