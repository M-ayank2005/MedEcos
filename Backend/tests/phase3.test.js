const request = require('supertest');
const bcrypt = require('bcryptjs');

jest.mock('../src/utils/cloudinary', () => ({
    uploadToCloudinary: jest.fn().mockResolvedValue('https://res.cloudinary.com/demo/raw/upload/mock-lab.pdf'),
    uploadPrivateToCloudinary: jest.fn().mockResolvedValue({
        secureUrl: 'https://res.cloudinary.com/demo/raw/authenticated/mock.pdf',
        publicId: 'medecos_vault/mock',
        resourceType: 'raw',
        storageType: 'authenticated',
        sha256Checksum: 'abc'
    }),
    getSignedCloudinaryUrl: jest.fn().mockReturnValue('https://res.cloudinary.com/demo/signed.pdf'),
    deleteFromCloudinaryByUrl: jest.fn().mockResolvedValue(true),
    deletePrivateFromCloudinary: jest.fn().mockResolvedValue(true)
}));

jest.mock('../src/utils/emailService', () => ({
    sendOtpEmail: jest.fn().mockResolvedValue({ messageId: 'mock' })
}));

const { connectTestDb, clearTestDb, disconnectTestDb } = require('./helpers/testDb');
const { createApp } = require('../src/app');
const User = require('../src/models/User');
const Inventory = require('../src/models/Inventory');
const LabTestOrder = require('../src/models/LabTestOrder');

let app;

beforeAll(async () => {
    await connectTestDb();
    app = createApp();
});

afterEach(async () => {
    await clearTestDb();
});

afterAll(async () => {
    await disconnectTestDb();
});

async function createVerifiedUser({ username, email, role, abhaId, location, address }) {
    const passwordHash = await bcrypt.hash('pass1234', 10);
    const user = await User.create({
        username,
        email,
        password: passwordHash,
        role,
        abhaId,
        isVerified: true,
        location,
        address
    });
    const login = await request(app).post('/api/auth/login').send({ email, password: 'pass1234' });
    return { user, token: login.body.token };
}

describe('Phase 3 — Locality Loops, Lab Visibility, Stock Search & Atomic Billing', () => {
    test('Doctor orders lab test to Pathologist, Pathologist completes with summary, Doctor views under consent', async () => {
        const { user: patient, token: patToken } = await createVerifiedUser({
            username: 'Local Patient',
            email: 'loc@pat.com',
            role: 'Patient',
            abhaId: '5555-6666-7777-8888'
        });
        const { user: doctor, token: docToken } = await createVerifiedUser({
            username: 'Dr. Local',
            email: 'loc@doc.com',
            role: 'Doctor',
            location: { lat: 26.85, lng: 80.95 }
        });
        const { user: lab, token: labToken } = await createVerifiedUser({
            username: 'Neighborhood Diagnostics',
            email: 'loc@lab.com',
            role: 'Pathologist',
            location: { lat: 26.851, lng: 80.951 },
            address: 'Sector 4 Market'
        });

        // Doctor assigns lab order directly
        const orderRes = await request(app)
            .post('/api/v1/doctor/lab-orders')
            .set('Authorization', `Bearer ${docToken}`)
            .send({
                patientIdentifier: patient.abhaId,
                pathologistId: lab._id,
                testName: 'HbA1c'
            });
        expect(orderRes.status).toBe(201);

        // Pathologist completes order with structured summary
        const completeRes = await request(app)
            .put(`/api/v1/pathologist/orders/${orderRes.body._id}/status`)
            .set('Authorization', `Bearer ${labToken}`)
            .send({
                status: 'Completed',
                resultSummary: 'HbA1c: 5.6% (Normal)',
                reportPdf: 'https://res.cloudinary.com/demo/raw/upload/hba1c.pdf'
            });
        expect(completeRes.status).toBe(200);
        expect(completeRes.body.resultSummary).toBe('HbA1c: 5.6% (Normal)');

        // Doctor blocked without LAB_REPORTS consent
        const deniedLabs = await request(app)
            .get(`/api/v1/doctor/patients/${patient.abhaId}/lab-orders`)
            .set('Authorization', `Bearer ${docToken}`);
        expect(deniedLabs.status).toBe(403);

        // Patient grants LAB_REPORTS consent
        await request(app)
            .post('/api/v1/consents/grant')
            .set('Authorization', `Bearer ${patToken}`)
            .send({
                granteeId: doctor._id,
                purpose: 'Review lab report',
                scopes: ['LAB_REPORTS']
            });

        const allowedLabs = await request(app)
            .get(`/api/v1/doctor/patients/${patient.abhaId}/lab-orders`)
            .set('Authorization', `Bearer ${docToken}`);
        expect(allowedLabs.status).toBe(200);
        expect(allowedLabs.body).toHaveLength(1);
        expect(allowedLabs.body[0].resultSummary).toBe('HbA1c: 5.6% (Normal)');
    });

    test('Locality facilities endpoint searches nearby verified Pharmacies with medicine stock', async () => {
        const { user: p1 } = await createVerifiedUser({
            username: 'Near Care Pharmacy',
            email: 'p1@pharma.com',
            role: 'Pharmacist',
            location: { lat: 26.8505, lng: 80.9505 },
            address: 'Main Chowk'
        });
        const { user: p2 } = await createVerifiedUser({
            username: 'Far Pharmacy',
            email: 'p2@pharma.com',
            role: 'Pharmacist',
            location: { lat: 26.95, lng: 81.05 },
            address: 'Highway Road'
        });

        await Inventory.create({
            pharmacistId: p1._id,
            medicineName: 'Paracetamol 650mg',
            quantity: 50,
            price: 25
        });
        await Inventory.create({
            pharmacistId: p2._id,
            medicineName: 'Azithromycin 500mg',
            quantity: 20,
            price: 80
        });

        const res = await request(app)
            .get('/api/public/facilities?role=Pharmacist&lat=26.85&lng=80.95&medicine=Paracetamol');
        expect(res.status).toBe(200);
        expect(res.body).toHaveLength(2);
        expect(res.body[0].username).toBe('Near Care Pharmacy');
        expect(res.body[0].hasRequestedMedicine).toBe(true);
        expect(res.body[0].matchedMedicines[0].price).toBe(25);
        expect(res.body[1].hasRequestedMedicine).toBe(false);
    });

    test('Pharmacist billing enforces server pricing, atomic rollback on insufficient stock, and inventory alerts', async () => {
        const { user: pharma, token: pharmaToken } = await createVerifiedUser({
            username: 'Atomic Pharmacy',
            email: 'atomic@pharma.com',
            role: 'Pharmacist',
            location: { lat: 26.85, lng: 80.95 }
        });

        await Inventory.create([
            {
                pharmacistId: pharma._id,
                medicineName: 'Amoxicillin 500mg',
                quantity: 10,
                price: 15,
                expiryDate: new Date(Date.now() + 10 * 24 * 60 * 60 * 1000) // expiring soon
            },
            {
                pharmacistId: pharma._id,
                medicineName: 'Cetirizine 10mg',
                quantity: 3,
                price: 5,
                expiryDate: new Date(Date.now() + 90 * 24 * 60 * 60 * 1000)
            }
        ]);

        // 1. Atomic rollback when second item lacks stock (Cetirizine requested 5 > 3)
        const failBill = await request(app)
            .post('/api/v1/pharmacist/bills')
            .set('Authorization', `Bearer ${pharmaToken}`)
            .send({
                patientName: 'Walk-in',
                medicines: [
                    { medicineName: 'Amoxicillin 500mg', quantity: 4, pricePerUnit: 1 },
                    { medicineName: 'Cetirizine 10mg', quantity: 5, pricePerUnit: 1 }
                ],
                grandTotal: 9
            });
        expect(failBill.status).toBe(409);

        // Verify Amoxicillin was rolled back to 10!
        const amoxAfterFail = await Inventory.findOne({ pharmacistId: pharma._id, medicineName: 'Amoxicillin 500mg' });
        expect(amoxAfterFail.quantity).toBe(10);

        // 2. Valid bill ignores tampered client price/grandTotal and uses server Inventory price (4*15 + 2*5 = 70)
        const okBill = await request(app)
            .post('/api/v1/pharmacist/bills')
            .set('Authorization', `Bearer ${pharmaToken}`)
            .send({
                patientName: 'Walk-in',
                medicines: [
                    { medicineName: 'Amoxicillin 500mg', quantity: 4, pricePerUnit: 0.01 },
                    { medicineName: 'Cetirizine 10mg', quantity: 2, pricePerUnit: 0.01 }
                ],
                grandTotal: 0.06
            });
        expect(okBill.status).toBe(201);
        expect(okBill.body.grandTotal).toBe(70);

        // 3. Alerts show lowStock & expiringSoon
        const alertsRes = await request(app)
            .get('/api/v1/pharmacist/inventory/alerts')
            .set('Authorization', `Bearer ${pharmaToken}`);
        expect(alertsRes.status).toBe(200);
        expect(alertsRes.body.lowStock.length).toBeGreaterThanOrEqual(2);
        expect(alertsRes.body.expiringSoon).toHaveLength(1);
    });

    test('Appointment booking prevents overlapping slot double-booking', async () => {
        const { user: doctor } = await createVerifiedUser({
            username: 'Dr. Slot',
            email: 'slot@doc.com',
            role: 'Doctor',
            location: { lat: 26.85, lng: 80.95 }
        });
        const { token: pat1Token } = await createVerifiedUser({
            username: 'Patient 1',
            email: 'p1@pat.com',
            role: 'Patient'
        });
        const { token: pat2Token } = await createVerifiedUser({
            username: 'Patient 2',
            email: 'p2@pat.com',
            role: 'Patient'
        });

        const slotTime = new Date(Date.now() + 24 * 60 * 60 * 1000);
        const book1 = await request(app)
            .post('/api/v1/patient/appointments')
            .set('Authorization', `Bearer ${pat1Token}`)
            .send({ doctorId: doctor._id, date: slotTime.toISOString(), notes: 'First booking' });
        expect(book1.status).toBe(201);

        // Overlapping booking within 5 minutes blocked with 409
        const clashTime = new Date(slotTime.getTime() + 5 * 60 * 1000);
        const book2 = await request(app)
            .post('/api/v1/patient/appointments')
            .set('Authorization', `Bearer ${pat2Token}`)
            .send({ doctorId: doctor._id, date: clashTime.toISOString(), notes: 'Conflicting booking' });
        expect(book2.status).toBe(409);

        // Non-overlapping booking 30 minutes later succeeds
        const freeTime = new Date(slotTime.getTime() + 30 * 60 * 1000);
        const book3 = await request(app)
            .post('/api/v1/patient/appointments')
            .set('Authorization', `Bearer ${pat2Token}`)
            .send({ doctorId: doctor._id, date: freeTime.toISOString(), notes: 'Free slot' });
        expect(book3.status).toBe(201);
    });
});
