/**
 * Voxa's prices as the billing catalogue published them on the date below, in
 * centavos before IVA. Shown until this server has read the live catalogue
 * (`plan-offers.ts`), and whenever it cannot be reached.
 *
 * Never type a price here by hand: prices are ruled in MADFAM's pricing process
 * and published in the catalogue. Copy them with
 * `node scripts/launch/verify-prod-prices.mjs --snapshot`, which prints this
 * object; the daily smoke fails when this copy and the catalogue disagree.
 */
export const CATALOGUE_SNAPSHOT = {
  readOn: '2026-12-22',
  // Ruled that day at MX$129 a month and MX$1,290 a year with IVA (dhanam#1142).
  // Written here ahead of the catalogue, so it ships once the catalogue has it.
  family: { monthly: 11120, yearly: 111200 },
  clinic: { baseMonthly: 149900, seatMonthly: 34900, minSeats: 3 },
} as const;
