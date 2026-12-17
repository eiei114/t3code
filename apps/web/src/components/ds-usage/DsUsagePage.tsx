/* oxlint-disable t3code/no-untranslated-copy -- personal Japanese custom-ui DS usage board */
import type {
  EnvironmentId,
  DsUsageProvider,
  DsUsageProviderId,
  DsUsageSnapshot,
  DsUsageWindow,
} from "@t3tools/contracts";
import {
  BatteryChargingIcon,
  BotIcon,
  CircleAlertIcon,
  GaugeIcon,
  PaletteIcon,
  SquareTerminalIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { isElectron } from "~/env";
import { useStableCallback } from "~/hooks/useStableCallback";
import { cn } from "~/lib/utils";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import { usePrimaryEnvironmentId } from "~/state/environments";
import { loadDsUsage } from "~/state/dsUsage";

import { RefreshIcon } from "../ui/refresh-icon";
import { SidebarInset } from "../ui/sidebar";
import { Skeleton } from "../ui/skeleton";
import { Button } from "../ui/button";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "../WorkspaceBreadcrumb";
import { WorkspacePageContainer } from "../WorkspacePageContainer";
import { WorkspacePageHeader } from "../WorkspacePageHeader";

const POLL_INTERVAL_MS = 60_000;
const RESET_FORMAT = new Intl.DateTimeFormat("ja-JP", {
  month: "numeric",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});
const TIME_FORMAT = new Intl.DateTimeFormat("ja-JP", {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});
const AMOUNT_FORMAT = new Intl.NumberFormat("ja-JP");

const PROVIDER_ACCENTS: Record<DsUsageProviderId, string> = {
  opendesign: "#7c6cf2",
  opencode: "#3fa37c",
  openkodo: "#f59e0b",
  deepseek: "#4d6bfe",
};

const PROVIDER_ICONS: Record<DsUsageProviderId, typeof PaletteIcon> = {
  opendesign: PaletteIcon,
  opencode: SquareTerminalIcon,
  openkodo: GaugeIcon,
  deepseek: BotIcon,
};

const PROVIDER_SUBTITLES: Record<DsUsageProviderId, string> = {
  opendesign: "Coding Plan の利用枠",
  opencode: "Go プランの利用枠",
  openkodo: "サブスクの利用枠",
  deepseek: "公式 API の残高",
};

const WINDOW_LABELS: Record<string, string> = {
  "5h": "5時間",
  Week: "週間",
  Month: "月間",
};

type BadgeVariant = "success" | "warning" | "error" | "outline";

function providerBadge(provider: DsUsageProvider): {
  readonly label: string;
  readonly variant: BadgeVariant;
} {
  if (provider.status === "error") return { label: "取得失敗", variant: "error" };
  if (provider.available === false) {
    return {
      label: provider.id === "deepseek" ? "残高不足" : "利用不可",
      variant: "warning",
    };
  }
  if (provider.id === "deepseek") return { label: "利用可能", variant: "success" };
  return { label: "取得済み", variant: "success" };
}

function windowTitle(window: DsUsageWindow): string {
  return WINDOW_LABELS[window.label] ?? window.label;
}

function formatWindowAmount(value: number, amountUnit: string | undefined): string {
  if (amountUnit === "USD") {
    return `$${value.toLocaleString("ja-JP", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
  }
  if (amountUnit === "credits") return `${AMOUNT_FORMAT.format(Math.round(value))} credits`;
  const formatted = Number.isInteger(value) ? AMOUNT_FORMAT.format(value) : value.toFixed(2);
  return amountUnit ? `${formatted} ${amountUnit}` : formatted;
}

function formatRemainingPercent(value: number): string {
  const rounded = Math.round(value * 10) / 10;
  return `${Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1)}%`;
}

function formatMoney(amount: string, currency: string): string {
  const trimmed = amount.trim();
  const numeric = Number(trimmed);
  if (!Number.isFinite(numeric)) return `${trimmed} ${currency}`.trim();
  const symbol = currency === "USD" ? "$" : currency === "CNY" || currency === "JPY" ? "¥" : "";
  if (!symbol) return `${trimmed} ${currency}`;
  const fractionDigits = trimmed.includes(".") ? (trimmed.split(".")[1]?.length ?? 2) : 2;
  const digits = Math.max(2, Math.min(6, fractionDigits));
  const absolute = Math.abs(numeric).toLocaleString("ja-JP", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
  return `${numeric < 0 ? "-" : ""}${symbol}${absolute}`;
}

function formatResetTime(resetsAt: string | undefined, nowMs: number): string | null {
  if (!resetsAt) return null;
  const resetMs = Date.parse(resetsAt);
  if (!Number.isFinite(resetMs)) return null;
  const when = RESET_FORMAT.format(new Date(resetMs));
  const diff = resetMs - nowMs;
  if (diff <= 0) return `${when} にリセット`;
  const minutes = Math.floor(diff / 60_000);
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const mins = minutes % 60;
  const relative =
    days > 0
      ? `${days}日${hours}時間`
      : hours > 0
        ? `${hours}時間${mins}分`
        : `${Math.max(1, mins)}分`;
  return `${when} にリセット（あと${relative}）`;
}

function formatCheckedTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return `${TIME_FORMAT.format(date)} 時点`;
}

function formatUpdatedAt(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return `最終更新 ${TIME_FORMAT.format(date)}`;
}

function WindowRow({
  window,
  accent,
  nowMs,
}: {
  readonly window: DsUsageWindow;
  readonly accent: string;
  readonly nowMs: number;
}) {
  const remaining = Math.max(0, Math.min(100, 100 - window.usedPercent));
  const remainingText = formatRemainingPercent(remaining);
  const isCritical = remaining <= 5;
  const isLow = !isCritical && remaining <= 20;
  const status = window.status && window.status !== "ok" ? window.status : undefined;
  const resetText = formatResetTime(window.resetsAt, nowMs);
  const hasAmounts = window.usedAmount !== undefined && window.limitAmount !== undefined;
  const remainingAmount =
    window.remainingAmount ??
    (hasAmounts ? Math.max(0, (window.limitAmount ?? 0) - (window.usedAmount ?? 0)) : undefined);
  const amountUnit = window.amountUnit;
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="flex min-w-0 items-center gap-1.5 text-xs font-medium">
          <span className="truncate">{windowTitle(window)}</span>
          {status ? (
            <span
              className={cn(
                "inline-flex h-4 shrink-0 items-center rounded-sm px-1 text-3xs font-medium",
                status === "rate-limited"
                  ? "bg-destructive/10 text-destructive-foreground"
                  : "bg-warning/12 text-warning-foreground",
              )}
            >
              {status === "rate-limited" ? "上限" : status}
            </span>
          ) : null}
        </span>
        <span className="flex shrink-0 items-baseline gap-1 text-sm font-semibold tabular-nums">
          {remainingText}
          <span className="text-2xs font-normal text-muted-foreground">残り</span>
        </span>
      </div>
      <div
        className="h-2 overflow-hidden rounded-full bg-muted"
        role="img"
        aria-label={`${windowTitle(window)} 残り ${remainingText}`}
      >
        <div
          className={cn(
            "h-full rounded-full",
            isCritical ? "bg-destructive" : isLow ? "bg-warning" : undefined,
          )}
          style={{
            width: `${remaining}%`,
            ...(isCritical || isLow ? {} : { backgroundColor: accent }),
          }}
        />
      </div>
      {hasAmounts || resetText ? (
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 text-2xs text-muted-foreground tabular-nums">
          {hasAmounts && remainingAmount !== undefined ? (
            <span>
              残り {formatWindowAmount(remainingAmount, amountUnit)} /{" "}
              {formatWindowAmount(window.limitAmount ?? 0, amountUnit)}
            </span>
          ) : null}
          {resetText ? <span className="ms-auto">{resetText}</span> : null}
        </div>
      ) : null}
    </div>
  );
}

function ProviderCard({
  provider,
  nowMs,
}: {
  readonly provider: DsUsageProvider;
  readonly nowMs: number;
}) {
  const accent = PROVIDER_ACCENTS[provider.id];
  const Icon = PROVIDER_ICONS[provider.id];
  const badge = providerBadge(provider);
  const primaryBalance =
    provider.balances.find((entry) => entry.label === "残高") ?? provider.balances[0];
  const balanceBreakdown = primaryBalance
    ? provider.balances.filter(
        (entry) => entry !== primaryBalance && entry.currency === primaryBalance.currency,
      )
    : [];
  const isNegative = primaryBalance !== undefined && Number(primaryBalance.amount) < 0;

  return (
    <article className="flex min-w-0 flex-col gap-4 rounded-xl border bg-card p-4 text-card-foreground shadow-2xs">
      <header className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <span
            className="flex size-9 shrink-0 items-center justify-center rounded-lg"
            style={{
              backgroundColor: `color-mix(in srgb, ${accent} 14%, transparent)`,
              color: accent,
            }}
          >
            <Icon className="size-4.5" aria-hidden />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <h2 className="truncate text-sm font-semibold">{provider.label}</h2>
              {provider.plan ? (
                <span className="inline-flex h-4 items-center rounded-sm border px-1 text-3xs font-medium text-muted-foreground">
                  {provider.plan}
                </span>
              ) : null}
            </div>
            <p className="truncate text-xs text-muted-foreground">
              {PROVIDER_SUBTITLES[provider.id]}
            </p>
          </div>
        </div>
        <span
          className={cn(
            "inline-flex h-5 shrink-0 items-center rounded-sm px-1.5 text-2xs font-medium",
            badge.variant === "error"
              ? "bg-destructive/10 text-destructive-foreground"
              : badge.variant === "warning"
                ? "bg-warning/12 text-warning-foreground"
                : "bg-success/10 text-success-foreground",
          )}
        >
          {badge.label}
        </span>
      </header>

      {provider.status === "error" ? (
        <div className="flex items-start gap-2 rounded-lg border border-destructive/25 bg-destructive/5 px-2.5 py-2 text-xs leading-relaxed text-muted-foreground">
          <CircleAlertIcon
            className="mt-0.5 size-3.5 shrink-0 text-destructive-foreground"
            aria-hidden
          />
          <span className="break-words">{provider.error ?? "取得に失敗しました。"}</span>
        </div>
      ) : (
        <>
          {provider.available === false ? (
            <div className="flex items-start gap-2 rounded-lg border border-warning/30 bg-warning/8 px-2.5 py-2 text-xs leading-relaxed">
              <CircleAlertIcon
                className="mt-0.5 size-3.5 shrink-0 text-warning-foreground"
                aria-hidden
              />
              <span>
                {provider.id === "deepseek"
                  ? "残高不足のため API を利用できません。"
                  : "このプランは現在利用できません。"}
              </span>
            </div>
          ) : null}

          {primaryBalance ? (
            <div className="space-y-1 rounded-lg bg-muted/45 px-3 py-2.5">
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-xs text-muted-foreground">残高</span>
                <span
                  className={cn(
                    "text-xl font-semibold tabular-nums",
                    isNegative && "text-destructive",
                  )}
                >
                  {formatMoney(primaryBalance.amount, primaryBalance.currency)}
                </span>
              </div>
              {balanceBreakdown.length > 0 ? (
                <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-2xs text-muted-foreground tabular-nums">
                  {balanceBreakdown.map((entry) => (
                    <span key={`${entry.label}-${entry.currency}-${entry.amount}`}>
                      {entry.label} {formatMoney(entry.amount, entry.currency)}
                    </span>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}

          {provider.windows.length > 0 ? (
            <div className="flex flex-col gap-3.5">
              {provider.windows.map((window) => (
                <WindowRow key={window.id} window={window} accent={accent} nowMs={nowMs} />
              ))}
            </div>
          ) : primaryBalance === undefined ? (
            <p className="text-xs text-muted-foreground">表示できる残量情報がありません。</p>
          ) : null}
        </>
      )}

      <footer className="mt-auto flex items-center justify-between gap-2 border-t pt-2.5 text-2xs text-muted-foreground">
        <span className="truncate">{provider.source}</span>
        <span className="shrink-0 tabular-nums">{formatCheckedTime(provider.checkedAt)}</span>
      </footer>
    </article>
  );
}

function parseTimestampMs(iso: string): number {
  const value = Date.parse(iso);
  return Number.isFinite(value) ? value : 0;
}

function DsUsageBoard({ environmentId }: { readonly environmentId: EnvironmentId | null }) {
  const [snapshot, setSnapshot] = useState<DsUsageSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(environmentId !== null);
  const [refreshing, setRefreshing] = useState(false);
  const requestSeqRef = useRef(0);

  const loadUsage = useStableCallback(async (fresh: boolean, showSpinner: boolean) => {
    if (environmentId === null) return;
    const seq = ++requestSeqRef.current;
    if (showSpinner) setRefreshing(true);
    const result = await loadDsUsage(environmentId, fresh);
    if (seq !== requestSeqRef.current) return;
    if (result.ok) {
      setSnapshot(result.snapshot);
      setError(null);
    } else {
      setError(result.error);
    }
    setLoading(false);
    setRefreshing(false);
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads DS quotas for the primary environment and polls them while the page is open
  useEffect(() => {
    if (environmentId === null) return;
    void loadUsage(false, false);
    const timer = window.setInterval(() => {
      if (!document.hidden) void loadUsage(false, false);
    }, POLL_INTERVAL_MS);
    return () => {
      window.clearInterval(timer);
      requestSeqRef.current += 1;
    };
  }, [environmentId, loadUsage]);

  const nowMs = snapshot === null ? 0 : parseTimestampMs(snapshot.checkedAt);

  return (
    <SidebarInset
      {...workspaceAreaProps("ds-usage", 1)}
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-background">
        <WorkspacePageHeader electron={isElectron} className="relative bg-background">
          <WorkspaceBreadcrumb ariaLabel="DS 残量">
            <WorkspaceBreadcrumbItem current>
              <h1 className="flex items-center gap-1.5 text-sm font-medium">
                <BatteryChargingIcon className="size-3.5 shrink-0" aria-hidden />
                <span>DS 残量</span>
              </h1>
            </WorkspaceBreadcrumbItem>
          </WorkspaceBreadcrumb>
          <div className="min-w-0 flex-1" />
          <div className="flex items-center gap-2 [-webkit-app-region:no-drag]">
            {snapshot ? (
              <span className="hidden text-xs text-muted-foreground tabular-nums sm:inline">
                {formatUpdatedAt(snapshot.checkedAt)}
              </span>
            ) : null}
            <Button
              size="xs"
              variant="outline"
              disabled={environmentId === null || loading || refreshing}
              onClick={() => void loadUsage(true, true)}
            >
              <RefreshIcon size="xs" refreshing={loading || refreshing} />
              <span>更新</span>
            </Button>
          </div>
        </WorkspacePageHeader>

        <div className="topbar-scroll-fade scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto">
          <WorkspacePageContainer width="wide" className="gap-5">
            <div className="flex flex-col gap-1">
              <p className="text-sm text-foreground">DeepSeek 系モデルの残量</p>
              <p className="text-xs leading-relaxed text-muted-foreground">
                OpenDesign・OpenCode Go・OpenKodo・DeepSeek 公式 API
                の残り利用枠と残高を表示します。認証情報はこの環境のローカルファイルから読み取ります。
              </p>
            </div>

            {environmentId === null ? (
              <div className="rounded-xl border p-4 text-sm text-muted-foreground">
                実行中の環境に接続すると DS 残量を表示できます。
              </div>
            ) : loading && snapshot === null ? (
              <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-4">
                {[0, 1, 2, 3].map((index) => (
                  <Skeleton key={index} shape="card" className="h-72" />
                ))}
              </div>
            ) : error !== null && snapshot === null ? (
              <div className="flex flex-col items-start gap-3 rounded-xl border border-destructive/25 bg-destructive/5 p-4">
                <div className="flex items-center gap-2 text-sm font-medium">
                  <CircleAlertIcon className="size-4 text-destructive-foreground" aria-hidden />
                  <span>DS 残量を取得できませんでした</span>
                </div>
                <p className="text-xs text-muted-foreground">{error}</p>
                <Button
                  size="xs"
                  variant="outline"
                  disabled={refreshing}
                  onClick={() => void loadUsage(true, true)}
                >
                  <RefreshIcon size="xs" refreshing={refreshing} />
                  <span>再試行</span>
                </Button>
              </div>
            ) : snapshot ? (
              <>
                {error ? (
                  <div className="flex items-center gap-2 rounded-lg border border-warning/30 bg-warning/8 px-3 py-2 text-xs">
                    <CircleAlertIcon
                      className="size-3.5 shrink-0 text-warning-foreground"
                      aria-hidden
                    />
                    <span>最新の取得に失敗しました。前回取得した値を表示しています。</span>
                  </div>
                ) : null}
                <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-4">
                  {snapshot.providers.map((provider) => (
                    <ProviderCard key={provider.id} provider={provider} nowMs={nowMs} />
                  ))}
                </div>
              </>
            ) : null}
          </WorkspacePageContainer>
        </div>
      </div>
    </SidebarInset>
  );
}

export function DsUsagePage() {
  const environmentId = usePrimaryEnvironmentId();
  return <DsUsageBoard key={environmentId ?? "no-environment"} environmentId={environmentId} />;
}
