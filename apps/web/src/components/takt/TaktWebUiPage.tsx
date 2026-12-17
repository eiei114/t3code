/* oxlint-disable t3code/no-untranslated-copy -- personal Japanese custom-ui TAKT Web UI page */
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import type { ServerProvider } from "@t3tools/contracts";
import { EyeIcon, EyeOffIcon, LayoutDashboardIcon, RotateCwIcon } from "lucide-react";
import { useState } from "react";

import { useComposerDraftStore } from "~/composerDraftStore";
import { isElectron } from "~/env";
import { useNewThreadHandler } from "~/hooks/useHandleNewThread";
import { useStableCallback } from "~/hooks/useStableCallback";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import { useProjects } from "~/state/entities";
import { readEnvironmentProviders } from "~/state/environments";

import { CUSTOM_UI_SHARE_MODE_STORAGE_KEY } from "../pi/piModel";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { SidebarInset } from "../ui/sidebar";
import { toastManager } from "../ui/toast";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "../WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { TaktWebUiFrame } from "./TaktWebUiFrame";
import { webUiProjectId } from "./taktWebUiBridge";

const TAKT_PROVIDER_ID = "takt";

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
    // Ignore storage errors.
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

export function TaktWebUiPage() {
  const projects = useProjects().filter((project) => project.isScratch !== true);
  const handleNewThread = useNewThreadHandler();
  const [selectedProjectId, setSelectedProjectId] = useState<string>("all");
  const [shareMode, setShareMode] = useState<boolean>(readStoredShareMode);
  const [reloadNonce, setReloadNonce] = useState(0);

  const focusedProject =
    selectedProjectId === "all"
      ? null
      : (projects.find((project) => webUiProjectId(project) === selectedProjectId) ?? null);

  const toggleShareMode = () => {
    setShareMode((prev) => {
      const next = !prev;
      storeShareMode(next);
      return next;
    });
  };

  const launchInT3 = useStableCallback(
    async (prompt: string, overrideProject: EnvironmentProject | null) => {
      const targetProject = overrideProject ?? focusedProject ?? projects[0] ?? null;
      if (targetProject === null) return;
      const provider = findTaktProvider(targetProject);
      const opened = await handleNewThread(
        scopeProjectRef(targetProject.environmentId, targetProject.id),
        { prompt },
      ).catch(() => null);
      if (opened === null) {
        toastManager.add({ type: "error", title: "新しいスレッドを開けませんでした" });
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
          title: "TAKT のプロバイダが見つかりません",
          description: "スレッドを開いたのでモデル欄から TAKT を選択してください。",
        });
      }
    },
  );

  return (
    <SidebarInset
      {...workspaceAreaProps("takt-ui", 1)}
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-background">
        <WorkspacePageHeader electron={isElectron} className="relative bg-background">
          <WorkspaceBreadcrumb ariaLabel="TAKT Web UI">
            <WorkspaceBreadcrumbItem current>
              <span className="inline-flex items-center gap-1.5 truncate">
                <LayoutDashboardIcon className="size-3.5 shrink-0" />
                <span>TAKT Web UI</span>
              </span>
            </WorkspaceBreadcrumbItem>
          </WorkspaceBreadcrumb>
          <Badge size="sm" variant="outline">
            v0.79.0 公式フロントエンド
          </Badge>
          <div className="min-w-0 flex-1" />
          <div
            className="flex items-center gap-1.5 [-webkit-app-region:no-drag]"
            data-workspace-titlebar-controls
          >
            {!shareMode && projects.length > 0 ? (
              <select
                aria-label="表示対象プロジェクト"
                value={selectedProjectId}
                onChange={(event) => setSelectedProjectId(event.target.value)}
                className="h-7 max-w-52 rounded-md border border-input bg-background px-2 text-xs text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
              >
                <option value="all">全プロジェクト ({projects.length})</option>
                {projects.map((project) => (
                  <option key={webUiProjectId(project)} value={webUiProjectId(project)}>
                    {project.title}
                  </option>
                ))}
              </select>
            ) : null}
            <Button size="xs" variant={shareMode ? "default" : "outline"} onClick={toggleShareMode}>
              {shareMode ? <EyeOffIcon className="size-3" /> : <EyeIcon className="size-3" />}
              <span>{shareMode ? "共有モード ON" : "共有モード"}</span>
            </Button>
            <Button size="xs" variant="outline" onClick={() => setReloadNonce((prev) => prev + 1)}>
              <RotateCwIcon className="size-3" />
              <span>再読込</span>
            </Button>
          </div>
        </WorkspacePageHeader>

        <TaktWebUiFrame
          projects={projects}
          focusedProject={focusedProject}
          shareMode={shareMode}
          fullScreen
          externalReloadNonce={reloadNonce}
          onToggleShareMode={toggleShareMode}
          onLaunchInT3={(prompt, project) => void launchInT3(prompt, project)}
        />
      </div>
    </SidebarInset>
  );
}
