/* oxlint-disable t3code/no-untranslated-copy -- personal Japanese custom-ui TAKT studio */
import {
  AlertTriangleIcon,
  ArrowRightIcon,
  BrainIcon,
  CheckIcon,
  CopyPlusIcon,
  EyeIcon,
  PencilIcon,
  PlayIcon,
  PlusIcon,
  RotateCcwIcon,
  SaveIcon,
  Wand2Icon,
  WorkflowIcon,
  ZapIcon,
} from "lucide-react";
import { useState } from "react";

import { cn } from "~/lib/utils";

import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../ui/empty";
import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { toastManager } from "../ui/toast";
import { inferCostTier, type TaktCatalogModel } from "./taktCatalog";
import { CostTierBadge, EffortSegmentedControl, TaktModelCombobox } from "./TaktModelPicker";
import {
  buildUpdatedProfile,
  deleteRuntimeTarget,
  getProfileEffort,
  mergeRuntimeLayers,
  resolveStepRouting,
  setRuntimeTarget,
  upsertRuntimeProfile,
  validateTaktRuntimeDocument,
  type TaktRuntimeDocument,
} from "./taktRuntime";
import {
  buildCostWorkflowYaml,
  COST_WORKFLOW_BLUEPRINTS,
  flattenWorkflowSteps,
  sanitizeWorkflowSlug,
  type CostWorkflowBlueprintId,
  type TaktWorkflowDefinition,
} from "./taktWorkflow";

function originBadgeText(origin: ReturnType<typeof resolveStepRouting>["origin"]): string {
  switch (origin.kind) {
    case "step":
      return `ステップ指定 (${origin.key})`;
    case "tag":
      return `タグ (${origin.key})`;
    case "persona":
      return `ペルソナ (${origin.key})`;
    case "default":
      return origin.scope === "project" ? "プロジェクト既定" : "全体既定";
    case "unset":
      return "未設定";
  }
}

function CostWorkflowBuilder({
  projectDoc,
  globalDoc,
  catalog,
  saving,
  onCreate,
  onCancel,
}: {
  readonly projectDoc: TaktRuntimeDocument;
  readonly globalDoc: TaktRuntimeDocument;
  readonly catalog: ReadonlyArray<TaktCatalogModel>;
  readonly saving: boolean;
  readonly onCreate: (input: {
    readonly slug: string;
    readonly workflowYaml: string;
    readonly nextProjectDoc: TaktRuntimeDocument;
  }) => Promise<boolean>;
  readonly onCancel: () => void;
}) {
  const [blueprintId, setBlueprintId] = useState<CostWorkflowBlueprintId>("two-tier-dev");
  const blueprint =
    COST_WORKFLOW_BLUEPRINTS.find((entry) => entry.id === blueprintId) ??
    COST_WORKFLOW_BLUEPRINTS[0]!;
  const [slug, setSlug] = useState(blueprint.defaultSlug);
  const [description, setDescription] = useState(blueprint.summary);

  const highPick = catalog.find((m) => m.authReady && m.costTier === "high") ?? catalog[0] ?? null;
  const lowPick =
    catalog.find((m) => m.authReady && m.costTier === "low") ??
    catalog.find((m) => m.authReady && m.costTier === "medium") ??
    highPick;

  const [judgeProvider, setJudgeProvider] = useState(highPick?.taktProvider ?? "pi");
  const [judgeModel, setJudgeModel] = useState(highPick?.model ?? "");
  const [judgeEffort, setJudgeEffort] = useState(highPick?.recommendedEffort || "high");
  const [judgeReqExt, setJudgeReqExt] = useState<string | null>(
    highPick?.requiredExtension ?? null,
  );

  const [implProvider, setImplProvider] = useState(lowPick?.taktProvider ?? "pi");
  const [implModel, setImplModel] = useState(lowPick?.model ?? "");
  const [implEffort, setImplEffort] = useState(lowPick?.supportsThinking ? "low" : "");
  const [implReqExt, setImplReqExt] = useState<string | null>(lowPick?.requiredExtension ?? null);

  const merged = mergeRuntimeLayers(globalDoc, projectDoc);
  const existingProfiles = merged.profiles ?? {};
  const cleanSlug = sanitizeWorkflowSlug(slug);

  const handleSubmit = async () => {
    if (cleanSlug === "") {
      toastManager.add({
        type: "error",
        title: "ワークフロー名（英数字とハイフン）を入力してください",
      });
      return;
    }
    const judgeProfileName =
      "lane-judge-high" in existingProfiles ? "lane-judge-high" : "lane-judge-high";
    const implProfileName = "lane-implement-cost";

    let nextDoc = upsertRuntimeProfile(
      projectDoc,
      judgeProfileName,
      buildUpdatedProfile(projectDoc.provider?.profiles?.[judgeProfileName], {
        provider: judgeProvider,
        model: judgeModel,
        effort: judgeEffort,
        ...(judgeProvider === "pi" && judgeReqExt ? { extensions: [judgeReqExt] } : {}),
      }),
      { makeDefaultIfMissing: true },
    );
    nextDoc = upsertRuntimeProfile(
      nextDoc,
      implProfileName,
      buildUpdatedProfile(nextDoc.provider?.profiles?.[implProfileName], {
        provider: implProvider,
        model: implModel,
        effort: implEffort,
        ...(implProvider === "pi" && implReqExt ? { extensions: [implReqExt] } : {}),
      }),
    );
    nextDoc = setRuntimeTarget(nextDoc, "tags", "lane-judge", { profile: judgeProfileName });
    nextDoc = setRuntimeTarget(nextDoc, "tags", "lane-implement", { profile: implProfileName });
    if (blueprint.steps.some((step) => step.tag === "lane-research")) {
      nextDoc = setRuntimeTarget(nextDoc, "tags", "lane-research", { profile: judgeProfileName });
    }

    const workflowYaml = buildCostWorkflowYaml({
      slug: cleanSlug,
      description,
      blueprintId,
    });

    const ok = await onCreate({ slug: cleanSlug, workflowYaml, nextProjectDoc: nextDoc });
    if (ok) onCancel();
  };

  return (
    <section className="flex flex-col gap-4 rounded-lg border border-primary/30 bg-card p-4">
      <header className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Wand2Icon aria-hidden className="size-4 text-primary" />
          <h2 className="text-sm font-semibold">コスパ最適化ワークフローを作成</h2>
        </div>
        <Button size="xs" variant="ghost-muted" onClick={onCancel}>
          閉じる
        </Button>
      </header>

      <div className="grid gap-2 sm:grid-cols-3">
        {COST_WORKFLOW_BLUEPRINTS.map((item) => {
          const active = item.id === blueprintId;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setBlueprintId(item.id);
                setSlug(item.defaultSlug);
                setDescription(item.summary);
              }}
              className={cn(
                "flex flex-col gap-1 rounded-lg border p-3 text-left outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                active && "border-primary bg-primary/5",
              )}
            >
              <span className="text-xs font-semibold">{item.title}</span>
              <span className="text-2xs text-muted-foreground">{item.summary}</span>
              <span className="mt-1 flex flex-wrap gap-1">
                {item.steps.map((step) => (
                  <Badge key={step.name} size="sm" variant={step.readonly ? "info" : "success"}>
                    {step.name}
                  </Badge>
                ))}
              </span>
            </button>
          );
        })}
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1">
          <span className="text-xs text-muted-foreground">
            ワークフロー名（.takt/workflows/{cleanSlug || "..."}.yaml）
          </span>
          <Input
            size="compact"
            font="mono"
            value={slug}
            onChange={(event) => setSlug(event.target.value)}
            placeholder="cost-optimized-dev"
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs text-muted-foreground">説明</span>
          <Input
            size="compact"
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
        </label>
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        <div className="flex flex-col gap-2 rounded-md border bg-muted/20 p-3">
          <div className="flex items-center gap-1.5 text-xs font-semibold">
            <BrainIcon aria-hidden className="size-3.5 text-info-foreground" />
            判断・設計・レビュー用 (lane-judge)
          </div>
          <TaktModelCombobox
            provider={judgeProvider}
            model={judgeModel}
            catalog={catalog}
            onPick={(picked) => {
              setJudgeProvider(picked.provider);
              setJudgeModel(picked.model);
              setJudgeReqExt(picked.requiredExtension ?? null);
              if (picked.recommendedEffort !== undefined) setJudgeEffort(picked.recommendedEffort);
            }}
          />
          <EffortSegmentedControl
            provider={judgeProvider}
            value={judgeEffort}
            onChange={setJudgeEffort}
            compact
          />
        </div>

        <div className="flex flex-col gap-2 rounded-md border bg-muted/20 p-3">
          <div className="flex items-center gap-1.5 text-xs font-semibold">
            <ZapIcon aria-hidden className="size-3.5 text-success-foreground" />
            実装・修正・テスト用 (lane-implement)
          </div>
          <TaktModelCombobox
            provider={implProvider}
            model={implModel}
            catalog={catalog}
            onPick={(picked) => {
              setImplProvider(picked.provider);
              setImplModel(picked.model);
              setImplReqExt(picked.requiredExtension ?? null);
              setImplEffort(picked.recommendedEffort ?? "");
            }}
          />
          <EffortSegmentedControl
            provider={implProvider}
            value={implEffort}
            onChange={setImplEffort}
            compact
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
        <p className="text-2xs text-muted-foreground">
          モデルはワークフロー YAML に直書きせず、.takt/runtime.yaml の tags へ分離して保存します。
        </p>
        <div className="flex gap-2">
          <Button size="sm" variant="ghost-muted" onClick={onCancel}>
            キャンセル
          </Button>
          <Button
            size="sm"
            disabled={saving || cleanSlug === ""}
            onClick={() => void handleSubmit()}
          >
            <SaveIcon />
            {saving ? "作成中…" : "ワークフローと配分を保存"}
          </Button>
        </div>
      </div>
    </section>
  );
}

export function TaktWorkflowStudio({
  workflows,
  globalDoc,
  projectDoc,
  dirty,
  saving,
  catalog,
  onChangeProjectDoc,
  onSaveProjectDoc,
  onResetProjectDoc,
  onCreateWorkflow,
  onAskTakt,
}: {
  readonly workflows: ReadonlyArray<TaktWorkflowDefinition>;
  readonly globalDoc: TaktRuntimeDocument;
  readonly projectDoc: TaktRuntimeDocument;
  readonly dirty: boolean;
  readonly saving: boolean;
  readonly catalog: ReadonlyArray<TaktCatalogModel>;
  readonly onChangeProjectDoc: (next: TaktRuntimeDocument) => void;
  readonly onSaveProjectDoc: () => Promise<boolean>;
  readonly onResetProjectDoc: () => void;
  readonly onCreateWorkflow: (input: {
    readonly slug: string;
    readonly workflowYaml: string;
    readonly nextProjectDoc: TaktRuntimeDocument;
  }) => Promise<boolean>;
  readonly onAskTakt: (prompt: string) => void;
}) {
  const [selectedName, setSelectedName] = useState<string | null>(workflows[0]?.name ?? null);
  const [creating, setCreating] = useState(false);

  const selected = workflows.find((wf) => wf.name === selectedName) ?? workflows[0] ?? null;

  const merged = mergeRuntimeLayers(globalDoc, projectDoc);
  const allProfiles = merged.profiles ?? {};
  const allProfileNames = Object.keys(allProfiles).toSorted();
  const projectProfiles = projectDoc.provider?.profiles ?? {};

  // Pick smart default profiles for the 1-click cost optimizer bar.
  const guessProfileByTier = (preferred: "high" | "low"): string => {
    const entries = Object.entries(allProfiles);
    const match = entries.find(([, profile]) => {
      const tier = profile.model ? inferCostTier(profile.model) : "medium";
      return preferred === "high" ? tier === "high" : tier === "low" || tier === "medium";
    });
    return match?.[0] ?? entries[0]?.[0] ?? "";
  };

  const [optJudgeProfile, setOptJudgeProfile] = useState<string>(() => guessProfileByTier("high"));
  const [optImplProfile, setOptImplProfile] = useState<string>(() => guessProfileByTier("low"));

  const effectiveJudgeProfile =
    optJudgeProfile && optJudgeProfile in allProfiles
      ? optJudgeProfile
      : guessProfileByTier("high");
  const effectiveImplProfile =
    optImplProfile && optImplProfile in allProfiles ? optImplProfile : guessProfileByTier("low");

  const flatSteps = selected ? flattenWorkflowSteps(selected.steps) : [];
  const stepRoutings = flatSteps.map(({ step, parentName }) => ({
    step,
    parentName,
    routing: resolveStepRouting({
      workflowName: selected?.name ?? "",
      stepName: step.name,
      persona: step.persona,
      tags: step.tags,
      globalDoc,
      projectDoc,
    }),
  }));

  // Count how many steps share each profile so inline effort edits warn clearly.
  const profileUsageCounts = new Map<string, number>();
  for (const row of stepRoutings) {
    if (row.routing.profileName) {
      profileUsageCounts.set(
        row.routing.profileName,
        (profileUsageCounts.get(row.routing.profileName) ?? 0) + 1,
      );
    }
  }

  const tierSummary = { high: 0, medium: 0, low: 0 };
  for (const row of stepRoutings) {
    const t = row.routing.model ? inferCostTier(row.routing.model) : "medium";
    tierSummary[t] += 1;
  }

  const applyAutoCostSplit = () => {
    if (!selected || !effectiveJudgeProfile || !effectiveImplProfile) return;
    let next = projectDoc;
    // Ensure project layer has defaults if it's about to write targets.
    if (!next.provider?.defaults) {
      const baseDefault = globalDoc.provider?.defaults?.profile ?? effectiveJudgeProfile;
      next = upsertRuntimeProfile(
        next,
        effectiveJudgeProfile,
        allProfiles[effectiveJudgeProfile]!,
        { makeDefaultIfMissing: true },
      );
      if (baseDefault in allProfiles && !next.provider?.defaults) {
        next = upsertRuntimeProfile(next, baseDefault, allProfiles[baseDefault]!, {
          makeDefaultIfMissing: true,
        });
      }
    }
    for (const { step } of flatSteps) {
      const targetProfile =
        step.roleClass === "implementation" ? effectiveImplProfile : effectiveJudgeProfile;
      next = setRuntimeTarget(next, "steps", step.name, { profile: targetProfile });
    }
    onChangeProjectDoc(next);
    toastManager.add({
      type: "success",
      title: `「${selected.name}」の ${flatSteps.length} ステップをコスパ2層に配分しました（未保存）`,
    });
  };

  const assignStepProfile = (stepName: string, nextProfileName: string) => {
    if (nextProfileName === "__inherit") {
      let next = deleteRuntimeTarget(projectDoc, "steps", stepName);
      if (selected) {
        next = deleteRuntimeTarget(next, "steps", `${selected.name}/${stepName}`);
      }
      onChangeProjectDoc(next);
      return;
    }
    let next = projectDoc;
    if (!next.provider?.defaults) {
      const seedProfile = allProfiles[nextProfileName];
      if (seedProfile) {
        next = upsertRuntimeProfile(next, nextProfileName, seedProfile, {
          makeDefaultIfMissing: true,
        });
      }
    }
    next = setRuntimeTarget(next, "steps", stepName, { profile: nextProfileName });
    onChangeProjectDoc(next);
  };

  const updateProfileInline = (
    profileName: string,
    patch: {
      readonly provider?: string;
      readonly model?: string;
      readonly effort?: string;
      readonly requiredExtension?: string | null;
    },
  ) => {
    const base = projectProfiles[profileName] ?? allProfiles[profileName];
    if (!base) return;
    const nextProvider = patch.provider ?? base.provider ?? "pi";
    const existingExts = Array.isArray(base.options?.extensions)
      ? base.options.extensions.filter((item): item is string => typeof item === "string")
      : [];
    const nextExts =
      nextProvider === "pi" &&
      patch.requiredExtension &&
      !existingExts.includes(patch.requiredExtension)
        ? [...existingExts, patch.requiredExtension]
        : existingExts;
    const updated = buildUpdatedProfile(base, {
      provider: nextProvider,
      model: patch.model ?? base.model ?? "",
      effort: patch.effort ?? getProfileEffort(base),
      ...(nextProvider === "pi" ? { extensions: nextExts } : {}),
    });
    onChangeProjectDoc(
      upsertRuntimeProfile(projectDoc, profileName, updated, { makeDefaultIfMissing: true }),
    );
  };

  const forkStepProfile = (stepName: string, sourceProfileName: string) => {
    const base = allProfiles[sourceProfileName];
    if (!base) return;
    let forkedName = `${stepName}-profile`;
    let idx = 2;
    while (forkedName in allProfiles) {
      forkedName = `${stepName}-profile-${idx}`;
      idx += 1;
    }
    let next = upsertRuntimeProfile(
      projectDoc,
      forkedName,
      { ...base },
      {
        makeDefaultIfMissing: true,
      },
    );
    next = setRuntimeTarget(next, "steps", stepName, { profile: forkedName });
    onChangeProjectDoc(next);
    toastManager.add({
      type: "success",
      title: `ステップ「${stepName}」専用プロファイル「${forkedName}」を分岐しました`,
    });
  };

  const validationErrors = validateTaktRuntimeDocument(projectDoc, globalDoc).filter(
    (issue) => issue.severity === "error",
  );

  return (
    <div className="flex flex-col gap-4">
      {/* Unsaved runtime routing banner */}
      {dirty ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-primary/40 bg-primary/6 px-3.5 py-2.5">
          <div className="flex min-w-0 items-center gap-2 text-xs">
            <SaveIcon aria-hidden className="size-4 shrink-0 text-primary" />
            <span className="font-medium">
              モデル・推論レベルの変更が未保存です（保存時に .takt/runtime.yaml.bak を作成します）
            </span>
          </div>
          <div className="flex items-center gap-2">
            <Button size="xs" variant="ghost-muted" onClick={onResetProjectDoc}>
              <RotateCcwIcon />
              元に戻す
            </Button>
            <Button
              size="sm"
              disabled={saving || validationErrors.length > 0}
              onClick={() => void onSaveProjectDoc()}
            >
              <SaveIcon />
              {saving ? "保存中…" : ".takt/runtime.yaml に保存"}
            </Button>
          </div>
        </div>
      ) : null}

      {validationErrors.length > 0 ? (
        <p className="flex items-center gap-2 rounded-md border border-destructive/40 bg-destructive/8 px-3 py-2 text-xs text-destructive-foreground">
          <AlertTriangleIcon aria-hidden className="size-3.5 shrink-0" />
          {validationErrors[0]?.message}
        </p>
      ) : null}

      {creating ? (
        <CostWorkflowBuilder
          projectDoc={projectDoc}
          globalDoc={globalDoc}
          catalog={catalog}
          saving={saving}
          onCreate={onCreateWorkflow}
          onCancel={() => setCreating(false)}
        />
      ) : null}

      {workflows.length === 0 && !creating ? (
        <div className="flex flex-col items-center gap-3 py-6">
          <Empty size="compact">
            <EmptyHeader>
              <EmptyTitle>このプロジェクト固有のワークフローはまだありません</EmptyTitle>
              <EmptyDescription>
                コスパ2層構成（計画・レビュー=高推論 /
                実装・修正=低コスト）のワークフローをここから直接作成できます。
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
          <Button size="sm" onClick={() => setCreating(true)}>
            <PlusIcon />
            コスパワークフローを作成
          </Button>
        </div>
      ) : workflows.length > 0 ? (
        <div className="grid gap-4 lg:grid-cols-[16rem_minmax(0,1fr)]">
          {/* Left list of project workflows */}
          <aside className="flex flex-col gap-2">
            <Button
              size="sm"
              variant={creating ? "secondary" : "outline"}
              onClick={() => setCreating((prev) => !prev)}
            >
              <PlusIcon />
              コスパワークフロー作成
            </Button>
            <ul className="flex flex-col gap-1 rounded-lg border p-1">
              {workflows.map((workflow) => {
                const active = selected?.name === workflow.name;
                return (
                  <li key={workflow.relativePath}>
                    <button
                      type="button"
                      onClick={() => setSelectedName(workflow.name)}
                      aria-pressed={active}
                      className={cn(
                        "flex w-full flex-col gap-1 rounded-md px-2.5 py-2 text-left outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                        active && "bg-accent",
                      )}
                    >
                      <span className="flex items-center gap-1.5">
                        <WorkflowIcon
                          aria-hidden
                          className="size-3.5 shrink-0 text-muted-foreground"
                        />
                        <span className="min-w-0 flex-1 truncate font-mono text-xs font-medium">
                          {workflow.name}
                        </span>
                        <span className="shrink-0 text-2xs text-muted-foreground tabular-nums">
                          {workflow.steps.length}
                        </span>
                      </span>
                      {workflow.description ? (
                        <span className="line-clamp-2 text-2xs text-muted-foreground">
                          {workflow.description}
                        </span>
                      ) : null}
                    </button>
                  </li>
                );
              })}
            </ul>
          </aside>

          {/* Right: Selected workflow visual routing matrix */}
          {selected ? (
            <div className="flex min-w-0 flex-col gap-3">
              <header className="flex flex-col gap-2 rounded-lg border bg-card p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="min-w-0 flex-1 truncate font-mono text-base font-semibold">
                    {selected.name}
                  </h2>
                  {selected.maxSteps !== null ? (
                    <Badge size="sm" variant="outline">
                      max {selected.maxSteps} steps
                    </Badge>
                  ) : null}
                  <Button
                    size="xs"
                    onClick={() =>
                      onAskTakt(
                        `ワークフロー「${selected.name}」を使って、次の作業をお願いします。\n\n`,
                      )
                    }
                  >
                    <PlayIcon />
                    このワークフローで依頼
                  </Button>
                </div>
                {selected.description ? (
                  <p className="text-xs text-muted-foreground">{selected.description}</p>
                ) : null}

                {/* Cost mix strip */}
                <div className="flex flex-wrap items-center gap-2 pt-1 text-xs">
                  <span className="text-muted-foreground">現在のモデル構成:</span>
                  <Badge size="sm" variant="info">
                    高推論 {tierSummary.high}
                  </Badge>
                  <Badge size="sm" variant="secondary">
                    標準 {tierSummary.medium}
                  </Badge>
                  <Badge size="sm" variant="success">
                    コスパ {tierSummary.low}
                  </Badge>
                </div>

                {/* 1-click Cost Optimizer Bar */}
                {allProfileNames.length >= 1 && flatSteps.length > 0 ? (
                  <div className="mt-1 flex flex-wrap items-center gap-2 rounded-md border border-dashed bg-muted/20 px-3 py-2 text-xs">
                    <span className="flex items-center gap-1 font-medium">
                      <Wand2Icon aria-hidden className="size-3.5 text-primary" />
                      コスパ一括配分:
                    </span>
                    <label className="flex items-center gap-1">
                      <span className="text-muted-foreground">判断系</span>
                      <Select
                        value={effectiveJudgeProfile}
                        onValueChange={(val) => val && setOptJudgeProfile(val)}
                      >
                        <SelectTrigger size="sm" className="w-36">
                          <SelectValue>{effectiveJudgeProfile}</SelectValue>
                        </SelectTrigger>
                        <SelectPopup>
                          {allProfileNames.map((pName) => (
                            <SelectItem key={pName} value={pName}>
                              {pName}
                            </SelectItem>
                          ))}
                        </SelectPopup>
                      </Select>
                    </label>
                    <label className="flex items-center gap-1">
                      <span className="text-muted-foreground">実装系</span>
                      <Select
                        value={effectiveImplProfile}
                        onValueChange={(val) => val && setOptImplProfile(val)}
                      >
                        <SelectTrigger size="sm" className="w-36">
                          <SelectValue>{effectiveImplProfile}</SelectValue>
                        </SelectTrigger>
                        <SelectPopup>
                          {allProfileNames.map((pName) => (
                            <SelectItem key={pName} value={pName}>
                              {pName}
                            </SelectItem>
                          ))}
                        </SelectPopup>
                      </Select>
                    </label>
                    <Button size="xs" variant="secondary" onClick={applyAutoCostSplit}>
                      <CheckIcon />
                      自動割り当て
                    </Button>
                  </div>
                ) : null}
              </header>

              {/* Step-by-step routing cards */}
              {stepRoutings.length === 0 ? (
                <p className="rounded-lg border border-dashed px-4 py-6 text-center text-xs text-muted-foreground">
                  このワークフローにはステップ定義がありません。
                </p>
              ) : (
                <ol className="flex flex-col gap-2">
                  {stepRoutings.map(({ step, parentName, routing }, index) => {
                    const sharedCount = routing.profileName
                      ? (profileUsageCounts.get(routing.profileName) ?? 1)
                      : 0;
                    const tier = routing.model ? inferCostTier(routing.model) : null;
                    const hasExplicitStepTarget = routing.origin.kind === "step";

                    return (
                      <li
                        key={`${parentName ?? "root"}:${step.name}`}
                        className={cn(
                          "flex flex-col gap-2.5 rounded-lg border bg-card p-3.5",
                          parentName !== null && "ml-6 border-l-2 border-l-primary/40",
                        )}
                      >
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-muted font-mono text-2xs font-medium">
                            {index + 1}
                          </span>
                          <span className="font-mono text-sm font-semibold">{step.name}</span>
                          {step.readonly ? (
                            <Badge size="sm" variant="info">
                              <EyeIcon aria-hidden />
                              readonly
                            </Badge>
                          ) : (
                            <Badge size="sm" variant="success">
                              <PencilIcon aria-hidden />
                              edit
                            </Badge>
                          )}
                          <Badge size="sm" variant="outline">
                            {step.roleClass === "judgment"
                              ? "判断系"
                              : step.roleClass === "research"
                                ? "調査系"
                                : "実装系"}
                          </Badge>
                          {step.persona ? (
                            <Badge size="sm" variant="secondary">
                              persona: {step.persona}
                            </Badge>
                          ) : null}
                          {step.tags.map((tag) => (
                            <Badge key={tag} size="sm" variant="outline">
                              #{tag}
                            </Badge>
                          ))}
                          {step.call ? (
                            <Badge size="sm" variant="secondary">
                              call: {step.call}
                            </Badge>
                          ) : null}
                          <span className="ml-auto text-2xs text-muted-foreground">
                            {originBadgeText(routing.origin)}
                          </span>
                        </div>

                        {step.description ? (
                          <p className="text-xs text-muted-foreground">{step.description}</p>
                        ) : null}

                        <div className="flex flex-col gap-2 rounded-md border bg-muted/20 p-2.5">
                          <div className="grid gap-2 md:grid-cols-[12rem_minmax(0,1fr)]">
                            <div className="flex flex-col gap-1">
                              <span className="text-2xs text-muted-foreground">
                                割当プロファイル
                              </span>
                              <Select
                                value={
                                  hasExplicitStepTarget
                                    ? (routing.profileName ?? "__inherit")
                                    : "__inherit"
                                }
                                onValueChange={(value) =>
                                  value && assignStepProfile(step.name, value)
                                }
                              >
                                <SelectTrigger size="sm">
                                  <SelectValue>
                                    {hasExplicitStepTarget
                                      ? (routing.profileName ?? "（指定）")
                                      : `継承 (${routing.profileName ?? "未設定"})`}
                                  </SelectValue>
                                </SelectTrigger>
                                <SelectPopup>
                                  <SelectItem value="__inherit">
                                    継承 (
                                    {routing.origin.kind === "step"
                                      ? "既定/タグへ戻す"
                                      : (routing.profileName ?? "未設定")}
                                    )
                                  </SelectItem>
                                  {allProfileNames.map((pName) => (
                                    <SelectItem key={pName} value={pName}>
                                      {pName}
                                    </SelectItem>
                                  ))}
                                </SelectPopup>
                              </Select>
                            </div>

                            <div className="flex min-w-0 flex-col gap-1">
                              <div className="flex items-center justify-between gap-2">
                                <span className="flex items-center gap-1.5 text-2xs text-muted-foreground">
                                  <span>使用モデル ({routing.provider ?? "未設定"})</span>
                                  {tier ? <CostTierBadge tier={tier} compact /> : null}
                                </span>
                                {routing.profileName && sharedCount > 1 ? (
                                  <button
                                    type="button"
                                    onClick={() => forkStepProfile(step.name, routing.profileName!)}
                                    className="inline-flex items-center gap-1 rounded px-1 py-0.5 text-2xs text-primary outline-none hover:bg-primary/10 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                                  >
                                    <CopyPlusIcon aria-hidden className="size-3" />他
                                    {sharedCount - 1}工程と共有中・専用に分岐
                                  </button>
                                ) : null}
                              </div>
                              {routing.profileName ? (
                                <TaktModelCombobox
                                  provider={routing.provider ?? "pi"}
                                  model={routing.model ?? ""}
                                  catalog={catalog}
                                  onPick={(picked) =>
                                    updateProfileInline(routing.profileName!, {
                                      provider: picked.provider,
                                      model: picked.model,
                                      ...(picked.recommendedEffort !== undefined
                                        ? { effort: picked.recommendedEffort }
                                        : {}),
                                      ...(picked.requiredExtension !== undefined
                                        ? { requiredExtension: picked.requiredExtension }
                                        : {}),
                                    })
                                  }
                                />
                              ) : (
                                <span className="text-xs text-muted-foreground">
                                  先にプロファイルを作成して割り当ててください
                                </span>
                              )}
                            </div>
                          </div>

                          {/* 1-click Effort control right on the step */}
                          {routing.profileName ? (
                            <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                              <EffortSegmentedControl
                                provider={routing.provider}
                                value={routing.effort}
                                onChange={(nextEffort) =>
                                  updateProfileInline(routing.profileName!, { effort: nextEffort })
                                }
                                compact
                              />
                              {routing.tagConflict ? (
                                <span className="flex items-center gap-1 text-2xs text-warning-foreground">
                                  <AlertTriangleIcon aria-hidden className="size-3" />
                                  複数タグの割り当てが競合しています
                                </span>
                              ) : null}
                            </div>
                          ) : null}
                        </div>

                        {step.rules.length > 0 ? (
                          <div className="flex flex-wrap items-center gap-1.5 text-2xs text-muted-foreground">
                            <span>遷移先:</span>
                            {[...new Set(step.rules.map((rule) => rule.next))].map((target) => (
                              <span
                                key={target}
                                className="inline-flex items-center gap-0.5 rounded bg-muted px-1.5 py-0.5 font-mono"
                              >
                                <ArrowRightIcon aria-hidden className="size-2.5" />
                                {target}
                              </span>
                            ))}
                          </div>
                        ) : null}
                      </li>
                    );
                  })}
                </ol>
              )}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
