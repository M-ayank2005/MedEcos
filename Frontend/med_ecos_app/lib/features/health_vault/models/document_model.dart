import 'dart:convert';
import 'dart:typed_data';

class MedicalDocumentModel {
  final String id;
  final String folderId;
  final String title;
  final String category;
  final String fileType; // 'pdf' or 'image'
  final String filePath; // Local path or base64
  final String? cloudUrl; // Cloudinary CDN URL (or legacy fallback)
  final String storageType;
  final String? sha256Checksum;
  final int fileSize;
  final DateTime uploadDate;
  final String notes;

  const MedicalDocumentModel({
    required this.id,
    required this.folderId,
    required this.title,
    this.category = 'OTHER',
    required this.fileType,
    required this.filePath,
    this.cloudUrl,
    this.storageType = 'authenticated',
    this.sha256Checksum,
    required this.fileSize,
    required this.uploadDate,
    this.notes = '',
  });

  Map<String, dynamic> toMap() {
    return {
      'id': id,
      'folderId': folderId,
      'title': title,
      'category': category,
      'fileType': fileType,
      'filePath': filePath,
      'cloudUrl': cloudUrl,
      'storageType': storageType,
      if (sha256Checksum != null) 'sha256Checksum': sha256Checksum,
      'fileSize': fileSize,
      'uploadDate': uploadDate.toIso8601String(),
      'notes': notes,
    };
  }

  factory MedicalDocumentModel.fromMap(Map<String, dynamic> map) {
    return MedicalDocumentModel(
      id: (map['_id'] ?? map['id'])?.toString() ?? '',
      folderId: (map['folderId'] ?? '').toString(),
      title: map['title'] as String? ?? 'Untitled Document',
      category: map['category'] as String? ?? 'OTHER',
      fileType: map['fileType'] as String? ?? 'pdf',
      filePath: map['filePath'] as String? ?? '',
      cloudUrl: (map['cloudUrl'] ?? map['secureUrl']) as String?,
      storageType: map['storageType'] as String? ?? 'authenticated',
      sha256Checksum: map['sha256Checksum'] as String?,
      fileSize: (map['fileSize'] as num?)?.toInt() ?? 0,
      uploadDate: (map['documentDate'] ?? map['uploadDate'] ?? map['createdAt']) != null
          ? DateTime.tryParse((map['documentDate'] ?? map['uploadDate'] ?? map['createdAt']).toString()) ?? DateTime.now()
          : DateTime.now(),
      notes: map['notes'] as String? ?? '',
    );
  }

  bool get isPdf => fileType.toLowerCase() == 'pdf';
  bool get isImage => fileType.toLowerCase() == 'image' || fileType.toLowerCase() == 'photo';
  bool get isCloudBacked => id.isNotEmpty && !id.startsWith('doc_');

  String get formattedSize {
    if (fileSize <= 0) return 'Synced';
    if (fileSize < 1024) return '$fileSize B';
    if (fileSize < 1024 * 1024) {
      return '${(fileSize / 1024).toStringAsFixed(1)} KB';
    }
    return '${(fileSize / (1024 * 1024)).toStringAsFixed(1)} MB';
  }

  /// Returns true if filePath is a base64 string rather than a regular file path
  bool get isBase64 {
    return filePath.startsWith('data:') || (filePath.length > 500 && !filePath.contains('/') && !filePath.contains('\\'));
  }

  Uint8List? get base64Bytes {
    if (!isBase64) return null;
    try {
      String clean = filePath;
      if (clean.contains(',')) {
        clean = clean.split(',')[1];
      }
      return base64Decode(clean);
    } catch (_) {
      return null;
    }
  }
}
