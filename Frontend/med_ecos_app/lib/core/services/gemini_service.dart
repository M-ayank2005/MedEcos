import 'dart:convert';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';
import '../utils/constants.dart';

class GeminiService {
  // Local cache of known drug interactions for zero-latency offline safety checks.
  static const Map<String, Map<String, String>> _knownInteractions = {
    'aspirin': {
      'ibuprofen': 'Both Aspirin and Ibuprofen are NSAIDs. Taking them together significantly increases the risk of gastrointestinal bleeding and reduces the cardioprotective effect of Aspirin.',
      'warfarin': 'Aspirin potentiates the anticoagulant effect of Warfarin, greatly increasing bleeding risk.',
      'naproxen': 'Both are NSAIDs. Concurrent use increases GI bleeding risk and reduces Aspirin\'s platelet effect.',
      'clopidogrel': 'Dual antiplatelet therapy increases bleeding risk significantly.',
    },
    'ibuprofen': {
      'aspirin': 'Both are NSAIDs. Concurrent use significantly increases GI bleeding risk.',
      'warfarin': 'Ibuprofen can increase Warfarin\'s blood-thinning effect, increasing bleeding risk.',
      'lithium': 'NSAIDs like Ibuprofen can raise Lithium levels to toxic ranges.',
      'methotrexate': 'Ibuprofen can reduce Methotrexate excretion, leading to toxicity.',
    },
    'metformin': {
      'alcohol': 'Alcohol combined with Metformin increases risk of lactic acidosis.',
      'contrast': 'Iodinated contrast media with Metformin can cause lactic acidosis.',
    },
    'warfarin': {
      'aspirin': 'Increases anticoagulation and bleeding risk significantly.',
      'ibuprofen': 'NSAIDs increase Warfarin\'s anticoagulant effect, raising bleeding risk.',
      'amoxicillin': 'Antibiotics can alter gut flora and affect Vitamin K absorption, potentiating Warfarin.',
    },
    'amoxicillin': {
      'warfarin': 'Can potentiate Warfarin\'s effect by reducing Vitamin K-producing gut bacteria.',
      'methotrexate': 'Amoxicillin can reduce Methotrexate excretion, leading to toxicity.',
    },
    'atorvastatin': {
      'clarithromycin': 'Clarithromycin inhibits Atorvastatin metabolism, increasing risk of myopathy and rhabdomyolysis.',
      'erythromycin': 'Increases risk of statin-induced myopathy.',
    },
  };

  static Future<Map<String, String>> _authHeaders() async {
    final prefs = await SharedPreferences.getInstance();
    final token = prefs.getString('jwt_token') ?? '';
    return {
      'Content-Type': 'application/json',
      if (token.isNotEmpty) 'Authorization': 'Bearer $token',
    };
  }

  /// Checks for drug-drug and patient-allergy interactions via Backend AI Proxy,
  /// with instant local fallback if offline.
  static Future<String?> checkMedicineClashes(
    List<String> currentMedicines,
    String newMedicine, {
    String? patientIdentifier,
  }) async {
    try {
      final headers = await _authHeaders();
      final res = await http
          .post(
            Uri.parse('${AppConstants.apiBaseUrl}/api/v1/ai/check-clashes'),
            headers: headers,
            body: jsonEncode({
              'currentMedicines': currentMedicines,
              'newMedicine': newMedicine,
              if (patientIdentifier != null && patientIdentifier.isNotEmpty) 'patientIdentifier': patientIdentifier,
            }),
          )
          .timeout(const Duration(seconds: 12));

      if (res.statusCode == 200) {
        final data = jsonDecode(res.body) as Map<String, dynamic>;
        return data['result'] as String?;
      }
    } catch (_) {}

    return _checkLocalInteractions(currentMedicines, newMedicine);
  }

  static String? _checkLocalInteractions(List<String> currentMedicines, String newMedicine) {
    final newLower = newMedicine.toLowerCase();
    for (final existing in currentMedicines) {
      final existingLower = existing.toLowerCase();
      for (final entry in _knownInteractions.entries) {
        if (newLower.contains(entry.key)) {
          for (final subEntry in entry.value.entries) {
            if (existingLower.contains(subEntry.key)) {
              return "CLASH: ${subEntry.value}";
            }
          }
        }
        if (existingLower.contains(entry.key)) {
          for (final subEntry in entry.value.entries) {
            if (newLower.contains(subEntry.key)) {
              return "CLASH: ${subEntry.value}";
            }
          }
        }
      }
    }
    return null;
  }

  /// Conversational Vaidya AI Chatbot proxied securely through the backend.
  static Future<String?> chatWithGemini({
    required List<Map<String, String>> history,
    required String systemInstruction,
  }) async {
    try {
      final headers = await _authHeaders();
      final response = await http
          .post(
            Uri.parse('${AppConstants.apiBaseUrl}/api/v1/ai/chat'),
            headers: headers,
            body: jsonEncode({
              'history': history,
              'systemInstruction': systemInstruction,
            }),
          )
          .timeout(const Duration(seconds: 30));

      if (response.statusCode == 200) {
        final decoded = jsonDecode(response.body) as Map<String, dynamic>;
        return decoded['reply']?.toString().trim() ?? "I didn't understand that.";
      }
      return "Vaidya AI is temporarily unavailable (${response.statusCode}). Please try again shortly.";
    } catch (e) {
      return "Unable to connect to Vaidya AI right now. Please check your internet connection.";
    }
  }

  /// Opt-in plain-language explanation of a lab report via backend AI proxy.
  static Future<String> explainLabReport({
    required String testName,
    String? resultSummary,
    String? notes,
  }) async {
    try {
      final headers = await _authHeaders();
      final res = await http
          .post(
            Uri.parse('${AppConstants.apiBaseUrl}/api/v1/ai/explain-report'),
            headers: headers,
            body: jsonEncode({
              'testName': testName,
              if (resultSummary != null) 'resultSummary': resultSummary,
              if (notes != null) 'notes': notes,
            }),
          )
          .timeout(const Duration(seconds: 20));
      if (res.statusCode == 200) {
        final data = jsonDecode(res.body) as Map<String, dynamic>;
        return data['explanation']?.toString() ?? 'No explanation available.';
      }
    } catch (_) {}
    return 'Unable to generate an AI summary right now. Please consult your doctor for report interpretation.';
  }
}
