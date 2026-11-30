import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
    copyFile,
    mkdir,
    mkdtemp,
    readFile,
    rm,
    writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";

import { readManifest, runGraph } from "../tools/workspace-manifest.mts";

const platform = {
    directory: ".",
    repository: "For-Each-Next/wp",
    kind: "umbrella",
    dependsOn: [],
};

async function installWorkspaceProgram(root) {
    await mkdir(join(root, "tools"));
    await mkdir(join(root, "packages", "distribution"), { recursive: true });
    await mkdir(join(root, ".github", "scripts"), { recursive: true });
    for (const path of [
        ".github/scripts/workspace-release-artifacts.mjs",
        "tools/workspace.mts",
        "tools/workspace-manifest.mts",
        "tools/workspace-release.mts",
        "packages/distribution/version.mjs",
        "packages/distribution/release.mjs",
        "packages/distribution/release-assets.mjs",
        "packages/distribution/userscripts.mjs",
    ]) {
        await copyFile(
            new URL(`../${path}`, import.meta.url),
            join(root, path),
        );
    }
    return join(root, "tools", "workspace.mts");
}

test("workspace sync updates managed Markdown and rejects content edits", async (t) => {
    const root = await mkdtemp(join(tmpdir(), "wp-workspace-"));
    t.after(() => rm(root, { recursive: true, force: true }));
    const directory = "wp-example";
    const repository = `For-Each-Next/${directory}`;
    const product = join(root, directory);
    const instructions = join(product, "AGENTS.md");
    const program = await installWorkspaceProgram(root);
    const sourcePath = "configs/agent-workflow.md";
    const heading = "## Shared engineering workflow";
    const source = `${heading}\n\nRun npm run verify.`;
    await mkdir(product);
    await mkdir(join(root, "configs"));
    await writeFile(join(root, sourcePath), source + "\n");
    await writeFile(
        join(root, "repositories.json"),
        JSON.stringify({
            rev: "2026.1130.0",
            repositories: [
                platform,
                {
                    directory,
                    repository,
                    kind: "source",
                    dependsOn: ["wp"],
                },
            ],
        }),
    );
    const git = (args) =>
        execFileSync("git", args, { cwd: product, stdio: "pipe" });
    git(["init", "--quiet"]);
    git(["remote", "add", "origin", `https://github.com/${repository}.git`]);

    const local = "\n\n## Local instructions\n\nKeep this product's notes.\n";
    function withManagedBlock(body) {
        const digest = createHash("sha256").update(body).digest("hex");
        const marker = `<!-- wp:workflow ${sourcePath} sha256=${digest} -->`;
        return `# Example\n\n${marker}\n\n${body}\n<!-- /wp:workflow -->${local}`;
    }
    const current = withManagedBlock(source);
    await writeFile(
        instructions,
        withManagedBlock(`${heading}\n\nRun npm test.`),
    );
    const sync = (mode) =>
        spawnSync(process.execPath, [program, "sync", mode], {
            encoding: "utf8",
        });

    const check = sync("check");
    assert.equal(check.status, 1);
    assert.match(check.stderr, /need synchronization/u);
    const diff = sync("diff");
    assert.equal(diff.status, 1);
    assert.match(diff.stdout, /^\+Run npm run verify\.$/mu);
    const apply = sync("apply");
    assert.equal(apply.status, 0, apply.stderr);
    assert.equal(await readFile(instructions, "utf8"), current);
    assert.equal(sync("check").status, 0);

    const edited = current.replace(source, "Edited shared instructions.");
    await writeFile(instructions, edited);
    const conflict = sync("apply");
    assert.equal(conflict.status, 1);
    assert.match(
        conflict.stderr,
        /Conflict in the managed agent instructions/u,
    );
    assert.equal(await readFile(instructions, "utf8"), edited);
});

function repository(id, kind, dependsOn, additional = {}) {
    return {
        directory: id,
        repository: `For-Each-Next/${id}`,
        kind,
        dependsOn,
        ...additional,
    };
}

test("validates and orders the graph while preserving Kanade's script startup order", async (t) => {
    const root = await mkdtemp(join(tmpdir(), "wp-catalog-"));
    t.after(() => rm(root, { recursive: true, force: true }));
    const manifestPath = join(root, "repositories.json");
    const rev = "2026.1130.0";
    const library = repository("wp-kanade-library", "source", ["wp"]);
    const script = (id) =>
        repository(`wp-kanade-${id}`, "script", ["wp", "wp-kanade-library"], {
            build: "build",
            artifact: { id, basename: id },
        });
    const integration = repository(
        "wp-kanade",
        "integration",
        ["wp", "wp-kanade-library"],
        { build: "build" },
    );
    const repositories = [
        integration,
        script("z"),
        library,
        script("a"),
        platform,
    ];
    const write = () =>
        writeFile(manifestPath, JSON.stringify({ rev, repositories }));
    await write();
    assert.deepEqual(
        readManifest(root).repositories.map(({ id }) => id),
        ["wp", "wp-kanade-library", "wp-kanade-z", "wp-kanade-a", "wp-kanade"],
    );
    assert.deepEqual(readManifest(root).repositories.at(-1).dependsOn, [
        "wp",
        "wp-kanade-library",
        "wp-kanade-z",
        "wp-kanade-a",
    ]);

    library.dependsOn.push("wp-kanade");
    await write();
    assert.throws(
        () => readManifest(root),
        /Circular workspace dependency: wp-kanade -> wp-kanade-library -> wp-kanade/u,
    );
    library.dependsOn.pop();

    repositories[3].artifact.basename = "z";
    await write();
    assert.throws(
        () => readManifest(root),
        /Duplicate script artifact basename/u,
    );
    repositories[3].artifact.basename = "a";

    integration.revision = "f".repeat(40);
    await write();
    assert.throws(
        () => readManifest(root),
        /Unknown repository entry 1 field: revision/u,
    );
});

test("runs independent work in parallel and skips only failed dependents", async () => {
    const graph = [
        { id: "wp", dependsOn: [] },
        { id: "a", dependsOn: ["wp"] },
        { id: "b", dependsOn: ["wp"] },
        { id: "c", dependsOn: ["a"] },
        { id: "d", dependsOn: ["b"] },
    ];
    const events = [];
    const independent = Promise.withResolvers();
    const success = await runGraph(
        graph,
        async ({ id }) => {
            events.push(id);
            if (id === "a") {
                await independent.promise;
                throw new Error("build failed");
            }
            if (id === "b") independent.resolve();
        },
        true,
        ({ id }, error) => events.push(`${id}: ${error.message}`),
        2,
    );
    assert.equal(success, false);
    assert.deepEqual(events.slice(0, 3), ["wp", "a", "b"]);
    assert.deepEqual(
        new Set(events.slice(3)),
        new Set(["a: build failed", "d", "c: Blocked by a"]),
    );
});

test("plans and bootstraps from immutable commits without embedding product source", async (t) => {
    const base = await mkdtemp(join(tmpdir(), "wp-selection-test-"));
    t.after(() => rm(base, { recursive: true, force: true }));
    const root = join(base, "workspace");
    const freshRoot = join(base, "fresh");
    await mkdir(root);
    const program = await installWorkspaceProgram(root);
    const manifestPath = join(root, "repositories.json");
    const rev = "2026.1130.0";
    const library = repository("wp-kanade-library", "source", ["wp"]);
    const script = repository(
        "wp-kanade-task",
        "script",
        ["wp", "wp-kanade-library"],
        {
            build: "build",
            artifact: { id: "task", basename: "task" },
        },
    );
    const integration = repository(
        "wp-kanade",
        "integration",
        ["wp", "wp-kanade-library"],
        { build: "build" },
    );
    const repositories = [platform, library, script, integration];
    const git = (cwd, ...args) =>
        execFileSync(
            "git",
            [
                "-c",
                "user.name=Test",
                "-c",
                "user.email=test@example.org",
                "-c",
                "commit.gpgsign=false",
                ...args,
            ],
            { cwd, encoding: "utf8", stdio: "pipe" },
        ).trim();
    const workspace = (...args) =>
        spawnSync(process.execPath, [program, ...args], { encoding: "utf8" });

    const revision = new Map();
    const tree = new Map();
    for (const {
        directory,
        repository: name,
        kind,
        dependsOn,
    } of repositories) {
        const checkout = join(root, directory);
        if (directory !== ".") await mkdir(checkout);
        git(checkout, "init", "--quiet", "--initial-branch=trunk");
        git(
            checkout,
            "remote",
            "add",
            "origin",
            `https://github.com/${name}.git`,
        );
        const id = name.split("/").at(-1);
        const project = { name: id, version: rev };
        const lock = {
            ...project,
            lockfileVersion: 3,
            packages: { "": { ...project } },
        };
        if (kind === "script" || kind === "integration") {
            project.scripts = { build: "node build.mjs" };
            await writeFile(join(checkout, ".gitignore"), "/dist/\n");
            const program =
                kind === "script"
                    ? `
import { writeDistributions } from "../packages/distribution/release.mjs";
await writeDistributions("dist", { version: "2026.1130.0", files: { "task.min.js": "void 0;" } });
`
                    : `
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
const plan = JSON.parse(await readFile(process.env.KANADE_RELEASE_PLAN, "utf8"));
assert.equal(plan.mode, "development");
const script = plan.members.find((member) => member.kind === "script");
const receipt = JSON.parse(await readFile(join(process.env.KANADE_ARTIFACTS, script.id, "build-receipt.json"), "utf8"));
assert.equal(receipt.revision, script.revision);
assert.equal(receipt.version, plan.version);
`;
            await writeFile(join(checkout, "build.mjs"), program);
        }
        if (dependsOn.includes("wp")) {
            const dependencyName = "@for-each-next/wp";
            const pin = `git+https://github.com/For-Each-Next/wp.git#${revision.get("wp")}`;
            project.devDependencies = { [dependencyName]: pin };
            lock.packages[""].devDependencies = project.devDependencies;
            lock.packages[`node_modules/${dependencyName}`] = {
                version: rev,
                resolved: pin.replace(
                    "git+https://github.com/",
                    "git+ssh://git@github.com/",
                ),
            };
        }
        if (dependsOn.includes("wp-kanade-library")) {
            await writeFile(
                join(checkout, "kanade-library.json"),
                JSON.stringify({
                    repository: library.repository,
                    revision: revision.get("wp-kanade-library"),
                }),
            );
        }
        await writeFile(
            join(checkout, "package.json"),
            JSON.stringify(project, null, 4) + "\n",
        );
        await writeFile(
            join(checkout, "package-lock.json"),
            JSON.stringify(lock, null, 4) + "\n",
        );
        if (id === "wp") {
            await writeFile(
                manifestPath,
                JSON.stringify({ rev, repositories }),
            );
            await writeFile(join(root, ".gitignore"), "/wp-*/\n/.cache/\n");
        }
        git(checkout, "add", ".");
        git(checkout, "commit", "--quiet", "-m", "Initialize fixture");
        revision.set(id, git(checkout, "rev-parse", "HEAD"));
        tree.set(id, git(checkout, "rev-parse", "HEAD^{tree}"));
    }

    const planned = workspace("release", "plan");
    assert.equal(planned.status, 0, planned.stderr);
    const plan = JSON.parse(planned.stdout);
    assert.equal(plan.tag, `v${rev}`);
    assert.deepEqual(
        plan.members.map(({ id }) => id),
        [...revision.keys()],
    );
    for (const member of plan.members) {
        assert.equal(member.revision, revision.get(member.id));
        assert.equal(member.tree, tree.get(member.id));
    }
    assert.equal(git(root, "ls-tree", "HEAD", "--", "sources"), "");

    const env = {
        ...process.env,
        GIT_CONFIG_COUNT: String(repositories.length - 1),
    };
    for (const [index, member] of repositories.slice(1).entries()) {
        const mirror = join(base, `${member.directory}.git`);
        git(
            root,
            "clone",
            "--quiet",
            "--bare",
            join(root, member.directory),
            mirror,
        );
        env[`GIT_CONFIG_KEY_${index}`] =
            `url.${pathToFileURL(mirror).href}.insteadOf`;
        env[`GIT_CONFIG_VALUE_${index}`] =
            `https://github.com/${member.repository}.git`;
    }
    git(root, "clone", "--quiet", root, freshRoot);
    git(
        freshRoot,
        "remote",
        "set-url",
        "origin",
        "https://github.com/For-Each-Next/wp.git",
    );
    const fresh = (...args) =>
        spawnSync(
            process.execPath,
            [join(freshRoot, "tools/workspace.mts"), ...args],
            {
                encoding: "utf8",
                cwd: freshRoot,
                env,
            },
        );
    const selection = join(base, "selection.json");
    const selected = Object.fromEntries([...revision].slice(1));
    await writeFile(selection, JSON.stringify(selected));
    const remotePlan = fresh("release", "plan", selection);
    assert.equal(remotePlan.status, 0, remotePlan.stderr);
    assert.deepEqual(JSON.parse(remotePlan.stdout), plan);
    const bootstrap = fresh("bootstrap", "--target", "wp-kanade-task");
    assert.equal(bootstrap.status, 0, bootstrap.stderr);
    assert.equal(
        git(join(freshRoot, "wp-kanade-task"), "rev-parse", "HEAD"),
        revision.get("wp-kanade-task"),
    );
    await assert.rejects(
        readFile(join(freshRoot, "wp-kanade", "package.json")),
        { code: "ENOENT" },
    );
    await writeFile(
        selection,
        JSON.stringify({ ...selected, "wp-kanade-task": "trunk" }),
    );
    assert.match(
        fresh("release", "plan", selection).stderr,
        /full lowercase Git commit for wp-kanade-task/u,
    );

    const build = workspace("build", "--target", "wp-kanade");
    assert.equal(build.status, 0, build.stderr);

    const scriptPath = join(root, "wp-kanade-task");
    const pinPath = join(scriptPath, "kanade-library.json");
    const originalPin = await readFile(pinPath, "utf8");
    await writeFile(
        pinPath,
        JSON.stringify({
            repository: library.repository,
            revision: revision.get("wp"),
        }),
    );
    assert.match(
        workspace("release", "plan").stderr,
        /local changes in wp-kanade-task/u,
    );
    git(
        scriptPath,
        "commit",
        "--quiet",
        "-am",
        "Select another library revision",
    );
    assert.match(
        workspace("release", "plan").stderr,
        /must pin the Kanade library to/u,
    );
    await writeFile(pinPath, originalPin);
    git(scriptPath, "commit", "--quiet", "-am", "Restore the library pin");

    const stamp = workspace("release", "stamp", "2027.101.0");
    assert.equal(stamp.status, 0, stamp.stderr);
    assert.equal(workspace("release", "check").status, 0);
    const stampLock = JSON.parse(
        await readFile(join(scriptPath, "package-lock.json"), "utf8"),
    );
    assert.equal(stampLock.version, "2027.101.0");
    assert.equal(
        stampLock.packages["node_modules/@for-each-next/wp"].version,
        rev,
    );
    assert.match(
        workspace("release", "stamp", rev).stderr,
        /at least 2027\.101\.0/u,
    );
});
