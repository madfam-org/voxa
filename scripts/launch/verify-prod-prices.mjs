// The prices and plan limits Voxa shows are the ones MADFAM's billing catalogue
// publishes. Read-only; run by the daily smoke, or by hand:
//
//   node scripts/launch/verify-prod-prices.mjs             # check production
//   node scripts/launch/verify-prod-prices.mjs --snapshot  # print the catalogue's
//                                                          # numbers for
//                                                          # catalogue-snapshot.ts
//
// It fails when the landing does not show a catalogue price, when the committed
// snapshot (what a server shows until it has read the catalogue) is out of date,
// or when a plan's limits in `packages/core/src/plans.ts` differ from the
// catalogue's metadata.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const BILLING_URL = process.env.VOXA_BILLING_URL ?? 'https://api.dhan.am';
const WEB_URL = process.env.VOXA_PROD_WEB_URL ?? 'https://voxa.madfam.io';

/** Voxa's entry of `GET /v1/billing/catalog`, reduced to what this check compares. */
export function voxaFromCatalogue(catalogue) {
  const voxa = catalogue?.products?.find((product) => product.slug === 'voxa');
  if (!voxa) throw new Error('the catalogue has no voxa product');
  const tier = (slug) => {
    const found = voxa.tiers.find((t) => t.tierSlug === slug);
    if (!found) throw new Error(`the catalogue has no voxa/${slug}`);
    return found;
  };
  const limit = (value) => (value === 'unlimited' ? null : value);
  const { family, clinic } = { family: tier('family'), clinic: tier('clinic') };
  return {
    prices: {
      family: { monthly: family.prices.MXN.monthly, yearly: family.prices.MXN.yearly },
      clinic: {
        baseMonthly: clinic.prices.MXN.monthly,
        seatMonthly: clinic.metadata.per_seat_mxn_centavos,
        minSeats: clinic.metadata.min_seats,
      },
    },
    limits: Object.fromEntries(
      ['free', 'family', 'clinic'].map((slug) => {
        const { boards, team_seats: editors } = tier(slug).metadata;
        return [slug, { boards: limit(boards), editors: limit(editors) }];
      }),
    ),
  };
}

/** Consumer price in whole pesos: IVA on the total, rounded up (as pricing.ts). */
const gross = (centavos) => Math.ceil((centavos * 116) / 10_000);

/** The three amounts the landing must show, as it writes them. */
export function shownPrices({ family, clinic }) {
  const pesos = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN', maximumFractionDigits: 0 });
  return {
    'Family, monthly': pesos.format(gross(family.monthly)),
    ...(family.yearly ? { 'Family, yearly': pesos.format(gross(family.yearly)) } : {}),
    'Institutional, minimum seats': pesos.format(
      gross(clinic.baseMonthly + clinic.seatMonthly * clinic.minSeats),
    ),
  };
}

/** The numbers in catalogue-snapshot.ts and plans.ts, read as text (plain Node, no build). */
export function committedNumbers(snapshotSource, plansSource) {
  const number = (source, pattern) => {
    const match = pattern.exec(source);
    if (!match) throw new Error(`cannot read ${pattern}`);
    return match[1] === 'null' ? null : Number(match[1]);
  };
  const field = (name) => number(snapshotSource, new RegExp(`\\b${name}:\\s*(\\d+)`));
  const plan = (name, key) => number(plansSource, new RegExp(`\\b${name}:\\s*\\{[^}]*\\b${key}:\\s*(\\d+|null)`));
  return {
    prices: {
      family: { monthly: field('monthly'), yearly: field('yearly') },
      clinic: { baseMonthly: field('baseMonthly'), seatMonthly: field('seatMonthly'), minSeats: field('minSeats') },
    },
    limits: Object.fromEntries(
      ['free', 'family', 'clinic'].map((name) => [name, { boards: plan(name, 'boards'), editors: plan(name, 'editors') }]),
    ),
  };
}

/** Everything that disagrees, one line each. */
export function disagreements({ catalogue, committed, landingHtml }) {
  const problems = [];
  const compare = (label, a, b) => {
    for (const key of Object.keys(a)) {
      if (a[key] && typeof a[key] === 'object') compare(`${label}.${key}`, a[key], b[key]);
      else if (a[key] !== b[key]) problems.push(`${label}.${key}: Voxa has ${b[key]}, the catalogue has ${a[key]}`);
    }
  };
  compare('price snapshot', catalogue.prices, committed.prices);
  compare('plan limits', catalogue.limits, committed.limits);
  // React may split text nodes with comments; the amounts themselves stay whole.
  const text = landingHtml.replaceAll('&nbsp;', ' ').replaceAll('\u00a0', ' ');
  for (const [what, price] of Object.entries(shownPrices(catalogue.prices))) {
    if (!text.includes(price.replaceAll('\u00a0', ' '))) problems.push(`the landing does not show ${price} (${what})`);
  }
  return problems;
}

async function fetchOk(url, read) {
  const res = await fetch(url, { signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  return read(res);
}

async function main() {
  const catalogue = voxaFromCatalogue(await fetchOk(`${BILLING_URL}/v1/billing/catalog`, (res) => res.json()));
  if (process.argv.includes('--snapshot')) {
    console.log(JSON.stringify({ readOn: new Date().toISOString().slice(0, 10), ...catalogue.prices }, null, 2));
    return;
  }
  const read = (rel) => readFileSync(path.join(ROOT, rel), 'utf8');
  const problems = disagreements({
    catalogue,
    committed: committedNumbers(
      read('apps/web/src/lib/catalogue-snapshot.ts'),
      read('packages/core/src/plans.ts'),
    ),
    landingHtml: await fetchOk(`${WEB_URL}/`, (res) => res.text()),
  });
  for (const problem of problems) console.error(`FAIL ${problem}`);
  if (problems.length > 0) process.exit(1);
  console.log(`OK   ${WEB_URL} shows the catalogue's prices: ${Object.values(shownPrices(catalogue.prices)).join(', ')}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(`FAIL ${err.message}`);
    process.exit(1);
  });
}
