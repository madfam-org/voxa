// The daily price check itself (plain Node, `pnpm test:guards`): it must read
// this repository's files and notice every kind of disagreement.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { committedNumbers, disagreements, shownPrices, voxaFromCatalogue } from './verify-prod-prices.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (rel) => readFileSync(path.join(ROOT, rel), 'utf8');
const committed = committedNumbers(read('apps/web/src/lib/catalogue-snapshot.ts'), read('packages/core/src/plans.ts'));

const answer = (over = {}) => ({
  products: [
    {
      slug: 'voxa',
      tiers: [
        { tierSlug: 'free', prices: {}, metadata: { boards: 1, team_seats: 1 } },
        { tierSlug: 'family', prices: { MXN: { monthly: 19900, yearly: 189900 } }, metadata: { boards: 10, team_seats: 3 } },
        {
          tierSlug: 'clinic',
          prices: { MXN: { monthly: 149900, yearly: null } },
          metadata: { boards: 'unlimited', team_seats: 'unlimited', per_seat_mxn_centavos: 34900, min_seats: 3, ...over },
        },
      ],
    },
  ],
});

describe('the daily price check', () => {
  it("reads this repository's snapshot and plan table", () => {
    assert.ok(committed.prices.family.monthly > 0);
    assert.ok(committed.prices.clinic.minSeats >= 1);
    assert.equal(committed.limits.free.boards, 1);
    assert.equal(committed.limits.clinic.boards, null);
  });

  it('writes amounts as the landing does: IVA on the whole total, rounded up', () => {
    const shown = Object.values(shownPrices(voxaFromCatalogue(answer()).prices));
    assert.deepEqual(shown.map((price) => price.replace(/\D/g, '')), ['231', '2203', '2954']);
  });

  it('names what disagrees: the snapshot, a limit, the page', () => {
    const catalogue = voxaFromCatalogue(answer({ per_seat_mxn_centavos: 40000, team_seats: 20 }));
    const same = voxaFromCatalogue(answer());
    const problems = disagreements({ catalogue, committed: same, landingHtml: '<p>$231</p><p>$2,203</p><p>$2,954</p>' });
    assert.equal(problems.length, 3);
    assert.match(problems[0], /price snapshot\.clinic\.seatMonthly: Voxa has 34900, the catalogue has 40000/);
    assert.match(problems[1], /plan limits\.clinic\.editors/);
    assert.match(problems[2], /the landing does not show/);
    assert.deepEqual(
      disagreements({ catalogue: same, committed: same, landingHtml: '<b>$231</b> $2,203 <i>$2,954</i>' }),
      [],
    );
  });

  it('fails loudly when the catalogue has no Voxa plan', () => {
    assert.throws(() => voxaFromCatalogue({ products: [] }), /no voxa product/);
    assert.throws(() => voxaFromCatalogue({ products: [{ slug: 'voxa', tiers: [] }] }), /no voxa\/family/);
  });
});
