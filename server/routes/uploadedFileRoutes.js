import express from 'express';
import {
    getUploadedFiles,
    previewUploadedFile,
    downloadUploadedFile,
    deleteThreatFile,
} from '../controllers/uploadedFileController.js';
import { protect, requireRole } from '../middlewares/authMiddleware.js';

const router = express.Router();

router.use(protect);
router.use(requireRole('SUPER_ADMIN'));

router.get('/', getUploadedFiles);
router.get('/preview', previewUploadedFile);
router.get('/download', downloadUploadedFile);
router.delete('/threat', deleteThreatFile);

export default router;
