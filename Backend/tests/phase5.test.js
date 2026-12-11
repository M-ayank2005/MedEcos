const request = require('supertest');
const bcrypt = require('bcryptjs');
const nodemailer = require('nodemailer');

const { connectTestDb, clearTestDb, disconnectTestDb } = require('./helpers/testDb');
const { createApp } = require('../src/app');
const User = require('../src/models/User');
const Prescription = require('../src/models/Prescription');
const { sendOtpEmail } = require('../src/utils/emailService');
const { seedDatabase } = require('../src/seed');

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

describe('Phase 5 — Refresh Token Rotation, Logout Revocation & Clinical Profile', () => {
    test('Login issues refreshToken, /refresh rotates tokens and invalidates old token, /logout revokes token', async () => {
        const passwordHash = await bcrypt.hash('pass1234', 10);
        await User.create({
            username: 'Session Patient',
            email: 'session@pat.com',
            password: passwordHash,
            role: 'Patient',
            isVerified: true
        });

        const loginRes = await request(app)
            .post('/api/auth/login')
            .send({ email: 'session@pat.com', password: 'pass1234' });
        expect(loginRes.status).toBe(200);
        expect(loginRes.body.token).toBeTruthy();
        expect(loginRes.body.refreshToken).toBeTruthy();

        const firstRefresh = loginRes.body.refreshToken;

        // 1. Rotate refresh token
        const refreshRes = await request(app)
            .post('/api/auth/refresh')
            .send({ refreshToken: firstRefresh });
        expect(refreshRes.status).toBe(200);
        expect(refreshRes.body.token).toBeTruthy();
        expect(refreshRes.body.refreshToken).toBeTruthy();
        expect(refreshRes.body.refreshToken).not.toBe(firstRefresh);

        // 2. Old refresh token cannot be replayed
        const replayRes = await request(app)
            .post('/api/auth/refresh')
            .send({ refreshToken: firstRefresh });
        expect(replayRes.status).toBe(401);

        // 3. Logout revokes active refresh token
        const secondRefresh = refreshRes.body.refreshToken;
        const logoutRes = await request(app)
            .post('/api/auth/logout')
            .send({ refreshToken: secondRefresh });
        expect(logoutRes.status).toBe(200);

        const afterLogoutRes = await request(app)
            .post('/api/auth/refresh')
            .send({ refreshToken: secondRefresh });
        expect(afterLogoutRes.status).toBe(401);
    });

    test('PUT /api/auth/profile persists bloodGroup, mobileNumber, and allergies', async () => {
        const passwordHash = await bcrypt.hash('pass1234', 10);
        await User.create({
            username: 'Card Patient',
            email: 'card@pat.com',
            password: passwordHash,
            role: 'Patient',
            isVerified: true
        });

        const loginRes = await request(app)
            .post('/api/auth/login')
            .send({ email: 'card@pat.com', password: 'pass1234' });

        const updRes = await request(app)
            .put('/api/auth/profile')
            .set('Authorization', `Bearer ${loginRes.body.token}`)
            .send({
                mobileNumber: '9123456789',
                bloodGroup: 'B+',
                allergies: ['Penicillin', 'Dust']
            });
        expect(updRes.status).toBe(200);
        expect(updRes.body.mobileNumber).toBe('9123456789');
        expect(updRes.body.bloodGroup).toBe('B+');
        expect(updRes.body.allergies).toEqual(['Penicillin', 'Dust']);
    });

    test('GET /api/health reports db status and sendOtpEmail falls back to SMTP if Brevo fails', async () => {
        const healthRes = await request(app).get('/api/health');
        expect(healthRes.status).toBe(200);
        expect(healthRes.body.db).toBe('connected');

        const prevBrevo = process.env.BREVO_API_KEY;
        const prevUser = process.env.EMAIL_USER;
        const prevPass = process.env.EMAIL_APP_PASSWORD;
        process.env.BREVO_API_KEY = 'bad-brevo-key';
        process.env.EMAIL_USER = 'test@medecos.local';
        process.env.EMAIL_APP_PASSWORD = 'dummy-app-password';

        const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({
            ok: false,
            status: 401,
            text: async () => '{"message":"Key not found"}'
        });
        const sendMailMock = jest.fn().mockResolvedValue({ messageId: 'smtp-fallback-id' });
        const smtpSpy = jest.spyOn(nodemailer, 'createTransport').mockReturnValue({ sendMail: sendMailMock });

        try {
            const result = await sendOtpEmail('user@example.com', '654321', 'Verification');
            expect(fetchSpy).toHaveBeenCalledTimes(1);
            expect(sendMailMock).toHaveBeenCalledTimes(1);
            expect(result.messageId).toBe('smtp-fallback-id');
        } finally {
            fetchSpy.mockRestore();
            smtpSpy.mockRestore();
            if (prevBrevo !== undefined) process.env.BREVO_API_KEY = prevBrevo;
            else delete process.env.BREVO_API_KEY;
            if (prevUser !== undefined) process.env.EMAIL_USER = prevUser;
            else delete process.env.EMAIL_USER;
            if (prevPass !== undefined) process.env.EMAIL_APP_PASSWORD = prevPass;
            else delete process.env.EMAIL_APP_PASSWORD;
        }
    });

    test('seedDatabase populates Lucknow Gomti Nagar demo entries, signed prescriptions, and valid role logins', async () => {
        await seedDatabase();

        const docsRes = await request(app).get('/api/public/doctors');
        expect(docsRes.status).toBe(200);
        expect(docsRes.body.filter(d => d.address.includes('Gomti Nagar')).length).toBe(5);
        expect(docsRes.body.filter(d => d.address.includes('Bengaluru')).length).toBe(5);

        const labsRes = await request(app).get('/api/public/facilities?role=Pathologist&lat=26.861&lng=81.002&radiusKm=15');
        expect(labsRes.status).toBe(200);
        expect(labsRes.body.length).toBe(4);

        const pharmRes = await request(app).get('/api/public/facilities?role=Pharmacist&medicine=Paracetamol&lat=26.861&lng=81.002&radiusKm=15');
        expect(pharmRes.status).toBe(200);
        expect(pharmRes.body.length).toBe(4);
        expect(pharmRes.body.every(p => p.hasRequestedMedicine === true)).toBe(true);

        const blrDocsRes = await request(app).get('/api/public/facilities?role=Doctor&lat=12.9015&lng=77.5945&radiusKm=5');
        expect(blrDocsRes.status).toBe(200);
        expect(blrDocsRes.body.length).toBe(5);

        const rx = await Prescription.findOne({ abhaId: '9999-8888-7777-6666' });
        expect(rx).toBeTruthy();
        const verifyRes = await request(app).get(`/api/public/verify-prescription/${rx._id}`);
        expect(verifyRes.status).toBe(200);
        expect(verifyRes.body.isAuthentic).toBe(true);

        const demoAccounts = [
            { email: 'patient.mayank@medecos.in', password: 'password123', role: 'Patient' },
            { email: 'dr.aarav@medecos.in', password: 'password123', role: 'Doctor' },
            { email: 'lab.charak@medecos.in', password: 'password123', role: 'Pathologist' },
            { email: 'pharma.apollo@medecos.in', password: 'password123', role: 'Pharmacist' },
            { email: 'admin@medecos.com', password: 'Admin@123', role: 'Admin' }
        ];
        for (const acc of demoAccounts) {
            const loginRes = await request(app).post('/api/auth/login').send({
                email: acc.email,
                password: acc.password
            });
            expect(loginRes.status).toBe(200);
            expect(loginRes.body.role).toBe(acc.role);
            expect(loginRes.body.token).toBeTruthy();
        }
    });
});
