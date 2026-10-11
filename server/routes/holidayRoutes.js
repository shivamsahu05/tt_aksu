import express from 'express';
import { protect, requireRole, departmentScope } from '../middlewares/authMiddleware.js';
import {
    getHolidays,
    createHoliday,
    updateHoliday,
    deleteHoliday,
    checkHoliday
} from '../controllers/holidayController.js';

const router = express.Router();

router.use(protect);
router.use(departmentScope);

router.get('/', getHolidays);
router.get('/check', checkHoliday);

// Manage holidays (Admin & Department Admin)
router.post('/', requireRole('SUPER_ADMIN', 'DEPARTMENT_ADMIN'), createHoliday);
router.put('/:id', requireRole('SUPER_ADMIN', 'DEPARTMENT_ADMIN'), updateHoliday);
router.delete('/:id', requireRole('SUPER_ADMIN', 'DEPARTMENT_ADMIN'), deleteHoliday);

export default router;
