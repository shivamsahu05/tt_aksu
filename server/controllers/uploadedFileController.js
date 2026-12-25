import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import * as xlsx from 'xlsx';
import db from '../config/db.js';
import {
    ALLOWED_SPREADSHEET_EXTS,
    inspectFileContentForThreats,
    scanUploadsTreeForThreats,
} from '../utils/fileSecurityScanner.js';

xlsx.set_fs(fs);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const UPLOADS_DIR = path.resolve(__dirname, '../public/uploads');
const HISTORY_DIR = path.resolve(UPLOADS_DIR, 'history');

const CATEGORY_LABELS = {
    teachers: 'Teachers',
    subjects: 'Subjects',
    classes: 'Classes & Sections',
    class_batches: 'Class Batches',
    rooms: 'Rooms & Labs',
    allocations: 'Allocations',
    users: 'Users & Roles',
    hod_dean_offices: 'HOD / Dean Offices',
    holidays: 'Holidays',
};

const getCategoryLabel = (cat) => {
    const clean = String(cat || 'misc').replace(/_error$/, '');
    return CATEGORY_LABELS[clean] || clean.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
};

/**
 * Recursively walks public/uploads/history returning only validated Excel/CSV files.
 */
const scanHistoryDiskFiles = () => {
    const results = [];
    if (!fs.existsSync(HISTORY_DIR)) return results;

    const rootReal = fs.realpathSync(HISTORY_DIR);

    const walk = (currentDir, relDir) => {
        const entries = fs.readdirSync(currentDir, { withFileTypes: true });
        for (const entry of entries) {
            if (entry.name.startsWith('.')) continue;
            const fullPath = path.join(currentDir, entry.name);
            let realEntryPath;
            try {
                realEntryPath = fs.realpathSync(fullPath);
            } catch {
                continue;
            }
            if (!realEntryPath.startsWith(rootReal + path.sep)) continue;

            const relPath = relDir ? `${relDir}/${entry.name}` : entry.name;
            if (entry.isDirectory()) {
                walk(fullPath, relPath);
            } else if (entry.isFile()) {
                const ext = path.extname(entry.name).toLowerCase();
                if (!ALLOWED_SPREADSHEET_EXTS.has(ext)) continue;
                const stat = fs.statSync(fullPath);
                const scan = inspectFileContentForThreats(realEntryPath);
                results.push({
                    relative_path: relPath.replace(/\\/g, '/'),
                    full_path: realEntryPath,
                    stored_name: entry.name,
                    folder: (relDir.split('/')[0] || 'misc'),
                    ext: ext.replace('.', '').toUpperCase(),
                    file_size: stat.size,
                    mtime: stat.mtime,
                    security: scan,
                });
            }
        }
    };

    walk(HISTORY_DIR, '');
    return results;
};

const parseLegacyFilenameMeta = (fileEntry, deptMap) => {
    const folder = fileEntry.folder || 'misc';
    const isError = folder.endsWith('_error');
    const category = folder.replace(/_error$/, '');
    const match = fileEntry.stored_name.match(/_upload_(admin|dept-(\d+))_/i);

    let department_id = null;
    let department_name = 'Super Admin';
    let department_code = 'ADMIN';
    let uploaded_by_role = 'SUPER_ADMIN';

    if (match && match[2]) {
        department_id = parseInt(match[2], 10);
        const dept = deptMap.get(department_id);
        department_name = dept ? dept.name : `Department #${department_id}`;
        department_code = dept ? (dept.short_code || dept.name) : `DEPT-${department_id}`;
        uploaded_by_role = 'DEPARTMENT_ADMIN';
    } else if (!match) {
        department_name = 'Server Archive';
        department_code = 'ARCHIVE';
        uploaded_by_role = null;
    }

    return {
        id: `disk:${fileEntry.relative_path}`,
        category,
        category_label: getCategoryLabel(category),
        status: isError ? 'error' : 'success',
        original_name: fileEntry.stored_name,
        stored_name: fileEntry.stored_name,
        relative_path: fileEntry.relative_path,
        ext: fileEntry.ext,
        file_size: fileEntry.file_size,
        uploaded_by: null,
        uploaded_by_username: null,
        uploaded_by_role,
        department_id,
        department_name,
        department_code,
        created_at: fileEntry.mtime.toISOString(),
        file_exists: true,
        is_legacy: true,
        security: fileEntry.security || { isSuspicious: false, warnings: [] },
    };
};

// Strictly resolves and validates a relative path inside a root directory against traversal/symlinks
const resolveSafeFileWithin = (rootDir, requestedRelPath, { allowAnyExt = false } = {}) => {
    if (!requestedRelPath || typeof requestedRelPath !== 'string' || requestedRelPath.includes('\0')) {
        return { error: 'Invalid file path parameter.' };
    }
    const normalized = requestedRelPath.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!normalized || normalized.includes('..') || normalized.split('/').some(seg => seg === '.gitkeep' || seg === '.' || seg === '..')) {
        return { error: 'Invalid or forbidden file path.' };
    }

    const ext = path.extname(normalized).toLowerCase();
    if (!allowAnyExt && !ALLOWED_SPREADSHEET_EXTS.has(ext)) {
        return { error: 'Only Excel (.xlsx, .xls) and CSV (.csv) backup files are permitted here.' };
    }

    if (!fs.existsSync(rootDir)) {
        return { error: 'Directory does not exist.' };
    }

    const rootReal = fs.realpathSync(rootDir);
    const candidate = path.resolve(rootReal, normalized);
    if (!candidate.startsWith(rootReal + path.sep)) {
        return { error: 'Access denied: path outside allowed directory.' };
    }
    if (!fs.existsSync(candidate)) {
        return { error: 'File not found on disk.' };
    }

    const realFile = fs.realpathSync(candidate);
    if (!realFile.startsWith(rootReal + path.sep)) {
        return { error: 'Access denied: invalid file location.' };
    }

    const stat = fs.statSync(realFile);
    if (!stat.isFile()) {
        return { error: 'Target is not a regular file.' };
    }

    return { fullPath: realFile, relativePath: normalized, ext, size: stat.size };
};

// @route   GET /api/uploaded-files (SUPER_ADMIN only)
export const getUploadedFiles = async (req, res, next) => {
    try {
        const { category, status, department_id, search, from_date, to_date, limit } = req.query;

        const [depts] = await db.query('SELECT id, name, short_code FROM departments ORDER BY name ASC');
        const deptMap = new Map(depts.map(d => [Number(d.id), d]));

        let dbRows = [];
        try {
            const [rows] = await db.query(`
                SELECT f.*, u.username as live_username, u.role as live_role
                FROM uploaded_files_history f
                LEFT JOIN users u ON f.uploaded_by = u.id
                ORDER BY f.created_at DESC
            `);
            dbRows = rows;
        } catch (err) {
            console.warn('uploaded_files_history query skipped:', err.message);
        }

        const diskFiles = scanHistoryDiskFiles();
        const diskMap = new Map(diskFiles.map(d => [d.relative_path, d]));
        const matchedDiskPaths = new Set();

        const combined = [];

        for (const r of dbRows) {
            const rel = String(r.relative_path || '').replace(/\\/g, '/');
            const diskMatch = diskMap.get(rel);
            if (diskMatch) matchedDiskPaths.add(rel);

            const ext = path.extname(r.stored_name || rel).toLowerCase();
            if (!ALLOWED_SPREADSHEET_EXTS.has(ext)) continue;

            const dObj = r.department_id ? deptMap.get(Number(r.department_id)) : null;
            combined.push({
                id: r.id,
                category: r.category,
                category_label: getCategoryLabel(r.category),
                status: r.status || 'success',
                original_name: r.original_name || r.stored_name,
                stored_name: r.stored_name,
                relative_path: rel,
                ext: ext.replace('.', '').toUpperCase(),
                file_size: diskMatch ? diskMatch.file_size : Number(r.file_size || 0),
                uploaded_by: r.uploaded_by,
                uploaded_by_username: r.live_username || r.uploaded_by_username || null,
                uploaded_by_role: r.live_role || r.uploaded_by_role || null,
                department_id: r.department_id,
                department_name: dObj ? dObj.name : (r.department_name || (r.uploaded_by_role === 'SUPER_ADMIN' ? 'Super Admin' : null)),
                department_code: dObj ? (dObj.short_code || dObj.name) : (r.department_code || (r.uploaded_by_role === 'SUPER_ADMIN' ? 'ADMIN' : null)),
                created_at: r.created_at,
                file_exists: Boolean(diskMatch),
                is_legacy: false,
                security: diskMatch?.security || { isSuspicious: false, warnings: [] },
            });
        }

        for (const diskFile of diskFiles) {
            if (!matchedDiskPaths.has(diskFile.relative_path)) {
                combined.push(parseLegacyFilenameMeta(diskFile, deptMap));
            }
        }

        combined.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

        // Deep security scan across the entire server uploads directory for unauthorized (.php, .exe, .sh, etc.) or disguised files
        const securityAlerts = scanUploadsTreeForThreats(UPLOADS_DIR);

        const availableCategories = Array.from(new Set(combined.map(item => item.category))).sort();
        const stats = {
            total_files: combined.length,
            available_files: combined.filter(f => f.file_exists).length,
            success_count: combined.filter(f => f.status === 'success').length,
            error_count: combined.filter(f => f.status === 'error').length,
            total_bytes: combined.reduce((acc, f) => acc + (f.file_exists ? Number(f.file_size || 0) : 0), 0),
            threat_count: securityAlerts.length,
        };

        let filtered = combined;
        if (category && category !== 'all') {
            filtered = filtered.filter(f => f.category === category);
        }
        if (status && status !== 'all') {
            filtered = filtered.filter(f => f.status === status);
        }
        if (department_id && department_id !== 'all') {
            if (department_id === 'admin') {
                filtered = filtered.filter(f => !f.department_id && f.uploaded_by_role === 'SUPER_ADMIN');
            } else {
                filtered = filtered.filter(f => String(f.department_id || '') === String(department_id));
            }
        }
        if (from_date) {
            const startTs = new Date(`${from_date}T00:00:00`).getTime();
            if (!isNaN(startTs)) {
                filtered = filtered.filter(f => new Date(f.created_at).getTime() >= startTs);
            }
        }
        if (to_date) {
            const endTs = new Date(`${to_date}T23:59:59.999`).getTime();
            if (!isNaN(endTs)) {
                filtered = filtered.filter(f => new Date(f.created_at).getTime() <= endTs);
            }
        }
        if (search && String(search).trim()) {
            const q = String(search).trim().toLowerCase();
            filtered = filtered.filter(f =>
                (f.original_name || '').toLowerCase().includes(q) ||
                (f.stored_name || '').toLowerCase().includes(q) ||
                (f.category_label || '').toLowerCase().includes(q) ||
                (f.uploaded_by_username || '').toLowerCase().includes(q) ||
                (f.department_name || '').toLowerCase().includes(q) ||
                (f.department_code || '').toLowerCase().includes(q)
            );
        }

        const totalFiltered = filtered.length;
        const maxRows = limit ? parseInt(limit, 10) : 0;
        if (maxRows > 0 && filtered.length > maxRows) {
            filtered = filtered.slice(0, maxRows);
        }

        res.json({
            success: true,
            data: filtered,
            total_filtered: totalFiltered,
            stats,
            security_alerts: securityAlerts,
            categories: availableCategories.map(c => ({ id: c, label: getCategoryLabel(c) })),
            departments: depts,
        });
    } catch (error) {
        next(error);
    }
};

// @route   GET /api/uploaded-files/preview?path=... (SUPER_ADMIN only)
export const previewUploadedFile = async (req, res, next) => {
    try {
        const relPath = req.query.path;
        const resolved = resolveSafeFileWithin(HISTORY_DIR, relPath);
        if (resolved.error) {
            return res.status(400).json({ success: false, message: resolved.error });
        }

        const scan = inspectFileContentForThreats(resolved.fullPath);
        if (scan.isSuspicious) {
            return res.status(403).json({
                success: false,
                security_blocked: true,
                warnings: scan.warnings,
                message: `Security Alert: Preview blocked because suspicious payload was detected (${scan.warnings.join('; ')}).`,
            });
        }

        const MAX_ROWS = 100;
        const MAX_COLS = 50;

        const workbook = xlsx.readFile(resolved.fullPath, { cellDates: true, raw: false });
        const sheets = (workbook.SheetNames || []).slice(0, 10).map((sheetName) => {
            const ws = workbook.Sheets[sheetName];
            const matrix = xlsx.utils.sheet_to_json(ws, { header: 1, defval: '' });
            const totalRows = matrix.length;
            const totalCols = matrix.reduce((m, row) => Math.max(m, Array.isArray(row) ? row.length : 0), 0);
            const slicedRows = matrix.slice(0, MAX_ROWS).map((row) =>
                (Array.isArray(row) ? row.slice(0, MAX_COLS) : []).map((cell) => {
                    if (cell instanceof Date) return cell.toLocaleDateString('en-IN');
                    return String(cell ?? '');
                })
            );
            return {
                name: sheetName,
                total_rows: totalRows,
                total_cols: totalCols,
                truncated: totalRows > MAX_ROWS || totalCols > MAX_COLS,
                rows: slicedRows,
            };
        });

        let originalName = path.basename(resolved.fullPath);
        try {
            const [rows] = await db.query(
                'SELECT original_name FROM uploaded_files_history WHERE relative_path = ? LIMIT 1',
                [resolved.relativePath]
            );
            if (rows.length > 0 && rows[0].original_name) {
                originalName = path.basename(rows[0].original_name);
            }
        } catch {
            // fallback
        }

        res.json({
            success: true,
            file_name: originalName,
            stored_name: path.basename(resolved.fullPath),
            ext: resolved.ext.replace('.', '').toUpperCase(),
            file_size: resolved.size,
            sheets,
        });
    } catch (error) {
        next(error);
    }
};

// @route   GET /api/uploaded-files/download?path=... (SUPER_ADMIN only)
export const downloadUploadedFile = async (req, res, next) => {
    try {
        const relPath = req.query.path;
        const resolved = resolveSafeFileWithin(HISTORY_DIR, relPath);
        if (resolved.error) {
            return res.status(400).json({ success: false, message: resolved.error });
        }

        const scan = inspectFileContentForThreats(resolved.fullPath);
        if (scan.isSuspicious) {
            return res.status(403).json({
                success: false,
                security_blocked: true,
                warnings: scan.warnings,
                message: `Security Alert: Download blocked! Suspicious threat detected: ${scan.warnings.join('; ')}`,
            });
        }

        let downloadName = path.basename(resolved.fullPath);
        try {
            const [rows] = await db.query(
                'SELECT original_name FROM uploaded_files_history WHERE relative_path = ? LIMIT 1',
                [resolved.relativePath]
            );
            if (rows.length > 0 && rows[0].original_name) {
                downloadName = path.basename(rows[0].original_name);
            }
        } catch {
            // fallback to stored filename
        }

        try {
            const ipAddress = req.ip || req.connection?.remoteAddress || null;
            await db.query(
                `INSERT INTO audit_logs (user_id, action, table_name, new_value, ip_address) VALUES (?, ?, ?, ?, ?)`,
                [req.user.id, 'download_backup_file', 'uploaded_files_history', JSON.stringify({ relative_path: resolved.relativePath, download_name: downloadName }), ipAddress]
            );
        } catch (auditErr) {
            console.error('Failed to audit backup download:', auditErr.message);
        }

        res.setHeader('X-Content-Type-Options', 'nosniff');
        return res.download(resolved.fullPath, downloadName);
    } catch (error) {
        next(error);
    }
};

// @route   DELETE /api/uploaded-files/threat?path=... (SUPER_ADMIN only)
// Deletes ONLY files flagged by the security scanner inside public/uploads/
export const deleteThreatFile = async (req, res, next) => {
    try {
        const relPath = req.query.path;
        const resolved = resolveSafeFileWithin(UPLOADS_DIR, relPath, { allowAnyExt: true });
        if (resolved.error) {
            return res.status(400).json({ success: false, message: resolved.error });
        }

        const currentThreats = scanUploadsTreeForThreats(UPLOADS_DIR);
        const match = currentThreats.find(t => t.relative_path === resolved.relativePath);
        if (!match) {
            return res.status(403).json({
                success: false,
                message: 'Only security-flagged or unauthorized files can be removed via threat quarantine.',
            });
        }

        fs.unlinkSync(resolved.fullPath);

        try {
            const ipAddress = req.ip || req.connection?.remoteAddress || null;
            await db.query(
                `INSERT INTO audit_logs (user_id, action, table_name, new_value, ip_address) VALUES (?, ?, ?, ?, ?)`,
                [req.user.id, 'delete_threat_file', 'uploaded_files_history', JSON.stringify({ relative_path: resolved.relativePath, reasons: match.reasons }), ipAddress]
            );
        } catch {
            // non-blocking
        }

        res.json({ success: true, message: `Threat file "${path.basename(resolved.fullPath)}" deleted from server.` });
    } catch (error) {
        next(error);
    }
};
