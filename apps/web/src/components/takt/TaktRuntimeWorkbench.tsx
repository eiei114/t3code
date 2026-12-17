/* oxlint-disable t3code/no-untranslated-copy -- personal Japanese custom-ui TAKT studio */
import {
  AlertTriangleIcon,
  BotIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CopyIcon,
  FolderKeyIcon,
  LayersIcon,
  PlusIcon,
  RotateCcwIcon,
  SaveIcon,
  SearchIcon,
  ShuffleIcon,
  Trash2Icon,
  Wand2Icon,
} from "lucide-react";
import { useState } from "react";

import { writeTextToClipboard } from "~/hooks/useCopyToClipboard";
import { cn } from "~/lib/utils";

import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Input } from "../ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../ui/input-group";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { toastManager } from "../ui/toast";
import {
  formatContextWindow,
  formatModelCost,
  inferCostTier,
  type TaktCatalogModel,
  type TaktCostTier,
  type TaktQuotaSnapshot,
} from "./taktCatalog";
import {
  CostTierBadge,
  EffortSegmentedControl,
  PiExtensionsEditor,
  QuotaStrip,
  TaktModelCombobox,
} from "./TaktModelPicker";
import {
  buildUpdatedProfile,
  clearRoleInRuntime,
  defaultProfileName,
  deleteRuntimePool,
  deleteRuntimeProfile,
  deleteRuntimeTarget,
  DIRECTOR_COMPATIBLE_PROVIDERS,
  effortSpecForProvider,
  getProfileEffort,
  getProfileExtensions,
  MANAGER_COMPATIBLE_PROVIDERS,
  parseTaktRuntimeYaml,
  resolveRoleSeat,
  serializeTaktRuntimeYaml,
  setRuntimeAutoRouting,
  setRuntimeDefaultProfile,
  setRuntimeTarget,
  TAKT_PROVIDERS,
  updateRoleInRuntime,
  upsertRuntimePool,
  upsertRuntimeProfile,
  validateTaktRuntimeDocument,
  type TaktAssignment,
  type TaktAutoRoutingStrategy,
  type TaktPoolTier,
  type TaktProfile,
  type TaktRoleKind,
  type TaktRuntimeDocument,
  type TaktTargetKind,
} from "./taktRuntime";

export interface RuntimeSaveControls {
  readonly scopeLabel: string;
  readonly targetPathDisplay: string;
  readonly canWriteDirectly: boolean;
  readonly saving: boolean;
  readonly onSave: (nextDoc: TaktRuntimeDocument, rawOverride?: string) => Promise<boolean>;
  readonly onEnableDirectWrite?: () => Promise<boolean>;
}

function buildPowerShellWriteCommand(pathDisplay: string, yamlText: string): string {
  const escaped = yamlText.replace(/'/g, "''");
  const psPath = pathDisplay.replace(/^~\//, "$HOME/");
  return `$dir = Split-Path -Parent "${psPath}"; New-Item -ItemType Directory -Force -Path $dir | Out-Null; Set-Content -Path "${psPath}" -Encoding UTF8 -Value @'\n${escaped}'@`;
}

function copyText(text: string, successMessage: string) {
  void writeTextToClipboard(text)
    .then(() => toastManager.add({ type: "success", title: successMessage }))
    .catch(() => toastManager.add({ type: "error", title: "コピーできませんでした" }));
}

function pickBestCatalogModel(
  catalog: ReadonlyArray<TaktCatalogModel>,
  tier: TaktCostTier,
  allowedProviders?: ReadonlySet<string>,
): TaktCatalogModel | null {
  const candidates = catalog.filter(
    (entry) =>
      entry.authReady &&
      (allowedProviders === undefined || allowedProviders.has(entry.taktProvider)),
  );
  return (
    candidates.find((entry) => entry.costTier === tier) ??
    candidates[0] ??
    catalog.find(
      (entry) => allowedProviders === undefined || allowedProviders.has(entry.taktProvider),
    ) ??
    null
  );
}

function RoleControlCard({
  role,
  title,
  subtitle,
  compatibilityHint,
  globalDoc,
  directorDoc,
  catalog,
  installedPackages,
  saveControls,
}: {
  readonly role: TaktRoleKind | "default";
  readonly title: string;
  readonly subtitle: string;
  readonly compatibilityHint: string;
  readonly globalDoc: TaktRuntimeDocument;
  readonly directorDoc: TaktRuntimeDocument;
  readonly catalog: ReadonlyArray<TaktCatalogModel>;
  readonly installedPackages: ReadonlyArray<string>;
  readonly saveControls: RuntimeSaveControls;
}) {
  const seat = resolveRoleSeat(role, globalDoc, directorDoc);
  const [provider, setProvider] = useState(
    seat.provider ?? (role === "default" ? "pi" : "claude-sdk"),
  );
  const [model, setModel] = useState(seat.model ?? "");
  const [effort, setEffort] = useState(seat.effort);
  const [showExtensions, setShowExtensions] = useState(false);
  const [extensions, setExtensions] = useState<ReadonlyArray<string>>(() =>
    getProfileExtensions(seat.profile),
  );
  const [enabling, setEnabling] = useState(false);

  const compatibleSet =
    role === "director"
      ? DIRECTOR_COMPATIBLE_PROVIDERS
      : role === "manager"
        ? MANAGER_COMPATIBLE_PROVIDERS
        : null;
  const isCompatible = compatibleSet === null || compatibleSet.has(provider);

  const dirty =
    provider !== (seat.provider ?? "") ||
    model !== (seat.model ?? "") ||
    effort !== seat.effort ||
    JSON.stringify(extensions) !== JSON.stringify(getProfileExtensions(seat.profile));

  const buildNextDoc = (): TaktRuntimeDocument => {
    if (role === "default") {
      const targetName = defaultProfileName(globalDoc.provider) ?? "default";
      const updated = buildUpdatedProfile(globalDoc.provider?.profiles?.[targetName], {
        provider,
        model,
        effort,
        ...(provider === "pi" ? { extensions } : {}),
      });
      return setRuntimeDefaultProfile(
        upsertRuntimeProfile(globalDoc, targetName, updated, { makeDefaultIfMissing: true }),
        targetName,
      );
    }
    const baseLayer = role === "director" ? directorDoc : globalDoc;
    return updateRoleInRuntime({
      role,
      layerDoc: baseLayer,
      provider,
      model,
      effort,
      ...(provider === "pi" ? { extensions } : {}),
    });
  };

  const handleSave = async () => {
    const nextDoc = buildNextDoc();
    await saveControls.onSave(nextDoc);
  };

  const handleReset = async () => {
    if (role === "default") return;
    const baseLayer = role === "director" ? directorDoc : globalDoc;
    const nextDoc = clearRoleInRuntime(role, baseLayer);
    await saveControls.onSave(nextDoc);
  };

  const handleCopyYaml = () => {
    const yaml = serializeTaktRuntimeYaml(buildNextDoc());
    copyText(yaml, `${saveControls.targetPathDisplay} の YAML をコピーしました`);
  };

  const handleCopyPs = () => {
    const yaml = serializeTaktRuntimeYaml(buildNextDoc());
    copyText(
      buildPowerShellWriteCommand(saveControls.targetPathDisplay, yaml),
      "PowerShell 保存コマンドをコピーしました",
    );
  };

  const suggestedCompatible =
    compatibleSet !== null ? pickBestCatalogModel(catalog, "high", compatibleSet) : null;

  return (
    <section className="flex flex-col gap-3 rounded-lg border bg-card p-4">
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-0.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <BotIcon aria-hidden className="size-4 text-primary" />
            <h3 className="text-sm font-semibold">{title}</h3>
            <Badge
              size="sm"
              variant={
                seat.source === "dedicated"
                  ? "info"
                  : seat.source === "unset"
                    ? "warning"
                    : "secondary"
              }
            >
              {seat.source === "dedicated"
                ? "専用設定あり"
                : seat.source === "assistant"
                  ? "assistant設定"
                  : seat.source === "global-default"
                    ? "全体既定を継承"
                    : "未設定"}
            </Badge>
          </div>
          <p className="text-xs text-muted-foreground">{subtitle}</p>
        </div>
        {role !== "default" && seat.source === "dedicated" ? (
          <Button
            size="xs"
            variant="ghost-muted"
            disabled={saveControls.saving}
            onClick={() => void handleReset()}
          >
            <RotateCcwIcon />
            既定に戻す
          </Button>
        ) : null}
      </header>

      <div className="grid gap-3 sm:grid-cols-[9.5rem_minmax(0,1fr)]">
        <label className="flex flex-col gap-1">
          <span className="text-xs text-muted-foreground">プロバイダー</span>
          <Select
            value={provider}
            onValueChange={(next) => {
              if (!next) return;
              setProvider(next);
              const nextSpec = effortSpecForProvider(next);
              if (!nextSpec) setEffort("");
              else if (nextSpec.values.length > 0 && !nextSpec.values.includes(effort)) {
                setEffort("");
              }
            }}
          >
            <SelectTrigger size="sm">
              <SelectValue>{provider}</SelectValue>
            </SelectTrigger>
            <SelectPopup>
              {TAKT_PROVIDERS.map((candidate) => (
                <SelectItem key={candidate} value={candidate}>
                  <span className="flex items-center gap-1.5">
                    <span>{candidate}</span>
                    {compatibleSet !== null && compatibleSet.has(candidate) ? (
                      <Badge size="sm" variant="success">
                        推奨
                      </Badge>
                    ) : null}
                  </span>
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        </label>

        <div className="flex min-w-0 flex-col gap-1">
          <span className="text-xs text-muted-foreground">モデル</span>
          <TaktModelCombobox
            provider={provider}
            model={model}
            catalog={catalog}
            onPick={(picked) => {
              setProvider(picked.provider);
              setModel(picked.model);
              if (picked.recommendedEffort !== undefined) {
                const spec = effortSpecForProvider(picked.provider);
                if (
                  spec &&
                  (spec.values.length === 0 || spec.values.includes(picked.recommendedEffort))
                ) {
                  setEffort(picked.recommendedEffort);
                }
              }
            }}
          />
        </div>
      </div>

      <EffortSegmentedControl provider={provider} value={effort} onChange={setEffort} />

      {!isCompatible ? (
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-warning/40 bg-warning/8 px-3 py-2 text-xs">
          <AlertTriangleIcon aria-hidden className="size-3.5 shrink-0 text-warning-foreground" />
          <span className="min-w-0 flex-1 text-muted-foreground">{compatibilityHint}</span>
          {suggestedCompatible ? (
            <Button
              size="xs"
              variant="outline"
              onClick={() => {
                setProvider(suggestedCompatible.taktProvider);
                setModel(suggestedCompatible.model);
                setEffort(suggestedCompatible.recommendedEffort);
              }}
            >
              {suggestedCompatible.taktProvider} / {suggestedCompatible.model} に切替
            </Button>
          ) : null}
        </div>
      ) : null}

      {provider === "pi" ? (
        <div className="flex flex-col gap-2">
          <button
            type="button"
            onClick={() => setShowExtensions((prev) => !prev)}
            className="flex items-center gap-1 self-start text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          >
            {showExtensions ? (
              <ChevronDownIcon aria-hidden className="size-3.5" />
            ) : (
              <ChevronRightIcon aria-hidden className="size-3.5" />
            )}
            Pi 拡張機能 ({extensions.length})
          </button>
          {showExtensions ? (
            <div className="rounded-md border bg-muted/20 p-2.5">
              <PiExtensionsEditor
                extensions={extensions}
                installedPackages={installedPackages}
                onChange={setExtensions}
              />
            </div>
          ) : null}
        </div>
      ) : null}

      <footer className="flex flex-wrap items-center gap-2 border-t pt-2.5">
        <code className="min-w-0 flex-1 truncate font-mono text-2xs text-muted-foreground">
          {saveControls.targetPathDisplay}
        </code>
        {saveControls.canWriteDirectly ? (
          <Button
            size="sm"
            disabled={!dirty || saveControls.saving}
            onClick={() => void handleSave()}
          >
            <SaveIcon />
            {saveControls.saving ? "保存中…" : "保存"}
          </Button>
        ) : (
          <>
            {saveControls.onEnableDirectWrite ? (
              <Button
                size="xs"
                disabled={enabling}
                onClick={() => {
                  setEnabling(true);
                  void saveControls.onEnableDirectWrite?.().finally(() => setEnabling(false));
                }}
              >
                <FolderKeyIcon />
                {enabling ? "登録中…" : "~/.takt 直接保存を有効化"}
              </Button>
            ) : null}
            <Button size="xs" variant="outline" onClick={handleCopyYaml}>
              <CopyIcon />
              YAMLコピー
            </Button>
            <Button size="xs" variant="ghost-muted" onClick={handleCopyPs}>
              保存コマンド
            </Button>
          </>
        )}
      </footer>
    </section>
  );
}

export function ManagerDirectorPanel({
  globalDoc,
  directorDoc,
  catalog,
  quotas,
  installedSdks,
  installedPackages,
  globalSave,
  directorSave,
}: {
  readonly globalDoc: TaktRuntimeDocument;
  readonly directorDoc: TaktRuntimeDocument;
  readonly catalog: ReadonlyArray<TaktCatalogModel>;
  readonly quotas: ReadonlyArray<TaktQuotaSnapshot>;
  readonly installedSdks: ReadonlyArray<string>;
  readonly installedPackages: ReadonlyArray<string>;
  readonly globalSave: RuntimeSaveControls;
  readonly directorSave: RuntimeSaveControls;
}) {
  const managerKey = JSON.stringify(resolveRoleSeat("manager", globalDoc, directorDoc));
  const directorKey = JSON.stringify(resolveRoleSeat("director", globalDoc, directorDoc));
  const defaultKey = JSON.stringify(resolveRoleSeat("default", globalDoc, directorDoc));

  return (
    <div className="flex flex-col gap-4">
      {quotas.length > 0 ? (
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              契約ごとの残り枠（ライブ）
            </h2>
            {installedSdks.length > 0 ? (
              <div className="flex flex-wrap items-center gap-1 text-2xs text-muted-foreground">
                <span>TAKT管理SDK導入済み:</span>
                {installedSdks.map((sdk) => (
                  <Badge key={sdk} size="sm" variant="outline">
                    {sdk}
                  </Badge>
                ))}
              </div>
            ) : null}
          </div>
          <QuotaStrip quotas={quotas} />
        </div>
      ) : null}

      <div className="grid gap-4 xl:grid-cols-2">
        <RoleControlCard
          key={`manager:${managerKey}`}
          role="manager"
          title="マネージャー（takt manager / assistant）"
          subtitle="各プロジェクトのゴール設計・タスク整理・対話モードで使うモデルと推論レベル。"
          compatibilityHint="takt manager は claude-sdk / codex / opencode に対応しています（Pi は通常の対話・ワークフロー向け）。"
          globalDoc={globalDoc}
          directorDoc={directorDoc}
          catalog={catalog}
          installedPackages={installedPackages}
          saveControls={globalSave}
        />

        <RoleControlCard
          key={`director:${directorKey}`}
          role="director"
          title="ディレクター（takt director）"
          subtitle="全プロジェクト横断の統括役。~/.takt/.takt/runtime.yaml に専用レイヤーとして保存されます。"
          compatibilityHint="takt director は claude-sdk / opencode に対応しています。"
          globalDoc={globalDoc}
          directorDoc={directorDoc}
          catalog={catalog}
          installedPackages={installedPackages}
          saveControls={directorSave}
        />
      </div>

      <RoleControlCard
        key={`default:${defaultKey}`}
        role="default"
        title="全体デフォルト（~/.takt/runtime.yaml の既定プロファイル）"
        subtitle="固有の .takt/runtime.yaml を持たない全プロジェクトが継承するベース設定。"
        compatibilityHint=""
        globalDoc={globalDoc}
        directorDoc={directorDoc}
        catalog={catalog}
        installedPackages={installedPackages}
        saveControls={globalSave}
      />
    </div>
  );
}

export function ModelAtlasPanel({
  catalog,
  quotas,
  installedSdks,
  targetScopeLabel = "プロファイル",
  onAddProfileFromModel,
  onApplyToManager,
}: {
  readonly catalog: ReadonlyArray<TaktCatalogModel>;
  readonly quotas: ReadonlyArray<TaktQuotaSnapshot>;
  readonly installedSdks: ReadonlyArray<string>;
  readonly targetScopeLabel?: string;
  readonly onAddProfileFromModel: (model: TaktCatalogModel) => void;
  readonly onApplyToManager?: (model: TaktCatalogModel) => void;
}) {
  const [query, setQuery] = useState("");
  const [tier, setTier] = useState<TaktCostTier | "all" | "free">("all");
  const [providerFilter, setProviderFilter] = useState<string>("all");
  const [subFilter, setSubFilter] = useState<string>("all");
  const [includeExtraStore, setIncludeExtraStore] = useState(false);

  const baseList = catalog.filter((entry) => includeExtraStore || !entry.fromExtraStore);
  const extraStoreCount = catalog.filter((entry) => entry.fromExtraStore).length;

  const providers = [...new Set(baseList.map((entry) => entry.taktProvider))].toSorted();
  const subCounts = new Map<string, number>();
  for (const entry of baseList) {
    if (providerFilter !== "all" && entry.taktProvider !== providerFilter) continue;
    if (entry.subProvider) {
      subCounts.set(entry.subProvider, (subCounts.get(entry.subProvider) ?? 0) + 1);
    }
  }
  const subProviders = [...subCounts.entries()].toSorted((a, b) => a[0].localeCompare(b[0]));

  const visible = baseList.filter((entry) => {
    if (tier === "free") {
      if ((entry.inputCost ?? 1) !== 0 || (entry.outputCost ?? 1) !== 0) return false;
    } else if (tier !== "all" && entry.costTier !== tier) {
      return false;
    }
    if (providerFilter !== "all" && entry.taktProvider !== providerFilter) return false;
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

  const highCount = baseList.filter((entry) => entry.costTier === "high").length;
  const mediumCount = baseList.filter((entry) => entry.costTier === "medium").length;
  const lowCount = baseList.filter((entry) => entry.costTier === "low").length;
  const freeCount = baseList.filter(
    (entry) => entry.inputCost === 0 && (entry.outputCost ?? 0) === 0,
  ).length;

  return (
    <div className="flex flex-col gap-4">
      <QuotaStrip quotas={quotas} />

      <div className="grid gap-2 sm:grid-cols-4">
        <div className="rounded-lg border bg-card px-3 py-2.5">
          <span className="text-xs text-muted-foreground">無料枠 ($0 / opendesign等)</span>
          <p className="mt-0.5 text-xl font-semibold tabular-nums">{freeCount} モデル</p>
        </div>
        <div className="rounded-lg border bg-card px-3 py-2.5">
          <span className="text-xs text-muted-foreground">低コスト・高速 (コスパ実装)</span>
          <p className="mt-0.5 text-xl font-semibold tabular-nums">{lowCount} モデル</p>
        </div>
        <div className="rounded-lg border bg-card px-3 py-2.5">
          <span className="text-xs text-muted-foreground">バランス・標準実装</span>
          <p className="mt-0.5 text-xl font-semibold tabular-nums">{mediumCount} モデル</p>
        </div>
        <div className="rounded-lg border bg-card px-3 py-2.5">
          <span className="text-xs text-muted-foreground">高性能・判断 (plan/review)</span>
          <p className="mt-0.5 text-xl font-semibold tabular-nums">{highCount} モデル</p>
        </div>
      </div>

      {/* Pi Sub-provider quick chips (opencode-go, opendesign, openai-codex, opencode, antigravity, claude-cli-*, deepseek, ...) */}
      {subProviders.length > 0 ? (
        <div className="flex flex-col gap-1.5 rounded-lg border bg-card p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-medium text-muted-foreground">
              Pi で使えるプロバイダー別 ({baseList.filter((e) => e.taktProvider === "pi").length}{" "}
              モデル)
            </span>
            {extraStoreCount > 0 ? (
              <Button
                size="xs"
                variant={includeExtraStore ? "secondary" : "outline"}
                onClick={() => setIncludeExtraStore((prev) => !prev)}
              >
                {includeExtraStore
                  ? `拡張ストア表示中 (openrouter等 +${extraStoreCount})`
                  : `+ 拡張ストアも表示 (openrouter / zai / radius 等 +${extraStoreCount})`}
              </Button>
            ) : null}
          </div>
          <div className="flex flex-wrap gap-1.5">
            <Button
              size="xs"
              variant={subFilter === "all" ? "secondary" : "ghost-muted"}
              onClick={() => setSubFilter("all")}
            >
              すべて ({baseList.length})
            </Button>
            <Button
              size="xs"
              variant={subFilter === "__pinned" ? "secondary" : "ghost-muted"}
              onClick={() => setSubFilter("__pinned")}
            >
              ★ Piお気に入り ({baseList.filter((e) => e.pinnedInPi).length})
            </Button>
            {subProviders.map(([sub, count]) => (
              <Button
                key={sub}
                size="xs"
                variant={subFilter === sub ? "secondary" : "outline"}
                onClick={() => setSubFilter(sub)}
              >
                <span className="font-mono text-xs">{sub}</span>
                <span className="tabular-nums opacity-70">{count}</span>
              </Button>
            ))}
          </div>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <InputGroup className="min-w-52 flex-1">
          <InputGroupAddon align="inline-start">
            <SearchIcon aria-hidden className="size-3.5 text-muted-foreground" />
          </InputGroupAddon>
          <InputGroupInput
            size="compact"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="opencode-go / opendesign / deepseek / glm / claude で検索…"
            aria-label="使えるモデルを検索"
          />
        </InputGroup>
        <div className="flex flex-wrap gap-1">
          {(
            [
              ["all", "すべて"],
              ["free", "無料 ($0)"],
              ["low", "低コスト"],
              ["medium", "標準"],
              ["high", "高推論"],
            ] as const
          ).map(([value, label]) => (
            <Button
              key={value}
              size="xs"
              variant={tier === value ? "secondary" : "ghost-muted"}
              onClick={() => setTier(value)}
            >
              {label}
            </Button>
          ))}
        </div>
        <Select
          value={providerFilter}
          onValueChange={(value) => {
            if (!value) return;
            setProviderFilter(value);
            setSubFilter("all");
          }}
        >
          <SelectTrigger size="sm" className="w-36">
            <SelectValue>
              {providerFilter === "all" ? "全プロバイダー" : providerFilter}
            </SelectValue>
          </SelectTrigger>
          <SelectPopup>
            <SelectItem value="all">全プロバイダー</SelectItem>
            {providers.map((item) => (
              <SelectItem key={item} value={item}>
                {item}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      </div>

      {installedSdks.length > 0 ? (
        <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
          <span>~/.takt/ に導入済みの管理SDK:</span>
          {installedSdks.map((sdk) => (
            <Badge key={sdk} size="sm" variant="outline">
              {sdk}
            </Badge>
          ))}
          <span className="ml-auto tabular-nums">{visible.length} 件表示</span>
        </p>
      ) : null}

      <ul className="grid gap-2 md:grid-cols-2">
        {visible.slice(0, 200).map((entry) => {
          const costLabel = formatModelCost(entry.inputCost, entry.outputCost);
          const ctxLabel = formatContextWindow(entry.contextWindow);
          return (
            <li
              key={entry.key}
              className="flex flex-col gap-2 rounded-lg border bg-card px-3 py-2.5"
            >
              <div className="flex flex-wrap items-center gap-1.5">
                <CostTierBadge tier={entry.costTier} compact />
                <Badge variant="outline" size="sm">
                  {entry.subProvider ? `pi:${entry.subProvider}` : entry.taktProvider}
                </Badge>
                <code className="min-w-0 flex-1 truncate font-mono text-xs font-medium">
                  {entry.pinnedInPi ? "★ " : ""}
                  {entry.model}
                </code>
                {costLabel ? (
                  <Badge size="sm" variant={costLabel.startsWith("無料") ? "success" : "secondary"}>
                    {costLabel}
                  </Badge>
                ) : null}
              </div>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-2xs text-muted-foreground">
                {ctxLabel ? <span>{ctxLabel} ctx</span> : null}
                <span>{entry.supportsThinking ? "推論対応" : "推論なし"}</span>
                {entry.recommendedEffort ? <span>推奨: {entry.recommendedEffort}</span> : null}
                {entry.quotaHint ? (
                  <span className="font-medium text-foreground/80">{entry.quotaHint}</span>
                ) : null}
                {entry.requiredExtension ? (
                  <span className="font-mono text-3xs">
                    必要拡張: {entry.requiredExtension.replace(/^npm:/u, "")}
                  </span>
                ) : null}
              </div>
              <div className="flex flex-wrap gap-1.5 pt-0.5">
                <Button size="xs" variant="outline" onClick={() => onAddProfileFromModel(entry)}>
                  <PlusIcon />
                  {targetScopeLabel}に追加
                </Button>
                {onApplyToManager && MANAGER_COMPATIBLE_PROVIDERS.has(entry.taktProvider) ? (
                  <Button size="xs" variant="ghost-muted" onClick={() => onApplyToManager(entry)}>
                    <BotIcon />
                    マネージャーに設定
                  </Button>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>
      {visible.length > 200 ? (
        <p className="text-center text-xs text-muted-foreground">
          先頭 200 件を表示しています（全 {visible.length}{" "}
          件）。検索欄やプロバイダーボタンで絞り込んでください。
        </p>
      ) : null}
    </div>
  );
}

function ProfileEditorRow({
  name,
  profile,
  isDefault,
  catalog,
  installedPackages,
  onChange,
  onMakeDefault,
  onDuplicate,
  onDelete,
}: {
  readonly name: string;
  readonly profile: TaktProfile;
  readonly isDefault: boolean;
  readonly catalog: ReadonlyArray<TaktCatalogModel>;
  readonly installedPackages: ReadonlyArray<string>;
  readonly onChange: (next: TaktProfile) => void;
  readonly onMakeDefault: () => void;
  readonly onDuplicate: () => void;
  readonly onDelete: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const provider = profile.provider ?? "pi";
  const model = profile.model ?? "";
  const effort = getProfileEffort(profile);
  const extensions = getProfileExtensions(profile);
  const fastMode = profile.options?.fast_mode === true;
  const tier = model ? inferCostTier(model) : null;

  const update = (patch: {
    readonly provider?: string;
    readonly model?: string;
    readonly effort?: string;
    readonly extensions?: ReadonlyArray<string>;
    readonly fastMode?: boolean;
  }) => {
    onChange(
      buildUpdatedProfile(profile, {
        provider: patch.provider ?? provider,
        model: patch.model ?? model,
        effort: patch.effort ?? effort,
        extensions: patch.extensions ?? extensions,
        fastMode: patch.fastMode ?? fastMode,
      }),
    );
  };

  return (
    <li className="flex flex-col border-b last:border-b-0">
      <div className="flex flex-wrap items-center gap-2 px-3 py-2.5">
        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          aria-expanded={expanded}
          className="flex min-w-0 flex-1 items-center gap-2 rounded text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        >
          {expanded ? (
            <ChevronDownIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          ) : (
            <ChevronRightIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          )}
          <span className="truncate font-mono text-sm font-semibold">{name}</span>
          {isDefault ? (
            <Badge size="sm" variant="info">
              既定
            </Badge>
          ) : null}
          {tier ? <CostTierBadge tier={tier} compact /> : null}
          <Badge size="sm" variant="outline">
            {provider}
          </Badge>
          <span className="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground">
            {model || "（プロバイダー既定）"}
          </span>
        </button>

        {/* Inline 1-click effort adjustment right on the collapsed row */}
        <EffortSegmentedControl
          provider={provider}
          value={effort}
          onChange={(nextEffort) => update({ effort: nextEffort })}
          compact
        />
      </div>

      {expanded ? (
        <div className="flex flex-col gap-3 border-t bg-muted/20 px-4 py-3">
          <div className="grid gap-3 sm:grid-cols-[10rem_minmax(0,1fr)]">
            <label className="flex flex-col gap-1">
              <span className="text-xs text-muted-foreground">プロバイダー</span>
              <Select
                value={provider}
                onValueChange={(next) => {
                  if (!next) return;
                  const spec = effortSpecForProvider(next);
                  const nextEffort =
                    spec && (spec.values.length === 0 || spec.values.includes(effort))
                      ? effort
                      : "";
                  update({ provider: next, effort: nextEffort });
                }}
              >
                <SelectTrigger size="sm">
                  <SelectValue>{provider}</SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  {TAKT_PROVIDERS.map((candidate) => (
                    <SelectItem key={candidate} value={candidate}>
                      {candidate}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </label>

            <div className="flex min-w-0 flex-col gap-1">
              <span className="text-xs text-muted-foreground">モデル</span>
              <TaktModelCombobox
                provider={provider}
                model={model}
                catalog={catalog}
                onPick={(picked) => {
                  const spec = effortSpecForProvider(picked.provider);
                  const nextEffort =
                    picked.recommendedEffort !== undefined &&
                    spec &&
                    (spec.values.length === 0 || spec.values.includes(picked.recommendedEffort))
                      ? picked.recommendedEffort
                      : effort;
                  const nextExtensions =
                    picked.provider === "pi" &&
                    picked.requiredExtension &&
                    !extensions.includes(picked.requiredExtension)
                      ? [...extensions, picked.requiredExtension]
                      : extensions;
                  update({
                    provider: picked.provider,
                    model: picked.model,
                    effort: nextEffort,
                    extensions: nextExtensions,
                  });
                }}
              />
            </div>
          </div>

          <EffortSegmentedControl
            provider={provider}
            value={effort}
            onChange={(nextEffort) => update({ effort: nextEffort })}
          />

          {provider === "codex" ? (
            <label className="flex items-center gap-2 text-xs">
              <Checkbox
                checked={fastMode}
                onCheckedChange={(checked) => update({ fastMode: checked === true })}
              />
              <span>fast_mode を有効にする</span>
            </label>
          ) : null}

          {provider === "pi" ? (
            <PiExtensionsEditor
              extensions={extensions}
              installedPackages={installedPackages}
              onChange={(nextExtensions) => update({ extensions: nextExtensions })}
            />
          ) : null}

          <div className="flex flex-wrap items-center gap-2 pt-1">
            {!isDefault ? (
              <Button size="xs" variant="outline" onClick={onMakeDefault}>
                <CheckIcon />
                既定にする
              </Button>
            ) : null}
            <Button size="xs" variant="outline" onClick={onDuplicate}>
              <CopyIcon />
              複製
            </Button>
            {!isDefault ? (
              <Button size="xs" variant="ghost-muted" onClick={onDelete}>
                <Trash2Icon />
                削除
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}
    </li>
  );
}

const TARGET_KIND_META: ReadonlyArray<{
  readonly kind: TaktTargetKind;
  readonly label: string;
  readonly hint: string;
}> = [
  {
    kind: "steps",
    label: "ステップ指定 (steps)",
    hint: "最優先。`<step>` または `<workflow>/<step>` にピンポイントで割り当てます。",
  },
  {
    kind: "tags",
    label: "タグ指定 (tags)",
    hint: "ワークフローのステップタグ（例: lane-judge / lane-implement / review）ごとに割り当てます。",
  },
  {
    kind: "personas",
    label: "ペルソナ指定 (personas)",
    hint: "役割（coder / reviewer / main-agent など）ごとに割り当てます。",
  },
  {
    kind: "internal_agents",
    label: "内部エージェント (internal_agents)",
    hint: "assistant（マネージャー／対話モード）や selector などの TAKT 内部エージェント。",
  },
];

export function RuntimeWorkbench({
  doc,
  otherScopeDoc,
  scope,
  catalog,
  installedPackages,
  targetSuggestions,
  saveControls,
  onDraftChange,
}: {
  readonly doc: TaktRuntimeDocument;
  readonly otherScopeDoc: TaktRuntimeDocument | null;
  readonly scope: "global" | "project";
  readonly catalog: ReadonlyArray<TaktCatalogModel>;
  readonly installedPackages: ReadonlyArray<string>;
  readonly targetSuggestions: {
    readonly steps: ReadonlyArray<string>;
    readonly tags: ReadonlyArray<string>;
    readonly personas: ReadonlyArray<string>;
  };
  readonly saveControls: RuntimeSaveControls;
  readonly onDraftChange: (next: TaktRuntimeDocument) => void;
}) {
  const [newProfileName, setNewProfileName] = useState("");
  const [addingTargetKind, setAddingTargetKind] = useState<TaktTargetKind | null>(null);
  const [newTargetName, setNewTargetName] = useState("");
  const [newTargetProfile, setNewTargetProfile] = useState("");
  const [addingPool, setAddingPool] = useState(false);
  const [newPoolName, setNewPoolName] = useState("cost-pool");
  const [newPoolCandidates, setNewPoolCandidates] = useState<
    Array<{ readonly id: string; readonly profile: string; readonly tier: TaktPoolTier }>
  >([]);
  const [showRawYaml, setShowRawYaml] = useState(false);
  const [rawDraft, setRawDraft] = useState<string | null>(null);
  const [enablingDirect, setEnablingDirect] = useState(false);

  const profiles = doc.provider?.profiles ?? {};
  const otherProfiles = otherScopeDoc?.provider?.profiles ?? {};
  const allProfileNames = [
    ...new Set([...Object.keys(profiles), ...Object.keys(otherProfiles)]),
  ].toSorted();
  const pools = doc.provider?.auto_routing?.pools ?? {};
  const allPoolNames = [
    ...new Set([
      ...Object.keys(pools),
      ...Object.keys(otherScopeDoc?.provider?.auto_routing?.pools ?? {}),
    ]),
  ].toSorted();
  const defProfile = defaultProfileName(doc.provider) ?? "";
  const issues = validateTaktRuntimeDocument(doc, otherScopeDoc);
  const errors = issues.filter((issue) => issue.severity === "error");
  const warnings = issues.filter((issue) => issue.severity === "warning");

  const generatedYaml = serializeTaktRuntimeYaml(doc);

  const addQuickCostProfile = (preset: "judge-high" | "implement-fast" | "research-web") => {
    const highModel = pickBestCatalogModel(catalog, "high");
    const lowModel =
      pickBestCatalogModel(catalog, "low") ?? pickBestCatalogModel(catalog, "medium");
    const baseName =
      preset === "judge-high"
        ? "judge-high"
        : preset === "implement-fast"
          ? "implement-fast"
          : "research-web";
    let uniqueName = baseName;
    let index = 2;
    while (uniqueName in profiles) {
      uniqueName = `${baseName}-${index}`;
      index += 1;
    }

    const picked = preset === "implement-fast" ? lowModel : highModel;
    const provider = picked?.taktProvider ?? "pi";
    const model = picked?.model ?? "";
    const effort =
      preset === "implement-fast"
        ? picked?.supportsThinking
          ? "low"
          : ""
        : provider === "pi" || provider.startsWith("claude")
          ? "high"
          : provider === "codex"
            ? "high"
            : "";
    const baseExts = installedPackages.filter((pkg) => /(pi-fff|pi-codex-conversion)/u.test(pkg));
    const webExts =
      preset === "research-web"
        ? installedPackages.filter((pkg) => /(pi-web-access|pi-web-kit)/u.test(pkg))
        : [];
    const profile = buildUpdatedProfile(undefined, {
      provider,
      model,
      effort,
      ...(provider === "pi" ? { extensions: [...new Set([...baseExts, ...webExts])] } : {}),
    });
    onDraftChange(upsertRuntimeProfile(doc, uniqueName, profile, { makeDefaultIfMissing: true }));
    toastManager.add({
      type: "success",
      title: `プロファイル「${uniqueName}」を追加しました（未保存）`,
    });
  };

  const addBlankProfile = () => {
    const trimmed = newProfileName.trim();
    if (trimmed === "" || trimmed in profiles) return;
    const picked = pickBestCatalogModel(catalog, "medium") ?? pickBestCatalogModel(catalog, "high");
    const profile = buildUpdatedProfile(undefined, {
      provider: picked?.taktProvider ?? "pi",
      model: picked?.model ?? "",
      effort: picked?.recommendedEffort ?? "",
    });
    onDraftChange(upsertRuntimeProfile(doc, trimmed, profile, { makeDefaultIfMissing: true }));
    setNewProfileName("");
  };

  const handleSave = async () => {
    if (rawDraft !== null) {
      const parsed = parseTaktRuntimeYaml(rawDraft);
      if (parsed._tag === "invalid") {
        toastManager.add({ type: "error", title: parsed.message });
        return;
      }
      const rawIssues = validateTaktRuntimeDocument(parsed.doc, otherScopeDoc).filter(
        (issue) => issue.severity === "error",
      );
      if (rawIssues.length > 0) {
        toastManager.add({
          type: "error",
          title: "検証エラーがあるため保存しませんでした",
          description: rawIssues[0]?.message,
        });
        return;
      }
      const ok = await saveControls.onSave(parsed.doc, rawDraft);
      if (ok) setRawDraft(null);
      return;
    }
    if (errors.length > 0) {
      toastManager.add({
        type: "error",
        title: "検証エラーを解消してから保存してください",
        description: errors[0]?.message,
      });
      return;
    }
    await saveControls.onSave(doc);
  };

  return (
    <div className="flex flex-col gap-5">
      {/* Validation messages */}
      {errors.length > 0 || warnings.length > 0 ? (
        <div className="flex flex-col gap-1.5">
          {errors.map((issue) => (
            <p
              key={`err:${issue.message}`}
              className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/8 px-3 py-2 text-xs text-destructive-foreground"
            >
              <AlertTriangleIcon aria-hidden className="mt-0.5 size-3.5 shrink-0" />
              <span>{issue.message}</span>
            </p>
          ))}
          {warnings.map((issue) => (
            <p
              key={`warn:${issue.message}`}
              className="flex items-start gap-2 rounded-md border border-warning/40 bg-warning/8 px-3 py-2 text-xs text-warning-foreground"
            >
              <AlertTriangleIcon aria-hidden className="mt-0.5 size-3.5 shrink-0" />
              <span>{issue.message}</span>
            </p>
          ))}
        </div>
      ) : null}

      {/* Section 1: Profiles */}
      <section className="flex flex-col gap-3 rounded-lg border bg-card p-4">
        <header className="flex flex-wrap items-center gap-2">
          <div className="min-w-0 flex-1">
            <h2 className="text-sm font-semibold">プロファイル ({Object.keys(profiles).length})</h2>
            <p className="text-xs text-muted-foreground">
              行の右側のボタンから推論レベルを1クリックで変更できます。行を押すとモデルや拡張機能を編集できます。
            </p>
          </div>

          {allProfileNames.length > 0 ? (
            <label className="flex items-center gap-1.5 text-xs">
              <span className="text-muted-foreground">既定:</span>
              <Select
                value={defProfile}
                onValueChange={(next) => {
                  if (next) onDraftChange(setRuntimeDefaultProfile(doc, next));
                }}
              >
                <SelectTrigger size="sm" className="w-40">
                  <SelectValue>{defProfile || "（未設定）"}</SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  {allProfileNames.map((name) => (
                    <SelectItem key={name} value={name}>
                      {name}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </label>
          ) : null}
        </header>

        {/* Quick Cost Preset Creators */}
        <div className="flex flex-wrap items-center gap-1.5 rounded-md border border-dashed bg-muted/20 px-3 py-2">
          <span className="flex items-center gap-1 text-xs font-medium text-muted-foreground">
            <Wand2Icon aria-hidden className="size-3.5" />
            コスパ定番を追加:
          </span>
          <Button size="xs" variant="outline" onClick={() => addQuickCostProfile("judge-high")}>
            <PlusIcon />
            判断・設計（高推論）
          </Button>
          <Button size="xs" variant="outline" onClick={() => addQuickCostProfile("implement-fast")}>
            <PlusIcon />
            実装・修正（低コスト高速）
          </Button>
          <Button size="xs" variant="outline" onClick={() => addQuickCostProfile("research-web")}>
            <PlusIcon />
            Web調査（拡張付き）
          </Button>
          <div className="ml-auto flex items-center gap-1.5">
            <Input
              size="compact"
              font="mono"
              value={newProfileName}
              onChange={(event) => setNewProfileName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  addBlankProfile();
                }
              }}
              placeholder="新規プロファイル名"
              aria-label="新規プロファイル名"
              className="w-36"
            />
            <Button
              size="xs"
              variant="secondary"
              disabled={newProfileName.trim() === "" || newProfileName.trim() in profiles}
              onClick={addBlankProfile}
            >
              <PlusIcon />
              作成
            </Button>
          </div>
        </div>

        {Object.keys(profiles).length === 0 ? (
          <p className="rounded-md border border-dashed px-4 py-6 text-center text-xs text-muted-foreground">
            このスコープ（{saveControls.scopeLabel}
            ）にはプロファイルがまだありません。上の「コスパ定番を追加」からすぐ作れます。
          </p>
        ) : (
          <ul className="overflow-hidden rounded-lg border">
            {Object.entries(profiles).map(([name, profile]) => (
              <ProfileEditorRow
                key={name}
                name={name}
                profile={profile}
                isDefault={name === defProfile}
                catalog={catalog}
                installedPackages={installedPackages}
                onChange={(nextProfile) =>
                  onDraftChange(upsertRuntimeProfile(doc, name, nextProfile))
                }
                onMakeDefault={() => onDraftChange(setRuntimeDefaultProfile(doc, name))}
                onDuplicate={() => {
                  let copy = `${name}-copy`;
                  let counter = 2;
                  while (copy in profiles) {
                    copy = `${name}-copy-${counter}`;
                    counter += 1;
                  }
                  onDraftChange(upsertRuntimeProfile(doc, copy, { ...profile }));
                }}
                onDelete={() => onDraftChange(deleteRuntimeProfile(doc, name))}
              />
            ))}
          </ul>
        )}

        {/* Inherited global profiles shown clearly when editing a project */}
        {scope === "project" && Object.keys(otherProfiles).length > 0 ? (
          <div className="flex flex-col gap-1.5 pt-1">
            <span className="flex items-center gap-1 text-xs font-medium text-muted-foreground">
              <LayersIcon aria-hidden className="size-3.5" />
              全体 (~/.takt/runtime.yaml) から利用可能なプロファイル
            </span>
            <div className="flex flex-wrap gap-1.5">
              {Object.entries(otherProfiles)
                .filter(([name]) => !(name in profiles))
                .map(([name, profile]) => (
                  <div
                    key={name}
                    className="inline-flex items-center gap-1.5 rounded-md border bg-muted/30 px-2.5 py-1 text-xs"
                  >
                    <span className="font-mono font-medium">{name}</span>
                    <span className="font-mono text-2xs text-muted-foreground">
                      {profile.provider} · {profile.model ?? "既定"}
                      {getProfileEffort(profile) ? ` · ${getProfileEffort(profile)}` : ""}
                    </span>
                    <Button
                      size="xs"
                      variant="ghost-muted"
                      onClick={() =>
                        onDraftChange(
                          upsertRuntimeProfile(
                            doc,
                            name,
                            { ...profile },
                            {
                              makeDefaultIfMissing: true,
                            },
                          ),
                        )
                      }
                    >
                      固有にコピー
                    </Button>
                  </div>
                ))}
            </div>
          </div>
        ) : null}
      </section>

      {/* Section 2: Targets */}
      <section className="flex flex-col gap-3 rounded-lg border bg-card p-4">
        <header className="flex flex-col gap-0.5">
          <h2 className="text-sm font-semibold">割り当てルール (targets)</h2>
          <p className="text-xs text-muted-foreground">
            優先順位: <strong>ステップ &gt; タグ &gt; ペルソナ &gt; 既定</strong>。 プロジェクトに
            targets を書くと全体設定の targets を上書きします。
          </p>
        </header>

        <div className="grid gap-3 lg:grid-cols-2">
          {TARGET_KIND_META.map(({ kind, label, hint }) => {
            const entries = Object.entries(doc.provider?.targets?.[kind] ?? {});
            const suggestions =
              kind === "steps"
                ? targetSuggestions.steps
                : kind === "tags"
                  ? targetSuggestions.tags
                  : kind === "personas"
                    ? targetSuggestions.personas
                    : ["assistant", "selector"];
            const unusedSuggestions = suggestions.filter(
              (candidate) => !(candidate in (doc.provider?.targets?.[kind] ?? {})),
            );

            return (
              <div key={kind} className="flex flex-col gap-2 rounded-md border p-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="text-xs font-semibold">{label}</h3>
                    <p className="text-2xs text-muted-foreground">{hint}</p>
                  </div>
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={allProfileNames.length === 0}
                    onClick={() => {
                      setAddingTargetKind(addingTargetKind === kind ? null : kind);
                      setNewTargetName(unusedSuggestions[0] ?? "");
                      setNewTargetProfile(allProfileNames[0] ?? "");
                    }}
                  >
                    <PlusIcon />
                    追加
                  </Button>
                </div>

                {addingTargetKind === kind ? (
                  <div className="flex flex-wrap items-center gap-1.5 rounded border bg-muted/30 p-2">
                    <Input
                      size="compact"
                      font="mono"
                      value={newTargetName}
                      onChange={(event) => setNewTargetName(event.target.value)}
                      placeholder="対象名"
                      aria-label={`${label} の対象名`}
                      className="min-w-32 flex-1"
                    />
                    <Select
                      value={newTargetProfile}
                      onValueChange={(value) => value && setNewTargetProfile(value)}
                    >
                      <SelectTrigger size="sm" className="w-36">
                        <SelectValue>{newTargetProfile || "プロファイル選択"}</SelectValue>
                      </SelectTrigger>
                      <SelectPopup>
                        {allProfileNames.map((pName) => (
                          <SelectItem key={pName} value={pName}>
                            {pName}
                          </SelectItem>
                        ))}
                        {kind !== "internal_agents"
                          ? allPoolNames.map((poolName) => (
                              <SelectItem key={`pool:${poolName}`} value={`pool:${poolName}`}>
                                pool: {poolName}
                              </SelectItem>
                            ))
                          : null}
                      </SelectPopup>
                    </Select>
                    <Button
                      size="xs"
                      disabled={newTargetName.trim() === "" || newTargetProfile === ""}
                      onClick={() => {
                        const assignment: TaktAssignment = newTargetProfile.startsWith("pool:")
                          ? { pool: newTargetProfile.slice("pool:".length) }
                          : { profile: newTargetProfile };
                        onDraftChange(setRuntimeTarget(doc, kind, newTargetName, assignment));
                        setAddingTargetKind(null);
                        setNewTargetName("");
                      }}
                    >
                      追加
                    </Button>
                    {unusedSuggestions.length > 0 ? (
                      <div className="flex w-full flex-wrap gap-1 pt-1">
                        {unusedSuggestions.slice(0, 8).map((candidate) => (
                          <Button
                            key={candidate}
                            size="xs"
                            variant="ghost-muted"
                            onClick={() => setNewTargetName(candidate)}
                          >
                            {candidate}
                          </Button>
                        ))}
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {entries.length === 0 ? (
                  <p className="py-2 text-center text-2xs text-muted-foreground">
                    割り当てなし（既定を使用）
                  </p>
                ) : (
                  <ul className="divide-y">
                    {entries.map(([targetName, assignment]) => {
                      const currentValue = assignment.pool
                        ? `pool:${assignment.pool}`
                        : (assignment.profile ?? "");
                      return (
                        <li
                          key={targetName}
                          className="flex flex-wrap items-center gap-2 py-1.5 text-xs"
                        >
                          <code className="min-w-0 flex-1 truncate font-mono font-medium">
                            {targetName}
                          </code>
                          {assignment.ladder ? (
                            <Badge size="sm" variant="secondary">
                              ladder: {assignment.ladder.join(" → ")}
                            </Badge>
                          ) : (
                            <Select
                              value={currentValue}
                              onValueChange={(next) => {
                                if (!next) return;
                                const nextAssignment: TaktAssignment = next.startsWith("pool:")
                                  ? { pool: next.slice("pool:".length) }
                                  : { profile: next };
                                onDraftChange(
                                  setRuntimeTarget(doc, kind, targetName, nextAssignment),
                                );
                              }}
                            >
                              <SelectTrigger size="sm" className="w-40">
                                <SelectValue>{currentValue}</SelectValue>
                              </SelectTrigger>
                              <SelectPopup>
                                {allProfileNames.map((pName) => (
                                  <SelectItem key={pName} value={pName}>
                                    {pName}
                                  </SelectItem>
                                ))}
                                {kind !== "internal_agents"
                                  ? allPoolNames.map((poolName) => (
                                      <SelectItem
                                        key={`pool:${poolName}`}
                                        value={`pool:${poolName}`}
                                      >
                                        pool: {poolName}
                                      </SelectItem>
                                    ))
                                  : null}
                              </SelectPopup>
                            </Select>
                          )}
                          <Button
                            size="icon-xs"
                            variant="ghost-muted"
                            aria-label={`${targetName} の割り当てを削除`}
                            onClick={() =>
                              onDraftChange(deleteRuntimeTarget(doc, kind, targetName))
                            }
                          >
                            <Trash2Icon />
                          </Button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Section 3: Auto-routing (cost / balanced / performance) */}
      <section className="flex flex-col gap-3 rounded-lg border bg-card p-4">
        <header className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold">コスパ自動ルーティング (auto_routing)</h2>
            <p className="text-xs text-muted-foreground">
              工程の難しさに応じてプール内の low / medium / high モデルを自動選択します。
            </p>
          </div>
          <Button
            size="xs"
            variant="outline"
            disabled={allProfileNames.length === 0}
            onClick={() => {
              setAddingPool((prev) => !prev);
              if (!addingPool) {
                setNewPoolCandidates(
                  allProfileNames.slice(0, 2).map((pName, idx) => ({
                    id: `seed-${pName}-${idx}`,
                    profile: pName,
                    tier: idx === 0 ? "high" : "low",
                  })),
                );
              }
            }}
          >
            <PlusIcon />
            プールを追加
          </Button>
        </header>

        <div className="flex flex-wrap items-center gap-4">
          <div className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground">方針:</span>
            <div className="inline-flex rounded-md border bg-muted/40 p-0.5">
              {(
                [
                  [null, "未設定"],
                  ["cost", "cost（コスパ重視）"],
                  ["balanced", "balanced"],
                  ["performance", "performance（品質重視）"],
                ] as ReadonlyArray<readonly [TaktAutoRoutingStrategy | null, string]>
              ).map(([strategyValue, label]) => {
                const active = (doc.provider?.auto_routing?.strategy ?? null) === strategyValue;
                return (
                  <button
                    key={label}
                    type="button"
                    aria-pressed={active}
                    onClick={() =>
                      onDraftChange(setRuntimeAutoRouting(doc, { strategy: strategyValue }))
                    }
                    className={cn(
                      "rounded px-2 py-0.5 text-xs outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                      active
                        ? "bg-primary font-medium text-primary-foreground"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </div>

          <label className="flex items-center gap-1.5 text-xs">
            <span className="text-muted-foreground">難易度判定用 (router_profile):</span>
            <Select
              value={doc.provider?.auto_routing?.router_profile ?? "__none"}
              onValueChange={(next) =>
                onDraftChange(
                  setRuntimeAutoRouting(doc, {
                    routerProfile: !next || next === "__none" ? null : next,
                  }),
                )
              }
            >
              <SelectTrigger size="sm" className="w-40">
                <SelectValue>
                  {doc.provider?.auto_routing?.router_profile ?? "（未設定）"}
                </SelectValue>
              </SelectTrigger>
              <SelectPopup>
                <SelectItem value="__none">（未設定）</SelectItem>
                {allProfileNames.map((pName) => (
                  <SelectItem key={pName} value={pName}>
                    {pName}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </label>
        </div>

        {addingPool ? (
          <div className="flex flex-col gap-2 rounded-md border bg-muted/20 p-3">
            <div className="flex flex-wrap items-center gap-2">
              <Input
                size="compact"
                font="mono"
                value={newPoolName}
                onChange={(event) => setNewPoolName(event.target.value)}
                placeholder="プール名（例: cost-pool）"
                className="w-44"
              />
              <Button
                size="xs"
                variant="outline"
                onClick={() =>
                  setNewPoolCandidates((prev) => [
                    ...prev,
                    {
                      id: `cand-${Date.now()}-${prev.length}`,
                      profile: allProfileNames[0] ?? "",
                      tier: "medium",
                    },
                  ])
                }
              >
                <PlusIcon />
                候補を追加
              </Button>
            </div>
            <ul className="space-y-1.5">
              {newPoolCandidates.map((candidate) => (
                <li key={candidate.id} className="flex flex-wrap items-center gap-2">
                  <Select
                    value={candidate.profile}
                    onValueChange={(val) =>
                      val &&
                      setNewPoolCandidates((prev) =>
                        prev.map((item) =>
                          item.id === candidate.id ? { ...item, profile: val } : item,
                        ),
                      )
                    }
                  >
                    <SelectTrigger size="sm" className="w-44">
                      <SelectValue>{candidate.profile}</SelectValue>
                    </SelectTrigger>
                    <SelectPopup>
                      {allProfileNames.map((pName) => (
                        <SelectItem key={pName} value={pName}>
                          {pName}
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                  <Select
                    value={candidate.tier}
                    onValueChange={(val) =>
                      (val === "low" || val === "medium" || val === "high") &&
                      setNewPoolCandidates((prev) =>
                        prev.map((item) =>
                          item.id === candidate.id ? { ...item, tier: val } : item,
                        ),
                      )
                    }
                  >
                    <SelectTrigger size="sm" className="w-28">
                      <SelectValue>{candidate.tier}</SelectValue>
                    </SelectTrigger>
                    <SelectPopup>
                      <SelectItem value="high">high</SelectItem>
                      <SelectItem value="medium">medium</SelectItem>
                      <SelectItem value="low">low</SelectItem>
                    </SelectPopup>
                  </Select>
                  <Button
                    size="icon-xs"
                    variant="ghost-muted"
                    onClick={() =>
                      setNewPoolCandidates((prev) =>
                        prev.filter((item) => item.id !== candidate.id),
                      )
                    }
                  >
                    <Trash2Icon />
                  </Button>
                </li>
              ))}
            </ul>
            <div className="flex gap-2">
              <Button
                size="xs"
                disabled={
                  newPoolName.trim() === "" ||
                  newPoolCandidates.length === 0 ||
                  newPoolCandidates.some((c) => c.profile === "")
                }
                onClick={() => {
                  const fallback = newPoolCandidates[0]?.profile;
                  onDraftChange(
                    upsertRuntimePool(doc, newPoolName, {
                      candidates: newPoolCandidates.map(({ profile: p, tier: t }) => ({
                        profile: p,
                        tier: t,
                      })),
                      ...(fallback !== undefined ? { fallback_profile: fallback } : {}),
                    }),
                  );
                  setAddingPool(false);
                }}
              >
                プールを登録
              </Button>
              <Button size="xs" variant="ghost-muted" onClick={() => setAddingPool(false)}>
                キャンセル
              </Button>
            </div>
          </div>
        ) : null}

        {Object.keys(pools).length > 0 ? (
          <ul className="space-y-1.5">
            {Object.entries(pools).map(([poolName, pool]) => (
              <li
                key={poolName}
                className="flex flex-wrap items-center gap-2 rounded-md border px-3 py-2 text-xs"
              >
                <ShuffleIcon aria-hidden className="size-3.5 text-primary" />
                <code className="font-mono font-semibold">{poolName}</code>
                <span className="min-w-0 flex-1 text-muted-foreground">
                  {pool.candidates
                    .map((c) => `${c.profile}${c.tier ? `(${c.tier})` : ""}`)
                    .join(" · ")}
                </span>
                {pool.fallback_profile ? (
                  <Badge size="sm" variant="outline">
                    fallback: {pool.fallback_profile}
                  </Badge>
                ) : null}
                <Button
                  size="icon-xs"
                  variant="ghost-muted"
                  aria-label={`プール ${poolName} を削除`}
                  onClick={() => onDraftChange(deleteRuntimePool(doc, poolName))}
                >
                  <Trash2Icon />
                </Button>
              </li>
            ))}
          </ul>
        ) : null}
      </section>

      {/* Section 4: Raw YAML Preview & Direct Save Bar */}
      <section className="flex flex-col gap-3 rounded-lg border bg-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setShowRawYaml((prev) => !prev)}
            className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          >
            {showRawYaml ? (
              <ChevronDownIcon aria-hidden className="size-3.5" />
            ) : (
              <ChevronRightIcon aria-hidden className="size-3.5" />
            )}
            runtime.yaml の内容を確認・直接編集 ({saveControls.targetPathDisplay})
          </button>

          <div className="flex flex-wrap items-center gap-2">
            {saveControls.canWriteDirectly ? (
              <Button
                size="sm"
                disabled={saveControls.saving || (rawDraft === null && errors.length > 0)}
                onClick={() => void handleSave()}
              >
                <SaveIcon />
                {saveControls.saving
                  ? "保存中…"
                  : `${saveControls.scopeLabel} の runtime.yaml を保存`}
              </Button>
            ) : (
              <>
                {saveControls.onEnableDirectWrite ? (
                  <Button
                    size="sm"
                    disabled={enablingDirect}
                    onClick={() => {
                      setEnablingDirect(true);
                      void saveControls
                        .onEnableDirectWrite?.()
                        .finally(() => setEnablingDirect(false));
                    }}
                  >
                    <FolderKeyIcon />
                    {enablingDirect ? "登録中…" : "~/.takt 直接保存を有効化"}
                  </Button>
                ) : null}
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    copyText(rawDraft ?? generatedYaml, "runtime.yaml をコピーしました")
                  }
                >
                  <CopyIcon />
                  YAMLコピー
                </Button>
                <Button
                  size="xs"
                  variant="ghost-muted"
                  onClick={() =>
                    copyText(
                      buildPowerShellWriteCommand(
                        saveControls.targetPathDisplay,
                        rawDraft ?? generatedYaml,
                      ),
                      "PowerShell 保存コマンドをコピーしました",
                    )
                  }
                >
                  保存コマンド
                </Button>
              </>
            )}
          </div>
        </div>

        {showRawYaml ? (
          <div className="flex flex-col gap-2">
            <textarea
              rows={14}
              value={rawDraft ?? generatedYaml}
              onChange={(event) => setRawDraft(event.target.value)}
              aria-label="runtime.yaml"
              className="w-full rounded-lg border border-input bg-background p-3 font-mono text-xs leading-relaxed outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
            />
            {rawDraft !== null ? (
              <div className="flex items-center gap-2">
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => {
                    const parsed = parseTaktRuntimeYaml(rawDraft);
                    if (parsed._tag === "invalid") {
                      toastManager.add({ type: "error", title: parsed.message });
                      return;
                    }
                    onDraftChange(parsed.doc);
                    setRawDraft(null);
                    toastManager.add({
                      type: "success",
                      title: "YAML の変更をフォームに反映しました",
                    });
                  }}
                >
                  フォームへ反映
                </Button>
                <Button size="xs" variant="ghost-muted" onClick={() => setRawDraft(null)}>
                  手動編集を破棄
                </Button>
              </div>
            ) : null}
          </div>
        ) : null}
      </section>
    </div>
  );
}
