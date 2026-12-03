const express = require('express');
const router = express.Router();
const { protect, authorize } = require('../middleware/authMiddleware');
const Prescription = require('../models/Prescription');
const User = require('../models/User');
const Inventory = require('../models/Inventory');
const ConsentGrant = require('../models/ConsentGrant');
const abhaController = require('../controllers/abhaController');
const { resolvePatient, buildPatientRecordFilter } = require('../utils/patientResolver');
const { findActiveGrant } = require('../services/consentService');
const { logAuditEvent } = require('../services/auditService');

// Get Dashboard Stats
router.get('/dashboard-stats', protect, authorize('Pharmacist'), async (req, res) => {
    try {
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        const tomorrow = new Date(today);
        tomorrow.setDate(tomorrow.getDate() + 1);
        
        const prescriptionsToday = await Bill.countDocuments({ 
            pharmacistId: req.user.id,
            createdAt: { $gte: today, $lt: tomorrow } 
        });
        
        const pendingOrders = await Prescription.countDocuments({ fulfillmentStatus: 'Unfulfilled' });

        const uniqueAbhaIds = await Bill.distinct('abhaId', { pharmacistId: req.user.id });
        const provider = await User.findById(req.user.id);
        const allPatientIds = [...new Set([...uniqueAbhaIds, ...(provider.patients || [])])];
        
        res.json({
            prescriptionsToday,
            pendingOrders, 
            totalCustomers: allPatientIds.length
        });
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Register Patient via ABHA OTP (Pharmacist)
router.post('/patients/abha-register', protect, authorize('Pharmacist'), abhaController.registerPatientViaAbha);

// Get Pharmacist's Patients (scoped to billed, registered, or actively consenting patients)
router.get('/patients', protect, authorize('Pharmacist'), async (req, res) => {
    try {
        const provider = await User.findById(req.user.id);
        const billedAbhaIds = await Bill.distinct('abhaId', { pharmacistId: req.user.id });
        const activeGrants = await ConsentGrant.find({
            granteeId: req.user._id,
            status: 'ACTIVE',
            expiresAt: { $gt: new Date() }
        }).select('patientId');
        const consentedPatientIds = activeGrants.map(g => g.patientId);
        const allAbhaIds = [...new Set([...billedAbhaIds.filter(Boolean), ...(provider.patients || [])])];

        const patients = await User.find({
            role: 'Patient',
            $or: [
                { _id: { $in: consentedPatientIds } },
                ...(allAbhaIds.length > 0 ? [{ abhaId: { $in: allAbhaIds } }] : [])
            ]
        }).select('-password -privateKey -aadhaarNumber');
        res.json(patients);
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Get Pharmacist's Prescriptions (scoped ONLY to patients with active ConsentGrant)
router.get('/prescriptions', protect, authorize('Pharmacist'), async (req, res) => {
    try {
        const now = new Date();
        const activeGrants = await ConsentGrant.find({
            granteeId: req.user._id,
            status: 'ACTIVE',
            expiresAt: { $gt: now },
            scopes: 'PRESCRIPTIONS'
        });

        if (activeGrants.length === 0) {
            return res.json([]);
        }

        const patientIds = activeGrants.map(g => g.patientId);
        const patients = await User.find({ _id: { $in: patientIds } }).select('_id abhaId');
        const idStrings = patients.map(p => p._id.toString());
        const abhaIds = patients.map(p => p.abhaId).filter(Boolean);

        const prescriptions = await Prescription.find({
            fulfillmentStatus: 'Unfulfilled',
            abhaId: { $in: [...idStrings, ...abhaIds] }
        }).sort({ date: -1 });
        res.json(prescriptions);
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Lookup a specific patient's prescriptions with ConsentGrant verification
router.get('/patients/:abhaId/prescriptions', protect, authorize('Pharmacist'), async (req, res) => {
    try {
        const patient = await resolvePatient(req.params.abhaId);
        if (!patient) {
            return res.status(404).json({ message: 'Patient not found' });
        }

        const grant = await findActiveGrant({
            patientId: patient._id,
            granteeId: req.user._id,
            requiredScope: 'PRESCRIPTIONS'
        });

        if (!grant) {
            return res.status(403).json({
                consentRequired: true,
                message: 'Patient consent is required to access prescriptions.',
                patient: {
                    _id: patient._id,
                    username: patient.username,
                    abhaId: patient.abhaId
                }
            });
        }

        const filter = buildPatientRecordFilter(patient);
        const prescriptions = await Prescription.find(filter).sort({ date: -1 });

        await logAuditEvent({
            req,
            patientId: patient._id,
            actorId: req.user._id,
            actorRole: 'Pharmacist',
            actorName: req.user.username || 'Pharmacist',
            action: 'PRESCRIPTION_VIEWED',
            resourceType: 'PatientProfile',
            resourceId: patient._id,
            consentGrantId: grant._id
        });

        res.json(prescriptions);
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Update Prescription Pharmacist Notes (Consent-checked)
router.put('/prescriptions/:id/notes', protect, authorize('Pharmacist'), async (req, res) => {
    try {
        const { pharmacistNotes } = req.body;
        const prescription = await Prescription.findById(req.params.id);

        if (!prescription) return res.status(404).json({ message: 'Prescription not found' });

        const patient = await resolvePatient(prescription.abhaId);
        if (patient) {
            const grant = await findActiveGrant({
                patientId: patient._id,
                granteeId: req.user._id,
                requiredScope: 'PRESCRIPTIONS',
                prescriptionId: prescription._id
            });
            if (!grant) {
                return res.status(403).json({
                    consentRequired: true,
                    message: 'Active patient consent is required to annotate this prescription'
                });
            }
        }

        if (pharmacistNotes !== undefined) prescription.pharmacistNotes = pharmacistNotes;

        await prescription.save();
        res.json(prescription);
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Get Inventory
router.get('/inventory', protect, authorize('Pharmacist'), async (req, res) => {
    try {
        const inventory = await Inventory.find({ pharmacistId: req.user.id }).sort({ medicineName: 1 });
        res.json(inventory);
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Add or Update Inventory Item
router.post('/inventory', protect, authorize('Pharmacist'), async (req, res) => {
    try {
        const { medicineName, quantity, price, expiryDate } = req.body;

        if (!medicineName || quantity === undefined || price === undefined) {
            return res.status(400).json({ message: 'Medicine Name, Quantity, and Price are required' });
        }

        // Try to find if this medicine is already in the pharmacist's inventory
        let item = await Inventory.findOne({ pharmacistId: req.user.id, medicineName });

        if (item) {
            // Update existing
            item.quantity += quantity; // Or just set it if we want absolute override. Let's do absolute override for now since they might be doing inventory count.
            // Wait, the plan was just to add stock or update. Let's just override quantity if it exists, or maybe add.
            // A realistic system would add. But an absolute set is safer for a simple app. We'll set absolute.
            item.quantity = quantity;
            item.price = price;
            if (expiryDate) item.expiryDate = expiryDate;
            await item.save();
        } else {
            // Create new
            item = await Inventory.create({
                pharmacistId: req.user.id,
                medicineName,
                quantity,
                price,
                expiryDate
            });
        }

        res.status(201).json(item);
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Inventory Stock & Expiry Alerts
router.get('/inventory/alerts', protect, authorize('Pharmacist'), async (req, res) => {
    try {
        const allItems = await Inventory.find({ pharmacistId: req.user.id });
        const now = new Date();
        const soon = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);

        const outOfStock = allItems.filter(i => i.quantity <= 0);
        const lowStock = allItems.filter(i => i.quantity > 0 && i.quantity <= 10);
        const expired = allItems.filter(i => i.expiryDate && new Date(i.expiryDate) <= now);
        const expiringSoon = allItems.filter(i => i.expiryDate && new Date(i.expiryDate) > now && new Date(i.expiryDate) <= soon);

        res.json({
            outOfStock,
            lowStock,
            expired,
            expiringSoon
        });
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Server error fetching inventory alerts' });
    }
});

const Bill = require('../models/Bill');

// Generate Bill
router.post('/bills', protect, authorize('Pharmacist'), async (req, res) => {
    try {
        const { abhaId, patientName, prescriptionId, medicines, grandTotal } = req.body;

        if (!medicines || medicines.length === 0) {
            return res.status(400).json({ message: 'No medicines provided for billing' });
        }

        let linkedPrescription = null;
        let linkedPatient = null;
        if (prescriptionId) {
            linkedPrescription = await Prescription.findById(prescriptionId);
            if (!linkedPrescription) {
                return res.status(404).json({ message: 'Linked prescription not found' });
            }
            linkedPatient = await resolvePatient(linkedPrescription.abhaId);
            if (linkedPatient) {
                const grant = await findActiveGrant({
                    patientId: linkedPatient._id,
                    granteeId: req.user._id,
                    requiredScope: 'PRESCRIPTIONS',
                    prescriptionId: linkedPrescription._id,
                    requireFulfill: true
                });
                if (!grant) {
                    return res.status(403).json({
                        consentRequired: true,
                        message: 'Active patient consent with fulfillment permission is required to dispense this prescription.'
                    });
                }
            }
        }

        // Atomic stock deduction + server-authoritative pricing
        const decremented = [];
        const normalizedMedicines = [];
        let computedGrandTotal = 0;

        try {
            for (const item of medicines) {
                const qty = Number(item.quantity);
                if (!item.medicineName || isNaN(qty) || qty <= 0) {
                    const err = new Error(`Invalid medicine quantity for ${item.medicineName || 'item'}`);
                    err.statusCode = 400;
                    throw err;
                }

                const existingInv = await Inventory.findOne({
                    pharmacistId: req.user.id,
                    medicineName: item.medicineName
                });

                let unitPrice = Number(item.pricePerUnit) || 0;

                if (existingInv) {
                    const updatedInv = await Inventory.findOneAndUpdate(
                        { _id: existingInv._id, quantity: { $gte: qty } },
                        { $inc: { quantity: -qty } },
                        { returnDocument: 'after' }
                    );
                    if (!updatedInv) {
                        const err = new Error(`Insufficient stock for ${item.medicineName}. Available: ${existingInv.quantity}`);
                        err.statusCode = 409;
                        throw err;
                    }
                    decremented.push({ id: existingInv._id, qty });
                    unitPrice = existingInv.price; // Authoritative server inventory price
                } else if (unitPrice < 0) {
                    const err = new Error(`Invalid price for ${item.medicineName}`);
                    err.statusCode = 400;
                    throw err;
                }

                const lineTotal = Number((unitPrice * qty).toFixed(2));
                computedGrandTotal += lineTotal;
                normalizedMedicines.push({
                    medicineName: item.medicineName,
                    quantity: qty,
                    pricePerUnit: unitPrice,
                    total: lineTotal
                });
            }
        } catch (billingErr) {
            // Rollback any prior atomic decrements if a later item failed
            for (const dec of decremented) {
                await Inventory.updateOne({ _id: dec.id }, { $inc: { quantity: dec.qty } });
            }
            return res.status(billingErr.statusCode || 400).json({ message: billingErr.message });
        }

        computedGrandTotal = Number(computedGrandTotal.toFixed(2));

        const newBill = await Bill.create({
            pharmacistId: req.user.id,
            abhaId,
            patientName: patientName || 'Guest Patient',
            prescriptionId,
            medicines: normalizedMedicines,
            grandTotal: computedGrandTotal
        });

        // Mark the prescription as fulfilled
        if (linkedPrescription) {
            linkedPrescription.fulfillmentStatus = 'Fulfilled';
            await linkedPrescription.save();

            if (linkedPatient) {
                await logAuditEvent({
                    req,
                    patientId: linkedPatient._id,
                    actorId: req.user._id,
                    actorRole: 'Pharmacist',
                    actorName: req.user.username || 'Pharmacist',
                    action: 'PRESCRIPTION_FULFILLED',
                    resourceType: 'Prescription',
                    resourceId: linkedPrescription._id,
                    metadata: { billId: newBill._id, grandTotal }
                });
            }
        }

        res.status(201).json(newBill);
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Server error while creating bill' });
    }
});

module.exports = router;
