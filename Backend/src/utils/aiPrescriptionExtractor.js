const { SchemaType, getGeminiApiKey, generateJsonWithFallback } = require('./geminiClient');

const PRESCRIPTION_SCHEMA = {
    type: SchemaType.OBJECT,
    properties: {
        doctorName: { type: SchemaType.STRING },
        prescriptionDate: { type: SchemaType.STRING, nullable: true },
        diagnosis: { type: SchemaType.STRING },
        medicines: {
            type: SchemaType.ARRAY,
            items: {
                type: SchemaType.OBJECT,
                properties: {
                    name: { type: SchemaType.STRING },
                    dosage: { type: SchemaType.STRING },
                    timing: { type: SchemaType.STRING },
                    context: { type: SchemaType.STRING },
                    durationDays: { type: SchemaType.INTEGER },
                    instruction: { type: SchemaType.STRING }
                },
                required: ['name', 'dosage', 'timing', 'context', 'durationDays', 'instruction']
            }
        }
    },
    required: ['doctorName', 'diagnosis', 'medicines']
};

/**
 * Extracts structured medicine doses from a prescription image buffer or URL using Gemini Vision AI.
 * @param {Buffer} fileBuffer - The image or PDF buffer
 * @param {string} mimeType - e.g. 'image/jpeg', 'image/png', 'application/pdf'
 * @returns {Promise<Object>} Extracted prescription data
 */
async function extractPrescriptionWithAI(fileBuffer, mimeType = 'image/jpeg') {
    if (!getGeminiApiKey()) {
        console.warn('GEMINI_API_KEY not set. Returning template structure for verification.');
        return getFallbackExtraction();
    }

    try {
        const prompt = `You are an expert medical AI specializing in reading handwritten and printed medical prescriptions.
Analyze this prescription image/document and extract EVERY prescribed medicine listed into a structured JSON array.
Important: A prescription often contains multiple medicines. Carefully inspect every line and return all medicines found.
Return JSON matching this schema:
- doctorName: Doctor's name if visible, else "Scanned Doctor"
- prescriptionDate: Prescription date if visible formatted as YYYY-MM-DD, else null
- diagnosis: Diagnosis or complaint if visible, else "General Prescription"
- medicines: array of { name (with strength), dosage (e.g. "1 Tablet", "10 ml"), timing (combination of "Morning", "Afternoon", "Evening", "Night"), context ("After Food", "Before Food", or "With Food"), durationDays (integer, 0 if ongoing), instruction }`;

        const imagePart = {
            inlineData: {
                data: fileBuffer.toString('base64'),
                mimeType: mimeType
            }
        };

        const parsed = await generateJsonWithFallback({
            contents: [prompt, imagePart],
            responseSchema: PRESCRIPTION_SCHEMA
        });

        const todayStr = new Date().toISOString().split('T')[0];
        const validDate = typeof parsed.prescriptionDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(parsed.prescriptionDate)
            ? parsed.prescriptionDate
            : todayStr;

        return {
            success: true,
            doctorName: parsed.doctorName || 'Scanned Doctor',
            prescriptionDate: validDate,
            diagnosis: parsed.diagnosis || 'General Prescription',
            medicines: Array.isArray(parsed.medicines) ? parsed.medicines : []
        };
    } catch (error) {
        console.error('Gemini Vision OCR extraction failed:', error.message);
        // Instead of silent fallback, return the error so it shows up in the UI
        return {
            success: false,
            doctorName: 'Error Extracting',
            diagnosis: 'Error Extracting',
            medicines: [
                {
                    name: `AI ERROR: ${error.message}`,
                    dosage: 'N/A',
                    timing: 'N/A',
                    context: 'N/A',
                    durationDays: 0,
                    instruction: 'Please check backend logs or restart server.'
                }
            ]
        };
    }
}

function getFallbackExtraction() {
    return {
        success: false,
        doctorName: 'Scanned Prescription',
        prescriptionDate: new Date().toISOString().split('T')[0],
        diagnosis: 'Prescription Scan',
        medicines: [
            {
                name: 'Amoxicillin 500mg',
                dosage: '1 Tablet',
                timing: 'Morning, Night',
                context: 'After Food',
                durationDays: 5,
                instruction: 'Take after meals'
            },
            {
                name: 'Paracetamol 650mg',
                dosage: '1 Tablet',
                timing: 'Morning, Afternoon, Night',
                context: 'After Food',
                durationDays: 3,
                instruction: 'Take when having fever'
            }
        ]
    };
}

module.exports = {
    extractPrescriptionWithAI
};
