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

import { isPathInsideRoot } from "../takt/taktCatalog";
import {
  emptyPiSettingsDocument,
  extractRepositoryUrl,
  parsePiSettingsJson,
  resolveRelativeHostPath,
  type PiInstalledPackageMeta,
  type PiLooseExtension,
  type PiPackageEntry,
  type PiRegistryPackageInfo,
  type PiSettingsDocument,
} from "./piModel";

export const PI_CLI_PACKAGE_NAME = "@earendil-works/pi-coding-agent";
export const GLOBAL_PI_SETTINGS_PATH = "~/.pi/agent/settings.json";
export const PROJECT_PI_SETTINGS_PATH = ".pi/settings.json";
export const PROJECT_PI_EXTENSIONS_DIR = ".pi/extensions";
export const GLOBAL_PI_EXTENSIONS_DIR = "extensions";

const NPM_CACHE_TTL_MS = 5 * 60_000;
const NPM_FETCH_CONCURRENCY = 6;
const NPM_FETCH_TIMEOUT_MS = 8_000;

export interface PiLocation {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
}

export interface PiScopeSnapshot {
  readonly settings: PiSettingsDocument;
  readonly looseExtensions: ReadonlyArray<PiLooseExtension>;
  /** Installed package metadata keyed by `entry.source`. */
  readonly installedMeta: Readonly<Record<string, PiInstalledPackageMeta>>;
}

export interface PiProjectProbe {
  readonly hasSettings: boolean;
  readonly settingsInvalid: boolean;
  readonly packages: ReadonlyArray<PiPackageEntry>;
  readonly looseExtensionCount: number;
  /** Best-effort installed versions keyed by `entry.source`. */
  readonly installedVersions: Readonly<Record<string, string | null>>;
}

export interface PiNpmSearchResult {
  readonly name: string;
  readonly version: string;
  readonly description: string | null;
  readonly weeklyDownloads: number | null;
  readonly publisher: string | null;
  readonly updatedAt: string | null;
  readonly npmUrl: string;
  readonly repositoryUrl: string | null;
}

export type PiTextRead =
  | { readonly _tag: "ok"; readonly contents: string }
  | { readonly _tag: "missing" }
  | { readonly _tag: "error" };

export type PiWriteResult =
  | { readonly ok: true; readonly backedUp: boolean }
  | { readonly ok: false; readonly error: string };

const npmLatestCache = new Map<string, PiRegistryPackageInfo>();

async function readPiText(location: PiLocation, relativePath: string): Promise<PiTextRead> {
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
  return { _tag: "ok", contents: result.value.contents };
}

async function listDirectoryChildren(
  location: PiLocation,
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

const baseName = (entryPath: string) => {
  const idx = entryPath.lastIndexOf("/");
  return idx === -1 ? entryPath : entryPath.slice(idx + 1);
};

interface ParsedPackageJson {
  readonly name: string | null;
  readonly version: string | null;
  readonly description: string | null;
  readonly homepage: string | null;
  readonly repositoryUrl: string | null;
}

function parsePackageJsonText(text: string): ParsedPackageJson | null {
  try {
    const raw: unknown = JSON.parse(text);
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
    const obj = raw as Record<string, unknown>;
    return {
      name: typeof obj.name === "string" && obj.name.trim() !== "" ? obj.name.trim() : null,
      version:
        typeof obj.version === "string" && obj.version.trim() !== "" ? obj.version.trim() : null,
      description:
        typeof obj.description === "string" && obj.description.trim() !== ""
          ? obj.description.trim()
          : null,
      homepage:
        typeof obj.homepage === "string" && obj.homepage.trim() !== "" ? obj.homepage.trim() : null,
      repositoryUrl: extractRepositoryUrl(obj.repository),
    };
  } catch {
    return null;
  }
}

async function readLooseExtensions(
  location: PiLocation,
  directoryPath: string,
): Promise<ReadonlyArray<PiLooseExtension>> {
  const entries = await listDirectoryChildren(location, directoryPath);
  const filtered = entries.filter((entry) => {
    const name = baseName(entry.path);
    return !name.startsWith(".") && name !== "node_modules";
  });
  const items = await Promise.all(
    filtered.map(async (entry): Promise<PiLooseExtension> => {
      const name = baseName(entry.path);
      const isDir = entry.kind === "directory";
      const isExtensionCode = isDir || /\.(ts|mts|js|mjs)$/iu.test(name);
      let version: string | null = null;
      let description: string | null = null;
      if (isDir) {
        const pkgRead = await readPiText(location, `${entry.path}/package.json`);
        if (pkgRead._tag === "ok") {
          const parsed = parsePackageJsonText(pkgRead.contents);
          version = parsed?.version ?? null;
          description = parsed?.description ?? null;
        }
      }
      return {
        name,
        relativePath: entry.path,
        kind: isDir ? "directory" : "file",
        isExtensionCode,
        version,
        description,
      };
    }),
  );
  return items.toSorted(
    (left, right) =>
      Number(right.isExtensionCode) - Number(left.isExtensionCode) ||
      left.name.localeCompare(right.name),
  );
}

async function resolveInstalledPackageMeta(input: {
  readonly scope: "user" | "project";
  readonly entry: PiPackageEntry;
  readonly environmentId: EnvironmentId;
  readonly anchorCwd: string;
  readonly settingsBaseDir: string | null;
  readonly changelogVersions: ReadonlyMap<string, string>;
}): Promise<PiInstalledPackageMeta> {
  const { scope, entry, environmentId, anchorCwd, settingsBaseDir, changelogVersions } = input;
  const cachedVersion = changelogVersions.get(`${scope}:${entry.source}`) ?? null;

  if (entry.kind === "npm" && entry.npmName) {
    const candidates: Array<{ readonly cwd: string; readonly relativePath: string }> =
      scope === "user"
        ? [
            {
              cwd: anchorCwd,
              relativePath: `~/.pi/agent/npm/node_modules/${entry.npmName}/package.json`,
            },
          ]
        : [
            {
              cwd: anchorCwd,
              relativePath: `.pi/npm/node_modules/${entry.npmName}/package.json`,
            },
            {
              cwd: anchorCwd,
              relativePath: `~/.pi/agent/npm/node_modules/${entry.npmName}/package.json`,
            },
          ];

    for (const candidate of candidates) {
      const read = await readPiText({ environmentId, cwd: candidate.cwd }, candidate.relativePath);
      if (read._tag === "ok") {
        const parsed = parsePackageJsonText(read.contents);
        if (parsed) {
          return {
            version: parsed.version ?? cachedVersion ?? entry.pinnedVersion,
            description: parsed.description,
            homepage: parsed.homepage,
            repositoryUrl: parsed.repositoryUrl,
            packageName: parsed.name ?? entry.npmName,
            sourceOfVersion: parsed.version
              ? "node_modules"
              : cachedVersion
                ? "changelog_cache"
                : entry.pinnedVersion
                  ? "pinned_spec"
                  : "unknown",
          };
        }
      }
    }

    return {
      version: entry.pinnedVersion ?? cachedVersion,
      description: null,
      homepage: null,
      repositoryUrl: null,
      packageName: entry.npmName,
      sourceOfVersion: entry.pinnedVersion
        ? "pinned_spec"
        : cachedVersion
          ? "changelog_cache"
          : "unknown",
    };
  }

  if (entry.kind === "git" && entry.gitHostPath) {
    const gitPkgPath =
      scope === "user"
        ? `~/.pi/agent/git/${entry.gitHostPath}/package.json`
        : `.pi/git/${entry.gitHostPath}/package.json`;
    const read = await readPiText({ environmentId, cwd: anchorCwd }, gitPkgPath);
    if (read._tag === "ok") {
      const parsed = parsePackageJsonText(read.contents);
      if (parsed) {
        return {
          version: parsed.version ?? cachedVersion,
          description: parsed.description,
          homepage: parsed.homepage,
          repositoryUrl: parsed.repositoryUrl ?? entry.gitWebUrl,
          packageName: parsed.name,
          sourceOfVersion: parsed.version
            ? "git_checkout"
            : cachedVersion
              ? "changelog_cache"
              : "unknown",
        };
      }
    }
    return {
      version: cachedVersion,
      description: null,
      homepage: entry.gitWebUrl,
      repositoryUrl: entry.gitWebUrl,
      packageName: null,
      sourceOfVersion: cachedVersion ? "changelog_cache" : "unknown",
    };
  }

  if (entry.kind === "local" && entry.localPath && settingsBaseDir) {
    const resolvedDir = resolveRelativeHostPath(settingsBaseDir, entry.localPath);
    if (resolvedDir) {
      const read = await readPiText({ environmentId, cwd: resolvedDir }, "package.json");
      if (read._tag === "ok") {
        const parsed = parsePackageJsonText(read.contents);
        if (parsed) {
          return {
            version: parsed.version ?? cachedVersion,
            description: parsed.description,
            homepage: parsed.homepage,
            repositoryUrl: parsed.repositoryUrl,
            packageName: parsed.name,
            sourceOfVersion: parsed.version
              ? "local_package_json"
              : cachedVersion
                ? "changelog_cache"
                : "unknown",
          };
        }
      }
    }
  }

  return {
    version: cachedVersion,
    description: null,
    homepage: null,
    repositoryUrl: null,
    packageName: null,
    sourceOfVersion: cachedVersion ? "changelog_cache" : "unknown",
  };
}

export async function loadGlobalPiSnapshot(
  anchorLocation: PiLocation,
  globalPiAgentDir: string | null,
): Promise<PiScopeSnapshot> {
  const [settingsRead, looseExtensions] = await Promise.all([
    readPiText(anchorLocation, GLOBAL_PI_SETTINGS_PATH),
    globalPiAgentDir
      ? readLooseExtensions(
          { environmentId: anchorLocation.environmentId, cwd: globalPiAgentDir },
          GLOBAL_PI_EXTENSIONS_DIR,
        )
      : Promise.resolve<ReadonlyArray<PiLooseExtension>>([]),
  ]);

  const settings =
    settingsRead._tag === "ok"
      ? parsePiSettingsJson(settingsRead.contents)
      : emptyPiSettingsDocument();

  const metaEntries = await Promise.all(
    settings.packages.map(async (entry) => {
      const meta = await resolveInstalledPackageMeta({
        scope: "user",
        entry,
        environmentId: anchorLocation.environmentId,
        anchorCwd: anchorLocation.cwd,
        settingsBaseDir: globalPiAgentDir,
        changelogVersions: settings.extensionChangelogVersions,
      });
      return [entry.source, meta] as const;
    }),
  );

  return {
    settings,
    looseExtensions,
    installedMeta: Object.fromEntries(metaEntries),
  };
}

export async function loadProjectPiSnapshot(
  location: PiLocation,
  globalChangelogVersions: ReadonlyMap<string, string>,
): Promise<PiScopeSnapshot> {
  const [settingsRead, looseExtensions] = await Promise.all([
    readPiText(location, PROJECT_PI_SETTINGS_PATH),
    readLooseExtensions(location, PROJECT_PI_EXTENSIONS_DIR),
  ]);

  const settings =
    settingsRead._tag === "ok"
      ? parsePiSettingsJson(settingsRead.contents)
      : emptyPiSettingsDocument();

  const sep = location.cwd.includes("\\") && !location.cwd.startsWith("/") ? "\\" : "/";
  const trimmedCwd = location.cwd.replace(/[\\/]+$/u, "");
  const settingsBaseDir = `${trimmedCwd}${sep}.pi`;

  const metaEntries = await Promise.all(
    settings.packages.map(async (entry) => {
      const meta = await resolveInstalledPackageMeta({
        scope: "project",
        entry,
        environmentId: location.environmentId,
        anchorCwd: location.cwd,
        settingsBaseDir,
        changelogVersions: globalChangelogVersions,
      });
      return [entry.source, meta] as const;
    }),
  );

  return {
    settings,
    looseExtensions,
    installedMeta: Object.fromEntries(metaEntries),
  };
}

export async function probePiProject(
  location: PiLocation,
  globalChangelogVersions: ReadonlyMap<string, string>,
): Promise<PiProjectProbe> {
  const [settingsRead, looseEntries] = await Promise.all([
    readPiText(location, PROJECT_PI_SETTINGS_PATH),
    listDirectoryChildren(location, PROJECT_PI_EXTENSIONS_DIR),
  ]);
  const settings =
    settingsRead._tag === "ok"
      ? parsePiSettingsJson(settingsRead.contents)
      : emptyPiSettingsDocument();
  const looseExtensionCount = looseEntries.filter((entry) => {
    const name = baseName(entry.path);
    return !name.startsWith(".") && name !== "node_modules";
  }).length;

  const versionEntries = await Promise.all(
    settings.packages.map(async (entry): Promise<readonly [string, string | null]> => {
      if (entry.kind === "npm" && entry.npmName) {
        const read = await readPiText(
          location,
          `.pi/npm/node_modules/${entry.npmName}/package.json`,
        );
        if (read._tag === "ok") {
          const parsed = parsePackageJsonText(read.contents);
          if (parsed?.version) return [entry.source, parsed.version];
        }
        return [
          entry.source,
          entry.pinnedVersion ?? globalChangelogVersions.get(`project:${entry.source}`) ?? null,
        ];
      }
      return [entry.source, globalChangelogVersions.get(`project:${entry.source}`) ?? null];
    }),
  );

  return {
    hasSettings: settings.exists,
    settingsInvalid: settings.invalid,
    packages: settings.packages,
    looseExtensionCount,
    installedVersions: Object.fromEntries(versionEntries),
  };
}

export async function savePiSettingsFile(
  location: PiLocation,
  relativePath: string,
  contents: string,
  previousText?: string | null,
): Promise<PiWriteResult> {
  let backedUp = false;
  if (typeof previousText === "string" && previousText.trim() !== "" && previousText !== contents) {
    const backup = await runAtomCommand(
      appAtomRegistry,
      projectEnvironment.writeFile,
      {
        environmentId: location.environmentId,
        input: {
          cwd: location.cwd,
          relativePath: `${relativePath}.bak`,
          contents: previousText,
        },
      },
      { label: "Backup Pi settings.json", reportFailure: false },
    );
    if (backup._tag === "Success") backedUp = true;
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
    { label: "Save Pi settings.json", reportFailure: false },
  );
  if (written._tag === "Failure") {
    const cause = squashAtomCommandFailure(written);
    const error = thrownErrorMessage(cause, m) ?? "settings.json に書き込めませんでした。";
    return { ok: false, error };
  }
  return { ok: true, backedUp };
}

export function isGlobalPiAgentDirWritable(
  projects: ReadonlyArray<EnvironmentProject>,
  environmentId: EnvironmentId,
  globalPiAgentDir: string | null,
): boolean {
  if (!globalPiAgentDir) return false;
  for (const project of projects) {
    if (project.environmentId !== environmentId) continue;
    if (isPathInsideRoot(globalPiAgentDir, project.workspaceRoot)) return true;
    for (const folder of project.trackedFolders ?? []) {
      if (isPathInsideRoot(globalPiAgentDir, folder.path)) return true;
    }
  }
  return false;
}

export async function enableGlobalPiDirectWrite(input: {
  readonly environmentId: EnvironmentId;
  readonly anchorProjectId: ProjectId;
  readonly globalPiAgentDir: string;
}): Promise<{ readonly ok: true } | { readonly ok: false; readonly error: string }> {
  const result = await runAtomCommand(
    appAtomRegistry,
    projectEnvironment.update,
    {
      environmentId: input.environmentId,
      input: {
        projectId: input.anchorProjectId,
        trackFolders: [{ path: input.globalPiAgentDir, name: ".pi-agent" }],
      },
    },
    { label: "Register ~/.pi/agent folder for direct editing", reportFailure: false },
  );
  if (result._tag === "Failure") {
    const cause = squashAtomCommandFailure(result);
    const error = thrownErrorMessage(cause, m) ?? "~/.pi/agent フォルダを登録できませんでした。";
    return { ok: false, error };
  }
  return { ok: true };
}

async function fetchSingleNpmLatest(packageName: string): Promise<PiRegistryPackageInfo | null> {
  const trimmed = packageName.trim();
  if (!trimmed) return null;
  const encodedPath = trimmed
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
  try {
    const response = await fetch(`https://registry.npmjs.org/${encodedPath}/latest`, {
      signal: AbortSignal.timeout(NPM_FETCH_TIMEOUT_MS),
      headers: { Accept: "application/json" },
    });
    if (!response.ok) return null;
    const raw: unknown = await response.json();
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
    const obj = raw as Record<string, unknown>;
    const version = typeof obj.version === "string" ? obj.version.trim() : "";
    if (!version) return null;
    const info: PiRegistryPackageInfo = {
      name: typeof obj.name === "string" ? obj.name.trim() : trimmed,
      latestVersion: version,
      description:
        typeof obj.description === "string" && obj.description.trim() !== ""
          ? obj.description.trim()
          : null,
      homepage:
        typeof obj.homepage === "string" && obj.homepage.trim() !== "" ? obj.homepage.trim() : null,
      repositoryUrl: extractRepositoryUrl(obj.repository),
      publishedAt: null,
      npmUrl: `https://www.npmjs.com/package/${trimmed}`,
      checkedAt: Date.now(),
    };
    npmLatestCache.set(trimmed, info);
    return info;
  } catch {
    return null;
  }
}

export async function fetchNpmLatestBatch(
  packageNames: ReadonlyArray<string>,
  options?: { readonly forceRefresh?: boolean },
): Promise<Readonly<Record<string, PiRegistryPackageInfo>>> {
  const now = Date.now();
  const unique = [...new Set(packageNames.map((name) => name.trim()).filter(Boolean))];
  const results: Record<string, PiRegistryPackageInfo> = {};
  const toFetch: Array<string> = [];

  for (const name of unique) {
    const cached = npmLatestCache.get(name);
    if (!options?.forceRefresh && cached && now - cached.checkedAt < NPM_CACHE_TTL_MS) {
      results[name] = cached;
    } else {
      toFetch.push(name);
    }
  }

  for (let offset = 0; offset < toFetch.length; offset += NPM_FETCH_CONCURRENCY) {
    const batch = toFetch.slice(offset, offset + NPM_FETCH_CONCURRENCY);
    const settled = await Promise.all(
      batch.map(async (name) => [name, await fetchSingleNpmLatest(name)] as const),
    );
    for (const [name, info] of settled) {
      if (info) results[name] = info;
    }
  }

  return results;
}

export async function searchNpmPiPackages(
  query: string,
): Promise<ReadonlyArray<PiNpmSearchResult>> {
  const trimmed = query.trim();
  const text = trimmed ? `keywords:pi-package ${trimmed}` : "keywords:pi-package";
  const url = `https://registry.npmjs.org/-/v1/search?text=${encodeURIComponent(text)}&size=24`;
  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(NPM_FETCH_TIMEOUT_MS),
      headers: { Accept: "application/json" },
    });
    if (!response.ok) return [];
    const raw: unknown = await response.json();
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return [];
    const objects = (raw as { objects?: unknown }).objects;
    if (!Array.isArray(objects)) return [];
    const results: Array<PiNpmSearchResult> = [];
    for (const item of objects) {
      if (typeof item !== "object" || item === null || Array.isArray(item)) continue;
      const entry = item as Record<string, unknown>;
      const pkg =
        typeof entry.package === "object" && entry.package !== null && !Array.isArray(entry.package)
          ? (entry.package as Record<string, unknown>)
          : null;
      if (!pkg || typeof pkg.name !== "string" || typeof pkg.version !== "string") continue;
      const downloads =
        typeof entry.downloads === "object" &&
        entry.downloads !== null &&
        !Array.isArray(entry.downloads)
          ? (entry.downloads as Record<string, unknown>)
          : null;
      const publisher =
        typeof pkg.publisher === "object" && pkg.publisher !== null && !Array.isArray(pkg.publisher)
          ? (pkg.publisher as Record<string, unknown>)
          : null;
      const links =
        typeof pkg.links === "object" && pkg.links !== null && !Array.isArray(pkg.links)
          ? (pkg.links as Record<string, unknown>)
          : null;
      results.push({
        name: pkg.name,
        version: pkg.version,
        description:
          typeof pkg.description === "string" && pkg.description.trim() !== ""
            ? pkg.description.trim()
            : null,
        weeklyDownloads: typeof downloads?.weekly === "number" ? downloads.weekly : null,
        publisher: typeof publisher?.username === "string" ? publisher.username : null,
        updatedAt: typeof pkg.date === "string" ? pkg.date : null,
        npmUrl:
          typeof links?.npm === "string" ? links.npm : `https://www.npmjs.com/package/${pkg.name}`,
        repositoryUrl: typeof links?.repository === "string" ? links.repository : null,
      });
    }
    return results;
  } catch {
    return [];
  }
}
