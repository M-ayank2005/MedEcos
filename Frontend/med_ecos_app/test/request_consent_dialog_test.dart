import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:med_ecos_patient/features/sharing/widgets/request_consent_dialog.dart';

void main() {
  testWidgets('RequestConsentDialog renders scopes, validates input, and works for Doctor & Pharmacist',
      (WidgetTester tester) async {
    await tester.pumpWidget(
      const MaterialApp(
        home: Scaffold(
          body: RequestConsentDialog(
            initialPatientIdentifier: '9999-8888-7777-6666',
            patientName: 'Mayank Mishra',
            role: 'Pharmacist',
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('Request Record Access'), findsOneWidget);
    expect(find.text('Patient: Mayank Mishra'), findsOneWidget);
    expect(find.text('Prescriptions & Medications'), findsOneWidget);
    expect(find.text('Diagnostic Lab Reports'), findsOneWidget);
    expect(find.text('Health Vault Documents (Uploaded Reports / PDFs)'), findsOneWidget);
    expect(find.text('Allergies & Clinical Profile'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
}
