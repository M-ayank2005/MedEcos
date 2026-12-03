const express = require('express');
const router = express.Router();
const { protect, authorize } = require('../middleware/authMiddleware');
const Prescription = require('../models/Prescription');
const MedicineHistory = require('../models/MedicineHistory');
const Appointment = require('../models/Appointment');
const User = require('../models/User');
const LabTestOrder = require('../models/LabTestOrder');
const { uploadToCloudinary } = require('../utils/cloudinary');
const { extractPrescriptionWithAI } = require('../utils/aiPrescriptionExtractor');
const { medicalUpload } = require('../utils/uploadHelper');
const { buildPatientRecordFilter } = require('../utils/patientResolver');

// Get My Medical History (Prescriptions)
router.get('/prescriptions', protect, authorize('Patient'), async (req, res) => {
    try {
        const filter = buildPatientRecordFilter(req.user);
        const prescriptions = await Prescription.find(filter).sort({ date: -1 });

        const medicalHistory = {
            abhaId: req.user.abhaId || req.user._id.toString(),
            records: prescriptions.map(p => ({
                prescriptionId: p._id,
                doctorName: p.doctorName,
                date: p.date,
                diagnosis: p.diagnosis,
                medicines: p.medicines.map(m => m.name),
                fullMedicines: p.medicines
            }))
        };

        res.json(medicalHistory);
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Get Profile
router.get('/profile', protect, authorize('Patient'), async (req, res) => {
    res.json(req.user);
});

// Update Profile (Routine Settings, Custom Reminder Medicines, & Profile Details)
router.put('/profile', protect, authorize('Patient'), async (req, res) => {
    try {
        const { routine, customMedicines, deletedReminders, abhaId, username, mobileNumber, age, gender, bloodGroup, allergies } = req.body;
        if (routine) req.user.routine = routine;
        if (customMedicines !== undefined) req.user.customMedicines = customMedicines;
        if (deletedReminders !== undefined) req.user.deletedReminders = deletedReminders;
        if (abhaId !== undefined) req.user.abhaId = abhaId;
        if (username) req.user.username = username;
        if (mobileNumber) req.user.mobileNumber = mobileNumber;
        if (age !== undefined) req.user.age = age;
        if (gender) req.user.gender = gender;
        if (bloodGroup) req.user.bloodGroup = bloodGroup;
        if (Array.isArray(allergies)) req.user.allergies = allergies;
        await req.user.save();
        res.json(req.user);
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: error.message || 'Server error' });
    }
});

// Add Custom Reminder Medicine
router.post('/medicines', protect, authorize('Patient'), async (req, res) => {
    try {
        const { name, timing, context, instruction, dosage, durationDays, startDate, frequencyType, selectedDays, conditionTag } = req.body;
        if (!name) return res.status(400).json({ message: 'Medicine name is required' });
        
        const medId = `custom_${Date.now()}`;
        const newMed = {
            id: medId,
            name: name.trim(),
            timing: timing || 'Morning',
            context: context || 'After Food',
            instruction: instruction || '1 Unit',
            dosage: dosage || '1 Unit',
            durationDays: Number(durationDays) || 0,
            startDate: startDate ? new Date(startDate) : new Date(),
            frequencyType: frequencyType || 'DAILY',
            selectedDays: Array.isArray(selectedDays) ? selectedDays : [],
            conditionTag: conditionTag || ''
        };
        
        req.user.customMedicines = req.user.customMedicines || [];
        req.user.customMedicines.push(newMed);
        
        // Remove from deletedReminders if present
        if (req.user.deletedReminders) {
            req.user.deletedReminders = req.user.deletedReminders.filter(
                d => d.toLowerCase() !== name.trim().toLowerCase() && d !== medId
            );
        }
        
        await req.user.save();
        res.status(201).json(req.user.customMedicines);
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Update Custom Reminder Medicine
router.put('/medicines/:id', protect, authorize('Patient'), async (req, res) => {
    try {
        const medId = req.params.id;
        const { name, oldName, timing, context, instruction, dosage, durationDays, frequencyType, selectedDays, conditionTag } = req.body;
        
        req.user.customMedicines = req.user.customMedicines || [];
        req.user.deletedReminders = req.user.deletedReminders || [];
        let index = req.user.customMedicines.findIndex(m => m.id === medId || (oldName && m.name.toLowerCase() === oldName.toLowerCase()));
        if (index !== -1) {
            req.user.customMedicines[index] = {
                ...req.user.customMedicines[index],
                name: (name || req.user.customMedicines[index].name).trim(),
                timing: timing ?? req.user.customMedicines[index].timing,
                context: context ?? req.user.customMedicines[index].context,
                instruction: instruction ?? req.user.customMedicines[index].instruction,
                dosage: dosage ?? req.user.customMedicines[index].dosage,
                durationDays: durationDays !== undefined ? Number(durationDays) : req.user.customMedicines[index].durationDays,
                frequencyType: frequencyType ?? req.user.customMedicines[index].frequencyType ?? 'DAILY',
                selectedDays: selectedDays !== undefined ? (Array.isArray(selectedDays) ? selectedDays : []) : req.user.customMedicines[index].selectedDays ?? [],
                conditionTag: conditionTag ?? req.user.customMedicines[index].conditionTag ?? ''
            };
            if (oldName && name && name.trim().toLowerCase() !== oldName.trim().toLowerCase()) {
                if (!req.user.deletedReminders.includes(oldName.trim().toLowerCase())) {
                    req.user.deletedReminders.push(oldName.trim().toLowerCase());
                }
            }
        } else {
            const newId = medId.startsWith('custom_') ? medId : `custom_${Date.now()}`;
            req.user.customMedicines.push({
                id: newId,
                name: (name || oldName || 'Medicine').trim(),
                timing: timing || 'Morning',
                context: context || 'After Food',
                instruction: instruction || '1 Unit',
                dosage: dosage || '1 Unit',
                durationDays: Number(durationDays) || 0,
                startDate: new Date(),
                frequencyType: frequencyType || 'DAILY',
                selectedDays: Array.isArray(selectedDays) ? selectedDays : [],
                conditionTag: conditionTag || ''
            });
            if (oldName && !req.user.deletedReminders.includes(oldName.toLowerCase().trim())) {
                req.user.deletedReminders.push(oldName.toLowerCase().trim());
            }
            if (!req.user.deletedReminders.includes(medId)) {
                req.user.deletedReminders.push(medId);
            }
        }
        await req.user.save();
        res.json(req.user.customMedicines);
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Delete Reminder Medicine
router.delete('/medicines/:id', protect, authorize('Patient'), async (req, res) => {
    try {
        const medId = req.params.id;
        const medName = req.query.name;
        
        req.user.customMedicines = (req.user.customMedicines || []).filter(m => m.id !== medId && m.name.toLowerCase() !== (medName || '').toLowerCase());
        req.user.deletedReminders = req.user.deletedReminders || [];
        if (!req.user.deletedReminders.includes(medId)) {
            req.user.deletedReminders.push(medId);
        }
        if (medName && !req.user.deletedReminders.includes(medName.toLowerCase().trim())) {
            req.user.deletedReminders.push(medName.toLowerCase().trim());
        }
        await req.user.save();
        res.json({ message: 'Medicine reminder removed successfully', customMedicines: req.user.customMedicines, deletedReminders: req.user.deletedReminders });
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Upload Prescription Image or PDF to Cloudinary & Run AI Extraction
router.post('/prescriptions/upload', protect, authorize('Patient'), medicalUpload.single('file'), async (req, res) => {
    try {
        if (!req.file) {
            return res.status(400).json({ message: 'No file uploaded' });
        }
        // Run Cloudinary upload and Gemini AI extraction in parallel
        const [secureUrl, extracted] = await Promise.all([
            uploadToCloudinary(req.file.buffer, req.file.originalname),
            extractPrescriptionWithAI(req.file.buffer, req.file.mimetype || 'image/jpeg')
        ]);

        res.json({
            secure_url: secureUrl,
            extracted: extracted
        });
    } catch (error) {
        console.error('Cloudinary upload or AI extraction error:', error);
        res.status(500).json({ message: 'Failed to upload and analyze prescription file' });
    }
});

// Save Scanned Prescription with Reviewed OCR Medicines
router.post('/prescriptions/scanned', protect, authorize('Patient'), async (req, res) => {
    try {
        const { attachmentUrl, doctorName, diagnosis, medicines, date, prescriptionDate } = req.body;
        const abhaId = req.user.abhaId || req.user._id.toString();

        const prescription = await Prescription.create({
            abhaId,
            doctorId: req.user._id,
            doctorName: doctorName || 'Scanned Prescription',
            date: date || prescriptionDate ? new Date(date || prescriptionDate) : new Date(),
            diagnosis: diagnosis || 'Patient Uploaded Prescription',
            patientName: req.user.username || 'Patient',
            attachmentUrl: attachmentUrl || null,
            source: 'Scanned',
            medicines: Array.isArray(medicines) ? medicines : []
        });

        // Sync verified scanned medicines into user's customMedicines reminders
        if (Array.isArray(medicines)) {
            req.user.customMedicines = req.user.customMedicines || [];
            for (const med of medicines) {
                if (med.name) {
                    req.user.customMedicines.push({
                        id: `scanned_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
                        name: med.name.trim(),
                        timing: med.timing || 'Morning, Night',
                        context: med.context || 'After Food',
                        instruction: med.instruction || 'Scanned prescription dose',
                        dosage: med.dosage || '1 Unit',
                        durationDays: Number(med.durationDays) || 0,
                        startDate: new Date()
                    });
                }
            }
            await req.user.save();
        }

        res.status(201).json({ message: 'Scanned prescription saved and reminders created successfully', prescription });
    } catch (error) {
        console.error('Error saving scanned prescription:', error);
        res.status(500).json({ message: 'Server error saving scanned prescription' });
    }
});

// Get Dashboard Stats
router.get('/dashboard-stats', protect, authorize('Patient'), async (req, res) => {
    try {
        const filter = buildPatientRecordFilter(req.user);
        const prescriptions = await Prescription.find(filter);
        
        // Calculate active medicines (unique medicines across all prescriptions)
        const uniqueMedicines = new Set();
        prescriptions.forEach(p => {
            if (p.medicines && Array.isArray(p.medicines)) {
                p.medicines.forEach(m => {
                    if (m.name) uniqueMedicines.add(m.name.toLowerCase().trim());
                });
            }
        });

        res.json({
            activeMedicines: uniqueMedicines.size,
            totalPrescriptions: prescriptions.length
        });
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Log Medicine Taken
router.post('/history', protect, authorize('Patient'), async (req, res) => {
    try {
        const { medicineId, medicineName, takenTime, status } = req.body;

        const historyLog = new MedicineHistory({
            patient: req.user._id,
            abhaId: req.user.abhaId || null,
            medicineId: medicineId || 'unknown',
            medicineName: medicineName || 'Medicine',
            takenTime: takenTime || new Date(),
            status: status || 'TAKEN'
        });

        await historyLog.save();
        res.status(201).json(historyLog);
    } catch (error) {
        console.error('Error logging medicine history:', error);
        res.status(500).json({ message: 'Server error logging medicine history' });
    }
});

// Get Medicine History
router.get('/history', protect, authorize('Patient'), async (req, res) => {
    try {
        const abhaId = req.user.abhaId;
        const query = abhaId ? { $or: [{ patient: req.user._id }, { abhaId }] } : { patient: req.user._id };

        const history = await MedicineHistory.find(query).sort({ takenTime: -1 });
        res.json(history);
    } catch (error) {
        console.error('Error fetching medicine history:', error);
        res.status(500).json({ message: 'Server error fetching medicine history' });
    }
});

// Get all appointments for a patient
router.get('/appointments', protect, authorize('Patient'), async (req, res) => {
    try {
        const orClauses = [{ patientId: req.user._id }];
        if (req.user.abhaId) {
            orClauses.push({ abhaId: req.user.abhaId });
        }
        const appointments = await Appointment.find({ $or: orClauses })
            .populate('doctorId', 'username speciality')
            .sort({ date: -1 });
        res.json(appointments);
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Get booked slots for a doctor on a given date (to avoid double-booking)
router.get('/doctors/:doctorId/booked-slots', protect, authorize('Patient'), async (req, res) => {
    try {
        const { date } = req.query;
        const start = date ? new Date(date) : new Date();
        start.setHours(0, 0, 0, 0);
        const end = new Date(start);
        end.setDate(end.getDate() + 1);

        const appts = await Appointment.find({
            doctorId: req.params.doctorId,
            date: { $gte: start, $lt: end },
            status: { $in: ['Pending', 'Confirmed', 'RescheduleRequested'] }
        }).select('date status');

        res.json(appts);
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Server error fetching booked slots' });
    }
});

// Create new appointment (with slot conflict prevention)
router.post('/appointments', protect, authorize('Patient'), async (req, res) => {
    try {
        const { doctorId, date, notes, consultationMode } = req.body;
        const abhaId = req.user.abhaId || req.user._id.toString();

        if (!doctorId || !date) return res.status(400).json({ message: 'doctorId and date are required' });

        const requestedDate = new Date(date);
        if (isNaN(requestedDate.getTime())) {
            return res.status(400).json({ message: 'Invalid appointment date' });
        }

        const doctor = await User.findOne({ _id: doctorId, role: 'Doctor', isVerified: true });
        if (!doctor) {
            return res.status(404).json({ message: 'Verified doctor not found' });
        }

        const slotMs = ((doctor.operatingHours?.slotMinutes) || 15) * 60 * 1000;
        const windowStart = new Date(requestedDate.getTime() - slotMs + 1000);
        const windowEnd = new Date(requestedDate.getTime() + slotMs - 1000);

        const conflict = await Appointment.findOne({
            doctorId,
            date: { $gte: windowStart, $lte: windowEnd },
            status: { $in: ['Pending', 'Confirmed'] }
        });
        if (conflict) {
            return res.status(409).json({
                message: 'This time slot is already booked with the doctor. Please choose another time.'
            });
        }

        const appointment = await Appointment.create({
            doctorId,
            patientId: req.user._id,
            abhaId,
            patientName: req.user.username,
            date: requestedDate,
            notes,
            consultationMode: consultationMode || 'InPerson',
            status: 'Pending'
        });
        res.status(201).json(appointment);
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Accept reschedule request
router.post('/appointments/:id/accept-reschedule', protect, authorize('Patient'), async (req, res) => {
    try {
        const orClauses = [{ patientId: req.user._id }];
        if (req.user.abhaId) {
            orClauses.push({ abhaId: req.user.abhaId });
        }
        const appointment = await Appointment.findOne({ _id: req.params.id, $or: orClauses });
        if (!appointment) return res.status(404).json({ message: 'Appointment not found' });
        
        if (appointment.status !== 'RescheduleRequested') {
            return res.status(400).json({ message: 'Appointment is not in RescheduleRequested status' });
        }
        
        appointment.status = 'Confirmed';
        appointment.date = appointment.rescheduleDate;
        appointment.rescheduleDate = undefined;
        appointment.rescheduleNotes = undefined;
        
        await appointment.save();
        res.json(appointment);
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Get Lab Locations
router.get('/labs', protect, authorize('Patient'), async (req, res) => {
    try {
        const labs = await User.find({ role: 'Pathologist' }).select('username location address labTestsProvided');
        res.json(labs);
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Book a Lab Test
router.post('/lab-test-orders', protect, authorize('Patient'), async (req, res) => {
    try {
        const { pathologistId, testName } = req.body;
        if (!pathologistId || !testName) return res.status(400).json({ message: 'pathologistId and testName are required' });

        const order = await LabTestOrder.create({
            patientId: req.user._id,
            patientName: req.user.username,
            pathologistId,
            testName,
            status: 'Pending'
        });
        res.status(201).json(order);
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Get Patient's Lab Test Orders
router.get('/lab-test-orders', protect, authorize('Patient'), async (req, res) => {
    try {
        const orders = await LabTestOrder.find({ patientId: req.user._id }).populate('pathologistId', 'username').sort({ createdAt: -1 });
        res.json(orders);
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Server error' });
    }
});

module.exports = router;
