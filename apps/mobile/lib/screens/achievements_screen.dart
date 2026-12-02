import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../core/api_client.dart';
import '../core/json_utils.dart';
import '../core/texts.dart';

const _aBg = Color(0xFF03151D);
const _aCard = Color(0xFF092630);
const _aGreen = Color(0xFF00D875);
const _aMuted = Color(0xFF9FB5BD);
const _aBorder = Color(0xFF24515B);

class AchievementsScreen extends ConsumerStatefulWidget {
  const AchievementsScreen({super.key});

  @override
  ConsumerState<AchievementsScreen> createState() => _AchievementsScreenState();
}

class _AchievementsScreenState extends ConsumerState<AchievementsScreen> {
  late Future<Map<String, dynamic>> _future;

  @override
  void initState() {
    super.initState();
    _future = _load();
  }

  Future<Map<String, dynamic>> _load() =>
      ref.read(apiClientProvider).getMap('/captains/me/achievements');

  void _reload() => setState(() => _future = _load());

  @override
  Widget build(BuildContext context) {
    return Directionality(
      textDirection: TextDirection.rtl,
      child: Scaffold(
        backgroundColor: _aBg,
        appBar: AppBar(
          backgroundColor: _aBg,
          foregroundColor: Colors.white,
          title: const Text(
            'إنجازاتي',
            style: TextStyle(fontWeight: FontWeight.w800),
          ),
        ),
        body: FutureBuilder<Map<String, dynamic>>(
          future: _future,
          builder: (context, snapshot) {
            if (snapshot.connectionState == ConnectionState.waiting) {
              return const Center(child: CircularProgressIndicator(color: _aGreen));
            }
            if (snapshot.hasError) {
              return Center(
                child: Padding(
                  padding: const EdgeInsets.all(20),
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Text(
                        ApiClient.errorMessage(snapshot.error!),
                        textAlign: TextAlign.center,
                        style: const TextStyle(color: Colors.white70),
                      ),
                      const SizedBox(height: 12),
                      OutlinedButton(
                        onPressed: _reload,
                        child: const Text('إعادة المحاولة'),
                      ),
                    ],
                  ),
                ),
              );
            }

            final data = snapshot.data ?? const <String, dynamic>{};
            final tier = Map<String, dynamic>.from((data['tier'] as Map?) ?? const {});
            final nextTier = data['nextTier'] is Map
                ? Map<String, dynamic>.from(data['nextTier'] as Map)
                : null;
            final periods = Map<String, dynamic>.from((data['periods'] as Map?) ?? const {});
            final rating = asDouble(data['rating']);
            final totalTrips = (data['totalTrips'] as num?)?.toInt() ?? 0;
            final tripsToNext = (data['tripsToNextTier'] as num?)?.toInt();
            final progress = ((data['progressPercent'] as num?)?.toDouble() ?? 0) / 100;

            return ListView(
              padding: const EdgeInsets.all(18),
              children: [
                _card(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      const Text('المستوى الحالي', style: TextStyle(color: _aMuted, fontSize: 12)),
                      const SizedBox(height: 6),
                      Text(
                        '${tier['nameAr'] ?? 'أساسي'}',
                        style: const TextStyle(color: Colors.white, fontSize: 24, fontWeight: FontWeight.w800),
                      ),
                      const SizedBox(height: 10),
                      ClipRRect(
                        borderRadius: BorderRadius.circular(99),
                        child: LinearProgressIndicator(
                          value: progress.clamp(0, 1),
                          minHeight: 10,
                          backgroundColor: _aBorder,
                          valueColor: const AlwaysStoppedAnimation<Color>(_aGreen),
                        ),
                      ),
                      const SizedBox(height: 8),
                      Text(
                        nextTier == null
                            ? 'وصلت إلى أعلى مستوى.'
                            : 'باقي $tripsToNext رحلة للوصول إلى ${nextTier['nameAr']}',
                        style: const TextStyle(color: _aMuted, fontSize: 12),
                      ),
                    ],
                  ),
                ),
                const SizedBox(height: 12),
                Row(
                  children: [
                    Expanded(child: _metric('إجمالي الرحلات', '$totalTrips')),
                    const SizedBox(width: 10),
                    Expanded(child: _metric('التقييم', rating.toStringAsFixed(2))),
                  ],
                ),
                const SizedBox(height: 16),
                DefaultTabController(
                  length: 3,
                  child: _card(
                    padding: const EdgeInsets.fromLTRB(12, 12, 12, 14),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        const Text('ملخص الأداء', style: TextStyle(color: Colors.white, fontWeight: FontWeight.w800)),
                        const SizedBox(height: 10),
                        Container(
                          decoration: BoxDecoration(
                            color: _aBg,
                            borderRadius: BorderRadius.circular(12),
                            border: Border.all(color: _aBorder),
                          ),
                          child: const TabBar(
                            indicatorColor: _aGreen,
                            labelColor: _aGreen,
                            unselectedLabelColor: _aMuted,
                            tabs: [Tab(text: 'يوم'), Tab(text: 'أسبوع'), Tab(text: 'شهر')],
                          ),
                        ),
                        SizedBox(
                          height: 150,
                          child: TabBarView(
                            children: [
                              _period(periods['day'] as Map?),
                              _period(periods['week'] as Map?),
                              _period(periods['month'] as Map?),
                            ],
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
                const SizedBox(height: 16),
                const Text('عروض وشركاء', style: TextStyle(color: Colors.white, fontSize: 16, fontWeight: FontWeight.w800)),
                const SizedBox(height: 4),
                const Text('قريبًا — عروض حصرية للكباتن حسب المستوى.', style: TextStyle(color: _aMuted, fontSize: 12)),
                const SizedBox(height: 10),
                _offer('بطاقات هدايا', 'عروض بطاقات هدايا عند الوصول لمستويات أعلى.', Icons.card_giftcard_outlined),
                const SizedBox(height: 10),
                _offer('اشتراكات وخدمات', 'خصومات على اشتراكات وخدمات مختارة.', Icons.workspace_premium_outlined),
                const SizedBox(height: 10),
                _offer('عروض الشركاء', 'شراكات وعروض خاصة ستظهر هنا قريبًا.', Icons.handshake_outlined),
              ],
            );
          },
        ),
      ),
    );
  }

  static Widget _card({required Widget child, EdgeInsets padding = const EdgeInsets.all(16)}) {
    return Container(
      padding: padding,
      decoration: BoxDecoration(
        color: _aCard,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: _aBorder),
      ),
      child: child,
    );
  }

  static Widget _metric(String label, String value) {
    return _card(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(label, style: const TextStyle(color: _aMuted, fontSize: 12)),
          const SizedBox(height: 6),
          Text(value, style: const TextStyle(color: Colors.white, fontSize: 20, fontWeight: FontWeight.w800)),
        ],
      ),
    );
  }

  static Widget _period(Map? raw) {
    final map = Map<String, dynamic>.from(raw ?? const {});
    final earnings = asDouble(map['earnings']);
    final trips = (map['completedTrips'] as num?)?.toInt() ?? 0;
    return Padding(
      padding: const EdgeInsets.only(top: 14),
      child: Column(
        children: [
          _periodRow('صافي الأرباح', moneyLabel(earnings)),
          const SizedBox(height: 10),
          _periodRow('الرحلات المكتملة', '$trips'),
        ],
      ),
    );
  }

  static Widget _periodRow(String label, String value) {
    return Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: _aBg,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: _aBorder),
      ),
      child: Row(
        children: [
          Expanded(child: Text(label, style: const TextStyle(color: _aMuted))),
          Text(value, style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w800)),
        ],
      ),
    );
  }

  static Widget _offer(String title, String subtitle, IconData icon) {
    return Opacity(
      opacity: 0.72,
      child: _card(
        child: Row(
          children: [
            Container(
              width: 44,
              height: 44,
              decoration: BoxDecoration(
                color: _aGreen.withValues(alpha: 0.12),
                borderRadius: BorderRadius.circular(12),
              ),
              child: Icon(icon, color: _aGreen),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Expanded(
                        child: Text(title, style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w700)),
                      ),
                      Container(
                        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                        decoration: BoxDecoration(
                          borderRadius: BorderRadius.circular(99),
                          border: Border.all(color: _aBorder),
                        ),
                        child: const Text('قريبًا', style: TextStyle(color: _aMuted, fontSize: 10)),
                      ),
                    ],
                  ),
                  const SizedBox(height: 4),
                  Text(subtitle, style: const TextStyle(color: _aMuted, fontSize: 12)),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}
