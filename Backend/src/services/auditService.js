const AuditLog = require('../models/AuditLog');

/**
 * Writes an immutable audit event for medical record access, sharing, or consent changes.
 */
async function logAuditEvent({
    req = null,
    patientId,
    actorId = null,
    actorRole,
    actorName = 'System',
    action,
    resourceType,
    resourceId = null,
    consentGrantId = null,
    shareLinkId = null,
    metadata = null
}) {
    try {
        if (!patientId || !actorRole || !action) return null;

        const ipAddress = req
            ? (req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.ip || req.socket?.remoteAddress || '')
            : '';
        const userAgent = req ? (req.headers['user-agent'] || '') : '';

        return await AuditLog.create({
            patientId,
            actorId,
            actorRole,
            actorName,
            action,
            resourceType,
            resourceId,
            consentGrantId,
            shareLinkId,
            ipAddress,
            userAgent,
            metadata
        });
    } catch (err) {
        console.error('AuditLog write error:', err.message);
        return null;
    }
}

module.exports = { logAuditEvent };
