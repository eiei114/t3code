import { fromYaml } from "@t3tools/shared/schemaYaml";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/** Statuses `.takt/tasks.yaml` records; anything else is shown as `unknown`. */
export const TAKT_TASK_STATUSES = [
  "running",
  "pending",
  "failed",
  "exceeded",
  "pr_failed",
  "completed",
] as const;

export type TaktTaskStatus = (typeof TAKT_TASK_STATUSES)[number] | "unknown";

export interface TaktTaskFailure {
  readonly step: string | null;
  readonly error: string | null;
  readonly lastMessage: string | null;
  readonly retryable: boolean | null;
}

export interface TaktTask {
  readonly name: string;
  readonly status: TaktTaskStatus;
  readonly summary: string | null;
  readonly workflow: string | null;
  readonly slug: string | null;
  readonly runSlug: string | null;
  readonly taskDir: string | null;
  readonly content: string | null;
  readonly contentFile: string | null;
  readonly createdAt: string | null;
  readonly startedAt: string | null;
  readonly completedAt: string | null;
  readonly branch: string | null;
  readonly baseBranch: string | null;
  readonly worktree: boolean;
  readonly worktreePath: string | null;
  readonly autoPr: boolean;
  readonly prUrl: string | null;
  readonly issue: number | null;
  readonly waitingReason: string | null;
  readonly ownerPid: number | null;
  readonly failure: TaktTaskFailure | null;
}

export interface TaktRun {
  readonly slug: string;
  readonly task: string | null;
  readonly workflow: string | null;
  readonly status: string | null;
  readonly currentStep: string | null;
  readonly iterations: number | null;
  readonly startTime: string | null;
  readonly endTime: string | null;
  readonly updatedAt: string | null;
}

const decodeYaml = Schema.decodeUnknownOption(fromYaml(Schema.Unknown));

type UnknownRecord = Readonly<Record<string, unknown>>;

const isRecord = (value: unknown): value is UnknownRecord =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const text = (value: unknown): string | null => {
  if (typeof value === "string") return value.trim() === "" ? null : value;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "number") return String(value);
  return null;
};

const integer = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

const flag = (value: unknown): boolean => value === true;

const knownStatus = (value: unknown): TaktTaskStatus =>
  TAKT_TASK_STATUSES.find((status) => status === value) ?? "unknown";

function readFailure(value: unknown): TaktTaskFailure | null {
  if (!isRecord(value)) return null;
  return {
    step: text(value.step),
    error: text(value.error),
    lastMessage: text(value.last_message),
    retryable: typeof value.retryable === "boolean" ? value.retryable : null,
  };
}

function readTask(value: unknown): TaktTask | null {
  if (!isRecord(value)) return null;
  const name = text(value.name);
  if (name === null) return null;
  return {
    name,
    status: knownStatus(value.status),
    summary: text(value.summary),
    workflow: text(value.workflow) ?? text(value.piece),
    slug: text(value.slug),
    runSlug: text(value.run_slug),
    taskDir: text(value.task_dir),
    content: text(value.content),
    contentFile: text(value.content_file),
    createdAt: text(value.created_at),
    startedAt: text(value.started_at),
    completedAt: text(value.completed_at),
    branch: text(value.branch),
    baseBranch: text(value.base_branch),
    worktree: value.worktree === true || typeof value.worktree === "string",
    worktreePath: text(value.worktree_path),
    autoPr: flag(value.auto_pr),
    prUrl: text(value.pr_url),
    issue: integer(value.issue),
    waitingReason: text(value.waiting_reason),
    ownerPid: integer(value.owner_pid),
    failure: readFailure(value.failure),
  };
}

export type TaktTasksParse =
  | { readonly _tag: "ok"; readonly tasks: ReadonlyArray<TaktTask> }
  | { readonly _tag: "invalid" };

export function parseTaktTasksYaml(contents: string): TaktTasksParse {
  if (contents.trim() === "") return { _tag: "ok", tasks: [] };
  const decoded = decodeYaml(contents);
  if (Option.isNone(decoded)) return { _tag: "invalid" };
  const root = decoded.value;
  if (root === null || root === undefined) return { _tag: "ok", tasks: [] };
  if (!isRecord(root)) return { _tag: "invalid" };
  const list = Array.isArray(root.tasks) ? root.tasks : [];
  return {
    _tag: "ok",
    tasks: list.map(readTask).filter((task): task is TaktTask => task !== null),
  };
}

export function parseTaktRunMeta(slug: string, contents: string): TaktRun {
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(contents);
  } catch {
    parsed = null;
  }
  const meta = isRecord(parsed) ? parsed : {};
  return {
    slug,
    task: text(meta.task),
    workflow: text(meta.workflow),
    status: text(meta.status),
    currentStep: text(meta.currentStep),
    iterations: integer(meta.iterations) ?? integer(meta.currentIteration),
    startTime: text(meta.startTime),
    endTime: text(meta.endTime),
    updatedAt: text(meta.updatedAt),
  };
}

/** Where a task's instructions live: its `order.md`, a `content_file`, or inline `content`. */
export function taktTaskOrderPath(task: TaktTask): string | null {
  if (task.taskDir !== null) return `${task.taskDir.replace(/\/+$/u, "")}/order.md`;
  return task.contentFile;
}

export function countTaktTasks(
  tasks: ReadonlyArray<TaktTask>,
): Readonly<Record<TaktTaskStatus, number>> {
  const counts: Record<TaktTaskStatus, number> = {
    running: 0,
    pending: 0,
    failed: 0,
    exceeded: 0,
    pr_failed: 0,
    completed: 0,
    unknown: 0,
  };
  for (const task of tasks) counts[task.status] += 1;
  return counts;
}

/** Newest activity first, so the board leads with what just changed. */
export function taktTaskActivityAt(task: TaktTask): string {
  return task.completedAt ?? task.startedAt ?? task.createdAt ?? "";
}

export function sortTaktTasks(tasks: ReadonlyArray<TaktTask>): ReadonlyArray<TaktTask> {
  return tasks.toSorted((left, right) =>
    taktTaskActivityAt(right).localeCompare(taktTaskActivityAt(left)),
  );
}
