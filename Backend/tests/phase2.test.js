const request = require('supertest');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');

jest.mock('../src/utils/cloudinary', () => ({
    uploadToCloudinary: jest.fn().mockResolvedValue('https://res.cloudinary.com/demo/raw/upload/mock-public.pdf'),
    uploadPrivateToCloudinary: jest.fn().mockImplementation(async (buf, name, mime) => ({
        secureUrl: `https://res.cloudinary.com/demo/raw/authenticated/v1/${name}`,
        publicId: `medecos_vault/mock_${name}`,
        resourceType: mime === 'application/pdf' ? 'raw' : 'image',
        storageType: 'authenticated',
        sha256Checksum: require('crypto').createHash('sha256').update(buf).digest('hex')
    })),
    getSignedCloudinaryUrl: jest.fn().mockImplementation((publicId) => `https://res.cloudinary.com/demo/raw/authenticated/signed/${publicId}?sig=mock123`),
    deleteFromCloudinaryByUrl: jest.fn().mockResolvedValue(true),
    deletePrivateFromCloudinary: jest.fn().mockResolvedValue(true)
}));

jest.mock('../src/utils/emailService', () => ({
    sendOtpEmail: jest.fn().mockResolvedValue({ messageId: 'mock-msg-id' })
}));

const { connectTestDb, clearTestDb, disconnectTestDb } = require('./helpers/testDb');
const { createApp } = require('../src/app');
const User = require('../src/models/User');
const Prescription = require('../src/models/Prescription');
const LabTestOrder = require('../src/models/LabTestOrder');
const ConsentGrant = require('../src/models/ConsentGrant');
const ShareLink = require('../src/models/ShareLink');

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

async function createAndLoginUser({ username, email, role, abhaId, isVerified = true }) {
    const passwordHash = await bcrypt.hash('pass1234', 10);
    const extra = {};
    if (role === 'Doctor') {
        const keys = crypto.generateKeyPairSync('rsa', {
            modulusLength: 2048,
            publicKeyEncoding: { type: 'spki', format: 'pem' },
            privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
        });
        extra.publicKey = keys.publicKey;
        extra.privateKey = keys.privateKey;
        extra.location = { lat: 26.85, lng: 80.95 };
    } else if (role === 'Pathologist') {
        extra.location = { lat: 26.85, lng: 80.95 };
    }

    const user = await User.create({
        username,
        email,
        password: passwordHash,
        role,
        abhaId,
        isVerified,
        ...extra
    });

    const loginRes = await request(app)
        .post('/api/auth/login')
        .send({ email, password: 'pass1234' });

    return { user, token: loginRes.body.token };
}

describe('Phase 2 — Protected Health Vault, Consent Engine, Share Links & Audit Trail', () => {
    test('Patient Health Vault seeds default folders, uploads private docs, generates signed access URL, and logs audit trail', async () => {
        const { user: patient, token: patToken } = await createAndLoginUser({
            username: 'Aarav Patient',
            email: 'aarav@patient.com',
            role: 'Patient',
            abhaId: '1111-2222-3333-4444'
        });

        const foldersRes = await request(app)
            .get('/api/v1/vault/folders')
            .set('Authorization', `Bearer ${patToken}`);
        expect(foldersRes.status).toBe(200);
        expect(foldersRes.body.length).toBe(5);
        const labFolder = foldersRes.body.find(f => f.slug === 'lab_reports');
        expect(labFolder).toBeTruthy();

        const uploadRes = await request(app)
            .post('/api/v1/vault/documents')
            .set('Authorization', `Bearer ${patToken}`)
            .field('folderId', labFolder._id.toString())
            .field('title', 'CBC Report March')
            .field('category', 'LAB_REPORT')
            .attach('file', Buffer.from('%PDF-1.4 sample lab content'), {
                filename: 'cbc.pdf',
                contentType: 'application/pdf'
            });
        expect(uploadRes.status).toBe(201);
        expect(uploadRes.body.storageType).toBe('authenticated');
        expect(uploadRes.body.sha256Checksum).toBeTruthy();

        const accessRes = await request(app)
            .get(`/api/v1/vault/documents/${uploadRes.body._id}/access`)
            .set('Authorization', `Bearer ${patToken}`);
        expect(accessRes.status).toBe(200);
        expect(accessRes.body.accessUrl).toContain('signed');

        const auditRes = await request(app)
            .get('/api/v1/audit/my')
            .set('Authorization', `Bearer ${patToken}`);
        expect(auditRes.status).toBe(200);
        expect(auditRes.body.logs.map(l => l.action)).toEqual(
            expect.arrayContaining(['DOCUMENT_UPLOADED', 'DOCUMENT_VIEWED'])
        );
    });

    test('Full ConsentGrant lifecycle: Doctor blocked without consent -> Requests -> Patient scopes & approves -> Doctor accesses -> Patient revokes -> Doctor blocked', async () => {
        const { user: patient, token: patToken } = await createAndLoginUser({
            username: 'Meera Patient',
            email: 'meera@patient.com',
            role: 'Patient',
            abhaId: '2222-3333-4444-5555'
        });
        const { user: doctor, token: docToken } = await createAndLoginUser({
            username: 'Dr. Kavita',
            email: 'kavita@clinic.com',
            role: 'Doctor'
        });

        await Prescription.create({
            abhaId: patient.abhaId,
            doctorId: doctor._id,
            doctorName: doctor.username,
            patientName: patient.username,
            diagnosis: 'Hypertension',
            medicines: [{ name: 'Amlodipine 5mg' }]
        });

        // Upload 2 Health Vault docs
        const folders = (await request(app).get('/api/v1/vault/folders').set('Authorization', `Bearer ${patToken}`)).body;
        const doc1 = (await request(app)
            .post('/api/v1/vault/documents')
            .set('Authorization', `Bearer ${patToken}`)
            .field('folderId', folders[1]._id)
            .field('title', 'Lipid Profile')
            .attach('file', Buffer.from('%PDF-1.4 lipid'), { filename: 'lipid.pdf', contentType: 'application/pdf' })).body;

        const doc2 = (await request(app)
            .post('/api/v1/vault/documents')
            .set('Authorization', `Bearer ${patToken}`)
            .field('folderId', folders[3]._id)
            .field('title', 'Insurance Card')
            .attach('file', Buffer.from('%PDF-1.4 ins'), { filename: 'ins.pdf', contentType: 'application/pdf' })).body;

        // 1. Doctor blocked before consent
        const deniedRx = await request(app)
            .get(`/api/v1/doctor/prescriptions/${patient.abhaId}`)
            .set('Authorization', `Bearer ${docToken}`);
        expect(deniedRx.status).toBe(403);
        expect(deniedRx.body.consentRequired).toBe(true);

        const deniedVault = await request(app)
            .get(`/api/v1/vault/documents?patientId=${patient.abhaId}`)
            .set('Authorization', `Bearer ${docToken}`);
        expect(deniedVault.status).toBe(403);

        // 2. Doctor requests consent
        const reqRes = await request(app)
            .post('/api/v1/consents/request')
            .set('Authorization', `Bearer ${docToken}`)
            .send({
                patientIdentifier: patient.abhaId,
                purpose: 'Follow-up cardiology review',
                scopes: ['PRESCRIPTIONS', 'VAULT_DOCUMENTS'],
                durationMinutes: 120
            });
        expect(reqRes.status).toBe(201);
        expect(reqRes.body.status).toBe('PENDING');

        // 3. Patient approves ONLY doc1 (and view-only, no download)
        const approveRes = await request(app)
            .patch(`/api/v1/consents/${reqRes.body._id}/respond`)
            .set('Authorization', `Bearer ${patToken}`)
            .send({
                decision: 'APPROVE',
                scopes: ['PRESCRIPTIONS', 'VAULT_DOCUMENTS'],
                allowedDocumentIds: [doc1._id],
                permissions: { canView: true, canDownload: false }
            });
        expect(approveRes.status).toBe(200);
        expect(approveRes.body.status).toBe('ACTIVE');

        // 4. Doctor can now view prescriptions and ONLY doc1
        const allowedRx = await request(app)
            .get(`/api/v1/doctor/prescriptions/${patient.abhaId}`)
            .set('Authorization', `Bearer ${docToken}`);
        expect(allowedRx.status).toBe(200);
        expect(allowedRx.body).toHaveLength(1);

        const allowedVault = await request(app)
            .get(`/api/v1/vault/documents?patientId=${patient.abhaId}`)
            .set('Authorization', `Bearer ${docToken}`);
        expect(allowedVault.status).toBe(200);
        expect(allowedVault.body).toHaveLength(1);
        expect(allowedVault.body[0]._id).toBe(doc1._id);

        // Doctor blocked from doc2 and blocked from downloading doc1
        const doc2Access = await request(app)
            .get(`/api/v1/vault/documents/${doc2._id}/access`)
            .set('Authorization', `Bearer ${docToken}`);
        expect(doc2Access.status).toBe(403);

        const doc1Download = await request(app)
            .get(`/api/v1/vault/documents/${doc1._id}/access?download=1`)
            .set('Authorization', `Bearer ${docToken}`);
        expect(doc1Download.status).toBe(403);

        const doc1View = await request(app)
            .get(`/api/v1/vault/documents/${doc1._id}/access`)
            .set('Authorization', `Bearer ${docToken}`);
        expect(doc1View.status).toBe(200);

        // 5. Patient revokes consent -> Doctor immediately blocked
        const revokeRes = await request(app)
            .post(`/api/v1/consents/${reqRes.body._id}/revoke`)
            .set('Authorization', `Bearer ${patToken}`)
            .send({ reason: 'Consultation completed' });
        expect(revokeRes.status).toBe(200);
        expect(revokeRes.body.status).toBe('REVOKED');

        const afterRevokeRx = await request(app)
            .get(`/api/v1/doctor/prescriptions/${patient.abhaId}`)
            .set('Authorization', `Bearer ${docToken}`);
        expect(afterRevokeRx.status).toBe(403);

        // 6. Expired consent automatically denied
        await ConsentGrant.create({
            patientId: patient._id,
            granteeId: doctor._id,
            granteeRole: 'Doctor',
            purpose: 'Expired grant check',
            initiatedBy: 'PATIENT',
            status: 'ACTIVE',
            scopes: ['PRESCRIPTIONS'],
            expiresAt: new Date(Date.now() - 60000)
        });
        const expiredRes = await request(app)
            .get(`/api/v1/doctor/prescriptions/${patient.abhaId}`)
            .set('Authorization', `Bearer ${docToken}`);
        expect(expiredRes.status).toBe(403);
    });

    test('Protected ShareLink: PIN verification, view cap, 5-strike lockout, revocation, and item access', async () => {
        const { user: patient, token: patToken } = await createAndLoginUser({
            username: 'Rohan Patient',
            email: 'rohan@patient.com',
            role: 'Patient',
            abhaId: '3333-4444-5555-6666'
        });

        const folders = (await request(app).get('/api/v1/vault/folders').set('Authorization', `Bearer ${patToken}`)).body;
        const doc = (await request(app)
            .post('/api/v1/vault/documents')
            .set('Authorization', `Bearer ${patToken}`)
            .field('folderId', folders[1]._id)
            .field('title', 'MRI Brain Scan')
            .attach('file', Buffer.from('%PDF-1.4 mri'), { filename: 'mri.pdf', contentType: 'application/pdf' })).body;

        // Create PIN-protected share link with maxViews = 2
        const createRes = await request(app)
            .post('/api/v1/shares')
            .set('Authorization', `Bearer ${patToken}`)
            .send({
                title: 'Neurologist Second Opinion',
                recipientLabel: 'Dr. Mehta',
                documentIds: [doc._id],
                pin: '4829',
                expiresInMinutes: 60,
                maxViews: 2,
                allowDownload: false
            });
        expect(createRes.status).toBe(201);
        const { shortCode, _id: shareId } = createRes.body;

        // Public meta exposes zero PHI
        const metaRes = await request(app).get(`/api/share/${shortCode}/meta`);
        expect(metaRes.status).toBe(200);
        expect(metaRes.body.requiresPin).toBe(true);
        expect(metaRes.body.remainingViews).toBe(2);

        // Wrong PIN rejected
        const wrongPin = await request(app)
            .post(`/api/share/${shortCode}/unlock`)
            .send({ pin: '0000' });
        expect(wrongPin.status).toBe(401);

        // Valid PIN unlocks view 1
        const unlock1 = await request(app)
            .post(`/api/share/${shortCode}/unlock`)
            .send({ pin: '4829', viewerName: 'Dr. Mehta' });
        expect(unlock1.status).toBe(200);
        expect(unlock1.body.remainingViews).toBe(1);
        expect(unlock1.body.items.documents).toHaveLength(1);

        // Fetch item using viewToken
        const itemRes = await request(app)
            .get(`/api/share/${shortCode}/items/document/${doc._id}`)
            .set('Authorization', `Bearer ${unlock1.body.viewToken}`);
        expect(itemRes.status).toBe(200);
        expect(itemRes.body.accessUrl).toContain('signed');

        // Valid PIN unlocks view 2 -> maxViews reached -> 3rd unlock fails with 410
        const unlock2 = await request(app)
            .post(`/api/share/${shortCode}/unlock`)
            .send({ pin: '4829' });
        expect(unlock2.status).toBe(200);

        const unlock3 = await request(app)
            .post(`/api/share/${shortCode}/unlock`)
            .send({ pin: '4829' });
        expect(unlock3.status).toBe(410);

        // Create second share link and test 5-strike lockout + revocation
        const create2 = await request(app)
            .post('/api/v1/shares')
            .set('Authorization', `Bearer ${patToken}`)
            .send({ title: 'Lockout Test', documentIds: [doc._id], pin: '1234', maxViews: 5 });
        const code2 = create2.body.shortCode;

        for (let i = 0; i < 4; i++) {
            const failRes = await request(app).post(`/api/share/${code2}/unlock`).send({ pin: '9999' });
            expect(failRes.status).toBe(401);
        }
        const lockedRes = await request(app).post(`/api/share/${code2}/unlock`).send({ pin: '9999' });
        expect(lockedRes.status).toBe(423);

        // Patient revokes shareId -> viewToken immediately rejected
        await request(app)
            .post(`/api/v1/shares/${shareId}/revoke`)
            .set('Authorization', `Bearer ${patToken}`);
        const afterRevokeItem = await request(app)
            .get(`/api/share/${shortCode}/items/document/${doc._id}`)
            .set('Authorization', `Bearer ${unlock1.body.viewToken}`);
        expect(afterRevokeItem.status).toBe(410);
    });

    test('Pathologist lab report upload auto-syncs to Health Vault & Pharmacist prescriptions are consent-scoped', async () => {
        const { user: patient, token: patToken } = await createAndLoginUser({
            username: 'Sana Patient',
            email: 'sana@patient.com',
            role: 'Patient',
            abhaId: '4444-5555-6666-7777'
        });
        const { user: doctor } = await createAndLoginUser({
            username: 'Dr. Nair',
            email: 'nair@clinic.com',
            role: 'Doctor'
        });
        const { user: patho, token: pathoToken } = await createAndLoginUser({
            username: 'City Diagnostics',
            email: 'city@lab.com',
            role: 'Pathologist'
        });
        const { user: pharma, token: pharmaToken } = await createAndLoginUser({
            username: 'Care Pharmacy',
            email: 'care@pharma.com',
            role: 'Pharmacist'
        });

        const rx = await Prescription.create({
            abhaId: patient.abhaId,
            doctorId: doctor._id,
            doctorName: doctor.username,
            patientName: patient.username,
            diagnosis: 'Thyroid check',
            medicines: [{ name: 'Thyroxine 50mcg' }],
            labTests: ['TSH']
        });

        // Pharmacist sees 0 unfulfilled prescriptions globally without consent!
        const emptyRxList = await request(app)
            .get('/api/v1/pharmacist/prescriptions')
            .set('Authorization', `Bearer ${pharmaToken}`);
        expect(emptyRxList.status).toBe(200);
        expect(emptyRxList.body).toHaveLength(0);

        // Patient grants consent to Pharmacist
        await request(app)
            .post('/api/v1/consents/grant')
            .set('Authorization', `Bearer ${patToken}`)
            .send({
                granteeId: pharma._id,
                purpose: 'Dispense prescription',
                scopes: ['PRESCRIPTIONS'],
                permissions: { canView: true, canFulfill: true }
            });

        const consentedRxList = await request(app)
            .get('/api/v1/pharmacist/prescriptions')
            .set('Authorization', `Bearer ${pharmaToken}`);
        expect(consentedRxList.status).toBe(200);
        expect(consentedRxList.body).toHaveLength(1);

        // Pathologist needs consent before viewing patient's prescribed tests
        const pathoDenied = await request(app)
            .get(`/api/v1/pathologist/patients/${patient.abhaId}/lab-tests`)
            .set('Authorization', `Bearer ${pathoToken}`);
        expect(pathoDenied.status).toBe(403);

        await request(app)
            .post('/api/v1/consents/grant')
            .set('Authorization', `Bearer ${patToken}`)
            .send({
                granteeId: patho._id,
                purpose: 'Process TSH lab test',
                scopes: ['LAB_REPORTS', 'PRESCRIPTIONS']
            });

        const pathoAllowed = await request(app)
            .get(`/api/v1/pathologist/patients/${patient.abhaId}/lab-tests`)
            .set('Authorization', `Bearer ${pathoToken}`);
        expect(pathoAllowed.status).toBe(200);
        expect(pathoAllowed.body.tests).toHaveLength(1);

        // Pathologist processes & completes lab test with PDF -> auto-synced to Patient Health Vault
        const procRes = await request(app)
            .post(`/api/v1/pathologist/patients/${patient.abhaId}/process-test`)
            .set('Authorization', `Bearer ${pathoToken}`)
            .send({ testName: 'TSH', prescriptionId: rx._id });
        expect(procRes.status).toBe(200);

        const completeRes = await request(app)
            .put(`/api/v1/pathologist/orders/${procRes.body._id}/status`)
            .set('Authorization', `Bearer ${pathoToken}`)
            .field('status', 'Completed')
            .attach('reportFile', Buffer.from('%PDF-1.4 tsh report'), {
                filename: 'tsh.pdf',
                contentType: 'application/pdf'
            });
        expect(completeRes.status).toBe(200);

        const vaultDocs = (await request(app).get('/api/v1/vault/documents').set('Authorization', `Bearer ${patToken}`)).body;
        expect(vaultDocs.some(d => d.category === 'LAB_REPORT' && d.title.includes('TSH'))).toBe(true);
    });
});
