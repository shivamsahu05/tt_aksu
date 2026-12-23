import express from 'express';
import { 
    generateTimetable, 
    analyzePreGeneration,
    validateMove, 
    getTimetable, 
    updateTimetableSlot, 
    deleteTimetableSlot,
    getTimetableSchema,
    createTimetableSlot,
    swapTimetableSlots,
    getDailyTimetable,
    getUnassignedWorkloads,
    getSlotSuggestions,
    getSlotOccupancy,
    exportAllTimetableData,
    getTimetableHistory,
    regenerateDailyTimetable,
    getDailyRegenerationHistory,
    toggleHiddenSlot,
    getGapAnalysis,
    cancelGeneration,
    activateTimetableHistory,
    deactivateTimetableHistory,
    getGenerationStatus,
    getGenerationPermissions,
    setLeadTimetableHod,
    grantRegeneratePermission
} from '../controllers/timetableController.js';
import { protect, requireRole, departmentScope, hasPermission } from '../middlewares/authMiddleware.js';

const router = express.Router();

router.use(protect);
router.use(departmentScope);

router.get('/schema', getTimetableSchema);
router.get('/daily', getDailyTimetable);
router.get('/daily-history', getDailyRegenerationHistory);
router.get('/unassigned', getUnassignedWorkloads);
router.get('/suggestions', getSlotSuggestions);
router.get('/occupancy', getSlotOccupancy);
router.get('/export-all-data', requireRole('SUPER_ADMIN'), exportAllTimetableData);
router.get('/gap-analysis', getGapAnalysis);
router.get('/history', getTimetableHistory);
router.get('/generation-status', getGenerationStatus);
router.get('/generation-permissions', hasPermission('manage_timetable'), getGenerationPermissions);
router.post('/lead-hod', requireRole('SUPER_ADMIN'), setLeadTimetableHod);
router.post('/grant-regenerate', hasPermission('manage_timetable'), grantRegeneratePermission);
router.get('/', getTimetable);
router.post('/', hasPermission('manage_timetable'), createTimetableSlot);
router.post('/generate', hasPermission('manage_timetable'), generateTimetable);
router.post('/analyze-pre-generation', hasPermission('manage_timetable'), analyzePreGeneration);
router.post('/regenerate-daily', hasPermission('manage_daily_timetable', 'manage_timetable'), regenerateDailyTimetable);
router.post('/validate', hasPermission('manage_timetable', 'manage_daily_timetable'), validateMove);
router.post('/swap', hasPermission('manage_timetable', 'manage_daily_timetable'), swapTimetableSlots);
router.put('/:id', hasPermission('manage_timetable', 'manage_daily_timetable'), updateTimetableSlot);
router.patch('/:id/toggle-hidden', hasPermission('manage_timetable'), toggleHiddenSlot);
router.delete('/:id', hasPermission('manage_timetable', 'manage_daily_timetable'), deleteTimetableSlot);
router.post('/cancel', hasPermission('manage_timetable'), cancelGeneration);
router.post('/activate/:batch_id', hasPermission('manage_timetable'), activateTimetableHistory);
router.post('/deactivate/:batch_id', hasPermission('manage_timetable'), deactivateTimetableHistory);

export default router;
