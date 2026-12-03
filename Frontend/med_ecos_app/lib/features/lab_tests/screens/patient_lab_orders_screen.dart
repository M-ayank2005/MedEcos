import 'package:flutter/material.dart';
import '../../../core/theme/app_colors.dart';
import '../../../core/services/api_service.dart';
import 'dart:convert';
import 'package:printing/printing.dart';
import 'package:pdf/pdf.dart';
import 'package:intl/intl.dart';
import 'package:url_launcher/url_launcher.dart';
import '../../../core/services/gemini_service.dart';
import '../../../core/widgets/medecos_loader.dart';

class PatientLabOrdersScreen extends StatefulWidget {
  const PatientLabOrdersScreen({super.key});

  @override
  State<PatientLabOrdersScreen> createState() => _PatientLabOrdersScreenState();
}

class _PatientLabOrdersScreenState extends State<PatientLabOrdersScreen> {
  final ApiService _api = ApiService();
  List<dynamic> _orders = [];
  bool _loading = true;
  String? _error;

  @override
  void initState() {
    super.initState();
    _fetchOrders();
  }

  Future<void> _fetchOrders() async {
    try {
      final list = await _api.getPatientLabOrders();
      if (mounted) {
        setState(() {
          _orders = list;
          _loading = false;
        });
      }
    } catch (e) {
      if (mounted) {
        setState(() {
          _error = e.toString();
          _loading = false;
        });
      }
    }
  }

  void _viewReport(String reportUrl) async {
    try {
      final uri = Uri.parse(reportUrl);
      if (await canLaunchUrl(uri)) {
        await launchUrl(uri, mode: LaunchMode.externalApplication);
      } else {
        if (mounted) ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Could not launch PDF URL')));
      }
    } catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('Failed to open PDF: $e')));
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_loading) {
      return const Center(child: MedEcosLoader());
    }

    if (_error != null) {
      return Center(
        child: Column(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            const Icon(Icons.error_outline, size: 48, color: Colors.red),
            const SizedBox(height: 16),
            Text('Error loading lab tests: $_error'),
            TextButton(onPressed: _fetchOrders, child: const Text('Retry')),
          ],
        ),
      );
    }

    if (_orders.isEmpty) {
      return Center(
        child: Column(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            Icon(Icons.science_outlined, size: 64, color: Colors.grey.shade400),
            const SizedBox(height: 16),
            const Text(
              "No Lab Tests Found",
              style: TextStyle(fontSize: 18, color: AppColors.textSecondary),
            ),
          ],
        ),
      );
    }

    return Padding(
      padding: const EdgeInsets.all(24.0),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            "Lab Orders",
            style: Theme.of(context).textTheme.headlineMedium?.copyWith(
                  fontWeight: FontWeight.bold,
                  color: AppColors.textPrimary,
                ),
          ),
          const SizedBox(height: 24),
          Expanded(
            child: ListView.builder(
              itemCount: _orders.length,
              itemBuilder: (context, index) {
                final order = _orders[index];
                final dateStr = order['createdAt'] != null 
                    ? DateFormat('MMM dd, yyyy').format(DateTime.parse(order['createdAt']).toLocal())
                    : 'Unknown Date';
                
                bool hasValidPdf = order['reportPdf'] != null && order['reportPdf'].toString().isNotEmpty;
                String status = order['status'] ?? 'Pending';
                if (status == 'Completed' && !hasValidPdf) {
                  status = 'Pending';
                }

                Color statusColor = Colors.grey;
                if (status == 'In_Progress') statusColor = Colors.orange;
                if (status == 'Completed') statusColor = Colors.green;

                return Card(
                  margin: const EdgeInsets.only(bottom: 16),
                  elevation: 2,
                  shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                  child: Padding(
                    padding: const EdgeInsets.all(16.0),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            CircleAvatar(
                              backgroundColor: statusColor.withOpacity(0.1),
                              child: Icon(Icons.science, color: statusColor),
                            ),
                            const SizedBox(width: 16),
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(
                                    order['testName'] ?? 'Unknown Test',
                                    style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 18),
                                  ),
                                  const SizedBox(height: 4),
                                  if (order['pathologistId'] != null && order['pathologistId']['username'] != null)
                                    Text("Lab: ${order['pathologistId']['username']}", style: TextStyle(color: Colors.grey[700])),
                                  const SizedBox(height: 2),
                                  Text("Date: $dateStr", style: const TextStyle(color: Colors.grey)),
                                ],
                              ),
                            ),
                            Container(
                              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
                              decoration: BoxDecoration(
                                color: statusColor.withOpacity(0.2),
                                borderRadius: BorderRadius.circular(20),
                              ),
                              child: Text(
                                status.replaceAll('_', ' '),
                                style: TextStyle(color: statusColor.withOpacity(0.8), fontWeight: FontWeight.bold, fontSize: 12),
                              ),
                            ),
                          ],
                        ),
                        if (status == 'Completed' && hasValidPdf) ...[
                          const SizedBox(height: 16),
                          Row(
                            mainAxisAlignment: MainAxisAlignment.end,
                            children: [
                              OutlinedButton.icon(
                                onPressed: () async {
                                  showDialog(
                                    context: context,
                                    barrierDismissible: false,
                                    builder: (_) => const Center(child: MedEcosLoader(message: 'Summarizing report...')),
                                  );
                                  final explanation = await GeminiService.explainLabReport(
                                    testName: order['testName']?.toString() ?? 'Lab Test',
                                    resultSummary: order['resultSummary']?.toString(),
                                    notes: order['notes']?.toString(),
                                  );
                                  if (!mounted) return;
                                  Navigator.pop(context);
                                  showDialog(
                                    context: context,
                                    builder: (ctx) => AlertDialog(
                                      title: Text('${order['testName'] ?? 'Lab'} Summary'),
                                      content: SingleChildScrollView(child: Text(explanation)),
                                      actions: [
                                        TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('Close')),
                                      ],
                                    ),
                                  );
                                },
                                icon: const Icon(Icons.auto_awesome, size: 16),
                                label: const Text("Explain (AI)"),
                              ),
                              const SizedBox(width: 10),
                              ElevatedButton.icon(
                                onPressed: () => _viewReport(order['reportPdf']),
                                icon: const Icon(Icons.picture_as_pdf, size: 16),
                                label: const Text("View Report"),
                                style: ElevatedButton.styleFrom(
                                  backgroundColor: AppColors.primary,
                                  foregroundColor: Colors.white,
                                ),
                              ),
                            ],
                          )
                        ]
                      ],
                    ),
                  ),
                );
              },
            ),
          ),
        ],
      ),
    );
  }
}
