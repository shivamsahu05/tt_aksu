import express from 'express';
import { body } from 'express-validator';
import { 
    getAllocations, 
    getAllocationMatrix,
    getAvailableSubjects, 
    getTeachersWorkload, 
    createAllocation, 
    updateAllocation, 
    toggleOnlineStatus,
    toggleCombinedBlock,
    deleteAllocation,
    bulkTemplate,
    bulkUpload,
    electivePreview,
    clearAllocations
} from '../controllers/allocationController.js';
import { protect, departmentScope, hasPermission } from '../middlewares/authMiddleware.js';
import { uploadCSV } from '../middlewares/uploadMiddleware.js';

const router = express.Router();

const validateAllocation = [
    body('section_id').isInt().withMessage('Section ID is required'),
    body('subject_id').isInt().withMessage('Subject ID is required'),
    body('teacher_id').isInt().withMessage('Teacher ID is required')
];

const validateUpdate = [
    body('teacher_id').isInt().withMessage('Teacher ID is required')
];

router.use(protect);
router.use(departmentScope);

router.get('/', getAllocations);
router.get('/matrix', getAllocationMatrix);
router.get('/bulk-template', bulkTemplate);
router.get('/elective-preview', electivePreview);
router.post('/bulk-upload', hasPermission('manage_allocations'), uploadCSV.single('file'), bulkUpload);
router.get('/available-subjects', getAvailableSubjects);
router.get('/teachers-workload', getTeachersWorkload);

router.post('/', hasPermission('manage_allocations'), validateAllocation, createAllocation);
router.put('/:id', hasPermission('manage_allocations'), validateUpdate, updateAllocation);
router.patch('/:id/toggle-online', hasPermission('manage_allocations', 'manage_timetable'), toggleOnlineStatus);
router.patch('/:id/combined-block', hasPermission('manage_allocations', 'manage_timetable'), toggleCombinedBlock);
router.delete('/clear/all', hasPermission('manage_allocations'), clearAllocations);
router.delete('/:id', hasPermission('manage_allocations'), deleteAllocation);

export default router;
