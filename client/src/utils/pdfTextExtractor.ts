/**
 * Extrator leve e zero-dependências de texto em PDF (compatível com viteSingleFile).
 * Suporta streams FlateDecode via DecompressionStream nativa, /ObjStm (PDF 1.5+),
 * ToUnicode CMaps (bfchar/bfrange), WinAnsiEncoding, Form XObjects e posicionamento Y entre BTs.
 */

const WINANSI_EXTRA: Record<number, string> = {
  0x80: "\u20AC", 0x82: "\u201A", 0x83: "\u0192", 0x84: "\u201E", 0x85: "\u2026",
  0x86: "\u2020", 0x87: "\u2021", 0x88: "\u02C6", 0x89: "\u2030", 0x8A: "\u0160",
  0x8B: "\u2039", 0x8C: "\u0152", 0x8E: "\u017D", 0x91: "\u2018", 0x92: "\u2019",
  0x93: "\u201C", 0x94: "\u201D", 0x95: "\u2022", 0x96: "\u2013", 0x97: "\u2014",
  0x98: "\u02DC", 0x99: "\u2122", 0x9A: "\u0161", 0x9B: "\u203A", 0x9C: "\u0153",
  0x9E: "\u017E", 0x9F: "\u0178",
};

interface CMapData {
  map: Map<number, string>;
  codeBytes: number;
}

interface PdfFontInfo {
  isTwoByte: boolean;
  cmap: CMapData | null;
}

interface PageResources {
  fonts: Map<string, PdfFontInfo>;
  xobjects: Map<string, number>;
}

type PdfToken =
  | { t: "str"; v: number[] }
  | { t: "name"; v: string }
  | { t: "num"; v: number }
  | { t: "op"; v: string };

function bytesToLatin1(bytes: Uint8Array): string {
  let out = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    out += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return out;
}

function latin1ToBytes(str: string): Uint8Array<ArrayBuffer> {
  const buf = new ArrayBuffer(str.length);
  const view = new Uint8Array(buf);
  for (let i = 0; i < str.length; i++) view[i] = str.charCodeAt(i) & 0xff;
  return view;
}

async function decompressBytes(input: Uint8Array<ArrayBuffer>, format: "deflate" | "deflate-raw"): Promise<Uint8Array | null> {
  if (typeof DecompressionStream === "undefined") return null;
  try {
    const ds = new DecompressionStream(format);
    const writer = ds.writable.getWriter();
    void writer.write(input).catch(() => undefined);
    void writer.close().catch(() => undefined);
    const out = await new Response(ds.readable).arrayBuffer();
    return new Uint8Array(out);
  } catch {
    return null;
  }
}

async function inflatePdfStream(slice: Uint8Array<ArrayBuffer>): Promise<Uint8Array | null> {
  const z = await decompressBytes(slice, "deflate");
  if (z && z.length > 0) return z;
  const raw = await decompressBytes(slice, "deflate-raw");
  if (raw && raw.length > 0) return raw;
  return null;
}

function parseHexToUtf16(hex: string): string {
  let s = "";
  for (let i = 0; i + 3 < hex.length; i += 4) {
    s += String.fromCharCode(parseInt(hex.slice(i, i + 4), 16));
  }
  return s;
}

function parseCMap(text: string): CMapData {
  const map = new Map<number, string>();
  let codeBytes = 2;
  const cs = /begincodespacerange([\s\S]*?)endcodespacerange/.exec(text);
  if (cs) {
    const m = /<([0-9A-Fa-f]+)>/.exec(cs[1]);
    if (m) codeBytes = Math.max(1, Math.floor(m[1].length / 2));
  }
  for (const blk of text.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const m of blk[1].matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g)) {
      const code = parseInt(m[1], 16);
      const dst = m[2].length >= 4 ? parseHexToUtf16(m[2]) : String.fromCharCode(parseInt(m[2], 16));
      map.set(code, dst);
      if (m[1].length === 2) codeBytes = 1;
    }
  }
  for (const blk of text.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const line of blk[1].split(/\r?\n/)) {
      const m1 = /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/.exec(line);
      if (m1) {
        const start = parseInt(m1[1], 16);
        const end = parseInt(m1[2], 16);
        let dstVal = parseInt(m1[3], 16);
        for (let c = start; c <= end && c - start < 4096; c++, dstVal++) {
          map.set(c, String.fromCharCode(dstVal));
        }
        continue;
      }
      const m2 = /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*\[([^\]]+)\]/.exec(line);
      if (m2) {
        const start = parseInt(m2[1], 16);
        const vals = [...m2[3].matchAll(/<([0-9A-Fa-f]+)>/g)];
        vals.forEach((v, idx) => {
          map.set(start + idx, v[1].length >= 4 ? parseHexToUtf16(v[1]) : String.fromCharCode(parseInt(v[1], 16)));
        });
      }
    }
  }
  return { map, codeBytes };
}

function decodeWinAnsi(bytes: number[]): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    out += WINANSI_EXTRA[b] ?? String.fromCharCode(b);
  }
  return out;
}

function decodePdfString(bytes: number[], font: PdfFontInfo | null): string {
  if (font?.cmap && font.cmap.map.size > 0) {
    const step = font.isTwoByte ? 2 : font.cmap.codeBytes;
    let out = "";
    for (let i = 0; i < bytes.length; i += step) {
      const code = step === 2 && i + 1 < bytes.length ? (bytes[i] << 8) | bytes[i + 1] : bytes[i];
      const mapped = font.cmap.map.get(code);
      if (mapped !== undefined) out += mapped;
      else if (code >= 32 && code < 127) out += String.fromCharCode(code);
    }
    return out;
  }
  return decodeWinAnsi(bytes);
}

function unescapePdfBytes(str: string): number[] {
  const bytes: number[] = [];
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (ch !== "\\") {
      bytes.push(str.charCodeAt(i) & 0xff);
      continue;
    }
    const nxt = str[++i];
    if (nxt === undefined) break;
    if (nxt === "n") bytes.push(10);
    else if (nxt === "r") bytes.push(13);
    else if (nxt === "t") bytes.push(9);
    else if (nxt === "b") bytes.push(8);
    else if (nxt === "f") bytes.push(12);
    else if (nxt === "\r") {
      if (str[i + 1] === "\n") i++;
    } else if (nxt === "\n") {
      // quebra escapada
    } else if (nxt >= "0" && nxt <= "7") {
      let oct = nxt;
      for (let k = 0; k < 2 && i + 1 < str.length && str[i + 1] >= "0" && str[i + 1] <= "7"; k++) {
        oct += str[++i];
      }
      bytes.push(parseInt(oct, 8) & 0xff);
    } else {
      bytes.push(nxt.charCodeAt(0) & 0xff);
    }
  }
  return bytes;
}

function hexToBytes(hex: string): number[] {
  const clean = hex.replace(/\s+/g, "");
  const padded = clean.length % 2 ? `${clean}0` : clean;
  const out: number[] = [];
  for (let i = 0; i < padded.length; i += 2) out.push(parseInt(padded.slice(i, i + 2), 16));
  return out;
}

function tokenizeContentStream(contentStr: string): PdfToken[] {
  const tokens: PdfToken[] = [];
  let i = 0;
  const n = contentStr.length;
  while (i < n) {
    const ch = contentStr[i];
    if (/\s/.test(ch)) { i++; continue; }
    if (ch === "%") { while (i < n && contentStr[i] !== "\n" && contentStr[i] !== "\r") i++; continue; }
    if (ch === "(") {
      let depth = 1;
      let s = "";
      i++;
      while (i < n && depth > 0) {
        const c = contentStr[i++];
        if (c === "\\" && i < n) s += c + contentStr[i++];
        else if (c === "(") { depth++; s += c; }
        else if (c === ")") { depth--; if (depth > 0) s += c; }
        else s += c;
      }
      tokens.push({ t: "str", v: unescapePdfBytes(s) });
      continue;
    }
    if (ch === "<" && contentStr[i + 1] !== "<") {
      let h = "";
      i++;
      while (i < n && contentStr[i] !== ">") h += contentStr[i++];
      i++;
      tokens.push({ t: "str", v: hexToBytes(h) });
      continue;
    }
    if (ch === "[" || ch === "]") { tokens.push({ t: "op", v: ch }); i++; continue; }
    if (ch === "<" && contentStr[i + 1] === "<") { tokens.push({ t: "op", v: "<<" }); i += 2; continue; }
    if (ch === ">" && contentStr[i + 1] === ">") { tokens.push({ t: "op", v: ">>" }); i += 2; continue; }
    if (ch === "/") {
      let name = "";
      i++;
      while (i < n && !/[\s()<>\[\]{}/%]/.test(contentStr[i])) name += contentStr[i++];
      tokens.push({ t: "name", v: name });
      continue;
    }
    let word = "";
    while (i < n && !/[\s()<>\[\]{}/%]/.test(contentStr[i])) word += contentStr[i++];
    if (/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(word)) tokens.push({ t: "num", v: Number(word) });
    else tokens.push({ t: "op", v: word });
  }
  return tokens;
}

/**
 * Extrai texto de um ArrayBuffer PDF até `maxPages` páginas.
 */
export async function extractPdfText(
  buffer: ArrayBuffer,
  maxPages = 12
): Promise<{ text: string; pageCount: number }> {
  const bytes = new Uint8Array(buffer);
  const raw = bytesToLatin1(bytes);
  const objs = new Map<number, string>();
  const objRe = /(\d+)\s+\d+\s+obj\b([\s\S]*?)endobj/g;
  let m: RegExpExecArray | null;
  while ((m = objRe.exec(raw)) !== null) {
    objs.set(Number(m[1]), m[2]);
  }

  const streamCache = new Map<number, Uint8Array | null>();
  async function getStream(objId: number): Promise<Uint8Array | null> {
    if (streamCache.has(objId)) return streamCache.get(objId)!;
    const body = objs.get(objId);
    if (!body) return null;
    const sIdx = body.indexOf("stream");
    const eIdx = body.lastIndexOf("endstream");
    if (sIdx < 0 || eIdx < 0 || eIdx <= sIdx) return null;
    let start = sIdx + 6;
    if (body[start] === "\r" && body[start + 1] === "\n") start += 2;
    else if (body[start] === "\n" || body[start] === "\r") start += 1;
    let end = eIdx;
    if (body[end - 1] === "\n") end--;
    if (body[end - 1] === "\r") end--;
    const slice = latin1ToBytes(body.slice(start, end));
    const decoded = /\/FlateDecode\b/.test(body) ? await inflatePdfStream(slice) : slice;
    streamCache.set(objId, decoded);
    return decoded;
  }

  // Expande /Type /ObjStm (PDF 1.5+ object streams) se presentes
  for (const [id, body] of [...objs.entries()]) {
    if (!/\/Type\s*\/ObjStm\b/.test(body)) continue;
    const firstMatch = /\/First\s+(\d+)/.exec(body);
    const nMatch = /\/N\s+(\d+)/.exec(body);
    if (!firstMatch || !nMatch) continue;
    const first = Number(firstMatch[1]);
    const st = await getStream(id);
    if (!st) continue;
    const decoded = bytesToLatin1(st);
    const header = decoded.slice(0, first).trim().split(/\s+/).map(Number);
    const pairs: { oid: number; offset: number }[] = [];
    for (let i = 0; i + 1 < header.length; i += 2) {
      pairs.push({ oid: header[i], offset: header[i + 1] });
    }
    pairs.sort((a, b) => a.offset - b.offset);
    for (let i = 0; i < pairs.length; i++) {
      const startPos = first + pairs[i].offset;
      const endPos = i + 1 < pairs.length ? first + pairs[i + 1].offset : decoded.length;
      if (!objs.has(pairs[i].oid)) {
        objs.set(pairs[i].oid, decoded.slice(startPos, endPos));
      }
    }
  }

  const fontCache = new Map<number, PdfFontInfo>();
  async function resolveFont(objId: number): Promise<PdfFontInfo> {
    if (fontCache.has(objId)) return fontCache.get(objId)!;
    const body = objs.get(objId) ?? "";
    const isTwoByte = /\/Identity-H\b|\/Type0\b/.test(body);
    let cmap: CMapData | null = null;
    const tu = /\/ToUnicode\s+(\d+)\s+\d+\s+R/.exec(body);
    if (tu) {
      const st = await getStream(Number(tu[1]));
      if (st) cmap = parseCMap(bytesToLatin1(st));
    }
    const info: PdfFontInfo = { isTwoByte, cmap };
    fontCache.set(objId, info);
    return info;
  }

  async function collectResources(dictBody: string, inherited?: PageResources): Promise<PageResources> {
    const fonts = new Map<string, PdfFontInfo>(inherited?.fonts);
    const xobjects = new Map<string, number>(inherited?.xobjects);

    const scanDict = async (dictStr: string) => {
      const fontInline = /\/Font\s*<<([\s\S]*?)>>/.exec(dictStr);
      if (fontInline) {
        for (const r of fontInline[1].matchAll(/\/([A-Za-z0-9_+.-]+)\s+(\d+)\s+\d+\s+R/g)) {
          fonts.set(r[1], await resolveFont(Number(r[2])));
        }
      }
      const fontRef = /\/Font\s+(\d+)\s+\d+\s+R/.exec(dictStr);
      if (fontRef) {
        const fb = objs.get(Number(fontRef[1])) ?? "";
        for (const r of fb.matchAll(/\/([A-Za-z0-9_+.-]+)\s+(\d+)\s+\d+\s+R/g)) {
          fonts.set(r[1], await resolveFont(Number(r[2])));
        }
      }
      const xobjInline = /\/XObject\s*<<([\s\S]*?)>>/.exec(dictStr);
      if (xobjInline) {
        for (const r of xobjInline[1].matchAll(/\/([A-Za-z0-9_+.-]+)\s+(\d+)\s+\d+\s+R/g)) {
          xobjects.set(r[1], Number(r[2]));
        }
      }
      const xobjRef = /\/XObject\s+(\d+)\s+\d+\s+R/.exec(dictStr);
      if (xobjRef) {
        const xb = objs.get(Number(xobjRef[1])) ?? "";
        for (const r of xb.matchAll(/\/([A-Za-z0-9_+.-]+)\s+(\d+)\s+\d+\s+R/g)) {
          xobjects.set(r[1], Number(r[2]));
        }
      }
    };

    await scanDict(dictBody);
    const resRef = /\/Resources\s+(\d+)\s+\d+\s+R/.exec(dictBody);
    if (resRef) await scanDict(objs.get(Number(resRef[1])) ?? "");
    const resInline = /\/Resources\s*<<([\s\S]*?)>>/.exec(dictBody);
    if (resInline) await scanDict(resInline[1]);

    return { fonts, xobjects };
  }

  // Percorre /Root -> /Pages -> /Kids em ordem com herança de /Resources
  const pages: { id: number; resources: PageResources }[] = [];
  async function walkPages(nodeId: number, parentRes: PageResources, visited = new Set<number>()): Promise<void> {
    if (visited.has(nodeId)) return;
    visited.add(nodeId);
    const body = objs.get(nodeId) ?? "";
    const res = await collectResources(body, parentRes);
    if (/\/Type\s*\/Page\b(?!s)/.test(body)) {
      pages.push({ id: nodeId, resources: res });
      return;
    }
    const kids = /\/Kids\s*\[([\s\S]*?)\]/.exec(body);
    if (kids) {
      for (const r of kids[1].matchAll(/(\d+)\s+\d+\s+R/g)) {
        await walkPages(Number(r[1]), res, visited);
      }
    }
  }

  const rootMatch = /\/Root\s+(\d+)\s+\d+\s+R/.exec(raw);
  const emptyRes: PageResources = { fonts: new Map(), xobjects: new Map() };
  if (rootMatch) {
    const catalog = objs.get(Number(rootMatch[1])) ?? "";
    const pagesRef = /\/Pages\s+(\d+)\s+\d+\s+R/.exec(catalog);
    if (pagesRef) await walkPages(Number(pagesRef[1]), emptyRes);
  }
  if (pages.length === 0) {
    for (const [id, body] of objs) {
      if (/\/Type\s*\/Page\b(?!s)/.test(body)) {
        pages.push({ id, resources: await collectResources(body, emptyRes) });
      }
    }
  }

  const pageCount = pages.length;
  const pagesText: string[] = [];

  type Matrix2D = [number, number, number, number, number, number];
  const mulMatrix = (m1: Matrix2D, m2: Matrix2D): Matrix2D => [
    m1[0] * m2[0] + m1[1] * m2[2],
    m1[0] * m2[1] + m1[1] * m2[3],
    m1[2] * m2[0] + m1[3] * m2[2],
    m1[2] * m2[1] + m1[3] * m2[3],
    m1[4] * m2[0] + m1[5] * m2[2] + m2[4],
    m1[4] * m2[1] + m1[5] * m2[3] + m2[5],
  ];
  const transformY = (ctm: Matrix2D, tx: number, ty: number): number =>
    ctm[1] * tx + ctm[3] * ty + ctm[5];
  const transformX = (ctm: Matrix2D, tx: number, ty: number): number =>
    ctm[0] * tx + ctm[2] * ty + ctm[4];

  async function renderContentStream(
    contentStr: string,
    res: PageResources,
    state: { lastY: number | null; lastEndX: number | null; out: string },
    ctmStack: Matrix2D[] = [[1, 0, 0, 1, 0, 0]],
    depth = 0
  ): Promise<void> {
    if (depth > 4) return;
    const tokens = tokenizeContentStream(contentStr);
    let curFont: PdfFontInfo | null = null;
    let curFontSize = 11;
    let inArr = false;
    let arrItems: PdfToken[] = [];
    let lineMatrix: Matrix2D = [1, 0, 0, 1, 0, 0];

    const curCtm = (): Matrix2D => ctmStack[ctmStack.length - 1];

    const appendText = (chunk: string) => {
      if (!chunk) return;
      const ctm = curCtm();
      const gx = transformX(ctm, lineMatrix[4], lineMatrix[5]);
      const gy = transformY(ctm, lineMatrix[4], lineMatrix[5]);
      const tmScale = Math.hypot(lineMatrix[0], lineMatrix[1]) || 1;
      const ctmScale = Math.hypot(ctm[0], ctm[1]) || 1;
      const effSize = Math.max(4, curFontSize * tmScale * ctmScale);

      if (state.lastY !== null && Math.abs(gy - state.lastY) > 2.5) {
        if (!state.out.endsWith("\n")) state.out += "\n";
      } else if (
        state.lastY !== null &&
        state.lastEndX !== null &&
        Math.abs(gy - state.lastY) <= 2.5 &&
        gx - state.lastEndX > effSize * 0.22 &&
        state.out.length > 0 &&
        !/[\s\n(“"'(/-]$/.test(state.out) &&
        !/^[\s,.;:)\]”"'!?]/.test(chunk)
      ) {
        state.out += " ";
      }

      state.out += chunk;
      state.lastY = gy;
      state.lastEndX = gx + chunk.length * effSize * 0.45;
    };

    for (let k = 0; k < tokens.length; k++) {
      const tk = tokens[k];
      if (tk.t === "op" && tk.v === "[") { inArr = true; arrItems = []; continue; }
      if (tk.t === "op" && tk.v === "]") { inArr = false; continue; }
      if (inArr) { arrItems.push(tk); continue; }
      if (tk.t !== "op") continue;

      const prev1 = k >= 1 ? tokens[k - 1] : null;
      const prev2 = k >= 2 ? tokens[k - 2] : null;

      if (tk.v === "q") {
        ctmStack.push([...curCtm()]);
      } else if (tk.v === "Q") {
        if (ctmStack.length > 1) ctmStack.pop();
      } else if (tk.v === "cm" && k >= 6) {
        const vals: number[] = [];
        let ok = true;
        for (let j = k - 6; j < k; j++) {
          const t = tokens[j];
          if (t.t !== "num") { ok = false; break; }
          vals.push(t.v);
        }
        if (ok) {
          ctmStack[ctmStack.length - 1] = mulMatrix(vals as Matrix2D, curCtm());
        }
      } else if (tk.v === "BT") {
        lineMatrix = [1, 0, 0, 1, 0, 0];
      } else if (tk.v === "Tf" && prev2?.t === "name") {
        curFont = res.fonts.get(prev2.v) ?? null;
        if (prev1?.t === "num" && prev1.v > 0) curFontSize = prev1.v;
      } else if (tk.v === "Tm" && k >= 6) {
        const vals: number[] = [];
        let ok = true;
        for (let j = k - 6; j < k; j++) {
          const t = tokens[j];
          if (t.t !== "num") { ok = false; break; }
          vals.push(t.v);
        }
        if (ok) lineMatrix = vals as Matrix2D;
      } else if ((tk.v === "Td" || tk.v === "TD") && prev2?.t === "num" && prev1?.t === "num") {
        lineMatrix = mulMatrix([1, 0, 0, 1, prev2.v, prev1.v] as Matrix2D, lineMatrix);
      } else if (tk.v === "T*") {
        lineMatrix = mulMatrix([1, 0, 0, 1, 0, -12], lineMatrix);
      } else if (tk.v === "Tj" && prev1?.t === "str") {
        appendText(decodePdfString(prev1.v, curFont));
      } else if (tk.v === "'" && prev1?.t === "str") {
        lineMatrix = mulMatrix([1, 0, 0, 1, 0, -12], lineMatrix);
        appendText(decodePdfString(prev1.v, curFont));
      } else if (tk.v === "TJ") {
        let piece = "";
        for (const it of arrItems) {
          if (it.t === "str") piece += decodePdfString(it.v, curFont);
          else if (it.t === "num" && it.v < -160) piece += " ";
        }
        appendText(piece);
        arrItems = [];
      } else if (tk.v === "Do" && prev1?.t === "name") {
        const xid = res.xobjects.get(prev1.v);
        if (xid) {
          const xbody = objs.get(xid) ?? "";
          if (/\/Subtype\s*\/Form\b/.test(xbody)) {
            const xst = await getStream(xid);
            if (xst) {
              const xres = await collectResources(xbody, res);
              ctmStack.push([...curCtm()]);
              await renderContentStream(bytesToLatin1(xst), xres, state, ctmStack, depth + 1);
              ctmStack.pop();
            }
          }
        }
      }
    }
  }

  for (const page of pages.slice(0, maxPages)) {
    const body = objs.get(page.id) ?? "";
    const contentRefs: number[] = [];
    const cArr = /\/Contents\s*\[([\s\S]*?)\]/.exec(body);
    if (cArr) {
      for (const r of cArr[1].matchAll(/(\d+)\s+\d+\s+R/g)) contentRefs.push(Number(r[1]));
    } else {
      const cOne = /\/Contents\s+(\d+)\s+\d+\s+R/.exec(body);
      if (cOne) contentRefs.push(Number(cOne[1]));
    }

    let contentStr = "";
    for (const cid of contentRefs) {
      const st = await getStream(cid);
      if (st) contentStr += `${bytesToLatin1(st)}\n`;
    }

    const state = { lastY: null as number | null, lastEndX: null as number | null, out: "" };
    await renderContentStream(contentStr, page.resources, state);
    const cleanedPage = state.out
      .replace(/[ \t]+/g, " ")
      .replace(/ +([,.;:!?])/g, "$1")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
    if (cleanedPage) pagesText.push(cleanedPage);
  }

  return {
    text: pagesText.join("\n\n"),
    pageCount,
  };
}
