const express = require('express');
const router = express.Router();
const studentController = require('../controllers/studentController');
const { verifyToken, verifyRole } = require('../middleware/authMiddleware');

router.get('/me', verifyToken, verifyRole(['student']), studentController.getProfile);
router.put('/me', verifyToken, verifyRole(['student']), studentController.updateProfile);
router.get('/:id', verifyToken, verifyRole(['student']), studentController.getOwnProfileById);
router.put('/:id', verifyToken, verifyRole(['student']), studentController.updateOwnProfileById);

module.exports = router;
