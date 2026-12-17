/* oxlint-disable t3code/no-untranslated-copy -- personal Japanese custom-ui TAKT studio */
import { fromYaml } from "@t3tools/shared/schemaYaml";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

export type TaktStepRoleClass = "judgment" | "implementation" | "research";

export interface TaktWorkflowRule {
  readonly condition: string;
  readonly next: string;
}

export interface TaktWorkflowStep {
  readonly name: string;
  readonly description: string | null;
  readonly kind: string;
  readonly call: string | null;
  readonly persona: string | null;
  readonly tags: ReadonlyArray<string>;
  readonly readonly: boolean;
  readonly roleClass: TaktStepRoleClass;
  readonly rules: ReadonlyArray<TaktWorkflowRule>;
  readonly children: ReadonlyArray<TaktWorkflowStep>;
}

export interface TaktWorkflowDefinition {
  readonly fileName: string;
  readonly relativePath: string;
  readonly name: string;
  readonly description: string | null;
  readonly maxSteps: number | null;
  readonly initialStep: string | null;
  readonly personas: ReadonlyArray<string>;
  readonly tags: ReadonlyArray<string>;
  readonly steps: ReadonlyArray<TaktWorkflowStep>;
  readonly rawText: string;
}

const decodeYaml = Schema.decodeUnknownOption(fromYaml(Schema.Unknown));
const encodeYaml = Schema.encodeUnknownOption(fromYaml(Schema.Unknown));

type Plain = Readonly<Record<string, unknown>>;

const isPlain = (value: unknown): value is Plain =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const asText = (value: unknown): string | null =>
  typeof value === "string" && value.trim() !== "" ? value.trim() : null;

const asStringArray = (value: unknown): ReadonlyArray<string> =>
  Array.isArray(value)
    ? value
        .filter((entry): entry is string => typeof entry === "string" && entry.trim() !== "")
        .map((entry) => entry.trim())
    : [];

const RESEARCH_PATTERN = /(research|web|search|investigat|scout|audit|discover|intake)/iu;
const IMPLEMENT_PATTERN =
  /(implement|code|coder|fix|write|test|build|animate|styleframe|polish|export|production|compose|draft|writer)/iu;
const JUDGMENT_PATTERN =
  /(plan|review|gate|verify|verifier|judge|architect|critique|replan|supervisor|moderator|ceo|adversarial|synthesis|check|recheck)/iu;

/** Classifies a workflow step into judgment / implementation / research for cost-routing advice. */
export function classifyWorkflowStepRole(input: {
  readonly name: string;
  readonly persona: string | null;
  readonly tags: ReadonlyArray<string>;
  readonly readonly: boolean;
}): TaktStepRoleClass {
  const haystack = [input.name, input.persona ?? "", ...input.tags].join(" ");
  if (RESEARCH_PATTERN.test(haystack)) return "research";
  if (!input.readonly) {
    if (JUDGMENT_PATTERN.test(haystack) && !IMPLEMENT_PATTERN.test(haystack)) return "judgment";
    return "implementation";
  }
  if (IMPLEMENT_PATTERN.test(haystack) && !JUDGMENT_PATTERN.test(haystack)) {
    return "implementation";
  }
  return "judgment";
}

function parseStep(raw: unknown): TaktWorkflowStep | null {
  if (!isPlain(raw)) return null;
  const name = asText(raw.name);
  if (name === null) return null;

  const description = asText(raw.description);
  const call = asText(raw.call);
  const rawKind = asText(raw.kind);
  const parallelRaw = Array.isArray(raw.parallel) ? raw.parallel : [];
  const children = parallelRaw
    .map(parseStep)
    .filter((child): child is TaktWorkflowStep => child !== null);
  const kind =
    rawKind ?? (call !== null ? "workflow_call" : children.length > 0 ? "parallel" : "normal");
  const persona = asText(raw.persona);
  const tags = asStringArray(raw.tags);
  const capabilities = asStringArray(raw.capabilities);
  const permissionMode = asText(raw.required_permission_mode);
  const readonly =
    raw.edit === false || capabilities.includes("readonly") || permissionMode === "readonly";

  const rules: TaktWorkflowRule[] = [];
  if (Array.isArray(raw.rules)) {
    for (const ruleRaw of raw.rules) {
      if (!isPlain(ruleRaw)) continue;
      const condition = asText(ruleRaw.condition);
      const next = asText(ruleRaw.next);
      if (condition && next) rules.push({ condition, next });
    }
  }

  return {
    name,
    description,
    kind,
    call,
    persona,
    tags,
    readonly,
    roleClass: classifyWorkflowStepRole({ name, persona, tags, readonly }),
    rules,
    children,
  };
}

function collectStepPersonasAndTags(steps: ReadonlyArray<TaktWorkflowStep>): {
  readonly personas: Set<string>;
  readonly tags: Set<string>;
} {
  const personas = new Set<string>();
  const tags = new Set<string>();
  const visit = (step: TaktWorkflowStep) => {
    if (step.persona) personas.add(step.persona);
    for (const tag of step.tags) tags.add(tag);
    for (const child of step.children) visit(child);
  };
  for (const step of steps) visit(step);
  return { personas, tags };
}

export function parseTaktWorkflowYaml(
  fileName: string,
  relativePath: string,
  contents: string,
): TaktWorkflowDefinition | null {
  const fallbackName = fileName.replace(/\.ya?ml$/u, "");
  const decoded = decodeYaml(contents);
  if (Option.isNone(decoded) || !isPlain(decoded.value)) {
    return {
      fileName,
      relativePath,
      name: fallbackName,
      description: null,
      maxSteps: null,
      initialStep: null,
      personas: [],
      tags: [],
      steps: [],
      rawText: contents,
    };
  }
  const root = decoded.value;
  const name = asText(root.name) ?? fallbackName;
  const description = asText(root.description);
  const maxSteps =
    typeof root.max_steps === "number" && Number.isFinite(root.max_steps) ? root.max_steps : null;
  const initialStep = asText(root.initial_step);

  const steps = (Array.isArray(root.steps) ? root.steps : [])
    .map(parseStep)
    .filter((step): step is TaktWorkflowStep => step !== null);
  const declaredPersonas = isPlain(root.personas) ? Object.keys(root.personas) : [];
  const fromSteps = collectStepPersonasAndTags(steps);
  for (const persona of declaredPersonas) fromSteps.personas.add(persona);

  return {
    fileName,
    relativePath,
    name,
    description,
    maxSteps,
    initialStep,
    personas: [...fromSteps.personas].toSorted((a, b) => a.localeCompare(b)),
    tags: [...fromSteps.tags].toSorted((a, b) => a.localeCompare(b)),
    steps,
    rawText: contents,
  };
}

/** Flattens top-level steps and parallel child steps for routing matrix display. */
export function flattenWorkflowSteps(
  steps: ReadonlyArray<TaktWorkflowStep>,
): ReadonlyArray<{ readonly step: TaktWorkflowStep; readonly parentName: string | null }> {
  const out: Array<{ readonly step: TaktWorkflowStep; readonly parentName: string | null }> = [];
  for (const step of steps) {
    out.push({ step, parentName: null });
    for (const child of step.children) {
      out.push({ step: child, parentName: step.name });
    }
  }
  return out;
}

export type CostWorkflowBlueprintId = "two-tier-dev" | "review-fix-loop" | "research-plan";

export interface CostWorkflowBlueprint {
  readonly id: CostWorkflowBlueprintId;
  readonly title: string;
  readonly summary: string;
  readonly defaultSlug: string;
  readonly maxSteps: number;
  readonly steps: ReadonlyArray<{
    readonly name: string;
    readonly roleClass: TaktStepRoleClass;
    readonly tag: string;
    readonly readonly: boolean;
    readonly description: string;
  }>;
}

export const COST_WORKFLOW_BLUEPRINTS: ReadonlyArray<CostWorkflowBlueprint> = [
  {
    id: "two-tier-dev",
    title: "コスパ2層開発（判断=高推論 / 実装=高速・低コスト）",
    summary:
      "設計・レビュー・最終ゲートだけ高推論モデルに任せ、コード実装と修正は高速・低コストモデルで回す標準コスパ構成。",
    defaultSlug: "cost-optimized-dev",
    maxSteps: 16,
    steps: [
      {
        name: "plan",
        roleClass: "judgment",
        tag: "lane-judge",
        readonly: true,
        description: "要件整理・影響調査・実装計画の作成（読み取り専用）",
      },
      {
        name: "implement",
        roleClass: "implementation",
        tag: "lane-implement",
        readonly: false,
        description: "計画に沿ったコード実装とテスト作成",
      },
      {
        name: "review",
        roleClass: "judgment",
        tag: "lane-judge",
        readonly: true,
        description: "差分の品質・境界・回帰レビュー（読み取り専用）",
      },
      {
        name: "fix",
        roleClass: "implementation",
        tag: "lane-implement",
        readonly: false,
        description: "レビュー指摘の修正とテスト再実行",
      },
      {
        name: "final_gate",
        roleClass: "judgment",
        tag: "lane-judge",
        readonly: true,
        description: "受入れ条件と検証結果の最終確認",
      },
    ],
  },
  {
    id: "review-fix-loop",
    title: "軽量レビュー＆修正ループ",
    summary:
      "既存の差分・PR・バグ修正向け。レビューと最終確認だけ高推論にして、修正作業を低コストモデルへ逃がす構成。",
    defaultSlug: "cost-review-fix",
    maxSteps: 12,
    steps: [
      {
        name: "review",
        roleClass: "judgment",
        tag: "lane-judge",
        readonly: true,
        description: "問題点と修正方針の特定（読み取り専用）",
      },
      {
        name: "fix",
        roleClass: "implementation",
        tag: "lane-implement",
        readonly: false,
        description: "最小差分で修正しテストを通す",
      },
      {
        name: "verify",
        roleClass: "judgment",
        tag: "lane-judge",
        readonly: true,
        description: "修正とテスト結果を検証して完了判定",
      },
    ],
  },
  {
    id: "research-plan",
    title: "調査・設計専用（編集なし）",
    summary:
      "調査と仕様検討を分離し、コードを書かずに設計案・リスク・次の一手だけをまとめる軽量レーン。",
    defaultSlug: "cost-research-plan",
    maxSteps: 8,
    steps: [
      {
        name: "investigate",
        roleClass: "research",
        tag: "lane-research",
        readonly: true,
        description: "コードベースや資料から事実と制約を収集",
      },
      {
        name: "design",
        roleClass: "judgment",
        tag: "lane-judge",
        readonly: true,
        description: "選択肢の比較と推奨案の設計",
      },
      {
        name: "critique",
        roleClass: "judgment",
        tag: "lane-judge",
        readonly: true,
        description: "見落とし・エッジケースの検証と最終まとめ",
      },
    ],
  },
];

export function sanitizeWorkflowSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/gu, "-")
    .replace(/^-+|-+$/gu, "");
}

/** Generates a clean TAKT workflow YAML using tags (`lane-judge` / `lane-implement` / `lane-research`) without hardcoding models inside the workflow YAML. */
export function buildCostWorkflowYaml(input: {
  readonly slug: string;
  readonly description: string;
  readonly blueprintId: CostWorkflowBlueprintId;
}): string {
  const blueprint =
    COST_WORKFLOW_BLUEPRINTS.find((entry) => entry.id === input.blueprintId) ??
    COST_WORKFLOW_BLUEPRINTS[0]!;
  const slug = sanitizeWorkflowSlug(input.slug) || blueprint.defaultSlug;

  const steps = blueprint.steps.map((step, index) => {
    const nextStep = blueprint.steps[index + 1]?.name ?? "COMPLETE";
    const rules =
      step.name === "review"
        ? [
            {
              condition: "指摘事項がなく完了条件を満たしている",
              next:
                "final_gate" in Object.fromEntries(blueprint.steps.map((s) => [s.name, true]))
                  ? "final_gate"
                  : "COMPLETE",
            },
            { condition: "修正が必要な指摘がある", next: "fix" },
            { condition: "前提に致命的な問題があり中断すべき", next: "ABORT" },
          ]
        : step.name === "fix"
          ? [
              { condition: "指摘事項の修正と検証が完了した", next: nextStep },
              { condition: "計画の見直しが必要", next: blueprint.steps[0]!.name },
            ]
          : step.name === "final_gate" || step.name === "verify"
            ? [
                { condition: "すべての要件と検証が満たされている", next: "COMPLETE" },
                { condition: "追加の修正が必要", next: "fix" },
              ]
            : [
                { condition: `${step.description}が完了した`, next: nextStep },
                { condition: "続行できないブロッカーがある", next: "ABORT" },
              ];

    return {
      name: step.name,
      description: step.description,
      session: "refresh",
      tags: [step.tag],
      edit: !step.readonly,
      ...(step.readonly
        ? { capabilities: ["readonly"], required_permission_mode: "readonly" }
        : {}),
      instruction_template: step.readonly
        ? `このステップ（${step.name}）ではファイルを編集せず、${step.description}を行ってください。判断の根拠と次のステップへの引き継ぎを簡潔にまとめてください。`
        : `このステップ（${step.name}）では前段の計画・指摘に従い、${step.description}を行ってください。変更箇所と検証結果を明確に報告してください。`,
      rules,
    };
  });

  const payload = {
    name: slug,
    description: input.description.trim() || blueprint.summary,
    max_steps: blueprint.maxSteps,
    initial_step: blueprint.steps[0]!.name,
    steps,
  };

  const encoded = encodeYaml(payload);
  const body = Option.isSome(encoded) ? encoded.value : `name: ${slug}\n`;
  return `# Model/provider routing lives in .takt/runtime.yaml (targets.tags / targets.steps).\n${body}`;
}
