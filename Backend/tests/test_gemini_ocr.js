const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });
const fs = require('fs');
const { extractPrescriptionWithAI } = require('../src/utils/aiPrescriptionExtractor');
const { getModelChain } = require('../src/utils/geminiClient');

function buildSamplePrescriptionPdf() {
    const lines = [
        'MedEcos Clinic - Dr. Priya Sharma (MBBS, MD)',
        'Date: 2026-12-10',
        'Diagnosis: Acute Pharyngitis',
        'Rx:',
        '1. Tab Amoxicillin 500mg - 1 Tablet - Morning, Night - After Food - 5 days',
        '2. Tab Paracetamol 650mg - 1 Tablet - Morning, Afternoon, Night - After Food - 3 days'
    ];
    const escaped = lines.map(l => `(${l.replace(/[()\\]/g, '\\$&')}) Tj 0 -18 Td`).join('\n');
    const stream = `BT\n/F1 12 Tf\n50 750 Td\n${escaped}\nET\n`;
    const objs = [
        '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n',
        '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n',
        '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj\n',
        `4 0 obj << /Length ${Buffer.byteLength(stream)} >> stream\n${stream}endstream\nendobj\n`,
        '5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj\n'
    ];
    let pdf = '%PDF-1.4\n';
    const offsets = [0];
    for (const o of objs) {
        offsets.push(Buffer.byteLength(pdf));
        pdf += o;
    }
    const xrefOffset = Buffer.byteLength(pdf);
    pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
    for (let i = 1; i <= objs.length; i++) {
        pdf += String(offsets[i]).padStart(10, '0') + ' 00000 n \n';
    }
    pdf += `trailer << /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
    return Buffer.from(pdf);
}

async function runTest() {
    console.log('='.repeat(60));
    console.log('  MedEcos Gemini Vision AI Prescription Extractor - TEST');
    console.log('='.repeat(60));

    if (!process.env.GEMINI_API_KEY) {
        console.error('\n❌ GEMINI_API_KEY not found in .env!');
        process.exit(1);
    }
    console.log(`\n🔑 API Key: ${process.env.GEMINI_API_KEY.slice(0, 12)}...${process.env.GEMINI_API_KEY.slice(-4)} (loaded)`);

    const customPath = process.argv[2];
    let buffer;
    let mimeType;
    let sourceLabel;

    if (customPath) {
        if (!fs.existsSync(customPath)) {
            console.error(`\n❌ File not found: ${customPath}`);
            process.exit(1);
        }
        buffer = fs.readFileSync(customPath);
        const ext = path.extname(customPath).toLowerCase();
        mimeType = ext === '.png' ? 'image/png' : ext === '.pdf' ? 'application/pdf' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
        sourceLabel = path.basename(customPath);
    } else {
        buffer = buildSamplePrescriptionPdf();
        mimeType = 'application/pdf';
        sourceLabel = 'in-memory sample prescription PDF (pass a file path arg to test a local image)';
    }

    console.log(`\n📄 Loaded: ${sourceLabel}`);
    console.log(`   Size: ${buffer.length} bytes | Type: ${mimeType}`);

    console.log(`\n🤖 Sending to Gemini Vision AI (${getModelChain().join(' -> ')})...`);
    console.log('   Analyzing handwritten prescription...\n');

    const startTime = Date.now();
    const result = await extractPrescriptionWithAI(buffer, mimeType);
    const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);

    console.log('='.repeat(60));
    console.log(`${result.success ? '✅' : '⚠️ '} Extraction done in ${elapsed}s  [success=${result.success}]`);
    console.log('='.repeat(60));
    console.log('\n📋 RAW RESULT:');
    console.log(JSON.stringify(result, null, 2));
    console.log('\n' + '='.repeat(60));
    console.log('📊 Summary:');
    console.log(`   Doctor:   ${result.doctorName}`);
    console.log(`   Diagnosis: ${result.diagnosis}`);
    console.log(`   Medicines Found: ${result.medicines.length}`);
    result.medicines.forEach((med, i) => {
        console.log(`\n   Medicine #${i + 1}:`);
        console.log(`     Name:     ${med.name}`);
        console.log(`     Dosage:   ${med.dosage}`);
        console.log(`     Timing:   ${med.timing}`);
        console.log(`     Context:  ${med.context}`);
        console.log(`     Duration: ${med.durationDays} days`);
        if (med.instruction) console.log(`     Note:     ${med.instruction}`);
    });
    console.log('\n' + '='.repeat(60));
}

runTest().catch(err => {
    console.error('\n❌ Test failed:', err.message);
    process.exit(1);
});
