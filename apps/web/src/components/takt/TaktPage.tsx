/* oxlint-disable t3code/no-untranslated-copy -- personal Japanese custom-ui TAKT studio */
import { useAtomValue } from "@effect/atom-react";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import type { ServerProvider } from "@t3tools/contracts";
import {
  BotIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CircleAlertIcon,
  CopyIcon,
  CpuIcon,
  ExternalLinkIcon,
  EyeIcon,
  EyeOffIcon,
  FileTextIcon,
  FolderGit2Icon,
  GitBranchIcon,
  HistoryIcon,
  LayersIcon,
  LayoutDashboardIcon,
  ListChecksIcon,
  MessageSquarePlusIcon,
  SearchIcon,
  SlidersHorizontalIcon,
  WorkflowIcon,
} from "lucide-react";
import { msg, T, useGT } from "gt-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { useComposerDraftStore } from "~/composerDraftStore";
import { isElectron } from "~/env";
import { writeTextToClipboard } from "~/hooks/useCopyToClipboard";
import { useNewThreadHandler } from "~/hooks/useHandleNewThread";
import { useStableCallback } from "~/hooks/useStableCallback";
import { m } from "~/i18n/messages";
import { cn } from "~/lib/utils";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import { useProjects } from "~/state/entities";
import {
  readEnvironmentProviders,
  useEnvironmentProviders,
  usePrimaryEnvironmentId,
} from "~/state/environments";
import { serverEnvironment } from "~/state/server";
import { formatRelativeTimeLabel } from "~/timestampFormat";

import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../ui/empty";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../ui/input-group";
import { RefreshIcon } from "../ui/refresh-icon";
import { SidebarInset } from "../ui/sidebar";
import { toastManager } from "../ui/toast";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "../WorkspaceBreadcrumb";
import { WorkspacePageContainer } from "../WorkspacePageContainer";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import {
  buildTaktModelCatalog,
  collectTaktQuotaSnapshots,
  deriveGlobalTaktDirectory,
  type TaktCatalogModel,
} from "./taktCatalog";
import {
  enableGlobalTaktDirectWrite,
  GLOBAL_TAKT_DIRECTOR_RUNTIME_PATH,
  GLOBAL_TAKT_RUNTIME_PATH,
  isGlobalTaktDirWritable,
  listTaktRunReports,
  loadTaktGlobalBundle,
  loadTaktSnapshot,
  probeTaktProject,
  readTaktText,
  TAKT_RUNTIME_FILE,
  TAKT_TASKS_FILE,
  TAKT_WORKFLOWS_DIRECTORY,
  writeTaktText,
  type TaktGlobalBundle,
  type TaktLocation,
  type TaktProjectProbe,
  type TaktSnapshot,
} from "./taktData";
import {
  countTaktTasks,
  TAKT_TASK_STATUSES,
  taktTaskActivityAt,
  taktTaskOrderPath,
  type TaktRun,
  type TaktTask,
  type TaktTaskStatus,
} from "./taktModel";
import {
  buildUpdatedProfile,
  emptyTaktRuntimeDocument,
  resolveRoleSeat,
  serializeTaktRuntimeYaml,
  updateRoleInRuntime,
  upsertRuntimeProfile,
  type TaktRuntimeDocument,
} from "./taktRuntime";
import {
  ManagerDirectorPanel,
  ModelAtlasPanel,
  RuntimeWorkbench,
  type RuntimeSaveControls,
} from "./TaktRuntimeWorkbench";
import {
  CUSTOM_UI_SHARE_MODE_STORAGE_KEY,
  deriveHomeDirectory,
  maskHomeDirectoryInPath,
} from "../pi/piModel";
import { TaktProjectSetupCard, type TaktProjectInitPayload } from "./TaktProjectSetup";
import { TaktWebUiFrame } from "./TaktWebUiFrame";
import { TaktWorkflowStudio } from "./TaktWorkflowStudio";

const POLL_INTERVAL_MS = 4_000;
const GLOBAL_CONTEXT_KEY = "__global__";
const TAKT_PROVIDER_ID = "takt";

type BadgeVariant = "info" | "outline" | "error" | "warning" | "success" | "secondary";
type ProjectViewTab = "workflows" | "webui" | "runtime" | "models" | "tasks" | "runs";
type GlobalViewTab = "manager" | "webui" | "models" | "runtime";

const STATUS_PRESENTATION: Record<
  TaktTaskStatus,
  { readonly label: string; readonly variant: BadgeVariant }
> = {
  running: { label: msg("実行中"), variant: "info" },
  pending: { label: msg("待機中"), variant: "secondary" },
  failed: { label: msg("失敗"), variant: "error" },
  exceeded: { label: msg("上限超過"), variant: "warning" },
  pr_failed: { label: msg("PR失敗"), variant: "warning" },
  completed: { label: msg("完了"), variant: "success" },
  unknown: { label: msg("不明"), variant: "outline" },
};

const RUN_STATUS_VARIANT: Record<string, BadgeVariant> = {
  running: "info",
  completed: "success",
  failed: "error",
  aborted: "warning",
  exceeded: "warning",
};

const COMMANDS: ReadonlyArray<{ readonly command: string; readonly description: string }> = [
  { command: "takt run", description: msg("待機中のタスクをすべて実行") },
  { command: "takt watch", description: msg("タスクを監視して自動実行") },
  { command: "takt manager", description: msg("プロジェクトのマネージャー対話を起動") },
  { command: "takt director", description: msg("全体統括ディレクター対話を起動") },
  { command: "takt list", description: msg("タスクブランチの一覧とマージ") },
  { command: "takt resume", description: msg("最後に失敗した実行を再開") },
];

const projectKey = (project: EnvironmentProject) =>
  `${project.environmentId}\u0000${project.workspaceRoot}`;

function readStoredShareMode(): boolean {
  try {
    return window.localStorage.getItem(CUSTOM_UI_SHARE_MODE_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

function storeShareMode(enabled: boolean) {
  try {
    window.localStorage.setItem(CUSTOM_UI_SHARE_MODE_STORAGE_KEY, enabled ? "1" : "0");
  } catch {
    // A blocked store only forgets the choice for the next visit.
  }
}

function findTaktProvider(project: EnvironmentProject): ServerProvider | null {
  const providers = readEnvironmentProviders(project.environmentId) ?? [];
  return (
    providers.find((provider) => String(provider.instanceId) === TAKT_PROVIDER_ID) ??
    providers.find((provider) => provider.displayName?.toUpperCase() === "TAKT") ??
    null
  );
}

function relative(iso: string | null): string {
  return iso === null ? "" : formatRelativeTimeLabel(iso);
}

function absolute(iso: string | null): string {
  if (iso === null) return "";
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString();
}

/** Polls `.takt/` for the selected project because TAKT writes it from its own process. */
function useTaktSnapshot(location: TaktLocation | null) {
  const environmentId = location?.environmentId ?? null;
  const cwd = location?.cwd ?? null;
  const [loaded, setLoaded] = useState<{
    readonly key: string;
    readonly snapshot: TaktSnapshot | null;
    readonly loadedAt: number;
  } | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const inFlight = useRef(false);
  const key = environmentId === null || cwd === null ? null : `${environmentId}\u0000${cwd}`;

  const load = useStableCallback(async () => {
    if (environmentId === null || cwd === null || key === null || inFlight.current) return;
    inFlight.current = true;
    setRefreshing(true);
    try {
      const snapshot = await loadTaktSnapshot({ environmentId, cwd });
      setLoaded({ key, snapshot, loadedAt: Date.now() });
    } finally {
      inFlight.current = false;
      setRefreshing(false);
    }
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- polls .takt/ for the selected project; TAKT updates it from another process with no event to follow
  useEffect(() => {
    if (key === null) return;
    void load();
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, POLL_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [key, load]);

  const current = loaded !== null && loaded.key === key ? loaded : null;
  return {
    snapshot: current?.snapshot ?? null,
    loading: key !== null && current === null,
    failed: current !== null && current.snapshot === null,
    loadedAt: current?.loadedAt ?? null,
    refreshing,
    refresh: load,
  };
}

/** Loads `~/.takt/` (global & director runtime) and `~/.pi/agent/` (enabled models & extensions). */
function useTaktGlobalBundle(location: TaktLocation | null) {
  const environmentId = location?.environmentId ?? null;
  const cwd = location?.cwd ?? null;
  const [loaded, setLoaded] = useState<{
    readonly key: string;
    readonly bundle: TaktGlobalBundle;
    readonly loadedAt: number;
  } | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const inFlight = useRef(false);
  const key = environmentId === null || cwd === null ? null : `${environmentId}\u0000${cwd}`;

  const load = useStableCallback(async () => {
    if (environmentId === null || cwd === null || key === null || inFlight.current) return;
    inFlight.current = true;
    setRefreshing(true);
    try {
      const bundle = await loadTaktGlobalBundle({ environmentId, cwd });
      setLoaded({ key, bundle, loadedAt: Date.now() });
    } finally {
      inFlight.current = false;
      setRefreshing(false);
    }
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads global ~/.takt/ and ~/.pi/agent/ once per environment and refreshes on explicit reload or save
  useEffect(() => {
    if (key === null) return;
    void load();
  }, [key, load]);

  const current = loaded !== null && loaded.key === key ? loaded : null;
  return {
    bundle: current?.bundle ?? null,
    loading: key !== null && current === null,
    loadedAt: current?.loadedAt ?? null,
    refreshing,
    refresh: load,
  };
}

/** Probes each project's `.takt/` status once per project list for the left rail switcher. */
function useTaktProjectProbes(projects: ReadonlyArray<EnvironmentProject>) {
  const [found, setFound] = useState<{
    readonly signature: string;
    readonly map: ReadonlyMap<string, TaktProjectProbe>;
  } | null>(null);
  const signature = projects.map(projectKey).join("\n");

  const probeAll = useStableCallback(async () => {
    const entries = await Promise.all(
      projects.map(async (candidate) => {
        const probe = await probeTaktProject({
          environmentId: candidate.environmentId,
          cwd: candidate.workspaceRoot,
        });
        return [projectKey(candidate), probe] as const;
      }),
    );
    setFound({ signature, map: new Map(entries) });
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- probes each registered project's .takt/ metadata for the switcher rail; no server index reports TAKT status
  useEffect(() => {
    if (signature === "") return;
    void probeAll();
  }, [signature, probeAll]);

  return {
    probes: found !== null && found.signature === signature ? found.map : null,
    refreshProbes: probeAll,
  };
}

/** Reads one text file under the project when `path` changes. */
function useTaktText(location: TaktLocation | null, path: string | null) {
  const [state, setState] = useState<{
    readonly key: string;
    readonly text: string | null;
    readonly truncated: boolean;
  } | null>(null);
  const environmentId = location?.environmentId ?? null;
  const cwd = location?.cwd ?? null;
  const key =
    environmentId === null || cwd === null || path === null
      ? null
      : `${environmentId}\u0000${cwd}\u0000${path}`;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads the file the selection points at; the server sends no change event for .takt files
  useEffect(() => {
    if (key === null || environmentId === null || cwd === null || path === null) return;
    let cancelled = false;
    void readTaktText({ environmentId, cwd }, path).then((result) => {
      if (cancelled) return;
      setState({
        key,
        text: result._tag === "ok" ? result.contents : null,
        truncated: result._tag === "ok" && result.truncated,
      });
    });
    return () => {
      cancelled = true;
    };
  }, [key, environmentId, cwd, path]);

  const current = state !== null && state.key === key ? state : null;
  return {
    text: current?.text ?? null,
    truncated: current?.truncated ?? false,
    loading: key !== null && current === null,
  };
}

function StatusBadge({ status }: { readonly status: TaktTaskStatus }) {
  const presentation = STATUS_PRESENTATION[status];
  return (
    <Badge variant={presentation.variant} size="default">
      {status === "running" ? (
        <span aria-hidden className="size-1.5 animate-pulse rounded-full bg-current" />
      ) : null}
      {m(presentation.label)}
    </Badge>
  );
}

function DetailRow({
  label,
  children,
}: {
  readonly label: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <div className="grid grid-cols-[7rem_minmax(0,1fr)] gap-3 py-1.5 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}

function TextBlock({ text, truncated }: { readonly text: string; readonly truncated: boolean }) {
  return (
    <div className="flex flex-col gap-1">
      <pre className="max-h-96 overflow-auto rounded-md border bg-muted/40 p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap">
        {text}
      </pre>
      {truncated ? (
        <p className="text-xs text-muted-foreground">
          <T>長いため途中までを表示しています。</T>
        </p>
      ) : null}
    </div>
  );
}

function TaskRow({
  task,
  selected,
  onSelect,
}: {
  readonly task: TaktTask;
  readonly selected: boolean;
  readonly onSelect: () => void;
}) {
  const activity = taktTaskActivityAt(task);
  return (
    <li>
      <button
        type="button"
        onClick={onSelect}
        aria-pressed={selected}
        className={cn(
          "flex w-full flex-col gap-1 rounded-md px-3 py-2 text-left outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
          selected && "bg-accent",
        )}
      >
        <span className="flex min-w-0 items-center gap-2">
          <StatusBadge status={task.status} />
          <span className="min-w-0 flex-1 truncate font-medium text-sm">{task.name}</span>
          <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
            {relative(activity === "" ? null : activity)}
          </span>
        </span>
        {task.summary !== null ? (
          <span className="line-clamp-2 text-xs text-muted-foreground">{task.summary}</span>
        ) : null}
        {task.workflow !== null || task.branch !== null ? (
          <span className="flex min-w-0 flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
            {task.workflow !== null ? (
              <span className="inline-flex items-center gap-1">
                <WorkflowIcon aria-hidden className="size-3" />
                {task.workflow}
              </span>
            ) : null}
            {task.branch !== null ? (
              <span className="inline-flex min-w-0 items-center gap-1">
                <GitBranchIcon aria-hidden className="size-3" />
                <span className="truncate">{task.branch}</span>
              </span>
            ) : null}
          </span>
        ) : null}
      </button>
    </li>
  );
}

function TaskDetail({
  task,
  location,
  onAskTakt,
}: {
  readonly task: TaktTask;
  readonly location: TaktLocation;
  readonly onAskTakt: (prompt: string) => void;
}) {
  const gt = useGT();
  const orderPath = task.content === null ? taktTaskOrderPath(task) : null;
  const order = useTaktText(location, orderPath);
  const orderText = task.content ?? order.text;

  const followUpPrompt =
    task.status === "failed" || task.status === "exceeded" || task.status === "pr_failed"
      ? `TAKTのタスク「${task.name}」が ${task.status} で止まりました。原因を確認して、再実行か修正の方針を提案してください。`
      : `TAKTのタスク「${task.name}」の状況を確認してください。`;

  return (
    <section
      aria-label={gt`Task detail`}
      className="flex min-w-0 flex-col gap-4 rounded-lg border bg-card p-4"
    >
      <header className="flex min-w-0 flex-col gap-2">
        <div className="flex items-center gap-2">
          <StatusBadge status={task.status} />
          {task.waitingReason !== null ? (
            <Badge variant="outline">{task.waitingReason}</Badge>
          ) : null}
        </div>
        <h2 className="break-words text-base font-semibold">{task.name}</h2>
        {task.summary !== null ? (
          <p className="text-sm text-muted-foreground">{task.summary}</p>
        ) : null}
      </header>

      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={() => onAskTakt(followUpPrompt)}>
          <MessageSquarePlusIcon />
          <T>TAKTに相談</T>
        </Button>
        {task.prUrl !== null ? (
          <Button
            size="sm"
            variant="outline"
            render={<a href={task.prUrl} target="_blank" rel="noreferrer" />}
          >
            <ExternalLinkIcon />
            <T>PRを開く</T>
          </Button>
        ) : null}
      </div>

      {task.failure !== null ? (
        <div className="flex flex-col gap-1 rounded-md border border-destructive/30 bg-destructive/6 p-3 text-sm">
          <p className="flex items-center gap-1.5 font-medium text-destructive-foreground">
            <CircleAlertIcon aria-hidden className="size-4" />
            <T>失敗の内容</T>
            {task.failure.step !== null ? (
              <span className="font-normal text-muted-foreground">({task.failure.step})</span>
            ) : null}
          </p>
          {task.failure.error !== null ? (
            <p className="break-words whitespace-pre-wrap">{task.failure.error}</p>
          ) : null}
          {task.failure.lastMessage !== null ? (
            <p className="line-clamp-6 break-words whitespace-pre-wrap text-xs text-muted-foreground">
              {task.failure.lastMessage}
            </p>
          ) : null}
        </div>
      ) : null}

      <dl className="divide-y">
        {task.workflow !== null ? (
          <DetailRow label={<T>ワークフロー</T>}>{task.workflow}</DetailRow>
        ) : null}
        <DetailRow label={<T>作成</T>}>{absolute(task.createdAt)}</DetailRow>
        {task.startedAt !== null ? (
          <DetailRow label={<T>開始</T>}>{absolute(task.startedAt)}</DetailRow>
        ) : null}
        {task.completedAt !== null ? (
          <DetailRow label={<T>終了</T>}>{absolute(task.completedAt)}</DetailRow>
        ) : null}
        {task.branch !== null ? (
          <DetailRow label={<T>ブランチ</T>}>
            <code className="font-mono text-xs">{task.branch}</code>
            {task.baseBranch !== null ? (
              <span className="text-muted-foreground"> ← {task.baseBranch}</span>
            ) : null}
          </DetailRow>
        ) : null}
        {task.worktreePath !== null ? (
          <DetailRow label={<T>worktree</T>}>
            <code className="font-mono text-xs break-all">{task.worktreePath}</code>
          </DetailRow>
        ) : null}
        {task.runSlug !== null ? (
          <DetailRow label={<T>実行ID</T>}>
            <code className="font-mono text-xs break-all">{task.runSlug}</code>
          </DetailRow>
        ) : null}
        {task.issue !== null ? <DetailRow label={<T>Issue</T>}>#{task.issue}</DetailRow> : null}
      </dl>

      <div className="flex flex-col gap-2">
        <h3 className="flex items-center gap-1.5 text-sm font-medium">
          <FileTextIcon aria-hidden className="size-4 text-muted-foreground" />
          <T>依頼内容</T>
          {orderPath !== null ? (
            <code className="font-mono text-xs font-normal text-muted-foreground">{orderPath}</code>
          ) : null}
        </h3>
        {orderText !== null ? (
          <TextBlock text={orderText} truncated={order.truncated} />
        ) : order.loading ? (
          <p className="text-sm text-muted-foreground">
            <T>読み込み中…</T>
          </p>
        ) : (
          <p className="text-sm text-muted-foreground">
            <T>依頼内容のファイルが見つかりません。</T>
          </p>
        )}
      </div>
    </section>
  );
}

function TasksView({
  snapshot,
  location,
  onAskTakt,
}: {
  readonly snapshot: TaktSnapshot;
  readonly location: TaktLocation;
  readonly onAskTakt: (prompt: string) => void;
}) {
  const gt = useGT();
  const [filter, setFilter] = useState<TaktTaskStatus | "all">("all");
  const [selectedName, setSelectedName] = useState<string | null>(null);
  const counts = countTaktTasks(snapshot.tasks);
  const visible =
    filter === "all" ? snapshot.tasks : snapshot.tasks.filter((task) => task.status === filter);
  const selected =
    visible.find((task) => task.name === selectedName) ??
    visible.find((task) => task.status === "running") ??
    visible[0] ??
    null;

  if (snapshot.tasks.length === 0) {
    return (
      <Empty size="compact">
        <EmptyHeader>
          <EmptyTitle>
            <T>タスクはまだありません</T>
          </EmptyTitle>
          <EmptyDescription>
            <T>
              右上の「新しい依頼」からTAKTに頼むか、ターミナルで takt add
              を実行するとここに並びます。
            </T>
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <div role="group" aria-label={gt`Filter tasks by status`} className="flex flex-wrap gap-1.5">
        <Button
          size="xs"
          variant={filter === "all" ? "secondary" : "ghost-muted"}
          onClick={() => setFilter("all")}
        >
          <T>すべて</T>
          <span className="tabular-nums">{snapshot.tasks.length}</span>
        </Button>
        {TAKT_TASK_STATUSES.filter((status) => counts[status] > 0).map((status) => (
          <Button
            key={status}
            size="xs"
            variant={filter === status ? "secondary" : "ghost-muted"}
            onClick={() => setFilter(status)}
          >
            {m(STATUS_PRESENTATION[status].label)}
            <span className="tabular-nums">{counts[status]}</span>
          </Button>
        ))}
      </div>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <ul className="flex min-w-0 flex-col gap-0.5 self-start rounded-lg border p-1">
          {visible.map((task) => (
            <TaskRow
              key={task.name}
              task={task}
              selected={selected?.name === task.name}
              onSelect={() => setSelectedName(task.name)}
            />
          ))}
        </ul>
        {selected !== null ? (
          <TaskDetail
            key={selected.name}
            task={selected}
            location={location}
            onAskTakt={onAskTakt}
          />
        ) : null}
      </div>
    </div>
  );
}

function RunDetail({ run, location }: { readonly run: TaktRun; readonly location: TaktLocation }) {
  const [reports, setReports] = useState<{
    readonly slug: string;
    readonly paths: ReadonlyArray<string>;
  } | null>(null);
  const [selectedReport, setSelectedReport] = useState<string | null>(null);

  const { environmentId, cwd } = location;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- lists the run's report files when another run is opened; the server sends no change event for .takt files
  useEffect(() => {
    let cancelled = false;
    void listTaktRunReports({ environmentId, cwd }, run.slug).then((paths) => {
      if (!cancelled) setReports({ slug: run.slug, paths });
    });
    return () => {
      cancelled = true;
    };
  }, [environmentId, cwd, run.slug]);

  const paths = reports?.slug === run.slug ? reports.paths : null;
  const reportPath =
    paths === null ? null : (paths.find((path) => path === selectedReport) ?? paths.at(-1) ?? null);
  const report = useTaktText(location, reportPath);

  return (
    <section className="flex min-w-0 flex-col gap-4 rounded-lg border bg-card p-4">
      <header className="flex flex-col gap-1">
        <code className="font-mono text-xs break-all text-muted-foreground">{run.slug}</code>
        {run.task !== null ? (
          <p className="line-clamp-4 text-sm whitespace-pre-wrap">{run.task}</p>
        ) : null}
      </header>
      <dl className="divide-y">
        {run.currentStep !== null ? (
          <DetailRow label={<T>ステップ</T>}>{run.currentStep}</DetailRow>
        ) : null}
        {run.iterations !== null ? (
          <DetailRow label={<T>反復</T>}>{run.iterations}</DetailRow>
        ) : null}
        <DetailRow label={<T>開始</T>}>{absolute(run.startTime)}</DetailRow>
        {run.endTime !== null ? (
          <DetailRow label={<T>終了</T>}>{absolute(run.endTime)}</DetailRow>
        ) : null}
      </dl>
      <div className="flex flex-col gap-2">
        <h3 className="text-sm font-medium">
          <T>レポート</T>
        </h3>
        {paths === null ? (
          <p className="text-sm text-muted-foreground">
            <T>読み込み中…</T>
          </p>
        ) : paths.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            <T>この実行にはレポートがありません。</T>
          </p>
        ) : (
          <>
            <div className="flex flex-wrap gap-1.5">
              {paths.map((path) => (
                <Button
                  key={path}
                  size="xs"
                  variant={path === reportPath ? "secondary" : "ghost-muted"}
                  onClick={() => setSelectedReport(path)}
                >
                  {path.slice(path.lastIndexOf("/") + 1)}
                </Button>
              ))}
            </div>
            {report.text !== null ? (
              <TextBlock text={report.text} truncated={report.truncated} />
            ) : null}
          </>
        )}
      </div>
    </section>
  );
}

function RunsView({
  snapshot,
  location,
}: {
  readonly snapshot: TaktSnapshot;
  readonly location: TaktLocation;
}) {
  const [selectedSlug, setSelectedSlug] = useState<string | null>(null);
  const selected =
    snapshot.runs.find((run) => run.slug === selectedSlug) ?? snapshot.runs[0] ?? null;

  if (snapshot.runs.length === 0) {
    return (
      <Empty size="compact">
        <EmptyHeader>
          <EmptyTitle>
            <T>実行履歴はまだありません</T>
          </EmptyTitle>
        </EmptyHeader>
      </Empty>
    );
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
      <ul className="flex min-w-0 flex-col gap-0.5 self-start rounded-lg border p-1">
        {snapshot.runs.map((run) => (
          <li key={run.slug}>
            <button
              type="button"
              onClick={() => setSelectedSlug(run.slug)}
              aria-pressed={selected?.slug === run.slug}
              className={cn(
                "flex w-full flex-col gap-1 rounded-md px-3 py-2 text-left outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                selected?.slug === run.slug && "bg-accent",
              )}
            >
              <span className="flex min-w-0 items-center gap-2">
                <Badge variant={RUN_STATUS_VARIANT[run.status ?? ""] ?? "outline"}>
                  {run.status ?? "?"}
                </Badge>
                <span className="min-w-0 flex-1 truncate text-sm">
                  {run.task?.split("\n")[0] ?? run.slug}
                </span>
                <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                  {relative(run.endTime ?? run.updatedAt ?? run.startTime)}
                </span>
              </span>
              {run.currentStep !== null ? (
                <span className="text-xs text-muted-foreground">
                  {run.currentStep}
                  {run.iterations !== null ? ` · ${run.iterations}` : ""}
                </span>
              ) : null}
            </button>
          </li>
        ))}
      </ul>
      {selected !== null ? (
        <RunDetail key={selected.slug} run={selected} location={location} />
      ) : null}
    </div>
  );
}

function CommandsCard() {
  const copy = (command: string) => {
    void writeTextToClipboard(command)
      .then(() =>
        toastManager.add({ type: "success", title: m(msg`${{ command }} をコピーしました`) }),
      )
      .catch(() => toastManager.add({ type: "error", title: m(msg("コピーできませんでした")) }));
  };
  return (
    <section className="flex flex-col gap-2 rounded-lg border bg-card p-4">
      <h2 className="text-sm font-medium">
        <T>よく使うコマンド</T>
      </h2>
      <ul className="grid gap-1 sm:grid-cols-2">
        {COMMANDS.map((entry) => (
          <li key={entry.command} className="flex items-center gap-2 text-xs">
            <code className="w-28 shrink-0 font-mono">{entry.command}</code>
            <span className="min-w-0 flex-1 truncate text-muted-foreground">
              {m(entry.description)}
            </span>
            <Button
              size="icon-xs"
              variant="ghost-muted"
              aria-label={m(msg`${{ command: entry.command }} をコピー`)}
              onClick={() => copy(entry.command)}
            >
              <CopyIcon />
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function SummaryStrip({ snapshot }: { readonly snapshot: TaktSnapshot }) {
  const counts = countTaktTasks(snapshot.tasks);
  const tiles: ReadonlyArray<{ readonly status: TaktTaskStatus; readonly emphasis: boolean }> = [
    { status: "running", emphasis: counts.running > 0 },
    { status: "pending", emphasis: false },
    { status: "failed", emphasis: counts.failed > 0 },
    { status: "completed", emphasis: false },
  ];
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      {tiles.map(({ status, emphasis }) => (
        <div
          key={status}
          className={cn(
            "flex flex-col gap-0.5 rounded-lg border bg-card px-3 py-2",
            emphasis && status === "running" && "border-info/40",
            emphasis && status === "failed" && "border-destructive/40",
          )}
        >
          <span className="text-xs text-muted-foreground">
            {m(STATUS_PRESENTATION[status].label)}
          </span>
          <span className="text-xl font-semibold tabular-nums">
            {status === "failed"
              ? counts.failed + counts.exceeded + counts.pr_failed
              : counts[status]}
          </span>
        </div>
      ))}
    </div>
  );
}

function ContextRail({
  selectedContext,
  projects,
  probes,
  globalBundle,
  shareMode,
  onToggleShareMode,
  onSelect,
}: {
  readonly selectedContext: string;
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly probes: ReadonlyMap<string, TaktProjectProbe> | null;
  readonly globalBundle: TaktGlobalBundle | null;
  readonly shareMode: boolean;
  readonly onToggleShareMode: () => void;
  readonly onSelect: (key: string) => void;
}) {
  const [filter, setFilter] = useState("");
  const [projectsCollapsed, setProjectsCollapsed] = useState<boolean>(true);
  const toggleProjectsCollapsed = () => {
    setProjectsCollapsed((prev) => !prev);
  };
  const managerSeat = globalBundle
    ? resolveRoleSeat("manager", globalBundle.globalRuntimeDoc, globalBundle.directorRuntimeDoc)
    : null;
  const directorSeat = globalBundle
    ? resolveRoleSeat("director", globalBundle.globalRuntimeDoc, globalBundle.directorRuntimeDoc)
    : null;

  const trimmed = filter.trim().toLowerCase();
  const visibleProjects =
    trimmed === ""
      ? projects
      : projects.filter(
          (project) =>
            project.title.toLowerCase().includes(trimmed) ||
            project.workspaceRoot.toLowerCase().includes(trimmed),
        );

  const shortModel = (model: string | null) =>
    !model ? "未設定" : model.includes("/") ? model.slice(model.indexOf("/") + 1) : model;

  return (
    <aside
      aria-label="TAKT コンテキスト切替"
      className="flex shrink-0 flex-col gap-3 border-b bg-muted/15 p-3 lg:w-64 lg:border-r lg:border-b-0 lg:overflow-y-auto"
    >
      <div className="flex flex-col gap-1">
        <span className="px-1.5 text-2xs font-semibold uppercase tracking-wide text-muted-foreground">
          マネージャー / 全体
        </span>
        <button
          type="button"
          onClick={() => onSelect(GLOBAL_CONTEXT_KEY)}
          aria-current={selectedContext === GLOBAL_CONTEXT_KEY ? "page" : undefined}
          className={cn(
            "flex w-full flex-col gap-1 rounded-lg border px-3 py-2.5 text-left outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
            selectedContext === GLOBAL_CONTEXT_KEY
              ? "border-primary/50 bg-accent shadow-xs"
              : "border-transparent bg-card/70",
          )}
        >
          <span className="flex items-center gap-2">
            <BotIcon aria-hidden className="size-4 shrink-0 text-primary" />
            <span className="min-w-0 flex-1 truncate text-sm font-semibold">
              マネージャー・全体
            </span>
            <Badge size="sm" variant="outline">
              ~/.takt
            </Badge>
          </span>
          {managerSeat ? (
            <span className="flex flex-wrap items-center gap-1 text-2xs text-muted-foreground">
              <span className="truncate font-mono">
                {shortModel(managerSeat.model)}
                {managerSeat.effort ? ` · ${managerSeat.effort}` : ""}
              </span>
              {directorSeat?.source === "dedicated" ? (
                <Badge size="sm" variant="info">
                  Director個別
                </Badge>
              ) : null}
            </span>
          ) : (
            <span className="text-2xs text-muted-foreground">読み込み中…</span>
          )}
        </button>
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-1.5">
        {shareMode ? (
          <div className="space-y-2 rounded-lg border border-border/70 bg-card/60 p-2.5">
            <div className="flex items-center gap-1.5 text-xs font-medium text-foreground">
              <EyeOffIcon aria-hidden className="size-3.5 text-muted-foreground" />
              <span>共有モード有効</span>
            </div>
            <p className="text-2xs text-muted-foreground">
              プロジェクト一覧とユーザー名パスを隠しています。
            </p>
            <Button size="xs" variant="outline" onClick={onToggleShareMode}>
              <span>共有モードを解除</span>
            </Button>
          </div>
        ) : (
          <>
            <button
              type="button"
              aria-expanded={!projectsCollapsed}
              onClick={toggleProjectsCollapsed}
              className="flex w-full items-center justify-between gap-1.5 rounded-md px-1.5 py-1 text-left text-2xs font-semibold uppercase tracking-wide text-muted-foreground transition-colors hover:bg-accent hover:text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
            >
              <span className="flex items-center gap-1">
                {projectsCollapsed ? (
                  <ChevronRightIcon aria-hidden className="size-3.5 shrink-0" />
                ) : (
                  <ChevronDownIcon aria-hidden className="size-3.5 shrink-0" />
                )}
                <span>プロジェクト ({projects.length})</span>
              </span>
              <span className="text-3xs font-normal normal-case">
                {projectsCollapsed ? "非表示中" : "折りたたむ"}
              </span>
            </button>

            {projectsCollapsed ? (
              <p className="px-1.5 text-2xs text-muted-foreground">
                プロジェクト一覧を折りたたんでいます。
              </p>
            ) : (
              <>
                {projects.length >= 5 ? (
                  <InputGroup>
                    <InputGroupAddon align="inline-start">
                      <SearchIcon aria-hidden className="size-3.5 text-muted-foreground" />
                    </InputGroupAddon>
                    <InputGroupInput
                      size="compact"
                      value={filter}
                      onChange={(event) => setFilter(event.target.value)}
                      placeholder="プロジェクトを絞り込み…"
                      aria-label="プロジェクトを絞り込み"
                    />
                  </InputGroup>
                ) : null}

                <ul className="flex gap-1 overflow-x-auto pb-1 lg:flex-col lg:overflow-x-visible lg:pb-0">
                  {visibleProjects.map((candidate) => {
                    const key = projectKey(candidate);
                    const probe = probes?.get(key);
                    const active = selectedContext === key;
                    const hasTakt =
                      probe !== undefined &&
                      (probe.hasTasksFile || probe.hasRuntimeFile || probe.hasWorkflows);

                    return (
                      <li key={key} className="shrink-0 lg:shrink">
                        <button
                          type="button"
                          onClick={() => onSelect(key)}
                          aria-current={active ? "page" : undefined}
                          className={cn(
                            "flex w-48 flex-col gap-1 rounded-lg border px-2.5 py-2 text-left outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset lg:w-full",
                            active
                              ? "border-primary/50 bg-accent shadow-xs"
                              : "border-transparent bg-transparent",
                          )}
                        >
                          <span className="flex min-w-0 items-center gap-1.5">
                            <span
                              aria-hidden
                              className={cn(
                                "size-2 shrink-0 rounded-full",
                                (probe?.runningCount ?? 0) > 0
                                  ? "animate-pulse bg-info"
                                  : hasTakt
                                    ? "bg-success"
                                    : "bg-muted-foreground/30",
                              )}
                            />
                            <span className="min-w-0 flex-1 truncate text-xs font-medium">
                              {candidate.title}
                            </span>
                            {probe?.hasRuntimeFile ? (
                              <Badge size="sm" variant="info">
                                固有
                              </Badge>
                            ) : !hasTakt && probe !== undefined ? (
                              <Badge size="sm" variant="outline">
                                未導入
                              </Badge>
                            ) : null}
                          </span>
                          <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 pl-3.5 text-2xs text-muted-foreground">
                            {probe?.defaultModelLabel ? (
                              <span className="truncate font-mono">
                                {probe.defaultModelLabel}
                                {probe.defaultEffort ? ` · ${probe.defaultEffort}` : ""}
                              </span>
                            ) : hasTakt ? (
                              <span>全体設定を継承</span>
                            ) : (
                              <span>クリックで初回導入</span>
                            )}
                            {(probe?.runningCount ?? 0) > 0 ? (
                              <span className="font-medium text-info-foreground">
                                実行{probe!.runningCount}
                              </span>
                            ) : null}
                            {(probe?.failedCount ?? 0) > 0 ? (
                              <span className="font-medium text-destructive-foreground">
                                失敗{probe!.failedCount}
                              </span>
                            ) : null}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </>
            )}
          </>
        )}
      </div>
    </aside>
  );
}

export function TaktPage() {
  const gt = useGT();
  const allProjects = useProjects().filter((project) => project.isScratch !== true);
  const { probes, refreshProbes } = useTaktProjectProbes(allProjects);

  const projects = allProjects.toSorted((left, right) => {
    const lp = probes?.get(projectKey(left));
    const rp = probes?.get(projectKey(right));
    const lScore = lp
      ? Number(lp.runningCount > 0) * 8 +
        Number(lp.hasRuntimeFile) * 4 +
        Number(lp.hasWorkflows) * 2 +
        Number(lp.hasTasksFile)
      : 0;
    const rScore = rp
      ? Number(rp.runningCount > 0) * 8 +
        Number(rp.hasRuntimeFile) * 4 +
        Number(rp.hasWorkflows) * 2 +
        Number(rp.hasTasksFile)
      : 0;
    return rScore - lScore;
  });

  const handleNewThread = useNewThreadHandler();
  const [selectedContext, setSelectedContext] = useState<string>(GLOBAL_CONTEXT_KEY);
  const [shareMode, setShareMode] = useState<boolean>(readStoredShareMode);
  const [projectTab, setProjectTab] = useState<ProjectViewTab>("workflows");
  const [globalTab, setGlobalTab] = useState<GlobalViewTab>("manager");
  const [savingRuntime, setSavingRuntime] = useState(false);

  const toggleShareMode = () => {
    setShareMode((prev) => {
      const next = !prev;
      storeShareMode(next);
      if (next) {
        setSelectedContext(GLOBAL_CONTEXT_KEY);
      }
      return next;
    });
  };

  const isGlobalView = selectedContext === GLOBAL_CONTEXT_KEY;
  const activeProject = isGlobalView
    ? null
    : (projects.find((candidate) => projectKey(candidate) === selectedContext) ??
      projects[0] ??
      null);
  const anchorProject = activeProject ?? projects[0] ?? null;

  const projectLocation: TaktLocation | null =
    activeProject === null
      ? null
      : { environmentId: activeProject.environmentId, cwd: activeProject.workspaceRoot };
  const globalReadLocation: TaktLocation | null =
    anchorProject === null
      ? null
      : { environmentId: anchorProject.environmentId, cwd: anchorProject.workspaceRoot };

  const primaryEnvId = usePrimaryEnvironmentId();
  const environmentId = anchorProject?.environmentId ?? primaryEnvId;
  const providersByEnv = useEnvironmentProviders();
  const serverProviders = environmentId ? (providersByEnv.get(environmentId) ?? []) : [];
  const serverConfigAtom = environmentId
    ? serverEnvironment.configValueAtom(environmentId)
    : serverEnvironment.configValueAtom("__none__" as never);
  const serverConfig = useAtomValue(serverConfigAtom);

  const {
    snapshot,
    loading: projectLoading,
    failed: projectFailed,
    loadedAt: projectLoadedAt,
    refreshing: projectRefreshing,
    refresh: refreshProject,
  } = useTaktSnapshot(projectLocation);

  const {
    bundle: globalBundle,
    loading: globalLoading,
    loadedAt: globalLoadedAt,
    refreshing: globalRefreshing,
    refresh: refreshGlobal,
  } = useTaktGlobalBundle(globalReadLocation);

  // Keyed drafts so switching projects or saving resets cleanly without useEffect state sync.
  const projectDraftKey =
    activeProject && snapshot ? `${projectKey(activeProject)}::${snapshot.runtimeText}` : null;
  const [projectDraftState, setProjectDraftState] = useState<{
    readonly baseKey: string;
    readonly doc: TaktRuntimeDocument;
  } | null>(null);
  const projectDoc =
    projectDraftKey !== null && projectDraftState?.baseKey === projectDraftKey
      ? projectDraftState.doc
      : (snapshot?.runtimeDoc ?? emptyTaktRuntimeDocument());
  const projectDirty = projectDraftKey !== null && projectDraftState?.baseKey === projectDraftKey;

  const globalDraftKey = globalBundle ? `global::${globalBundle.globalRuntimeText}` : null;
  const [globalDraftState, setGlobalDraftState] = useState<{
    readonly baseKey: string;
    readonly doc: TaktRuntimeDocument;
  } | null>(null);
  const globalDoc =
    globalDraftKey !== null && globalDraftState?.baseKey === globalDraftKey
      ? globalDraftState.doc
      : (globalBundle?.globalRuntimeDoc ?? emptyTaktRuntimeDocument());

  const directorDoc = globalBundle?.directorRuntimeDoc ?? emptyTaktRuntimeDocument();

  const homeDir = deriveHomeDirectory(serverConfig?.keybindingsConfigPath);
  const globalTaktDir = deriveGlobalTaktDirectory(serverConfig?.keybindingsConfigPath);
  const displayGlobalTaktDir = shareMode
    ? maskHomeDirectoryInPath(globalTaktDir ?? "~/.takt", homeDir)
    : (globalTaktDir ?? "~/.takt");
  const canWriteGlobal =
    environmentId !== null && isGlobalTaktDirWritable(allProjects, environmentId, globalTaktDir);

  const quotas = collectTaktQuotaSnapshots(serverProviders, serverConfig);
  const catalog = buildTaktModelCatalog({
    serverProviders,
    piSettings: globalBundle?.piSettings ?? null,
    piCustomModels: globalBundle?.piCustomModels ?? [],
    piStoreModels: globalBundle?.piStoreModels ?? [],
    piCommandCodeModels: globalBundle?.piCommandCodeModels ?? [],
    quotas,
    runtimeDocs: [globalDoc, directorDoc, snapshot?.runtimeDoc ?? null],
  });
  const installedPackages = globalBundle?.piSettings?.packages ?? [];

  const selectContext = (key: string) => {
    if (shareMode && key !== GLOBAL_CONTEXT_KEY) return;
    setSelectedContext(key);
  };

  const askTakt = useStableCallback(
    async (prompt: string, overrideProject?: EnvironmentProject | null) => {
      const targetProject = overrideProject ?? anchorProject;
      if (targetProject === null) return;
      const provider = findTaktProvider(targetProject);
      const opened = await handleNewThread(
        scopeProjectRef(targetProject.environmentId, targetProject.id),
        { prompt },
      ).catch(() => null);
      if (opened === null) {
        toastManager.add({ type: "error", title: m(msg("新しいスレッドを開けませんでした")) });
        return;
      }
      const model =
        provider?.models.find((candidate) => candidate.isDefault) ?? provider?.models[0];
      if (provider !== null && model !== undefined) {
        useComposerDraftStore
          .getState()
          .setModelSelection(
            opened.draftId,
            { instanceId: provider.instanceId, model: model.slug },
            { explicit: true, replaceOptions: true },
          );
      } else {
        toastManager.add({
          type: "warning",
          title: m(msg("TAKTのプロバイダが見つかりません")),
          description: m(
            msg("設定のプロバイダでTAKTを有効にしてから、モデル欄でTAKTを選んでください。"),
          ),
        });
      }
    },
  );

  const handleEnableGlobalDirectWrite = async (): Promise<boolean> => {
    if (!anchorProject || !globalTaktDir) {
      toastManager.add({
        type: "error",
        title: "~/.takt のパスを特定できませんでした",
      });
      return false;
    }
    const res = await enableGlobalTaktDirectWrite({
      environmentId: anchorProject.environmentId,
      anchorProjectId: anchorProject.id,
      globalTaktDir,
    });
    if (!res.ok) {
      toastManager.add({ type: "error", title: "登録できませんでした", description: res.error });
      return false;
    }
    toastManager.add({
      type: "success",
      title: "~/.takt への直接保存を有効化しました",
      description: "このボタンを押したあと、マネージャー／全体設定をそのまま保存できます。",
    });
    return true;
  };

  const saveGlobalFile = async (
    relativePath: "runtime.yaml" | ".takt/runtime.yaml",
    nextDoc: TaktRuntimeDocument,
    previousText: string,
    rawOverride?: string,
  ): Promise<boolean> => {
    if (!environmentId || !globalTaktDir || !canWriteGlobal) {
      toastManager.add({
        type: "warning",
        title: "先に「~/.takt 直接保存を有効化」を押すか、YAMLをコピーして保存してください",
      });
      return false;
    }
    setSavingRuntime(true);
    try {
      const yamlText = rawOverride ?? serializeTaktRuntimeYaml(nextDoc);
      const written = await writeTaktText(
        { environmentId, cwd: globalTaktDir },
        relativePath,
        yamlText,
        { backupPreviousText: previousText },
      );
      if (!written.ok) {
        toastManager.add({
          type: "error",
          title: "保存に失敗しました",
          description: written.error,
        });
        return false;
      }
      setGlobalDraftState(null);
      await refreshGlobal();
      await refreshProbes();
      toastManager.add({
        type: "success",
        title: `${relativePath === "runtime.yaml" ? "~/.takt/runtime.yaml" : "~/.takt/.takt/runtime.yaml"} を保存しました${written.backedUp ? "（.bak バックアップ済み）" : ""}`,
      });
      return true;
    } finally {
      setSavingRuntime(false);
    }
  };

  const saveProjectRuntime = async (
    nextDoc: TaktRuntimeDocument,
    rawOverride?: string,
  ): Promise<boolean> => {
    if (!projectLocation || !snapshot) return false;
    setSavingRuntime(true);
    try {
      const yamlText = rawOverride ?? serializeTaktRuntimeYaml(nextDoc);
      const written = await writeTaktText(projectLocation, TAKT_RUNTIME_FILE, yamlText, {
        backupPreviousText: snapshot.runtimeText,
      });
      if (!written.ok) {
        toastManager.add({
          type: "error",
          title: "保存に失敗しました",
          description: written.error,
        });
        return false;
      }
      setProjectDraftState(null);
      await refreshProject();
      await refreshProbes();
      toastManager.add({
        type: "success",
        title: `.takt/runtime.yaml を保存しました${written.backedUp ? "（.bak バックアップ済み）" : ""}`,
      });
      return true;
    } finally {
      setSavingRuntime(false);
    }
  };

  const handleCreateWorkflow = async (input: {
    readonly slug: string;
    readonly workflowYaml: string;
    readonly nextProjectDoc: TaktRuntimeDocument;
  }): Promise<boolean> => {
    if (!projectLocation || !snapshot) return false;
    setSavingRuntime(true);
    try {
      const wfPath = `${TAKT_WORKFLOWS_DIRECTORY}/${input.slug}.yaml`;
      const wfResult = await writeTaktText(projectLocation, wfPath, input.workflowYaml);
      if (!wfResult.ok) {
        toastManager.add({
          type: "error",
          title: "ワークフローの作成に失敗しました",
          description: wfResult.error,
        });
        return false;
      }
      const rtResult = await writeTaktText(
        projectLocation,
        TAKT_RUNTIME_FILE,
        serializeTaktRuntimeYaml(input.nextProjectDoc),
        { backupPreviousText: snapshot.runtimeText },
      );
      if (!rtResult.ok) {
        toastManager.add({
          type: "warning",
          title: `${wfPath} は作成しましたが runtime.yaml の保存に失敗しました`,
          description: rtResult.error,
        });
        await refreshProject();
        return false;
      }
      setProjectDraftState(null);
      await refreshProject();
      await refreshProbes();
      toastManager.add({
        type: "success",
        title: `ワークフロー「${input.slug}」とモデル配分を保存しました`,
      });
      return true;
    } finally {
      setSavingRuntime(false);
    }
  };

  const addModelAsProfile = (targetScope: "global" | "project", entry: TaktCatalogModel) => {
    const baseDoc = targetScope === "global" ? globalDoc : projectDoc;
    const baseName = entry.model
      .replace(/^[^/]+\//u, "")
      .toLowerCase()
      .replace(/[^a-z0-9-]+/gu, "-")
      .replace(/^-+|-+$/gu, "");
    let name = baseName || "custom-profile";
    let idx = 2;
    while (name in (baseDoc.provider?.profiles ?? {})) {
      name = `${baseName}-${idx}`;
      idx += 1;
    }
    const profile = buildUpdatedProfile(undefined, {
      provider: entry.taktProvider,
      model: entry.model,
      effort: entry.recommendedEffort,
      ...(entry.taktProvider === "pi" && entry.requiredExtension
        ? { extensions: [entry.requiredExtension] }
        : {}),
    });
    const next = upsertRuntimeProfile(baseDoc, name, profile, { makeDefaultIfMissing: true });
    if (targetScope === "global" && globalDraftKey) {
      setGlobalDraftState({ baseKey: globalDraftKey, doc: next });
      setGlobalTab("runtime");
    } else if (targetScope === "project" && projectDraftKey) {
      setProjectDraftState({ baseKey: projectDraftKey, doc: next });
      setProjectTab("runtime");
    }
    toastManager.add({
      type: "success",
      title: `プロファイル「${name}」を追加しました`,
      description: "内容を確認して保存ボタンを押すと反映されます。",
    });
  };

  const applyModelToManager = async (entry: TaktCatalogModel) => {
    const next = updateRoleInRuntime({
      role: "manager",
      layerDoc: globalDoc,
      provider: entry.taktProvider,
      model: entry.model,
      effort: entry.recommendedEffort,
    });
    if (canWriteGlobal) {
      await saveGlobalFile("runtime.yaml", next, globalBundle?.globalRuntimeText ?? "");
    } else if (globalDraftKey) {
      setGlobalDraftState({ baseKey: globalDraftKey, doc: next });
      setGlobalTab("manager");
      toastManager.add({
        type: "info",
        title: "マネージャー設定へ反映しました（未保存）",
        description: "「~/.takt 直接保存を有効化」または「YAMLコピー」で保存できます。",
      });
    }
  };

  const globalSaveControls: RuntimeSaveControls = {
    scopeLabel: "全体 (~/.takt)",
    targetPathDisplay: GLOBAL_TAKT_RUNTIME_PATH,
    canWriteDirectly: canWriteGlobal,
    saving: savingRuntime,
    onSave: (nextDoc, rawOverride) =>
      saveGlobalFile("runtime.yaml", nextDoc, globalBundle?.globalRuntimeText ?? "", rawOverride),
    ...(globalTaktDir && anchorProject
      ? { onEnableDirectWrite: handleEnableGlobalDirectWrite }
      : {}),
  };

  const directorSaveControls: RuntimeSaveControls = {
    scopeLabel: "ディレクター (~/.takt/.takt)",
    targetPathDisplay: GLOBAL_TAKT_DIRECTOR_RUNTIME_PATH,
    canWriteDirectly: canWriteGlobal,
    saving: savingRuntime,
    onSave: (nextDoc, rawOverride) =>
      saveGlobalFile(
        ".takt/runtime.yaml",
        nextDoc,
        globalBundle?.directorRuntimeText ?? "",
        rawOverride,
      ),
    ...(globalTaktDir && anchorProject
      ? { onEnableDirectWrite: handleEnableGlobalDirectWrite }
      : {}),
  };

  const projectSaveControls: RuntimeSaveControls = {
    scopeLabel: activeProject?.title ?? "このプロジェクト",
    targetPathDisplay: TAKT_RUNTIME_FILE,
    canWriteDirectly: activeProject !== null,
    saving: savingRuntime,
    onSave: (nextDoc, rawOverride) => saveProjectRuntime(nextDoc, rawOverride),
  };

  const handleInitializeProject = async (payload: TaktProjectInitPayload): Promise<boolean> => {
    if (!projectLocation || !activeProject) return false;
    setSavingRuntime(true);
    try {
      for (const file of payload.files) {
        const result = await writeTaktText(projectLocation, file.relativePath, file.contents);
        if (!result.ok) {
          toastManager.add({
            type: "error",
            title: `${file.relativePath} の作成に失敗しました`,
            description: result.error,
          });
          return false;
        }
      }
      setProjectDraftState(null);
      await refreshProject();
      await refreshProbes();
      setProjectTab(payload.openWorkflowTab ? "workflows" : "runtime");
      toastManager.add({
        type: "success",
        title: `「${activeProject.title}」に TAKT を初回導入しました`,
        description: `${payload.files.length} ファイルを作成しました。`,
      });
      return true;
    } finally {
      setSavingRuntime(false);
    }
  };

  const workflowTargetSuggestions = (() => {
    const steps = new Set<string>();
    const tags = new Set<string>();
    const personas = new Set<string>();
    for (const wf of snapshot?.workflowDetails ?? []) {
      for (const persona of wf.personas) personas.add(persona);
      for (const tag of wf.tags) tags.add(tag);
      for (const step of wf.steps) {
        steps.add(step.name);
        steps.add(`${wf.name}/${step.name}`);
      }
    }
    return {
      steps: [...steps].toSorted(),
      tags: [...tags].toSorted(),
      personas: [...personas].toSorted(),
    };
  })();

  const loadedAt = isGlobalView ? globalLoadedAt : projectLoadedAt;
  const refreshing = isGlobalView ? globalRefreshing : projectRefreshing;
  const handleRefresh = () => {
    void refreshGlobal();
    void refreshProbes();
    if (!isGlobalView) void refreshProject();
  };

  let mainContent: ReactNode;
  if (allProjects.length === 0) {
    mainContent = (
      <Empty>
        <EmptyHeader>
          <EmptyTitle>
            <T>プロジェクトがありません</T>
          </EmptyTitle>
          <EmptyDescription>
            <T>TAKTを使うリポジトリをプロジェクトとして追加してください。</T>
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  } else if (isGlobalView) {
    mainContent =
      globalLoading && globalBundle === null ? (
        <p className="py-16 text-center text-sm text-muted-foreground">
          ~/.takt/ と利用可能なモデルを読み込み中…
        </p>
      ) : (
        <>
          <header className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-col gap-0.5">
              <div className="flex items-center gap-2">
                <BotIcon aria-hidden className="size-4 text-primary" />
                <h2 className="text-base font-semibold">マネージャー・ディレクター・全体設定</h2>
                <Badge size="sm" variant={canWriteGlobal ? "success" : "outline"}>
                  {canWriteGlobal ? "直接保存OK" : "読取専用（1クリックで保存有効化）"}
                </Badge>
              </div>
              <p className="font-mono text-xs text-muted-foreground">{displayGlobalTaktDir}</p>
            </div>
          </header>

          {globalBundle?.globalRuntimeInvalid ? (
            <p className="flex items-center gap-2 rounded-md border border-warning/40 bg-warning/8 px-3 py-2 text-xs">
              <CircleAlertIcon aria-hidden className="size-4 shrink-0" />
              {globalBundle.globalRuntimeError}
            </p>
          ) : null}

          <ToggleGroup
            aria-label="全体設定ビュー"
            variant="segmented"
            value={[globalTab]}
            onValueChange={(next) => {
              const value = next[0];
              if (
                value === "manager" ||
                value === "webui" ||
                value === "models" ||
                value === "runtime"
              ) {
                setGlobalTab(value);
              }
            }}
            className="self-start"
          >
            <Toggle value="manager">
              <BotIcon aria-hidden className="size-3.5" />
              マネージャー＆推論
            </Toggle>
            <Toggle value="webui">
              <LayoutDashboardIcon aria-hidden className="size-3.5" />
              公式 Web UI
            </Toggle>
            <Toggle value="models">
              <CpuIcon aria-hidden className="size-3.5" />
              使えるモデル・残量 ({catalog.filter((e) => !e.fromExtraStore).length})
            </Toggle>
            <Toggle value="runtime">
              <SlidersHorizontalIcon aria-hidden className="size-3.5" />
              全体プロファイル＆配分
            </Toggle>
          </ToggleGroup>

          {globalTab === "manager" ? (
            <ManagerDirectorPanel
              globalDoc={globalDoc}
              directorDoc={directorDoc}
              catalog={catalog}
              quotas={quotas}
              installedSdks={globalBundle?.installedSdks ?? []}
              installedPackages={installedPackages}
              globalSave={globalSaveControls}
              directorSave={directorSaveControls}
            />
          ) : globalTab === "webui" ? (
            <TaktWebUiFrame
              projects={projects}
              focusedProject={null}
              shareMode={shareMode}
              onToggleShareMode={toggleShareMode}
              onLaunchInT3={(prompt, project) => void askTakt(prompt, project)}
            />
          ) : globalTab === "models" ? (
            <ModelAtlasPanel
              catalog={catalog}
              quotas={quotas}
              installedSdks={globalBundle?.installedSdks ?? []}
              onAddProfileFromModel={(entry) => addModelAsProfile("global", entry)}
              onApplyToManager={(entry) => void applyModelToManager(entry)}
            />
          ) : (
            <RuntimeWorkbench
              doc={globalDoc}
              otherScopeDoc={null}
              scope="global"
              catalog={catalog}
              installedPackages={installedPackages}
              targetSuggestions={{ steps: [], tags: [], personas: [] }}
              saveControls={globalSaveControls}
              onDraftChange={(next) =>
                globalDraftKey && setGlobalDraftState({ baseKey: globalDraftKey, doc: next })
              }
            />
          )}
        </>
      );
  } else if (activeProject === null || projectLocation === null) {
    mainContent = null;
  } else if (projectLoading) {
    mainContent = (
      <p className="py-16 text-center text-sm text-muted-foreground">
        <T>.takt/ を読み込み中…</T>
      </p>
    );
  } else if (projectFailed || snapshot === null) {
    mainContent = (
      <Empty>
        <EmptyHeader>
          <EmptyTitle>
            <T>.takt/ を読み込めませんでした</T>
          </EmptyTitle>
          <EmptyDescription>
            <T>この接続からプロジェクトのファイルを読めるか確認してください。</T>
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  } else if (
    !snapshot.hasTasksFile &&
    !snapshot.runtimeExists &&
    snapshot.workflowDetails.length === 0 &&
    snapshot.runs.length === 0 &&
    snapshot.configText === null
  ) {
    mainContent = (
      <TaktProjectSetupCard
        key={projectKey(activeProject)}
        projectTitle={activeProject.title}
        workspaceRoot={activeProject.workspaceRoot}
        catalog={catalog}
        busy={savingRuntime}
        onInitialize={handleInitializeProject}
        onAskTakt={(prompt) => void askTakt(prompt)}
      />
    );
  } else {
    mainContent = (
      <>
        <header className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-card px-4 py-3">
          <div className="flex min-w-0 flex-col gap-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <FolderGit2Icon aria-hidden className="size-4 shrink-0 text-primary" />
              <h2 className="truncate text-base font-semibold">{activeProject.title}</h2>
              <Badge size="sm" variant={snapshot.runtimeExists ? "info" : "secondary"}>
                {snapshot.runtimeExists
                  ? "固有 .takt/runtime.yaml"
                  : "全体 ~/.takt/runtime.yaml を継承中"}
              </Badge>
            </div>
            <p className="truncate font-mono text-xs text-muted-foreground">
              {activeProject.workspaceRoot}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {!snapshot.runtimeExists && globalDoc.provider && projectDraftKey ? (
              <Button
                size="xs"
                variant="outline"
                onClick={() => {
                  const providerSection = globalDoc.provider;
                  if (!providerSection) return;
                  setProjectDraftState({
                    baseKey: projectDraftKey,
                    doc: {
                      version: 1,
                      headerComments: `# Project-local runtime.yaml for ${activeProject.title}`,
                      extra: {},
                      provider: providerSection,
                    },
                  });
                  setProjectTab("runtime");
                  toastManager.add({
                    type: "info",
                    title: "全体設定を下書きとして複製しました",
                    description:
                      "モデルや推論を調整して保存すると、このプロジェクト固有になります。",
                  });
                }}
              >
                <LayersIcon />
                全体設定から固有runtimeを作成
              </Button>
            ) : null}
            <Button
              size="xs"
              variant="ghost-muted"
              onClick={() => selectContext(GLOBAL_CONTEXT_KEY)}
            >
              <BotIcon />
              マネージャー設定へ
            </Button>
          </div>
        </header>

        {snapshot.tasksInvalid ? (
          <p className="flex items-center gap-1.5 rounded-md border border-warning/40 bg-warning/8 px-3 py-2 text-xs">
            <CircleAlertIcon aria-hidden className="size-4" />
            <T>tasks.yaml を解析できませんでした。</T>
            <code className="font-mono">{TAKT_TASKS_FILE}</code>
          </p>
        ) : null}

        {snapshot.runtimeInvalid ? (
          <p className="flex items-center gap-1.5 rounded-md border border-warning/40 bg-warning/8 px-3 py-2 text-xs">
            <CircleAlertIcon aria-hidden className="size-4" />
            {snapshot.runtimeError}
          </p>
        ) : null}

        <ToggleGroup
          aria-label={gt`TAKT view`}
          variant="segmented"
          value={[projectTab]}
          onValueChange={(next) => {
            const value = next[0];
            if (
              value === "workflows" ||
              value === "webui" ||
              value === "runtime" ||
              value === "models" ||
              value === "tasks" ||
              value === "runs"
            ) {
              setProjectTab(value);
            }
          }}
          className="self-start"
        >
          <Toggle value="workflows">
            <WorkflowIcon aria-hidden className="size-3.5" />
            ワークフロー編成 ({snapshot.workflowDetails.length})
          </Toggle>
          <Toggle value="webui">
            <LayoutDashboardIcon aria-hidden className="size-3.5" />
            公式 Web UI
          </Toggle>
          <Toggle value="runtime">
            <SlidersHorizontalIcon aria-hidden className="size-3.5" />
            モデル・推論・プロファイル
          </Toggle>
          <Toggle value="models">
            <CpuIcon aria-hidden className="size-3.5" />
            使えるモデル ({catalog.filter((e) => !e.fromExtraStore).length})
          </Toggle>
          <Toggle value="tasks">
            <ListChecksIcon aria-hidden className="size-3.5" />
            タスク ({snapshot.tasks.length})
          </Toggle>
          <Toggle value="runs">
            <HistoryIcon aria-hidden className="size-3.5" />
            実行履歴 ({snapshot.runs.length})
          </Toggle>
        </ToggleGroup>

        {projectTab === "workflows" ? (
          <TaktWorkflowStudio
            key={`${projectKey(activeProject)}:${snapshot.workflowDetails.map((w) => w.name).join(",")}`}
            workflows={snapshot.workflowDetails}
            globalDoc={globalDoc}
            projectDoc={projectDoc}
            dirty={projectDirty}
            saving={savingRuntime}
            catalog={catalog}
            onChangeProjectDoc={(next) =>
              projectDraftKey && setProjectDraftState({ baseKey: projectDraftKey, doc: next })
            }
            onSaveProjectDoc={() => saveProjectRuntime(projectDoc)}
            onResetProjectDoc={() => setProjectDraftState(null)}
            onCreateWorkflow={handleCreateWorkflow}
            onAskTakt={(prompt) => void askTakt(prompt)}
          />
        ) : projectTab === "webui" ? (
          <TaktWebUiFrame
            projects={projects}
            focusedProject={activeProject}
            shareMode={shareMode}
            onToggleShareMode={toggleShareMode}
            onLaunchInT3={(prompt, project) => void askTakt(prompt, project)}
          />
        ) : projectTab === "runtime" ? (
          <RuntimeWorkbench
            doc={projectDoc}
            otherScopeDoc={globalDoc}
            scope="project"
            catalog={catalog}
            installedPackages={installedPackages}
            targetSuggestions={workflowTargetSuggestions}
            saveControls={projectSaveControls}
            onDraftChange={(next) =>
              projectDraftKey && setProjectDraftState({ baseKey: projectDraftKey, doc: next })
            }
          />
        ) : projectTab === "models" ? (
          <ModelAtlasPanel
            catalog={catalog}
            quotas={quotas}
            installedSdks={globalBundle?.installedSdks ?? []}
            targetScopeLabel={`${activeProject.title} のプロファイル`}
            onAddProfileFromModel={(entry) => addModelAsProfile("project", entry)}
          />
        ) : projectTab === "tasks" ? (
          <>
            <SummaryStrip snapshot={snapshot} />
            <TasksView
              snapshot={snapshot}
              location={projectLocation}
              onAskTakt={(prompt) => void askTakt(prompt)}
            />
            <CommandsCard />
          </>
        ) : (
          <RunsView snapshot={snapshot} location={projectLocation} />
        )}
      </>
    );
  }

  return (
    <SidebarInset
      {...workspaceAreaProps("takt", 1)}
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-background">
        <WorkspacePageHeader electron={isElectron} className="relative bg-background">
          <WorkspaceBreadcrumb ariaLabel={gt`TAKT breadcrumb`}>
            <WorkspaceBreadcrumbItem current={!isGlobalView && activeProject === null}>
              <button
                type="button"
                onClick={() => selectContext(GLOBAL_CONTEXT_KEY)}
                className="truncate outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
              >
                {"TAKT"}
              </button>
            </WorkspaceBreadcrumbItem>
            <WorkspaceBreadcrumbItem current>
              <h1 className="truncate">
                {isGlobalView ? "マネージャー / 全体" : (activeProject?.title ?? "")}
              </h1>
            </WorkspaceBreadcrumbItem>
          </WorkspaceBreadcrumb>
          <div className="min-w-0 flex-1" />
          <div
            className="flex items-center gap-1.5 [-webkit-app-region:no-drag]"
            data-workspace-titlebar-controls
          >
            {loadedAt !== null ? (
              <span className="hidden text-xs text-muted-foreground tabular-nums sm:inline">
                {new Date(loadedAt).toLocaleTimeString()}
              </span>
            ) : null}
            <Button size="xs" variant={shareMode ? "default" : "outline"} onClick={toggleShareMode}>
              {shareMode ? <EyeOffIcon className="size-3" /> : <EyeIcon className="size-3" />}
              <span>{shareMode ? "共有モード ON" : "共有モード"}</span>
            </Button>
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={gt`Refresh`}
              onClick={handleRefresh}
              disabled={anchorProject === null}
            >
              <RefreshIcon size="md" refreshing={refreshing} />
            </Button>
            <Button size="sm" onClick={() => void askTakt("")} disabled={anchorProject === null}>
              <MessageSquarePlusIcon />
              <T>新しい依頼</T>
            </Button>
          </div>
        </WorkspacePageHeader>

        {/* Split Layout: Persistent Manager/Project Left Rail + Main Workbench */}
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden lg:flex-row">
          {allProjects.length > 0 ? (
            <ContextRail
              selectedContext={selectedContext}
              projects={projects}
              probes={probes}
              globalBundle={globalBundle}
              shareMode={shareMode}
              onToggleShareMode={toggleShareMode}
              onSelect={selectContext}
            />
          ) : null}

          <div className="topbar-scroll-fade scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto">
            <WorkspacePageContainer width="expanded" className="min-h-full gap-4">
              {mainContent}
            </WorkspacePageContainer>
          </div>
        </div>
      </div>
    </SidebarInset>
  );
}
