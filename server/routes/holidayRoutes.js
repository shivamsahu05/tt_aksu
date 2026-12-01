import express from 'express';
import { protect, requireRole, departmentScope } from '../middlewares/authMiddleware.js';
import { uploadCSV } from '../middlewares/uploadMiddleware.js';
import {
    getHolidays,
    createHoliday,
    updateHoliday,
    deleteHoliday,
    checkHoliday,
    toggleHolidayStatus,
    bulkUploadHolidays,
    downloadHolidayTemplate
} from '../controllers/holidayController.js';

const router = express.Router();

router.use(protect);
router.use(departmentScope);

router.get('/', getHolidays);
router.get('/check', checkHoliday);

// Template download (GET - no file needed)
router.get('/download-template', downloadHolidayTemplate);

// Manage holidays (Admin & Department Admin)
router.post('/', requireRole('SUPER_ADMIN', 'DEPARTMENT_ADMIN'), createHoliday);
router.put('/:id', requireRole('SUPER_ADMIN', 'DEPARTMENT_ADMIN'), updateHoliday);
router.patch('/:id/toggle', requireRole('SUPER_ADMIN', 'DEPARTMENT_ADMIN'), toggleHolidayStatus);
router.delete('/:id', requireRole('SUPER_ADMIN', 'DEPARTMENT_ADMIN'), deleteHoliday);

// Bulk Upload
router.post('/bulk-upload', requireRole('SUPER_ADMIN', 'DEPARTMENT_ADMIN'), uploadCSV.single('file'), bulkUploadHolidays);

export default router;
