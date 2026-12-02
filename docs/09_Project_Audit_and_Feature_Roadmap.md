# 09. End-Semester Project Audit, Gap Analysis & Feature Roadmap

> **Purpose:** Baseline engineering audit comparing the MedEcos Mid-Semester evaluation decks against the actual repository (`Backend/` and `Frontend/med_ecos_app/`), followed by prioritized improvements, extensions, and new features required to make MedEcos a **100% working, secure, locality-ready medical ecosystem** for the 7th/8th-semester End-Semester submission.

---

## 1. Executive Summary: Mid-Sem Vision vs. Current Codebase

MedEcos already has a strong multi-role foundation:
- **Unified Cross-Platform Client (`Frontend/med_ecos_app`)**: Single Flutter codebase dynamically adapting for **Patient, Doctor, Pharmacist, Pathologist, and Admin** roles, with Shorebird OTA support.
- **Express + MongoDB Backend (`Backend/src`)**: 10 Mongoose models (`User`, `Appointment`, `Prescription`, `LabTestOrder`, `Bill`, `Inventory`, `Medicine`, `MedicineHistory`, `MockABDMUser`, `Otp`) and modular role-based routes (`/api/v1/{patient,doctor,pharmacist,pathologist,admin}`).
- **Working Core Integrations**:
  - **RSA-2048 Digital Signatures** on doctor prescriptions (`doctorRoutes.js`) with public verification (`GET /api/public/verify-prescription/:id`).
  - **AI Credential Screening + Human Admin Gate** (`aiDocumentVerifier.js`, `adminRoutes.js`, `admin_verifications_screen.dart`).
  - **Gemini 2.5 Flash Prescription OCR** (`aiPrescriptionExtractor.js`) + human review flow.
  - **Multi-tier Email OTP Delivery** (Brevo HTTP API → Resend HTTP API → Nodemailer SMTP in `emailService.js`).
  - **Agora RTC Teleconsultation** (`agoraController.js`, `video_call_screen.dart`).
  - **Geospatial Facility Discovery** (`DoctorsMapScreen`, `LabLocationsMapScreen`).

However, auditing the repository against the Mid-Sem commitments reveals **critical security vulnerabilities, broken workflow links, local-only storage silos, and missing locality features** that currently prevent safe real-world deployment.

### Mid-Sem Commitment Reality Check

| Area | Mid-Sem PPT Status | Actual Codebase Reality | Gap Severity |
| :--- | :--- | :--- | :--- |
| **Consent & Protected Sharing** | Proposed (`ConsentGrant`, `AuditLog`, scoped & time-limited access) | **Not implemented.** No `ConsentGrant`, `ShareLink`, or `AuditLog` models; cross-role lookup routes have no consent enforcement. | **Critical** |
| **Health Vault (Medical Locker)** | Implemented hybrid local + Cloudinary locker | **Local-only metadata** (`SharedPreferences` in `HealthVaultService`). Uploads hit `/prescriptions/upload` (running Rx OCR on every file) and store public Cloudinary URLs. Shared across roles on same device. | **Critical** |
| **Record-Level Authorization** | Claimed JWT + role + ownership checks (flagged for verification) | `publicRoutes.js` exposes prescriptions by ABHA ID/ID without auth; `pharmacistRoutes.js` exposes *all* unfulfilled prescriptions globally; `doctorRoutes.js` & `pathologistRoutes.js` allow unrestricted ABHA lookup. | **Critical** |
| **Appointment & Lab Loops** | End-to-end journey (`Book -> Consult -> Rx -> Lab -> Pharmacy`) | `doctorRoutes.js` sets status `'Finished'` which violates `Appointment.js` enum (`'Completed'`). Doctors cannot view completed `LabTestOrder` PDFs. | **High** |
| **Locality Pharmacy Network** | Connects independent local pharmacies | `authRoutes.js` discards Pharmacist `address`/`location` during signup; no Pharmacist map or stock discovery for patients. | **High** |
| **Security & Secrets Hygiene** | Production-oriented engineering goal | Admin self-signup allowed without OTP; `@test.com`/`@nootp.com`/`@nodoc.com` bypasses active; hardcoded fallback Gmail app password in `emailService.js`; Android keystore tracked in git; `GEMINI_API_KEY` shipped in Flutter `.env` asset; `/api/agora/token` unauthenticated. | **Critical** |
| **Tests & Deployment** | Reported 5/5 tests; planned Docker + CI/CD | `Backend/tests/` scripts target port `3000` (server defaults to `5000`), lack isolated test DB, and fail against OTP/license checks. No `Dockerfile` or test CI workflow. `docs/01_Redis...` describes Redis/Kafka not present in `package.json`. | **High** |

---

## 2. Detailed Bug & Security Audit (Verified in Code)

### 2.1 Critical Security & Privacy Vulnerabilities

1. **Unauthenticated PHI Exposure (`Backend/src/routes/publicRoutes.js`)**
   - `GET /api/public/prescriptions/patient/:abhaId` (line 58) and `GET /api/public/prescriptions/:id` (line 69) return full prescription documents (`patientName`, `diagnosis`, `medicines`, `doctorNotes`) without authentication or consent.
   - `GET /api/public/doctors` (line 86) returns unverified doctors because it omits `isVerified: true` in the filter.
2. **Missing Cross-Provider Consent Checks**
   - `GET /api/v1/doctor/patients/:abhaId` and `GET /api/v1/doctor/prescriptions/:abhaId` (`doctorRoutes.js` lines 69, 85) allow any logged-in doctor to read any patient's complete medical history.
   - `GET /api/v1/pharmacist/patients` and `GET /api/v1/pharmacist/prescriptions` (`pharmacistRoutes.js` lines 43, 58) expose **every patient and every unfulfilled prescription in the database** to any pharmacist.
   - `GET /api/v1/pathologist/patients/:abhaId/lab-tests` (`pathologistRoutes.js` line 13) leaks all lab orders and diagnoses for any ABHA ID without consent.
   - `PUT /api/v1/pharmacist/prescriptions/:id/notes` and `POST /api/v1/pharmacist/bills` allow any pharmacist to mutate any prescription by ID without consent or prescription ownership checks.
3. **Authentication & Role Escalation Flaws (`Backend/src/routes/authRoutes.js`)**
   - **Unrestricted Admin Registration:** `POST /api/auth/register` accepts `role: 'Admin'` (line 28) and skips OTP verification for `Admin` (line 71), allowing anyone to create a verified Admin account.
   - **Active Production Bypasses:** `checkBypassOtp` and `checkBypassDoc` (`@test.com`, `@nootp.com`, `@nodoc.com`, `+nootp@`, `+both@`) and `transactionId === 'txn-mock'` bypass email OTP and medical license verification in production.
   - **OTP Leak & Regex Injection:** `POST /api/auth/email/generate-otp` returns `devOtp` in JSON if SMTP fails (line 452). `POST /api/auth/login` uses unescaped `new RegExp(\`^${email}$\`, 'i')` (line 195).
   - **Verification Gate Bypass on OTP Login:** `POST /api/auth/email/verify-otp` issues a JWT (line 494-508) without checking `user.isVerified` for practitioners, bypassing the Admin approval check enforced in `/login`.
4. **Exposed Credentials & Unauthenticated Endpoints**
   - `Backend/src/utils/emailService.js` (line 9) contains a hardcoded fallback Gmail App Password.
   - `Frontend/med_ecos_app/medecos_keystore_base64.txt` is tracked in git.
   - `Frontend/med_ecos_app/pubspec.yaml` (line 90) bundles `.env` into client assets; `gemini_service.dart` calls Google Gemini directly from the client, exposing `GEMINI_API_KEY`.
   - `GET /api/agora/token` (`agoraRoutes.js` line 5) has no `protect` middleware or appointment check—anyone can mint RTC tokens for any channel.
5. **Missing API Hardening**
   - No `helmet`, no `express-rate-limit` (especially dangerous on OTP, login, and Gemini AI endpoints), no schema validation (`zod`/`joi`), no `multer` MIME/extension whitelist on `upload.any()`, and 30-day non-revocable JWTs without refresh tokens or password reset.

### 2.2 Functional Bugs Breaking Core User Flows

1. **Appointment Status Enum Mismatch (`Appointment.js` vs `doctorRoutes.js`)**
   - `Appointment.js` defines `enum: ['Pending', 'Confirmed', 'Completed', 'Cancelled', 'RescheduleRequested']`.
   - `doctorRoutes.js` assigns `appointment.status = 'Finished'` in both `POST /prescriptions` (line 57) and `POST /appointments/:id/finish` (line 225), triggering a Mongoose `ValidationError` (HTTP 500).
2. **Email-Only Patients Broken on Core Routes (`patientRoutes.js`)**
   - `GET /prescriptions`, `GET /dashboard-stats`, and `GET /appointments` require `req.user.abhaId` and return HTTP 400 if absent, whereas `POST /prescriptions/scanned` (line 215) falls back to `req.user._id.toString()`.
   - `POST /prescriptions/scanned` uses `req.user.name` (line 223), which does not exist on `User` (`req.user.username`), saving `patientName: undefined`.
3. **Silent Schema Drops in `User.js` (`patientRoutes.js`)**
   - `PUT /profile` writes `mobileNumber` and `bloodGroup`, and `POST/PUT /medicines` writes `frequencyType`, `selectedDays`, and `conditionTag` on `customMedicines`—none of these fields are declared in `User.js`, so Mongoose strict mode silently discards them.
4. **Disconnected Doctor–Pathologist Feedback Loop**
   - Doctors prescribe `labTests` inside `Prescription`, and Pathologists upload `reportPdf` to `LabTestOrder`, but `doctorRoutes.js` has **no endpoints** to view completed `LabTestOrder` records or diagnostic PDFs for a patient.
5. **Discarded Pharmacist Location (`authRoutes.js` vs `signup_screen.dart`)**
   - `SignupScreen` collects `address` for Pharmacists, but `authRoutes.js` (lines 147–148) only persists `location` and `address` when `role === 'Doctor' || role === 'Pathologist'`.
6. **Client-Trusted Billing Totals (`pharmacistRoutes.js`)**
   - `POST /api/v1/pharmacist/bills` trusts client-supplied `grandTotal` and medicine unit prices instead of computing totals from `Inventory` server-side, and deducts stock non-atomically (vulnerable to race conditions and negative/zero clamping mismatches).

---

## 3. Proposed Improvements, Extensions & New Features

To transform MedEcos into a **100% working, production-grade locality healthcare network** aligned with the Mid-Sem blueprint, work is organized into five pillars.

### Pillar 1 — Protected Document & Report Sharing + Patient Consent Engine *(Flagship End-Sem Feature)*

Directly fulfills Mid-Sem PPT #1 (Slides 4–7) and PPT #2 (Slides 8–9): *"Medical history belongs to the patient—not the viewing institution."*

1. **Backend-Persisted Health Vault (`HealthFolder`, `HealthDocument`)**
   - Migrate Health Vault folders and documents from device-local `SharedPreferences` to MongoDB, scoped by `ownerId` (`User._id`).
   - Add dedicated upload endpoint `POST /api/v1/vault/documents` (decoupled from prescription Gemini OCR, with optional opt-in AI summarization/tagging).
   - Store uploaded files as **private/authenticated Cloudinary assets** (or encrypted storage keys) and serve them exclusively via **backend-authorized short-lived signed URLs or authenticated proxy streaming** (`GET /api/v1/vault/documents/:id/content`), never raw permanent public URLs.
   - Auto-sync generated Digital Prescriptions (PDF) and completed Lab Test Reports (`LabTestOrder.reportPdf`) into the patient's default Health Vault folders (`Prescriptions & Doses`, `Lab Reports & Blood Tests`) so every clinical artifact lives in one unified locker.
2. **Granular Patient Consent Engine (`ConsentGrant` Model)**
   - **Pull Flow (Provider Request):** During/before an appointment or visit, a verified Doctor, Pathologist, or Pharmacist requests access specifying `purpose`, `requestedScopes` (e.g., `['prescriptions', 'lab_reports', 'vault_documents']` or specific document IDs), and requested duration (`15m`, `2h`, `24h`, `7d`).
   - **Push Flow (Patient Proactive Share):** Patient selects exact Health Vault documents, prescriptions, or lab reports from their dashboard/vault and grants access directly to a specific verified provider or appointment.
   - **Strict Enforcement Middleware (`requireConsent`):** Every protected cross-role read verifies:
     `verified practitioner + valid JWT role + active ConsentGrant + scope includes target record/category + expiresAt > now + status === 'ACTIVE' (not revoked)`.
   - **Instant Revocation & Auto-Expiry:** Patients can revoke any active grant in one tap; expired grants automatically deny future requests via TTL/query checks.
3. **Protected External & Walk-In Sharing (`ShareLink` Model)**
   - For second opinions, external specialists, insurance claims, or family caregivers outside the app, patients can generate a **Protected Share Bundle**:
     - Selects specific documents/reports + expiry (`1h`, `24h`, `7d`) + max view count (e.g., 1-time or 5 views).
     - Protected by a **4–6 digit PIN or OTP challenge** and watermarked/labeled viewer page (`VIEW_ONLY` vs `ALLOW_DOWNLOAD`), revocable anytime.
     - Displays a shareable **QR Code + Short Code** for effortless in-clinic scanning without typing long URLs.
4. **Immutable Access Audit Trail (`AuditLog` Model)**
   - Log every `DOCUMENT_UPLOADED`, `CONSENT_REQUESTED`, `CONSENT_APPROVED`, `CONSENT_REVOKED`, `RECORD_VIEWED`, `RECORD_DOWNLOADED`, `SHARE_LINK_CREATED`, `SHARE_LINK_ACCESSED`, `SHARE_PIN_FAILED`, `PRESCRIPTION_SIGNED`, `LAB_REPORT_UPLOADED`, and `BILL_CREATED` event with `actorId`, `actorRole`, `patientId`, `resourceType`, `resourceId`, `grantId`, `ipAddress`, and timestamp.
   - Expose a clean **"Who Accessed My Records"** timeline inside the Patient app.

### Pillar 2 — Security Hardening & Core Workflow Repair *(Production Baseline)*

- **Fix Broken State Machines & Schemas:**
  - Align `doctorRoutes.js` to `'Completed'`; support patient lookups by `_id` OR `abhaId`; add `mobileNumber`, `bloodGroup`, `allergies`, `operatingHours`, and `customMedicines` recurrence fields to `User.js`.
  - Fix `patientName: req.user.username` on scanned prescriptions.
- **Close All Unprotected Routes:**
  - Remove `GET /api/public/prescriptions/*`; require auth + `ConsentGrant` (or patient ownership) for all clinical records.
  - Filter `GET /api/public/doctors` by `isVerified: true` and expose a safe public DTO only.
  - Protect `GET /api/agora/token` with `protect` + verify the user is either the patient or doctor on that `Appointment` (plus time-window check).
- **Harden Auth & Secrets:**
  - Block `role: 'Admin'` from public `/register` (seed/CLI only).
  - Restrict test bypasses (`@test.com`, `txn-mock`, `devOtp`) strictly to `NODE_ENV === 'development' && ALLOW_TEST_BYPASS === 'true'`.
  - Enforce `isVerified` check in `/email/verify-otp` for practitioners.
  - Rotate and remove the hardcoded Gmail password in `emailService.js`, scrub `medecos_keystore_base64.txt` from git history/tracking, and move `GEMINI_API_KEY` off the Flutter client by proxying AI calls through authenticated backend endpoints (`/api/v1/ai/*`).
  - Add Refresh Tokens + `POST /api/auth/forgot-password` & `/reset-password` + `helmet`, `express-rate-limit`, `zod` request validation, and strict `multer` file-type verification (magic bytes / MIME allowlist).

### Pillar 3 — Locality Healthcare Network Features *(Connecting Clinics, Labs & Pharmacies)*

Designed specifically for deploying MedEcos in a small town / neighborhood / campus locality:

1. **Complete Locality Facility Directory & Maps**
   - Capture `location` (`lat/lng`), `address`, `phone`, `operatingHours`, and `services` for **Pharmacists** as well as Doctors and Pathologists.
   - Add **Nearby Pharmacies Map (`PharmacistsMapScreen`)** alongside Doctors and Labs maps.
   - Add **Live Medicine Stock Search** (`GET /api/v1/patient/pharmacies/search?medicine=Paracetamol`): patients with a prescription can immediately see which verified neighborhood pharmacy has all/part of their medicines in stock and estimated cost before walking over.
2. **Closed-Loop Prescription → Pharmacy Dispensing (Token/QR-Driven)**
   - Replace global unfulfilled prescription listing in `pharmacistRoutes.js` with **Consent / Rx-Code-based Dispensing**: patient shares a Prescription QR / Consent Grant with a chosen pharmacy (or grants temporary fulfillment access).
   - Server-side billing engine computes line totals and `grandTotal` authoritatively from `Inventory` prices, uses atomic conditional `$inc` (`quantity: { $gte: item.quantity }`) to prevent overselling, tracks partial fulfillment, and flags **low-stock** and **expiring-soon (<30 days)** inventory batches.
3. **Closed-Loop Doctor ↔ Lab ↔ Patient Diagnostics**
   - Doctors can assign a `LabTestOrder` directly to a preferred local Pathologist (or issue an open referral the patient routes to any verified lab on the map).
   - Pathologists update status (`Pending → Sample_Collected → In_Progress → Completed`), attach structured key values + verified PDF report, and automatically trigger a patient notification + Health Vault sync.
   - **Doctors can view completed `LabTestOrder` reports** inside `PatientDetailsScreen` whenever an active `ConsentGrant` covers lab reports.
4. **Real Appointment Slot Management & Teleconsultation Readiness**
   - Doctors configure clinic hours & slot duration (e.g., 15 min); backend enforces double-booking prevention with unique compound index `(doctorId, slotStart)` for active bookings.
   - Patient & Doctor receive real-time status updates (in-app notifications + optional email alerts) on booking, confirmation, reschedule, video room ready, and lab report upload.
   - Patient **Digital Health Card (QR Code)** for 5-second front-desk check-in at local clinics, labs, and pharmacies.

### Pillar 4 — Intelligent Access & Clinical Safety Extensions

- **Backend-Proxied `Vaidya AI` & Drug Safety Engine (`/api/v1/ai/*`)**:
  - Move `GeminiService` chat and drug-clash checks to the backend with Redis/in-memory caching and per-user rate limiting.
  - Inject patient's **allergy list** (`User.allergies`) + active prescriptions into doctor-side clash detection (Allergy + Drug-Drug interaction warnings).
  - **Symptom-to-Specialty Triage**: Vaidya AI suggests urgency cues (red-flag emergency warning) and matches the recommended specialty directly to a *"Find Verified Specialists Near Me"* button opening `DoctorsMapScreen` pre-filtered to that specialty.
- **Patient-Friendly Report Explainer (Opt-In)**:
  - Inside Health Vault / Lab Orders, patients can tap *"Explain Report with Vaidya AI"* (clearly badged as informational assistance, not medical diagnosis) to translate complex lab metrics (HbA1c, CBC, LFT) into plain language and questions to ask their doctor.

### Pillar 5 — Production Engineering, Testing & Deployment Readiness

- **Automated Test Suite (`Backend/tests/` + `Frontend/test/`)**:
  - Replace broken ad-hoc scripts with **Jest + Supertest + `mongodb-memory-server`** integration tests covering: Auth/OTP, Admin verification gate, Appointment state machine, Consent grant/expiry/revocation, Protected ShareLink PIN verification, AuditLog creation, RSA prescription verification, and atomic Pharmacy billing.
  - Add Flutter unit/widget tests for models, `ReminderService`, `HealthVaultService`, and Consent UI flows.
- **Containerization & Environment Configuration**:
  - `Backend/Dockerfile` + root `docker-compose.yml` (Backend API + MongoDB + Redis for caching/rate-limiting).
  - Flutter `--dart-define=API_BASE_URL=...` build configuration (removing hardcoded Render URLs and removing committed `Frontend/public/` JS bundles from git).
  - GitHub Actions CI (`.github/workflows/ci.yml`) running `npm test`, `flutter analyze`, and `flutter test` on every PR.

---

## 4. Prioritized Feature Matrix for End-Sem Scope

| Priority | Feature / Fix | Effort | End-Sem Impact |
| :--- | :--- | :--- | :--- |
| **P0 (Must Have)** | Core bug fixes (`'Completed'` enum, patient `_id`/ABHA unification, schema fields, close `publicRoutes` PHI leaks, remove auth bypasses & hardcoded secrets) | Small (3–4 days) | Eliminates crashes and critical security flaws |
| **P0 (Must Have)** | **Backend Health Vault + `ConsentGrant` + `AuditLog` + `ShareLink` (PIN/QR protected sharing)** | Large (1.5–2 weeks) | Delivers the #1 Mid-Sem flagship promise & user requirement |
| **P1 (Should Have)** | Closed-loop Lab Reports for Doctors + Pharmacist Location/Map + Stock-aware Atomic Billing | Medium (1 week) | Makes all 4 local facility roles work seamlessly end-to-end |
| **P1 (Should Have)** | Backend-proxied Vaidya AI + Allergy/Drug Clash + Slot-based Appointment Conflict Prevention | Medium (4–5 days) | Secures API keys and prevents clinical/scheduling errors |
| **P1 (Should Have)** | Jest/Supertest + Flutter Test Suite + Docker Compose + CI Pipeline | Medium (4–5 days) | Proves production readiness with reproducible test evidence |
| **P2 (Nice to Have)** | Offline-first Patient Vault/Reminder cache, AI Lab Report Explainer, Low-stock/Expiry Alerts, Patient QR Check-in Card | Small–Med (4–5 days) | High polish for small-locality field deployment & live demo |
