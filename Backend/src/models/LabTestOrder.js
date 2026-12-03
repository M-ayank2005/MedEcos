const mongoose = require('mongoose');

const labTestOrderSchema = new mongoose.Schema({
    patientId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true
    },
    patientName: {
        type: String,
        required: true
    },
    pathologistId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true
    },
    doctorId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User'
    },
    testName: {
        type: String,
        required: true
    },
    prescriptionId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Prescription'
    },
    status: {
        type: String,
        enum: ['Pending', 'In_Progress', 'Completed'],
        default: 'Pending'
    },
    dateRequested: {
        type: Date,
        default: Date.now
    },
    dateCompleted: {
        type: Date
    },
    notes: {
        type: String
    },
    resultSummary: {
        type: String
    },
    structuredResults: [{
        parameter: { type: String },
        value: { type: String },
        unit: { type: String },
        referenceRange: { type: String },
        flag: { type: String }
    }],
    reportPdf: {
        type: String // Cloudinary secure URL for the PDF
    }
}, { timestamps: true });

module.exports = mongoose.model('LabTestOrder', labTestOrderSchema);
