const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const Prescription = require('../models/Prescription');
const User = require('../models/User');
const Medicine = require('../models/Medicine');
const Inventory = require('../models/Inventory');

function haversineKm(lat1, lon1, lat2, lon2) {
    const toRad = (d) => (d * Math.PI) / 180;
    const R = 6371;
    const dLat = toRad(lat2 - lat1);
    const dLon = toRad(lon2 - lon1);
    const a =
        Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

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

// Unified Locality Facility Directory (Doctors, Pathologists, Pharmacists + live medicine stock search)
router.get('/facilities', async (req, res) => {
    try {
        const { role, lat, lng, radiusKm, speciality, medicine, q } = req.query;

        const allowedRoles = ['Doctor', 'Pathologist', 'Pharmacist'];
        const filter = {
            role: role && allowedRoles.includes(role) ? role : { $in: allowedRoles },
            isVerified: true
        };

        if (speciality && speciality !== 'All') {
            filter.speciality = speciality;
        }
        if (q && q.trim()) {
            const regex = new RegExp(q.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
            filter.$or = [{ username: regex }, { hospital: regex }, { address: regex }, { speciality: regex }];
        }

        let facilities = await User.find(filter)
            .select('_id username role speciality experienceYears consultationFee rating reviewCount hospital imageInitials address location isAvailable isVerified operatingHours labTestsProvided')
            .lean();

        const userLat = lat !== undefined ? parseFloat(lat) : null;
        const userLng = lng !== undefined ? parseFloat(lng) : null;
        const maxRadius = radiusKm !== undefined ? parseFloat(radiusKm) : null;

        if (userLat !== null && !isNaN(userLat) && userLng !== null && !isNaN(userLng)) {
            facilities = facilities.map(f => {
                const fLat = f.location?.lat;
                const fLng = f.location?.lng;
                const distanceKm = (typeof fLat === 'number' && typeof fLng === 'number')
                    ? Number(haversineKm(userLat, userLng, fLat, fLng).toFixed(2))
                    : null;
                return { ...f, distanceKm };
            });

            if (maxRadius !== null && !isNaN(maxRadius)) {
                facilities = facilities.filter(f => f.distanceKm === null || f.distanceKm <= maxRadius);
            }

            facilities.sort((a, b) => {
                if (a.distanceKm === null) return 1;
                if (b.distanceKm === null) return -1;
                return a.distanceKm - b.distanceKm;
            });
        }

        // If medicine stock query is requested for Pharmacies, attach matched stock items
        if (medicine && medicine.trim()) {
            const medRegex = new RegExp(medicine.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
            const pharmaIds = facilities.filter(f => f.role === 'Pharmacist').map(f => f._id);
            const stocks = await Inventory.find({
                pharmacistId: { $in: pharmaIds },
                medicineName: medRegex,
                quantity: { $gt: 0 }
            }).lean();

            const byPharma = new Map();
            for (const item of stocks) {
                const key = item.pharmacistId.toString();
                if (!byPharma.has(key)) byPharma.set(key, []);
                byPharma.get(key).push({
                    medicineName: item.medicineName,
                    quantity: item.quantity,
                    price: item.price,
                    expiryDate: item.expiryDate
                });
            }

            facilities = facilities.map(f => {
                if (f.role !== 'Pharmacist') return f;
                const matches = byPharma.get(f._id.toString()) || [];
                return {
                    ...f,
                    matchedMedicines: matches,
                    hasRequestedMedicine: matches.length > 0
                };
            });
        }

        return res.json(facilities);
    } catch (error) {
        console.error('Error querying locality facilities:', error);
        return res.status(500).json({ message: 'Server error' });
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
