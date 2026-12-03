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
});
