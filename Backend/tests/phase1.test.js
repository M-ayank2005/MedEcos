const request = require('supertest');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');

// Mock external third-party network utilities so tests are self-contained & deterministic
jest.mock('../src/utils/cloudinary', () => ({
    uploadToCloudinary: jest.fn().mockResolvedValue('https://res.cloudinary.com/demo/raw/upload/mock-doc.pdf'),
    deleteFromCloudinaryByUrl: jest.fn().mockResolvedValue(true),
}));

jest.mock('../src/utils/aiDocumentVerifier', () => ({
    verifyDocumentWithAI: jest.fn().mockResolvedValue({
        status: 'verified',
        confidenceScore: 95,
        documentTypeDetected: 'Medical Practice License',
        extractedRegistrationNumber: 'REG-12345',
        extractedName: 'Dr. Test',
        notes: 'Mocked AI verification',
        verifiedAt: new Date()
    })
}));

jest.mock('../src/utils/emailService', () => ({
    sendOtpEmail: jest.fn().mockResolvedValue({ messageId: 'mock-msg-id' })
}));

const { connectTestDb, clearTestDb, disconnectTestDb } = require('./helpers/testDb');
const { createApp } = require('../src/app');
const User = require('../src/models/User');
const Otp = require('../src/models/Otp');
const Appointment = require('../src/models/Appointment');
const Prescription = require('../src/models/Prescription');

let app;

beforeAll(async () => {
    await connectTestDb();
    app = createApp();
});

afterEach(async () => {
    delete process.env.ALLOW_TEST_BYPASS;
    await clearTestDb();
});

afterAll(async () => {
    await disconnectTestDb();
});

async function seedVerifiedOtp(email) {
    const normalized = email.trim().toLowerCase();
    await Otp.create({
        email: normalized,
        otp: '654321',
        transactionId: `txn-test-${Date.now()}-${Math.random()}`,
        verified: true
    });
}

function generateRsaPair() {
    return crypto.generateKeyPairSync('rsa', {
        modulusLength: 2048,
        publicKeyEncoding: { type: 'spki', format: 'pem' },
        privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
    });
}

describe('Phase 1 — Core Bug Fixes & Security Hardening', () => {
    test('GET /api/health returns ok', async () => {
        const res = await request(app).get('/api/health');
        expect(res.status).toBe(200);
        expect(res.body.status).toBe('ok');
    });

    test('POST /api/auth/register blocks Admin self-registration', async () => {
        const res = await request(app)
            .post('/api/auth/register')
            .send({
                username: 'RogueAdmin',
                email: 'rogue@example.com',
                password: 'password123',
                role: 'Admin'
            });
        expect(res.status).toBe(400);
        expect(res.body.message).toMatch(/Invalid role/i);
    });

    test('POST /api/auth/register blocks @test.com OTP bypass when ALLOW_TEST_BYPASS is not set', async () => {
        const res = await request(app)
            .post('/api/auth/register')
            .send({
                username: 'BypassPatient',
                email: 'hacker@test.com',
                password: 'password123',
                role: 'Patient'
            });
        expect(res.status).toBe(400);
        expect(res.body.message).toMatch(/Email verification required/i);
    });

    test('POST /api/auth/register persists Pharmacist address and location', async () => {
        await seedVerifiedOtp('pharma@local.com');
        const res = await request(app)
            .post('/api/auth/register')
            .field('username', 'Gomti Nagar Pharmacy')
            .field('email', 'pharma@local.com')
            .field('password', 'password123')
            .field('role', 'Pharmacist')
            .field('address', '12 Market Road, Gomti Nagar')
            .field('locationLat', '26.8467')
            .field('locationLng', '80.9462')
            .attach('document', Buffer.from('%PDF-1.4 mock'), {
                filename: 'license.pdf',
                contentType: 'application/pdf'
            });

        expect(res.status).toBe(201);
        expect(res.body.isVerified).toBe(false);

        const saved = await User.findOne({ email: 'pharma@local.com' });
        expect(saved.address).toBe('12 Market Road, Gomti Nagar');
        expect(saved.location.lat).toBeCloseTo(26.8467, 4);
        expect(saved.location.lng).toBeCloseTo(80.9462, 4);
    });

    test('POST /api/auth/register rejects disallowed file extensions/mime types', async () => {
        await seedVerifiedOtp('badfile@local.com');
        const res = await request(app)
            .post('/api/auth/register')
            .field('username', 'Bad File Doc')
            .field('email', 'badfile@local.com')
            .field('password', 'password123')
            .field('role', 'Doctor')
            .field('locationLat', '26.84')
            .field('locationLng', '80.94')
            .attach('document', Buffer.from('MZ executable'), {
                filename: 'malware.exe',
                contentType: 'application/x-msdownload'
            });

        expect(res.status).toBe(400);
        expect(res.body.message).toMatch(/Unsupported file type/i);
    });

    test('Unverified Doctor is blocked on both /login and /email/verify-otp until Admin verifies', async () => {
        const passwordHash = await bcrypt.hash('password123', 10);
        const doc = await User.create({
            username: 'Dr. Pending',
            email: 'dr.pending@clinic.com',
            password: passwordHash,
            role: 'Doctor',
            isVerified: false,
            location: { lat: 26.85, lng: 80.95 }
        });

        // 1. Password login blocked
        const loginRes = await request(app)
            .post('/api/auth/login')
            .send({ email: 'dr.pending@clinic.com', password: 'password123' });
        expect(loginRes.status).toBe(403);

        // 2. Email OTP login also blocked while unverified
        await Otp.create({
            email: 'dr.pending@clinic.com',
            transactionId: 'txn-real-1',
            otp: '112233'
        });
        const otpLoginRes = await request(app)
            .post('/api/auth/email/verify-otp')
            .send({
                email: 'dr.pending@clinic.com',
                transactionId: 'txn-real-1',
                otp: '112233'
            });
        expect(otpLoginRes.status).toBe(403);

        // 3. Approve via Admin and retry login
        doc.isVerified = true;
        await doc.save();
        const okLoginRes = await request(app)
            .post('/api/auth/login')
            .send({ email: 'dr.pending@clinic.com', password: 'password123' });
        expect(okLoginRes.status).toBe(200);
        expect(okLoginRes.body.token).toBeTruthy();
    });

    test('Login safely escapes regex characters in email and reset-password works with valid OTP', async () => {
        const passwordHash = await bcrypt.hash('oldpass123', 10);
        await User.create({
            username: 'RegexSafeUser',
            email: 'user+tag@clinic.com',
            password: passwordHash,
            role: 'Patient',
            isVerified: true
        });

        // Regex wildcard injection attempt should not match
        const wildcardRes = await request(app)
            .post('/api/auth/login')
            .send({ email: '.*@clinic.com', password: 'oldpass123' });
        expect(wildcardRes.status).toBe(401);

        // Exact literal '+' email works
        const exactRes = await request(app)
            .post('/api/auth/login')
            .send({ email: 'user+tag@clinic.com', password: 'oldpass123' });
        expect(exactRes.status).toBe(200);

        // Reset password via OTP
        await Otp.create({
            email: 'user+tag@clinic.com',
            transactionId: 'txn-reset-1',
            otp: '998877'
        });
        const resetRes = await request(app)
            .post('/api/auth/reset-password')
            .send({
                email: 'user+tag@clinic.com',
                transactionId: 'txn-reset-1',
                otp: '998877',
                newPassword: 'newpass456'
            });
        expect(resetRes.status).toBe(200);

        const newLoginRes = await request(app)
            .post('/api/auth/login')
            .send({ email: 'user+tag@clinic.com', password: 'newpass456' });
        expect(newLoginRes.status).toBe(200);
    });

    test('publicRoutes removes unauthenticated PHI and filters verified doctors only', async () => {
        const keys = generateRsaPair();
        const verifiedDoc = await User.create({
            username: 'Dr. Verified',
            email: 'verified@doc.com',
            password: await bcrypt.hash('pass123', 10),
            role: 'Doctor',
            isVerified: true,
            publicKey: keys.publicKey,
            privateKey: keys.privateKey,
            speciality: 'General Physician',
            location: { lat: 26.8, lng: 80.9 }
        });
        await User.create({
            username: 'Dr. Unverified',
            email: 'unverified@doc.com',
            password: await bcrypt.hash('pass123', 10),
            role: 'Doctor',
            isVerified: false,
            location: { lat: 26.8, lng: 80.9 }
        });

        const payload = JSON.stringify({ abhaId: '9999-8888-7777-6666', diagnosis: 'Flu', medicines: [], labTests: [] });
        const sign = crypto.createSign('SHA256');
        sign.update(payload);
        sign.end();
        const sig = sign.sign(keys.privateKey, 'base64');

        const rx = await Prescription.create({
            abhaId: '9999-8888-7777-6666',
            doctorId: verifiedDoc._id,
            doctorName: verifiedDoc.username,
            patientName: 'Secret Patient',
            diagnosis: 'Flu',
            medicines: [{ name: 'Paracetamol' }],
            digitalSignature: sig,
            signaturePayload: payload
        });

        // Public PHI prescription endpoints must not exist
        const phiByAbha = await request(app).get('/api/public/prescriptions/patient/9999-8888-7777-6666');
        expect(phiByAbha.status).toBe(404);
        const phiById = await request(app).get(`/api/public/prescriptions/${rx._id}`);
        expect(phiById.status).toBe(404);

        // Signature verification endpoint works without exposing diagnosis/patientName
        const verifyRes = await request(app).get(`/api/public/verify-prescription/${rx._id}`);
        expect(verifyRes.status).toBe(200);
        expect(verifyRes.body.isAuthentic).toBe(true);
        expect(verifyRes.body.diagnosis).toBeUndefined();
        expect(verifyRes.body.patientName).toBeUndefined();

        // /doctors returns only verified doctors without privateKey/password
        const docsRes = await request(app).get('/api/public/doctors');
        expect(docsRes.status).toBe(200);
        expect(docsRes.body).toHaveLength(1);
        expect(docsRes.body[0].username).toBe('Dr. Verified');
        expect(docsRes.body[0].privateKey).toBeUndefined();
        expect(docsRes.body[0].password).toBeUndefined();
    });

    test('Agora token requires auth and confirmed appointment participant check', async () => {
        const doctor = await User.create({
            username: 'Dr. Video',
            email: 'dr.video@clinic.com',
            password: await bcrypt.hash('pass123', 10),
            role: 'Doctor',
            isVerified: true,
            location: { lat: 26.8, lng: 80.9 }
        });
        const patient = await User.create({
            username: 'Patient Video',
            email: 'pat.video@clinic.com',
            password: await bcrypt.hash('pass123', 10),
            role: 'Patient',
            isVerified: true
        });
        const stranger = await User.create({
            username: 'Stranger',
            email: 'stranger@clinic.com',
            password: await bcrypt.hash('pass123', 10),
            role: 'Patient',
            isVerified: true
        });

        const appt = await Appointment.create({
            doctorId: doctor._id,
            patientId: patient._id,
            patientName: patient.username,
            date: new Date(),
            status: 'Pending'
        });

        const patLogin = await request(app).post('/api/auth/login').send({ email: 'pat.video@clinic.com', password: 'pass123' });
        const strangerLogin = await request(app).post('/api/auth/login').send({ email: 'stranger@clinic.com', password: 'pass123' });

        // Unauthenticated denied
        const unauthRes = await request(app).get(`/api/agora/token?channelName=${appt._id}&uid=1`);
        expect(unauthRes.status).toBe(401);

        // Pending appointment denied
        const pendingRes = await request(app)
            .get(`/api/agora/token?channelName=${appt._id}&uid=1`)
            .set('Authorization', `Bearer ${patLogin.body.token}`);
        expect(pendingRes.status).toBe(403);

        // Confirm appointment -> stranger still denied, patient succeeds
        appt.status = 'Confirmed';
        await appt.save();

        const strangerRes = await request(app)
            .get(`/api/agora/token?channelName=${appt._id}&uid=2`)
            .set('Authorization', `Bearer ${strangerLogin.body.token}`);
        expect(strangerRes.status).toBe(403);

        const okRes = await request(app)
            .get(`/api/agora/token?channelName=${appt._id}&uid=1`)
            .set('Authorization', `Bearer ${patLogin.body.token}`);
        expect(okRes.status).toBe(200);
        expect(okRes.body.token).toBeTruthy();
    });

    test('Email-only patient & Doctor appointment/prescription completion lifecycle works without Finished enum crash', async () => {
        const keys = generateRsaPair();
        const doctor = await User.create({
            username: 'Dr. Flow',
            email: 'dr.flow@clinic.com',
            password: await bcrypt.hash('pass123', 10),
            role: 'Doctor',
            isVerified: true,
            publicKey: keys.publicKey,
            privateKey: keys.privateKey,
            location: { lat: 26.8, lng: 80.9 }
        });
        const patient = await User.create({
            username: 'EmailOnlyPatient',
            email: 'emailonly@patient.com',
            password: await bcrypt.hash('pass123', 10),
            role: 'Patient',
            isVerified: true
        });

        const docToken = (await request(app).post('/api/auth/login').send({ email: 'dr.flow@clinic.com', password: 'pass123' })).body.token;
        const patToken = (await request(app).post('/api/auth/login').send({ email: 'emailonly@patient.com', password: 'pass123' })).body.token;

        // 1. Email-only patient updates profile & custom medicine recurrence fields
        const profRes = await request(app)
            .put('/api/v1/patient/profile')
            .set('Authorization', `Bearer ${patToken}`)
            .send({ mobileNumber: '9876543210', bloodGroup: 'O+' });
        expect(profRes.status).toBe(200);
        expect(profRes.body.mobileNumber).toBe('9876543210');
        expect(profRes.body.bloodGroup).toBe('O+');

        const medRes = await request(app)
            .post('/api/v1/patient/medicines')
            .set('Authorization', `Bearer ${patToken}`)
            .send({
                name: 'Vitamin D3',
                frequencyType: 'SPECIFIC_DAYS',
                selectedDays: [1, 4],
                conditionTag: 'Deficiency'
            });
        expect(medRes.status).toBe(201);
        expect(medRes.body[0].frequencyType).toBe('SPECIFIC_DAYS');
        expect(medRes.body[0].selectedDays).toEqual([1, 4]);

        // 2. Email-only patient books appointment
        const apptRes = await request(app)
            .post('/api/v1/patient/appointments')
            .set('Authorization', `Bearer ${patToken}`)
            .send({ doctorId: doctor._id, date: new Date().toISOString(), notes: 'Checkup' });
        expect(apptRes.status).toBe(201);
        const apptId = apptRes.body._id;

        // 3. Doctor writes prescription -> appointment status cleanly becomes 'Completed'
        const rxRes = await request(app)
            .post('/api/v1/doctor/prescriptions')
            .set('Authorization', `Bearer ${docToken}`)
            .send({
                abhaId: patient._id.toString(),
                patientName: patient.username,
                diagnosis: 'Seasonal Viral',
                medicines: [{ name: 'Paracetamol 500mg', frequency: '1-0-1', duration: '3 days' }],
                labTests: ['CBC']
            });
        expect(rxRes.status).toBe(201);

        const updatedAppt = await Appointment.findById(apptId);
        expect(updatedAppt.status).toBe('Completed');

        // 4. Email-only patient saves scanned prescription & fetches all prescriptions + dashboard stats
        const scanRes = await request(app)
            .post('/api/v1/patient/prescriptions/scanned')
            .set('Authorization', `Bearer ${patToken}`)
            .send({
                doctorName: 'Dr. Clinic',
                diagnosis: 'Cough',
                medicines: [{ name: 'Cetirizine 10mg', timing: 'Night', durationDays: 5 }]
            });
        expect(scanRes.status).toBe(201);
        expect(scanRes.body.prescription.patientName).toBe('EmailOnlyPatient');

        const myRxRes = await request(app)
            .get('/api/v1/patient/prescriptions')
            .set('Authorization', `Bearer ${patToken}`);
        expect(myRxRes.status).toBe(200);
        expect(myRxRes.body.records.length).toBe(2);

        const statsRes = await request(app)
            .get('/api/v1/patient/dashboard-stats')
            .set('Authorization', `Bearer ${patToken}`);
        expect(statsRes.status).toBe(200);
        expect(statsRes.body.totalPrescriptions).toBe(2);

        // 5. Doctor /appointments/:id/finish also transitions to 'Completed'
        const appt2 = await Appointment.create({
            doctorId: doctor._id,
            patientId: patient._id,
            patientName: patient.username,
            date: new Date(),
            status: 'Confirmed'
        });
        const finishRes = await request(app)
            .post(`/api/v1/doctor/appointments/${appt2._id}/finish`)
            .set('Authorization', `Bearer ${docToken}`);
        expect(finishRes.status).toBe(200);
        expect(finishRes.body.status).toBe('Completed');
    });
});
