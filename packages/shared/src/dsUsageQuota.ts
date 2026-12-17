// @effect-diagnostics nodeBuiltinImport:off globalFetch:off globalFetchInEffect:off globalDate:off -- personal custom-ui DS quota reader reads local credential files, the Vela CLI, and provider HTTP endpoints outside the Effect runtime.
/* oxlint-disable t3code/no-global-process-runtime -- host-local DS quota reader runs outside Effect and selects the current machine's credential paths. */
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import type {
  DsUsageBalance,
  DsUsageProvider,
  DsUsageProviderId,
  DsUsageReadInput,
  DsUsageSnapshot,
  DsUsageWindow,
} from "@t3tools/contracts";

const CACHE_TTL_MS = 20_000;
const HTTP_TIMEOUT_MS = 15_000;
const VELA_TIMEOUT_MS = 20_000;
const OPENCODE_USAGE_URL = "https://opencode.ai/zen/go/v1/usage";
const OPENKODO_DEFAULT_BASE_URL = "https://api.openkodo.ai";
const DEEPSEEK_BALANCE_URL = "https://api.deepseek.com/user/balance";
const SAFE_SHELL_ARG = /^[A-Za-z0-9._:/\\ -]+$/;
const SAFE_SHELL_PATH = /^[^&|<>^%!"\r\n]+$/;

interface ProviderBase {
  readonly id: DsUsageProviderId;
  readonly label: string;
  readonly checkedAt: string;
  readonly source?: string;
  readonly plan?: string;
}

type FetchOutcome =
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly status: number | null };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function homeDirectory(env: NodeJS.ProcessEnv): string {
  return env.USERPROFILE?.trim() || env.HOME?.trim() || NodeOS.homedir();
}

async function readJsonFile(filePath: string): Promise<unknown> {
  const text = await readTextFile(filePath);
  if (text === undefined) return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

async function readTextFile(filePath: string): Promise<string | undefined> {
  try {
    return await NodeFSP.readFile(filePath, "utf8");
  } catch {
    return undefined;
  }
}

function parseJsonRecord(text: string | undefined): Record<string, unknown> | undefined {
  if (!text) return undefined;
  try {
    const value: unknown = JSON.parse(text);
    return isRecord(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

function credentialKey(value: unknown): string | undefined {
  if (typeof value === "string") {
    const key = value.trim();
    return key ? key : undefined;
  }
  if (!isRecord(value)) return undefined;
  for (const candidate of [value.key, value.apiKey, value.access]) {
    if (typeof candidate === "string" && candidate.trim()) return candidate.trim();
  }
  return undefined;
}

function pushKey(keys: string[], value: string | undefined): void {
  const normalized = value?.trim();
  if (normalized && !keys.includes(normalized)) keys.push(normalized);
}

async function readPiAuth(env: NodeJS.ProcessEnv): Promise<Record<string, unknown> | undefined> {
  const raw = await readJsonFile(NodePath.join(homeDirectory(env), ".pi", "agent", "auth.json"));
  return isRecord(raw) ? raw : undefined;
}

function appDataDirectories(env: NodeJS.ProcessEnv, platform: NodeJS.Platform): string[] {
  const home = homeDirectory(env);
  if (platform === "darwin") return [NodePath.join(home, "Library", "Application Support")];
  if (platform === "win32") {
    return [env.APPDATA?.trim() || NodePath.join(home, "AppData", "Roaming")];
  }
  return [env.XDG_CONFIG_HOME?.trim() || NodePath.join(home, ".config")];
}

function openKodoConfigDirectories(env: NodeJS.ProcessEnv, platform: NodeJS.Platform): string[] {
  const home = homeDirectory(env);
  const directories: string[] = [];
  if (platform === "darwin") {
    directories.push(NodePath.join(home, "Library", "Application Support", "openkodo"));
  } else if (platform === "win32") {
    directories.push(
      NodePath.join(env.APPDATA?.trim() || NodePath.join(home, "AppData", "Roaming"), "openkodo"),
    );
  } else {
    directories.push(
      NodePath.join(env.XDG_CONFIG_HOME?.trim() || NodePath.join(home, ".config"), "openkodo"),
    );
  }
  directories.push(NodePath.join(home, ".config", "openkodo"));
  return [...new Set(directories)];
}

function openCodeDataDirectories(env: NodeJS.ProcessEnv, platform: NodeJS.Platform): string[] {
  const home = homeDirectory(env);
  const roots: string[] = [];
  const xdgDataHome = env.XDG_DATA_HOME?.trim();
  if (xdgDataHome) roots.push(xdgDataHome);
  roots.push(NodePath.join(home, ".local", "share"));
  if (platform === "darwin") roots.push(NodePath.join(home, "Library", "Application Support"));
  return [...new Set(roots.map((root) => NodePath.join(root, "opencode")))];
}

/** Reads literal or `env:`-referenced keys from DeepSeek Harness's credentials file. */
async function readDshRefs(env: NodeJS.ProcessEnv): Promise<Record<string, string>> {
  const dshHome = env.DSH_HOME?.trim() || NodePath.join(homeDirectory(env), ".dsh");
  const contents = await readTextFile(NodePath.join(dshHome, ".credentials.yaml"));
  if (!contents) return {};
  const refs: Record<string, string> = {};
  let inRefs = false;
  for (const rawLine of contents.split(/\r?\n/)) {
    const line = rawLine.trimEnd();
    if (!line.trim() || line.trim().startsWith("#")) continue;
    if (/^refs:\s*$/.test(line)) {
      inRefs = true;
      continue;
    }
    if (inRefs && /^\S/.test(line)) inRefs = false;
    if (!inRefs) continue;
    const match = /^\s{2,}([A-Za-z0-9_]+):\s*(.+?)\s*$/.exec(line);
    if (!match) continue;
    const name = match[1];
    let value = (match[2] ?? "").trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    const envRef =
      /^env:([A-Za-z_][A-Za-z0-9_]*)$/.exec(value) ??
      /^\$\{([A-Za-z_][A-Za-z0-9_]*)\}$/.exec(value);
    if (envRef?.[1]) value = env[envRef[1]]?.trim() || "";
    if (name && value && !value.includes("://")) refs[name] = value;
  }
  return refs;
}

function errorProvider(base: ProviderBase, error: string): DsUsageProvider {
  return { ...base, status: "error", windows: [], balances: [], error };
}

function validIsoDate(value: unknown): string | undefined {
  if (typeof value !== "string" || !value.trim()) return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value * 10) / 10));
}

function creditNumber(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) return value;
  if (typeof value !== "string" || !/^\d+$/.test(value.trim())) return undefined;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : undefined;
}

function durationKind(seconds: number): DsUsageWindow["kind"] {
  if (seconds <= 6 * 60 * 60) return "session";
  if (seconds === 7 * 24 * 60 * 60) return "weekly";
  if (seconds >= 28 * 24 * 60 * 60) return "monthly";
  return "other";
}

function durationLabel(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "利用枠";
  if (seconds === 5 * 60 * 60) return "5h";
  if (seconds === 7 * 24 * 60 * 60) return "Week";
  if (seconds >= 28 * 24 * 60 * 60) return "Month";
  if (seconds < 24 * 60 * 60 && seconds % 3600 === 0) return `${seconds / 3600}h`;
  if (seconds % 86400 === 0) return `${seconds / 86400}d`;
  return `${Math.round(seconds / 3600)}h`;
}

function moneyString(value: unknown): string | undefined {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return undefined;
}

function redactSecrets(text: string): string {
  return text
    .replace(/\b(?:sk-[A-Za-z0-9_-]{4,}|oc_sk_[A-Za-z0-9_-]+)\b/g, "sk-***")
    .replace(/\s+/g, " ")
    .trim();
}

function describeError(error: unknown): string {
  if (typeof error === "object" && error !== null) {
    const candidate = error as {
      readonly stderr?: unknown;
      readonly message?: unknown;
    };
    const detail = redactSecrets(
      (typeof candidate.stderr === "string" ? candidate.stderr : "") ||
        (typeof candidate.message === "string" ? candidate.message : ""),
    );
    if (detail) return detail.length > 240 ? `${detail.slice(0, 237)}...` : detail;
  }
  return "不明なエラー";
}

/** Maps `vela billing preflight --format json` output to the DS usage contract. */
export function parseOpenDesignPreflight(text: string, checkedAt: string): DsUsageProvider {
  const base: ProviderBase = {
    id: "opendesign",
    label: "OpenDesign",
    checkedAt,
    source: "Vela billing preflight",
  };
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return errorProvider(base, "OpenDesign の応答を解析できませんでした。");
  }
  if (!isRecord(data)) return errorProvider(base, "OpenDesign の応答が不正です。");

  const codingPlan = isRecord(data.codingPlan) ? data.codingPlan : undefined;
  const windows: DsUsageWindow[] = [];
  const seenIds = new Set<string>();
  if (codingPlan && Array.isArray(codingPlan.windows)) {
    codingPlan.windows.forEach((entry, index) => {
      if (!isRecord(entry)) return;
      const durationSeconds =
        typeof entry.durationSeconds === "number" && entry.durationSeconds > 0
          ? entry.durationSeconds
          : undefined;
      const used = creditNumber(entry.usedCredits);
      const limit = creditNumber(entry.limitCredits);
      if (
        durationSeconds === undefined ||
        used === undefined ||
        limit === undefined ||
        limit <= 0
      ) {
        return;
      }
      const remaining = creditNumber(entry.remainingCredits) ?? Math.max(0, limit - used);
      const policyId =
        typeof entry.policyId === "string" && entry.policyId.trim()
          ? entry.policyId.trim()
          : undefined;
      const id =
        policyId && !seenIds.has(policyId) ? policyId : `open-design-${durationSeconds}-${index}`;
      seenIds.add(id);
      const resetsAt = validIsoDate(entry.resetsAt);
      windows.push({
        id,
        kind: durationKind(durationSeconds),
        label: durationLabel(durationSeconds),
        usedPercent: clampPercent((used / limit) * 100),
        usedAmount: used,
        limitAmount: limit,
        remainingAmount: remaining,
        amountUnit: "credits",
        ...(resetsAt ? { resetsAt } : {}),
      });
    });
  }

  const balances: DsUsageBalance[] = [];
  if (typeof data.balanceUsd === "string" && data.balanceUsd.trim()) {
    balances.push({ label: "残高", amount: data.balanceUsd.trim(), currency: "USD" });
  }
  const tier =
    typeof codingPlan?.tier === "string" && codingPlan.tier.trim()
      ? codingPlan.tier.trim()
      : undefined;
  const plan = tier ? `${tier.charAt(0).toUpperCase()}${tier.slice(1)}` : undefined;
  const eligible = typeof codingPlan?.eligible === "boolean" ? codingPlan.eligible : undefined;
  const withPlan = { ...base, ...(plan ? { plan } : {}) };
  if (windows.length === 0 && balances.length === 0) {
    return {
      ...errorProvider(withPlan, "OpenDesign の利用枠を取得できませんでした。"),
      ...(eligible !== undefined ? { available: eligible } : {}),
    };
  }
  return {
    ...withPlan,
    status: "ok",
    ...(eligible !== undefined ? { available: eligible } : {}),
    windows,
    balances,
  };
}

function finiteNonNegativeNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

function microsToUsd(micros: number): number {
  return Math.round(micros) / 1_000_000;
}

function isoAfter(iso: string | undefined, deltaMs: number): string | undefined {
  if (!iso) return undefined;
  const base = Date.parse(iso);
  return Number.isFinite(base) ? new Date(base + deltaMs).toISOString() : undefined;
}

function openKodoWindow(input: {
  readonly id: string;
  readonly kind: DsUsageWindow["kind"];
  readonly label: string;
  readonly usedMicros: number;
  readonly limitMicros: number;
  readonly resetsAt?: string | undefined;
}): DsUsageWindow | undefined {
  if (input.limitMicros <= 0) return undefined;
  const usedMicros = Math.max(0, input.usedMicros);
  const remainingMicros = Math.max(0, input.limitMicros - usedMicros);
  return {
    id: input.id,
    kind: input.kind,
    label: input.label,
    usedPercent: clampPercent((usedMicros / input.limitMicros) * 100),
    usedAmount: microsToUsd(usedMicros),
    limitAmount: microsToUsd(input.limitMicros),
    remainingAmount: microsToUsd(remainingMicros),
    amountUnit: "USD",
    ...(input.resetsAt ? { resetsAt: input.resetsAt } : {}),
  };
}

/** Maps `GET https://api.openkodo.ai/api/plugin/usage` output to the DS usage contract. */
export function parseOpenKodoUsage(text: string, checkedAt: string): DsUsageProvider {
  const base: ProviderBase = {
    id: "openkodo",
    label: "OpenKodo",
    checkedAt,
    source: "api.openkodo.ai usage API",
  };
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return errorProvider(base, "OpenKodo の応答を解析できませんでした。");
  }
  if (!isRecord(data)) return errorProvider(base, "OpenKodo の応答が不正です。");

  const windows: DsUsageWindow[] = [];
  const included = finiteNonNegativeNumber(data.credits_included_micros);
  const remaining = finiteNonNegativeNumber(data.credits_remaining_micros);
  if (included !== undefined && included > 0) {
    const monthly = openKodoWindow({
      id: "monthly",
      kind: "monthly",
      label: "Month",
      usedMicros: remaining !== undefined ? Math.max(0, included - remaining) : 0,
      limitMicros: included,
      resetsAt: validIsoDate(data.period_end),
    });
    if (monthly) windows.push(monthly);
  }

  const per5h = finiteNonNegativeNumber(data.credits_per_5h_micros);
  const cost5h = finiteNonNegativeNumber(data.cost_5h_micros);
  if (per5h !== undefined && cost5h !== undefined) {
    const fiveHours = openKodoWindow({
      id: "window-5h",
      kind: "session",
      label: "5h",
      usedMicros: cost5h,
      limitMicros: per5h,
      resetsAt:
        validIsoDate(data.resets_5h_at) ??
        isoAfter(validIsoDate(data.oldest_5h), 5 * 60 * 60 * 1000),
    });
    if (fiveHours) windows.push(fiveHours);
  }

  const perWeek = finiteNonNegativeNumber(data.credits_per_week_micros);
  const cost7d = finiteNonNegativeNumber(data.cost_7d_micros);
  if (perWeek !== undefined && cost7d !== undefined) {
    const weekly = openKodoWindow({
      id: "window-7d",
      kind: "weekly",
      label: "Week",
      usedMicros: cost7d,
      limitMicros: perWeek,
      resetsAt:
        validIsoDate(data.resets_7d_at) ??
        isoAfter(validIsoDate(data.oldest_7d), 7 * 24 * 60 * 60 * 1000),
    });
    if (weekly) windows.push(weekly);
  }

  if (windows.length === 0) {
    return errorProvider(base, "OpenKodo の利用枠を取得できませんでした。");
  }
  const plan =
    typeof data.plan === "string" && data.plan.trim()
      ? data.plan.trim()
      : typeof data.plan_code === "string" && data.plan_code.trim()
        ? `${data.plan_code.trim().charAt(0).toUpperCase()}${data.plan_code.trim().slice(1)}`
        : undefined;
  return {
    ...base,
    ...(plan ? { plan } : {}),
    status: "ok",
    available: true,
    windows,
    balances: [],
  };
}

/** Maps `GET https://opencode.ai/zen/go/v1/usage` output to the DS usage contract. */
export function parseOpenCodeUsage(text: string, checkedAt: string): DsUsageProvider {
  const base: ProviderBase = {
    id: "opencode",
    label: "OpenCode",
    checkedAt,
    source: "opencode.ai usage API",
    plan: "Go",
  };
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return errorProvider(base, "OpenCode の応答を解析できませんでした。");
  }
  const usage = isRecord(data) && isRecord(data.usage) ? data.usage : undefined;
  if (!usage) return errorProvider(base, "OpenCode の利用枠を取得できませんでした。");

  const specs = [
    ["rolling", "session", "5h"],
    ["weekly", "weekly", "Week"],
    ["monthly", "monthly", "Month"],
  ] as const;
  const windows: DsUsageWindow[] = [];
  for (const [key, kind, label] of specs) {
    const meter = usage[key];
    if (!isRecord(meter)) continue;
    const percent =
      typeof meter.percent === "number" && Number.isFinite(meter.percent)
        ? meter.percent
        : undefined;
    if (percent === undefined) continue;
    const resetsAt = validIsoDate(meter.resetsAt);
    const status =
      typeof meter.status === "string" && meter.status.trim() ? meter.status.trim() : undefined;
    windows.push({
      id: key,
      kind,
      label,
      usedPercent: clampPercent(percent),
      ...(resetsAt ? { resetsAt } : {}),
      ...(status ? { status } : {}),
    });
  }
  if (windows.length === 0) {
    return errorProvider(base, "OpenCode の利用枠を取得できませんでした。");
  }
  return { ...base, status: "ok", available: true, windows, balances: [] };
}

/** Maps `GET https://api.deepseek.com/user/balance` output to the DS usage contract. */
export function parseDeepSeekBalance(text: string, checkedAt: string): DsUsageProvider {
  const base: ProviderBase = {
    id: "deepseek",
    label: "DeepSeek 公式 API",
    checkedAt,
    source: "api.deepseek.com",
    plan: "API",
  };
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return errorProvider(base, "DeepSeek の応答を解析できませんでした。");
  }
  if (!isRecord(data)) return errorProvider(base, "DeepSeek の応答が不正です。");

  const infos = Array.isArray(data.balance_infos) ? data.balance_infos : [];
  const balances: DsUsageBalance[] = [];
  for (const info of infos) {
    if (!isRecord(info)) continue;
    const currency = typeof info.currency === "string" ? info.currency.trim().toUpperCase() : "";
    const total = moneyString(info.total_balance);
    if (!currency || total === undefined) continue;
    balances.push({ label: "残高", amount: total, currency });
    const granted = moneyString(info.granted_balance);
    if (granted !== undefined) balances.push({ label: "付与", amount: granted, currency });
    const toppedUp = moneyString(info.topped_up_balance);
    if (toppedUp !== undefined) {
      balances.push({ label: "チャージ", amount: toppedUp, currency });
    }
  }
  if (balances.length === 0) {
    return errorProvider(base, "DeepSeek の残高情報を取得できませんでした。");
  }
  const available = typeof data.is_available === "boolean" ? data.is_available : undefined;
  return {
    ...base,
    status: "ok",
    ...(available !== undefined ? { available } : {}),
    windows: [],
    balances,
  };
}

async function fetchText(url: string, apiKey: string): Promise<FetchOutcome> {
  try {
    const response = await fetch(url, {
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: "application/json",
        "User-Agent": "t3code-ds-usage",
      },
      signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
    });
    const text = await response.text();
    if (!response.ok) return { ok: false, status: response.status };
    return { ok: true, text };
  } catch {
    return { ok: false, status: null };
  }
}

function storedOpenCodeCredentialKey(value: unknown): string | undefined {
  if (!isRecord(value)) return undefined;
  if (value.type !== "key" && value.type !== "api" && value.type !== "api_key") return undefined;
  const key = credentialKey(value.key);
  if (!key) return undefined;
  const metadata = isRecord(value.metadata) ? value.metadata : undefined;
  const server = typeof metadata?.server === "string" ? metadata.server : undefined;
  if (server) {
    try {
      const url = new URL(server);
      if (`${url.origin}${url.pathname.replace(/\/+$/, "")}` !== "https://opencode.ai/console") {
        return undefined;
      }
    } catch {
      return undefined;
    }
  }
  return key;
}

async function readStoredOpenCodeDbKeys(
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
): Promise<string[]> {
  const databaseName = env.OPENCODE_DB?.trim() || "opencode.db";
  if (env.OPENCODE_AUTH_CONTENT || databaseName === ":memory:") return [];
  const keys: string[] = [];
  for (const dataDirectory of openCodeDataDirectories(env, platform)) {
    const databasePath = NodePath.isAbsolute(databaseName)
      ? databaseName
      : NodePath.join(dataDirectory, databaseName);
    if (!isFile(databasePath)) continue;
    try {
      const sqlite = await import("node:sqlite");
      const database = new sqlite.DatabaseSync(databasePath, { readOnly: true });
      try {
        database.exec("PRAGMA busy_timeout = 100");
        const statement = database.prepare(
          "SELECT value FROM credential WHERE integration_id = ? AND active IS NOT 0 ORDER BY active DESC, time_created DESC, id DESC LIMIT 1",
        );
        for (const integrationId of ["opencode", "opencode-go"]) {
          const row = statement.get(integrationId);
          const rawValue = isRecord(row) ? row.value : undefined;
          let parsed: unknown = rawValue;
          if (typeof rawValue === "string") {
            try {
              parsed = JSON.parse(rawValue);
            } catch {
              parsed = undefined;
            }
          }
          pushKey(keys, storedOpenCodeCredentialKey(parsed));
        }
      } finally {
        database.close();
      }
    } catch {
      // Older OpenCode builds have no credential table, or the database is locked.
    }
  }
  return keys;
}

export async function loadOpenCodeKeys(
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform = NodeOS.platform(),
): Promise<string[]> {
  const keys: string[] = [];
  pushKey(keys, env.OPENCODE_API_KEY);
  pushKey(keys, env.OPENCODE_GO_API_KEY);
  const envAuth = parseJsonRecord(env.OPENCODE_AUTH_CONTENT);
  if (envAuth) {
    pushKey(keys, credentialKey(envAuth["opencode-go"]));
    pushKey(keys, credentialKey(envAuth.opencode));
  }
  for (const dataDirectory of openCodeDataDirectories(env, platform)) {
    const auth = await readJsonFile(NodePath.join(dataDirectory, "auth.json"));
    if (!isRecord(auth)) continue;
    pushKey(keys, credentialKey(auth["opencode-go"]));
    pushKey(keys, credentialKey(auth.opencode));
  }
  const piAuth = await readPiAuth(env);
  if (piAuth) {
    pushKey(keys, credentialKey(piAuth["opencode-go"]));
    pushKey(keys, credentialKey(piAuth.opencode));
  }
  const dshRefs = await readDshRefs(env);
  pushKey(keys, dshRefs.OPENCODE_GO_API_KEY);
  pushKey(keys, dshRefs.OPENCODE_API_KEY);
  for (const key of await readStoredOpenCodeDbKeys(env, platform)) {
    pushKey(keys, key);
  }
  return keys;
}

async function readOpenCodeProvider(
  env: NodeJS.ProcessEnv,
  checkedAt: string,
  platform: NodeJS.Platform,
): Promise<DsUsageProvider> {
  const base: ProviderBase = {
    id: "opencode",
    label: "OpenCode",
    checkedAt,
    source: "opencode.ai/zen/go/v1/usage",
    plan: "Go",
  };
  const keys = await loadOpenCodeKeys(env, platform);
  if (keys.length === 0) {
    return errorProvider(
      base,
      "OpenCode の API キーが見つかりません（OPENCODE_API_KEY / OpenCode・Pi・DSH の認証ファイル）。",
    );
  }
  let sawForbidden = false;
  let sawUnauthorized = false;
  let sawNetworkError = false;
  for (const key of keys) {
    const outcome = await fetchText(OPENCODE_USAGE_URL, key);
    if (outcome.ok) return parseOpenCodeUsage(outcome.text, checkedAt);
    if (outcome.status === 403) {
      sawForbidden = true;
      continue;
    }
    if (outcome.status === 401) {
      sawUnauthorized = true;
      continue;
    }
    if (outcome.status === null) {
      sawNetworkError = true;
      continue;
    }
    return errorProvider(
      base,
      `OpenCode の使用量を取得できませんでした（HTTP ${outcome.status}）。`,
    );
  }
  if (sawForbidden) {
    return errorProvider(
      base,
      "OpenCode Go がこのアカウントでは有効になっていません（HTTP 403）。",
    );
  }
  if (sawUnauthorized) {
    return errorProvider(base, "OpenCode の API キーが認証されませんでした（HTTP 401）。");
  }
  if (sawNetworkError) {
    return errorProvider(base, "OpenCode の使用量を取得できませんでした（ネットワークエラー）。");
  }
  return errorProvider(base, "OpenCode の使用量を取得できませんでした。");
}

interface OpenKodoCliConfig {
  readonly apiKey?: string;
  readonly baseUrl?: string;
}

async function readOpenKodoCliConfig(
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
): Promise<OpenKodoCliConfig> {
  for (const directory of openKodoConfigDirectories(env, platform)) {
    const raw = await readJsonFile(NodePath.join(directory, "config.json"));
    if (!isRecord(raw)) continue;
    const apiKey =
      typeof raw.api_key === "string" && raw.api_key.trim() ? raw.api_key.trim() : undefined;
    let baseUrl =
      typeof raw.base_url === "string" && raw.base_url.trim() ? raw.base_url.trim() : undefined;
    if (baseUrl && /openkodo\.dev/i.test(baseUrl)) {
      baseUrl = baseUrl.replace(/openkodo\.dev/gi, "openkodo.ai");
    }
    if (apiKey || baseUrl) {
      return {
        ...(apiKey ? { apiKey } : {}),
        ...(baseUrl ? { baseUrl } : {}),
      };
    }
  }
  return {};
}

export async function loadOpenKodoKeys(
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform = NodeOS.platform(),
): Promise<string[]> {
  const keys: string[] = [];
  pushKey(keys, env.OPENKODO_API_KEY);
  const cliConfig = await readOpenKodoCliConfig(env, platform);
  pushKey(keys, cliConfig.apiKey);
  const piAuth = await readPiAuth(env);
  if (piAuth) pushKey(keys, credentialKey(piAuth.openkodo));
  const dshRefs = await readDshRefs(env);
  pushKey(keys, dshRefs.OPENKODO_API_KEY);
  return keys;
}

async function readOpenKodoProvider(
  env: NodeJS.ProcessEnv,
  checkedAt: string,
  platform: NodeJS.Platform,
): Promise<DsUsageProvider> {
  const base: ProviderBase = {
    id: "openkodo",
    label: "OpenKodo",
    checkedAt,
    source: "api.openkodo.ai /api/plugin/usage",
  };
  const cliConfig = await readOpenKodoCliConfig(env, platform);
  const configuredBaseUrl =
    env.OPENKODO_BASE_URL?.trim() || cliConfig.baseUrl || OPENKODO_DEFAULT_BASE_URL;
  const endpoint = `${configuredBaseUrl.replace(/\/+$/, "")}/api/plugin/usage`;
  const keys = await loadOpenKodoKeys(env, platform);
  if (keys.length === 0) {
    return errorProvider(
      base,
      "OpenKodo の API キーが見つかりません（OPENKODO_API_KEY / ~/.pi/agent/auth.json / DSH / ok auth login）。",
    );
  }
  let sawAuthError = false;
  let sawNetworkError = false;
  for (const key of keys) {
    const outcome = await fetchText(endpoint, key);
    if (outcome.ok) return parseOpenKodoUsage(outcome.text, checkedAt);
    if (outcome.status === 401 || outcome.status === 403) {
      sawAuthError = true;
      continue;
    }
    if (outcome.status === null) {
      sawNetworkError = true;
      continue;
    }
    return errorProvider(
      base,
      `OpenKodo の使用量を取得できませんでした（HTTP ${outcome.status}）。`,
    );
  }
  if (sawAuthError) {
    return errorProvider(base, "OpenKodo の API キーが認証されませんでした。");
  }
  if (sawNetworkError) {
    return errorProvider(base, "OpenKodo の使用量を取得できませんでした（ネットワークエラー）。");
  }
  return errorProvider(base, "OpenKodo の使用量を取得できませんでした。");
}

export async function loadDeepSeekKeys(env: NodeJS.ProcessEnv): Promise<string[]> {
  const keys: string[] = [];
  pushKey(keys, env.DEEPSEEK_API_KEY);
  const piAuth = await readPiAuth(env);
  if (piAuth) pushKey(keys, credentialKey(piAuth.deepseek));
  const dshRefs = await readDshRefs(env);
  pushKey(keys, dshRefs.DEEPSEEK_API_KEY);
  return keys;
}

async function readDeepSeekProvider(
  env: NodeJS.ProcessEnv,
  checkedAt: string,
  _platform: NodeJS.Platform,
): Promise<DsUsageProvider> {
  const base: ProviderBase = {
    id: "deepseek",
    label: "DeepSeek 公式 API",
    checkedAt,
    source: "api.deepseek.com/user/balance",
    plan: "API",
  };
  const keys = await loadDeepSeekKeys(env);
  if (keys.length === 0) {
    return errorProvider(
      base,
      "DeepSeek の API キーが見つかりません（DEEPSEEK_API_KEY / Pi・DSH の認証ファイル）。",
    );
  }
  let sawAuthError = false;
  let sawNetworkError = false;
  for (const key of keys) {
    const outcome = await fetchText(DEEPSEEK_BALANCE_URL, key);
    if (outcome.ok) return parseDeepSeekBalance(outcome.text, checkedAt);
    if (outcome.status === 401 || outcome.status === 403) {
      sawAuthError = true;
      continue;
    }
    if (outcome.status === null) {
      sawNetworkError = true;
      continue;
    }
    return errorProvider(base, `DeepSeek の残高を取得できませんでした（HTTP ${outcome.status}）。`);
  }
  if (sawAuthError) {
    return errorProvider(base, "DeepSeek の API キーが認証されませんでした。");
  }
  if (sawNetworkError) {
    return errorProvider(base, "DeepSeek の残高を取得できませんでした（ネットワークエラー）。");
  }
  return errorProvider(base, "DeepSeek の残高を取得できませんでした。");
}

function openDesignAppConfigCandidates(
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
): string[] {
  const names = ["Open Design", "Open Design Prerelease", "OpenDesign"];
  const candidates: string[] = [];
  for (const base of appDataDirectories(env, platform)) {
    for (const name of names) {
      candidates.push(NodePath.join(base, name, "data", "app-config.json"));
      candidates.push(
        NodePath.join(base, name, "namespaces", "default", "data", "app-config.json"),
      );
    }
  }
  return candidates;
}

function parseWorkspaceListJson(text: string): string | undefined {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!isRecord(data) || !Array.isArray(data.items)) return undefined;
  const active = data.items.filter(
    (item): item is Record<string, unknown> =>
      isRecord(item) &&
      typeof item.workspaceId === "string" &&
      item.workspaceId.trim().length > 0 &&
      item.memberStatus === "active" &&
      item.lifecycleState === "active",
  );
  const personal = active.find((item) => item.workspaceType === "personal");
  const chosen = personal ?? active[0];
  return chosen && typeof chosen.workspaceId === "string" ? chosen.workspaceId.trim() : undefined;
}

async function loadOpenDesignWorkspaceIdFromAmr(
  env: NodeJS.ProcessEnv,
): Promise<string | undefined> {
  const config = await readJsonFile(NodePath.join(homeDirectory(env), ".amr", "config.json"));
  if (!isRecord(config) || !isRecord(config.profiles)) return undefined;
  const profileName = env.VELA_PROFILE?.trim() || "prod";
  const profile = config.profiles[profileName];
  if (!isRecord(profile)) return undefined;
  const controlKey = credentialKey(profile.controlKey);
  if (!controlKey) return undefined;
  let baseUrl = env.VELA_API_URL?.trim() || "https://amr-api.open-design.ai";
  if (typeof profile.apiUrl === "string" && profile.apiUrl.trim()) {
    baseUrl = profile.apiUrl.trim();
  }
  baseUrl = baseUrl.replace(/\/+$/, "");
  try {
    const response = await fetch(`${baseUrl}/api/v1/workspaces`, {
      headers: { Authorization: `Bearer ${controlKey}`, Accept: "application/json" },
      signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
    });
    if (!response.ok) return undefined;
    return parseWorkspaceListJson(await response.text());
  } catch {
    return undefined;
  }
}

export async function readOpenDesignWorkspaceId(
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform = NodeOS.platform(),
): Promise<string | undefined> {
  const fromEnv = env.OPENDESIGN_WORKSPACE_ID?.trim();
  if (fromEnv) return fromEnv;
  const fromPi = await readJsonFile(
    NodePath.join(homeDirectory(env), ".pi", "agent", "opendesign-workspace.json"),
  );
  if (isRecord(fromPi) && typeof fromPi.workspaceId === "string" && fromPi.workspaceId.trim()) {
    return fromPi.workspaceId.trim();
  }
  for (const candidate of openDesignAppConfigCandidates(env, platform)) {
    const raw = await readJsonFile(candidate);
    if (!isRecord(raw)) continue;
    const orbitScope =
      isRecord(raw.orbit) && isRecord(raw.orbit.workspaceScope)
        ? raw.orbit.workspaceScope
        : undefined;
    const directScope = isRecord(raw.workspaceScope) ? raw.workspaceScope : undefined;
    const workspaceId = orbitScope?.workspaceId ?? directScope?.workspaceId;
    if (typeof workspaceId === "string" && workspaceId.trim()) return workspaceId.trim();
  }
  return loadOpenDesignWorkspaceIdFromAmr(env);
}

export interface VelaLaunch {
  readonly kind: "node" | "direct" | "windowsShim" | "powershell";
  readonly command: string;
}

function isFile(filePath: string): boolean {
  try {
    return NodeFS.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function pathExecutableCandidates(env: NodeJS.ProcessEnv, names: readonly string[]): string[] {
  const pathValue = env.PATH ?? env.Path ?? "";
  const delimiter = NodePath.delimiter;
  const dirs = pathValue
    .split(delimiter)
    .map((dir) => dir.trim().replace(/^"|"$/g, ""))
    .filter(Boolean);
  return dirs.flatMap((dir) => names.map((name) => NodePath.join(dir, name)));
}

function isNodeScriptFile(filePath: string): boolean {
  try {
    const descriptor = NodeFS.openSync(filePath, "r");
    try {
      const buffer = Buffer.alloc(64);
      const bytesRead = NodeFS.readSync(descriptor, buffer, 0, buffer.length, 0);
      const firstLine = buffer.subarray(0, bytesRead).toString("utf8").split(/\r?\n/, 1)[0] ?? "";
      return /^#!.*\bnode(?:js)?\b/.test(firstLine);
    } finally {
      NodeFS.closeSync(descriptor);
    }
  } catch {
    return false;
  }
}

function isNodeExtension(filePath: string): boolean {
  return /\.(?:c|m)?js$/i.test(filePath);
}

function classifyVelaExecutable(filePath: string): VelaLaunch["kind"] {
  const lower = filePath.toLowerCase();
  if (lower.endsWith(".ps1")) return "powershell";
  if (lower.endsWith(".cmd") || lower.endsWith(".bat")) return "windowsShim";
  if (isNodeExtension(filePath)) return "node";
  try {
    const realPath = NodeFS.realpathSync(filePath);
    if (isNodeExtension(realPath)) return "node";
    if (isNodeScriptFile(realPath)) return "node";
  } catch {
    // Fall back to inspecting the path itself.
  }
  return "direct";
}

function uniquePaths(values: readonly string[]): string[] {
  return [...new Set(values.filter((value) => value.length > 0))];
}

function windowsVelaCandidates(env: NodeJS.ProcessEnv, home: string): string[] {
  const appData = env.APPDATA?.trim() || NodePath.join(home, "AppData", "Roaming");
  const appDataNpm = NodePath.join(appData, "npm");
  const npmPrefix = env.NPM_CONFIG_PREFIX?.trim();
  return uniquePaths([
    ...pathExecutableCandidates(env, ["vela.cmd", "vela.exe", "vela.bat", "vela.ps1"]),
    ...(npmPrefix ? pathExecutableCandidates({ PATH: npmPrefix }, ["vela.cmd"]) : []),
    NodePath.join(appDataNpm, "node_modules", "@powerformer", "vela-cli", "bin", "vela.cjs"),
    NodePath.join(appDataNpm, "vela.cmd"),
    ...(npmPrefix
      ? [NodePath.join(npmPrefix, "node_modules", "@powerformer", "vela-cli", "bin", "vela.cjs")]
      : []),
  ]);
}

function unixVelaCandidates(
  env: NodeJS.ProcessEnv,
  home: string,
  platform: NodeJS.Platform,
): string[] {
  const npmPrefix = env.NPM_CONFIG_PREFIX?.trim();
  const executableDirectories = uniquePaths([
    ...(env.PATH ?? env.Path ?? "")
      .split(NodePath.delimiter)
      .map((dir) => dir.trim().replace(/^"|"$/g, ""))
      .filter(Boolean),
    NodePath.join(home, ".npm-global", "bin"),
    NodePath.join(home, ".local", "bin"),
    NodePath.join(home, "bin"),
    NodePath.join(home, ".local", "share", "mise", "shims"),
    NodePath.join(home, ".asdf", "shims"),
    NodePath.join(home, ".bun", "bin"),
    NodePath.join(home, ".volta", "bin"),
    ...(npmPrefix ? [NodePath.join(npmPrefix, "bin")] : []),
  ]);
  const moduleRoots = uniquePaths([
    ...(npmPrefix ? [NodePath.join(npmPrefix, "lib", "node_modules")] : []),
    NodePath.join(home, ".npm-global", "lib", "node_modules"),
    NodePath.join(home, ".local", "lib", "node_modules"),
    NodePath.join(NodePath.dirname(process.execPath), "..", "lib", "node_modules"),
    NodePath.join(NodePath.dirname(process.execPath), "node_modules"),
  ]);
  const systemExecutableDirectories =
    platform === "darwin"
      ? ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"]
      : ["/usr/local/bin", "/usr/bin"];
  const systemModuleRoots =
    platform === "darwin"
      ? ["/opt/homebrew/lib/node_modules", "/usr/local/lib/node_modules"]
      : ["/usr/local/lib/node_modules"];
  return uniquePaths([
    ...executableDirectories.map((directory) => NodePath.join(directory, "vela")),
    ...moduleRoots.map((root) =>
      NodePath.join(root, "@powerformer", "vela-cli", "bin", "vela.cjs"),
    ),
    ...systemExecutableDirectories.map((directory) => NodePath.join(directory, "vela")),
    ...systemModuleRoots.map((root) =>
      NodePath.join(root, "@powerformer", "vela-cli", "bin", "vela.cjs"),
    ),
  ]);
}

export function resolveVelaLaunch(
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform = NodeOS.platform(),
): VelaLaunch | undefined {
  const configured = (env.OPENDESIGN_VELA_BIN ?? env.VELA_BIN ?? "").trim();
  if (configured) {
    const hasPathOrExt = /[\\/]/.test(configured) || NodePath.extname(configured).length > 0;
    const kind =
      !hasPathOrExt && platform === "win32" ? "windowsShim" : classifyVelaExecutable(configured);
    return { kind, command: configured };
  }
  const home = homeDirectory(env);
  const candidates =
    platform === "win32"
      ? windowsVelaCandidates(env, home)
      : unixVelaCandidates(env, home, platform);
  for (const candidate of candidates) {
    if (isFile(candidate)) {
      return { kind: classifyVelaExecutable(candidate), command: candidate };
    }
  }
  return undefined;
}

function quoteWindowsArg(value: string): string {
  const escaped = value.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, "$1$1");
  return `"${escaped}"`;
}

function runExecFile(
  file: string,
  args: readonly string[],
  env: NodeJS.ProcessEnv,
  timeoutMs: number,
): Promise<string> {
  return new Promise((resolve, reject) => {
    NodeChildProcess.execFile(
      file,
      [...args],
      {
        env,
        timeout: timeoutMs,
        maxBuffer: 4 * 1024 * 1024,
        windowsHide: true,
        encoding: "utf8",
      },
      (error, stdout, stderr) => {
        if (error) {
          (error as Error & { stderr?: string }).stderr = typeof stderr === "string" ? stderr : "";
          reject(error);
          return;
        }
        resolve(typeof stdout === "string" ? stdout : "");
      },
    );
  });
}

function runWindowsShim(
  commandLine: string,
  env: NodeJS.ProcessEnv,
  timeoutMs: number,
): Promise<string> {
  return new Promise((resolve, reject) => {
    NodeChildProcess.exec(
      commandLine,
      {
        env,
        timeout: timeoutMs,
        maxBuffer: 4 * 1024 * 1024,
        windowsHide: true,
        encoding: "utf8",
        shell: env.ComSpec?.trim() || "cmd.exe",
      },
      (error, stdout, stderr) => {
        if (error) {
          (error as Error & { stderr?: string }).stderr = typeof stderr === "string" ? stderr : "";
          reject(error);
          return;
        }
        resolve(typeof stdout === "string" ? stdout : "");
      },
    );
  });
}

async function runVela(
  args: readonly string[],
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
): Promise<string> {
  const launch = resolveVelaLaunch(env, platform);
  if (!launch) {
    throw new Error(
      "Vela CLI が見つかりません。`npm install -g @powerformer/vela-cli` でインストールしてください。",
    );
  }
  if (!SAFE_SHELL_PATH.test(launch.command) || !args.every((arg) => SAFE_SHELL_ARG.test(arg))) {
    throw new Error("Vela の実行パスまたは引数に使用できない文字が含まれています。");
  }
  if (launch.kind === "node") {
    return runExecFile(
      process.execPath,
      [launch.command, ...args],
      { ...env, ELECTRON_RUN_AS_NODE: "1" },
      VELA_TIMEOUT_MS,
    );
  }
  if (launch.kind === "windowsShim") {
    const commandLine = [launch.command, ...args].map(quoteWindowsArg).join(" ");
    return runWindowsShim(commandLine, env, VELA_TIMEOUT_MS);
  }
  if (launch.kind === "powershell") {
    return runExecFile(
      "powershell.exe",
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", launch.command, ...args],
      env,
      VELA_TIMEOUT_MS,
    );
  }
  return runExecFile(launch.command, args, env, VELA_TIMEOUT_MS);
}

async function readOpenDesignProvider(
  env: NodeJS.ProcessEnv,
  checkedAt: string,
  platform: NodeJS.Platform,
): Promise<DsUsageProvider> {
  const base: ProviderBase = {
    id: "opendesign",
    label: "OpenDesign",
    checkedAt,
    source: "Vela billing preflight",
  };
  const workspaceId = await readOpenDesignWorkspaceId(env, platform);
  if (!workspaceId) {
    return errorProvider(
      base,
      "OpenDesign の workspace ID が見つかりません（OPENDESIGN_WORKSPACE_ID または ~/.pi/agent/opendesign-workspace.json）。",
    );
  }
  if (!SAFE_SHELL_ARG.test(workspaceId)) {
    return errorProvider(base, "OpenDesign の workspace ID に使用できない文字が含まれています。");
  }
  try {
    const stdout = await runVela(
      ["billing", "preflight", "--workspace-id", workspaceId, "--format", "json"],
      env,
      platform,
    );
    return parseOpenDesignPreflight(stdout, checkedAt);
  } catch (error) {
    return errorProvider(
      base,
      `OpenDesign の利用枠を取得できませんでした: ${describeError(error)}`,
    );
  }
}

const PROVIDER_SPECS: ReadonlyArray<{
  readonly id: DsUsageProviderId;
  readonly label: string;
  readonly read: (
    env: NodeJS.ProcessEnv,
    checkedAt: string,
    platform: NodeJS.Platform,
  ) => Promise<DsUsageProvider>;
}> = [
  { id: "opendesign", label: "OpenDesign", read: readOpenDesignProvider },
  { id: "opencode", label: "OpenCode", read: readOpenCodeProvider },
  { id: "openkodo", label: "OpenKodo", read: readOpenKodoProvider },
  { id: "deepseek", label: "DeepSeek 公式 API", read: readDeepSeekProvider },
];

async function collectDsUsageSnapshot(
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
): Promise<DsUsageSnapshot> {
  const checkedAt = new Date().toISOString();
  const providers = await Promise.all(
    PROVIDER_SPECS.map(async (spec) => {
      try {
        return await spec.read(env, checkedAt, platform);
      } catch (error) {
        return errorProvider(
          { id: spec.id, label: spec.label, checkedAt },
          `取得に失敗しました: ${describeError(error)}`,
        );
      }
    }),
  );
  return { checkedAt, providers };
}

let cachedSnapshot: { readonly at: number; readonly snapshot: DsUsageSnapshot } | null = null;
let snapshotInFlight: Promise<DsUsageSnapshot> | null = null;

export async function loadDsUsageSnapshot(
  input: DsUsageReadInput = {},
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = NodeOS.platform(),
): Promise<DsUsageSnapshot> {
  const now = Date.now();
  if (input.fresh !== true && cachedSnapshot !== null && now - cachedSnapshot.at < CACHE_TTL_MS) {
    return cachedSnapshot.snapshot;
  }
  if (input.fresh !== true && snapshotInFlight !== null) return snapshotInFlight;
  let request: Promise<DsUsageSnapshot>;
  request = collectDsUsageSnapshot(env, platform).then((snapshot) => {
    cachedSnapshot = { at: Date.now(), snapshot };
    return snapshot;
  });
  snapshotInFlight = request;
  void request.finally(() => {
    if (snapshotInFlight === request) snapshotInFlight = null;
  });
  return request;
}
