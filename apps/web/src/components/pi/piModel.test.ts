import { describe, expect, it } from "vite-plus/test";

import {
  addPiPackageEntry,
  buildEffectiveProjectPackages,
  classifyPackageUpdate,
  compareSemver,
  computeRelativePath,
  deriveGlobalPiAgentDirectory,
  deriveHomeDirectory,
  maskHomeDirectoryInPath,
  movePiPackageOrder,
  parsePiPackageSource,
  parsePiSettingsJson,
  removePiPackageAt,
  resolveRelativeHostPath,
  serializePiSettingsJson,
  swapPiPackageSource,
  togglePiPackageExtensions,
} from "./piModel";

describe("parsePiPackageSource", () => {
  it("parses unscoped and scoped npm specs with and without pins", () => {
    expect(parsePiPackageSource("npm:pi-fff")).toMatchObject({
      kind: "npm",
      identityKey: "npm:pi-fff",
      displayName: "pi-fff",
      npmName: "pi-fff",
      pinnedVersion: null,
    });

    expect(parsePiPackageSource("npm:@howaboua/pi-codex-imagegen@0.0.11")).toMatchObject({
      kind: "npm",
      identityKey: "npm:@howaboua/pi-codex-imagegen",
      displayName: "@howaboua/pi-codex-imagegen",
      npmName: "@howaboua/pi-codex-imagegen",
      pinnedVersion: "0.0.11",
    });

    expect(parsePiPackageSource("npm:@eiei114/pi-sub-bar")).toMatchObject({
      kind: "npm",
      identityKey: "npm:@eiei114/pi-sub-bar",
      npmName: "@eiei114/pi-sub-bar",
      pinnedVersion: null,
    });
  });

  it("parses git sources and refs", () => {
    expect(
      parsePiPackageSource("git:github.com/eiei114/pi-fff-non-ascii-guard@v0.1.24"),
    ).toMatchObject({
      kind: "git",
      identityKey: "git:github.com/eiei114/pi-fff-non-ascii-guard",
      displayName: "eiei114/pi-fff-non-ascii-guard",
      gitHostPath: "github.com/eiei114/pi-fff-non-ascii-guard",
      gitRef: "v0.1.24",
      gitWebUrl: "https://github.com/eiei114/pi-fff-non-ascii-guard",
    });
  });

  it("parses local relative paths", () => {
    expect(parsePiPackageSource("..\\..\\Projects\\OSS\\pi-claude-cli-profiles")).toMatchObject({
      kind: "local",
      displayName: "pi-claude-cli-profiles",
      localPath: "..\\..\\Projects\\OSS\\pi-claude-cli-profiles",
    });
  });
});

describe("parsePiSettingsJson and serializePiSettingsJson", () => {
  it("preserves unknown settings keys and filters round-trip", () => {
    const input = JSON.stringify(
      {
        lastChangelogVersion: "1.8.0",
        defaultModel: "gpt-5.6-luna",
        "pi-git-delegate": { enabled: true },
        packages: [
          "npm:pi-fff",
          {
            source: "npm:pi-agy-provider",
            extensions: ["!extensions/btw.ts"],
            skills: [],
          },
        ],
        extensionChangelogVersions: {
          '{"source":"npm:pi-fff","scope":"user"}': "0.4.2",
        },
      },
      null,
      2,
    );

    const parsed = parsePiSettingsJson(input);
    expect(parsed.invalid).toBe(false);
    expect(parsed.lastChangelogVersion).toBe("1.8.0");
    expect(parsed.packages).toHaveLength(2);
    expect(parsed.packages[1]?.filters).toEqual({
      extensions: ["!extensions/btw.ts"],
      skills: [],
    });
    expect(parsed.extensionChangelogVersions.get("user:npm:pi-fff")).toBe("0.4.2");

    const toggled = togglePiPackageExtensions(parsed.packages, 0);
    expect(toggled[0]?.isExtensionsDisabled).toBe(true);
    expect(toggled[0]?.filters.extensions).toEqual([]);

    const reenabled = togglePiPackageExtensions(toggled, 0);
    expect(reenabled[0]?.isExtensionsDisabled).toBe(false);

    const serialized = serializePiSettingsJson(parsed.rawObject, reenabled);
    const reparsed = JSON.parse(serialized) as Record<string, unknown>;
    expect(reparsed["pi-git-delegate"]).toEqual({ enabled: true });
    expect(reparsed.defaultModel).toBe("gpt-5.6-luna");
    expect(reparsed.packages).toEqual([
      "npm:pi-fff",
      {
        source: "npm:pi-agy-provider",
        extensions: ["!extensions/btw.ts"],
        skills: [],
      },
    ]);
  });
});

describe("package mutations and effective project merge", () => {
  it("adds, swaps, reorders, removes, and computes effective overrides", () => {
    const globalDocs = parsePiSettingsJson(
      JSON.stringify({
        packages: ["npm:pi-fff", "npm:@howaboua/pi-codex-imagegen", "npm:@eiei114/pi-sub-bar"],
      }),
    );
    let projectPkgs = addPiPackageEntry([], "npm:@howaboua/pi-codex-imagegen@0.0.11");
    projectPkgs = addPiPackageEntry(projectPkgs, "..\\..\\..\\OSS\\pi-youtube-tools");
    projectPkgs = movePiPackageOrder(projectPkgs, 1, 0);
    expect(projectPkgs[0]?.displayName).toBe("pi-youtube-tools");

    const swapped = swapPiPackageSource(projectPkgs, 1, "npm:@howaboua/pi-codex-imagegen@0.0.19");
    expect(swapped[1]?.pinnedVersion).toBe("0.0.19");

    const effective = buildEffectiveProjectPackages(swapped, globalDocs.packages);
    expect(effective.map((row) => [row.origin, row.entry.displayName])).toEqual([
      ["project", "pi-youtube-tools"],
      ["project_override", "@howaboua/pi-codex-imagegen"],
      ["global_inherited", "pi-fff"],
      ["global_inherited", "@eiei114/pi-sub-bar"],
    ]);

    const afterRemove = removePiPackageAt(swapped, 0);
    expect(afterRemove).toHaveLength(1);
  });
});

describe("semver, updates, and host paths", () => {
  it("compares semver versions and classifies updates", () => {
    expect(compareSemver("0.0.11", "0.0.19")).toBe(-1);
    expect(compareSemver("1.8.0", "1.8.0")).toBe(0);
    expect(compareSemver("2.0.0", "2.0.0-beta.1")).toBe(1);
    expect(classifyPackageUpdate("0.48.0", null, "0.49.1")).toBe("update_available");
    expect(classifyPackageUpdate("0.0.11", "0.0.11", "0.0.19")).toBe("pinned_outdated");
    expect(classifyPackageUpdate("2.9.1", null, "2.9.1")).toBe("up_to_date");
  });

  it("derives global ~/.pi/agent path and computes relative/resolved host paths", () => {
    expect(deriveGlobalPiAgentDirectory("C:\\Users\\Keisu\\.t3\\userdata\\keybindings.json")).toBe(
      "C:\\Users\\Keisu\\.pi\\agent",
    );

    expect(
      computeRelativePath(
        "C:\\Users\\Keisu\\.pi\\agent",
        "C:\\Users\\Keisu\\Projects\\OSS\\pi-sub-bar",
      ),
    ).toBe("..\\..\\Projects\\OSS\\pi-sub-bar");

    expect(
      resolveRelativeHostPath(
        "C:\\Users\\Keisu\\.pi\\agent",
        "..\\..\\Projects\\OSS\\pi-claude-cli-profiles",
      ),
    ).toBe("C:\\Users\\Keisu\\Projects\\OSS\\pi-claude-cli-profiles");

    const home = deriveHomeDirectory("C:\\Users\\Keisu\\.t3\\userdata\\keybindings.json");
    expect(home).toBe("C:\\Users\\Keisu");
    expect(maskHomeDirectoryInPath("C:\\Users\\Keisu\\.pi\\agent\\settings.json", home)).toBe(
      "~/.pi/agent/settings.json",
    );
  });
});
