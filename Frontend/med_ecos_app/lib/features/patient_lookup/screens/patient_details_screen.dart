import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';
import 'package:url_launcher/url_launcher.dart';
import '../../../core/theme/app_colors.dart';
import '../../../core/utils/constants.dart';
import '../../../core/models/patient_model.dart';
import '../../../core/services/api_service.dart';
import '../../prescription/screens/doctor_prescription_form_screen.dart' as doctor;
import '../../prescription/screens/pharmacist_prescription_form_screen.dart' as pharmacist;
import '../../billing/screens/pharmacist_billing_screen.dart';
import '../../../core/utils/medicine_utils.dart';
import 'package:intl/intl.dart';
import '../../../core/widgets/medecos_loader.dart';
import '../../sharing/services/consent_share_service.dart';

class PatientDetailsScreen extends StatefulWidget {
  final String patientId;

  const PatientDetailsScreen({super.key, required this.patientId});

  @override
  State<PatientDetailsScreen> createState() => _PatientDetailsScreenState();
}

class _PatientDetailsScreenState extends State<PatientDetailsScreen> {
  String _userRole = 'Doctor';
  Patient? _patient;
  List<dynamic> _prescriptions = [];
  List<dynamic> _labOrders = [];
  bool _loading = true;
  bool _consentRequired = false;
  bool _requestingConsent = false;

  @override
  void initState() {
    super.initState();
    _loadData();
  }

  Future<void> _loadData() async {
    final prefs = await SharedPreferences.getInstance();
    setState(() {
      _userRole = prefs.getString('user_role') ?? 'Doctor';
      _patient = ApiService().getPatientById(widget.patientId);
    });

    if (_patient == null && _userRole == 'Doctor') {
      try {
        _patient = await ApiService().registerPatientViaAbha(widget.patientId);
      } catch (e) {
        print(e);
      }
    }

    List<dynamic> prescriptionsFromServer = [];
    List<dynamic> labOrdersFromServer = [];
    bool consentRequired = false;
    try {
      prescriptionsFromServer = await ApiService().fetchAllPrescriptionsForPatient(widget.patientId);
    } on ConsentRequiredException catch (_) {
      consentRequired = true;
    }

    if (_userRole == 'Doctor' && !consentRequired) {
      try {
        final token = prefs.getString('jwt_token') ?? '';
        final labRes = await http.get(
          Uri.parse('${AppConstants.apiBaseUrl}/api/v1/doctor/patients/${widget.patientId}/lab-orders'),
          headers: {'Authorization': 'Bearer $token'},
        );
        if (labRes.statusCode == 200) {
          labOrdersFromServer = jsonDecode(labRes.body) as List<dynamic>;
        }
      } catch (_) {}
    }

    if (mounted) {
      setState(() {
        _prescriptions = prescriptionsFromServer;
        _labOrders = labOrdersFromServer;
        _consentRequired = consentRequired;
        _loading = false;
      });
    }
  }

  Future<void> _requestConsent() async {
    setState(() => _requestingConsent = true);
    try {
      await ConsentShareService().requestConsent(
        patientIdentifier: widget.patientId,
        purpose: 'Consultation & medical history review',
      );
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Consent request sent to patient. Once approved, tap refresh.')),
        );
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
      }
    } finally {
      if (mounted) setState(() => _requestingConsent = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_loading) return const Scaffold(body: Center(child: MedEcosLoader()));
    if (_patient == null) return const Scaffold(body: Center(child: Text("Patient not found in database.")));

    return Scaffold(
      appBar: AppBar(
        title: const Text("Patient Details"),
      ),
      body: SingleChildScrollView(
        padding: const EdgeInsets.all(24),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            // Header Card
            Container(
              padding: const EdgeInsets.all(24),
              decoration: BoxDecoration(
                color: AppColors.primary,
                borderRadius: BorderRadius.circular(16),
              ),
              child: Row(
                children: [
                   CircleAvatar(
                    radius: 40,
                    backgroundColor: Colors.white,
                    child: Text(_patient!.name[0], style: const TextStyle(fontSize: 32, fontWeight: FontWeight.bold, color: AppColors.primary)),
                  ),
                  const SizedBox(width: 24),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          _patient!.name,
                          style: const TextStyle(fontSize: 24, fontWeight: FontWeight.bold, color: Colors.white),
                        ),
                        const SizedBox(height: 8),
                        Text(
                          "ID: ${widget.patientId}",
                          style: TextStyle(color: Colors.white.withOpacity(0.9)),
                        ),
                        const SizedBox(height: 4),
                        Text(
                          "${_patient!.gender} • ${_patient!.age} Years",
                          style: TextStyle(color: Colors.white.withOpacity(0.9)),
                        ),
                      ],
                    ),
                  ),
                ],
              ),
            ),
            const SizedBox(height: 32),
            
            // Actions
            Row(
              children: [
              if (_userRole == 'Doctor') ...[
                Expanded(
                  child: ElevatedButton.icon(
                    onPressed: () async {
                      final result = await Navigator.push(context, MaterialPageRoute(builder: (_) => doctor.PrescriptionFormScreen(
                        patientId: widget.patientId,
                        patientName: _patient!.name,
                      )));
                      if (result == true) {
                        _loadData();
                      }
                    },
                    icon: const Icon(Icons.edit_note),
                    label: const Text("Write Prescription"),
                    style: ElevatedButton.styleFrom(
                      backgroundColor: AppColors.accent,
                      padding: const EdgeInsets.symmetric(vertical: 20),
                    ),
                  ),
                ),
              ],
              if (_userRole == 'Pharmacist') ...[
                Expanded(
                  child: ElevatedButton.icon(
                    onPressed: () {
                      Navigator.push(context, MaterialPageRoute(builder: (_) => PharmacistBillingScreen(
                        initialAbhaId: widget.patientId,
                      )));
                    },
                    icon: const Icon(Icons.receipt_long),
                    label: const Text("Generate Bill"),
                    style: ElevatedButton.styleFrom(
                      backgroundColor: Colors.green,
                      foregroundColor: Colors.white,
                      padding: const EdgeInsets.symmetric(vertical: 20),
                    ),
                  ),
                ),
              ],
            ],
            ),

            const SizedBox(height: 32),
            if (_consentRequired) ...[
              Card(
                color: Colors.amber.shade50,
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(16),
                  side: BorderSide(color: Colors.amber.shade300),
                ),
                child: Padding(
                  padding: const EdgeInsets.all(20),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        children: [
                          Icon(Icons.lock_clock, color: Colors.amber.shade800),
                          const SizedBox(width: 10),
                          const Expanded(
                            child: Text(
                              'Patient Consent Required',
                              style: TextStyle(fontSize: 17, fontWeight: FontWeight.bold),
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: 8),
                      const Text(
                        'MedEcos enforces time-limited, patient-approved consent before displaying historical prescriptions and Health Vault documents.',
                        style: TextStyle(fontSize: 13),
                      ),
                      const SizedBox(height: 14),
                      Row(
                        children: [
                          ElevatedButton.icon(
                            onPressed: _requestingConsent ? null : _requestConsent,
                            icon: const Icon(Icons.send),
                            label: Text(_requestingConsent ? 'Sending...' : 'Request Consent'),
                          ),
                          const SizedBox(width: 12),
                          OutlinedButton.icon(
                            onPressed: _loadData,
                            icon: const Icon(Icons.refresh),
                            label: const Text('Refresh Status'),
                          ),
                        ],
                      ),
                    ],
                  ),
                ),
              ),
              const SizedBox(height: 24),
            ],
            Text("Active Medicines", style: Theme.of(context).textTheme.headlineSmall?.copyWith(fontWeight: FontWeight.bold, color: Colors.green)),
            const SizedBox(height: 16),
            ..._buildMedicineList(true),
            
            const SizedBox(height: 32),
            Text("Previous Medicines", style: Theme.of(context).textTheme.headlineSmall?.copyWith(fontWeight: FontWeight.bold, color: Colors.grey)),
            const SizedBox(height: 16),
            ..._buildMedicineList(false),
            
            const SizedBox(height: 32),
            Text("Prescription History", style: Theme.of(context).textTheme.headlineSmall?.copyWith(fontWeight: FontWeight.bold)),
            const SizedBox(height: 16),
            
            _prescriptions.isEmpty ? const Text("No prescription history found.") : ListView.builder(
              shrinkWrap: true,
              physics: const NeverScrollableScrollPhysics(),
              itemCount: _prescriptions.length,
              itemBuilder: (context, index) {
                final p = _prescriptions[index];
                return Card(
                  margin: const EdgeInsets.only(bottom: 12),
                  child: ExpansionTile(
                    leading: Container(
                      padding: const EdgeInsets.all(8),
                      decoration: BoxDecoration(color: AppColors.surfaceVariant, borderRadius: BorderRadius.circular(8)),
                      child: const Icon(Icons.article, color: AppColors.primary),
                    ),
                    title: Text(p.diagnosis, style: const TextStyle(fontWeight: FontWeight.bold)),
                    subtitle: Text("${p.doctorName} • ${DateFormat.yMMMd().format(p.date)}"),
                    children: [
                      Padding(
                        padding: const EdgeInsets.symmetric(horizontal: 16.0, vertical: 8.0),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            if (p.medicines.isNotEmpty) ...[
                              const Text("Medicines:", style: TextStyle(fontWeight: FontWeight.bold)),
                              const SizedBox(height: 4),
                              ...p.medicines.map((m) => Text("• ${m['name']} (${m['dosage'] ?? ''}) - ${m['duration'] ?? ''}")),
                              const SizedBox(height: 12),
                            ],
                            if (p.labTests.isNotEmpty) ...[
                              const Text("Lab Tests:", style: TextStyle(fontWeight: FontWeight.bold)),
                              const SizedBox(height: 4),
                              ...p.labTests.map((t) => Text("• $t")),
                            ],
                          ],
                        ),
                      ),
                    ],
                  ),
                );
              },
            ),
            if (_userRole == 'Doctor' && !_consentRequired) ...[
              const SizedBox(height: 32),
              Text("Diagnostic Lab Reports", style: Theme.of(context).textTheme.headlineSmall?.copyWith(fontWeight: FontWeight.bold)),
              const SizedBox(height: 12),
              if (_labOrders.isEmpty)
                const Text("No lab reports found for this patient.")
              else
                ..._labOrders.map((order) {
                  final pdfUrl = order['reportPdf']?.toString() ?? '';
                  return Card(
                    margin: const EdgeInsets.only(bottom: 10),
                    child: ListTile(
                      leading: const CircleAvatar(
                        backgroundColor: AppColors.doctorLight,
                        child: Icon(Icons.biotech, color: AppColors.doctorPrimary),
                      ),
                      title: Text(order['testName'] ?? 'Lab Test', style: const TextStyle(fontWeight: FontWeight.bold)),
                      subtitle: Text(
                        'Status: ${order['status'] ?? 'Pending'}'
                        '${order['resultSummary'] != null && order['resultSummary'].toString().isNotEmpty ? '\nSummary: ${order['resultSummary']}' : ''}',
                      ),
                      trailing: pdfUrl.isNotEmpty
                          ? IconButton(
                              icon: const Icon(Icons.picture_as_pdf, color: Colors.red),
                              tooltip: 'Open Lab Report PDF',
                              onPressed: () async {
                                final uri = Uri.parse(pdfUrl);
                                if (await canLaunchUrl(uri)) {
                                  await launchUrl(uri, mode: LaunchMode.externalApplication);
                                }
                              },
                            )
                          : null,
                    ),
                  );
                }),
            ],
          ],
        ),
      ),
    );
  }
  
  List<Widget> _buildMedicineList(bool isActive) {
    Map<String, Map<String, dynamic>> latestMedicines = {};
    Map<String, int> totalDaysMap = {};
    Map<String, DateTime> startDateMap = {};
    Map<String, bool> isOngoingMap = {};

    final reversedPrescriptions = _prescriptions.toList().reversed.toList();

    for (var p in reversedPrescriptions) {
      for (var m in p.medicines) {
        final nameKey = m['name'].toString().toLowerCase().trim();
        final durationStr = m['duration'] ?? '';
        
        int days = 0;
        bool ongoing = false;
        if (durationStr == 'Ongoing' || durationStr.isEmpty) {
          ongoing = true;
        } else {
          final parts = durationStr.split(' ');
          if (parts.length >= 2) {
            final value = int.tryParse(parts[0]) ?? 0;
            final unit = parts[1].toLowerCase();
            if (unit.contains('day')) days = value;
            else if (unit.contains('week')) days = value * 7;
            else if (unit.contains('month')) days = value * 30;
          }
        }

        if (!latestMedicines.containsKey(nameKey)) {
          startDateMap[nameKey] = p.date;
          totalDaysMap[nameKey] = days;
          isOngoingMap[nameKey] = ongoing;
          latestMedicines[nameKey] = {
             'name': m['name'],
             'dosage': m['dosage'],
             'doctor': p.doctorName,
          };
        } else {
          final existingStartDate = startDateMap[nameKey]!;
          final existingOngoing = isOngoingMap[nameKey]!;
          final existingDays = totalDaysMap[nameKey]!;
          
          DateTime? existingEndDate;
          if (!existingOngoing && existingDays > 0) {
            existingEndDate = existingStartDate.add(Duration(days: existingDays));
          }
          
          if (existingEndDate != null && existingEndDate.isBefore(p.date)) {
             startDateMap[nameKey] = p.date;
             totalDaysMap[nameKey] = days;
             isOngoingMap[nameKey] = ongoing;
          } else {
             if (ongoing) {
               isOngoingMap[nameKey] = true;
             } else {
               totalDaysMap[nameKey] = existingDays + days;
             }
          }
          
          latestMedicines[nameKey]!['doctor'] = p.doctorName;
          latestMedicines[nameKey]!['dosage'] = m['dosage'];
        }
      }
    }

    List<Map<String, dynamic>> targetMedicines = [];
    
    for (var nameKey in latestMedicines.keys) {
      final startDate = startDateMap[nameKey]!;
      final isOngoing = isOngoingMap[nameKey]!;
      final totalDays = totalDaysMap[nameKey]!;
      
      DateTime? endDate;
      if (!isOngoing && totalDays > 0) {
        endDate = startDate.add(Duration(days: totalDays));
      }
      
      bool isMedActive = true;
      if (endDate != null) {
        final now = DateTime.now();
        final normalizedNow = DateTime(now.year, now.month, now.day);
        final normalizedExp = DateTime(endDate.year, endDate.month, endDate.day);
        isMedActive = normalizedNow.compareTo(normalizedExp) <= 0;
      }

      if (isMedActive == isActive) {
        String displayDuration = isOngoing ? 'Ongoing' : '$totalDays Days';
        targetMedicines.add({
          'name': latestMedicines[nameKey]!['name'],
          'dosage': latestMedicines[nameKey]!['dosage'],
          'duration': displayDuration,
          'doctor': latestMedicines[nameKey]!['doctor'],
          'date': startDate,
        });
      }
    }
    
    if (targetMedicines.isEmpty) {
      return [const Text("No medicines found in this category.")];
    }
    
    return targetMedicines.map((m) => Card(
      margin: const EdgeInsets.only(bottom: 8),
      child: ListTile(
        leading: CircleAvatar(
          backgroundColor: isActive ? Colors.green.withOpacity(0.1) : Colors.grey.withOpacity(0.1),
          child: Icon(Icons.medication, color: isActive ? Colors.green : Colors.grey),
        ),
        title: Text(m['name'], style: const TextStyle(fontWeight: FontWeight.bold)),
        subtitle: Text("Dosage: ${m['dosage']} • Duration: ${m['duration']}\nPrescribed by ${m['doctor']} on ${DateFormat.yMMMd().format(m['date'])}"),
        isThreeLine: true,
      ),
    )).toList();
  }
}
