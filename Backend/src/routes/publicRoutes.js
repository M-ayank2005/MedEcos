const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const Prescription = require('../models/Prescription');
const User = require('../models/User');
const Medicine = require('../models/Medicine');

// Verify Prescription Signature (non-PHI cryptographic authenticity check)
router.get('/verify-prescription/:id', async (req, res) => {
    try {
        const prescription = await Prescription.findById(req.params.id);

        if (!prescription) {
            return res.status(404).json({ message: 'Prescription not found' });
        }

        if (!prescription.digitalSignature) {
            return res.status(400).json({ message: 'Prescription does not have a digital signature' });
        }

        const doctor = await User.findById(prescription.doctorId);

        if (!doctor || !doctor.publicKey) {
            return res.status(404).json({ message: 'Doctor or public key not found for verification' });
        }

        if (!prescription.signaturePayload) {
            return res.status(400).json({ message: 'Prescription does not have a signature payload to verify against.' });
        }

        const payload = prescription.signaturePayload;
        const verify = crypto.createVerify('SHA256');
        verify.update(payload);
        verify.end();

        const isAuthentic = verify.verify(doctor.publicKey, prescription.digitalSignature, 'base64');

        res.json({
            prescriptionId: prescription._id,
            isAuthentic,
            signedBy: doctor.username || 'Unknown Doctor',
            date: prescription.date
        });
    } catch (error) {
        if (error.kind === 'ObjectId') {
            return res.status(404).json({ message: 'Invalid Prescription ID format' });
        }
        res.status(500).json({ message: 'Server error during verification' });
    }
});

// Get all verified doctors (public non-sensitive directory projection)
router.get('/doctors', async (req, res) => {
    try {
        const doctors = await User.find({ role: 'Doctor', isVerified: true })
            .select('_id username speciality experienceYears consultationFee rating reviewCount hospital imageInitials address location isAvailable isVerified operatingHours');
        res.json(doctors);
    } catch (error) {
        res.status(500).json({ message: 'Server error' });
    }
});

// Get all medicines
router.get('/medicines', async (req, res) => {
    try {
        const medicines = await Medicine.find().sort({ name: 1 });
        res.json(medicines);
    } catch (error) {
        res.status(500).json({ message: 'Server error' });
    }
});

module.exports = router;
