/* oxlint-disable t3code/no-untranslated-copy -- personal Japanese custom-ui Pi manager */
import type { ServerProvider } from "@t3tools/contracts";
import {
  ArrowRightIcon,
  ArrowUpCircleIcon,
  CheckCircle2Icon,
  ChevronDownIcon,
  ChevronRightIcon,
  CopyIcon,
  ExternalLinkIcon,
  FolderGit2Icon,
  GlobeIcon,
  PackageIcon,
  TerminalIcon,
} from "lucide-react";
import { useState } from "react";

import { writeTextToClipboard } from "~/hooks/useCopyToClipboard";

import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { RefreshIcon } from "../ui/refresh-icon";
import { toastManager } from "../ui/toast";
import { PI_CLI_PACKAGE_NAME, type PiProjectProbe } from "./piData";
import {
  classifyPackageUpdate,
  compareSemver,
  type PiPackageEntry,
  type PiRegistryPackageInfo,
  type PiUpdateStatus,
} from "./piModel";

export interface PiAggregatedUpdateItem {
  readonly key: string;
  readonly scopeKey: string;
  readonly scopeLabel: string;
  readonly isGlobal: boolean;
  readonly entry: PiPackageEntry;
  readonly npmName: string;
  readonly installedVersion: string | null;
  readonly latestVersion: string | null;
  readonly status: PiUpdateStatus;
  readonly registry: PiRegistryPackageInfo | null;
}

export interface PiScopeSummaryRow {
  readonly scopeKey: string;
  readonly label: string;
  readonly isGlobal: boolean;
  readonly pathHint: string;
  readonly packageCount: number;
  readonly npmCount: number;
  readonly gitCount: number;
  readonly localCount: number;
  readonly looseCount: number;
  readonly updateCount: number;
  readonly probe?: PiProjectProbe;
}

export function PiUpdatesPanel({
  piProvider,
  globalCliVersion,
  registryByName,
  items,
  scopeSummaries,
  checkingUpdates,
  lastCheckedAt,
  shareMode,
  projectsCollapsed,
  onToggleProjectsCollapsed,
  onRecheckUpdates,
  onSelectScope,
  onBumpPinnedPackage,
  onUnpinPackage,
}: {
  piProvider: ServerProvider | null;
  globalCliVersion: string | null;
  registryByName: Readonly<Record<string, PiRegistryPackageInfo>>;
  items: ReadonlyArray<PiAggregatedUpdateItem>;
  scopeSummaries: ReadonlyArray<PiScopeSummaryRow>;
  checkingUpdates: boolean;
  lastCheckedAt: number | null;
  shareMode: boolean;
  projectsCollapsed: boolean;
  onToggleProjectsCollapsed: () => void;
  onRecheckUpdates: () => void;
  onSelectScope: (scopeKey: string) => void;
  onBumpPinnedPackage: (scopeKey: string, entry: PiPackageEntry, latestVersion: string) => void;
  onUnpinPackage: (scopeKey: string, entry: PiPackageEntry) => void;
}) {
  const [showUpToDate, setShowUpToDate] = useState(false);

  const cliRegistry = registryByName[PI_CLI_PACKAGE_NAME] ?? null;
  const advisory = piProvider?.versionAdvisory ?? null;
  const cliInstalled = advisory?.currentVersion ?? globalCliVersion ?? null;
  const cliLatest = cliRegistry?.latestVersion ?? advisory?.latestVersion ?? null;
  const cliHasUpdate =
    advisory?.status === "behind_latest" ||
    (cliInstalled !== null &&
      cliLatest !== null &&
      (compareSemver(cliInstalled, cliLatest) ?? 0) < 0);
  const cliUpdateCommand =
    advisory?.updateCommand ?? `npm install -g ${PI_CLI_PACKAGE_NAME}@latest`;

  const hideProjects = shareMode || projectsCollapsed;
  const scopedItems = shareMode ? items.filter((item) => item.isGlobal) : items;

  const actionable = scopedItems.filter(
    (item) => item.status === "update_available" || item.status === "pinned_outdated",
  );
  const visibleActionable = hideProjects ? actionable.filter((item) => item.isGlobal) : actionable;
  const hiddenProjectActionableCount = actionable.length - visibleActionable.length;

  const upToDate = scopedItems.filter(
    (item) => item.status === "up_to_date" || item.status === "ahead_or_local",
  );
  const unknown = scopedItems.filter((item) => item.status === "unknown");
  const visibleAuditItems = hideProjects
    ? [...upToDate, ...unknown].filter((item) => item.isGlobal)
    : [...upToDate, ...unknown];
  const hiddenProjectAuditCount = upToDate.length + unknown.length - visibleAuditItems.length;

  const visibleScopeSummaries = hideProjects
    ? scopeSummaries.filter((scope) => scope.isGlobal)
    : scopeSummaries;
  const projectScopeCount = shareMode
    ? 0
    : scopeSummaries.filter((scope) => !scope.isGlobal).length;

  const copyCommand = async (command: string, label: string) => {
    try {
      await writeTextToClipboard(command);
      toastManager.add({ type: "success", title: `${label} をコピーしました` });
    } catch {
      toastManager.add({ type: "error", title: "コピーに失敗しました" });
    }
  };

  const checkedTimeLabel = lastCheckedAt
    ? new Date(lastCheckedAt).toLocaleTimeString("ja-JP", {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      })
    : "未確認";

  return (
    <div className="space-y-5">
      <div className="rounded-xl border border-border bg-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <ArrowUpCircleIcon className="size-4 text-primary" />
              <h2 className="text-sm font-semibold text-foreground">Pi 更新のお知らせ</h2>
              {actionable.length > 0 || cliHasUpdate ? (
                <Badge variant="warning">
                  {actionable.length + (cliHasUpdate ? 1 : 0)} 件の更新あり
                </Badge>
              ) : (
                <Badge variant="success">すべて最新</Badge>
              )}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              {shareMode
                ? `共有モード中: グローバル（~/.pi/agent）と Pi CLI 本体のみ表示しています。最終確認: ${checkedTimeLabel}`
                : `グローバル（~/.pi/agent）と全プロジェクトの npm パッケージ・Pi CLI 本体を npm レジストリと照合します。最終確認: ${checkedTimeLabel}`}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() => void copyCommand("pi update --extensions", "pi update --extensions")}
            >
              <CopyIcon className="size-3.5" />
              <span>pi update --extensions</span>
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={checkingUpdates}
              onClick={onRecheckUpdates}
            >
              <RefreshIcon size="sm" refreshing={checkingUpdates} />
              <span>今すぐ再確認</span>
            </Button>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="rounded-lg border border-border/80 bg-muted/20 p-3">
            <div className="text-2xs font-medium text-muted-foreground">Pi CLI 本体</div>
            <div className="mt-1 flex items-center gap-2">
              <span className="font-mono text-sm font-semibold text-foreground">
                {cliInstalled ? `v${cliInstalled}` : "未検出"}
              </span>
              {cliHasUpdate && cliLatest ? (
                <>
                  <ArrowRightIcon className="size-3 text-muted-foreground" />
                  <Badge variant="warning">v{cliLatest}</Badge>
                </>
              ) : cliLatest ? (
                <Badge variant="success">最新 (v{cliLatest})</Badge>
              ) : null}
            </div>
            <div className="mt-2 flex items-center justify-between gap-2">
              <span className="truncate font-mono text-2xs text-muted-foreground">
                {PI_CLI_PACKAGE_NAME}
              </span>
              {cliHasUpdate ? (
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => void copyCommand(cliUpdateCommand, "CLI更新コマンド")}
                >
                  <TerminalIcon className="size-3" />
                  <span>更新コマンド</span>
                </Button>
              ) : null}
            </div>
          </div>

          <div className="rounded-lg border border-border/80 bg-muted/20 p-3">
            <div className="text-2xs font-medium text-muted-foreground">更新可能な拡張</div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="text-xl font-semibold tabular-nums text-foreground">
                {actionable.length}
              </span>
              <span className="text-xs text-muted-foreground">件</span>
            </div>
            <p className="mt-1 text-2xs text-muted-foreground">
              うちピン固定が古いもの:{" "}
              {actionable.filter((item) => item.status === "pinned_outdated").length} 件
            </p>
          </div>

          <div className="rounded-lg border border-border/80 bg-muted/20 p-3">
            <div className="text-2xs font-medium text-muted-foreground">照合済み npm 拡張</div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="text-xl font-semibold tabular-nums text-foreground">
                {upToDate.length + actionable.length}
              </span>
              <span className="text-xs text-muted-foreground">
                / {scopedItems.length} 件（最新 {upToDate.length}）
              </span>
            </div>
            <p className="mt-1 text-2xs text-muted-foreground">
              {shareMode
                ? "対象スコープ: グローバルのみ（共有モード）"
                : `導入スコープ: グローバル + ${scopeSummaries.filter((s) => !s.isGlobal).length} プロジェクト`}
            </p>
          </div>
        </div>
      </div>

      {actionable.length > 0 ? (
        <section className="space-y-2.5">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold tracking-wide text-foreground">
              更新がある拡張 ({actionable.length})
            </h3>
            <span className="text-2xs text-muted-foreground">
              固定版（@version）はこの画面から1クリックで書き換えできます
            </span>
          </div>

          <div className="space-y-2">
            {visibleActionable.map((item) => {
              const isPinned = item.status === "pinned_outdated";
              const perPkgCommand = item.isGlobal
                ? `pi install npm:${item.npmName}@latest`
                : `pi install --local npm:${item.npmName}@latest`;
              return (
                <div
                  key={item.key}
                  className="rounded-xl border border-warning/40 bg-card p-3.5 shadow-2xs"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant={item.isGlobal ? "info" : "secondary"}>
                          {item.isGlobal ? "Global" : item.scopeLabel}
                        </Badge>
                        <span className="truncate font-mono text-sm font-semibold text-foreground">
                          {item.npmName}
                        </span>
                        {isPinned ? <Badge variant="warning">バージョン固定中</Badge> : null}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-muted-foreground">
                          v{item.installedVersion ?? item.entry.pinnedVersion ?? "?"}
                        </span>
                        <ArrowRightIcon className="size-3 text-warning" />
                        <span className="rounded bg-warning-surface px-1.5 py-0.5 font-mono font-semibold text-warning-foreground">
                          v{item.latestVersion}
                        </span>
                        {item.registry?.description ? (
                          <span className="truncate text-muted-foreground">
                            {item.registry.description}
                          </span>
                        ) : null}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {isPinned && item.latestVersion ? (
                        <>
                          <Button
                            size="xs"
                            variant="default"
                            onClick={() =>
                              onBumpPinnedPackage(item.scopeKey, item.entry, item.latestVersion!)
                            }
                          >
                            <span>v{item.latestVersion} へピン更新</span>
                          </Button>
                          <Button
                            size="xs"
                            variant="outline"
                            onClick={() => onUnpinPackage(item.scopeKey, item.entry)}
                          >
                            <span>固定解除</span>
                          </Button>
                        </>
                      ) : (
                        <Button
                          size="xs"
                          variant="outline"
                          onClick={() =>
                            void copyCommand(perPkgCommand, `${item.npmName} 更新コマンド`)
                          }
                        >
                          <CopyIcon className="size-3" />
                          <span>更新コマンド</span>
                        </Button>
                      )}
                      {item.registry?.npmUrl ? (
                        <Button
                          size="xs"
                          variant="ghost"
                          render={
                            <a href={item.registry.npmUrl} rel="noreferrer" target="_blank" />
                          }
                        >
                          <ExternalLinkIcon className="size-3" />
                          <span>npm</span>
                        </Button>
                      ) : null}
                      <Button
                        size="xs"
                        variant="ghost"
                        onClick={() => onSelectScope(item.scopeKey)}
                      >
                        <span>開く</span>
                      </Button>
                    </div>
                  </div>
                </div>
              );
            })}
            {hiddenProjectActionableCount > 0 ? (
              <button
                type="button"
                onClick={onToggleProjectsCollapsed}
                className="flex w-full items-center justify-between gap-2 rounded-xl border border-dashed border-border bg-muted/20 px-3.5 py-2.5 text-left text-xs text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
              >
                <span className="flex items-center gap-2">
                  <ChevronRightIcon className="size-3.5 shrink-0" />
                  <span>
                    プロジェクト側の更新 ({hiddenProjectActionableCount} 件) は折りたたみ中
                  </span>
                </span>
                <span className="text-2xs text-primary">表示する</span>
              </button>
            ) : null}
          </div>
        </section>
      ) : (
        <div className="flex items-center gap-3 rounded-xl border border-success/30 bg-success/5 p-4 text-xs text-foreground">
          <CheckCircle2Icon className="size-4 shrink-0 text-success" />
          <div>
            <div className="font-medium">照合できた npm 拡張はすべて最新です</div>
            <div className="mt-0.5 text-muted-foreground">
              git 拡張やローカル開発中の拡張は、各スコープから `pi update --extensions` または git
              pull で更新できます。
            </div>
          </div>
        </div>
      )}

      <section className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h3 className="text-xs font-semibold tracking-wide text-foreground">
              {shareMode
                ? "グローバル配置サマリー"
                : `全スコープ配置マップ (${visibleScopeSummaries.length}${projectsCollapsed && projectScopeCount > 0 ? ` / ${scopeSummaries.length}` : ""})`}
            </h3>
          </div>
          {!shareMode && projectScopeCount > 0 ? (
            <Button size="xs" variant="ghost" onClick={onToggleProjectsCollapsed}>
              {projectsCollapsed ? (
                <ChevronRightIcon className="size-3.5" />
              ) : (
                <ChevronDownIcon className="size-3.5" />
              )}
              <span>
                {projectsCollapsed
                  ? `プロジェクトを表示 (${projectScopeCount})`
                  : "プロジェクトを折りたたむ"}
              </span>
            </Button>
          ) : null}
        </div>

        <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
          {visibleScopeSummaries.map((scope) => (
            <button
              key={scope.scopeKey}
              type="button"
              onClick={() => onSelectScope(scope.scopeKey)}
              className="group flex flex-col gap-2 rounded-xl border border-border bg-card p-3.5 text-left transition-colors hover:border-primary/40 hover:bg-muted/20 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  {scope.isGlobal ? (
                    <GlobeIcon className="size-4 shrink-0 text-info" />
                  ) : (
                    <FolderGit2Icon className="size-4 shrink-0 text-muted-foreground" />
                  )}
                  <span className="truncate text-sm font-medium text-foreground">
                    {scope.label}
                  </span>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  {scope.updateCount > 0 ? (
                    <Badge variant="warning">更新 {scope.updateCount}</Badge>
                  ) : null}
                  <Badge variant="outline">{scope.packageCount} pkg</Badge>
                </div>
              </div>

              <div className="truncate font-mono text-2xs text-muted-foreground">
                {scope.pathHint}
              </div>

              <div className="flex flex-wrap items-center gap-2 text-2xs text-muted-foreground">
                <span>npm {scope.npmCount}</span>
                <span>/</span>
                <span>git {scope.gitCount}</span>
                <span>/</span>
                <span>local {scope.localCount}</span>
                {scope.looseCount > 0 ? (
                  <>
                    <span>/</span>
                    <span>直接配置 {scope.looseCount}</span>
                  </>
                ) : null}
              </div>
            </button>
          ))}
        </div>
      </section>

      {upToDate.length > 0 || unknown.length > 0 ? (
        <section className="rounded-xl border border-border bg-card p-3.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-medium text-foreground">
              <PackageIcon className="size-3.5 text-muted-foreground" />
              <span>
                最新済み ({upToDate.length}) / 未照合 ({unknown.length})
              </span>
            </div>
            <Button size="xs" variant="ghost" onClick={() => setShowUpToDate((prev) => !prev)}>
              <span>{showUpToDate ? "閉じる" : "一覧を表示"}</span>
            </Button>
          </div>

          {showUpToDate ? (
            <div className="mt-3 divide-y divide-border/70 border-t border-border/70">
              {visibleAuditItems.map((item) => (
                <div
                  key={item.key}
                  className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <Badge variant={item.isGlobal ? "info" : "outline"}>
                      {item.isGlobal ? "Global" : item.scopeLabel}
                    </Badge>
                    <span className="truncate font-mono text-foreground">{item.npmName}</span>
                  </div>
                  <div className="flex items-center gap-2 font-mono text-2xs text-muted-foreground">
                    <span>
                      導入: {item.installedVersion ? `v${item.installedVersion}` : "不明"}
                    </span>
                    <span>/</span>
                    <span>最新: {item.latestVersion ? `v${item.latestVersion}` : "未取得"}</span>
                    <Badge
                      variant={
                        item.status === "up_to_date" || item.status === "ahead_or_local"
                          ? "success"
                          : "outline"
                      }
                    >
                      {item.status === "up_to_date"
                        ? "最新"
                        : item.status === "ahead_or_local"
                          ? "先行版"
                          : "未照合"}
                    </Badge>
                  </div>
                </div>
              ))}
              {hiddenProjectAuditCount > 0 ? (
                <div className="pt-2 text-2xs text-muted-foreground">
                  プロジェクト側の {hiddenProjectAuditCount} 件は折りたたみ中です。
                </div>
              ) : null}
            </div>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}

export function buildAggregatedUpdateItems(input: {
  readonly globalScopeKey: string;
  readonly globalPackages: ReadonlyArray<PiPackageEntry>;
  readonly globalInstalledVersions: Readonly<Record<string, string | null>>;
  readonly projectEntries: ReadonlyArray<{
    readonly scopeKey: string;
    readonly label: string;
    readonly packages: ReadonlyArray<PiPackageEntry>;
    readonly installedVersions: Readonly<Record<string, string | null>>;
  }>;
  readonly registryByName: Readonly<Record<string, PiRegistryPackageInfo>>;
}): ReadonlyArray<PiAggregatedUpdateItem> {
  const result: Array<PiAggregatedUpdateItem> = [];

  const pushEntry = (
    scopeKey: string,
    scopeLabel: string,
    isGlobal: boolean,
    entry: PiPackageEntry,
    installedVersion: string | null,
  ) => {
    if (entry.kind !== "npm" || !entry.npmName) return;
    const registry = input.registryByName[entry.npmName] ?? null;
    const status = classifyPackageUpdate(
      installedVersion,
      entry.pinnedVersion,
      registry?.latestVersion ?? null,
    );
    result.push({
      key: `${scopeKey}:${entry.index}:${entry.source}`,
      scopeKey,
      scopeLabel,
      isGlobal,
      entry,
      npmName: entry.npmName,
      installedVersion,
      latestVersion: registry?.latestVersion ?? null,
      status,
      registry,
    });
  };

  for (const entry of input.globalPackages) {
    pushEntry(
      input.globalScopeKey,
      "Global",
      true,
      entry,
      input.globalInstalledVersions[entry.source] ?? entry.pinnedVersion ?? null,
    );
  }

  for (const project of input.projectEntries) {
    for (const entry of project.packages) {
      pushEntry(
        project.scopeKey,
        project.label,
        false,
        entry,
        project.installedVersions[entry.source] ?? entry.pinnedVersion ?? null,
      );
    }
  }

  const rank: Record<PiUpdateStatus, number> = {
    pinned_outdated: 0,
    update_available: 1,
    unknown: 2,
    ahead_or_local: 3,
    up_to_date: 4,
  };

  return result.toSorted(
    (left, right) =>
      rank[left.status] - rank[right.status] ||
      Number(right.isGlobal) - Number(left.isGlobal) ||
      left.npmName.localeCompare(right.npmName),
  );
}
