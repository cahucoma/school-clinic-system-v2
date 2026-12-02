const express = require('express');
const router = express.Router();
const recordController = require('../controllers/recordController');
const { verifyToken, verifyRole } = require('../middleware/authMiddleware');

router.use((req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Pragma', 'no-cache');
    next();
});
router.use(verifyToken, verifyRole(['staff']));

router.post('/add', recordController.createRecord);
router.get('/students', recordController.searchStudents);
router.get('/students/:studentId', recordController.getStudentRecords);
router.put('/:recordId', recordController.updateRecord);

module.exports = router;
