const multer = require('multer');

const ALLOWED_MIME_TYPES = new Set([
    'application/pdf',
    'image/jpeg',
    'image/jpg',
    'image/png',
    'image/webp',
]);

const ALLOWED_EXTENSIONS = /\.(pdf|jpe?g|png|webp)$/i;

const fileFilter = (req, file, cb) => {
    const mimeOk = ALLOWED_MIME_TYPES.has((file.mimetype || '').toLowerCase());
    const extOk = ALLOWED_EXTENSIONS.test(file.originalname || '');

    if (mimeOk || extOk) {
        return cb(null, true);
    }

    const err = new Error('Unsupported file type. Only PDF, JPG, PNG, and WebP files are allowed.');
    err.statusCode = 400;
    return cb(err, false);
};

const medicalUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 15 * 1024 * 1024 },
    fileFilter,
});

module.exports = { medicalUpload, ALLOWED_MIME_TYPES };
