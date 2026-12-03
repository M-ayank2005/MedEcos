const ConsentGrant = require('../models/ConsentGrant');

/**
 * Finds an active, non-expired, non-revoked ConsentGrant authorizing a practitioner
 * to access a specific patient's scope (and optional specific document/prescription ID).
 */
async function findActiveGrant({
    patientId,
    granteeId,
    requiredScope,
    documentId = null,
    prescriptionId = null,
    requireFulfill = false
}) {
    if (!patientId || !granteeId) return null;

    const now = new Date();
    const candidates = await ConsentGrant.find({
        patientId,
        granteeId,
        status: 'ACTIVE'
    }).sort({ createdAt: -1 });

    for (const grant of candidates) {
        if (grant.expiresAt <= now) {
            grant.status = 'EXPIRED';
            await grant.save();
            continue;
        }

        if (requiredScope && !grant.scopes.includes(requiredScope)) {
            continue;
        }

        if (requireFulfill && !grant.permissions?.canFulfill) {
            continue;
        }

        if (documentId && grant.allowedDocumentIds && grant.allowedDocumentIds.length > 0) {
            const allowed = grant.allowedDocumentIds.some(id => id.toString() === documentId.toString());
            if (!allowed) continue;
        }

        if (prescriptionId && grant.allowedPrescriptionIds && grant.allowedPrescriptionIds.length > 0) {
            const allowed = grant.allowedPrescriptionIds.some(id => id.toString() === prescriptionId.toString());
            if (!allowed) continue;
        }

        return grant;
    }

    return null;
}

module.exports = { findActiveGrant };
