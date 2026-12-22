import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createOfferSource, offersFromCatalogue, SNAPSHOT_OFFERS } from './plan-offers';

/** The shape of `GET /v1/billing/catalog`, only the fields read here. */
const catalogue = ({ familyMonthly = 21000, minSeats = 4 }: { familyMonthly?: unknown; minSeats?: unknown } = {}) => ({
  products: [
    { slug: 'other', tiers: [] },
    {
      slug: 'voxa',
      tiers: [
        { tierSlug: 'free', prices: {} },
        { tierSlug: 'family', prices: { MXN: { monthly: familyMonthly, yearly: 210000 } } },
        {
          tierSlug: 'clinic',
          prices: { MXN: { monthly: 150000, yearly: null } },
          metadata: { per_seat_mxn_centavos: 35000, min_seats: minSeats },
        },
      ],
    },
  ],
});

function billing(answers: { catalogue?: unknown; plans?: Record<string, unknown>; down?: boolean }) {
  const calls: string[] = [];
  const fetchImpl = (async (input: string | URL | Request) => {
    const url = new URL(String(input));
    calls.push(url.pathname + url.search);
    if (answers.down) throw new Error('network down');
    if (url.pathname === '/v1/billing/catalog') return Response.json(answers.catalogue);
    const plan = answers.plans?.[url.searchParams.get('plan') ?? ''];
    return plan
      ? Response.json(plan)
      : Response.json({ success: false, error: { code: 'HOSTED_CHECKOUT_DISABLED' } }, { status: 404 });
  }) as typeof fetch;
  return { fetchImpl, calls };
}

const URL_ = 'https://billing.example';

describe('plan offers', () => {
  it('reads prices in pesos from the catalogue', () => {
    assert.deepEqual(offersFromCatalogue(catalogue()), {
      family: { monthly: 210, yearly: 2100 },
      clinic: { baseMonthly: 1500, seatMonthly: 350, minSeats: 4 },
    });
  });

  it('refuses a catalogue it cannot read whole, rather than showing half of it', () => {
    for (const bad of [
      null,
      [],
      {},
      { products: [] },
      { products: [{ slug: 'voxa' }] },
      catalogue({ familyMonthly: 0 }),
      catalogue({ familyMonthly: '210' }),
      catalogue({ minSeats: 0 }),
      catalogue({ minSeats: null }),
    ]) {
      assert.equal(offersFromCatalogue(bad), null, JSON.stringify(bad));
    }
  });

  it('answers at once with the snapshot, then with the catalogue', async () => {
    const { fetchImpl } = billing({ catalogue: catalogue() });
    const source = createOfferSource({ billingUrl: URL_, fetchImpl });
    assert.equal(source.current(), SNAPSHOT_OFFERS);
    await source.refresh();
    assert.equal(source.current().source, 'catalogue');
    assert.equal(source.current().family.monthly, 210);
  });

  it('offers the checkout only for a plan the billing service sells now', async () => {
    const closed = createOfferSource({ billingUrl: URL_, ...billing({ catalogue: catalogue() }) });
    assert.deepEqual((await closed.refresh()).familyCheckout, { monthly: null, yearly: null });

    const plans = {
      voxa_family: { status: 'purchasable', planId: 'voxa_family' },
      voxa_family_yearly: { status: 'not_sellable', planId: 'voxa_family_yearly' },
    };
    const open = createOfferSource({ billingUrl: URL_, ...billing({ catalogue: catalogue(), plans }) });
    assert.deepEqual((await open.refresh()).familyCheckout, {
      // Paid or not, the buyer comes back to their boards.
      monthly:
        'https://app.dhan.am/checkout?plan=voxa_family&return_url=https%3A%2F%2Fvoxa-app.madfam.io%2Fapp',
      yearly: null,
    });
  });

  it('keeps the last prices when billing stops answering, and stops selling online', async () => {
    const answers: Parameters<typeof billing>[0] = {
      catalogue: catalogue(),
      plans: { voxa_family: { status: 'purchasable' }, voxa_family_yearly: { status: 'purchasable' } },
    };
    const { fetchImpl } = billing(answers);
    const source = createOfferSource({ billingUrl: URL_, fetchImpl });
    assert.ok((await source.refresh()).familyCheckout.monthly);
    answers.down = true;
    const after = await source.refresh();
    assert.equal(after.family.monthly, 210);
    assert.deepEqual(after.familyCheckout, { monthly: null, yearly: null });
  });

  it('asks again only when the last answer is old, and once at a time', async () => {
    let clock = 0;
    const { fetchImpl, calls } = billing({ catalogue: catalogue() });
    const source = createOfferSource({ billingUrl: URL_, fetchImpl, now: () => clock });
    source.current();
    source.current();
    await source.refresh();
    assert.equal(calls.length, 3);
    source.current();
    assert.equal(calls.length, 3);
    clock += 11 * 60 * 1000;
    source.current();
    assert.equal(calls.length, 6);
    await source.refresh();
  });
});
