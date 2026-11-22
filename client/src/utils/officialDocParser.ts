import type { CitedLawRef } from "../data/news";

const OFFICIAL_PDF_ALLOWLIST: RegExp[] = [
  /^https:\/\/www\.camara\.leg\.br\/proposicoesWeb\/prop_mostrarintegra\?codteor=\d+$/,
  /^https:\/\/legis\.senado\.(?:gov|leg)\.br\/sdleg-getter\/dadosabertos\/documento\/[A-Za-z0-9-]+$/,
];

const HEADER_FOOTER_LINE_PATTERNS: RegExp[] = [
  /^SENADO FEDERAL$/i,
  /^C[ÂA]MARA DOS DEPUTADOS$/i,
  /^Gabinete d[oa] Senador.*$/i,
  /^Ala\s+.+CEP\s+\d.*$/i,
  /^Fone:\s*\(\d{2}\).*$/i,
  /^E-?mail:\s*\S+@\S+.*$/i,
  /^SF\/\d+\.\d+-\d+$/i,
  /^\*CD\d+\*.*$/,
  /^input_\d+.*$/i,
  /^Autenticado Eletronicamente.*$/i,
  /^Apresenta[çc][ãa]o:\s*\d{2}\/\d{2}\/\d{4}.*$/i,
  /^\d{1,3}$/,
];

const PARAGRAPH_START_RE =
  /^(?:["“]?\s*Art\.\s*\d|§\s*\d|Par[áa]grafo\s+[úu]nico|[IVXLCDM]+\s*[-–]|[a-z]\)\s|\d+\.?\s*[A-ZÀ-Ý][a-zà-ÿ]|JUSTIFICA[ÇC][ÃA]O\b|JUSTIFICATIVA\b|EXPOSI[ÇC][ÃA]O DE MOTIVOS\b|(?:EMI|EXM|EM)\s+n[º°o.]|Senhor(?:a)?\s+Presidente|O\s+CONGRESSO\s+NACIONAL|As\s+Mesas\s+da\s+C[âa]mara)/i;

const SECTION_HEADING_LINE_RE =
  /^(?:JUSTIFICA[ÇC][ÃA]O|JUSTIFICATIVA|EXPOSI[ÇC][ÃA]O\s+DE\s+MOTIVOS[^\n]*|(?:EMI|EXM|EM)\s+n[º°o.]?\s*[\d./-]+[^\n]*)$/i;

const SECTION_SPLIT_RE =
  /^(?:\s*)(?:(?:JUSTIFICA[ÇC][ÃA]O|JUSTIFICATIVA)(?:\s*:)?(?=\s|$)|EXPOSI[ÇC][ÃA]O\s+DE\s+MOTIVOS[^\n]*|(?:EMI|EXM|EM)\s+n[º°o.]?\s*[\d./-]+[^\n]*)/im;

const NORM_CODES: Array<[RegExp, string, string]> = [
  [/\bC[óo]digo Penal\b/i, "Código Penal (DL 2.848/1940)", "urn:lex:br:federal:decreto.lei:1940;2848"],
  [/\bC[óo]digo Civil\b/i, "Código Civil (Lei 10.406/2002)", "urn:lex:br:federal:lei:2002;10406"],
  [/\b(?:C[óo]digo Tribut[áa]rio Nacional|CTN)\b/i, "Código Tributário Nacional (Lei 5.172/1966)", "urn:lex:br:federal:lei:1966;5172"],
  [/\b(?:Consolida[çc][ãa]o das Leis do Trabalho|CLT)\b/i, "CLT (DL 5.452/1943)", "urn:lex:br:federal:decreto.lei:1943;5452"],
  [/\bC[óo]digo de Defesa do Consumidor\b/i, "Código de Defesa do Consumidor (Lei 8.078/1990)", "urn:lex:br:federal:lei:1990;8078"],
  [/\bC[óo]digo Eleitoral\b/i, "Código Eleitoral (Lei 4.737/1965)", "urn:lex:br:federal:lei:1965;4737"],
  [/\bEstatuto da Crian[çc]a e do Adolescente\b/i, "ECA (Lei 8.069/1990)", "urn:lex:br:federal:lei:1990;8069"],
  [/\bC[óo]digo de Processo Civil\b/i, "Código de Processo Civil (Lei 13.105/2015)", "urn:lex:br:federal:lei:2015;13105"],
  [/\bC[óo]digo de Processo Penal\b/i, "Código de Processo Penal (DL 3.689/1941)", "urn:lex:br:federal:decreto.lei:1941;3689"],
];

export function isAllowedOfficialPdfUrl(url: string): boolean {
  if (!url || typeof url !== "string") return false;
  const candidate = url.trim();
  return OFFICIAL_PDF_ALLOWLIST.some((re) => re.test(candidate));
}

export function cleanLegislativeText(raw: string): string {
  if (!raw) return "";
  let text = raw
    .replace(/\uFB00/g, "ff")
    .replace(/\uFB01/g, "fi")
    .replace(/\uFB02/g, "fl")
    .replace(/\uFB03/g, "ffi")
    .replace(/\uFB04/g, "ffl")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n");
  text = text.replace(/(\w)-\n([a-zà-ÿ])/g, "$1$2");

  const lines: string[] = [];
  for (const rawLine of text.split("\n")) {
    const line = rawLine.replace(/[ \t]+/g, " ").trim();
    if (line && HEADER_FOOTER_LINE_PATTERNS.some((p) => p.test(line))) continue;
    lines.push(line);
  }

  const paragraphs: string[] = [];
  let current = "";
  for (const line of lines) {
    if (!line) {
      if (current) {
        paragraphs.push(current);
        current = "";
      }
      continue;
    }
    if (PARAGRAPH_START_RE.test(line)) {
      if (current) paragraphs.push(current);
      current = line;
    } else if (!current) {
      current = line;
    } else if (
      SECTION_HEADING_LINE_RE.test(current) ||
      (/^PROPOSTA DE EMENDA|^PROJETO DE LEI|^MEDIDA PROVIS[ÓO]RIA/i.test(current) && current.length < 95) ||
      (/[.:;!?"]$|”$/.test(current) && /^[A-ZÀ-Ý]/.test(line) && current.length > 85)
    ) {
      paragraphs.push(current);
      current = line;
    } else {
      current = `${current} ${line}`;
    }
  }
  if (current) paragraphs.push(current);

  return paragraphs
    .map((p) => p.trim())
    .filter(Boolean)
    .join("\n\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function capText(text: string, limit: number): string {
  const clean = text.trim();
  if (clean.length <= limit) return clean;
  const cut = clean.slice(0, limit).replace(/\s+\S*$/, "").replace(/[,;:]+$/, "");
  return `${cut}…`;
}

export function splitLegislativeSections(cleaned: string): {
  normativeText?: string;
  justification?: string;
  rawExcerpt?: string;
} {
  if (!cleaned) return {};

  const match = SECTION_SPLIT_RE.exec(cleaned);
  if (match) {
    const before = cleaned.slice(0, match.index).trim();
    const after = cleaned.slice(match.index + match[0].length).trim();
    return {
      normativeText: before ? capText(before, 6000) : undefined,
      justification: after ? capText(after, 5000) : undefined,
    };
  }

  if (/^(?:"|“)?Art\.\s*\d/m.test(cleaned)) {
    return { normativeText: capText(cleaned, 6000) };
  }

  return { rawExcerpt: capText(cleaned, 6000) };
}

export function extractCitedLaws(text: string): CitedLawRef[] {
  if (!text) return [];
  const refs: CitedLawRef[] = [];
  const seen = new Set<string>();

  const addRef = (label: string, urn: string) => {
    const url = `https://normas.leg.br/?urn=${urn}`;
    if (seen.has(url) || refs.length >= 6) return;
    seen.add(url);
    refs.push({ label, url });
  };

  if (/\b(?:Constitui[çc][ãa]o Federal|Constitui[çc][ãa]o da Rep[úu]blica|ADCT|Ato das Disposi[çc][õo]es Constitucionais Transit[óo]rias)\b/i.test(text)) {
    const arts = [...text.matchAll(/\bart\.\s*(\d+[A-Za-z-]*)(?!\s*º)/g)].map((m) => m[1]);
    const uniqueArts = [...new Set(arts)].slice(0, 3);
    const hasAdct = /\b(?:ADCT|Disposi[çc][õo]es Constitucionais Transit[óo]rias)\b/i.test(text);
    const base = hasAdct ? "Constituição Federal / ADCT" : "Constituição Federal de 1988";
    const label = uniqueArts.length > 0
      ? `${base} (${uniqueArts.map((a) => `art. ${a}`).join(", ")})`
      : base;
    addRef(label, "urn:lex:br:federal:constituicao:1988-10-05;1988");
  }

  for (const m of text.matchAll(/\b(?:Lei Complementar|LC)\s*(?:n[º°o.]*\s*)?(\d+(?:\.\d+)*)(?:\s*,\s*de\s+[^,\n]{3,35}\s+de\s+|\/)(\d{4})\b/gi)) {
    addRef(`Lei Complementar nº ${m[1]}/${m[2]}`, `urn:lex:br:federal:lei.complementar:${m[2]};${m[1].replace(/\./g, "")}`);
  }

  for (const m of text.matchAll(/\bLei\s*(?:n[º°o.]*\s*)?(\d+(?:\.\d+)*)(?:\s*,\s*de\s+[^,\n]{3,35}\s+de\s+|\/)(\d{4})\b/gi)) {
    const start = m.index ?? 0;
    const prefix = text.slice(Math.max(0, start - 16), start).toLowerCase();
    if (prefix.endsWith("complementar ")) continue;
    addRef(`Lei nº ${m[1]}/${m[2]}`, `urn:lex:br:federal:lei:${m[2]};${m[1].replace(/\./g, "")}`);
  }

  for (const m of text.matchAll(/\bDecreto-Lei\s*(?:n[º°o.]*\s*)?(\d+(?:\.\d+)*)(?:\s*,\s*de\s+[^,\n]{3,35}\s+de\s+|\/)(\d{4})\b/gi)) {
    addRef(`Decreto-Lei nº ${m[1]}/${m[2]}`, `urn:lex:br:federal:decreto.lei:${m[2]};${m[1].replace(/\./g, "")}`);
  }

  for (const [pattern, label, urn] of NORM_CODES) {
    if (pattern.test(text)) addRef(label, urn);
  }

  return refs;
}
