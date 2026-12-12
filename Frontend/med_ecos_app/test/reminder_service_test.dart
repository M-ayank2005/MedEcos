import 'package:flutter_test/flutter_test.dart';
import 'package:med_ecos_patient/core/services/reminder_service.dart';

void main() {
  group('ReminderService.matchHistoryToDoses', () {
    test('persists TAKEN status when takenTime is serialized as UTC ISO-8601', () {
      final now = DateTime(2026, 12, 11, 22, 0);
      final nightTime = DateTime(2026, 12, 11, 21, 30);

      final doses = [
        MedicineDose(
          medicineId: 'rx1_Paracetamol 500mg',
          medicineName: 'Paracetamol 500mg',
          timingLabel: 'Night',
          expectedTime: nightTime,
          context: 'After Food',
          instruction: '1 Unit',
        ),
      ];

      final serializedUtc = nightTime.toUtc().toIso8601String();
      final history = [
        {
          'medicineId': 'rx1_Paracetamol 500mg',
          'medicineName': 'Paracetamol 500mg',
          'takenTime': serializedUtc,
          'status': 'TAKEN',
        },
      ];

      ReminderService.matchHistoryToDoses(doses, history, currentTime: now);
      expect(doses.first.status, 'TAKEN');
    });

    test('does not reuse a single Evening log to mark Night dose TAKEN', () {
      final now = DateTime(2026, 12, 11, 20, 30);
      final eveningTime = DateTime(2026, 12, 11, 17, 0);
      final nightTime = DateTime(2026, 12, 11, 21, 0);

      final doses = [
        MedicineDose(
          medicineId: 'rx1_Paracetamol 500mg',
          medicineName: 'Paracetamol 500mg',
          timingLabel: 'Evening',
          expectedTime: eveningTime,
          context: 'After Food',
          instruction: '1 Unit',
        ),
        MedicineDose(
          medicineId: 'rx1_Paracetamol 500mg',
          medicineName: 'Paracetamol 500mg',
          timingLabel: 'Night',
          expectedTime: nightTime,
          context: 'After Food',
          instruction: '1 Unit',
        ),
      ];

      final history = [
        {
          'medicineId': 'rx1_Paracetamol 500mg',
          'medicineName': 'Paracetamol 500mg',
          'takenTime': eveningTime.toUtc().toIso8601String(),
          'status': 'TAKEN',
        },
      ];

      ReminderService.matchHistoryToDoses(doses, history, currentTime: now);
      expect(doses[0].status, 'TAKEN');
      expect(doses[1].status, 'PENDING');
    });

    test('matches multiple grouped doses when multiple history logs exist', () {
      final now = DateTime(2026, 12, 11, 22, 0);
      final nightTime = DateTime(2026, 12, 11, 21, 30);

      final doses = [
        MedicineDose(
          medicineId: 'rx1_Paracetamol 500mg',
          medicineName: 'Paracetamol 500mg',
          timingLabel: 'Night',
          expectedTime: nightTime,
          context: 'After Food',
          instruction: '1 Unit',
        ),
        MedicineDose(
          medicineId: 'rx2_Paracetamol 500mg',
          medicineName: 'Paracetamol 500mg',
          timingLabel: 'Night',
          expectedTime: nightTime,
          context: 'After Food',
          instruction: '1 Unit',
        ),
      ];

      final history = [
        {
          'medicineId': 'rx1_Paracetamol 500mg',
          'medicineName': 'Paracetamol 500mg',
          'takenTime': nightTime.toUtc().toIso8601String(),
          'status': 'TAKEN',
        },
        {
          'medicineId': 'rx2_Paracetamol 500mg',
          'medicineName': 'Paracetamol 500mg',
          'takenTime': nightTime.toUtc().toIso8601String(),
          'status': 'TAKEN',
        },
      ];

      ReminderService.matchHistoryToDoses(doses, history, currentTime: now);
      expect(doses[0].status, 'TAKEN');
      expect(doses[1].status, 'TAKEN');
    });
  });

  group('ReminderService.mergeHistoryLists', () {
    test('keeps local fallback logs when remote history is missing them and deduplicates matches', () {
      final morningUtc = DateTime(2026, 12, 12, 8, 0).toUtc().toIso8601String();
      final nightUtc = DateTime(2026, 12, 12, 21, 30).toUtc().toIso8601String();

      final remote = [
        {
          'medicineId': 'rx1_Pantoprazole',
          'medicineName': 'Pantoprazole 40mg',
          'takenTime': morningUtc,
          'status': 'TAKEN',
        },
      ];
      final local = [
        {
          'medicineId': 'rx1_Pantoprazole',
          'medicineName': 'Pantoprazole 40mg',
          'takenTime': morningUtc,
          'status': 'TAKEN',
        },
        {
          'medicineId': 'rx2_Paracetamol',
          'medicineName': 'Paracetamol 500mg',
          'takenTime': nightUtc,
          'status': 'TAKEN',
        },
      ];

      final merged = ReminderService.mergeHistoryLists(remote, local);
      expect(merged.length, 2);
      expect(merged[0]['medicineName'], 'Pantoprazole 40mg');
      expect(merged[1]['medicineName'], 'Paracetamol 500mg');
    });
  });
}
