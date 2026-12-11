const express = require('express');
const router = express.Router();
const { protect } = require('../middleware/authMiddleware');
const { resolvePatient } = require('../utils/patientResolver');
const {
    SchemaType,
    getGeminiApiKey,
    generateWithFallback,
    generateJsonWithFallback
} = require('../utils/geminiClient');

const CLASH_RESPONSE_SCHEMA = {
    type: SchemaType.OBJECT,
    properties: {
        clash: { type: SchemaType.BOOLEAN },
        reason: { type: SchemaType.STRING }
    },
    required: ['clash', 'reason']
};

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
        if (!getGeminiApiKey()) {
            return res.json({ result: 'NO_CLASH', clash: false, source: 'local_only' });
        }

        const prompt = `You are a clinical pharmacology assistant checking for severe or clinically notable drug-drug interactions.
Existing patient medicines: ${currentMedicines.length === 0 ? 'None' : currentMedicines.join(', ')}.
New medicine to add: ${newMedicine}.
Set "clash" to true ONLY if there is a severe or clinically notable interaction; otherwise false.
If "clash" is true, provide a concise 1-sentence clinical reason in "reason"; if "clash" is false, set "reason" to "".`;

        const parsed = await generateJsonWithFallback({
            contents: prompt,
            responseSchema: CLASH_RESPONSE_SCHEMA,
            generationConfig: { temperature: 0.1 }
        });

        const hasClash = Boolean(parsed && parsed.clash);
        const reason = String(parsed?.reason || '').trim();
        const normalizedResult = hasClash
            ? `CLASH: ${reason || 'Potential drug-drug interaction detected.'}`
            : 'NO_CLASH';
        clashCache.set(cacheKey, normalizedResult);

        return res.json({
            result: normalizedResult,
            clash: hasClash,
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

        const contents = history
            .map(msg => ({
                role: msg.role === 'user' ? 'user' : 'model',
                parts: [{ text: String(msg.text || '').trim() }]
            }))
            .filter(msg => msg.parts[0].text.length > 0);

        if (contents.length === 0) {
            return res.status(400).json({ message: 'Chat history must contain at least one non-empty message' });
        }

        if (!getGeminiApiKey()) {
            return res.json({
                reply: 'Namaste! Vaidya AI cloud reasoning is currently in offline mode. For urgent symptoms please visit a nearby verified doctor on the Doctors Map, or check your medicines under Today\'s Reminders.',
                source: 'offline_fallback'
            });
        }

        const reply = await generateWithFallback({
            contents,
            ...(systemInstruction ? { systemInstruction: String(systemInstruction) } : {}),
            generationConfig: { temperature: 0.5, maxOutputTokens: 1500 }
        });

        return res.json({
            reply,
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

        if (!getGeminiApiKey()) {
            return res.json({
                explanation: `Summary for ${testName}: ${resultSummary || notes || 'Please review the attached lab PDF with your doctor.'}\n\nNote: This is informational assistance only and not a clinical diagnosis.`,
                disclaimer: 'AI assistance only — consult your doctor for clinical decisions.'
            });
        }

        const prompt = `Explain the medical lab test "${testName}" in clear, calm, simple language for a patient.
Observed result summary: "${resultSummary || 'Not provided'}".
Notes: "${notes || 'None'}".
Include:
1) What this test measures in 2 sentences.
2) Plain-language interpretation of the provided summary (or what to look for in the PDF).
3) 2 helpful questions the patient can ask their doctor.
Keep it concise (under 180 words) and end with: "Note: Informational assistance only — always consult your doctor."`;

        const explanation = await generateWithFallback({ contents: prompt });
        return res.json({
            explanation,
            disclaimer: 'AI assistance only — consult your doctor for clinical decisions.'
        });
    } catch (error) {
        console.error('AI report explain error:', error.message);
        return res.status(502).json({ message: 'Unable to generate report explanation right now.' });
    }
});

module.exports = router;
