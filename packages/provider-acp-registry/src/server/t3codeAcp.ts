import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as EffectAcpSchema from "effect-acp/compat";

/**
 * Offered in `clientCapabilities._meta` to local agents; an agent that answers with the same in
 * `agentCapabilities._meta` may send `session/update` with no prompt open, and each wakes the
 * thread as a continuation run that ends once the agent stays quiet.
 */
export const T3CODE_UNPROMPTED_REPLIES_META = { t3code: { unpromptedReplies: true } } as const;

const decodeUnpromptedRepliesCapability = Schema.decodeUnknownOption(
  Schema.Struct({ t3code: Schema.Struct({ unpromptedReplies: Schema.Literal(true) }) }),
);

export const agentSendsUnpromptedReplies = (initializeResult: EffectAcpSchema.InitializeResponse) =>
  Option.isSome(decodeUnpromptedRepliesCapability(initializeResult.agentCapabilities?._meta));
