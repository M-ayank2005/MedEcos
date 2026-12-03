const mongoose = require('mongoose');

const auditLogSchema = new mongoose.Schema({
    patientId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true,
        index: true
    },
    actorId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User'
    },
    actorRole: {
        type: String,
        enum: ['Patient', 'Doctor', 'Pharmacist', 'Pathologist', 'Admin', 'ExternalShare'],
        required: true
    },
    actorName: {
        type: String,
        default: 'System'
    },
    action: {
        type: String,
        enum: [
            'DOCUMENT_UPLOADED',
            'DOCUMENT_DELETED',
            'DOCUMENT_VIEWED',
            'DOCUMENT_DOWNLOADED',
            'CONSENT_REQUESTED',
            'CONSENT_APPROVED',
            'CONSENT_REJECTED',
            'CONSENT_REVOKED',
            'PRESCRIPTION_VIEWED',
            'PRESCRIPTION_CREATED',
            'PRESCRIPTION_FULFILLED',
            'LAB_REPORT_UPLOADED',
            'LAB_REPORT_VIEWED',
            'SHARE_LINK_CREATED',
            'SHARE_LINK_VERIFIED',
            'SHARE_LINK_FAILED_PIN',
            'SHARE_LINK_REVOKED'
        ],
        required: true
    },
    resourceType: {
        type: String,
        enum: ['HealthDocument', 'Prescription', 'LabTestOrder', 'ConsentGrant', 'ShareLink', 'PatientProfile']
    },
    resourceId: {
        type: mongoose.Schema.Types.ObjectId
    },
    consentGrantId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'ConsentGrant'
    },
    shareLinkId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'ShareLink'
    },
    ipAddress: {
        type: String
    },
    userAgent: {
        type: String
    },
    metadata: {
        type: mongoose.Schema.Types.Mixed
    }
}, { timestamps: true });

auditLogSchema.index({ patientId: 1, createdAt: -1 });

module.exports = mongoose.model('AuditLog', auditLogSchema);
