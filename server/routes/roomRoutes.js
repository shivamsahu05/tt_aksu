import express from 'express';
import { body } from 'express-validator';
import { getRooms, getBuildings, createRoom, updateRoom, toggleRoomStatus, deleteRoom, bulkUploadRooms, deleteRoomsByDepartment } from '../controllers/roomController.js';
import { protect, requireRole, departmentScope, hasPermission } from '../middlewares/authMiddleware.js';
import { uploadCSV } from '../middlewares/uploadMiddleware.js';

const router = express.Router();

// Validations
const validateRoom = [
    body('room_number').notEmpty().withMessage('Room number is required').trim(),
    body('capacity').optional({ nullable: true, checkFalsy: true }).isInt({ min: 0 }).withMessage('Capacity must be 0 or greater'),
    body('building').optional().trim(),
    body('floor').optional({ nullable: true, checkFalsy: true }).trim().isLength({ max: 20 }),
    body('is_lab').optional().isBoolean(),
    body('is_active').optional().isBoolean()
];

const validateRoomUpdate = [
    body('room_number').notEmpty().withMessage('Room number is required').trim(),
    body('capacity').optional({ nullable: true, checkFalsy: true }).isInt({ min: 0 }).withMessage('Capacity must be 0 or greater'),
    body('building').optional().trim(),
    body('floor').optional({ nullable: true, checkFalsy: true }).trim().isLength({ max: 20 }),
    body('is_lab').optional().isBoolean(),
    body('is_active').optional().isBoolean()
];

router.use(protect);
router.use(departmentScope);

router.get('/', getRooms);
router.get('/buildings', getBuildings);
router.post('/bulk', hasPermission('manage_rooms'), uploadCSV.single('file'), bulkUploadRooms);
router.post('/', hasPermission('manage_rooms'), validateRoom, createRoom);
router.post('/bulk-delete', requireRole('SUPER_ADMIN', 'DEPARTMENT_ADMIN'), deleteRoomsByDepartment);
router.patch('/:id/toggle-status', hasPermission('manage_rooms'), toggleRoomStatus);
router.put('/:id', hasPermission('manage_rooms'), validateRoomUpdate, updateRoom);
router.delete('/:id', requireRole('SUPER_ADMIN', 'DEPARTMENT_ADMIN'), deleteRoom);

export default router;
