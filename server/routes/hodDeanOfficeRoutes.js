import express from 'express';
import { body } from 'express-validator';
import {
    getHodDeanOffices,
    createHodDeanOffice,
    updateHodDeanOffice,
    deleteHodDeanOffice,
    bulkDeleteHodDeanOffices,
    bulkUploadHodDeanOffices,
    toggleHodDeanStatus
} from '../controllers/hodDeanOfficeController.js';
import { protect, requireRole } from '../middlewares/authMiddleware.js';
import { uploadCSV } from '../middlewares/uploadMiddleware.js';

const router = express.Router();

const validateOfficeRecord = [
    body('name').notEmpty().withMessage('Name is required').trim(),
    body('office_role').notEmpty().withMessage('Dean / HOD role is required').trim(),
    body('department_code').optional({ nullable: true }).trim(),
    body('designation').optional({ nullable: true }).trim(),
    body('intercom').optional({ nullable: true }).trim(),
    body('room_no').optional({ nullable: true }).trim(),
    body('building_name').optional({ nullable: true }).trim()
];

router.use(protect);
router.use(requireRole('SUPER_ADMIN'));

router.get('/', getHodDeanOffices);
router.post('/bulk', uploadCSV.single('file'), bulkUploadHodDeanOffices);
router.post('/bulk-delete', bulkDeleteHodDeanOffices);
router.post('/', validateOfficeRecord, createHodDeanOffice);
router.patch('/:id/toggle-status', toggleHodDeanStatus);
router.put('/:id', validateOfficeRecord, updateHodDeanOffice);
router.delete('/:id', deleteHodDeanOffice);

export default router;
