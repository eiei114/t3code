/* oxlint-disable t3code/no-untranslated-copy -- personal Japanese custom-ui Pi manager */
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import {
  ArrowDownIcon,
  ArrowLeftRightIcon,
  ArrowUpIcon,
  CheckIcon,
  CodeIcon,
  CopyIcon,
  ExternalLinkIcon,
  FileCode2Icon,
  FolderCodeIcon,
  FolderGit2Icon,
  GlobeIcon,
  PackageIcon,
  PlusIcon,
  SearchIcon,
  SlidersHorizontalIcon,
  TerminalIcon,
  Trash2Icon,
} from "lucide-react";
import { useState } from "react";

import { writeTextToClipboard } from "~/hooks/useCopyToClipboard";
import { cn } from "~/lib/utils";

import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../ui/empty";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../ui/input-group";
import { Switch } from "../ui/switch";
import { toastManager } from "../ui/toast";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { searchNpmPiPackages, type PiNpmSearchResult } from "./piData";
import {
  addPiPackageEntry,
  buildEffectiveProjectPackages,
  buildPowerShellWriteJsonCommand,
  classifyPackageUpdate,
  computeRelativePath,
  movePiPackageOrder,
  parsePiPackageSource,
  PI_RESOURCE_FILTER_KEYS,
  removePiPackageAt,
  repositoryUrlToPiGitSource,
  serializePiSettingsJson,
  swapPiPackageSource,
  togglePiPackageExtensions,
  updatePiPackageFilters,
  type PiInstalledPackageMeta,
  type PiLooseExtension,
  type PiPackageEntry,
  type PiPackageFilters,
  type PiRegistryPackageInfo,
  type PiResourceFilterKey,
  type PiSettingsDocument,
} from "./piModel";

type PackageFilterTab = "all" | "npm" | "git" | "local" | "updates" | "disabled";
export type PiAddDrawerTab = "manual" | "local-project" | "npm-search";

export interface PiSaveControls {
  readonly canDirectWrite: boolean;
  readonly isGlobalScope: boolean;
  readonly targetPathLabel: string;
  readonly saving: boolean;
  readonly enablingDirectWrite: boolean;
  readonly onEnableDirectWrite?: () => void;
  readonly onSave: (nextJson: string) => Promise<void>;
}

const KIND_BADGE: Record<
  PiPackageEntry["kind"],
  { readonly label: string; readonly variant: "info" | "secondary" | "outline" }
> = {
  npm: { label: "npm", variant: "info" },
  git: { label: "git", variant: "secondary" },
  local: { label: "local", variant: "outline" },
};

function findMatchingLocalProjects(
  entry: PiPackageEntry,
  meta: PiInstalledPackageMeta | undefined,
  projects: ReadonlyArray<EnvironmentProject>,
): ReadonlyArray<EnvironmentProject> {
  const needles = new Set<string>();
  const addNeedle = (value: string | null | undefined) => {
    if (!value) return;
    const lower = value.trim().toLowerCase();
    if (!lower) return;
    needles.add(lower);
    const slash = lower.lastIndexOf("/");
    if (slash >= 0) needles.add(lower.slice(slash + 1));
  };
  addNeedle(entry.npmName);
  addNeedle(entry.displayName);
  addNeedle(meta?.packageName);
  return projects.filter((project) => {
    const folder =
      project.workspaceRoot
        .replace(/[\\/]+$/u, "")
        .split(/[\\/]/u)
        .at(-1)
        ?.toLowerCase() ?? "";
    const name = project.title.toLowerCase();
    return needles.has(folder) || needles.has(name);
  });
}

function summarizeFilters(filters: PiPackageFilters): ReadonlyArray<string> {
  const pills: Array<string> = [];
  for (const key of PI_RESOURCE_FILTER_KEYS) {
    const list = filters[key];
    if (list === undefined) continue;
    if (list.length === 0) {
      pills.push(`${key}: OFF`);
    } else {
      pills.push(`${key}: ${list.join(", ")}`);
    }
  }
  if (filters.autoload === false) {
    pills.push("autoload: false");
  }
  return pills;
}

export function PiPackageWorkbench({
  scopeLabel,
  isGlobal,
  settingsBaseDir,
  settings,
  packages,
  globalPackages,
  looseExtensions,
  installedMeta,
  globalInstalledMeta,
  registryByName,
  allProjects,
  activeProjectId,
  saveControls,
  shareMode,
  addOpen,
  addTab,
  onSetAddOpen,
  onSetAddTab,
  onChangePackages,
  onReplaceRawDocument,
  onTransferPackage,
}: {
  scopeLabel: string;
  isGlobal: boolean;
  settingsBaseDir: string | null;
  settings: PiSettingsDocument;
  packages: ReadonlyArray<PiPackageEntry>;
  globalPackages: ReadonlyArray<PiPackageEntry>;
  looseExtensions: ReadonlyArray<PiLooseExtension>;
  installedMeta: Readonly<Record<string, PiInstalledPackageMeta>>;
  globalInstalledMeta: Readonly<Record<string, PiInstalledPackageMeta>>;
  registryByName: Readonly<Record<string, PiRegistryPackageInfo>>;
  allProjects: ReadonlyArray<EnvironmentProject>;
  activeProjectId: string | null;
  saveControls: PiSaveControls;
  shareMode: boolean;
  addOpen: boolean;
  addTab: PiAddDrawerTab;
  onSetAddOpen: (open: boolean) => void;
  onSetAddTab: (tab: PiAddDrawerTab) => void;
  onChangePackages: (next: ReadonlyArray<PiPackageEntry>) => void;
  onReplaceRawDocument: (rawJson: string) => void;
  onTransferPackage: (input: {
    readonly entry: PiPackageEntry;
    readonly mode: "copy" | "move";
    readonly target: "global" | { readonly projectId: string };
  }) => Promise<void>;
}) {
  const [searchQuery, setSearchQuery] = useState("");
  const [filterTab, setFilterTab] = useState<PackageFilterTab>("all");
  const [manualSource, setManualSource] = useState("");
  const [localProjectQuery, setLocalProjectQuery] = useState("");
  const [npmSearchQuery, setNpmSearchQuery] = useState("");
  const [npmSearchResults, setNpmSearchResults] = useState<ReadonlyArray<PiNpmSearchResult>>([]);
  const [npmSearching, setNpmSearching] = useState(false);
  const [npmSearchLoadedOnce, setNpmSearchLoadedOnce] = useState(false);

  const [swapIndex, setSwapIndex] = useState<number | null>(null);
  const [swapInput, setSwapInput] = useState("");
  const [filterEditIndex, setFilterEditIndex] = useState<number | null>(null);
  const [transferIndex, setTransferIndex] = useState<number | null>(null);
  const [transferTargetProjectId, setTransferTargetProjectId] = useState<string>(
    allProjects[0]?.id ?? "",
  );
  const [transferBusy, setTransferBusy] = useState(false);

  const [showRawJson, setShowRawJson] = useState(false);
  const [rawDraft, setRawDraft] = useState("");

  const ensureInitialNpmSearch = () => {
    if (npmSearchLoadedOnce || npmSearching) return;
    setNpmSearching(true);
    void searchNpmPiPackages("").then((rows) => {
      setNpmSearchResults(rows);
      setNpmSearching(false);
      setNpmSearchLoadedOnce(true);
    });
  };

  const serializedJson = serializePiSettingsJson(settings.rawObject, packages);
  const baselineJson = settings.exists
    ? serializePiSettingsJson(settings.rawObject, settings.packages)
    : serializePiSettingsJson({}, []);
  const isDirty = serializedJson !== baselineJson;

  const effectiveRows = isGlobal
    ? packages.map((entry) => ({ origin: "project" as const, entry }))
    : buildEffectiveProjectPackages(packages, globalPackages);
  const projectRows = isGlobal
    ? effectiveRows
    : effectiveRows.filter((row) => row.origin !== "global_inherited");
  const inheritedRows = isGlobal
    ? []
    : effectiveRows.filter((row) => row.origin === "global_inherited");

  const getVersionInfo = (entry: PiPackageEntry, inherited = false) => {
    const meta = inherited ? globalInstalledMeta[entry.source] : installedMeta[entry.source];
    const lookupName = entry.npmName ?? meta?.packageName ?? null;
    const registry = lookupName ? (registryByName[lookupName] ?? null) : null;
    const installedVersion = meta?.version ?? entry.pinnedVersion ?? null;
    const updateStatus =
      entry.kind === "npm" && entry.npmName
        ? classifyPackageUpdate(
            installedVersion,
            entry.pinnedVersion,
            registry?.latestVersion ?? null,
          )
        : "unknown";
    return { meta, registry, installedVersion, updateStatus };
  };

  const normalizedSearch = searchQuery.trim().toLowerCase();
  const visibleDeclaredRows = projectRows.filter((row) => {
    const { entry } = row;
    const { meta, registry, updateStatus } = getVersionInfo(entry, false);
    if (filterTab === "npm" && entry.kind !== "npm") return false;
    if (filterTab === "git" && entry.kind !== "git") return false;
    if (filterTab === "local" && entry.kind !== "local") return false;
    if (filterTab === "disabled" && !entry.isExtensionsDisabled) return false;
    if (
      filterTab === "updates" &&
      updateStatus !== "update_available" &&
      updateStatus !== "pinned_outdated"
    ) {
      return false;
    }
    if (!normalizedSearch) return true;
    const haystack = [
      entry.displayName,
      entry.source,
      entry.npmName ?? "",
      meta?.description ?? "",
      registry?.description ?? "",
    ]
      .join(" ")
      .toLowerCase();
    return haystack.includes(normalizedSearch);
  });

  const visibleInheritedRows = inheritedRows.filter((row) => {
    if (!normalizedSearch) return true;
    const meta = globalInstalledMeta[row.entry.source];
    return `${row.entry.displayName} ${row.entry.source} ${meta?.description ?? ""}`
      .toLowerCase()
      .includes(normalizedSearch);
  });

  const updateCountInScope = packages.filter((entry) => {
    const { updateStatus } = getVersionInfo(entry, false);
    return updateStatus === "update_available" || updateStatus === "pinned_outdated";
  }).length;

  const existingIdentities = new Set(packages.map((entry) => entry.identityKey));

  const copyText = async (text: string, label: string) => {
    try {
      await writeTextToClipboard(text);
      toastManager.add({ type: "success", title: `${label} をコピーしました` });
    } catch {
      toastManager.add({ type: "error", title: "コピーに失敗しました" });
    }
  };

  const handleAddSource = (rawSource: string) => {
    const trimmed = rawSource.trim();
    if (!trimmed) return;
    const next = addPiPackageEntry(packages, trimmed);
    onChangePackages(next);
    setManualSource("");
    toastManager.add({
      type: "success",
      title: `${parsePiPackageSource(trimmed).displayName} を追加しました`,
      description: "上部の「保存」を押すと settings.json に反映されます。",
    });
  };

  const handleNpmSearchSubmit = () => {
    setNpmSearching(true);
    void searchNpmPiPackages(npmSearchQuery).then((rows) => {
      setNpmSearchResults(rows);
      setNpmSearching(false);
      setNpmSearchLoadedOnce(true);
    });
  };

  const openSwapFor = (entry: PiPackageEntry) => {
    if (swapIndex === entry.index) {
      setSwapIndex(null);
      return;
    }
    setSwapIndex(entry.index);
    setSwapInput(entry.source);
    setFilterEditIndex(null);
    setTransferIndex(null);
  };

  const applySwap = (index: number, nextSource: string) => {
    const trimmed = nextSource.trim();
    if (!trimmed) return;
    onChangePackages(swapPiPackageSource(packages, index, trimmed));
    setSwapIndex(null);
    toastManager.add({
      type: "success",
      title: "拡張のソースを入れ替えました",
      description: `${trimmed}（保存で反映）`,
    });
  };

  const handleOverrideGlobalInProject = (entry: PiPackageEntry, openSwap: boolean) => {
    const next = addPiPackageEntry(packages, entry.source, entry.filters);
    onChangePackages(next);
    if (openSwap) {
      const addedIndex = next.findIndex((item) => item.identityKey === entry.identityKey);
      if (addedIndex >= 0) {
        setSwapIndex(addedIndex);
        setSwapInput(entry.source);
      }
    }
    toastManager.add({
      type: "info",
      title: `${entry.displayName} をプロジェクト設定に複製しました`,
      description: "ローカル版への切替やバージョン固定ができます。",
    });
  };

  const handleDisableGlobalInProject = (entry: PiPackageEntry) => {
    const next = addPiPackageEntry(packages, entry.source, {
      ...entry.filters,
      extensions: [],
    });
    onChangePackages(next);
    toastManager.add({
      type: "info",
      title: `${entry.displayName} をこのプロジェクトで無効化しました`,
      description: "保存すると extensions: [] の上書きが書かれます。",
    });
  };

  const sortedLocalProjects = [...allProjects]
    .filter((project) => {
      if (!localProjectQuery.trim()) return true;
      const q = localProjectQuery.trim().toLowerCase();
      return (
        project.title.toLowerCase().includes(q) || project.workspaceRoot.toLowerCase().includes(q)
      );
    })
    .toSorted((left, right) => {
      const leftPi = left.title.toLowerCase().startsWith("pi-") ? 1 : 0;
      const rightPi = right.title.toLowerCase().startsWith("pi-") ? 1 : 0;
      return rightPi - leftPi || left.title.localeCompare(right.title);
    });

  const transferTargets = allProjects.filter((project) => project.id !== activeProjectId);
  const manualPreview = manualSource.trim() ? parsePiPackageSource(manualSource) : null;

  return (
    <div className="space-y-4">
      {settings.invalid ? (
        <div className="rounded-xl border border-destructive/40 bg-destructive/5 p-3.5 text-xs text-foreground">
          <div className="font-semibold text-destructive">settings.json の解析エラー</div>
          <p className="mt-1 font-mono text-2xs text-muted-foreground">{settings.error}</p>
        </div>
      ) : null}

      {isDirty ? (
        <div className="sticky top-2 z-20 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-primary/40 bg-card/95 p-3 shadow-sm backdrop-blur">
          <div className="min-w-0 text-xs">
            <div className="font-semibold text-foreground">
              {scopeLabel} に未保存の変更があります
            </div>
            <div className="truncate font-mono text-2xs text-muted-foreground">
              保存先: {saveControls.targetPathLabel}（保存時に .bak バックアップを作成）
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {saveControls.canDirectWrite ? (
              <Button
                size="sm"
                variant="default"
                disabled={saveControls.saving}
                onClick={() => void saveControls.onSave(serializedJson)}
              >
                <CheckIcon className="size-3.5" />
                <span>{saveControls.saving ? "保存中..." : "保存 (.bak作成)"}</span>
              </Button>
            ) : (
              <>
                {saveControls.onEnableDirectWrite ? (
                  <Button
                    size="sm"
                    variant="default"
                    disabled={saveControls.enablingDirectWrite}
                    onClick={saveControls.onEnableDirectWrite}
                  >
                    <span>
                      {saveControls.enablingDirectWrite
                        ? "有効化中..."
                        : "~/.pi/agent 直接保存を有効化"}
                    </span>
                  </Button>
                ) : null}
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void copyText(serializedJson, "settings.json")}
                >
                  <CopyIcon className="size-3.5" />
                  <span>JSON コピー</span>
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    void copyText(
                      buildPowerShellWriteJsonCommand(saveControls.targetPathLabel, serializedJson),
                      "PowerShell 保存コマンド",
                    )
                  }
                >
                  <TerminalIcon className="size-3.5" />
                  <span>PSコマンド</span>
                </Button>
              </>
            )}
            <Button size="sm" variant="ghost" onClick={() => onChangePackages(settings.packages)}>
              <span>元に戻す</span>
            </Button>
          </div>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          <div className="w-full max-w-xs">
            <InputGroup>
              <InputGroupAddon>
                <SearchIcon className="size-3.5" />
              </InputGroupAddon>
              <InputGroupInput
                placeholder="拡張名・ソース・説明で絞り込み..."
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
              />
            </InputGroup>
          </div>

          <ToggleGroup
            value={[filterTab]}
            onValueChange={(values) => {
              const first = values[0] as PackageFilterTab | undefined;
              if (first) setFilterTab(first);
            }}
          >
            <Toggle value="all">すべて ({packages.length})</Toggle>
            <Toggle value="npm">npm ({packages.filter((p) => p.kind === "npm").length})</Toggle>
            <Toggle value="git">git ({packages.filter((p) => p.kind === "git").length})</Toggle>
            <Toggle value="local">
              local ({packages.filter((p) => p.kind === "local").length})
            </Toggle>
            {updateCountInScope > 0 ? (
              <Toggle value="updates">更新 ({updateCountInScope})</Toggle>
            ) : null}
            {packages.some((p) => p.isExtensionsDisabled) ? (
              <Toggle value="disabled">
                OFF ({packages.filter((p) => p.isExtensionsDisabled).length})
              </Toggle>
            ) : null}
          </ToggleGroup>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            size="sm"
            variant={addOpen ? "secondary" : "default"}
            onClick={() => {
              const nextOpen = !addOpen;
              onSetAddOpen(nextOpen);
              if (nextOpen && addTab === "npm-search") ensureInitialNpmSearch();
            }}
          >
            <PlusIcon className="size-3.5" />
            <span>拡張を追加</span>
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setRawDraft(serializedJson);
              setShowRawJson((prev) => !prev);
            }}
          >
            <CodeIcon className="size-3.5" />
            <span>JSON</span>
          </Button>
        </div>
      </div>

      {addOpen ? (
        <div className="rounded-xl border border-primary/30 bg-card p-4 shadow-2xs space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <PlusIcon className="size-4 text-primary" />
              <span className="text-xs font-semibold text-foreground">
                {scopeLabel} に拡張を追加
              </span>
            </div>
            <ToggleGroup
              value={[shareMode && addTab === "local-project" ? "manual" : addTab]}
              onValueChange={(values) => {
                const first = values[0] as PiAddDrawerTab | undefined;
                if (!first) return;
                onSetAddTab(first);
                if (first === "npm-search") ensureInitialNpmSearch();
              }}
            >
              <Toggle value="manual">ソース直接入力</Toggle>
              {!shareMode ? <Toggle value="local-project">ローカルリポから選択</Toggle> : null}
              <Toggle value="npm-search">npm で探す</Toggle>
            </ToggleGroup>
          </div>

          {addTab === "manual" || (shareMode && addTab === "local-project") ? (
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <div className="min-w-0 flex-1">
                  <InputGroup>
                    <InputGroupInput
                      placeholder="npm:pi-fff / npm:@scope/pkg@1.0.0 / git:github.com/user/repo / ../../Projects/OSS/my-ext"
                      value={manualSource}
                      onChange={(event) => setManualSource(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") {
                          event.preventDefault();
                          handleAddSource(manualSource);
                        }
                      }}
                    />
                  </InputGroup>
                </div>
                <Button
                  size="sm"
                  disabled={!manualSource.trim()}
                  onClick={() => handleAddSource(manualSource)}
                >
                  <span>リストに追加</span>
                </Button>
              </div>
              {manualPreview ? (
                <div className="flex flex-wrap items-center gap-2 text-2xs text-muted-foreground">
                  <Badge variant={KIND_BADGE[manualPreview.kind].variant}>
                    {KIND_BADGE[manualPreview.kind].label}
                  </Badge>
                  <span className="font-mono text-foreground">{manualPreview.displayName}</span>
                  {manualPreview.pinnedVersion ? (
                    <Badge variant="warning">pin: @{manualPreview.pinnedVersion}</Badge>
                  ) : null}
                  {existingIdentities.has(manualPreview.identityKey) ? (
                    <Badge variant="warning">既存エントリを上書きします</Badge>
                  ) : null}
                </div>
              ) : (
                <p className="text-2xs text-muted-foreground">
                  npm パッケージは `npm:`、GitHub リポジトリは `git:github.com/owner/repo`、
                  ローカル拡張は settings.json からの相対パスまたは絶対パスを指定します。
                </p>
              )}
            </div>
          ) : null}

          {!shareMode && addTab === "local-project" ? (
            <div className="space-y-2.5">
              <InputGroup>
                <InputGroupAddon>
                  <SearchIcon className="size-3.5" />
                </InputGroupAddon>
                <InputGroupInput
                  placeholder="T3 Code 登録済みプロジェクトを検索 (例: pi-)"
                  value={localProjectQuery}
                  onChange={(event) => setLocalProjectQuery(event.target.value)}
                />
              </InputGroup>
              <div className="max-h-60 space-y-1.5 overflow-y-auto pr-1">
                {sortedLocalProjects.map((project) => {
                  const computedPath = settingsBaseDir
                    ? computeRelativePath(settingsBaseDir, project.workspaceRoot)
                    : project.workspaceRoot;
                  const parsed = parsePiPackageSource(computedPath);
                  const alreadyAdded = existingIdentities.has(parsed.identityKey);
                  return (
                    <div
                      key={project.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/80 bg-muted/20 px-3 py-2 text-xs"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <FolderGit2Icon className="size-3.5 shrink-0 text-muted-foreground" />
                          <span className="truncate font-medium text-foreground">
                            {project.title}
                          </span>
                        </div>
                        <div className="truncate font-mono text-2xs text-muted-foreground">
                          {computedPath}
                        </div>
                      </div>
                      <Button
                        size="xs"
                        variant={alreadyAdded ? "outline" : "secondary"}
                        onClick={() => handleAddSource(computedPath)}
                      >
                        <span>{alreadyAdded ? "再設定" : "ローカル追加"}</span>
                      </Button>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : null}

          {addTab === "npm-search" ? (
            <div className="space-y-2.5">
              <div className="flex items-center gap-2">
                <div className="min-w-0 flex-1">
                  <InputGroup>
                    <InputGroupAddon>
                      <SearchIcon className="size-3.5" />
                    </InputGroupAddon>
                    <InputGroupInput
                      placeholder="npm の pi-package を検索 (例: sub-bar, mcp, web, codex)"
                      value={npmSearchQuery}
                      onChange={(event) => setNpmSearchQuery(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") {
                          event.preventDefault();
                          handleNpmSearchSubmit();
                        }
                      }}
                    />
                  </InputGroup>
                </div>
                <Button size="sm" variant="secondary" onClick={handleNpmSearchSubmit}>
                  <span>{npmSearching ? "検索中..." : "検索"}</span>
                </Button>
              </div>

              <div className="max-h-72 space-y-1.5 overflow-y-auto pr-1">
                {npmSearchResults.map((pkg) => {
                  const source = `npm:${pkg.name}`;
                  const identity = parsePiPackageSource(source).identityKey;
                  const installed = existingIdentities.has(identity);
                  return (
                    <div
                      key={pkg.name}
                      className="flex flex-wrap items-start justify-between gap-2 rounded-lg border border-border/80 bg-muted/20 px-3 py-2.5 text-xs"
                    >
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono font-semibold text-foreground">
                            {pkg.name}
                          </span>
                          <Badge variant="outline">v{pkg.version}</Badge>
                          {pkg.weeklyDownloads !== null ? (
                            <span className="text-2xs text-muted-foreground">
                              {pkg.weeklyDownloads.toLocaleString("ja-JP")}/週
                            </span>
                          ) : null}
                          {pkg.publisher ? (
                            <span className="text-2xs text-muted-foreground">
                              by {pkg.publisher}
                            </span>
                          ) : null}
                        </div>
                        {pkg.description ? (
                          <p className="line-clamp-2 text-2xs text-muted-foreground">
                            {pkg.description}
                          </p>
                        ) : null}
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        <Button
                          size="xs"
                          variant="ghost"
                          render={<a href={pkg.npmUrl} rel="noreferrer" target="_blank" />}
                        >
                          <ExternalLinkIcon className="size-3" />
                        </Button>
                        <Button
                          size="xs"
                          variant={installed ? "outline" : "default"}
                          disabled={installed}
                          onClick={() => handleAddSource(source)}
                        >
                          <span>{installed ? "導入済み" : "追加"}</span>
                        </Button>
                      </div>
                    </div>
                  );
                })}
                {!npmSearching && npmSearchResults.length === 0 ? (
                  <div className="flex flex-col items-center gap-2 py-4 text-center text-xs text-muted-foreground">
                    <span>
                      {npmSearchLoadedOnce
                        ? "該当する pi-package が見つかりませんでした。"
                        : "「検索」を押すか人気の pi-package を読み込みます。"}
                    </span>
                    {!npmSearchLoadedOnce ? (
                      <Button size="xs" variant="outline" onClick={ensureInitialNpmSearch}>
                        <span>人気の pi-package を表示</span>
                      </Button>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {showRawJson ? (
        <div className="rounded-xl border border-border bg-card p-3.5 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-mono text-xs font-medium text-foreground">
              {saveControls.targetPathLabel}
            </span>
            <div className="flex items-center gap-1.5">
              <Button
                size="xs"
                variant="outline"
                onClick={() => void copyText(rawDraft || serializedJson, "settings.json")}
              >
                <CopyIcon className="size-3" />
                <span>コピー</span>
              </Button>
              <Button
                size="xs"
                variant="secondary"
                onClick={() => {
                  onReplaceRawDocument(rawDraft);
                  setShowRawJson(false);
                }}
              >
                <span>JSON を画面に反映</span>
              </Button>
            </div>
          </div>
          <textarea
            className="h-64 w-full rounded-lg border border-input bg-muted/20 p-3 font-mono text-xs text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
            spellCheck={false}
            value={rawDraft}
            onChange={(event) => setRawDraft(event.target.value)}
          />
        </div>
      ) : null}

      <section className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <PackageIcon className="size-4 text-muted-foreground" />
            <h3 className="text-xs font-semibold tracking-wide text-foreground">
              {isGlobal
                ? `グローバル拡張パッケージ (${visibleDeclaredRows.length} / ${packages.length})`
                : `このプロジェクトの拡張パッケージ (${visibleDeclaredRows.length} / ${packages.length})`}
            </h3>
          </div>
          <span className="text-2xs text-muted-foreground">
            スイッチで拡張 ON/OFF、「入れ替え」で npm / git / ローカルを即座に切替
          </span>
        </div>

        {visibleDeclaredRows.length === 0 ? (
          <Empty>
            <EmptyHeader>
              <EmptyTitle>
                {packages.length === 0
                  ? isGlobal
                    ? "グローバルパッケージはまだありません"
                    : "このプロジェクト固有のパッケージ設定はありません"
                  : "絞り込み条件に一致する拡張がありません"}
              </EmptyTitle>
              <EmptyDescription>
                {packages.length === 0
                  ? isGlobal
                    ? "「拡張を追加」から npm / git / ローカル拡張を登録できます。"
                    : "下のグローバル継承一覧から上書き・差し替えするか、「拡張を追加」でプロジェクト専用パッケージを追加できます。"
                  : "検索条件またはフィルタを変更してください。"}
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <div className="space-y-2">
            {visibleDeclaredRows.map((row) => {
              const { entry } = row;
              const { meta, registry, installedVersion, updateStatus } = getVersionInfo(
                entry,
                false,
              );
              const filterPills = summarizeFilters(entry.filters);
              const isSwapping = swapIndex === entry.index;
              const isEditingFilters = filterEditIndex === entry.index;
              const isTransferring = transferIndex === entry.index;
              const matchingLocalRepos = findMatchingLocalProjects(entry, meta, allProjects);
              const externalUrl =
                registry?.npmUrl ??
                entry.gitWebUrl ??
                meta?.repositoryUrl ??
                meta?.homepage ??
                null;
              const gitCandidateSource = meta?.repositoryUrl
                ? repositoryUrlToPiGitSource(meta.repositoryUrl)
                : registry?.repositoryUrl
                  ? repositoryUrlToPiGitSource(registry.repositoryUrl)
                  : null;
              const localToNpmName = entry.kind === "local" ? (meta?.packageName ?? null) : null;

              return (
                <div
                  key={`${entry.index}:${entry.source}`}
                  className={cn(
                    "rounded-xl border bg-card transition-colors",
                    updateStatus === "update_available" || updateStatus === "pinned_outdated"
                      ? "border-warning/40"
                      : "border-border",
                    entry.isExtensionsDisabled && "opacity-70",
                  )}
                >
                  <div className="flex flex-wrap items-start gap-3 p-3.5">
                    <div className="flex shrink-0 flex-col items-center gap-1.5 pt-0.5">
                      <Switch
                        size="sm"
                        aria-label={`${entry.displayName} の拡張を有効化`}
                        checked={!entry.isExtensionsDisabled}
                        onCheckedChange={() =>
                          onChangePackages(togglePiPackageExtensions(packages, entry.index))
                        }
                      />
                      <div className="flex items-center gap-0.5">
                        <button
                          type="button"
                          aria-label="上へ移動"
                          disabled={entry.index === 0}
                          onClick={() =>
                            onChangePackages(
                              movePiPackageOrder(packages, entry.index, entry.index - 1),
                            )
                          }
                          className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-30 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                        >
                          <ArrowUpIcon className="size-3" />
                        </button>
                        <button
                          type="button"
                          aria-label="下へ移動"
                          disabled={entry.index === packages.length - 1}
                          onClick={() =>
                            onChangePackages(
                              movePiPackageOrder(packages, entry.index, entry.index + 1),
                            )
                          }
                          className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-30 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                        >
                          <ArrowDownIcon className="size-3" />
                        </button>
                      </div>
                    </div>

                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate font-mono text-sm font-semibold text-foreground">
                          {entry.displayName}
                        </span>
                        <Badge variant={KIND_BADGE[entry.kind].variant}>
                          {KIND_BADGE[entry.kind].label}
                        </Badge>
                        {row.origin === "project_override" ? (
                          <Badge variant="info">Global を上書き</Badge>
                        ) : null}
                        {installedVersion ? (
                          <Badge variant="outline">v{installedVersion}</Badge>
                        ) : null}
                        {entry.pinnedVersion ? (
                          <Badge variant="warning">pin @{entry.pinnedVersion}</Badge>
                        ) : null}
                        {entry.gitRef ? <Badge variant="outline">@{entry.gitRef}</Badge> : null}
                        {updateStatus === "update_available" && registry ? (
                          <Badge variant="warning">更新あり → v{registry.latestVersion}</Badge>
                        ) : null}
                        {updateStatus === "pinned_outdated" && registry ? (
                          <Badge variant="warning">固定が古い → v{registry.latestVersion}</Badge>
                        ) : null}
                        {updateStatus === "up_to_date" ? (
                          <Badge variant="success">最新</Badge>
                        ) : null}
                        {entry.isExtensionsDisabled ? (
                          <Badge variant="outline">拡張 OFF</Badge>
                        ) : null}
                      </div>

                      <div className="truncate font-mono text-2xs text-muted-foreground">
                        {entry.source}
                        {row.origin === "project_override" && row.shadowedGlobal
                          ? `  (Global 元設定: ${row.shadowedGlobal.source})`
                          : ""}
                      </div>

                      {meta?.description || registry?.description ? (
                        <p className="line-clamp-2 text-xs text-muted-foreground">
                          {meta?.description ?? registry?.description}
                        </p>
                      ) : null}

                      {filterPills.length > 0 ? (
                        <div className="flex flex-wrap items-center gap-1 pt-0.5">
                          {filterPills.map((pill) => (
                            <span
                              key={pill}
                              className="rounded border border-border/80 bg-muted/40 px-1.5 py-0.5 font-mono text-3xs text-muted-foreground"
                            >
                              {pill}
                            </span>
                          ))}
                        </div>
                      ) : null}
                    </div>

                    <div className="flex shrink-0 flex-wrap items-center gap-1">
                      {updateStatus === "pinned_outdated" && entry.npmName && registry ? (
                        <Button
                          size="xs"
                          variant="default"
                          onClick={() =>
                            applySwap(entry.index, `npm:${entry.npmName}@${registry.latestVersion}`)
                          }
                        >
                          <span>v{registry.latestVersion} へ更新</span>
                        </Button>
                      ) : null}
                      <Button
                        size="xs"
                        variant={isSwapping ? "secondary" : "outline"}
                        onClick={() => openSwapFor(entry)}
                      >
                        <ArrowLeftRightIcon className="size-3" />
                        <span>入れ替え</span>
                      </Button>
                      {!shareMode ? (
                        <Button
                          size="xs"
                          variant={isTransferring ? "secondary" : "outline"}
                          onClick={() => {
                            setTransferIndex(isTransferring ? null : entry.index);
                            setSwapIndex(null);
                            setFilterEditIndex(null);
                            if (!transferTargetProjectId && transferTargets[0]) {
                              setTransferTargetProjectId(transferTargets[0].id);
                            }
                          }}
                        >
                          {isGlobal ? (
                            <>
                              <FolderGit2Icon className="size-3" />
                              <span>PJへ</span>
                            </>
                          ) : (
                            <>
                              <GlobeIcon className="size-3" />
                              <span>Globalへ</span>
                            </>
                          )}
                        </Button>
                      ) : null}
                      <Button
                        size="xs"
                        variant={isEditingFilters ? "secondary" : "ghost"}
                        aria-label="リソースフィルタを編集"
                        onClick={() => {
                          setFilterEditIndex(isEditingFilters ? null : entry.index);
                          setSwapIndex(null);
                          setTransferIndex(null);
                        }}
                      >
                        <SlidersHorizontalIcon className="size-3" />
                      </Button>
                      {externalUrl ? (
                        <Button
                          size="xs"
                          variant="ghost"
                          aria-label="外部ページを開く"
                          render={<a href={externalUrl} rel="noreferrer" target="_blank" />}
                        >
                          <ExternalLinkIcon className="size-3" />
                        </Button>
                      ) : null}
                      <Button
                        size="xs"
                        variant="ghost"
                        aria-label="パッケージを削除"
                        onClick={() => onChangePackages(removePiPackageAt(packages, entry.index))}
                      >
                        <Trash2Icon className="size-3 text-muted-foreground" />
                      </Button>
                    </div>
                  </div>

                  {isSwapping ? (
                    <div className="border-t border-border/80 bg-muted/20 p-3.5 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-foreground">
                          ソースを入れ替え（現在のフィルタ設定は維持されます）
                        </span>
                        <Button size="xs" variant="ghost" onClick={() => setSwapIndex(null)}>
                          <span>閉じる</span>
                        </Button>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {localToNpmName ? (
                          <Button
                            size="xs"
                            variant="default"
                            onClick={() => applySwap(entry.index, `npm:${localToNpmName}`)}
                          >
                            <span>npm 版へ戻す (npm:{localToNpmName})</span>
                          </Button>
                        ) : null}
                        {!shareMode
                          ? matchingLocalRepos.map((repo) => {
                              const relPath = settingsBaseDir
                                ? computeRelativePath(settingsBaseDir, repo.workspaceRoot)
                                : repo.workspaceRoot;
                              return (
                                <Button
                                  key={repo.id}
                                  size="xs"
                                  variant="default"
                                  onClick={() => applySwap(entry.index, relPath)}
                                >
                                  <span>ローカル版へ切替 ({repo.title})</span>
                                </Button>
                              );
                            })
                          : null}
                        {entry.kind === "npm" && entry.npmName && entry.pinnedVersion !== null ? (
                          <Button
                            size="xs"
                            variant="outline"
                            onClick={() => applySwap(entry.index, `npm:${entry.npmName}`)}
                          >
                            <span>バージョン固定解除 (npm:{entry.npmName})</span>
                          </Button>
                        ) : null}
                        {entry.kind === "npm" &&
                        entry.npmName &&
                        registry?.latestVersion &&
                        entry.pinnedVersion !== registry.latestVersion ? (
                          <Button
                            size="xs"
                            variant="outline"
                            onClick={() =>
                              applySwap(
                                entry.index,
                                `npm:${entry.npmName}@${registry.latestVersion}`,
                              )
                            }
                          >
                            <span>最新で固定 (@{registry.latestVersion})</span>
                          </Button>
                        ) : null}
                        {entry.kind !== "git" && gitCandidateSource ? (
                          <Button
                            size="xs"
                            variant="outline"
                            onClick={() => applySwap(entry.index, gitCandidateSource)}
                          >
                            <span>git ソースへ切替</span>
                          </Button>
                        ) : null}
                      </div>

                      <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
                        <div className="flex items-center gap-1.5">
                          <div className="min-w-0 flex-1">
                            <InputGroup>
                              <InputGroupInput
                                placeholder="新しいソース (npm: / git: / ローカルパス)"
                                value={swapInput}
                                onChange={(event) => setSwapInput(event.target.value)}
                                onKeyDown={(event) => {
                                  if (event.key === "Enter") {
                                    event.preventDefault();
                                    applySwap(entry.index, swapInput);
                                  }
                                }}
                              />
                            </InputGroup>
                          </div>
                          <Button
                            size="sm"
                            disabled={!swapInput.trim() || swapInput.trim() === entry.source}
                            onClick={() => applySwap(entry.index, swapInput)}
                          >
                            <span>入れ替え</span>
                          </Button>
                        </div>

                        {!shareMode ? (
                          <div className="flex items-center gap-1.5">
                            <select
                              aria-label="ローカルリポジトリを選択"
                              className="h-8 min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-xs text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                              defaultValue=""
                              onChange={(event) => {
                                const selected = allProjects.find(
                                  (project) => project.id === event.target.value,
                                );
                                if (!selected) return;
                                const relPath = settingsBaseDir
                                  ? computeRelativePath(settingsBaseDir, selected.workspaceRoot)
                                  : selected.workspaceRoot;
                                setSwapInput(relPath);
                              }}
                            >
                              <option value="">ローカルプロジェクトのパスを自動入力...</option>
                              {sortedLocalProjects.map((project) => (
                                <option key={project.id} value={project.id}>
                                  {project.title}
                                </option>
                              ))}
                            </select>
                          </div>
                        ) : null}
                      </div>
                    </div>
                  ) : null}

                  {!shareMode && isTransferring ? (
                    <div className="border-t border-border/80 bg-muted/20 p-3.5 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-foreground">
                          {isGlobal
                            ? "プロジェクトへコピー / 移動"
                            : "グローバル (~/.pi/agent) へコピー / 昇格"}
                        </span>
                        <Button size="xs" variant="ghost" onClick={() => setTransferIndex(null)}>
                          <span>閉じる</span>
                        </Button>
                      </div>

                      {isGlobal ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <select
                            aria-label="移動先プロジェクト"
                            className="h-8 min-w-48 rounded-md border border-input bg-background px-2 text-xs text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                            value={transferTargetProjectId}
                            onChange={(event) => setTransferTargetProjectId(event.target.value)}
                          >
                            {transferTargets.map((project) => (
                              <option key={project.id} value={project.id}>
                                {project.title}
                              </option>
                            ))}
                          </select>
                          <Button
                            size="xs"
                            variant="outline"
                            disabled={transferBusy || !transferTargetProjectId}
                            onClick={() => {
                              setTransferBusy(true);
                              void onTransferPackage({
                                entry,
                                mode: "copy",
                                target: { projectId: transferTargetProjectId },
                              }).finally(() => {
                                setTransferBusy(false);
                                setTransferIndex(null);
                              });
                            }}
                          >
                            <span>プロジェクトへコピー</span>
                          </Button>
                          <Button
                            size="xs"
                            variant="default"
                            disabled={transferBusy || !transferTargetProjectId}
                            onClick={() => {
                              setTransferBusy(true);
                              void onTransferPackage({
                                entry,
                                mode: "move",
                                target: { projectId: transferTargetProjectId },
                              }).finally(() => {
                                setTransferBusy(false);
                                setTransferIndex(null);
                              });
                            }}
                          >
                            <span>移動（Globalから外す）</span>
                          </Button>
                        </div>
                      ) : (
                        <div className="flex flex-wrap items-center gap-2">
                          <Button
                            size="xs"
                            variant="outline"
                            disabled={transferBusy}
                            onClick={() => {
                              setTransferBusy(true);
                              void onTransferPackage({
                                entry,
                                mode: "copy",
                                target: "global",
                              }).finally(() => {
                                setTransferBusy(false);
                                setTransferIndex(null);
                              });
                            }}
                          >
                            <span>Global へコピー</span>
                          </Button>
                          <Button
                            size="xs"
                            variant="default"
                            disabled={transferBusy}
                            onClick={() => {
                              setTransferBusy(true);
                              void onTransferPackage({
                                entry,
                                mode: "move",
                                target: "global",
                              }).finally(() => {
                                setTransferBusy(false);
                                setTransferIndex(null);
                              });
                            }}
                          >
                            <span>Global へ昇格（このPJから外す）</span>
                          </Button>
                        </div>
                      )}
                      {entry.kind === "local" ? (
                        <p className="text-2xs text-muted-foreground">
                          ローカル相対パスは移動先スコープの基準フォルダに合わせて自動変換されます。
                        </p>
                      ) : null}
                    </div>
                  ) : null}

                  {isEditingFilters ? (
                    <PiFilterEditorDrawer
                      entry={entry}
                      isProjectScope={!isGlobal}
                      onClose={() => setFilterEditIndex(null)}
                      onApply={(nextFilters) => {
                        onChangePackages(
                          updatePiPackageFilters(packages, entry.index, nextFilters),
                        );
                        setFilterEditIndex(null);
                      }}
                    />
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {!isGlobal ? (
        <section className="space-y-2.5 pt-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <GlobeIcon className="size-4 text-info" />
              <h3 className="text-xs font-semibold tracking-wide text-foreground">
                グローバルから継承中の拡張 ({visibleInheritedRows.length})
              </h3>
            </div>
            <span className="text-2xs text-muted-foreground">
              「このPJで差し替え」でローカル版へのテスト切替やバージョン固定ができます
            </span>
          </div>

          {visibleInheritedRows.length === 0 ? (
            <div className="rounded-xl border border-border/70 bg-muted/15 p-3 text-xs text-muted-foreground">
              継承中のグローバル拡張はありません（すべてこのプロジェクトで上書き済みか、グローバルが空です）。
            </div>
          ) : (
            <div className="space-y-1.5">
              {visibleInheritedRows.map(({ entry }) => {
                const { meta, registry, installedVersion, updateStatus } = getVersionInfo(
                  entry,
                  true,
                );
                return (
                  <div
                    key={`inherited:${entry.source}`}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/70 bg-muted/15 px-3.5 py-2.5 text-xs"
                  >
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate font-mono font-medium text-foreground">
                          {entry.displayName}
                        </span>
                        <Badge variant="outline">Global継承</Badge>
                        <Badge variant={KIND_BADGE[entry.kind].variant}>
                          {KIND_BADGE[entry.kind].label}
                        </Badge>
                        {installedVersion ? (
                          <Badge variant="outline">v{installedVersion}</Badge>
                        ) : null}
                        {updateStatus === "update_available" && registry ? (
                          <Badge variant="warning">更新 → v{registry.latestVersion}</Badge>
                        ) : null}
                        {entry.isExtensionsDisabled ? (
                          <Badge variant="outline">Global側でOFF</Badge>
                        ) : null}
                      </div>
                      <div className="truncate font-mono text-2xs text-muted-foreground">
                        {entry.source}
                        {meta?.description ? ` / ${meta.description}` : ""}
                      </div>
                    </div>

                    <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                      <Button
                        size="xs"
                        variant="outline"
                        onClick={() => handleOverrideGlobalInProject(entry, true)}
                      >
                        <ArrowLeftRightIcon className="size-3" />
                        <span>このPJで差し替え</span>
                      </Button>
                      {!entry.isExtensionsDisabled ? (
                        <Button
                          size="xs"
                          variant="ghost"
                          onClick={() => handleDisableGlobalInProject(entry)}
                        >
                          <span>このPJだけOFF</span>
                        </Button>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      ) : null}

      <section className="space-y-2.5 pt-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <FolderCodeIcon className="size-4 text-muted-foreground" />
            <h3 className="text-xs font-semibold tracking-wide text-foreground">
              直接配置された拡張ファイル ({looseExtensions.length})
            </h3>
          </div>
          <span className="font-mono text-2xs text-muted-foreground">
            {isGlobal ? "~/.pi/agent/extensions/" : ".pi/extensions/"}
          </span>
        </div>

        {looseExtensions.length === 0 ? (
          <div className="rounded-xl border border-border/70 bg-muted/15 p-3 text-xs text-muted-foreground">
            直接配置された拡張ファイルはありません。
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
            {looseExtensions.map((item) => (
              <div
                key={item.relativePath}
                className="flex items-start gap-2.5 rounded-xl border border-border/80 bg-card p-3 text-xs"
              >
                {item.kind === "directory" ? (
                  <FolderCodeIcon className="mt-0.5 size-4 shrink-0 text-info" />
                ) : (
                  <FileCode2Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                )}
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="truncate font-mono font-medium text-foreground">
                      {item.name}
                    </span>
                    <Badge variant={item.isExtensionCode ? "secondary" : "outline"}>
                      {item.kind === "directory"
                        ? "フォルダ"
                        : item.isExtensionCode
                          ? "拡張コード"
                          : "設定/補助"}
                    </Badge>
                    {item.version ? <Badge variant="outline">v{item.version}</Badge> : null}
                  </div>
                  {item.description ? (
                    <p className="line-clamp-2 text-2xs text-muted-foreground">
                      {item.description}
                    </p>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

function PiFilterEditorDrawer({
  entry,
  isProjectScope,
  onClose,
  onApply,
}: {
  entry: PiPackageEntry;
  isProjectScope: boolean;
  onClose: () => void;
  onApply: (filters: PiPackageFilters) => void;
}) {
  const toText = (list: ReadonlyArray<string> | undefined) =>
    list === undefined ? "" : list.length === 0 ? "[]" : list.join(", ");

  const [values, setValues] = useState<Record<PiResourceFilterKey, string>>({
    extensions: toText(entry.filters.extensions),
    skills: toText(entry.filters.skills),
    prompts: toText(entry.filters.prompts),
    themes: toText(entry.filters.themes),
  });
  const [autoloadFalse, setAutoloadFalse] = useState(entry.filters.autoload === false);

  const parseField = (raw: string): ReadonlyArray<string> | undefined => {
    const trimmed = raw.trim();
    if (!trimmed) return undefined;
    if (trimmed === "[]") return [];
    return trimmed
      .split(/[,\n]+/u)
      .map((part) => part.trim())
      .filter(Boolean);
  };

  const handleSave = () => {
    const extensions = parseField(values.extensions);
    const skills = parseField(values.skills);
    const prompts = parseField(values.prompts);
    const themes = parseField(values.themes);
    onApply({
      ...(extensions !== undefined ? { extensions } : {}),
      ...(skills !== undefined ? { skills } : {}),
      ...(prompts !== undefined ? { prompts } : {}),
      ...(themes !== undefined ? { themes } : {}),
      ...(autoloadFalse ? { autoload: false } : {}),
    });
  };

  return (
    <div className="border-t border-border/80 bg-muted/20 p-3.5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-semibold text-foreground">
          リソースフィルタ設定（空欄 = 全読み込み、`[]` = 無効、`!pattern` = 除外）
        </span>
        <Button size="xs" variant="ghost" onClick={onClose}>
          <span>閉じる</span>
        </Button>
      </div>

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {PI_RESOURCE_FILTER_KEYS.map((key) => (
          <div key={key} className="space-y-1">
            <div className="flex items-center justify-between text-2xs">
              <span className="font-mono font-medium text-foreground">{key}</span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setValues((prev) => ({ ...prev, [key]: "" }))}
                  className="text-muted-foreground hover:text-foreground"
                >
                  全読込
                </button>
                <span className="text-muted-foreground">/</span>
                <button
                  type="button"
                  onClick={() => setValues((prev) => ({ ...prev, [key]: "[]" }))}
                  className="text-muted-foreground hover:text-foreground"
                >
                  無効([])
                </button>
              </div>
            </div>
            <InputGroup>
              <InputGroupInput
                placeholder="例: !extensions/btw.ts または []"
                value={values[key]}
                onChange={(event) => setValues((prev) => ({ ...prev, [key]: event.target.value }))}
              />
            </InputGroup>
          </div>
        ))}
      </div>

      {isProjectScope ? (
        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          <Switch
            size="sm"
            checked={autoloadFalse}
            onCheckedChange={(checked) => setAutoloadFalse(checked)}
          />
          <span>`autoload: false`（グローバル定義を置換せず、差分フィルタとして適用する）</span>
        </label>
      ) : null}

      <div className="flex items-center justify-end gap-1.5">
        <Button size="xs" variant="outline" onClick={onClose}>
          <span>キャンセル</span>
        </Button>
        <Button size="xs" variant="default" onClick={handleSave}>
          <span>フィルタを適用</span>
        </Button>
      </div>
    </div>
  );
}
