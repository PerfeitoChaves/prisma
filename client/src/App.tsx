import { Suspense, lazy, useCallback, useEffect, useMemo, useState } from "react";
import { COVER_STORY, STORIES, TICKER, type Story, type TickerItem } from "./data/news";
import { DEFAULT_MEDIA_ITEM, RADIO_STATIONS, TV_CHANNELS, type LiveMediaItem } from "./data/media";
import { fetchLiveOfficialProposals, mergeOfficialStories } from "./utils/officialGovService";
import { fetchPrismaApi } from "./utils/apiBase";
import { mapApiStoryToStory, mapCategoryToTheme, type ApiStory } from "./utils/storyMapper";
import { Dock, TopBar } from "./components/Chrome";
import CoverPage from "./components/CoverPage";
import Comparator from "./components/Comparator";
import PersistentLivePlayer from "./components/PersistentLivePlayer";
import Reader from "./components/Reader";
import { normalizeHotspotId } from "./data/geopolitics";
import { SavedDrawer, SearchModal } from "./components/Overlays";
import { usePWAInstall, PWAInstallBanner, IOSInstallModal } from "./components/PWAInstall";
import { loadLS } from "./components/ui";

const LiveMediaView = lazy(() => import("./components/LiveMediaView"));
const RadarView = lazy(() => import("./components/RadarView"));
const StatsView = lazy(() => import("./components/StatsView"));
const TensionsView = lazy(() => import("./components/geopolitics/TensionsView"));

export type View = "capa" | "comparador" | "tensoes" | "radar" | "aovivo" | (string & {});

export default function App() {
  const [stories, setStories] = useState<Story[]>(STORIES);
  const [tickerItems, setTickerItems] = useState<TickerItem[]>(TICKER);
  const [loading, setLoading] = useState(true);
  // Cursor de paginação da API do D1 (null = não há mais pautas)
  const [nextBefore, setNextBefore] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [feedTotals, setFeedTotals] = useState<{ stories?: number; sources?: number }>({});
  // Contagem real por tema (D1) e cursor de paginação por tema (undefined = ainda não buscado)
  const [themeCounts, setThemeCounts] = useState<Record<string, number>>({});
  const [themeCursors, setThemeCursors] = useState<Record<string, string | null>>({});
  const [view, setView] = useState<View>("capa");
  const [selectedHotspotId, setSelectedHotspotId] = useState<string>("ormuz");
  const [compareId, setCompareId] = useState(COVER_STORY.id);
  const [focusOutlet, setFocusOutlet] = useState<string | null>(null);
  const [readerId, setReaderId] = useState<string | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchInitialQuery, setSearchInitialQuery] = useState("");
  const [savedOpen, setSavedOpen] = useState(false);
  const [saved, setSaved] = useState<string[]>(() => loadLS<string[]>("fc-saved", []));
  const [fontStep, setFontStep] = useState<number>(() => loadLS<number>("fc-font", 1));
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem("prisma-theme") === "dark";
    } catch {
      return false;
    }
  });

  useEffect(() => {
    document.documentElement.classList.toggle("dark", darkMode);
    try {
      localStorage.setItem("prisma-theme", darkMode ? "dark" : "light");
      const meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.setAttribute("content", darkMode ? "#09090b" : "#ffffff");
    } catch {
      /* ignore */
    }
  }, [darkMode]);

  /* PWA Install hook */
  const { isInstallable, isInstalled, triggerInstall } = usePWAInstall();
  const [showInstallBanner, setShowInstallBanner] = useState(() => {
    try {
      return localStorage.getItem("prisma-pwa-dismissed") !== "true";
    } catch {
      return true;
    }
  });
  const [showIOSModal, setShowIOSModal] = useState(false);

  const handleDismissInstall = () => {
    setShowInstallBanner(false);
    try {
      localStorage.setItem("prisma-pwa-dismissed", "true");
    } catch {
      /* ignore */
    }
  };

  /* Estado persistente da Central Multimídia Ao Vivo */
  const [tvChannels, setTvChannels] = useState<LiveMediaItem[]>(TV_CHANNELS);
  const allMediaItems = useMemo(() => [...tvChannels, ...RADIO_STATIONS], [tvChannels]);
  const [activeMedia, setActiveMedia] = useState<LiveMediaItem | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [volume, setVolume] = useState(0.85);
  const [previousVolume, setPreviousVolume] = useState(0.85);

  /* Mantém o canal sintonizado sincronizado caso os IDs de vídeo sejam atualizados dinamicamente */
  useEffect(() => {
    if (activeMedia && activeMedia.type === "tv") {
      const updated = tvChannels.find((c) => c.id === activeMedia.id);
      if (updated && (updated.streamUrl !== activeMedia.streamUrl || updated.watchUrl !== activeMedia.watchUrl)) {
        setActiveMedia((prev) => (prev ? { ...prev, ...updated } : null));
      }
    }
  }, [tvChannels, activeMedia]);

  /* Carrega notícias reais do banco (/api/stories), lives dinâmicas e proposições oficiais */
  useEffect(() => {
    let mounted = true;
    async function loadApiStories() {
      const liveOfficialPromise = fetchLiveOfficialProposals().catch(() => [] as Story[]);

      try {
        let data = null;
        let apiOfficialStories: Story[] = [];
        const counts: Record<string, number> = {};

        // 1. Tenta a API (Worker + D1 em pchaves.org/prisma/api, ou FastAPI local em /api)
        try {
          const [res, officialApiRes] = await Promise.all([
            fetchPrismaApi("/api/stories?limit=60&min_sources=1"),
            fetchPrismaApi("/api/stories?limit=20&category=oficial").catch(() => null),
          ]);
          if (res.ok) {
            data = await res.json();
            if (mounted) {
              setNextBefore(data?.next_before ?? null);
              setFeedTotals({ stories: data?.total_stories, sources: data?.sources_count });
              for (const [cat, n] of Object.entries((data?.category_counts ?? {}) as Record<string, number>)) {
                const t = mapCategoryToTheme(cat);
                counts[t] = (counts[t] ?? 0) + n;
              }
            }
          }
          if (officialApiRes && officialApiRes.ok) {
            const offData = await officialApiRes.json();
            if (Array.isArray(offData?.stories)) {
              apiOfficialStories = offData.stories.map((s: ApiStory) => mapApiStoryToStory(s));
            }
          }
        } catch {
          // ambiente estático (GitHub Pages / preview local)
        }

        // Tenta carregar canais de TV ao vivo dinâmicos da API
        try {
          const liveRes = await fetchPrismaApi("/api/live/channels");
          if (liveRes.ok) {
            const liveData = await liveRes.json();
            if (liveData && Array.isArray(liveData.channels) && liveData.channels.length > 0 && mounted) {
              setTvChannels(liveData.channels);
            }
          }
        } catch {
          // ambiente estático
        }

        // 2. Se a API não estiver disponível (GitHub Pages), puxa o feed dinâmico atualizado pelo GitHub Actions
        if (!data || !data.stories || data.stories.length === 0) {
          try {
            const staticRes = await fetch("./data/latest.json?t=" + Date.now());
            if (staticRes.ok) {
              data = await staticRes.json();
              if (data && Array.isArray(data.live_channels) && data.live_channels.length > 0 && mounted) {
                setTvChannels(data.live_channels);
              }
            }
          } catch {
            // offline ou sem rede
          }
        } else if (data && Array.isArray(data.live_channels) && data.live_channels.length > 0 && mounted) {
          setTvChannels(data.live_channels);
        }

        if (data && Array.isArray(data.ticker) && data.ticker.length > 0 && mounted) {
          setTickerItems(data.ticker);
        }

        const baseStories: Story[] =
          data && data.stories && Array.isArray(data.stories) && data.stories.length > 0
            ? data.stories.map((s: ApiStory) => mapApiStoryToStory(s))
            : STORIES;

        const withApiOfficial = mergeOfficialStories(baseStories, apiOfficialStories);
        if (mounted) {
          setStories(withApiOfficial);
          const defaultCompare =
            withApiOfficial.find((s) => !s.isOfficial && s.coverage.length >= 2) ?? withApiOfficial[0];
          if (defaultCompare) setCompareId(defaultCompare.id);
          if (Object.keys(counts).length > 0) setThemeCounts(counts);
          setLoading(false);
        }

        // 3. Mescla proposições legislativas ao vivo (Câmara & Senado) sem travar a renderização inicial
        const liveOfficial = await liveOfficialPromise;
        if (mounted && liveOfficial.length > 0) {
          setStories((prev) => {
            const merged = mergeOfficialStories(prev, liveOfficial);
            const officialTotal = merged.filter((s) => s.theme === "oficial").length;
            setThemeCounts((prevCounts) => ({
              ...prevCounts,
              oficial: Math.max(prevCounts.oficial ?? 0, officialTotal),
            }));
            return merged;
          });
        }
      } catch (err) {
        console.warn("[App] Usando acervo editorial local:", err);
        const liveOfficial = await liveOfficialPromise;
        if (mounted) {
          if (liveOfficial.length > 0) {
            setStories((prev) => mergeOfficialStories(prev, liveOfficial));
          }
          setLoading(false);
        }
      }
    }
    loadApiStories();
    return () => {
      mounted = false;
    };
  }, []);

  /* persistência pessoal */
  useEffect(() => {
    try {
      localStorage.setItem("fc-saved", JSON.stringify(saved));
    } catch {
      /* ambiente sem storage */
    }
  }, [saved]);
  useEffect(() => {
    try {
      localStorage.setItem("fc-font", JSON.stringify(fontStep));
    } catch {
      /* ambiente sem storage */
    }
  }, [fontStep]);

  /* atalho global ⌘K / Ctrl K */
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearchOpen((o) => !o);
      }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, []);

  /* trava o scroll da página com overlays abertos */
  const lock = readerId !== null || searchOpen || savedOpen;
  useEffect(() => {
    document.body.style.overflow = lock ? "hidden" : "";
    return () => {
      document.body.style.overflow = "";
    };
  }, [lock]);

  const openCapa = () => {
    setView("capa");
    window.scrollTo({ top: 0 });
  };

  const openComparador = useCallback((id?: string, outlet?: string) => {
    if (id) setCompareId(id);
    setFocusOutlet(outlet ?? null);
    setView("comparador");
    window.scrollTo({ top: 0 });
    try {
      if (id) {
        window.history.replaceState(null, "", `#comparador?storyId=${id}`);
      } else {
        window.history.replaceState(null, "", `#comparador`);
      }
    } catch {
      /* ignore */
    }
  }, []);

  const openAoVivo = useCallback(() => {
    setView("aovivo");
    window.scrollTo({ top: 0 });
  }, []);

  const openRadar = useCallback(() => {
    setView("radar");
    window.scrollTo({ top: 0 });
  }, []);

  const openTensoes = useCallback((hotspotId?: string) => {
    if (hotspotId) {
      setSelectedHotspotId(normalizeHotspotId(hotspotId));
    }
    setView("tensoes");
    window.scrollTo({ top: 0 });
    try {
      const target = hotspotId ? normalizeHotspotId(hotspotId) : selectedHotspotId;
      window.history.replaceState(null, "", `#tensoes?hotspot=${target}`);
    } catch {
      /* ignore */
    }
  }, [selectedHotspotId]);

  /* Suporte a Deep-Linking via URL Hash (#tensoes?hotspot=...) */
  useEffect(() => {
    const handleHash = () => {
      try {
        const hash = window.location.hash || "";
        if (hash.startsWith("#tensoes")) {
          const queryIdx = hash.indexOf("?");
          if (queryIdx >= 0) {
            const params = new URLSearchParams(hash.slice(queryIdx + 1));
            const hs = params.get("hotspot");
            if (hs) setSelectedHotspotId(normalizeHotspotId(hs));
          }
          setView("tensoes");
        } else if (hash === "#radar") {
          setView("radar");
        } else if (hash === "#aovivo") {
          setView("aovivo");
        } else if (hash === "#estatisticas") {
          setView("estatisticas");
        } else if (hash.startsWith("#comparador")) {
          const queryIdx = hash.indexOf("?");
          if (queryIdx >= 0) {
            const params = new URLSearchParams(hash.slice(queryIdx + 1));
            const story = params.get("storyId") || params.get("id") || params.get("story");
            if (story) setCompareId(story);
          }
          setView("comparador");
        } else if (hash === "#capa") {
          setView("capa");
        }
      } catch {
        /* ignore */
      }
    };

    handleHash();
    window.addEventListener("hashchange", handleHash);
    return () => window.removeEventListener("hashchange", handleHash);
  }, []);

  const handleNav = useCallback((v: View) => {
    if (v === "capa") openCapa();
    else if (v === "comparador") openComparador();
    else if (v === "tensoes") openTensoes();
    else if (v === "radar") openRadar();
    else if (v === "aovivo") openAoVivo();
    else {
      setView(v);
      window.scrollTo({ top: 0 });
    }
  }, [openComparador, openTensoes, openRadar, openAoVivo]);

  /* Controles táteis da Central Ao Vivo e Mini-Player */
  const handleTogglePlay = useCallback(() => {
    if (!activeMedia) {
      setActiveMedia(DEFAULT_MEDIA_ITEM);
      setIsPlaying(true);
      return;
    }
    setIsPlaying((prev) => !prev);
  }, [activeMedia]);

  const handleToggleMute = useCallback(() => {
    if (!isMuted) {
      setPreviousVolume(volume > 0 ? volume : 0.85);
      setVolume(0);
      setIsMuted(true);
    } else {
      const restored = previousVolume > 0 ? previousVolume : 0.85;
      setVolume(restored);
      setIsMuted(false);
    }
  }, [isMuted, volume, previousVolume]);

  const handleVolumeChange = useCallback((newVol: number) => {
    const clamped = Math.max(0, Math.min(1, newVol));
    setVolume(clamped);
    setIsMuted(clamped === 0);
  }, []);

  const handleSelectChannel = useCallback((item: LiveMediaItem) => {
    setActiveMedia(item);
    setIsPlaying(true);
  }, []);

  const handleClosePlayer = useCallback(() => {
    setIsPlaying(false);
    setActiveMedia(null);
  }, []);

  /* Pagina o acervo do D1: sem tema usa o cursor geral; com tema filtra por editoria no servidor */
  const loadMoreStories = useCallback(
    async (theme?: string) => {
      const before = theme ? themeCursors[theme] : nextBefore;
      if (loadingMore || before === null || (!theme && !before)) return;
      setLoadingMore(true);
      try {
        const params = new URLSearchParams({ limit: "60" });
        if (before) params.set("before", before);
        if (theme) params.set("category", theme);
        const res = await fetchPrismaApi(`/api/stories?${params}`);
        if (!res.ok) return;
        const data = await res.json();
        const older: Story[] = (data.stories ?? []).map((s: ApiStory) => mapApiStoryToStory(s));
        setStories((prev) => {
          const existingIds = new Set(prev.map((s) => s.id));
          return [...prev, ...older.filter((s) => !existingIds.has(s.id))];
        });
        if (theme) setThemeCursors((c) => ({ ...c, [theme]: data.next_before ?? null }));
        else setNextBefore(data.next_before ?? null);
      } catch (err) {
        console.warn("[App] Falha ao carregar mais pautas:", err);
      } finally {
        setLoadingMore(false);
      }
    },
    [nextBefore, themeCursors, loadingMore]
  );

  const hasMoreStories = useCallback(
    (theme?: string) => (theme ? themeCursors[theme] !== null && (themeCounts[theme] ?? 0) > 0 : !!nextBefore),
    [nextBefore, themeCursors, themeCounts]
  );

  const handleSelectHotspot = useCallback((id: string) => {
    const norm = normalizeHotspotId(id);
    setSelectedHotspotId(norm);
    try {
      window.history.replaceState(null, "", `#tensoes?hotspot=${norm}`);
    } catch {
      /* ignore */
    }
  }, []);

  const handleAddStories = useCallback((newStories: Story[]) => {
    setStories((prev) => {
      const existingIds = new Set(prev.map((s) => s.id));
      const fresh = newStories.filter((s) => !existingIds.has(s.id));
      if (fresh.length === 0) return prev;
      return [...fresh, ...prev];
    });
  }, []);

  const openFromSearch = (storyId: string, mode: "reader" | "comparador", outlet?: string) => {
    if (mode === "reader") setReaderId(storyId);
    else openComparador(storyId, outlet);
  };

  const openSearchWithQuery = useCallback((initialQuery?: string) => {
    setSearchInitialQuery(initialQuery ?? "");
    setSearchOpen(true);
  }, []);

  const toggleSave = (id: string) =>
    setSaved((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));

  const handleToggleTheme = useCallback(() => {
    const root = document.documentElement;
    root.classList.add("theme-switching");
    setDarkMode((d) => !d);
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        root.classList.remove("theme-switching");
      });
    });
  }, []);

  const readerStory = readerId ? stories.find((s) => s.id === readerId) ?? null : null;

  return (
    <div className="min-h-screen bg-paper text-ink">
      <TopBar
        view={view}
        onNav={handleNav}
        onSearch={() => openSearchWithQuery()}
        onSaved={() => setSavedOpen(true)}
        savedCount={saved.length}
        darkMode={darkMode}
        onToggleTheme={handleToggleTheme}
      />

      {/* Banner de instalação PWA */}
      {isInstallable && !isInstalled && showInstallBanner && (
        <PWAInstallBanner
          onInstallClick={() => triggerInstall(() => setShowIOSModal(true))}
          onDismiss={handleDismissInstall}
        />
      )}

      <main>
        {view === "capa" ? (
          <CoverPage
            stories={stories}
            ticker={tickerItems}
            loading={loading}
            totalStories={feedTotals.stories}
            sourcesCount={feedTotals.sources}
            themeCounts={themeCounts}
            onLoadMore={loadMoreStories}
            hasMore={hasMoreStories}
            loadingMore={loadingMore}
            onCompare={openComparador}
            onRead={setReaderId}
            saved={saved}
            onToggleSave={toggleSave}
            onSearchClick={openSearchWithQuery}
          />
        ) : view === "comparador" ? (
          <Comparator
            key={`${compareId}:${focusOutlet ?? "-"}`}
            storyId={compareId}
            stories={stories}
            onSelect={setCompareId}
            initialOutlet={focusOutlet}
            onRead={setReaderId}
          />
        ) : (
          <Suspense
            fallback={
              <div className="mx-auto max-w-6xl px-4 py-12 text-center font-mono text-xs uppercase tracking-widest text-ink3">
                Carregando módulo…
              </div>
            }
          >
            {view === "tensoes" ? (
              <TensionsView
                stories={stories}
                selectedHotspotId={selectedHotspotId}
                onSelectHotspot={handleSelectHotspot}
                onCompare={openComparador}
                onRead={setReaderId}
                onSelectMedia={handleSelectChannel}
                onAddStories={handleAddStories}
              />
            ) : view === "radar" ? (
              <RadarView
                stories={stories}
                onCompare={openComparador}
                onRead={setReaderId}
                onAddStories={handleAddStories}
              />
            ) : view === "aovivo" ? (
              <LiveMediaView
                activeItem={activeMedia}
                isPlaying={isPlaying}
                tvChannels={tvChannels}
                onSelectChannel={handleSelectChannel}
                onTogglePlay={handleTogglePlay}
              />
            ) : view === "estatisticas" ? (
              <StatsView />
            ) : null}
          </Suspense>
        )}
      </main>

      {/* Floating persistent mini-player mounted outside view switcher */}
      <PersistentLivePlayer
        item={activeMedia}
        isPlaying={isPlaying}
        isMuted={isMuted}
        volume={volume}
        mediaItems={allMediaItems}
        onTogglePlay={handleTogglePlay}
        onToggleMute={handleToggleMute}
        onVolumeChange={handleVolumeChange}
        onSelectChannel={handleSelectChannel}
        onClose={handleClosePlayer}
        onOpenAoVivoView={openAoVivo}
      />

      <Dock view={view} onNav={handleNav} />

      {readerStory && (
        <Reader
          story={readerStory}
          onClose={() => setReaderId(null)}
          fontStep={fontStep}
          onFontStep={setFontStep}
          onCompare={(id) => {
            setReaderId(null);
            openComparador(id);
          }}
          onSearchPress={(q) => {
            setReaderId(null);
            openSearchWithQuery(q);
          }}
          isSaved={saved.includes(readerStory.id)}
          onToggleSave={toggleSave}
        />
      )}

      <SavedDrawer
        open={savedOpen}
        stories={stories}
        onClose={() => setSavedOpen(false)}
        savedIds={saved}
        onRead={setReaderId}
        onCompare={openComparador}
        onRemove={(id) => setSaved((s) => s.filter((x) => x !== id))}
      />

      <SearchModal
        open={searchOpen}
        stories={stories}
        initialQuery={searchInitialQuery}
        onClose={() => setSearchOpen(false)}
        onOpenStory={openFromSearch}
        onAddStories={handleAddStories}
      />

      <IOSInstallModal open={showIOSModal} onClose={() => setShowIOSModal(false)} />
    </div>
  );
}
