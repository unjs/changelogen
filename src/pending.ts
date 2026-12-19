import { execFileSync } from "node:child_process";
import { patchCoordinates } from "@mattbusel/throng-review/coordinates";

// Compare both sides of the index separately. A staged edit can be undone
// in the working copy, leaving an empty HEAD-to-worktree diff.
export function describePendingChanges(cwd: string): string {
  return [true, false]
    .map((staged) => {
      try {
        const diff = execFileSync(
          "git",
          [
            "diff",
            ...(staged ? ["--cached"] : []),
            "--no-ext-diff",
            "--no-textconv",
            "--no-renames",
            "--no-color",
            "--numstat",
            "-z",
            "-U0",
            "--",
          ],
          {
            cwd,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 5000,
            maxBuffer: 1024 * 1024,
          }
        );
        const [stats, body] = diff.split("\0\0");
        if (!body) return "";
        const files = stats.split("\0");
        const patches = body.split(/^diff --git /m).slice(1);
        if (patches.length !== files.length) return "";

        for (const [index, patch] of patches.entries()) {
          for (const row of patchCoordinates(patch)) {
            if (row.type === "context") continue;
            const path = files[index].replace(/^[^\t]*\t[^\t]*\t/, "");
            const line = row.type === "removed" ? row.oldLine : row.newLine;
            const side = row.type === "removed" ? " (before deletion)" : "";
            return (
              "\n" +
              (staged ? "Staged" : "Unstaged") +
              " " +
              JSON.stringify(path) +
              ":" +
              line +
              side
            );
          }
        }
      } catch {
        // A diagnostic must never hide the original --clean failure.
      }
      return "";
    })
    .join("");
}
