import 'package:flutter/material.dart';
import '../../../core/services/api_service.dart';
import '../../../core/theme/app_colors.dart';
import 'pharmacist_prescription_form_screen.dart';
import 'prescription_details_screen.dart';
import '../../sharing/widgets/request_consent_dialog.dart';

class PrescriptionListScreen extends StatefulWidget {
  const PrescriptionListScreen({super.key});

  @override
  State<PrescriptionListScreen> createState() => _PrescriptionListScreenState();
}

class _PrescriptionListScreenState extends State<PrescriptionListScreen> {
  String _searchQuery = "";

  @override
  Widget build(BuildContext context) {
    final prescriptions = ApiService().searchPrescriptions(_searchQuery);

    return Column(
      children: [
        // Header & Search
        Padding(
          padding: const EdgeInsets.all(24.0),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  Expanded(
                    child: Text(
                      "Prescription History",
                      style: Theme.of(context).textTheme.headlineMedium?.copyWith(
                            fontWeight: FontWeight.bold,
                            color: AppColors.textPrimary,
                          ),
                    ),
                  ),
                  ElevatedButton.icon(
                    onPressed: () async {
                      final sent = await RequestConsentDialog.show(
                        context,
                        initialScopes: const ['PRESCRIPTIONS', 'ALLERGIES_PROFILE'],
                        initialPurpose: 'Access patient prescriptions to dispense medicines',
                        role: 'Pharmacist',
                      );
                      if (sent == true && mounted) {
                        ScaffoldMessenger.of(context).showSnackBar(
                          const SnackBar(content: Text('Prescription consent request sent to patient!')),
                        );
                      }
                    },
                    icon: const Icon(Icons.lock_open, size: 18),
                    label: const Text("Request Access"),
                  ),
                ],
              ),
              const SizedBox(height: 16),
              TextField(
                decoration: InputDecoration(
                  hintText: "Search by ID, Patient Name, or Date...",
                  prefixIcon: const Icon(Icons.search),
                  border: OutlineInputBorder(
                    borderRadius: BorderRadius.circular(12),
                  ),
                  filled: true,
                  fillColor: Colors.white,
                ),
                onChanged: (val) {
                  setState(() {
                    _searchQuery = val;
                  });
                },
              ),
            ],
          ),
        ),
        
        // List
        Expanded(
          child: prescriptions.isEmpty
              ? Center(
                  child: Text(
                    "No prescriptions found.",
                    style: TextStyle(color: AppColors.textSecondary, fontSize: 16),
                  ),
                )
              : ListView.separated(
                  padding: const EdgeInsets.symmetric(horizontal: 24, vertical: 8),
                  itemCount: prescriptions.length,
                  separatorBuilder: (c, i) => const SizedBox(height: 12),
                  itemBuilder: (context, index) {
                    final p = prescriptions[index];
                    return Card(
                      elevation: 2,
                      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                      child: ListTile(
                        contentPadding: const EdgeInsets.all(16),
                        leading: CircleAvatar(
                          backgroundColor: AppColors.primary.withOpacity(0.1),
                          child: const Icon(Icons.description, color: AppColors.primary),
                        ),
                        title: Text(p.patientName, style: const TextStyle(fontWeight: FontWeight.bold)),
                        subtitle: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            const SizedBox(height: 4),
                            Text("ID: ${p.id} • ${p.date.toString().split(' ')[0]}"),
                            Text("${p.pharmacistName ?? p.doctorName} • ${p.medicines.length} Medicines"),
                          ],
                        ),
                        trailing: const Icon(Icons.chevron_right),
                        onTap: () {
                           Navigator.push(context, MaterialPageRoute(builder: (_) => PrescriptionDetailsScreen(prescription: p)));
                        },
                      ),
                    );
                  },
                ),
        ),
      ],
    );
  }
}
