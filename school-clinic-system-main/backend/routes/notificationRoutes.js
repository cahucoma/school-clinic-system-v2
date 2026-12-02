const express = require('express');
const router = express.Router();
const notificationController = require('../controllers/notificationController');
const { verifyToken, verifyRole } = require('../middleware/authMiddleware');

router.use((req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Pragma', 'no-cache');
    next();
});
router.use(verifyToken, verifyRole(['student', 'staff', 'admin']));

router.get('/me', notificationController.getNotifications);
router.post('/me/read-all', notificationController.markAllAsRead);
router.put('/:id/read', notificationController.markAsRead);

module.exports = router;
