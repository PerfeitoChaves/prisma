import { BarChart3, Globe, Moon, Radio, Sun, TrendingUp } from "lucide-react";
import { cn } from "../utils/cn";
import { TICKER, type TickerItem } from "../data/news";
import { PrismaLogo } from "./PrismaComponents";
import { IBookmark, ICompare, INewspaper, ISearch } from "./icons";
import { kbdKey } from "./ui";

export function todayLong(): string {
  return new Date().toLocaleDateString("pt-BR", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

export type NavView = "capa" | "comparador" | "tensoes" | "radar" | "aovivo" | (string & {});

/* ---------- barra superior PRISMA ---------- */
export function TopBar({
  view,
  onNav,
  onSearch,
  onSaved,
  savedCount,
  darkMode = false,
  onToggleTheme,
}: {
  view: NavView;
  onNav: (v: NavView) => void;
  onSearch: () => void;
  onSaved: () => void;
  savedCount: number;
  darkMode?: boolean;
  onToggleTheme?: () => void;
}) {
  return (
    <header className="glass sticky top-0 z-40 border-b border-rule">
      <div className="mx-auto flex h-14 max-w-5xl items-center justify-between gap-2 px-3 md:px-4">
        <button
          onClick={() => onNav("capa")}
          className="flex min-h-[44px] shrink-0 items-center gap-2 font-display text-[17px] font-bold leading-none tracking-tight text-ink cursor-pointer"
          aria-label="PRISMA — voltar à edição"
        >
          <PrismaLogo size={22} />
          <span>Prisma</span>
        </button>

        <nav className="hidden h-full min-w-0 flex-1 items-center justify-center gap-1 md:flex lg:gap-1.5" aria-label="Seções">
          {(
            [
              ["capa", "Edição"],
              ["comparador", "Comparador"],
              ["tensoes", "Tensões"],
              ["radar", "Radar X"],
              ["aovivo", "Ao Vivo"],
              ["estatisticas", "Estatísticas"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              onClick={() => onNav(id)}
              className={cn(
                "relative flex h-14 items-center gap-1.5 whitespace-nowrap px-2.5 text-[13px] transition-colors lg:px-3 cursor-pointer",
                view === id
                  ? "font-semibold text-ink"
                  : "font-medium text-ink3 hover:text-ink"
              )}
            >
              {id === "aovivo" && (
                <span className="relative flex h-2 w-2">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-press opacity-75" />
                  <span className="relative inline-flex h-2 w-2 rounded-full bg-press" />
                </span>
              )}
              <span>{label}</span>
              {view === id && (
                <span className="absolute inset-x-2.5 bottom-0 h-[2px] rounded-full bg-ink" />
              )}
            </button>
          ))}
        </nav>

        <div className="flex shrink-0 items-center gap-1">
          <button
            onClick={onSearch}
            className="hidden sm:inline-flex h-8 items-center gap-2 rounded-lg border border-rule bg-paper2 px-2.5 text-[12px] text-ink3 transition-colors hover:border-ink/30 hover:text-ink cursor-pointer"
            aria-label="Buscar no acervo (atalho ⌘K)"
          >
            <ISearch className="h-3.5 w-3.5" />
            <span>Buscar</span>
            <span className="kbd">{kbdKey}</span>
          </button>
          <button
            onClick={onSearch}
            className="flex sm:hidden h-10 w-10 items-center justify-center rounded-lg text-ink2 transition-colors hover:bg-ink/5 hover:text-ink"
            aria-label="Buscar no acervo (atalho ⌘K)"
          >
            <ISearch className="h-[18px] w-[18px]" />
          </button>
          {onToggleTheme && (
            <button
              onClick={onToggleTheme}
              className="flex h-10 w-10 items-center justify-center rounded-lg text-ink2 transition-colors hover:bg-ink/5 hover:text-ink cursor-pointer"
              aria-label={darkMode ? "Ativar modo claro" : "Ativar modo noturno"}
              title={darkMode ? "Modo claro" : "Modo noturno"}
            >
              {darkMode ? <Sun className="h-[18px] w-[18px]" /> : <Moon className="h-[18px] w-[18px]" />}
            </button>
          )}
          <button
            onClick={onSaved}
            className="relative flex h-10 w-10 items-center justify-center rounded-lg text-ink2 transition-colors hover:bg-ink/5 hover:text-ink cursor-pointer"
            aria-label={`Notícias salvas (${savedCount})`}
          >
            <IBookmark className="h-[18px] w-[18px]" filled={savedCount > 0} />
            {savedCount > 0 && (
              <span className="absolute right-1 top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-press px-1 text-[9px] font-bold text-white">
                {savedCount}
              </span>
            )}
          </button>
        </div>
      </div>
    </header>
  );
}

/* ---------- dock flutuante (mobile) ---------- */
export function Dock({ view, onNav }: { view: NavView; onNav: (v: NavView) => void }) {
  const items = [
    {
      id: "capa" as const,
      label: "Edição",
      icon: INewspaper,
      active: view === "capa",
      action: () => onNav("capa"),
    },
    {
      id: "comparador" as const,
      label: "Comparar",
      icon: ICompare,
      active: view === "comparador",
      action: () => onNav("comparador"),
    },
    {
      id: "tensoes" as const,
      label: "Tensões",
      icon: Globe,
      active: view === "tensoes",
      action: () => onNav("tensoes"),
    },
    {
      id: "radar" as const,
      label: "Radar X",
      icon: TrendingUp,
      active: view === "radar",
      action: () => onNav("radar"),
    },
    {
      id: "aovivo" as const,
      label: "Ao Vivo",
      icon: Radio,
      active: view === "aovivo",
      action: () => onNav("aovivo"),
      liveDot: true,
    },
    {
      id: "estatisticas" as const,
      label: "Dados",
      icon: BarChart3,
      active: view === "estatisticas",
      action: () => onNav("estatisticas"),
    },
  ];
  return (
    <nav
      className="fixed inset-x-2 sm:inset-x-3 bottom-[calc(0.75rem+env(safe-area-inset-bottom))] z-50 md:hidden"
      aria-label="Navegação principal"
    >
      <div className="glass grid grid-cols-6 overflow-hidden rounded-2xl border border-rule shadow-lg">
        {items.map((it) => (
          <button
            key={it.id}
            onClick={it.action}
            className={cn(
              "relative flex min-h-[58px] sm:min-h-[60px] flex-col items-center justify-center gap-0.5 sm:gap-1 transition-colors px-0.5",
              it.active ? "text-ink" : "text-ink3 hover:text-ink"
            )}
            aria-label={it.label}
            aria-current={it.active ? "page" : undefined}
          >
            <span
              className={cn(
                "flex h-7 w-8 sm:h-8 sm:w-10 items-center justify-center rounded-full transition-all duration-300",
                it.active ? "bg-ink text-paper2" : "bg-transparent"
              )}
            >
              <it.icon className="h-4 w-4 sm:h-5 sm:w-5" />
            </span>
            <span className="text-[10px] font-medium tracking-tight truncate max-w-full">
              {it.label}
            </span>
            {it.liveDot && !it.active && (
              <span className="absolute right-[calc(50%-14px)] sm:right-[calc(50%-18px)] top-1.5 sm:top-2 flex h-2 w-2">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-press opacity-75" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-press" />
              </span>
            )}
          </button>
        ))}
      </div>
    </nav>
  );
}

/* ---------- fita de cotações ---------- */
export function Ticker({ items }: { items?: TickerItem[] }) {
  const list = items && items.length > 0 ? items : TICKER;
  return (
    <div className="relative overflow-hidden border-b border-rule/80 bg-paper2/60">
      <div className="animate-marquee flex w-max items-center whitespace-nowrap py-1.5">
        {[...list, ...list].map((t, i) => (
          <span key={i} className="mx-4 flex items-baseline gap-1.5 text-[11px] tabular-nums">
            <span className="font-medium tracking-wide text-ink3">{t.label}</span>
            <span className="font-semibold text-ink">{t.value}</span>
            <span
              className={
                t.dir === "up" ? "text-leaf" : t.dir === "down" ? "text-press" : "text-ink3"
              }
            >
              {t.dir === "up" ? "▲" : t.dir === "down" ? "▼" : "•"}
            </span>
          </span>
        ))}
      </div>
    </div>
  );
}
