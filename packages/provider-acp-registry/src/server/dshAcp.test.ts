import { describe, expect, it } from "@effect/vitest";

import { dshSteersWithPrompt } from "./dshAcp.ts";

const initialize = (agentCapabilities: Record<string, unknown> | undefined) =>
  ({ protocolVersion: 1, agentCapabilities }) as Parameters<typeof dshSteersWithPrompt>[0];

describe("dshSteersWithPrompt", () => {
  it("enables prompt steering when dsh advertises it", () => {
    expect(
      dshSteersWithPrompt(
        initialize({ _meta: { dsh: { steering: true } }, mcpCapabilities: { http: true } }),
      ),
    ).toBe(true);
  });

  it("keeps interrupt-and-restart steering for a dsh without the capability", () => {
    expect(dshSteersWithPrompt(initialize({ mcpCapabilities: { http: true } }))).toBe(false);
    expect(dshSteersWithPrompt(initialize(undefined))).toBe(false);
    expect(dshSteersWithPrompt(initialize({ _meta: { dsh: { steering: false } } }))).toBe(false);
    expect(dshSteersWithPrompt(initialize({ _meta: { fx: { steering: true } } }))).toBe(false);
  });
});
