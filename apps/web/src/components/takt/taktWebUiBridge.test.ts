import { describe, expect, it } from "vite-plus/test";

import { isMainSessionLogFile, parseTaktSessionJsonl } from "./taktWebUiBridge";

describe("taktWebUiBridge", () => {
  it("filters sidecar jsonl files and keeps main session logs", () => {
    expect(isMainSessionLogFile("20261020-114811-on5sc8.jsonl")).toBe(true);
    expect(isMainSessionLogFile("20261020-114811-on5sc8-prompts.jsonl")).toBe(false);
    expect(isMainSessionLogFile("20261020-114811-on5sc8-provider-events.jsonl")).toBe(false);
    expect(isMainSessionLogFile("20261020-114811-on5sc8-usage-events.jsonl")).toBe(false);
    expect(isMainSessionLogFile("debug.log")).toBe(false);
  });

  it("parses session jsonl into newest-first events, lifecycle history, and per-occurrence artifacts", () => {
    const sample = [
      JSON.stringify({
        type: "workflow_start",
        workflowName: "demo-flow",
        startTime: "2026-10-20T02:48:11.000Z",
      }),
      JSON.stringify({
        type: "step_start",
        workflow: "demo-flow",
        step: "plan",
        persona: "architect",
        iteration: 1,
        timestamp: "2026-10-20T02:48:12.000Z",
        instruction: "Analyze requirements",
      }),
      JSON.stringify({
        type: "step_complete",
        workflow: "demo-flow",
        step: "plan",
        status: "completed",
        provider: "pi",
        model: "opencode-go/deepseek-v4.1-flash",
        matchedRuleIndex: 0,
        content: "Plan approved",
        timestamp: "2026-10-20T02:48:30.000Z",
      }),
    ].join("\n");

    const parsed = parseTaktSessionJsonl(sample);
    expect(parsed.eventsNewestFirst).toHaveLength(3);
    expect(parsed.eventsNewestFirst[0]?.type).toBe("step_complete");
    expect(parsed.historyNewestFirst).toHaveLength(2);

    const occId = parsed.historyNewestFirst[0]?.occurrenceId;
    expect(occId).toBe("occ:demo-flow::plan:1");
    expect(parsed.promptsByOccurrence.get(occId!)?.[0]?.instruction).toBe("Analyze requirements");
    expect(parsed.outcomesByOccurrence.get(occId!)).toMatchObject({
      matchedRuleIndex: 0,
      provider: "pi",
      model: "opencode-go/deepseek-v4.1-flash",
      outputPreview: "Plan approved",
    });
  });
});
