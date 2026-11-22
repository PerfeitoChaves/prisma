import { Scale, Eye, EyeOff, Newspaper, Layers, Gauge, Hourglass, FileText, CalendarClock, Landmark } from "lucide-react";
import {
  BIAS_COLORS,
  BIAS_LABELS,
  BIAS_ORDER,
  coverageVerdict,
  storyDistribution,
  computeBalanceScore,
  balanceLabel,
  type BiasSlice,
} from "../utils/prismaCoverage";
import type { Story } from "../data/news";

/* ── Logotipo do PRISMA (feixe de luz refratando nas cores do espectro) ── */
export function PrismaLogo({ size = 42 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size * 0.72}
      viewBox="0 0 72 52"
      fill="none"
      aria-hidden
      className="shrink-0"
    >
      {/* feixe de luz que entra */}
      <line x1="0" y1="28" x2="18" y2="28" stroke="currentColor" strokeWidth="3" />
      {/* prisma */}
      <path
        d="M30 6 L48 44 L12 44 Z"
        fill="currentColor"
        fillOpacity="0.08"
        stroke="currentColor"
        strokeWidth="3"
        strokeLinejoin="round"
      />
      {/* espectro que sai */}
      <line x1="38" y1="26" x2="71" y2="10" stroke="#dc2626" strokeWidth="3.5" />
      <line x1="39" y1="30" x2="71" y2="26" stroke="#94a3b8" strokeWidth="3.5" />
      <line x1="40" y1="34" x2="71" y2="42" stroke="#2563eb" strokeWidth="3.5" />
    </svg>
  );
}

/* ── Ponto do espectro ── */
export function BiasDot({ bias, size = 8 }: { bias: number; size?: number }) {
  return (
    <span
      aria-hidden
      className="inline-block shrink-0 rounded-full ring-1 ring-ink/20"
      style={{ width: size, height: size, backgroundColor: BIAS_COLORS[bias] }}
    />
  );
}

/* ── Barra segmentada de espectro da história ── */
export function BiasBar({
  story,
  slices,
  size = "md",
  showLabels = false,
}: {
  story?: Story;
  slices?: BiasSlice[];
  size?: "sm" | "md" | "lg";
  showLabels?: boolean;
}) {
  const data: BiasSlice[] =
    slices ??
    (story
      ? storyDistribution(story)
      : BIAS_ORDER.map((bias) => ({ bias, count: 0, pct: 0 })));

  const total = data.reduce((acc, s) => acc + s.count, 0);
  const heights = { sm: "h-1.5", md: "h-2", lg: "h-3" } as const;

  return (
    <div>
      <div
        className={`flex w-full overflow-hidden rounded-full bg-paper-deep ${heights[size]}`}
        role="img"
        aria-label={data.map((s) => `${BIAS_LABELS[s.bias]}: ${s.pct}%`).join(", ")}
      >
        {total === 0 ? (
          <div className="w-full bg-paper-deep" />
        ) : (
          data.map((s) =>
            s.count > 0 ? (
              <div
                key={s.bias}
                style={{
                  flexGrow: s.count,
                  flexBasis: 0,
                  backgroundColor: BIAS_COLORS[s.bias],
                }}
                title={`${BIAS_LABELS[s.bias]} — ${s.count} matéria(s) · ${s.pct}%`}
                className="h-full transition-all duration-300"
              />
            ) : null
          )
        )}
      </div>
      {showLabels && (
        <div className="mt-1.5 flex w-full text-[11px] font-medium text-ink3 tabular-nums">
          {data.map((s) =>
            s.count > 0 ? (
              <div
                key={s.bias}
                style={{ flexGrow: s.count, flexBasis: 0 }}
                className="text-center first:text-left last:text-right"
              >
                <span style={{ color: BIAS_COLORS[s.bias] }} className="font-semibold">
                  {s.pct}%
                </span>{" "}
                <span className="hidden sm:inline">{BIAS_LABELS[s.bias]}</span>
              </div>
            ) : null
          )}
        </div>
      )}
    </div>
  );
}

/* ── Selo de veredicto editorial (VerdictChip) ── */
export function VerdictChip({ story }: { story: Story }) {
  const v = coverageVerdict(story);
  const base =
    "inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium";
  const tones: Record<string, string> = {
    balanced: "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300",
    left: "bg-rose-500/12 text-rose-700 dark:text-rose-300",
    right: "bg-blue-500/12 text-blue-700 dark:text-blue-300",
    single: "border border-rule bg-paper text-ink3",
    partial: "bg-paper-deep text-ink2",
    official: "bg-official-soft text-official",
  };
  const Icon =
    v.tone === "official"
      ? Landmark
      : v.tone === "balanced"
      ? Scale
      : v.tone === "single"
      ? Eye
      : EyeOff;

  return (
    <span className={`${base} ${tones[v.tone]}`} title={`${v.detail} ${v.readingTip}`}>
      <Icon className="h-3 w-3" />
      {v.label}
    </span>
  );
}

/* ── Pílula ultracompacta de espectro para a newsletter ── */
export function MiniBiasPill({ story }: { story: Story }) {
  const v = coverageVerdict(story);
  const slices = storyDistribution(story);
  const total = story.coverage.length;

  const badgeText =
    v.tone === "official"
      ? "Oficial"
      : v.tone === "balanced"
      ? "Plural"
      : v.tone === "left"
      ? "Viés Esq."
      : v.tone === "right"
      ? "Viés Dir."
      : null;

  const badgeTone =
    v.tone === "official"
      ? "text-official"
      : v.tone === "balanced"
      ? "text-leaf"
      : v.tone === "left"
      ? "text-signal"
      : v.tone === "right"
      ? "text-inkblue"
      : "text-ink3";

  return (
    <span
      className="inline-flex items-center gap-1.5 text-[11.5px] text-ink3 tabular-nums"
      title={`${v.label} — ${v.detail}`}
    >
      {v.tone === "official" ? (
        <Landmark className="h-3.5 w-3.5 text-official shrink-0" />
      ) : (
        <span
          className="flex h-1.5 w-12 overflow-hidden rounded-full bg-paper-deep"
          aria-hidden
        >
          {total === 0 ? (
            <span className="w-full bg-paper-deep" />
          ) : (
            slices.map((s) =>
              s.count > 0 ? (
                <span
                  key={s.bias}
                  style={{
                    flexGrow: s.count,
                    flexBasis: 0,
                    backgroundColor: BIAS_COLORS[s.bias],
                  }}
                />
              ) : null
            )
          )}
        </span>
      )}
      <span className="font-medium text-ink2">
        {total} {total === 1 ? "fonte" : "fontes"}
      </span>
      {badgeText && (
        <span className={`font-semibold ${badgeTone}`}>
          · {badgeText}
        </span>
      )}
    </span>
  );
}

/* ── Termômetro das 24h (SpectrumLegend) ── */
export function SpectrumLegend({ counts }: { counts?: Record<number, number> }) {
  const total = counts
    ? Math.max(1, BIAS_ORDER.reduce<number>((acc, b) => acc + (counts[b] ?? 0), 0))
    : 0;

  return (
    <div className="rounded-xl border border-rule bg-paper2/70 p-3.5">
      <div className="mb-2.5 flex items-center justify-between text-[12px]">
        <span className="flex items-center gap-2 font-semibold text-ink">
          <span className="h-2 w-2 rounded-full bg-signal animate-pulse-soft" />
          Distribuição no espectro editorial (24h)
        </span>
        <span className="text-[11px] font-medium text-ink3 tabular-nums">{total} matérias</span>
      </div>

      <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-paper-deep">
        {BIAS_ORDER.map((bias) => (
          <div
            key={bias}
            style={{
              backgroundColor: BIAS_COLORS[bias],
              flexGrow: counts ? Math.max(0.4, counts[bias] ?? 0) : 1,
              flexBasis: 0,
            }}
            title={`${BIAS_LABELS[bias]}${counts ? ` — ${counts[bias] ?? 0} matérias` : ""}`}
          />
        ))}
      </div>

      <div className="mt-2 flex w-full text-[11px] text-ink3 sm:text-[11.5px] tabular-nums">
        {BIAS_ORDER.map((bias) => {
          const count = counts ? counts[bias] ?? 0 : 0;
          const pct = counts ? Math.round((count / total) * 100) : 0;
          return (
            <div
              key={bias}
              style={{
                flexGrow: counts ? Math.max(0.4, count) : 1,
                flexBasis: 0,
              }}
              className="text-center first:text-left last:text-right"
            >
              <span className="hidden sm:inline">{BIAS_LABELS[bias]}</span>
              <span className="sm:hidden">
                {bias === -2 ? "Esq." : bias === -1 ? "C-esq." : bias === 0 ? "Centro" : bias === 1 ? "C-dir." : "Dir."}
              </span>
              {counts && (
                <span className="block font-semibold text-ink sm:inline sm:pl-1">
                  {pct}%
                </span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ── Ficha de apuração da história (FactSheet) ── */
export function FactSheet({ story }: { story: Story }) {
  const slices = storyDistribution(story);
  const left = (slices.find((s) => s.bias === -2)?.count ?? 0) + (slices.find((s) => s.bias === -1)?.count ?? 0);
  const center = slices.find((s) => s.bias === 0)?.count ?? 0;
  const right = (slices.find((s) => s.bias === 1)?.count ?? 0) + (slices.find((s) => s.bias === 2)?.count ?? 0);
  const score = computeBalanceScore(left, center, right);

  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
      <StatCard
        icon={Newspaper}
        label="Matérias"
        value={String(story.coverage.length)}
        hint="veículos cruzados"
      />
      <StatCard
        icon={Layers}
        label="Fontes distintas"
        value={String(story.coverage.length)}
        hint={`${slices.filter((d) => d.count > 0).length} de 5 faixas`}
      />
      <StatCard
        icon={Gauge}
        label="Equilíbrio"
        value={`${score}/100`}
        hint={balanceLabel(score)}
      />
      <StatCard
        icon={Hourglass}
        label="Tempo de leitura"
        value={`${story.readTime} min`}
        hint="síntese direta"
      />
      <StatCard
        icon={FileText}
        label="Com consenso"
        value={story.consensus.length > 0 ? "Sim" : "Em aberto"}
        hint={`${story.consensus.length} pontos convergentes`}
      />
      <StatCard
        icon={CalendarClock}
        label="Atualizada"
        value={story.time}
        hint="edição de hoje"
      />
    </div>
  );
}

function StatCard({
  icon: Icon,
  label,
  value,
  hint,
}: {
  icon: React.ElementType;
  label: string;
  value: string;
  hint?: string;
}) {
  return (
    <div className="rounded-xl border border-line bg-paper2/70 p-3.5">
      <p className="flex items-center gap-1.5 text-[11px] font-medium text-ink3">
        <Icon className="h-3.5 w-3.5 text-signal" />
        {label}
      </p>
      <p className="mt-1.5 font-display text-xl sm:text-2xl font-bold leading-none text-ink tabular-nums">{value}</p>
      {hint && <p className="mt-1 text-[11px] leading-snug text-ink3">{hint}</p>}
    </div>
  );
}
