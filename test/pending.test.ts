import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { describePendingChanges } from "../src/pending";

test("reports staged edits even when the working copy reverses them", () => {
  const cwd = mkdtempSync(join(tmpdir(), "changelogen-pending-"));
  const git = (...args: string[]) => execFileSync("git", args, { cwd });
  try {
    git("init", "-q");
    const file = join(cwd, "release notes");
    writeFileSync(file, "keep\n");
    git("add", ".");
    git(
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.invalid",
      "-c",
      "commit.gpgsign=false",
      "commit",
      "-qm",
      "initial"
    );
    expect(describePendingChanges(cwd)).toBe("");
    writeFileSync(file, "keep\n++secret\n");
    git("add", ".");
    writeFileSync(file, "keep\n");
    expect(describePendingChanges(cwd)).toBe(
      '\nStaged "release notes":2\nUnstaged "release notes":2 (before deletion)'
    );
    writeFileSync(file, "x".repeat(1024 * 1024));
    expect(describePendingChanges(cwd)).toBe('\nStaged "release notes":2');
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
