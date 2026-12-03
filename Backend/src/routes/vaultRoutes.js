const express = require('express');
const router = express.Router();
const mongoose = require('mongoose');
const { protect, authorize } = require('../middleware/authMiddleware');
const HealthFolder = require('../models/HealthFolder');
const HealthDocument = require('../models/HealthDocument');
const { medicalUpload } = require('../utils/uploadHelper');
const {
    uploadPrivateToCloudinary,
    getSignedCloudinaryUrl,
    deletePrivateFromCloudinary
} = require('../utils/cloudinary');
const { ensureDefaultFolders } = require('../services/vaultService');
const { findActiveGrant } = require('../services/consentService');
const { logAuditEvent } = require('../services/auditService');
const { resolvePatient } = require('../utils/patientResolver');

// List folders for logged-in patient (auto-seeds 5 default folders)
router.get('/folders', protect, authorize('Patient'), async (req, res) => {
    try {
        const folders = await ensureDefaultFolders(req.user._id);
        return res.json(folders);
    } catch (error) {
        console.error('Error fetching vault folders:', error);
        return res.status(500).json({ message: 'Server error fetching folders' });
    }
});

// Create custom folder
router.post('/folders', protect, authorize('Patient'), async (req, res) => {
    try {
        const { name, iconCodePoint, colorHex } = req.body;
        if (!name || !name.trim()) {
            return res.status(400).json({ message: 'Folder name is required' });
        }

        const existing = await HealthFolder.findOne({ ownerId: req.user._id, name: name.trim() });
        if (existing) {
            return res.status(400).json({ message: 'A folder with this name already exists' });
        }

        const folder = await HealthFolder.create({
            ownerId: req.user._id,
            name: name.trim(),
            iconCodePoint: Number(iconCodePoint) || 0xe2a8,
            colorHex: colorHex || '#2A75D3',
            isDefault: false
        });
        return res.status(201).json(folder);
    } catch (error) {
        console.error('Error creating vault folder:', error);
        return res.status(500).json({ message: 'Server error creating folder' });
    }
});

// Rename or update custom folder
router.patch('/folders/:id', protect, authorize('Patient'), async (req, res) => {
    try {
        const folder = await HealthFolder.findOne({ _id: req.params.id, ownerId: req.user._id });
        if (!folder) return res.status(404).json({ message: 'Folder not found' });

        if (req.body.name && req.body.name.trim()) folder.name = req.body.name.trim();
        if (req.body.iconCodePoint !== undefined) folder.iconCodePoint = Number(req.body.iconCodePoint);
        if (req.body.colorHex) folder.colorHex = req.body.colorHex;

        await folder.save();
        return res.json(folder);
    } catch (error) {
        console.error('Error updating folder:', error);
        return res.status(500).json({ message: 'Server error updating folder' });
    }
});

// Delete custom folder and its documents
router.delete('/folders/:id', protect, authorize('Patient'), async (req, res) => {
    try {
        const folder = await HealthFolder.findOne({ _id: req.params.id, ownerId: req.user._id });
        if (!folder) return res.status(404).json({ message: 'Folder not found' });
        if (folder.isDefault) {
            return res.status(400).json({ message: 'Default system folders cannot be deleted' });
        }

        await HealthDocument.updateMany(
            { ownerId: req.user._id, folderId: folder._id },
            { $set: { isDeleted: true } }
        );
        await HealthFolder.deleteOne({ _id: folder._id });

        return res.json({ message: 'Folder deleted successfully' });
    } catch (error) {
        console.error('Error deleting folder:', error);
        return res.status(500).json({ message: 'Server error deleting folder' });
    }
});

// List documents:
// - Patient sees their own documents (?folderId=...&category=...&q=...)
// - Verified Doctor/Pharmacist/Pathologist can pass ?patientId=<idOrAbha> if an active ConsentGrant exists
router.get('/documents', protect, authorize('Patient', 'Doctor', 'Pharmacist', 'Pathologist'), async (req, res) => {
    try {
        const { folderId, category, q, patientId } = req.query;

        let targetOwnerId = req.user._id;
        let activeGrant = null;

        if (req.user.role !== 'Patient') {
            if (!patientId) {
                return res.status(400).json({ message: 'patientId query parameter is required for practitioner access' });
            }
            const patient = await resolvePatient(patientId);
            if (!patient) {
                return res.status(404).json({ message: 'Patient not found' });
            }
            targetOwnerId = patient._id;

            activeGrant = await findActiveGrant({
                patientId: targetOwnerId,
                granteeId: req.user._id,
                requiredScope: 'VAULT_DOCUMENTS'
            });
            if (!activeGrant) {
                return res.status(403).json({
                    consentRequired: true,
                    message: 'Patient consent is required to view Health Vault documents.',
                    patient: { _id: patient._id, username: patient.username, abhaId: patient.abhaId }
                });
            }
        }

        const filter = { ownerId: targetOwnerId, isDeleted: false };
        if (folderId && mongoose.Types.ObjectId.isValid(folderId)) filter.folderId = folderId;
        if (category) filter.category = category;
        if (q && q.trim()) {
            filter.title = { $regex: q.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' };
        }
        if (activeGrant && activeGrant.allowedDocumentIds && activeGrant.allowedDocumentIds.length > 0) {
            filter._id = { $in: activeGrant.allowedDocumentIds };
        }

        const docs = await HealthDocument.find(filter).sort({ documentDate: -1, createdAt: -1 });
        return res.json(docs);
    } catch (error) {
        console.error('Error listing vault documents:', error);
        return res.status(500).json({ message: 'Server error listing documents' });
    }
});

// Upload a medical document to Patient's Health Vault (decoupled from Rx OCR)
router.post('/documents', protect, authorize('Patient'), medicalUpload.single('file'), async (req, res) => {
    try {
        if (!req.file) {
            return res.status(400).json({ message: 'Document file is required' });
        }

        const { folderId, title, category, notes, documentDate } = req.body;
        const folders = await ensureDefaultFolders(req.user._id);

        let targetFolder = folders[0];
        if (folderId && mongoose.Types.ObjectId.isValid(folderId)) {
            const found = folders.find(f => f._id.toString() === folderId.toString());
            if (!found) return res.status(404).json({ message: 'Target folder not found' });
            targetFolder = found;
        }

        const isPdf = req.file.mimetype === 'application/pdf' || /\.pdf$/i.test(req.file.originalname);
        const uploadMeta = await uploadPrivateToCloudinary(
            req.file.buffer,
            req.file.originalname,
            req.file.mimetype
        );

        const doc = await HealthDocument.create({
            ownerId: req.user._id,
            folderId: targetFolder._id,
            title: (title && title.trim()) || req.file.originalname.replace(/\.[^.]+$/, ''),
            category: category || 'OTHER',
            fileType: isPdf ? 'pdf' : 'image',
            mimeType: req.file.mimetype || (isPdf ? 'application/pdf' : 'image/jpeg'),
            fileSize: req.file.size || req.file.buffer.length,
            storagePublicId: uploadMeta.publicId || '',
            storageResourceType: uploadMeta.resourceType || (isPdf ? 'raw' : 'image'),
            storageType: uploadMeta.storageType || 'authenticated',
            secureUrl: uploadMeta.secureUrl || (typeof uploadMeta === 'string' ? uploadMeta : ''),
            sha256Checksum: uploadMeta.sha256Checksum || '',
            notes: notes ? notes.trim() : '',
            documentDate: documentDate ? new Date(documentDate) : new Date()
        });

        await logAuditEvent({
            req,
            patientId: req.user._id,
            actorId: req.user._id,
            actorRole: 'Patient',
            actorName: req.user.username || 'Patient',
            action: 'DOCUMENT_UPLOADED',
            resourceType: 'HealthDocument',
            resourceId: doc._id,
            metadata: { title: doc.title, category: doc.category }
        });

        return res.status(201).json(doc);
    } catch (error) {
        console.error('Error uploading vault document:', error);
        return res.status(500).json({ message: 'Failed to upload medical document' });
    }
});

// Get short-lived authorized access URL for a specific Health Vault document
router.get('/documents/:id/access', protect, authorize('Patient', 'Doctor', 'Pharmacist', 'Pathologist'), async (req, res) => {
    try {
        if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
            return res.status(404).json({ message: 'Invalid document ID' });
        }

        const doc = await HealthDocument.findOne({ _id: req.params.id, isDeleted: false });
        if (!doc) return res.status(404).json({ message: 'Document not found' });

        const wantsDownload = req.query.download === '1' || req.query.download === 'true';
        const isOwner = doc.ownerId.toString() === req.user._id.toString();
        let grant = null;
        let canDownload = true;

        if (!isOwner) {
            grant = await findActiveGrant({
                patientId: doc.ownerId,
                granteeId: req.user._id,
                requiredScope: 'VAULT_DOCUMENTS',
                documentId: doc._id
            });
            if (!grant) {
                return res.status(403).json({
                    consentRequired: true,
                    message: 'Active patient consent is required to access this document'
                });
            }
            canDownload = Boolean(grant.permissions?.canDownload);
            if (wantsDownload && !canDownload) {
                return res.status(403).json({ message: 'Download permission was not granted for this document' });
            }
        }

        let accessUrl = doc.secureUrl;
        if (doc.storageType === 'authenticated' && doc.storagePublicId) {
            const signed = getSignedCloudinaryUrl(doc.storagePublicId, doc.storageResourceType, 120);
            if (signed) accessUrl = signed;
        }

        await logAuditEvent({
            req,
            patientId: doc.ownerId,
            actorId: req.user._id,
            actorRole: req.user.role,
            actorName: req.user.username || req.user.role,
            action: wantsDownload ? 'DOCUMENT_DOWNLOADED' : 'DOCUMENT_VIEWED',
            resourceType: 'HealthDocument',
            resourceId: doc._id,
            consentGrantId: grant ? grant._id : null,
            metadata: { title: doc.title }
        });

        return res.json({
            document: doc,
            accessUrl,
            expiresInSeconds: 120,
            permissions: {
                canView: true,
                canDownload
            }
        });
    } catch (error) {
        console.error('Error accessing document:', error);
        return res.status(500).json({ message: 'Server error accessing document' });
    }
});

// Delete a document owned by patient
router.delete('/documents/:id', protect, authorize('Patient'), async (req, res) => {
    try {
        const doc = await HealthDocument.findOne({ _id: req.params.id, ownerId: req.user._id, isDeleted: false });
        if (!doc) return res.status(404).json({ message: 'Document not found' });

        doc.isDeleted = true;
        await doc.save();

        if (doc.storagePublicId && doc.storageType === 'authenticated') {
            await deletePrivateFromCloudinary(doc.storagePublicId, doc.storageResourceType);
        }

        await logAuditEvent({
            req,
            patientId: req.user._id,
            actorId: req.user._id,
            actorRole: 'Patient',
            actorName: req.user.username || 'Patient',
            action: 'DOCUMENT_DELETED',
            resourceType: 'HealthDocument',
            resourceId: doc._id,
            metadata: { title: doc.title }
        });

        return res.json({ message: 'Document deleted successfully' });
    } catch (error) {
        console.error('Error deleting document:', error);
        return res.status(500).json({ message: 'Server error deleting document' });
    }
});

module.exports = router;
