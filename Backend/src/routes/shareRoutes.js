const express = require('express');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const { protect, authorize } = require('../middleware/authMiddleware');
const ShareLink = require('../models/ShareLink');
const HealthDocument = require('../models/HealthDocument');
const Prescription = require('../models/Prescription');
const LabTestOrder = require('../models/LabTestOrder');
const { getSignedCloudinaryUrl } = require('../utils/cloudinary');
const { logAuditEvent } = require('../services/auditService');
const { buildPatientRecordFilter } = require('../utils/patientResolver');

const patientShareRouter = express.Router();
const publicShareRouter = express.Router();

function hashToken(rawToken) {
    return crypto.createHash('sha256').update(rawToken).digest('hex');
}

function generateShortCode() {
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let out = '';
    const bytes = crypto.randomBytes(8);
    for (let i = 0; i < 8; i++) {
        out += alphabet[bytes[i] % alphabet.length];
    }
    return out;
}

async function findShareByCodeOrToken(codeOrToken) {
    if (!codeOrToken) return null;
    const trimmed = codeOrToken.trim();
    const tokenHash = hashToken(trimmed);
    return await ShareLink.findOne({
        $or: [
            { shortCode: trimmed.toUpperCase() },
            { tokenHash }
        ]
    });
}

// ---------------- PATIENT AUTHENTICATED SHARE MANAGEMENT (/api/v1/shares) ----------------

patientShareRouter.post('/', protect, authorize('Patient'), async (req, res) => {
    try {
        const {
            title,
            recipientLabel,
            documentIds = [],
            prescriptionIds = [],
            labOrderIds = [],
            pin,
            expiresInMinutes = 60,
            maxViews = 5,
            allowDownload = false
        } = req.body;

        if (!pin || typeof pin !== 'string' || !/^\d{4,8}$/.test(pin.trim())) {
            return res.status(400).json({ message: 'A numeric 4 to 8 digit PIN is required to protect shared records' });
        }

        const validDocIds = (Array.isArray(documentIds) ? documentIds : []).filter(id => mongoose.Types.ObjectId.isValid(id));
        const validRxIds = (Array.isArray(prescriptionIds) ? prescriptionIds : []).filter(id => mongoose.Types.ObjectId.isValid(id));
        const validLabIds = (Array.isArray(labOrderIds) ? labOrderIds : []).filter(id => mongoose.Types.ObjectId.isValid(id));

        if (validDocIds.length === 0 && validRxIds.length === 0 && validLabIds.length === 0) {
            return res.status(400).json({ message: 'Select at least one document, prescription, or lab report to share' });
        }

        // Verify ownership of every shared item
        const ownedDocs = validDocIds.length > 0
            ? await HealthDocument.find({ _id: { $in: validDocIds }, ownerId: req.user._id, isDeleted: false }).select('_id')
            : [];
        const patientFilter = buildPatientRecordFilter(req.user);
        const ownedRx = validRxIds.length > 0
            ? await Prescription.find({ _id: { $in: validRxIds }, ...patientFilter }).select('_id')
            : [];
        const ownedLabs = validLabIds.length > 0
            ? await LabTestOrder.find({ _id: { $in: validLabIds }, patientId: req.user._id }).select('_id')
            : [];

        if (ownedDocs.length !== validDocIds.length || ownedRx.length !== validRxIds.length || ownedLabs.length !== validLabIds.length) {
            return res.status(403).json({ message: 'One or more selected records do not belong to you' });
        }

        const rawToken = crypto.randomBytes(24).toString('base64url');
        const tokenHash = hashToken(rawToken);
        const shortCode = generateShortCode();
        const pinHash = await bcrypt.hash(pin.trim(), 10);

        const mins = Math.min(Math.max(Number(expiresInMinutes) || 60, 5), 60 * 24 * 30);
        const expiresAt = new Date(Date.now() + mins * 60 * 1000);

        const share = await ShareLink.create({
            ownerId: req.user._id,
            tokenHash,
            shortCode,
            title: (title && title.trim()) || 'Protected Medical Record Bundle',
            recipientLabel: (recipientLabel && recipientLabel.trim()) || 'External Doctor / Clinic',
            documentIds: ownedDocs.map(d => d._id),
            prescriptionIds: ownedRx.map(r => r._id),
            labOrderIds: ownedLabs.map(l => l._id),
            pinHash,
            allowDownload: Boolean(allowDownload),
            maxViews: Math.min(Math.max(Number(maxViews) || 5, 1), 100),
            expiresAt
        });

        await logAuditEvent({
            req,
            patientId: req.user._id,
            actorId: req.user._id,
            actorRole: 'Patient',
            actorName: req.user.username || 'Patient',
            action: 'SHARE_LINK_CREATED',
            resourceType: 'ShareLink',
            resourceId: share._id,
            shareLinkId: share._id,
            metadata: {
                shortCode: share.shortCode,
                itemCount: ownedDocs.length + ownedRx.length + ownedLabs.length,
                expiresAt
            }
        });

        return res.status(201).json({
            _id: share._id,
            shortCode: share.shortCode,
            shareToken: rawToken,
            title: share.title,
            recipientLabel: share.recipientLabel,
            allowDownload: share.allowDownload,
            maxViews: share.maxViews,
            expiresAt: share.expiresAt
        });
    } catch (error) {
        console.error('Error creating share link:', error);
        return res.status(500).json({ message: 'Server error creating protected share link' });
    }
});

patientShareRouter.get('/', protect, authorize('Patient'), async (req, res) => {
    try {
        const shares = await ShareLink.find({ ownerId: req.user._id })
            .select('-pinHash -tokenHash')
            .sort({ createdAt: -1 });
        return res.json(shares);
    } catch (error) {
        console.error('Error listing share links:', error);
        return res.status(500).json({ message: 'Server error listing share links' });
    }
});

patientShareRouter.post('/:id/revoke', protect, authorize('Patient'), async (req, res) => {
    try {
        const share = await ShareLink.findOne({ _id: req.params.id, ownerId: req.user._id }).select('-pinHash -tokenHash');
        if (!share) return res.status(404).json({ message: 'Share link not found' });

        share.isRevoked = true;
        await share.save();

        await logAuditEvent({
            req,
            patientId: req.user._id,
            actorId: req.user._id,
            actorRole: 'Patient',
            actorName: req.user.username || 'Patient',
            action: 'SHARE_LINK_REVOKED',
            resourceType: 'ShareLink',
            resourceId: share._id,
            shareLinkId: share._id
        });

        return res.json(share);
    } catch (error) {
        console.error('Error revoking share link:', error);
        return res.status(500).json({ message: 'Server error revoking share link' });
    }
});

// ---------------- PUBLIC PIN-GATED SHARE UNLOCK (/api/share) ----------------

publicShareRouter.get('/:codeOrToken/meta', async (req, res) => {
    try {
        const share = await findShareByCodeOrToken(req.params.codeOrToken);
        if (!share) return res.status(404).json({ message: 'Shared bundle not found' });

        const now = new Date();
        const isExpired = share.expiresAt <= now;
        const viewsExhausted = share.viewCount >= share.maxViews;
        const isLocked = Boolean(share.lockedUntil && share.lockedUntil > now);

        return res.json({
            title: share.title,
            recipientLabel: share.recipientLabel,
            itemCount: share.documentIds.length + share.prescriptionIds.length + share.labOrderIds.length,
            allowDownload: share.allowDownload,
            expiresAt: share.expiresAt,
            remainingViews: Math.max(0, share.maxViews - share.viewCount),
            isRevoked: share.isRevoked,
            isExpired,
            viewsExhausted,
            isLocked,
            requiresPin: true
        });
    } catch (error) {
        console.error('Error reading share meta:', error);
        return res.status(500).json({ message: 'Server error reading share metadata' });
    }
});

publicShareRouter.post('/:codeOrToken/unlock', async (req, res) => {
    try {
        const { pin, viewerName } = req.body;
        if (!pin) return res.status(400).json({ message: 'PIN is required' });

        const share = await findShareByCodeOrToken(req.params.codeOrToken);
        if (!share) return res.status(404).json({ message: 'Shared bundle not found' });

        const now = new Date();
        if (share.isRevoked) {
            return res.status(410).json({ message: 'This share link has been revoked by the patient' });
        }
        if (share.expiresAt <= now) {
            return res.status(410).json({ message: 'This share link has expired' });
        }
        if (share.viewCount >= share.maxViews) {
            return res.status(410).json({ message: 'Maximum allowed views reached for this share link' });
        }
        if (share.lockedUntil && share.lockedUntil > now) {
            return res.status(423).json({ message: 'Too many incorrect PIN attempts. Share link temporarily locked.' });
        }

        const pinMatches = await bcrypt.compare(String(pin).trim(), share.pinHash);
        if (!pinMatches) {
            share.failedPinAttempts += 1;
            if (share.failedPinAttempts >= 5) {
                share.lockedUntil = new Date(Date.now() + 15 * 60 * 1000);
            }
            await share.save();

            await logAuditEvent({
                req,
                patientId: share.ownerId,
                actorRole: 'ExternalShare',
                actorName: viewerName || 'External Viewer',
                action: 'SHARE_LINK_FAILED_PIN',
                resourceType: 'ShareLink',
                resourceId: share._id,
                shareLinkId: share._id,
                metadata: { failedAttempts: share.failedPinAttempts }
            });

            return res.status(share.lockedUntil ? 423 : 401).json({
                message: share.lockedUntil
                    ? 'Too many incorrect PIN attempts. Locked for 15 minutes.'
                    : 'Incorrect PIN'
            });
        }

        share.failedPinAttempts = 0;
        share.lockedUntil = undefined;
        share.viewCount += 1;
        await share.save();

        await logAuditEvent({
            req,
            patientId: share.ownerId,
            actorRole: 'ExternalShare',
            actorName: viewerName || share.recipientLabel || 'External Viewer',
            action: 'SHARE_LINK_VERIFIED',
            resourceType: 'ShareLink',
            resourceId: share._id,
            shareLinkId: share._id,
            metadata: { viewCount: share.viewCount, maxViews: share.maxViews }
        });

        const [documents, prescriptions, labOrders] = await Promise.all([
            share.documentIds.length > 0
                ? HealthDocument.find({ _id: { $in: share.documentIds }, isDeleted: false }).select('_id title category fileType mimeType fileSize documentDate notes')
                : [],
            share.prescriptionIds.length > 0
                ? Prescription.find({ _id: { $in: share.prescriptionIds } }).select('_id doctorName diagnosis date medicines labTests doctorNotes')
                : [],
            share.labOrderIds.length > 0
                ? LabTestOrder.find({ _id: { $in: share.labOrderIds } }).select('_id testName status dateRequested dateCompleted notes')
                : []
        ]);

        const viewToken = jwt.sign(
            { shareId: share._id.toString(), type: 'SHARE_VIEW' },
            process.env.JWT_SECRET,
            { expiresIn: '10m' }
        );

        return res.json({
            viewToken,
            title: share.title,
            allowDownload: share.allowDownload,
            expiresAt: share.expiresAt,
            remainingViews: Math.max(0, share.maxViews - share.viewCount),
            items: {
                documents,
                prescriptions,
                labOrders
            }
        });
    } catch (error) {
        console.error('Error unlocking share link:', error);
        return res.status(500).json({ message: 'Server error unlocking share link' });
    }
});

publicShareRouter.get('/:codeOrToken/items/:itemType/:itemId', async (req, res) => {
    try {
        const authHeader = req.headers.authorization;
        const rawViewToken = (authHeader && authHeader.startsWith('Bearer '))
            ? authHeader.split(' ')[1]
            : req.query.token;

        if (!rawViewToken) {
            return res.status(401).json({ message: 'Share view token required' });
        }

        let decoded;
        try {
            decoded = jwt.verify(rawViewToken, process.env.JWT_SECRET);
        } catch (_) {
            return res.status(401).json({ message: 'Share view session expired or invalid' });
        }

        if (decoded.type !== 'SHARE_VIEW') {
            return res.status(403).json({ message: 'Invalid share view token' });
        }

        const share = await findShareByCodeOrToken(req.params.codeOrToken);
        if (!share || share._id.toString() !== decoded.shareId) {
            return res.status(403).json({ message: 'Share token mismatch' });
        }
        if (share.isRevoked || share.expiresAt <= new Date()) {
            return res.status(410).json({ message: 'Share link is no longer active' });
        }

        const { itemType, itemId } = req.params;
        if (!mongoose.Types.ObjectId.isValid(itemId)) {
            return res.status(404).json({ message: 'Invalid item ID' });
        }

        if (itemType === 'document') {
            const allowed = share.documentIds.some(id => id.toString() === itemId);
            if (!allowed) return res.status(403).json({ message: 'Document not part of this share bundle' });

            const doc = await HealthDocument.findOne({ _id: itemId, isDeleted: false });
            if (!doc) return res.status(404).json({ message: 'Document not found' });

            let accessUrl = doc.secureUrl;
            if (doc.storageType === 'authenticated' && doc.storagePublicId) {
                const signed = getSignedCloudinaryUrl(doc.storagePublicId, doc.storageResourceType, 60);
                if (signed) accessUrl = signed;
            }
            return res.json({ itemType, document: doc, accessUrl, allowDownload: share.allowDownload });
        }

        if (itemType === 'lab') {
            const allowed = share.labOrderIds.some(id => id.toString() === itemId);
            if (!allowed) return res.status(403).json({ message: 'Lab report not part of this share bundle' });

            const labOrder = await LabTestOrder.findById(itemId);
            if (!labOrder) return res.status(404).json({ message: 'Lab order not found' });

            return res.json({ itemType, labOrder, accessUrl: labOrder.reportPdf || '', allowDownload: share.allowDownload });
        }

        if (itemType === 'prescription') {
            const allowed = share.prescriptionIds.some(id => id.toString() === itemId);
            if (!allowed) return res.status(403).json({ message: 'Prescription not part of this share bundle' });

            const rx = await Prescription.findById(itemId);
            if (!rx) return res.status(404).json({ message: 'Prescription not found' });
            return res.json({ itemType, prescription: rx, allowDownload: share.allowDownload });
        }

        return res.status(400).json({ message: 'Unsupported itemType' });
    } catch (error) {
        console.error('Error reading shared item:', error);
        return res.status(500).json({ message: 'Server error reading shared item' });
    }
});

module.exports = { patientShareRouter, publicShareRouter };
