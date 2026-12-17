/* oxlint-disable t3code/no-untranslated-copy -- personal Japanese custom-ui DS usage board */
import {
  createEnvironmentRpcQueryAtomFamily,
  executeAtomQuery,
} from "@t3tools/client-runtime/state/runtime";
import { type DsUsageSnapshot, type EnvironmentId, WS_METHODS } from "@t3tools/contracts";
import { DS_USAGE_API_PATH } from "@t3tools/shared/devProxy";

import { connectionAtomRuntime } from "../connection/runtime";
import { appAtomRegistry } from "../rpc/atomRegistry";

const dsUsageQuery = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "environment-data:ds-usage",
  tag: WS_METHODS.dsUsageRead,
  staleTimeMs: 0,
  idleTtlMs: 30_000,
});

export type DsUsageLoadResult =
  | { readonly ok: true; readonly snapshot: DsUsageSnapshot }
  | { readonly ok: false; readonly error: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isDsUsageProvider(value: unknown): boolean {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.label === "string" &&
    (value.status === "ok" || value.status === "error") &&
    typeof value.checkedAt === "string" &&
    Array.isArray(value.windows) &&
    Array.isArray(value.balances)
  );
}

function isDsUsageSnapshot(value: unknown): value is DsUsageSnapshot {
  return (
    isRecord(value) &&
    typeof value.checkedAt === "string" &&
    Array.isArray(value.providers) &&
    value.providers.every(isDsUsageProvider)
  );
}

async function loadDsUsageFromDevServer(fresh: boolean): Promise<DsUsageSnapshot | null> {
  try {
    const response = await fetch(`${DS_USAGE_API_PATH}?fresh=${fresh ? "1" : "0"}`, {
      cache: "no-store",
      credentials: "omit",
      headers: { Accept: "application/json" },
    });
    if (!response.ok) return null;
    const contentType = response.headers.get("content-type") ?? "";
    if (!contentType.toLowerCase().includes("application/json")) return null;
    const payload: unknown = await response.json();
    return isDsUsageSnapshot(payload) ? payload : null;
  } catch {
    return null;
  }
}

async function loadDsUsageFromServer(
  environmentId: EnvironmentId,
  fresh: boolean,
): Promise<DsUsageSnapshot | null> {
  const result = await executeAtomQuery(
    appAtomRegistry,
    dsUsageQuery({ environmentId, input: { fresh } }),
    { reportFailure: false, reportDefect: false, refresh: true },
  );
  return result._tag === "Success" ? result.value : null;
}

export async function loadDsUsage(
  environmentId: EnvironmentId,
  fresh: boolean,
): Promise<DsUsageLoadResult> {
  const snapshot =
    (await loadDsUsageFromDevServer(fresh)) ?? (await loadDsUsageFromServer(environmentId, fresh));
  if (snapshot !== null) return { ok: true, snapshot };
  return {
    ok: false,
    error: "DS 残量を取得できませんでした。環境の接続状態を確認して再試行してください。",
  };
}
