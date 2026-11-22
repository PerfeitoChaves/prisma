import { cn } from "../utils/cn";
import {
  Clock,
  Zap,
  Flame,
  Scale,
  Eye,
  X,
  SlidersHorizontal,
} from "lucide-react";

export type SortOption =
  | "recentes"
  | "divergencia"
  | "repercutidas"
  | "consensuais";

export type BlindspotFilter =
  | "todos"
  | "equilibrada"
  | "ponto_cego_direita"
  | "ponto_cego_esquerda";

interface EditorialFilterBarProps {
  sortOption: SortOption;
  onSortChange: (option: SortOption) => void;
  blindspotFilter: BlindspotFilter;
  onBlindspotChange: (filter: BlindspotFilter) => void;
  activeTag: string | null;
  onClearTag: () => void;
  totalStories: number;
  filteredCount: number;
}

const SORT_OPTIONS: { id: SortOption; label: string; icon: typeof Clock; description: string }[] = [
  {
    id: "recentes",
    label: "Mais Recentes",
    icon: Clock,
    description: "Ordem cronológica estrita por publicação",
  },
  {
    id: "divergencia",
    label: "Maior Divergência",
    icon: Zap,
    description: "Pautas com maior contraste e atrito entre redações",
  },
  {
    id: "repercutidas",
    label: "Mais Repercutidas",
    icon: Flame,
    description: "Cobertas pelo maior número de redações",
  },
  {
    id: "consensuais",
    label: "Consensuais",
    icon: Scale,
    description: "Fatos pacificados com alta convergência",
  },
];

const BLINDSPOT_OPTIONS: { id: BlindspotFilter; label: string; badge?: string }[] = [
  { id: "todos", label: "Todos os vereditos" },
  { id: "equilibrada", label: "Cobertura equilibrada", badge: "Equilíbrio" },
  { id: "ponto_cego_direita", label: "Ponto cego da direita", badge: "Esquerda cobre" },
  { id: "ponto_cego_esquerda", label: "Ponto cego da esquerda", badge: "Direita cobre" },
];

export default function EditorialFilterBar({
  sortOption,
  onSortChange,
  blindspotFilter,
  onBlindspotChange,
  activeTag,
  onClearTag,
  totalStories,
  filteredCount,
}: EditorialFilterBarProps) {
  return (
    <div className="mx-auto max-w-4xl px-3 pt-2.5 sm:px-4">
      <div className="rounded-xl border border-rule bg-paper2/70 p-3.5">
        {/* ── BARRA DE ORDENAÇÃO RÁPIDA (QUICK SORT BAR) ── */}
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between text-[11.5px] font-medium text-ink3">
            <span className="flex items-center gap-1.5 text-ink2 font-semibold">
              <SlidersHorizontal className="h-3.5 w-3.5 text-signal" />
              <span>Ordenação</span>
            </span>
            <span className="tabular-nums text-[11px] text-ink3">
              {filteredCount} {filteredCount === 1 ? "matéria" : "matérias"}
              {filteredCount !== totalStories && ` (de ${totalStories})`}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
            {SORT_OPTIONS.map((opt) => {
              const Icon = opt.icon;
              const isActive = sortOption === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onSortChange(opt.id)}
                  title={opt.description}
                  className={cn(
                    "flex min-h-[36px] items-center justify-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[12px] font-medium transition-colors cursor-pointer",
                    isActive
                      ? "border-ink bg-ink text-paper2"
                      : "border-rule bg-paper text-ink2 hover:border-ink/30 hover:text-ink"
                  )}
                  aria-pressed={isActive}
                >
                  <Icon
                    className={cn(
                      "h-3.5 w-3.5 shrink-0",
                      isActive ? "text-paper2" : "text-ink3"
                    )}
                  />
                  <span className="truncate">{opt.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* ── FILTRO POR ESPECTRO & PONTO CEGO ── */}
        <div className="mt-3 border-t border-rule pt-2.5">
          <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-1.5 text-[11.5px] font-medium text-ink2">
              <Eye className="h-3.5 w-3.5 text-ink3" />
              <span>Veredito editorial:</span>
            </div>

            <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto py-0.5">
              {BLINDSPOT_OPTIONS.map((b) => {
                const isActive = blindspotFilter === b.id;
                return (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() => onBlindspotChange(b.id)}
                    className={cn(
                      "shrink-0 rounded-full border px-2.5 py-1 text-[11.5px] font-medium transition-colors cursor-pointer",
                      isActive
                        ? "border-ink bg-ink text-paper2"
                        : "border-rule bg-paper text-ink2 hover:border-ink/30 hover:text-ink"
                    )}
                    aria-pressed={isActive}
                  >
                    {b.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* ── CHIP DE TAG TEMÁTICA ATIVA ── */}
        {activeTag && (
          <div className="mt-3 flex items-center justify-between rounded-lg border border-rule bg-paper px-3 py-2 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-medium text-ink3">
                Tópico ativo:
              </span>
              <span className="inline-flex items-center gap-1 rounded-full bg-signal/10 px-2.5 py-0.5 text-xs font-semibold text-signal">
                {activeTag.startsWith("#") ? activeTag : `#${activeTag}`}
              </span>
              <span className="text-[11px] text-ink3">
                ({filteredCount} {filteredCount === 1 ? "matéria" : "matérias"})
              </span>
            </div>
            <button
              type="button"
              onClick={onClearTag}
              className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium text-ink2 transition-colors hover:text-signal cursor-pointer"
              aria-label="Limpar filtro de tag"
            >
              <span>Limpar</span>
              <X className="h-3 w-3" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
