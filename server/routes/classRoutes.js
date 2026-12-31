import express from 'express';
import { body } from 'express-validator';
import { getClasses, getAllSections, getClassById, createClass, updateClass, deleteClass, bulkUploadClasses, bulkBatchUploadClasses, bulkDeleteClasses, getAllSectionsWithRooms, saveRoomAllocations, updateSectionStrength, mergeSections, unmergeSections } from '../controllers/classController.js';
import { protect, requireRole, departmentScope, hasPermission } from '../middlewares/authMiddleware.js';
import { uploadCSV } from '../middlewares/uploadMiddleware.js';

const router = express.Router();

const validateClass = [
    body('department_id').isInt().withMessage('Department ID is required'),
    body('session_id').isInt().withMessage('Session ID is required'),
    body('program_name').notEmpty().withMessage('Program name is required').trim(),
    body('term_type').optional().isIn(['semester', 'yearly']).withMessage('Course system must be semester or yearly'),
    body('semester').optional({ nullable: true, checkFalsy: true }).isInt({ min: 1, max: 10 }).withMessage('Semester / Year must be between 1 and 10'),
    body('sections').isArray().withMessage('Sections must be an array').optional(),
    body('sections.*.section_name').notEmpty().withMessage('Section name is required'),
    body('sections.*.student_strength').isInt({ min: 0 }).withMessage('Strength must be positive').optional(),
    body('sections.*.home_room_id').optional({ nullable: true, checkFalsy: true }).isInt(),
    body('sections.*.batch_code').optional({ nullable: true, checkFalsy: true }).isString().trim(),
    body('sections.*.batch_name').optional({ nullable: true, checkFalsy: true }).isString().trim(),
    body('sections.*.batch_session').optional({ nullable: true, checkFalsy: true }).isString().trim(),
    body('sections.*.batch_start_date').optional({ nullable: true, checkFalsy: true }).isString().trim(),
    body('sections.*.batch_end_date').optional({ nullable: true, checkFalsy: true }).isString().trim(),
    body('sections.*.batch_capacity').optional({ nullable: true, checkFalsy: true }).isInt({ min: 0 }),
    body('sections.*.group_code').optional({ nullable: true, checkFalsy: true }).isString().trim(),
    body('sections.*.add_date').optional({ nullable: true, checkFalsy: true }).isString().trim(),
    body('sections.*.course_name').optional({ nullable: true, checkFalsy: true }).isString().trim(),
    body('sections.*.branch_name').optional({ nullable: true, checkFalsy: true }).isString().trim()
];

router.use(protect);
router.use(departmentScope);

router.get('/', getClasses);
router.get('/all-sections', getAllSections);
router.get('/sections-suggestions', getAllSectionsWithRooms);
router.post('/save-room-allocations', hasPermission('manage_classes', 'manage_room_allocator'), saveRoomAllocations);
router.get('/:id', getClassById);
router.post('/bulk-upload', hasPermission('manage_classes'), uploadCSV.single('file'), bulkUploadClasses);
router.post('/bulk-batch-upload', requireRole('SUPER_ADMIN'), uploadCSV.single('file'), bulkBatchUploadClasses);
router.post('/bulk-delete', requireRole('SUPER_ADMIN', 'DEPARTMENT_ADMIN'), bulkDeleteClasses);
router.post('/', hasPermission('manage_classes'), validateClass, createClass);
router.post('/merge-sections', hasPermission('manage_classes'), mergeSections);
router.post('/unmerge-sections', hasPermission('manage_classes'), unmergeSections);
router.put('/sections/:id/strength', hasPermission('manage_classes', 'manage_room_allocator'), updateSectionStrength);
router.put('/:id', hasPermission('manage_classes'), validateClass, updateClass);
router.delete('/:id', requireRole('SUPER_ADMIN', 'DEPARTMENT_ADMIN'), deleteClass);

export default router;
