const mongoose = require('mongoose');

const userSchema = new mongoose.Schema({
    username: {
        type: String,
        required: false, // Optional for ABHA users initially
        unique: true,
        sparse: true // Allow nulls/missing to not conflict
    },
    email: {
        type: String,
        required: false,
        unique: true,
        sparse: true
    },
    password: {
        type: String,
        required: false,
    },
    age: {
        type: Number,
    },
    gender: {
        type: String,
        enum: ['Male', 'Female', 'Other'],
    },
    role: {
        type: String,
        enum: ['Doctor', 'Patient', 'Pharmacist', 'Pathologist', 'Admin'],
        default: 'Patient',
    },
    // Verification & Compliance Fields
    isVerified: {
        type: Boolean,
        default: false, // For Doctor, Pharmacist, Pathologist defaults to false; Patient is true
    },
    verificationDocuments: [{
        url: { type: String },
        originalName: { type: String },
        uploadedAt: { type: Date, default: Date.now }
    }],
    aiVerification: {
        status: {
            type: String,
            enum: ['pending', 'verified', 'rejected', 'not_required'],
            default: 'not_required'
        },
        confidenceScore: { type: Number },
        documentTypeDetected: { type: String },
        extractedRegistrationNumber: { type: String },
        extractedName: { type: String },
        notes: { type: String },
        verifiedAt: { type: Date }
    },
    humanVerification: {
        status: {
            type: String,
            enum: ['pending', 'verified', 'rejected', 'not_required'],
            default: 'not_required'
        },
        verifiedBy: { type: String },
        notes: { type: String },
        verifiedAt: { type: Date }
    },
    abhaId: {
        type: String,
        unique: true,
        sparse: true, // Only for patients
    },
    aadhaarNumber: {
        type: String,
        select: false, // Don't return by default
    },
    publicKey: {
        type: String, // Store PEM formatted key
    },
    privateKey: {
        type: String, // Store PEM formatted key
        select: false, // Ensure not returned in normal queries
    },
    // New Profile Fields
    address: {
        type: String,
    },
    location: {
        lat: { type: Number },
        lng: { type: Number },
    },
    routine: {
        morning: { type: String, default: '08:00 AM' },
        afternoon: { type: String, default: '01:00 PM' },
        evening: { type: String, default: '05:00 PM' },
        night: { type: String, default: '09:00 PM' }
    },
    customMedicines: [{
        id: { type: String },
        name: { type: String },
        dosage: { type: String },
        timing: { type: String },
        context: { type: String },
        instruction: { type: String },
        durationDays: { type: Number, default: 0 },
        startDate: { type: Date, default: Date.now },
        frequencyType: { type: String, enum: ['DAILY', 'SPECIFIC_DAYS', 'AS_NEEDED'], default: 'DAILY' },
        selectedDays: [{ type: Number }],
        conditionTag: { type: String, default: '' }
    }],
    deletedReminders: [{
        type: String
    }],
    mobileNumber: {
        type: String,
        trim: true,
    },
    bloodGroup: {
        type: String,
        enum: ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-', 'Unknown', ''],
        default: '',
    },
    allergies: [{
        type: String,
        trim: true,
    }],
    operatingHours: {
        open: { type: String, default: '09:00' },
        close: { type: String, default: '18:00' },
        slotMinutes: { type: Number, default: 15 },
        workingDays: { type: [Number], default: [1, 2, 3, 4, 5, 6] }
    },
    isAvailable: {
        type: Boolean,
        default: true,
    },

    // Doctor Specific Fields
    speciality: {
        type: String,
    },
    experienceYears: {
        type: Number,
    },
    consultationFee: {
        type: Number,
    },
    rating: {
        type: Number,
        default: 0,
    },
    reviewCount: {
        type: Number,
        default: 0,
    },
    hospital: {
        type: String,
    },
    imageInitials: {
        type: String,
    },
    // Track patients that a doctor/pharmacist has explicitly registered/interacted with
    patients: [{
        type: String
    }],
    labTestsProvided: [{
        type: String
    }]
}, { timestamps: true });

module.exports = mongoose.model('User', userSchema);
