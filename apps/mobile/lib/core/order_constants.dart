/// Categories where the captain buys the goods and pays out of pocket, so the
/// pickup confirmation must carry the purchase invoice photo.
///
/// This is the single mobile-side source of truth. Keep in sync with
/// `apps/api/src/orders/orders.constants.ts`.
const Set<String> invoiceRequiredCategories = {'PURCHASES', 'FOOD'};

bool requiresInvoicePhoto(String? category) =>
    category != null && invoiceRequiredCategories.contains(category);
