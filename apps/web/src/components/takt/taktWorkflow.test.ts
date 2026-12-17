import { describe, expect, it } from "vite-plus/test";

import { buildInitialProjectFiles } from "./TaktProjectSetup";
import { parseTaktRuntimeYaml, validateTaktRuntimeDocument } from "./taktRuntime";
import {
  buildCostWorkflowYaml,
  flattenWorkflowSteps,
  parseTaktWorkflowYaml,
  sanitizeWorkflowSlug,
} from "./taktWorkflow";

const SAMPLE_WORKFLOW = `name: design-forge
description: Plan and production flow
max_steps: 12
initial_step: plan
personas:
  main-agent: ../facets/personas/main-agent.md
  gate-checker: ../facets/personas/gate-checker.md
steps:
  - name: plan
    capabilities:
      - readonly
    edit: false
    persona: main-agent
    rules:
      - condition: ready
        next: plan_gate
  - name: plan_gate
    tags:
      - review
      - gate
    capabilities:
      - readonly
    persona: gate-checker
    rules:
      - condition: pass
        next: implement
  - name: implement
    edit: true
    persona: main-agent
    rules:
      - condition: done
        next: COMPLETE
`;

describe("taktWorkflow", () => {
  it("parses steps, personas, tags, readonly flags, and role classifications", () => {
    const parsed = parseTaktWorkflowYaml(
      "design-forge.yaml",
      ".takt/workflows/design-forge.yaml",
      SAMPLE_WORKFLOW,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.name).toBe("design-forge");
    expect(parsed?.maxSteps).toBe(12);
    expect(parsed?.personas).toEqual(["gate-checker", "main-agent"]);
    expect(parsed?.tags).toEqual(["gate", "review"]);

    const flat = flattenWorkflowSteps(parsed!.steps);
    expect(flat.map((row) => [row.step.name, row.step.readonly, row.step.roleClass])).toEqual([
      ["plan", true, "judgment"],
      ["plan_gate", true, "judgment"],
      ["implement", false, "implementation"],
    ]);
  });

  it("generates a valid tag-routed cost-optimized workflow YAML", () => {
    const yaml = buildCostWorkflowYaml({
      slug: "My Cost Flow!",
      description: "2-tier flow",
      blueprintId: "two-tier-dev",
    });
    expect(sanitizeWorkflowSlug("My Cost Flow!")).toBe("my-cost-flow");
    const parsed = parseTaktWorkflowYaml(
      "my-cost-flow.yaml",
      ".takt/workflows/my-cost-flow.yaml",
      yaml,
    );
    expect(parsed?.name).toBe("my-cost-flow");
    expect(parsed?.steps.map((s) => s.name)).toEqual([
      "plan",
      "implement",
      "review",
      "fix",
      "final_gate",
    ]);
    expect(parsed?.tags).toEqual(["lane-implement", "lane-judge"]);
  });

  it("builds valid initial project files for both inherit and 2-tier cost setup", () => {
    const minimal = buildInitialProjectFiles({
      projectTitle: "demo",
      language: "ja",
      runtimeMode: "inherit",
      createStarterWorkflow: false,
      createGitignore: true,
      blueprintId: "two-tier-dev",
      workflowSlug: "cost-optimized-dev",
      judgeProvider: "pi",
      judgeModel: "openai-codex/gpt-6-luna",
      judgeEffort: "high",
      judgeExtension: null,
      implProvider: "pi",
      implModel: "opendesign/deepseek-v4.1-flash",
      implEffort: "low",
      implExtension: "npm:@lokeraar/pi-opendesign-bridge",
    });
    expect(minimal.map((file) => file.relativePath)).toEqual([
      ".takt/config.yaml",
      ".takt/tasks.yaml",
      ".takt/.gitignore",
    ]);

    const full = buildInitialProjectFiles({
      projectTitle: "demo",
      language: "ja",
      runtimeMode: "cost-two-tier",
      createStarterWorkflow: true,
      createGitignore: true,
      blueprintId: "two-tier-dev",
      workflowSlug: "demo-dev",
      judgeProvider: "pi",
      judgeModel: "openai-codex/gpt-6-luna",
      judgeEffort: "high",
      judgeExtension: null,
      implProvider: "pi",
      implModel: "opendesign/deepseek-v4.1-flash",
      implEffort: "low",
      implExtension: "npm:@lokeraar/pi-opendesign-bridge",
    });
    expect(full.map((file) => file.relativePath)).toEqual([
      ".takt/config.yaml",
      ".takt/tasks.yaml",
      ".takt/.gitignore",
      ".takt/runtime.yaml",
      ".takt/workflows/demo-dev.yaml",
    ]);
    const runtimeFile = full.find((file) => file.relativePath === ".takt/runtime.yaml");
    const parsedRuntime = parseTaktRuntimeYaml(runtimeFile!.contents);
    expect(parsedRuntime._tag).toBe("ok");
    if (parsedRuntime._tag === "ok") {
      expect(validateTaktRuntimeDocument(parsedRuntime.doc, null)).toEqual([]);
      expect(
        parsedRuntime.doc.provider?.profiles?.["lane-implement-cost"]?.options?.extensions,
      ).toEqual(["npm:@lokeraar/pi-opendesign-bridge"]);
    }
  });
});
