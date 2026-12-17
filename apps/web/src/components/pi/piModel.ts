/* oxlint-disable t3code/no-untranslated-copy -- personal Japanese custom-ui Pi manager */
export type PiPackageKind = "npm" | "git" | "local";

export type PiResourceFilterKey = "extensions" | "skills" | "prompts" | "themes";

export const PI_RESOURCE_FILTER_KEYS: ReadonlyArray<PiResourceFilterKey> = [
  "extensions",
  "skills",
  "prompts",
  "themes",
];

export interface PiPackageFilters {
  readonly extensions?: ReadonlyArray<string>;
  readonly skills?: ReadonlyArray<string>;
  readonly prompts?: ReadonlyArray<string>;
  readonly themes?: ReadonlyArray<string>;
  readonly autoload?: boolean;
}

export type PiPackageRaw = string | Readonly<Record<string, unknown>>;

export interface PiParsedSource {
  readonly source: string;
  readonly kind: PiPackageKind;
  readonly identityKey: string;
  readonly displayName: string;
  readonly npmName: string | null;
  readonly pinnedVersion: string | null;
  readonly gitHostPath: string | null;
  readonly gitRef: string | null;
  readonly gitWebUrl: string | null;
  readonly localPath: string | null;
}

export interface PiPackageEntry extends PiParsedSource {
  readonly index: number;
  readonly filters: PiPackageFilters;
  readonly hasObjectForm: boolean;
  readonly isExtensionsDisabled: boolean;
  readonly raw: PiPackageRaw;
}

export interface PiSettingsDocument {
  readonly exists: boolean;
  readonly invalid: boolean;
  readonly error: string | null;
  readonly rawText: string;
  readonly rawObject: Readonly<Record<string, unknown>>;
  readonly packages: ReadonlyArray<PiPackageEntry>;
  readonly lastChangelogVersion: string | null;
  /** Map keyed by `${scope}:${source}` where scope is `"user"` or `"project"`. */
  readonly extensionChangelogVersions: ReadonlyMap<string, string>;
}

export interface PiInstalledPackageMeta {
  readonly version: string | null;
  readonly description: string | null;
  readonly homepage: string | null;
  readonly repositoryUrl: string | null;
  readonly packageName: string | null;
  readonly sourceOfVersion:
    | "node_modules"
    | "git_checkout"
    | "local_package_json"
    | "changelog_cache"
    | "pinned_spec"
    | "unknown";
}

export interface PiRegistryPackageInfo {
  readonly name: string;
  readonly latestVersion: string;
  readonly description: string | null;
  readonly homepage: string | null;
  readonly repositoryUrl: string | null;
  readonly publishedAt: string | null;
  readonly npmUrl: string;
  readonly checkedAt: number;
}

export type PiUpdateStatus =
  | "update_available"
  | "pinned_outdated"
  | "up_to_date"
  | "ahead_or_local"
  | "unknown";

export interface PiLooseExtension {
  readonly name: string;
  readonly relativePath: string;
  readonly kind: "file" | "directory";
  readonly isExtensionCode: boolean;
  readonly version: string | null;
  readonly description: string | null;
}

export interface PiEffectivePackageRow {
  readonly origin: "project" | "project_override" | "global_inherited";
  readonly entry: PiPackageEntry;
  readonly shadowedGlobal?: PiPackageEntry;
}

type PlainRecord = Readonly<Record<string, unknown>>;

const isPlainRecord = (value: unknown): value is PlainRecord =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const asStringArray = (value: unknown): ReadonlyArray<string> | undefined => {
  if (!Array.isArray(value)) return undefined;
  return value.filter((item): item is string => typeof item === "string");
};

const normalizeSlash = (value: string) => value.replace(/\\/g, "/");

const stripTrailingSlash = (value: string) => value.replace(/[\\/]+$/u, "");

export const CUSTOM_UI_SHARE_MODE_STORAGE_KEY = "t3code:custom-ui:share-mode";

export function deriveHomeDirectory(
  keybindingsConfigPath: string | null | undefined,
): string | null {
  if (!keybindingsConfigPath) return null;
  const normalized = normalizeSlash(keybindingsConfigPath);
  const marker = "/.t3/";
  const index = normalized.lastIndexOf(marker);
  if (index <= 0) return null;
  const home = normalized.slice(0, index);
  const useBackslash =
    keybindingsConfigPath.includes("\\") && !keybindingsConfigPath.startsWith("/");
  return useBackslash ? home.replace(/\//g, "\\") : home;
}

export function deriveGlobalPiAgentDirectory(
  keybindingsConfigPath: string | null | undefined,
): string | null {
  const home = deriveHomeDirectory(keybindingsConfigPath);
  if (!home) return null;
  const useBackslash = home.includes("\\") && !home.startsWith("/");
  return useBackslash ? `${home}\\.pi\\agent` : `${home}/.pi/agent`;
}

/** Replaces the OS user's home directory prefix (e.g. `C:\Users\Alice`) with `~` for safe sharing. */
export function maskHomeDirectoryInPath(value: string, homeDir: string | null): string {
  if (!homeDir || !value) return value;
  const normHome = stripTrailingSlash(normalizeSlash(homeDir));
  const normValue = normalizeSlash(value);
  const caseInsensitive = /^[a-zA-Z]:/u.test(normHome);
  const homeCmp = caseInsensitive ? normHome.toLowerCase() : normHome;
  const valueCmp = caseInsensitive ? normValue.toLowerCase() : normValue;
  if (valueCmp === homeCmp) return "~";
  if (valueCmp.startsWith(`${homeCmp}/`)) {
    return `~${normValue.slice(normHome.length)}`;
  }
  return value;
}

export function extractRepositoryUrl(value: unknown): string | null {
  let raw: string | null = null;
  if (typeof value === "string") {
    raw = value.trim();
  } else if (isPlainRecord(value) && typeof value.url === "string") {
    raw = value.url.trim();
  }
  if (!raw) return null;
  if (raw.startsWith("git+")) raw = raw.slice(4);
  if (raw.startsWith("ssh://git@github.com/")) {
    raw = `https://github.com/${raw.slice("ssh://git@github.com/".length)}`;
  } else if (raw.startsWith("git@github.com:")) {
    raw = `https://github.com/${raw.slice("git@github.com:".length)}`;
  } else if (raw.startsWith("github:")) {
    raw = `https://github.com/${raw.slice("github:".length)}`;
  }
  raw = raw.replace(/\.git$/u, "");
  if (!/^https?:\/\//u.test(raw)) return null;
  return raw;
}

export function repositoryUrlToPiGitSource(repositoryUrl: string): string | null {
  const cleaned = repositoryUrl
    .trim()
    .replace(/^git\+/u, "")
    .replace(/^https?:\/\//u, "")
    .replace(/\.git$/u, "")
    .replace(/\/+$/u, "");
  if (!cleaned || !cleaned.includes("/")) return null;
  return `git:${cleaned}`;
}

export function parsePiPackageSource(rawSource: string): PiParsedSource {
  const source = rawSource.trim();

  if (source.startsWith("npm:")) {
    const spec = source.slice("npm:".length).trim();
    const { name, version } = splitNpmSpec(spec);
    return {
      source,
      kind: "npm",
      identityKey: `npm:${name.toLowerCase()}`,
      displayName: name || spec || source,
      npmName: name || null,
      pinnedVersion: version,
      gitHostPath: null,
      gitRef: null,
      gitWebUrl: null,
      localPath: null,
    };
  }

  if (
    source.startsWith("git:") ||
    source.startsWith("https://") ||
    source.startsWith("http://") ||
    source.startsWith("ssh://")
  ) {
    const withoutPrefix = source.startsWith("git:") ? source.slice("git:".length).trim() : source;
    const withoutScheme = withoutPrefix.replace(/^(https?|ssh):\/\//u, "").replace(/^git@/u, "");
    const atIndex = withoutScheme.lastIndexOf("@");
    const slashIndex = withoutScheme.lastIndexOf("/");
    const hasRef = atIndex > slashIndex && atIndex > 0;
    const repoPart = (hasRef ? withoutScheme.slice(0, atIndex) : withoutScheme)
      .replace(/\.git$/u, "")
      .replace(/\/+$/u, "");
    const gitRef = hasRef ? withoutScheme.slice(atIndex + 1).trim() || null : null;
    const hostPath = repoPart.replace(":", "/");
    const segments = hostPath.split("/").filter(Boolean);
    const displayName =
      segments.length >= 2
        ? `${segments[segments.length - 2]}/${segments[segments.length - 1]}`
        : hostPath || source;
    const gitWebUrl = hostPath.includes("/") ? `https://${hostPath}` : null;
    return {
      source,
      kind: "git",
      identityKey: `git:${hostPath.toLowerCase()}`,
      displayName,
      npmName: null,
      pinnedVersion: null,
      gitHostPath: hostPath || null,
      gitRef,
      gitWebUrl,
      localPath: null,
    };
  }

  const normalizedLocal = stripTrailingSlash(normalizeSlash(source));
  const segments = normalizedLocal.split("/").filter(Boolean);
  const lastSegment = segments.at(-1) ?? source;
  return {
    source,
    kind: "local",
    identityKey: `local:${normalizedLocal.toLowerCase()}`,
    displayName: lastSegment,
    npmName: null,
    pinnedVersion: null,
    gitHostPath: null,
    gitRef: null,
    gitWebUrl: null,
    localPath: source,
  };
}

function splitNpmSpec(spec: string): { readonly name: string; readonly version: string | null } {
  if (!spec) return { name: "", version: null };
  if (spec.startsWith("@")) {
    const slashIdx = spec.indexOf("/");
    if (slashIdx === -1) return { name: spec, version: null };
    const atIdx = spec.indexOf("@", slashIdx + 1);
    if (atIdx === -1) return { name: spec, version: null };
    return {
      name: spec.slice(0, atIdx),
      version: spec.slice(atIdx + 1).trim() || null,
    };
  }
  const atIdx = spec.indexOf("@");
  if (atIdx === -1) return { name: spec, version: null };
  return {
    name: spec.slice(0, atIdx),
    version: spec.slice(atIdx + 1).trim() || null,
  };
}

function parseFilters(record: PlainRecord): PiPackageFilters {
  const extensions = asStringArray(record.extensions);
  const skills = asStringArray(record.skills);
  const prompts = asStringArray(record.prompts);
  const themes = asStringArray(record.themes);
  const autoload = typeof record.autoload === "boolean" ? record.autoload : undefined;
  return {
    ...(extensions !== undefined ? { extensions } : {}),
    ...(skills !== undefined ? { skills } : {}),
    ...(prompts !== undefined ? { prompts } : {}),
    ...(themes !== undefined ? { themes } : {}),
    ...(autoload !== undefined ? { autoload } : {}),
  };
}

function hasAnyFilters(filters: PiPackageFilters): boolean {
  return (
    filters.extensions !== undefined ||
    filters.skills !== undefined ||
    filters.prompts !== undefined ||
    filters.themes !== undefined ||
    filters.autoload !== undefined
  );
}

function makeEntryFromRaw(raw: PiPackageRaw, index: number): PiPackageEntry | null {
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const parsed = parsePiPackageSource(trimmed);
    return {
      ...parsed,
      index,
      filters: {},
      hasObjectForm: false,
      isExtensionsDisabled: false,
      raw: trimmed,
    };
  }
  if (!isPlainRecord(raw) || typeof raw.source !== "string" || raw.source.trim() === "") {
    return null;
  }
  const parsed = parsePiPackageSource(raw.source);
  const filters = parseFilters(raw);
  return {
    ...parsed,
    index,
    filters,
    hasObjectForm: true,
    isExtensionsDisabled: Array.isArray(filters.extensions) && filters.extensions.length === 0,
    raw,
  };
}

function parseChangelogVersions(raw: unknown): ReadonlyMap<string, string> {
  const map = new Map<string, string>();
  if (!isPlainRecord(raw)) return map;
  for (const [key, version] of Object.entries(raw)) {
    if (typeof version !== "string" || version.trim() === "") continue;
    try {
      const parsed: unknown = JSON.parse(key);
      if (
        isPlainRecord(parsed) &&
        typeof parsed.source === "string" &&
        typeof parsed.scope === "string"
      ) {
        map.set(`${parsed.scope}:${parsed.source}`, version.trim());
      }
    } catch {
      map.set(`raw:${key}`, version.trim());
    }
  }
  return map;
}

export function emptyPiSettingsDocument(): PiSettingsDocument {
  return {
    exists: false,
    invalid: false,
    error: null,
    rawText: "",
    rawObject: {},
    packages: [],
    lastChangelogVersion: null,
    extensionChangelogVersions: new Map(),
  };
}

export function parsePiSettingsJson(text: string | null): PiSettingsDocument {
  if (text === null) return emptyPiSettingsDocument();
  if (text.trim() === "") {
    return {
      ...emptyPiSettingsDocument(),
      exists: true,
      rawText: text,
    };
  }
  try {
    const parsed: unknown = JSON.parse(text);
    if (!isPlainRecord(parsed)) {
      return {
        exists: true,
        invalid: true,
        error: "settings.json のルートが JSON オブジェクトではありません。",
        rawText: text,
        rawObject: {},
        packages: [],
        lastChangelogVersion: null,
        extensionChangelogVersions: new Map(),
      };
    }
    const rawPackages = Array.isArray(parsed.packages) ? parsed.packages : [];
    const packages: Array<PiPackageEntry> = [];
    for (const item of rawPackages) {
      const entry = makeEntryFromRaw(item as PiPackageRaw, packages.length);
      if (entry) packages.push(entry);
    }
    return {
      exists: true,
      invalid: false,
      error: null,
      rawText: text,
      rawObject: parsed,
      packages,
      lastChangelogVersion:
        typeof parsed.lastChangelogVersion === "string" ? parsed.lastChangelogVersion.trim() : null,
      extensionChangelogVersions: parseChangelogVersions(parsed.extensionChangelogVersions),
    };
  } catch (error) {
    return {
      exists: true,
      invalid: true,
      error: error instanceof Error ? error.message : "settings.json を解析できませんでした。",
      rawText: text,
      rawObject: {},
      packages: [],
      lastChangelogVersion: null,
      extensionChangelogVersions: new Map(),
    };
  }
}

function serializePackageEntry(entry: PiPackageEntry): PiPackageRaw {
  const extraFields: Record<string, unknown> = {};
  if (isPlainRecord(entry.raw)) {
    for (const [key, value] of Object.entries(entry.raw)) {
      if (
        key === "source" ||
        key === "extensions" ||
        key === "skills" ||
        key === "prompts" ||
        key === "themes" ||
        key === "autoload"
      ) {
        continue;
      }
      extraFields[key] = value;
    }
  }
  const hasExtra = Object.keys(extraFields).length > 0;
  if (!hasAnyFilters(entry.filters) && !hasExtra) {
    return entry.source;
  }
  const next: Record<string, unknown> = {
    source: entry.source,
    ...extraFields,
  };
  if (entry.filters.extensions !== undefined) next.extensions = [...entry.filters.extensions];
  if (entry.filters.skills !== undefined) next.skills = [...entry.filters.skills];
  if (entry.filters.prompts !== undefined) next.prompts = [...entry.filters.prompts];
  if (entry.filters.themes !== undefined) next.themes = [...entry.filters.themes];
  if (entry.filters.autoload !== undefined) next.autoload = entry.filters.autoload;
  return next;
}

export function serializePiSettingsJson(
  rawObject: Readonly<Record<string, unknown>>,
  packages: ReadonlyArray<PiPackageEntry>,
): string {
  const nextObject: Record<string, unknown> = { ...rawObject };
  nextObject.packages = packages.map(serializePackageEntry);
  return `${JSON.stringify(nextObject, null, 2)}\n`;
}

function reindexPackages(entries: ReadonlyArray<PiPackageEntry>): ReadonlyArray<PiPackageEntry> {
  return entries.map((entry, index) => (entry.index === index ? entry : { ...entry, index }));
}

export function createPiPackageEntry(
  source: string,
  filters: PiPackageFilters = {},
  index = 0,
): PiPackageEntry {
  const parsed = parsePiPackageSource(source);
  const raw: PiPackageRaw = hasAnyFilters(filters)
    ? {
        source: parsed.source,
        ...(filters.extensions !== undefined ? { extensions: [...filters.extensions] } : {}),
        ...(filters.skills !== undefined ? { skills: [...filters.skills] } : {}),
        ...(filters.prompts !== undefined ? { prompts: [...filters.prompts] } : {}),
        ...(filters.themes !== undefined ? { themes: [...filters.themes] } : {}),
        ...(filters.autoload !== undefined ? { autoload: filters.autoload } : {}),
      }
    : parsed.source;
  return {
    ...parsed,
    index,
    filters,
    hasObjectForm: typeof raw !== "string",
    isExtensionsDisabled: Array.isArray(filters.extensions) && filters.extensions.length === 0,
    raw,
  };
}

export function addPiPackageEntry(
  packages: ReadonlyArray<PiPackageEntry>,
  source: string,
  filters: PiPackageFilters = {},
): ReadonlyArray<PiPackageEntry> {
  const trimmed = source.trim();
  if (!trimmed) return packages;
  const candidate = createPiPackageEntry(trimmed, filters, packages.length);
  const existingIndex = packages.findIndex(
    (item) => item.source === candidate.source || item.identityKey === candidate.identityKey,
  );
  if (existingIndex >= 0) {
    return reindexPackages(
      packages.map((item, idx) =>
        idx === existingIndex ? { ...candidate, index: existingIndex } : item,
      ),
    );
  }
  return reindexPackages([...packages, candidate]);
}

export function removePiPackageAt(
  packages: ReadonlyArray<PiPackageEntry>,
  index: number,
): ReadonlyArray<PiPackageEntry> {
  if (index < 0 || index >= packages.length) return packages;
  return reindexPackages(packages.filter((_, idx) => idx !== index));
}

export function movePiPackageOrder(
  packages: ReadonlyArray<PiPackageEntry>,
  fromIndex: number,
  toIndex: number,
): ReadonlyArray<PiPackageEntry> {
  if (
    fromIndex < 0 ||
    fromIndex >= packages.length ||
    toIndex < 0 ||
    toIndex >= packages.length ||
    fromIndex === toIndex
  ) {
    return packages;
  }
  const next = [...packages];
  const [moved] = next.splice(fromIndex, 1);
  if (!moved) return packages;
  next.splice(toIndex, 0, moved);
  return reindexPackages(next);
}

export function updatePiPackageFilters(
  packages: ReadonlyArray<PiPackageEntry>,
  index: number,
  filters: PiPackageFilters,
): ReadonlyArray<PiPackageEntry> {
  if (index < 0 || index >= packages.length) return packages;
  return packages.map((entry, idx) => {
    if (idx !== index) return entry;
    const isExtensionsDisabled =
      Array.isArray(filters.extensions) && filters.extensions.length === 0;
    const nextEntry: PiPackageEntry = {
      ...entry,
      filters,
      hasObjectForm: hasAnyFilters(filters) || isPlainRecord(entry.raw),
      isExtensionsDisabled,
    };
    return {
      ...nextEntry,
      raw: serializePackageEntry(nextEntry),
    };
  });
}

export function togglePiPackageExtensions(
  packages: ReadonlyArray<PiPackageEntry>,
  index: number,
): ReadonlyArray<PiPackageEntry> {
  const target = packages[index];
  if (!target) return packages;
  const nextFilters: PiPackageFilters = target.isExtensionsDisabled
    ? {
        ...(target.filters.skills !== undefined ? { skills: target.filters.skills } : {}),
        ...(target.filters.prompts !== undefined ? { prompts: target.filters.prompts } : {}),
        ...(target.filters.themes !== undefined ? { themes: target.filters.themes } : {}),
        ...(target.filters.autoload !== undefined ? { autoload: target.filters.autoload } : {}),
      }
    : {
        ...target.filters,
        extensions: [],
      };
  return updatePiPackageFilters(packages, index, nextFilters);
}

export function swapPiPackageSource(
  packages: ReadonlyArray<PiPackageEntry>,
  index: number,
  nextSource: string,
): ReadonlyArray<PiPackageEntry> {
  const target = packages[index];
  const trimmed = nextSource.trim();
  if (!target || !trimmed) return packages;
  const parsed = parsePiPackageSource(trimmed);
  return packages.map((entry, idx) => {
    if (idx !== index) return entry;
    const updated: PiPackageEntry = {
      ...entry,
      ...parsed,
    };
    return {
      ...updated,
      raw: serializePackageEntry(updated),
    };
  });
}

export function buildEffectiveProjectPackages(
  projectPackages: ReadonlyArray<PiPackageEntry>,
  globalPackages: ReadonlyArray<PiPackageEntry>,
): ReadonlyArray<PiEffectivePackageRow> {
  const globalByIdentity = new Map<string, PiPackageEntry>();
  for (const item of globalPackages) {
    globalByIdentity.set(item.identityKey, item);
  }
  const projectIdentities = new Set<string>();
  const rows: Array<PiEffectivePackageRow> = [];

  for (const projectItem of projectPackages) {
    projectIdentities.add(projectItem.identityKey);
    const shadowedGlobal = globalByIdentity.get(projectItem.identityKey);
    if (shadowedGlobal) {
      rows.push({
        origin: "project_override",
        entry: projectItem,
        shadowedGlobal,
      });
    } else {
      rows.push({
        origin: "project",
        entry: projectItem,
      });
    }
  }

  for (const globalItem of globalPackages) {
    if (projectIdentities.has(globalItem.identityKey)) continue;
    rows.push({
      origin: "global_inherited",
      entry: globalItem,
    });
  }

  return rows;
}

interface ParsedSemver {
  readonly major: number;
  readonly minor: number;
  readonly patch: number;
  readonly prerelease: ReadonlyArray<string>;
}

const SEMVER_PATTERN = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/u;

function parseSemver(version: string): ParsedSemver | null {
  const match = SEMVER_PATTERN.exec(version.trim());
  if (!match) return null;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  if (!Number.isFinite(major) || !Number.isFinite(minor) || !Number.isFinite(patch)) return null;
  const prerelease = match[4] ? match[4].split(".") : [];
  return { major, minor, patch, prerelease };
}

export function compareSemver(left: string, right: string): number | null {
  const a = parseSemver(left);
  const b = parseSemver(right);
  if (!a || !b) return null;
  if (a.major !== b.major) return a.major > b.major ? 1 : -1;
  if (a.minor !== b.minor) return a.minor > b.minor ? 1 : -1;
  if (a.patch !== b.patch) return a.patch > b.patch ? 1 : -1;
  if (a.prerelease.length === 0 && b.prerelease.length === 0) return 0;
  if (a.prerelease.length === 0) return 1;
  if (b.prerelease.length === 0) return -1;
  const maxLen = Math.max(a.prerelease.length, b.prerelease.length);
  for (let i = 0; i < maxLen; i += 1) {
    const partA = a.prerelease[i];
    const partB = b.prerelease[i];
    if (partA === undefined) return -1;
    if (partB === undefined) return 1;
    const numA = /^\d+$/u.test(partA) ? Number(partA) : null;
    const numB = /^\d+$/u.test(partB) ? Number(partB) : null;
    if (numA !== null && numB !== null) {
      if (numA !== numB) return numA > numB ? 1 : -1;
    } else if (numA !== null) {
      return -1;
    } else if (numB !== null) {
      return 1;
    } else if (partA !== partB) {
      return partA > partB ? 1 : -1;
    }
  }
  return 0;
}

export function classifyPackageUpdate(
  installedVersion: string | null,
  pinnedVersion: string | null,
  latestVersion: string | null,
): PiUpdateStatus {
  if (!latestVersion) return "unknown";
  const current = installedVersion ?? pinnedVersion;
  if (!current) return "unknown";
  const cmp = compareSemver(current, latestVersion);
  if (cmp === null) {
    return current === latestVersion ? "up_to_date" : "unknown";
  }
  if (cmp < 0) {
    return pinnedVersion !== null ? "pinned_outdated" : "update_available";
  }
  if (cmp > 0) return "ahead_or_local";
  return "up_to_date";
}

function splitHostPath(input: string): {
  readonly root: string;
  readonly segments: ReadonlyArray<string>;
  readonly useBackslash: boolean;
} {
  const useBackslash = input.includes("\\") && !input.startsWith("/");
  const normalized = normalizeSlash(stripTrailingSlash(input.trim()));
  const winDrive = /^([a-zA-Z]:)(?:\/(.*))?$/u.exec(normalized);
  if (winDrive) {
    const drive = (winDrive[1] ?? "").toLowerCase();
    const rest = (winDrive[2] ?? "").split("/").filter(Boolean);
    return { root: drive, segments: rest, useBackslash };
  }
  if (normalized.startsWith("/")) {
    return {
      root: "/",
      segments: normalized.slice(1).split("/").filter(Boolean),
      useBackslash: false,
    };
  }
  return { root: "", segments: normalized.split("/").filter(Boolean), useBackslash };
}

/**
 * Computes a relative path from `fromDir` to `toDir` (e.g. from `~/.pi/agent` to
 * `C:\Users\Keisu\Projects\OSS\pi-sub-bar` → `..\..\Projects\OSS\pi-sub-bar`).
 * Falls back to `toDir` when drives differ.
 */
export function computeRelativePath(fromDir: string, toDir: string): string {
  const from = splitHostPath(fromDir);
  const to = splitHostPath(toDir);
  if (from.root !== to.root) return toDir;
  const caseInsensitive = from.root.endsWith(":");
  let common = 0;
  const maxCommon = Math.min(from.segments.length, to.segments.length);
  while (common < maxCommon) {
    const left = from.segments[common] ?? "";
    const right = to.segments[common] ?? "";
    const equal = caseInsensitive ? left.toLowerCase() === right.toLowerCase() : left === right;
    if (!equal) break;
    common += 1;
  }
  const upCount = from.segments.length - common;
  const parts = [...Array.from({ length: upCount }, () => ".."), ...to.segments.slice(common)];
  if (parts.length === 0) return ".";
  const sep = from.useBackslash ? "\\" : "/";
  const joined = parts.join(sep);
  return upCount === 0 && !joined.startsWith(".") ? `.${sep}${joined}` : joined;
}

/**
 * Resolves a local package path relative to the directory containing `settings.json`
 * (`~/.pi/agent` for Global or `<project>/.pi` for Project).
 */
export function resolveRelativeHostPath(baseDir: string, targetPath: string): string | null {
  const trimmed = targetPath.trim();
  if (!trimmed) return null;
  if (/^[a-zA-Z]:[\\/]/u.test(trimmed) || trimmed.startsWith("/") || trimmed.startsWith("~/")) {
    return stripTrailingSlash(trimmed);
  }
  const base = splitHostPath(baseDir);
  const stack = [...base.segments];
  const relSegments = normalizeSlash(trimmed).split("/").filter(Boolean);
  for (const segment of relSegments) {
    if (segment === ".") continue;
    if (segment === "..") {
      if (stack.length > 0) stack.pop();
    } else {
      stack.push(segment);
    }
  }
  if (base.root.endsWith(":")) {
    const drive = base.root.toUpperCase();
    const sep = base.useBackslash ? "\\" : "/";
    return `${drive}${sep}${stack.join(sep)}`;
  }
  if (base.root === "/") {
    return `/${stack.join("/")}`;
  }
  return stack.join("/");
}

export function buildPowerShellWriteJsonCommand(targetPath: string, jsonContents: string): string {
  const escapedPath = targetPath.replace(/'/g, "''");
  const escapedBody = jsonContents.replace(/'/g, "''");
  return [
    `$path = '${escapedPath}'`,
    `if (Test-Path $path) { Copy-Item $path "$path.bak" -Force }`,
    `$parent = Split-Path -Parent $path`,
    `if ($parent -and -not (Test-Path $parent)) { New-Item -ItemType Directory -Path $parent -Force | Out-Null }`,
    `Set-Content -Path $path -Encoding UTF8 -NoNewline -Value '${escapedBody}'`,
  ].join("\n");
}
