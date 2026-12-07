// Customer-facing order number, shared by the order list and order details.
// Scanned-in orders have no store order number; their vendorOrderId is an
// internal placeholder ("DEFAULT_<customerId>..."), so show our order id,
// matching the web OrderCard. Shopify order names carry a leading "#", which
// the UI already prints, so strip it.
export function displayOrderNumber(id: number, vendorOrderId: string) {
  if (vendorOrderId.startsWith("DEFAULT_")) return String(id);
  const orderNumber = vendorOrderId.replace(/^#/, "");
  return orderNumber.length > 15
    ? `${orderNumber.slice(0, 15)}...`
    : orderNumber;
}
