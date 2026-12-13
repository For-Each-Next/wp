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
                    kind: "distribution",
                    dependsOn: ["wp"],
                    build: "build",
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

function product(id) {
    return {
        directory: id,
        repository: `For-Each-Next/${id}`,
        kind: "distribution",
        dependsOn: ["wp"],
        build: "build",
    };
}

test("validates the catalog and orders WP before its dependent products", async (t) => {
    const root = await mkdtemp(join(tmpdir(), "wp-catalog-"));
    t.after(() => rm(root, { recursive: true, force: true }));
    const manifestPath = join(root, "repositories.json");
    const rev = "2026.1130.0";
    const kanade = product("wp-kanade");
    const aranami = product("wp-aranami");
    const repositories = [kanade, aranami, platform];
    const write = () =>
        writeFile(manifestPath, JSON.stringify({ rev, repositories }));
    await write();
    assert.deepEqual(
        readManifest(root).repositories.map(({ id }) => id),
        ["wp", "wp-kanade", "wp-aranami"],
    );
    assert.deepEqual(readManifest(root).repositories[1].dependsOn, ["wp"]);

    kanade.dependsOn.push("wp-aranami");
    aranami.dependsOn.push("wp-kanade");
    await write();
    assert.throws(
        () => readManifest(root),
        /Circular workspace dependency: wp-kanade -> wp-aranami -> wp-kanade/u,
    );
    kanade.dependsOn.pop();
    aranami.dependsOn.pop();

    repositories.push(product("wp-kanade"));
    await write();
    assert.throws(
        () => readManifest(root),
        /Duplicate workspace repository identity/u,
    );
    repositories.pop();

    kanade.revision = "f".repeat(40);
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

test("checks out selected commits and rehearses their distributions", async (t) => {
    const base = await mkdtemp(join(tmpdir(), "wp-selection-test-"));
    t.after(() => rm(base, { recursive: true, force: true }));
    const root = join(base, "workspace");
    const freshRoot = join(base, "fresh");
    await mkdir(root);
    const program = await installWorkspaceProgram(root);
    const manifestPath = join(root, "repositories.json");
    const rev = "2026.1130.0";
    const repositories = [
        platform,
        product("wp-aranami"),
        product("wp-kanade"),
    ];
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
        const project = {
            name: id,
            version: rev,
            scripts: { verify: "node --version" },
        };
        const lock = {
            ...project,
            lockfileVersion: 3,
            packages: { "": { ...project } },
        };
        if (kind === "distribution") {
            project.scripts = {
                build: "node build.mjs",
                verify: "npm run build",
            };
            await writeFile(join(checkout, ".gitignore"), "/dist/\n");
            const program = `
import { execFileSync } from "node:child_process";
import { writeDistributions } from "../packages/distribution/release.mjs";
import { renderUserscript } from "../packages/distribution/userscripts.mjs";
const repository = ${JSON.stringify(name)};
const version = ${JSON.stringify(rev)};
const files = { "fixture.txt": "Product distribution" };
if (repository === "For-Each-Next/wp-kanade") {
    const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
    files["kanade.user.js"] = renderUserscript([
        ["name", "Kanade"],
        ["namespace", "kanade"],
        ["version", version],
        ["description", "Kanade fixture"],
    ], "void 0;");
    files["kanade.min.js"] = "void 0;";
    files["script-index.json"] = "{}";
    files["kanade-release.json"] = JSON.stringify({
        schema: 1,
        version,
        tag: "v" + version,
        source: {
            repository,
            revision: git("rev-parse", "HEAD"),
            tree: git("rev-parse", "HEAD^{tree}"),
        },
    });
}
await writeDistributions("dist", { version, files });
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
    const bootstrap = fresh("bootstrap", "--target", "wp-kanade");
    assert.equal(bootstrap.status, 0, bootstrap.stderr);
    assert.equal(
        git(join(freshRoot, "wp-kanade"), "rev-parse", "HEAD"),
        revision.get("wp-kanade"),
    );
    await assert.rejects(
        readFile(join(freshRoot, "wp-aranami", "package.json")),
        { code: "ENOENT" },
    );
    await writeFile(
        selection,
        JSON.stringify({ ...selected, "wp-kanade": "trunk" }),
    );
    assert.match(
        fresh("release", "plan", selection).stderr,
        /full lowercase Git commit for wp-kanade/u,
    );

    const build = workspace("build", "--target", "wp-kanade");
    assert.equal(build.status, 0, build.stderr);
    assert.match(
        await readFile(
            join(root, "wp-kanade", "dist", "kanade.user.js"),
            "utf8",
        ),
        /@name\s+Kanade/u,
    );
    await assert.rejects(
        readFile(join(root, "wp-aranami", "dist", "fixture.txt")),
        {
            code: "ENOENT",
        },
    );

    const output = join(base, "rehearsal");
    const rehearsal = workspace("release", "build", output);
    assert.equal(rehearsal.status, 0, rehearsal.stderr);
    assert.deepEqual(
        JSON.parse(await readFile(join(output, "release-plan.json"), "utf8")),
        plan,
    );
    for (const { id, revision, tree, kind } of plan.members) {
        const receipt = JSON.parse(
            await readFile(
                join(output, "artifacts", id, "build-receipt.json"),
                "utf8",
            ),
        );
        assert.equal(receipt.id, id);
        assert.equal(receipt.revision, revision);
        assert.equal(receipt.tree, tree);
        assert.equal(receipt.version, rev);
        assert.equal(receipt.assets.length > 0, kind === "distribution");
    }

    const productPath = join(root, "wp-kanade");
    const pinPath = join(productPath, "package.json");
    const originalPin = await readFile(pinPath, "utf8");
    await writeFile(
        pinPath,
        originalPin.replace(revision.get("wp"), revision.get("wp-kanade")),
    );
    assert.match(
        workspace("release", "plan").stderr,
        /local changes in wp-kanade/u,
    );
    git(productPath, "commit", "--quiet", "-am", "Select another WP revision");
    assert.match(
        workspace("release", "plan").stderr,
        /must pin @for-each-next\/wp to the selected WP commit/u,
    );
    await writeFile(pinPath, originalPin);
    git(productPath, "commit", "--quiet", "-am", "Restore the WP pin");

    const stampedVersion = "2027.101.5";
    const stamp = workspace("release", "stamp", stampedVersion);
    assert.equal(stamp.status, 0, stamp.stderr);
    const checked = workspace("release", "check");
    assert.equal(checked.status, 0, checked.stderr);
    assert.equal(
        checked.stdout.trim(),
        `Workspace members use ${stampedVersion}`,
    );
    const stampLock = JSON.parse(
        await readFile(join(productPath, "package-lock.json"), "utf8"),
    );
    assert.equal(stampLock.version, stampedVersion);
    assert.equal(
        stampLock.packages["node_modules/@for-each-next/wp"].version,
        rev,
    );
    assert.match(
        workspace("release", "stamp", rev).stderr,
        /at least 2027\.101\.5/u,
    );
});
