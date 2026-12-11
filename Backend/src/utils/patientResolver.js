const mongoose = require('mongoose');
const User = require('../models/User');

/**
 * Resolves a Patient user by either their ABHA ID or MongoDB ObjectId.
 * @param {string} identifier - ABHA ID or User._id
 * @returns {Promise<Object|null>}
 */
async function resolvePatient(identifier) {
    if (!identifier || typeof identifier !== 'string') return null;
    const trimmed = identifier.trim();

    let patient = await User.findOne({ abhaId: trimmed, role: 'Patient' }).select('-password -privateKey -aadhaarNumber');
    if (patient) return patient;

    if (trimmed.includes('@')) {
        const escaped = trimmed.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        patient = await User.findOne({ email: new RegExp(`^${escaped}$`, 'i'), role: 'Patient' }).select('-password -privateKey -aadhaarNumber');
        if (patient) return patient;
    }

    if (mongoose.Types.ObjectId.isValid(trimmed)) {
        patient = await User.findOne({ _id: trimmed, role: 'Patient' }).select('-password -privateKey -aadhaarNumber');
    }
    return patient;
}

/**
 * Builds a MongoDB filter matching records belonging to a Patient by abhaId and/or patientId/userId.
 */
function buildPatientRecordFilter(patient) {
    const clauses = [];
    if (patient.abhaId) {
        clauses.push({ abhaId: patient.abhaId });
    }
    if (patient._id) {
        clauses.push({ abhaId: patient._id.toString() });
        clauses.push({ patientId: patient._id });
    }
    return clauses.length === 1 ? clauses[0] : { $or: clauses };
}

module.exports = { resolvePatient, buildPatientRecordFilter };
