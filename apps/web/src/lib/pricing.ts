// Price arithmetic and formatting for the landing. The amounts come from the
// billing catalogue (`plan-offers.ts`), before IVA; the public MXN display adds
// 16% IVA and rounds up to the peso. Institutional: an organization base plus a
// price per seat, with a minimum number of seats.
export const MXN_IVA_RATE = 0.16;

/** Institutional prices in whole pesos before IVA. */
export interface ClinicPrice {
  baseMonthly: number;
  seatMonthly: number;
  minSeats: number;
}

/** Where a plan that is not sold online sends the visitor. */
export const DISCOVERY_CALL_URL = 'https://kalya.app/madfam?product=voxa';

/**
 * IVA-inclusive consumer price: ceil(net × 1.16) to the whole peso, computed
 * in integer hundredths so a float product can never tip an exact peso up.
 */
export function withMxnIva(netMxn: number): number {
  return Math.ceil((netMxn * Math.round((1 + MXN_IVA_RATE) * 100)) / 100);
}

export function formatMxn(amount: number): string {
  return new Intl.NumberFormat('es-MX', {
    style: 'currency',
    currency: 'MXN',
    maximumFractionDigits: 0,
  }).format(amount);
}

/** Format a net catalogue price for consumer-facing MXN copy (IVA included). */
export function formatMxnGross(netMxn: number): string {
  return formatMxn(withMxnIva(netMxn));
}

/** Net monthly institutional price for a seat count (minimum seats enforced). */
export function clinicListMonthly(price: ClinicPrice, seats: number = price.minSeats): number {
  if (!Number.isInteger(seats) || seats < price.minSeats) {
    throw new RangeError(`seats must be an integer >= ${price.minSeats}`);
  }
  return price.baseMonthly + price.seatMonthly * seats;
}

/**
 * IVA-inclusive monthly institutional total. IVA is applied to the whole net
 * total and then ceiled, never to the base and seat parts separately: adding
 * separately ceiled parts overstates the total by MX$1 at some seat counts.
 */
export function clinicListMonthlyGross(price: ClinicPrice, seats: number = price.minSeats): number {
  return withMxnIva(clinicListMonthly(price, seats));
}
