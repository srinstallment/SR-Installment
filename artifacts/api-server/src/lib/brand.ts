export const PRODUCT_BRAND_NAME = "SR Installment";

const legacyBrandNames = new Set([
  "instashop",
  "instashop business suite",
]);

export function normalizeShopName(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) {
    return PRODUCT_BRAND_NAME;
  }

  const name = value.trim();
  return legacyBrandNames.has(name.toLowerCase()) ? PRODUCT_BRAND_NAME : name;
}

export function getShopDisplayName(
  value: unknown = process.env.SHOP_NAME,
): string {
  return normalizeShopName(value);
}
