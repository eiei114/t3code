// @effect-diagnostics nodeBuiltinImport:off -- temporary credential fixtures for cross-platform quota discovery.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { describe, expect, it } from "vite-plus/test";

import {
  loadDeepSeekKeys,
  loadOpenCodeKeys,
  loadOpenKodoKeys,
  parseDeepSeekBalance,
  parseOpenCodeUsage,
  parseOpenDesignPreflight,
  parseOpenKodoUsage,
  readOpenDesignWorkspaceId,
  resolveVelaLaunch,
} from "./dsUsageQuota.ts";

const CHECKED_AT = "2026-12-17T01:25:11.630Z";

async function withTempHome(run: (home: string) => Promise<void>): Promise<void> {
  const home = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "t3-ds-usage-"));
  try {
    await run(home);
  } finally {
    await NodeFSP.rm(home, { recursive: true, force: true });
  }
}

async function writeText(filePath: string, contents: string): Promise<void> {
  await NodeFSP.mkdir(NodePath.dirname(filePath), { recursive: true });
  await NodeFSP.writeFile(filePath, contents, "utf8");
}

describe("parseOpenDesignPreflight", () => {
  it("reads coding plan windows, credits, reset times, and the USD balance", () => {
    const provider = parseOpenDesignPreflight(
      JSON.stringify({
        balanceUsd: "-0.0145",
        codingPlan: {
          eligible: true,
          tier: "go",
          windows: [
            {
              policyId: "policy-five-hour",
              durationSeconds: 18000,
              usedCredits: "2198",
              limitCredits: "50000",
              remainingCredits: "47802",
              resetsAt: "2026-12-17T03:29:07.000Z",
            },
            {
              policyId: "policy-weekly",
              durationSeconds: 604800,
              usedCredits: "97390",
              limitCredits: "150000",
              remainingCredits: "52610",
              resetsAt: "2026-12-17T13:29:07.000Z",
            },
          ],
        },
      }),
      CHECKED_AT,
    );

    expect(provider.status).toBe("ok");
    expect(provider.plan).toBe("Go");
    expect(provider.available).toBe(true);
    expect(provider.balances).toEqual([{ label: "残高", amount: "-0.0145", currency: "USD" }]);
    expect(provider.windows.map((window) => [window.id, window.kind, window.label])).toEqual([
      ["policy-five-hour", "session", "5h"],
      ["policy-weekly", "weekly", "Week"],
    ]);
    expect(provider.windows[0]?.usedPercent).toBe(4.4);
    expect(provider.windows[0]?.remainingAmount).toBe(47802);
    expect(provider.windows[1]?.usedPercent).toBe(64.9);
    expect(provider.windows[1]?.resetsAt).toBe("2026-12-17T13:29:07.000Z");
  });

  it("reports an error for malformed output", () => {
    const provider = parseOpenDesignPreflight("not json", CHECKED_AT);
    expect(provider.status).toBe("error");
    expect(provider.windows).toEqual([]);
    expect(provider.error).toBeTruthy();
  });
});

describe("parseOpenKodoUsage", () => {
  it("reads month, 5-hour, and 7-day plan windows from the OpenKodo usage payload", () => {
    const provider = parseOpenKodoUsage(
      JSON.stringify({
        api_version: 1,
        cost_5h_micros: 97354,
        cost_7d_micros: 97354,
        credits_included_micros: 120000000,
        credits_per_5h_micros: 18000000,
        credits_per_week_micros: 36000000,
        credits_remaining_micros: 119902646,
        email: "user@example.com",
        model_window: { limit: 8695, model: "deepseek-v4.1-flash-1214", used: 57 },
        model_windows: [{ limit: 8695, model: "deepseek-v4.1-flash-1214", used: 57 }],
        oldest_5h: "2026-12-17T06:31:06Z",
        oldest_7d: "2026-12-17T06:31:06Z",
        period_end: "2027-01-17T06:31:06Z",
        plan: "Go",
        plan_code: "go",
        plan_used_pct: 0.08,
        requests_5h: 58,
        requests_7d: 58,
        requests_limit_5h: 70000,
        resets_5h_at: "2026-12-17T11:31:06Z",
        resets_7d_at: "2026-12-24T06:31:06Z",
      }),
      CHECKED_AT,
    );

    expect(provider.status).toBe("ok");
    expect(provider.plan).toBe("Go");
    expect(provider.available).toBe(true);
    expect(provider.windows.map((window) => [window.id, window.kind, window.label])).toEqual([
      ["monthly", "monthly", "Month"],
      ["window-5h", "session", "5h"],
      ["window-7d", "weekly", "Week"],
    ]);
    expect(provider.windows.map((window) => window.usedPercent)).toEqual([0.1, 0.5, 0.3]);
    expect(provider.windows[0]?.remainingAmount).toBeCloseTo(119.902646, 6);
    expect(provider.windows[0]?.limitAmount).toBe(120);
    expect(provider.windows[0]?.amountUnit).toBe("USD");
    expect(provider.windows[0]?.resetsAt).toBe("2027-01-17T06:31:06.000Z");
    expect(provider.windows[1]?.resetsAt).toBe("2026-12-17T11:31:06.000Z");
    expect(provider.windows[2]?.resetsAt).toBe("2026-12-24T06:31:06.000Z");
  });

  it("falls back to oldest usage for rolling reset times and errors on empty payloads", () => {
    const provider = parseOpenKodoUsage(
      JSON.stringify({
        credits_included_micros: 0,
        credits_per_5h_micros: 18000000,
        cost_5h_micros: 9000000,
        credits_per_week_micros: 0,
        oldest_5h: "2026-12-17T06:00:00Z",
        plan_code: "pro",
      }),
      CHECKED_AT,
    );
    expect(provider.status).toBe("ok");
    expect(provider.plan).toBe("Pro");
    expect(provider.windows.map((window) => window.id)).toEqual(["window-5h"]);
    expect(provider.windows[0]?.usedPercent).toBe(50);
    expect(provider.windows[0]?.resetsAt).toBe("2026-12-17T11:00:00.000Z");

    const invalid = parseOpenKodoUsage(JSON.stringify({ plan: "Go" }), CHECKED_AT);
    expect(invalid.status).toBe("error");
    expect(invalid.windows).toEqual([]);
  });
});

describe("parseOpenCodeUsage", () => {
  it("reads rolling, weekly, and monthly meters including rate-limited status", () => {
    const provider = parseOpenCodeUsage(
      JSON.stringify({
        usage: {
          rolling: {
            status: "ok",
            percent: 0,
            resetsAt: "2026-12-17T06:25:09.326Z",
          },
          weekly: {
            status: "ok",
            percent: 13,
            resetsAt: "2026-12-21T00:00:00.000Z",
          },
          monthly: {
            status: "rate-limited",
            percent: 100,
            resetsAt: "2027-01-01T00:29:41.000Z",
          },
        },
      }),
      CHECKED_AT,
    );

    expect(provider.status).toBe("ok");
    expect(provider.plan).toBe("Go");
    expect(provider.windows.map((window) => [window.id, window.kind, window.label])).toEqual([
      ["rolling", "session", "5h"],
      ["weekly", "weekly", "Week"],
      ["monthly", "monthly", "Month"],
    ]);
    expect(provider.windows.map((window) => window.usedPercent)).toEqual([0, 13, 100]);
    expect(provider.windows[2]?.status).toBe("rate-limited");
    expect(provider.windows[0]?.resetsAt).toBe("2026-12-17T06:25:09.326Z");
  });

  it("reports an error when the payload has no usage meters", () => {
    const provider = parseOpenCodeUsage(JSON.stringify({ usage: {} }), CHECKED_AT);
    expect(provider.status).toBe("error");
    expect(provider.windows).toEqual([]);
  });
});

describe("parseDeepSeekBalance", () => {
  it("keeps a negative balance and availability instead of converting it to zero", () => {
    const provider = parseDeepSeekBalance(
      JSON.stringify({
        is_available: false,
        balance_infos: [
          {
            currency: "USD",
            total_balance: "-0.01",
            granted_balance: "0.00",
            topped_up_balance: "-0.01",
          },
        ],
      }),
      CHECKED_AT,
    );

    expect(provider.status).toBe("ok");
    expect(provider.available).toBe(false);
    expect(provider.windows).toEqual([]);
    expect(provider.balances).toEqual([
      { label: "残高", amount: "-0.01", currency: "USD" },
      { label: "付与", amount: "0.00", currency: "USD" },
      { label: "チャージ", amount: "-0.01", currency: "USD" },
    ]);
  });

  it("reports an error when no balance entry is present", () => {
    const provider = parseDeepSeekBalance(JSON.stringify({ balance_infos: [] }), CHECKED_AT);
    expect(provider.status).toBe("error");
    expect(provider.balances).toEqual([]);
  });
});

describe("macOS credential discovery", () => {
  it("finds a node-script vela on the macOS PATH", async () => {
    await withTempHome(async (home) => {
      const binDirectory = NodePath.join(home, "bin");
      const velaPath = NodePath.join(binDirectory, "vela");
      await writeText(velaPath, "#!/usr/bin/env node\nconsole.log('ok');\n");
      const launch = resolveVelaLaunch({ HOME: home, PATH: binDirectory }, "darwin");
      expect(launch).toEqual({ kind: "node", command: velaPath });
    });
  });

  it("finds the npm-global Vela module on macOS without PATH", async () => {
    await withTempHome(async (home) => {
      const modulePath = NodePath.join(
        home,
        ".npm-global",
        "lib",
        "node_modules",
        "@powerformer",
        "vela-cli",
        "bin",
        "vela.cjs",
      );
      await writeText(modulePath, "console.log('ok');\n");
      const launch = resolveVelaLaunch({ HOME: home, PATH: "" }, "darwin");
      expect(launch).toEqual({ kind: "node", command: modulePath });
    });
  });

  it("reads OpenKodo keys from env, macOS CLI config, Pi auth, and DSH credentials", async () => {
    await withTempHome(async (home) => {
      await writeText(
        NodePath.join(home, "Library", "Application Support", "openkodo", "config.json"),
        JSON.stringify({ base_url: "https://api.openkodo.ai", api_key: "ok-cli-test" }),
      );
      await writeText(
        NodePath.join(home, ".pi", "agent", "auth.json"),
        JSON.stringify({ openkodo: { type: "api_key", key: "ok-pi-test" } }),
      );
      await writeText(
        NodePath.join(home, ".dsh", ".credentials.yaml"),
        "version: 1\nrefs:\n  OPENKODO_API_KEY: ok-dsh-test\nrecords:\n  OPENKODO_API_KEY: ignored\n",
      );
      const keys = await loadOpenKodoKeys({ HOME: home, PATH: "" }, "darwin");
      expect(keys).toEqual(expect.arrayContaining(["ok-cli-test", "ok-pi-test", "ok-dsh-test"]));
      expect(keys).not.toContain("ignored");
      const withEnv = await loadOpenKodoKeys(
        { HOME: home, PATH: "", OPENKODO_API_KEY: "ok-env-test" },
        "darwin",
      );
      expect(withEnv[0]).toBe("ok-env-test");
    });
  });

  it("reads OpenCode keys from macOS app data, Pi auth, and DSH credentials", async () => {
    await withTempHome(async (home) => {
      await writeText(
        NodePath.join(home, "Library", "Application Support", "opencode", "auth.json"),
        JSON.stringify({ "opencode-go": { type: "api", key: "oc-mac" } }),
      );
      await writeText(
        NodePath.join(home, ".pi", "agent", "auth.json"),
        JSON.stringify({ opencode: { type: "api_key", key: "oc-pi" } }),
      );
      await writeText(
        NodePath.join(home, ".dsh", ".credentials.yaml"),
        "version: 1\nrefs:\n  OPENCODE_GO_API_KEY: oc_dsh_key\nrecords:\n  OPENCODE_GO_API_KEY: ignored\n",
      );
      const keys = await loadOpenCodeKeys({ HOME: home, PATH: "" }, "darwin");
      expect(keys).toEqual(expect.arrayContaining(["oc-mac", "oc-pi", "oc_dsh_key"]));
      expect(keys).not.toContain("ignored");
    });
  });

  it("reads OpenCode 2 stored credentials from opencode.db on macOS", async () => {
    await withTempHome(async (home) => {
      const dataDirectory = NodePath.join(home, "Library", "Application Support", "opencode");
      await NodeFSP.mkdir(dataDirectory, { recursive: true });
      const sqlite = await import("node:sqlite");
      const database = new sqlite.DatabaseSync(NodePath.join(dataDirectory, "opencode.db"));
      try {
        database.exec(
          "CREATE TABLE credential (id text PRIMARY KEY, integration_id text, value text, active integer, time_created integer, time_updated integer)",
        );
        database
          .prepare(
            "INSERT INTO credential (id, integration_id, value, active, time_created, time_updated) VALUES (?, ?, ?, ?, ?, ?)",
          )
          .run(
            "credential-1",
            "opencode-go",
            JSON.stringify({ type: "key", key: "oc-db-key" }),
            1,
            1,
            1,
          );
      } finally {
        database.close();
      }
      const keys = await loadOpenCodeKeys({ HOME: home, PATH: "" }, "darwin");
      expect(keys).toContain("oc-db-key");
    });
  });

  it("reads the DeepSeek key from DSH credentials and env references", async () => {
    await withTempHome(async (home) => {
      await writeText(
        NodePath.join(home, ".dsh", ".credentials.yaml"),
        "refs:\n  DEEPSEEK_API_KEY: 'sk-dsh-test'\n",
      );
      await expect(loadDeepSeekKeys({ HOME: home })).resolves.toEqual(["sk-dsh-test"]);

      await writeText(
        NodePath.join(home, ".dsh", ".credentials.yaml"),
        "refs:\n  DEEPSEEK_API_KEY: env:MY_DS_KEY\n",
      );
      await expect(loadDeepSeekKeys({ HOME: home, MY_DS_KEY: "sk-from-env" })).resolves.toEqual([
        "sk-from-env",
      ]);
    });
  });

  it("reads the OpenDesign workspace id from macOS Application Support", async () => {
    await withTempHome(async (home) => {
      await writeText(
        NodePath.join(
          home,
          "Library",
          "Application Support",
          "Open Design",
          "data",
          "app-config.json",
        ),
        JSON.stringify({ orbit: { workspaceScope: { workspaceId: "ws-mac" } } }),
      );
      await expect(readOpenDesignWorkspaceId({ HOME: home }, "darwin")).resolves.toBe("ws-mac");
    });
  });
});
