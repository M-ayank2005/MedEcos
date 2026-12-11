import 'dart:convert';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';
import '../../../core/services/api_service.dart';
import '../../../core/utils/constants.dart';

class ConsentShareService {
  static final ConsentShareService _instance = ConsentShareService._internal();
  factory ConsentShareService() => _instance;
  ConsentShareService._internal();

  Future<Map<String, String>> _headers() async {
    final prefs = await SharedPreferences.getInstance();
    final token = prefs.getString('jwt_token') ?? '';
    return {
      'Content-Type': 'application/json',
      if (token.isNotEmpty) 'Authorization': 'Bearer $token',
    };
  }

  // ---------------- CONSENT GRANTS ----------------

  Future<List<dynamic>> getVerifiedProviders({String? role, String? query}) async {
    final headers = await _headers();
    final params = <String, String>{};
    if (role != null && role.isNotEmpty && role != 'All') params['role'] = role;
    if (query != null && query.trim().isNotEmpty) params['q'] = query.trim();

    final uri = Uri.parse('${AppConstants.apiBaseUrl}/api/v1/consents/providers')
        .replace(queryParameters: params.isEmpty ? null : params);
    final res = await http.get(uri, headers: headers);
    if (res.statusCode == 200) {
      return jsonDecode(res.body) as List<dynamic>;
    }
    throw Exception('Failed to load verified providers');
  }

  Future<Map<String, dynamic>> requestConsent({
    required String patientIdentifier,
    required String purpose,
    List<String>? scopes,
    int durationMinutes = 120,
    bool canDownload = false,
  }) async {
    final headers = await _headers();
    final res = await http.post(
      Uri.parse('${AppConstants.apiBaseUrl}/api/v1/consents/request'),
      headers: headers,
      body: jsonEncode({
        'patientIdentifier': patientIdentifier,
        'purpose': purpose,
        if (scopes != null) 'scopes': scopes,
        'durationMinutes': durationMinutes,
        'permissions': {
          'canView': true,
          'canDownload': canDownload,
        },
      }),
    );
    final data = jsonDecode(res.body) as Map<String, dynamic>;
    if (res.statusCode == 201) return data;
    throw Exception(data['message'] ?? 'Failed to request consent');
  }

  Future<List<dynamic>> getReceivedConsents() async {
    final headers = await _headers();
    final res = await http.get(
      Uri.parse('${AppConstants.apiBaseUrl}/api/v1/consents/received'),
      headers: headers,
    );
    if (res.statusCode == 200) {
      return jsonDecode(res.body) as List<dynamic>;
    }
    throw Exception('Failed to load received consents');
  }

  Future<List<dynamic>> getPatientVaultDocuments(String patientId) async {
    final headers = await _headers();
    final uri = Uri.parse('${AppConstants.apiBaseUrl}/api/v1/vault/documents')
        .replace(queryParameters: {'patientId': patientId});
    final res = await http.get(uri, headers: headers);
    if (res.statusCode == 200) {
      return jsonDecode(res.body) as List<dynamic>;
    }
    if (res.statusCode == 403) {
      final err = jsonDecode(res.body);
      if (err is Map && err['consentRequired'] == true) {
        throw ConsentRequiredException(
          err['message']?.toString() ?? 'Patient consent is required to view Health Vault documents.',
          err['patient'] as Map<String, dynamic>?,
        );
      }
    }
    throw Exception('Failed to load patient Health Vault documents');
  }

  Future<Map<String, dynamic>> grantConsent({
    required String granteeId,
    required String purpose,
    required List<String> scopes,
    List<String>? allowedDocumentIds,
    int durationMinutes = 120,
    bool canDownload = false,
    bool canFulfill = false,
  }) async {
    final headers = await _headers();
    final res = await http.post(
      Uri.parse('${AppConstants.apiBaseUrl}/api/v1/consents/grant'),
      headers: headers,
      body: jsonEncode({
        'granteeId': granteeId,
        'purpose': purpose,
        'scopes': scopes,
        if (allowedDocumentIds != null) 'allowedDocumentIds': allowedDocumentIds,
        'durationMinutes': durationMinutes,
        'permissions': {
          'canView': true,
          'canDownload': canDownload,
          'canFulfill': canFulfill,
        },
      }),
    );
    final data = jsonDecode(res.body) as Map<String, dynamic>;
    if (res.statusCode == 201) return data;
    throw Exception(data['message'] ?? 'Failed to grant consent');
  }

  Future<List<dynamic>> getMyConsents() async {
    final headers = await _headers();
    final res = await http.get(
      Uri.parse('${AppConstants.apiBaseUrl}/api/v1/consents/my'),
      headers: headers,
    );
    if (res.statusCode == 200) {
      return jsonDecode(res.body) as List<dynamic>;
    }
    throw Exception('Failed to load consent grants');
  }

  Future<void> respondToConsent({
    required String grantId,
    required String decision, // APPROVE | REJECT
    List<String>? scopes,
    int? durationMinutes,
    bool canDownload = false,
  }) async {
    final headers = await _headers();
    final res = await http.patch(
      Uri.parse('${AppConstants.apiBaseUrl}/api/v1/consents/$grantId/respond'),
      headers: headers,
      body: jsonEncode({
        'decision': decision,
        if (scopes != null) 'scopes': scopes,
        if (durationMinutes != null) 'durationMinutes': durationMinutes,
        'permissions': {
          'canView': true,
          'canDownload': canDownload,
        },
      }),
    );
    if (res.statusCode != 200) {
      final data = jsonDecode(res.body) as Map<String, dynamic>;
      throw Exception(data['message'] ?? 'Failed to respond to consent');
    }
  }

  Future<void> revokeConsent(String grantId, {String reason = 'Revoked by patient'}) async {
    final headers = await _headers();
    final res = await http.post(
      Uri.parse('${AppConstants.apiBaseUrl}/api/v1/consents/$grantId/revoke'),
      headers: headers,
      body: jsonEncode({'reason': reason}),
    );
    if (res.statusCode != 200) {
      throw Exception('Failed to revoke consent');
    }
  }

  // ---------------- PROTECTED SHARE LINKS (PIN + CODE) ----------------

  Future<Map<String, dynamic>> createShareLink({
    required String title,
    required String recipientLabel,
    required String pin,
    List<String> documentIds = const [],
    List<String> prescriptionIds = const [],
    List<String> labOrderIds = const [],
    int expiresInMinutes = 60,
    int maxViews = 5,
    bool allowDownload = false,
  }) async {
    final headers = await _headers();
    final res = await http.post(
      Uri.parse('${AppConstants.apiBaseUrl}/api/v1/shares'),
      headers: headers,
      body: jsonEncode({
        'title': title,
        'recipientLabel': recipientLabel,
        'pin': pin,
        'documentIds': documentIds,
        'prescriptionIds': prescriptionIds,
        'labOrderIds': labOrderIds,
        'expiresInMinutes': expiresInMinutes,
        'maxViews': maxViews,
        'allowDownload': allowDownload,
      }),
    );
    final data = jsonDecode(res.body) as Map<String, dynamic>;
    if (res.statusCode == 201) return data;
    throw Exception(data['message'] ?? 'Failed to create share link');
  }

  Future<List<dynamic>> getMyShareLinks() async {
    final headers = await _headers();
    final res = await http.get(
      Uri.parse('${AppConstants.apiBaseUrl}/api/v1/shares'),
      headers: headers,
    );
    if (res.statusCode == 200) {
      return jsonDecode(res.body) as List<dynamic>;
    }
    throw Exception('Failed to load share links');
  }

  Future<void> revokeShareLink(String shareId) async {
    final headers = await _headers();
    final res = await http.post(
      Uri.parse('${AppConstants.apiBaseUrl}/api/v1/shares/$shareId/revoke'),
      headers: headers,
    );
    if (res.statusCode != 200) {
      throw Exception('Failed to revoke share link');
    }
  }

  Future<Map<String, dynamic>> getShareMeta(String codeOrToken) async {
    final res = await http.get(
      Uri.parse('${AppConstants.apiBaseUrl}/api/share/${codeOrToken.trim()}/meta'),
    );
    final data = jsonDecode(res.body) as Map<String, dynamic>;
    if (res.statusCode == 200) return data;
    throw Exception(data['message'] ?? 'Share link not found');
  }

  Future<Map<String, dynamic>> unlockShareLink({
    required String codeOrToken,
    required String pin,
    String viewerName = 'External Viewer',
  }) async {
    final res = await http.post(
      Uri.parse('${AppConstants.apiBaseUrl}/api/share/${codeOrToken.trim()}/unlock'),
      headers: {'Content-Type': 'application/json'},
      body: jsonEncode({'pin': pin.trim(), 'viewerName': viewerName}),
    );
    final data = jsonDecode(res.body) as Map<String, dynamic>;
    if (res.statusCode == 200) return data;
    throw Exception(data['message'] ?? 'Failed to unlock share link');
  }

  Future<Map<String, dynamic>> getSharedItemAccess({
    required String codeOrToken,
    required String itemType,
    required String itemId,
    required String viewToken,
  }) async {
    final res = await http.get(
      Uri.parse('${AppConstants.apiBaseUrl}/api/share/${codeOrToken.trim()}/items/$itemType/$itemId'),
      headers: {'Authorization': 'Bearer $viewToken'},
    );
    final data = jsonDecode(res.body) as Map<String, dynamic>;
    if (res.statusCode == 200) return data;
    throw Exception(data['message'] ?? 'Failed to load shared item');
  }

  // ---------------- IMMUTABLE AUDIT LOG ----------------

  Future<List<dynamic>> getMyAuditLogs({int page = 1, int limit = 50}) async {
    final headers = await _headers();
    final res = await http.get(
      Uri.parse('${AppConstants.apiBaseUrl}/api/v1/audit/my?page=$page&limit=$limit'),
      headers: headers,
    );
    if (res.statusCode == 200) {
      final data = jsonDecode(res.body) as Map<String, dynamic>;
      return (data['logs'] as List<dynamic>?) ?? [];
    }
    throw Exception('Failed to load audit logs');
  }
}
