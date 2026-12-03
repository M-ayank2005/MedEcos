const jwt = require('jsonwebtoken');
const User = require('../models/User');

const protect = async (req, res, next) => {
    let token;

    if (
        req.headers.authorization &&
        req.headers.authorization.startsWith('Bearer')
    ) {
        try {
            token = req.headers.authorization.split(' ')[1];
            const decoded = jwt.verify(token, process.env.JWT_SECRET);

            req.user = await User.findById(decoded.id).select('-password -privateKey -aadhaarNumber');

            if (!req.user) {
                return res.status(401).json({ message: 'Not authorized, user not found' });
            }

            if (['Doctor', 'Pharmacist', 'Pathologist'].includes(req.user.role) && !req.user.isVerified) {
                return res.status(403).json({
                    message: 'Account verification pending or revoked. Admin approval required.'
                });
            }

            return next();
        } catch (error) {
            return res.status(401).json({ message: 'Not authorized' });
        }
    }

    return res.status(401).json({ message: 'Not authorized, no token' });
};

const authorize = (...roles) => {
    return (req, res, next) => {
        if (!req.user || !roles.includes(req.user.role)) {
            return res.status(403).json({
                message: `User role ${req.user ? req.user.role : 'unknown'} is not authorized to access this route`
            });
        }
        return next();
    };
};

module.exports = { protect, authorize };
