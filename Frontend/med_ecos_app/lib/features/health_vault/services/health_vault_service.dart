import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';
import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;
import 'package:http_parser/http_parser.dart';
import 'package:shared_preferences/shared_preferences.dart';
import '../../../core/utils/constants.dart';
import '../models/folder_model.dart';
import '../models/document_model.dart';

class HealthVaultService {
  static final List<FolderModel> _defaultFolders = [
    FolderModel(
      id: 'f_prescriptions',
      slug: 'prescriptions',
      name: 'Prescriptions & Doses',
      iconCodePoint: Icons.description.codePoint,
      colorHex: '#2A75D3',
      isDefault: true,
      createdAt: DateTime(2026, 1, 1),
    ),
    FolderModel(
      id: 'f_labs',
      slug: 'lab_reports',
      name: 'Lab Reports & Blood Tests',
      iconCodePoint: Icons.biotech.codePoint,
      colorHex: '#10B981',
      isDefault: true,
      createdAt: DateTime(2026, 1, 1),
    ),
    FolderModel(
      id: 'f_bills',
      slug: 'bills',
      name: 'Discharge Summaries & Bills',
      iconCodePoint: Icons.local_hospital.codePoint,
      colorHex: '#F59E0B',
      isDefault: true,
      createdAt: DateTime(2026, 1, 1),
    ),
    FolderModel(
      id: 'f_insurance',
      slug: 'insurance',
      name: 'Insurance & ID Cards',
      iconCodePoint: Icons.security.codePoint,
      colorHex: '#8B5CF6',
      isDefault: true,
      createdAt: DateTime(2026, 1, 1),
    ),
    FolderModel(
      id: 'f_personal',
      slug: 'personal',
      name: 'Personal & Miscellaneous',
      iconCodePoint: Icons.folder_special.codePoint,
      colorHex: '#64748B',
      isDefault: true,
      createdAt: DateTime(2026, 1, 1),
    ),
  ];

  Future<Map<String, String>> _authHeaders() async {
    final prefs = await SharedPreferences.getInstance();
    final token = prefs.getString('jwt_token') ?? '';
    return {
      'Content-Type': 'application/json',
      if (token.isNotEmpty) 'Authorization': 'Bearer $token',
    };
  }

  Future<String> _userScopeSuffix() async {
    final prefs = await SharedPreferences.getInstance();
    final userId = prefs.getString('user_id') ?? 'anon';
    return userId;
  }

  Future<List<FolderModel>> getFolders() async {
    final prefs = await SharedPreferences.getInstance();
    final role = prefs.getString('user_role') ?? 'Patient';
    final suffix = await _userScopeSuffix();
    final foldersKey = 'health_vault_folders_$suffix';

    if (role == 'Patient') {
      try {
        final headers = await _authHeaders();
        final res = await http
            .get(Uri.parse('${AppConstants.apiBaseUrl}/api/v1/vault/folders'), headers: headers)
            .timeout(const Duration(seconds: 10));
        if (res.statusCode == 200) {
          final List<dynamic> list = jsonDecode(res.body);
          final folders = list.map((m) => FolderModel.fromMap(m as Map<String, dynamic>)).toList();
          await _saveFolders(folders);
          return folders;
        }
      } catch (_) {}
    }

    final String? rawFolders = prefs.getString(foldersKey);
    if (rawFolders == null || rawFolders.isEmpty) {
      await _saveFolders(_defaultFolders);
      return _defaultFolders;
    }

    try {
      final List<dynamic> list = jsonDecode(rawFolders);
      final folders = list.map((m) => FolderModel.fromMap(m as Map<String, dynamic>)).toList();
      return folders.isEmpty ? _defaultFolders : folders;
    } catch (_) {
      return _defaultFolders;
    }
  }

  Future<void> _saveFolders(List<FolderModel> folders) async {
    final prefs = await SharedPreferences.getInstance();
    final suffix = await _userScopeSuffix();
    final String raw = jsonEncode(folders.map((f) => f.toMap()).toList());
    await prefs.setString('health_vault_folders_$suffix', raw);
  }

  Future<FolderModel> createFolder({
    required String name,
    required int iconCodePoint,
    required String colorHex,
  }) async {
    try {
      final headers = await _authHeaders();
      final res = await http
          .post(
            Uri.parse('${AppConstants.apiBaseUrl}/api/v1/vault/folders'),
            headers: headers,
            body: jsonEncode({
              'name': name.trim().isEmpty ? 'Custom Folder' : name.trim(),
              'iconCodePoint': iconCodePoint,
              'colorHex': colorHex,
            }),
          )
          .timeout(const Duration(seconds: 10));
      if (res.statusCode == 201) {
        final created = FolderModel.fromMap(jsonDecode(res.body) as Map<String, dynamic>);
        final folders = await getFolders();
        await _saveFolders(folders);
        return created;
      }
    } catch (_) {}

    final folders = await getFolders();
    final newFolder = FolderModel(
      id: 'folder_${DateTime.now().millisecondsSinceEpoch}',
      name: name.trim().isEmpty ? 'Custom Folder' : name.trim(),
      iconCodePoint: iconCodePoint,
      colorHex: colorHex,
      isDefault: false,
      createdAt: DateTime.now(),
    );
    folders.add(newFolder);
    await _saveFolders(folders);
    return newFolder;
  }

  Future<FolderModel?> updateFolder(FolderModel updated) async {
    try {
      final headers = await _authHeaders();
      final res = await http
          .patch(
            Uri.parse('${AppConstants.apiBaseUrl}/api/v1/vault/folders/${updated.id}'),
            headers: headers,
            body: jsonEncode({
              'name': updated.name,
              'iconCodePoint': updated.iconCodePoint,
              'colorHex': updated.colorHex,
            }),
          )
          .timeout(const Duration(seconds: 10));
      if (res.statusCode == 200) {
        return FolderModel.fromMap(jsonDecode(res.body) as Map<String, dynamic>);
      }
    } catch (_) {}

    final folders = await getFolders();
    final index = folders.indexWhere((f) => f.id == updated.id);
    if (index != -1) {
      folders[index] = updated;
      await _saveFolders(folders);
      return updated;
    }
    return null;
  }

  Future<bool> deleteFolder(String folderId) async {
    try {
      final headers = await _authHeaders();
      final res = await http
          .delete(Uri.parse('${AppConstants.apiBaseUrl}/api/v1/vault/folders/$folderId'), headers: headers)
          .timeout(const Duration(seconds: 10));
      if (res.statusCode == 200) {
        return true;
      }
      if (res.statusCode == 400) return false;
    } catch (_) {}

    final folders = await getFolders();
    final target = folders.firstWhere((f) => f.id == folderId, orElse: () => _defaultFolders[0]);
    if (target.isDefault) return false;
    folders.removeWhere((f) => f.id == folderId);
    await _saveFolders(folders);

    final docs = await getDocuments();
    await _saveDocuments(docs.where((d) => d.folderId != folderId).toList());
    return true;
  }

  Future<List<MedicalDocumentModel>> getDocuments({String? folderId}) async {
    final prefs = await SharedPreferences.getInstance();
    final role = prefs.getString('user_role') ?? 'Patient';
    final suffix = await _userScopeSuffix();
    final docsKey = 'health_vault_documents_$suffix';

    if (role == 'Patient') {
      try {
        final headers = await _authHeaders();
        final uri = folderId != null
            ? Uri.parse('${AppConstants.apiBaseUrl}/api/v1/vault/documents?folderId=$folderId')
            : Uri.parse('${AppConstants.apiBaseUrl}/api/v1/vault/documents');
        final res = await http.get(uri, headers: headers).timeout(const Duration(seconds: 10));
        if (res.statusCode == 200) {
          final List<dynamic> list = jsonDecode(res.body);
          final remoteDocs = list.map((m) => MedicalDocumentModel.fromMap(m as Map<String, dynamic>)).toList();
          if (folderId == null) {
            await _saveDocuments(remoteDocs);
          }
          return remoteDocs;
        }
      } catch (_) {}
    }

    final String? rawDocs = prefs.getString(docsKey);
    if (rawDocs == null || rawDocs.isEmpty) return [];

    try {
      final List<dynamic> list = jsonDecode(rawDocs);
      final all = list.map((m) => MedicalDocumentModel.fromMap(m as Map<String, dynamic>)).toList();
      return folderId == null ? all : all.where((d) => d.folderId == folderId).toList();
    } catch (_) {
      return [];
    }
  }

  Future<List<MedicalDocumentModel>> getDocumentsByFolder(String folderId) async {
    return getDocuments(folderId: folderId);
  }

  Future<void> _saveDocuments(List<MedicalDocumentModel> docs) async {
    final prefs = await SharedPreferences.getInstance();
    final suffix = await _userScopeSuffix();
    final String raw = jsonEncode(docs.map((d) => d.toMap()).toList());
    await prefs.setString('health_vault_documents_$suffix', raw);
  }

  /// Uploads a document directly to the backend Health Vault (/api/v1/vault/documents)
  /// with authenticated Cloudinary storage and falls back to local cache if offline.
  Future<MedicalDocumentModel> uploadDocument({
    required String folderId,
    required String title,
    required String fileType,
    required String originalName,
    required Uint8List bytes,
    String localPath = '',
    String category = 'OTHER',
    String notes = '',
  }) async {
    try {
      final prefs = await SharedPreferences.getInstance();
      final token = prefs.getString('jwt_token') ?? '';
      if (token.isNotEmpty) {
        final req = http.MultipartRequest(
          'POST',
          Uri.parse('${AppConstants.apiBaseUrl}/api/v1/vault/documents'),
        );
        req.headers['Authorization'] = 'Bearer $token';
        req.fields['folderId'] = folderId;
        req.fields['title'] = title;
        req.fields['category'] = category;
        req.fields['notes'] = notes;

        final ext = originalName.split('.').last.toLowerCase();
        final safeFilename = originalName.contains('.')
            ? originalName
            : '$originalName.${fileType == 'pdf' ? 'pdf' : 'jpg'}';
        final contentType = fileType == 'pdf' || ext == 'pdf'
            ? MediaType('application', 'pdf')
            : MediaType('image', ext == 'png' ? 'png' : (ext == 'webp' ? 'webp' : 'jpeg'));

        req.files.add(http.MultipartFile.fromBytes(
          'file',
          bytes,
          filename: safeFilename,
          contentType: contentType,
        ));

        final stream = await req.send().timeout(const Duration(seconds: 20));
        final res = await http.Response.fromStream(stream);
        if (res.statusCode == 201) {
          final created = MedicalDocumentModel.fromMap(jsonDecode(res.body) as Map<String, dynamic>);
          final docs = await getDocuments();
          await _saveDocuments(docs);
          return created;
        }
      }
    } catch (_) {}

    return addDocument(
      folderId: folderId,
      title: title,
      fileType: fileType,
      filePath: localPath,
      fileSize: bytes.length,
      notes: notes,
    );
  }

  /// Fetches a short-lived signed access URL for a backend-stored Health Vault document.
  Future<String?> getAuthorizedAccessUrl(String docId, {bool download = false}) async {
    try {
      final headers = await _authHeaders();
      final res = await http
          .get(
            Uri.parse('${AppConstants.apiBaseUrl}/api/v1/vault/documents/$docId/access${download ? '?download=1' : ''}'),
            headers: headers,
          )
          .timeout(const Duration(seconds: 10));
      if (res.statusCode == 200) {
        final data = jsonDecode(res.body) as Map<String, dynamic>;
        return data['accessUrl'] as String?;
      }
    } catch (_) {}
    return null;
  }

  Future<MedicalDocumentModel> addDocument({
    required String folderId,
    required String title,
    required String fileType,
    required String filePath,
    String? cloudUrl,
    required int fileSize,
    String notes = '',
  }) async {
    final docs = await getDocuments();
    final newDoc = MedicalDocumentModel(
      id: 'doc_${DateTime.now().millisecondsSinceEpoch}',
      folderId: folderId,
      title: title.trim().isEmpty ? 'Medical Document' : title.trim(),
      fileType: fileType,
      filePath: filePath,
      cloudUrl: cloudUrl,
      fileSize: fileSize,
      uploadDate: DateTime.now(),
      notes: notes,
    );
    docs.insert(0, newDoc);
    await _saveDocuments(docs);
    return newDoc;
  }

  Future<bool> deleteDocument(String docId) async {
    try {
      final headers = await _authHeaders();
      final res = await http
          .delete(Uri.parse('${AppConstants.apiBaseUrl}/api/v1/vault/documents/$docId'), headers: headers)
          .timeout(const Duration(seconds: 10));
      if (res.statusCode == 200) {
        final docs = await getDocuments();
        docs.removeWhere((d) => d.id == docId);
        await _saveDocuments(docs);
        return true;
      }
    } catch (_) {}

    final docs = await getDocuments();
    final doc = docs.firstWhere(
      (d) => d.id == docId,
      orElse: () => MedicalDocumentModel(
        id: '',
        folderId: '',
        title: '',
        fileType: '',
        filePath: '',
        fileSize: 0,
        uploadDate: DateTime.now(),
      ),
    );
    if (doc.id.isEmpty) return false;

    if (!kIsWeb && !doc.isBase64 && doc.filePath.isNotEmpty) {
      try {
        final file = File(doc.filePath);
        if (await file.exists()) {
          await file.delete();
        }
      } catch (_) {}
    }

    docs.removeWhere((d) => d.id == docId);
    await _saveDocuments(docs);
    return true;
  }
}
