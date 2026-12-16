import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as EffectAcpSchema from "effect-acp/compat";

const decodeDshSteeringCapability = Schema.decodeUnknownOption(
  Schema.Struct({ dsh: Schema.Struct({ steering: Schema.Literal(true) }) }),
);

/**
 * DeepSeek Harness (dsh-acp) advertises `agentCapabilities._meta.dsh.steering` when it accepts a
 * `session/prompt` marked {@link DSH_STEER_PROMPT_META} while a prompt runs: the message joins the
 * running turn through the agent's steering inbox, the running prompt answers `end_turn`, and the
 * steer prompt owns the rest of the turn. A dsh without it keeps interrupt-and-restart steering.
 */
export const dshSteersWithPrompt = (initializeResult: EffectAcpSchema.InitializeResponse) =>
  Option.isSome(decodeDshSteeringCapability(initializeResult.agentCapabilities?._meta));

export const DSH_STEER_PROMPT_META = { dsh: { steer: true } } as const;
