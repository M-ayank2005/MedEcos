const express = require('express');
const router = express.Router();
const { GoogleGenerativeAI } = require('@google/generative-ai');
const { protect } = require('../middleware/authMiddleware');
const { resolvePatient } = require('../utils/patientResolver');

const KNOWN_INTERACTIONS = {
    aspirin: {
        ibuprofen: 'Both Aspirin and Ibuprofen are NSAIDs. Concurrent use increases GI bleeding risk and reduces Aspirin\'s cardioprotective effect.',
        warfarin: 'Aspirin potentiates Warfarin\'s anticoagulant effect, greatly increasing bleeding risk.',
        naproxen: 'Concurrent NSAIDs increase GI bleeding risk.',
        clopidogrel: 'Dual antiplatelet therapy significantly increases bleeding risk.'
    },
    ibuprofen: {
        aspirin: 'Both are NSAIDs. Concurrent use significantly increases GI bleeding risk.',
        warfarin: 'NSAIDs increase Warfarin\'s anticoagulant effect, raising bleeding risk.',
        lithium: 'NSAIDs like Ibuprofen can raise Lithium levels to toxic ranges.',
        methotrexate: 'Ibuprofen can reduce Methotrexate excretion, leading to toxicity.'
    },
    metformin: {
        alcohol: 'Alcohol combined with Metformin increases risk of lactic acidosis.',
        contrast: 'Iodinated contrast media with Metformin can cause lactic acidosis.'
    },
    warfarin: {
        aspirin: 'Increases anticoagulation and bleeding risk significantly.',
        ibuprofen: 'NSAIDs increase Warfarin\'s anticoagulant effect, raising bleeding risk.',
        amoxicillin: 'Antibiotics can alter gut flora and potentiate Warfarin.'
    },
    amoxicillin: {
        warfarin: 'Can potentiate Warfarin\'s effect by reducing Vitamin K-producing gut bacteria.',
        methotrexate: 'Amoxicillin can reduce Methotrexate excretion, leading to toxicity.'
    },
    atorvastatin: {
        clarithromycin: 'Clarithromycin inhibits Atorvastatin metabolism, increasing myopathy/rhabdomyolysis risk.',
        erythromycin: 'Increases risk of statin-induced myopathy.'
    }
};

const PENICILLIN_CLASS = ['amoxicillin', 'ampicillin', 'penicillin', 'augmentin', 'piperacillin'];
const clashCache = new Map();

function checkLocalClash(currentMedicines, newMedicine) {
    const newLower = (newMedicine || '').toLowerCase();
    for (const existing of currentMedicines || []) {
        const existingLower = String(existing || '').toLowerCase();
        for (const [drug, pairs] of Object.entries(KNOWN_INTERACTIONS)) {
            if (newLower.includes(drug)) {
                for (const [other, reason] of Object.entries(pairs)) {
                    if (existingLower.includes(other)) return `CLASH: ${reason}`;
                }
            }
            if (existingLower.includes(drug)) {
                for (const [other, reason] of Object.entries(pairs)) {
                    if (newLower.includes(other)) return `CLASH: ${reason}`;
                }
            }
        }
    }
    return null;
}

function checkAllergyClash(allergies, newMedicine) {
    if (!Array.isArray(allergies) || allergies.length === 0 || !newMedicine) return null;
    const medLower = newMedicine.toLowerCase();
    for (const rawAllergy of allergies) {
        const allergy = String(rawAllergy || '').trim().toLowerCase();
        if (!allergy) continue;
        if (medLower.includes(allergy)) {
            return `CLASH: ALLERGY ALERT — Patient has a documented allergy to "${rawAllergy}".`;
        }
        if (allergy.includes('penicillin') && PENICILLIN_CLASS.some(p => medLower.includes(p))) {
            return `CLASH: ALLERGY ALERT — "${newMedicine}" belongs to the Penicillin class and patient has a documented "${rawAllergy}" allergy.`;
        }
    }
    return null;
}

// POST /api/v1/ai/check-clashes
router.post('/check-clashes', protect, async (req, res) => {
    try {
        const { currentMedicines = [], newMedicine, patientIdentifier } = req.body;
        if (!newMedicine || !String(newMedicine).trim()) {
            return res.status(400).json({ message: 'newMedicine is required' });
        }

        // 1. Check patient documented allergies if available
        let allergies = req.user.role === 'Patient' ? (req.user.allergies || []) : [];
        if (patientIdentifier) {
            const patient = await resolvePatient(String(patientIdentifier));
            if (patient && Array.isArray(patient.allergies)) {
                allergies = patient.allergies;
            }
        }
        const allergyWarning = checkAllergyClash(allergies, newMedicine);
        if (allergyWarning) {
            return res.json({ result: allergyWarning, clash: true, source: 'allergy' });
        }

        // 2. Deterministic drug-drug matrix
        const localWarning = checkLocalClash(currentMedicines, newMedicine);
        if (localWarning) {
            return res.json({ result: localWarning, clash: true, source: 'local_matrix' });
        }

        // 3. Cache check
        const cacheKey = `${[...currentMedicines].map(m => String(m).toLowerCase().trim()).sort().join('|')}::${String(newMedicine).toLowerCase().trim()}`;
        if (clashCache.has(cacheKey)) {
            const cached = clashCache.get(cacheKey);
            return res.json({ result: cached, clash: cached.startsWith('CLASH:'), source: 'cache' });
        }

        // 4. Server-side Gemini fallback
        const apiKey = process.env.GEMINI_API_KEY;
        if (!apiKey) {
            return res.json({ result: 'NO_CLASH', clash: false, source: 'local_only' });
        }

        const genAI = new GoogleGenerativeAI(apiKey);
        const model = genAI.getGenerativeModel({ model: 'gemini-2.5-flash' }, { apiVersion: 'v1beta' });
        const prompt = `I am a medical professional. Check for severe drug interactions.
Existing patient medicines: ${currentMedicines.length === 0 ? 'None' : currentMedicines.join(', ')}.
New medicine to add: ${newMedicine}.
Respond STRICTLY with "CLASH: <reason>" if there is a severe or notable interaction.
Respond STRICTLY with "NO_CLASH" if there are no interactions. Nothing else.`;

        const aiResult = await model.generateContent(prompt);
        const text = aiResult.response.text().trim();
        clashCache.set(cacheKey, text);

        return res.json({
            result: text,
            clash: text.startsWith('CLASH:'),
            source: 'gemini'
        });
    } catch (error) {
        console.error('AI clash check error:', error.message);
        return res.json({ result: 'NO_CLASH', clash: false, source: 'fallback' });
    }
});

// POST /api/v1/ai/chat (Vaidya AI proxy)
router.post('/chat', protect, async (req, res) => {
    try {
        const { history = [], systemInstruction = '' } = req.body;
        if (!Array.isArray(history) || history.length === 0) {
            return res.status(400).json({ message: 'Chat history is required' });
        }

        const apiKey = process.env.GEMINI_API_KEY;
        if (!apiKey) {
            return res.json({
                reply: 'Namaste! Vaidya AI cloud reasoning is currently in offline mode. For urgent symptoms please visit a nearby verified doctor on the Doctors Map, or check your medicines under Today\'s Reminders.',
                source: 'offline_fallback'
            });
        }

        const genAI = new GoogleGenerativeAI(apiKey);
        const model = genAI.getGenerativeModel(
            {
                model: 'gemini-2.5-flash',
                ...(systemInstruction ? { systemInstruction } : {})
            },
            { apiVersion: 'v1beta' }
        );

        const contents = history.map(msg => ({
            role: msg.role === 'user' ? 'user' : 'model',
            parts: [{ text: String(msg.text || '') }]
        }));

        const response = await model.generateContent({
            contents,
            generationConfig: { temperature: 0.5, maxOutputTokens: 800 }
        });

        return res.json({
            reply: response.response.text().trim(),
            source: 'gemini'
        });
    } catch (error) {
        console.error('AI chat error:', error.message);
        return res.status(502).json({
            message: 'Unable to reach Vaidya AI service right now. Please try again shortly.'
        });
    }
});

// POST /api/v1/ai/explain-report (Opt-in patient-friendly lab report helper)
router.post('/explain-report', protect, async (req, res) => {
    try {
        const { testName, resultSummary, notes } = req.body;
        if (!testName) {
            return res.status(400).json({ message: 'testName is required' });
        }

        const apiKey = process.env.GEMINI_API_KEY;
        if (!apiKey) {
            return res.json({
                explanation: `Summary for ${testName}: ${resultSummary || notes || 'Please review the attached lab PDF with your doctor.'}\n\nNote: This is informational assistance only and not a clinical diagnosis.`,
                disclaimer: 'AI assistance only — consult your doctor for clinical decisions.'
            });
        }

        const genAI = new GoogleGenerativeAI(apiKey);
        const model = genAI.getGenerativeModel({ model: 'gemini-2.5-flash' }, { apiVersion: 'v1beta' });
        const prompt = `Explain the medical lab test "${testName}" in clear, calm, simple language for a patient.
Observed result summary: "${resultSummary || 'Not provided'}".
Notes: "${notes || 'None'}".
Include:
1) What this test measures in 2 sentences.
2) Plain-language interpretation of the provided summary (or what to look for in the PDF).
3) 2 helpful questions the patient can ask their doctor.
Keep it concise (under 180 words) and end with: "Note: Informational assistance only — always consult your doctor."`;

        const result = await model.generateContent(prompt);
        return res.json({
            explanation: result.response.text().trim(),
            disclaimer: 'AI assistance only — consult your doctor for clinical decisions.'
        });
    } catch (error) {
        console.error('AI report explain error:', error.message);
        return res.status(502).json({ message: 'Unable to generate report explanation right now.' });
    }
});

module.exports = router;
