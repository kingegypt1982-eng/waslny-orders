import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../core/api_client.dart';

const _sBg = Color(0xFF03151D);
const _sCard = Color(0xFF092630);
const _sGreen = Color(0xFF00D875);
const _sMuted = Color(0xFF9FB5BD);
const _sBorder = Color(0xFF24515B);

const _categories = <String>[
  'ACCOUNT',
  'PAYMENT',
  'TRIP',
  'WALLET',
  'SUGGESTION',
  'OTHER',
];

String supportCategoryLabel(String? category) => switch (category) {
  'ACCOUNT' => 'الحساب',
  'PAYMENT' => 'المدفوعات',
  'TRIP' => 'الرحلات',
  'WALLET' => 'المحفظة',
  'SUGGESTION' => 'اقتراح',
  'OTHER' => 'أخرى',
  _ => 'أخرى',
};

String supportStatusLabel(String? status) => switch (status) {
  'OPEN' => 'مفتوحة',
  'ANSWERED' => 'تم الرد',
  'CLOSED' => 'مغلقة',
  _ => status ?? '',
};

Color supportStatusColor(String? status) => switch (status) {
  'ANSWERED' => const Color(0xFF4FC3F7),
  'CLOSED' => _sMuted,
  _ => _sGreen,
};

String supportTime(Object? value) {
  final date = DateTime.tryParse('${value ?? ''}');
  if (date == null) return '';
  final diff = DateTime.now().difference(date.toLocal());
  if (diff.inSeconds < 60) return 'الآن';
  if (diff.inMinutes < 60) return 'منذ ${diff.inMinutes} دقيقة';
  if (diff.inHours < 24) return 'منذ ${diff.inHours} ساعة';
  if (diff.inDays < 30) return 'منذ ${diff.inDays} يوم';
  return date.toLocal().toString().split(' ').first;
}

/// List of the signed-in user's support tickets.
class SupportScreen extends ConsumerStatefulWidget {
  const SupportScreen({super.key});

  @override
  ConsumerState<SupportScreen> createState() => _SupportScreenState();
}

class _SupportScreenState extends ConsumerState<SupportScreen> {
  List<dynamic>? _items;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final data = await ref
          .read(apiClientProvider)
          .getMap('/support/tickets', query: {'limit': 50});
      final items = data['items'];
      if (mounted) {
        setState(() {
          _items = items is List ? items : const [];
          _error = null;
        });
      }
    } catch (error) {
      if (mounted) setState(() => _error = ApiClient.errorMessage(error));
    }
  }

  Future<void> _openCreate() async {
    await context.push('/support/new');
    if (mounted) await _load();
  }

  @override
  Widget build(BuildContext context) {
    return Directionality(
      textDirection: TextDirection.rtl,
      child: Scaffold(
        backgroundColor: _sBg,
        floatingActionButton: FloatingActionButton.extended(
          backgroundColor: _sGreen,
          foregroundColor: _sBg,
          onPressed: _openCreate,
          icon: const Icon(Icons.add_comment_outlined),
          label: const Text(
            'تذكرة جديدة',
            style: TextStyle(fontWeight: FontWeight.w800),
          ),
        ),
        body: SafeArea(
          child: Column(
            children: [
              _SupportHeader(
                title: 'المساعدة والدعم',
                onBack: () =>
                    context.canPop() ? context.pop() : context.go('/'),
                onRefresh: _load,
              ),
              Expanded(child: _buildBody()),
            ],
          ),
        ),
      ),
    );
  }

  Widget _buildBody() {
    final items = _items;
    if (items == null) {
      if (_error != null) {
        return _SupportError(message: _error!, onRetry: _load);
      }
      return const Center(child: CircularProgressIndicator(color: _sGreen));
    }
    if (items.isEmpty) {
      return Center(
        child: Padding(
          padding: const EdgeInsets.all(28),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              const Icon(Icons.support_agent_rounded, color: _sMuted, size: 54),
              const SizedBox(height: 14),
              const Text(
                'لا توجد تذاكر دعم بعد',
                style: TextStyle(
                  color: Colors.white,
                  fontSize: 17,
                  fontWeight: FontWeight.w800,
                ),
              ),
              const SizedBox(height: 6),
              const Text(
                'افتح تذكرة جديدة وسيرد عليك فريق الدعم في أقرب وقت.',
                textAlign: TextAlign.center,
                style: TextStyle(color: _sMuted, fontSize: 13, height: 1.5),
              ),
              const SizedBox(height: 16),
              FilledButton.icon(
                style: FilledButton.styleFrom(
                  backgroundColor: _sGreen,
                  foregroundColor: _sBg,
                ),
                onPressed: _openCreate,
                icon: const Icon(Icons.add_rounded),
                label: const Text(
                  'تذكرة جديدة',
                  style: TextStyle(fontWeight: FontWeight.w800),
                ),
              ),
            ],
          ),
        ),
      );
    }
    return RefreshIndicator(
      color: _sGreen,
      backgroundColor: _sCard,
      onRefresh: _load,
      child: ListView.separated(
        padding: const EdgeInsets.fromLTRB(16, 8, 16, 96),
        itemCount: items.length,
        separatorBuilder: (_, _) => const SizedBox(height: 10),
        itemBuilder: (context, index) {
          final item = Map<String, dynamic>.from(items[index] as Map);
          return _SupportTile(
            item: item,
            onTap: () async {
              final id = item['id']?.toString();
              if (id == null || id.isEmpty) return;
              await context.push('/support/$id');
              if (mounted) await _load();
            },
          );
        },
      ),
    );
  }
}

class _SupportTile extends StatelessWidget {
  const _SupportTile({required this.item, required this.onTap});

  final Map<String, dynamic> item;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final status = item['status']?.toString();
    final messages = item['messages'];
    final last = messages is List && messages.isNotEmpty
        ? Map<String, dynamic>.from(messages.first as Map)
        : null;
    final unread = status == 'ANSWERED';
    return Material(
      color: _sCard,
      borderRadius: BorderRadius.circular(16),
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(16),
        child: Container(
          padding: const EdgeInsets.all(14),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(16),
            border: Border.all(
              color: unread ? supportStatusColor(status) : _sBorder,
              width: unread ? 1.2 : 1,
            ),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Expanded(
                    child: Text(
                      '${item['subject'] ?? ''}',
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(
                        color: Colors.white,
                        fontSize: 14,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                  ),
                  const SizedBox(width: 8),
                  _StatusChip(status: status),
                ],
              ),
              const SizedBox(height: 6),
              Row(
                children: [
                  Text(
                    supportCategoryLabel(item['category']?.toString()),
                    style: const TextStyle(color: _sMuted, fontSize: 11),
                  ),
                  const SizedBox(width: 10),
                  Text(
                    supportTime(item['lastActivityAt'] ?? item['createdAt']),
                    style: const TextStyle(color: _sMuted, fontSize: 11),
                  ),
                ],
              ),
              if (last != null) ...[
                const SizedBox(height: 8),
                Text(
                  '${last['isAdmin'] == true ? 'الدعم: ' : ''}${last['body'] ?? ''}',
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(
                    color: _sMuted,
                    fontSize: 12,
                    height: 1.5,
                  ),
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }
}

class _StatusChip extends StatelessWidget {
  const _StatusChip({required this.status});

  final String? status;

  @override
  Widget build(BuildContext context) {
    final color = supportStatusColor(status);
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 3),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.14),
        borderRadius: BorderRadius.circular(20),
        border: Border.all(color: color),
      ),
      child: Text(
        supportStatusLabel(status),
        style: TextStyle(
          color: color,
          fontSize: 10,
          fontWeight: FontWeight.w800,
        ),
      ),
    );
  }
}

/// New-ticket form.
class SupportCreateScreen extends ConsumerStatefulWidget {
  const SupportCreateScreen({super.key});

  @override
  ConsumerState<SupportCreateScreen> createState() =>
      _SupportCreateScreenState();
}

class _SupportCreateScreenState extends ConsumerState<SupportCreateScreen> {
  final _subject = TextEditingController();
  final _body = TextEditingController();
  final _orderId = TextEditingController();
  String _category = 'ACCOUNT';
  String? _error;
  bool _sending = false;

  @override
  void dispose() {
    _subject.dispose();
    _body.dispose();
    _orderId.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    final subject = _subject.text.trim();
    final body = _body.text.trim();
    if (subject.length < 3) {
      setState(() => _error = 'اكتب موضوعًا من 3 أحرف على الأقل.');
      return;
    }
    if (subject.length > 120) {
      setState(() => _error = 'الموضوع يجب ألا يتجاوز 120 حرفًا.');
      return;
    }
    if (body.isEmpty) {
      setState(() => _error = 'اكتب رسالتك أولًا.');
      return;
    }
    if (body.length > 2000) {
      setState(() => _error = 'الرسالة يجب ألا تتجاوز 2000 حرف.');
      return;
    }
    setState(() {
      _sending = true;
      _error = null;
    });
    try {
      final ticket = await ref.read(apiClientProvider).post(
        '/support/tickets',
        data: {
          'category': _category,
          'subject': subject,
          'body': body,
          if (_orderId.text.trim().isNotEmpty) 'orderId': _orderId.text.trim(),
        },
      );
      final id = ticket['id']?.toString();
      if (!mounted) return;
      if (id == null || id.isEmpty) {
        context.go('/support');
      } else {
        context.pushReplacement('/support/$id');
      }
    } catch (error) {
      if (mounted) {
        setState(() => _error = ApiClient.errorMessage(error));
      }
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Directionality(
      textDirection: TextDirection.rtl,
      child: Scaffold(
        backgroundColor: _sBg,
        body: SafeArea(
          child: Column(
            children: [
              _SupportHeader(
                title: 'تذكرة دعم جديدة',
                onBack: () =>
                    context.canPop() ? context.pop() : context.go('/support'),
              ),
              Expanded(
                child: ListView(
                  padding: const EdgeInsets.fromLTRB(18, 8, 18, 28),
                  children: [
                    const _SupportLabel('نوع المشكلة'),
                    Wrap(
                      spacing: 8,
                      runSpacing: 8,
                      children: _categories
                          .map(
                            (value) => ChoiceChip(
                              label: Text(supportCategoryLabel(value)),
                              selected: _category == value,
                              selectedColor: _sGreen.withValues(alpha: 0.18),
                              backgroundColor: _sCard,
                              side: BorderSide(
                                color: _category == value ? _sGreen : _sBorder,
                              ),
                              labelStyle: TextStyle(
                                color: _category == value
                                    ? _sGreen
                                    : Colors.white,
                                fontWeight: FontWeight.w700,
                              ),
                              onSelected: (_) =>
                                  setState(() => _category = value),
                            ),
                          )
                          .toList(),
                    ),
                    const SizedBox(height: 20),
                    const _SupportLabel('الموضوع'),
                    _SupportField(
                      controller: _subject,
                      hint: 'مثال: خصم غير متوقع من المحفظة',
                      maxLength: 120,
                    ),
                    const SizedBox(height: 16),
                    const _SupportLabel('تفاصيل المشكلة'),
                    _SupportField(
                      controller: _body,
                      hint: 'اشرح المشكلة بالتفصيل...',
                      maxLength: 2000,
                      lines: 7,
                    ),
                    const SizedBox(height: 16),
                    const _SupportLabel('رقم الطلب (اختياري)'),
                    _SupportField(
                      controller: _orderId,
                      hint: 'مثال: ORD-1234',
                      maxLength: 40,
                    ),
                    if (_error != null) ...[
                      const SizedBox(height: 14),
                      Text(
                        _error!,
                        style: const TextStyle(
                          color: Color(0xFFFF8A80),
                          fontSize: 12,
                        ),
                      ),
                    ],
                    const SizedBox(height: 22),
                    SizedBox(
                      height: 50,
                      child: FilledButton.icon(
                        style: FilledButton.styleFrom(
                          backgroundColor: _sGreen,
                          foregroundColor: _sBg,
                          shape: RoundedRectangleBorder(
                            borderRadius: BorderRadius.circular(14),
                          ),
                        ),
                        onPressed: _sending ? null : _submit,
                        icon: _sending
                            ? const SizedBox(
                                width: 18,
                                height: 18,
                                child: CircularProgressIndicator(
                                  strokeWidth: 2,
                                  color: _sBg,
                                ),
                              )
                            : const Icon(Icons.send_rounded),
                        label: Text(
                          _sending ? 'جارٍ الإرسال...' : 'إرسال التذكرة',
                          style: const TextStyle(fontWeight: FontWeight.w800),
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// One ticket conversation: messages plus the reply composer.
class SupportConversationScreen extends ConsumerStatefulWidget {
  const SupportConversationScreen({super.key, required this.ticketId});

  final String ticketId;

  @override
  ConsumerState<SupportConversationScreen> createState() =>
      _SupportConversationScreenState();
}

class _SupportConversationScreenState
    extends ConsumerState<SupportConversationScreen> {
  final _reply = TextEditingController();
  Map<String, dynamic>? _ticket;
  String? _error;
  bool _sending = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _reply.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    try {
      final ticket = await ref
          .read(apiClientProvider)
          .getMap('/support/tickets/${widget.ticketId}');
      if (mounted) {
        setState(() {
          _ticket = ticket;
          _error = null;
        });
      }
    } catch (error) {
      if (mounted) setState(() => _error = ApiClient.errorMessage(error));
    }
  }

  Future<void> _send() async {
    final body = _reply.text.trim();
    if (body.isEmpty || _sending) return;
    if (body.length > 2000) {
      setState(() => _error = 'الرسالة يجب ألا تتجاوز 2000 حرف.');
      return;
    }
    setState(() {
      _sending = true;
      _error = null;
    });
    try {
      await ref
          .read(apiClientProvider)
          .post(
            '/support/tickets/${widget.ticketId}/messages',
            data: {'body': body},
          );
      _reply.clear();
      await _load();
    } catch (error) {
      if (mounted) setState(() => _error = ApiClient.errorMessage(error));
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final ticket = _ticket;
    final status = ticket?['status']?.toString();
    final closed = status == 'CLOSED';
    return Directionality(
      textDirection: TextDirection.rtl,
      child: Scaffold(
        backgroundColor: _sBg,
        body: SafeArea(
          child: Column(
            children: [
              _SupportHeader(
                title: ticket?['subject']?.toString() ?? 'تذكرة الدعم',
                onBack: () =>
                    context.canPop() ? context.pop() : context.go('/support'),
                trailing: status == null ? null : _StatusChip(status: status),
              ),
              if (ticket != null)
                Padding(
                  padding: const EdgeInsets.fromLTRB(18, 0, 18, 6),
                  child: Row(
                    children: [
                      Text(
                        supportCategoryLabel(ticket['category']?.toString()),
                        style: const TextStyle(color: _sMuted, fontSize: 11),
                      ),
                      const SizedBox(width: 10),
                      Text(
                        supportTime(ticket['createdAt']),
                        style: const TextStyle(color: _sMuted, fontSize: 11),
                      ),
                    ],
                  ),
                ),
              Expanded(child: _buildBody(ticket)),
              if (closed)
                Container(
                  width: double.infinity,
                  margin: const EdgeInsets.fromLTRB(16, 0, 16, 12),
                  padding: const EdgeInsets.all(12),
                  decoration: BoxDecoration(
                    color: _sCard,
                    borderRadius: BorderRadius.circular(12),
                    border: Border.all(color: _sBorder),
                  ),
                  child: const Text(
                    'هذه التذكرة مغلقة. افتح تذكرة جديدة إذا كنت تحتاج مساعدة أخرى.',
                    textAlign: TextAlign.center,
                    style: TextStyle(color: _sMuted, fontSize: 12, height: 1.5),
                  ),
                )
              else
                _buildComposer(),
            ],
          ),
        ),
      ),
    );
  }

  Widget _buildBody(Map<String, dynamic>? ticket) {
    if (ticket == null) {
      if (_error != null) {
        return _SupportError(message: _error!, onRetry: _load);
      }
      return const Center(child: CircularProgressIndicator(color: _sGreen));
    }
    final messages = ticket['messages'];
    final list = messages is List ? messages : const [];
    return ListView.builder(
      padding: const EdgeInsets.fromLTRB(16, 8, 16, 12),
      itemCount: list.length + (_error == null ? 0 : 1),
      itemBuilder: (context, index) {
        if (index == list.length) {
          return Padding(
            padding: const EdgeInsets.only(bottom: 8),
            child: Text(
              _error!,
              textAlign: TextAlign.center,
              style: const TextStyle(color: Color(0xFFFF8A80), fontSize: 12),
            ),
          );
        }
        final message = Map<String, dynamic>.from(list[index] as Map);
        return _SupportBubble(message: message);
      },
    );
  }

  Widget _buildComposer() {
    return Container(
      padding: const EdgeInsets.fromLTRB(12, 8, 12, 12),
      decoration: const BoxDecoration(
        border: Border(top: BorderSide(color: _sBorder)),
      ),
      child: Row(
        children: [
          Expanded(
            child: TextField(
              controller: _reply,
              minLines: 1,
              maxLines: 4,
              maxLength: 2000,
              style: const TextStyle(color: Colors.white),
              decoration: InputDecoration(
                counterText: '',
                hintText: 'اكتب ردك...',
                hintStyle: const TextStyle(color: _sMuted),
                filled: true,
                fillColor: _sCard,
                contentPadding: const EdgeInsets.symmetric(
                  horizontal: 14,
                  vertical: 12,
                ),
                border: OutlineInputBorder(
                  borderRadius: BorderRadius.circular(14),
                  borderSide: const BorderSide(color: _sBorder),
                ),
                enabledBorder: OutlineInputBorder(
                  borderRadius: BorderRadius.circular(14),
                  borderSide: const BorderSide(color: _sBorder),
                ),
                focusedBorder: OutlineInputBorder(
                  borderRadius: BorderRadius.circular(14),
                  borderSide: const BorderSide(color: _sGreen),
                ),
              ),
            ),
          ),
          const SizedBox(width: 8),
          IconButton.filled(
            style: IconButton.styleFrom(
              backgroundColor: _sGreen,
              foregroundColor: _sBg,
              disabledBackgroundColor: _sCard,
            ),
            onPressed: _sending ? null : _send,
            icon: _sending
                ? const SizedBox(
                    width: 18,
                    height: 18,
                    child: CircularProgressIndicator(
                      strokeWidth: 2,
                      color: _sBg,
                    ),
                  )
                : const Icon(Icons.send_rounded),
          ),
        ],
      ),
    );
  }
}

class _SupportBubble extends StatelessWidget {
  const _SupportBubble({required this.message});

  final Map<String, dynamic> message;

  @override
  Widget build(BuildContext context) {
    final isAdmin = message['isAdmin'] == true;
    final sender = message['sender'];
    final name = sender is Map
        ? '${sender['name'] ?? ''}'.trim()
        : (isAdmin ? 'فريق الدعم' : '');
    return Align(
      alignment: isAdmin ? Alignment.centerLeft : Alignment.centerRight,
      child: Container(
        constraints: const BoxConstraints(maxWidth: 320),
        margin: const EdgeInsets.only(bottom: 10),
        padding: const EdgeInsets.fromLTRB(13, 10, 13, 8),
        decoration: BoxDecoration(
          color: isAdmin ? _sCard : _sGreen.withValues(alpha: 0.16),
          borderRadius: BorderRadius.only(
            topLeft: const Radius.circular(15),
            topRight: const Radius.circular(15),
            bottomLeft: Radius.circular(isAdmin ? 4 : 15),
            bottomRight: Radius.circular(isAdmin ? 15 : 4),
          ),
          border: Border.all(
            color: isAdmin ? _sBorder : _sGreen.withValues(alpha: 0.5),
          ),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            if (name.isNotEmpty)
              Text(
                isAdmin ? 'فريق الدعم' : name,
                style: TextStyle(
                  color: isAdmin ? _sGreen : Colors.white,
                  fontSize: 10,
                  fontWeight: FontWeight.w800,
                ),
              ),
            const SizedBox(height: 3),
            Text(
              '${message['body'] ?? ''}',
              style: const TextStyle(
                color: Colors.white,
                fontSize: 13,
                height: 1.55,
              ),
            ),
            const SizedBox(height: 4),
            Align(
              alignment: AlignmentDirectional.bottomEnd,
              child: Text(
                supportTime(message['createdAt']),
                style: const TextStyle(color: _sMuted, fontSize: 9),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _SupportHeader extends StatelessWidget {
  const _SupportHeader({
    required this.title,
    required this.onBack,
    this.onRefresh,
    this.trailing,
  });

  final String title;
  final VoidCallback onBack;
  final Future<void> Function()? onRefresh;
  final Widget? trailing;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.fromLTRB(8, 10, 8, 10),
      child: Row(
        children: [
          IconButton(
            onPressed: onBack,
            icon: const Icon(Icons.arrow_back_rounded, color: Colors.white),
          ),
          Expanded(
            child: Text(
              title,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: const TextStyle(
                color: Colors.white,
                fontSize: 19,
                fontWeight: FontWeight.w800,
              ),
            ),
          ),
          if (trailing != null) ...[const SizedBox(width: 8), trailing!],
          if (onRefresh != null)
            IconButton(
              onPressed: () => onRefresh!(),
              icon: const Icon(Icons.refresh_rounded, color: _sMuted),
            ),
        ],
      ),
    );
  }
}

class _SupportLabel extends StatelessWidget {
  const _SupportLabel(this.text);

  final String text;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(bottom: 8),
    child: Text(
      text,
      style: const TextStyle(
        color: Colors.white,
        fontSize: 13,
        fontWeight: FontWeight.w800,
      ),
    ),
  );
}

class _SupportField extends StatelessWidget {
  const _SupportField({
    required this.controller,
    required this.hint,
    required this.maxLength,
    this.lines = 1,
  });

  final TextEditingController controller;
  final String hint;
  final int maxLength;
  final int lines;

  @override
  Widget build(BuildContext context) => TextField(
    controller: controller,
    minLines: lines,
    maxLines: lines,
    maxLength: maxLength,
    style: const TextStyle(color: Colors.white),
    decoration: InputDecoration(
      counterText: '',
      hintText: hint,
      hintStyle: const TextStyle(color: _sMuted),
      filled: true,
      fillColor: _sCard,
      contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 13),
      border: OutlineInputBorder(
        borderRadius: BorderRadius.circular(14),
        borderSide: const BorderSide(color: _sBorder),
      ),
      enabledBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(14),
        borderSide: const BorderSide(color: _sBorder),
      ),
      focusedBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(14),
        borderSide: const BorderSide(color: _sGreen),
      ),
    ),
  );
}

class _SupportError extends StatelessWidget {
  const _SupportError({required this.message, required this.onRetry});

  final String message;
  final Future<void> Function() onRetry;

  @override
  Widget build(BuildContext context) => Center(
    child: Padding(
      padding: const EdgeInsets.all(24),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          const Icon(Icons.cloud_off_outlined, color: _sMuted, size: 44),
          const SizedBox(height: 12),
          Text(
            message,
            textAlign: TextAlign.center,
            style: const TextStyle(color: Colors.white, fontSize: 14),
          ),
          const SizedBox(height: 16),
          ElevatedButton.icon(
            onPressed: () => onRetry(),
            style: ElevatedButton.styleFrom(
              backgroundColor: _sGreen,
              foregroundColor: _sBg,
            ),
            icon: const Icon(Icons.refresh_rounded, size: 18),
            label: const Text(
              'إعادة المحاولة',
              style: TextStyle(fontWeight: FontWeight.w800),
            ),
          ),
        ],
      ),
    ),
  );
}
