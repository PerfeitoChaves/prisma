import type { OfficialDocument, OfficialKind, Story } from "../data/news";
import {
  cleanLegislativeText,
  extractCitedLaws,
  isAllowedOfficialPdfUrl,
  splitLegislativeSections,
} from "./officialDocParser";
import { extractPdfText } from "./pdfTextExtractor";
import { formatTime, parseIsoMs } from "./storyMapper";

const CACHE_KEY = "prisma-official-gov-v2";
const CACHE_TTL_MS = 15 * 60_000;
const DOC_CACHE_PREFIX = "prisma-official-doc-v1:";
const MAX_CLIENT_PDF_BYTES = 6 * 1024 * 1024;

const docMemoryCache = new Map<string, OfficialDocument>();
const docInflight = new Map<string, Promise<OfficialDocument | null>>();

interface CamaraProposicao {
  id: number;
  siglaTipo?: string;
  numero?: number | string;
  ano?: number | string;
  ementa?: string;
  dataApresentacao?: string;
}

interface CamaraProposicaoDetail {
  id?: number;
  ementa?: string;
  keywords?: string | null;
  urlInteiroTeor?: string | null;
  statusProposicao?: {
    descricaoSituacao?: string | null;
    despacho?: string | null;
  } | null;
}

interface SenadoProcesso {
  id?: number;
  codigoMateria?: number;
  identificacao?: string;
  ementa?: string;
  autoria?: string;
  situacaoAtual?: string;
  dataApresentacao?: string;
  dataUltimaAtualizacao?: string;
  urlDocumento?: string;
}

interface SenadoProcessoDetail {
  id?: number;
  situacaoAtual?: string;
  conteudo?: { ementa?: string };
  documento?: {
    url?: string;
    indexacao?: string;
    autoria?: Array<{
      autor?: string;
      siglaPartido?: string;
      uf?: string;
    }>;
  };
}

function truncateText(text: string, maxLen: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= maxLen) return clean;
  const cut = clean.slice(0, maxLen).replace(/\s+\S*$/, "").replace(/[.,;:]+$/, "");
  return `${cut}…`;
}

function normalizeBrtIso(raw?: string): { iso?: string; ms?: number; label: string } {
  if (!raw) return { label: "Brasília" };
  const s = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const iso = `${s}T12:00:00-03:00`;
    const ms = parseIsoMs(iso);
    const [, mm, dd] = s.split("-");
    return { iso, ms: ms || undefined, label: `${dd}/${mm}` };
  }
  const hasTz = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(s);
  const iso = hasTz ? s : `${s}-03:00`;
  const ms = parseIsoMs(iso);
  return { iso, ms: ms || undefined, label: formatTime(iso) };
}

function mapCamaraItem(prop: CamaraProposicao): Story | null {
  const ementa = (prop.ementa || "").replace(/\s+/g, " ").trim();
  if (!prop.id || !ementa) return null;

  const rawSigla = (prop.siglaTipo || "PL").toUpperCase();
  const sigla = rawSigla === "MPV" ? "MP" : rawSigla;
  const code = `${sigla} ${prop.numero ?? ""}/${prop.ano ?? ""}`.trim();
  const officialKind: OfficialKind =
    sigla === "PEC" ? "PEC" : sigla === "PLP" ? "PLP" : sigla === "MP" ? "MP" : "PL";
  const outletId = sigla === "PEC" ? "camara_pecs" : "camara_projetos";
  const link = `https://www.camara.leg.br/proposicoesWeb/fichadetramitacao?idProposicao=${prop.id}`;
  const dt = normalizeBrtIso(prop.dataApresentacao);
  const tipoExtenso =
    sigla === "PEC"
      ? "Proposta de Emenda à Constituição"
      : sigla === "MP"
      ? "Medida Provisória"
      : sigla === "PLP"
      ? "Projeto de Lei Complementar"
      : "Projeto de Lei";

  const officialDoc: OfficialDocument = {
    house: "camara",
    proposalId: String(prop.id),
    citedLaws: extractCitedLaws(ementa),
  };

  return {
    id: `camara-${prop.id}`,
    theme: "oficial",
    kicker: `Oficial · Câmara (${sigla})`,
    tags: [`#${sigla === "MP" ? "MedidaProvisória" : sigla === "PEC" ? "PEC" : "ProjetoDeLei"}`, "#Congresso"],
    title: `${code} — ${truncateText(ementa, 125)}`,
    summary: `${ementa} (${tipoExtenso} protocolada na Câmara dos Deputados sob o número ${code}).`,
    briefSummary: truncateText(ementa, 155),
    readTime: 2,
    time: dt.label,
    publishedAtMs: dt.ms,
    isOfficial: true,
    officialKind,
    officialCode: code,
    officialOrgan: "Câmara dos Deputados",
    officialDoc,
    stamp: "Registro oficial · Câmara dos Deputados",
    consensus: [
      `${tipoExtenso} ${code} registrada oficialmente no sistema da Câmara dos Deputados.`,
      ementa,
    ],
    divergences: [],
    blindSpot: "Documento primário oficial. Use a busca para acompanhar a repercussão editorial na imprensa.",
    coverage: [
      {
        outletId,
        framing: "Documento oficial",
        headline: `${code} — ${truncateText(ementa, 110)}`,
        quote: ementa,
        emphasized: [tipoExtenso, "Ficha de tramitação oficial na Câmara"],
        omitted: [],
        url: link,
        published: dt.label,
      },
    ],
  };
}

function mapSenadoItem(item: SenadoProcesso): Story | null {
  const code = (item.identificacao || "").replace(/\s+/g, " ").trim();
  const ementa = (item.ementa || "").replace(/\s+/g, " ").trim();
  if (!code || !ementa) return null;

  const upperCode = code.toUpperCase();
  const officialKind: OfficialKind = upperCode.startsWith("PEC")
    ? "PEC"
    : upperCode.startsWith("MP")
    ? "MP"
    : upperCode.startsWith("PLP")
    ? "PLP"
    : "PL";

  const link = item.codigoMateria
    ? `https://www25.senado.leg.br/web/atividade/materias/-/materia/${item.codigoMateria}`
    : item.urlDocumento || "https://www25.senado.leg.br/web/atividade/materias";
  const dt = normalizeBrtIso(item.dataUltimaAtualizacao || item.dataApresentacao);
  const situacao = (item.situacaoAtual || "").trim();
  const autoria = item.autoria ? truncateText(item.autoria, 110) : "";

  const extras = [
    situacao ? `Situação: ${situacao}` : "",
    autoria ? `Autoria: ${autoria}` : "",
  ].filter(Boolean);

  const authors = item.autoria
    ? item.autoria
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 15)
    : undefined;

  const pdfUrl =
    item.urlDocumento && isAllowedOfficialPdfUrl(item.urlDocumento)
      ? item.urlDocumento
      : undefined;

  const officialDoc: OfficialDocument = {
    house: "senado",
    proposalId: item.id
      ? String(item.id)
      : item.codigoMateria
      ? String(item.codigoMateria)
      : undefined,
    pdfUrl,
    status: situacao || undefined,
    authors,
    citedLaws: extractCitedLaws(ementa),
  };

  return {
    id: `senado-${item.codigoMateria ?? item.id ?? code.replace(/\W+/g, "-")}`,
    theme: "oficial",
    kicker: "Oficial · Senado Federal",
    tags: [upperCode.startsWith("PEC") ? "#PEC" : "#ProjetoDeLei", "#Congresso"],
    title: `${code} — ${truncateText(ementa, 125)}`,
    summary: extras.length > 0 ? `${ementa} (${extras.join(" · ")})` : ementa,
    briefSummary: situacao ? `${truncateText(ementa, 120)} · ${situacao}` : truncateText(ementa, 155),
    readTime: 2,
    time: dt.label,
    publishedAtMs: dt.ms,
    isOfficial: true,
    officialKind,
    officialCode: code,
    officialOrgan: "Senado Federal",
    officialDoc,
    stamp: "Registro oficial · Senado Federal",
    consensus: [
      `Matéria legislativa ${code} registrada no Senado Federal.`,
      ementa,
      ...(situacao ? [`Situação atual: ${situacao}.`] : []),
    ],
    divergences: [],
    blindSpot: "Documento primário oficial. Use a busca para acompanhar a repercussão editorial na imprensa.",
    coverage: [
      {
        outletId: "senado_proposicoes",
        framing: "Documento oficial",
        headline: `${code} — ${truncateText(ementa, 110)}`,
        quote: ementa,
        emphasized: [situacao || "Tramitação no Senado Federal", autoria || "Proposição legislativa"],
        omitted: [],
        url: link,
        published: dt.label,
      },
    ],
  };
}

function readCache(): Story[] | null {
  try {
    const raw = sessionStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { ts: number; stories: Story[] };
    if (!parsed || Date.now() - parsed.ts > CACHE_TTL_MS || !Array.isArray(parsed.stories)) {
      return null;
    }
    return parsed.stories;
  } catch {
    return null;
  }
}

function writeCache(stories: Story[]): void {
  try {
    sessionStorage.setItem(CACHE_KEY, JSON.stringify({ ts: Date.now(), stories }));
  } catch {
    /* ignore storage quota */
  }
}

function readDocCache(storyId: string): OfficialDocument | null {
  if (docMemoryCache.has(storyId)) return docMemoryCache.get(storyId)!;
  try {
    const raw = sessionStorage.getItem(`${DOC_CACHE_PREFIX}${storyId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as OfficialDocument;
    if (parsed && typeof parsed === "object") {
      docMemoryCache.set(storyId, parsed);
      return parsed;
    }
  } catch {
    /* ignore storage error */
  }
  return null;
}

function writeDocCache(storyId: string, doc: OfficialDocument): void {
  docMemoryCache.set(storyId, doc);
  try {
    sessionStorage.setItem(`${DOC_CACHE_PREFIX}${storyId}`, JSON.stringify(doc));
  } catch {
    /* ignore quota */
  }
}

async function fetchJsonWithTimeout<T>(url: string): Promise<T | null> {
  const res = await fetch(url, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) return null;
  return (await res.json()) as T;
}

async function fetchOfficialPdfBuffer(pdfUrl: string): Promise<ArrayBuffer | null> {
  if (!isAllowedOfficialPdfUrl(pdfUrl)) return null;
  const encoded = encodeURIComponent(pdfUrl);
  const endpoints = [`./api/official-pdf?url=${encoded}`];
  if (typeof window !== "undefined" && window.location.hostname !== "pchaves.org") {
    endpoints.push(`https://pchaves.org/prisma/api/official-pdf?url=${encoded}`);
  }

  for (const endpoint of endpoints) {
    try {
      const res = await fetch(endpoint, { signal: AbortSignal.timeout(14_000) });
      if (!res.ok) continue;
      const ab = await res.arrayBuffer();
      if (ab.byteLength < 100 || ab.byteLength > MAX_CLIENT_PDF_BYTES) continue;
      const head = new Uint8Array(ab.slice(0, 4));
      const magic = String.fromCharCode(...head);
      const ct = (res.headers.get("content-type") || "").toLowerCase();
      if (magic === "%PDF" || ct.includes("pdf")) {
        return ab;
      }
    } catch {
      /* tenta próximo endpoint */
    }
  }
  return null;
}

function resolveHouseAndId(story: Story): {
  house?: "camara" | "senado";
  proposalId?: string;
} {
  let house = story.officialDoc?.house;
  let proposalId = story.officialDoc?.proposalId;

  if (!proposalId) {
    if (story.id.startsWith("camara-")) {
      house = "camara";
      proposalId = story.id.slice("camara-".length);
    } else if (story.id.startsWith("senado-")) {
      const candidate = story.id.slice("senado-".length);
      if (/^\d+$/.test(candidate)) {
        house = "senado";
        proposalId = candidate;
      }
    }
  }

  if (!house || !proposalId) {
    for (const c of story.coverage) {
      const camMatch = /idProposicao=(\d+)/i.exec(c.url || "");
      if (camMatch) {
        house = "camara";
        proposalId = camMatch[1];
        break;
      }
      const senMatch = /\/materia\/(\d+)/i.exec(c.url || "");
      if (senMatch) {
        house = "senado";
        proposalId = senMatch[1];
        break;
      }
    }
  }

  return { house, proposalId };
}

/**
 * Carrega metadados legislativos ao vivo e extrai texto integral + justificação do PDF
 * oficial para pautas que ainda não possuem texto completo pré-processado.
 */
export async function enrichOfficialDocument(story: Story): Promise<OfficialDocument | null> {
  const existing = story.officialDoc;
  if (existing && (existing.normativeText || existing.justification || existing.rawExcerpt)) {
    return existing;
  }

  const cached = readDocCache(story.id);
  if (cached && (cached.normativeText || cached.justification || cached.rawExcerpt)) {
    return cached;
  }

  const inflight = docInflight.get(story.id);
  if (inflight) return inflight;

  const task = (async (): Promise<OfficialDocument | null> => {
    const { house, proposalId } = resolveHouseAndId(story);
    const merged: OfficialDocument = {
      ...(existing ?? {}),
      ...(cached ?? {}),
      house: existing?.house ?? house,
      proposalId: existing?.proposalId ?? proposalId,
    };

    try {
      if (merged.house === "camara" && merged.proposalId) {
        const [detailRes, autRes] = await Promise.allSettled([
          fetchJsonWithTimeout<{ dados?: CamaraProposicaoDetail }>(
            `https://dadosabertos.camara.leg.br/api/v2/proposicoes/${merged.proposalId}`
          ),
          fetchJsonWithTimeout<{ dados?: Array<{ nome?: string }> }>(
            `https://dadosabertos.camara.leg.br/api/v2/proposicoes/${merged.proposalId}/autores`
          ),
        ]);

        if (detailRes.status === "fulfilled" && detailRes.value?.dados) {
          const d = detailRes.value.dados;
          if (d.urlInteiroTeor && isAllowedOfficialPdfUrl(d.urlInteiroTeor)) {
            merged.pdfUrl = d.urlInteiroTeor;
          }
          if (d.statusProposicao?.descricaoSituacao) {
            merged.status = d.statusProposicao.descricaoSituacao.trim();
          }
          if (d.statusProposicao?.despacho) {
            merged.dispatch = truncateText(d.statusProposicao.despacho, 450);
          }
          if (d.keywords) {
            merged.keywords = d.keywords
              .split(";")
              .map((k) => k.trim())
              .filter(Boolean)
              .slice(0, 10);
          }
        }

        if (autRes.status === "fulfilled" && Array.isArray(autRes.value?.dados)) {
          const names = autRes.value.dados
            .map((a) => (a.nome || "").trim())
            .filter(Boolean);
          if (names.length > 0) merged.authors = [...new Set(names)].slice(0, 15);
        }
      } else if (merged.house === "senado" && merged.proposalId) {
        let detail = await fetchJsonWithTimeout<SenadoProcessoDetail>(
          `https://legis.senado.leg.br/dadosabertos/processo/${merged.proposalId}?v=1`
        ).catch(() => null);

        if (!detail || (!detail.documento && !detail.conteudo)) {
          const byMat = await fetchJsonWithTimeout<SenadoProcesso[]>(
            `https://legis.senado.leg.br/dadosabertos/processo?codigoMateria=${merged.proposalId}&v=1`
          ).catch(() => null);
          const proc = Array.isArray(byMat) ? byMat[0] : null;
          if (proc?.urlDocumento && isAllowedOfficialPdfUrl(proc.urlDocumento)) {
            merged.pdfUrl = proc.urlDocumento;
          }
          if (proc?.situacaoAtual && !merged.status) merged.status = proc.situacaoAtual;
          if (proc?.id) {
            detail = await fetchJsonWithTimeout<SenadoProcessoDetail>(
              `https://legis.senado.leg.br/dadosabertos/processo/${proc.id}?v=1`
            ).catch(() => null);
          }
        }

        if (detail?.documento) {
          if (detail.documento.url && isAllowedOfficialPdfUrl(detail.documento.url)) {
            merged.pdfUrl = detail.documento.url;
          }
          if (detail.documento.indexacao) {
            merged.keywords = detail.documento.indexacao
              .replace(/\.+$/, "")
              .split(",")
              .map((k) => k.replace(/\./g, "").trim())
              .filter(Boolean)
              .slice(0, 10);
          }
          if (Array.isArray(detail.documento.autoria) && detail.documento.autoria.length > 0) {
            const parsedAuthors = detail.documento.autoria
              .filter((a) => a.autor)
              .map((a) => {
                const partyUf = [a.siglaPartido, a.uf].filter(Boolean).join("/");
                return partyUf ? `${a.autor} (${partyUf})` : String(a.autor);
              });
            if (parsedAuthors.length > 0) merged.authors = [...new Set(parsedAuthors)].slice(0, 15);
          }
        }
        if (detail?.situacaoAtual && !merged.status) {
          merged.status = detail.situacaoAtual;
        }
      }

      if (merged.pdfUrl && isAllowedOfficialPdfUrl(merged.pdfUrl)) {
        const pdfBuf = await fetchOfficialPdfBuffer(merged.pdfUrl);
        if (pdfBuf) {
          const { text, pageCount } = await extractPdfText(pdfBuf, 12);
          if (pageCount > 0) merged.pageCount = pageCount;
          const cleaned = cleanLegislativeText(text);
          if (cleaned) {
            const sections = splitLegislativeSections(cleaned);
            if (sections.normativeText) merged.normativeText = sections.normativeText;
            if (sections.justification) merged.justification = sections.justification;
            if (sections.rawExcerpt) merged.rawExcerpt = sections.rawExcerpt;
            merged.extractedAt = new Date().toISOString();
            const allCited = extractCitedLaws(`${story.title}\n${story.summary}\n${cleaned}`);
            if (allCited.length > 0) merged.citedLaws = allCited;
          }
        }
      }

      if (!merged.citedLaws || merged.citedLaws.length === 0) {
        merged.citedLaws = extractCitedLaws(`${story.title}\n${story.summary}`);
      }

      writeDocCache(story.id, merged);
      return merged;
    } catch {
      if (!merged.citedLaws || merged.citedLaws.length === 0) {
        merged.citedLaws = extractCitedLaws(`${story.title}\n${story.summary}`);
      }
      return merged;
    } finally {
      docInflight.delete(story.id);
    }
  })();

  docInflight.set(story.id, task);
  return task;
}

/**
 * Busca proposições oficiais recentes (PECs, PLs, PLPs e MPs) diretamente
 * nas APIs públicas Dados Abertos da Câmara e do Senado (CORS aberto, gratuito).
 */
export async function fetchLiveOfficialProposals(): Promise<Story[]> {
  const cached = readCache();
  if (cached && cached.length > 0) return cached;

  const currentYear = new Date().getFullYear();
  const [pecsRes, plsRes, senadoRes] = await Promise.allSettled([
    fetchJsonWithTimeout<{ dados?: CamaraProposicao[] }>(
      "https://dadosabertos.camara.leg.br/api/v2/proposicoes?siglaTipo=PEC&ordem=DESC&ordenarPor=id&itens=8"
    ),
    fetchJsonWithTimeout<{ dados?: CamaraProposicao[] }>(
      "https://dadosabertos.camara.leg.br/api/v2/proposicoes?siglaTipo=PL&siglaTipo=PLP&siglaTipo=MPV&ordem=DESC&ordenarPor=id&itens=10"
    ),
    fetchJsonWithTimeout<SenadoProcesso[]>(
      `https://legis.senado.leg.br/dadosabertos/processo?sigla=PEC&ano=${currentYear}&v=1`
    ),
  ]);

  const collected: Story[] = [];

  if (pecsRes.status === "fulfilled" && Array.isArray(pecsRes.value?.dados)) {
    for (const prop of pecsRes.value.dados) {
      const s = mapCamaraItem(prop);
      if (s) collected.push(s);
    }
  }

  if (plsRes.status === "fulfilled" && Array.isArray(plsRes.value?.dados)) {
    for (const prop of plsRes.value.dados) {
      const s = mapCamaraItem(prop);
      if (s) collected.push(s);
    }
  }

  if (senadoRes.status === "fulfilled" && Array.isArray(senadoRes.value)) {
    const sorted = [...senadoRes.value].sort((a, b) =>
      String(b.dataUltimaAtualizacao || b.dataApresentacao || "").localeCompare(
        String(a.dataUltimaAtualizacao || a.dataApresentacao || "")
      )
    );
    for (const item of sorted.slice(0, 8)) {
      const s = mapSenadoItem(item);
      if (s) collected.push(s);
    }
  }

  // Deduplica por id e código normalizado mantendo os mais recentes primeiro
  const deduped: Story[] = [];
  const seenIds = new Set<string>();
  const seenCodes = new Set<string>();

  for (const s of collected.sort((a, b) => (b.publishedAtMs ?? 0) - (a.publishedAtMs ?? 0))) {
    const normCode = s.officialCode?.toUpperCase().replace(/\s+/g, " ").trim();
    if (seenIds.has(s.id) || (normCode && seenCodes.has(normCode))) continue;
    seenIds.add(s.id);
    if (normCode) seenCodes.add(normCode);
    deduped.push(s);
  }

  if (deduped.length > 0) writeCache(deduped);
  return deduped;
}

/**
 * Mescla proposições oficiais ao vivo com o acervo base sem duplicar
 * códigos legislativos (ex.: PEC 22/2026) ou IDs já existentes.
 */
export function mergeOfficialStories(base: Story[], official: Story[]): Story[] {
  if (official.length === 0) return base;

  const liveCodes = new Set(
    official
      .map((s) => s.officialCode?.toUpperCase().replace(/\s+/g, " ").trim())
      .filter((c): c is string => Boolean(c))
  );

  // Remove fallbacks estáticos quando há versão ao vivo equivalente ou lista ao vivo populada
  const cleanedBase = base.filter((s) => {
    if (s.id === "oficial-agenciagov-stf-bcb" && official.length >= 2) return false;
    if (s.id.startsWith("oficial-")) {
      const code = s.officialCode?.toUpperCase().replace(/\s+/g, " ").trim();
      if (code && liveCodes.has(code)) return false;
    }
    return true;
  });

  const existingIds = new Set(cleanedBase.map((s) => s.id));
  const existingCodes = new Set(
    cleanedBase
      .map((s) => s.officialCode?.toUpperCase().replace(/\s+/g, " ").trim())
      .filter((c): c is string => Boolean(c))
  );

  const freshOfficial = official.filter((s) => {
    if (existingIds.has(s.id)) return false;
    const code = s.officialCode?.toUpperCase().replace(/\s+/g, " ").trim();
    if (code && existingCodes.has(code)) return false;
    return true;
  });

  return [...cleanedBase, ...freshOfficial];
}
