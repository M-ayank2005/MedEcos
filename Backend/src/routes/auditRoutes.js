const express = require('express');
const router = express.Router();
const { protect, authorize } = require('../middleware/authMiddleware');
const AuditLog = require('../models/AuditLog');

// Patient views immutable audit timeline ("Who Accessed My Records")
router.get('/my', protect, authorize('Patient'), async (req, res) => {
    try {
        const page = Math.max(1, parseInt(req.query.page || '1', 10));
        const limit = Math.min(100, Math.max(1, parseInt(req.query.limit || '50', 10)));
        const skip = (page - 1) * limit;

        const [logs, total] = await Promise.all([
            AuditLog.find({ patientId: req.user._id })
                .sort({ createdAt: -1 })
                .skip(skip)
                .limit(limit),
            AuditLog.countDocuments({ patientId: req.user._id })
        ]);

        return res.json({
            page,
            limit,
            total,
            logs
        });
    } catch (error) {
        console.error('Error fetching audit logs:', error);
        return res.status(500).json({ message: 'Server error fetching audit logs' });
    }
});

module.exports = router;
