import { describe, expect, it } from "@effect/vitest";

import { agentSendsUnpromptedReplies } from "./t3codeAcp.ts";

const initialize = (agentCapabilities: Record<string, unknown> | undefined) =>
  ({ protocolVersion: 1, agentCapabilities }) as Parameters<typeof agentSendsUnpromptedReplies>[0];

describe("agentSendsUnpromptedReplies", () => {
  it("is on when the agent advertises it", () => {
    expect(
      agentSendsUnpromptedReplies(
        initialize({ _meta: { t3code: { unpromptedReplies: true } }, loadSession: false }),
      ),
    ).toBe(true);
  });

  it("is off for an agent without the capability", () => {
    expect(agentSendsUnpromptedReplies(initialize({ loadSession: false }))).toBe(false);
    expect(agentSendsUnpromptedReplies(initialize(undefined))).toBe(false);
    expect(
      agentSendsUnpromptedReplies(initialize({ _meta: { t3code: { unpromptedReplies: false } } })),
    ).toBe(false);
    expect(
      agentSendsUnpromptedReplies(initialize({ _meta: { dsh: { unpromptedReplies: true } } })),
    ).toBe(false);
  });
});
