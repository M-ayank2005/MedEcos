const express = require('express');
const router = express.Router();
const { protect, authorize } = require('../middleware/authMiddleware');
const Prescription = require('../models/Prescription');
const User = require('../models/User');
const Appointment = require('../models/Appointment');
const LabTestOrder = require('../models/LabTestOrder');
const abhaController = require('../controllers/abhaController');
const { resolvePatient, buildPatientRecordFilter } = require('../utils/patientResolver');
const { findActiveGrant } = require('../services/consentService');
const { logAuditEvent } = require('../services/auditService');

const crypto = require('crypto');

// Create Prescription
router.post('/prescriptions', protect, authorize('Doctor'), async (req, res) => {
    try {
        const { abhaId, patientName, patientAge, patientGender, diagnosis, medicines, labTests } = req.body;

        if (!abhaId || !patientName || !diagnosis || !medicines) {
            return res.status(400).json({ message: 'Please provide all required fields' });
        }

        // Fetch the doctor's private key
        const doctor = await User.findById(req.user.id).select('+privateKey');
        if (!doctor || !doctor.privateKey) {
            return res.status(500).json({ message: 'Doctor digital signature key not found' });
        }

        // Create a deterministic payload string
        const payload = JSON.stringify({ abhaId, diagnosis, medicines, labTests });

        // Sign the payload
        const sign = crypto.createSign('SHA256');
        sign.update(payload);
        sign.end();
        const digitalSignature = sign.sign(doctor.privateKey, 'base64');

        const prescription = await Prescription.create({
            abhaId,
            patientName,
            patientAge,
            patientGender,
            doctorId: req.user.id,
            doctorName: req.user.username || 'Unknown Doctor', // Fallback
            diagnosis,
            medicines,
            labTests,
            digitalSignature,
            signaturePayload: payload
        });

        // Mark the active appointment as Completed
        const appointmentFilter = {
            doctorId: req.user.id,
            status: { $in: ['Pending', 'Confirmed'] }
        };
        const resolvedPatient = await resolvePatient(abhaId);
        if (resolvedPatient) {
            appointmentFilter.$or = [
                { abhaId: abhaId },
                { patientId: resolvedPatient._id }
            ];
        } else {
            appointmentFilter.abhaId = abhaId;
        }
        const appointment = await Appointment.findOne(appointmentFilter).sort({ date: 1 });

        if (appointment) {
            appointment.status = 'Completed';
            await appointment.save();
        }

        if (resolvedPatient) {
            await logAuditEvent({
                req,
                patientId: resolvedPatient._id,
                actorId: req.user._id,
                actorRole: 'Doctor',
                actorName: req.user.username || 'Doctor',
                action: 'PRESCRIPTION_CREATED',
                resourceType: 'Prescription',
                resourceId: prescription._id,
                metadata: { diagnosis }
            });
        }

        res.status(201).json(prescription);
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Search Patient by ABHA or User ID (returns identity + consent status; clinical history requires ConsentGrant)
router.get('/patients/:abhaId', protect, authorize('Doctor'), async (req, res) => {
    try {
        const patient = await resolvePatient(req.params.abhaId);
        if (!patient) {
            return res.status(404).json({ message: 'Patient not found' });
        }
        const activeGrant = await findActiveGrant({
            patientId: patient._id,
            granteeId: req.user._id,
            requiredScope: 'PRESCRIPTIONS'
        });
        res.json({
            _id: patient._id,
            username: patient.username,
            abhaId: patient.abhaId,
            age: patient.age,
            gender: patient.gender,
            bloodGroup: patient.bloodGroup,
            consentActive: Boolean(activeGrant),
            consentExpiresAt: activeGrant ? activeGrant.expiresAt : null
        });
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Register Patient via ABHA OTP
router.post('/patients/abha-register', protect, authorize('Doctor'), abhaController.registerPatientViaAbha);
// Get Patient Prescriptions (Consent-enforced)
router.get('/prescriptions/:abhaId', protect, authorize('Doctor'), async (req, res) => {
    try {
        const patient = await resolvePatient(req.params.abhaId);
        if (!patient) {
            return res.status(404).json({ message: 'Patient not found' });
        }

        const activeGrant = await findActiveGrant({
            patientId: patient._id,
            granteeId: req.user._id,
            requiredScope: 'PRESCRIPTIONS'
        });

        if (!activeGrant) {
            return res.status(403).json({
                consentRequired: true,
                message: 'Active patient consent is required to view this patient\'s medical history.',
                patient: {
                    _id: patient._id,
                    username: patient.username,
                    abhaId: patient.abhaId
                }
            });
        }

        const filter = buildPatientRecordFilter(patient);
        if (activeGrant.allowedPrescriptionIds && activeGrant.allowedPrescriptionIds.length > 0) {
            filter._id = { $in: activeGrant.allowedPrescriptionIds };
        }
        const prescriptions = await Prescription.find(filter).sort({ date: -1 });

        await logAuditEvent({
            req,
            patientId: patient._id,
            actorId: req.user._id,
            actorRole: 'Doctor',
            actorName: req.user.username || 'Doctor',
            action: 'PRESCRIPTION_VIEWED',
            resourceType: 'PatientProfile',
            resourceId: patient._id,
            consentGrantId: activeGrant._id,
            metadata: { count: prescriptions.length }
        });

        res.json(prescriptions);
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Get Patient Lab Orders & Completed Reports (Consent-enforced)
router.get('/patients/:abhaId/lab-orders', protect, authorize('Doctor'), async (req, res) => {
    try {
        const patient = await resolvePatient(req.params.abhaId);
        if (!patient) {
            return res.status(404).json({ message: 'Patient not found' });
        }

        const activeGrant = await findActiveGrant({
            patientId: patient._id,
            granteeId: req.user._id,
            requiredScope: 'LAB_REPORTS'
        });
        if (!activeGrant) {
            return res.status(403).json({
                consentRequired: true,
                message: 'Active patient consent is required to view diagnostic lab reports.',
                patient: { _id: patient._id, username: patient.username, abhaId: patient.abhaId }
            });
        }

        const orders = await LabTestOrder.find({ patientId: patient._id })
            .populate('pathologistId', 'username address')
            .sort({ createdAt: -1 });

        await logAuditEvent({
            req,
            patientId: patient._id,
            actorId: req.user._id,
            actorRole: 'Doctor',
            actorName: req.user.username || 'Doctor',
            action: 'LAB_REPORT_VIEWED',
            resourceType: 'PatientProfile',
            resourceId: patient._id,
            consentGrantId: activeGrant._id,
            metadata: { count: orders.length }
        });

        res.json(orders);
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Order a Lab Test directly to a preferred local Pathologist
router.post('/lab-orders', protect, authorize('Doctor'), async (req, res) => {
    try {
        const { patientIdentifier, pathologistId, testName, prescriptionId, notes } = req.body;
        if (!patientIdentifier || !pathologistId || !testName) {
            return res.status(400).json({ message: 'patientIdentifier, pathologistId, and testName are required' });
        }

        const patient = await resolvePatient(patientIdentifier);
        if (!patient) return res.status(404).json({ message: 'Patient not found' });

        const lab = await User.findOne({ _id: pathologistId, role: 'Pathologist', isVerified: true });
        if (!lab) return res.status(404).json({ message: 'Verified Pathologist lab not found' });

        const order = await LabTestOrder.create({
            patientId: patient._id,
            patientName: patient.username || 'Patient',
            pathologistId: lab._id,
            doctorId: req.user._id,
            testName: testName.trim(),
            prescriptionId: prescriptionId || undefined,
            notes: notes || '',
            status: 'Pending'
        });

        res.status(201).json(order);
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Server error creating lab order' });
    }
});

// Get All Prescriptions written by this Doctor
router.get('/prescriptions', protect, authorize('Doctor'), async (req, res) => {
    try {
        const prescriptions = await Prescription.find({ doctorId: req.user.id }).sort({ date: -1 });
        res.json(prescriptions);
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Update Prescription Status and Notes
router.put('/prescriptions/:id/notes', protect, authorize('Doctor'), async (req, res) => {
    try {
        const { status, doctorNotes } = req.body;
        const prescription = await Prescription.findOne({ _id: req.params.id, doctorId: req.user.id });
        
        if (!prescription) return res.status(404).json({ message: 'Prescription not found' });
        
        if (status) prescription.status = status;
        if (doctorNotes !== undefined) prescription.doctorNotes = doctorNotes;
        
        await prescription.save();
        res.json(prescription);
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Get Doctor's Patients
router.get('/patients', protect, authorize('Doctor'), async (req, res) => {
    try {
        const provider = await User.findById(req.user.id);
        const uniqueAbhaIds = await Prescription.distinct('abhaId', { doctorId: req.user.id });
        const allPatientIds = [...new Set([...uniqueAbhaIds, ...(provider.patients || [])])];
        
        const patients = await User.find({ abhaId: { $in: allPatientIds }, role: 'Patient' });
        res.json(patients);
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Get Dashboard Stats
router.get('/dashboard-stats', protect, authorize('Doctor'), async (req, res) => {
    try {
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        const tomorrow = new Date(today);
        tomorrow.setDate(tomorrow.getDate() + 1);
        
        const appointmentsToday = await Appointment.countDocuments({ 
            doctorId: req.user.id, 
            date: { $gte: today, $lt: tomorrow } 
        });
        
        const pendingReports = await Appointment.countDocuments({ 
            doctorId: req.user.id, 
            status: 'Pending' 
        });
        
        const provider = await User.findById(req.user.id);
        const uniqueAbhaIds = await Prescription.distinct('abhaId', { doctorId: req.user.id });
        const allPatientIds = [...new Set([...uniqueAbhaIds, ...(provider.patients || [])])];

        res.json({
            appointmentsToday,
            pendingReports,
            totalPatients: allPatientIds.length
        });
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Get all appointments for a doctor
router.get('/appointments', protect, authorize('Doctor'), async (req, res) => {
    try {
        const appointments = await Appointment.find({ doctorId: req.user.id }).sort({ date: -1 });
        res.json(appointments);
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Accept appointment
router.post('/appointments/:id/accept', protect, authorize('Doctor'), async (req, res) => {
    try {
        const appointment = await Appointment.findOne({ _id: req.params.id, doctorId: req.user.id });
        if (!appointment) return res.status(404).json({ message: 'Appointment not found' });
        
        appointment.status = 'Confirmed';
        await appointment.save();
        res.json(appointment);
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Reschedule appointment
router.post('/appointments/:id/reschedule', protect, authorize('Doctor'), async (req, res) => {
    try {
        const { rescheduleDate, rescheduleNotes } = req.body;
        if (!rescheduleDate) return res.status(400).json({ message: 'rescheduleDate is required' });

        const appointment = await Appointment.findOne({ _id: req.params.id, doctorId: req.user.id });
        if (!appointment) return res.status(404).json({ message: 'Appointment not found' });
        
        appointment.status = 'RescheduleRequested';
        appointment.rescheduleDate = rescheduleDate;
        appointment.rescheduleNotes = rescheduleNotes;
        await appointment.save();
        res.json(appointment);
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Finish appointment
router.post('/appointments/:id/finish', protect, authorize('Doctor'), async (req, res) => {
    try {
        const appointment = await Appointment.findOne({ _id: req.params.id, doctorId: req.user.id });
        if (!appointment) return res.status(404).json({ message: 'Appointment not found' });
        
        appointment.status = 'Completed';
        await appointment.save();
        res.json(appointment);
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Server error' });
    }
});

module.exports = router;
