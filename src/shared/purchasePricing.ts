export function purchasePriceWarningRequired(
  purchaseRate: string,
  sellingPrice: string
): boolean {
  if (!purchaseRate.trim() || !sellingPrice.trim()) return false;
  const purchase = Number(purchaseRate);
  const selling = Number(sellingPrice);
  return Number.isFinite(purchase) && Number.isFinite(selling) && purchase > selling;
}

export function canProceedWithPurchasePricing(
  purchaseRate: string,
  sellingPrice: string,
  acknowledged: boolean
): boolean {
  return !purchasePriceWarningRequired(purchaseRate, sellingPrice) || acknowledged;
}
