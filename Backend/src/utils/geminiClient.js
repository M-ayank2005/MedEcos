const { GoogleGenerativeAI, SchemaType } = require('@google/generative-ai');

const DEFAULT_PRIMARY_MODEL = 'gemini-2.5-flash';
const DEFAULT_FALLBACK_MODEL = 'gemini-3.5-flash-lite';
const RETRYABLE_STATUS_CODES = new Set([429, 500, 502, 503, 504]);

function getGeminiApiKey() {
    const key = process.env.GEMINI_API_KEY;
    return key && String(key).trim() ? String(key).trim() : null;
}

function getModelChain() {
    const primary = (process.env.GEMINI_MODEL || DEFAULT_PRIMARY_MODEL).trim();
    const fallback = (process.env.GEMINI_FALLBACK_MODEL || DEFAULT_FALLBACK_MODEL).trim();
    return [...new Set([primary, fallback].filter(Boolean))];
}

function isRetryableError(error) {
    if (!error) return false;
    if (RETRYABLE_STATUS_CODES.has(error.status)) return true;
    const msg = String(error.message || '').toLowerCase();
    return msg.includes('503') || msg.includes('429') || msg.includes('unavailable') || msg.includes('high demand') || msg.includes('timeout');
}

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

function stripJsonFences(text) {
    return String(text || '')
        .trim()
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/```\s*$/i, '')
        .trim();
}

/**
 * Calls Gemini generateContent with automatic transient retry and model fallback.
 * @param {Object} options
 * @param {string|Array} options.contents - Prompt string, parts array, or Content[]
 * @param {string} [options.systemInstruction] - Optional system instruction
 * @param {Object} [options.generationConfig] - Optional generationConfig overrides
 * @returns {Promise<string>} Trimmed response text
 */
async function generateWithFallback({ contents, systemInstruction, generationConfig } = {}) {
    const apiKey = getGeminiApiKey();
    if (!apiKey) {
        throw new Error('GEMINI_API_KEY is not configured');
    }

    const genAI = new GoogleGenerativeAI(apiKey);
    const models = getModelChain();
    let lastError;

    for (let i = 0; i < models.length; i++) {
        const modelName = models[i];
        const modelParams = {
            model: modelName,
            ...(systemInstruction ? { systemInstruction } : {}),
            ...(generationConfig ? { generationConfig } : {})
        };
        const model = genAI.getGenerativeModel(modelParams, { apiVersion: 'v1beta' });

        // Up to 2 attempts per model on transient 429/503 errors
        for (let attempt = 0; attempt < 2; attempt++) {
            try {
                const requestPayload = Array.isArray(contents) && contents.length > 0 && contents[0]?.role
                    ? { contents, ...(generationConfig ? { generationConfig } : {}) }
                    : contents;
                const result = await model.generateContent(requestPayload);
                return result.response.text().trim();
            } catch (error) {
                lastError = error;
                if (!isRetryableError(error)) {
                    throw error;
                }
                if (attempt === 0) {
                    await sleep(600);
                }
            }
        }
    }

    throw lastError || new Error('Gemini generation failed');
}

/**
 * Calls Gemini with JSON output enforcement and parses the returned JSON object.
 */
async function generateJsonWithFallback({ contents, systemInstruction, responseSchema, generationConfig } = {}) {
    const mergedConfig = {
        ...(generationConfig || {}),
        responseMimeType: 'application/json',
        ...(responseSchema ? { responseSchema } : {})
    };
    const rawText = await generateWithFallback({
        contents,
        systemInstruction,
        generationConfig: mergedConfig
    });
    return JSON.parse(stripJsonFences(rawText));
}

module.exports = {
    SchemaType,
    getGeminiApiKey,
    getModelChain,
    generateWithFallback,
    generateJsonWithFallback
};
