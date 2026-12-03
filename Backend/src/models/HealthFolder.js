const mongoose = require('mongoose');

const healthFolderSchema = new mongoose.Schema({
    ownerId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true,
        index: true
    },
    name: {
        type: String,
        required: true,
        trim: true
    },
    slug: {
        type: String,
        trim: true
    },
    iconCodePoint: {
        type: Number,
        required: true
    },
    colorHex: {
        type: String,
        required: true,
        default: '#2A75D3'
    },
    isDefault: {
        type: Boolean,
        default: false
    }
}, { timestamps: true });

healthFolderSchema.index({ ownerId: 1, name: 1 }, { unique: true });

module.exports = mongoose.model('HealthFolder', healthFolderSchema);
