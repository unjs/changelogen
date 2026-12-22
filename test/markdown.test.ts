import { promises as fsp } from "node:fs";
import { describe, expect, test } from "vitest";
import {
  generateMarkDown,
  loadChangelogConfig,
  parseChangelogMarkdown,
} from "../src";
import { testCommits } from "./fixtures/commits";

describe("markdown", () => {
  test("should keep the spacing after a gitmoji code as written", async () => {
    const config = await loadChangelogConfig(process.cwd(), {
      from: "1.0.0",
      newVersion: "2.0.0",
      types: { feat: { title: ":sparkles: Enhancements" } },
    });
    const commit = (description: string, isBreaking = false) => ({
      ...testCommits[0],
      author: { name: "dependabot[bot]", email: "bot@example.com" },
      scope: "",
      description,
      isBreaking,
    });
    const contents = await generateMarkDown(
      [
        commit(
          ":rocket: Ship :sparkles: feature, fix :bug:fast, squash :bug:, polish :sparkles:."
        ),
        commit("ship :rocket:", true),
      ],
      config
    );
    const lines = contents.split("\n");
    expect(lines).toContain("### ✨ Enhancements");
    expect(lines).toContain(
      "- 🚀 Ship ✨ feature, fix 🐛fast, squash 🐛, polish ✨."
    );
    expect(lines).toContain("#### ⚠️ Breaking Changes");
    expect(lines.filter((line) => line === "- ⚠️ Ship 🚀")).toHaveLength(2);
  });

  test("should parse markdown", async () => {
    const contents = await fsp.readFile(
      new URL("fixtures/CHANGELOG.md", import.meta.url),
      "utf8"
    );
    expect(parseChangelogMarkdown(contents)).toMatchInlineSnapshot(`
      {
        "releases": [
          {
            "body": "[compare changes](https://github.com/unjs/changelogen/compare/v0.4.0...v0.4.1)

      ### 🩹 Fixes

      - Bump by patch by default ([7e38438](https://github.com/unjs/changelogen/commit/7e38438))

      ### 🏡 Chore

      - Update renovate config ([#54](https://github.com/unjs/changelogen/pull/54))
      - Update dependencies ([4216bc6](https://github.com/unjs/changelogen/commit/4216bc6))
      - Update repo ([83c349f](https://github.com/unjs/changelogen/commit/83c349f))

      ### ❤️ Contributors

      - Pooya Parsa <pooya@pi0.io>
      - Nozomu Ikuta <nick.0508.nick@gmail.com>",
            "version": "0.4.1",
          },
          {
            "body": "[compare changes](https://github.com/unjs/changelogen/compare/v0.3.5...v0.4.0)

      ### 🚀 Enhancements

      - ⚠️ Resolve github usernames using \`ungh/ungh\` ([#46](https://github.com/unjs/changelogen/pull/46))

      ### 🩹 Fixes

      - **markdown:** Avoid rendering \`noreply.github.com\` emails ([4871721](https://github.com/unjs/changelogen/commit/4871721))
      - Avoid rendering authors with \`[bot]\` in their name ([4f3f644](https://github.com/unjs/changelogen/commit/4f3f644))
      - Format name to avoid duplicates ([f74a988](https://github.com/unjs/changelogen/commit/f74a988))

      #### ⚠️ Breaking Changes

      - ⚠️ Resolve github usernames using \`ungh/ungh\` ([#46](https://github.com/unjs/changelogen/pull/46))

      ### ❤️ Contributors

      - Pooya Parsa ([@pi0](https://github.com/pi0))",
            "version": "0.4.0",
          },
        ],
      }
    `);
  });
});
