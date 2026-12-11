const express = require('express');
const cors = require('cors');
const path = require('path');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const mongoose = require('mongoose');

function createApp() {
    const app = express();

    app.use(helmet({
        crossOriginResourcePolicy: { policy: 'cross-origin' }
    }));
    app.use(cors());
    app.use(express.json({ limit: '15mb' }));
    app.use(express.urlencoded({ limit: '15mb', extended: true }));

    // Rate limiting (relaxed in test mode so integration suites run deterministically)
    const isTest = process.env.NODE_ENV === 'test';
    const authLimiter = rateLimit({
        windowMs: 15 * 60 * 1000,
        max: isTest ? 1000 : 40,
        standardHeaders: true,
        legacyHeaders: false,
        message: { message: 'Too many authentication requests, please try again later.' }
    });

    // Serve static files from Frontend/public
    app.use(express.static(path.join(__dirname, '../../Frontend/public')));

    // Import Routes
    const authRoutes = require('./routes/authRoutes');
    const doctorRoutes = require('./routes/doctorRoutes');
    const patientRoutes = require('./routes/patientRoutes');
    const pharmacistRoutes = require('./routes/pharmacistRoutes');
    const pathologistRoutes = require('./routes/pathologistRoutes');
    const adminRoutes = require('./routes/adminRoutes');
    const abdmRoutes = require('./routes/abdmRoutes');
    const mockAbdmGateway = require('./routes/mockAbdmGateway');
    const publicRoutes = require('./routes/publicRoutes');
    const testRoutes = require('./routes/testRoutes');
    const agoraRoutes = require('./routes/agoraRoutes');
    const vaultRoutes = require('./routes/vaultRoutes');
    const consentRoutes = require('./routes/consentRoutes');
    const { patientShareRouter, publicShareRouter } = require('./routes/shareRoutes');
    const auditRoutes = require('./routes/auditRoutes');
    const aiRoutes = require('./routes/aiRoutes');

    const aiLimiter = rateLimit({
        windowMs: 15 * 60 * 1000,
        max: isTest ? 1000 : 60,
        standardHeaders: true,
        legacyHeaders: false,
        message: { message: 'Too many AI requests, please slow down.' }
    });

    const shareUnlockLimiter = rateLimit({
        windowMs: 15 * 60 * 1000,
        max: isTest ? 1000 : 30,
        standardHeaders: true,
        legacyHeaders: false,
        message: { message: 'Too many share access attempts, please try again later.' }
    });

    app.use('/api/auth', authLimiter, authRoutes);
    app.use('/api/v1/doctor', doctorRoutes);
    app.use('/api/v1/patient', patientRoutes);
    app.use('/api/v1/pharmacist', pharmacistRoutes);
    app.use('/api/v1/pathologist', pathologistRoutes);
    app.use('/api/v1/admin', adminRoutes);
    app.use('/api/v1/vault', vaultRoutes);
    app.use('/api/v1/consents', consentRoutes);
    app.use('/api/v1/shares', patientShareRouter);
    app.use('/api/v1/audit', auditRoutes);
    app.use('/api/v1/ai', aiLimiter, aiRoutes);

    app.use('/api/abdm', abdmRoutes);
    app.use('/v0.5', abdmRoutes);
    app.use('/mock-gateway', mockAbdmGateway);
    app.use('/api/public', publicRoutes);
    app.use('/api/share', shareUnlockLimiter, publicShareRouter);
    app.use('/api/test', testRoutes);
    app.use('/api/agora', agoraRoutes);

    app.get('/api/health', (req, res) => {
        const dbConnected = mongoose.connection.readyState === 1;
        res.json({
            status: 'ok',
            db: dbConnected ? 'connected' : 'disconnected',
            timestamp: new Date().toISOString()
        });
    });

    // Centralized Multer / Error Handler
    app.use((err, req, res, next) => {
        if (err && err.name === 'MulterError') {
            return res.status(400).json({ message: `File upload error: ${err.message}` });
        }
        if (err && err.statusCode) {
            return res.status(err.statusCode).json({ message: err.message });
        }
        console.error(err);
        return res.status(500).json({ message: err?.message || 'Internal server error' });
    });

    return app;
}

module.exports = { createApp };
