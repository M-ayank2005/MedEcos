# 10. End-Semester Engineering Implementation Plan

> **Companion to:** [09_Project_Audit_and_Feature_Roadmap.md](./09_Project_Audit_and_Feature_Roadmap.md)  
> **Target Outcome:** A 100% working, security-hardened, tested, containerized **MedEcos** platform with full **Protected Document & Report Sharing**, **Consent Management**, **Immutable Audit Logging**, and **Locality Facility Connectivity** (Clinics, Labs, Pharmacies, Patients).

---

## 1. System Architecture After End-Sem Upgrades

```mermaid
flowchart TB
    subgraph Clients["Flutter Clients (Android & Web — --dart-define env)"]
        P["Patient App<br/>Vault • Consent • Share Links • Audit • Maps"]
        D["Doctor App<br/>Slots • Consent Request • Rx • Lab Reports"]
        Ph["Pharmacist App<br/>Consent/Rx Dispense • Stock • Atomic POS"]
        Pa["Pathologist App<br/>Orders • PDF Reports • Vault Auto-Sync"]
        Ad["Admin Panel<br/>Practitioner Verification • System Audit"]
    end

    subgraph Edge["Express API Security Layer"]
        SEC["Helmet • CORS Allowlist • Rate Limiter (Redis/Mem) • Zod Validation"]
        AUTH["JWT Access + Refresh Tokens • Role Guard • Verified Practitioner Gate"]
        CONSENT["Consent & Ownership Middleware<br/>requireConsent(scope) + AuditLogger"]
    end

    subgraph Data["MongoDB + Private Storage"]
        DB[("MongoDB<br/>User, HealthFolder, HealthDocument,<br/>ConsentGrant, ShareLink, AuditLog,<br/>Appointment, Prescription, LabTestOrder,<br/>Inventory, Bill, RefreshToken")]
        CLD["Cloudinary Private/Authenticated Storage<br/>Short-Lived Signed URLs / Backend Stream Proxy"]
        AI["Backend AI Proxy (/api/v1/ai/*)<br/>Gemini 2.5 Flash • Drug/Allergy Clash • OCR"]
    end

    Clients --> SEC --> AUTH --> CONSENT --> DB
    CONSENT --> CLD
    AUTH --> AI
```

---

## 2. New & Updated Data Models (`Backend/src/models/`)

### 2.1 `User.js` Updates
Add missing fields already referenced by routes/UI plus locality metadata:
- `mobileNumber: { type: String, trim: true }`
- `bloodGroup: { type: String, enum: ['A+','A-','B+','B-','AB+','AB-','O+','O-','Unknown'], default: 'Unknown' }`
- `allergies: [{ type: String, trim: true }]` *(used in drug-clash & clinical safety checks)*
- `operatingHours: { open: String, close: String, slotMinutes: { type: Number, default: 15 }, workingDays: [Number] }` *(Doctors, Labs, Pharmacies)*
- `isAvailable: { type: Boolean, default: true }`
- `customMedicines`: add `frequencyType: { type: String, enum: ['DAILY', 'SPECIFIC_DAYS', 'AS_NEEDED'], default: 'DAILY' }`, `selectedDays: [Number]`, `conditionTag: String`.
- Persist `location: { lat, lng }` and `address` for **`Pharmacist`** in addition to `Doctor` and `Pathologist`. Add GeoJSON `geoLocation` (`2dsphere` index) for fast nearby queries.

### 2.2 `HealthFolder.js` *(New)*
Replaces local `SharedPreferences` folders:
```js
{
  ownerId: { type: ObjectId, ref: 'User', required: true, index: true },
  name: { type: String, required: true, trim: true },
  slug: { type: String }, // 'prescriptions', 'lab_reports', 'bills', 'insurance', 'personal'
  iconCodePoint: { type: Number, required: true },
  colorHex: { type: String, required: true },
  isDefault: { type: Boolean, default: false }
}
```
- Compound unique index `{ ownerId: 1, name: 1 }`. Auto-seeded on first `GET /api/v1/vault/folders` or patient registration.

### 2.3 `HealthDocument.js` *(New)*
Replaces local `SharedPreferences` document list and links prescriptions/lab reports into one protected locker:
```js
{
  ownerId: { type: ObjectId, ref: 'User', required: true, index: true },
  folderId: { type: ObjectId, ref: 'HealthFolder', required: true, index: true },
  title: { type: String, required: true, trim: true },
  category: {
    type: String,
    enum: ['PRESCRIPTION', 'LAB_REPORT', 'DISCHARGE_BILL', 'INSURANCE', 'OTHER'],
    default: 'OTHER'
  },
  fileType: { type: String, enum: ['pdf', 'image'], required: true },
  mimeType: { type: String, required: true },
  fileSize: { type: Number, required: true },
  storagePublicId: { type: String, required: true }, // Cloudinary authenticated public_id
  storageResourceType: { type: String, enum: ['image', 'raw'], default: 'raw' },
  sha256Checksum: { type: String }, // Integrity verification
  sourceRef: {
    model: { type: String, enum: ['Prescription', 'LabTestOrder', 'Manual'] },
    id: { type: ObjectId }
  },
  notes: { type: String, default: '' },
  documentDate: { type: Date, default: Date.now },
  isDeleted: { type: Boolean, default: false }
}
```

### 2.4 `ConsentGrant.js` *(New — Core Access Control)*
Implements the Mid-Sem flagship consent model (`Request -> Approve -> Access -> Expire/Revoke`):
```js
{
  patientId: { type: ObjectId, ref: 'User', required: true, index: true },
  granteeId: { type: ObjectId, ref: 'User', required: true, index: true }, // Doctor / Pharmacist / Pathologist
  granteeRole: { type: String, enum: ['Doctor', 'Pharmacist', 'Pathologist'], required: true },
  appointmentId: { type: ObjectId, ref: 'Appointment' }, // Optional link to consultation
  purpose: { type: String, required: true, trim: true },
  initiatedBy: { type: String, enum: ['PATIENT', 'PROVIDER'], required: true },
  status: {
    type: String,
    enum: ['PENDING', 'ACTIVE', 'REJECTED', 'REVOKED', 'EXPIRED'],
    default: 'PENDING',
    index: true
  },
  scopes: [{
    type: String,
    enum: ['PRESCRIPTIONS', 'LAB_REPORTS', 'VAULT_DOCUMENTS', 'ALLERGIES_PROFILE']
  }],
  allowedDocumentIds: [{ type: ObjectId, ref: 'HealthDocument' }], // Empty => all docs in permitted scopes; non-empty => strict allowlist
  allowedPrescriptionIds: [{ type: ObjectId, ref: 'Prescription' }],
  permissions: {
    canView: { type: Boolean, default: true },
    canDownload: { type: Boolean, default: false },
    canFulfill: { type: Boolean, default: false } // For Pharmacist dispensing
  },
  expiresAt: { type: Date, required: true, index: true },
  approvedAt: { type: Date },
  revokedAt: { type: Date },
  revokeReason: { type: String }
}
```

### 2.5 `ShareLink.js` *(New — Protected External / QR / PIN Sharing)*
Allows a patient to securely share selected documents or reports with an external doctor, family member, clinic kiosk, or pharmacy without giving full account access:
```js
{
  ownerId: { type: ObjectId, ref: 'User', required: true, index: true },
  tokenHash: { type: String, required: true, unique: true }, // SHA-256 of high-entropy random token
  shortCode: { type: String, required: true, unique: true }, // e.g. 8-char code for QR/manual entry
  title: { type: String, required: true },
  documentIds: [{ type: ObjectId, ref: 'HealthDocument' }],
  prescriptionIds: [{ type: ObjectId, ref: 'Prescription' }],
  labOrderIds: [{ type: ObjectId, ref: 'LabTestOrder' }],
  pinHash: { type: String, required: true }, // bcrypt hash of 4-6 digit PIN set by patient
  allowDownload: { type: Boolean, default: false },
  maxViews: { type: Number, default: 5 },
  viewCount: { type: Number, default: 0 },
  failedPinAttempts: { type: Number, default: 0 }, // Lock after 5 failed attempts
  lockedUntil: { type: Date },
  expiresAt: { type: Date, required: true, index: true },
  isRevoked: { type: Boolean, default: false },
  recipientLabel: { type: String } // e.g., "Dr. Sharma - Second Opinion"
}
```

### 2.6 `AuditLog.js` *(New — Immutable Traceability)*
```js
{
  patientId: { type: ObjectId, ref: 'User', required: true, index: true },
  actorId: { type: ObjectId, ref: 'User' }, // Null for external ShareLink viewer
  actorRole: { type: String, enum: ['Patient', 'Doctor', 'Pharmacist', 'Pathologist', 'Admin', 'ExternalShare'], required: true },
  actorName: { type: String },
  action: {
    type: String,
    enum: [
      'DOCUMENT_UPLOADED', 'DOCUMENT_DELETED', 'DOCUMENT_VIEWED', 'DOCUMENT_DOWNLOADED',
      'CONSENT_REQUESTED', 'CONSENT_APPROVED', 'CONSENT_REJECTED', 'CONSENT_REVOKED',
      'SHARE_LINK_CREATED', 'SHARE_LINK_VERIFIED', 'SHARE_LINK_FAILED_PIN', 'SHARE_LINK_REVOKED',
      'PRESCRIPTION_CREATED', 'PRESCRIPTION_FULFILLED', 'LAB_REPORT_UPLOADED', 'LAB_REPORT_VIEWED'
    ],
    required: true
  },
  resourceType: { type: String, enum: ['HealthDocument', 'Prescription', 'LabTestOrder', 'ConsentGrant', 'ShareLink', 'PatientProfile'] },
  resourceId: { type: ObjectId },
  consentGrantId: { type: ObjectId, ref: 'ConsentGrant' },
  shareLinkId: { type: ObjectId, ref: 'ShareLink' },
  ipAddress: { type: String },
  userAgent: { type: String },
  metadata: { type: mongoose.Schema.Types.Mixed }
}
```
- Index `{ patientId: 1, createdAt: -1 }`. Append-only (no `PUT`/`DELETE` routes exposed).

### 2.7 `Appointment.js` & `LabTestOrder.js` Fixes
- `Appointment.js`: Keep `enum: ['Pending', 'Confirmed', 'Completed', 'Cancelled', 'RescheduleRequested']` and fix `doctorRoutes.js` to write `'Completed'` instead of `'Finished'`. Add `patientId: { type: ObjectId, ref: 'User' }` (so email-only patients without ABHA ID work seamlessly), `slotEnd: Date`, and `consultationMode: { type: String, enum: ['InPerson', 'Video'], default: 'InPerson' }`.
- `LabTestOrder.js`: Add `doctorId: { type: ObjectId, ref: 'User' }`, `resultSummary: String`, `structuredResults: [{ parameter: String, value: String, unit: String, referenceRange: String, flag: String }]`, and `vaultDocumentId: { type: ObjectId, ref: 'HealthDocument' }`.

---

## 3. API Specification & Authorization Design

### 3.1 Protected Health Vault Endpoints (`/api/v1/vault/*`)
| Method | Route | Role | Behavior |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/vault/folders` | Patient | Lists user's folders (auto-seeds 5 defaults on first call). |
| `POST` | `/api/v1/vault/folders` | Patient | Creates custom folder (`name`, `iconCodePoint`, `colorHex`). |
| `PATCH/DELETE` | `/api/v1/vault/folders/:id` | Patient | Renames or deletes custom folder (blocks `isDefault: true`). |
| `GET` | `/api/v1/vault/documents` | Patient | Lists documents (`?folderId=...&category=...&q=...`). |
| `POST` | `/api/v1/vault/documents` | Patient | Uploads PDF/image to Cloudinary as `type: 'authenticated'` (no auto Rx-OCR unless requested), computes SHA-256, saves `HealthDocument`, writes `AuditLog`. |
| `GET` | `/api/v1/vault/documents/:id/access` | Patient / Grantee | Verifies ownership OR active `ConsentGrant` covering `VAULT_DOCUMENTS` (and `allowedDocumentIds` if specified), logs `DOCUMENT_VIEWED`, returns short-lived (60s) signed URL or streams file bytes via backend proxy. |
| `DELETE` | `/api/v1/vault/documents/:id` | Patient | Soft-deletes / removes Cloudinary asset if owned & not system-locked. |

### 3.2 Consent & Audit Endpoints (`/api/v1/consents/*`)
| Method | Route | Role | Behavior |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/v1/consents/request` | Doctor, Pharmacist, Pathologist | Verified practitioner requests consent for a patient (`patientIdentifier`: ABHA ID or Patient ID, `purpose`, `scopes`, `durationMinutes`). Status = `'PENDING'`. |
| `POST` | `/api/v1/consents/grant` | Patient | Patient proactively grants consent to a verified practitioner (`granteeId`, `scopes`, `allowedDocumentIds`, `expiresInMinutes`, `permissions`). Status = `'ACTIVE'`. |
| `GET` | `/api/v1/consents/my` | Patient | Lists pending requests, active grants, and expired/revoked history. |
| `GET` | `/api/v1/consents/received` | Doctor, Pharmacist, Pathologist | Lists grants given to the logged-in practitioner (active + pending). |
| `PATCH` | `/api/v1/consents/:id/respond` | Patient | Approves (`ACTIVE`, choosing exact scopes/docs/expiry) or rejects (`REJECTED`) a pending request. |
| `POST` | `/api/v1/consents/:id/revoke` | Patient | Immediately sets `status = 'REVOKED'`, `revokedAt = now`, logs `CONSENT_REVOKED`. |
| `GET` | `/api/v1/audit/my` | Patient | Paginated `"Who Accessed My Records"` timeline (`AuditLog` filtered by `patientId`). |

### 3.3 Protected External Share Endpoints (`/api/v1/shares/*` & `/api/share/*`)
| Method | Route | Auth | Behavior |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/v1/shares` | Patient (`protect`) | Creates `ShareLink` (`documentIds`, `prescriptionIds`, `labOrderIds`, `pin`, `expiresInMinutes`, `maxViews`, `allowDownload`). Returns `{ shareUrl, shortCode, expiresAt }`. |
| `GET` | `/api/v1/shares` | Patient (`protect`) | Lists patient's share links with view counts and status. |
| `POST` | `/api/v1/shares/:id/revoke` | Patient (`protect`) | Revokes share link immediately. |
| `GET` | `/api/share/:tokenOrCode/meta` | Public (Rate-limited) | Returns non-PHI metadata only (`title`, `ownerFirstName`, `itemCount`, `requiresPin: true`, `expiresAt`). |
| `POST` | `/api/share/:tokenOrCode/unlock` | Public (Strict Rate-limit: 5 req/15m) | Validates PIN (`bcrypt.compare`), checks expiry/revocation/maxViews/lockout, increments `viewCount`, writes `AuditLog`, and returns a short-lived (10 min) scoped view JWT to fetch watermarked/streamed documents via `GET /api/share/:tokenOrCode/items/:itemId`. |

### 3.4 Repaired & Extended Clinical / Locality Endpoints
- **Closed-Loop Doctor Lab Visibility:** `GET /api/v1/doctor/patients/:patientKey/lab-orders` — requires `requireConsent('LAB_REPORTS')`, returns `LabTestOrder` records & signed PDF access for completed reports.
- **Closed-Loop Pharmacist Fulfillment:**
  - Replace global `GET /api/v1/pharmacist/prescriptions` with:
    - `GET /api/v1/pharmacist/prescriptions/lookup?code=...` or consented patient prescriptions (`requireConsent('PRESCRIPTIONS')`).
    - `POST /api/v1/pharmacist/bills` calculates `total` and `grandTotal` **strictly on the backend** from `Inventory.price` and uses atomic conditional updates `Inventory.findOneAndUpdate({ pharmacistId, medicineName, quantity: { $gte: qty } }, { $inc: { quantity: -qty } })` (with rollback / MongoDB transaction if multi-item fails).
  - Add `GET /api/v1/pharmacist/inventory/alerts` returning out-of-stock, low-stock (`<= 10`), and expiring-soon (`<= 30 days`) items.
- **Locality Discovery:**
  - `GET /api/public/facilities?role=Doctor|Pathologist|Pharmacist&lat=...&lng=...&radiusKm=10&speciality=...&medicine=...` — returns only `isVerified: true` facilities with distance calculation and optional medicine availability flag for local pharmacies!
- **Secure Agora & AI Proxy:**
  - `GET /api/agora/token?appointmentId=...`: Protected by `protect`; verifies `req.user._id` matches `appointment.doctorId` or `appointment.patientId` and status is `Confirmed`.
  - `POST /api/v1/ai/chat` and `POST /api/v1/ai/check-clashes`: Protected by `protect` + rate limiter; keeps `GEMINI_API_KEY` solely on the server; checks patient `allergies` + active medicines.

---

## 4. Phased Implementation Plan (6-Week End-Sem Roadmap)

### Phase 1: Stabilization, Bug Fixes & Security Baseline *(Week 1)*
- **Backend (`Backend/src/`)**:
  1. Fix `'Finished'` -> `'Completed'` in `doctorRoutes.js` (`POST /prescriptions`, `POST /appointments/:id/finish`).
  2. Unify patient query resolver (`resolvePatientByIdOrAbha(identifier)`) across `patientRoutes.js`, `doctorRoutes.js`, `pathologistRoutes.js`, `pharmacistRoutes.js` so email-only and ABHA patients both work; fix `req.user.name` -> `req.user.username`.
  3. Update `User.js` schema with missing fields (`mobileNumber`, `bloodGroup`, `allergies`, `operatingHours`, `customMedicines` recurrence fields) and persist Pharmacist `address` + `location` in `authRoutes.js`.
  4. Remove `GET /api/public/prescriptions/*`; filter `/api/public/doctors` by `isVerified: true`; protect `/api/agora/token` with appointment ownership validation.
  5. Harden `authRoutes.js`: disallow `Admin` registration on `/register`, gate `@test.com`/`txn-mock`/`devOtp` behind `NODE_ENV === 'development' && process.env.ALLOW_TEST_BYPASS === 'true'`, escape email regex or store normalized lowercase email, enforce `isVerified` on `/email/verify-otp`.
  6. Remove hardcoded password in `emailService.js`; add `helmet`, `express-rate-limit`, `zod` input validation, and `multer` MIME/magic-byte filter.
  7. Remove `medecos_keystore_base64.txt` from git tracking & rotate signing/SMTP credentials; remove `.env` from Flutter `assets:` in `pubspec.yaml` and route `GeminiService` calls to `/api/v1/ai/*`.

### Phase 2: Backend Health Vault & Protected Sharing Engine *(Weeks 2–3)*
- **Backend**:
  1. Implement `HealthFolder`, `HealthDocument`, `ConsentGrant`, `ShareLink`, `AuditLog` models + `requireConsent` middleware + `auditService.js`.
  2. Configure Cloudinary `authenticated` uploads + backend streaming/signed URL endpoint (`GET /api/v1/vault/documents/:id/access`).
  3. Auto-create `HealthDocument` entries when a Doctor issues a `Prescription` or a Pathologist uploads a `LabTestOrder` `reportPdf`.
  4. Implement `/api/v1/vault/*`, `/api/v1/consents/*`, `/api/v1/shares/*`, `/api/share/*`, and `/api/v1/audit/my`.
- **Frontend (`Frontend/med_ecos_app/lib/`)**:
  1. Refactor `HealthVaultService` to sync with `/api/v1/vault/*` (with local cache for offline viewing, scoped per `userId` so role/user switches never leak cached files).
  2. Build **Share & Consent UI**:
     - Patient **Share Documents Sheet** (`Share with Doctor/Clinic` via `ConsentGrant` OR `Create Protected PIN/QR Link` via `ShareLink`).
     - Patient **Consent Inbox & Active Grants Screen** (approve pending provider requests with scope/expiry pickers, one-tap revoke).
     - Patient **Access Audit Log Screen** ("Who viewed/downloaded my records").
     - Provider **Request Record Access** button & scoped viewer inside `PatientDetailsScreen` and `PathologistLookupScreen` (gracefully showing `"Access Required — Request Patient Consent"` instead of leaking records).
     - Flutter Web / public **Protected Share Viewer Route** (`/share/:code`) with PIN entry and read-only PDF/image preview.

### Phase 3: Locality Network Loops & Pharmacy/Lab Completion *(Week 4)*
- **Backend & Frontend**:
  1. Add **Doctor Lab Report Viewer** inside `PatientDetailsScreen` (consented `LabTestOrder` results + PDF viewer).
  2. Add **Pharmacists Map & Medicine Stock Availability Screen (`PharmacistsMapScreen`)** + Pharmacist location picker in `SignupScreen` & `PharmacistProfileScreen`.
  3. Upgrade `PharmacistBillingScreen` + `POST /api/v1/pharmacist/bills` for server-authoritative pricing, atomic stock decrement, low-stock/expiry alerts, and Rx-QR/Consent lookup.
  4. Add **Appointment Slot Picker & Double-Booking Guard** + Patient **Digital Health QR Card**.

### Phase 4: Intelligent Access & Clinical Safety *(Week 5)*
- **Backend & Frontend**:
  1. Deploy `/api/v1/ai/chat` and `/api/v1/ai/check-clashes` (with allergy + active medicine checks and caching).
  2. Upgrade Vaidya AI prompt + structured action chips so symptom guidance links directly to `DoctorsMapScreen` filtered by recommended specialty, plus red-flag emergency disclaimer.
  3. Add opt-in **"Explain Lab Report"** button inside `DocumentViewerScreen` / `PatientLabOrdersScreen`.

### Phase 5: Automated Testing, Containerization & Deployment *(Week 6)*
- **Testing**:
  1. Configure `jest`, `supertest`, and `mongodb-memory-server` in `Backend/`.
  2. Write integration tests covering: Auth/OTP & Admin gate, Appointment `'Completed'` lifecycle, `ConsentGrant` approval/expiry/revocation, `ShareLink` PIN verification & lockout, `AuditLog` persistence, RSA signature verification, and atomic Pharmacy billing.
  3. Expand `Frontend/med_ecos_app/test/` with widget & service unit tests (`HealthVaultService`, `ReminderService`, Consent dialog).
- **DevOps & Deployment**:
  1. Add `Backend/Dockerfile` + `docker-compose.yml` (`api`, `mongo`, `redis`).
  2. Add `.github/workflows/ci.yml` (`npm test`, `flutter analyze`, `flutter test`).
  3. Remove prebuilt `Frontend/public/` bundles from git; configure Flutter builds with `--dart-define=API_BASE_URL=...` and validate Shorebird OTA patch rollout on Android.

---

## 5. End-Sem Acceptance & Verification Checklist

Before final End-Sem evaluation and locality pilot deployment, every item below must pass on a clean environment:

- [ ] **Auth & Role Gates:** Unverified Doctors/Pharmacists/Pathologists are blocked on both `/login` and `/email/verify-otp`; public `/register` rejects `Admin` role; test bypasses disabled in production mode.
- [ ] **Zero Unauthenticated PHI:** `publicRoutes` exposes no prescriptions or patient data; `/api/agora/token` rejects unauthenticated or non-participant callers.
- [ ] **Protected Sharing E2E:** Patient uploads a lab report to Health Vault → creates a PIN-protected `ShareLink` (max 2 views, 1h expiry) → external viewer unlocks with PIN → view count increments → 3rd view or expired/revoked link returns `403/410` → patient sees every access in `AuditLog`.
- [ ] **Consent Lifecycle E2E:** Doctor requests consent → Patient approves only `LAB_REPORTS` for 2 hours → Doctor can view lab reports but receives `403` on non-consented Vault folders → Patient revokes → Doctor immediately loses access.
- [ ] **Full Locality Clinical Loop:** Patient finds verified Doctor on map → books non-conflicting slot → Doctor confirms & finishes consultation → issues RSA-signed Prescription + Lab Order → Patient finds local Lab on map → Pathologist uploads PDF → Doctor & Patient view report → Patient selects nearby stocked Pharmacy on map → Pharmacist fulfills bill with atomic inventory decrement.
- [ ] **Automated CI Green:** `npm test` (Jest + Supertest), `flutter analyze`, and `flutter test` all pass with zero skipped assertions; `docker compose up` boots the full stack cleanly.
