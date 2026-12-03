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

async function createAndLogin({ username, email, role, allergies = [] }) {
    const passwordHash = await bcrypt.hash('pass1234', 10);
    const user = await User.create({
        username,
        email,
        password: passwordHash,
        role,
        allergies,
        isVerified: true,
        location: role === 'Doctor' ? { lat: 26.85, lng: 80.95 } : undefined
    });
    const login = await request(app).post('/api/auth/login').send({ email, password: 'pass1234' });
    return { user, token: login.body.token };
}

describe('Phase 4 — Backend AI Proxy, Allergy Safety & Clinical Triage', () => {
    test('POST /api/v1/ai/check-clashes requires auth and detects documented patient allergies + drug-drug clashes', async () => {
        // Unauthenticated rejected
        const unauth = await request(app)
            .post('/api/v1/ai/check-clashes')
            .send({ currentMedicines: ['Aspirin'], newMedicine: 'Ibuprofen' });
        expect(unauth.status).toBe(401);

        const { user: patient, token: patToken } = await createAndLogin({
            username: 'Allergic Patient',
            email: 'allergy@pat.com',
            role: 'Patient',
            allergies: ['Penicillin', 'Sulfa']
        });
        const { token: docToken } = await createAndLogin({
            username: 'Dr. Safe',
            email: 'safe@doc.com',
            role: 'Doctor'
        });

        // 1. Beta-lactam cross-allergy detected on Amoxicillin for Penicillin-allergic patient
        const allergyRes = await request(app)
            .post('/api/v1/ai/check-clashes')
            .set('Authorization', `Bearer ${docToken}`)
            .send({
                currentMedicines: [],
                newMedicine: 'Amoxicillin 500mg',
                patientIdentifier: patient._id.toString()
            });
        expect(allergyRes.status).toBe(200);
        expect(allergyRes.body.clash).toBe(true);
        expect(allergyRes.body.source).toBe('allergy');
        expect(allergyRes.body.result).toMatch(/ALLERGY ALERT/i);

        // 2. Deterministic drug-drug matrix clash detected (Aspirin + Ibuprofen)
        const clashRes = await request(app)
            .post('/api/v1/ai/check-clashes')
            .set('Authorization', `Bearer ${docToken}`)
            .send({
                currentMedicines: ['Aspirin 75mg'],
                newMedicine: 'Ibuprofen 400mg',
                patientIdentifier: patient._id.toString()
            });
        expect(clashRes.status).toBe(200);
        expect(clashRes.body.clash).toBe(true);
        expect(clashRes.body.source).toBe('local_matrix');

        // 3. Patient allergies persisted via PUT /api/v1/patient/profile
        const profRes = await request(app)
            .put('/api/v1/patient/profile')
            .set('Authorization', `Bearer ${patToken}`)
            .send({ allergies: ['Penicillin', 'Peanuts'] });
        expect(profRes.status).toBe(200);
        expect(profRes.body.allergies).toEqual(['Penicillin', 'Peanuts']);
    });

    test('POST /api/v1/ai/chat and /explain-report gracefully handle offline/unconfigured key without leaking secrets', async () => {
        const prevKey = process.env.GEMINI_API_KEY;
        delete process.env.GEMINI_API_KEY;

        const { token } = await createAndLogin({
            username: 'Chat Patient',
            email: 'chat@pat.com',
            role: 'Patient'
        });

        const chatRes = await request(app)
            .post('/api/v1/ai/chat')
            .set('Authorization', `Bearer ${token}`)
            .send({ history: [{ role: 'user', text: 'I have mild fever' }] });
        expect(chatRes.status).toBe(200);
        expect(chatRes.body.reply).toBeTruthy();

        const explainRes = await request(app)
            .post('/api/v1/ai/explain-report')
            .set('Authorization', `Bearer ${token}`)
            .send({ testName: 'CBC', resultSummary: 'Hemoglobin 13.8 g/dL' });
        expect(explainRes.status).toBe(200);
        expect(explainRes.body.explanation).toContain('CBC');
        expect(explainRes.body.disclaimer).toMatch(/consult your doctor/i);

        if (prevKey) process.env.GEMINI_API_KEY = prevKey;
    });
});
