import { describe, expect, it } from "vite-plus/test";

import {
  countTaktTasks,
  parseTaktRunMeta,
  parseTaktTasksYaml,
  sortTaktTasks,
  taktTaskOrderPath,
} from "./taktModel";

const TASKS_YAML = `tasks:
  - worktree: true
    auto_pr: false
    name: add-greeting
    status: pending
    slug: add-greeting
    summary: Use the trial workflow to create a file at
      the repository root
    task_dir: .takt/tasks/20260822-024923-add-greeting
    created_at: 2026-08-22T02:49:23.258Z
    started_at: null
    completed_at: null
    owner_pid: null
    workflow: trial
  - name: fix-build
    status: failed
    content: Fix the build
    created_at: 2026-08-21T01:00:00.000Z
    started_at: 2026-08-21T01:00:05.000Z
    completed_at: 2026-08-21T01:10:00.000Z
    branch: takt/fix-build
    pr_url: https://example.com/pr/1
    failure:
      step: plan
      error: "Source could not be resolved for
        npm:example (failed with code 4)"
      retryable: false
    workflow: default
  - name: odd-status
    status: archived
    content_file: notes/odd.md
    created_at: 2026-08-20T00:00:00.000Z
    started_at: null
    completed_at: null
  - status: pending
    content: nameless rows are dropped
`;

describe("parseTaktTasksYaml", () => {
  it("reads tasks with their failure, branch and order source", () => {
    const parsed = parseTaktTasksYaml(TASKS_YAML);
    if (parsed._tag !== "ok") throw new Error("expected tasks");
    expect(parsed.tasks.map((task) => [task.name, task.status])).toEqual([
      ["add-greeting", "pending"],
      ["fix-build", "failed"],
      ["odd-status", "unknown"],
    ]);
    const [pending, failed, odd] = parsed.tasks;
    expect(pending?.summary).toBe("Use the trial workflow to create a file at the repository root");
    expect(pending?.worktree).toBe(true);
    expect(pending?.startedAt).toBeNull();
    expect(taktTaskOrderPath(pending!)).toBe(".takt/tasks/20260822-024923-add-greeting/order.md");
    expect(failed?.failure).toEqual({
      step: "plan",
      error: "Source could not be resolved for npm:example (failed with code 4)",
      lastMessage: null,
      retryable: false,
    });
    expect(failed?.branch).toBe("takt/fix-build");
    expect(failed?.prUrl).toBe("https://example.com/pr/1");
    expect(taktTaskOrderPath(failed!)).toBeNull();
    expect(taktTaskOrderPath(odd!)).toBe("notes/odd.md");
  });

  it("treats an empty file as no tasks and broken YAML as invalid", () => {
    expect(parseTaktTasksYaml("")).toEqual({ _tag: "ok", tasks: [] });
    expect(parseTaktTasksYaml("tasks: [\n  - :")._tag).toBe("invalid");
    expect(parseTaktTasksYaml("- just\n- a list")._tag).toBe("invalid");
  });

  it("counts statuses and sorts by latest activity", () => {
    const parsed = parseTaktTasksYaml(TASKS_YAML);
    if (parsed._tag !== "ok") throw new Error("expected tasks");
    expect(countTaktTasks(parsed.tasks)).toMatchObject({ pending: 1, failed: 1, unknown: 1 });
    expect(sortTaktTasks(parsed.tasks).map((task) => task.name)).toEqual([
      "add-greeting",
      "fix-build",
      "odd-status",
    ]);
  });
});

describe("parseTaktRunMeta", () => {
  it("reads run progress and tolerates broken JSON", () => {
    const run = parseTaktRunMeta(
      "20260822-025402-run",
      JSON.stringify({
        task: "Create a file",
        status: "completed",
        currentStep: "review",
        currentIteration: 2,
        startTime: "2026-08-22T02:54:02.948Z",
        endTime: "2026-08-22T02:59:52.217Z",
      }),
    );
    expect(run).toMatchObject({
      slug: "20260822-025402-run",
      status: "completed",
      currentStep: "review",
      iterations: 2,
    });
    expect(parseTaktRunMeta("broken", "{").status).toBeNull();
  });
});
