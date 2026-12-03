import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:med_ecos_patient/core/utils/constants.dart';
import 'package:med_ecos_patient/features/health_vault/models/document_model.dart';
import 'package:med_ecos_patient/features/health_vault/models/folder_model.dart';
import 'package:med_ecos_patient/features/sharing/screens/protected_share_viewer_screen.dart';
import 'package:med_ecos_patient/features/profile/widgets/patient_health_card_dialog.dart';

void main() {
  group('AppConstants.formatDoctorName', () {
    test('normalizes redundant Dr. / Doctor prefixes', () {
      expect(AppConstants.formatDoctorName('Dr. Dr. Rao'), 'Dr. Rao');
      expect(AppConstants.formatDoctorName('Doctor Ananya'), 'Dr. Ananya');
      expect(AppConstants.formatDoctorName('K. Sharma'), 'Dr. K. Sharma');
      expect(AppConstants.formatDoctorName(''), 'Dr. Unknown');
    });
  });

  group('Health Vault Models', () {
    test('FolderModel parses both Mongo _id and local id cleanly', () {
      final folder = FolderModel.fromMap({
        '_id': '65f1a2b3c4d5e6f7a8b9c0d1',
        'name': 'Lab Reports & Blood Tests',
        'slug': 'lab_reports',
        'iconCodePoint': Icons.biotech.codePoint,
        'colorHex': '#10B981',
        'isDefault': true,
      });

      expect(folder.id, '65f1a2b3c4d5e6f7a8b9c0d1');
      expect(folder.slug, 'lab_reports');
      expect(folder.isDefault, true);
      expect(folder.color, const Color(0xFF10B981));
    });

    test('MedicalDocumentModel parses cloud metadata and formats file sizes', () {
      final doc = MedicalDocumentModel.fromMap({
        '_id': '65f1a2b3c4d5e6f7a8b9c0d2',
        'folderId': '65f1a2b3c4d5e6f7a8b9c0d1',
        'title': 'CBC Blood Test',
        'category': 'LAB_REPORT',
        'fileType': 'pdf',
        'storageType': 'authenticated',
        'fileSize': 2048,
      });

      expect(doc.isPdf, true);
      expect(doc.isCloudBacked, true);
      expect(doc.formattedSize, '2.0 KB');
    });
  });

  testWidgets('ProtectedShareViewerScreen renders PIN unlock form', (WidgetTester tester) async {
    await tester.pumpWidget(
      const MaterialApp(
        home: ProtectedShareViewerScreen(initialCode: 'ABCD1234'),
      ),
    );

    expect(find.text('Protected Share Viewer'), findsOneWidget);
    expect(find.text('Unlock Shared Medical Records'), findsOneWidget);
    expect(find.text('ABCD1234'), findsOneWidget);
    expect(find.text('Verify PIN & View Records'), findsOneWidget);
  });

  testWidgets('PatientHealthCardDialog displays blood group, allergies and QR card', (WidgetTester tester) async {
    await tester.pumpWidget(
      const MaterialApp(
        home: Scaffold(
          body: PatientHealthCardDialog(
            username: 'Aarav',
            patientId: 'p123',
            abhaId: '1111-2222-3333-4444',
            bloodGroup: 'O+',
            allergies: ['Penicillin'],
          ),
        ),
      ),
    );

    expect(find.text('MedEcos Digital Health Card'), findsOneWidget);
    expect(find.text('Aarav'), findsOneWidget);
    expect(find.text('Blood: O+'), findsOneWidget);
    expect(find.text('Allergies: Penicillin'), findsOneWidget);
  });
}
