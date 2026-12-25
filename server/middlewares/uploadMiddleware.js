import multer from 'multer';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import db from '../config/db.js';
import { scanFilenameForThreats, inspectFileContentForThreats } from '../utils/fileSecurityScanner.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Always anchor uploads inside server/public/uploads regardless of process.cwd()
export const UPLOADS_BASE_DIR = path.resolve(__dirname, '../public/uploads');

// Helper to ensure directory exists
const ensureDirExists = (dirPath) => {
    if (!fs.existsSync(dirPath)) {
        fs.mkdirSync(dirPath, { recursive: true });
    }
};

// Set storage engine
const storage = multer.diskStorage({
    destination: function (req, file, cb) {
        const dir = path.join(UPLOADS_BASE_DIR, 'teachers');
        ensureDirExists(dir);
        cb(null, dir);
    },
    filename: function (req, file, cb) {
        cb(null, `teacher-${Date.now()}${path.extname(file.originalname)}`);
    }
});

// Check file type
function checkFileType(file, cb) {
    const secCheck = scanFilenameForThreats(file.originalname);
    if (secCheck.isSuspicious) {
        return cb(new Error(`Security block: ${secCheck.warnings.join('; ')}`));
    }
    const filetypes = /jpeg|jpg|png|webp/;
    const extname = filetypes.test(path.extname(file.originalname).toLowerCase());
    const mimetype = filetypes.test(file.mimetype);

    if (mimetype && extname) {
        return cb(null, true);
    } else {
        cb(new Error('Images only (jpeg, jpg, png, webp)!'));
    }
}

export const uploadTeacherPhoto = multer({
    storage,
    limits: { fileSize: 2 * 1024 * 1024 }, // 2MB limit
    fileFilter: function (req, file, cb) {
        checkFileType(file, cb);
    }
});

// CSV Upload Middleware for bulk operations
const csvStorage = multer.diskStorage({
    destination: function (req, file, cb) {
        const dir = path.join(UPLOADS_BASE_DIR, 'temp');
        ensureDirExists(dir);
        cb(null, dir);
    },
    filename: function (req, file, cb) {
        cb(null, `bulk-${Date.now()}${path.extname(file.originalname)}`);
    }
});

export const uploadCSV = multer({
    storage: csvStorage,
    limits: { fileSize: 5 * 1024 * 1024 }, // 5MB limit
    fileFilter: function (req, file, cb) {
        const ext = path.extname(file.originalname).toLowerCase();
        const allowedExts = ['.csv', '.xlsx', '.xls'];
        const allowedMimeTypes = [
            'text/csv',
            'application/csv',
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            'application/vnd.ms-excel',
            'application/octet-stream'
        ];

        const secCheck = scanFilenameForThreats(file.originalname);
        if (secCheck.isSuspicious) {
            return cb(new Error(`Security block: ${secCheck.warnings.join('; ')}`));
        }

        if (allowedExts.includes(ext) && allowedMimeTypes.includes(file.mimetype)) {
            return cb(null, true);
        } else if (allowedExts.includes(ext) && !file.mimetype) {
            return cb(null, true);
        } else {
            cb(new Error('Only valid CSV and Excel (.xlsx, .xls) files are allowed!'));
        }
    }
});

// Helper to archive uploaded bulk files & persist backup in both server disk and MySQL
export const archiveUploadedFile = (req, type) => {
    if (!req.file || !fs.existsSync(req.file.path)) return;
    try {
        const safeType = String(type || 'misc').replace(/[^a-zA-Z0-9_-]/g, '');
        const date = new Date();
        const pad = (n) => n.toString().padStart(2, '0');
        const day = pad(date.getDate());
        const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
        const month = months[date.getMonth()];
        const year = date.getFullYear().toString().substring(2);

        let hours = date.getHours();
        const ampm = hours >= 12 ? 'pm' : 'am';
        hours = hours % 12;
        hours = hours ? hours : 12;
        const hour = pad(hours);
        const min = pad(date.getMinutes());
        const sec = pad(date.getSeconds());

        const dateStr = `${day}_${month}_${year}_${hour}-${min}-${sec}_${ampm}`;

        const effectiveDeptId = req.departmentId || req.user?.department_id || null;
        let deptStr = 'admin';
        if (req.user && req.user.role !== 'SUPER_ADMIN' && effectiveDeptId) {
            deptStr = `dept-${effectiveDeptId}`;
        }

        const ext = (path.extname(req.file.originalname) || '.xlsx').toLowerCase();
        const actorSuffix = req.user?.id ? `_u${req.user.id}` : '';
        const fileName = `${safeType}_upload_${deptStr}${actorSuffix}_${dateStr}${ext}`;

        const dir = path.join(UPLOADS_BASE_DIR, 'history', safeType);
        ensureDirExists(dir);

        const newPath = path.join(dir, fileName);
        try {
            fs.renameSync(req.file.path, newPath);
        } catch {
            fs.copyFileSync(req.file.path, newPath);
            fs.unlinkSync(req.file.path);
        }

        const fileSize = fs.existsSync(newPath) ? fs.statSync(newPath).size : (req.file.size || 0);
        const relativePath = `${safeType}/${fileName}`;
        const status = safeType.endsWith('_error') ? 'error' : 'success';
        const baseCategory = safeType.replace(/_error$/, '');
        const originalName = path.basename(req.file.originalname || fileName).slice(0, 255);

        // Only store file bytes into DB if file passes threat inspection
        let fileBuffer = null;
        const scan = inspectFileContentForThreats(newPath);
        if (!scan.isSuspicious && fileSize > 0 && fileSize <= 5 * 1024 * 1024) {
            try {
                fileBuffer = fs.readFileSync(newPath);
            } catch {
                fileBuffer = null;
            }
        }

        // Fire-and-forget DB history log (includes LONGBLOB backup so Hostinger redeploys never lose uploads)
        (async () => {
            try {
                let deptName = null;
                let deptCode = null;
                if (effectiveDeptId && req.user?.role !== 'SUPER_ADMIN') {
                    const [dRows] = await db.query('SELECT name, short_code FROM departments WHERE id = ? LIMIT 1', [effectiveDeptId]);
                    if (dRows.length > 0) {
                        deptName = dRows[0].name;
                        deptCode = dRows[0].short_code;
                    }
                } else if (req.user?.role === 'SUPER_ADMIN') {
                    deptName = 'Super Admin';
                    deptCode = 'ADMIN';
                }

                const insertParams = [
                    baseCategory,
                    status,
                    originalName,
                    fileName,
                    relativePath,
                    fileSize,
                    req.file.mimetype || null,
                    fileBuffer,
                    req.user?.id || null,
                    req.user?.username || req.user?.name || null,
                    req.user?.role || null,
                    effectiveDeptId ? Number(effectiveDeptId) : null,
                    deptName,
                    deptCode,
                ];

                try {
                    await db.query(
                        `INSERT INTO uploaded_files_history
                         (category, status, original_name, stored_name, relative_path, file_size, mime_type, file_data,
                          uploaded_by, uploaded_by_username, uploaded_by_role, department_id, department_name, department_code)
                         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                        insertParams
                    );
                } catch (blobErr) {
                    // Fallback: store metadata without blob if packet size limit hit or column not yet patched
                    await db.query(
                        `INSERT INTO uploaded_files_history
                         (category, status, original_name, stored_name, relative_path, file_size, mime_type,
                          uploaded_by, uploaded_by_username, uploaded_by_role, department_id, department_name, department_code)
                         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                        [
                            baseCategory, status, originalName, fileName, relativePath, fileSize,
                            req.file.mimetype || null, req.user?.id || null,
                            req.user?.username || req.user?.name || null, req.user?.role || null,
                            effectiveDeptId ? Number(effectiveDeptId) : null, deptName, deptCode,
                        ]
                    );
                    console.warn('Stored uploaded file metadata without blob:', blobErr.message);
                }
            } catch (dbErr) {
                console.error('Error logging uploaded file history:', dbErr.message);
            }
        })();
    } catch (error) {
        console.error("Error archiving file:", error);
        if (fs.existsSync(req.file.path)) {
            try { fs.unlinkSync(req.file.path); } catch (e) { }
        }
    }
};
