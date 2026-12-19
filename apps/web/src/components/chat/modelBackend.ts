/** The service a harness (Pi, DeepSeek Harness, OpenCode) calls to run a model. */
export interface ModelBackend {
  readonly id: string;
  readonly label: string;
  readonly color: string;
}

/* oxlint-disable t3code/no-untranslated-copy -- service brand names stay English */
const KNOWN_BACKENDS: Readonly<Record<string, { readonly label: string; readonly hue: number }>> = {
  deepseek: { label: "DeepSeek API", hue: 255 },
  "deepseek-official": { label: "DeepSeek API", hue: 255 },
  openkodo: { label: "OpenKodo", hue: 150 },
  opendesign: { label: "OpenDesign", hue: 320 },
  opencode: { label: "OpenCode Zen", hue: 95 },
  "opencode-go": { label: "OpenCode Go", hue: 60 },
  openrouter: { label: "OpenRouter", hue: 215 },
  "openai-codex": { label: "OpenAI Codex", hue: 180 },
  openai: { label: "OpenAI API", hue: 180 },
  anthropic: { label: "Anthropic API", hue: 35 },
  "claude-cli": { label: "Claude CLI", hue: 35 },
  "claude-cli-main": { label: "Claude (main)", hue: 35 },
  "claude-cli-work": { label: "Claude (work)", hue: 15 },
  antigravity: { label: "Antigravity", hue: 280 },
  google: { label: "Google", hue: 280 },
};
/* oxlint-enable t3code/no-untranslated-copy */

function titleCase(id: string): string {
  return id
    .split(/[-_\s]+/u)
    .filter(Boolean)
    .map((word) => word[0]!.toUpperCase() + word.slice(1))
    .join(" ");
}

function hashHue(id: string): number {
  let hash = 0;
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) % 360;
  return hash;
}

// DeepSeek Harness names a model `["<backend>","<model>"]`; Pi and OpenCode send `subProvider`.
function backendIdOf(model: { slug: string; subProvider?: string | undefined }): string | null {
  if (model.subProvider) return model.subProvider;
  if (!model.slug.startsWith("[")) return null;
  try {
    const parsed: unknown = JSON.parse(model.slug);
    return Array.isArray(parsed) &&
      parsed.length === 2 &&
      typeof parsed[0] === "string" &&
      typeof parsed[1] === "string" &&
      parsed[0].trim() !== ""
      ? parsed[0].trim()
      : null;
  } catch {
    return null;
  }
}

export function resolveModelBackend(model: {
  slug: string;
  subProvider?: string | undefined;
}): ModelBackend | null {
  const id = backendIdOf(model);
  if (id === null) return null;
  const known = KNOWN_BACKENDS[id.toLowerCase()];
  return {
    id,
    label: known?.label ?? titleCase(id),
    color: `oklch(0.72 0.15 ${known?.hue ?? hashHue(id)})`,
  };
}

const comparable = (value: string) => value.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

/** Drops a trailing "(OpenKodo)" style tag that only repeats the backend shown beside the name. */
export function stripBackendSuffix(name: string, backend: ModelBackend | null): string {
  if (backend === null) return name;
  const match = /\s*\(([^()]+)\)$/u.exec(name);
  if (!match) return name;
  const tag = comparable(match[1]!);
  if (tag !== comparable(backend.id) && tag !== comparable(backend.label)) return name;
  return name.slice(0, match.index).trim() || name;
}
