import express from 'express';
import { body } from 'express-validator';
import { getBuildings, createBuilding, updateBuilding, deleteBuilding } from '../controllers/buildingController.js';
import { protect, requireRole } from '../middlewares/authMiddleware.js';

const router = express.Router();

const validateBuilding = [
    body('name')
        .notEmpty().withMessage('Building / Block name is required')
        .trim()
        .isLength({ max: 100 }).withMessage('Building / Block name must be 100 characters or less')
];

router.use(protect);

router.get('/', getBuildings);
router.post('/', requireRole('SUPER_ADMIN'), validateBuilding, createBuilding);
router.put('/:id', requireRole('SUPER_ADMIN'), validateBuilding, updateBuilding);
router.delete('/:id', requireRole('SUPER_ADMIN'), deleteBuilding);

export default router;
