import { describe, expect, it } from "vite-plus/test";

import {
  buildTaktModelCatalog,
  deriveGlobalTaktDirectory,
  formatContextWindow,
  formatModelCost,
  inferCostTier,
  parsePiModelsJson,
  parsePiModelsStoreJson,
  parsePiSettingsJson,
} from "./taktCatalog";
import {
  buildUpdatedProfile,
  clearRoleInRuntime,
  emptyTaktRuntimeDocument,
  getProfileEffort,
  parseTaktRuntimeYaml,
  resolveRoleSeat,
  resolveStepRouting,
  serializeTaktRuntimeYaml,
  setRuntimeTarget,
  updateRoleInRuntime,
  upsertRuntimeProfile,
  validateTaktRuntimeDocument,
} from "./taktRuntime";

const GLOBAL_YAML = `# General global runtime
version: 1
provider:
  defaults:
    profile: default
  profiles:
    default:
      provider: pi
      model: openai-codex/gpt-5.6-luna
      options:
        thinking_level: max
        extensions:
          - npm:pi-subagents
`;

const PROJECT_YAML = `# Project runtime
version: 1
provider:
  defaults:
    profile: judge
  profiles:
    judge:
      provider: pi
      model: openai-codex/gpt-6-luna
      options:
        thinking_level: xhigh
        no_extensions: true
    fast:
      provider: pi
      model: cursor/composer-2.5-fast
  targets:
    personas:
      coder:
        profile: fast
    tags:
      review:
        profile: judge
      implement:
        profile: fast
    steps:
      plan_gate:
        profile: judge
`;

describe("taktRuntime", () => {
  it("parses runtime.yaml, preserves header comments & unknown options, and serializes cleanly", () => {
    const parsed = parseTaktRuntimeYaml(PROJECT_YAML);
    if (parsed._tag !== "ok") throw new Error("expected valid runtime");
    expect(parsed.doc.headerComments).toBe("# Project runtime");
    expect(getProfileEffort(parsed.doc.provider?.profiles?.judge)).toBe("xhigh");
    expect(parsed.doc.provider?.profiles?.judge?.options?.no_extensions).toBe(true);

    const yaml = serializeTaktRuntimeYaml(parsed.doc);
    expect(yaml.startsWith("# Project runtime\n")).toBe(true);
    const reparsed = parseTaktRuntimeYaml(yaml);
    if (reparsed._tag !== "ok") throw new Error("expected reparse to succeed");
    expect(reparsed.doc.provider?.profiles?.judge?.options?.no_extensions).toBe(true);
    expect(reparsed.doc.provider?.targets?.tags?.implement?.profile).toBe("fast");
  });

  it("switches provider effort keys cleanly and strips legacy Pi :thinking suffix", () => {
    const initial = buildUpdatedProfile(undefined, {
      provider: "pi",
      model: "openai-codex/gpt-6-luna:max",
      effort: "xhigh",
      extensions: ["npm:pi-fff"],
    });
    expect(initial.model).toBe("openai-codex/gpt-6-luna");
    expect(initial.options?.thinking_level).toBe("xhigh");
    expect(initial.options?.extensions).toEqual(["npm:pi-fff"]);

    const switchedToCodex = buildUpdatedProfile(initial, {
      provider: "codex",
      model: "gpt-5.6-codex",
      effort: "high",
      fastMode: true,
    });
    expect(switchedToCodex.options?.thinking_level).toBeUndefined();
    expect(switchedToCodex.options?.extensions).toBeUndefined();
    expect(switchedToCodex.options?.reasoning_effort).toBe("high");
    expect(switchedToCodex.options?.fast_mode).toBe(true);
  });

  it("resolves step routing by priority: step > tag > persona > default", () => {
    const g = parseTaktRuntimeYaml(GLOBAL_YAML);
    const p = parseTaktRuntimeYaml(PROJECT_YAML);
    if (g._tag !== "ok" || p._tag !== "ok") throw new Error("expected parse");

    const byStep = resolveStepRouting({
      workflowName: "wf",
      stepName: "plan_gate",
      persona: "coder",
      tags: ["implement"],
      globalDoc: g.doc,
      projectDoc: p.doc,
    });
    expect(byStep.origin).toEqual({ kind: "step", key: "plan_gate", scope: "project" });
    expect(byStep.profileName).toBe("judge");

    const byTag = resolveStepRouting({
      workflowName: "wf",
      stepName: "review_code",
      persona: "coder",
      tags: ["review"],
      globalDoc: g.doc,
      projectDoc: p.doc,
    });
    expect(byTag.origin).toEqual({ kind: "tag", key: "review", scope: "project" });
    expect(byTag.profileName).toBe("judge");

    const byPersona = resolveStepRouting({
      workflowName: "wf",
      stepName: "build",
      persona: "coder",
      tags: [],
      globalDoc: g.doc,
      projectDoc: p.doc,
    });
    expect(byPersona.origin).toEqual({ kind: "persona", key: "coder", scope: "project" });
    expect(byPersona.profileName).toBe("fast");

    const byConflict = resolveStepRouting({
      workflowName: "wf",
      stepName: "mixed",
      persona: null,
      tags: ["review", "implement"],
      globalDoc: g.doc,
      projectDoc: p.doc,
    });
    expect(byConflict.tagConflict).toBe(true);
  });

  it("updates and clears Manager and Director roles with TAKT assistant contract", () => {
    const g = parseTaktRuntimeYaml(GLOBAL_YAML);
    if (g._tag !== "ok") throw new Error("expected global parse");

    const withManager = updateRoleInRuntime({
      role: "manager",
      layerDoc: g.doc,
      provider: "claude-sdk",
      model: "sonnet",
      effort: "high",
    });
    const managerSeat = resolveRoleSeat("manager", withManager, emptyTaktRuntimeDocument());
    expect(managerSeat.source).toBe("dedicated");
    expect(managerSeat.provider).toBe("claude-sdk");
    expect(managerSeat.model).toBe("sonnet");
    expect(managerSeat.effort).toBe("high");
    expect(managerSeat.compatible).toBe(true);

    const withDirector = updateRoleInRuntime({
      role: "director",
      layerDoc: emptyTaktRuntimeDocument(),
      provider: "claude-sdk",
      model: "opus",
      effort: "max",
    });
    const directorSeat = resolveRoleSeat("director", withManager, withDirector);
    expect(directorSeat.source).toBe("dedicated");
    expect(directorSeat.model).toBe("opus");
    expect(directorSeat.effort).toBe("max");

    const clearedDirector = clearRoleInRuntime("director", withDirector);
    const fallbackSeat = resolveRoleSeat("director", withManager, clearedDirector);
    expect(fallbackSeat.source).toBe("assistant");
    expect(fallbackSeat.model).toBe("sonnet");
  });

  it("catches missing defaults, dangling profiles, and nested options.pi traps", () => {
    const broken = setRuntimeTarget(emptyTaktRuntimeDocument(), "steps", "plan", {
      profile: "missing-profile",
    });
    const issues = validateTaktRuntimeDocument(broken, null);
    expect(
      issues.some((i) => i.severity === "error" && i.message.includes("provider.defaults")),
    ).toBe(true);
    expect(
      issues.some((i) => i.severity === "error" && i.message.includes("missing-profile")),
    ).toBe(true);

    const trap = upsertRuntimeProfile(
      emptyTaktRuntimeDocument(),
      "bad-pi",
      { provider: "pi", model: "openai-codex/gpt-6-luna:max", options: { pi: { extensions: [] } } },
      { makeDefaultIfMissing: true },
    );
    const warnings = validateTaktRuntimeDocument(trap, null).filter(
      (i) => i.severity === "warning",
    );
    expect(warnings.length).toBe(2);
  });
});

describe("taktCatalog", () => {
  it("parses Pi settings, models.json, cost tiers, and Windows/POSIX global .takt paths", () => {
    const piSettings = parsePiSettingsJson(
      JSON.stringify({
        enabledModels: ["openai-codex/gpt-6.2-astra", "opencode/deepseek-v4.1-flash-free"],
        modelThinkingLevels: { "opencode/deepseek-v4.1-flash-free": "medium" },
        packages: ["npm:pi-fff", { source: "npm:pi-agy-provider" }],
      }),
    );
    expect(piSettings.enabledModels).toHaveLength(2);
    expect(piSettings.packages).toEqual(["npm:pi-fff", "npm:pi-agy-provider"]);

    const piModels = parsePiModelsJson(
      JSON.stringify({
        providers: {
          opencode: {
            models: [
              { id: "union-alpha", name: "Union Alpha", reasoning: true, cost: { input: 0 } },
            ],
          },
        },
      }),
    );
    expect(piModels[0]).toMatchObject({
      provider: "opencode",
      id: "union-alpha",
      reasoning: true,
      inputCost: 0,
    });

    const piStore = parsePiModelsStoreJson(
      JSON.stringify({
        "opencode-go": {
          models: [
            {
              id: "deepseek-v4.1-flash",
              name: "DeepSeek V4.1 Flash",
              reasoning: true,
              contextWindow: 1000000,
              cost: { input: 0.15, output: 0.6 },
            },
          ],
        },
        opendesign: {
          models: [
            {
              id: "glm-5.4",
              name: "glm-5.4",
              reasoning: true,
              contextWindow: 1048000,
              cost: { input: 0, output: 0 },
            },
          ],
        },
        openrouter: {
          models: [{ id: "anthropic/claude-opus-5", name: "OR Opus", reasoning: true }],
        },
      }),
    );
    expect(piStore).toHaveLength(3);

    const catalog = buildTaktModelCatalog({
      serverProviders: [],
      piSettings: {
        ...piSettings,
        packages: ["npm:pi-fff", "npm:@lokeraar/pi-opendesign-bridge"],
      },
      piCustomModels: piModels,
      piStoreModels: piStore,
      quotas: [],
      runtimeDocs: [],
    });
    expect(catalog.find((m) => m.model === "opencode/union-alpha")?.costTier).toBe("low");
    expect(catalog.find((m) => m.model === "openai-codex/gpt-6.2-astra")?.costTier).toBe("high");
    const ocGo = catalog.find((m) => m.model === "opencode-go/deepseek-v4.1-flash");
    expect(ocGo?.subProvider).toBe("opencode-go");
    expect(ocGo?.fromExtraStore).toBe(false);
    expect(formatModelCost(ocGo?.inputCost ?? null, ocGo?.outputCost ?? null)).toBe(
      "$0.15 / $0.60",
    );
    expect(formatContextWindow(ocGo?.contextWindow ?? null)).toBe("1M");

    const openDesign = catalog.find((m) => m.model === "opendesign/glm-5.4");
    expect(openDesign?.subProvider).toBe("opendesign");
    expect(openDesign?.fromExtraStore).toBe(false);
    expect(formatModelCost(openDesign?.inputCost ?? null, openDesign?.outputCost ?? null)).toBe(
      "無料 ($0)",
    );
    expect(openDesign?.requiredExtension).toBe("npm:@lokeraar/pi-opendesign-bridge");

    const openRouter = catalog.find((m) => m.model === "openrouter/anthropic/claude-opus-5");
    expect(openRouter?.fromExtraStore).toBe(true);
    expect(inferCostTier("cursor/composer-2.5-fast")).toBe("low");

    expect(deriveGlobalTaktDirectory("C:\\Users\\Keisu\\.t3\\userdata\\keybindings.json")).toBe(
      "C:\\Users\\Keisu\\.takt",
    );
    expect(deriveGlobalTaktDirectory("/Users/alice/.t3/userdata/keybindings.json")).toBe(
      "/Users/alice/.takt",
    );
  });
});
