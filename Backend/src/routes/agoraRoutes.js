const express = require('express');
const router = express.Router();
const agoraController = require('../controllers/agoraController');
const { protect } = require('../middleware/authMiddleware');

router.get('/token', protect, agoraController.generateToken);

module.exports = router;
