const request = require('supertest');
const bcrypt = require('bcryptjs');
const { GoogleGenerativeAI } = require('@google/generative-ai');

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

    test('POST /api/v1/ai/check-clashes uses structured JSON output and retries on 503 fallback', async () => {
        const prevKey = process.env.GEMINI_API_KEY;
        process.env.GEMINI_API_KEY = 'test-dummy-key';

        const { token } = await createAndLogin({
            username: 'Dr. Json',
            email: 'json@doc.com',
            role: 'Doctor'
        });

        let callCount = 0;
        const spy = jest.spyOn(GoogleGenerativeAI.prototype, 'getGenerativeModel').mockImplementation(() => ({
            generateContent: jest.fn(async () => {
                callCount += 1;
                if (callCount === 1) {
                    const err = new Error('503 Service Unavailable');
                    err.status = 503;
                    throw err;
                }
                if (callCount === 2) {
                    return { response: { text: () => JSON.stringify({ clash: false, reason: '' }) } };
                }
                return {
                    response: {
                        text: () => JSON.stringify({
                            clash: true,
                            reason: 'Clarithromycin inhibits Simvastatin CYP3A4 metabolism.'
                        })
                    }
                };
            })
        }));

        try {
            const noClashRes = await request(app)
                .post('/api/v1/ai/check-clashes')
                .set('Authorization', `Bearer ${token}`)
                .send({ currentMedicines: ['Metformin 500mg'], newMedicine: 'Azithromycin 500mg' });
            expect(noClashRes.status).toBe(200);
            expect(noClashRes.body.clash).toBe(false);
            expect(noClashRes.body.result).toBe('NO_CLASH');
            expect(noClashRes.body.source).toBe('gemini');
            expect(callCount).toBe(2); // Retried once after 503

            const clashRes = await request(app)
                .post('/api/v1/ai/check-clashes')
                .set('Authorization', `Bearer ${token}`)
                .send({ currentMedicines: ['Simvastatin 20mg'], newMedicine: 'Clarithromycin 500mg' });
            expect(clashRes.status).toBe(200);
            expect(clashRes.body.clash).toBe(true);
            expect(clashRes.body.result).toBe('CLASH: Clarithromycin inhibits Simvastatin CYP3A4 metabolism.');
            expect(clashRes.body.source).toBe('gemini');
        } finally {
            spy.mockRestore();
            if (prevKey !== undefined) process.env.GEMINI_API_KEY = prevKey;
            else delete process.env.GEMINI_API_KEY;
        }
    });

    test('POST /api/v1/ai/chat rejects whitespace-only history and returns Gemini reply when mocked', async () => {
        const prevKey = process.env.GEMINI_API_KEY;
        process.env.GEMINI_API_KEY = 'test-dummy-key';

        const { token } = await createAndLogin({
            username: 'Chat User',
            email: 'chatuser@pat.com',
            role: 'Patient'
        });

        const spy = jest.spyOn(GoogleGenerativeAI.prototype, 'getGenerativeModel').mockImplementation(() => ({
            generateContent: jest.fn(async () => ({
                response: { text: () => 'Hare Krishna! Drink warm water and rest well.' }
            }))
        }));

        try {
            const emptyRes = await request(app)
                .post('/api/v1/ai/chat')
                .set('Authorization', `Bearer ${token}`)
                .send({ history: [{ role: 'user', text: '   ' }] });
            expect(emptyRes.status).toBe(400);

            const okRes = await request(app)
                .post('/api/v1/ai/chat')
                .set('Authorization', `Bearer ${token}`)
                .send({
                    history: [
                        { role: 'model', text: 'Namaste! How can I help?' },
                        { role: 'user', text: 'Tips for mild cough?' }
                    ],
                    systemInstruction: 'You are Vaidya.'
                });
            expect(okRes.status).toBe(200);
            expect(okRes.body.source).toBe('gemini');
            expect(okRes.body.reply).toContain('Hare Krishna');
        } finally {
            spy.mockRestore();
            if (prevKey !== undefined) process.env.GEMINI_API_KEY = prevKey;
            else delete process.env.GEMINI_API_KEY;
        }
    });
});
