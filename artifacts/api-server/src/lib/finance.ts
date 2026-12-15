export function cleanPlanName(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}

export function normalizePlanCnic(value: string): string | null {
  const trimmed = value.trim();
  if (!/^[0-9]{5}-?[0-9]{7}-?[0-9]$/.test(trimmed)) return null;
  const digits = trimmed.replace(/-/g, "");
  if (!/^[0-9]{13}$/.test(digits)) return null;
  return `${digits.slice(0, 5)}-${digits.slice(5, 12)}-${digits.slice(12)}`;
}

export function calculateFinancedAmounts(
  originalPrice: number,
  advanceAmount: number,
  profitPercent: number | null | undefined,
) {
  const remainingCents = Math.round(originalPrice * 100) - Math.round(advanceAmount * 100);
  const profitCents = Math.round(remainingCents * (profitPercent ?? 0) / 100);
  return {
    remainingCents,
    profitCents,
    principalCents: remainingCents + profitCents,
  };
}
