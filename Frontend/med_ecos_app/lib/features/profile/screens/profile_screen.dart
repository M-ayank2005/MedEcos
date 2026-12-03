import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';
import '../../../core/theme/app_colors.dart';
import '../../auth/login_screen.dart';
import '../../../core/widgets/location_picker_screen.dart';
import 'package:latlong2/latlong.dart';
import 'package:geolocator/geolocator.dart';
import '../../../core/utils/constants.dart';
import '../../../core/services/api_service.dart';
import '../../support/screens/contact_us_screen.dart';
import '../widgets/patient_health_card_dialog.dart';
import '../../../core/widgets/medecos_loader.dart';

class ProfileScreen extends StatefulWidget {
  const ProfileScreen({super.key});

  @override
  State<ProfileScreen> createState() => _ProfileScreenState();
}

class _ProfileScreenState extends State<ProfileScreen> {
  Map<String, dynamic>? _profile;
  bool _loading = true;
  final TextEditingController _abhaController = TextEditingController();
  final TextEditingController _mobileController = TextEditingController();
  final TextEditingController _allergiesController = TextEditingController();
  final TextEditingController _addressController = TextEditingController();
  final TextEditingController _latController = TextEditingController();
  final TextEditingController _lngController = TextEditingController();
  String _bloodGroup = 'Unknown';
  bool _isLocating = false;

  String _morningTime = '08:00 AM';
  String _afternoonTime = '01:00 PM';
  String _eveningTime = '05:00 PM';
  String _nightTime = '09:00 PM';

  @override
  void initState() {
    super.initState();
    _fetchProfile();
  }

  Future<void> _fetchProfile() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      final token = prefs.getString('jwt_token') ?? '';
      final res = await http.get(
        Uri.parse('${AppConstants.apiBaseUrl}/api/auth/me'),
        headers: {'Authorization': 'Bearer $token'},
      );
      if (res.statusCode == 200) {
        if (mounted) {
          setState(() {
            _profile = jsonDecode(res.body);
            _abhaController.text = _profile?['abhaId'] ?? '';
            _mobileController.text = _profile?['mobileNumber'] ?? '';
            final rawAllergies = _profile?['allergies'];
            if (rawAllergies is List) {
              _allergiesController.text = rawAllergies.join(', ');
            }
            final bg = _profile?['bloodGroup']?.toString() ?? '';
            if (bg.isNotEmpty) _bloodGroup = bg;
            _addressController.text = _profile?['address'] ?? '';
            if (_profile?['location'] != null) {
              _latController.text = _profile!['location']['lat']?.toString() ?? '';
              _lngController.text = _profile!['location']['lng']?.toString() ?? '';
            }
            final routine = _profile?['routine'];
            if (routine != null) {
              _morningTime = routine['morning'] ?? '08:00 AM';
              _afternoonTime = routine['afternoon'] ?? '01:00 PM';
              _eveningTime = routine['evening'] ?? '05:00 PM';
              _nightTime = routine['night'] ?? '09:00 PM';
            }
            _loading = false;
          });
        }
      } else {
        throw Exception('Failed to load profile');
      }
    } catch (e) {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _updateProfile() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      final token = prefs.getString('jwt_token') ?? '';
      final res = await http.put(
        Uri.parse('${AppConstants.apiBaseUrl}/api/auth/profile'),
        headers: {'Authorization': 'Bearer $token', 'Content-Type': 'application/json'},
        body: jsonEncode({
          'abhaId': _abhaController.text.trim(),
          'mobileNumber': _mobileController.text.trim(),
          'bloodGroup': _bloodGroup,
          'allergies': _allergiesController.text
              .split(',')
              .map((s) => s.trim())
              .where((s) => s.isNotEmpty)
              .toList(),
          'address': _addressController.text,
          'location': {
            'lat': double.tryParse(_latController.text) ?? 0.0,
            'lng': double.tryParse(_lngController.text) ?? 0.0,
          },
          'routine': {
            'morning': _morningTime,
            'afternoon': _afternoonTime,
            'evening': _eveningTime,
            'night': _nightTime,
          }
        }),
      );
      if (res.statusCode == 200) {
        if (mounted) ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Profile & ABHA ID updated successfully!'), backgroundColor: AppColors.success));
      } else {
        final err = jsonDecode(res.body)['message'] ?? 'Failed to update';
        if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('Error: $err'), backgroundColor: AppColors.error));
      }
    } catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('Error: $e'), backgroundColor: AppColors.error));
    }
  }

  Future<void> _detectLocation() async {
    setState(() => _isLocating = true);
    try {
      Position position = await Geolocator.getCurrentPosition();
      setState(() {
        _latController.text = position.latitude.toString();
        _lngController.text = position.longitude.toString();
      });
    } catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('Could not get location: $e')));
    } finally {
      setState(() => _isLocating = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_loading) return const Scaffold(body: Center(child: MedEcosLoader()));
    
    final p = _profile ?? {};
    final name = p['username'] ?? 'Patient User';

    return Scaffold(
      appBar: AppBar(title: const Text('Patient Profile')),
      body: SingleChildScrollView(
        padding: const EdgeInsets.all(24.0),
        child: Column(
          children: [
            const CircleAvatar(
              radius: 50,
              backgroundColor: AppColors.primary,
              child: Icon(Icons.person, size: 50, color: Colors.white),
            ),
            const SizedBox(height: 24),
            Text(name, style: const TextStyle(fontSize: 24, fontWeight: FontWeight.bold)),
            const SizedBox(height: 8),
            Text('Age: ${p['age'] ?? 'N/A'} • Gender: ${p['gender'] ?? 'N/A'}', style: const TextStyle(fontSize: 16, color: AppColors.textSecondary)),
            const SizedBox(height: 12),
            OutlinedButton.icon(
              onPressed: () {
                showDialog(
                  context: context,
                  builder: (_) => PatientHealthCardDialog(
                    username: name,
                    patientId: p['_id']?.toString() ?? '',
                    abhaId: _abhaController.text.trim(),
                    bloodGroup: _bloodGroup,
                    allergies: _allergiesController.text
                        .split(',')
                        .map((s) => s.trim())
                        .where((s) => s.isNotEmpty)
                        .toList(),
                  ),
                );
              },
              icon: const Icon(Icons.qr_code_2, color: AppColors.primary),
              label: const Text('View My Health QR Card', style: TextStyle(color: AppColors.primary, fontWeight: FontWeight.bold)),
            ),
            const SizedBox(height: 24),
            const Align(alignment: Alignment.centerLeft, child: Text('Emergency & Clinical Profile', style: TextStyle(fontSize: 18, fontWeight: FontWeight.bold))),
            const SizedBox(height: 12),
            Row(
              children: [
                Expanded(
                  child: TextField(
                    controller: _mobileController,
                    keyboardType: TextInputType.phone,
                    decoration: InputDecoration(
                      labelText: 'Mobile Number',
                      border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)),
                    ),
                  ),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: DropdownButtonFormField<String>(
                    value: _bloodGroup,
                    decoration: InputDecoration(
                      labelText: 'Blood Group',
                      border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)),
                    ),
                    items: ['Unknown', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-']
                        .map((bg) => DropdownMenuItem(value: bg, child: Text(bg)))
                        .toList(),
                    onChanged: (val) => setState(() => _bloodGroup = val ?? 'Unknown'),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 12),
            TextField(
              controller: _allergiesController,
              decoration: InputDecoration(
                labelText: 'Documented Allergies (comma-separated)',
                hintText: 'e.g. Penicillin, Sulfa, Peanuts',
                prefixIcon: const Icon(Icons.warning_amber_rounded, color: Colors.orange),
                border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)),
              ),
            ),
            const SizedBox(height: 24),
            const Align(alignment: Alignment.centerLeft, child: Text('ABDM / ABHA Linkage', style: TextStyle(fontSize: 18, fontWeight: FontWeight.bold))),
            const SizedBox(height: 12),
            TextField(
              controller: _abhaController,
              decoration: InputDecoration(
                labelText: 'Ayushman Bharat Health Account (ABHA ID)',
                hintText: 'e.g. 1234-5678-9012-3456 or user@abdm',
                prefixIcon: const Icon(Icons.badge_outlined, color: AppColors.primary),
                border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)),
                helperText: 'Link or update your ABHA ID to sync prescriptions across India',
              ),
            ),
            const SizedBox(height: 24),
            const SizedBox(height: 32),
            const Align(alignment: Alignment.centerLeft, child: Text('Daily Routine Timings', style: TextStyle(fontSize: 18, fontWeight: FontWeight.bold))),
            const SizedBox(height: 16),
            _buildTimeSelector('Morning / Breakfast', _morningTime, (t) => setState(() => _morningTime = t)),
            _buildTimeSelector('Afternoon / Lunch', _afternoonTime, (t) => setState(() => _afternoonTime = t)),
            _buildTimeSelector('Evening / Snacks', _eveningTime, (t) => setState(() => _eveningTime = t)),
            _buildTimeSelector('Night / Dinner', _nightTime, (t) => setState(() => _nightTime = t)),
            const SizedBox(height: 24),
            const Align(alignment: Alignment.centerLeft, child: Text('Location & Address', style: TextStyle(fontSize: 18, fontWeight: FontWeight.bold))),
            const SizedBox(height: 16),
            TextField(
              controller: _addressController,
              decoration: const InputDecoration(labelText: 'Address', border: OutlineInputBorder()),
            ),
            const SizedBox(height: 16),
            Row(
              children: [
                Expanded(child: TextField(controller: _latController, decoration: const InputDecoration(labelText: 'Latitude', border: OutlineInputBorder()))),
                const SizedBox(width: 16),
                Expanded(child: TextField(controller: _lngController, decoration: const InputDecoration(labelText: 'Longitude', border: OutlineInputBorder()))),
              ],
            ),
            const SizedBox(height: 8),
            Row(
              children: [
                Expanded(
                  child: OutlinedButton.icon(
                    onPressed: _isLocating ? null : _detectLocation,
                    icon: _isLocating
                        ? const MedEcosLoader(size: 20)
                        : const Icon(Icons.my_location),
                    label: Text(_isLocating ? 'Detecting...' : 'Use My Location'),
                  ),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: OutlinedButton.icon(
                    onPressed: () async {
                      LatLng? current;
                      if (_latController.text.isNotEmpty && _lngController.text.isNotEmpty) {
                        current = LatLng(double.parse(_latController.text), double.parse(_lngController.text));
                      }
                      final LatLng? picked = await Navigator.push(
                        context,
                        MaterialPageRoute(builder: (_) => LocationPickerScreen(initialLocation: current)),
                      );
                      if (picked != null) {
                        setState(() {
                          _latController.text = picked.latitude.toString();
                          _lngController.text = picked.longitude.toString();
                        });
                      }
                    },
                    icon: const Icon(Icons.map),
                    label: const Text('Choose from Map'),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 24),
            ElevatedButton(
              onPressed: _updateProfile,
              child: const Text('Save Profile'),
            ),
            const SizedBox(height: 36),
            OutlinedButton.icon(
              onPressed: () {
                Navigator.of(context).push(
                  MaterialPageRoute(builder: (_) => const ContactUsScreen()),
                );
              },
              icon: const Icon(Icons.help_outline, color: AppColors.primary),
              label: const Text('Contact Us & FAQs', style: TextStyle(color: AppColors.primary, fontWeight: FontWeight.bold)),
              style: OutlinedButton.styleFrom(
                side: const BorderSide(color: AppColors.primary),
                padding: const EdgeInsets.symmetric(vertical: 12),
              ),
            ),
            const SizedBox(height: 16),
            ElevatedButton.icon(
              onPressed: () async {
                final prefs = await SharedPreferences.getInstance();
                final refreshToken = prefs.getString('refresh_token');
                if (refreshToken != null && refreshToken.isNotEmpty) {
                  try {
                    await http.post(
                      Uri.parse('${AppConstants.apiBaseUrl}/api/auth/logout'),
                      headers: {'Content-Type': 'application/json'},
                      body: jsonEncode({'refreshToken': refreshToken}),
                    );
                  } catch (_) {}
                }
                ApiService().clearCache();
                await prefs.clear();
                if (context.mounted) {
                  Navigator.of(context).pushAndRemoveUntil(
                    MaterialPageRoute(builder: (_) => const LoginScreen()),
                    (route) => false,
                  );
                }
              },
              icon: const Icon(Icons.logout),
              label: const Text('Logout'),
              style: ElevatedButton.styleFrom(backgroundColor: Colors.red, foregroundColor: Colors.white),
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildTimeSelector(String label, String time, Function(String) onSelect) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 12.0),
      child: Row(
        mainAxisAlignment: MainAxisAlignment.spaceBetween,
        children: [
          Text(label, style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w500)),
          TextButton.icon(
            onPressed: () async {
              final parsed = TimeOfDay(
                hour: int.parse(time.split(':')[0]) + (time.contains('PM') && time.split(':')[0] != '12' ? 12 : 0),
                minute: int.parse(time.split(':')[1].split(' ')[0]),
              );
              final picked = await showTimePicker(context: context, initialTime: parsed);
              if (picked != null) {
                if (mounted) {
                  final formatted = picked.format(context);
                  onSelect(formatted);
                }
              }
            },
            icon: const Icon(Icons.access_time, size: 18),
            label: Text(time),
          ),
        ],
      ),
    );
  }
}
