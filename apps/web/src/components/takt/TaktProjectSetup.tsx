import {
  BrainIcon,
  CheckIcon,
  FilePlus2Icon,
  MessageSquarePlusIcon,
  RocketIcon,
  ZapIcon,
} from "lucide-react";
import { useState } from "react";

import { cn } from "~/lib/utils";

import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Input } from "../ui/input";
import { toastManager } from "../ui/toast";
import type { TaktCatalogModel } from "./taktCatalog";
import { EffortSegmentedControl, TaktModelCombobox } from "./TaktModelPicker";
import {
  buildUpdatedProfile,
  emptyTaktRuntimeDocument,
  serializeTaktRuntimeYaml,
  setRuntimeTarget,
  upsertRuntimeProfile,
} from "./taktRuntime";
import {
  buildCostWorkflowYaml,
  COST_WORKFLOW_BLUEPRINTS,
  sanitizeWorkflowSlug,
  type CostWorkflowBlueprintId,
} from "./taktWorkflow";

/* oxlint-disable t3code/no-untranslated-copy -- personal Japanese custom-ui TAKT studio */

export interface TaktProjectInitPayload {
  readonly files: ReadonlyArray<{ readonly relativePath: string; readonly contents: string }>;
  readonly openWorkflowTab: boolean;
}

const DEFAULT_TAKT_GITIGNORE = `# TAKT runtime artifacts (keep config, runtime routing, and workflows tracked)
runs/
tasks/
logs/
*.bak
*.bak.*
!config.yaml
!runtime.yaml
!workflows/
`;

export function buildInitialProjectFiles(input: {
  readonly projectTitle: string;
  readonly language: "ja" | "en";
  readonly runtimeMode: "inherit" | "cost-two-tier";
  readonly createStarterWorkflow: boolean;
  readonly createGitignore: boolean;
  readonly blueprintId: CostWorkflowBlueprintId;
  readonly workflowSlug: string;
  readonly judgeProvider: string;
  readonly judgeModel: string;
  readonly judgeEffort: string;
  readonly judgeExtension: string | null;
  readonly implProvider: string;
  readonly implModel: string;
  readonly implEffort: string;
  readonly implExtension: string | null;
}): ReadonlyArray<{ readonly relativePath: string; readonly contents: string }> {
  const files: Array<{ readonly relativePath: string; readonly contents: string }> = [
    {
      relativePath: ".takt/config.yaml",
      contents: `# TAKT project settings for ${input.projectTitle}\n# Provider/model routing lives in runtime.yaml (runtime-v1).\nlanguage: ${input.language}\n`,
    },
    {
      relativePath: ".takt/tasks.yaml",
      contents: "tasks: []\n",
    },
  ];

  if (input.createGitignore) {
    files.push({
      relativePath: ".takt/.gitignore",
      contents: DEFAULT_TAKT_GITIGNORE,
    });
  }

  if (input.runtimeMode === "cost-two-tier") {
    let doc = {
      ...emptyTaktRuntimeDocument(),
      headerComments: `# Project-local TAKT runtime routing for ${input.projectTitle}`,
    };
    doc = upsertRuntimeProfile(
      doc,
      "lane-judge-high",
      buildUpdatedProfile(undefined, {
        provider: input.judgeProvider,
        model: input.judgeModel,
        effort: input.judgeEffort,
        ...(input.judgeProvider === "pi" && input.judgeExtension
          ? { extensions: [input.judgeExtension] }
          : {}),
      }),
      { makeDefaultIfMissing: true },
    );
    doc = upsertRuntimeProfile(
      doc,
      "lane-implement-cost",
      buildUpdatedProfile(undefined, {
        provider: input.implProvider,
        model: input.implModel,
        effort: input.implEffort,
        ...(input.implProvider === "pi" && input.implExtension
          ? { extensions: [input.implExtension] }
          : {}),
      }),
    );
    doc = setRuntimeTarget(doc, "tags", "lane-judge", { profile: "lane-judge-high" });
    doc = setRuntimeTarget(doc, "tags", "lane-implement", { profile: "lane-implement-cost" });
    doc = setRuntimeTarget(doc, "tags", "lane-research", { profile: "lane-judge-high" });

    files.push({
      relativePath: ".takt/runtime.yaml",
      contents: serializeTaktRuntimeYaml(doc),
    });
  }

  if (input.createStarterWorkflow) {
    const blueprint =
      COST_WORKFLOW_BLUEPRINTS.find((entry) => entry.id === input.blueprintId) ??
      COST_WORKFLOW_BLUEPRINTS[0]!;
    const slug = sanitizeWorkflowSlug(input.workflowSlug) || blueprint.defaultSlug;
    files.push({
      relativePath: `.takt/workflows/${slug}.yaml`,
      contents: buildCostWorkflowYaml({
        slug,
        description: blueprint.summary,
        blueprintId: input.blueprintId,
      }),
    });
  }

  return files;
}

export function TaktProjectSetupCard({
  projectTitle,
  workspaceRoot,
  catalog,
  busy,
  onInitialize,
  onAskTakt,
}: {
  readonly projectTitle: string;
  readonly workspaceRoot: string;
  readonly catalog: ReadonlyArray<TaktCatalogModel>;
  readonly busy: boolean;
  readonly onInitialize: (payload: TaktProjectInitPayload) => Promise<boolean>;
  readonly onAskTakt: (prompt: string) => void;
}) {
  const activeCatalog = catalog.filter((entry) => !entry.fromExtraStore);
  const highDefault =
    activeCatalog.find((entry) => entry.pinnedInPi && entry.costTier === "high") ??
    activeCatalog.find((entry) => entry.authReady && entry.costTier === "high") ??
    activeCatalog[0] ??
    null;
  const lowDefault =
    activeCatalog.find((entry) => entry.pinnedInPi && entry.costTier === "low") ??
    activeCatalog.find((entry) => entry.authReady && entry.costTier === "low") ??
    activeCatalog.find((entry) => entry.authReady && entry.costTier === "medium") ??
    highDefault;

  const [language, setLanguage] = useState<"ja" | "en">("ja");
  const [runtimeMode, setRuntimeMode] = useState<"inherit" | "cost-two-tier">("cost-two-tier");
  const [createStarterWorkflow, setCreateStarterWorkflow] = useState(true);
  const [createGitignore, setCreateGitignore] = useState(true);
  const [blueprintId, setBlueprintId] = useState<CostWorkflowBlueprintId>("two-tier-dev");
  const [workflowSlug, setWorkflowSlug] = useState("cost-optimized-dev");

  const [judgeProvider, setJudgeProvider] = useState(highDefault?.taktProvider ?? "pi");
  const [judgeModel, setJudgeModel] = useState(highDefault?.model ?? "");
  const [judgeEffort, setJudgeEffort] = useState(highDefault?.recommendedEffort || "high");
  const [judgeExtension, setJudgeExtension] = useState<string | null>(
    highDefault?.requiredExtension ?? null,
  );

  const [implProvider, setImplProvider] = useState(lowDefault?.taktProvider ?? "pi");
  const [implModel, setImplModel] = useState(lowDefault?.model ?? "");
  const [implEffort, setImplEffort] = useState(lowDefault?.supportsThinking ? "low" : "");
  const [implExtension, setImplExtension] = useState<string | null>(
    lowDefault?.requiredExtension ?? null,
  );

  const plannedFiles = buildInitialProjectFiles({
    projectTitle,
    language,
    runtimeMode,
    createStarterWorkflow,
    createGitignore,
    blueprintId,
    workflowSlug,
    judgeProvider,
    judgeModel,
    judgeEffort,
    judgeExtension,
    implProvider,
    implModel,
    implEffort,
    implExtension,
  });

  const handleRun = async () => {
    if (runtimeMode === "cost-two-tier" && judgeModel.trim() === "" && implModel.trim() === "") {
      toastManager.add({
        type: "warning",
        title: "判断用または実装用のモデルを選択してください",
      });
      return;
    }
    await onInitialize({
      files: plannedFiles,
      openWorkflowTab: createStarterWorkflow,
    });
  };

  return (
    <section className="flex flex-col gap-4 rounded-lg border border-primary/30 bg-card p-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-2">
            <RocketIcon aria-hidden className="size-4 text-primary" />
            <h2 className="text-base font-semibold">「{projectTitle}」に TAKT を初回導入する</h2>
            <Badge size="sm" variant="info">
              未導入プロジェクト
            </Badge>
          </div>
          <p className="text-xs text-muted-foreground">
            このプロジェクトにはまだ <code>.takt/</code>{" "}
            がありません。下の構成を選んで1クリックで初期ファイルを作成できます。
          </p>
          <code className="font-mono text-2xs text-muted-foreground">{workspaceRoot}</code>
        </div>
        <Button
          size="sm"
          variant="outline"
          onClick={() =>
            onAskTakt(
              `プロジェクト「${projectTitle}」に TAKT を初回導入して、最初のタスクやワークフローを相談したいです。`,
            )
          }
        >
          <MessageSquarePlusIcon />
          TAKTチャットで相談
        </Button>
      </header>

      {/* Setup mode choice */}
      <div className="grid gap-2.5 sm:grid-cols-2">
        <button
          type="button"
          onClick={() => setRuntimeMode("cost-two-tier")}
          aria-pressed={runtimeMode === "cost-two-tier"}
          className={cn(
            "flex flex-col gap-1 rounded-lg border p-3.5 text-left outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
            runtimeMode === "cost-two-tier" && "border-primary bg-primary/5",
          )}
        >
          <span className="flex items-center gap-1.5 text-sm font-semibold">
            {runtimeMode === "cost-two-tier" ? (
              <CheckIcon aria-hidden className="size-4 text-primary" />
            ) : null}
            コスパ2層構成で導入（推奨）
          </span>
          <span className="text-xs text-muted-foreground">
            判断系（計画・レビュー）と実装系（コード・修正）の2プロファイルをプロジェクト専用
            .takt/runtime.yaml に作成します。
          </span>
        </button>

        <button
          type="button"
          onClick={() => setRuntimeMode("inherit")}
          aria-pressed={runtimeMode === "inherit"}
          className={cn(
            "flex flex-col gap-1 rounded-lg border p-3.5 text-left outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
            runtimeMode === "inherit" && "border-primary bg-primary/5",
          )}
        >
          <span className="flex items-center gap-1.5 text-sm font-semibold">
            {runtimeMode === "inherit" ? (
              <CheckIcon aria-hidden className="size-4 text-primary" />
            ) : null}
            最小導入（全体 ~/.takt 設定を継承）
          </span>
          <span className="text-xs text-muted-foreground">
            .takt/config.yaml と tasks.yaml
            だけを作り、モデルは全体（~/.takt/runtime.yaml）の既定をそのまま使います。
          </span>
        </button>
      </div>

      {/* Model selection for 2-tier cost setup */}
      {runtimeMode === "cost-two-tier" ? (
        <div className="grid gap-3 lg:grid-cols-2">
          <div className="flex flex-col gap-2 rounded-md border bg-muted/20 p-3">
            <span className="flex items-center gap-1.5 text-xs font-semibold">
              <BrainIcon aria-hidden className="size-3.5 text-info-foreground" />
              判断・計画・レビュー用モデル (lane-judge)
            </span>
            <TaktModelCombobox
              provider={judgeProvider}
              model={judgeModel}
              catalog={catalog}
              onPick={(picked) => {
                setJudgeProvider(picked.provider);
                setJudgeModel(picked.model);
                setJudgeExtension(picked.requiredExtension ?? null);
                if (picked.recommendedEffort !== undefined) {
                  setJudgeEffort(picked.recommendedEffort);
                }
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
            <span className="flex items-center gap-1.5 text-xs font-semibold">
              <ZapIcon aria-hidden className="size-3.5 text-success-foreground" />
              実装・修正・テスト用モデル (lane-implement)
            </span>
            <TaktModelCombobox
              provider={implProvider}
              model={implModel}
              catalog={catalog}
              onPick={(picked) => {
                setImplProvider(picked.provider);
                setImplModel(picked.model);
                setImplExtension(picked.requiredExtension ?? null);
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
      ) : null}

      {/* Options: language, starter workflow, .gitignore */}
      <div className="flex flex-col gap-3 rounded-md border bg-muted/15 p-3.5">
        <div className="flex flex-wrap items-center gap-4 text-xs">
          <div className="flex items-center gap-1.5">
            <span className="text-muted-foreground">言語 (config.yaml):</span>
            {(["ja", "en"] as const).map((lang) => (
              <Button
                key={lang}
                size="xs"
                variant={language === lang ? "secondary" : "ghost-muted"}
                onClick={() => setLanguage(lang)}
              >
                {lang === "ja" ? "日本語 (ja)" : "English (en)"}
              </Button>
            ))}
          </div>

          <label className="flex items-center gap-1.5">
            <Checkbox
              checked={createStarterWorkflow}
              onCheckedChange={(checked) => setCreateStarterWorkflow(checked === true)}
            />
            <span>スターターワークフローも同時作成</span>
          </label>

          <label className="flex items-center gap-1.5">
            <Checkbox
              checked={createGitignore}
              onCheckedChange={(checked) => setCreateGitignore(checked === true)}
            />
            <span>.takt/.gitignore を作成（runs/ 等を除外）</span>
          </label>
        </div>

        {createStarterWorkflow ? (
          <div className="flex flex-col gap-2 border-t pt-2.5">
            <div className="flex flex-wrap items-center gap-1.5">
              {COST_WORKFLOW_BLUEPRINTS.map((bp) => (
                <Button
                  key={bp.id}
                  size="xs"
                  variant={blueprintId === bp.id ? "secondary" : "outline"}
                  onClick={() => {
                    setBlueprintId(bp.id);
                    setWorkflowSlug(bp.defaultSlug);
                  }}
                >
                  {bp.title}
                </Button>
              ))}
            </div>
            <div className="flex items-center gap-2">
              <span className="shrink-0 text-xs text-muted-foreground">ワークフロー名:</span>
              <Input
                size="compact"
                font="mono"
                value={workflowSlug}
                onChange={(event) => setWorkflowSlug(event.target.value)}
                placeholder="cost-optimized-dev"
                aria-label="初回ワークフロー名"
                className="max-w-60"
              />
            </div>
          </div>
        ) : null}
      </div>

      {/* Preview of files to be created + Execute button */}
      <footer className="flex flex-wrap items-center justify-between gap-3 border-t pt-3">
        <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
          <FilePlus2Icon aria-hidden className="size-3.5 shrink-0" />
          <span>作成ファイル:</span>
          {plannedFiles.map((file) => (
            <Badge key={file.relativePath} size="sm" variant="outline">
              <code className="font-mono">{file.relativePath}</code>
            </Badge>
          ))}
        </div>

        <Button size="sm" disabled={busy} onClick={() => void handleRun()}>
          <RocketIcon />
          {busy ? "導入中…" : "TAKT を初回導入する"}
        </Button>
      </footer>
    </section>
  );
}
