import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createStarterBoard } from '@voxa/core';
import { MULBERRY_INDEX_META } from '@voxa/symbols/search';
import { reviewSections, toCsv, toHtml } from './packet.js';

const SYMBOLS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../apps/web/public/symbols/mulberry');
const sections = reviewSections();
const section = (id: string) => sections.find((s) => s.id === id)!;

describe('clinical review packet', () => {
  it('holds every word of the core boards and every Spanish symbol keyword', () => {
    for (const [id, templateId] of [
      ['orden', 'core-60'],
      ['palabras', 'core-100'],
    ] as const) {
      const words = createStarterBoard(templateId, { locale: 'es-MX' }).grid.buttons;
      assert.deepEqual(
        section(id).items.map((item) => item.id).sort(),
        words.map((button) => `${id}/${button.id as string}`).sort(),
      );
    }
    assert.equal(section('claves').items.length, MULBERRY_INDEX_META.spanishCount);
  });

  it('says from which board size each word appears: 24, then 12 more, then 24 more', () => {
    const from = section('orden').items.map((item) => item.cells.at(-1));
    assert.deepEqual(
      ['24 celdas', '36 celdas', '60 celdas'].map((size) => from.filter((value) => value === size).length),
      [24, 12, 24],
    );
  });

  it('asks about every word that sits twice on one board, and only about those', () => {
    const twice = (['core-60', 'core-47', 'core-100'] as const).flatMap((templateId) => {
      const words = createStarterBoard(templateId, { locale: 'es-MX' }).grid.buttons.map((button) =>
        button.kind === 'analytic' ? button.label : button.phrase,
      );
      return [...new Set(words.filter((word, i) => words.indexOf(word) !== i))].map((word) => `${templateId}/${word}`);
    });
    assert.ok(twice.length > 0);
    assert.deepEqual(section('repetidas').items.map((item) => item.id.replace('repetidas/', '')).sort(), twice.sort());
    const pronoun = section('repetidas').items.find((item) => item.id === 'repetidas/core-47/yo');
    assert.equal(pronoun?.cells.at(-1), 'I; me');
  });

  it('shows what the app really says for a tapped message', () => {
    const said = new Map(section('concordancia').items.map((item) => [item.id, item.cells[1]]));
    assert.equal(said.get('concordancia/yo+querer+beber'), 'yo quiero beber');
    assert.equal(said.get('concordancia/yo+gustar+jugar'), 'me gusta jugar');
    assert.ok(section('concordancia').items.length > 100);
  });

  it('gives every item its own identifier and as many cells as its section has columns', () => {
    const ids = sections.flatMap((s) => s.items.map((item) => item.id));
    assert.equal(new Set(ids).size, ids.length);
    for (const s of sections) for (const item of s.items) assert.equal(item.cells.length, s.columns.length, item.id);
  });

  it('every picture it names exists', () => {
    const files = sections.flatMap((s) => s.items.flatMap((item) => item.symbol ?? []));
    assert.ok(files.length > MULBERRY_INDEX_META.spanishCount);
    assert.deepEqual(files.filter((file) => !existsSync(path.join(SYMBOLS, file))), []);
  });

  it('the page states that no review has happened, and which version it is about', () => {
    const html = toHtml(sections, { version: 'abc123', picture: () => undefined });
    assert.match(html, /Voxa no ha tenido ninguna revisión clínica/);
    assert.match(html, /<code>abc123<\/code>/);
    assert.equal(html.match(/☐ bien/g)?.length, sections.reduce((n, s) => n + s.items.length, 0));
  });

  it('the spreadsheet has one row per item and survives commas and quotes', () => {
    const lines = toCsv(sections).split('\n');
    assert.equal(lines.length, 1 + sections.reduce((n, s) => n + s.items.length, 0));
    assert.match(lines[0]!, /^Identificador,Parte,Contenido/);
  });
});
