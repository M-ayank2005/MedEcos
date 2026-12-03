const mongoose = require('mongoose');

const consentGrantSchema = new mongoose.Schema({
    patientId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true,
        index: true
    },
    granteeId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true,
        index: true
    },
    granteeRole: {
        type: String,
        enum: ['Doctor', 'Pharmacist', 'Pathologist'],
        required: true
    },
    appointmentId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Appointment'
    },
    purpose: {
        type: String,
        required: true,
        trim: true
    },
    initiatedBy: {
        type: String,
        enum: ['PATIENT', 'PROVIDER'],
        required: true
    },
    status: {
        type: String,
        enum: ['PENDING', 'ACTIVE', 'REJECTED', 'REVOKED', 'EXPIRED'],
        default: 'PENDING',
        index: true
    },
    scopes: [{
        type: String,
        enum: ['PRESCRIPTIONS', 'LAB_REPORTS', 'VAULT_DOCUMENTS', 'ALLERGIES_PROFILE']
    }],
    allowedDocumentIds: [{
        type: mongoose.Schema.Types.ObjectId,
        ref: 'HealthDocument'
    }],
    allowedPrescriptionIds: [{
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Prescription'
    }],
    permissions: {
        canView: { type: Boolean, default: true },
        canDownload: { type: Boolean, default: false },
        canFulfill: { type: Boolean, default: false }
    },
    expiresAt: {
        type: Date,
        required: true,
        index: true
    },
    approvedAt: {
        type: Date
    },
    revokedAt: {
        type: Date
    },
    revokeReason: {
        type: String
    }
}, { timestamps: true });

consentGrantSchema.index({ patientId: 1, granteeId: 1, status: 1 });

module.exports = mongoose.model('ConsentGrant', consentGrantSchema);
