const express = require('express');
const router = express.Router();
const authController = require('../controllers/authController');
const { verifyToken } = require('../middleware/authMiddleware');
const { loginRateLimiter, registrationRateLimiter } = require('../middleware/authRateLimit');

router.post('/register', registrationRateLimiter, authController.register);
router.post('/login', loginRateLimiter, authController.login);
router.get('/csrf', authController.csrfToken);
router.get('/me', verifyToken, authController.getCurrentUser);
router.post('/logout', authController.logout);
router.put('/change-password', verifyToken, authController.changePassword);

module.exports = router;
