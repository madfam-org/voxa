import { CATALOGUE_SNAPSHOT } from './catalogue-snapshot';
import type { ClinicPrice } from './pricing';

/**
 * What the landing offers: prices from MADFAM's public billing catalogue, and
 * whether the Family plan can be bought online right now. Server code only.
 *
 * Both answers come from the billing service, so nothing here has to be
 * switched when a price changes or the checkout opens: a page that says
 * «Contratar» while the checkout is closed, or shows an old price, is the
 * failure this avoids. The page never waits for it: it renders what is known
 * (the committed snapshot on a fresh server) and refreshes in the background.
 */
export interface PlanOffers {
  /** Whole pesos before IVA. */
  family: { monthly: number; yearly: number | null };
  clinic: ClinicPrice;
  /** Checkout links that work now; null sends the visitor to a discovery call. */
  familyCheckout: { monthly: string | null; yearly: string | null };
  source: 'catalogue' | 'snapshot';
}

const DEFAULT_BILLING_URL = 'https://api.dhan.am';
const CHECKOUT_URL = 'https://app.dhan.am/checkout';
/** Where the checkout sends the buyer back to, paid or not: their boards. */
const AFTER_CHECKOUT_URL = 'https://voxa-app.madfam.io/app';
const REFRESH_AFTER_MS = 10 * 60 * 1000;
const RETRY_AFTER_MS = 60 * 1000;
const TIMEOUT_MS = 5_000;

const pesos = (centavos: number) => centavos / 100;

export const SNAPSHOT_OFFERS: PlanOffers = {
  family: {
    monthly: pesos(CATALOGUE_SNAPSHOT.family.monthly),
    yearly: pesos(CATALOGUE_SNAPSHOT.family.yearly),
  },
  clinic: {
    baseMonthly: pesos(CATALOGUE_SNAPSHOT.clinic.baseMonthly),
    seatMonthly: pesos(CATALOGUE_SNAPSHOT.clinic.seatMonthly),
    minSeats: CATALOGUE_SNAPSHOT.clinic.minSeats,
  },
  familyCheckout: { monthly: null, yearly: null },
  source: 'snapshot',
};

/** A price in centavos the page can show: a positive whole number of pesos or centavos. */
function amount(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? pesos(value) : null;
}

/** Voxa's prices from the catalogue's answer; null when anything is missing or odd. */
export function offersFromCatalogue(catalogue: unknown): Pick<PlanOffers, 'family' | 'clinic'> | null {
  const products = (catalogue as { products?: unknown } | null)?.products;
  if (!Array.isArray(products)) return null;
  const voxa = products.find((product) => product?.slug === 'voxa');
  const tier = (slug: string) => voxa?.tiers?.find((t: { tierSlug?: unknown }) => t?.tierSlug === slug);
  const family = tier('family');
  const clinic = tier('clinic');

  const monthly = amount(family?.prices?.MXN?.monthly);
  const baseMonthly = amount(clinic?.prices?.MXN?.monthly);
  const seatMonthly = amount(clinic?.metadata?.per_seat_mxn_centavos);
  const minSeats = clinic?.metadata?.min_seats;
  if (monthly === null || baseMonthly === null || seatMonthly === null) return null;
  if (!Number.isInteger(minSeats) || minSeats < 1) return null;
  return {
    family: { monthly, yearly: amount(family?.prices?.MXN?.yearly) },
    clinic: { baseMonthly, seatMonthly, minSeats },
  };
}

export interface OfferSource {
  /** The offers to show now. Never waits for the network. */
  current(): PlanOffers;
  /** Reads the billing service; keeps the last good answer when it fails. */
  refresh(): Promise<PlanOffers>;
}

export function createOfferSource(
  options: { billingUrl?: string; fetchImpl?: typeof fetch; now?: () => number } = {},
): OfferSource {
  const billingUrl = (options.billingUrl ?? process.env.VOXA_BILLING_URL ?? DEFAULT_BILLING_URL).replace(/\/$/, '');
  const now = options.now ?? Date.now;
  let offers = SNAPSHOT_OFFERS;
  let dueAt = 0;
  let inflight: Promise<PlanOffers> | null = null;

  async function get(path: string): Promise<{ status: number; body: unknown }> {
    const res = await (options.fetchImpl ?? fetch)(`${billingUrl}${path}`, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: 'no-store',
    });
    return { status: res.status, body: await res.json().catch(() => null) };
  }

  /** The checkout link for a plan, only when the billing service says it sells it now. */
  async function checkoutLink(plan: string): Promise<string | null> {
    const { status, body } = await get(`/v1/billing/hosted-checkout/plan?plan=${plan}`).catch(() => ({
      status: 0,
      body: null,
    }));
    const sellable = status === 200 && (body as { status?: unknown } | null)?.status === 'purchasable';
    return sellable ? `${CHECKOUT_URL}?${new URLSearchParams({ plan, return_url: AFTER_CHECKOUT_URL })}` : null;
  }

  async function read(): Promise<PlanOffers> {
    const [catalogue, monthly, yearly] = await Promise.all([
      get('/v1/billing/catalog'),
      checkoutLink('voxa_family'),
      checkoutLink('voxa_family_yearly'),
    ]);
    const prices = catalogue.status === 200 ? offersFromCatalogue(catalogue.body) : null;
    if (!prices) throw new Error(`billing catalogue unreadable (${catalogue.status})`);
    return { ...prices, familyCheckout: { monthly, yearly }, source: 'catalogue' };
  }

  function refresh(): Promise<PlanOffers> {
    inflight ??= read()
      .then((next) => {
        offers = next;
        dueAt = now() + REFRESH_AFTER_MS;
      })
      .catch((err: unknown) => {
        // A plan is never offered online on an old answer: the buttons go back
        // to the discovery call until the billing service answers again.
        offers = { ...offers, familyCheckout: { monthly: null, yearly: null } };
        dueAt = now() + RETRY_AFTER_MS;
        console.warn(`[voxa] ${(err as Error).message}; showing the last known prices`);
      })
      .then(() => {
        inflight = null;
        return offers;
      });
    return inflight;
  }

  return {
    current() {
      if (billingUrl && now() >= dueAt) void refresh();
      return offers;
    },
    refresh,
  };
}

let shared: OfferSource | null = null;

/** The offers this server shows now (one source per process). */
export function planOffers(): PlanOffers {
  shared ??= createOfferSource();
  return shared.current();
}
