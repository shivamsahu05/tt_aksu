import express from 'express';
import { 
    getSettings, updateSettings, cleanupDuplicates, analyzeDuplicates, testSmtp, 
    getResetSessionPreview, resetSessionAssignments, triggerDailyNotifications,
    getSmsAnalytics, getSmsLogs, retrySmsLog, triggerPreClassAlerts, regenerateNs2ApiKey
} from '../controllers/settingsController.js';
import { protect, requireRole, departmentScope } from '../middlewares/authMiddleware.js';

const router = express.Router();

router.use(protect);
router.use(departmentScope);

router.get('/', getSettings); // Everyone can view
router.put('/', requireRole('SUPER_ADMIN'), updateSettings); // Only admin can update
router.post('/regenerate-ns2-key', requireRole('SUPER_ADMIN'), regenerateNs2ApiKey);
router.post('/test-smtp', requireRole('SUPER_ADMIN'), testSmtp);
router.get('/reset-session-preview', requireRole('SUPER_ADMIN'), getResetSessionPreview);
router.post('/reset-session-assignments', requireRole('SUPER_ADMIN'), resetSessionAssignments);
router.get('/analyze-duplicates', requireRole('SUPER_ADMIN'), analyzeDuplicates);
router.delete('/cleanup-duplicates', requireRole('SUPER_ADMIN'), cleanupDuplicates);
router.post('/trigger-daily-notifications', requireRole('SUPER_ADMIN'), triggerDailyNotifications);

// SMS Alert System & Analytics Routes
router.get('/sms-analytics', requireRole('SUPER_ADMIN', 'DEPARTMENT_ADMIN'), getSmsAnalytics);
router.get('/sms-logs', requireRole('SUPER_ADMIN', 'DEPARTMENT_ADMIN'), getSmsLogs);
router.post('/sms-logs/:id/retry', requireRole('SUPER_ADMIN'), retrySmsLog);
router.post('/trigger-pre-class-alerts', requireRole('SUPER_ADMIN', 'DEPARTMENT_ADMIN'), triggerPreClassAlerts);

export default router;
