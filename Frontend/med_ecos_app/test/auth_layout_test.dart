import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:med_ecos_patient/features/auth/login_screen.dart';
import 'package:med_ecos_patient/features/auth/signup_screen.dart';

void main() {
  testWidgets('SignupScreen keeps SingleChildScrollView full-width on web/desktop and scrolls cleanly on mobile',
      (WidgetTester tester) async {
    // 1. Desktop / Web viewport (1280x720)
    tester.view.physicalSize = const Size(1280, 720);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    await tester.pumpWidget(const MaterialApp(home: SignupScreen()));
    await tester.pumpAndSettle();

    final scrollViewSize = tester.getSize(find.byType(SingleChildScrollView));
    expect(scrollViewSize.width, equals(1280.0));

    // Form column remains constrained to 400px inside the full-width scroll view
    final signUpButtonRect = tester.getRect(find.widgetWithText(ElevatedButton, 'Sign Up'));
    expect(signUpButtonRect.width, lessThanOrEqualTo(400.0));
    expect(signUpButtonRect.center.dx, closeTo(640.0, 2.0));

    // Switch role to Doctor (tallest form) and scroll to Sign Up button
    await tester.tap(find.byType(DropdownButtonFormField<String>).first);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Doctor').last);
    await tester.pumpAndSettle();

    await tester.ensureVisible(find.widgetWithText(ElevatedButton, 'Sign Up'));
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);

    // 2. Mobile viewport with soft keyboard open (375x350)
    tester.view.physicalSize = const Size(375, 350);
    await tester.pumpAndSettle();

    final mobileScrollSize = tester.getSize(find.byType(SingleChildScrollView));
    expect(mobileScrollSize.width, equals(375.0));
    await tester.ensureVisible(find.widgetWithText(ElevatedButton, 'Sign Up'));
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
  });

  testWidgets('LoginScreen keeps SingleChildScrollView full-width on desktop and fits mobile',
      (WidgetTester tester) async {
    tester.view.physicalSize = const Size(1280, 720);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    await tester.pumpWidget(const MaterialApp(home: LoginScreen()));
    await tester.pumpAndSettle();

    final scrollViewSize = tester.getSize(find.byType(SingleChildScrollView));
    expect(scrollViewSize.width, equals(1280.0));
    expect(tester.takeException(), isNull);

    tester.view.physicalSize = const Size(375, 667);
    await tester.pumpAndSettle();
    expect(tester.getSize(find.byType(SingleChildScrollView)).width, equals(375.0));
    expect(tester.takeException(), isNull);
  });
}
