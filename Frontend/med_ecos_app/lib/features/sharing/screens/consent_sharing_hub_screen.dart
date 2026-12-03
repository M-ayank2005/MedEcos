import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:intl/intl.dart';
import '../../../core/theme/app_colors.dart';
import '../../../core/widgets/medecos_loader.dart';
import '../services/consent_share_service.dart';
import 'protected_share_viewer_screen.dart';

class ConsentSharingHubScreen extends StatefulWidget {
  const ConsentSharingHubScreen({super.key});

  @override
  State<ConsentSharingHubScreen> createState() => _ConsentSharingHubScreenState();
}

class _ConsentSharingHubScreenState extends State<ConsentSharingHubScreen> with SingleTickerProviderStateMixin {
  final ConsentShareService _service = ConsentShareService();
  late TabController _tabController;

  List<dynamic> _consents = [];
  List<dynamic> _shares = [];
  List<dynamic> _auditLogs = [];
  bool _loading = true;

  @override
  void initState() {
    super.initState();
    _tabController = TabController(length: 3, vsync: this);
    _loadAll();
  }

  @override
  void dispose() {
    _tabController.dispose();
    super.dispose();
  }

  Future<void> _loadAll() async {
    setState(() => _loading = true);
    try {
      final results = await Future.wait([
        _service.getMyConsents().catchError((_) => <dynamic>[]),
        _service.getMyShareLinks().catchError((_) => <dynamic>[]),
        _service.getMyAuditLogs().catchError((_) => <dynamic>[]),
      ]);
      if (mounted) {
        setState(() {
          _consents = results[0];
          _shares = results[1];
          _auditLogs = results[2];
          _loading = false;
        });
      }
    } catch (_) {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _respond(String grantId, String decision) async {
    try {
      await _service.respondToConsent(grantId: grantId, decision: decision, durationMinutes: 120);
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(decision == 'APPROVE' ? 'Access approved for 2 hours' : 'Request rejected')),
        );
        _loadAll();
      }
    } catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
    }
  }

  Future<void> _revokeGrant(String grantId) async {
    try {
      await _service.revokeConsent(grantId);
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Consent revoked immediately')));
        _loadAll();
      }
    } catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
    }
  }

  Future<void> _revokeShare(String shareId) async {
    try {
      await _service.revokeShareLink(shareId);
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Share link revoked')));
        _loadAll();
      }
    } catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
    }
  }

  Color _statusColor(String status) {
    switch (status) {
      case 'ACTIVE':
        return AppColors.success;
      case 'PENDING':
        return AppColors.warning;
      case 'REVOKED':
      case 'REJECTED':
        return AppColors.error;
      default:
        return Colors.grey;
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: const Color(0xFFF8FAFC),
      appBar: AppBar(
        title: const Text('Protected Sharing & Consent', style: TextStyle(fontWeight: FontWeight.bold)),
        backgroundColor: Colors.white,
        elevation: 0.5,
        actions: [
          IconButton(
            icon: const Icon(Icons.qr_code_scanner, color: AppColors.primary),
            tooltip: 'Open Protected Share Code',
            onPressed: () {
              Navigator.push(
                context,
                MaterialPageRoute(builder: (_) => const ProtectedShareViewerScreen()),
              );
            },
          ),
          IconButton(
            icon: const Icon(Icons.refresh, color: AppColors.primary),
            onPressed: _loadAll,
          ),
        ],
        bottom: TabBar(
          controller: _tabController,
          labelColor: AppColors.primary,
          unselectedLabelColor: Colors.grey,
          indicatorColor: AppColors.primary,
          tabs: const [
            Tab(text: 'Consent Grants'),
            Tab(text: 'PIN Share Links'),
            Tab(text: 'Access Audit'),
          ],
        ),
      ),
      body: _loading
          ? const Center(child: MedEcosLoader())
          : TabBarView(
              controller: _tabController,
              children: [
                _buildConsentsTab(),
                _buildSharesTab(),
                _buildAuditTab(),
              ],
            ),
    );
  }

  Widget _buildConsentsTab() {
    if (_consents.isEmpty) {
      return const Center(
        child: Padding(
          padding: EdgeInsets.all(24),
          child: Text(
            'No consent requests or active grants yet.\nWhen a doctor, lab, or pharmacy requests your records, you can approve, restrict, or revoke them here.',
            textAlign: TextAlign.center,
            style: TextStyle(color: AppColors.textSecondary),
          ),
        ),
      );
    }

    return RefreshIndicator(
      onRefresh: _loadAll,
      child: ListView.builder(
        padding: const EdgeInsets.all(16),
        itemCount: _consents.length,
        itemBuilder: (ctx, i) {
          final g = _consents[i];
          final grantee = g['granteeId'] as Map<String, dynamic>?;
          final name = grantee?['username'] ?? 'Provider';
          final role = g['granteeRole'] ?? grantee?['role'] ?? '';
          final status = (g['status'] ?? 'PENDING').toString();
          final scopes = (g['scopes'] as List<dynamic>?)?.join(', ') ?? '';
          final expiresAt = g['expiresAt'] != null ? DateTime.tryParse(g['expiresAt'].toString()) : null;

          return Card(
            margin: const EdgeInsets.only(bottom: 12),
            shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Expanded(
                        child: Text('$name ($role)', style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 16)),
                      ),
                      Container(
                        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                        decoration: BoxDecoration(
                          color: _statusColor(status).withOpacity(0.12),
                          borderRadius: BorderRadius.circular(20),
                        ),
                        child: Text(status, style: TextStyle(color: _statusColor(status), fontWeight: FontWeight.bold, fontSize: 12)),
                      ),
                    ],
                  ),
                  const SizedBox(height: 6),
                  Text('Purpose: ${g['purpose'] ?? ''}', style: const TextStyle(fontSize: 13)),
                  const SizedBox(height: 4),
                  Text('Scopes: $scopes', style: TextStyle(fontSize: 12, color: Colors.grey.shade700)),
                  if (expiresAt != null)
                    Text(
                      'Expires: ${DateFormat.yMMMd().add_jm().format(expiresAt.toLocal())}',
                      style: TextStyle(fontSize: 12, color: Colors.grey.shade600),
                    ),
                  if (status == 'PENDING') ...[
                    const SizedBox(height: 12),
                    Row(
                      children: [
                        Expanded(
                          child: ElevatedButton(
                            onPressed: () => _respond(g['_id'], 'APPROVE'),
                            child: const Text('Approve (2h)'),
                          ),
                        ),
                        const SizedBox(width: 10),
                        Expanded(
                          child: OutlinedButton(
                            onPressed: () => _respond(g['_id'], 'REJECT'),
                            style: OutlinedButton.styleFrom(foregroundColor: AppColors.error),
                            child: const Text('Reject'),
                          ),
                        ),
                      ],
                    ),
                  ],
                  if (status == 'ACTIVE') ...[
                    const SizedBox(height: 10),
                    Align(
                      alignment: Alignment.centerRight,
                      child: TextButton.icon(
                        onPressed: () => _revokeGrant(g['_id']),
                        icon: const Icon(Icons.block, color: AppColors.error, size: 18),
                        label: const Text('Revoke Access Now', style: TextStyle(color: AppColors.error)),
                      ),
                    ),
                  ],
                ],
              ),
            ),
          );
        },
      ),
    );
  }

  Widget _buildSharesTab() {
    if (_shares.isEmpty) {
      return const Center(
        child: Padding(
          padding: EdgeInsets.all(24),
          child: Text(
            'No protected share links created yet.\nOpen any folder in Health Vault and tap Share on a document to generate a PIN-protected share code.',
            textAlign: TextAlign.center,
            style: TextStyle(color: AppColors.textSecondary),
          ),
        ),
      );
    }

    return RefreshIndicator(
      onRefresh: _loadAll,
      child: ListView.builder(
        padding: const EdgeInsets.all(16),
        itemCount: _shares.length,
        itemBuilder: (ctx, i) {
          final s = _shares[i];
          final code = s['shortCode'] ?? '';
          final isRevoked = s['isRevoked'] == true;
          final expiresAt = s['expiresAt'] != null ? DateTime.tryParse(s['expiresAt'].toString()) : null;
          final isExpired = expiresAt != null && expiresAt.isBefore(DateTime.now());
          final views = '${s['viewCount'] ?? 0}/${s['maxViews'] ?? 5}';

          return Card(
            margin: const EdgeInsets.only(bottom: 12),
            shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
            child: ListTile(
              contentPadding: const EdgeInsets.all(16),
              title: Row(
                children: [
                  Expanded(child: Text(s['title'] ?? 'Share Bundle', style: const TextStyle(fontWeight: FontWeight.bold))),
                  Chip(
                    label: Text(isRevoked ? 'Revoked' : (isExpired ? 'Expired' : 'Active')),
                    backgroundColor: (isRevoked || isExpired) ? Colors.red.shade50 : Colors.green.shade50,
                  ),
                ],
              ),
              subtitle: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  const SizedBox(height: 6),
                  Text('Code: $code • Views: $views • ${s['allowDownload'] == true ? 'Downloadable' : 'View-Only'}'),
                  if (expiresAt != null)
                    Text('Expires: ${DateFormat.yMMMd().add_jm().format(expiresAt.toLocal())}', style: const TextStyle(fontSize: 12)),
                  const SizedBox(height: 8),
                  Row(
                    children: [
                      TextButton.icon(
                        onPressed: () {
                          Clipboard.setData(ClipboardData(text: code));
                          ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('Code $code copied')));
                        },
                        icon: const Icon(Icons.copy, size: 16),
                        label: const Text('Copy Code'),
                      ),
                      if (!isRevoked && !isExpired)
                        TextButton.icon(
                          onPressed: () => _revokeShare(s['_id']),
                          icon: const Icon(Icons.block, size: 16, color: AppColors.error),
                          label: const Text('Revoke', style: TextStyle(color: AppColors.error)),
                        ),
                    ],
                  ),
                ],
              ),
            ),
          );
        },
      ),
    );
  }

  Widget _buildAuditTab() {
    if (_auditLogs.isEmpty) {
      return const Center(
        child: Text('No record access activity logged yet.', style: TextStyle(color: AppColors.textSecondary)),
      );
    }

    return RefreshIndicator(
      onRefresh: _loadAll,
      child: ListView.builder(
        padding: const EdgeInsets.all(16),
        itemCount: _auditLogs.length,
        itemBuilder: (ctx, i) {
          final log = _auditLogs[i];
          final ts = log['createdAt'] != null ? DateTime.tryParse(log['createdAt'].toString()) : null;
          final action = (log['action'] ?? '').toString().replaceAll('_', ' ');
          return Card(
            margin: const EdgeInsets.only(bottom: 10),
            shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
            child: ListTile(
              leading: CircleAvatar(
                backgroundColor: AppColors.patientLight,
                child: const Icon(Icons.history_edu, color: AppColors.primary, size: 20),
              ),
              title: Text(action, style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 14)),
              subtitle: Text(
                'By: ${log['actorName'] ?? 'System'} (${log['actorRole'] ?? ''})'
                '${ts != null ? '\n${DateFormat.yMMMd().add_jm().format(ts.toLocal())}' : ''}',
                style: const TextStyle(fontSize: 12),
              ),
              isThreeLine: ts != null,
            ),
          );
        },
      ),
    );
  }
}
