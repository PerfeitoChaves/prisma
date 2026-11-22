import { useEffect, useMemo, useState } from "react";
import {
  ChevronDown,
  ChevronUp,
  ExternalLink,
  FileText,
  Landmark,
  LayoutGrid,
  LayoutList,
  Search,
  SlidersHorizontal,
} from "lucide-react";
import { cn } from "../utils/cn";
import {
  STORIES,
  THEMES,
  outletById,
  getStoryTags,
  themeLabel,
  type Story,
  type ThemeId,
  type TickerItem,
} from "../data/news";
import { coverageVerdict, outletToBias } from "../utils/prismaCoverage";
import {
  BiasBar,
  VerdictChip,
  SpectrumLegend,
  MiniBiasPill,
} from "./PrismaComponents";
import { Ticker, todayLong } from "./Chrome";
import {
  IBookmark,
  IClock,
  ICompare,
  IReader,
  ISearch,
} from "./icons";
import {
  AiBadge,
  Kicker,
  Reveal,
  ShareButton,
  VerifiedStamp,
} from "./ui";
import EditorialFilterBar, {
  type SortOption,
  type BlindspotFilter,
} from "./EditorialFilterBar";

type OfficialFilter =
  | "todos"
  | "legislativo"
  | "pec"
  | "pl"
  | "mp"
  | "executivo"
  | "judiciario"
  | "bc_fazenda";

const HOME_OFFICIAL_FILTERS: { id: OfficialFilter; label: string }[] = [
  { id: "todos", label: "Todos" },
  { id: "legislativo", label: "PECs & Projetos" },
  { id: "executivo", label: "Executivo & DOU" },
  { id: "judiciario", label: "Justiça & BC" },
];

const TAB_OFFICIAL_FILTERS: { id: OfficialFilter; label: string }[] = [
  { id: "todos", label: "Todos" },
  { id: "pec", label: "PECs" },
  { id: "pl", label: "Projetos de Lei" },
  { id: "mp", label: "MPs" },
  { id: "executivo", label: "Executivo & DOU" },
  { id: "judiciario", label: "Judiciário" },
  { id: "bc_fazenda", label: "BC & Fazenda" },
];

function capitalizeFirst(text: string): string {
  if (!text) return text;
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function parseTimeValue(s: Story): number {
  const t = s.time || "";
  const parts = t.split(":");
  if (parts.length === 2) {
    const h = parseInt(parts[0], 10);
    const m = parseInt(parts[1], 10);
    if (!isNaN(h) && !isNaN(m)) return h * 60 + m;
  }
  return 0;
}

function getDivergenceScore(s: Story): number {
  const divCount = s.divergences ? s.divergences.length : 0;
  let positionsCount = 0;
  if (s.divergences) {
    for (const d of s.divergences) {
      positionsCount += d.positions ? d.positions.length : 0;
    }
  }
  const coverageCount = s.coverage ? s.coverage.length : 0;
  return divCount * 100 + positionsCount * 10 + coverageCount;
}

function getConsensusScore(s: Story): number {
  const consensusCount = s.consensus ? s.consensus.length : 0;
  const divCount = s.divergences ? s.divergences.length : 0;
  const v = coverageVerdict(s);
  return consensusCount * 30 + v.balanceScore - divCount * 15;
}

function sortStories(list: Story[], sortOption: SortOption): Story[] {
  const shallow = [...list];
  switch (sortOption) {
    case "recentes":
      return shallow.sort((a, b) => {
        const msA = a.publishedAtMs ?? 0;
        const msB = b.publishedAtMs ?? 0;
        if (msA !== msB) return msB - msA;
        const scoreA = parseTimeValue(a);
        const scoreB = parseTimeValue(b);
        if (scoreA !== scoreB) return scoreB - scoreA;
        return (b.time || "").localeCompare(a.time || "");
      });
    case "divergencia":
      return shallow.sort((a, b) => getDivergenceScore(b) - getDivergenceScore(a));
    case "repercutidas":
      return shallow.sort(
        (a, b) => (b.coverage?.length ?? 0) - (a.coverage?.length ?? 0)
      );
    case "consensuais":
      return shallow.sort((a, b) => getConsensusScore(b) - getConsensusScore(a));
    default:
      return shallow;
  }
}

function filterByBlindspot(list: Story[], filter: BlindspotFilter): Story[] {
  if (filter === "todos") return list;

  return list.filter((s) => {
    const verdict = coverageVerdict(s);
    if (filter === "equilibrada") {
      return (
        verdict.tone === "balanced" ||
        verdict.balanceScore >= 60 ||
        verdict.label.toLowerCase().includes("ampla") ||
        verdict.label.toLowerCase().includes("equilibrada") ||
        verdict.label.toLowerCase().includes("plural")
      );
    }
    if (filter === "ponto_cego_direita") {
      return (
        verdict.tone === "left" ||
        verdict.label.toLowerCase().includes("ponto cego da direita") ||
        verdict.label.toLowerCase().includes("predomínio de esquerda")
      );
    }
    if (filter === "ponto_cego_esquerda") {
      return (
        verdict.tone === "right" ||
        verdict.label.toLowerCase().includes("ponto cego da esquerda") ||
        verdict.label.toLowerCase().includes("predomínio de direita")
      );
    }
    return true;
  });
}

function filterByTag(list: Story[], tag: string | null): Story[] {
  if (!tag) return list;
  const cleanTarget = tag.replace(/^#/, "").toLowerCase().trim();
  return list.filter((s) =>
    getStoryTags(s).some(
      (t) => t.replace(/^#/, "").toLowerCase().trim() === cleanTarget
    )
  );
}

function isOfficialStory(s: Story): boolean {
  return Boolean(s.isOfficial || s.theme === "oficial");
}

function matchesOfficialFilter(s: Story, filter: OfficialFilter, scope: "home" | "tab"): boolean {
  if (filter === "todos") return true;
  const kind = s.officialKind ?? "GOV";
  const srcIds = s.coverage.map((c) => c.outletId.toLowerCase()).join(" ");
  const text = `${s.title} ${s.kicker}`.toLowerCase();

  switch (filter) {
    case "pec":
      return kind === "PEC";
    case "pl":
      return kind === "PL" || kind === "PLP";
    case "mp":
      return kind === "MP";
    case "legislativo":
      return kind === "PEC" || kind === "PL" || kind === "PLP" || kind === "MP" || kind === "CONGRESSO";
    case "executivo":
      return kind === "GOV" || kind === "DOU" || srcIds.includes("planalto") || srcIds.includes("agencia_gov") || srcIds.includes("dou");
    case "judiciario":
      if (scope === "home") {
        return kind === "STF" || kind === "STJ" || kind === "TSE" || kind === "BCB" || srcIds.includes("fazenda");
      }
      return kind === "STF" || kind === "STJ" || kind === "TSE";
    case "bc_fazenda":
      return kind === "BCB" || srcIds.includes("bcb") || srcIds.includes("fazenda") || text.includes("banco central") || text.includes("fazenda");
    default:
      return true;
  }
}

function getHeadlineSnippet(s: Story): string {
  const raw = s.briefSummary || s.summary || s.title;
  const clean = raw.replace(/\s+/g, " ").trim();
  if (clean.toLowerCase() === s.title.trim().toLowerCase()) {
    const fallback = (s.summary || "").replace(/\s+/g, " ").trim();
    if (fallback && fallback.toLowerCase() !== s.title.trim().toLowerCase()) {
      return fallback;
    }
    return s.consensus[0] || "";
  }
  return clean;
}

function pickContrastingCoverage(s: Story) {
  if (s.coverage.length < 2) return [];
  const sorted = [...s.coverage].sort(
    (a, b) => outletById(a.outletId).spectrum - outletById(b.outletId).spectrum
  );
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  if (first.outletId === last.outletId) return [first];
  return [first, last];
}

export default function CoverPage({
  stories = STORIES,
  ticker,
  loading = false,
  totalStories,
  sourcesCount,
  themeCounts,
  onLoadMore,
  hasMore,
  loadingMore = false,
  onCompare,
  onRead,
  saved,
  onToggleSave,
  onSearchClick,
}: {
  stories?: Story[];
  ticker?: TickerItem[];
  loading?: boolean;
  totalStories?: number;
  sourcesCount?: number;
  themeCounts?: Record<string, number>;
  onLoadMore?: (theme?: string) => void;
  hasMore?: (theme?: string) => boolean;
  loadingMore?: boolean;
  onCompare: (id: string) => void;
  onRead: (id: string) => void;
  saved: string[];
  onToggleSave: (id: string) => void;
  onSearchClick?: (query?: string) => void;
}) {
  const [theme, setTheme] = useState<ThemeId | "todas">("todas");
  const [viewMode, setViewMode] = useState<"newsletter" | "grade">("newsletter");
  const [newsletterView, setNewsletterView] = useState<"curada" | "timeline">("curada");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [sortOption, setSortOption] = useState<SortOption>("recentes");
  const [blindspotFilter, setBlindspotFilter] = useState<BlindspotFilter>("todos");
  const [activeTag, setActiveTag] = useState<string | null>(null);
  const [homeOfficialFilter, setHomeOfficialFilter] = useState<OfficialFilter>("todos");
  const [tabOfficialFilter, setTabOfficialFilter] = useState<OfficialFilter>("todos");
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});

  const currentStories = stories.length > 0 ? stories : STORIES;
  const activeTheme = theme === "todas" ? undefined : theme;

  const loadedForTheme = activeTheme
    ? currentStories.filter((s) => s.theme === activeTheme).length
    : 0;
  useEffect(() => {
    if (activeTheme && loadedForTheme < 20 && hasMore?.(activeTheme)) {
      onLoadMore?.(activeTheme);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTheme]);

  const storyTotal = Math.max(totalStories ?? 0, currentStories.length);

  const themeFiltered = useMemo(() => {
    if (theme === "todas") return currentStories;
    return currentStories.filter((s) => s.theme === theme);
  }, [currentStories, theme]);

  const blindspotFiltered = useMemo(
    () => filterByBlindspot(themeFiltered, blindspotFilter),
    [themeFiltered, blindspotFilter]
  );

  const tagFiltered = useMemo(
    () => filterByTag(blindspotFiltered, activeTag),
    [blindspotFiltered, activeTag]
  );

  const sortedStories = useMemo(
    () => sortStories(tagFiltered, sortOption),
    [tagFiltered, sortOption]
  );

  /* Distribuição geral no espectro editorial para o Termômetro */
  const distCounts = useMemo(() => {
    const counts: Record<number, number> = { [-2]: 0, [-1]: 0, 0: 0, 1: 0, 2: 0 };
    for (const s of currentStories) {
      if (isOfficialStory(s)) continue;
      for (const c of s.coverage) {
        const b = outletToBias(c.outletId);
        counts[b] = (counts[b] ?? 0) + 1;
      }
    }
    return counts;
  }, [currentStories]);

  const activeFilterCount =
    (sortOption !== "recentes" ? 1 : 0) +
    (blindspotFilter !== "todos" ? 1 : 0) +
    (activeTag ? 1 : 0);

  const isCuratedEligible =
    viewMode === "newsletter" &&
    newsletterView === "curada" &&
    theme === "todas" &&
    sortOption === "recentes" &&
    blindspotFilter === "todos" &&
    !activeTag;

  /* Curadoria da Newsletter */
  const curatedData = useMemo(() => {
    const allSorted = sortedStories;
    const editorialPool = allSorted.filter((s) => !isOfficialStory(s));
    const officialPool = allSorted.filter(isOfficialStory);

    const multiSource = editorialPool.filter((s) => s.coverage.length >= 2);
    const singleSource = editorialPool.filter((s) => s.coverage.length < 2);
    const topCandidates = [...multiSource, ...singleSource];

    const lead = topCandidates[0] ?? allSorted[0] ?? null;
    const highlights = topCandidates.filter((s) => s.id !== lead?.id).slice(0, 4);

    const usedIds = new Set<string>([
      ...(lead ? [lead.id] : []),
      ...highlights.map((s) => s.id),
    ]);

    const officialFiltered = officialPool.filter((s) =>
      matchesOfficialFilter(s, homeOfficialFilter, "home")
    );

    const remainingEditorial = editorialPool.filter((s) => !usedIds.has(s.id));
    const rawGroups: {
      id: string;
      title: string;
      primaryTheme: ThemeId;
      items: Story[];
    }[] = [
      {
        id: "politica-brasil",
        title: "Política & Brasil",
        primaryTheme: "politica",
        items: remainingEditorial
          .filter((s) => s.theme === "politica" || s.theme === "brasil")
          .slice(0, 4),
      },
      {
        id: "economia",
        title: "Economia & Mercado",
        primaryTheme: "economia",
        items: remainingEditorial.filter((s) => s.theme === "economia").slice(0, 4),
      },
      {
        id: "mundo-guerra",
        title: "Mundo & Geopolítica",
        primaryTheme: "mundo",
        items: remainingEditorial
          .filter((s) => s.theme === "mundo" || s.theme === "guerra")
          .slice(0, 4),
      },
      {
        id: "tech-ciencia-jogos",
        title: "Tecnologia, Ciência & Games",
        primaryTheme: "tecnologia",
        items: remainingEditorial
          .filter(
            (s) =>
              s.theme === "tecnologia" ||
              s.theme === "ciencia" ||
              s.theme === "jogos"
          )
          .slice(0, 4),
      },
    ];
    const groups = rawGroups.filter((g) => g.items.length > 0);

    return {
      lead,
      highlights,
      officialTotal: officialPool.length,
      officialItems: officialFiltered.slice(0, 5),
      groups,
    };
  }, [sortedStories, homeOfficialFilter]);

  const tabOfficialStories = useMemo(() => {
    if (theme !== "oficial") return [];
    return sortedStories.filter((s) => matchesOfficialFilter(s, tabOfficialFilter, "tab"));
  }, [sortedStories, theme, tabOfficialFilter]);

  const featured = sortedStories[0];
  const gridStories = useMemo(
    () => sortedStories.filter((s) => s.id !== featured?.id),
    [sortedStories, featured]
  );

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const handleTagClick = (tag: string) => {
    const cleanCurrent = activeTag?.replace(/^#/, "").toLowerCase();
    const cleanNew = tag.replace(/^#/, "").toLowerCase();
    if (cleanCurrent === cleanNew) setActiveTag(null);
    else setActiveTag(tag);
  };

  const handleResetFilters = () => {
    setActiveTag(null);
    setBlindspotFilter("todos");
    setTheme("todas");
    setSortOption("recentes");
    setTabOfficialFilter("todos");
  };

  const quickReadMinutes = Math.max(
    3,
    Math.min(12, Math.round((sortedStories.slice(0, 12).length || 6) * 0.6))
  );

  return (
    <div className="pb-28 md:pb-16">
      {/* Fita discreta de cotações */}
      <Ticker items={ticker} />

      {/* ── Barra Sticky Minimalista de Seções + Filtros & Layout ── */}
      <div className="glass sticky top-14 z-30 border-b border-rule">
        <div className="mx-auto flex max-w-5xl items-center gap-2 px-3 py-2 sm:px-4">
          <div className="no-scrollbar flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto">
            <ThemePill
              label="Edição de hoje"
              count={storyTotal}
              active={theme === "todas"}
              onClick={() => setTheme("todas")}
            />
            {THEMES.map((t) => {
              const count = Math.max(
                themeCounts?.[t.id] ?? 0,
                currentStories.filter((s) => s.theme === t.id).length
              );
              if (count === 0 && theme !== t.id) return null;
              return (
                <ThemePill
                  key={t.id}
                  label={t.label}
                  count={count}
                  active={theme === t.id}
                  official={t.id === "oficial"}
                  onClick={() => setTheme(t.id)}
                />
              );
            })}
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => setFiltersOpen((o) => !o)}
              aria-expanded={filtersOpen}
              className={cn(
                "relative flex h-8 items-center gap-1.5 rounded-full border px-3 text-[12px] font-medium transition-colors cursor-pointer",
                filtersOpen || activeFilterCount > 0
                  ? "border-ink bg-ink text-paper2"
                  : "border-rule bg-paper text-ink2 hover:border-ink/30 hover:text-ink"
              )}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Filtros</span>
              {activeFilterCount > 0 && (
                <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-signal px-1 text-[10px] font-bold text-white">
                  {activeFilterCount}
                </span>
              )}
            </button>

            <div
              className="hidden sm:inline-flex items-center rounded-full border border-rule bg-paper2 p-0.5"
              role="group"
              aria-label="Modo de visualização"
            >
              <button
                type="button"
                onClick={() => setViewMode("newsletter")}
                className={cn(
                  "flex h-7 w-7 items-center justify-center rounded-full transition-colors cursor-pointer",
                  viewMode === "newsletter"
                    ? "bg-ink text-paper2"
                    : "text-ink3 hover:text-ink"
                )}
                aria-label="Leitura em lista"
                aria-pressed={viewMode === "newsletter"}
                title="Leitura em lista (Newsletter)"
              >
                <LayoutList className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setViewMode("grade")}
                className={cn(
                  "flex h-7 w-7 items-center justify-center rounded-full transition-colors cursor-pointer",
                  viewMode === "grade"
                    ? "bg-ink text-paper2"
                    : "text-ink3 hover:text-ink"
                )}
                aria-label="Leitura em grade"
                aria-pressed={viewMode === "grade"}
                title="Leitura em grade"
              >
                <LayoutGrid className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>

        {/* Painel Retrátil (fechado por padrão) */}
        {filtersOpen && (
          <div className="border-t border-rule bg-paper/95 pb-3.5 pt-3">
            <div className="mx-auto max-w-4xl px-3 sm:px-4">
              <SpectrumLegend counts={distCounts} />
            </div>

            <EditorialFilterBar
              sortOption={sortOption}
              onSortChange={setSortOption}
              blindspotFilter={blindspotFilter}
              onBlindspotChange={setBlindspotFilter}
              activeTag={activeTag}
              onClearTag={() => setActiveTag(null)}
              totalStories={themeFiltered.length}
              filteredCount={sortedStories.length}
            />

            {onSearchClick && (
              <div className="mx-auto mt-2.5 max-w-4xl px-3 sm:px-4">
                <button
                  type="button"
                  onClick={() => onSearchClick()}
                  className="flex w-full items-center justify-between rounded-xl border border-rule bg-paper2 px-3.5 py-2 text-left text-[13px] text-ink2 transition-colors hover:border-ink/30 cursor-pointer"
                >
                  <span className="flex items-center gap-2">
                    <ISearch className="h-3.5 w-3.5 text-ink3" />
                    <span>
                      Pesquisar no acervo ou buscar tema ao vivo (PEC, STF, dólar, Selic…)
                    </span>
                  </span>
                  <span className="kbd">⌘K</span>
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Chip discreto de tag ativa quando o painel estiver fechado */}
      {!filtersOpen && activeTag && (
        <div className="mx-auto mt-4 max-w-[700px] px-4">
          <div className="flex items-center justify-between rounded-lg border border-rule bg-paper2 px-3 py-1.5 text-xs">
            <span className="font-medium text-ink2">
              Tópico ativo:{" "}
              <span className="font-semibold text-signal">
                {activeTag.startsWith("#") ? activeTag : `#${activeTag}`}
              </span>
            </span>
            <button
              type="button"
              onClick={() => setActiveTag(null)}
              className="text-[11.5px] font-medium text-ink3 hover:text-signal cursor-pointer"
            >
              Limpar
            </button>
          </div>
        </div>
      )}

      {loading && (
        <div className="mx-auto max-w-[700px] px-4 py-6 text-center text-[13px] text-ink3">
          Sincronizando edição e atos oficiais…
        </div>
      )}

      {/* ══════════════════════════════════════════════════════════
          MODO 1: LEITURA FOCADA NO TEXTO (PADRÃO)
         ══════════════════════════════════════════════════════════ */}
      {viewMode === "newsletter" && (
        <section className="mx-auto max-w-[700px] px-4 pt-5 sm:pt-6">
          {/* Linha de contexto silenciosa */}
          <div className="mb-5 flex flex-wrap items-center justify-between gap-2 border-b border-rule pb-3 text-[12px] text-ink3">
            <div className="flex flex-wrap items-center gap-1.5">
              {theme === "todas" && sortOption === "recentes" && blindspotFilter === "todos" && !activeTag ? (
                <>
                  <span className="font-medium text-ink2">{capitalizeFirst(todayLong())}</span>
                  <span>·</span>
                  <span>{sourcesCount ?? 114} fontes</span>
                  <span>·</span>
                  <span>~{quickReadMinutes} min de leitura</span>
                </>
              ) : (
                <>
                  <span className="font-semibold text-ink">
                    {theme === "todas" ? "Feed filtrado" : themeLabel(theme)}
                  </span>
                  <span>·</span>
                  <span>
                    {theme === "oficial" ? tabOfficialStories.length : sortedStories.length} pautas
                  </span>
                  {(theme !== "todas" || activeFilterCount > 0) && (
                    <button
                      type="button"
                      onClick={handleResetFilters}
                      className="ml-1 font-medium text-signal hover:underline cursor-pointer"
                    >
                      Voltar à edição
                    </button>
                  )}
                </>
              )}
            </div>

            {theme === "todas" && sortOption === "recentes" && blindspotFilter === "todos" && !activeTag ? (
              <div className="inline-flex items-center gap-1 rounded-full border border-rule bg-paper2 p-0.5 text-[11.5px]">
                <button
                  type="button"
                  onClick={() => setNewsletterView("curada")}
                  className={cn(
                    "rounded-full px-2.5 py-0.5 font-medium transition-colors cursor-pointer",
                    newsletterView === "curada"
                      ? "bg-ink text-paper2"
                      : "text-ink3 hover:text-ink"
                  )}
                >
                  Curada
                </button>
                <button
                  type="button"
                  onClick={() => setNewsletterView("timeline")}
                  className={cn(
                    "rounded-full px-2.5 py-0.5 font-medium transition-colors cursor-pointer",
                    newsletterView === "timeline"
                      ? "bg-ink text-paper2"
                      : "text-ink3 hover:text-ink"
                  )}
                >
                  Recentes
                </button>
              </div>
            ) : (
              onSearchClick && (
                <button
                  type="button"
                  onClick={() => onSearchClick()}
                  className="inline-flex items-center gap-1 text-[12px] font-medium text-ink3 hover:text-ink cursor-pointer sm:hidden"
                >
                  <Search className="h-3.5 w-3.5" />
                  <span>Buscar</span>
                </button>
              )
            )}
          </div>

          {sortedStories.length === 0 ? (
            <EmptyFilterState onReset={handleResetFilters} />
          ) : isCuratedEligible ? (
            <div className="space-y-9">
              {/* SEÇÃO 1 · PRINCIPAIS DO DIA */}
              {curatedData.lead && (
                <div>
                  <LeadNewsletterCard
                    story={curatedData.lead}
                    isSaved={saved.includes(curatedData.lead.id)}
                    onToggleSave={() => onToggleSave(curatedData.lead!.id)}
                    onCompare={() => onCompare(curatedData.lead!.id)}
                    onRead={() => onRead(curatedData.lead!.id)}
                  />

                  {curatedData.highlights.length > 0 && (
                    <div className="divide-y divide-rule">
                      {curatedData.highlights.map((s, idx) => (
                        <NumberedHighlightRow
                          key={s.id}
                          index={idx + 2}
                          story={s}
                          expanded={Boolean(expandedIds[s.id])}
                          onToggleExpand={() => toggleExpand(s.id)}
                          isSaved={saved.includes(s.id)}
                          onToggleSave={() => onToggleSave(s.id)}
                          onCompare={() => onCompare(s.id)}
                          onRead={() => onRead(s.id)}
                          activeTag={activeTag}
                          onTagClick={handleTagClick}
                        />
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* SEÇÃO 2 · BRASÍLIA & FONTES OFICIAIS */}
              {curatedData.officialTotal > 0 && (
                <section className="rounded-2xl border border-rule bg-paper2/75 p-5 sm:p-6">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="flex items-center gap-1.5 text-[11.5px] font-semibold text-official">
                        <Landmark className="h-3.5 w-3.5" />
                        Brasília & Fontes Oficiais
                      </p>
                      <h2 className="mt-1 font-display text-[19px] sm:text-[21px] font-bold tracking-tight text-ink">
                        PECs, Projetos de Lei & Atos do Governo
                      </h2>
                    </div>
                    <button
                      type="button"
                      onClick={() => setTheme("oficial")}
                      className="text-[12px] font-semibold text-official hover:underline cursor-pointer"
                    >
                      Ver tudo ({curatedData.officialTotal}) →
                    </button>
                  </div>

                  {/* Subfiltros limpos */}
                  <div className="no-scrollbar mt-3.5 flex items-center gap-1.5 overflow-x-auto pb-1">
                    {HOME_OFFICIAL_FILTERS.map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setHomeOfficialFilter(f.id)}
                        className={cn(
                          "shrink-0 rounded-full border px-3 py-1 text-[11.5px] font-medium transition-colors cursor-pointer",
                          homeOfficialFilter === f.id
                            ? "border-official bg-official text-official-ink"
                            : "border-rule bg-paper text-ink2 hover:border-official/50 hover:text-ink"
                        )}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>

                  {curatedData.officialItems.length === 0 ? (
                    <p className="mt-3 rounded-xl border border-dashed border-rule bg-paper px-3 py-5 text-center text-xs text-ink3">
                      Nenhum registro encontrado nesta subcategoria agora.{" "}
                      <button
                        type="button"
                        onClick={() => setHomeOfficialFilter("todos")}
                        className="font-semibold text-official underline cursor-pointer"
                      >
                        Ver todos
                      </button>
                    </p>
                  ) : (
                    <div className="mt-3 divide-y divide-rule rounded-xl border border-rule bg-paper px-4">
                      {curatedData.officialItems.map((s) => (
                        <OfficialCard
                          key={s.id}
                          story={s}
                          isSaved={saved.includes(s.id)}
                          onToggleSave={() => onToggleSave(s.id)}
                          onRead={() => onRead(s.id)}
                          onSearchPress={(q) => onSearchClick?.(q)}
                        />
                      ))}
                    </div>
                  )}
                </section>
              )}

              {/* SEÇÃO 3 · GIRO POR EDITORIA */}
              {curatedData.groups.map((group) => (
                <div key={group.id}>
                  <div className="mb-1 flex items-baseline justify-between border-b border-rule pb-2">
                    <h2 className="font-display text-[19px] sm:text-[20px] font-bold tracking-tight text-ink">
                      {group.title}
                    </h2>
                    <button
                      type="button"
                      onClick={() => setTheme(group.primaryTheme)}
                      className="text-[12px] font-medium text-ink3 hover:text-signal transition-colors cursor-pointer"
                    >
                      Ver editoria →
                    </button>
                  </div>

                  <div className="divide-y divide-rule">
                    {group.items.map((s) => (
                      <NewsletterItem
                        key={s.id}
                        story={s}
                        expanded={Boolean(expandedIds[s.id])}
                        onToggleExpand={() => toggleExpand(s.id)}
                        isSaved={saved.includes(s.id)}
                        onToggleSave={() => onToggleSave(s.id)}
                        onCompare={() => onCompare(s.id)}
                        onRead={() => onRead(s.id)}
                        activeTag={activeTag}
                        onTagClick={handleTagClick}
                      />
                    ))}
                  </div>
                </div>
              ))}
            </div>
          ) : theme === "oficial" ? (
            /* ──────── ABA DEDICADA: OFICIAL & LEIS ──────── */
            <div>
              <div className="mb-5 rounded-2xl border border-rule bg-paper2/75 p-5">
                <p className="flex items-center gap-1.5 text-[11.5px] font-semibold text-official">
                  <Landmark className="h-3.5 w-3.5" />
                  Monitoramento Direto de Fontes Oficiais
                </p>
                <p className="mt-1.5 text-[13.5px] leading-relaxed text-ink2">
                  Proposições recém-protocoladas na Câmara e no Senado (PECs, PLs, PLPs e MPs) e comunicados do Planalto, Fazenda, DOU, STF, STJ, TSE e Banco Central.
                </p>
                <div className="no-scrollbar mt-3.5 flex items-center gap-1.5 overflow-x-auto pb-0.5">
                  {TAB_OFFICIAL_FILTERS.map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setTabOfficialFilter(f.id)}
                      className={cn(
                        "shrink-0 rounded-full border px-3 py-1 text-[11.5px] font-medium transition-colors cursor-pointer",
                        tabOfficialFilter === f.id
                          ? "border-official bg-official text-official-ink"
                          : "border-rule bg-paper text-ink2 hover:border-official/50"
                      )}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>

              {tabOfficialStories.length === 0 ? (
                <EmptyFilterState onReset={() => setTabOfficialFilter("todos")} />
              ) : (
                <div className="divide-y divide-rule rounded-2xl border border-rule bg-paper px-4 sm:px-5">
                  {tabOfficialStories.map((s) => (
                    <OfficialCard
                      key={s.id}
                      story={s}
                      isSaved={saved.includes(s.id)}
                      onToggleSave={() => onToggleSave(s.id)}
                      onRead={() => onRead(s.id)}
                      onSearchPress={(q) => onSearchClick?.(q)}
                    />
                  ))}
                </div>
              )}
            </div>
          ) : (
            /* ──────── LINHA DO TEMPO / EDITORIA / FEED FILTRADO ──────── */
            <div className="divide-y divide-rule">
              {sortedStories.map((s) =>
                isOfficialStory(s) ? (
                  <OfficialCard
                    key={s.id}
                    story={s}
                    isSaved={saved.includes(s.id)}
                    onToggleSave={() => onToggleSave(s.id)}
                    onRead={() => onRead(s.id)}
                    onSearchPress={(q) => onSearchClick?.(q)}
                  />
                ) : (
                  <NewsletterItem
                    key={s.id}
                    story={s}
                    expanded={Boolean(expandedIds[s.id])}
                    onToggleExpand={() => toggleExpand(s.id)}
                    isSaved={saved.includes(s.id)}
                    onToggleSave={() => onToggleSave(s.id)}
                    onCompare={() => onCompare(s.id)}
                    onRead={() => onRead(s.id)}
                    activeTag={activeTag}
                    onTagClick={handleTagClick}
                  />
                )
              )}
            </div>
          )}
        </section>
      )}

      {/* ══════════════════════════════════════════════════════════
          MODO 2: GRADE EDITORIAL MODERNA
         ══════════════════════════════════════════════════════════ */}
      {viewMode === "grade" && (
        <>
          {sortedStories.length === 0 ? (
            <div className="mx-auto max-w-4xl px-4 pt-6">
              <EmptyFilterState onReset={handleResetFilters} />
            </div>
          ) : (
            <>
              {featured && (
                <section className="mx-auto max-w-5xl px-4 pt-6">
                  <article className="grid gap-6 rounded-2xl border border-rule bg-paper2/60 p-5 sm:p-7 md:grid-cols-[1.15fr_0.85fr] md:gap-8">
                    <div className="flex flex-col">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded-full bg-signal/10 px-2.5 py-0.5 text-[11px] font-semibold text-signal">
                          Destaque
                        </span>
                        <VerdictChip story={featured} />
                        {featured.isAiGenerated && <AiBadge />}
                        <VerifiedStamp text={featured.stamp} />
                        <span className="text-[12px] text-ink3 tabular-nums">
                          {featured.time}
                        </span>
                      </div>

                      <h2 className="mt-3 font-display text-[clamp(24px,4.5vw,36px)] font-bold leading-[1.15] tracking-[-0.025em] text-ink">
                        <button
                          type="button"
                          onClick={() => onRead(featured.id)}
                          className="text-left hover:text-signal transition-colors cursor-pointer"
                        >
                          {featured.title}
                        </button>
                      </h2>

                      <div className="mt-3.5">
                        <BiasBar story={featured} size="md" showLabels />
                      </div>

                      <p className="mt-3.5 max-w-prose text-[15px] leading-[1.65] text-ink2">
                        {featured.summary}
                      </p>

                      {featured.consensus.length > 0 && (
                        <div className="mt-3.5 border-l-2 border-signal pl-3.5 text-[13.5px] leading-snug text-ink">
                          <span className="font-semibold text-signal">Consenso: </span>
                          {featured.consensus[0]}
                        </div>
                      )}

                      <div className="mt-4 flex flex-wrap items-center gap-1.5">
                        {featured.coverage.map((c) => {
                          const o = outletById(c.outletId);
                          return (
                            <span
                              key={c.outletId}
                              title={o.name}
                              className="flex h-[20px] min-w-[28px] items-center justify-center rounded px-1.5 text-[9.5px] font-bold tracking-wide text-white"
                              style={{ background: o.color }}
                            >
                              {o.short}
                            </span>
                          );
                        })}
                        <span className="ml-1 text-[12px] text-ink3">
                          {featured.coverage.length} veículos
                        </span>
                      </div>

                      <div className="mt-5 flex flex-wrap gap-2">
                        <button
                          onClick={() => onCompare(featured.id)}
                          className="flex h-10 min-w-[160px] flex-1 items-center justify-center gap-2 rounded-lg bg-ink px-4 text-[12px] font-semibold text-paper2 transition-colors hover:bg-signal sm:flex-none cursor-pointer"
                        >
                          <ICompare className="h-4 w-4" /> Comparar vieses
                        </button>
                        <button
                          onClick={() => onRead(featured.id)}
                          className="flex h-10 min-w-[120px] flex-1 items-center justify-center gap-2 rounded-lg border border-rule bg-paper px-4 text-[12px] font-semibold text-ink transition-colors hover:border-ink/40 sm:flex-none cursor-pointer"
                        >
                          <IReader className="h-4 w-4" /> Ler síntese
                        </button>
                        <button
                          onClick={() => onToggleSave(featured.id)}
                          className={cn(
                            "flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border transition-colors cursor-pointer",
                            saved.includes(featured.id)
                              ? "border-ink bg-ink text-paper2"
                              : "border-rule bg-paper text-ink2 hover:border-ink/40"
                          )}
                          aria-label={saved.includes(featured.id) ? "Remover dos salvos" : "Salvar para depois"}
                        >
                          <IBookmark className="h-4 w-4" filled={saved.includes(featured.id)} />
                        </button>
                        <ShareButton storyId={featured.id} title={featured.title} className="h-10 w-10 rounded-lg" />
                      </div>
                    </div>

                    {featured.image && (
                      <figure className="min-w-0">
                        <div className="overflow-hidden rounded-xl border border-rule">
                          <img
                            src={featured.image}
                            alt={featured.caption ?? featured.title}
                            className="photo h-52 w-full object-cover sm:h-64 md:h-full md:max-h-[360px]"
                          />
                        </div>
                        {featured.caption && (
                          <figcaption className="mt-2 text-[11.5px] leading-snug text-ink3">
                            {featured.caption}
                          </figcaption>
                        )}
                      </figure>
                    )}
                  </article>
                </section>
              )}

              {gridStories.length > 0 && (
                <section className="mx-auto max-w-5xl px-4 pb-8 pt-7">
                  <div className="mb-5 flex items-baseline justify-between gap-3 border-b border-rule pb-2.5">
                    <h3 className="font-display text-[20px] font-bold tracking-tight text-ink">
                      Pautas em Destaque{" "}
                      <span className="text-[14px] font-normal text-ink3">
                        · {gridStories.length} {gridStories.length === 1 ? "fato" : "fatos"}
                      </span>
                    </h3>
                  </div>

                  <div className="grid gap-5 md:grid-cols-2">
                    {gridStories.map((s, i) => (
                      <Reveal key={s.id} delay={Math.min(i, 4) * 35}>
                        <GridCard
                          s={s}
                          isSaved={saved.includes(s.id)}
                          onToggleSave={() => onToggleSave(s.id)}
                          onCompare={() => onCompare(s.id)}
                          onRead={() => onRead(s.id)}
                          activeTag={activeTag}
                          onTagClick={handleTagClick}
                        />
                      </Reveal>
                    ))}
                  </div>
                </section>
              )}
            </>
          )}
        </>
      )}

      {onLoadMore && hasMore?.(activeTheme) && (
        <div className="mx-auto flex max-w-[700px] justify-center px-4 pt-6">
          <button
            type="button"
            onClick={() => onLoadMore(activeTheme)}
            disabled={loadingMore}
            className="rounded-lg border border-rule bg-paper2 px-5 py-2 text-[12px] font-semibold text-ink transition-colors hover:border-ink/40 disabled:opacity-50 cursor-pointer"
          >
            {loadingMore ? "Carregando…" : "Carregar pautas anteriores"}
          </button>
        </div>
      )}

      <footer className="mx-auto max-w-5xl px-4 pt-10">
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-rule pt-4 text-[11.5px] text-ink3">
          <span>Prisma · Leitura direta e comparativo de vieses</span>
          <span className="tabular-nums">
            {storyTotal.toLocaleString("pt-BR")} pautas · {sourcesCount ?? 114} fontes monitoradas
          </span>
        </div>
      </footer>
    </div>
  );
}

/* ────────────────────────────────────────────────────────────
   COMPONENTES MINIMALISTAS FOCADOS NO TEXTO
   ──────────────────────────────────────────────────────────── */
function LeadNewsletterCard({
  story,
  isSaved,
  onToggleSave,
  onCompare,
  onRead,
}: {
  story: Story;
  isSaved: boolean;
  onToggleSave: () => void;
  onCompare: () => void;
  onRead: () => void;
}) {
  const contrastPair = pickContrastingCoverage(story);
  const essentialBullets = story.consensus
    .filter(
      (c) =>
        !c.toLowerCase().startsWith("acontecimento central:") &&
        !c.toLowerCase().startsWith("fato reportado e verificado") &&
        c.trim().toLowerCase() !== story.summary.trim().toLowerCase()
    )
    .slice(0, 2);

  return (
    <article className="border-b border-rule pb-7">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5 text-[12px] text-ink3">
          <span className="font-semibold text-signal">Destaque</span>
          <span>·</span>
          <span className="font-medium text-ink2">{themeLabel(story.theme)}</span>
          <span>·</span>
          <span className="tabular-nums">{story.time}</span>
          {story.isAiGenerated && <AiBadge />}
        </div>
        <MiniBiasPill story={story} />
      </div>

      <h1 className="mt-2.5 font-display text-[25px] sm:text-[31px] font-bold leading-[1.18] tracking-[-0.025em] text-ink">
        <button
          type="button"
          onClick={onRead}
          className="text-left hover:text-signal transition-colors cursor-pointer"
        >
          {story.title}
        </button>
      </h1>

      <p className="mt-3 text-[15.5px] sm:text-[16px] leading-[1.65] text-ink2">
        {story.summary}
      </p>

      {essentialBullets.length > 0 && (
        <div className="mt-4 border-l-2 border-rule pl-3.5">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-ink3">
            O essencial
          </p>
          <ul className="mt-1.5 space-y-1">
            {essentialBullets.map((item, i) => (
              <li key={i} className="text-[13.5px] leading-relaxed text-ink">
                {item}
              </li>
            ))}
          </ul>
        </div>
      )}

      {contrastPair.length >= 2 && (
        <div className="mt-4 grid gap-4 border-t border-rule pt-3.5 sm:grid-cols-2">
          {contrastPair.map((c) => {
            const o = outletById(c.outletId);
            return (
              <div key={`${c.outletId}-${c.url}`} className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span
                    className="inline-block h-2 w-2 shrink-0 rounded-full"
                    style={{ background: o.color }}
                  />
                  <span className="truncate text-[11.5px] font-semibold text-ink2">
                    {o.name}
                  </span>
                </div>
                <p className="mt-1 line-clamp-2 text-[13.5px] leading-snug text-ink">
                  “{c.headline}”
                </p>
              </div>
            );
          })}
        </div>
      )}

      <div className="mt-5 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={onCompare}
          className="flex h-9 items-center gap-1.5 rounded-lg bg-ink px-3.5 text-[12px] font-semibold text-paper2 transition-colors hover:bg-signal cursor-pointer"
        >
          <ICompare className="h-3.5 w-3.5" /> Comparar vieses
        </button>
        <button
          type="button"
          onClick={onRead}
          className="flex h-9 items-center gap-1.5 rounded-lg border border-rule bg-paper px-3.5 text-[12px] font-medium text-ink transition-colors hover:border-ink/40 cursor-pointer"
        >
          <IReader className="h-3.5 w-3.5" /> Ler síntese
        </button>
        <div className="ml-auto flex items-center gap-1">
          <button
            type="button"
            onClick={onToggleSave}
            className={cn(
              "flex h-9 w-9 items-center justify-center rounded-lg border transition-colors cursor-pointer",
              isSaved
                ? "border-ink bg-ink text-paper2"
                : "border-transparent text-ink3 hover:bg-paper2 hover:text-ink"
            )}
            aria-label={isSaved ? "Remover dos salvos" : "Salvar para depois"}
          >
            <IBookmark className="h-4 w-4" filled={isSaved} />
          </button>
          <ShareButton storyId={story.id} title={story.title} compact className="border-transparent hover:bg-paper2" />
        </div>
      </div>
    </article>
  );
}

function NumberedHighlightRow({
  index,
  story,
  expanded,
  onToggleExpand,
  isSaved,
  onToggleSave,
  onCompare,
  onRead,
  activeTag,
  onTagClick,
}: {
  index: number;
  story: Story;
  expanded: boolean;
  onToggleExpand: () => void;
  isSaved: boolean;
  onToggleSave: () => void;
  onCompare: () => void;
  onRead: () => void;
  activeTag?: string | null;
  onTagClick?: (tag: string) => void;
}) {
  const snippet = getHeadlineSnippet(story);

  return (
    <article className="py-5">
      <div className="flex items-start gap-3.5">
        <span className="mt-0.5 shrink-0 font-mono text-[13px] font-semibold text-ink3 tabular-nums">
          {String(index).padStart(2, "0")}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-[12px] text-ink3">
              <span className="font-medium text-ink2">{themeLabel(story.theme)}</span>
              <span>·</span>
              <span className="tabular-nums">{story.time}</span>
            </div>
            <MiniBiasPill story={story} />
          </div>

          <h3 className="mt-1.5 font-display text-[17.5px] sm:text-[18.5px] font-semibold leading-[1.3] tracking-[-0.015em] text-ink">
            <button
              type="button"
              onClick={onRead}
              className="text-left hover:text-signal transition-colors cursor-pointer"
            >
              {story.title}
            </button>
          </h3>

          {snippet && (
            <p className="mt-1.5 line-clamp-2 text-[14px] leading-[1.58] text-ink2">
              {snippet}
            </p>
          )}

          <div className="mt-2.5 flex flex-wrap items-center gap-3 text-[12px]">
            <button
              type="button"
              onClick={onToggleExpand}
              className="inline-flex items-center gap-1 font-medium text-signal hover:underline cursor-pointer"
            >
              {expanded ? (
                <>
                  Fechar ângulos <ChevronUp className="h-3.5 w-3.5" />
                </>
              ) : (
                <>
                  Ver ângulos ({story.coverage.length}) <ChevronDown className="h-3.5 w-3.5" />
                </>
              )}
            </button>
            <button
              type="button"
              onClick={onCompare}
              className="font-medium text-ink3 hover:text-ink cursor-pointer"
            >
              Comparar
            </button>
            <button
              type="button"
              onClick={onToggleSave}
              className={cn(
                "ml-auto font-medium cursor-pointer",
                isSaved ? "text-signal" : "text-ink3 hover:text-ink"
              )}
            >
              {isSaved ? "Salvo" : "Salvar"}
            </button>
          </div>

          {expanded && (
            <InlineBiasPanel
              story={story}
              onCompare={onCompare}
              onRead={onRead}
              activeTag={activeTag}
              onTagClick={onTagClick}
            />
          )}
        </div>
      </div>
    </article>
  );
}

function NewsletterItem({
  story,
  expanded,
  onToggleExpand,
  isSaved,
  onToggleSave,
  onCompare,
  onRead,
  activeTag,
  onTagClick,
}: {
  story: Story;
  expanded: boolean;
  onToggleExpand: () => void;
  isSaved: boolean;
  onToggleSave: () => void;
  onCompare: () => void;
  onRead: () => void;
  activeTag?: string | null;
  onTagClick?: (tag: string) => void;
}) {
  const snippet = getHeadlineSnippet(story);

  return (
    <article className="py-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5 text-[12px] text-ink3">
          <span className="font-medium text-ink2">{themeLabel(story.theme)}</span>
          <span>·</span>
          <span className="tabular-nums">{story.time}</span>
          {story.isAiGenerated && <AiBadge />}
        </div>
        <MiniBiasPill story={story} />
      </div>

      <h3 className="mt-1.5 font-display text-[18px] sm:text-[19.5px] font-semibold leading-[1.3] tracking-[-0.015em] text-ink">
        <button
          type="button"
          onClick={onRead}
          className="text-left hover:text-signal transition-colors cursor-pointer"
        >
          {story.title}
        </button>
      </h3>

      {snippet && (
        <p className="mt-1.5 line-clamp-2 text-[14.5px] leading-[1.58] text-ink2">
          {snippet}
        </p>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-3 text-[12px]">
        <button
          type="button"
          onClick={onToggleExpand}
          aria-expanded={expanded}
          className={cn(
            "inline-flex items-center gap-1 font-medium transition-colors cursor-pointer",
            expanded
              ? "text-ink font-semibold"
              : "text-signal hover:underline"
          )}
        >
          {expanded ? (
            <>
              Fechar ângulos <ChevronUp className="h-3.5 w-3.5" />
            </>
          ) : (
            <>
              Ver ângulos ({story.coverage.length}) <ChevronDown className="h-3.5 w-3.5" />
            </>
          )}
        </button>
        <button
          type="button"
          onClick={onCompare}
          className="font-medium text-ink3 hover:text-ink cursor-pointer"
        >
          Comparar
        </button>
        <button
          type="button"
          onClick={onRead}
          className="font-medium text-ink3 hover:text-ink cursor-pointer"
        >
          Leitor
        </button>
        <div className="ml-auto flex items-center gap-1">
          <button
            type="button"
            onClick={onToggleSave}
            className={cn(
              "flex h-7 w-7 items-center justify-center rounded-md transition-colors cursor-pointer",
              isSaved
                ? "bg-ink text-paper2"
                : "text-ink3 hover:bg-paper2 hover:text-ink"
            )}
            aria-label={isSaved ? "Remover dos salvos" : "Salvar para depois"}
          >
            <IBookmark className="h-3.5 w-3.5" filled={isSaved} />
          </button>
          <ShareButton
            storyId={story.id}
            title={story.title}
            className="h-7 w-7 border-transparent hover:bg-paper2"
          />
        </div>
      </div>

      {expanded && (
        <InlineBiasPanel
          story={story}
          onCompare={onCompare}
          onRead={onRead}
          activeTag={activeTag}
          onTagClick={onTagClick}
        />
      )}
    </article>
  );
}

function InlineBiasPanel({
  story,
  onCompare,
  onRead,
  activeTag,
  onTagClick,
}: {
  story: Story;
  onCompare: () => void;
  onRead: () => void;
  activeTag?: string | null;
  onTagClick?: (tag: string) => void;
}) {
  const orderedCoverage = [...story.coverage]
    .sort((a, b) => outletById(a.outletId).spectrum - outletById(b.outletId).spectrum)
    .slice(0, 4);
  const tags = getStoryTags(story).slice(0, 4);
  const verdict = coverageVerdict(story);

  return (
    <div className="mt-3.5 rounded-xl border border-rule bg-paper2 p-4 animate-fade-in">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-rule pb-2.5">
        <VerdictChip story={story} />
        <span className="text-[11.5px] text-ink3">{verdict.detail}</span>
      </div>

      <p className="mt-3 text-[13.5px] leading-relaxed text-ink2">{story.summary}</p>

      <div className="mt-3">
        <BiasBar story={story} size="sm" showLabels />
      </div>

      {orderedCoverage.length > 0 && (
        <div className="mt-3.5 space-y-2">
          {orderedCoverage.map((c) => {
            const o = outletById(c.outletId);
            return (
              <a
                key={`${c.outletId}-${c.url}`}
                href={c.url}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-start gap-2.5 rounded-lg border border-rule/80 bg-paper px-3 py-2.5 transition-colors hover:border-ink/30"
              >
                <span
                  className="mt-0.5 flex h-[18px] min-w-[26px] shrink-0 items-center justify-center rounded px-1 text-[9px] font-bold text-white"
                  style={{ background: o.color }}
                >
                  {o.short}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 text-[11px] text-ink3">
                    <span className="font-semibold text-ink2">{o.name}</span>
                    {o.spectrumLabel && (
                      <span className="hidden sm:inline truncate">· {o.spectrumLabel}</span>
                    )}
                  </div>
                  <p className="mt-0.5 text-[13px] font-medium leading-snug text-ink">
                    {c.headline}
                  </p>
                </div>
                <ExternalLink className="mt-1 h-3.5 w-3.5 shrink-0 text-ink3" />
              </a>
            );
          })}
        </div>
      )}

      {tags.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          {tags.map((tag) => {
            const isActive =
              activeTag?.replace(/^#/, "").toLowerCase() ===
              tag.replace(/^#/, "").toLowerCase();
            return (
              <button
                key={tag}
                type="button"
                onClick={() => onTagClick?.(tag)}
                className={cn(
                  "rounded-full px-2.5 py-0.5 text-[11px] font-medium cursor-pointer",
                  isActive
                    ? "bg-signal text-white"
                    : "border border-rule bg-paper text-ink2 hover:border-signal/40 hover:text-signal"
                )}
              >
                {tag.startsWith("#") ? tag : `#${tag}`}
              </button>
            );
          })}
        </div>
      )}

      <div className="mt-3.5 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={onCompare}
          className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-ink px-3 text-[11.5px] font-semibold text-paper2 hover:bg-signal transition-colors cursor-pointer"
        >
          <ICompare className="h-3.5 w-3.5" /> Comparador completo
        </button>
        <button
          type="button"
          onClick={onRead}
          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-rule bg-paper px-3 text-[11.5px] font-medium text-ink hover:border-ink/40 transition-colors cursor-pointer"
        >
          <IReader className="h-3.5 w-3.5" /> Modo Leitor
        </button>
      </div>
    </div>
  );
}

function OfficialCard({
  story,
  isSaved,
  onToggleSave,
  onRead,
  onSearchPress,
}: {
  story: Story;
  isSaved: boolean;
  onToggleSave: () => void;
  onRead: () => void;
  onSearchPress?: (query: string) => void;
}) {
  const officialLink = story.coverage[0]?.url;
  const badgeLabel = story.officialCode || story.officialKind || "Oficial";
  const organLabel =
    story.officialOrgan ||
    outletById(story.coverage[0]?.outletId || "agencia_gov").name;
  const searchQuery =
    story.officialCode ||
    story.title.split("—")[0].trim().slice(0, 60);
  const isLegislative = ["PEC", "PL", "PLP", "MP"].includes(story.officialKind ?? "");

  return (
    <article className="py-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1 rounded-md bg-official-soft px-2 py-0.5 font-mono text-[11px] font-semibold text-official">
            <Landmark className="h-3 w-3" />
            {badgeLabel}
          </span>
          <span className="text-[12px] font-medium text-ink2">{organLabel}</span>
        </div>
        <span className="text-[11.5px] text-ink3 tabular-nums">{story.time}</span>
      </div>

      <h3 className="mt-2 font-display text-[16px] sm:text-[17px] font-semibold leading-snug text-ink">
        <button
          type="button"
          onClick={onRead}
          className="text-left hover:text-official transition-colors cursor-pointer"
        >
          {story.title}
        </button>
      </h3>

      <p className="mt-1 line-clamp-2 text-[13.5px] leading-relaxed text-ink2">
        {story.briefSummary || story.summary}
      </p>

      <div className="mt-2.5 flex flex-wrap items-center gap-3 text-[12px]">
        {officialLink && officialLink.startsWith("http") && (
          <a
            href={officialLink}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 font-semibold text-official hover:underline"
          >
            Portal oficial <ExternalLink className="h-3 w-3" />
          </a>
        )}
        <button
          type="button"
          onClick={onRead}
          className="inline-flex items-center gap-1 font-medium text-ink2 hover:text-ink cursor-pointer"
        >
          {isLegislative && <FileText className="h-3 w-3" />}
          {isLegislative ? "Ler texto oficial" : "Detalhes"}
        </button>
        {onSearchPress && (
          <button
            type="button"
            onClick={() => onSearchPress(searchQuery)}
            className="inline-flex items-center gap-1 font-medium text-ink3 hover:text-signal cursor-pointer"
          >
            <Search className="h-3 w-3" /> Ver na imprensa
          </button>
        )}
        <button
          type="button"
          onClick={onToggleSave}
          className={cn(
            "ml-auto flex h-7 w-7 items-center justify-center rounded-md transition-colors cursor-pointer",
            isSaved
              ? "bg-ink text-paper2"
              : "text-ink3 hover:bg-paper2 hover:text-ink"
          )}
          aria-label={isSaved ? "Remover dos salvos" : "Salvar para depois"}
        >
          <IBookmark className="h-3.5 w-3.5" filled={isSaved} />
        </button>
      </div>
    </article>
  );
}

function EmptyFilterState({ onReset }: { onReset: () => void }) {
  return (
    <div className="rounded-2xl border border-dashed border-rule bg-paper2/50 py-12 text-center">
      <p className="font-display text-[17px] font-semibold text-ink">
        Nenhuma pauta encontrada com os filtros selecionados
      </p>
      <p className="mt-1.5 text-[13px] text-ink3">
        Tente alterar a ordenação, trocar o filtro de espectro ou limpar a tag ativa.
      </p>
      <button
        type="button"
        onClick={onReset}
        className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-ink px-4 py-2 text-[12px] font-semibold text-paper2 hover:bg-signal transition-colors cursor-pointer"
      >
        Limpar filtros
      </button>
    </div>
  );
}

/* ────────────────────────────────────────────────────────────
   CARD DE GRADE MODERNA (MODO SECUNDÁRIO)
   ──────────────────────────────────────────────────────────── */
function GridCard({
  s,
  isSaved,
  onToggleSave,
  onCompare,
  onRead,
  activeTag,
  onTagClick,
}: {
  s: Story;
  isSaved: boolean;
  onToggleSave: () => void;
  onCompare: () => void;
  onRead: () => void;
  activeTag?: string | null;
  onTagClick?: (tag: string) => void;
}) {
  const tags = getStoryTags(s);

  return (
    <article className="group flex h-full flex-col rounded-2xl border border-rule bg-paper p-5 transition-colors hover:border-ink/25">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <Kicker>{s.kicker}</Kicker>
          <VerdictChip story={s} />
          {s.isAiGenerated && <AiBadge />}
        </div>
        <span className="shrink-0 text-[11.5px] text-ink3 tabular-nums">
          {s.time}
        </span>
      </div>

      <h4 className="mt-2.5 font-display text-[18px] font-bold leading-snug tracking-[-0.015em] text-ink transition-colors group-hover:text-signal">
        <button onClick={onRead} className="text-left w-full headline-link cursor-pointer">
          {s.title}
        </button>
      </h4>

      {tags.length > 0 && (
        <div className="mt-2.5 flex flex-wrap items-center gap-1">
          {tags.map((tag) => {
            const isActive =
              activeTag?.replace(/^#/, "").toLowerCase() ===
              tag.replace(/^#/, "").toLowerCase();
            return (
              <button
                key={tag}
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onTagClick?.(tag);
                }}
                className={cn(
                  "inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-medium transition-colors cursor-pointer",
                  isActive
                    ? "bg-signal text-white"
                    : "bg-paper2 border border-rule text-ink2 hover:border-signal/40 hover:text-signal"
                )}
                title={`Filtrar feed por ${tag}`}
              >
                {tag.startsWith("#") ? tag : `#${tag}`}
              </button>
            );
          })}
        </div>
      )}

      {s.image && (
        <div className="mt-3 overflow-hidden rounded-xl border border-rule">
          <img
            src={s.image}
            alt={s.caption ?? s.title}
            loading="lazy"
            className="photo h-36 w-full object-cover transition-transform duration-500 group-hover:scale-[1.03] sm:h-40"
          />
        </div>
      )}

      <div className="mt-3">
        <BiasBar story={s} size="sm" />
      </div>

      <p className="mt-2.5 line-clamp-3 text-[14px] leading-relaxed text-ink2">
        {s.summary}
      </p>

      <div className="mt-auto pt-3.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {s.coverage.slice(0, 5).map((c) => {
            const o = outletById(c.outletId);
            return (
              <span
                key={c.outletId}
                title={o.name}
                className="flex h-[18px] min-w-[24px] items-center justify-center rounded px-1 text-[8.5px] font-bold tracking-tight text-white"
                style={{ background: o.color }}
              >
                {o.short}
              </span>
            );
          })}
          <span className="ml-1 text-[11.5px] text-ink3">
            {s.coverage.length} veículos
          </span>
          <span className="ml-auto inline-flex items-center gap-1 text-[11.5px] text-ink3">
            <IClock className="h-3 w-3" /> {s.readTime} min
          </span>
        </div>

        <div className="mt-3.5 grid grid-cols-[1fr_1fr_36px_36px] gap-2 border-t border-rule pt-3">
          <button
            onClick={onCompare}
            className="flex h-9 items-center justify-center gap-1.5 rounded-lg border border-rule text-[11.5px] font-semibold text-ink2 transition-colors hover:border-ink/40 hover:text-ink cursor-pointer"
          >
            <ICompare className="h-3.5 w-3.5 text-signal" /> Comparar
          </button>
          <button
            onClick={onRead}
            className="flex h-9 items-center justify-center gap-1.5 rounded-lg border border-rule text-[11.5px] font-semibold text-ink2 transition-colors hover:border-ink/40 hover:text-ink cursor-pointer"
          >
            <IReader className="h-3.5 w-3.5" /> Leitor
          </button>
          <button
            onClick={onToggleSave}
            className={cn(
              "flex h-9 w-9 items-center justify-center rounded-lg border transition-colors cursor-pointer",
              isSaved ? "border-ink bg-ink text-paper2" : "border-rule text-ink3 hover:border-ink/40 hover:text-ink"
            )}
            aria-label={isSaved ? "Remover dos salvos" : "Salvar para depois"}
          >
            <IBookmark className="h-4 w-4" filled={isSaved} />
          </button>
          <ShareButton storyId={s.id} title={s.title} className="h-9 w-9 rounded-lg" />
        </div>
      </div>
    </article>
  );
}

function ThemePill({
  label,
  count,
  active,
  official = false,
  onClick,
}: {
  label: string;
  count: number;
  active: boolean;
  official?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 text-[12px] font-medium transition-colors cursor-pointer",
        active
          ? official
            ? "border-official bg-official text-official-ink font-semibold"
            : "border-ink bg-ink text-paper2 font-semibold"
          : official
          ? "border-official/35 bg-official-soft/75 text-official hover:border-official"
          : "border-rule bg-paper text-ink2 hover:border-ink/30 hover:text-ink"
      )}
      aria-pressed={active}
    >
      {official && <Landmark className="h-3.5 w-3.5 shrink-0" />}
      <span>{label}</span>
      <span
        className={cn(
          "text-[11px] tabular-nums",
          active
            ? official
              ? "text-official-ink/85"
              : "text-paper2/75"
            : official
            ? "text-ink2 font-semibold"
            : "text-ink3"
        )}
      >
        {count}
      </span>
    </button>
  );
}
