import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:qr_flutter/qr_flutter.dart';
import '../../../core/theme/app_colors.dart';
import '../../health_vault/models/document_model.dart';
import '../services/consent_share_service.dart';

class ShareDocumentSheet extends StatefulWidget {
  final MedicalDocumentModel? document;
  final List<String> documentIds;
  final List<String> prescriptionIds;
  final List<String> labOrderIds;
  final String defaultTitle;

  const ShareDocumentSheet({
    super.key,
    this.document,
    this.documentIds = const [],
    this.prescriptionIds = const [],
    this.labOrderIds = const [],
    this.defaultTitle = 'Protected Medical Records',
  });

  @override
  State<ShareDocumentSheet> createState() => _ShareDocumentSheetState();
}

class _ShareDocumentSheetState extends State<ShareDocumentSheet> with SingleTickerProviderStateMixin {
  final ConsentShareService _service = ConsentShareService();
  late TabController _tabController;

  // Protected PIN Link state
  final _titleCtrl = TextEditingController();
  final _recipientCtrl = TextEditingController(text: 'External Specialist / Clinic');
  final _pinCtrl = TextEditingController();
  int _expiryMinutes = 60;
  int _maxViews = 5;
  bool _allowDownload = false;
  bool _submitting = false;
  Map<String, dynamic>? _createdShare;

  // Provider Consent Grant state
  List<dynamic> _providers = [];
  bool _loadingProviders = true;
  String _selectedRoleFilter = 'All';
  String? _selectedProviderId;
  bool _grantDownload = false;
  int _grantMinutes = 120;
  final _purposeCtrl = TextEditingController(text: 'Consultation & record review');

  @override
  void initState() {
    super.initState();
    _tabController = TabController(length: 2, vsync: this);
    _titleCtrl.text = widget.document?.title ?? widget.defaultTitle;
    _loadProviders();
  }

  @override
  void dispose() {
    _tabController.dispose();
    _titleCtrl.dispose();
    _recipientCtrl.dispose();
    _pinCtrl.dispose();
    _purposeCtrl.dispose();
    super.dispose();
  }

  Future<void> _loadProviders() async {
    try {
      final list = await _service.getVerifiedProviders(role: _selectedRoleFilter);
      if (mounted) {
        setState(() {
          _providers = list;
          _loadingProviders = false;
        });
      }
    } catch (_) {
      if (mounted) setState(() => _loadingProviders = false);
    }
  }

  List<String> get _effectiveDocIds {
    if (widget.document != null && widget.document!.isCloudBacked) {
      return [widget.document!.id];
    }
    return widget.documentIds;
  }

  Future<void> _createProtectedLink() async {
    final pin = _pinCtrl.text.trim();
    if (!RegExp(r'^\d{4,8}$').hasMatch(pin)) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Enter a numeric 4 to 8 digit PIN')),
      );
      return;
    }

    if (_effectiveDocIds.isEmpty && widget.prescriptionIds.isEmpty && widget.labOrderIds.isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('This document must be synced to Cloud Vault before external sharing')),
      );
      return;
    }

    setState(() => _submitting = true);
    try {
      final result = await _service.createShareLink(
        title: _titleCtrl.text.trim().isEmpty ? 'Medical Record Share' : _titleCtrl.text.trim(),
        recipientLabel: _recipientCtrl.text.trim(),
        pin: pin,
        documentIds: _effectiveDocIds,
        prescriptionIds: widget.prescriptionIds,
        labOrderIds: widget.labOrderIds,
        expiresInMinutes: _expiryMinutes,
        maxViews: _maxViews,
        allowDownload: _allowDownload,
      );
      if (mounted) {
        setState(() {
          _createdShare = result;
          _submitting = false;
        });
      }
    } catch (e) {
      if (mounted) {
        setState(() => _submitting = false);
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
      }
    }
  }

  Future<void> _grantProviderConsent() async {
    if (_selectedProviderId == null) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Please select a verified practitioner')),
      );
      return;
    }

    setState(() => _submitting = true);
    try {
      final selected = _providers.firstWhere((p) => p['_id'] == _selectedProviderId);
      final role = selected['role'] as String? ?? 'Doctor';
      await _service.grantConsent(
        granteeId: _selectedProviderId!,
        purpose: _purposeCtrl.text.trim(),
        scopes: [
          if (_effectiveDocIds.isNotEmpty) 'VAULT_DOCUMENTS',
          if (widget.prescriptionIds.isNotEmpty || role == 'Doctor' || role == 'Pharmacist') 'PRESCRIPTIONS',
          if (widget.labOrderIds.isNotEmpty || role == 'Pathologist' || role == 'Doctor') 'LAB_REPORTS',
        ],
        allowedDocumentIds: _effectiveDocIds,
        durationMinutes: _grantMinutes,
        canDownload: _grantDownload,
        canFulfill: role == 'Pharmacist',
      );
      if (mounted) {
        Navigator.pop(context, true);
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Protected access granted to ${selected['username']}')),
        );
      }
    } catch (e) {
      if (mounted) {
        setState(() => _submitting = false);
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    return Container(
      decoration: const BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
      ),
      padding: EdgeInsets.only(
        bottom: MediaQuery.of(context).viewInsets.bottom + 20,
        left: 20,
        right: 20,
        top: 16,
      ),
      child: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Center(
              child: Container(
                width: 40,
                height: 4,
                decoration: BoxDecoration(color: Colors.grey.shade300, borderRadius: BorderRadius.circular(2)),
              ),
            ),
            const SizedBox(height: 16),
            Row(
              children: [
                Container(
                  padding: const EdgeInsets.all(10),
                  decoration: BoxDecoration(
                    color: AppColors.primary.withOpacity(0.12),
                    borderRadius: BorderRadius.circular(12),
                  ),
                  child: const Icon(Icons.lock_person, color: AppColors.primary),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      const Text(
                        'Protected Record Sharing',
                        style: TextStyle(fontSize: 18, fontWeight: FontWeight.bold, color: Color(0xFF1E293B)),
                      ),
                      Text(
                        widget.document?.title ?? widget.defaultTitle,
                        style: TextStyle(fontSize: 13, color: Colors.grey.shade600),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                      ),
                    ],
                  ),
                ),
              ],
            ),
            const SizedBox(height: 16),
            TabBar(
              controller: _tabController,
              labelColor: AppColors.primary,
              unselectedLabelColor: Colors.grey,
              indicatorColor: AppColors.primary,
              tabs: const [
                Tab(text: 'PIN Share Code'),
                Tab(text: 'Grant to Provider'),
              ],
            ),
            const SizedBox(height: 16),
            SizedBox(
              height: 360,
              child: TabBarView(
                controller: _tabController,
                children: [
                  _buildPinShareTab(),
                  _buildProviderGrantTab(),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildPinShareTab() {
    if (_createdShare != null) {
      final code = _createdShare!['shortCode'] ?? '';
      return Column(
        mainAxisAlignment: MainAxisAlignment.center,
        children: [
          const Icon(Icons.verified_user, color: AppColors.success, size: 40),
          const SizedBox(height: 8),
          const Text('Protected Share Code Ready', style: TextStyle(fontSize: 17, fontWeight: FontWeight.bold)),
          const SizedBox(height: 8),
          QrImageView(
            data: 'medecos://share?code=$code',
            version: QrVersions.auto,
            size: 120,
          ),
          const SizedBox(height: 8),
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 24, vertical: 14),
            decoration: BoxDecoration(
              color: AppColors.patientLight,
              borderRadius: BorderRadius.circular(14),
              border: Border.all(color: AppColors.primary),
            ),
            child: SelectableText(
              code,
              style: const TextStyle(fontSize: 26, fontWeight: FontWeight.bold, letterSpacing: 4, color: AppColors.primaryDark),
            ),
          ),
          const SizedBox(height: 12),
          Text(
            'Share this code and your PIN (${_pinCtrl.text}) with the recipient.\nExpires in $_expiryMinutes mins • Max $_maxViews views.',
            textAlign: TextAlign.center,
            style: TextStyle(color: Colors.grey.shade700, fontSize: 13),
          ),
          const SizedBox(height: 18),
          Row(
            children: [
              Expanded(
                child: OutlinedButton.icon(
                  onPressed: () {
                    Clipboard.setData(ClipboardData(text: 'MedEcos Share Code: $code | PIN: ${_pinCtrl.text}'));
                    ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Share code & PIN copied')));
                  },
                  icon: const Icon(Icons.copy),
                  label: const Text('Copy Details'),
                ),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: ElevatedButton(
                  onPressed: () => Navigator.pop(context, true),
                  child: const Text('Done'),
                ),
              ),
            ],
          ),
        ],
      );
    }

    return SingleChildScrollView(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          TextField(
            controller: _titleCtrl,
            decoration: const InputDecoration(labelText: 'Share Bundle Title'),
          ),
          const SizedBox(height: 12),
          TextField(
            controller: _recipientCtrl,
            decoration: const InputDecoration(labelText: 'Recipient Label (e.g. Dr. Rao Clinic)'),
          ),
          const SizedBox(height: 12),
          TextField(
            controller: _pinCtrl,
            keyboardType: TextInputType.number,
            maxLength: 8,
            decoration: const InputDecoration(
              labelText: 'Protection PIN (4–8 digits)',
              hintText: 'e.g. 4829',
              counterText: '',
            ),
          ),
          const SizedBox(height: 12),
          Row(
            children: [
              Expanded(
                child: DropdownButtonFormField<int>(
                  value: _expiryMinutes,
                  decoration: const InputDecoration(labelText: 'Expires In'),
                  items: const [
                    DropdownMenuItem(value: 30, child: Text('30 mins')),
                    DropdownMenuItem(value: 60, child: Text('1 hour')),
                    DropdownMenuItem(value: 1440, child: Text('24 hours')),
                    DropdownMenuItem(value: 10080, child: Text('7 days')),
                  ],
                  onChanged: (v) => setState(() => _expiryMinutes = v ?? 60),
                ),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: DropdownButtonFormField<int>(
                  value: _maxViews,
                  decoration: const InputDecoration(labelText: 'Max Views'),
                  items: const [
                    DropdownMenuItem(value: 1, child: Text('1 view')),
                    DropdownMenuItem(value: 3, child: Text('3 views')),
                    DropdownMenuItem(value: 5, child: Text('5 views')),
                    DropdownMenuItem(value: 10, child: Text('10 views')),
                  ],
                  onChanged: (v) => setState(() => _maxViews = v ?? 5),
                ),
              ),
            ],
          ),
          SwitchListTile(
            contentPadding: EdgeInsets.zero,
            title: const Text('Allow file download', style: TextStyle(fontSize: 14)),
            value: _allowDownload,
            onChanged: (v) => setState(() => _allowDownload = v),
          ),
          const SizedBox(height: 8),
          SizedBox(
            width: double.infinity,
            child: ElevatedButton.icon(
              onPressed: _submitting ? null : _createProtectedLink,
              icon: const Icon(Icons.lock),
              label: Text(_submitting ? 'Generating...' : 'Generate PIN-Protected Share Code'),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildProviderGrantTab() {
    return SingleChildScrollView(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          DropdownButtonFormField<String>(
            value: _selectedRoleFilter,
            decoration: const InputDecoration(labelText: 'Filter Verified Facility / Role'),
            items: const [
              DropdownMenuItem(value: 'All', child: Text('All Verified Providers')),
              DropdownMenuItem(value: 'Doctor', child: Text('Doctors')),
              DropdownMenuItem(value: 'Pathologist', child: Text('Pathology Labs')),
              DropdownMenuItem(value: 'Pharmacist', child: Text('Pharmacies')),
            ],
            onChanged: (val) {
              setState(() {
                _selectedRoleFilter = val ?? 'All';
                _selectedProviderId = null;
                _loadingProviders = true;
              });
              _loadProviders();
            },
          ),
          const SizedBox(height: 12),
          if (_loadingProviders)
            const Center(child: Padding(padding: EdgeInsets.all(16), child: CircularProgressIndicator()))
          else if (_providers.isEmpty)
            const Padding(
              padding: EdgeInsets.all(12),
              child: Text('No verified providers available in this category.'),
            )
          else
            DropdownButtonFormField<String>(
              value: _selectedProviderId,
              isExpanded: true,
              decoration: const InputDecoration(labelText: 'Select Verified Provider'),
              items: _providers.map<DropdownMenuItem<String>>((p) {
                return DropdownMenuItem<String>(
                  value: p['_id'].toString(),
                  child: Text('${p['username']} (${p['role']})', overflow: TextOverflow.ellipsis),
                );
              }).toList(),
              onChanged: (val) => setState(() => _selectedProviderId = val),
            ),
          const SizedBox(height: 12),
          TextField(
            controller: _purposeCtrl,
            decoration: const InputDecoration(labelText: 'Access Purpose'),
          ),
          const SizedBox(height: 12),
          DropdownButtonFormField<int>(
            value: _grantMinutes,
            decoration: const InputDecoration(labelText: 'Access Duration'),
            items: const [
              DropdownMenuItem(value: 30, child: Text('30 minutes')),
              DropdownMenuItem(value: 120, child: Text('2 hours')),
              DropdownMenuItem(value: 1440, child: Text('24 hours')),
              DropdownMenuItem(value: 10080, child: Text('7 days')),
            ],
            onChanged: (v) => setState(() => _grantMinutes = v ?? 120),
          ),
          SwitchListTile(
            contentPadding: EdgeInsets.zero,
            title: const Text('Permit Download (otherwise View-Only)', style: TextStyle(fontSize: 14)),
            value: _grantDownload,
            onChanged: (v) => setState(() => _grantDownload = v),
          ),
          const SizedBox(height: 8),
          SizedBox(
            width: double.infinity,
            child: ElevatedButton.icon(
              onPressed: _submitting ? null : _grantProviderConsent,
              icon: const Icon(Icons.verified_user),
              label: Text(_submitting ? 'Granting...' : 'Grant Scoped Access'),
            ),
          ),
        ],
      ),
    );
  }
}
