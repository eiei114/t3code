import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  executeAtomQuery,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import type { EnvironmentId, ProjectEntry, ProjectId } from "@t3tools/contracts";

import { m } from "~/i18n/messages";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { projectEnvironment } from "~/state/projects";

import {
  isPathInsideRoot,
  parsePiCommandCodeModelsJson,
  parsePiModelsJson,
  parsePiModelsStoreJson,
  parsePiSettingsJson,
  type TaktPiSettingsInfo,
  type TaktPiStoreModel,
} from "./taktCatalog";
import {
  countTaktTasks,
  parseTaktRunMeta,
  parseTaktTasksYaml,
  sortTaktTasks,
  type TaktRun,
  type TaktTask,
} from "./taktModel";
import {
  defaultProfileName,
  emptyTaktRuntimeDocument,
  flattenProfile,
  getProfileEffort,
  parseTaktRuntimeYaml,
  type TaktRuntimeDocument,
} from "./taktRuntime";
import { parseTaktWorkflowYaml, type TaktWorkflowDefinition } from "./taktWorkflow";

export const TAKT_TASKS_FILE = ".takt/tasks.yaml";
export const TAKT_RUNTIME_FILE = ".takt/runtime.yaml";
export const TAKT_CONFIG_FILE = ".takt/config.yaml";
export const TAKT_WORKFLOWS_DIRECTORY = ".takt/workflows";
const TAKT_RUNS_DIRECTORY = ".takt/runs";
const RECENT_RUN_LIMIT = 12;

export const GLOBAL_TAKT_RUNTIME_PATH = "~/.takt/runtime.yaml";
export const GLOBAL_TAKT_DIRECTOR_RUNTIME_PATH = "~/.takt/.takt/runtime.yaml";
export const GLOBAL_TAKT_CONFIG_PATH = "~/.takt/config.yaml";
export const PI_SETTINGS_PATH = "~/.pi/agent/settings.json";
export const PI_MODELS_PATH = "~/.pi/agent/models.json";
export const PI_MODELS_STORE_PATH = "~/.pi/agent/models-store.json";
export const PI_COMMANDCODE_MODELS_PATH = "~/.pi/agent/commandcode-models.json";

export interface TaktLocation {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
}

export interface TaktSnapshot {
  /** False when the project has no `.takt/tasks.yaml` yet. */
  readonly hasTasksFile: boolean;
  readonly tasksInvalid: boolean;
  readonly tasks: ReadonlyArray<TaktTask>;
  readonly runs: ReadonlyArray<TaktRun>;
  readonly workflows: ReadonlyArray<string>;
  readonly workflowDetails: ReadonlyArray<TaktWorkflowDefinition>;
  readonly runtimeExists: boolean;
  readonly runtimeInvalid: boolean;
  readonly runtimeError: string | null;
  readonly runtimeText: string;
  readonly runtimeDoc: TaktRuntimeDocument;
  readonly configText: string | null;
}

export interface TaktGlobalBundle {
  readonly globalRuntimeExists: boolean;
  readonly globalRuntimeInvalid: boolean;
  readonly globalRuntimeError: string | null;
  readonly globalRuntimeText: string;
  readonly globalRuntimeDoc: TaktRuntimeDocument;
  readonly directorRuntimeExists: boolean;
  readonly directorRuntimeInvalid: boolean;
  readonly directorRuntimeError: string | null;
  readonly directorRuntimeText: string;
  readonly directorRuntimeDoc: TaktRuntimeDocument;
  readonly globalConfigText: string | null;
  readonly piSettings: TaktPiSettingsInfo | null;
  readonly piCustomModels: ReadonlyArray<TaktPiStoreModel>;
  readonly piStoreModels: ReadonlyArray<TaktPiStoreModel>;
  readonly piCommandCodeModels: ReadonlyArray<TaktPiStoreModel>;
  readonly installedSdks: ReadonlyArray<string>;
}

export interface TaktProjectProbe {
  readonly hasTasksFile: boolean;
  readonly hasRuntimeFile: boolean;
  readonly hasWorkflows: boolean;
  readonly runningCount: number;
  readonly pendingCount: number;
  readonly failedCount: number;
  readonly defaultModelLabel: string | null;
  readonly defaultEffort: string;
}

export type TaktTextRead =
  | { readonly _tag: "ok"; readonly contents: string; readonly truncated: boolean }
  | { readonly _tag: "missing" }
  | { readonly _tag: "error" };

export type TaktWriteResult =
  | { readonly ok: true; readonly backedUp: boolean }
  | { readonly ok: false; readonly error: string };

export async function readTaktText(
  location: TaktLocation,
  relativePath: string,
): Promise<TaktTextRead> {
  const result = await executeAtomQuery(
    appAtomRegistry,
    projectEnvironment.readFile({
      environmentId: location.environmentId,
      input: { cwd: location.cwd, relativePath, allowMissing: true },
    }),
    { reportFailure: false, reportDefect: false, refresh: true },
  );
  if (result._tag === "Failure") return { _tag: "error" };
  if (result.value.exists === false) return { _tag: "missing" };
  return { _tag: "ok", contents: result.value.contents, truncated: result.value.truncated };
}

export async function writeTaktText(
  location: TaktLocation,
  relativePath: string,
  contents: string,
  options?: { readonly backupPreviousText?: string | null },
): Promise<TaktWriteResult> {
  let backedUp = false;
  const previous = options?.backupPreviousText;
  if (typeof previous === "string" && previous.trim() !== "" && previous !== contents) {
    const backupResult = await runAtomCommand(
      appAtomRegistry,
      projectEnvironment.writeFile,
      {
        environmentId: location.environmentId,
        input: {
          cwd: location.cwd,
          relativePath: `${relativePath}.bak`,
          contents: previous,
        },
      },
      { label: "Backup TAKT file", reportFailure: false },
    );
    if (backupResult._tag === "Success") backedUp = true;
  }

  const written = await runAtomCommand(
    appAtomRegistry,
    projectEnvironment.writeFile,
    {
      environmentId: location.environmentId,
      input: {
        cwd: location.cwd,
        relativePath,
        contents,
      },
    },
    { label: "Save TAKT file", reportFailure: false },
  );
  if (written._tag === "Failure") {
    const cause = squashAtomCommandFailure(written);
    const error = thrownErrorMessage(cause, m) ?? "ファイルに書き込めませんでした。";
    return { ok: false, error };
  }
  return { ok: true, backedUp };
}

/** Checks whether any registered project or tracked folder already allows direct writes into `~/.takt`. */
export function isGlobalTaktDirWritable(
  projects: ReadonlyArray<EnvironmentProject>,
  environmentId: EnvironmentId,
  globalTaktDir: string | null,
): boolean {
  if (!globalTaktDir) return false;
  for (const project of projects) {
    if (project.environmentId !== environmentId) continue;
    if (isPathInsideRoot(globalTaktDir, project.workspaceRoot)) return true;
    for (const folder of project.trackedFolders ?? []) {
      if (isPathInsideRoot(globalTaktDir, folder.path)) return true;
    }
  }
  return false;
}

/** Registers `~/.takt` as a tracked folder on an anchor project after explicit user consent. */
export async function enableGlobalTaktDirectWrite(input: {
  readonly environmentId: EnvironmentId;
  readonly anchorProjectId: ProjectId;
  readonly globalTaktDir: string;
}): Promise<{ readonly ok: true } | { readonly ok: false; readonly error: string }> {
  const result = await runAtomCommand(
    appAtomRegistry,
    projectEnvironment.update,
    {
      environmentId: input.environmentId,
      input: {
        projectId: input.anchorProjectId,
        trackFolders: [{ path: input.globalTaktDir, name: ".takt" }],
      },
    },
    { label: "Register ~/.takt folder for direct editing", reportFailure: false },
  );
  if (result._tag === "Failure") {
    const cause = squashAtomCommandFailure(result);
    const error = thrownErrorMessage(cause, m) ?? "~/.takt フォルダを登録できませんでした。";
    return { ok: false, error };
  }
  return { ok: true };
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
  return result.value.entries.filter(
    (entry) => entry.path.slice(0, Math.max(0, entry.path.lastIndexOf("/"))) === directoryPath,
  );
}

const baseName = (path: string) => path.slice(path.lastIndexOf("/") + 1);

async function readRecentRuns(location: TaktLocation): Promise<ReadonlyArray<TaktRun>> {
  const directories = (await listChildren(location, TAKT_RUNS_DIRECTORY))
    .filter((entry) => entry.kind === "directory")
    .map((entry) => baseName(entry.path))
    // Run folders start with a `YYYYMMDD-HHMMSS` stamp, so name order is time order.
    .toSorted((left, right) => right.localeCompare(left))
    .slice(0, RECENT_RUN_LIMIT);
  const runs = await Promise.all(
    directories.map(async (slug) => {
      const meta = await readTaktText(location, `${TAKT_RUNS_DIRECTORY}/${slug}/meta.json`);
      return meta._tag === "ok" ? parseTaktRunMeta(slug, meta.contents) : null;
    }),
  );
  return runs.filter((run): run is TaktRun => run !== null);
}

async function readWorkflowDefinitions(
  location: TaktLocation,
): Promise<ReadonlyArray<TaktWorkflowDefinition>> {
  const entries = (await listChildren(location, TAKT_WORKFLOWS_DIRECTORY))
    .filter((entry) => entry.kind === "file" && /\.ya?ml$/u.test(entry.path))
    .toSorted((left, right) => baseName(left.path).localeCompare(baseName(right.path)));
  const definitions = await Promise.all(
    entries.map(async (entry) => {
      const read = await readTaktText(location, entry.path);
      if (read._tag !== "ok") return null;
      return parseTaktWorkflowYaml(baseName(entry.path), entry.path, read.contents);
    }),
  );
  return definitions.filter((item): item is TaktWorkflowDefinition => item !== null);
}

export async function loadTaktSnapshot(location: TaktLocation): Promise<TaktSnapshot | null> {
  const [tasksFile, runtimeFile, configFile, runs, workflowDetails] = await Promise.all([
    readTaktText(location, TAKT_TASKS_FILE),
    readTaktText(location, TAKT_RUNTIME_FILE),
    readTaktText(location, TAKT_CONFIG_FILE),
    readRecentRuns(location),
    readWorkflowDefinitions(location),
  ]);
  if (tasksFile._tag === "error" && runtimeFile._tag === "error") return null;

  const parsedTasks =
    tasksFile._tag === "ok"
      ? parseTaktTasksYaml(tasksFile.contents)
      : { _tag: "ok" as const, tasks: [] };

  const runtimeText = runtimeFile._tag === "ok" ? runtimeFile.contents : "";
  const parsedRuntime =
    runtimeFile._tag === "ok"
      ? parseTaktRuntimeYaml(runtimeFile.contents)
      : { _tag: "ok" as const, doc: emptyTaktRuntimeDocument() };

  return {
    hasTasksFile: tasksFile._tag === "ok",
    tasksInvalid: parsedTasks._tag === "invalid",
    tasks: parsedTasks._tag === "ok" ? sortTaktTasks(parsedTasks.tasks) : [],
    runs,
    workflows: workflowDetails.map((workflow) => workflow.name),
    workflowDetails,
    runtimeExists: runtimeFile._tag === "ok",
    runtimeInvalid: parsedRuntime._tag === "invalid",
    runtimeError: parsedRuntime._tag === "invalid" ? parsedRuntime.message : null,
    runtimeText,
    runtimeDoc: parsedRuntime._tag === "ok" ? parsedRuntime.doc : emptyTaktRuntimeDocument(),
    configText: configFile._tag === "ok" ? configFile.contents : null,
  };
}

const SDK_PROBES: ReadonlyArray<{ readonly id: string; readonly probePath: string }> = [
  { id: "pi", probePath: "~/.takt/pi/sdk/package.json" },
  { id: "claude-sdk", probePath: "~/.takt/claude-sdk/sdk/package.json" },
  { id: "opencode", probePath: "~/.takt/opencode/sdk/package.json" },
  { id: "codex", probePath: "~/.takt/codex/sdk/package.json" },
];

export async function loadTaktGlobalBundle(location: TaktLocation): Promise<TaktGlobalBundle> {
  const [
    globalRuntime,
    directorRuntime,
    globalConfig,
    piSettingsRead,
    piModelsRead,
    piStoreRead,
    piCommandCodeRead,
    ...sdkReads
  ] = await Promise.all([
    readTaktText(location, GLOBAL_TAKT_RUNTIME_PATH),
    readTaktText(location, GLOBAL_TAKT_DIRECTOR_RUNTIME_PATH),
    readTaktText(location, GLOBAL_TAKT_CONFIG_PATH),
    readTaktText(location, PI_SETTINGS_PATH),
    readTaktText(location, PI_MODELS_PATH),
    readTaktText(location, PI_MODELS_STORE_PATH),
    readTaktText(location, PI_COMMANDCODE_MODELS_PATH),
    ...SDK_PROBES.map((probe) => readTaktText(location, probe.probePath)),
  ]);

  const globalText = globalRuntime._tag === "ok" ? globalRuntime.contents : "";
  const globalParsed =
    globalRuntime._tag === "ok"
      ? parseTaktRuntimeYaml(globalText)
      : { _tag: "ok" as const, doc: emptyTaktRuntimeDocument() };

  const directorText = directorRuntime._tag === "ok" ? directorRuntime.contents : "";
  const directorParsed =
    directorRuntime._tag === "ok"
      ? parseTaktRuntimeYaml(directorText)
      : { _tag: "ok" as const, doc: emptyTaktRuntimeDocument() };

  const installedSdks = SDK_PROBES.flatMap((probe, index) =>
    sdkReads[index]?._tag === "ok" ? [probe.id] : [],
  );

  return {
    globalRuntimeExists: globalRuntime._tag === "ok",
    globalRuntimeInvalid: globalParsed._tag === "invalid",
    globalRuntimeError: globalParsed._tag === "invalid" ? globalParsed.message : null,
    globalRuntimeText: globalText,
    globalRuntimeDoc: globalParsed._tag === "ok" ? globalParsed.doc : emptyTaktRuntimeDocument(),
    directorRuntimeExists: directorRuntime._tag === "ok",
    directorRuntimeInvalid: directorParsed._tag === "invalid",
    directorRuntimeError: directorParsed._tag === "invalid" ? directorParsed.message : null,
    directorRuntimeText: directorText,
    directorRuntimeDoc:
      directorParsed._tag === "ok" ? directorParsed.doc : emptyTaktRuntimeDocument(),
    globalConfigText: globalConfig._tag === "ok" ? globalConfig.contents : null,
    piSettings: piSettingsRead._tag === "ok" ? parsePiSettingsJson(piSettingsRead.contents) : null,
    piCustomModels: piModelsRead._tag === "ok" ? parsePiModelsJson(piModelsRead.contents) : [],
    piStoreModels: piStoreRead._tag === "ok" ? parsePiModelsStoreJson(piStoreRead.contents) : [],
    piCommandCodeModels:
      piCommandCodeRead._tag === "ok"
        ? parsePiCommandCodeModelsJson(piCommandCodeRead.contents)
        : [],
    installedSdks,
  };
}

export async function probeTaktProject(location: TaktLocation): Promise<TaktProjectProbe> {
  const [tasksRead, runtimeRead, workflowEntries] = await Promise.all([
    readTaktText(location, TAKT_TASKS_FILE),
    readTaktText(location, TAKT_RUNTIME_FILE),
    listChildren(location, TAKT_WORKFLOWS_DIRECTORY),
  ]);

  let runningCount = 0;
  let pendingCount = 0;
  let failedCount = 0;
  if (tasksRead._tag === "ok") {
    const parsed = parseTaktTasksYaml(tasksRead.contents);
    if (parsed._tag === "ok") {
      const counts = countTaktTasks(parsed.tasks);
      runningCount = counts.running;
      pendingCount = counts.pending;
      failedCount = counts.failed + counts.exceeded + counts.pr_failed;
    }
  }

  let defaultModelLabel: string | null = null;
  let defaultEffort = "";
  if (runtimeRead._tag === "ok") {
    const parsed = parseTaktRuntimeYaml(runtimeRead.contents);
    if (parsed._tag === "ok") {
      const defName = defaultProfileName(parsed.doc.provider);
      const profile = flattenProfile(parsed.doc.provider?.profiles, defName);
      if (profile?.model) {
        defaultModelLabel = profile.model.includes("/")
          ? profile.model.slice(profile.model.indexOf("/") + 1)
          : profile.model;
      } else if (profile?.provider) {
        defaultModelLabel = profile.provider;
      }
      defaultEffort = getProfileEffort(profile);
    }
  }

  return {
    hasTasksFile: tasksRead._tag === "ok",
    hasRuntimeFile: runtimeRead._tag === "ok",
    hasWorkflows: workflowEntries.some(
      (entry) => entry.kind === "file" && /\.ya?ml$/u.test(entry.path),
    ),
    runningCount,
    pendingCount,
    failedCount,
    defaultModelLabel,
    defaultEffort,
  };
}

export async function listTaktRunReports(
  location: TaktLocation,
  runSlug: string,
): Promise<ReadonlyArray<string>> {
  return (await listChildren(location, `${TAKT_RUNS_DIRECTORY}/${runSlug}/reports`))
    .filter((entry) => entry.kind === "file" && entry.path.endsWith(".md"))
    .map((entry) => entry.path)
    .toSorted((left, right) => left.localeCompare(right));
}
