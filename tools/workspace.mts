import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
    existsSync,
    lstatSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    realpathSync,
    renameSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import {
    basename,
    dirname,
    isAbsolute,
    join,
    relative,
    resolve,
    sep,
} from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import {
    compareReleaseVersions,
    nextReleaseVersion,
    parseCalVer,
} from "../packages/distribution/version.mjs";
import {
    dependencyOrder,
    git,
    manifestName,
    readManifest,
    repositoryUrl,
    runGraph,
    type Repository,
    type Workspace,
} from "./workspace-manifest.mts";
import {
    assertCheckout,
    assertClean,
    checkVersion,
    developmentPlan,
    releasePlan,
    type ReleasePlan,
} from "./workspace-release.mts";

const root = realpathSync(fileURLToPath(new URL("..", import.meta.url)));
const sourcePath = "configs/agent-workflow.md";
const marker = "<!-- wp:workflow";
const endMarker = "<!-- /wp:workflow -->";
const caches = {
    npm_config_cache:
        process.env.npm_config_cache ?? join(root, ".cache", "npm"),
    UV_CACHE_DIR: process.env.UV_CACHE_DIR ?? join(root, ".cache", "uv"),
};

function jobs() {
    const value = Number(process.env.WP_WORKSPACE_JOBS ?? 3);
    if (!Number.isSafeInteger(value) || value < 1) {
        throw new Error("WP_WORKSPACE_JOBS must be a positive integer");
    }
    return value;
}

async function run(
    command: string,
    args: string[],
    cwd: string,
    extraEnvironment: NodeJS.ProcessEnv = {},
) {
    return new Promise<void>((resolveRun, reject) => {
        const child = spawn(command, args, {
            cwd,
            env: { ...process.env, ...extraEnvironment },
            stdio: "inherit",
        });
        child.once("error", reject);
        child.once("close", (code, signal) => {
            if (code === 0) resolveRun();
            else
                reject(
                    new Error(
                        `${command} ${args.join(" ")} exited with ${code ?? signal}`,
                    ),
                );
        });
    });
}

function hash(text: string) {
    return createHash("sha256").update(text).digest("hex");
}

function readManagedBlock(file: string) {
    const lines = file.split("\n");
    const start = lines.findIndex((line) => line.startsWith(marker));
    const end = lines.lastIndexOf(endMarker);
    if (start === -1 && end === -1) {
        return null;
    }
    const digest = lines[start]?.match(
        /^<!-- wp:workflow configs\/agent-workflow\.md sha256=([a-f0-9]{64}) -->$/u,
    )?.[1];
    const body = lines.slice(start + 2, end).join("\n");
    if (
        !digest ||
        end <= start ||
        lines[start + 1] !== "" ||
        digest !== hash(body) ||
        lines.slice(start + 1).some((line) => line.startsWith(marker)) ||
        lines.indexOf(endMarker) !== end
    ) {
        throw new Error("Conflict in the managed agent instructions");
    }
    return { lines, start, end, body };
}

function synchronize(directory: string, mode: string | undefined) {
    const path = join(directory, "AGENTS.md");
    const file = readFileSync(path, "utf8");
    const managed = readManagedBlock(file);
    const source = readFileSync(join(root, sourcePath), "utf8").trimEnd();
    if (managed?.body === source) {
        return;
    }
    const block = `${marker} ${sourcePath} sha256=${hash(source)} -->\n\n${source}\n${endMarker}`;
    const updated = managed
        ? [
              ...managed.lines.slice(0, managed.start),
              block,
              ...managed.lines.slice(managed.end + 1),
          ].join("\n")
        : `${file.trimEnd()}\n\n${block}\n`;
    if (mode === "apply") {
        writeFileSync(path, updated);
        return;
    }
    if (mode === "diff") {
        console.log(`--- ${path}\n+++ ${sourcePath}`);
        if (managed) {
            console.log(
                managed.lines
                    .slice(managed.start, managed.end + 1)
                    .map((line) => `-${line}`)
                    .join("\n"),
            );
        }
        console.log(
            block
                .split("\n")
                .map((line) => `+${line}`)
                .join("\n"),
        );
    }
    throw new Error("Shared agent instructions need synchronization");
}

async function operate(
    operation: string,
    item: Repository,
    mode?: string,
    buildEnvironment: NodeJS.ProcessEnv = {},
) {
    const directory = join(root, item.directory);
    if (operation === "bootstrap" && !existsSync(directory)) {
        await run(
            "git",
            ["clone", repositoryUrl(item.repository), directory],
            root,
        );
        assertCheckout(directory, item);
        return;
    }
    assertCheckout(directory, item);
    switch (operation) {
        case "bootstrap":
            console.log(`${item.id}: reused existing checkout`);
            break;
        case "status":
            console.log(
                `${item.id}\n${git(directory, ["status", "--short", "--branch"])}`,
            );
            break;
        case "fetch":
            await run("git", ["fetch", "origin"], directory);
            break;
        case "update":
            assertClean(directory, item);
            git(directory, ["symbolic-ref", "--quiet", "HEAD"]);
            git(directory, ["rev-parse", "--verify", "@{upstream}"]);
            await run("git", ["fetch", "origin"], directory);
            await run("git", ["merge", "--ff-only", "@{upstream}"], directory);
            break;
        case "install":
            await run("npm", ["ci", "--prefer-offline"], directory, caches);
            if (item.verification.uv) {
                await run(
                    "uv",
                    ["sync", "--locked", "--dev"],
                    directory,
                    caches,
                );
            }
            if (item.verification.browser) {
                await run(
                    "npm",
                    [
                        "exec",
                        "--offline",
                        "--",
                        "playwright",
                        "install",
                        "chromium",
                    ],
                    directory,
                    caches,
                );
            }
            break;
        case "validate":
            await run("npm", ["run", item.verification.script], directory, {
                ...caches,
                ...buildEnvironment,
            });
            break;
        case "build":
            if (item.build) {
                await run("npm", ["run", item.build], directory, {
                    ...caches,
                    ...buildEnvironment,
                });
            }
            break;
        case "sync":
            synchronize(directory, mode);
            break;
    }
}

function stagePlan(directory: string, plan: ReleasePlan) {
    const file = join(directory, "release-plan.json");
    writeFileSync(file, JSON.stringify(plan, null, 2) + "\n");
    const artifacts = join(directory, "artifacts");
    mkdirSync(artifacts);
    return { file, artifacts };
}

async function buildWorkspace(
    repositories: Repository[],
    operation: "build" | "validate",
    directory: string,
    plan?: ReleasePlan,
    planError?: unknown,
): Promise<boolean> {
    const staging = plan && stagePlan(directory, plan);
    const releaseTools =
        plan &&
        (await import("../.github/scripts/workspace-release-artifacts.mjs"));
    const members = new Map(
        plan?.members.map((member) => [
            member.id,
            { ...member, version: plan.version, tag: plan.tag },
        ]),
    );
    return runGraph(
        repositories,
        async (item) => {
            if (item.kind === "integration" && planError) throw planError;
            const buildEnvironment =
                item.kind === "integration" && staging
                    ? {
                          KANADE_RELEASE_PLAN: staging.file,
                          KANADE_ARTIFACTS: staging.artifacts,
                      }
                    : {};
            await operate(operation, item, undefined, buildEnvironment);
            const member = members.get(item.id);
            if (
                staging &&
                member &&
                (plan?.mode !== "development" || item.kind === "script")
            ) {
                await releaseTools!.writeBuildReceipt(
                    member,
                    join(root, item.directory),
                    join(staging.artifacts, item.id),
                );
            }
        },
        true,
        report,
        jobs(),
    );
}

function report(item: Repository, error: unknown) {
    console.error(
        `${item.id}: ${error instanceof Error ? error.message : String(error)}`,
    );
}

async function work(
    operation: string,
    workspace: Workspace,
    target?: string,
    mode?: string,
) {
    const includeDependencies = [
        "bootstrap",
        "install",
        "validate",
        "build",
    ].includes(operation);
    const repositories = target
        ? includeDependencies
            ? dependencyOrder(workspace.repositories, [target])
            : workspace.repositories.filter(({ id }) => id === target)
        : workspace.repositories;
    if (!repositories.length)
        throw new Error(`Unknown workspace target: ${target}`);
    const selected =
        operation === "sync"
            ? repositories.filter(({ id }) => id !== "wp")
            : repositories;
    if (operation === "validate" || operation === "build") {
        const integration = selected.find(
            ({ kind }) => kind === "integration",
        );
        const scratch = mkdtempSync(join(tmpdir(), "wp-build-"));
        try {
            let plan;
            let planError;
            if (integration) {
                try {
                    plan = developmentPlan(root, workspace, integration);
                } catch (error) {
                    planError = error;
                }
            }
            return await buildWorkspace(
                selected,
                operation,
                scratch,
                plan,
                planError,
            );
        } finally {
            rmSync(scratch, { recursive: true, force: true });
        }
    }
    return runGraph(
        selected,
        (item) => operate(operation, item, mode),
        includeDependencies,
        report,
        jobs(),
    );
}

async function versionMetadata(workspace: Workspace, requested?: string) {
    const version =
        requested === undefined ? workspace.rev : parseCalVer(requested);
    if (compareReleaseVersions(version, workspace.rev) < 0) {
        throw new Error(`Workspace version must be at least ${workspace.rev}`);
    }
    const entries = workspace.repositories
        .filter(({ release }) => release)
        .map((item) => {
            const directory = join(root, item.directory);
            assertCheckout(directory, item);
            const read = (name: string) =>
                readFileSync(join(directory, name), "utf8");
            const current =
                requested === undefined
                    ? version
                    : parseCalVer(JSON.parse(read("package.json")).version);
            const { project } = checkVersion(read, current, item.id);
            if (compareReleaseVersions(version, current) < 0) {
                throw new Error(
                    `${item.id} version ${current} exceeds ${version}`,
                );
            }
            return { item, directory, project, read };
        });
    if (requested === undefined) {
        console.log(`Workspace members use ${version}`);
        return;
    }

    for (const { item, directory, project, read } of entries) {
        if (project.scripts?.["version:sync"]) {
            await run(
                "npm",
                ["run", "version:sync", "--", version],
                directory,
                caches,
            );
        } else {
            await run(
                "npm",
                [
                    "version",
                    version,
                    "--no-git-tag-version",
                    "--allow-same-version",
                    "--ignore-scripts",
                ],
                directory,
                caches,
            );
        }
        checkVersion(read, version, item.id);
    }
    const path = join(root, manifestName);
    const source = readFileSync(path, "utf8");
    const catalog = JSON.parse(source);
    const indent = source.match(/\n([ \t]+)"/u)?.[1] ?? "    ";
    writeFileSync(
        path,
        JSON.stringify({ ...catalog, rev: version }, null, indent) + "\n",
    );
}

async function rehearse(outputPath: string): Promise<boolean> {
    const requested = resolve(outputPath);
    const parent = realpathSync(dirname(requested));
    const output = join(parent, basename(requested));
    const position = relative(root, output);
    if (
        position !== ".." &&
        !position.startsWith(`..${sep}`) &&
        !isAbsolute(position)
    ) {
        throw new Error(
            "Create the release output directory outside the workspace checkout",
        );
    }
    if (lstatSync(output, { throwIfNoEntry: false })) {
        throw new Error(`Choose a new release output directory: ${output}`);
    }
    const plan = await releasePlan(root);
    const staging = mkdtempSync(join(parent, ".wp-release-"));
    try {
        if (!(await buildWorkspace(plan.members, "validate", staging, plan)))
            return false;
        renameSync(staging, output);
        console.log(`Verified ${plan.tag} at ${output}`);
        return true;
    } finally {
        rmSync(staging, { recursive: true, force: true });
    }
}

async function release(mode: string, argument?: string, initial = false) {
    if (mode === "plan") {
        console.log(JSON.stringify(await releasePlan(root, argument)));
        return true;
    }
    if (mode === "build" && argument) return rehearse(argument);

    const workspace = readManifest(root);
    if (mode === "allocate") {
        const { allocateReleaseVersion } =
            await import("../packages/distribution/release-allocation.mjs");
        console.log(
            await allocateReleaseVersion(root, {
                selection: argument,
                current: workspace.rev,
                initial,
            }),
        );
    } else if (mode === "next") {
        console.log(nextReleaseVersion(workspace.rev));
    } else {
        await versionMetadata(workspace, argument);
    }
    return true;
}

const usage = [
    "Usage: workspace bootstrap|status|fetch|update|install|validate|build [--target <id>]",
    "       workspace sync check|diff|apply [--target <id>]",
    "       workspace release check|next|allocate <selection> [--initial]",
    "       workspace release stamp <version>|plan [<selection.json>]|build <new-output-directory>",
].join("\n");

try {
    const { positionals, values } = parseArgs({
        allowPositionals: true,
        options: {
            target: { type: "string" },
            initial: { type: "boolean" },
            help: { type: "boolean" },
        },
    });
    const [operation, mode, argument] = positionals;
    if (values.help) {
        console.log(usage);
    } else if (
        operation === "release" &&
        !values.target &&
        positionals.length <= 3 &&
        (mode === "allocate"
            ? Boolean(argument)
            : !values.initial &&
              (mode === "plan" ||
                  (["stamp", "build"].includes(mode) && Boolean(argument)) ||
                  (["check", "next"].includes(mode) && !argument)))
    ) {
        if (!(await release(mode, argument, values.initial)))
            process.exitCode = 1;
    } else if (
        !values.initial &&
        !argument &&
        (operation === "sync"
            ? ["check", "diff", "apply"].includes(mode)
            : !mode &&
              [
                  "bootstrap",
                  "status",
                  "fetch",
                  "update",
                  "install",
                  "validate",
                  "build",
              ].includes(operation))
    ) {
        if (!(await work(operation, readManifest(root), values.target, mode)))
            process.exitCode = 1;
    } else {
        console.error(usage);
        process.exitCode = 2;
    }
} catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
}
