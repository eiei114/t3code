/* oxlint-disable t3code/no-untranslated-copy -- personal Japanese custom-ui TAKT Web UI bridge */
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import { EyeOffIcon, LayoutDashboardIcon, RotateCwIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { useStableCallback } from "~/hooks/useStableCallback";

import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";
import {
  buildOccurrenceArtifactsResponse,
  loadWebUiRunDetail,
  loadWebUiTasks,
  loadWebUiWorkflows,
  toWebUiProjectDto,
  webUiProjectId,
  type LoadedRunBridgeRecord,
} from "./taktWebUiBridge";

const BRIDGE_CHANNEL = "t3-takt-web-ui";
const LIVE_POLL_MS = 8_000;

interface BridgeChatSession {
  readonly sessionId: string;
  readonly projectId: string;
  readonly workflow: string;
  readonly mode: string;
  readonly messages: Array<string>;
}

interface ActiveSubscription {
  readonly subId: string;
  readonly topic: "tasks" | "run";
  readonly projectId?: string;
  readonly slug?: string;
}

export function TaktWebUiFrame({
  projects,
  focusedProject,
  shareMode,
  fullScreen = false,
  externalReloadNonce = 0,
  onToggleShareMode,
  onLaunchInT3,
}: {
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly focusedProject: EnvironmentProject | null;
  readonly shareMode: boolean;
  readonly fullScreen?: boolean;
  readonly externalReloadNonce?: number;
  readonly onToggleShareMode: () => void;
  readonly onLaunchInT3: (prompt: string, project: EnvironmentProject | null) => void;
}) {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const runCacheRef = useRef(new Map<string, LoadedRunBridgeRecord>());
  const chatSessionsRef = useRef(new Map<string, BridgeChatSession>());
  const subscriptionsRef = useRef(new Map<string, ActiveSubscription>());
  const [reloadNonce, setReloadNonce] = useState(0);
  const [connected, setConnected] = useState(false);

  const visibleProjects = shareMode
    ? []
    : focusedProject !== null
      ? [focusedProject]
      : [...projects];

  const findProjectById = useStableCallback((projectId: string | undefined) => {
    if (!projectId) return visibleProjects[0] ?? null;
    return (
      visibleProjects.find((project) => webUiProjectId(project) === projectId) ??
      projects.find((project) => webUiProjectId(project) === projectId) ??
      null
    );
  });

  const postToFrame = useStableCallback((message: Readonly<Record<string, unknown>>) => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    win.postMessage({ channel: BRIDGE_CHANNEL, ...message }, "*");
  });

  const pushSubscriptionSnapshot = useStableCallback(async (sub: ActiveSubscription) => {
    try {
      if (sub.topic === "tasks") {
        const snapshot = await loadWebUiTasks(visibleProjects);
        postToFrame({ kind: "stream", subId: sub.subId, event: "connection", state: "live" });
        postToFrame({ kind: "stream", subId: sub.subId, event: "snapshot", payload: snapshot });
        return;
      }
      if (sub.topic === "run" && sub.slug) {
        const project = findProjectById(sub.projectId);
        if (!project) return;
        const record = await loadWebUiRunDetail(project, sub.slug);
        runCacheRef.current.set(`${webUiProjectId(project)}::${sub.slug}`, record);
        postToFrame({ kind: "stream", subId: sub.subId, event: "connection", state: "live" });
        postToFrame({
          kind: "stream",
          subId: sub.subId,
          event: "snapshot",
          payload: record.detail,
        });
      }
    } catch (error) {
      postToFrame({
        kind: "stream",
        subId: sub.subId,
        event: "error",
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  const handleRequest = useStableCallback(
    async (method: string, params: Readonly<Record<string, unknown>>) => {
      switch (method) {
        case "getSession": {
          setConnected(true);
          return {
            token: "t3code-takt-bridge",
            capabilities: { nativeDirectoryPicker: false },
          };
        }
        case "getProjects": {
          return {
            projects: visibleProjects.map(toWebUiProjectDto),
            warnings: [],
          };
        }
        case "getTasks": {
          return loadWebUiTasks(visibleProjects);
        }
        case "getWorkflows": {
          const projectId = typeof params.projectId === "string" ? params.projectId : undefined;
          const project = findProjectById(projectId);
          if (!project) return { categories: [], warnings: [] };
          return loadWebUiWorkflows(project);
        }
        case "getRun": {
          const projectId = typeof params.projectId === "string" ? params.projectId : undefined;
          const slug = typeof params.slug === "string" ? params.slug : "";
          const project = findProjectById(projectId);
          if (!project || !slug) throw new Error("Run not found");
          const record = await loadWebUiRunDetail(project, slug);
          runCacheRef.current.set(`${webUiProjectId(project)}::${slug}`, record);
          return record.detail;
        }
        case "getRunOccurrenceArtifacts": {
          const projectId = typeof params.projectId === "string" ? params.projectId : undefined;
          const slug = typeof params.slug === "string" ? params.slug : "";
          const occurrenceId = typeof params.occurrenceId === "string" ? params.occurrenceId : "";
          const project = findProjectById(projectId);
          if (!project || !slug) {
            return { reports: [], prompts: [], promptsTruncated: false, omittedPromptCount: 0 };
          }
          const cacheKey = `${webUiProjectId(project)}::${slug}`;
          let record = runCacheRef.current.get(cacheKey);
          if (!record) {
            record = await loadWebUiRunDetail(project, slug);
            runCacheRef.current.set(cacheKey, record);
          }
          return buildOccurrenceArtifactsResponse(record, occurrenceId);
        }
        case "createChatSession": {
          const req =
            typeof params.request === "object" && params.request !== null
              ? (params.request as Record<string, unknown>)
              : {};
          const sessionId = `t3-chat-${Date.now()}`;
          const projectId = typeof req.projectId === "string" ? req.projectId : "";
          const workflow = typeof req.workflow === "string" ? req.workflow : "default";
          const mode = typeof req.mode === "string" ? req.mode : "assistant";
          chatSessionsRef.current.set(sessionId, {
            sessionId,
            projectId,
            workflow,
            mode,
            messages: [],
          });
          return {
            sessionId,
            workflow,
            mode,
            intro:
              "T3 Code 連携モードで接続中です。依頼内容を入力して `/go` を押すと、その指示で T3 Code の TAKT スレッドを起動できます。",
          };
        }
        case "reconfigureChatSession": {
          const sessionId = typeof params.sessionId === "string" ? params.sessionId : "";
          const req =
            typeof params.request === "object" && params.request !== null
              ? (params.request as Record<string, unknown>)
              : {};
          const existing = chatSessionsRef.current.get(sessionId);
          const workflow =
            typeof req.workflow === "string" ? req.workflow : (existing?.workflow ?? "default");
          const mode = typeof req.mode === "string" ? req.mode : (existing?.mode ?? "assistant");
          if (existing) {
            chatSessionsRef.current.set(sessionId, { ...existing, workflow, mode });
          }
          return {
            sessionId,
            workflow,
            mode,
            intro: `Workflow を ${workflow}（${mode}）に切り替えました。`,
          };
        }
        case "restartChatSession": {
          const sessionId = typeof params.sessionId === "string" ? params.sessionId : "";
          const existing = chatSessionsRef.current.get(sessionId);
          if (existing) {
            chatSessionsRef.current.set(sessionId, { ...existing, messages: [] });
          }
          return {
            sessionId,
            workflow: existing?.workflow ?? "default",
            mode: existing?.mode ?? "assistant",
            intro: "会話をリセットしました。依頼内容を入力して `/go` を押してください。",
          };
        }
        case "sendChatMessage": {
          const sessionId = typeof params.sessionId === "string" ? params.sessionId : "";
          const text = typeof params.text === "string" ? params.text.trim() : "";
          const session = chatSessionsRef.current.get(sessionId);
          if (text === "/go" || text.startsWith("/go ")) {
            const extra = text.slice(3).trim();
            const combined = [...(session?.messages ?? []), ...(extra ? [extra] : [])].join("\n\n");
            return {
              kind: "task_instruction",
              task: combined || "現在のプロジェクトに対するタスクを実行してください。",
            };
          }
          if (session && text) {
            session.messages.push(text);
          }
          return {
            kind: "assistant_response",
            content:
              "依頼内容を受け取りました。追記があればそのまま送信し、準備ができたら `/go` を押して T3 Code の TAKT スレッドへ渡してください。",
          };
        }
        case "startTask": {
          const req =
            typeof params.request === "object" && params.request !== null
              ? (params.request as Record<string, unknown>)
              : {};
          const projectId = typeof req.projectId === "string" ? req.projectId : undefined;
          const workflow = typeof req.workflow === "string" ? req.workflow : "default";
          const prompt = typeof req.prompt === "string" ? req.prompt : "";
          const targetProject = findProjectById(projectId);
          const composed = workflow ? `Workflow: ${workflow}\n\n${prompt}` : prompt;
          onLaunchInT3(composed, targetProject);
          toastManager.add({
            type: "success",
            title: "T3 Code の TAKT スレッドを起動しました",
          });
          return { disposition: "started", pid: 0, mode: "t3code" };
        }
        case "browseDirectories": {
          return {
            currentPath: visibleProjects[0]?.workspaceRoot ?? "",
            parentPath: null,
            entries: visibleProjects.map((project) => ({
              name: project.title,
              path: project.workspaceRoot,
            })),
          };
        }
        case "registerProject": {
          const dir = typeof params.projectDirectory === "string" ? params.projectDirectory : "";
          const matched = projects.find((project) => project.workspaceRoot === dir);
          if (!matched) {
            throw new Error("T3 Code に登録済みのプロジェクトを選択してください。");
          }
          return { project: toWebUiProjectDto(matched) };
        }
        default: {
          throw new Error(
            "この操作はローカル `takt ui` サーバー専用です（参照・実行マップ閲覧・T3スレッド起動はこの画面だけで利用できます）。",
          );
        }
      }
    },
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- handles postMessage RPC and periodic live snapshot polling for the embedded TAKT Web UI iframe
  useEffect(() => {
    const subs = subscriptionsRef.current;
    const onMessage = (event: MessageEvent) => {
      if (event.source !== iframeRef.current?.contentWindow) return;
      const data = event.data as Record<string, unknown> | null;
      if (data === null || typeof data !== "object" || data.channel !== BRIDGE_CHANNEL) return;

      if (
        data.kind === "request" &&
        typeof data.id === "string" &&
        typeof data.method === "string"
      ) {
        const requestId = data.id;
        const params =
          typeof data.params === "object" && data.params !== null
            ? (data.params as Readonly<Record<string, unknown>>)
            : {};
        void handleRequest(data.method, params).then(
          (result) => {
            postToFrame({ kind: "response", id: requestId, ok: true, result });
          },
          (error: unknown) => {
            postToFrame({
              kind: "response",
              id: requestId,
              ok: false,
              error: error instanceof Error ? error.message : String(error),
            });
          },
        );
        return;
      }

      if (
        data.kind === "subscribe" &&
        typeof data.subId === "string" &&
        (data.topic === "tasks" || data.topic === "run")
      ) {
        const params =
          typeof data.params === "object" && data.params !== null
            ? (data.params as Readonly<Record<string, unknown>>)
            : {};
        const sub: ActiveSubscription = {
          subId: data.subId,
          topic: data.topic,
          ...(typeof params.projectId === "string" ? { projectId: params.projectId } : {}),
          ...(typeof params.slug === "string" ? { slug: params.slug } : {}),
        };
        subs.set(sub.subId, sub);
        void pushSubscriptionSnapshot(sub);
        return;
      }

      if (data.kind === "unsubscribe" && typeof data.subId === "string") {
        subs.delete(data.subId);
      }
    };

    window.addEventListener("message", onMessage);
    const timer = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      for (const sub of subs.values()) {
        void pushSubscriptionSnapshot(sub);
      }
    }, LIVE_POLL_MS);

    return () => {
      window.removeEventListener("message", onMessage);
      window.clearInterval(timer);
      subs.clear();
    };
  }, [handleRequest, postToFrame, pushSubscriptionSnapshot]);

  const scopeKey = shareMode
    ? "share-hidden"
    : focusedProject
      ? webUiProjectId(focusedProject)
      : "all-projects";

  if (shareMode) {
    return (
      <div
        className={
          fullScreen
            ? "flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center"
            : "flex flex-col items-center justify-center gap-3 rounded-xl border border-border bg-card p-8 text-center"
        }
      >
        <EyeOffIcon className="size-6 text-muted-foreground" />
        <div className="space-y-1">
          <h3 className="text-sm font-semibold text-foreground">
            共有モード中は TAKT Web UI を非表示にしています
          </h3>
          <p className="text-xs text-muted-foreground">
            TAKT Web UI の Run
            一覧にはプロジェクト名・タスク内容が含まれるため、画面共有時の映り込みを防いでいます。
          </p>
        </div>
        <Button size="sm" variant="outline" onClick={onToggleShareMode}>
          <span>共有モードを解除して表示</span>
        </Button>
      </div>
    );
  }

  const combinedNonce = reloadNonce + externalReloadNonce;

  if (fullScreen) {
    return (
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {/* oxlint-disable-next-line react/iframe-missing-sandbox -- same-origin bundled TAKT Web UI loads ES modules from ./app.js */}
        <iframe
          key={`${scopeKey}:${combinedNonce}`}
          ref={iframeRef}
          src="/takt-web-ui/index.html"
          title="TAKT 公式 Web UI"
          className="h-full min-h-0 w-full flex-1 border-0"
        />
      </div>
    );
  }

  return (
    <div className="flex flex-col overflow-hidden rounded-xl border border-border bg-card">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/20 px-3 py-2 text-xs">
        <div className="flex min-w-0 items-center gap-2">
          <LayoutDashboardIcon className="size-3.5 shrink-0 text-primary" />
          <span className="font-medium text-foreground">
            TAKT 公式 Web UI フロントエンド（v0.79.0）
          </span>
          <Badge size="sm" variant={connected ? "success" : "outline"}>
            {connected ? "T3ブリッジ接続中" : "読込中"}
          </Badge>
          <Badge size="sm" variant="secondary">
            {focusedProject ? focusedProject.title : `全プロジェクト (${visibleProjects.length})`}
          </Badge>
        </div>
        <div className="flex items-center gap-2">
          <span className="hidden text-2xs text-muted-foreground md:inline">
            `takt ui` サーバー不要で `.takt/runs/` の実行経路マップ・ログ・レポートを直接表示
          </span>
          <Button
            size="xs"
            variant="outline"
            onClick={() => {
              runCacheRef.current.clear();
              setReloadNonce((prev) => prev + 1);
            }}
          >
            <RotateCwIcon className="size-3" />
            <span>再読込</span>
          </Button>
        </div>
      </div>

      {/* oxlint-disable-next-line react/iframe-missing-sandbox -- same-origin bundled TAKT Web UI loads ES modules from ./app.js */}
      <iframe
        key={`${scopeKey}:${combinedNonce}`}
        ref={iframeRef}
        src="/takt-web-ui/index.html"
        title="TAKT 公式 Web UI"
        className="w-full border-0"
        style={{ height: "calc(100dvh - 14rem)", minHeight: "560px" }}
      />
    </div>
  );
}
