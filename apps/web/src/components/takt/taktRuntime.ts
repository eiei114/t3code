/* oxlint-disable t3code/no-untranslated-copy -- personal Japanese custom-ui TAKT studio */
import { fromYaml } from "@t3tools/shared/schemaYaml";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

export const TAKT_PROVIDERS = [
  "pi",
  "claude-sdk",
  "claude-headless",
  "claude-terminal",
  "claude",
  "codex",
  "opencode",
  "cursor",
  "deepseek-harness",
  "copilot",
  "kiro",
  "devin",
] as const;

export type TaktProviderName = (typeof TAKT_PROVIDERS)[number];

export interface TaktEffortSpec {
  readonly key: "thinking_level" | "reasoning_effort" | "effort" | "variant";
  readonly label: string;
  readonly values: ReadonlyArray<string>;
}

const CLAUDE_EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;

/** Exact flat `options.<key>` TAKT 0.79.0 reads for each provider's reasoning/thinking depth. */
export const TAKT_EFFORT_SPECS: Readonly<Record<string, TaktEffortSpec>> = {
  pi: {
    key: "thinking_level",
    label: "thinking_level",
    values: ["off", "minimal", "low", "medium", "high", "xhigh", "max"],
  },
  codex: {
    key: "reasoning_effort",
    label: "reasoning_effort",
    values: ["none", "minimal", "low", "medium", "high", "xhigh"],
  },
  claude: { key: "effort", label: "effort", values: CLAUDE_EFFORTS },
  "claude-sdk": { key: "effort", label: "effort", values: CLAUDE_EFFORTS },
  "claude-headless": { key: "effort", label: "effort", values: CLAUDE_EFFORTS },
  "claude-terminal": { key: "effort", label: "effort", values: CLAUDE_EFFORTS },
  kiro: { key: "effort", label: "effort", values: CLAUDE_EFFORTS },
  copilot: { key: "effort", label: "effort", values: ["low", "medium", "high"] },
  "deepseek-harness": {
    key: "reasoning_effort",
    label: "reasoning_effort",
    values: ["off", "low", "high", "max"],
  },
  opencode: { key: "variant", label: "variant", values: [] },
};

export const ALL_EFFORT_KEYS: ReadonlySet<string> = new Set([
  "thinking_level",
  "reasoning_effort",
  "effort",
  "variant",
]);

/** Providers TAKT's daemon officially supports for conversational roles. */
export const MANAGER_COMPATIBLE_PROVIDERS: ReadonlySet<string> = new Set([
  "claude",
  "claude-sdk",
  "claude-headless",
  "codex",
  "opencode",
]);

export const DIRECTOR_COMPATIBLE_PROVIDERS: ReadonlySet<string> = new Set([
  "claude",
  "claude-sdk",
  "claude-headless",
  "opencode",
]);

export const ROLE_PROFILE_NAMES = {
  director: "podium-director",
  manager: "podium-manager",
} as const;

export type TaktRoleKind = keyof typeof ROLE_PROFILE_NAMES;

export type TaktTargetKind = "personas" | "tags" | "steps" | "internal_agents";
export type TaktAutoRoutingStrategy = "cost" | "balanced" | "performance";
export type TaktPoolTier = "low" | "medium" | "high";

export interface TaktProfile {
  readonly provider?: string;
  readonly model?: string;
  readonly extends?: string;
  readonly options?: Readonly<Record<string, unknown>>;
  readonly [key: string]: unknown;
}

export interface TaktAssignment {
  readonly profile?: string;
  readonly pool?: string;
  readonly ladder?: ReadonlyArray<string>;
}

export interface TaktPoolCandidate {
  readonly profile: string;
  readonly tier?: TaktPoolTier;
}

export interface TaktPool {
  readonly candidates: ReadonlyArray<TaktPoolCandidate>;
  readonly fallback_profile?: string;
}

export interface TaktAutoRouting {
  readonly strategy?: TaktAutoRoutingStrategy;
  readonly router_profile?: string;
  readonly pools?: Readonly<Record<string, TaktPool>>;
}

export interface TaktTargets {
  readonly personas?: Readonly<Record<string, TaktAssignment>>;
  readonly tags?: Readonly<Record<string, TaktAssignment>>;
  readonly steps?: Readonly<Record<string, TaktAssignment>>;
  readonly internal_agents?: Readonly<Record<string, TaktAssignment>>;
  readonly companions?: Readonly<Record<string, { readonly profile: string }>>;
}

export interface TaktProviderSection {
  readonly defaults?: {
    readonly profile?: string;
    readonly ladder?: ReadonlyArray<string>;
    readonly assignment?: string;
  };
  readonly profiles?: Readonly<Record<string, TaktProfile>>;
  readonly targets?: TaktTargets;
  readonly auto_routing?: TaktAutoRouting;
  readonly assignments?: Readonly<Record<string, unknown>>;
}

export interface TaktRuntimeDocument {
  readonly version: number;
  readonly provider?: TaktProviderSection;
  /** Leading `#` comment block preserved across visual saves. */
  readonly headerComments: string;
  /** Any extra top-level sections (`mcp`, `companions`, `loop_analysis`, ...). */
  readonly extra: Readonly<Record<string, unknown>>;
}

export type TaktRuntimeParseResult =
  | { readonly _tag: "ok"; readonly doc: TaktRuntimeDocument }
  | { readonly _tag: "invalid"; readonly message: string };

const decodeYaml = Schema.decodeUnknownOption(fromYaml(Schema.Unknown));
const encodeYaml = Schema.encodeUnknownOption(fromYaml(Schema.Unknown));

type Plain = Readonly<Record<string, unknown>>;

const isPlain = (value: unknown): value is Plain =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const asPlain = (value: unknown): Plain => (isPlain(value) ? value : {});

export function effortSpecForProvider(provider: string | undefined | null): TaktEffortSpec | null {
  if (!provider) return null;
  return TAKT_EFFORT_SPECS[provider] ?? null;
}

export function extractHeaderComments(source: string): string {
  const lines = source.replace(/\r\n/g, "\n").split("\n");
  const kept: string[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed === "" || trimmed.startsWith("#")) {
      kept.push(line);
    } else {
      break;
    }
  }
  while (kept.length > 0 && kept.at(-1)?.trim() === "") kept.pop();
  return kept.join("\n");
}

function parseAssignment(raw: unknown): TaktAssignment | null {
  if (!isPlain(raw)) return null;
  if (typeof raw.profile === "string" && raw.profile.trim() !== "") {
    return { profile: raw.profile.trim() };
  }
  if (typeof raw.pool === "string" && raw.pool.trim() !== "") {
    return { pool: raw.pool.trim() };
  }
  if (Array.isArray(raw.ladder)) {
    const ladder = raw.ladder
      .filter((item): item is string => typeof item === "string" && item.trim() !== "")
      .map((item) => item.trim());
    if (ladder.length > 0) return { ladder };
  }
  return null;
}

function parseAssignmentMap(raw: unknown): Record<string, TaktAssignment> | undefined {
  if (!isPlain(raw)) return undefined;
  const out: Record<string, TaktAssignment> = {};
  for (const [key, value] of Object.entries(raw)) {
    const parsed = parseAssignment(value);
    if (parsed !== null) out[key] = parsed;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function parseProfiles(raw: unknown): Record<string, TaktProfile> | undefined {
  if (!isPlain(raw)) return undefined;
  const out: Record<string, TaktProfile> = {};
  for (const [name, value] of Object.entries(raw)) {
    if (!isPlain(value)) continue;
    const options = isPlain(value.options) ? { ...value.options } : undefined;
    out[name] = {
      ...value,
      ...(typeof value.provider === "string" ? { provider: value.provider } : {}),
      ...(typeof value.model === "string" ? { model: value.model } : {}),
      ...(typeof value.extends === "string" ? { extends: value.extends } : {}),
      ...(options !== undefined ? { options } : {}),
    };
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function parseAutoRouting(raw: unknown): TaktAutoRouting | undefined {
  if (!isPlain(raw)) return undefined;
  const strategy =
    raw.strategy === "cost" || raw.strategy === "balanced" || raw.strategy === "performance"
      ? raw.strategy
      : undefined;
  const router_profile =
    typeof raw.router_profile === "string" && raw.router_profile.trim() !== ""
      ? raw.router_profile.trim()
      : undefined;
  let pools: Record<string, TaktPool> | undefined;
  if (isPlain(raw.pools)) {
    const nextPools: Record<string, TaktPool> = {};
    for (const [poolName, poolRaw] of Object.entries(raw.pools)) {
      if (!isPlain(poolRaw) || !Array.isArray(poolRaw.candidates)) continue;
      const candidates: TaktPoolCandidate[] = [];
      for (const candidateRaw of poolRaw.candidates) {
        if (!isPlain(candidateRaw) || typeof candidateRaw.profile !== "string") continue;
        const tier =
          candidateRaw.tier === "low" ||
          candidateRaw.tier === "medium" ||
          candidateRaw.tier === "high"
            ? candidateRaw.tier
            : undefined;
        candidates.push(
          tier !== undefined
            ? { profile: candidateRaw.profile, tier }
            : { profile: candidateRaw.profile },
        );
      }
      if (candidates.length === 0) continue;
      const fallback_profile =
        typeof poolRaw.fallback_profile === "string" && poolRaw.fallback_profile.trim() !== ""
          ? poolRaw.fallback_profile.trim()
          : undefined;
      nextPools[poolName] = {
        candidates,
        ...(fallback_profile !== undefined ? { fallback_profile } : {}),
      };
    }
    if (Object.keys(nextPools).length > 0) pools = nextPools;
  }
  if (strategy === undefined && router_profile === undefined && pools === undefined) {
    return undefined;
  }
  return {
    ...(strategy !== undefined ? { strategy } : {}),
    ...(router_profile !== undefined ? { router_profile } : {}),
    ...(pools !== undefined ? { pools } : {}),
  };
}

export function emptyTaktRuntimeDocument(): TaktRuntimeDocument {
  return { version: 1, headerComments: "", extra: {} };
}

export function parseTaktRuntimeYaml(contents: string): TaktRuntimeParseResult {
  const headerComments = extractHeaderComments(contents);
  if (contents.trim() === "") {
    return { _tag: "ok", doc: { version: 1, headerComments, extra: {} } };
  }
  const decoded = decodeYaml(contents);
  if (Option.isNone(decoded)) {
    return { _tag: "invalid", message: "runtime.yaml の YAML 構文を解析できませんでした。" };
  }
  const root = decoded.value;
  if (root === null || root === undefined) {
    return { _tag: "ok", doc: { version: 1, headerComments, extra: {} } };
  }
  if (!isPlain(root)) {
    return {
      _tag: "invalid",
      message: "runtime.yaml のルートはマッピング形式である必要があります。",
    };
  }

  const version =
    typeof root.version === "number" && Number.isFinite(root.version) ? root.version : 1;
  const extra: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(root)) {
    if (key !== "version" && key !== "provider") extra[key] = value;
  }

  let provider: TaktProviderSection | undefined;
  if (isPlain(root.provider)) {
    const rawProvider = root.provider;
    const rawDefaults = asPlain(rawProvider.defaults);
    const defaults: TaktProviderSection["defaults"] =
      typeof rawDefaults.profile === "string" && rawDefaults.profile.trim() !== ""
        ? { profile: rawDefaults.profile.trim() }
        : Array.isArray(rawDefaults.ladder)
          ? {
              ladder: rawDefaults.ladder.filter(
                (entry): entry is string => typeof entry === "string" && entry.trim() !== "",
              ),
            }
          : typeof rawDefaults.assignment === "string" && rawDefaults.assignment.trim() !== ""
            ? { assignment: rawDefaults.assignment.trim() }
            : undefined;

    const profiles = parseProfiles(rawProvider.profiles);
    const rawTargets = asPlain(rawProvider.targets);
    const personas = parseAssignmentMap(rawTargets.personas);
    const tags = parseAssignmentMap(rawTargets.tags);
    const steps = parseAssignmentMap(rawTargets.steps);
    const internal_agents = parseAssignmentMap(rawTargets.internal_agents);
    let companions: Record<string, { readonly profile: string }> | undefined;
    if (isPlain(rawTargets.companions)) {
      const nextCompanions: Record<string, { readonly profile: string }> = {};
      for (const [name, entry] of Object.entries(rawTargets.companions)) {
        if (isPlain(entry) && typeof entry.profile === "string" && entry.profile.trim() !== "") {
          nextCompanions[name] = { profile: entry.profile.trim() };
        }
      }
      if (Object.keys(nextCompanions).length > 0) companions = nextCompanions;
    }

    const targets: TaktTargets | undefined =
      personas || tags || steps || internal_agents || companions
        ? {
            ...(personas ? { personas } : {}),
            ...(tags ? { tags } : {}),
            ...(steps ? { steps } : {}),
            ...(internal_agents ? { internal_agents } : {}),
            ...(companions ? { companions } : {}),
          }
        : undefined;

    const auto_routing = parseAutoRouting(rawProvider.auto_routing);
    const assignments = isPlain(rawProvider.assignments) ? rawProvider.assignments : undefined;

    if (defaults || profiles || targets || auto_routing || assignments) {
      provider = {
        ...(defaults ? { defaults } : {}),
        ...(profiles ? { profiles } : {}),
        ...(targets ? { targets } : {}),
        ...(auto_routing ? { auto_routing } : {}),
        ...(assignments ? { assignments } : {}),
      };
    }
  }

  return {
    _tag: "ok",
    doc: {
      version,
      ...(provider !== undefined ? { provider } : {}),
      headerComments,
      extra,
    },
  };
}

/** Reads the flat effort value of a profile according to its provider's effort option key. */
export function getProfileEffort(profile: TaktProfile | null | undefined): string {
  if (!profile) return "";
  const spec = effortSpecForProvider(profile.provider);
  if (!spec) return "";
  const raw = profile.options?.[spec.key];
  return typeof raw === "string" ? raw : "";
}

/** Reads the flat `options.extensions` array of a Pi profile. */
export function getProfileExtensions(
  profile: TaktProfile | null | undefined,
): ReadonlyArray<string> {
  if (!profile) return [];
  const raw = profile.options?.extensions;
  if (!Array.isArray(raw)) return [];
  return raw.filter((item): item is string => typeof item === "string" && item.trim() !== "");
}

/** Returns a profile with `extends` applied (child wins; `options` replaced whole as TAKT does). */
export function flattenProfile(
  profiles: Readonly<Record<string, TaktProfile>> | undefined,
  name: string | null | undefined,
): TaktProfile | null {
  if (!profiles || !name) return null;
  const chain: TaktProfile[] = [];
  const seen = new Set<string>();
  let current: string | undefined = name;
  while (current !== undefined && !seen.has(current)) {
    seen.add(current);
    const entry: TaktProfile | undefined = profiles[current];
    if (!entry) break;
    chain.unshift(entry);
    current = typeof entry.extends === "string" ? entry.extends : undefined;
  }
  if (chain.length === 0) return null;
  const merged: Record<string, unknown> = {};
  for (const part of chain) Object.assign(merged, part);
  delete merged.extends;
  return merged as TaktProfile;
}

/**
 * Merges a project or director layer over the global runtime.yaml the way TAKT 0.79.0 does:
 * profiles merge per name (child overrides same name whole), while `defaults`, `targets`,
 * and `auto_routing` replace whole when declared in the upper layer.
 */
export function mergeRuntimeLayers(
  globalDoc: TaktRuntimeDocument | null,
  layerDoc: TaktRuntimeDocument | null,
): TaktProviderSection {
  const g = globalDoc?.provider;
  const l = layerDoc?.provider;
  const profiles: Record<string, TaktProfile> = {
    ...g?.profiles,
    ...l?.profiles,
  };
  const defaults = l?.defaults ?? g?.defaults;
  const targets = l?.targets ?? g?.targets;
  const auto_routing = l?.auto_routing ?? g?.auto_routing;
  const assignments = l?.assignments ?? g?.assignments;
  return {
    ...(defaults ? { defaults } : {}),
    ...(Object.keys(profiles).length > 0 ? { profiles } : {}),
    ...(targets ? { targets } : {}),
    ...(auto_routing ? { auto_routing } : {}),
    ...(assignments ? { assignments } : {}),
  };
}

export function firstProfileOfAssignment(assignment: TaktAssignment | undefined): string | null {
  if (!assignment) return null;
  if (typeof assignment.profile === "string") return assignment.profile;
  if (Array.isArray(assignment.ladder) && assignment.ladder.length > 0) {
    return assignment.ladder[0] ?? null;
  }
  return null;
}

export function defaultProfileName(section: TaktProviderSection | undefined): string | null {
  if (!section?.defaults) return null;
  if (typeof section.defaults.profile === "string") return section.defaults.profile;
  if (Array.isArray(section.defaults.ladder) && section.defaults.ladder.length > 0) {
    return section.defaults.ladder[0] ?? null;
  }
  return null;
}

export interface ResolvedRoleSeat {
  readonly role: TaktRoleKind | "default";
  readonly profileName: string | null;
  readonly profile: TaktProfile | null;
  readonly provider: string | null;
  readonly model: string | null;
  readonly effort: string;
  readonly effortSpec: TaktEffortSpec | null;
  readonly source: "dedicated" | "assistant" | "global-default" | "unset";
  readonly compatible: boolean;
}

/** Resolves what Director, Manager (`assistant`), or Global Default actually runs on right now. */
export function resolveRoleSeat(
  role: TaktRoleKind | "default",
  globalDoc: TaktRuntimeDocument | null,
  directorDoc: TaktRuntimeDocument | null,
): ResolvedRoleSeat {
  const effective =
    role === "director"
      ? mergeRuntimeLayers(globalDoc, directorDoc)
      : mergeRuntimeLayers(globalDoc, null);
  const profiles = effective.profiles ?? {};

  let profileName: string | null = null;
  let source: ResolvedRoleSeat["source"] = "unset";

  if (role === "default") {
    profileName = defaultProfileName(effective);
    source = profileName ? "global-default" : "unset";
  } else if (role === "director") {
    const directorOwnAssistant = firstProfileOfAssignment(
      directorDoc?.provider?.targets?.internal_agents?.assistant,
    );
    const directorOwnDefault = defaultProfileName(directorDoc?.provider);
    const globalAssistant = firstProfileOfAssignment(
      globalDoc?.provider?.targets?.internal_agents?.assistant,
    );
    const globalDefault = defaultProfileName(globalDoc?.provider);
    if (directorOwnAssistant) {
      profileName = directorOwnAssistant;
      source = "dedicated";
    } else if (directorOwnDefault) {
      profileName = directorOwnDefault;
      source = "dedicated";
    } else if (globalAssistant) {
      profileName = globalAssistant;
      source = "assistant";
    } else if (globalDefault) {
      profileName = globalDefault;
      source = "global-default";
    }
  } else {
    const globalAssistant = firstProfileOfAssignment(
      globalDoc?.provider?.targets?.internal_agents?.assistant,
    );
    const globalDefault = defaultProfileName(globalDoc?.provider);
    if (globalAssistant) {
      profileName = globalAssistant;
      source = globalAssistant === ROLE_PROFILE_NAMES.manager ? "dedicated" : "assistant";
    } else if (globalDefault) {
      profileName = globalDefault;
      source = "global-default";
    }
  }

  const profile = flattenProfile(profiles, profileName);
  const provider = profile?.provider ?? null;
  const model = profile?.model ?? null;
  const effortSpec = effortSpecForProvider(provider);
  const effort = getProfileEffort(profile);
  const compatible =
    role === "default" ||
    provider === null ||
    (role === "director"
      ? DIRECTOR_COMPATIBLE_PROVIDERS.has(provider)
      : MANAGER_COMPATIBLE_PROVIDERS.has(provider));

  return {
    role,
    profileName,
    profile,
    provider,
    model,
    effort,
    effortSpec,
    source,
    compatible,
  };
}

export type StepResolutionOrigin =
  | { readonly kind: "step"; readonly key: string; readonly scope: "project" | "global" }
  | { readonly kind: "tag"; readonly key: string; readonly scope: "project" | "global" }
  | { readonly kind: "persona"; readonly key: string; readonly scope: "project" | "global" }
  | { readonly kind: "default"; readonly scope: "project" | "global" }
  | { readonly kind: "unset" };

export interface ResolvedStepRouting {
  readonly assignment: TaktAssignment | null;
  readonly profileName: string | null;
  readonly poolName: string | null;
  readonly profile: TaktProfile | null;
  readonly provider: string | null;
  readonly model: string | null;
  readonly effort: string;
  readonly effortSpec: TaktEffortSpec | null;
  readonly origin: StepResolutionOrigin;
  readonly tagConflict: boolean;
}

/** Resolves which profile/model/effort a workflow step gets under TAKT's priority: step > tag > persona > default. */
export function resolveStepRouting(input: {
  readonly workflowName: string;
  readonly stepName: string;
  readonly persona: string | null;
  readonly tags: ReadonlyArray<string>;
  readonly globalDoc: TaktRuntimeDocument | null;
  readonly projectDoc: TaktRuntimeDocument | null;
}): ResolvedStepRouting {
  const merged = mergeRuntimeLayers(input.globalDoc, input.projectDoc);
  const profiles = merged.profiles ?? {};
  const targets = merged.targets;
  const targetsScope: "project" | "global" =
    input.projectDoc?.provider?.targets !== undefined ? "project" : "global";
  const defaultsScope: "project" | "global" =
    input.projectDoc?.provider?.defaults !== undefined ? "project" : "global";

  let assignment: TaktAssignment | null = null;
  let origin: StepResolutionOrigin = { kind: "unset" };
  let tagConflict = false;

  const fqStep = `${input.workflowName}/${input.stepName}`;
  const stepTarget = targets?.steps?.[fqStep] ?? targets?.steps?.[input.stepName];
  if (stepTarget) {
    assignment = stepTarget;
    origin = {
      kind: "step",
      key: targets?.steps?.[fqStep] ? fqStep : input.stepName,
      scope: targetsScope,
    };
  } else {
    const matchedTags: Array<{ readonly tag: string; readonly assignment: TaktAssignment }> = [];
    for (const tag of input.tags) {
      const target = targets?.tags?.[tag];
      if (target) matchedTags.push({ tag, assignment: target });
    }
    if (matchedTags.length > 0) {
      assignment = matchedTags[0]!.assignment;
      origin = { kind: "tag", key: matchedTags[0]!.tag, scope: targetsScope };
      const uniqueTargets = new Set(matchedTags.map((entry) => JSON.stringify(entry.assignment)));
      tagConflict = uniqueTargets.size > 1;
    } else if (input.persona && targets?.personas?.[input.persona]) {
      assignment = targets.personas[input.persona]!;
      origin = { kind: "persona", key: input.persona, scope: targetsScope };
    } else if (merged.defaults) {
      if (merged.defaults.profile) {
        assignment = { profile: merged.defaults.profile };
        origin = { kind: "default", scope: defaultsScope };
      } else if (merged.defaults.ladder && merged.defaults.ladder.length > 0) {
        assignment = { ladder: merged.defaults.ladder };
        origin = { kind: "default", scope: defaultsScope };
      }
    }
  }

  let profileName = firstProfileOfAssignment(assignment ?? undefined);
  const poolName = assignment?.pool ?? null;
  if (profileName === null && poolName !== null) {
    const pool = merged.auto_routing?.pools?.[poolName];
    profileName = pool?.fallback_profile ?? pool?.candidates[0]?.profile ?? null;
  }

  const profile = flattenProfile(profiles, profileName);
  const provider = profile?.provider ?? null;
  const model = profile?.model ?? null;
  const effortSpec = effortSpecForProvider(provider);
  const effort = getProfileEffort(profile);

  return {
    assignment,
    profileName,
    poolName,
    profile,
    provider,
    model,
    effort,
    effortSpec,
    origin,
    tagConflict,
  };
}

function cleanEmptyTargets(targets: TaktTargets | undefined): TaktTargets | undefined {
  if (!targets) return undefined;
  const next: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(targets)) {
    if (isPlain(value) && Object.keys(value).length > 0) next[key] = value;
  }
  return Object.keys(next).length > 0 ? (next as TaktTargets) : undefined;
}

function cleanEmptyAutoRouting(routing: TaktAutoRouting | undefined): TaktAutoRouting | undefined {
  if (!routing) return undefined;
  const pools = routing.pools && Object.keys(routing.pools).length > 0 ? routing.pools : undefined;
  if (!routing.strategy && !routing.router_profile && !pools) return undefined;
  return {
    ...(routing.strategy ? { strategy: routing.strategy } : {}),
    ...(routing.router_profile ? { router_profile: routing.router_profile } : {}),
    ...(pools ? { pools } : {}),
  };
}

function withProviderSection(
  doc: TaktRuntimeDocument,
  provider: TaktProviderSection | undefined,
): TaktRuntimeDocument {
  if (
    !provider ||
    (!provider.defaults &&
      (!provider.profiles || Object.keys(provider.profiles).length === 0) &&
      !provider.targets &&
      !provider.auto_routing &&
      !provider.assignments)
  ) {
    const { provider: _dropped, ...rest } = doc;
    return rest;
  }
  return { ...doc, provider };
}

/** Builds a clean profile with flat options and automatically cleans incompatible effort keys. */
export function buildUpdatedProfile(
  existing: TaktProfile | undefined,
  patch: {
    readonly provider: string;
    readonly model: string;
    readonly effort: string;
    readonly extensions?: ReadonlyArray<string>;
    readonly fastMode?: boolean;
  },
): TaktProfile {
  const base = existing ? { ...existing } : {};
  const existingOptions = isPlain(base.options) ? { ...base.options } : {};
  const spec = effortSpecForProvider(patch.provider);

  for (const key of ALL_EFFORT_KEYS) {
    if (spec === null || key !== spec.key) delete existingOptions[key];
  }
  if (spec !== null) {
    if (patch.effort.trim() !== "") existingOptions[spec.key] = patch.effort.trim();
    else delete existingOptions[spec.key];
  }

  if (patch.provider === "pi") {
    if (patch.extensions !== undefined) {
      const cleaned = patch.extensions.map((item) => item.trim()).filter(Boolean);
      if (cleaned.length > 0) existingOptions.extensions = cleaned;
      else delete existingOptions.extensions;
    }
  } else {
    delete existingOptions.extensions;
  }

  if (patch.provider === "codex" && patch.fastMode !== undefined) {
    if (patch.fastMode) existingOptions.fast_mode = true;
    else delete existingOptions.fast_mode;
  } else if (patch.provider !== "codex") {
    delete existingOptions.fast_mode;
  }

  // Strip legacy `:thinking` suffix on Pi models when `thinking_level` is explicitly set.
  let model = patch.model.trim();
  if (patch.provider === "pi" && spec !== null && existingOptions[spec.key] !== undefined) {
    model = model.replace(/:(off|minimal|low|medium|high|xhigh|max)$/u, "");
  }

  const next: Record<string, unknown> = { ...base, provider: patch.provider };
  if (model !== "") next.model = model;
  else delete next.model;

  if (Object.keys(existingOptions).length > 0) next.options = existingOptions;
  else delete next.options;

  return next as TaktProfile;
}

export function upsertRuntimeProfile(
  doc: TaktRuntimeDocument,
  name: string,
  profile: TaktProfile,
  options?: { readonly makeDefaultIfMissing?: boolean },
): TaktRuntimeDocument {
  const trimmed = name.trim();
  if (trimmed === "") return doc;
  const current = doc.provider ?? {};
  const profiles = { ...current.profiles, [trimmed]: profile };
  const defaults =
    current.defaults ?? (options?.makeDefaultIfMissing ? { profile: trimmed } : undefined);
  return withProviderSection(doc, {
    ...current,
    ...(defaults ? { defaults } : {}),
    profiles,
  });
}

export function deleteRuntimeProfile(doc: TaktRuntimeDocument, name: string): TaktRuntimeDocument {
  if (!doc.provider?.profiles || !(name in doc.provider.profiles)) return doc;
  const { [name]: _removed, ...restProfiles } = doc.provider.profiles;
  const { profiles: _oldProfiles, ...restProvider } = doc.provider;
  const nextProvider: TaktProviderSection = {
    ...restProvider,
    ...(Object.keys(restProfiles).length > 0 ? { profiles: restProfiles } : {}),
  };
  return withProviderSection(doc, nextProvider);
}

export function setRuntimeDefaultProfile(
  doc: TaktRuntimeDocument,
  profileName: string,
): TaktRuntimeDocument {
  const current = doc.provider ?? {};
  return withProviderSection(doc, {
    ...current,
    defaults: { profile: profileName },
  });
}

export function setRuntimeTarget(
  doc: TaktRuntimeDocument,
  kind: TaktTargetKind,
  targetName: string,
  assignment: TaktAssignment,
): TaktRuntimeDocument {
  const trimmed = targetName.trim();
  if (trimmed === "") return doc;
  const current = doc.provider ?? {};
  const currentTargets = current.targets ?? {};
  const currentKindMap = currentTargets[kind] ?? {};
  const nextTargets = cleanEmptyTargets({
    ...currentTargets,
    [kind]: {
      ...currentKindMap,
      [trimmed]: assignment,
    },
  });
  const { targets: _oldTargets, ...restProvider } = current;
  return withProviderSection(doc, {
    ...restProvider,
    ...(nextTargets ? { targets: nextTargets } : {}),
  });
}

export function deleteRuntimeTarget(
  doc: TaktRuntimeDocument,
  kind: TaktTargetKind,
  targetName: string,
): TaktRuntimeDocument {
  const currentKindMap = doc.provider?.targets?.[kind];
  if (!currentKindMap || !(targetName in currentKindMap)) return doc;
  const { [targetName]: _removed, ...restKind } = currentKindMap;
  const nextTargets = cleanEmptyTargets({
    ...doc.provider.targets,
    [kind]: restKind,
  });
  const { targets: _oldTargets, ...restProvider } = doc.provider;
  return withProviderSection(doc, {
    ...restProvider,
    ...(nextTargets ? { targets: nextTargets } : {}),
  });
}

export function setRuntimeAutoRouting(
  doc: TaktRuntimeDocument,
  patch: {
    readonly strategy?: TaktAutoRoutingStrategy | null;
    readonly routerProfile?: string | null;
  },
): TaktRuntimeDocument {
  const current = doc.provider ?? {};
  const prev = current.auto_routing ?? {};
  const strategy = patch.strategy === undefined ? prev.strategy : (patch.strategy ?? undefined);
  const router_profile =
    patch.routerProfile === undefined ? prev.router_profile : (patch.routerProfile ?? undefined);
  const nextRouting = cleanEmptyAutoRouting({
    ...(prev.pools ? { pools: prev.pools } : {}),
    ...(strategy !== undefined ? { strategy } : {}),
    ...(router_profile !== undefined ? { router_profile } : {}),
  });
  const { auto_routing: _oldRouting, ...restProvider } = current;
  return withProviderSection(doc, {
    ...restProvider,
    ...(nextRouting ? { auto_routing: nextRouting } : {}),
  });
}

export function upsertRuntimePool(
  doc: TaktRuntimeDocument,
  poolName: string,
  pool: TaktPool,
): TaktRuntimeDocument {
  const trimmed = poolName.trim();
  if (trimmed === "" || pool.candidates.length === 0) return doc;
  const current = doc.provider ?? {};
  const prev = current.auto_routing ?? {};
  const nextRouting = cleanEmptyAutoRouting({
    ...prev,
    pools: { ...prev.pools, [trimmed]: pool },
  });
  const { auto_routing: _oldRouting, ...restProvider } = current;
  return withProviderSection(doc, {
    ...restProvider,
    ...(nextRouting ? { auto_routing: nextRouting } : {}),
  });
}

export function deleteRuntimePool(doc: TaktRuntimeDocument, poolName: string): TaktRuntimeDocument {
  const prevPools = doc.provider?.auto_routing?.pools;
  if (!prevPools || !(poolName in prevPools)) return doc;
  const { [poolName]: _removed, ...restPools } = prevPools;
  const nextRouting = cleanEmptyAutoRouting({
    ...doc.provider.auto_routing,
    pools: restPools,
  });
  const { auto_routing: _oldRouting, ...restProvider } = doc.provider;
  return withProviderSection(doc, {
    ...restProvider,
    ...(nextRouting ? { auto_routing: nextRouting } : {}),
  });
}

/**
 * Updates Manager (`~/.takt/runtime.yaml`) or Director (`~/.takt/.takt/runtime.yaml`)
 * model, provider, and effort in one step using TAKT's `internal_agents.assistant` contract.
 */
export function updateRoleInRuntime(input: {
  readonly role: TaktRoleKind;
  readonly layerDoc: TaktRuntimeDocument;
  readonly provider: string;
  readonly model: string;
  readonly effort: string;
  readonly extensions?: ReadonlyArray<string>;
}): TaktRuntimeDocument {
  const profileName = ROLE_PROFILE_NAMES[input.role];
  const existing = input.layerDoc.provider?.profiles?.[profileName];
  const profile = buildUpdatedProfile(existing, {
    provider: input.provider,
    model: input.model,
    effort: input.effort,
    ...(input.extensions !== undefined ? { extensions: input.extensions } : {}),
  });
  let next = upsertRuntimeProfile(input.layerDoc, profileName, profile, {
    makeDefaultIfMissing: true,
  });
  next = setRuntimeTarget(next, "internal_agents", "assistant", { profile: profileName });
  return next;
}

/** Clears dedicated Manager or Director override so it falls back cleanly to defaults. */
export function clearRoleInRuntime(
  role: TaktRoleKind,
  layerDoc: TaktRuntimeDocument,
): TaktRuntimeDocument {
  const profileName = ROLE_PROFILE_NAMES[role];
  let next = deleteRuntimeProfile(layerDoc, profileName);
  if (next.provider?.targets?.internal_agents?.assistant?.profile === profileName) {
    next = deleteRuntimeTarget(next, "internal_agents", "assistant");
  }
  if (role === "director" && next.provider?.defaults?.profile === profileName) {
    const { defaults: _dropped, ...rest } = next.provider;
    next = withProviderSection(next, rest);
  }
  return next;
}

export interface TaktRuntimeValidationIssue {
  readonly severity: "error" | "warning";
  readonly message: string;
}

export function validateTaktRuntimeDocument(
  doc: TaktRuntimeDocument,
  otherScopeDoc: TaktRuntimeDocument | null,
): ReadonlyArray<TaktRuntimeValidationIssue> {
  const issues: TaktRuntimeValidationIssue[] = [];
  const section = doc.provider;
  if (!section) return issues;

  const knownProfiles = new Set<string>([
    ...Object.keys(section.profiles ?? {}),
    ...Object.keys(otherScopeDoc?.provider?.profiles ?? {}),
  ]);
  const knownPools = new Set<string>([
    ...Object.keys(section.auto_routing?.pools ?? {}),
    ...Object.keys(otherScopeDoc?.provider?.auto_routing?.pools ?? {}),
  ]);

  if (!section.defaults) {
    issues.push({
      severity: "error",
      message:
        "provider セクションがある runtime.yaml には provider.defaults（既定のプロファイル）が必要です。",
    });
  } else if (section.defaults.profile && !knownProfiles.has(section.defaults.profile)) {
    issues.push({
      severity: "error",
      message: `provider.defaults.profile "${section.defaults.profile}" が見つかりません。`,
    });
  }

  for (const [name, profile] of Object.entries(section.profiles ?? {})) {
    if (profile.extends && !knownProfiles.has(profile.extends)) {
      issues.push({
        severity: "error",
        message: `プロファイル "${name}" の継承元 "${profile.extends}" が見つかりません。`,
      });
    }
    if (profile.options && "pi" in profile.options && isPlain(profile.options.pi)) {
      issues.push({
        severity: "warning",
        message: `プロファイル "${name}" に options.pi.* があります。TAKT はフラットな options.thinking_level / options.extensions のみ読み込みます。`,
      });
    }
    if (
      profile.provider === "pi" &&
      typeof profile.model === "string" &&
      /:(off|minimal|low|medium|high|xhigh|max)$/u.test(profile.model)
    ) {
      issues.push({
        severity: "warning",
        message: `プロファイル "${name}" のモデル名に :thinking サフィックスが付いています。TAKT 0.66+ では options.thinking_level の指定が推奨です。`,
      });
    }
  }

  const checkAssignment = (label: string, assignment: TaktAssignment, allowPool: boolean) => {
    if (assignment.profile && !knownProfiles.has(assignment.profile)) {
      issues.push({
        severity: "error",
        message: `${label}: プロファイル "${assignment.profile}" が見つかりません。`,
      });
    }
    if (assignment.pool) {
      if (!allowPool) {
        issues.push({
          severity: "error",
          message: `${label}: internal_agents にはプールを指定できません。`,
        });
      } else if (!knownPools.has(assignment.pool)) {
        issues.push({
          severity: "error",
          message: `${label}: プール "${assignment.pool}" が見つかりません。`,
        });
      }
    }
    if (assignment.ladder) {
      for (const stage of assignment.ladder) {
        if (!knownProfiles.has(stage)) {
          issues.push({
            severity: "error",
            message: `${label}: ladder 内のプロファイル "${stage}" が見つかりません。`,
          });
        }
      }
    }
  };

  for (const kind of ["personas", "tags", "steps", "internal_agents"] as const) {
    for (const [targetName, assignment] of Object.entries(section.targets?.[kind] ?? {})) {
      checkAssignment(`targets.${kind}.${targetName}`, assignment, kind !== "internal_agents");
    }
  }

  if (
    section.auto_routing?.router_profile &&
    !knownProfiles.has(section.auto_routing.router_profile)
  ) {
    issues.push({
      severity: "error",
      message: `auto_routing.router_profile "${section.auto_routing.router_profile}" が見つかりません。`,
    });
  }
  for (const [poolName, pool] of Object.entries(section.auto_routing?.pools ?? {})) {
    for (const candidate of pool.candidates) {
      if (!knownProfiles.has(candidate.profile)) {
        issues.push({
          severity: "error",
          message: `プール "${poolName}" の候補プロファイル "${candidate.profile}" が見つかりません。`,
        });
      }
    }
    if (pool.fallback_profile && !knownProfiles.has(pool.fallback_profile)) {
      issues.push({
        severity: "error",
        message: `プール "${poolName}" の fallback_profile "${pool.fallback_profile}" が見つかりません。`,
      });
    }
  }

  return issues;
}

export function serializeTaktRuntimeYaml(doc: TaktRuntimeDocument): string {
  const payload: Record<string, unknown> = {
    version: doc.version,
    ...doc.extra,
  };
  if (doc.provider) {
    const providerOut: Record<string, unknown> = {};
    if (doc.provider.defaults) providerOut.defaults = doc.provider.defaults;
    if (doc.provider.profiles && Object.keys(doc.provider.profiles).length > 0) {
      providerOut.profiles = doc.provider.profiles;
    }
    if (doc.provider.targets) providerOut.targets = doc.provider.targets;
    if (doc.provider.auto_routing) providerOut.auto_routing = doc.provider.auto_routing;
    if (doc.provider.assignments) providerOut.assignments = doc.provider.assignments;
    if (Object.keys(providerOut).length > 0) payload.provider = providerOut;
  }
  const encoded = encodeYaml(payload);
  const yamlBody = Option.isSome(encoded) ? encoded.value : "version: 1\n";
  const prefix = doc.headerComments.trim() !== "" ? `${doc.headerComments.trimEnd()}\n` : "";
  const combined = `${prefix}${yamlBody}`;
  return combined.endsWith("\n") ? combined : `${combined}\n`;
}
