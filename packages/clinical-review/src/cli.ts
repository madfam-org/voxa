import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { reviewSections, toCsv, toHtml } from './packet.js';

/**
 * Writes the review packet to a folder outside the repository:
 *
 *   pnpm --filter @voxa/clinical-review packet <folder>
 */
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const symbols = path.join(root, 'apps/web/public/symbols/mulberry');
const out = process.argv[2];
if (!out) {
  console.error('Usage: pnpm --filter @voxa/clinical-review packet <folder>');
  process.exit(1);
}

const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
const version = `${git('rev-parse', '--short=12', 'HEAD')}${git('status', '--porcelain') ? ' (con cambios sin guardar)' : ''}`;
const sections = reviewSections();
mkdirSync(out, { recursive: true });
writeFileSync(path.join(out, 'voxa-revision-clinica.csv'), `\uFEFF${toCsv(sections)}\n`);
writeFileSync(
  path.join(out, 'voxa-revision-clinica.html'),
  toHtml(sections, {
    version,
    picture: (file) => {
      const svg = path.join(symbols, file);
      return existsSync(svg) ? readFileSync(svg, 'utf8') : undefined;
    },
  }),
);
for (const section of sections) console.log(`${section.items.length.toString().padStart(4)}  ${section.title}`);
console.log(`Version ${version}, written to ${out}`);
