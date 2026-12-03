const mongoose = require('mongoose');

const shareLinkSchema = new mongoose.Schema({
    ownerId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true,
        index: true
    },
    tokenHash: {
        type: String,
        required: true,
        unique: true
    },
    shortCode: {
        type: String,
        required: true,
        unique: true,
        uppercase: true
    },
    title: {
        type: String,
        required: true,
        trim: true
    },
    recipientLabel: {
        type: String,
        trim: true,
        default: 'External Healthcare Provider'
    },
    documentIds: [{
        type: mongoose.Schema.Types.ObjectId,
        ref: 'HealthDocument'
    }],
    prescriptionIds: [{
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Prescription'
    }],
    labOrderIds: [{
        type: mongoose.Schema.Types.ObjectId,
        ref: 'LabTestOrder'
    }],
    pinHash: {
        type: String,
        required: true
    },
    allowDownload: {
        type: Boolean,
        default: false
    },
    maxViews: {
        type: Number,
        default: 5,
        min: 1,
        max: 100
    },
    viewCount: {
        type: Number,
        default: 0
    },
    failedPinAttempts: {
        type: Number,
        default: 0
    },
    lockedUntil: {
        type: Date
    },
    expiresAt: {
        type: Date,
        required: true,
        index: true
    },
    isRevoked: {
        type: Boolean,
        default: false
    }
}, { timestamps: true });

module.exports = mongoose.model('ShareLink', shareLinkSchema);
