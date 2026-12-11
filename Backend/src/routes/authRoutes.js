const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const mongoose = require('mongoose');
const User = require('../models/User');
const RefreshToken = require('../models/RefreshToken');
const abdmService = require('../services/abdmService');
const Otp = require('../models/Otp');
const emailService = require('../utils/emailService');
const { protect } = require('../middleware/authMiddleware');
const { uploadToCloudinary } = require('../utils/cloudinary');
const { verifyDocumentWithAI } = require('../utils/aiDocumentVerifier');
const { medicalUpload } = require('../utils/uploadHelper');

const escapeRegex = (str) => str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const ensureDbConnected = (res) => {
    if (mongoose.connection.readyState !== 1) {
        res.status(503).json({ message: 'Database connection unavailable. Please try again shortly.' });
        return false;
    }
    return true;
};
const isTestBypassEnabled = () => process.env.NODE_ENV !== 'production' && process.env.ALLOW_TEST_BYPASS === 'true';
const checkBypassOtp = (e) => isTestBypassEnabled() && e && (e.trim().toLowerCase() === 'test@test.com' || e.trim().toLowerCase().endsWith('@test.com') || e.trim().toLowerCase().endsWith('@nootp.com') || e.trim().toLowerCase().includes('+nootp@') || e.trim().toLowerCase().includes('+both@'));
const checkBypassDoc = (e) => isTestBypassEnabled() && e && (e.trim().toLowerCase() === 'test@test.com' || e.trim().toLowerCase().endsWith('@test.com') || e.trim().toLowerCase().endsWith('@nodoc.com') || e.trim().toLowerCase().includes('+nodoc@') || e.trim().toLowerCase().includes('+both@'));

// Register
router.post('/register', medicalUpload.any(), async (req, res) => {
    try {
        let { username, email, password, role, abhaId, location, address, speciality, age, gender } = req.body;

        // Simple validation
        if (!username || !email || !password || !role) {
            return res.status(400).json({ message: 'Please enter all fields' });
        }

        email = email.trim().toLowerCase();

        // Validate Role (Admin accounts cannot be self-registered publicly)
        const validRoles = ['Doctor', 'Patient', 'Pharmacist', 'Pathologist'];
        if (!validRoles.includes(role)) {
            return res.status(400).json({ message: 'Invalid role' });
        }

        // Parse location safely if stringified JSON
        if (typeof location === 'string') {
            try { location = JSON.parse(location); } catch (e) {}
        } else if (!location && (req.body.locationLat || req.body['location[lat]'])) {
            const lat = parseFloat(req.body.locationLat || req.body['location[lat]']);
            const lng = parseFloat(req.body.locationLng || req.body['location[lng]']);
            if (!isNaN(lat) && !isNaN(lng)) location = { lat, lng };
        }

        // Validate location for Doctor and Pathologist role
        if (role === 'Doctor' || role === 'Pathologist') {
            if (!location || location.lat === undefined || location.lng === undefined) {
                return res.status(400).json({ message: 'Location (lat/lng) is mandatory for Doctors and Pathologists' });
            }
        }

        // Enforce verification document upload for Doctor, Pharmacist, Pathologist
        const requiresVerification = ['Doctor', 'Pharmacist', 'Pathologist'].includes(role);
        const bypassDoc = checkBypassDoc(email);
        const bypassOtp = checkBypassOtp(email);

        if (requiresVerification && !bypassDoc) {
            if (!req.files || req.files.length === 0) {
                return res.status(400).json({ message: `Professional license/document upload is mandatory to register as a ${role}.` });
            }
        }

        // Check for existing user
        const userExists = await User.findOne({ email: new RegExp(`^${escapeRegex(email)}$`, 'i') });
        if (userExists) {
            return res.status(400).json({ message: 'User already exists' });
        }

        // Enforce email verification before signup
        const verifiedOtp = await Otp.findOne({ email: new RegExp(`^${escapeRegex(email)}$`, 'i'), verified: true });
        if (!verifiedOtp && !bypassOtp) {
            return res.status(400).json({ message: 'Email verification required. Please verify your email via OTP before signing up.' });
        }
        
        // If abhaId provided, check if it exists
        if (abhaId) {
            const abhaExists = await User.findOne({ abhaId });
            if (abhaExists) {
                return res.status(400).json({ message: 'ABHA ID already registered to another user' });
            }
        }

        // Hash password
        const salt = await bcrypt.genSalt(10);
        const hashedPassword = await bcrypt.hash(password, salt);

        // Generate RSA key pair if Role is Doctor
        let publicKey = undefined;
        let privateKey = undefined;

        if (role === 'Doctor') {
            const { publicKey: pubKey, privateKey: privKey } = crypto.generateKeyPairSync('rsa', {
                modulusLength: 2048,
                publicKeyEncoding: {
                    type: 'spki',
                    format: 'pem'
                },
                privateKeyEncoding: {
                    type: 'pkcs8',
                    format: 'pem'
                }
            });
            publicKey = pubKey;
            privateKey = privKey;
        }

        // Handle document upload and AI verification if required
        let verificationDocuments = [];
        let aiVerificationData = { status: 'not_required' };
        let humanVerificationData = { status: 'not_required' };
        let isVerifiedStatus = true; // Patient and Admin default to verified

        if (bypassDoc) {
            isVerifiedStatus = true;
            aiVerificationData = { status: 'verified', notes: 'Bypassed for test email account' };
            humanVerificationData = { status: 'verified', notes: 'Bypassed for test email account' };
        } else if (requiresVerification && req.files && req.files.length > 0) {
            for (const file of req.files) {
                const cloudUrl = await uploadToCloudinary(file.buffer, file.originalname);
                verificationDocuments.push({
                    url: cloudUrl,
                    originalName: file.originalname,
                    uploadedAt: new Date()
                });
            }

            // Run AI verification on primary document
            const primaryFile = req.files[0];
            aiVerificationData = await verifyDocumentWithAI(primaryFile.buffer, primaryFile.mimetype, role, username);
            humanVerificationData = { status: 'pending' };
            isVerifiedStatus = false; // Human Admin verification holds more value and decides final gate
        }

        // Create user
        const user = await User.create({
            username,
            email,
            password: hashedPassword,
            role,
            isVerified: isVerifiedStatus,
            verificationDocuments,
            aiVerification: aiVerificationData,
            humanVerification: humanVerificationData,
            abhaId: role === 'Patient' ? abhaId : undefined,
            publicKey, // Will be undefined if not Doctor
            privateKey, // Will be undefined if not Doctor
            location: (['Doctor', 'Pathologist', 'Pharmacist'].includes(role) && location) ? location : undefined,
            address: ['Doctor', 'Pathologist', 'Pharmacist'].includes(role) ? address : undefined,
            speciality: role === 'Doctor' ? speciality : undefined,
            age: (role === 'Patient' && age) ? age : undefined,
            gender: (role === 'Patient' && gender) ? gender : undefined,
        });

        if (user) {
            // Clean up verified OTP record after successful registration
            await Otp.deleteMany({ email });

            if (!user.isVerified && requiresVerification) {
                return res.status(201).json({
                    _id: user.id,
                    username: user.username,
                    email: user.email,
                    role: user.role,
                    isVerified: false,
                    aiVerification: user.aiVerification,
                    humanVerificationStatus: 'pending',
                    message: `Registration submitted! AI verification status: ${user.aiVerification.status}. Human verification holds more value and is pending Admin review.`
                });
            }

            const session = await issueSessionTokens(user, req);
            res.status(201).json({
                _id: user.id,
                username: user.username,
                email: user.email,
                role: user.role,
                isVerified: true,
                token: session.token,
                refreshToken: session.refreshToken,
            });
        } else {
            res.status(400).json({ message: 'Invalid user data' });
        }
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Server error: ' + error.message });
    }
});

// Login
router.post('/login', async (req, res) => {
    try {
        let { email, password } = req.body;
        if (!email || !password) {
            return res.status(400).json({ message: 'Email and password are required' });
        }
        email = email.trim().toLowerCase();

        // Check for user email (safe case-insensitive lookup)
        const user = await User.findOne({ email: new RegExp(`^${escapeRegex(email)}$`, 'i') });

        if (user && user.password && (await bcrypt.compare(password, user.password))) {
            // Check if professional account requires Admin verification
            if (!user.isVerified && ['Doctor', 'Pharmacist', 'Pathologist'].includes(user.role) && !checkBypassDoc(user.email)) {
                return res.status(403).json({
                    message: `Account verification pending. AI check: ${user.aiVerification?.status || 'pending'} (${user.aiVerification?.notes || 'No notes'}). Human Admin verification holds more value and is required before login.`,
                    verificationStatus: {
                        isVerified: false,
                        aiStatus: user.aiVerification?.status,
                        humanStatus: user.humanVerification?.status,
                        aiNotes: user.aiVerification?.notes,
                        humanNotes: user.humanVerification?.notes
                    }
                });
            }

            const session = await issueSessionTokens(user, req);
            res.json({
                _id: user.id,
                username: user.username,
                email: user.email,
                role: user.role,
                isVerified: user.isVerified ?? true,
                token: session.token,
                refreshToken: session.refreshToken,
            });
        } else {
            res.status(401).json({ message: 'Invalid credentials' });
        }
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Generate OTP for ABHA via ABDM Gateway (Commented and bypassed with MongoDB/JWT)
router.post('/abha/generate-otp', async (req, res) => {
    try {
        const { abhaId } = req.body;
        if (!abhaId) {
            return res.status(400).json({ message: 'ABHA ID is required' });
        }

        /* Original ABDM Gateway integration commented out:
        const requestId = crypto.randomUUID();

        // 1. Initiate Auth with ABDM Gateway
        await abdmService.callGateway('/v0.5/users/auth/init', 'POST', {
            requestId: requestId,
            timestamp: new Date().toISOString(),
            query: {
                id: abhaId,
                purpose: "LINK",
                authMode: "MOBILE_OTP",
                requester: {
                    type: "HIP",
                    id: process.env.ABDM_CLIENT_ID + "_HIP"
                }
            }
        });

        // 2. Poll the cache for the webhook callback (wait max 10 seconds)
        let attempts = 0;
        let result = null;
        while (attempts < 10) {
            await new Promise(resolve => setTimeout(resolve, 1000));
            if (abdmService.cache.has(requestId)) {
                result = abdmService.cache.get(requestId);
                break;
            }
            attempts++;
        }

        if (!result || result.status === 'ERROR') {
            return res.status(500).json({ message: 'ABDM OTP Init Failed. Webhook did not receive callback or Gateway returned error.', error: result?.error });
        }

        res.json({
            transactionId: result.transactionId,
            message: 'OTP sent to linked mobile'
        });
        */

        // Local MongoDB replacement flow
        const transactionId = "txn-mock-" + crypto.randomUUID();
        const mockOtp = '123456';

        // Clear any old OTP records for this abhaId to avoid clutter
        await Otp.deleteMany({ abhaId });

        // Save new OTP record in local MongoDB
        await Otp.create({
            abhaId,
            transactionId,
            otp: mockOtp
        });

        res.json({
            transactionId: transactionId,
            message: 'OTP sent to linked mobile (Local DB/Mock)'
        });
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: error.message || 'Server error' });
    }
});

// Verify OTP & Login/Register via ABDM Gateway (Commented and bypassed with MongoDB/JWT)
router.post('/abha/verify-otp', async (req, res) => {
    try {
        const { transactionId, otp, abhaId } = req.body;

        if (!transactionId || !otp || !abhaId) {
            return res.status(400).json({ message: 'All fields are required' });
        }

        /* Original ABDM Gateway Integration commented out:
        const requestId = crypto.randomUUID();

        // 1. Confirm Auth with ABDM Gateway
        await abdmService.callGateway('/v0.5/users/auth/confirm', 'POST', {
            requestId: requestId,
            timestamp: new Date().toISOString(),
            transactionId: transactionId,
            credential: {
                authCode: otp
            }
        });

        // 2. Poll the cache for the webhook callback (wait max 10 seconds)
        let attempts = 0;
        let result = null;
        while (attempts < 10) {
            await new Promise(resolve => setTimeout(resolve, 1000));
            if (abdmService.cache.has(requestId)) {
                result = abdmService.cache.get(requestId);
                break;
            }
            attempts++;
        }

        if (!result || result.status === 'ERROR') {
            return res.status(400).json({ message: 'Invalid OTP or ABDM Error', error: result?.error });
        }
        */

        // Local MongoDB OTP verification flow
        // For compatibility with verify_abha.js or tests that might pass a hardcoded txn ID (like 'txn-mock')
        let otpDoc = null;
        if (isTestBypassEnabled() && transactionId === 'txn-mock') {
            // Special test case compatibility: accept '123456' OTP only when test bypass is explicitly enabled
            if (otp !== '123456') {
                return res.status(400).json({ message: 'Invalid OTP' });
            }
        } else {
            otpDoc = await Otp.findOne({ transactionId, abhaId });
            if (!otpDoc || otpDoc.otp !== otp) {
                return res.status(400).json({ message: 'Invalid OTP or transaction expired' });
            }
        }

        // User authenticated successfully, check if exists in MedEcos DB
        let user = await User.findOne({ abhaId });

        if (!user) {
            // Simulated fetch from ABDM Gateway - query MockABDMUser
            const MockABDMUser = require('../models/MockABDMUser');
            const abdmData = await MockABDMUser.findOne({ abhaId });
            
            // Create new patient
            user = await User.create({
                abhaId,
                role: 'Patient',
                username: abdmData ? abdmData.name : `patient_${abhaId.replace(/-/g, '')}`,
                age: abdmData ? abdmData.age : undefined,
                gender: abdmData ? abdmData.gender : undefined,
            });
        }

        // Clean up the OTP document if it was found
        if (otpDoc) {
            await Otp.deleteOne({ _id: otpDoc._id });
        }

        const session = await issueSessionTokens(user, req);
        res.json({
            _id: user.id,
            abhaId: user.abhaId,
            username: user.username,
            role: user.role,
            token: session.token,
            refreshToken: session.refreshToken,
            abdmAccessToken: "mock-local-abdm-access-token" // Optionally return a mock token
        });

    } catch (error) {
        console.error(error);
        res.status(500).json({ message: error.message || 'Server error' });
    }
});

// Generate OTP for Email via Gmail SMTP / Brevo
router.post('/email/generate-otp', async (req, res) => {
    try {
        if (!ensureDbConnected(res)) return;
        let { email, purpose } = req.body;
        if (!email) {
            return res.status(400).json({ message: 'Email address is required' });
        }
        email = email.trim().toLowerCase();

        const emailRegex = /^[\w-.]+@([\w-]+\.)+[\w-]{2,10}$/;
        if (!emailRegex.test(email)) {
            return res.status(400).json({ message: 'Invalid email address format' });
        }

        if (checkBypassOtp(email)) {
            const transactionId = "txn-mock-bypass-" + email;
            await Otp.deleteMany({ email });
            await Otp.create({
                email,
                transactionId,
                otp: '123456',
                verified: true
            });
            return res.json({
                transactionId,
                message: 'OTP automatically bypassed for testing domain (@nootp / @test). Code: 123456.',
                devOtp: '123456'
            });
        }

        const transactionId = "txn-email-" + crypto.randomUUID();
        const otp = Math.floor(100000 + Math.random() * 900000).toString();

        // Clear any old OTP records for this email
        await Otp.deleteMany({ email });

        // Save new OTP record in local DB
        await Otp.create({
            email,
            transactionId,
            otp
        });

        let sentViaSmtp = true;
        try {
            await emailService.sendOtpEmail(email, otp, purpose || 'Verification');
        } catch (mailError) {
            console.warn('Notice: Email delivery failed:', mailError.message);
            sentViaSmtp = false;
        }

        if (!sentViaSmtp && process.env.NODE_ENV === 'production') {
            return res.status(503).json({
                message: 'Email OTP delivery service is currently unavailable. Please try again later.'
            });
        }

        res.json({
            transactionId,
            message: sentViaSmtp
                ? 'OTP sent to your email address successfully'
                : 'OTP generated (Dev mode fallback)',
            devOtp: !sentViaSmtp && isTestBypassEnabled() ? otp : undefined
        });
    } catch (error) {
        console.error('Error in generate-otp:', error);
        res.status(500).json({ message: error.message || 'Failed to generate OTP' });
    }
});

// Verify OTP for Email & Login/Register check
router.post('/email/verify-otp', async (req, res) => {
    try {
        if (!ensureDbConnected(res)) return;
        let { transactionId, otp, email } = req.body;

        if (!transactionId || !otp || !email) {
            return res.status(400).json({ message: 'Email, transactionId, and OTP are required' });
        }
        email = email.trim().toLowerCase();

        const isBypass = checkBypassOtp(email);

        let otpDoc = null;
        if (isTestBypassEnabled() && (transactionId === 'txn-mock' || isBypass || transactionId.startsWith('txn-mock-bypass-'))) {
            if (!isBypass && otp !== '123456') {
                return res.status(400).json({ message: 'Invalid verification code' });
            }
            await Otp.deleteMany({ email });
            await Otp.create({
                email,
                transactionId: 'txn-mock-verified-' + email,
                otp: '123456',
                verified: true
            });
        } else {
            otpDoc = await Otp.findOne({ transactionId, email });
            if (!otpDoc || otpDoc.otp !== otp) {
                return res.status(400).json({ message: 'Invalid verification code or code expired' });
            }
        }

        // Check if user exists with this email
        const user = await User.findOne({ email: new RegExp(`^${escapeRegex(email)}$`, 'i') });

        if (user) {
            if (otpDoc) {
                await Otp.deleteOne({ _id: otpDoc._id });
            }
            if (!user.isVerified && ['Doctor', 'Pharmacist', 'Pathologist'].includes(user.role) && !checkBypassDoc(user.email)) {
                return res.status(403).json({
                    message: 'Account verification pending. Human Admin verification is required before login.',
                    verificationStatus: {
                        isVerified: false,
                        aiStatus: user.aiVerification?.status,
                        humanStatus: user.humanVerification?.status
                    }
                });
            }
            const session = await issueSessionTokens(user, req);
            return res.json({
                verified: true,
                isNewUser: false,
                _id: user.id,
                username: user.username,
                email: user.email,
                role: user.role,
                isVerified: user.isVerified ?? true,
                token: session.token,
                refreshToken: session.refreshToken,
                message: 'Email verified & logged in successfully'
            });
        }

        if (otpDoc) {
            otpDoc.verified = true;
            await otpDoc.save();
        }

        res.json({
            verified: true,
            isNewUser: true,
            email,
            message: 'Email verified successfully'
        });
    } catch (error) {
        console.error('Error verifying Email OTP:', error);
        res.status(500).json({ message: error.message || 'Server error verifying OTP' });
    }
});

// Reset password using verified Email OTP
router.post('/reset-password', async (req, res) => {
    try {
        let { email, transactionId, otp, newPassword } = req.body;
        if (!email || !transactionId || !otp || !newPassword) {
            return res.status(400).json({ message: 'email, transactionId, otp, and newPassword are required' });
        }
        if (newPassword.length < 6) {
            return res.status(400).json({ message: 'Password must be at least 6 characters' });
        }
        email = email.trim().toLowerCase();

        const otpDoc = await Otp.findOne({ transactionId, email });
        if (!otpDoc || otpDoc.otp !== otp) {
            return res.status(400).json({ message: 'Invalid verification code or code expired' });
        }

        const user = await User.findOne({ email: new RegExp(`^${escapeRegex(email)}$`, 'i') });
        if (!user) {
            return res.status(404).json({ message: 'No account found with this email' });
        }

        const salt = await bcrypt.genSalt(10);
        user.password = await bcrypt.hash(newPassword, salt);
        await user.save();
        await Otp.deleteOne({ _id: otpDoc._id });

        return res.json({ message: 'Password updated successfully' });
    } catch (error) {
        console.error('Error resetting password:', error);
        return res.status(500).json({ message: 'Server error resetting password' });
    }
});

// Generate JWT & Rotatable Refresh Token
const generateToken = (id, role) => {
    return jwt.sign({ id, role }, process.env.JWT_SECRET, {
        expiresIn: process.env.JWT_ACCESS_EXPIRES_IN || '1d',
    });
};

const hashRefreshToken = (raw) => crypto.createHash('sha256').update(raw).digest('hex');

const issueSessionTokens = async (user, req) => {
    const token = generateToken(user._id, user.role);
    const rawRefresh = crypto.randomBytes(32).toString('base64url');
    await RefreshToken.create({
        userId: user._id,
        tokenHash: hashRefreshToken(rawRefresh),
        expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        userAgent: req?.headers?.['user-agent'] || ''
    });
    return { token, refreshToken: rawRefresh };
};

// Rotate Refresh Token -> issue fresh access JWT + rotated refresh token
router.post('/refresh', async (req, res) => {
    try {
        const { refreshToken } = req.body;
        if (!refreshToken) {
            return res.status(400).json({ message: 'refreshToken is required' });
        }

        const existing = await RefreshToken.findOne({ tokenHash: hashRefreshToken(refreshToken) });
        if (!existing || existing.revokedAt || existing.expiresAt <= new Date()) {
            return res.status(401).json({ message: 'Invalid or expired refresh token' });
        }

        const user = await User.findById(existing.userId);
        if (!user) {
            return res.status(401).json({ message: 'User not found' });
        }

        if (['Doctor', 'Pharmacist', 'Pathologist'].includes(user.role) && !user.isVerified) {
            return res.status(403).json({ message: 'Account verification pending or revoked' });
        }

        existing.revokedAt = new Date();
        await existing.save();

        const session = await issueSessionTokens(user, req);
        return res.json({
            token: session.token,
            refreshToken: session.refreshToken,
            role: user.role,
            _id: user._id
        });
    } catch (error) {
        console.error('Error refreshing token:', error);
        return res.status(500).json({ message: 'Server error refreshing token' });
    }
});

// Logout -> revoke refresh token
router.post('/logout', async (req, res) => {
    try {
        const { refreshToken } = req.body;
        if (refreshToken) {
            await RefreshToken.updateOne(
                { tokenHash: hashRefreshToken(refreshToken), revokedAt: { $exists: false } },
                { $set: { revokedAt: new Date() } }
            );
        }
        return res.json({ message: 'Logged out successfully' });
    } catch (error) {
        return res.status(500).json({ message: 'Server error logging out' });
    }
});

// Get current user profile
router.get('/me', protect, async (req, res) => {
    try {
        const user = await User.findById(req.user.id).select('-password -privateKey -aadhaarNumber');
        if (!user) {
            return res.status(404).json({ message: 'User not found' });
        }
        res.json(user);
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Update user profile
router.put('/profile', protect, async (req, res) => {
    try {
        const user = await User.findById(req.user.id);
        if (!user) {
            return res.status(404).json({ message: 'User not found' });
        }

        // Standard fields
        if (req.body.username !== undefined) user.username = req.body.username;
        if (req.body.address !== undefined) user.address = req.body.address;
        if (req.body.location !== undefined) user.location = req.body.location;
        if (req.body.age !== undefined) user.age = req.body.age;
        if (req.body.gender !== undefined) user.gender = req.body.gender;
        if (req.body.mobileNumber !== undefined) user.mobileNumber = req.body.mobileNumber;
        if (req.body.bloodGroup !== undefined) user.bloodGroup = req.body.bloodGroup;
        if (Array.isArray(req.body.allergies)) user.allergies = req.body.allergies;
        if (req.body.routine !== undefined) user.routine = req.body.routine;
        if (req.body.customMedicines !== undefined) user.customMedicines = req.body.customMedicines;
        if (req.body.deletedReminders !== undefined) user.deletedReminders = req.body.deletedReminders;
        if (req.body.abhaId !== undefined && req.body.abhaId.trim() !== '') {
            const abhaExists = await User.findOne({ abhaId: req.body.abhaId.trim(), _id: { $ne: user._id } });
            if (abhaExists) {
                return res.status(400).json({ message: 'This ABHA ID is already linked to another account' });
            }
            user.abhaId = req.body.abhaId.trim();
        } else if (req.body.abhaId === '') {
            user.abhaId = undefined;
        }

        // Doctor specific fields
        if (user.role === 'Doctor') {
            if (req.body.speciality !== undefined) user.speciality = req.body.speciality;
            if (req.body.experienceYears !== undefined) user.experienceYears = req.body.experienceYears;
            if (req.body.consultationFee !== undefined) user.consultationFee = req.body.consultationFee;
            if (req.body.hospital !== undefined) user.hospital = req.body.hospital;
        }

        // Pathologist specific fields
        if (user.role === 'Pathologist') {
            if (req.body.labTestsProvided !== undefined) user.labTestsProvided = req.body.labTestsProvided;
        }

        const updatedUser = await user.save();
        
        // Remove sensitive fields before returning
        updatedUser.password = undefined;
        updatedUser.privateKey = undefined;
        updatedUser.aadhaarNumber = undefined;

        res.json(updatedUser);
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Server error' });
    }
});

module.exports = router;
