import { SPANISH_CONTINUATIONS } from '@voxa/ai';
import { CORE_GRID_SIZES, createStarterBoard, type Board, type BoardButton } from '@voxa/core';
import { MULBERRY_INDEX } from '@voxa/symbols/search';
import { applySpanishAgreement } from '@voxa/vocabulary';

/**
 * Everything in Voxa a credentialed speech-language pathologist has to review
 * before anyone may say it was reviewed (ruling R89), read from the code that
 * ships, so the packet is what communicators actually get.
 *
 * Each item carries its own identifier: a decision written next to it can be
 * found again in the code, and `docs/launch/SLP_SIGNOFF.md` says where.
 */
export interface ReviewItem {
  id: string;
  /** One value per column of its section. */
  cells: string[];
  /** Mulberry file of the picture shown with the item, when it has one. */
  symbol?: string;
}

export interface ReviewSection {
  id: string;
  title: string;
  /** What to look for. */
  guide: string;
  columns: string[];
  /** The section shows pictures. */
  pictures: boolean;
  items: ReviewItem[];
}

const PART_OF_SPEECH: Record<string, string> = {
  pronoun: 'pronombre',
  verb: 'verbo',
  noun: 'sustantivo',
  adjective: 'adjetivo',
  preposition: 'preposición o adverbio',
  social: 'social',
};

/** The persons the agreement rules cover, as a communicator taps them. */
const SUBJECTS = ['yo', 'tú', 'ella', 'nosotros', 'ellos'] as const;

/** Messages that exercise each rule beyond the plain verb table. */
const SAMPLE_MESSAGES: readonly string[][] = [
  ['yo', 'querer', 'beber'],
  ['yo', 'no', 'querer', 'comer'],
  ['yo', 'querer', 'más'],
  ['yo', 'gustar', 'jugar'],
  ['a mí', 'gustar', 'música'],
  ['ella', 'estar', 'cansado'],
  ['nosotros', 'estar', 'feliz'],
  ['ellos', 'estar', 'triste'],
  ['tú', 'ir', 'casa'],
  ['yo', 'tener', 'hambre'],
  ['yo', 'sentir', 'mal'],
  ['tú', 'ayudar', 'yo'],
];

const word = (button: BoardButton) => (button.kind === 'analytic' ? button.label : button.phrase);
const spoken = (button: BoardButton) => (button.kind === 'analytic' ? button.speechText : button.phrase);

const symbolFile = (button: BoardButton) => button.symbolUrl?.split('/symbols/mulberry/')[1];

function byPlace(board: Board): BoardButton[] {
  return [...board.grid.buttons].sort(
    (a, b) => a.position.row - b.position.row || a.position.column - b.position.column,
  );
}

const spanishBoard = (templateId: 'core-24' | 'core-36' | 'core-60' | 'core-47' | 'core-100') =>
  createStarterBoard(templateId, { locale: 'es-MX' });

/** The nested 24/36/60 boards: where each word sits, and from which size. */
function coreOrder(): ReviewSection {
  const sizeOf = new Map<string, number>();
  for (const { templateId, cells } of [...CORE_GRID_SIZES].reverse()) {
    for (const button of spanishBoard(templateId).grid.buttons) sizeOf.set(button.id as string, cells);
  }
  return {
    id: 'orden',
    title: 'Orden de los tableros núcleo de 24, 36 y 60 celdas',
    guide:
      'Las tres medidas son un solo plan motor: al crecer, ninguna palabra cambia de lugar. Revisa si la palabra debe estar, si aparece en la medida correcta y si su lugar ayuda. Mover una palabra cambia el plan motor de quien ya lo aprendió, así que lo ideal es decidirlo ahora.',
    columns: ['Fila', 'Columna', 'Palabra', 'Se oye', 'Tipo (color)', 'Desde'],
    pictures: true,
    items: byPlace(spanishBoard('core-60')).map((button) => ({
      id: `orden/${button.id as string}`,
      cells: [
        String(button.position.row + 1),
        String(button.position.column + 1),
        word(button),
        spoken(button),
        PART_OF_SPEECH[button.partOfSpeech ?? ''] ?? '',
        `${sizeOf.get(button.id as string)} celdas`,
      ],
      symbol: symbolFile(button),
    })),
  };
}

/** The words of Núcleo 47 and Núcleo 100. */
function coreWords(): ReviewSection {
  const in47 = new Set(spanishBoard('core-47').grid.buttons.map((button) => button.id as string));
  return {
    id: 'palabras',
    title: 'Palabras de Núcleo 47 y Núcleo 100',
    guide:
      'Revisa que cada palabra sea la que se usa en México, que el dibujo muestre lo que la palabra nombra y que lo que se oye sea natural. Un botón sin dibujo es preferible a un dibujo que confunde.',
    columns: ['Palabra', 'Se oye', 'Tipo (color)', 'Tablero'],
    pictures: true,
    items: byPlace(spanishBoard('core-100')).map((button) => ({
      id: `palabras/${button.id as string}`,
      cells: [
        word(button),
        spoken(button),
        PART_OF_SPEECH[button.partOfSpeech ?? ''] ?? '',
        in47.has(button.id as string) ? 'Núcleo 47 y 100' : 'Núcleo 100',
      ],
      symbol: symbolFile(button),
    })),
  };
}

/** Words that sit on more than one button of the same board, with the English word behind each. */
function repeatedWords(): ReviewSection {
  const boards = [
    ['core-60', 'Núcleo 60'],
    ['core-47', 'Núcleo 47'],
    ['core-100', 'Núcleo 100'],
  ] as const;
  const items = boards.flatMap(([templateId, name]) => {
    const english = new Map(
      createStarterBoard(templateId, { locale: 'en-US' }).grid.buttons.map((button) => [button.id, word(button)]),
    );
    const places = new Map<string, BoardButton[]>();
    for (const button of byPlace(spanishBoard(templateId))) {
      places.set(word(button), [...(places.get(word(button)) ?? []), button]);
    }
    return [...places]
      .filter(([, buttons]) => buttons.length > 1)
      .map(([label, buttons]) => ({
        id: `repetidas/${templateId}/${label}`,
        cells: [
          label,
          name,
          buttons.map((b) => `fila ${b.position.row + 1}, columna ${b.position.column + 1}`).join('; '),
          buttons.map((b) => english.get(b.id) ?? '').join('; '),
        ],
      }));
  });
  return {
    id: 'repetidas',
    title: 'Palabras que aparecen dos veces en un tablero',
    guide:
      'Cada botón traduce una palabra distinta del tablero en inglés, y a veces las dos traducciones coinciden. Decide si el segundo botón se queda, si debe decir otra cosa o si ese lugar sirve mejor a otra palabra. Cambiarlo cambia el plan motor de quien ya lo aprendió.',
    columns: ['Palabra', 'Tablero', 'Dónde está', 'En inglés'],
    pictures: false,
    items,
  };
}

/** What a tapped message becomes: every core verb in every person, then whole messages. */
function agreement(): ReviewSection {
  const board = spanishBoard('core-100');
  const tagged = (tag: string) =>
    new Set(board.grid.buttons.filter((button) => button.partOfSpeech === tag).map((button) => word(button)));
  const [verbs, adjectives] = [tagged('verb'), tagged('adjective')];
  const say = (tapped: readonly string[]) =>
    applySpanishAgreement(tapped, {
      isVerb: (token) => verbs.has(token),
      isAdjective: (token) => adjectives.has(token),
    }).words.join(' ');
  const messages = [
    ...[...verbs].flatMap((verb) => SUBJECTS.map((subject) => [subject, verb])),
    ...SAMPLE_MESSAGES,
  ];
  return {
    id: 'concordancia',
    title: 'Concordancia: de lo que se toca a lo que se oye',
    guide:
      'Voxa conjuga en presente mientras la persona arma el mensaje. Ella puede ver y oír las palabras tal como las tocó con «Forma base». Revisa que el resultado sea correcto y natural, y que no diga más de lo que la persona quiso decir.',
    columns: ['Se toca', 'Se lee y se oye'],
    pictures: false,
    items: messages.map((tapped) => ({
      id: `concordancia/${tapped.join('+')}`,
      cells: [tapped.join(' · '), say(tapped)],
    })),
  };
}

function suggestions(): ReviewSection {
  const { continuations, endings } = SPANISH_CONTINUATIONS;
  return {
    id: 'sugerencias',
    title: 'Sugerencias de palabras',
    guide:
      'Con permiso, Voxa sugiere hasta tres continuaciones según la última palabra. Las claves van sin acentos. Revisa que ninguna ponga en boca de la persona algo que no quiso decir, y qué falta.',
    columns: ['Después de', 'Sugiere, en este orden'],
    pictures: false,
    items: [
      ...Object.entries(continuations).map(([after, next]) => ({
        id: `sugerencias/${after}`,
        cells: [after, next.join(', ')],
      })),
      { id: 'sugerencias/*', cells: ['(cualquier palabra)', endings.join(', ')] },
    ],
  };
}

function symbolKeywords(): ReviewSection {
  return {
    id: 'claves',
    title: 'Palabras clave en español de los símbolos',
    guide:
      'Son las palabras con las que se encuentra cada dibujo al buscar en español. Revisa que correspondan al dibujo y se usen en México. Los demás símbolos del conjunto se encuentran por su nombre en inglés o francés.',
    columns: ['Palabras clave'],
    pictures: true,
    items: MULBERRY_INDEX.filter((entry) => entry.es.length > 0).map((entry) => ({
      id: `claves/${entry.slug}`,
      cells: [entry.es.join(', ')],
      symbol: entry.file,
    })),
  };
}

export function reviewSections(): ReviewSection[] {
  return [coreOrder(), coreWords(), repeatedWords(), agreement(), suggestions(), symbolKeywords()];
}

const csvCell = (value: string) => (/[",\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value);

/** One row per item, for a reviewer who prefers a spreadsheet. */
export function toCsv(sections: readonly ReviewSection[]): string {
  const rows = sections.flatMap((section) =>
    section.items.map((item) => [
      item.id,
      section.title,
      item.cells.map((cell, i) => (cell ? `${section.columns[i]}: ${cell}` : '')).filter(Boolean).join(' | '),
      '',
      '',
    ]),
  );
  return [['Identificador', 'Parte', 'Contenido', 'Decisión (bien / cambiar / quitar)', 'Nota'], ...rows]
    .map((row) => row.map(csvCell).join(','))
    .join('\n');
}

const escapeHtml = (value: string) =>
  value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

export interface PacketOptions {
  /** Commit the packet was built from: a decision is about this version. */
  version: string;
  /** SVG source of a Mulberry file; undefined leaves the picture out. */
  picture: (file: string) => string | undefined;
}

/** A self-contained page to print or fill in by hand. */
export function toHtml(sections: readonly ReviewSection[], { version, picture }: PacketOptions): string {
  const image = (file: string | undefined) => {
    const svg = file ? picture(file) : undefined;
    return svg ? `<img alt="" src="data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}">` : '<span class="none">sin dibujo</span>';
  };
  const body = sections.map(
    (section, index) => `
<section>
<h2>${index + 1}. ${escapeHtml(section.title)}</h2>
<p>${escapeHtml(section.guide)}</p>
<table>
<thead><tr>${section.pictures ? '<th>Dibujo</th>' : ''}${section.columns.map((c) => `<th>${escapeHtml(c)}</th>`).join('')}<th>Decisión</th><th class="note">Nota</th></tr></thead>
<tbody>
${section.items
  .map(
    (item) =>
      `<tr id="${escapeHtml(item.id)}">${section.pictures ? `<td>${image(item.symbol)}</td>` : ''}${item.cells
        .map((cell) => `<td>${escapeHtml(cell)}</td>`)
        .join('')}<td class="choice">☐ bien<br>☐ cambiar<br>☐ quitar</td><td></td></tr>`,
  )
  .join('\n')}
</tbody>
</table>
</section>`,
  );
  const count = sections.reduce((total, section) => total + section.items.length, 0);
  return `<!DOCTYPE html>
<html lang="es-MX">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Voxa: cuaderno de revisión clínica</title>
<style>
body{font:16px/1.55 Georgia,'Times New Roman',serif;color:#1c1c1c;background:#fff;max-width:900px;margin:0 auto;padding:32px 20px}
h1{font-size:1.9rem;line-height:1.2;margin:0 0 8px}h2{font-size:1.3rem;margin:48px 0 8px}
p{max-width:70ch}table{border-collapse:collapse;width:100%;font-size:.9rem}
th,td{border:1px solid #b5b5b5;padding:6px 8px;text-align:left;vertical-align:middle}
thead th{background:#f0f0f0}img{width:44px;height:44px;object-fit:contain;display:block}
.choice{white-space:nowrap;font-size:.8rem;line-height:1.5}.note{width:26%}.none{color:#5c5c5c;font-size:.8rem}
.sign td:first-child{width:45%;font-weight:bold}.sign td{height:34px}
@media print{body{max-width:none;padding:0;font-size:11pt}tr{break-inside:avoid}thead{display:table-header-group}section{break-before:page}}
</style>
</head>
<body>
<h1>Cuaderno de revisión clínica de Voxa</h1>
<p><strong>Voxa no ha tenido ninguna revisión clínica.</strong> Este cuaderno reúne, tal como están hoy en la aplicación, las ${count} piezas en español que una terapeuta del lenguaje con cédula profesional tiene que revisar antes de que alguien pueda decir lo contrario.</p>
<p>Versión revisada: <code>${escapeHtml(version)}</code>. Las decisiones valen para esta versión.</p>
<p>En cada renglón marca «bien», «cambiar» o «quitar», y escribe en la nota qué pondrías en su lugar o por qué. No hace falta terminar todo de una vez: cada parte se puede entregar por separado. No escribas datos de ninguna persona usuaria.</p>
<p>Los dibujos son Mulberry Symbols, © Steve Lee, CC BY-SA 4.0.</p>
${body.join('\n')}
<section>
<h2>${sections.length + 1}. Constancia</h2>
<table class="sign"><tbody>
<tr><td>Nombre completo</td><td></td></tr>
<tr><td>Cédula profesional</td><td></td></tr>
<tr><td>Partes revisadas (1 a ${sections.length})</td><td></td></tr>
<tr><td>Fecha</td><td></td></tr>
<tr><td>Resultado: aprobado, aprobado con cambios o no aprobado</td><td></td></tr>
<tr><td>¿Autoriza que Voxa publique su nombre como revisora?</td><td></td></tr>
<tr><td>Firma</td><td></td></tr>
</tbody></table>
</section>
</body>
</html>
`;
}
