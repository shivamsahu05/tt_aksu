import express from 'express';
import { authenticateNs2, getNs2Batches, getNs2Timetable } from '../controllers/ns2Controller.js';

const router = express.Router();

router.use(authenticateNs2);

router.get('/batches', getNs2Batches);
router.get('/timetable', getNs2Timetable);
router.get('/timetable/:batchCode', getNs2Timetable);

export default router;
