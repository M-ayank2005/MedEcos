const mongoose = require('mongoose');
const dotenv = require('dotenv');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');

// Models
const User = require('./models/User');
const Prescription = require('./models/Prescription');
const Appointment = require('./models/Appointment');
const MockABDMUser = require('./models/MockABDMUser');
const Medicine = require('./models/Medicine');
const Inventory = require('./models/Inventory');
const LabTestOrder = require('./models/LabTestOrder');
const MedicineHistory = require('./models/MedicineHistory');
const Bill = require('./models/Bill');
const Otp = require('./models/Otp');
const ConsentGrant = require('./models/ConsentGrant');
const HealthFolder = require('./models/HealthFolder');
const HealthDocument = require('./models/HealthDocument');
const ShareLink = require('./models/ShareLink');
const AuditLog = require('./models/AuditLog');
const RefreshToken = require('./models/RefreshToken');
const { ensureDefaultFolders, syncLabReportToVault } = require('./services/vaultService');

dotenv.config();

// Helper for digital signature (matches doctorRoutes.js)
const generateKeys = () => crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
});

const signPrescription = ({ abhaId, diagnosis, medicines, labTests }, privateKey) => {
    const signaturePayload = JSON.stringify({ abhaId, diagnosis, medicines, labTests });
    const sign = crypto.createSign('SHA256');
    sign.update(signaturePayload);
    sign.end();
    return {
        signaturePayload,
        digitalSignature: sign.sign(privateKey, 'base64')
    };
};

const seedDatabase = async (mongoUri = process.env.MONGO_URI) => {
    if (!mongoUri) {
        throw new Error('MONGO_URI is required to run the seed script.');
    }

    const shouldManageConnection = mongoose.connection.readyState === 0;
    if (shouldManageConnection) {
        await mongoose.connect(mongoUri);
        console.log('MongoDB Connected for Seeding...');
    }

    // Clear all existing data cleanly
    await Promise.all([
        User.deleteMany({}),
        Medicine.deleteMany({}),
        Prescription.deleteMany({}),
        Appointment.deleteMany({}),
        MockABDMUser.deleteMany({}),
        Inventory.deleteMany({}),
        LabTestOrder.deleteMany({}),
        MedicineHistory.deleteMany({}),
        Bill.deleteMany({}),
        Otp.deleteMany({}),
        ConsentGrant.deleteMany({}),
        HealthFolder.deleteMany({}),
        HealthDocument.deleteMany({}),
        ShareLink.deleteMany({}),
        AuditLog.deleteMany({}),
        RefreshToken.deleteMany({})
    ]);
    console.log('Cleared existing data.');

    // ---------------------------------------------------------
    // 1. Mock ABDM Database (Lucknow / Gomti Nagar Residents)
    // ---------------------------------------------------------
    await MockABDMUser.insertMany([
        { abhaId: '9999-8888-7777-6666', name: 'Mayank Mishra', age: 21, gender: 'Male', mobileNumber: '9839011223' },
        { abhaId: '5555-4444-3333-2222', name: 'Ananya Srivastava', age: 27, gender: 'Female', mobileNumber: '9839022334' },
        { abhaId: '1111-2222-3333-4444', name: 'Rohan Tiwari', age: 42, gender: 'Male', mobileNumber: '9839033445' },
        { abhaId: '2222-3333-4444-5555', name: 'Sneha Pandey', age: 31, gender: 'Female', mobileNumber: '9839044556' },
        { abhaId: '3333-4444-5555-6666', name: 'Arjun Singh', age: 55, gender: 'Male', mobileNumber: '9839055667' }
    ]);
    console.log('Seeded 5 Mock ABDM Users.');

    const salt = await bcrypt.genSalt(10);
    const defaultPassword = await bcrypt.hash('password123', salt);
    const adminPassword = await bcrypt.hash('Admin@123', salt);

    // ---------------------------------------------------------
    // 2. Admin Account
    // ---------------------------------------------------------
    await User.create({
        username: 'System Admin',
        email: 'admin@medecos.com',
        password: adminPassword,
        role: 'Admin',
        isVerified: true,
        aiVerification: { status: 'not_required' },
        humanVerification: { status: 'not_required' }
    });

    // ---------------------------------------------------------
    // 3. Doctors (5 Verified + 1 Pending in Gomti Nagar, Lucknow)
    // ---------------------------------------------------------
    const doctorConfigs = [
        {
            username: 'Dr. Aarav Verma',
            email: 'dr.aarav@medecos.in',
            speciality: 'General Physician',
            hospital: 'Ram Manohar Lohia Hospital, Gomti Nagar',
            address: 'Vibhuti Khand, Gomti Nagar, Lucknow, UP 226010',
            imageInitials: 'AV',
            location: { lat: 26.8626, lng: 81.0038 },
            experienceYears: 14,
            consultationFee: 500,
            rating: 4.9,
            reviewCount: 418,
            mobileNumber: '9415011001'
        },
        {
            username: 'Dr. Priya Mishra',
            email: 'dr.priya@medecos.in',
            speciality: 'Cardiologist',
            hospital: 'Sahara Hospital, Viraj Khand',
            address: 'Viraj Khand, Gomti Nagar, Lucknow, UP 226010',
            imageInitials: 'PM',
            location: { lat: 26.8529, lng: 81.0226 },
            experienceYears: 12,
            consultationFee: 900,
            rating: 4.8,
            reviewCount: 276,
            mobileNumber: '9415011002'
        },
        {
            username: 'Dr. Siddharth Shukla',
            email: 'dr.siddharth@medecos.in',
            speciality: 'Orthopedic Surgeon',
            hospital: 'Chandan Hospital, Vijayant Khand',
            address: 'Vijayant Khand, Gomti Nagar, Lucknow, UP 226010',
            imageInitials: 'SS',
            location: { lat: 26.8708, lng: 81.0117 },
            experienceYears: 11,
            consultationFee: 700,
            rating: 4.7,
            reviewCount: 194,
            mobileNumber: '9415011003'
        },
        {
            username: 'Dr. Nidhi Tiwari',
            email: 'dr.nidhi@medecos.in',
            speciality: 'Dermatologist',
            hospital: 'Gomti Skin & Wellness Clinic',
            address: 'Patrakarpuram, Vivek Khand, Gomti Nagar, Lucknow, UP 226010',
            imageInitials: 'NT',
            location: { lat: 26.8548, lng: 80.9992 },
            experienceYears: 8,
            consultationFee: 600,
            rating: 4.8,
            reviewCount: 163,
            mobileNumber: '9415011004'
        },
        {
            username: 'Dr. Vivek Saxena',
            email: 'dr.vivek@medecos.in',
            speciality: 'Pediatrician',
            hospital: 'Vineet Khand Child Care Center',
            address: 'Vineet Khand 2, Gomti Nagar, Lucknow, UP 226010',
            imageInitials: 'VS',
            location: { lat: 26.8468, lng: 81.0155 },
            experienceYears: 9,
            consultationFee: 550,
            rating: 4.6,
            reviewCount: 142,
            mobileNumber: '9415011005'
        },
        {
            username: 'Dr. Arjun Kulkarni',
            email: 'dr.arjun.blr@medecos.in',
            speciality: 'Pediatrician',
            hospital: 'Kalyani Magnum Health Hub, Doresanipalya',
            address: 'Doresanipalya, JP Nagar 4th Phase, Near Omnissa, Bengaluru 560076',
            imageInitials: 'AK',
            location: { lat: 12.9022, lng: 77.5932 },
            experienceYears: 9,
            consultationFee: 650,
            rating: 4.8,
            reviewCount: 204,
            mobileNumber: '9845011001'
        },
        {
            username: 'Dr. Divya Rao',
            email: 'dr.divya.blr@medecos.in',
            speciality: 'Dermatologist',
            hospital: 'Bilekahalli Skin & Wellness Clinic',
            address: 'Bilekahalli, Bannerghatta Main Rd, Near IIMB, Bengaluru 560076',
            imageInitials: 'DR',
            location: { lat: 12.9005, lng: 77.5975 },
            experienceYears: 10,
            consultationFee: 700,
            rating: 4.9,
            reviewCount: 289,
            mobileNumber: '9845011002'
        },
        {
            username: 'Dr. Karthik Gowda',
            email: 'dr.karthik.blr@medecos.in',
            speciality: 'General Physician',
            hospital: 'Apollo Hospitals, Bannerghatta Road',
            address: '154/11 Bannerghatta Main Rd, Opposite IIMB, Bengaluru 560076',
            imageInitials: 'KG',
            location: { lat: 12.8961, lng: 77.5985 },
            experienceYears: 14,
            consultationFee: 750,
            rating: 4.9,
            reviewCount: 512,
            mobileNumber: '9845011003'
        },
        {
            username: 'Dr. Meera Nair',
            email: 'dr.meera.blr@medecos.in',
            speciality: 'Cardiologist',
            hospital: 'Fortis Hospital, Bannerghatta Road',
            address: '154/9 Bannerghatta Main Rd, Bilekahalli, Bengaluru 560076',
            imageInitials: 'MN',
            location: { lat: 12.8948, lng: 77.5988 },
            experienceYears: 16,
            consultationFee: 1100,
            rating: 4.8,
            reviewCount: 347,
            mobileNumber: '9845011004'
        },
        {
            username: 'Dr. Vikram Hegde',
            email: 'dr.vikram.blr@medecos.in',
            speciality: 'Orthopedic Surgeon',
            hospital: 'Aster RV Hospital, JP Nagar',
            address: 'CA 37, 24th Main Rd, ITI Layout, JP Nagar 1st Phase, Bengaluru 560078',
            imageInitials: 'VH',
            location: { lat: 12.9117, lng: 77.5808 },
            experienceYears: 12,
            consultationFee: 900,
            rating: 4.7,
            reviewCount: 231,
            mobileNumber: '9845011005'
        }
    ];

    const doctors = [];
    for (const cfg of doctorConfigs) {
        const keys = generateKeys();
        const doc = await User.create({
            ...cfg,
            password: defaultPassword,
            role: 'Doctor',
            isVerified: true,
            isAvailable: true,
            aiVerification: {
                status: 'verified',
                confidenceScore: 97,
                documentTypeDetected: 'Medical Council Registration License',
                extractedRegistrationNumber: `UPMC-${Math.floor(10000 + Math.random() * 89999)}`,
                extractedName: cfg.username,
                notes: 'Verified UP Medical Council registration certificate.'
            },
            humanVerification: {
                status: 'verified',
                verifiedBy: 'System Admin',
                notes: 'Verified during Lucknow Gomti Nagar seeding.'
            },
            publicKey: keys.publicKey,
            privateKey: keys.privateKey
        });
        doctors.push(doc);
    }

    // 1 Pending Doctor for Admin Verification Queue demo
    const pendingDocKeys = generateKeys();
    await User.create({
        username: 'Dr. Ritu Kapoor',
        email: 'dr.ritu.pending@medecos.in',
        password: defaultPassword,
        role: 'Doctor',
        isVerified: false,
        speciality: 'Neurologist',
        hospital: 'Vishal Khand Neuro Center',
        address: 'Vishal Khand 3, Gomti Nagar, Lucknow, UP 226010',
        imageInitials: 'RK',
        location: { lat: 26.8578, lng: 80.9924 },
        experienceYears: 7,
        consultationFee: 850,
        aiVerification: {
            status: 'verified',
            confidenceScore: 93,
            documentTypeDetected: 'Medical Council Registration License',
            extractedRegistrationNumber: 'UPMC-78412',
            extractedName: 'Dr. Ritu Kapoor',
            notes: 'AI verified valid UP Medical Council registration; awaiting final Admin review.'
        },
        humanVerification: { status: 'pending' },
        publicKey: pendingDocKeys.publicKey,
        privateKey: pendingDocKeys.privateKey
    });

    // ---------------------------------------------------------
    // 4. Pathologists / Diagnostic Labs (4 Verified in Gomti Nagar)
    // ---------------------------------------------------------
    const pathologistConfigs = [
        {
            username: 'Charak Diagnostics - Vibhuti Khand',
            email: 'lab.charak@medecos.in',
            address: 'TC-12, Vibhuti Khand, Gomti Nagar, Lucknow, UP 226010',
            location: { lat: 26.8614, lng: 81.0062 },
            mobileNumber: '9415022001',
            labTestsProvided: ['Complete Blood Count (CBC)', 'Lipid Profile', 'Thyroid Profile (T3, T4, TSH)', 'HbA1c', 'Liver Function Test (LFT)']
        },
        {
            username: 'SRL Diagnostics - Patrakarpuram',
            email: 'lab.srl@medecos.in',
            address: 'Patrakarpuram Crossing, Vivek Khand, Gomti Nagar, Lucknow, UP 226010',
            location: { lat: 26.8536, lng: 80.9985 },
            mobileNumber: '9415022002',
            labTestsProvided: ['Complete Blood Count (CBC)', 'HbA1c', 'Kidney Function Test (KFT)', 'Vitamin D3', 'Dengue NS1 Antigen']
        },
        {
            username: 'Dr. Lal PathLabs - Vijayant Khand',
            email: 'lab.lal@medecos.in',
            address: 'Vijayant Khand, Near Kathauta Chauraha, Gomti Nagar, Lucknow, UP 226010',
            location: { lat: 26.8682, lng: 81.0094 },
            mobileNumber: '9415022003',
            labTestsProvided: ['Complete Blood Count (CBC)', 'Lipid Profile', 'HbA1c', 'ECG', 'Urine Routine']
        },
        {
            username: 'Metro PathCare - Vineet Khand',
            email: 'lab.metro@medecos.in',
            address: 'Vineet Khand 6, Near Husariya Crossing, Gomti Nagar, Lucknow, UP 226010',
            location: { lat: 26.8482, lng: 81.0132 },
            mobileNumber: '9415022004',
            labTestsProvided: ['Complete Blood Count (CBC)', 'Thyroid Profile (T3, T4, TSH)', 'Liver Function Test (LFT)', 'Iron Studies']
        },
        {
            username: 'Apollo Diagnostics - Bannerghatta Rd',
            email: 'lab.apollo.blr@medecos.in',
            address: 'Bannerghatta Main Rd, Opposite IIMB, Bengaluru 560076',
            location: { lat: 12.8968, lng: 77.5992 },
            mobileNumber: '9845022001',
            labTestsProvided: ['Complete Blood Count (CBC)', 'Lipid Profile', 'Thyroid Profile (T3, T4, TSH)', 'HbA1c', 'Liver Function Test (LFT)']
        },
        {
            username: 'Anand Diagnostic Lab - JP Nagar',
            email: 'lab.anand.blr@medecos.in',
            address: '24th Main Rd, JP Nagar 5th Phase, Bengaluru 560078',
            location: { lat: 12.9068, lng: 77.5876 },
            mobileNumber: '9845022002',
            labTestsProvided: ['Complete Blood Count (CBC)', 'HbA1c', 'Vitamin D3', 'Kidney Function Test (KFT)']
        }
    ];

    const pathologists = [];
    for (const cfg of pathologistConfigs) {
        const lab = await User.create({
            ...cfg,
            password: defaultPassword,
            role: 'Pathologist',
            isVerified: true,
            isAvailable: true,
            aiVerification: {
                status: 'verified',
                confidenceScore: 98,
                documentTypeDetected: 'NABL Diagnostic Lab Accreditation',
                extractedName: cfg.username,
                notes: 'Verified NABL accredited pathology facility.'
            },
            humanVerification: {
                status: 'verified',
                verifiedBy: 'System Admin',
                notes: 'Verified during Lucknow Gomti Nagar seeding.'
            }
        });
        pathologists.push(lab);
    }

    // ---------------------------------------------------------
    // 5. Pharmacists / Medical Stores (4 Verified in Gomti Nagar)
    // ---------------------------------------------------------
    const pharmacistConfigs = [
        {
            username: 'Apollo Pharmacy - Patrakarpuram',
            email: 'pharma.apollo@medecos.in',
            address: 'Shop 4, Patrakarpuram Market, Gomti Nagar, Lucknow, UP 226010',
            location: { lat: 26.8542, lng: 80.9980 },
            mobileNumber: '9415033001'
        },
        {
            username: 'MedPlus Pharmacy - Vibhuti Khand',
            email: 'pharma.medplus@medecos.in',
            address: 'TC-15, Cyber Heights, Vibhuti Khand, Gomti Nagar, Lucknow, UP 226010',
            location: { lat: 26.8632, lng: 81.0054 },
            mobileNumber: '9415033002'
        },
        {
            username: 'Wellness Medicos - Vikas Khand',
            email: 'pharma.wellness@medecos.in',
            address: '1/42 Vikas Khand, Gomti Nagar, Lucknow, UP 226010',
            location: { lat: 26.8588, lng: 80.9960 },
            mobileNumber: '9415033003'
        },
        {
            username: 'Sanjeevani Chemist - Gomti Nagar Ext',
            email: 'pharma.sanjeevani@medecos.in',
            address: 'Sector 4, Shaheed Path, Gomti Nagar Extension, Lucknow, UP 226010',
            location: { lat: 26.8355, lng: 81.0124 },
            mobileNumber: '9415033004'
        },
        {
            username: 'MedPlus Pharmacy - Bilekahalli',
            email: 'pharma.medplus.blr@medecos.in',
            address: 'Bannerghatta Main Rd, Bilekahalli, Near Omnissa, Bengaluru 560076',
            location: { lat: 12.8992, lng: 77.5966 },
            mobileNumber: '9845033001'
        },
        {
            username: 'Apollo Pharmacy - JP Nagar 4th Phase',
            email: 'pharma.apollo.blr@medecos.in',
            address: 'Doresanipalya, JP Nagar 4th Phase, Bengaluru 560076',
            location: { lat: 12.9038, lng: 77.5920 },
            mobileNumber: '9845033002'
        }
    ];

    const pharmacists = [];
    for (const cfg of pharmacistConfigs) {
        const ph = await User.create({
            ...cfg,
            password: defaultPassword,
            role: 'Pharmacist',
            isVerified: true,
            isAvailable: true,
            aiVerification: {
                status: 'verified',
                confidenceScore: 97,
                documentTypeDetected: 'State Pharmacy Council License',
                extractedName: cfg.username,
                notes: 'Verified licensed retail pharmacy.'
            },
            humanVerification: {
                status: 'verified',
                verifiedBy: 'System Admin',
                notes: 'Verified during Lucknow Gomti Nagar seeding.'
            }
        });
        pharmacists.push(ph);
    }

    // ---------------------------------------------------------
    // 6. Patients (5 Verified in Gomti Nagar, Lucknow)
    // ---------------------------------------------------------
    const patientConfigs = [
        {
            username: 'Mayank Mishra',
            email: 'patient.mayank@medecos.in',
            abhaId: '9999-8888-7777-6666',
            age: 21,
            gender: 'Male',
            bloodGroup: 'O+',
            allergies: ['Penicillin'],
            mobileNumber: '9839011223',
            address: 'Vibhuti Khand, Gomti Nagar, Lucknow, UP 226010',
            location: { lat: 26.8610, lng: 81.0020 }
        },
        {
            username: 'Ananya Srivastava',
            email: 'patient.ananya@medecos.in',
            abhaId: '5555-4444-3333-2222',
            age: 27,
            gender: 'Female',
            bloodGroup: 'A+',
            allergies: ['Sulfa'],
            mobileNumber: '9839022334',
            address: 'Vishal Khand, Gomti Nagar, Lucknow, UP 226010',
            location: { lat: 26.8565, lng: 80.9935 }
        },
        {
            username: 'Rohan Tiwari',
            email: 'patient.rohan@medecos.in',
            abhaId: '1111-2222-3333-4444',
            age: 42,
            gender: 'Male',
            bloodGroup: 'B+',
            allergies: [],
            mobileNumber: '9839033445',
            address: 'Vineet Khand, Gomti Nagar, Lucknow, UP 226010',
            location: { lat: 26.8475, lng: 81.0148 }
        },
        {
            username: 'Sneha Pandey',
            email: 'patient.sneha@medecos.in',
            abhaId: '2222-3333-4444-5555',
            age: 31,
            gender: 'Female',
            bloodGroup: 'AB+',
            allergies: ['Aspirin'],
            mobileNumber: '9839044556',
            address: 'Vikas Khand, Gomti Nagar, Lucknow, UP 226010',
            location: { lat: 26.8595, lng: 80.9970 }
        },
        {
            username: 'Arjun Singh',
            email: 'patient.arjun@medecos.in',
            abhaId: '3333-4444-5555-6666',
            age: 55,
            gender: 'Male',
            bloodGroup: 'O-',
            allergies: [],
            mobileNumber: '9839055667',
            address: 'Sector 4, Gomti Nagar Extension, Lucknow, UP 226010',
            location: { lat: 26.8370, lng: 81.0105 }
        }
    ];

    const patients = [];
    for (const cfg of patientConfigs) {
        const pt = await User.create({
            ...cfg,
            password: defaultPassword,
            role: 'Patient',
            isVerified: true
        });
        await ensureDefaultFolders(pt._id);
        patients.push(pt);
    }

    // Link demo patients to primary providers for quick lookup
    doctors[0].patients = patients.slice(0, 3).map(p => p.abhaId);
    await doctors[0].save();
    pharmacists[0].patients = [patients[0].abhaId, patients[1].abhaId];
    await pharmacists[0].save();

    console.log('Seeded Admin, 5+1 Doctors, 4 Pathologists, 4 Pharmacists, and 5 Patients in Gomti Nagar, Lucknow.');

    // ---------------------------------------------------------
    // 7. Medicines & Pharmacist Inventories (All 4 Pharmacies)
    // ---------------------------------------------------------
    const medicineDefs = [
        { name: 'Paracetamol 500mg', chemicalFormula: 'C8H9NO2', doctorOnly: false, basePrice: 28 },
        { name: 'Dolo 650mg', chemicalFormula: 'C8H9NO2', doctorOnly: false, basePrice: 34 },
        { name: 'Amoxicillin 500mg', chemicalFormula: 'C16H19N3O5S', doctorOnly: true, basePrice: 95 },
        { name: 'Azithromycin 500mg', chemicalFormula: 'C38H72N2O12', doctorOnly: true, basePrice: 120 },
        { name: 'Atorvastatin 20mg', chemicalFormula: 'C33H35FN2O5', doctorOnly: true, basePrice: 145 },
        { name: 'Metformin 500mg', chemicalFormula: 'C4H11N5', doctorOnly: true, basePrice: 65 },
        { name: 'Amlodipine 5mg', chemicalFormula: 'C20H25ClN2O5', doctorOnly: true, basePrice: 75 },
        { name: 'Cetirizine 10mg', chemicalFormula: 'C21H25ClN2O3', doctorOnly: false, basePrice: 22 },
        { name: 'Omeprazole 20mg', chemicalFormula: 'C17H19N3O3S', doctorOnly: false, basePrice: 48 },
        { name: 'Pantoprazole 40mg', chemicalFormula: 'C16H15F2N3O4S', doctorOnly: false, basePrice: 82 },
        { name: 'Ibuprofen 400mg', chemicalFormula: 'C13H18O2', doctorOnly: false, basePrice: 36 },
        { name: 'Vitamin C 1000mg', chemicalFormula: 'C6H8O6', doctorOnly: false, basePrice: 90 }
    ];

    const meds = await Medicine.insertMany(
        medicineDefs.map(({ name, chemicalFormula, doctorOnly }) => ({ name, chemicalFormula, doctorOnly }))
    );

    const inventoryDocs = [];
    const nextYear = new Date(Date.now() + 365 * 86400000);
    pharmacists.forEach((pharma, pIdx) => {
        medicineDefs.forEach((med, mIdx) => {
            // Vary stock & price slightly across Gomti Nagar pharmacies for realistic comparison
            inventoryDocs.push({
                pharmacistId: pharma._id,
                medicineName: med.name,
                quantity: 40 + ((pIdx * 17 + mIdx * 13) % 160),
                price: med.basePrice + pIdx * 3,
                expiryDate: nextYear
            });
        });
    });
    await Inventory.insertMany(inventoryDocs);
    console.log(`Seeded ${meds.length} Medicines and ${inventoryDocs.length} Inventory records across 4 pharmacies.`);

    // ---------------------------------------------------------
    // 8. Appointments (5 Appointments)
    // ---------------------------------------------------------
    const now = new Date();
    const yesterday = new Date(now.getTime() - 86400000);
    const twoHoursLater = new Date(now.getTime() + 2 * 3600000);
    const tomorrow = new Date(now.getTime() + 86400000);
    const dayAfter = new Date(now.getTime() + 2 * 86400000);
    const nextWeek = new Date(now.getTime() + 7 * 86400000);

    await Appointment.insertMany([
        {
            doctorId: doctors[0]._id,
            patientId: patients[0]._id,
            abhaId: patients[0].abhaId,
            patientName: patients[0].username,
            date: yesterday,
            status: 'Completed',
            consultationMode: 'InPerson',
            notes: 'Follow-up after viral fever recovery.'
        },
        {
            doctorId: doctors[0]._id,
            patientId: patients[0]._id,
            abhaId: patients[0].abhaId,
            patientName: patients[0].username,
            date: twoHoursLater,
            status: 'Confirmed',
            consultationMode: 'Video',
            notes: 'Video consultation to review CBC lab results.'
        },
        {
            doctorId: doctors[1]._id,
            patientId: patients[1]._id,
            abhaId: patients[1].abhaId,
            patientName: patients[1].username,
            date: tomorrow,
            status: 'Confirmed',
            consultationMode: 'InPerson',
            notes: 'Annual lipid profile & BP checkup.'
        },
        {
            doctorId: doctors[2]._id,
            patientId: patients[2]._id,
            abhaId: patients[2].abhaId,
            patientName: patients[2].username,
            date: dayAfter,
            status: 'Pending',
            consultationMode: 'InPerson',
            notes: 'Knee pain after morning jog in Janeshwar Mishra Park.'
        },
        {
            doctorId: doctors[3]._id,
            patientId: patients[3]._id,
            abhaId: patients[3].abhaId,
            patientName: patients[3].username,
            date: nextWeek,
            status: 'RescheduleRequested',
            rescheduleDate: new Date(nextWeek.getTime() + 3600000),
            rescheduleNotes: 'Clinic schedule shifted by 1 hour — does 4 PM work?',
            consultationMode: 'InPerson'
        }
    ]);
    console.log('Seeded 5 Appointments.');

    // ---------------------------------------------------------
    // 9. Digitally Signed Prescriptions (5 Prescriptions)
    // ---------------------------------------------------------
    const rxSeeds = [
        {
            patient: patients[0],
            doctor: doctors[0],
            diagnosis: 'Seasonal Viral Fever & Fatigue',
            medicines: [
                { name: 'Paracetamol 500mg', frequency: '1-0-0-1', duration: '5 days', timing: 'Morning, Night', context: 'After Food' },
                { name: 'Vitamin C 1000mg', frequency: '1-0-0-0', duration: '10 days', timing: 'Morning', context: 'After Food' }
            ],
            labTests: ['Complete Blood Count (CBC)'],
            fulfillmentStatus: 'Unfulfilled',
            date: yesterday
        },
        {
            patient: patients[0],
            doctor: doctors[0],
            diagnosis: 'Allergic Rhinitis',
            medicines: [
                { name: 'Cetirizine 10mg', frequency: '0-0-0-1', duration: '5 days', timing: 'Night', context: 'After Food' },
                { name: 'Pantoprazole 40mg', frequency: '1-0-0-0', duration: '5 days', timing: 'Morning', context: 'Before Food' }
            ],
            labTests: [],
            fulfillmentStatus: 'Fulfilled',
            date: new Date(now.getTime() - 4 * 86400000)
        },
        {
            patient: patients[1],
            doctor: doctors[1],
            diagnosis: 'Borderline Hypertension & Hyperlipidemia',
            medicines: [
                { name: 'Atorvastatin 20mg', frequency: '0-0-0-1', duration: '30 days', timing: 'Night', context: 'After Food' },
                { name: 'Amlodipine 5mg', frequency: '1-0-0-0', duration: '30 days', timing: 'Morning', context: 'After Food' }
            ],
            labTests: ['Lipid Profile'],
            fulfillmentStatus: 'Unfulfilled',
            date: now
        },
        {
            patient: patients[2],
            doctor: doctors[2],
            diagnosis: 'Mild Knee Sprain',
            medicines: [
                { name: 'Ibuprofen 400mg', frequency: '1-0-0-1', duration: '5 days', timing: 'Morning, Night', context: 'After Food' },
                { name: 'Omeprazole 20mg', frequency: '1-0-0-0', duration: '5 days', timing: 'Morning', context: 'Before Food' }
            ],
            labTests: [],
            fulfillmentStatus: 'Unfulfilled',
            date: now
        },
        {
            patient: patients[4],
            doctor: doctors[0],
            diagnosis: 'Type 2 Diabetes Management',
            medicines: [
                { name: 'Metformin 500mg', frequency: '1-0-0-1', duration: '30 days', timing: 'Morning, Night', context: 'With Food' }
            ],
            labTests: ['HbA1c'],
            fulfillmentStatus: 'Unfulfilled',
            date: yesterday
        }
    ];

    const prescriptions = [];
    for (const item of rxSeeds) {
        const sig = signPrescription(
            {
                abhaId: item.patient.abhaId,
                diagnosis: item.diagnosis,
                medicines: item.medicines,
                labTests: item.labTests
            },
            item.doctor.privateKey
        );
        const rx = await Prescription.create({
            abhaId: item.patient.abhaId,
            patientName: item.patient.username,
            patientAge: item.patient.age,
            patientGender: item.patient.gender,
            doctorId: item.doctor._id,
            doctorName: item.doctor.username,
            diagnosis: item.diagnosis,
            medicines: item.medicines,
            labTests: item.labTests,
            fulfillmentStatus: item.fulfillmentStatus,
            digitalSignature: sig.digitalSignature,
            signaturePayload: sig.signaturePayload,
            date: item.date
        });
        prescriptions.push(rx);
    }
    console.log(`Seeded ${prescriptions.length} digitally signed Prescriptions.`);

    // ---------------------------------------------------------
    // 10. LabTestOrders (4 Orders) + Health Vault Sync
    // ---------------------------------------------------------
    const sampleReportUrl = 'https://res.cloudinary.com/dnkxy7as1/raw/upload/v1797013678/medecos_reports/Charak_CBC_Report_Mayank_Mishra.pdf';
    const completedOrder = await LabTestOrder.create({
        patientId: patients[0]._id,
        patientName: patients[0].username,
        pathologistId: pathologists[0]._id,
        doctorId: doctors[0]._id,
        testName: 'Complete Blood Count (CBC)',
        prescriptionId: prescriptions[0]._id,
        status: 'Completed',
        dateCompleted: now,
        notes: 'Mild borderline lymphocytosis (41%) consistent with resolving viral fever. Hb, RBC, and Platelets normal.',
        resultSummary: 'Hemoglobin 14.2 g/dL, WBC 9,800 /uL, Lymphocytes 41% (Borderline High), Platelets 2.15 lakh/uL',
        structuredResults: [
            { parameter: 'Hemoglobin', value: '14.2', unit: 'g/dL', referenceRange: '13.0 - 17.0', flag: 'Normal' },
            { parameter: 'WBC Count', value: '9800', unit: '/uL', referenceRange: '4000 - 11000', flag: 'Normal' },
            { parameter: 'Lymphocytes', value: '41', unit: '%', referenceRange: '20 - 40', flag: 'Borderline High' },
            { parameter: 'Platelets', value: '215000', unit: '/uL', referenceRange: '150000 - 450000', flag: 'Normal' }
        ],
        reportPdf: sampleReportUrl
    });
    await syncLabReportToVault({
        patientId: patients[0]._id,
        labOrder: completedOrder,
        reportUrl: sampleReportUrl
    });

    await LabTestOrder.insertMany([
        {
            patientId: patients[1]._id,
            patientName: patients[1].username,
            pathologistId: pathologists[0]._id,
            doctorId: doctors[1]._id,
            testName: 'Lipid Profile',
            prescriptionId: prescriptions[2]._id,
            status: 'In_Progress'
        },
        {
            patientId: patients[4]._id,
            patientName: patients[4].username,
            pathologistId: pathologists[1]._id,
            doctorId: doctors[0]._id,
            testName: 'HbA1c',
            prescriptionId: prescriptions[4]._id,
            status: 'Pending'
        },
        {
            patientId: patients[2]._id,
            patientName: patients[2].username,
            pathologistId: pathologists[2]._id,
            doctorId: doctors[2]._id,
            testName: 'Vitamin D3',
            status: 'Pending'
        }
    ]);
    console.log('Seeded 4 LabTestOrders.');

    // ---------------------------------------------------------
    // 11. ConsentGrants (Active & Pending for Consent Engine Demo)
    // ---------------------------------------------------------
    const thirtyDaysLater = new Date(now.getTime() + 30 * 86400000);
    await ConsentGrant.insertMany([
        {
            patientId: patients[0]._id,
            granteeId: doctors[0]._id,
            granteeRole: 'Doctor',
            purpose: 'Ongoing primary care consultation and CBC review',
            initiatedBy: 'PATIENT',
            status: 'ACTIVE',
            scopes: ['PRESCRIPTIONS', 'LAB_REPORTS', 'VAULT_DOCUMENTS', 'ALLERGIES_PROFILE'],
            permissions: { canView: true, canDownload: true, canFulfill: false },
            expiresAt: thirtyDaysLater,
            approvedAt: yesterday
        },
        {
            patientId: patients[0]._id,
            granteeId: pharmacists[0]._id,
            granteeRole: 'Pharmacist',
            purpose: 'Prescription dispensing at Apollo Pharmacy Patrakarpuram',
            initiatedBy: 'PATIENT',
            status: 'ACTIVE',
            scopes: ['PRESCRIPTIONS', 'ALLERGIES_PROFILE'],
            permissions: { canView: true, canDownload: false, canFulfill: true },
            expiresAt: thirtyDaysLater,
            approvedAt: yesterday
        },
        {
            patientId: patients[0]._id,
            granteeId: pathologists[0]._id,
            granteeRole: 'Pathologist',
            purpose: 'CBC blood test processing and report upload',
            initiatedBy: 'PATIENT',
            status: 'ACTIVE',
            scopes: ['PRESCRIPTIONS', 'LAB_REPORTS'],
            permissions: { canView: true, canDownload: false, canFulfill: false },
            expiresAt: thirtyDaysLater,
            approvedAt: yesterday
        },
        {
            patientId: patients[0]._id,
            granteeId: doctors[1]._id,
            granteeRole: 'Doctor',
            purpose: 'Cardiology second opinion request',
            initiatedBy: 'PROVIDER',
            status: 'PENDING',
            scopes: ['PRESCRIPTIONS', 'LAB_REPORTS'],
            permissions: { canView: true, canDownload: false, canFulfill: false },
            expiresAt: thirtyDaysLater
        }
    ]);
    console.log('Seeded 4 ConsentGrants (3 ACTIVE + 1 PENDING).');

    // ---------------------------------------------------------
    // 12. MedicineHistory & Bills (4+ entries)
    // ---------------------------------------------------------
    await MedicineHistory.insertMany([
        { abhaId: patients[0].abhaId, patient: patients[0]._id, medicineId: meds[0]._id, medicineName: 'Paracetamol 500mg', takenTime: yesterday, status: 'TAKEN' },
        { abhaId: patients[0].abhaId, patient: patients[0]._id, medicineId: meds[11]._id, medicineName: 'Vitamin C 1000mg', takenTime: yesterday, status: 'TAKEN' },
        { abhaId: patients[1].abhaId, patient: patients[1]._id, medicineId: meds[4]._id, medicineName: 'Atorvastatin 20mg', takenTime: now, status: 'TAKEN' },
        { abhaId: patients[2].abhaId, patient: patients[2]._id, medicineId: meds[10]._id, medicineName: 'Ibuprofen 400mg', takenTime: now, status: 'MISSED' }
    ]);

    await Bill.insertMany([
        {
            pharmacistId: pharmacists[0]._id,
            abhaId: patients[0].abhaId,
            patientName: patients[0].username,
            prescriptionId: prescriptions[1]._id,
            medicines: [
                { medicineName: 'Cetirizine 10mg', quantity: 10, pricePerUnit: 22, total: 220 },
                { medicineName: 'Pantoprazole 40mg', quantity: 5, pricePerUnit: 82, total: 410 }
            ],
            grandTotal: 630,
            date: new Date(now.getTime() - 4 * 86400000)
        },
        {
            pharmacistId: pharmacists[1]._id,
            abhaId: patients[1].abhaId,
            patientName: patients[1].username,
            medicines: [
                { medicineName: 'Vitamin C 1000mg', quantity: 10, pricePerUnit: 93, total: 930 }
            ],
            grandTotal: 930,
            date: yesterday
        }
    ]);
    console.log('Seeded MedicineHistories & sample Bill.');

    console.log('-------------------------------------------');
    console.log('LUCKNOW (GOMTI NAGAR) SEEDING COMPLETED!');
    console.log('-------------------------------------------');
    console.log('Demo Credentials:');
    console.log('- Patient:     patient.mayank@medecos.in     / password123  (ABHA: 9999-8888-7777-6666)');
    console.log('- Doctor:      dr.aarav@medecos.in           / password123');
    console.log('- Pathologist: lab.charak@medecos.in         / password123');
    console.log('- Pharmacist:  pharma.apollo@medecos.in      / password123');
    console.log('- Admin:       admin@medecos.com             / Admin@123');
    console.log('-------------------------------------------');

    if (shouldManageConnection) {
        await mongoose.disconnect();
    }
};

if (require.main === module) {
    seedDatabase()
        .then(() => process.exit(0))
        .catch((error) => {
            console.error('Error during seeding:', error);
            process.exit(1);
        });
}

module.exports = { seedDatabase };
