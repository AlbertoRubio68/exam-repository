/** Returns whether an exam price requires a current entitlement. */
export function requiresEntitlement(
  priceCents: number | null | undefined,
): boolean {
  return priceCents !== 0;
}
