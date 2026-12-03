const HealthFolder = require('../models/HealthFolder');
const HealthDocument = require('../models/HealthDocument');

// Material Icons codePoints matching Flutter HealthVaultService defaults
const DEFAULT_FOLDERS = [
    { slug: 'prescriptions', name: 'Prescriptions & Doses', iconCodePoint: 0xe1dc, colorHex: '#2A75D3', isDefault: true },
    { slug: 'lab_reports', name: 'Lab Reports & Blood Tests', iconCodePoint: 0xe0e8, colorHex: '#10B981', isDefault: true },
    { slug: 'bills', name: 'Discharge Summaries & Bills', iconCodePoint: 0xe39e, colorHex: '#F59E0B', isDefault: true },
    { slug: 'insurance', name: 'Insurance & ID Cards', iconCodePoint: 0xe57a, colorHex: '#8B5CF6', isDefault: true },
    { slug: 'personal', name: 'Personal & Miscellaneous', iconCodePoint: 0xe2a8, colorHex: '#64748B', isDefault: true }
];

async function ensureDefaultFolders(ownerId) {
    let folders = await HealthFolder.find({ ownerId }).sort({ isDefault: -1, createdAt: 1 });
    if (folders.length === 0) {
        const docsToInsert = DEFAULT_FOLDERS.map(f => ({ ...f, ownerId }));
        try {
            folders = await HealthFolder.insertMany(docsToInsert, { ordered: false });
        } catch (_) {
            folders = await HealthFolder.find({ ownerId }).sort({ isDefault: -1, createdAt: 1 });
        }
    }
    return folders;
}

async function getDefaultFolderBySlug(ownerId, slug) {
    const folders = await ensureDefaultFolders(ownerId);
    return folders.find(f => f.slug === slug) || folders[0];
}

/**
 * Auto-syncs a completed LabTestOrder report PDF into the patient's Health Vault.
 */
async function syncLabReportToVault({ patientId, labOrder, reportUrl }) {
    if (!patientId || !labOrder || !reportUrl) return null;
    try {
        const folder = await getDefaultFolderBySlug(patientId, 'lab_reports');
        const existing = await HealthDocument.findOne({
            ownerId: patientId,
            'sourceRef.model': 'LabTestOrder',
            'sourceRef.id': labOrder._id,
            isDeleted: false
        });
        if (existing) {
            existing.secureUrl = reportUrl;
            existing.notes = labOrder.notes || existing.notes;
            return await existing.save();
        }
        return await HealthDocument.create({
            ownerId: patientId,
            folderId: folder._id,
            title: `${labOrder.testName} Report`,
            category: 'LAB_REPORT',
            fileType: 'pdf',
            mimeType: 'application/pdf',
            fileSize: 0,
            storageType: 'external',
            secureUrl: reportUrl,
            sourceRef: { model: 'LabTestOrder', id: labOrder._id },
            notes: labOrder.notes || 'Uploaded by Pathologist',
            documentDate: labOrder.dateCompleted || new Date()
        });
    } catch (e) {
        console.error('Error syncing lab report to Health Vault:', e.message);
        return null;
    }
}

module.exports = { ensureDefaultFolders, getDefaultFolderBySlug, syncLabReportToVault };
