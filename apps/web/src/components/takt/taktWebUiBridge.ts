/* oxlint-disable t3code/no-untranslated-copy -- personal Japanese custom-ui TAKT Web UI bridge */
import { executeAtomQuery } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import type { ProjectEntry } from "@t3tools/contracts";

import { appAtomRegistry } from "~/rpc/atomRegistry";
import { projectEnvironment } from "~/state/projects";

import {
  readTaktText,
  TAKT_TASKS_FILE,
  TAKT_WORKFLOWS_DIRECTORY,
  type TaktLocation,
} from "./taktData";
import { parseTaktTasksYaml } from "./taktModel";

const TAKT_RUNS_DIR = ".takt/runs";
const MAX_RUNS_PER_PROJECT = 24;
const MAX_LIVE_EVENTS = 100;
const MAX_HISTORY_EVENTS = 4_000;
const MAX_PREVIEW_CHARS = 2_000;
const MAX_REPORT_FILES = 40;

const LIFECYCLE_EVENT_TYPES = new Set([
  "step_start",
  "step_complete",
  "phase_start",
  "phase_complete",
  "phase_judge_stage",
  "workflow_call_start",
  "workflow_call_complete",
]);

const OCCURRENCE_START_TYPES = new Set(["step_start", "workflow_call_start"]);
const OCCURRENCE_END_TYPES = new Set(["step_complete", "workflow_call_complete"]);

const SIDECAR_LOG_SUFFIXES = ["-prompts.jsonl", "-provider-events.jsonl", "-usage-events.jsonl"];

export interface WebUiProjectDto {
  readonly id: string;
  readonly locationId: string;
  readonly stateId: string;
  readonly displayName: string;
  readonly projectDirectory: string;
  readonly available: boolean;
}

export interface WebUiRunSummaryDto {
  readonly slug: string;
  readonly status: string;
  readonly workflow: string;
  readonly task: string;
  readonly startTime: string;
  readonly updatedAt?: string;
  readonly endTime?: string;
  readonly currentStep?: string;
  readonly iterations?: number;
  readonly attempt: number;
}

export interface WebUiTaskDto {
  readonly taskId: string;
  readonly status: string;
  readonly task: string;
  readonly workflow: string;
  readonly attempt: number;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly worktree: boolean;
  readonly branch?: string;
  readonly worktreePath?: string;
  readonly autoPr: boolean;
  readonly draftPr: boolean;
  readonly failure?: { readonly step?: string; readonly error: string };
  readonly prUrl?: string;
  readonly actions: Readonly<Record<string, boolean>>;
  readonly actionList: ReadonlyArray<string>;
  readonly projectId: string;
  readonly locationId: string;
  readonly stateId: string;
  readonly projectName: string;
  readonly projectDirectory: string;
  readonly runs: ReadonlyArray<WebUiRunSummaryDto>;
}

export interface WebUiExecutionEvent {
  readonly type: string;
  readonly timestamp?: string;
  readonly step?: string;
  readonly phase?: number;
  readonly phaseName?: string;
  readonly phaseExecutionId?: string;
  readonly iteration?: number;
  readonly persona?: string;
  readonly workflow?: string;
  readonly childWorkflow?: string;
  readonly callInstance?: string;
  readonly stack?: ReadonlyArray<Readonly<Record<string, unknown>>>;
  readonly parallel?: Readonly<Record<string, unknown>>;
  readonly status?: string;
  readonly provider?: string;
  readonly providerSource?: string;
  readonly model?: string;
  readonly modelSource?: string;
  readonly matchedRuleIndex?: number;
  readonly matchedRuleMethod?: string;
  readonly matchMethod?: string;
  readonly returnValue?: string;
  readonly stage?: number;
  readonly method?: string;
  readonly response?: string;
  readonly judgeStage?: {
    readonly stage: number;
    readonly method: string;
    readonly status: string;
    readonly response: string;
  };
  readonly content?: string;
  readonly error?: string;
  readonly reason?: string;
  readonly preview?: string;
  readonly previewTruncated?: boolean;
  readonly occurrenceId?: string;
}

export interface WebUiRunPromptRecord {
  readonly timestamp?: string;
  readonly step?: string;
  readonly phase?: number;
  readonly phaseName?: string;
  readonly phaseExecutionId?: string;
  readonly iteration?: number;
  readonly workflow?: string;
  readonly systemPrompt?: string;
  readonly userInstruction?: string;
  readonly instruction?: string;
}

export interface WebUiRunReport {
  readonly filename: string;
  readonly content: string;
  readonly omitted: boolean;
}

export interface WebUiOccurrenceArtifacts {
  readonly reports: ReadonlyArray<WebUiRunReport>;
  readonly prompts: ReadonlyArray<WebUiRunPromptRecord>;
  readonly promptsTruncated: boolean;
  readonly omittedPromptCount: number;
  readonly outcome?: Readonly<Record<string, unknown>>;
}

export interface WebUiRunDetailDto {
  readonly project: WebUiProjectDto;
  readonly meta: Readonly<Record<string, unknown>>;
  readonly reports: ReadonlyArray<WebUiRunReport>;
  readonly events: ReadonlyArray<WebUiExecutionEvent>;
  readonly history: ReadonlyArray<WebUiExecutionEvent>;
  readonly historyTruncated: boolean;
  readonly warnings: ReadonlyArray<string>;
}

export interface ParsedSessionLogResult {
  readonly eventsNewestFirst: ReadonlyArray<WebUiExecutionEvent>;
  readonly historyNewestFirst: ReadonlyArray<WebUiExecutionEvent>;
  readonly historyTruncated: boolean;
  readonly promptsByOccurrence: ReadonlyMap<string, ReadonlyArray<WebUiRunPromptRecord>>;
  readonly outcomesByOccurrence: ReadonlyMap<string, Readonly<Record<string, unknown>>>;
  readonly stepNameByOccurrence: ReadonlyMap<string, string>;
}

type Plain = Readonly<Record<string, unknown>>;

const isPlain = (value: unknown): value is Plain =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const asString = (value: unknown): string | undefined =>
  typeof value === "string" && value.length > 0 ? value : undefined;

const asNumber = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) ? value : undefined;

const baseName = (entryPath: string) => {
  const idx = entryPath.lastIndexOf("/");
  return idx === -1 ? entryPath : entryPath.slice(idx + 1);
};

export function webUiProjectId(project: EnvironmentProject): string {
  return `${project.environmentId}::${project.id}`;
}

export function toWebUiProjectDto(project: EnvironmentProject): WebUiProjectDto {
  const id = webUiProjectId(project);
  return {
    id,
    locationId: id,
    stateId: project.id,
    displayName: project.title,
    projectDirectory: project.workspaceRoot,
    available: true,
  };
}

export function isMainSessionLogFile(filename: string): boolean {
  if (!filename.endsWith(".jsonl")) return false;
  return !SIDECAR_LOG_SUFFIXES.some((suffix) => filename.endsWith(suffix));
}

function normalizeRunStatus(value: unknown): string {
  if (value === "running" || value === "completed" || value === "failed" || value === "aborted") {
    return value;
  }
  if (value === "pending") return "running";
  if (value === "exceeded" || value === "pr_failed") return "failed";
  return "completed";
}

function parseSingleLogRecord(raw: Plain): {
  readonly event: WebUiExecutionEvent;
  readonly prompt?: WebUiRunPromptRecord;
} | null {
  const type = asString(raw.type);
  if (!type) return null;

  const timestamp = asString(raw.timestamp) ?? asString(raw.endTime) ?? asString(raw.startTime);
  const step = asString(raw.step);
  const phase = asNumber(raw.phase);
  const phaseName = asString(raw.phaseName);
  const phaseExecutionId = asString(raw.phaseExecutionId);
  const iteration = asNumber(raw.iteration);
  const persona = asString(raw.persona);
  const workflow = asString(raw.workflow) ?? asString(raw.workflowName);
  const childWorkflow = asString(raw.childWorkflow);
  const callInstance =
    asString(raw.callInstance) ??
    (typeof raw.callInstance === "number" && Number.isSafeInteger(raw.callInstance)
      ? String(raw.callInstance)
      : undefined);
  const stack = Array.isArray(raw.stack)
    ? raw.stack.filter((frame): frame is Plain => isPlain(frame))
    : undefined;
  const parallel = isPlain(raw.parallel) ? raw.parallel : undefined;
  const status = asString(raw.status);
  const provider = asString(raw.provider);
  const providerSource = asString(raw.providerSource);
  const model = asString(raw.model);
  const modelSource = asString(raw.modelSource);
  const matchedRuleIndex =
    typeof raw.matchedRuleIndex === "number" &&
    Number.isSafeInteger(raw.matchedRuleIndex) &&
    raw.matchedRuleIndex >= 0
      ? raw.matchedRuleIndex
      : undefined;
  const matchedRuleMethod = asString(raw.matchedRuleMethod);
  const matchMethod = asString(raw.matchMethod);
  const returnValue = asString(raw.returnValue)?.slice(0, 8_000);
  const stage =
    typeof raw.stage === "number" && Number.isSafeInteger(raw.stage) && raw.stage >= 1
      ? raw.stage
      : undefined;
  const method = asString(raw.method);
  const response = asString(raw.response)?.slice(0, 8_000);
  const content = asString(raw.content)?.slice(0, 8_000);
  const error = asString(raw.error)?.slice(0, 8_000);
  const reason = asString(raw.reason)?.slice(0, 8_000);

  const previewSource = error ?? reason ?? content;
  const preview = previewSource?.slice(0, MAX_PREVIEW_CHARS);
  const previewTruncated =
    previewSource !== undefined ? previewSource.length > MAX_PREVIEW_CHARS : undefined;

  const judgeStage =
    type === "phase_judge_stage" &&
    stage !== undefined &&
    method !== undefined &&
    status !== undefined &&
    response !== undefined
      ? { stage, method, status, response }
      : undefined;

  const event: WebUiExecutionEvent = {
    type,
    ...(timestamp !== undefined ? { timestamp } : {}),
    ...(step !== undefined ? { step } : {}),
    ...(phase !== undefined ? { phase } : {}),
    ...(phaseName !== undefined ? { phaseName } : {}),
    ...(phaseExecutionId !== undefined ? { phaseExecutionId } : {}),
    ...(iteration !== undefined ? { iteration } : {}),
    ...(persona !== undefined ? { persona } : {}),
    ...(workflow !== undefined ? { workflow } : {}),
    ...(childWorkflow !== undefined ? { childWorkflow } : {}),
    ...(callInstance !== undefined ? { callInstance } : {}),
    ...(stack !== undefined && stack.length > 0 ? { stack } : {}),
    ...(parallel !== undefined ? { parallel } : {}),
    ...(status !== undefined ? { status } : {}),
    ...(provider !== undefined ? { provider } : {}),
    ...(providerSource !== undefined ? { providerSource } : {}),
    ...(model !== undefined ? { model } : {}),
    ...(modelSource !== undefined ? { modelSource } : {}),
    ...(matchedRuleIndex !== undefined ? { matchedRuleIndex } : {}),
    ...(matchedRuleMethod !== undefined ? { matchedRuleMethod } : {}),
    ...(matchMethod !== undefined ? { matchMethod } : {}),
    ...(returnValue !== undefined ? { returnValue } : {}),
    ...(stage !== undefined ? { stage } : {}),
    ...(method !== undefined ? { method } : {}),
    ...(response !== undefined ? { response } : {}),
    ...(judgeStage !== undefined ? { judgeStage } : {}),
    ...(content !== undefined ? { content } : {}),
    ...(error !== undefined ? { error } : {}),
    ...(reason !== undefined ? { reason } : {}),
    ...(preview !== undefined ? { preview } : {}),
    ...(previewTruncated !== undefined ? { previewTruncated } : {}),
  };

  const systemPrompt = asString(raw.systemPrompt);
  const userInstruction = asString(raw.userInstruction);
  const instruction = asString(raw.instruction);
  const hasPrompt =
    systemPrompt !== undefined || userInstruction !== undefined || instruction !== undefined;

  if (!hasPrompt) return { event };
  return {
    event,
    prompt: {
      ...(timestamp !== undefined ? { timestamp } : {}),
      ...(step !== undefined ? { step } : {}),
      ...(phase !== undefined ? { phase } : {}),
      ...(phaseName !== undefined ? { phaseName } : {}),
      ...(phaseExecutionId !== undefined ? { phaseExecutionId } : {}),
      ...(iteration !== undefined ? { iteration } : {}),
      ...(workflow !== undefined ? { workflow } : {}),
      ...(systemPrompt !== undefined ? { systemPrompt } : {}),
      ...(userInstruction !== undefined ? { userInstruction } : {}),
      ...(instruction !== undefined ? { instruction } : {}),
    },
  };
}

export function parseTaktSessionJsonl(jsonlText: string): ParsedSessionLogResult {
  const chronologicalEvents: Array<WebUiExecutionEvent> = [];
  const chronologicalHistory: Array<WebUiExecutionEvent> = [];
  const activeOccurrenceByStep = new Map<string, string>();
  const occurrenceCounters = new Map<string, number>();
  const promptsByOccurrence = new Map<string, Array<WebUiRunPromptRecord>>();
  const outcomesByOccurrence = new Map<string, Record<string, unknown>>();
  const stepNameByOccurrence = new Map<string, string>();

  const lines = jsonlText.split(/\r?\n/u);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(trimmed);
    } catch {
      continue;
    }
    if (!isPlain(parsedJson)) continue;
    const extracted = parseSingleLogRecord(parsedJson);
    if (!extracted) continue;

    let event = extracted.event;
    const scopeKey = `${event.workflow ?? "root"}::${event.step ?? event.childWorkflow ?? ""}`;

    if (event.step !== undefined || event.childWorkflow !== undefined) {
      let occId = OCCURRENCE_START_TYPES.has(event.type)
        ? undefined
        : activeOccurrenceByStep.get(scopeKey);
      if (occId === undefined) {
        const nextCount = (occurrenceCounters.get(scopeKey) ?? 0) + 1;
        occurrenceCounters.set(scopeKey, nextCount);
        occId = `occ:${scopeKey}:${nextCount}`;
        activeOccurrenceByStep.set(scopeKey, occId);
      }
      event = { ...event, occurrenceId: occId };
      if (event.step) stepNameByOccurrence.set(occId, event.step);

      if (extracted.prompt) {
        const list = promptsByOccurrence.get(occId) ?? [];
        if (list.length < 24) {
          list.push(extracted.prompt);
          promptsByOccurrence.set(occId, list);
        }
      }

      const hasOutcomeField =
        event.matchedRuleIndex !== undefined ||
        event.returnValue !== undefined ||
        event.matchedRuleMethod !== undefined ||
        event.matchMethod !== undefined ||
        event.provider !== undefined ||
        event.model !== undefined ||
        event.preview !== undefined;
      if (hasOutcomeField) {
        const prev = outcomesByOccurrence.get(occId) ?? {};
        outcomesByOccurrence.set(occId, {
          ...prev,
          ...(event.matchedRuleIndex !== undefined
            ? { matchedRuleIndex: event.matchedRuleIndex }
            : {}),
          ...(event.returnValue !== undefined ? { returnValue: event.returnValue } : {}),
          ...(event.matchedRuleMethod !== undefined
            ? { matchedRuleMethod: event.matchedRuleMethod }
            : {}),
          ...(event.matchMethod !== undefined ? { matchMethod: event.matchMethod } : {}),
          ...(event.provider !== undefined ? { provider: event.provider } : {}),
          ...(event.providerSource !== undefined ? { providerSource: event.providerSource } : {}),
          ...(event.model !== undefined ? { model: event.model } : {}),
          ...(event.modelSource !== undefined ? { modelSource: event.modelSource } : {}),
          ...(event.preview !== undefined ? { outputPreview: event.preview } : {}),
        });
      }

      if (OCCURRENCE_END_TYPES.has(event.type)) {
        activeOccurrenceByStep.delete(scopeKey);
      }
    }

    chronologicalEvents.push(event);
    if (LIFECYCLE_EVENT_TYPES.has(event.type)) {
      chronologicalHistory.push(event);
    }
  }

  const historyTruncated = chronologicalHistory.length > MAX_HISTORY_EVENTS;
  const boundedHistory = historyTruncated
    ? chronologicalHistory.slice(-MAX_HISTORY_EVENTS)
    : chronologicalHistory;

  return {
    eventsNewestFirst: chronologicalEvents.slice(-MAX_LIVE_EVENTS).toReversed(),
    historyNewestFirst: boundedHistory.toReversed(),
    historyTruncated,
    promptsByOccurrence,
    outcomesByOccurrence,
    stepNameByOccurrence,
  };
}

async function listChildren(
  location: TaktLocation,
  directoryPath: string,
): Promise<ReadonlyArray<ProjectEntry>> {
  const result = await executeAtomQuery(
    appAtomRegistry,
    projectEnvironment.listEntries({
      environmentId: location.environmentId,
      input: { cwd: location.cwd, directoryPath },
    }),
    { reportFailure: false, reportDefect: false, refresh: true },
  );
  if (result._tag === "Failure") return [];
  return result.value.entries.filter((entry) => {
    const slash = entry.path.lastIndexOf("/");
    const parent = slash === -1 ? "" : entry.path.slice(0, slash);
    return parent === directoryPath;
  });
}

function parseRawMetaObject(slug: string, text: string): Readonly<Record<string, unknown>> | null {
  try {
    const raw: unknown = JSON.parse(text);
    if (!isPlain(raw)) return null;
    const status = normalizeRunStatus(raw.status);
    const task = asString(raw.task) ?? slug;
    const workflow = asString(raw.workflow) ?? "default";
    const startTime = asString(raw.startTime) ?? new Date().toISOString();
    const resumePoint = isPlain(raw.resumePoint)
      ? raw.resumePoint
      : isPlain(raw.resume_point)
        ? raw.resume_point
        : undefined;
    return {
      ...raw,
      runSlug: asString(raw.runSlug) ?? slug,
      task,
      workflow,
      status,
      startTime,
      reportDirectory: asString(raw.reportDirectory) ?? `${TAKT_RUNS_DIR}/${slug}/reports`,
      logsDirectory: asString(raw.logsDirectory) ?? `${TAKT_RUNS_DIR}/${slug}/logs`,
      ...(resumePoint !== undefined ? { resumePoint } : {}),
    };
  } catch {
    return null;
  }
}

export async function loadWebUiTasks(projects: ReadonlyArray<EnvironmentProject>): Promise<{
  readonly tasks: ReadonlyArray<WebUiTaskDto>;
  readonly warnings: ReadonlyArray<string>;
}> {
  const perProject = await Promise.all(
    projects.map(async (project): Promise<ReadonlyArray<WebUiTaskDto>> => {
      const location: TaktLocation = {
        environmentId: project.environmentId,
        cwd: project.workspaceRoot,
      };
      const projectDto = toWebUiProjectDto(project);
      const [runDirs, tasksFileRead] = await Promise.all([
        listChildren(location, TAKT_RUNS_DIR),
        readTaktText(location, TAKT_TASKS_FILE),
      ]);

      const slugs = runDirs
        .filter((entry) => entry.kind === "directory")
        .map((entry) => baseName(entry.path))
        .toSorted((left, right) => right.localeCompare(left))
        .slice(0, MAX_RUNS_PER_PROJECT);

      const runTasks = (
        await Promise.all(
          slugs.map(async (slug): Promise<WebUiTaskDto | null> => {
            const metaRead = await readTaktText(location, `${TAKT_RUNS_DIR}/${slug}/meta.json`);
            if (metaRead._tag !== "ok") return null;
            const meta = parseRawMetaObject(slug, metaRead.contents);
            if (!meta) return null;

            const status = normalizeRunStatus(meta.status);
            const taskText = asString(meta.task) ?? slug;
            const workflow = asString(meta.workflow) ?? "default";
            const startTime = asString(meta.startTime) ?? new Date().toISOString();
            const updatedAt = asString(meta.updatedAt) ?? asString(meta.endTime) ?? startTime;
            const endTime = asString(meta.endTime);
            const currentStep = asString(meta.currentStep);
            const iterations = asNumber(meta.iterations) ?? asNumber(meta.currentIteration);
            const rawFailure = isPlain(meta.failure) ? meta.failure : null;
            const failure =
              rawFailure && asString(rawFailure.error)
                ? {
                    ...(asString(rawFailure.step) ? { step: asString(rawFailure.step)! } : {}),
                    error: asString(rawFailure.error)!,
                  }
                : undefined;

            const runSummary: WebUiRunSummaryDto = {
              slug,
              status,
              workflow,
              task: taskText,
              startTime,
              updatedAt,
              ...(endTime !== undefined ? { endTime } : {}),
              ...(currentStep !== undefined ? { currentStep } : {}),
              ...(iterations !== undefined ? { iterations } : {}),
              attempt: 1,
            };

            return {
              taskId: `run-${project.id}-${slug}`,
              status,
              task: taskText,
              workflow,
              attempt: 1,
              createdAt: startTime,
              updatedAt,
              worktree: false,
              autoPr: false,
              draftPr: false,
              ...(failure !== undefined ? { failure } : {}),
              actions: {},
              actionList: [],
              projectId: projectDto.id,
              locationId: projectDto.locationId,
              stateId: projectDto.stateId,
              projectName: projectDto.displayName,
              projectDirectory: projectDto.projectDirectory,
              runs: [runSummary],
            };
          }),
        )
      ).filter((item): item is WebUiTaskDto => item !== null);

      const knownSlugs = new Set(runTasks.flatMap((task) => task.runs.map((run) => run.slug)));
      const yamlTasks: Array<WebUiTaskDto> = [];
      if (tasksFileRead._tag === "ok") {
        const parsedYaml = parseTaktTasksYaml(tasksFileRead.contents);
        if (parsedYaml._tag === "ok") {
          for (const item of parsedYaml.tasks) {
            if (item.runSlug && knownSlugs.has(item.runSlug)) continue;
            const createdAt = item.createdAt ?? new Date().toISOString();
            const updatedAt = item.completedAt ?? item.startedAt ?? createdAt;
            const status = normalizeRunStatus(item.status);
            yamlTasks.push({
              taskId: `yaml-${project.id}-${item.name}`,
              status,
              task: item.content ?? item.name,
              workflow: item.workflow ?? "default",
              attempt: 1,
              createdAt,
              updatedAt,
              worktree: Boolean(item.worktreePath),
              ...(item.branch ? { branch: item.branch } : {}),
              ...(item.worktreePath ? { worktreePath: item.worktreePath } : {}),
              autoPr: false,
              draftPr: false,
              ...(item.failure?.error
                ? {
                    failure: {
                      ...(item.failure.step ? { step: item.failure.step } : {}),
                      error: item.failure.error,
                    },
                  }
                : {}),
              ...(item.prUrl ? { prUrl: item.prUrl } : {}),
              actions: {},
              actionList: [],
              projectId: projectDto.id,
              locationId: projectDto.locationId,
              stateId: projectDto.stateId,
              projectName: projectDto.displayName,
              projectDirectory: projectDto.projectDirectory,
              runs: [],
            });
          }
        }
      }

      return [...runTasks, ...yamlTasks];
    }),
  );

  const tasks = perProject
    .flat()
    .toSorted((left, right) => right.updatedAt.localeCompare(left.updatedAt))
    .slice(0, 100);

  return { tasks, warnings: [] };
}

export interface LoadedRunBridgeRecord {
  readonly detail: WebUiRunDetailDto;
  readonly parsedLogs: ParsedSessionLogResult;
}

export async function loadWebUiRunDetail(
  project: EnvironmentProject,
  slug: string,
): Promise<LoadedRunBridgeRecord> {
  const location: TaktLocation = {
    environmentId: project.environmentId,
    cwd: project.workspaceRoot,
  };
  const projectDto = toWebUiProjectDto(project);
  const runDir = `${TAKT_RUNS_DIR}/${slug}`;
  const [metaRead, reportEntries, logEntries] = await Promise.all([
    readTaktText(location, `${runDir}/meta.json`),
    listChildren(location, `${runDir}/reports`),
    listChildren(location, `${runDir}/logs`),
  ]);

  const meta =
    metaRead._tag === "ok"
      ? parseRawMetaObject(slug, metaRead.contents)
      : {
          runSlug: slug,
          task: slug,
          workflow: "default",
          status: "completed",
          startTime: new Date().toISOString(),
          reportDirectory: `${runDir}/reports`,
          logsDirectory: `${runDir}/logs`,
        };

  if (!meta) {
    throw new Error(`Run metadata could not be parsed: ${slug}`);
  }

  const reportFiles = reportEntries
    .filter((entry) => entry.kind === "file" && entry.path.endsWith(".md"))
    .toSorted((left, right) => left.path.localeCompare(right.path))
    .slice(0, MAX_REPORT_FILES);

  const reports = (
    await Promise.all(
      reportFiles.map(async (entry): Promise<WebUiRunReport | null> => {
        const read = await readTaktText(location, entry.path);
        if (read._tag !== "ok") return null;
        return {
          filename: baseName(entry.path),
          content: read.contents,
          omitted: read.truncated,
        };
      }),
    )
  ).filter((item): item is WebUiRunReport => item !== null);

  const mainLogFiles = logEntries
    .filter((entry) => entry.kind === "file" && isMainSessionLogFile(baseName(entry.path)))
    .toSorted((left, right) => left.path.localeCompare(right.path));

  const logChunks = await Promise.all(
    mainLogFiles.map(async (entry) => {
      const read = await readTaktText(location, entry.path);
      return read._tag === "ok" ? read.contents : "";
    }),
  );
  const parsedLogs = parseTaktSessionJsonl(logChunks.filter(Boolean).join("\n"));

  return {
    detail: {
      project: projectDto,
      meta,
      reports,
      events: parsedLogs.eventsNewestFirst,
      history: parsedLogs.historyNewestFirst,
      historyTruncated: parsedLogs.historyTruncated,
      warnings: [],
    },
    parsedLogs,
  };
}

export function buildOccurrenceArtifactsResponse(
  record: LoadedRunBridgeRecord,
  occurrenceId: string,
): WebUiOccurrenceArtifacts {
  const prompts = record.parsedLogs.promptsByOccurrence.get(occurrenceId) ?? [];
  const outcome = record.parsedLogs.outcomesByOccurrence.get(occurrenceId);
  const stepName = record.parsedLogs.stepNameByOccurrence.get(occurrenceId)?.toLowerCase() ?? "";
  const matchedReports = stepName
    ? record.detail.reports.filter((report) =>
        report.filename.toLowerCase().includes(stepName.replace(/_/g, "-")),
      )
    : [];
  return {
    reports: matchedReports.length > 0 ? matchedReports : record.detail.reports,
    prompts,
    promptsTruncated: false,
    omittedPromptCount: 0,
    ...(outcome !== undefined ? { outcome } : {}),
  };
}

export async function loadWebUiWorkflows(project: EnvironmentProject): Promise<{
  readonly categories: ReadonlyArray<{
    readonly id: string;
    readonly label: string;
    readonly workflows: ReadonlyArray<{
      readonly id: string;
      readonly description: string;
      readonly source: string;
    }>;
  }>;
  readonly warnings: ReadonlyArray<string>;
}> {
  const location: TaktLocation = {
    environmentId: project.environmentId,
    cwd: project.workspaceRoot,
  };
  const entries = await listChildren(location, TAKT_WORKFLOWS_DIRECTORY);
  const workflows = entries
    .filter((entry) => entry.kind === "file" && /\.ya?ml$/iu.test(entry.path))
    .map((entry) => {
      const name = baseName(entry.path).replace(/\.ya?ml$/iu, "");
      return { id: name, description: "", source: "project" };
    })
    .toSorted((left, right) => left.id.localeCompare(right.id));

  return {
    categories:
      workflows.length === 0
        ? [
            {
              id: "builtin",
              label: "標準",
              workflows: [{ id: "default", description: "Default workflow", source: "builtin" }],
            },
          ]
        : [{ id: "project", label: `${project.title} (.takt/workflows)`, workflows }],
    warnings: [],
  };
}
