import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';
import '../../../core/theme/app_colors.dart';
import '../services/consent_share_service.dart';

class ProtectedShareViewerScreen extends StatefulWidget {
  final String? initialCode;
  const ProtectedShareViewerScreen({super.key, this.initialCode});

  @override
  State<ProtectedShareViewerScreen> createState() => _ProtectedShareViewerScreenState();
}

class _ProtectedShareViewerScreenState extends State<ProtectedShareViewerScreen> {
  final ConsentShareService _service = ConsentShareService();
  final _codeCtrl = TextEditingController();
  final _pinCtrl = TextEditingController();
  final _viewerNameCtrl = TextEditingController();

  bool _loading = false;
  Map<String, dynamic>? _unlockedData;
  String? _error;

  @override
  void initState() {
    super.initState();
    if (widget.initialCode != null) {
      _codeCtrl.text = widget.initialCode!;
    }
  }

  @override
  void dispose() {
    _codeCtrl.dispose();
    _pinCtrl.dispose();
    _viewerNameCtrl.dispose();
    super.dispose();
  }

  Future<void> _unlock() async {
    if (_codeCtrl.text.trim().isEmpty || _pinCtrl.text.trim().isEmpty) {
      setState(() => _error = 'Enter both Share Code and PIN');
      return;
    }
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final res = await _service.unlockShareLink(
        codeOrToken: _codeCtrl.text.trim(),
        pin: _pinCtrl.text.trim(),
        viewerName: _viewerNameCtrl.text.trim().isEmpty ? 'Clinic Viewer' : _viewerNameCtrl.text.trim(),
      );
      if (mounted) {
        setState(() {
          _unlockedData = res;
          _loading = false;
        });
      }
    } catch (e) {
      if (mounted) {
        setState(() {
          _error = e.toString().replaceFirst('Exception: ', '');
          _loading = false;
        });
      }
    }
  }

  Future<void> _openSharedItem(String itemType, String itemId) async {
    try {
      final res = await _service.getSharedItemAccess(
        codeOrToken: _codeCtrl.text.trim(),
        itemType: itemType,
        itemId: itemId,
        viewToken: _unlockedData!['viewToken'] as String,
      );
      final url = res['accessUrl'] as String?;
      if (url != null && url.isNotEmpty) {
        final uri = Uri.parse(url);
        if (await canLaunchUrl(uri)) {
          await launchUrl(uri, mode: LaunchMode.externalApplication);
          return;
        }
      }
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Item verified (preview URL unavailable in this mode)')),
        );
      }
    } catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: const Color(0xFFF8FAFC),
      appBar: AppBar(
        title: const Text('Protected Share Viewer', style: TextStyle(fontWeight: FontWeight.bold)),
        backgroundColor: Colors.white,
        elevation: 0.5,
      ),
      body: Padding(
        padding: const EdgeInsets.all(20),
        child: _unlockedData == null ? _buildUnlockForm() : _buildUnlockedItems(),
      ),
    );
  }

  Widget _buildUnlockForm() {
    return Center(
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 440),
        child: Card(
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(20)),
          child: Padding(
            padding: const EdgeInsets.all(24),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                const Icon(Icons.lock_open, size: 48, color: AppColors.primary),
                const SizedBox(height: 12),
                const Text(
                  'Unlock Shared Medical Records',
                  textAlign: TextAlign.center,
                  style: TextStyle(fontSize: 18, fontWeight: FontWeight.bold),
                ),
                const SizedBox(height: 16),
                TextField(
                  controller: _codeCtrl,
                  textCapitalization: TextCapitalization.characters,
                  decoration: const InputDecoration(labelText: 'Share Code', hintText: 'e.g. A7K9M2XP'),
                ),
                const SizedBox(height: 12),
                TextField(
                  controller: _pinCtrl,
                  obscureText: true,
                  keyboardType: TextInputType.number,
                  decoration: const InputDecoration(labelText: 'Protection PIN'),
                ),
                const SizedBox(height: 12),
                TextField(
                  controller: _viewerNameCtrl,
                  decoration: const InputDecoration(labelText: 'Your Name / Clinic (Logged in Audit)'),
                ),
                if (_error != null) ...[
                  const SizedBox(height: 12),
                  Text(_error!, style: const TextStyle(color: AppColors.error, fontSize: 13)),
                ],
                const SizedBox(height: 18),
                ElevatedButton(
                  onPressed: _loading ? null : _unlock,
                  child: Text(_loading ? 'Unlocking...' : 'Verify PIN & View Records'),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  Widget _buildUnlockedItems() {
    final items = _unlockedData!['items'] as Map<String, dynamic>? ?? {};
    final docs = (items['documents'] as List<dynamic>?) ?? [];
    final prescriptions = (items['prescriptions'] as List<dynamic>?) ?? [];
    final labOrders = (items['labOrders'] as List<dynamic>?) ?? [];

    return ListView(
      children: [
        Card(
          color: AppColors.patientLight,
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
          child: ListTile(
            leading: const Icon(Icons.verified_user, color: AppColors.primary),
            title: Text(_unlockedData!['title'] ?? 'Shared Records', style: const TextStyle(fontWeight: FontWeight.bold)),
            subtitle: Text('Remaining Views: ${_unlockedData!['remainingViews']} • ${_unlockedData!['allowDownload'] == true ? 'Download Allowed' : 'View-Only'}'),
          ),
        ),
        const SizedBox(height: 16),
        if (docs.isNotEmpty) ...[
          const Text('Health Vault Documents', style: TextStyle(fontWeight: FontWeight.bold, fontSize: 16)),
          const SizedBox(height: 8),
          ...docs.map((d) => Card(
                child: ListTile(
                  leading: Icon(d['fileType'] == 'pdf' ? Icons.picture_as_pdf : Icons.image, color: AppColors.primary),
                  title: Text(d['title'] ?? 'Document'),
                  subtitle: Text(d['category'] ?? ''),
                  trailing: const Icon(Icons.open_in_new),
                  onTap: () => _openSharedItem('document', d['_id'].toString()),
                ),
              )),
        ],
        if (labOrders.isNotEmpty) ...[
          const SizedBox(height: 12),
          const Text('Lab Reports', style: TextStyle(fontWeight: FontWeight.bold, fontSize: 16)),
          const SizedBox(height: 8),
          ...labOrders.map((l) => Card(
                child: ListTile(
                  leading: const Icon(Icons.biotech, color: Colors.teal),
                  title: Text(l['testName'] ?? 'Lab Report'),
                  subtitle: Text('Status: ${l['status'] ?? ''}'),
                  trailing: const Icon(Icons.open_in_new),
                  onTap: () => _openSharedItem('lab', l['_id'].toString()),
                ),
              )),
        ],
        if (prescriptions.isNotEmpty) ...[
          const SizedBox(height: 12),
          const Text('Prescriptions', style: TextStyle(fontWeight: FontWeight.bold, fontSize: 16)),
          const SizedBox(height: 8),
          ...prescriptions.map((p) => Card(
                child: ListTile(
                  leading: const Icon(Icons.receipt_long, color: Colors.indigo),
                  title: Text(p['diagnosis'] ?? 'Prescription'),
                  subtitle: Text('By ${p['doctorName'] ?? 'Doctor'}'),
                ),
              )),
        ],
      ],
    );
  }
}
