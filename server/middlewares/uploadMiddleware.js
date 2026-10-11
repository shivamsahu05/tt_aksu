import multer from 'multer';
import path from 'path';
import fs from 'fs';

// Helper to ensure directory exists
const ensureDirExists = (dirPath) => {
    if (!fs.existsSync(dirPath)) {
        fs.mkdirSync(dirPath, { recursive: true });
    }
};

// Set storage engine
const storage = multer.diskStorage({
    destination: function (req, file, cb) {
        const dir = 'public/uploads/teachers/';
        ensureDirExists(dir);
        cb(null, dir);
    },
    filename: function (req, file, cb) {
        cb(null, `teacher-${Date.now()}${path.extname(file.originalname)}`);
    }
});

// Check file type
function checkFileType(file, cb) {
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
        const dir = 'public/uploads/temp/';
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
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            'application/vnd.ms-excel'
        ];

        if (allowedMimeTypes.includes(file.mimetype) || allowedExts.includes(ext)) {
            return cb(null, true);
        } else {
            cb(new Error('Only CSV and Excel (.xlsx, .xls) files are allowed!'));
        }
    }
});

// Helper to archive uploaded bulk files
export const archiveUploadedFile = (req, type) => {
    if (!req.file || !fs.existsSync(req.file.path)) return;
    try {
        const date = new Date();
        const pad = (n) => n.toString().padStart(2, '0');
        const day = pad(date.getDate());
        const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
        const month = months[date.getMonth()];
        const year = date.getFullYear().toString().substring(2);

        let hours = date.getHours();
        const ampm = hours >= 12 ? 'pm' : 'am';
        hours = hours % 12;
        hours = hours ? hours : 12; // the hour '0' should be '12'
        const hour = pad(hours);
        const min = pad(date.getMinutes());

        const dateStr = `${day}_${month}_${year}_${hour}-${min}_${ampm}`;

        let deptStr = 'admin';
        if (req.user && req.user.role === 'DEPARTMENT_ADMIN' && req.user.department_id) {
            deptStr = `dept-${req.user.department_id}`;
        }

        const ext = path.extname(req.file.originalname) || '.xlsx';
        const fileName = `${type}_upload_${deptStr}_${dateStr}${ext}`;

        const dir = path.join('public', 'uploads', 'history', type);
        ensureDirExists(dir);

        const newPath = path.join(dir, fileName);
        fs.renameSync(req.file.path, newPath);
    } catch (error) {
        console.error("Error archiving file:", error);
        // Fallback cleanup
        if (fs.existsSync(req.file.path)) {
            try { fs.unlinkSync(req.file.path); } catch (e) { }
        }
    }
};
