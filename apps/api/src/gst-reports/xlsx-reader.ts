import { unzipSync } from 'fflate';
import { SaxesParser } from 'saxes';

/**
 * Minimal streaming reader for .xlsx workbooks: lists sheets and walks a sheet's rows as plain strings.
 * Marketplace reports are large (a month of Flipkart sales is ~5 MB zipped, ~50 MB of XML), so rows are
 * streamed through a SAX parser instead of building a DOM. Styles and formulas are ignored: cells give
 * their stored value (shared/inline strings resolved; numbers and dates as their raw text).
 */

export class XlsxFormatError extends Error {}

/** Refuse any single part that would inflate beyond this; guards against zip bombs. */
const MAX_PART_BYTES = 400 * 1024 * 1024;
const CHUNK = 1 << 20;

export interface SheetRef {
  name: string;
  path: string;
}

export type RowCells = Map<number, string>;

/** Returning `false` stops reading the sheet. */
export type RowVisitor = (cells: RowCells, rowNumber: number) => boolean | void;

const localName = (n: string) => n.slice(n.indexOf(':') + 1);

function columnIndex(ref: string | undefined): number | null {
  if (!ref) return null;
  let n = 0;
  let i = 0;
  for (; i < ref.length; i++) {
    const c = ref.charCodeAt(i);
    if (c < 65 || c > 90) break;
    n = n * 26 + (c - 64);
  }
  return i === 0 ? null : n - 1;
}

function attr(attrs: Record<string, unknown>, name: string): string | undefined {
  const direct = attrs[name];
  if (typeof direct === 'string') return direct;
  for (const [k, v] of Object.entries(attrs)) if (localName(k) === name && typeof v === 'string') return v;
  return undefined;
}

class StopReading extends Error {}

/** Feeds XML bytes to a SAX parser in chunks so a 50 MB part never becomes one string. */
function parseXml(bytes: Uint8Array, setup: (p: SaxesParser) => void): void {
  const parser = new SaxesParser();
  setup(parser);
  const decoder = new TextDecoder('utf-8');
  try {
    for (let off = 0; off < bytes.length; off += CHUNK) {
      parser.write(decoder.decode(bytes.subarray(off, off + CHUNK), { stream: true }));
    }
    parser.write(decoder.decode());
    parser.close();
  } catch (err) {
    if (err instanceof StopReading) return;
    if (err instanceof XlsxFormatError) throw err;
    throw new XlsxFormatError(`The spreadsheet XML could not be read (${(err as Error).message.split('\n')[0]}).`);
  }
}

function resolveTarget(target: string): string {
  if (target.startsWith('/')) return target.slice(1);
  const parts = `xl/${target}`.split('/');
  const out: string[] = [];
  for (const p of parts) {
    if (p === '..') out.pop();
    else if (p && p !== '.') out.push(p);
  }
  return out.join('/');
}

export class XlsxWorkbook {
  readonly sheets: SheetRef[];
  private readonly sharedStrings: string[];

  constructor(private readonly file: Uint8Array) {
    // PK\x03\x04: every .xlsx is a zip. Old binary .xls files are not supported.
    if (file.length < 4 || file[0] !== 0x50 || file[1] !== 0x4b) {
      throw new XlsxFormatError('This is not an .xlsx file. If it is an old .xls file, open it in Excel and save it as .xlsx.');
    }
    const meta = this.unzip(['xl/workbook.xml', 'xl/_rels/workbook.xml.rels', 'xl/sharedStrings.xml']);
    const workbook = meta['xl/workbook.xml'];
    const rels = meta['xl/_rels/workbook.xml.rels'];
    if (!workbook || !rels) throw new XlsxFormatError('The file is not a valid Excel workbook.');

    const targets = new Map<string, string>();
    parseXml(rels, (p) => {
      p.on('opentag', (t) => {
        if (localName(t.name) !== 'Relationship') return;
        const id = attr(t.attributes, 'Id');
        const target = attr(t.attributes, 'Target');
        if (id && target) targets.set(id, resolveTarget(target));
      });
    });
    const sheets: SheetRef[] = [];
    parseXml(workbook, (p) => {
      p.on('opentag', (t) => {
        if (localName(t.name) !== 'sheet') return;
        const name = attr(t.attributes, 'name');
        const rid = attr(t.attributes, 'id');
        const path = rid ? targets.get(rid) : undefined;
        if (name && path) sheets.push({ name, path });
      });
    });
    this.sheets = sheets;
    this.sharedStrings = meta['xl/sharedStrings.xml'] ? readSharedStrings(meta['xl/sharedStrings.xml']) : [];
  }

  private unzip(names: string[]): Record<string, Uint8Array> {
    const wanted = new Set(names);
    try {
      return unzipSync(this.file, {
        filter: (f) => {
          if (!wanted.has(f.name)) return false;
          if (f.originalSize > MAX_PART_BYTES) throw new XlsxFormatError('The workbook is too large to process.');
          return true;
        },
      });
    } catch (err) {
      if (err instanceof XlsxFormatError) throw err;
      throw new XlsxFormatError('The file could not be opened as an Excel workbook (it may be damaged or password protected).');
    }
  }

  /** Walks the rows of one sheet in order. Cells are keyed by zero-based column index; empty cells are absent. */
  readRows(sheet: SheetRef, visit: RowVisitor): void {
    const xml = this.unzip([sheet.path])[sheet.path];
    if (!xml) throw new XlsxFormatError(`Sheet “${sheet.name}” is missing from the workbook.`);
    const shared = this.sharedStrings;

    let cells: RowCells | null = null;
    let rowNumber = 0;
    let col = -1;
    let type = '';
    let value = '';
    let inValue = false;
    let inInlineText = false;
    let inPhonetic = false;

    parseXml(xml, (p) => {
      p.on('opentag', (t) => {
        switch (localName(t.name)) {
          case 'row': {
            const r = Number(attr(t.attributes, 'r'));
            rowNumber = Number.isFinite(r) && r > 0 ? r : rowNumber + 1;
            cells = new Map();
            col = -1;
            break;
          }
          case 'c':
            col = columnIndex(attr(t.attributes, 'r')) ?? col + 1;
            type = attr(t.attributes, 't') ?? 'n';
            value = '';
            break;
          case 'v':
            inValue = true;
            break;
          case 'rPh':
            inPhonetic = true;
            break;
          case 't':
            if (type === 'inlineStr' && !inPhonetic) inInlineText = true;
            break;
        }
      });
      const onText = (text: string) => {
        if (inValue || inInlineText) value += text;
      };
      p.on('text', onText);
      p.on('cdata', onText);
      p.on('closetag', (t) => {
        switch (localName(t.name)) {
          case 'v':
            inValue = false;
            break;
          case 't':
            inInlineText = false;
            break;
          case 'rPh':
            inPhonetic = false;
            break;
          case 'c': {
            let out = value;
            if (type === 's') out = shared[Number(value)] ?? '';
            if (out !== '' && cells) cells.set(col, out);
            break;
          }
          case 'row':
            if (cells && visit(cells, rowNumber) === false) throw new StopReading();
            cells = null;
            break;
        }
      });
    });
  }
}

function readSharedStrings(xml: Uint8Array): string[] {
  const out: string[] = [];
  let current: string | null = null;
  let inText = false;
  let inPhonetic = false;
  parseXml(xml, (p) => {
    p.on('opentag', (t) => {
      const n = localName(t.name);
      if (n === 'si') current = '';
      else if (n === 'rPh') inPhonetic = true;
      else if (n === 't' && !inPhonetic) inText = true;
    });
    const onText = (text: string) => {
      if (inText && current !== null) current += text;
    };
    p.on('text', onText);
    p.on('cdata', onText);
    p.on('closetag', (t) => {
      const n = localName(t.name);
      if (n === 'si') {
        out.push(current ?? '');
        current = null;
      } else if (n === 'rPh') inPhonetic = false;
      else if (n === 't') inText = false;
    });
  });
  return out;
}
