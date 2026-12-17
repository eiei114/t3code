import type { ServerConfig, ServerProvider, ServerProviderUsageWindow } from "@t3tools/contracts";
import { remainingPercent } from "@t3tools/shared/usageLimits";

import type { TaktRuntimeDocument } from "./taktRuntime";

export type TaktCostTier = "low" | "medium" | "high";

export interface TaktCatalogModel {
  readonly key: string;
  /** TAKT `runtime.yaml` provider value (`pi`, `codex`, `claude-sdk`, `cursor`, `opencode`, ...). */
  readonly taktProvider: string;
  /** For `pi`, the sub-provider prefix (`opencode-go`, `opendesign`, `openai-codex`, `antigravity`, `claude-cli-main`, ...). */
  readonly subProvider: string | null;
  /** TAKT `runtime.yaml` model string (`opencode-go/deepseek-v4.1-flash`, `opendesign/glm-5.4`, ...). */
  readonly model: string;
  readonly displayName: string;
  readonly costTier: TaktCostTier;
  readonly inputCost: number | null;
  readonly outputCost: number | null;
  readonly contextWindow: number | null;
  readonly supportsThinking: boolean;
  readonly recommendedEffort: string;
  readonly sources: ReadonlyArray<string>;
  readonly pinnedInPi: boolean;
  /** True for large secondary stores (e.g. openrouter / zai / radius / github-copilot) not live-listed by Pi RPC. */
  readonly fromExtraStore: boolean;
  /** Pi extension package needed in `options.extensions` so TAKT can resolve this sub-provider. */
  readonly requiredExtension: string | null;
  readonly authReady: boolean;
  readonly quotaHint: string | null;
  readonly note: string | null;
}

export interface TaktQuotaSnapshot {
  readonly id: string;
  readonly label: string;
  readonly driver: string;
  readonly taktProviders: ReadonlyArray<string>;
  readonly status: "ok" | "low" | "out" | "unknown";
  readonly windows: ReadonlyArray<{
    readonly id: string;
    readonly label: string;
    readonly remainingPercent: number;
    readonly resetsAt: string | null;
  }>;
}

export interface TaktPiSettingsInfo {
  readonly enabledModels: ReadonlyArray<string>;
  readonly modelThinkingLevels: Readonly<Record<string, string>>;
  readonly packages: ReadonlyArray<string>;
}

export interface TaktPiStoreModel {
  readonly provider: string;
  readonly id: string;
  readonly name: string;
  readonly reasoning: boolean;
  readonly inputCost: number | null;
  readonly outputCost: number | null;
  readonly contextWindow: number | null;
}

type Plain = Readonly<Record<string, unknown>>;

const isPlain = (value: unknown): value is Plain =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const LOW_COST_PATTERN =
  /(free|flash|mini|haiku|fast|eco|nano|hydrogen|lite|small|spark|composer-2\.5-fast|deepseek-flash|beam-contributor|big-pickle)/iu;
const HIGH_TIER_PATTERN =
  /(opus|luna|astra|neon|pro\b|max\b|o1\b|o3\b|sonnet-5\.5|gpt-6\b|gpt-6\.2-astra|fable)/iu;

/** Primary Pi sub-providers shown by default when reading models-store.json alongside live Pi RPC models. */
const PRIMARY_PI_STORE_PROVIDERS: ReadonlySet<string> = new Set([
  "opencode-go",
  "opendesign",
  "openai-codex",
  "opencode",
  "deepseek",
  "anthropic",
  "antigravity",
  "claude-cli",
  "claude-cli-main",
  "claude-cli-work",
  "commandcode",
  "cursor",
]);

export function inferCostTier(model: string, inputCost?: number | null): TaktCostTier {
  if (typeof inputCost === "number" && Number.isFinite(inputCost)) {
    if (inputCost <= 0.5) return "low";
    if (inputCost >= 3) return "high";
    return "medium";
  }
  if (LOW_COST_PATTERN.test(model)) return "low";
  if (HIGH_TIER_PATTERN.test(model)) return "high";
  return "medium";
}

export function inferSupportsThinking(taktProvider: string, model: string): boolean {
  if (taktProvider === "cursor" || taktProvider === "devin") return false;
  if (/composer/iu.test(model)) return false;
  return true;
}

export function recommendEffortForTier(
  taktProvider: string,
  tier: TaktCostTier,
  supportsThinking: boolean,
): string {
  if (!supportsThinking) return "";
  if (taktProvider === "pi") {
    return tier === "high" ? "high" : tier === "medium" ? "medium" : "low";
  }
  if (taktProvider === "codex") {
    return tier === "high" ? "high" : tier === "medium" ? "medium" : "low";
  }
  if (taktProvider.startsWith("claude") || taktProvider === "kiro") {
    return tier === "high" ? "high" : tier === "medium" ? "medium" : "low";
  }
  if (taktProvider === "deepseek-harness") {
    return tier === "high" ? "high" : "low";
  }
  if (taktProvider === "copilot") {
    return tier === "high" ? "high" : tier === "medium" ? "medium" : "low";
  }
  return "";
}

export function formatModelCost(
  inputCost: number | null,
  outputCost: number | null,
): string | null {
  if (inputCost === null && outputCost === null) return null;
  if ((inputCost ?? 0) === 0 && (outputCost ?? 0) === 0) return "無料 ($0)";
  const fmt = (n: number) => (n < 1 ? `$${n.toFixed(2)}` : `$${Number(n.toFixed(2))}`);
  if (inputCost !== null && outputCost !== null) return `${fmt(inputCost)} / ${fmt(outputCost)}`;
  return fmt(inputCost ?? outputCost ?? 0);
}

export function formatContextWindow(tokens: number | null): string | null {
  if (tokens === null || tokens <= 0) return null;
  if (tokens >= 1_000_000) return `${Math.round((tokens / 1_000_000) * 10) / 10}M`;
  return `${Math.round(tokens / 1_000)}K`;
}

/** Matches extension-backed Pi sub-providers to the installed Pi extension package needed in TAKT. */
export function inferRequiredPiExtension(
  subProvider: string | null,
  installedPackages: ReadonlyArray<string>,
): string | null {
  if (!subProvider) return null;
  const findPkg = (pattern: RegExp, fallback: string) =>
    installedPackages.find((pkg) => pattern.test(pkg)) ?? fallback;
  if (subProvider === "opendesign") {
    return findPkg(/pi-opendesign-bridge/u, "npm:@lokeraar/pi-opendesign-bridge");
  }
  if (subProvider === "antigravity") {
    return findPkg(/pi-agy-provider/u, "npm:pi-agy-provider");
  }
  if (subProvider === "claude-cli") {
    return findPkg(/claude-cli(?!-profiles)/u, "npm:@pi-plugins/claude-cli");
  }
  if (subProvider.startsWith("claude-cli-")) {
    return findPkg(/pi-claude-cli-profiles/u, "npm:@pi-plugins/claude-cli");
  }
  if (subProvider === "commandcode") {
    return findPkg(/pi-commandcode-provider/u, "npm:pi-commandcode-provider");
  }
  if (subProvider === "cursor") {
    return findPkg(/pi-cursor-sdk|pi-cursor-provider/u, "npm:pi-cursor-sdk");
  }
  return null;
}

export function parsePiSettingsJson(contents: string): TaktPiSettingsInfo {
  try {
    const parsed = JSON.parse(contents) as unknown;
    if (!isPlain(parsed)) {
      return { enabledModels: [], modelThinkingLevels: {}, packages: [] };
    }
    const enabledModels = Array.isArray(parsed.enabledModels)
      ? parsed.enabledModels.filter(
          (entry): entry is string => typeof entry === "string" && entry.trim() !== "",
        )
      : [];
    const modelThinkingLevels: Record<string, string> = {};
    if (isPlain(parsed.modelThinkingLevels)) {
      for (const [key, value] of Object.entries(parsed.modelThinkingLevels)) {
        if (typeof value === "string" && value.trim() !== "") {
          modelThinkingLevels[key] = value.trim();
        }
      }
    }
    const packages: string[] = [];
    if (Array.isArray(parsed.packages)) {
      for (const entry of parsed.packages) {
        if (typeof entry === "string" && entry.trim() !== "") {
          packages.push(entry.trim());
        } else if (
          isPlain(entry) &&
          typeof entry.source === "string" &&
          entry.source.trim() !== ""
        ) {
          packages.push(entry.source.trim());
        }
      }
    }
    return { enabledModels, modelThinkingLevels, packages };
  } catch {
    return { enabledModels: [], modelThinkingLevels: {}, packages: [] };
  }
}

function parseModelEntry(providerName: string, modelRaw: unknown): TaktPiStoreModel | null {
  if (!isPlain(modelRaw) || typeof modelRaw.id !== "string" || modelRaw.id.trim() === "") {
    return null;
  }
  const costObj = isPlain(modelRaw.cost) ? modelRaw.cost : null;
  const inputCost =
    costObj && typeof costObj.input === "number" && Number.isFinite(costObj.input)
      ? costObj.input
      : null;
  const outputCost =
    costObj && typeof costObj.output === "number" && Number.isFinite(costObj.output)
      ? costObj.output
      : null;
  const contextWindow =
    typeof modelRaw.contextWindow === "number" && Number.isFinite(modelRaw.contextWindow)
      ? modelRaw.contextWindow
      : null;
  return {
    provider: providerName,
    id: modelRaw.id.trim(),
    name:
      typeof modelRaw.name === "string" && modelRaw.name.trim() !== ""
        ? modelRaw.name.trim()
        : modelRaw.id.trim(),
    reasoning: modelRaw.reasoning === true,
    inputCost,
    outputCost,
    contextWindow,
  };
}

/** Parses `~/.pi/agent/models.json` (`{ providers: { <name>: { models: [...] } } }`). */
export function parsePiModelsJson(contents: string): ReadonlyArray<TaktPiStoreModel> {
  try {
    const parsed = JSON.parse(contents) as unknown;
    if (!isPlain(parsed) || !isPlain(parsed.providers)) return [];
    const out: TaktPiStoreModel[] = [];
    for (const [providerName, providerRaw] of Object.entries(parsed.providers)) {
      if (!isPlain(providerRaw) || !Array.isArray(providerRaw.models)) continue;
      for (const modelRaw of providerRaw.models) {
        const entry = parseModelEntry(providerName, modelRaw);
        if (entry) out.push(entry);
      }
    }
    return out;
  } catch {
    return [];
  }
}

/** Parses `~/.pi/agent/models-store.json` (`{ <provider>: { models: [...] } }`). */
export function parsePiModelsStoreJson(contents: string): ReadonlyArray<TaktPiStoreModel> {
  try {
    const parsed = JSON.parse(contents) as unknown;
    if (!isPlain(parsed)) return [];
    const out: TaktPiStoreModel[] = [];
    for (const [providerName, providerRaw] of Object.entries(parsed)) {
      if (!isPlain(providerRaw) || !Array.isArray(providerRaw.models)) continue;
      for (const modelRaw of providerRaw.models) {
        const entry = parseModelEntry(providerName, modelRaw);
        if (entry) out.push(entry);
      }
    }
    return out;
  } catch {
    return [];
  }
}

/** Parses `~/.pi/agent/commandcode-models.json` (`{ version, models: [...] }`). */
export function parsePiCommandCodeModelsJson(contents: string): ReadonlyArray<TaktPiStoreModel> {
  try {
    const parsed = JSON.parse(contents) as unknown;
    if (!isPlain(parsed) || !Array.isArray(parsed.models)) return [];
    const out: TaktPiStoreModel[] = [];
    for (const modelRaw of parsed.models) {
      const entry = parseModelEntry("commandcode", modelRaw);
      if (entry) out.push(entry);
    }
    return out;
  } catch {
    return [];
  }
}

function mapDriverToTaktProviders(driver: string): ReadonlyArray<string> {
  if (driver === "claudeAgent") return ["claude-sdk", "claude-headless", "claude", "pi"];
  if (driver === "codex") return ["codex", "pi"];
  if (driver === "cursor") return ["cursor", "pi"];
  if (driver === "pi") return ["pi"];
  if (driver === "opencode") return ["opencode", "pi"];
  if (driver === "copilot") return ["copilot"];
  if (driver === "antigravity") return ["pi"];
  return [];
}

function mapDriverToPrimaryTaktProvider(driver: string): string | null {
  if (driver === "claudeAgent") return "claude-sdk";
  if (driver === "codex") return "codex";
  if (driver === "cursor") return "cursor";
  if (driver === "pi") return "pi";
  if (driver === "opencode") return "opencode";
  if (driver === "copilot") return "copilot";
  return null;
}

function summarizeWindows(windows: ReadonlyArray<ServerProviderUsageWindow>): {
  readonly status: TaktQuotaSnapshot["status"];
  readonly list: TaktQuotaSnapshot["windows"];
} {
  const list = windows.map((window) => ({
    id: window.id,
    label: window.label,
    remainingPercent: remainingPercent(window),
    resetsAt: window.resetsAt ?? null,
  }));
  if (list.length === 0) return { status: "unknown", list };
  const lowest = Math.min(...list.map((w) => w.remainingPercent));
  const status = lowest <= 2 ? "out" : lowest <= 20 ? "low" : "ok";
  return { status, list };
}

/** Extracts live rate-limit headroom from T3 Code's connected providers & usageLimitSources. */
export function collectTaktQuotaSnapshots(
  providers: ReadonlyArray<ServerProvider>,
  serverConfig: ServerConfig | null,
): ReadonlyArray<TaktQuotaSnapshot> {
  const out: TaktQuotaSnapshot[] = [];
  const seen = new Set<string>();

  for (const provider of providers) {
    const windows = provider.usageLimits?.windows ?? [];
    if (windows.length === 0) continue;
    const id = `provider:${String(provider.instanceId)}`;
    seen.add(id);
    const { status, list } = summarizeWindows(windows);
    out.push({
      id,
      label: provider.displayName ?? String(provider.instanceId),
      driver: String(provider.driver),
      taktProviders: mapDriverToTaktProviders(String(provider.driver)),
      status,
      windows: list,
    });
  }

  for (const source of serverConfig?.usageLimitSources ?? []) {
    for (const account of source.accounts) {
      const windows = account.usageLimits.windows;
      if (windows.length === 0) continue;
      const id = `source:${String(source.id)}:${account.id}`;
      if (seen.has(id)) continue;
      seen.add(id);
      const { status, list } = summarizeWindows(windows);
      out.push({
        id,
        label: account.email ?? account.plan ?? String(account.driver),
        driver: String(account.driver),
        taktProviders: mapDriverToTaktProviders(String(account.driver)),
        status,
        windows: list,
      });
    }
  }

  return out;
}

function quotaHintForModel(
  taktProvider: string,
  model: string,
  quotas: ReadonlyArray<TaktQuotaSnapshot>,
): string | null {
  const lowered = model.toLowerCase();
  const match = quotas.find((quota) => {
    if (taktProvider === "pi") {
      if (lowered.startsWith("openai-codex/") || lowered.includes("gpt-")) {
        return quota.driver === "codex";
      }
      if (lowered.startsWith("claude") || lowered.includes("claude-")) {
        return quota.driver === "claudeAgent";
      }
      if (lowered.startsWith("cursor/")) return quota.driver === "cursor";
      if (lowered.startsWith("antigravity/")) return quota.driver === "antigravity";
      return false;
    }
    return quota.taktProviders.includes(taktProvider);
  });
  if (!match || match.windows.length === 0) return null;
  const minWindow = match.windows.reduce((lowest, item) =>
    item.remainingPercent < lowest.remainingPercent ? item : lowest,
  );
  return `${match.label}: 残${minWindow.remainingPercent}%`;
}

function extractSubProvider(taktProvider: string, model: string): string | null {
  if (taktProvider !== "pi") return null;
  const slash = model.indexOf("/");
  return slash > 0 ? model.slice(0, slash) : null;
}

/** Builds a unified, deduplicated catalog of ALL models available on this machine for TAKT & Pi. */
export function buildTaktModelCatalog(input: {
  readonly serverProviders: ReadonlyArray<ServerProvider>;
  readonly piSettings: TaktPiSettingsInfo | null;
  readonly piCustomModels: ReadonlyArray<TaktPiStoreModel>;
  readonly piStoreModels?: ReadonlyArray<TaktPiStoreModel>;
  readonly piCommandCodeModels?: ReadonlyArray<TaktPiStoreModel>;
  readonly quotas: ReadonlyArray<TaktQuotaSnapshot>;
  readonly runtimeDocs: ReadonlyArray<TaktRuntimeDocument | null>;
}): ReadonlyArray<TaktCatalogModel> {
  const byKey = new Map<string, TaktCatalogModel>();
  const installedPackages = input.piSettings?.packages ?? [];
  const enabledPiSet = new Set(input.piSettings?.enabledModels ?? []);

  // Index Pi store metadata by `<provider>/<id>` so live Pi RPC models inherit exact cost & contextWindow.
  const storeMetaByRef = new Map<string, TaktPiStoreModel>();
  for (const item of [
    ...(input.piStoreModels ?? []),
    ...(input.piCommandCodeModels ?? []),
    ...input.piCustomModels,
  ]) {
    storeMetaByRef.set(`${item.provider}/${item.id}`, item);
  }

  const register = (entry: {
    readonly taktProvider: string;
    readonly model: string;
    readonly displayName: string;
    readonly costTier?: TaktCostTier;
    readonly inputCost?: number | null;
    readonly outputCost?: number | null;
    readonly contextWindow?: number | null;
    readonly supportsThinking: boolean;
    readonly recommendedEffort?: string;
    readonly source: string;
    readonly pinnedInPi?: boolean;
    readonly fromExtraStore?: boolean;
    readonly authReady: boolean;
    readonly note?: string | null;
  }) => {
    const cleanModel = entry.model.trim();
    if (cleanModel === "") return;
    const subProvider = extractSubProvider(entry.taktProvider, cleanModel);
    const storeMeta = entry.taktProvider === "pi" ? storeMetaByRef.get(cleanModel) : undefined;
    const inputCost = entry.inputCost ?? storeMeta?.inputCost ?? null;
    const outputCost = entry.outputCost ?? storeMeta?.outputCost ?? null;
    const contextWindow = entry.contextWindow ?? storeMeta?.contextWindow ?? null;
    const supportsThinking = storeMeta ? storeMeta.reasoning : entry.supportsThinking;
    const costTier = entry.costTier ?? inferCostTier(cleanModel, inputCost);
    const pinnedInPi =
      entry.pinnedInPi === true || (entry.taktProvider === "pi" && enabledPiSet.has(cleanModel));
    const key = `${entry.taktProvider}::${cleanModel}`;
    const existing = byKey.get(key);
    const quotaHint = quotaHintForModel(entry.taktProvider, cleanModel, input.quotas);

    if (existing) {
      const sources = existing.sources.includes(entry.source)
        ? existing.sources
        : [...existing.sources, entry.source];
      byKey.set(key, {
        ...existing,
        sources,
        pinnedInPi: existing.pinnedInPi || pinnedInPi,
        fromExtraStore: existing.fromExtraStore && (entry.fromExtraStore ?? false),
        authReady: existing.authReady || entry.authReady,
        inputCost: existing.inputCost ?? inputCost,
        outputCost: existing.outputCost ?? outputCost,
        contextWindow: existing.contextWindow ?? contextWindow,
        costTier:
          existing.inputCost !== null
            ? existing.costTier
            : inputCost !== null
              ? inferCostTier(cleanModel, inputCost)
              : existing.costTier,
        quotaHint: existing.quotaHint ?? quotaHint,
        note: existing.note ?? entry.note ?? null,
      });
      return;
    }

    const recommendedEffort =
      entry.recommendedEffort ??
      recommendEffortForTier(entry.taktProvider, costTier, supportsThinking);
    byKey.set(key, {
      key,
      taktProvider: entry.taktProvider,
      subProvider,
      model: cleanModel,
      displayName: entry.displayName,
      costTier,
      inputCost,
      outputCost,
      contextWindow,
      supportsThinking,
      recommendedEffort,
      sources: [entry.source],
      pinnedInPi,
      fromExtraStore: entry.fromExtraStore ?? false,
      requiredExtension:
        entry.taktProvider === "pi"
          ? inferRequiredPiExtension(subProvider, installedPackages)
          : null,
      authReady: entry.authReady,
      quotaHint,
      note: entry.note ?? null,
    });
  };

  // 1. Live Pi enabledModels from ~/.pi/agent/settings.json (user's pinned active Pi models)
  const piProvider = input.serverProviders.find((p) => String(p.driver) === "pi");
  const piReady = piProvider ? piProvider.enabled && piProvider.status === "ready" : true;
  for (const modelRef of input.piSettings?.enabledModels ?? []) {
    const supportsThinking = inferSupportsThinking("pi", modelRef);
    const configuredLevel = input.piSettings?.modelThinkingLevels[modelRef];
    register({
      taktProvider: "pi",
      model: modelRef,
      displayName: modelRef.includes("/") ? modelRef.slice(modelRef.indexOf("/") + 1) : modelRef,
      supportsThinking,
      ...(configuredLevel !== undefined ? { recommendedEffort: configuredLevel } : {}),
      source: "Piお気に入り",
      pinnedInPi: true,
      authReady: piReady,
      note: configuredLevel ? `Pi既定推論: ${configuredLevel}` : null,
    });
  }

  // 2. Live T3 Code providers & ALL their discovered models (including Pi's full live `get_available_models`: opencode-go, opendesign, antigravity, claude-cli-*, openai-codex, opencode, deepseek, anthropic!)
  const livePiSubProviders = new Set<string>();
  for (const provider of input.serverProviders) {
    const driver = String(provider.driver);
    if (driver === "acpRegistry") continue;
    const taktProvider = mapDriverToPrimaryTaktProvider(driver);
    if (!taktProvider) continue;
    const authReady =
      provider.enabled &&
      provider.installed &&
      (provider.status === "ready" || provider.auth.status === "authenticated");

    for (const model of provider.models) {
      // Skip T3 Code's synthetic Pi "default" placeholder
      if (taktProvider === "pi" && model.slug === "default") continue;
      const slug =
        taktProvider === "pi" && model.subProvider && !model.slug.includes("/")
          ? `${model.subProvider}/${model.slug}`
          : model.slug;
      if (taktProvider === "pi") {
        const sub = extractSubProvider("pi", slug);
        if (sub) livePiSubProviders.add(sub);
      }
      register({
        taktProvider,
        model: slug,
        displayName: model.name,
        supportsThinking: inferSupportsThinking(taktProvider, slug),
        source: taktProvider === "pi" ? "Pi (ライブ)" : (provider.displayName ?? driver),
        authReady,
      });
    }

    if (taktProvider === "claude-sdk" && authReady) {
      for (const [alias, label, tier] of [
        ["opus", "Claude Opus (最新)", "high"],
        ["sonnet", "Claude Sonnet (バランス)", "medium"],
        ["haiku", "Claude Haiku (低コスト高速)", "low"],
      ] as const) {
        register({
          taktProvider: "claude-sdk",
          model: alias,
          displayName: label,
          costTier: tier,
          supportsThinking: true,
          source: "Claude別名",
          authReady: true,
        });
      }
    }
  }

  // 3. Custom Pi models from ~/.pi/agent/models.json
  for (const custom of input.piCustomModels) {
    const modelRef = `${custom.provider}/${custom.id}`;
    register({
      taktProvider: "pi",
      model: modelRef,
      displayName: custom.name,
      inputCost: custom.inputCost,
      outputCost: custom.outputCost,
      contextWindow: custom.contextWindow,
      supportsThinking: custom.reasoning,
      source: "Piカスタム",
      authReady: piReady,
    });
  }

  // 4. Full Pi models-store.json (opencode-go, opendesign, openai-codex, opencode, deepseek, anthropic, + extra stores)
  for (const stored of input.piStoreModels ?? []) {
    const modelRef = `${stored.provider}/${stored.id}`;
    const isPrimary =
      PRIMARY_PI_STORE_PROVIDERS.has(stored.provider) || livePiSubProviders.has(stored.provider);
    register({
      taktProvider: "pi",
      model: modelRef,
      displayName: stored.name,
      inputCost: stored.inputCost,
      outputCost: stored.outputCost,
      contextWindow: stored.contextWindow,
      supportsThinking: stored.reasoning,
      source: `Piストア (${stored.provider})`,
      fromExtraStore: !isPrimary,
      authReady: isPrimary && piReady,
    });
  }

  // 5. CommandCode models if present
  for (const cc of input.piCommandCodeModels ?? []) {
    const modelRef = `${cc.provider}/${cc.id}`;
    register({
      taktProvider: "pi",
      model: modelRef,
      displayName: cc.name,
      inputCost: cc.inputCost,
      outputCost: cc.outputCost,
      contextWindow: cc.contextWindow,
      supportsThinking: cc.reasoning,
      source: "CommandCode",
      fromExtraStore: false,
      authReady: piReady,
    });
  }

  // 6. Models already configured in global/project runtime.yaml profiles
  for (const doc of input.runtimeDocs) {
    for (const [profileName, profile] of Object.entries(doc?.provider?.profiles ?? {})) {
      if (!profile.provider || !profile.model) continue;
      const cleanModel = profile.model.replace(/:(off|minimal|low|medium|high|xhigh|max)$/u, "");
      register({
        taktProvider: profile.provider,
        model: cleanModel,
        displayName: cleanModel.includes("/")
          ? cleanModel.slice(cleanModel.indexOf("/") + 1)
          : cleanModel,
        supportsThinking: inferSupportsThinking(profile.provider, cleanModel),
        source: `設定済み (${profileName})`,
        authReady: true,
      });
    }
  }

  const tierRank: Record<TaktCostTier, number> = { low: 0, medium: 1, high: 2 };
  return [...byKey.values()].toSorted(
    (left, right) =>
      Number(right.pinnedInPi) - Number(left.pinnedInPi) ||
      Number(left.fromExtraStore) - Number(right.fromExtraStore) ||
      Number(right.authReady) - Number(left.authReady) ||
      (left.subProvider ?? "").localeCompare(right.subProvider ?? "") ||
      tierRank[left.costTier] - tierRank[right.costTier] ||
      left.model.localeCompare(right.model),
  );
}

/**
 * Derives the host's `~/.takt` absolute path from T3 Code's `keybindingsConfigPath`
 * (e.g. `C:\Users\Keisu\.t3\userdata\keybindings.json` → `C:\Users\Keisu\.takt`).
 */
export function deriveGlobalTaktDirectory(
  keybindingsConfigPath: string | null | undefined,
): string | null {
  if (!keybindingsConfigPath) return null;
  const normalized = keybindingsConfigPath.replace(/\\/g, "/");
  const marker = "/.t3/";
  const index = normalized.lastIndexOf(marker);
  if (index <= 0) return null;
  const home = normalized.slice(0, index);
  const useBackslash =
    keybindingsConfigPath.includes("\\") && !keybindingsConfigPath.startsWith("/");
  return useBackslash ? `${home.replace(/\//g, "\\")}\\.takt` : `${home}/.takt`;
}

export function normalizeHostPathForCompare(value: string): string {
  const trimmed = value.trim().replace(/[\\/]+$/u, "");
  return /^[a-zA-Z]:[\\/]/u.test(trimmed) ? trimmed.replace(/\//g, "\\").toLowerCase() : trimmed;
}

export function isPathInsideRoot(candidate: string, root: string): boolean {
  const normCandidate = normalizeHostPathForCompare(candidate);
  const normRoot = normalizeHostPathForCompare(root);
  if (normCandidate === normRoot) return true;
  const sep = normRoot.includes("\\") ? "\\" : "/";
  return normCandidate.startsWith(`${normRoot}${sep}`);
}
