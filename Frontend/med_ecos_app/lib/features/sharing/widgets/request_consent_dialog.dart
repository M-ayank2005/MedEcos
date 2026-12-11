import 'package:flutter/material.dart';
import '../../../core/theme/app_colors.dart';
import '../services/consent_share_service.dart';

/// Modal dialog enabling a Doctor, Pharmacist, or Pathologist to request
/// scoped, time-limited consent from a patient for specific reports,
/// Health Vault documents, allergies, or prescriptions.
class RequestConsentDialog extends StatefulWidget {
  final String? initialPatientIdentifier;
  final String? patientName;
  final List<String>? initialScopes;
  final String? initialPurpose;
  final String role;

  const RequestConsentDialog({
    super.key,
    this.initialPatientIdentifier,
    this.patientName,
    this.initialScopes,
    this.initialPurpose,
    this.role = 'Doctor',
  });

  static Future<bool?> show(
    BuildContext context, {
    String? initialPatientIdentifier,
    String? patientName,
    List<String>? initialScopes,
    String? initialPurpose,
    String role = 'Doctor',
  }) {
    return showDialog<bool>(
      context: context,
      builder: (_) => RequestConsentDialog(
        initialPatientIdentifier: initialPatientIdentifier,
        patientName: patientName,
        initialScopes: initialScopes,
        initialPurpose: initialPurpose,
        role: role,
      ),
    );
  }

  @override
  State<RequestConsentDialog> createState() => _RequestConsentDialogState();
}

class _RequestConsentDialogState extends State<RequestConsentDialog> {
  late final TextEditingController _patientCtrl;
  late final TextEditingController _purposeCtrl;
  late final Set<String> _selectedScopes;
  int _durationMinutes = 120;
  bool _canDownload = false;
  bool _submitting = false;
  String? _error;

  static const Map<String, String> _scopeLabels = {
    'PRESCRIPTIONS': 'Prescriptions & Medications',
    'LAB_REPORTS': 'Diagnostic Lab Reports',
    'VAULT_DOCUMENTS': 'Health Vault Documents (Uploaded Reports / PDFs)',
    'ALLERGIES_PROFILE': 'Allergies & Clinical Profile',
  };

  @override
  void initState() {
    super.initState();
    _patientCtrl = TextEditingController(text: widget.initialPatientIdentifier ?? '');
    _purposeCtrl = TextEditingController(
      text: widget.initialPurpose ??
          (widget.role == 'Pharmacist'
              ? 'Verify prescriptions and uploaded medical documents for dispensing'
              : 'Review prescriptions, lab reports, and uploaded Health Vault documents'),
    );
    _selectedScopes = Set<String>.from(
      widget.initialScopes ??
          (widget.role == 'Pharmacist'
              ? ['PRESCRIPTIONS', 'VAULT_DOCUMENTS', 'ALLERGIES_PROFILE']
              : ['PRESCRIPTIONS', 'LAB_REPORTS', 'VAULT_DOCUMENTS', 'ALLERGIES_PROFILE']),
    );
  }

  @override
  void dispose() {
    _patientCtrl.dispose();
    _purposeCtrl.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    final identifier = _patientCtrl.text.trim();
    final purpose = _purposeCtrl.text.trim();
    if (identifier.isEmpty) {
      setState(() => _error = 'Please enter patient ABHA ID or email.');
      return;
    }
    if (purpose.isEmpty) {
      setState(() => _error = 'Please specify which reports or prescriptions you are requesting.');
      return;
    }
    if (_selectedScopes.isEmpty) {
      setState(() => _error = 'Select at least one record scope to request.');
      return;
    }

    setState(() {
      _submitting = true;
      _error = null;
    });

    try {
      await ConsentShareService().requestConsent(
        patientIdentifier: identifier,
        purpose: purpose,
        scopes: _selectedScopes.toList(),
        durationMinutes: _durationMinutes,
        canDownload: _canDownload,
      );
      if (mounted) {
        Navigator.pop(context, true);
      }
    } catch (e) {
      if (mounted) {
        setState(() {
          _submitting = false;
          _error = e.toString().replaceFirst('Exception: ', '');
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final hasLockedPatient =
        widget.initialPatientIdentifier != null && widget.initialPatientIdentifier!.trim().isNotEmpty;

    return AlertDialog(
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(20)),
      title: Row(
        children: [
          Container(
            padding: const EdgeInsets.all(8),
            decoration: BoxDecoration(
              color: AppColors.primary.withOpacity(0.1),
              borderRadius: BorderRadius.circular(10),
            ),
            child: const Icon(Icons.verified_user, color: AppColors.primary),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Text('Request Record Access', style: TextStyle(fontSize: 18, fontWeight: FontWeight.bold)),
                if (widget.patientName != null && widget.patientName!.isNotEmpty)
                  Text(
                    'Patient: ${widget.patientName}',
                    style: TextStyle(fontSize: 12, color: Colors.grey.shade600, fontWeight: FontWeight.normal),
                  ),
              ],
            ),
          ),
        ],
      ),
      content: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 460),
        child: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              TextField(
                controller: _patientCtrl,
                readOnly: hasLockedPatient,
                decoration: InputDecoration(
                  labelText: 'Patient ABHA ID or Email',
                  hintText: 'e.g. 9999-8888-7777-6666',
                  prefixIcon: const Icon(Icons.badge_outlined),
                  border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)),
                ),
              ),
              const SizedBox(height: 14),
              TextField(
                controller: _purposeCtrl,
                maxLines: 2,
                decoration: InputDecoration(
                  labelText: 'Reports / Purpose Requested *',
                  hintText: 'e.g. Need CBC lab report and last 3 prescriptions',
                  border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)),
                ),
              ),
              const SizedBox(height: 14),
              const Text('Select Records to Request', style: TextStyle(fontWeight: FontWeight.bold, fontSize: 13)),
              const SizedBox(height: 4),
              ..._scopeLabels.entries.map((entry) {
                final checked = _selectedScopes.contains(entry.key);
                return CheckboxListTile(
                  dense: true,
                  contentPadding: EdgeInsets.zero,
                  value: checked,
                  title: Text(entry.value, style: const TextStyle(fontSize: 13)),
                  controlAffinity: ListTileControlAffinity.leading,
                  onChanged: (val) {
                    setState(() {
                      if (val == true) {
                        _selectedScopes.add(entry.key);
                      } else {
                        _selectedScopes.remove(entry.key);
                      }
                    });
                  },
                );
              }),
              const SizedBox(height: 8),
              DropdownButtonFormField<int>(
                value: _durationMinutes,
                decoration: InputDecoration(
                  labelText: 'Requested Access Duration',
                  border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)),
                  isDense: true,
                ),
                items: const [
                  DropdownMenuItem(value: 120, child: Text('2 Hours')),
                  DropdownMenuItem(value: 1440, child: Text('24 Hours')),
                  DropdownMenuItem(value: 10080, child: Text('7 Days')),
                  DropdownMenuItem(value: 43200, child: Text('30 Days')),
                ],
                onChanged: (v) {
                  if (v != null) setState(() => _durationMinutes = v);
                },
              ),
              SwitchListTile(
                dense: true,
                contentPadding: EdgeInsets.zero,
                title: const Text('Request PDF Download Permission', style: TextStyle(fontSize: 13)),
                value: _canDownload,
                onChanged: (val) => setState(() => _canDownload = val),
              ),
              if (_error != null) ...[
                const SizedBox(height: 8),
                Text(_error!, style: const TextStyle(color: Colors.red, fontSize: 12)),
              ],
            ],
          ),
        ),
      ),
      actions: [
        TextButton(
          onPressed: _submitting ? null : () => Navigator.pop(context, false),
          child: const Text('Cancel'),
        ),
        ElevatedButton.icon(
          onPressed: _submitting ? null : _submit,
          icon: const Icon(Icons.send, size: 18),
          label: Text(_submitting ? 'Sending...' : 'Send Request'),
        ),
      ],
    );
  }
}
