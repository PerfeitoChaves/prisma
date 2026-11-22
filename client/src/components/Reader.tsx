import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  BookOpen,
  ExternalLink,
  FileText,
  Landmark,
  Loader2,
  RotateCw,
  Scale,
  Search,
} from "lucide-react";
import { cn } from "../utils/cn";
import { enrichOfficialDocument } from "../utils/officialGovService";
import {
  SPECTRUM_ZONES,
  outletById,
  spectrumInfo,
  themeLabel,
  type OfficialDocument,
  type Story,
} from "../data/news";
import { CoverageCard } from "./Comparator";
import { IArrowLeft, IBolt, IBookmark, ICompare, IEye, ITarget } from "./icons";
import { AiBadge, ShareButton, markNumbers, prefersReducedMotion } from "./ui";

const SCALES = [0.95, 1.05, 1.15, 1.25];

function splitParagraphs(text: string): string[] {
  return text
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);
}

function ExpandableOfficialText({
  text,
  previewLimit,
  expandLabel,
  bordered,
}: {
  text: string;
  previewLimit: number;
  expandLabel: string;
  bordered?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const needsTrunc = text.length > previewLimit;
  const visible =
    expanded || !needsTrunc
      ? text
      : `${text.slice(0, previewLimit).replace(/\s+\S*$/, "")}…`;
  const paragraphs = splitParagraphs(visible);

  return (
    <div className={cn(bordered && "border-l-2 border-official pl-4")}>
      <div className="space-y-3">
        {paragraphs.map((p, idx) => (
          <p
            key={idx}
            className="text-[0.95em] leading-[1.7] text-ink whitespace-pre-line"
          >
            {markNumbers(p)}
          </p>
        ))}
      </div>
      {needsTrunc && (
        <button
          type="button"
          onClick={() => setExpanded((e) => !e)}
          className="mt-3 text-[0.78em] font-semibold text-official hover:underline cursor-pointer"
        >
          {expanded ? "Recolher texto" : expandLabel}
        </button>
      )}
    </div>
  );
}

function OfficialMetadataPanel({
  doc,
  showAllAuthors,
  onToggleAuthors,
}: {
  doc: OfficialDocument;
  showAllAuthors: boolean;
  onToggleAuthors: () => void;
}) {
  const authors = doc.authors ?? [];
  const keywords = doc.keywords ?? [];
  const citedLaws = doc.citedLaws ?? [];
  const visibleAuthors = showAllAuthors ? authors : authors.slice(0, 3);
  const hiddenCount = Math.max(0, authors.length - 3);

  const hasContent =
    authors.length > 0 ||
    Boolean(doc.status) ||
    Boolean(doc.dispatch) ||
    keywords.length > 0 ||
    citedLaws.length > 0;

  if (!hasContent) return null;

  return (
    <section className="mt-6 rounded-xl border border-rule bg-paper2 p-4 space-y-3 text-[0.82em]">
      {authors.length > 0 && (
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
          <span className="font-semibold text-ink2">Autoria:</span>
          <span className="text-ink">{visibleAuthors.join(", ")}</span>
          {hiddenCount > 0 && (
            <button
              type="button"
              onClick={onToggleAuthors}
              className="font-semibold text-official hover:underline cursor-pointer"
            >
              {showAllAuthors ? "Mostrar menos" : `+${hiddenCount} parlamentares`}
            </button>
          )}
        </div>
      )}

      {doc.status && (
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
          <span className="font-semibold text-ink2">Situação:</span>
          <span className="text-ink">{doc.status}</span>
        </div>
      )}

      {doc.dispatch && (
        <div className="text-ink2 leading-relaxed">
          <span className="font-semibold text-ink2">Despacho: </span>
          <span>{doc.dispatch}</span>
        </div>
      )}

      {keywords.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
          {keywords.slice(0, 8).map((kw) => (
            <span
              key={kw}
              className="rounded-full border border-rule bg-paper px-2.5 py-0.5 text-[0.82em] text-ink2"
            >
              {kw}
            </span>
          ))}
        </div>
      )}

      {citedLaws.length > 0 && (
        <div className="border-t border-rule pt-2.5">
          <p className="mb-1.5 text-[0.85em] font-semibold text-ink2">
            Leis e artigos citados (texto vigente):
          </p>
          <div className="flex flex-wrap gap-1.5">
            {citedLaws.map((law) => (
              <a
                key={law.url}
                href={law.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 rounded-lg border border-official/30 bg-official-soft px-2.5 py-1 text-[0.84em] font-semibold text-official transition-opacity hover:opacity-85"
              >
                <Scale className="h-3 w-3 shrink-0" />
                <span>{law.label}</span>
                <ExternalLink className="h-2.5 w-2.5 shrink-0 opacity-75" />
              </a>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}

export default function Reader({
  story,
  onClose,
  fontStep,
  onFontStep,
  onCompare,
  onSearchPress,
  isSaved,
  onToggleSave,
}: {
  story: Story;
  onClose: () => void;
  fontStep: number;
  onFontStep: (step: number) => void;
  onCompare: (id: string) => void;
  onSearchPress?: (query: string) => void;
  isSaved: boolean;
  onToggleSave: (id: string) => void;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [progress, setProgress] = useState(0);
  const [docState, setDocState] = useState<OfficialDocument | undefined>(story.officialDoc);
  const [extracting, setExtracting] = useState(false);
  const [extractError, setExtractError] = useState(false);
  const [showAllAuthors, setShowAllAuthors] = useState(false);

  const scale = SCALES[Math.min(fontStep, SCALES.length - 1)];
  const isPureOfficial =
    Boolean(story.isOfficial) &&
    story.coverage.length > 0 &&
    story.coverage.every((c) => outletById(c.outletId).isOfficial);
  const isLegislativeOfficial = Boolean(
    story.isOfficial &&
      (story.officialDoc?.house ||
        story.officialDoc?.pdfUrl ||
        ["PEC", "PL", "PLP", "MP"].includes(story.officialKind ?? ""))
  );
  const officialLink = isPureOfficial ? story.coverage[0]?.url : undefined;
  const searchQuery =
    story.officialCode || story.title.split("—")[0].trim().slice(0, 60);

  const activeDoc = docState ?? story.officialDoc;
  const hasExtractedText = Boolean(
    activeDoc?.normativeText || activeDoc?.justification || activeDoc?.rawExcerpt
  );

  const runEnrich = useCallback(async () => {
    setExtracting(true);
    setExtractError(false);
    try {
      const result = await enrichOfficialDocument(story);
      if (result) {
        setDocState(result);
        if (!result.normativeText && !result.justification && !result.rawExcerpt) {
          setExtractError(false);
        }
      } else {
        setExtractError(true);
      }
    } catch {
      setExtractError(true);
    } finally {
      setExtracting(false);
    }
  }, [story]);

  useEffect(() => {
    const el = scrollRef.current;
    el?.scrollTo({ top: 0 });
    setProgress(0);
    setDocState(story.officialDoc);
    setShowAllAuthors(false);
    setExtractError(false);
    setExtracting(false);
  }, [story.id, story.officialDoc]);

  useEffect(() => {
    if (!isLegislativeOfficial) return;
    const preExtracted = Boolean(
      story.officialDoc?.normativeText ||
        story.officialDoc?.justification ||
        story.officialDoc?.rawExcerpt
    );
    if (preExtracted) return;

    let cancelled = false;
    setExtracting(true);
    setExtractError(false);
    enrichOfficialDocument(story)
      .then((res) => {
        if (cancelled) return;
        if (res) setDocState(res);
      })
      .catch(() => {
        if (!cancelled) setExtractError(true);
      })
      .finally(() => {
        if (!cancelled) setExtracting(false);
      });
    return () => {
      cancelled = true;
    };
  }, [story, isLegislativeOfficial]);

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [onClose]);

  const onScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const max = el.scrollHeight - el.clientHeight;
    setProgress(max > 0 ? Math.min(1, el.scrollTop / max) : 0);
  };

  const ementaText = story.coverage[0]?.quote || story.summary;

  return (
    <div
      className="fixed inset-0 z-[70] flex flex-col bg-paper"
      role="dialog"
      aria-modal="true"
      aria-label={`Modo leitor — ${story.kicker}`}
    >
      {/* progresso de leitura */}
      <div className="absolute inset-x-0 top-0 z-20 h-[3px] bg-rule">
        <div
          className="h-full bg-press transition-[width] duration-150 ease-out"
          style={{ width: `${progress * 100}%` }}
        />
      </div>

      {/* cabeçalho do modo leitor */}
      <header className="glass z-10 flex h-14 shrink-0 items-center justify-between gap-2 border-b border-rule px-2 md:px-4">
        <button
          onClick={onClose}
          className="flex h-11 items-center gap-1.5 rounded-lg pl-2 pr-3 text-[10.5px] font-bold uppercase tracking-[0.12em] text-ink2 transition-colors hover:bg-ink/5 hover:text-ink cursor-pointer"
        >
          <IArrowLeft className="h-4 w-4" /> Voltar
        </button>

        <div className="flex min-w-0 items-center gap-2">
          <span className="hidden shrink-0 text-[9.5px] font-bold uppercase tracking-[0.2em] text-press sm:block">
            Modo leitor
          </span>
          <span className="truncate font-serif text-[14px] font-semibold text-ink2">
            {story.kicker}
          </span>
        </div>

        <div className="flex items-center gap-0.5">
          <button
            onClick={() => onFontStep(Math.max(0, fontStep - 1))}
            disabled={fontStep === 0}
            className="flex h-11 w-11 items-center justify-center rounded-lg text-ink2 transition-colors hover:bg-ink/5 disabled:opacity-30 cursor-pointer"
            aria-label="Diminuir tamanho da fonte"
          >
            <span className="font-serif text-[13px] font-bold">A</span>
            <span className="ml-0.5 text-[11px] font-bold">−</span>
          </button>
          <span className="w-10 text-center text-[10.5px] font-semibold tabular-nums text-ink3">
            {Math.round(scale * 100)}%
          </span>
          <button
            onClick={() => onFontStep(Math.min(SCALES.length - 1, fontStep + 1))}
            disabled={fontStep === SCALES.length - 1}
            className="flex h-11 w-11 items-center justify-center rounded-lg text-ink2 transition-colors hover:bg-ink/5 disabled:opacity-30 cursor-pointer"
            aria-label="Aumentar tamanho da fonte"
          >
            <span className="font-serif text-[15px] font-bold">A</span>
            <span className="ml-0.5 text-[11px] font-bold">+</span>
          </button>
          <span className="mx-1 h-6 w-px bg-rule" />
          <button
            onClick={() => onToggleSave(story.id)}
            className={cn(
              "flex h-11 w-11 items-center justify-center rounded-lg transition-colors hover:bg-ink/5 cursor-pointer",
              isSaved ? "text-ink" : "text-ink3"
            )}
            aria-label={isSaved ? "Remover dos salvos" : "Salvar para depois"}
          >
            <IBookmark className="h-5 w-5" filled={isSaved} />
          </button>
          <ShareButton
            storyId={story.id}
            title={story.title}
            className="rounded-lg border-0 hover:bg-ink/5"
          />
        </div>
      </header>

      {/* conteúdo rolagem */}
      <div ref={scrollRef} onScroll={onScroll} className="flex-1 overflow-y-auto overscroll-contain">
        <article className="mx-auto max-w-[680px] px-5 py-8 md:py-12" style={{ fontSize: `${16 * scale}px` }}>
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-[0.75em] font-semibold text-press">
              {isPureOfficial ? "Registro oficial" : "Análise imparcial"} · {themeLabel(story.theme)}
            </p>
            {story.isOfficial && (
              <span className="inline-flex items-center gap-1 rounded-md bg-official px-2 py-0.5 font-mono text-[0.68em] font-semibold text-official-ink">
                <Landmark className="h-3 w-3" />
                {story.officialCode || "Fonte oficial"}
              </span>
            )}
            {story.isAiGenerated && <AiBadge />}
          </div>

          <h1 className="mt-3 font-display text-[1.6em] font-bold leading-[1.18] tracking-[-0.025em] text-ink sm:text-[1.85em]">
            {story.title}
          </h1>

          <div className="mt-3.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[0.82em] text-ink3">
            <span>{story.time}</span>
            <span>{story.readTime} min de leitura</span>
            {isPureOfficial ? (
              <span>
                {activeDoc?.house === "camara"
                  ? "Câmara dos Deputados"
                  : activeDoc?.house === "senado"
                  ? "Senado Federal"
                  : story.officialOrgan || "Órgão oficial"}
              </span>
            ) : (
              <span>
                {story.coverage.length} veículos · {story.coverage.length} trechos
              </span>
            )}
          </div>

          <div className="mt-5 flex flex-wrap items-center justify-between gap-2.5 border-y border-rule py-3">
            <span className="inline-flex items-center gap-2 text-[0.75em] font-medium text-ink2">
              <span className="animate-pulse-soft h-2 w-2 rounded-full bg-leaf" />
              <span>
                {story.stamp}
                {activeDoc?.pageCount ? ` · ${activeDoc.pageCount} págs.` : ""}
              </span>
            </span>

            {isPureOfficial ? (
              <div className="flex flex-wrap items-center gap-2">
                {activeDoc?.pdfUrl ? (
                  <a
                    href={activeDoc.pdfUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 rounded-lg bg-official px-3 py-1 text-[0.72em] font-semibold text-official-ink hover:opacity-90"
                  >
                    Abrir PDF oficial <ExternalLink className="h-3 w-3" />
                  </a>
                ) : (
                  officialLink &&
                  officialLink.startsWith("http") && (
                    <a
                      href={officialLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded-lg bg-official px-3 py-1 text-[0.72em] font-semibold text-official-ink hover:opacity-90"
                    >
                      Portal oficial <ExternalLink className="h-3 w-3" />
                    </a>
                  )
                )}
                {activeDoc?.pdfUrl &&
                  officialLink &&
                  officialLink.startsWith("http") &&
                  officialLink !== activeDoc.pdfUrl && (
                    <a
                      href={officialLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded-lg border border-rule px-2.5 py-1 text-[0.72em] font-medium text-ink2 hover:border-ink/30 hover:text-ink"
                    >
                      Ficha de tramitação <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
              </div>
            ) : (
              <span className="text-[0.75em] font-medium text-ink3">
                Leitura guiada em 3 blocos
              </span>
            )}
          </div>

          {extracting && (
            <div className="mt-4 flex items-center gap-2 rounded-xl border border-official/25 bg-official-soft/60 px-3.5 py-2.5 text-[0.78em] font-medium text-official">
              <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
              <span>Extraindo texto oficial e justificação do PDF…</span>
            </div>
          )}

          {extractError && !extracting && !hasExtractedText && (
            <div className="mt-4 flex items-center justify-between gap-2 rounded-xl border border-rule bg-paper2 px-3.5 py-2.5 text-[0.78em] text-ink2">
              <span>Não foi possível extrair automaticamente o PDF desta proposição.</span>
              <button
                type="button"
                onClick={() => void runEnrich()}
                className="inline-flex shrink-0 items-center gap-1 font-semibold text-official hover:underline cursor-pointer"
              >
                <RotateCw className="h-3 w-3" /> Tentar novamente
              </button>
            </div>
          )}

          {activeDoc && (
            <OfficialMetadataPanel
              doc={activeDoc}
              showAllAuthors={showAllAuthors}
              onToggleAuthors={() => setShowAllAuthors((v) => !v)}
            />
          )}

          {story.image && (
            <figure className="mt-6">
              <img
                src={story.image}
                alt={story.caption ?? story.title}
                className="photo h-auto w-full rounded-xl border border-rule object-cover"
              />
              {story.caption && (
                <figcaption className="mt-2 text-[0.75em] leading-snug text-ink3">
                  {story.caption}
                </figcaption>
              )}
            </figure>
          )}

          {isPureOfficial ? (
            <>
              {/* ── bloco 1 · ementa oficial ── */}
              <section className="mt-9">
                <SectionHead
                  icon={<FileText className="h-4.5 w-4.5" />}
                  title="Ementa oficial"
                  sub="objeto formal da proposição"
                />
                <p className="mt-4 border-b border-rule pb-4 text-[0.98em] leading-[1.65] text-ink">
                  {markNumbers(ementaText)}
                </p>
              </section>

              {/* ── bloco 2 · justificação ── */}
              {activeDoc?.justification && (
                <section className="mt-9">
                  <SectionHead
                    icon={<BookOpen className="h-4.5 w-4.5" />}
                    title="Justificação"
                    sub="por que propõem a mudança"
                  />
                  <div className="mt-4">
                    <ExpandableOfficialText
                      text={activeDoc.justification}
                      previewLimit={1800}
                      expandLabel="Ler justificação completa"
                    />
                  </div>
                </section>
              )}

              {/* ── bloco 3 · texto integral ou trecho extraído ── */}
              {(activeDoc?.normativeText || activeDoc?.rawExcerpt) && (
                <section className="mt-9">
                  <SectionHead
                    icon={<Scale className="h-4.5 w-4.5" />}
                    title={
                      activeDoc.normativeText
                        ? "Texto integral da proposta"
                        : "Trecho extraído do documento"
                    }
                    sub={
                      activeDoc.normativeText
                        ? "artigos alterados ou inseridos"
                        : "conteúdo primário do PDF"
                    }
                  />
                  <div className="mt-4">
                    <ExpandableOfficialText
                      text={(activeDoc.normativeText || activeDoc.rawExcerpt)!}
                      previewLimit={2200}
                      expandLabel="Ler texto completo"
                      bordered
                    />
                  </div>
                </section>
              )}

              {/* ── fallback se o PDF for imagem/escaneado ou sem texto extraível ── */}
              {!extracting && !hasExtractedText && (
                <section className="mt-9">
                  <div className="rounded-xl border border-official/30 bg-official-soft/60 p-5">
                    <p className="text-[0.94em] leading-[1.6] text-ink">
                      O inteiro teor desta proposição está disponível no documento PDF oficial
                      do órgão emissor.
                    </p>
                    {(activeDoc?.pdfUrl || officialLink) && (
                      <a
                        href={activeDoc?.pdfUrl || officialLink}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-official px-3.5 py-2 text-[0.8em] font-semibold text-official-ink hover:opacity-90"
                      >
                        {activeDoc?.pdfUrl ? "Abrir PDF oficial" : "Abrir no portal oficial"}{" "}
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    )}
                  </div>
                </section>
              )}

              {/* ── nota institucional & repercussão ── */}
              <section className="mt-9">
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rule bg-paper2 p-4">
                  <div className="min-w-0">
                    <p className="text-[0.76em] font-semibold text-official">
                      Fonte institucional primária · sem interferência editorial
                    </p>
                    <p className="mt-0.5 text-[0.76em] text-ink3">
                      Quer ver como a imprensa repercutiu esta pauta?
                    </p>
                  </div>
                  {onSearchPress && (
                    <button
                      type="button"
                      onClick={() => onSearchPress(searchQuery)}
                      className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-rule bg-paper px-3 text-[0.78em] font-semibold text-ink transition-colors hover:border-ink/40 cursor-pointer"
                    >
                      <Search className="h-3.5 w-3.5" /> Buscar repercussão na imprensa
                    </button>
                  )}
                </div>
              </section>
            </>
          ) : (
            <>
              {/* ── bloco 1 · consenso ── */}
              <section className="mt-10">
                <SectionHead
                  icon={<ITarget className="h-4.5 w-4.5" />}
                  title="Consenso factual"
                  sub="o que todas as redações confirmam"
                />
                <ol className="mt-4">
                  {story.consensus.map((t, i) => (
                    <li key={i} className="flex gap-3.5 border-b border-rule py-3.5">
                      <span className="font-mono text-[0.88em] font-semibold leading-relaxed text-ink3 tabular-nums">
                        {String(i + 1).padStart(2, "0")}
                      </span>
                      <p className="text-[0.96em] leading-[1.65] text-ink">{markNumbers(t)}</p>
                    </li>
                  ))}
                </ol>
              </section>

              {/* ── bloco 2 · divergências ── */}
              {story.divergences.length > 0 && (
                <section className="mt-10">
                  <SectionHead
                    icon={<IBolt className="h-4.5 w-4.5" />}
                    title="Onde as versões divergem"
                    sub="contraste de enquadramentos"
                  />
                  <div className="mt-4 space-y-6">
                    {story.divergences.map((d, i) => (
                      <div key={i}>
                        <h3 className="font-display text-[1.02em] font-semibold leading-snug text-ink">
                          {String(i + 1).padStart(2, "0")} · {d.point}
                        </h3>
                        <div className="mt-3 grid gap-3 sm:grid-cols-2">
                          {d.positions.map((p) => {
                            const o = outletById(p.outletId);
                            const z = spectrumInfo(o.spectrum);
                            return (
                              <div key={p.outletId} className="rounded-xl border border-rule bg-paper2 p-3.5">
                                <div className="flex items-center gap-2">
                                  <span
                                    className="flex h-[18px] min-w-[28px] items-center justify-center rounded px-1 text-[0.55em] font-bold text-white"
                                    style={{ background: o.color }}
                                  >
                                    {o.short}
                                  </span>
                                  <span className="text-[0.75em] font-semibold text-ink">{o.name}</span>
                                  <span
                                    className="ml-auto text-[0.65em] font-semibold"
                                    style={{ color: SPECTRUM_ZONES[z.zone].color }}
                                  >
                                    {z.label}
                                  </span>
                                </div>
                                <p className="mt-2 text-[0.86em] leading-relaxed text-ink2">{p.take}</p>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {/* ── bloco 3 · ponto cego comum ── */}
              <section className="mt-10">
                <SectionHead
                  icon={<IEye className="h-4.5 w-4.5" />}
                  title="Ponto cego comum"
                  sub="o que nenhuma redação apurou"
                />
                <div className="mt-4 rounded-xl border border-inkblue/25 bg-blue-500/8 p-5 dark:bg-inkblue/12">
                  <p className="text-[0.95em] leading-[1.65] text-ink">{story.blindSpot}</p>
                  <p className="mt-3 text-[0.72em] font-semibold text-inkblue">
                    0 de {story.coverage.length} veículos trataram desse ponto
                  </p>
                </div>
              </section>

              {/* ── documento oficial anexado para pautas híbridas ── */}
              {(activeDoc?.justification || activeDoc?.normativeText) && (
                <section className="mt-10">
                  <SectionHead
                    icon={<Landmark className="h-4.5 w-4.5" />}
                    title="Documento oficial anexado"
                    sub="texto primário do ato ou proposição"
                  />
                  {activeDoc.justification && (
                    <div className="mt-4">
                      <ExpandableOfficialText
                        text={activeDoc.justification}
                        previewLimit={1500}
                        expandLabel="Ler justificação completa"
                      />
                    </div>
                  )}
                  {activeDoc.normativeText && (
                    <div className="mt-4">
                      <ExpandableOfficialText
                        text={activeDoc.normativeText}
                        previewLimit={1800}
                        expandLabel="Ler texto completo"
                        bordered
                      />
                    </div>
                  )}
                </section>
              )}

              {/* ── redação por redação ── */}
              <section className="mt-11">
                <h3 className="font-display text-[1.25em] font-bold leading-tight text-ink">
                  Redação por redação
                </h3>
                <p className="mt-1 text-[0.82em] leading-relaxed text-ink2">
                  Manchetes originais, trechos literais publicados e o que ficou de fora em cada
                  cobertura.
                </p>
                <div className="mt-5 space-y-4">
                  {story.coverage.map((c) => (
                    <CoverageCard key={c.outletId} c={c} o={outletById(c.outletId)} />
                  ))}
                </div>
              </section>
            </>
          )}

          {/* ── encerramento ── */}
          <div className="mt-12 border-t border-rule pb-8 pt-6 text-center">
            <p className="text-[0.75em] font-medium text-ink3">
              {isPureOfficial
                ? `Fim do documento oficial — ${story.officialCode || story.officialOrgan || "Brasília"}`
                : `Fim da análise — ${story.coverage.length} veículos · ${story.coverage.length} trechos verificados`}
            </p>
            {(!isPureOfficial || story.coverage.length > 1) && (
              <button
                onClick={() => onCompare(story.id)}
                className="mt-4 inline-flex h-10 items-center gap-2 rounded-lg border border-rule bg-paper2 px-4 text-[0.78em] font-semibold text-ink transition-colors hover:border-ink/40 hover:bg-ink hover:text-paper2 cursor-pointer"
              >
                <ICompare className="h-4 w-4" /> Ver lado a lado no comparador
              </button>
            )}
            <div className="mt-4">
              <button
                onClick={() =>
                  scrollRef.current?.scrollTo({
                    top: 0,
                    behavior: prefersReducedMotion() ? "auto" : "smooth",
                  })
                }
                className="text-[0.75em] font-medium text-ink3 underline underline-offset-4 hover:text-ink cursor-pointer"
              >
                ↑ Voltar ao topo
              </button>
            </div>
          </div>
        </article>
      </div>
    </div>
  );
}

function SectionHead({ icon, title, sub }: { icon: ReactNode; title: string; sub: string }) {
  return (
    <div className="flex items-center gap-3">
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-paper-deep text-ink">
        {icon}
      </span>
      <div>
        <h2 className="font-display text-[1.22em] font-bold leading-tight text-ink">{title}</h2>
        <p className="mt-0.5 text-[0.75em] text-ink3">
          {sub}
        </p>
      </div>
    </div>
  );
}
