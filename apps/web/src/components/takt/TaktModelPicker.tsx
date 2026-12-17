/* oxlint-disable t3code/no-untranslated-copy -- personal Japanese custom-ui TAKT studio */
import {
  BrainIcon,
  CheckIcon,
  ChevronDownIcon,
  GaugeIcon,
  PlusIcon,
  ScaleIcon,
  SearchIcon,
  XIcon,
  ZapIcon,
} from "lucide-react";
import { useState } from "react";

import { cn } from "~/lib/utils";

import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../ui/input-group";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import {
  formatContextWindow,
  formatModelCost,
  inferCostTier,
  type TaktCatalogModel,
  type TaktCostTier,
  type TaktQuotaSnapshot,
} from "./taktCatalog";
import { effortSpecForProvider } from "./taktRuntime";

const COST_TIER_META: Record<
  TaktCostTier,
  {
    readonly label: string;
    readonly shortLabel: string;
    readonly variant: "info" | "secondary" | "success";
  }
> = {
  high: { label: "高性能・判断", shortLabel: "高推論", variant: "info" },
  medium: { label: "バランス・実装", shortLabel: "標準", variant: "secondary" },
  low: { label: "低コスト・高速", shortLabel: "コスパ", variant: "success" },
};

export function CostTierBadge({
  tier,
  compact = false,
}: {
  readonly tier: TaktCostTier;
  readonly compact?: boolean;
}) {
  const meta = COST_TIER_META[tier];
  return (
    <Badge variant={meta.variant} size={compact ? "sm" : "default"}>
      {tier === "high" ? (
        <BrainIcon aria-hidden />
      ) : tier === "low" ? (
        <ZapIcon aria-hidden />
      ) : (
        <ScaleIcon aria-hidden />
      )}
      {compact ? meta.shortLabel : meta.label}
    </Badge>
  );
}

/** 1-click segmented control for reasoning/thinking effort, auto-adapted to each TAKT provider's exact option key. */
export function EffortSegmentedControl({
  provider,
  value,
  onChange,
  disabled = false,
  compact = false,
}: {
  readonly provider: string | null | undefined;
  readonly value: string;
  readonly onChange: (next: string) => void;
  readonly disabled?: boolean;
  readonly compact?: boolean;
}) {
  const spec = effortSpecForProvider(provider);
  if (!spec) {
    return (
      <span className="inline-flex items-center text-xs text-muted-foreground">
        {provider ? `${provider} は推論レベル指定なし` : "プロバイダー未選択"}
      </span>
    );
  }

  if (spec.values.length === 0) {
    return (
      <div className="flex items-center gap-2">
        <span className="shrink-0 font-mono text-xs text-muted-foreground">{spec.key}</span>
        <Input
          size="compact"
          value={value}
          disabled={disabled}
          onChange={(event) => onChange(event.target.value)}
          placeholder="既定（空欄）"
          aria-label={spec.label}
          className="max-w-44"
        />
      </div>
    );
  }

  const choices = [
    { value: "", label: "既定" },
    ...spec.values.map((entry) => ({ value: entry, label: entry })),
  ];

  return (
    <div className="flex flex-col gap-1">
      {!compact ? (
        <span className="text-xs text-muted-foreground">
          推論の強さ <code className="font-mono text-2xs">({spec.key})</code>
        </span>
      ) : null}
      <div
        role="group"
        aria-label={spec.label}
        className="inline-flex flex-wrap items-center gap-0.5 rounded-md border bg-muted/40 p-0.5"
      >
        {choices.map((choice) => {
          const active = value === choice.value;
          return (
            <button
              key={choice.value || "__default"}
              type="button"
              disabled={disabled}
              aria-pressed={active}
              onClick={() => onChange(choice.value)}
              className={cn(
                "rounded px-2 py-0.5 font-mono text-xs outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:opacity-50",
                compact && "px-1.5 text-2xs",
                active
                  ? "bg-primary font-medium text-primary-foreground shadow-xs"
                  : "text-muted-foreground hover:bg-accent hover:text-foreground",
              )}
            >
              {choice.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** Searchable model selector backed by live local providers, ALL Pi sub-providers (opencode-go, opendesign, etc.), and free-text fallback. */
export function TaktModelCombobox({
  provider,
  model,
  catalog,
  onPick,
  allowCrossProvider = true,
  disabled = false,
  placeholder = "モデルを選択または入力…",
}: {
  readonly provider: string;
  readonly model: string;
  readonly catalog: ReadonlyArray<TaktCatalogModel>;
  readonly onPick: (selection: {
    readonly provider: string;
    readonly model: string;
    readonly recommendedEffort?: string;
    readonly requiredExtension?: string | null;
  }) => void;
  readonly allowCrossProvider?: boolean;
  readonly disabled?: boolean;
  readonly placeholder?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [tierFilter, setTierFilter] = useState<TaktCostTier | "all">("all");
  const [subFilter, setSubFilter] = useState<string>("all");
  const [allProviders, setAllProviders] = useState(false);
  const [includeExtraStore, setIncludeExtraStore] = useState(false);

  const baseCandidates = catalog.filter((entry) => {
    if (!includeExtraStore && entry.fromExtraStore) return false;
    if (!allProviders && entry.taktProvider !== provider) return false;
    return true;
  });

  const subProviderCounts = new Map<string, number>();
  for (const entry of baseCandidates) {
    if (entry.subProvider) {
      subProviderCounts.set(entry.subProvider, (subProviderCounts.get(entry.subProvider) ?? 0) + 1);
    }
  }
  const subProviders = [...subProviderCounts.entries()].toSorted((a, b) =>
    a[0].localeCompare(b[0]),
  );

  const scoped = baseCandidates.filter((entry) => {
    if (tierFilter !== "all" && entry.costTier !== tierFilter) return false;
    if (subFilter === "__pinned") {
      if (!entry.pinnedInPi) return false;
    } else if (subFilter !== "all") {
      if (entry.subProvider !== subFilter) return false;
    }
    const q = query.trim().toLowerCase();
    if (q === "") return true;
    return (
      entry.model.toLowerCase().includes(q) ||
      entry.displayName.toLowerCase().includes(q) ||
      entry.taktProvider.toLowerCase().includes(q) ||
      (entry.subProvider?.toLowerCase().includes(q) ?? false) ||
      entry.sources.some((source) => source.toLowerCase().includes(q))
    );
  });

  const currentMatch = catalog.find(
    (entry) => entry.taktProvider === provider && entry.model === model,
  );
  const inferredTier = currentMatch?.costTier ?? (model ? inferCostTier(model) : null);
  const currentCostLabel = currentMatch
    ? formatModelCost(currentMatch.inputCost, currentMatch.outputCost)
    : null;

  const commitCustom = () => {
    const trimmed = query.trim();
    if (trimmed === "") return;
    onPick({ provider, model: trimmed });
    setQuery("");
    setOpen(false);
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={disabled}
            className="w-full justify-between"
          />
        }
      >
        <span className="flex min-w-0 items-center gap-1.5">
          {inferredTier !== null ? <CostTierBadge tier={inferredTier} compact /> : null}
          <span className="truncate font-mono text-xs font-normal">
            {model !== "" ? model : placeholder}
          </span>
          {currentCostLabel ? (
            <span className="hidden shrink-0 font-mono text-3xs text-muted-foreground sm:inline">
              {currentCostLabel}
            </span>
          ) : null}
        </span>
        <ChevronDownIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
      </PopoverTrigger>
      <PopoverPopup align="start" width="lg" padding="compact" className="w-lg max-w-full">
        <div className="flex flex-col gap-2">
          <div className="flex items-center gap-1.5">
            <InputGroup className="min-w-0 flex-1">
              <InputGroupAddon align="inline-start">
                <SearchIcon aria-hidden className="size-3.5 text-muted-foreground" />
              </InputGroupAddon>
              <InputGroupInput
                size="compact"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    if (scoped.length === 1 && scoped[0]) {
                      onPick({
                        provider: scoped[0].taktProvider,
                        model: scoped[0].model,
                        recommendedEffort: scoped[0].recommendedEffort,
                        requiredExtension: scoped[0].requiredExtension,
                      });
                      setQuery("");
                      setOpen(false);
                    } else {
                      commitCustom();
                    }
                  }
                }}
                placeholder="opencode-go / opendesign / モデル名で検索…"
                aria-label="モデルを検索"
              />
            </InputGroup>
            {query.trim() !== "" ? (
              <Button size="xs" variant="secondary" onClick={commitCustom}>
                直接指定
              </Button>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-1">
            <div className="flex flex-wrap gap-1">
              {(
                [
                  ["all", "すべて"],
                  ["low", "コスパ"],
                  ["medium", "標準"],
                  ["high", "高推論"],
                ] as const
              ).map(([tier, label]) => (
                <Button
                  key={tier}
                  size="xs"
                  variant={tierFilter === tier ? "secondary" : "ghost-muted"}
                  onClick={() => setTierFilter(tier)}
                >
                  {label}
                </Button>
              ))}
            </div>
            <div className="flex items-center gap-1">
              {allowCrossProvider ? (
                <Button
                  size="xs"
                  variant={allProviders ? "secondary" : "ghost-muted"}
                  onClick={() => setAllProviders((prev) => !prev)}
                >
                  {allProviders ? "全プロバイダー" : `${provider} のみ`}
                </Button>
              ) : null}
              <Button
                size="xs"
                variant={includeExtraStore ? "secondary" : "ghost-muted"}
                onClick={() => setIncludeExtraStore((prev) => !prev)}
              >
                {includeExtraStore ? "拡張ストア含" : "+全ストア"}
              </Button>
            </div>
          </div>

          {subProviders.length > 1 ? (
            <div className="flex flex-wrap gap-1 border-b pb-1.5">
              <Button
                size="xs"
                variant={subFilter === "all" ? "secondary" : "ghost-muted"}
                onClick={() => setSubFilter("all")}
              >
                全ソース ({baseCandidates.length})
              </Button>
              <Button
                size="xs"
                variant={subFilter === "__pinned" ? "secondary" : "ghost-muted"}
                onClick={() => setSubFilter("__pinned")}
              >
                ★Pi有効
              </Button>
              {subProviders.map(([sub, count]) => (
                <Button
                  key={sub}
                  size="xs"
                  variant={subFilter === sub ? "secondary" : "ghost-muted"}
                  onClick={() => setSubFilter(sub)}
                >
                  <span className="font-mono text-2xs">{sub}</span>
                  <span className="text-3xs opacity-70">{count}</span>
                </Button>
              ))}
            </div>
          ) : null}

          <ul className="max-h-72 space-y-0.5 overflow-y-auto pr-0.5">
            <li>
              <button
                type="button"
                onClick={() => {
                  onPick({ provider, model: "" });
                  setOpen(false);
                }}
                className={cn(
                  "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                  model === "" && "bg-accent",
                )}
              >
                <span className="flex-1 text-muted-foreground">
                  （プロバイダー既定モデルを使う）
                </span>
                {model === "" ? <CheckIcon aria-hidden className="size-3.5 text-primary" /> : null}
              </button>
            </li>
            {scoped.length === 0 ? (
              <li className="px-2 py-4 text-center text-xs text-muted-foreground">
                該当モデルがありません。上の欄にモデル ID を直接入力して「直接指定」できます。
              </li>
            ) : (
              scoped.slice(0, 150).map((entry) => {
                const selected = entry.taktProvider === provider && entry.model === model;
                const costLabel = formatModelCost(entry.inputCost, entry.outputCost);
                const ctxLabel = formatContextWindow(entry.contextWindow);
                return (
                  <li key={entry.key}>
                    <button
                      type="button"
                      onClick={() => {
                        onPick({
                          provider: entry.taktProvider,
                          model: entry.model,
                          recommendedEffort: entry.recommendedEffort,
                          requiredExtension: entry.requiredExtension,
                        });
                        setQuery("");
                        setOpen(false);
                      }}
                      className={cn(
                        "flex w-full flex-col gap-0.5 rounded-md px-2 py-1.5 text-left outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                        selected && "bg-accent",
                      )}
                    >
                      <span className="flex items-center gap-1.5">
                        <CostTierBadge tier={entry.costTier} compact />
                        <span className="min-w-0 flex-1 truncate font-mono text-xs font-medium">
                          {entry.pinnedInPi ? "★ " : ""}
                          {entry.model}
                        </span>
                        {costLabel ? (
                          <Badge
                            size="sm"
                            variant={costLabel.startsWith("無料") ? "success" : "outline"}
                          >
                            {costLabel}
                          </Badge>
                        ) : null}
                        {allProviders ? (
                          <Badge variant="outline" size="sm">
                            {entry.taktProvider}
                          </Badge>
                        ) : null}
                        {selected ? (
                          <CheckIcon aria-hidden className="size-3.5 shrink-0 text-primary" />
                        ) : null}
                      </span>
                      <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-2xs text-muted-foreground">
                        {ctxLabel ? <span>{ctxLabel} ctx</span> : null}
                        <span>{entry.sources.join(" · ")}</span>
                        {entry.quotaHint ? (
                          <span className="text-foreground/80">{entry.quotaHint}</span>
                        ) : null}
                        {entry.requiredExtension ? (
                          <span className="font-mono text-3xs">
                            ext: {entry.requiredExtension.replace(/^npm:/u, "")}
                          </span>
                        ) : null}
                      </span>
                    </button>
                  </li>
                );
              })
            )}
            {scoped.length > 150 ? (
              <li className="px-2 py-1.5 text-center text-2xs text-muted-foreground">
                他 {scoped.length - 150} 件あります。検索欄やソースボタンで絞り込んでください。
              </li>
            ) : null}
          </ul>
        </div>
      </PopoverPopup>
    </Popover>
  );
}

/** Compact live quota strip powered by T3 Code's provider usage limits. */
export function QuotaStrip({ quotas }: { readonly quotas: ReadonlyArray<TaktQuotaSnapshot> }) {
  if (quotas.length === 0) return null;
  return (
    <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
      {quotas.map((quota) => (
        <div
          key={quota.id}
          className={cn(
            "flex flex-col gap-1.5 rounded-lg border bg-card px-3 py-2.5",
            quota.status === "out" && "border-destructive/40",
            quota.status === "low" && "border-warning/40",
          )}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="flex min-w-0 items-center gap-1.5 truncate text-xs font-medium">
              <GaugeIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="truncate">{quota.label}</span>
            </span>
            <Badge
              size="sm"
              variant={
                quota.status === "out" ? "error" : quota.status === "low" ? "warning" : "success"
              }
            >
              {quota.status === "out" ? "上限" : quota.status === "low" ? "残りわずか" : "余裕あり"}
            </Badge>
          </div>
          <div className="flex flex-col gap-1">
            {quota.windows.map((window) => (
              <div key={window.id} className="flex items-center gap-2 text-2xs">
                <span className="w-16 shrink-0 truncate text-muted-foreground">{window.label}</span>
                <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
                  <div
                    className={cn(
                      "h-full rounded-full transition-all",
                      window.remainingPercent <= 5
                        ? "bg-destructive"
                        : window.remainingPercent <= 20
                          ? "bg-warning"
                          : "bg-primary",
                    )}
                    style={{ width: `${Math.max(0, Math.min(100, window.remainingPercent))}%` }}
                  />
                </div>
                <span className="w-12 shrink-0 text-right font-mono tabular-nums">
                  残{window.remainingPercent}%
                </span>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

/** Flat `options.extensions` editor for Pi profiles, with 1-click chips from ~/.pi/agent/settings.json. */
export function PiExtensionsEditor({
  extensions,
  installedPackages,
  onChange,
}: {
  readonly extensions: ReadonlyArray<string>;
  readonly installedPackages: ReadonlyArray<string>;
  readonly onChange: (next: ReadonlyArray<string>) => void;
}) {
  const [draft, setDraft] = useState("");
  const activeSet = new Set(extensions);
  const suggestions = installedPackages.filter((pkg) => !activeSet.has(pkg));

  const add = (spec: string) => {
    const trimmed = spec.trim();
    if (trimmed === "" || activeSet.has(trimmed)) return;
    onChange([...extensions, trimmed]);
    setDraft("");
  };

  return (
    <div className="flex flex-col gap-2">
      <span className="text-xs text-muted-foreground">
        Pi 拡張機能 <code className="font-mono text-2xs">(options.extensions)</code>: TAKT は Pi
        の設定を自動継承しないため必要な拡張をここで指定します。
      </span>
      <div className="flex flex-wrap gap-1.5">
        {extensions.length === 0 ? (
          <span className="text-xs text-muted-foreground">拡張なし</span>
        ) : (
          extensions.map((spec) => (
            <span
              key={spec}
              className="inline-flex items-center gap-1 rounded-md border bg-background px-2 py-0.5 font-mono text-xs"
            >
              <span className="max-w-64 truncate">{spec}</span>
              <button
                type="button"
                aria-label={`${spec} を外す`}
                onClick={() => onChange(extensions.filter((entry) => entry !== spec))}
                className="rounded p-0.5 text-muted-foreground outline-none hover:text-destructive focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
              >
                <XIcon aria-hidden className="size-3" />
              </button>
            </span>
          ))
        )}
      </div>

      <div className="flex items-center gap-1.5">
        <Input
          size="compact"
          font="mono"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              add(draft);
            }
          }}
          placeholder="npm:pi-fff や ./path/to/ext.ts を追加"
          aria-label="Pi 拡張を追加"
          className="max-w-72"
        />
        <Button
          size="xs"
          variant="outline"
          disabled={draft.trim() === ""}
          onClick={() => add(draft)}
        >
          <PlusIcon />
          追加
        </Button>
      </div>

      {suggestions.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1">
          <span className="text-2xs text-muted-foreground">普段の Pi からワンクリック追加:</span>
          {suggestions.slice(0, 10).map((pkg) => (
            <Button key={pkg} size="xs" variant="ghost-muted" onClick={() => add(pkg)}>
              <PlusIcon />
              <span className="max-w-44 truncate font-mono text-2xs">{pkg}</span>
            </Button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
