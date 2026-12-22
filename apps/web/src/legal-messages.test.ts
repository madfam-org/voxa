import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

/**
 * The legal pages against what the product does. The wording is the owner's
 * ruling; this only keeps it complete: every kind of data the API stores is
 * named, the three languages carry the same sections, and the claims that would
 * be untrue cannot return.
 */
interface Section {
  title: string;
  content: string;
  subsections?: Section[];
}
interface Page {
  lastUpdated: string;
  intro: string;
  sections: Section[];
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const read = (rel: string) => readFileSync(path.join(root, rel), 'utf8');
const PAGES = ['privacy', 'terms', 'organizations'] as const;
type Legal = Record<(typeof PAGES)[number], Page>;
const legal = Object.fromEntries(
  ['es', 'en', 'fr'].map((locale) => [
    locale,
    (JSON.parse(read(`packages/i18n/messages/${locale}.json`)) as { legal: Legal }).legal,
  ]),
) as Record<'es' | 'en' | 'fr', Legal>;

const textOf = (page: Page): string =>
  [page.intro, ...page.sections.flatMap((s) => [s.title, s.content, ...(s.subsections ?? []).flatMap((x) => [x.title, x.content])])].join('\n');

/** Each table that holds something about a person, and the words of the Spanish notice that cover it. */
const STORED: Record<string, RegExp> = {
  boards: /nombres, palabras y frases/,
  board_members: /Qué cuentas pueden abrir un tablero/,
  board_invites: /Un enlace para compartir, siete días/,
  sync_events: /registros de funcionamiento/,
  activation_events: /Qué botón se pulsó y cuándo/,
  consents: /Qué permitiste o retiraste/,
  consent_events: /en qué fecha/,
  user_settings: /solo si activas la sincronización de ajustes/,
  media_assets: /fotos, grabaciones de voz y videos/,
  ws_tickets: /mantener tu sesión/,
};

describe('legal pages', () => {
  it('the privacy notice covers every table the API stores', () => {
    const tables = [...read('apps/api/src/db/schema.ts').matchAll(/pgTable\(\s*'([a-z_]+)'/g)].map((m) => m[1]!);
    assert.ok(tables.length >= 9);
    const notice = textOf(legal.es.privacy);
    for (const table of tables) {
      assert.ok(STORED[table], `${table}: say in the privacy notice what it holds, then list it here`);
      assert.match(notice, STORED[table], table);
    }
  });

  it('names the company, its address, the law and how to exercise rights', () => {
    const notice = textOf(legal.es.privacy);
    for (const needed of [
      'Innovaciones MADFAM S.A.S. de C.V.',
      'Cuernavaca, Morelos',
      'Ley Federal de Protección de Datos Personales en Posesión de los Particulares',
      'derechos ARCO',
      'privacy@madfam.io',
      'patria potestad',
    ]) {
      assert.ok(notice.includes(needed), needed);
    }
  });

  it('carries the same sections in the three languages', () => {
    for (const page of PAGES) {
      const shape = (locale: 'es' | 'en' | 'fr') => legal[locale][page].sections.map((s) => s.subsections?.length ?? 0);
      assert.deepEqual(shape('en'), shape('es'), `en ${page}`);
      assert.deepEqual(shape('fr'), shape('es'), `fr ${page}`);
    }
  });

  it('promises an organization only the measures there is evidence for', () => {
    for (const locale of ['es', 'en', 'fr'] as const) {
      assert.doesNotMatch(
        textOf(legal[locale].organizations),
        /en reposo|at rest|au repos|verificación de restauración|verified restores|vérification de restauration/,
        `${locale}: show the evidence first, then add the measure here and in the text`,
      );
    }
  });

  it('states the pending clinical review, and none of the old untrue terms', () => {
    assert.match(textOf(legal.es.terms), /ninguna especialista en lenguaje con cédula los ha revisado/);
    assert.match(textOf(legal.es.organizations), /Ninguna especialista en lenguaje con cédula ha revisado/);
    for (const locale of ['es', 'en', 'fr'] as const) {
      for (const page of PAGES) assert.doesNotMatch(textOf(legal[locale][page]), /Delaware|INAI\b/, `${locale} ${page}`);
    }
  });
});
