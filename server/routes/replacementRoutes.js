import express from 'express';
import { getReplacements, suggestSubstitutes, getDailySuggestions, assignReplacement, updateReplacementStatus, deleteReplacement, deleteDailyReplacements } from '../controllers/replacementController.js';
import { protect, departmentScope, hasPermission } from '../middlewares/authMiddleware.js';

const router = express.Router();

router.use(protect);
router.use(departmentScope);

router.get('/', getReplacements);
router.get('/suggestions', hasPermission('manage_daily_timetable', 'manage_timetable', 'manage_leaves'), suggestSubstitutes);
router.get('/daily-suggestions', hasPermission('manage_daily_timetable', 'manage_timetable', 'manage_leaves'), getDailySuggestions);
router.post('/', hasPermission('manage_daily_timetable', 'manage_timetable', 'manage_leaves'), assignReplacement);
router.put('/:id/status', hasPermission('manage_daily_timetable', 'manage_timetable', 'manage_leaves'), updateReplacementStatus);
router.delete('/daily/all', hasPermission('manage_daily_timetable', 'manage_timetable', 'manage_leaves'), deleteDailyReplacements);
router.delete('/:id', hasPermission('manage_daily_timetable', 'manage_timetable', 'manage_leaves'), deleteReplacement);

export default router;
