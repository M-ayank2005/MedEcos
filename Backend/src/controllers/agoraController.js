const mongoose = require('mongoose');
const { RtcTokenBuilder, RtcRole } = require('agora-token');
const Appointment = require('../models/Appointment');

exports.generateToken = async (req, res) => {
    try {
        const { channelName, uid } = req.query;

        if (!channelName) {
            return res.status(400).json({ error: 'channelName is required' });
        }

        // Verify caller is a participant of the confirmed appointment matching channelName
        if (!mongoose.Types.ObjectId.isValid(channelName)) {
            return res.status(400).json({ error: 'Invalid consultation channel ID' });
        }

        const appointment = await Appointment.findById(channelName);
        if (!appointment) {
            return res.status(404).json({ error: 'Consultation appointment not found' });
        }

        if (appointment.status !== 'Confirmed') {
            return res.status(403).json({ error: 'Video consultation is only allowed for confirmed appointments' });
        }

        const userIdStr = req.user._id.toString();
        const isDoctor = appointment.doctorId && appointment.doctorId.toString() === userIdStr;
        const isPatientById = appointment.patientId && appointment.patientId.toString() === userIdStr;
        const isPatientByAbha = req.user.abhaId && appointment.abhaId && appointment.abhaId === req.user.abhaId;

        if (!isDoctor && !isPatientById && !isPatientByAbha) {
            return res.status(403).json({ error: 'Not authorized to join this consultation channel' });
        }

        const appId = process.env.AGORA_APP_ID;
        const appCertificate = process.env.AGORA_APP_CERTIFICATE;

        if (!appId || !appCertificate) {
            return res.status(500).json({ error: 'Agora keys not configured on server' });
        }

        let uidInt = 0;
        if (uid) {
            uidInt = parseInt(uid, 10) || 0;
        }

        const role = RtcRole.PUBLISHER;
        const expirationTimeInSeconds = 3600;
        const currentTimestamp = Math.floor(Date.now() / 1000);
        const privilegeExpiredTs = currentTimestamp + expirationTimeInSeconds;

        const token = RtcTokenBuilder.buildTokenWithUid(
            appId,
            appCertificate,
            channelName,
            uidInt,
            role,
            expirationTimeInSeconds,
            privilegeExpiredTs
        );

        return res.json({ token, channelName, uid: uidInt });
    } catch (error) {
        console.error('Error generating Agora token:', error);
        return res.status(500).json({ error: 'Failed to generate token' });
    }
};
