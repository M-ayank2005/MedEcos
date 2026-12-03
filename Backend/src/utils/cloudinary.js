const cloudinary = require('cloudinary').v2;
const streamifier = require('streamifier');
const crypto = require('crypto');

cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET
});

const uploadToCloudinary = (fileBuffer, originalName = null) => {
    return new Promise((resolve, reject) => {
        const options = {
            resource_type: 'raw',
            folder: 'medecos_reports'
        };

        if (originalName) {
            options.public_id = originalName;
        }

        const cld_upload_stream = cloudinary.uploader.upload_stream(
            options,
            (error, result) => {
                if (result) {
                    resolve(result.secure_url);
                } else {
                    reject(error);
                }
            }
        );
        streamifier.createReadStream(fileBuffer).pipe(cld_upload_stream);
    });
};

/**
 * Uploads a document to Cloudinary as an authenticated/private asset and returns
 * storage metadata + SHA-256 checksum for integrity verification.
 */
const uploadPrivateToCloudinary = (fileBuffer, originalName = 'document', mimeType = 'application/pdf') => {
    const sha256Checksum = crypto.createHash('sha256').update(fileBuffer).digest('hex');
    const isPdf = mimeType === 'application/pdf' || /\.pdf$/i.test(originalName);
    const resourceType = isPdf ? 'raw' : 'image';
    const cleanBase = originalName.replace(/[^a-zA-Z0-9._-]/g, '_');
    const publicId = `medecos_vault/${Date.now()}_${crypto.randomBytes(4).toString('hex')}_${cleanBase}`;

    return new Promise((resolve, reject) => {
        const cldUploadStream = cloudinary.uploader.upload_stream(
            {
                resource_type: resourceType,
                type: 'authenticated',
                public_id: publicId
            },
            (error, result) => {
                if (result) {
                    resolve({
                        secureUrl: result.secure_url,
                        publicId: result.public_id,
                        resourceType,
                        storageType: 'authenticated',
                        sha256Checksum
                    });
                } else {
                    reject(error);
                }
            }
        );
        streamifier.createReadStream(fileBuffer).pipe(cldUploadStream);
    });
};

/**
 * Generates a short-lived signed Cloudinary URL for an authenticated asset.
 */
const getSignedCloudinaryUrl = (publicId, resourceType = 'raw', ttlSeconds = 120) => {
    if (!publicId) return '';
    const expiresAt = Math.floor(Date.now() / 1000) + ttlSeconds;
    return cloudinary.url(publicId, {
        resource_type: resourceType,
        type: 'authenticated',
        sign_url: true,
        secure: true,
        expires_at: expiresAt
    });
};

const deleteFromCloudinaryByUrl = async (fileUrl) => {
    try {
        if (!fileUrl) return false;

        const urlParts = fileUrl.split('/upload/');
        if (urlParts.length < 2) return false;

        let pathPart = urlParts[1].split('/').slice(1).join('/');
        let publicId = pathPart.substring(0, pathPart.lastIndexOf('.')) || pathPart;

        await cloudinary.uploader.destroy(publicId, { resource_type: 'image' });
        await cloudinary.uploader.destroy(pathPart, { resource_type: 'raw' });

        return true;
    } catch (e) {
        console.error('Error deleting from cloudinary:', e);
        return false;
    }
};

const deletePrivateFromCloudinary = async (publicId, resourceType = 'raw') => {
    try {
        if (!publicId) return false;
        await cloudinary.uploader.destroy(publicId, { resource_type: resourceType, type: 'authenticated' });
        return true;
    } catch (e) {
        console.error('Error deleting private asset from cloudinary:', e);
        return false;
    }
};

module.exports = {
    uploadToCloudinary,
    uploadPrivateToCloudinary,
    getSignedCloudinaryUrl,
    deleteFromCloudinaryByUrl,
    deletePrivateFromCloudinary
};
