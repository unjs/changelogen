import { existsSync, promises as fsp } from "node:fs";
import { resolve } from "pathe";
import consola from "consola";
import {
  loadChangelogConfig,
  getGitDiff,
  getCurrentGitStatus,
  parseCommits,
  bumpVersion,
  generateMarkDown,
  BumpVersionOptions,
  resolveGithubToken,
} from "..";
import { npmPublish, readPackageJSON, renamePackage } from "../package";
import { githubRelease } from "./github";
import { execCommand } from "../exec";
import { type Args, type ArgsSpec, parseCliArgs } from "../args";

const argsSpec = {
  dir: { type: "string" },
  from: { type: "string" },
  to: { type: "string" },
  output: { type: "optional" },
  r: { type: "string", short: "r" },
  clean: { type: "boolean" },
  noAuthors: { type: "boolean" },
  hideAuthorEmail: { type: "boolean" },
  bump: { type: "boolean" },
  release: { type: "boolean" },
  commit: { type: "boolean" },
  tag: { type: "boolean" },
  push: { type: "boolean" },
  github: { type: "boolean" },
  publish: { type: "boolean" },
  publishTag: { type: "string" },
  canary: { type: "optional" },
  nameSuffix: { type: "string" },
  versionSuffix: { type: "optional" },
  major: { type: "boolean" },
  minor: { type: "boolean" },
  patch: { type: "boolean" },
  premajor: { type: "optional" },
  preminor: { type: "optional" },
  prepatch: { type: "optional" },
  prerelease: { type: "optional" },
  "dry-run": { type: "boolean" },
} as const satisfies ArgsSpec;

export default async function defaultMain(rawArgs: string[]) {
  const args = parseCliArgs(rawArgs, argsSpec);
  const dryRun = args["dry-run"] === true;

  const cwd = resolve(args._[0] /* bw compat */ || args.dir || "");
  process.chdir(cwd);
  consola.wrapConsole();

  const config = await loadChangelogConfig(cwd, {
    from: args.from,
    to: args.to,
    output: args.output,
    newVersion: typeof args.r === "string" ? args.r : undefined,
    noAuthors: args.noAuthors,
    hideAuthorEmail: args.hideAuthorEmail,
  });

  if (args.clean) {
    const dirty = await getCurrentGitStatus(cwd);
    if (dirty) {
      consola.error("Working directory is not clean.");
      process.exit(1);
    }
  }

  const logger = consola.create({ stdout: process.stderr });
  logger.info(`Generating changelog for ${config.from || ""}...${config.to}`);

  const rawCommits = await getGitDiff(config.from, config.to, config.cwd);

  // Parse commits as conventional commits
  const commits = parseCommits(rawCommits, config)
    .map((c) => ({ ...c, type: c.type.toLowerCase() /* #198 */ }))
    .filter(
      (c) =>
        config.types[c.type] &&
        !(
          c.type === "chore" &&
          ["deps", "release"].includes(c.scope) &&
          !c.isBreaking
        )
    );

  // Shortcut for canary releases
  if (args.canary) {
    if (args.bump === undefined) {
      args.bump = true;
    }
    if (args.versionSuffix === undefined) {
      args.versionSuffix = true;
    }
    if (args.nameSuffix === undefined && typeof args.canary === "string") {
      args.nameSuffix = args.canary;
    }
  }

  if (dryRun) {
    logger.info("Dry run: nothing will be written, committed or published.");
  }

  // Rename package name optionally
  if (typeof args.nameSuffix === "string") {
    if (dryRun) {
      const pkg = await readPackageJSON(config);
      if (!pkg.name?.endsWith(`-${args.nameSuffix}`)) {
        logger.info(`[dry-run] Would add -${args.nameSuffix} to package name`);
      }
    } else {
      await renamePackage(config, `-${args.nameSuffix}`);
    }
  }

  // Bump version optionally
  if (args.bump || args.release) {
    const bumpOptions = { ..._getBumpVersionOptions(args), dryRun };
    const newVersion = await bumpVersion(commits, config, bumpOptions);
    if (!newVersion) {
      consola.error("Unable to bump version based on changes.");
      process.exit(1);
    }
    config.newVersion = newVersion;
  }

  // Generate markdown
  const markdown = await generateMarkDown(commits, config);

  // Show changelog in CLI unless bumping or releasing
  const displayOnly = !args.bump && !args.release;
  if (displayOnly || dryRun) {
    consola.log("\n\n" + markdown + "\n\n");
  }

  // Update changelog file (only when bumping or releasing or when --output is specified as a file)
  if (typeof config.output === "string" && (args.output || !displayOnly)) {
    let changelogMD: string;
    if (existsSync(config.output)) {
      consola.info(`Updating ${config.output}`);
      changelogMD = await fsp.readFile(config.output, "utf8");
    } else {
      consola.info(`Creating  ${config.output}`);
      changelogMD = "# Changelog\n\n";
    }

    const lastEntry = changelogMD.match(/^###?\s+.*$/m);

    if (lastEntry) {
      changelogMD =
        changelogMD.slice(0, lastEntry.index) +
        markdown +
        "\n\n" +
        changelogMD.slice(lastEntry.index);
    } else {
      changelogMD += "\n" + markdown + "\n\n";
    }

    if (dryRun) {
      logger.info(`[dry-run] Would write ${config.output}`);
    } else {
      await fsp.writeFile(config.output, changelogMD);
    }
  }

  // Commit and tag changes for release mode
  if (args.release && dryRun) {
    const githubStep =
      args.github !== false &&
      config.repo?.provider === "github" &&
      (config.tokens.github ||
      (await resolveGithubToken(config).catch(() => undefined))
        ? "create GitHub release"
        : "open a link to create the GitHub release manually (no token found)");
    const steps = [
      args.commit !== false && "commit",
      args.tag !== false &&
        `tag ${config.templates.tagBody.replaceAll("{{newVersion}}", config.newVersion)}`,
      args.push === true && "push",
      githubStep,
    ].filter(Boolean);
    if (steps.length > 0) {
      logger.info(`[dry-run] Would ${steps.join(", ")}`);
    }
  } else if (args.release) {
    if (args.commit !== false) {
      const filesToAdd = [config.output, "package.json"].filter(
        (f) => f && typeof f === "string"
      ) as string[];
      execCommand(`git add ${filesToAdd.map((f) => `"${f}"`).join(" ")}`, cwd);
      const msg = config.templates.commitMessage.replaceAll(
        "{{newVersion}}",
        config.newVersion
      );
      execCommand(`git commit -m "${msg}"`, cwd);
    }
    if (args.tag !== false) {
      const msg = config.templates.tagMessage.replaceAll(
        "{{newVersion}}",
        config.newVersion
      );
      const body = config.templates.tagBody.replaceAll(
        "{{newVersion}}",
        config.newVersion
      );
      execCommand(
        `git tag ${config.signTags ? "-s" : ""} -am "${msg}" "${body}"`,
        cwd
      );
    }
    if (args.push === true) {
      execCommand("git push --follow-tags", cwd);
    }
    if (args.github !== false && config.repo?.provider === "github") {
      await githubRelease(config, {
        version: config.newVersion,
        body: markdown.split("\n").slice(2).join("\n"),
      });
    }
  }

  // Publish package optionally
  if (args.publish && dryRun) {
    logger.info("[dry-run] Would publish package to npm");
  } else if (args.publish) {
    if (args.publishTag) {
      config.publish.tag = args.publishTag;
    }
    await npmPublish(config);
  }
}

function _getBumpVersionOptions(
  args: Args<typeof argsSpec>
): BumpVersionOptions {
  if (args.versionSuffix) {
    return {
      suffix: args.versionSuffix,
    };
  }

  for (const type of [
    "major",
    "premajor",
    "minor",
    "preminor",
    "patch",
    "prepatch",
    "prerelease",
  ] as const) {
    const value = args[type];
    if (value) {
      if (type.startsWith("pre")) {
        return {
          type,
          preid: typeof value === "string" ? value : "",
        };
      }
      return {
        type,
      };
    }
  }
}
