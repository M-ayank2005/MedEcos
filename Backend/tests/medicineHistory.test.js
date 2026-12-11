const request = require('supertest');
const bcrypt = require('bcryptjs');

const { connectTestDb, clearTestDb, disconnectTestDb } = require('./helpers/testDb');
const { createApp } = require('../src/app');
const User = require('../src/models/User');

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

describe('Patient MedicineHistory persistence', () => {
    test('allows Patient without abhaId to log and retrieve taken doses', async () => {
        const passwordHash = await bcrypt.hash('pass1234', 10);
        await User.create({
            username: 'NoAbhaPatient',
            email: 'noabha@pat.com',
            password: passwordHash,
            role: 'Patient',
            isVerified: true
        });

        const loginRes = await request(app)
            .post('/api/auth/login')
            .send({ email: 'noabha@pat.com', password: 'pass1234' });
        expect(loginRes.status).toBe(200);
        const token = loginRes.body.token;

        const takenTime = '2026-12-11T16:00:00.000Z';
        const postRes = await request(app)
            .post('/api/v1/patient/history')
            .set('Authorization', `Bearer ${token}`)
            .send({
                medicineId: 'custom_123',
                medicineName: 'Paracetamol 500mg',
                takenTime,
                status: 'TAKEN'
            });

        expect(postRes.status).toBe(201);
        expect(postRes.body.medicineName).toBe('Paracetamol 500mg');
        expect(postRes.body.status).toBe('TAKEN');

        const getRes = await request(app)
            .get('/api/v1/patient/history')
            .set('Authorization', `Bearer ${token}`);

        expect(getRes.status).toBe(200);
        expect(Array.isArray(getRes.body)).toBe(true);
        expect(getRes.body).toHaveLength(1);
        expect(getRes.body[0].medicineId).toBe('custom_123');
        expect(new Date(getRes.body[0].takenTime).toISOString()).toBe(takenTime);
    });
});
