/**
 * Device-side pet-pack asset generation and floating pet controls.
 * Pixel grids are converted to real SVG, PNG or GIF files in the app sandbox.
 * Showing/hiding uses Badboy's existing Jarvis floating assistant service.
 */
import { base64Encode, crc32 } from './hash';
import { sandboxUri, slugifyName, type SandboxFs } from './sandbox';

const DEFAULT_PALETTE = ['#00d9ff', '#ff4d6d', '#ffd166', '#06d6a0', '#8338ec', '#ffffff', '#000000'];
const NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9 _-]{0,40}$/;
const FORMATS = new Set(['svg', 'png', 'gif']);

export interface PetDependencies {
  fs: SandboxFs;
  now?: () => Date;
}

function parseHexColor(hex: string): [number, number, number] {
  const clean = hex.trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) throw new Error('Palette entries must be #RRGGBB colors.');
  return [Number.parseInt(clean.slice(0, 2), 16), Number.parseInt(clean.slice(2, 4), 16), Number.parseInt(clean.slice(4, 6), 16)];
}

function validateName(raw: unknown): string {
  if (typeof raw !== 'string') throw new Error('Pet name is invalid.');
  const trimmed = raw.trim();
  if (!NAME_PATTERN.test(trimmed)) throw new Error('Pet name must be 1-40 letters, numbers, spaces, _ or -.');
  return trimmed;
}

function parsePalette(raw: unknown): string[] {
  if (raw === undefined || raw === null || raw === '') return DEFAULT_PALETTE;
  if (typeof raw !== 'string') throw new Error('Palette must be a comma-separated color list.');
  const colors = raw.split(',').map((entry) => entry.trim()).filter(Boolean);
  if (colors.length === 0 || colors.length > 12) throw new Error('Palette must have 1-12 entries.');
  for (const color of colors) parseHexColor(color);
  return colors;
}

function parseGrid(raw: unknown): string[] {
  if (typeof raw !== 'string') throw new Error('Pet grid is invalid.');
  const grid = raw.replace(/\r/g, '').trim();
  if (!grid || grid.length > 4096) throw new Error('Pet grid must be 1-4096 characters.');
  const rows = grid.split('\n');
  if (rows.length === 0 || rows.length > 64) throw new Error('Pet grid must have 1-64 rows.');
  const width = rows[0].length;
  if (width === 0 || width > 64) throw new Error('Pet grid must be 1-64 columns wide.');
  for (const row of rows) {
    if (row.length !== width) throw new Error('All pet grid rows must have the same width.');
    if (!/^[.#A-Za-z0-9]*$/.test(row)) throw new Error('Pet grid may use pixels (#), blanks (.), or palette letters.');
  }
  return rows;
}

/** Map grid cells to palette indexes; 0 is transparent ('.'). */
function gridToIndexes(rows: string[], palette: string[]): number[][] {
  return rows.map((row) => [...row].map((char) => {
    if (char === '.') return 0;
    if (char === '#') return 1;
    const code = char.charCodeAt(0);
    return 1 + (code % palette.length);
  }));
}

function escapeXml(text: string): string {
  return text.replace(/[<>&"']/g, (char) => (
    char === '<' ? '&lt;' : char === '>' ? '&gt;' : char === '&' ? '&amp;' : char === '"' ? '&quot;' : '&apos;'
  ));
}

export function renderPetSvg(name: string, rows: string[], palette: string[]): string {
  const indexes = gridToIndexes(rows, palette);
  const rects: string[] = [];
  for (let y = 0; y < indexes.length; y += 1) {
    for (let x = 0; x < indexes[y].length; x += 1) {
      const index = indexes[y][x];
      if (index === 0) continue;
      const color = palette[(index - 1) % palette.length];
      rects.push(`<rect x="${x}" y="${y}" width="1" height="1" fill="${color}" />`);
    }
  }
  const width = rows[0].length;
  const height = rows.length;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width * 8}" height="${height * 8}" shape-rendering="crispEdges" role="img" aria-label="${escapeXml(name)}">${rects.join('')}</svg>`;
}

function scaleFor(width: number, height: number): number {
  return Math.max(1, Math.min(8, Math.floor(256 / Math.max(width, height))));
}

function adler32(bytes: Uint8Array): number {
  let a = 1;
  let b = 0;
  for (let i = 0; i < bytes.length; i += 1) {
    a = (a + bytes[i]) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const typeBytes = Uint8Array.from([...type].map((char) => char.charCodeAt(0)));
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length, false);
  out.set(typeBytes, 4);
  out.set(data, 8);
  const crcInput = new Uint8Array(4 + data.length);
  crcInput.set(typeBytes);
  crcInput.set(data, 4);
  view.setUint32(8 + data.length, crc32(crcInput), false);
  return out;
}

export function encodePetPng(rows: string[], palette: string[]): string {
  const indexes = gridToIndexes(rows, palette);
  const scale = scaleFor(rows[0].length, rows.length);
  const width = rows[0].length * scale;
  const height = rows.length * scale;
  const rgba = new Uint8Array((width * 4 + 1) * height);
  const colors: Array<[number, number, number]> = [[0, 0, 0], ...palette.map(parseHexColor)];
  let cursor = 0;
  for (const row of indexes) {
    for (let sy = 0; sy < scale; sy += 1) {
      rgba[cursor++] = 0;
      for (let x = 0; x < row.length; x += 1) {
        const index = row[x];
        const color = colors[index] ?? [0, 0, 0];
        for (let sx = 0; sx < scale; sx += 1) {
          if (index === 0) {
            rgba[cursor++] = 0; rgba[cursor++] = 0; rgba[cursor++] = 0; rgba[cursor++] = 0;
          } else {
            rgba[cursor++] = color[0]; rgba[cursor++] = color[1]; rgba[cursor++] = color[2]; rgba[cursor++] = 255;
          }
        }
      }
    }
  }
  const zlib: number[] = [0x78, 0x01];
  for (let offset = 0; offset < rgba.length; offset += 65535) {
    const length = Math.min(65535, rgba.length - offset);
    const final = offset + length >= rgba.length ? 1 : 0;
    zlib.push(final, length & 0xff, (length >> 8) & 0xff, (~length) & 0xff, ((~length) >> 8) & 0xff);
    for (let i = 0; i < length; i += 1) zlib.push(rgba[offset + i]);
  }
  const adler = adler32(rgba);
  zlib.push((adler >>> 24) & 0xff, (adler >>> 16) & 0xff, (adler >>> 8) & 0xff, adler & 0xff);

  const ihdr = new Uint8Array(13);
  const ihdrView = new DataView(ihdr.buffer);
  ihdrView.setUint32(0, width, false);
  ihdrView.setUint32(4, height, false);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const signature = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const chunks = [
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', Uint8Array.from(zlib)),
    pngChunk('IEND', new Uint8Array(0)),
  ];
  const total = signature.length + chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const png = new Uint8Array(total);
  png.set(signature);
  let offset = signature.length;
  for (const chunk of chunks) {
    png.set(chunk, offset);
    offset += chunk.length;
  }
  return base64Encode(png);
}

function gifSubBlocks(bytes: Uint8Array): Uint8Array {
  const blocks: number[] = [];
  for (let offset = 0; offset < bytes.length; offset += 255) {
    const slice = bytes.subarray(offset, Math.min(bytes.length, offset + 255));
    blocks.push(slice.length, ...slice);
  }
  blocks.push(0);
  return Uint8Array.from(blocks);
}

export function encodePetGif(rows: string[], palette: string[]): string {
  const indexes = gridToIndexes(rows, palette);
  const scale = scaleFor(rows[0].length, rows.length);
  const width = rows[0].length * scale;
  const height = rows.length * scale;
  const bytes: number[] = [];
  for (const char of 'GIF89a') bytes.push(char.charCodeAt(0));
  bytes.push(width & 0xff, (width >> 8) & 0xff, height & 0xff, (height >> 8) & 0xff);
  bytes.push(0xf7, 0, 0); // global color table 256 entries
  const colors: Array<[number, number, number]> = [[0, 0, 0], ...palette.map(parseHexColor)];
  for (let index = 0; index < 256; index += 1) {
    const color = colors[index] ?? [0, 0, 0];
    bytes.push(color[0], color[1], color[2]);
  }
  // Graphic Control Extension: transparent index 0.
  bytes.push(0x21, 0xf9, 0x04, 0x01, 0x00, 0x00, 0x00, 0x00);
  bytes.push(0x2c, 0, 0, 0, 0, width & 0xff, (width >> 8) & 0xff, height & 0xff, (height >> 8) & 0xff, 0);
  bytes.push(8); // LZW minimum code size

  const packed: number[] = [];
  let bitBuffer = 0;
  let bitCount = 0;
  const emit = (code: number, bits: number) => {
    bitBuffer |= code << bitCount;
    bitCount += bits;
    while (bitCount >= 8) {
      packed.push(bitBuffer & 0xff);
      bitBuffer >>>= 8;
      bitCount -= 8;
    }
  };
  const pixelIndexes: number[] = [];
  for (const row of indexes) {
    const scaledRow: number[] = [];
    for (let x = 0; x < row.length; x += 1) {
      for (let sx = 0; sx < scale; sx += 1) scaledRow.push(row[x]);
    }
    for (let sy = 0; sy < scale; sy += 1) pixelIndexes.push(...scaledRow);
  }
  // Emit CLEAR before every literal so the code size stays fixed at 9 bits.
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      emit(256, 9);
      emit(pixelIndexes[y * width + x], 9);
    }
  }
  emit(257, 9);
  if (bitCount > 0) packed.push(bitBuffer & 0xff);
  bytes.push(...gifSubBlocks(Uint8Array.from(packed)));
  bytes.push(0x3b);
  return base64Encode(Uint8Array.from(bytes));
}

export async function generatePet(
  args: Record<string, unknown>,
  deps: PetDependencies,
): Promise<string> {
  const name = validateName(args.name);
  const rows = parseGrid(args.grid);
  const formatRaw = typeof args.format === 'string' ? args.format.trim().toLowerCase() : 'svg';
  if (!FORMATS.has(formatRaw)) throw new Error('format must be svg, png, or gif.');
  const palette = parsePalette(args.palette);
  const slug = slugifyName(name);
  const base = `${sandboxUri(deps.fs, 'pets', slug)}/`;
  const svg = renderPetSvg(name, rows, palette);
  const manifest = {
    name,
    slug,
    format: formatRaw,
    width: rows[0].length,
    height: rows.length,
    scale: formatRaw === 'svg' ? 1 : scaleFor(rows[0].length, rows.length),
    palette,
    frames: 1,
    createdAt: (deps.now?.() ?? new Date()).toISOString(),
  };
  let assetPath: string;
  let bytes: number;
  if (formatRaw === 'svg') {
    assetPath = `${base}asset.svg`;
    await deps.fs.writeText(assetPath, svg);
    bytes = svg.length;
  } else if (formatRaw === 'png') {
    const base64 = encodePetPng(rows, palette);
    assetPath = `${base}asset.png`;
    await deps.fs.writeBase64(assetPath, base64);
    bytes = base64.length;
  } else {
    const base64 = encodePetGif(rows, palette);
    assetPath = `${base}asset.gif`;
    await deps.fs.writeBase64(assetPath, base64);
    bytes = base64.length;
  }
  await deps.fs.writeText(`${base}manifest.json`, JSON.stringify(manifest, null, 2));
  return JSON.stringify({
    generated: true,
    name,
    format: formatRaw,
    path: `pets/${slug}/asset.${formatRaw}`,
    width: manifest.width,
    height: manifest.height,
    scale: manifest.scale,
    bytes,
  });
}

export async function selectPetPack(args: Record<string, unknown>, deps: PetDependencies): Promise<string> {
  const name = validateName(args.name);
  const slug = slugifyName(name);
  const base = `${sandboxUri(deps.fs, 'pets', slug)}/`;
  if (!(await deps.fs.exists(`${base}manifest.json`))) {
    throw new Error(`Pet pack not found: ${name}`);
  }
  const active = { name, slug, updatedAt: (deps.now?.() ?? new Date()).toISOString() };
  await deps.fs.writeText(sandboxUri(deps.fs, 'pets', 'active.json'), JSON.stringify(active, null, 2));
  return JSON.stringify({ selected: true, ...active });
}

async function activePack(fs: SandboxFs): Promise<{ name: string; slug: string } | null> {
  const uri = sandboxUri(fs, 'pets', 'active.json');
  if (!(await fs.exists(uri))) return null;
  try {
    const parsed = JSON.parse(await fs.readText(uri)) as { name?: unknown; slug?: unknown };
    if (typeof parsed.name === 'string' && typeof parsed.slug === 'string') {
      return { name: parsed.name, slug: parsed.slug };
    }
  } catch {
    // Ignore corrupt active marker.
  }
  return null;
}

export async function showPet(fs: SandboxFs): Promise<string> {
  const jarvis = await import('../jarvis');
  await jarvis.showFloatingAssistant();
  return JSON.stringify({ shown: true, activePack: await activePack(fs), surface: 'badboy-floating-assistant' });
}

export async function hidePet(): Promise<string> {
  const jarvis = await import('../jarvis');
  await jarvis.hideFloatingAssistant();
  return JSON.stringify({ hidden: true, surface: 'badboy-floating-assistant' });
}
