/* oxlint-disable t3code/no-untranslated-copy -- personal Japanese custom-ui Pi manager */
import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import type { ServerProvider } from "@t3tools/contracts";
import {
  ArrowUpCircleIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CopyIcon,
  EyeIcon,
  EyeOffIcon,
  FolderGit2Icon,
  GlobeIcon,
  PackageIcon,
  PuzzleIcon,
  SearchIcon,
  TerminalIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { isElectron } from "~/env";
import { writeTextToClipboard } from "~/hooks/useCopyToClipboard";
import { useStableCallback } from "~/hooks/useStableCallback";
import { cn } from "~/lib/utils";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import { useProjects } from "~/state/entities";
import { useEnvironmentProviders, usePrimaryEnvironmentId } from "~/state/environments";
import { serverEnvironment } from "~/state/server";

import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../ui/empty";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../ui/input-group";
import { RefreshIcon } from "../ui/refresh-icon";
import { SidebarInset } from "../ui/sidebar";
import { toastManager } from "../ui/toast";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "../WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import {
  enableGlobalPiDirectWrite,
  fetchNpmLatestBatch,
  GLOBAL_PI_SETTINGS_PATH,
  isGlobalPiAgentDirWritable,
  loadGlobalPiSnapshot,
  loadProjectPiSnapshot,
  PI_CLI_PACKAGE_NAME,
  probePiProject,
  PROJECT_PI_SETTINGS_PATH,
  savePiSettingsFile,
  type PiLocation,
  type PiProjectProbe,
  type PiScopeSnapshot,
} from "./piData";
import {
  addPiPackageEntry,
  compareSemver,
  computeRelativePath,
  CUSTOM_UI_SHARE_MODE_STORAGE_KEY,
  deriveGlobalPiAgentDirectory,
  deriveHomeDirectory,
  emptyPiSettingsDocument,
  maskHomeDirectoryInPath,
  parsePiSettingsJson,
  removePiPackageAt,
  resolveRelativeHostPath,
  serializePiSettingsJson,
  swapPiPackageSource,
  type PiPackageEntry,
  type PiRegistryPackageInfo,
} from "./piModel";
import { PiPackageWorkbench, type PiAddDrawerTab, type PiSaveControls } from "./PiPackageWorkbench";
import {
  buildAggregatedUpdateItems,
  PiUpdatesPanel,
  type PiScopeSummaryRow,
} from "./PiUpdatesPanel";

const GLOBAL_CONTEXT_KEY = "__global__";
const UPDATES_CONTEXT_KEY = "__updates__";

type MainSubTab = "packages" | "updates" | "discover";

const projectScopeKey = (project: EnvironmentProject) =>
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
    // Ignore storage quota or privacy-mode errors.
  }
}

function projectPiDir(workspaceRoot: string): string {
  const sep = workspaceRoot.includes("\\") && !workspaceRoot.startsWith("/") ? "\\" : "/";
  return `${workspaceRoot.replace(/[\\/]+$/u, "")}${sep}.pi`;
}

function findPiProvider(providers: ReadonlyArray<ServerProvider>): ServerProvider | null {
  return (
    providers.find((provider) => provider.driver === "pi") ??
    providers.find((provider) => String(provider.instanceId).toLowerCase() === "pi") ??
    null
  );
}

export function PiExtensionsPage() {
  const projects = useProjects();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const serverConfig = useAtomValue(serverEnvironment.configValueAtom(primaryEnvironmentId));
  const providersByEnv = useEnvironmentProviders();
  const providers = primaryEnvironmentId ? (providersByEnv.get(primaryEnvironmentId) ?? []) : [];
  const piProvider = findPiProvider(providers);
  const homeDir = deriveHomeDirectory(serverConfig?.keybindingsConfigPath);
  const globalPiAgentDir = deriveGlobalPiAgentDirectory(serverConfig?.keybindingsConfigPath);

  const [selectedContextKey, setSelectedContextKey] = useState<string>(GLOBAL_CONTEXT_KEY);
  const [subTab, setSubTab] = useState<MainSubTab>("packages");
  const [addOpen, setAddOpen] = useState(false);
  const [addTab, setAddTab] = useState<PiAddDrawerTab>("manual");
  const [projectSearch, setProjectSearch] = useState("");
  const [projectsCollapsed, setProjectsCollapsed] = useState<boolean>(true);
  const [shareMode, setShareMode] = useState<boolean>(readStoredShareMode);
  const [bannerDismissed, setBannerDismissed] = useState(false);

  const toggleProjectsCollapsed = () => {
    setProjectsCollapsed((prev) => !prev);
  };

  const toggleShareMode = () => {
    setShareMode((prev) => {
      const next = !prev;
      storeShareMode(next);
      if (next) {
        setProjectsCollapsed(true);
        if (
          selectedContextKey !== GLOBAL_CONTEXT_KEY &&
          selectedContextKey !== UPDATES_CONTEXT_KEY
        ) {
          setSelectedContextKey(GLOBAL_CONTEXT_KEY);
        }
      }
      return next;
    });
  };

  const [globalSnapshot, setGlobalSnapshot] = useState<PiScopeSnapshot | null>(null);
  const [globalDraftPackages, setGlobalDraftPackages] = useState<ReadonlyArray<PiPackageEntry>>([]);
  const [globalRawOverride, setGlobalRawOverride] = useState<Record<string, unknown> | null>(null);
  const [globalLoading, setGlobalLoading] = useState(false);

  const [projectProbes, setProjectProbes] = useState<Readonly<Record<string, PiProjectProbe>>>({});
  const [probesLoading, setProbesLoading] = useState(false);

  const [activeProjectSnapshot, setActiveProjectSnapshot] = useState<PiScopeSnapshot | null>(null);
  const [activeProjectKeyLoaded, setActiveProjectKeyLoaded] = useState<string | null>(null);
  const [projectDraftPackages, setProjectDraftPackages] = useState<ReadonlyArray<PiPackageEntry>>(
    [],
  );
  const [projectRawOverride, setProjectRawOverride] = useState<Record<string, unknown> | null>(
    null,
  );
  const [projectLoading, setProjectLoading] = useState(false);

  const [registryByName, setRegistryByName] = useState<
    Readonly<Record<string, PiRegistryPackageInfo>>
  >({});
  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const [lastCheckedAt, setLastCheckedAt] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [enablingDirectWrite, setEnablingDirectWrite] = useState(false);

  const anchorProject =
    projects.find((project) => project.environmentId === primaryEnvironmentId) ??
    projects[0] ??
    null;
  const anchorLocation: PiLocation | null = anchorProject
    ? { environmentId: anchorProject.environmentId, cwd: anchorProject.workspaceRoot }
    : null;

  const selectedProject =
    selectedContextKey === GLOBAL_CONTEXT_KEY || selectedContextKey === UPDATES_CONTEXT_KEY
      ? null
      : (projects.find((project) => projectScopeKey(project) === selectedContextKey) ?? null);

  const effectiveContextKey =
    selectedContextKey === GLOBAL_CONTEXT_KEY || selectedContextKey === UPDATES_CONTEXT_KEY
      ? selectedContextKey
      : selectedProject
        ? selectedContextKey
        : GLOBAL_CONTEXT_KEY;

  const globalWritable = anchorProject
    ? isGlobalPiAgentDirWritable(projects, anchorProject.environmentId, globalPiAgentDir)
    : false;

  const selectContext = (nextKey: string) => {
    if (shareMode && nextKey !== GLOBAL_CONTEXT_KEY && nextKey !== UPDATES_CONTEXT_KEY) {
      return;
    }
    setSelectedContextKey(nextKey);
    if (nextKey === UPDATES_CONTEXT_KEY) {
      setSubTab("updates");
    } else if (subTab === "updates") {
      setSubTab("packages");
    }
  };

  const refreshGlobal = useStableCallback(async () => {
    if (!anchorLocation) return null;
    setGlobalLoading(true);
    try {
      const snapshot = await loadGlobalPiSnapshot(anchorLocation, globalPiAgentDir);
      setGlobalSnapshot(snapshot);
      setGlobalDraftPackages(snapshot.settings.packages);
      setGlobalRawOverride(null);
      return snapshot;
    } finally {
      setGlobalLoading(false);
    }
  });

  const refreshProbes = useStableCallback(
    async (changelogVersions: ReadonlyMap<string, string>) => {
      if (projects.length === 0) return {};
      setProbesLoading(true);
      try {
        const entries = await Promise.all(
          projects.map(async (project) => {
            const probe = await probePiProject(
              { environmentId: project.environmentId, cwd: project.workspaceRoot },
              changelogVersions,
            );
            return [projectScopeKey(project), probe] as const;
          }),
        );
        const map = Object.fromEntries(entries);
        setProjectProbes(map);
        return map;
      } finally {
        setProbesLoading(false);
      }
    },
  );

  const refreshSelectedProject = useStableCallback(async (project: EnvironmentProject | null) => {
    if (!project) {
      setActiveProjectSnapshot(null);
      setActiveProjectKeyLoaded(null);
      setProjectDraftPackages([]);
      setProjectRawOverride(null);
      return;
    }
    const key = projectScopeKey(project);
    setProjectLoading(true);
    try {
      const changelogVersions =
        globalSnapshot?.settings.extensionChangelogVersions ?? new Map<string, string>();
      const snapshot = await loadProjectPiSnapshot(
        { environmentId: project.environmentId, cwd: project.workspaceRoot },
        changelogVersions,
      );
      setActiveProjectSnapshot(snapshot);
      setActiveProjectKeyLoaded(key);
      setProjectDraftPackages(snapshot.settings.packages);
      setProjectRawOverride(null);
    } finally {
      setProjectLoading(false);
    }
  });

  const collectAllNpmPackageNames = useStableCallback(
    (
      globalSnap: PiScopeSnapshot | null,
      probes: Readonly<Record<string, PiProjectProbe>>,
    ): ReadonlyArray<string> => {
      const names = new Set<string>([PI_CLI_PACKAGE_NAME]);
      for (const entry of globalSnap?.settings.packages ?? []) {
        if (entry.npmName) names.add(entry.npmName);
        const localPkgName = globalSnap?.installedMeta[entry.source]?.packageName;
        if (localPkgName) names.add(localPkgName);
      }
      for (const probe of Object.values(probes)) {
        for (const entry of probe.packages) {
          if (entry.npmName) names.add(entry.npmName);
        }
      }
      return [...names];
    },
  );

  const runUpdateCheck = useStableCallback(
    async (
      forceRefresh: boolean,
      globalSnapOverride?: PiScopeSnapshot | null,
      probesOverride?: Readonly<Record<string, PiProjectProbe>>,
    ) => {
      const names = collectAllNpmPackageNames(
        globalSnapOverride ?? globalSnapshot,
        probesOverride ?? projectProbes,
      );
      setCheckingUpdates(true);
      try {
        const fetched = await fetchNpmLatestBatch(names, { forceRefresh });
        setRegistryByName((prev) => ({ ...prev, ...fetched }));
        setLastCheckedAt(Date.now());
      } finally {
        setCheckingUpdates(false);
      }
    },
  );

  const initialAnchorKey = anchorLocation
    ? `${anchorLocation.environmentId}\u0000${anchorLocation.cwd}`
    : null;
  const projectListSignature = projects.map(projectScopeKey).join("|");
  const lastBootSignatureRef = useRef<string | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads ~/.pi/agent settings, probes all projects, and runs initial npm update check when project list changes
  useEffect(() => {
    if (!initialAnchorKey) return;
    const bootSignature = `${initialAnchorKey}|${globalPiAgentDir ?? ""}|${projectListSignature}`;
    if (lastBootSignatureRef.current === bootSignature) return;
    lastBootSignatureRef.current = bootSignature;
    void (async () => {
      const globalSnap = await refreshGlobal();
      const changelogVersions =
        globalSnap?.settings.extensionChangelogVersions ?? new Map<string, string>();
      const probes = await refreshProbes(changelogVersions);
      await runUpdateCheck(false, globalSnap, probes);
    })();
  }, [
    initialAnchorKey,
    globalPiAgentDir,
    projectListSignature,
    refreshGlobal,
    refreshProbes,
    runUpdateCheck,
  ]);

  const selectedProjectKey = selectedProject ? projectScopeKey(selectedProject) : null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads `.pi/settings.json` and `.pi/extensions/` when the active project selection changes
  useEffect(() => {
    if (!selectedProject) return;
    void refreshSelectedProject(selectedProject);
  }, [selectedProject, refreshSelectedProject]);

  const globalInstalledVersions: Record<string, string | null> = {};
  for (const [source, meta] of Object.entries(globalSnapshot?.installedMeta ?? {})) {
    globalInstalledVersions[source] = meta.version;
  }

  const aggregatedUpdateItems = buildAggregatedUpdateItems({
    globalScopeKey: GLOBAL_CONTEXT_KEY,
    globalPackages: globalSnapshot?.settings.packages ?? [],
    globalInstalledVersions,
    projectEntries: projects.map((project) => {
      const key = projectScopeKey(project);
      const probe = projectProbes[key];
      return {
        scopeKey: key,
        label: project.title,
        packages: probe?.packages ?? [],
        installedVersions: probe?.installedVersions ?? {},
      };
    }),
    registryByName,
  });

  const updatesByScope = new Map<string, number>();
  for (const item of aggregatedUpdateItems) {
    if (item.status === "update_available" || item.status === "pinned_outdated") {
      updatesByScope.set(item.scopeKey, (updatesByScope.get(item.scopeKey) ?? 0) + 1);
    }
  }

  const cliRegistry = registryByName[PI_CLI_PACKAGE_NAME] ?? null;
  const cliInstalled =
    piProvider?.versionAdvisory?.currentVersion ??
    globalSnapshot?.settings.lastChangelogVersion ??
    null;
  const cliLatest =
    cliRegistry?.latestVersion ?? piProvider?.versionAdvisory?.latestVersion ?? null;
  const cliHasUpdate =
    piProvider?.versionAdvisory?.status === "behind_latest" ||
    (cliInstalled !== null &&
      cliLatest !== null &&
      (compareSemver(cliInstalled, cliLatest) ?? 0) < 0);

  const actionablePackageUpdateCount = aggregatedUpdateItems.filter(
    (item) =>
      (!shareMode || item.isGlobal) &&
      (item.status === "update_available" || item.status === "pinned_outdated"),
  ).length;
  const totalUpdateCount = actionablePackageUpdateCount + (cliHasUpdate ? 1 : 0);

  const globalPackages = globalSnapshot?.settings.packages ?? [];
  const rawGlobalPathHint = globalPiAgentDir
    ? `${globalPiAgentDir}${globalPiAgentDir.includes("\\") ? "\\" : "/"}settings.json`
    : GLOBAL_PI_SETTINGS_PATH;
  const globalPathHint = shareMode
    ? maskHomeDirectoryInPath(rawGlobalPathHint, homeDir)
    : rawGlobalPathHint;
  const scopeSummaries: Array<PiScopeSummaryRow> = [
    {
      scopeKey: GLOBAL_CONTEXT_KEY,
      label: "グローバル (~/.pi/agent)",
      isGlobal: true,
      pathHint: globalPathHint,
      packageCount: globalPackages.length,
      npmCount: globalPackages.filter((p) => p.kind === "npm").length,
      gitCount: globalPackages.filter((p) => p.kind === "git").length,
      localCount: globalPackages.filter((p) => p.kind === "local").length,
      looseCount: globalSnapshot?.looseExtensions.length ?? 0,
      updateCount: updatesByScope.get(GLOBAL_CONTEXT_KEY) ?? 0,
    },
    ...projects
      .map((project): PiScopeSummaryRow | null => {
        const key = projectScopeKey(project);
        const probe = projectProbes[key];
        if (!probe || (!probe.hasSettings && probe.looseExtensionCount === 0)) return null;
        return {
          scopeKey: key,
          label: project.title,
          isGlobal: false,
          pathHint: `${project.workspaceRoot}${project.workspaceRoot.includes("\\") ? "\\" : "/"}.pi/settings.json`,
          packageCount: probe.packages.length,
          npmCount: probe.packages.filter((p) => p.kind === "npm").length,
          gitCount: probe.packages.filter((p) => p.kind === "git").length,
          localCount: probe.packages.filter((p) => p.kind === "local").length,
          looseCount: probe.looseExtensionCount,
          updateCount: updatesByScope.get(key) ?? 0,
          probe,
        };
      })
      .filter((row): row is PiScopeSummaryRow => row !== null),
  ];

  const sortedProjects = [...projects]
    .filter((project) => {
      if (!projectSearch.trim()) return true;
      const q = projectSearch.trim().toLowerCase();
      return (
        project.title.toLowerCase().includes(q) || project.workspaceRoot.toLowerCase().includes(q)
      );
    })
    .toSorted((left, right) => {
      const leftProbe = projectProbes[projectScopeKey(left)];
      const rightProbe = projectProbes[projectScopeKey(right)];
      const leftActive =
        leftProbe && (leftProbe.hasSettings || leftProbe.looseExtensionCount > 0) ? 1 : 0;
      const rightActive =
        rightProbe && (rightProbe.hasSettings || rightProbe.looseExtensionCount > 0) ? 1 : 0;
      const leftUpdates = updatesByScope.get(projectScopeKey(left)) ?? 0;
      const rightUpdates = updatesByScope.get(projectScopeKey(right)) ?? 0;
      return (
        rightActive - leftActive ||
        rightUpdates - leftUpdates ||
        (rightProbe?.packages.length ?? 0) - (leftProbe?.packages.length ?? 0) ||
        left.title.localeCompare(right.title)
      );
    });

  const handleEnableGlobalDirectWrite = async () => {
    if (!anchorProject || !globalPiAgentDir) return;
    setEnablingDirectWrite(true);
    try {
      const result = await enableGlobalPiDirectWrite({
        environmentId: anchorProject.environmentId,
        anchorProjectId: anchorProject.id,
        globalPiAgentDir,
      });
      if (result.ok) {
        toastManager.add({
          type: "success",
          title: "~/.pi/agent の直接保存を有効化しました",
          description: "このまま「保存 (.bak作成)」ボタンでグローバル設定を保存できます。",
        });
      } else {
        toastManager.add({
          type: "error",
          title: "直接保存の有効化に失敗しました",
          description: result.error,
        });
      }
    } finally {
      setEnablingDirectWrite(false);
    }
  };

  const handleSaveGlobal = async (nextJson: string) => {
    if (!anchorProject || !globalPiAgentDir) return;
    setSaving(true);
    try {
      const result = await savePiSettingsFile(
        { environmentId: anchorProject.environmentId, cwd: globalPiAgentDir },
        "settings.json",
        nextJson,
        globalSnapshot?.settings.rawText ?? null,
      );
      if (!result.ok) {
        toastManager.add({
          type: "error",
          title: "グローバル settings.json の保存に失敗しました",
          description: result.error,
        });
        return;
      }
      toastManager.add({
        type: "success",
        title: "グローバル ~/.pi/agent/settings.json を保存しました",
        description: result.backedUp ? "settings.json.bak を作成しました。" : undefined,
      });
      const refreshed = await refreshGlobal();
      await runUpdateCheck(false, refreshed, projectProbes);
    } finally {
      setSaving(false);
    }
  };

  const handleSaveProject = async (nextJson: string) => {
    if (!selectedProject) return;
    setSaving(true);
    try {
      const result = await savePiSettingsFile(
        { environmentId: selectedProject.environmentId, cwd: selectedProject.workspaceRoot },
        PROJECT_PI_SETTINGS_PATH,
        nextJson,
        activeProjectSnapshot?.settings.rawText ?? null,
      );
      if (!result.ok) {
        toastManager.add({
          type: "error",
          title: `${selectedProject.title} の保存に失敗しました`,
          description: result.error,
        });
        return;
      }
      toastManager.add({
        type: "success",
        title: `${selectedProject.title} の .pi/settings.json を保存しました`,
        description: result.backedUp ? ".pi/settings.json.bak を作成しました。" : undefined,
      });
      await refreshSelectedProject(selectedProject);
      const changelogVersions =
        globalSnapshot?.settings.extensionChangelogVersions ?? new Map<string, string>();
      const updatedProbes = await refreshProbes(changelogVersions);
      await runUpdateCheck(false, globalSnapshot, updatedProbes);
    } finally {
      setSaving(false);
    }
  };

  const handleRewritePinnedInScope = async (
    scopeKey: string,
    entry: PiPackageEntry,
    nextSource: string,
  ) => {
    if (scopeKey === GLOBAL_CONTEXT_KEY) {
      const idx = globalDraftPackages.findIndex((item) => item.source === entry.source);
      if (idx < 0) return;
      const nextPackages = swapPiPackageSource(globalDraftPackages, idx, nextSource);
      setGlobalDraftPackages(nextPackages);
      if (globalWritable) {
        const nextJson = serializePiSettingsJson(
          globalRawOverride ?? globalSnapshot?.settings.rawObject ?? {},
          nextPackages,
        );
        await handleSaveGlobal(nextJson);
      } else {
        selectContext(GLOBAL_CONTEXT_KEY);
        toastManager.add({
          type: "info",
          title: `${nextSource} を下書きに反映しました`,
          description: "グローバル画面で保存またはコピーしてください。",
        });
      }
      return;
    }

    const targetProject = projects.find((project) => projectScopeKey(project) === scopeKey);
    if (!targetProject) return;
    const changelogVersions =
      globalSnapshot?.settings.extensionChangelogVersions ?? new Map<string, string>();
    const snap = await loadProjectPiSnapshot(
      { environmentId: targetProject.environmentId, cwd: targetProject.workspaceRoot },
      changelogVersions,
    );
    const idx = snap.settings.packages.findIndex((item) => item.source === entry.source);
    if (idx < 0) return;
    const nextPackages = swapPiPackageSource(snap.settings.packages, idx, nextSource);
    const nextJson = serializePiSettingsJson(snap.settings.rawObject, nextPackages);
    const written = await savePiSettingsFile(
      { environmentId: targetProject.environmentId, cwd: targetProject.workspaceRoot },
      PROJECT_PI_SETTINGS_PATH,
      nextJson,
      snap.settings.rawText,
    );
    if (!written.ok) {
      toastManager.add({
        type: "error",
        title: `${targetProject.title} の更新に失敗しました`,
        description: written.error,
      });
      return;
    }
    toastManager.add({
      type: "success",
      title: `${targetProject.title} を ${nextSource} に更新しました`,
    });
    const updatedProbes = await refreshProbes(changelogVersions);
    if (selectedProject && projectScopeKey(selectedProject) === scopeKey) {
      await refreshSelectedProject(selectedProject);
    }
    await runUpdateCheck(false, globalSnapshot, updatedProbes);
  };

  const handleTransferPackage = async (input: {
    readonly entry: PiPackageEntry;
    readonly mode: "copy" | "move";
    readonly target: "global" | { readonly projectId: string };
  }) => {
    const sourceBaseDir =
      effectiveContextKey === GLOBAL_CONTEXT_KEY
        ? globalPiAgentDir
        : selectedProject
          ? projectPiDir(selectedProject.workspaceRoot)
          : null;

    const remapSourceForTargetDir = (targetBaseDir: string | null): string => {
      if (input.entry.kind !== "local" || !sourceBaseDir || !targetBaseDir) {
        return input.entry.source;
      }
      const abs = resolveRelativeHostPath(sourceBaseDir, input.entry.source);
      if (!abs) return input.entry.source;
      return computeRelativePath(targetBaseDir, abs);
    };

    if (input.target === "global") {
      const mappedSource = remapSourceForTargetDir(globalPiAgentDir);
      const nextGlobalPkgs = addPiPackageEntry(
        globalDraftPackages,
        mappedSource,
        input.entry.filters,
      );
      setGlobalDraftPackages(nextGlobalPkgs);

      if (globalWritable && anchorProject && globalPiAgentDir) {
        const nextJson = serializePiSettingsJson(
          globalRawOverride ?? globalSnapshot?.settings.rawObject ?? {},
          nextGlobalPkgs,
        );
        await handleSaveGlobal(nextJson);
      } else {
        toastManager.add({
          type: "info",
          title: `${input.entry.displayName} を Global 下書きへ追加しました`,
          description: "グローバルタブで「~/.pi/agent 直接保存を有効化」または保存してください。",
        });
      }

      if (input.mode === "move") {
        setProjectDraftPackages((prev) => removePiPackageAt(prev, input.entry.index));
        toastManager.add({
          type: "info",
          title: "現在のプロジェクト一覧から外しました（保存で確定）",
        });
      }
      return;
    }

    const targetProjectId = input.target.projectId;
    const targetProject = projects.find((project) => project.id === targetProjectId);
    if (!targetProject) return;
    const targetDir = projectPiDir(targetProject.workspaceRoot);
    const mappedSource = remapSourceForTargetDir(targetDir);
    const changelogVersions =
      globalSnapshot?.settings.extensionChangelogVersions ?? new Map<string, string>();
    const targetSnap = await loadProjectPiSnapshot(
      { environmentId: targetProject.environmentId, cwd: targetProject.workspaceRoot },
      changelogVersions,
    );
    const nextTargetPkgs = addPiPackageEntry(
      targetSnap.settings.packages,
      mappedSource,
      input.entry.filters,
    );
    const nextTargetJson = serializePiSettingsJson(targetSnap.settings.rawObject, nextTargetPkgs);
    const written = await savePiSettingsFile(
      { environmentId: targetProject.environmentId, cwd: targetProject.workspaceRoot },
      PROJECT_PI_SETTINGS_PATH,
      nextTargetJson,
      targetSnap.settings.rawText,
    );
    if (!written.ok) {
      toastManager.add({
        type: "error",
        title: `${targetProject.title} への書き込みに失敗しました`,
        description: written.error,
      });
      return;
    }

    toastManager.add({
      type: "success",
      title: `${input.entry.displayName} を ${targetProject.title} に追加しました`,
      description:
        input.mode === "move" ? "現在のスコープからも外しました（保存で確定）。" : undefined,
    });

    if (input.mode === "move") {
      if (effectiveContextKey === GLOBAL_CONTEXT_KEY) {
        setGlobalDraftPackages((prev) => removePiPackageAt(prev, input.entry.index));
      } else {
        setProjectDraftPackages((prev) => removePiPackageAt(prev, input.entry.index));
      }
    }

    const updatedProbes = await refreshProbes(changelogVersions);
    await runUpdateCheck(false, globalSnapshot, updatedProbes);
  };

  const handleRefreshAll = async () => {
    const refreshedGlobal = await refreshGlobal();
    const changelogVersions =
      refreshedGlobal?.settings.extensionChangelogVersions ?? new Map<string, string>();
    const probes = await refreshProbes(changelogVersions);
    if (selectedProject) {
      await refreshSelectedProject(selectedProject);
    }
    await runUpdateCheck(true, refreshedGlobal, probes);
  };

  const copyCommand = async (cmd: string) => {
    try {
      await writeTextToClipboard(cmd);
      toastManager.add({ type: "success", title: `${cmd} をコピーしました` });
    } catch {
      toastManager.add({ type: "error", title: "コピーに失敗しました" });
    }
  };

  const activeIsGlobal = effectiveContextKey === GLOBAL_CONTEXT_KEY;
  const activeIsUpdates = effectiveContextKey === UPDATES_CONTEXT_KEY;

  const activeSettingsDoc = activeIsGlobal
    ? {
        ...(globalSnapshot?.settings ?? emptyPiSettingsDocument()),
        ...(globalRawOverride ? { rawObject: globalRawOverride } : {}),
      }
    : activeProjectSnapshot && activeProjectKeyLoaded === selectedProjectKey
      ? {
          ...activeProjectSnapshot.settings,
          ...(projectRawOverride ? { rawObject: projectRawOverride } : {}),
        }
      : emptyPiSettingsDocument();

  const activeSaveControls: PiSaveControls = activeIsGlobal
    ? {
        canDirectWrite: globalWritable,
        isGlobalScope: true,
        targetPathLabel: globalPathHint,
        saving,
        enablingDirectWrite,
        ...(anchorProject && globalPiAgentDir
          ? { onEnableDirectWrite: () => void handleEnableGlobalDirectWrite() }
          : {}),
        onSave: handleSaveGlobal,
      }
    : {
        canDirectWrite: selectedProject !== null,
        isGlobalScope: false,
        targetPathLabel: selectedProject
          ? shareMode
            ? PROJECT_PI_SETTINGS_PATH
            : `${projectPiDir(selectedProject.workspaceRoot)}${selectedProject.workspaceRoot.includes("\\") ? "\\" : "/"}settings.json`
          : PROJECT_PI_SETTINGS_PATH,
        saving,
        enablingDirectWrite: false,
        onSave: handleSaveProject,
      };

  const handleReplaceRawDocument = (rawText: string) => {
    const parsed = parsePiSettingsJson(rawText);
    if (parsed.invalid) {
      toastManager.add({
        type: "error",
        title: "JSON の構文エラー",
        description: parsed.error ?? undefined,
      });
      return;
    }
    if (activeIsGlobal) {
      setGlobalRawOverride({ ...parsed.rawObject });
      setGlobalDraftPackages(parsed.packages);
    } else {
      setProjectRawOverride({ ...parsed.rawObject });
      setProjectDraftPackages(parsed.packages);
    }
    toastManager.add({
      type: "success",
      title: "JSON を画面の下書きに反映しました",
      description: "保存ボタンを押すとファイルに書き込まれます。",
    });
  };

  const anyRefreshing = globalLoading || probesLoading || projectLoading || checkingUpdates;
  const firstUpdateSample = aggregatedUpdateItems.find(
    (item) =>
      ((!shareMode && !projectsCollapsed) || item.isGlobal) &&
      (item.status === "update_available" || item.status === "pinned_outdated"),
  );

  return (
    <SidebarInset
      {...workspaceAreaProps("pi", 1)}
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-background">
        <WorkspacePageHeader electron={isElectron} className="relative bg-background">
          <WorkspaceBreadcrumb ariaLabel="Pi 拡張管理">
            <WorkspaceBreadcrumbItem current={activeIsGlobal}>
              <button
                type="button"
                onClick={() => selectContext(GLOBAL_CONTEXT_KEY)}
                className="inline-flex items-center gap-1.5 truncate outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
              >
                <PuzzleIcon className="size-3.5 shrink-0" />
                <span>Pi 拡張管理</span>
              </button>
            </WorkspaceBreadcrumbItem>
            <WorkspaceBreadcrumbItem current>
              <span className="truncate">
                {activeIsUpdates
                  ? "更新のお知らせ"
                  : activeIsGlobal
                    ? "グローバル (~/.pi/agent)"
                    : (selectedProject?.title ?? "")}
              </span>
            </WorkspaceBreadcrumbItem>
          </WorkspaceBreadcrumb>
          <div className="min-w-0 flex-1" />
          <div
            className="flex items-center gap-1.5 [-webkit-app-region:no-drag]"
            data-workspace-titlebar-controls
          >
            {cliInstalled ? (
              <Badge variant={cliHasUpdate ? "warning" : "outline"}>
                pi v{cliInstalled}
                {cliHasUpdate && cliLatest ? ` → v${cliLatest}` : ""}
              </Badge>
            ) : null}
            <Button size="xs" variant={shareMode ? "default" : "outline"} onClick={toggleShareMode}>
              {shareMode ? <EyeOffIcon className="size-3" /> : <EyeIcon className="size-3" />}
              <span>{shareMode ? "共有モード ON" : "共有モード"}</span>
            </Button>
            <Button
              size="xs"
              variant="outline"
              onClick={() => void copyCommand("pi update --extensions")}
            >
              <TerminalIcon className="size-3" />
              <span>pi update</span>
            </Button>
            <Button
              size="xs"
              variant="secondary"
              disabled={anyRefreshing}
              onClick={() => void handleRefreshAll()}
            >
              <RefreshIcon size="xs" refreshing={anyRefreshing} />
              <span>再読込・更新確認</span>
            </Button>
          </div>
        </WorkspacePageHeader>

        <div className="flex min-h-0 flex-1 overflow-hidden">
          <aside className="flex w-68 shrink-0 flex-col border-r border-border bg-muted/15">
            <div className="space-y-1.5 border-b border-border p-3">
              <button
                type="button"
                onClick={() => selectContext(UPDATES_CONTEXT_KEY)}
                className={cn(
                  "flex w-full items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-left text-xs transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                  activeIsUpdates
                    ? "border-primary/40 bg-card text-foreground shadow-2xs"
                    : "border-transparent text-muted-foreground hover:bg-muted/50 hover:text-foreground",
                )}
              >
                <div className="flex min-w-0 items-center gap-2">
                  <ArrowUpCircleIcon
                    className={cn(
                      "size-4 shrink-0",
                      totalUpdateCount > 0 ? "text-warning" : "text-success",
                    )}
                  />
                  <div className="min-w-0">
                    <div className="truncate font-medium text-foreground">更新のお知らせ</div>
                    <div className="truncate text-3xs text-muted-foreground">
                      全スコープ横断マップ
                    </div>
                  </div>
                </div>
                {totalUpdateCount > 0 ? (
                  <Badge variant="warning">{totalUpdateCount}</Badge>
                ) : (
                  <Badge variant="success">最新</Badge>
                )}
              </button>

              <button
                type="button"
                onClick={() => selectContext(GLOBAL_CONTEXT_KEY)}
                className={cn(
                  "flex w-full items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-left text-xs transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                  activeIsGlobal
                    ? "border-primary/40 bg-card text-foreground shadow-2xs"
                    : "border-transparent text-muted-foreground hover:bg-muted/50 hover:text-foreground",
                )}
              >
                <div className="flex min-w-0 items-center gap-2">
                  <GlobeIcon className="size-4 shrink-0 text-info" />
                  <div className="min-w-0">
                    <div className="truncate font-medium text-foreground">グローバル</div>
                    <div className="truncate font-mono text-3xs text-muted-foreground">
                      ~/.pi/agent
                    </div>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  {(updatesByScope.get(GLOBAL_CONTEXT_KEY) ?? 0) > 0 ? (
                    <Badge variant="warning">{updatesByScope.get(GLOBAL_CONTEXT_KEY)}</Badge>
                  ) : null}
                  <Badge variant="outline">{globalSnapshot?.settings.packages.length ?? 0}</Badge>
                </div>
              </button>
            </div>

            <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
              {shareMode ? (
                <div className="flex-1 p-3 space-y-2">
                  <div className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                    <EyeOffIcon className="size-3.5 text-muted-foreground" />
                    <span>共有モード有効</span>
                  </div>
                  <p className="text-2xs text-muted-foreground">
                    プロジェクト一覧・ローカルリポ候補・ユーザー名パスをすべて隠しています。
                  </p>
                  <Button size="xs" variant="outline" onClick={toggleShareMode}>
                    <span>共有モードを解除</span>
                  </Button>
                </div>
              ) : (
                <>
                  <button
                    type="button"
                    aria-expanded={!projectsCollapsed}
                    onClick={toggleProjectsCollapsed}
                    className="flex w-full items-center justify-between gap-2 border-b border-border/70 px-3 py-2 text-left text-xs text-muted-foreground transition-colors hover:bg-muted/40 hover:text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                  >
                    <span className="flex min-w-0 items-center gap-1.5 font-medium">
                      {projectsCollapsed ? (
                        <ChevronRightIcon className="size-3.5 shrink-0" />
                      ) : (
                        <ChevronDownIcon className="size-3.5 shrink-0" />
                      )}
                      <span className="truncate">プロジェクト ({projects.length})</span>
                    </span>
                    <span className="shrink-0 text-3xs text-muted-foreground">
                      {projectsCollapsed ? "非表示中" : "折りたたむ"}
                    </span>
                  </button>

                  {projectsCollapsed ? (
                    <div className="flex-1 p-3">
                      <p className="text-2xs text-muted-foreground">
                        プロジェクト一覧を折りたたんでいます。上の行をクリックすると表示されます。
                      </p>
                    </div>
                  ) : (
                    <>
                      <div className="border-b border-border/70 p-2.5">
                        <InputGroup>
                          <InputGroupAddon>
                            <SearchIcon className="size-3.5" />
                          </InputGroupAddon>
                          <InputGroupInput
                            placeholder="プロジェクトを検索..."
                            value={projectSearch}
                            onChange={(event) => setProjectSearch(event.target.value)}
                          />
                        </InputGroup>
                      </div>

                      <div className="flex-1 overflow-y-auto p-2 space-y-1">
                        {sortedProjects.map((project) => {
                          const key = projectScopeKey(project);
                          const probe = projectProbes[key];
                          const hasPi = Boolean(
                            probe && (probe.hasSettings || probe.looseExtensionCount > 0),
                          );
                          const updateCount = updatesByScope.get(key) ?? 0;
                          const isSelected = effectiveContextKey === key;

                          return (
                            <button
                              key={key}
                              type="button"
                              onClick={() => selectContext(key)}
                              className={cn(
                                "flex w-full items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-left text-xs transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                                isSelected
                                  ? "border-primary/40 bg-card text-foreground shadow-2xs"
                                  : "border-transparent text-muted-foreground hover:bg-muted/50 hover:text-foreground",
                              )}
                            >
                              <div className="flex min-w-0 items-center gap-2">
                                <span
                                  className={cn(
                                    "size-1.5 shrink-0 rounded-full",
                                    updateCount > 0
                                      ? "bg-warning"
                                      : hasPi
                                        ? "bg-success"
                                        : "bg-muted-foreground/30",
                                  )}
                                />
                                <div className="min-w-0">
                                  <div className="truncate font-medium text-foreground">
                                    {project.title}
                                  </div>
                                  {hasPi && probe ? (
                                    <div className="truncate text-3xs text-muted-foreground">
                                      {probe.packages.length} pkg
                                      {probe.looseExtensionCount > 0
                                        ? ` / 直接 ${probe.looseExtensionCount}`
                                        : ""}
                                    </div>
                                  ) : (
                                    <div className="truncate text-3xs text-muted-foreground/70">
                                      Global 継承のみ
                                    </div>
                                  )}
                                </div>
                              </div>

                              <div className="flex shrink-0 items-center gap-1">
                                {updateCount > 0 ? (
                                  <Badge variant="warning">{updateCount}</Badge>
                                ) : null}
                                {hasPi && probe ? (
                                  <Badge variant="outline">{probe.packages.length}</Badge>
                                ) : null}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </>
                  )}
                </>
              )}
            </div>

            <div className="border-t border-border p-2.5 space-y-1.5">
              <div className="text-3xs font-medium text-muted-foreground">よく使う Pi コマンド</div>
              <div className="flex flex-wrap gap-1">
                {["pi list", "pi config", "pi update --extensions"].map((cmd) => (
                  <button
                    key={cmd}
                    type="button"
                    onClick={() => void copyCommand(cmd)}
                    className="inline-flex items-center gap-1 rounded border border-border bg-card px-1.5 py-0.5 font-mono text-3xs text-muted-foreground hover:border-primary/40 hover:text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                  >
                    <CopyIcon className="size-2.5" />
                    <span>{cmd}</span>
                  </button>
                ))}
              </div>
            </div>
          </aside>

          <main className="min-w-0 flex-1 overflow-y-auto scrollbar-gutter-both">
            <div className="mx-auto max-w-5xl space-y-4 p-5">
              {totalUpdateCount > 0 &&
              !activeIsUpdates &&
              subTab !== "updates" &&
              !bannerDismissed ? (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-warning/40 bg-warning-surface px-3.5 py-2.5 text-xs">
                  <div className="flex min-w-0 items-center gap-2">
                    <ArrowUpCircleIcon className="size-4 shrink-0 text-warning" />
                    <span className="truncate text-foreground">
                      <strong>{totalUpdateCount} 件の更新</strong>があります
                      {firstUpdateSample
                        ? `（例: ${firstUpdateSample.npmName} v${firstUpdateSample.installedVersion ?? "?"} → v${firstUpdateSample.latestVersion ?? "?"}）`
                        : cliHasUpdate && cliLatest
                          ? `（Pi CLI v${cliInstalled ?? "?"} → v${cliLatest}）`
                          : ""}
                    </span>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <Button
                      size="xs"
                      variant="default"
                      onClick={() => selectContext(UPDATES_CONTEXT_KEY)}
                    >
                      <span>更新のお知らせを見る</span>
                    </Button>
                    <Button size="xs" variant="ghost" onClick={() => setBannerDismissed(true)}>
                      <span>閉じる</span>
                    </Button>
                  </div>
                </div>
              ) : null}

              {projects.length === 0 ? (
                <Empty>
                  <EmptyHeader>
                    <EmptyTitle>登録済みのプロジェクトがありません</EmptyTitle>
                    <EmptyDescription>
                      T3 Code にプロジェクトを1つ追加すると、グローバルとプロジェクトの Pi
                      拡張を読み込めます。
                    </EmptyDescription>
                  </EmptyHeader>
                </Empty>
              ) : activeIsUpdates ? (
                <PiUpdatesPanel
                  piProvider={piProvider}
                  globalCliVersion={globalSnapshot?.settings.lastChangelogVersion ?? null}
                  registryByName={registryByName}
                  items={aggregatedUpdateItems}
                  scopeSummaries={scopeSummaries}
                  checkingUpdates={checkingUpdates}
                  lastCheckedAt={lastCheckedAt}
                  shareMode={shareMode}
                  projectsCollapsed={projectsCollapsed}
                  onToggleProjectsCollapsed={toggleProjectsCollapsed}
                  onRecheckUpdates={() => void runUpdateCheck(true)}
                  onSelectScope={(scopeKey) => selectContext(scopeKey)}
                  onBumpPinnedPackage={(scopeKey, entry, latestVersion) => {
                    if (!entry.npmName) return;
                    void handleRewritePinnedInScope(
                      scopeKey,
                      entry,
                      `npm:${entry.npmName}@${latestVersion}`,
                    );
                  }}
                  onUnpinPackage={(scopeKey, entry) => {
                    if (!entry.npmName) return;
                    void handleRewritePinnedInScope(scopeKey, entry, `npm:${entry.npmName}`);
                  }}
                />
              ) : (
                <>
                  <div className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-border bg-card p-4">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        {activeIsGlobal ? (
                          <GlobeIcon className="size-4 text-info" />
                        ) : (
                          <FolderGit2Icon className="size-4 text-success" />
                        )}
                        <h1 className="truncate text-base font-semibold text-foreground">
                          {activeIsGlobal
                            ? "グローバル Pi 拡張 (~/.pi/agent)"
                            : (selectedProject?.title ?? "プロジェクト")}
                        </h1>
                        <Badge variant="outline">
                          {activeIsGlobal
                            ? `${globalDraftPackages.length} pkg`
                            : `PJ ${projectDraftPackages.length} + Global ${globalPackages.length}`}
                        </Badge>
                        {(updatesByScope.get(effectiveContextKey) ?? 0) > 0 ? (
                          <Badge variant="warning">
                            更新 {updatesByScope.get(effectiveContextKey)} 件
                          </Badge>
                        ) : null}
                      </div>
                      <div className="truncate font-mono text-2xs text-muted-foreground">
                        {activeSaveControls.targetPathLabel}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <ToggleGroup
                        value={[subTab]}
                        onValueChange={(values) => {
                          const first = values[0] as MainSubTab | undefined;
                          if (!first) return;
                          if (first === "discover") {
                            setSubTab("packages");
                            setAddOpen(true);
                            setAddTab("npm-search");
                          } else {
                            setSubTab(first);
                          }
                        }}
                      >
                        <Toggle value="packages">
                          <PackageIcon className="size-3.5" />
                          <span>拡張管理</span>
                        </Toggle>
                        <Toggle value="updates">
                          <ArrowUpCircleIcon className="size-3.5" />
                          <span>更新 ({totalUpdateCount})</span>
                        </Toggle>
                        <Toggle value="discover">
                          <SearchIcon className="size-3.5" />
                          <span>npm 検索</span>
                        </Toggle>
                      </ToggleGroup>
                    </div>
                  </div>

                  {subTab === "updates" ? (
                    <PiUpdatesPanel
                      piProvider={piProvider}
                      globalCliVersion={globalSnapshot?.settings.lastChangelogVersion ?? null}
                      registryByName={registryByName}
                      items={aggregatedUpdateItems}
                      scopeSummaries={scopeSummaries}
                      checkingUpdates={checkingUpdates}
                      lastCheckedAt={lastCheckedAt}
                      shareMode={shareMode}
                      projectsCollapsed={projectsCollapsed}
                      onToggleProjectsCollapsed={toggleProjectsCollapsed}
                      onRecheckUpdates={() => void runUpdateCheck(true)}
                      onSelectScope={(scopeKey) => {
                        selectContext(scopeKey);
                        setSubTab("packages");
                      }}
                      onBumpPinnedPackage={(scopeKey, entry, latestVersion) => {
                        if (!entry.npmName) return;
                        void handleRewritePinnedInScope(
                          scopeKey,
                          entry,
                          `npm:${entry.npmName}@${latestVersion}`,
                        );
                      }}
                      onUnpinPackage={(scopeKey, entry) => {
                        if (!entry.npmName) return;
                        void handleRewritePinnedInScope(scopeKey, entry, `npm:${entry.npmName}`);
                      }}
                    />
                  ) : (
                    <PiPackageWorkbench
                      scopeLabel={
                        activeIsGlobal ? "グローバル (~/.pi/agent)" : (selectedProject?.title ?? "")
                      }
                      isGlobal={activeIsGlobal}
                      settingsBaseDir={
                        activeIsGlobal
                          ? globalPiAgentDir
                          : selectedProject
                            ? projectPiDir(selectedProject.workspaceRoot)
                            : null
                      }
                      settings={activeSettingsDoc}
                      packages={activeIsGlobal ? globalDraftPackages : projectDraftPackages}
                      globalPackages={globalPackages}
                      looseExtensions={
                        activeIsGlobal
                          ? (globalSnapshot?.looseExtensions ?? [])
                          : (activeProjectSnapshot?.looseExtensions ?? [])
                      }
                      installedMeta={
                        activeIsGlobal
                          ? (globalSnapshot?.installedMeta ?? {})
                          : (activeProjectSnapshot?.installedMeta ?? {})
                      }
                      globalInstalledMeta={globalSnapshot?.installedMeta ?? {}}
                      registryByName={registryByName}
                      allProjects={projects}
                      activeProjectId={selectedProject?.id ?? null}
                      saveControls={activeSaveControls}
                      shareMode={shareMode}
                      addOpen={addOpen}
                      addTab={addTab}
                      onSetAddOpen={setAddOpen}
                      onSetAddTab={setAddTab}
                      onChangePackages={(next) => {
                        if (activeIsGlobal) {
                          setGlobalDraftPackages(next);
                        } else {
                          setProjectDraftPackages(next);
                        }
                      }}
                      onReplaceRawDocument={handleReplaceRawDocument}
                      onTransferPackage={handleTransferPackage}
                    />
                  )}
                </>
              )}
            </div>
          </main>
        </div>
      </div>
    </SidebarInset>
  );
}
