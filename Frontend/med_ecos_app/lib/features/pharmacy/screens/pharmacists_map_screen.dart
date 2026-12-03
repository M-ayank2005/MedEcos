import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:geolocator/geolocator.dart';
import 'package:http/http.dart' as http;
import 'package:latlong2/latlong.dart';
import '../../../core/theme/app_colors.dart';
import '../../../core/utils/constants.dart';

class PharmacistsMapScreen extends StatefulWidget {
  final String? initialMedicineQuery;
  const PharmacistsMapScreen({super.key, this.initialMedicineQuery});

  @override
  State<PharmacistsMapScreen> createState() => _PharmacistsMapScreenState();
}

class _PharmacistsMapScreenState extends State<PharmacistsMapScreen> {
  final MapController _mapController = MapController();
  final TextEditingController _medicineCtrl = TextEditingController();

  LatLng _centre = const LatLng(26.8467, 80.9462);
  List<dynamic> _pharmacies = [];
  bool _loading = true;

  @override
  void initState() {
    super.initState();
    if (widget.initialMedicineQuery != null) {
      _medicineCtrl.text = widget.initialMedicineQuery!;
    }
    _locateAndLoad();
  }

  @override
  void dispose() {
    _medicineCtrl.dispose();
    super.dispose();
  }

  Future<void> _locateAndLoad() async {
    try {
      final enabled = await Geolocator.isLocationServiceEnabled();
      if (enabled) {
        var perm = await Geolocator.checkPermission();
        if (perm == LocationPermission.denied) {
          perm = await Geolocator.requestPermission();
        }
        if (perm == LocationPermission.whileInUse || perm == LocationPermission.always) {
          final pos = await Geolocator.getCurrentPosition();
          if (mounted) {
            _centre = LatLng(pos.latitude, pos.longitude);
            _mapController.move(_centre, 13.5);
          }
        }
      }
    } catch (_) {}
    await _loadPharmacies();
  }

  Future<void> _loadPharmacies() async {
    setState(() => _loading = true);
    try {
      final params = <String, String>{
        'role': 'Pharmacist',
        'lat': _centre.latitude.toString(),
        'lng': _centre.longitude.toString(),
      };
      if (_medicineCtrl.text.trim().isNotEmpty) {
        params['medicine'] = _medicineCtrl.text.trim();
      }
      final uri = Uri.parse('${AppConstants.apiBaseUrl}/api/public/facilities').replace(queryParameters: params);
      final res = await http.get(uri);
      if (res.statusCode == 200 && mounted) {
        setState(() {
          _pharmacies = jsonDecode(res.body) as List<dynamic>;
          _loading = false;
        });
        return;
      }
    } catch (_) {}
    if (mounted) setState(() => _loading = false);
  }

  @override
  Widget build(BuildContext context) {
    final markers = <Marker>[];
    for (final p in _pharmacies) {
      final loc = p['location'];
      if (loc is Map && loc['lat'] != null && loc['lng'] != null) {
        final hasStock = p['hasRequestedMedicine'] == true;
        markers.add(
          Marker(
            point: LatLng((loc['lat'] as num).toDouble(), (loc['lng'] as num).toDouble()),
            width: 44,
            height: 44,
            child: Tooltip(
              message: p['username'] ?? 'Pharmacy',
              child: Container(
                decoration: BoxDecoration(
                  color: hasStock ? AppColors.success : AppColors.pharmaPrimary,
                  shape: BoxShape.circle,
                  border: Border.all(color: Colors.white, width: 2),
                ),
                child: const Icon(Icons.local_pharmacy, color: Colors.white, size: 22),
              ),
            ),
          ),
        );
      }
    }

    return Scaffold(
      appBar: AppBar(
        title: const Text('Nearby Pharmacies & Stock'),
      ),
      body: Column(
        children: [
          Padding(
            padding: const EdgeInsets.all(12),
            child: Row(
              children: [
                Expanded(
                  child: TextField(
                    controller: _medicineCtrl,
                    decoration: InputDecoration(
                      hintText: 'Check medicine stock (e.g. Paracetamol)',
                      prefixIcon: const Icon(Icons.medication, color: AppColors.pharmaPrimary),
                      isDense: true,
                      border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)),
                    ),
                    onSubmitted: (_) => _loadPharmacies(),
                  ),
                ),
                const SizedBox(width: 8),
                ElevatedButton(
                  style: ElevatedButton.styleFrom(
                    backgroundColor: AppColors.pharmaPrimary,
                    padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
                  ),
                  onPressed: _loadPharmacies,
                  child: const Text('Search'),
                ),
              ],
            ),
          ),
          SizedBox(
            height: 240,
            child: FlutterMap(
              mapController: _mapController,
              options: MapOptions(initialCenter: _centre, initialZoom: 13.0),
              children: [
                TileLayer(
                  urlTemplate: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
                  userAgentPackageName: 'com.medecos.app',
                ),
                MarkerLayer(markers: markers),
              ],
            ),
          ),
          Expanded(
            child: _loading
                ? const Center(child: CircularProgressIndicator())
                : _pharmacies.isEmpty
                    ? const Center(child: Text('No verified pharmacies found nearby.'))
                    : ListView.builder(
                        padding: const EdgeInsets.all(12),
                        itemCount: _pharmacies.length,
                        itemBuilder: (ctx, i) {
                          final p = _pharmacies[i];
                          final dist = p['distanceKm'];
                          final matched = (p['matchedMedicines'] as List<dynamic>?) ?? [];
                          return Card(
                            margin: const EdgeInsets.only(bottom: 10),
                            shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
                            child: Padding(
                              padding: const EdgeInsets.all(14),
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Row(
                                    children: [
                                      CircleAvatar(
                                        backgroundColor: AppColors.pharmaLight,
                                        child: const Icon(Icons.local_pharmacy, color: AppColors.pharmaPrimary),
                                      ),
                                      const SizedBox(width: 12),
                                      Expanded(
                                        child: Column(
                                          crossAxisAlignment: CrossAxisAlignment.start,
                                          children: [
                                            Text(p['username'] ?? 'Pharmacy', style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 15)),
                                            Text(
                                              p['address'] ?? 'Verified Local Pharmacy',
                                              style: const TextStyle(fontSize: 12, color: AppColors.textSecondary),
                                            ),
                                          ],
                                        ),
                                      ),
                                      if (dist != null)
                                        Chip(label: Text('$dist km', style: const TextStyle(fontSize: 11))),
                                    ],
                                  ),
                                  if (_medicineCtrl.text.trim().isNotEmpty) ...[
                                    const SizedBox(height: 8),
                                    if (matched.isNotEmpty)
                                      Wrap(
                                        spacing: 8,
                                        runSpacing: 6,
                                        children: matched
                                            .map((m) => Chip(
                                                  backgroundColor: Colors.green.shade50,
                                                  label: Text(
                                                    '${m['medicineName']} • ${m['quantity']} left • ₹${m['price']}',
                                                    style: TextStyle(color: Colors.green.shade900, fontSize: 12, fontWeight: FontWeight.w600),
                                                  ),
                                                ))
                                            .toList(),
                                      )
                                    else
                                      const Text(
                                        'Searched medicine not currently in stock here',
                                        style: TextStyle(fontSize: 12, color: Colors.orange),
                                      ),
                                  ],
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
