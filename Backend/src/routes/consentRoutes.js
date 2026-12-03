const express = require('express');
const router = express.Router();
const mongoose = require('mongoose');
const { protect, authorize } = require('../middleware/authMiddleware');
const ConsentGrant = require('../models/ConsentGrant');
const User = require('../models/User');
const { resolvePatient } = require('../utils/patientResolver');
const { logAuditEvent } = require('../services/auditService');

const VALID_SCOPES = ['PRESCRIPTIONS', 'LAB_REPORTS', 'VAULT_DOCUMENTS', 'ALLERGIES_PROFILE'];

// List verified healthcare providers so Patients can pick who to share records with
router.get('/providers', protect, authorize('Patient'), async (req, res) => {
    try {
        const { role, q } = req.query;
        const filter = {
            role: role && ['Doctor', 'Pharmacist', 'Pathologist'].includes(role)
                ? role
                : { $in: ['Doctor', 'Pharmacist', 'Pathologist'] },
            isVerified: true
        };

        if (q && q.trim()) {
            const regex = new RegExp(q.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
            filter.$or = [{ username: regex }, { hospital: regex }, { speciality: regex }, { address: regex }];
        }

        const providers = await User.find(filter)
            .select('_id username role speciality hospital address')
            .sort({ username: 1 })
            .limit(50);

        return res.json(providers);
    } catch (error) {
        console.error('Error listing providers:', error);
        return res.status(500).json({ message: 'Server error listing providers' });
    }
});

// Practitioner requests consent from a patient (status: PENDING)
router.post('/request', protect, authorize('Doctor', 'Pharmacist', 'Pathologist'), async (req, res) => {
    try {
        const { patientIdentifier, purpose, scopes, durationMinutes, appointmentId, permissions } = req.body;

        if (!patientIdentifier || !purpose) {
            return res.status(400).json({ message: 'patientIdentifier and purpose are required' });
        }

        const patient = await resolvePatient(patientIdentifier);
        if (!patient) {
            return res.status(404).json({ message: 'Patient not found' });
        }

        const requestedScopes = Array.isArray(scopes) && scopes.length > 0
            ? scopes.filter(s => VALID_SCOPES.includes(s))
            : (req.user.role === 'Pathologist'
                ? ['LAB_REPORTS', 'PRESCRIPTIONS']
                : req.user.role === 'Pharmacist'
                    ? ['PRESCRIPTIONS']
                    : ['PRESCRIPTIONS', 'LAB_REPORTS', 'VAULT_DOCUMENTS']);

        const mins = Math.min(Math.max(Number(durationMinutes) || 120, 5), 60 * 24 * 30);
        const expiresAt = new Date(Date.now() + mins * 60 * 1000);

        const grant = await ConsentGrant.create({
            patientId: patient._id,
            granteeId: req.user._id,
            granteeRole: req.user.role,
            appointmentId: mongoose.Types.ObjectId.isValid(appointmentId) ? appointmentId : undefined,
            purpose: purpose.trim(),
            initiatedBy: 'PROVIDER',
            status: 'PENDING',
            scopes: requestedScopes,
            permissions: {
                canView: true,
                canDownload: Boolean(permissions?.canDownload),
                canFulfill: req.user.role === 'Pharmacist' ? true : Boolean(permissions?.canFulfill)
            },
            expiresAt
        });

        await logAuditEvent({
            req,
            patientId: patient._id,
            actorId: req.user._id,
            actorRole: req.user.role,
            actorName: req.user.username || req.user.role,
            action: 'CONSENT_REQUESTED',
            resourceType: 'ConsentGrant',
            resourceId: grant._id,
            consentGrantId: grant._id,
            metadata: { purpose: grant.purpose, scopes: grant.scopes }
        });

        return res.status(201).json(grant);
    } catch (error) {
        console.error('Error requesting consent:', error);
        return res.status(500).json({ message: 'Server error requesting consent' });
    }
});

// Patient proactively grants scoped, time-limited consent to a verified practitioner
router.post('/grant', protect, authorize('Patient'), async (req, res) => {
    try {
        const {
            granteeId,
            purpose,
            scopes,
            allowedDocumentIds,
            allowedPrescriptionIds,
            durationMinutes,
            permissions,
            appointmentId
        } = req.body;

        if (!granteeId || !mongoose.Types.ObjectId.isValid(granteeId)) {
            return res.status(400).json({ message: 'Valid granteeId is required' });
        }

        const provider = await User.findOne({
            _id: granteeId,
            role: { $in: ['Doctor', 'Pharmacist', 'Pathologist'] },
            isVerified: true
        });
        if (!provider) {
            return res.status(404).json({ message: 'Verified healthcare provider not found' });
        }

        const cleanScopes = Array.isArray(scopes) && scopes.length > 0
            ? scopes.filter(s => VALID_SCOPES.includes(s))
            : ['VAULT_DOCUMENTS', 'PRESCRIPTIONS', 'LAB_REPORTS'];

        const mins = Math.min(Math.max(Number(durationMinutes) || 120, 5), 60 * 24 * 30);
        const expiresAt = new Date(Date.now() + mins * 60 * 1000);

        const grant = await ConsentGrant.create({
            patientId: req.user._id,
            granteeId: provider._id,
            granteeRole: provider.role,
            appointmentId: mongoose.Types.ObjectId.isValid(appointmentId) ? appointmentId : undefined,
            purpose: (purpose && purpose.trim()) || 'Patient-authorized consultation sharing',
            initiatedBy: 'PATIENT',
            status: 'ACTIVE',
            scopes: cleanScopes,
            allowedDocumentIds: Array.isArray(allowedDocumentIds) ? allowedDocumentIds.filter(id => mongoose.Types.ObjectId.isValid(id)) : [],
            allowedPrescriptionIds: Array.isArray(allowedPrescriptionIds) ? allowedPrescriptionIds.filter(id => mongoose.Types.ObjectId.isValid(id)) : [],
            permissions: {
                canView: true,
                canDownload: Boolean(permissions?.canDownload),
                canFulfill: provider.role === 'Pharmacist' ? (permissions?.canFulfill ?? true) : Boolean(permissions?.canFulfill)
            },
            expiresAt,
            approvedAt: new Date()
        });

        await logAuditEvent({
            req,
            patientId: req.user._id,
            actorId: req.user._id,
            actorRole: 'Patient',
            actorName: req.user.username || 'Patient',
            action: 'CONSENT_APPROVED',
            resourceType: 'ConsentGrant',
            resourceId: grant._id,
            consentGrantId: grant._id,
            metadata: { granteeName: provider.username, granteeRole: provider.role, scopes: grant.scopes, expiresAt }
        });

        return res.status(201).json(grant);
    } catch (error) {
        console.error('Error creating consent grant:', error);
        return res.status(500).json({ message: 'Server error creating consent grant' });
    }
});

// Patient views all their consent requests & grants
router.get('/my', protect, authorize('Patient'), async (req, res) => {
    try {
        const now = new Date();
        await ConsentGrant.updateMany(
            { patientId: req.user._id, status: 'ACTIVE', expiresAt: { $lte: now } },
            { $set: { status: 'EXPIRED' } }
        );

        const grants = await ConsentGrant.find({ patientId: req.user._id })
            .populate('granteeId', 'username role speciality hospital address')
            .sort({ createdAt: -1 });

        return res.json(grants);
    } catch (error) {
        console.error('Error fetching patient consents:', error);
        return res.status(500).json({ message: 'Server error fetching consents' });
    }
});

// Practitioner views grants received from patients
router.get('/received', protect, authorize('Doctor', 'Pharmacist', 'Pathologist'), async (req, res) => {
    try {
        const now = new Date();
        await ConsentGrant.updateMany(
            { granteeId: req.user._id, status: 'ACTIVE', expiresAt: { $lte: now } },
            { $set: { status: 'EXPIRED' } }
        );

        const grants = await ConsentGrant.find({ granteeId: req.user._id })
            .populate('patientId', 'username abhaId age gender')
            .sort({ createdAt: -1 });

        return res.json(grants);
    } catch (error) {
        console.error('Error fetching received consents:', error);
        return res.status(500).json({ message: 'Server error fetching received consents' });
    }
});

// Patient approves (with optional narrowed scope/expiry) or rejects a PENDING consent request
router.patch('/:id/respond', protect, authorize('Patient'), async (req, res) => {
    try {
        const { decision, scopes, allowedDocumentIds, durationMinutes, permissions } = req.body;
        if (!['APPROVE', 'REJECT'].includes(decision)) {
            return res.status(400).json({ message: 'decision must be APPROVE or REJECT' });
        }

        const grant = await ConsentGrant.findOne({ _id: req.params.id, patientId: req.user._id });
        if (!grant) return res.status(404).json({ message: 'Consent request not found' });
        if (grant.status !== 'PENDING') {
            return res.status(400).json({ message: `Consent request is already ${grant.status}` });
        }

        if (decision === 'REJECT') {
            grant.status = 'REJECTED';
            await grant.save();
            await logAuditEvent({
                req,
                patientId: req.user._id,
                actorId: req.user._id,
                actorRole: 'Patient',
                actorName: req.user.username || 'Patient',
                action: 'CONSENT_REJECTED',
                resourceType: 'ConsentGrant',
                resourceId: grant._id,
                consentGrantId: grant._id
            });
            return res.json(grant);
        }

        if (Array.isArray(scopes) && scopes.length > 0) {
            grant.scopes = scopes.filter(s => VALID_SCOPES.includes(s));
        }
        if (Array.isArray(allowedDocumentIds)) {
            grant.allowedDocumentIds = allowedDocumentIds.filter(id => mongoose.Types.ObjectId.isValid(id));
        }
        if (durationMinutes !== undefined) {
            const mins = Math.min(Math.max(Number(durationMinutes) || 120, 5), 60 * 24 * 30);
            grant.expiresAt = new Date(Date.now() + mins * 60 * 1000);
        }
        if (permissions) {
            grant.permissions = {
                canView: true,
                canDownload: Boolean(permissions.canDownload),
                canFulfill: Boolean(permissions.canFulfill ?? grant.permissions?.canFulfill)
            };
        }

        grant.status = 'ACTIVE';
        grant.approvedAt = new Date();
        await grant.save();

        await logAuditEvent({
            req,
            patientId: req.user._id,
            actorId: req.user._id,
            actorRole: 'Patient',
            actorName: req.user.username || 'Patient',
            action: 'CONSENT_APPROVED',
            resourceType: 'ConsentGrant',
            resourceId: grant._id,
            consentGrantId: grant._id,
            metadata: { scopes: grant.scopes, expiresAt: grant.expiresAt }
        });

        return res.json(grant);
    } catch (error) {
        console.error('Error responding to consent:', error);
        return res.status(500).json({ message: 'Server error responding to consent' });
    }
});

// Patient revokes an active consent immediately
router.post('/:id/revoke', protect, authorize('Patient'), async (req, res) => {
    try {
        const grant = await ConsentGrant.findOne({ _id: req.params.id, patientId: req.user._id });
        if (!grant) return res.status(404).json({ message: 'Consent grant not found' });
        if (grant.status === 'REVOKED') {
            return res.json(grant);
        }

        grant.status = 'REVOKED';
        grant.revokedAt = new Date();
        grant.revokeReason = req.body.reason || 'Revoked by patient';
        await grant.save();

        await logAuditEvent({
            req,
            patientId: req.user._id,
            actorId: req.user._id,
            actorRole: 'Patient',
            actorName: req.user.username || 'Patient',
            action: 'CONSENT_REVOKED',
            resourceType: 'ConsentGrant',
            resourceId: grant._id,
            consentGrantId: grant._id,
            metadata: { reason: grant.revokeReason }
        });

        return res.json(grant);
    } catch (error) {
        console.error('Error revoking consent:', error);
        return res.status(500).json({ message: 'Server error revoking consent' });
    }
});

module.exports = router;
