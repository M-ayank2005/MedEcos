const mongoose = require('mongoose');

const healthDocumentSchema = new mongoose.Schema({
    ownerId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true,
        index: true
    },
    folderId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'HealthFolder',
        required: true,
        index: true
    },
    title: {
        type: String,
        required: true,
        trim: true
    },
    category: {
        type: String,
        enum: ['PRESCRIPTION', 'LAB_REPORT', 'DISCHARGE_BILL', 'INSURANCE', 'OTHER'],
        default: 'OTHER'
    },
    fileType: {
        type: String,
        enum: ['pdf', 'image'],
        required: true
    },
    mimeType: {
        type: String,
        required: true
    },
    fileSize: {
        type: Number,
        required: true,
        default: 0
    },
    storagePublicId: {
        type: String,
        default: ''
    },
    storageResourceType: {
        type: String,
        enum: ['image', 'raw'],
        default: 'raw'
    },
    storageType: {
        type: String,
        enum: ['authenticated', 'upload', 'external'],
        default: 'authenticated'
    },
    secureUrl: {
        type: String,
        default: ''
    },
    sha256Checksum: {
        type: String,
        default: ''
    },
    sourceRef: {
        model: { type: String, enum: ['Prescription', 'LabTestOrder', 'Manual'], default: 'Manual' },
        id: { type: mongoose.Schema.Types.ObjectId }
    },
    notes: {
        type: String,
        default: ''
    },
    documentDate: {
        type: Date,
        default: Date.now
    },
    isDeleted: {
        type: Boolean,
        default: false,
        index: true
    }
}, { timestamps: true });

healthDocumentSchema.index({ ownerId: 1, folderId: 1, isDeleted: 1 });

module.exports = mongoose.model('HealthDocument', healthDocumentSchema);
