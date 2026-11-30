import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { buildDistributions } from "@for-each-next/wp/build";
import {
    verifyDistributions,
    writeDistributions,
} from "@for-each-next/wp/release";
import {
    renderUserscript,
    releaseAssetBase,
    sha256,
    withIntegrity,
} from "@for-each-next/wp/userscripts";

const version = "2026.1130.0";
const packageMetadata = { version };
const repository = "For-Each-Next/wp-example";
const base = releaseAssetBase(repository, version);
const runtime = "(() => { globalThis.exampleStarted = true; })();\n";
const metadata = [
    ["name", "Example"],
    ["name:zh-TW", "範例"],
    ["namespace", "example"],
    ["version", version],
    ["description", "Example runtime"],
    ["match", "https://example.org/*"],
    ["match", "https://wiki.example.org/*"],
    ["grant", "none"],
    ["noframes"],
];
const files = {
    "example.runtime.js": runtime,
    "example.user.js": renderUserscript([
        ...metadata,
        ["require", withIntegrity(base + "example.runtime.js", runtime)],
    ]),
};

async function fixture(context) {
    const dir = await mkdtemp(join(tmpdir(), "wp-distribution-"));
    context.after(() => rm(dir, { recursive: true, force: true }));
    return dir;
}

test("emits repeatable metadata and a stable release inventory", async (t) => {
    const left = await fixture(t);
    const right = await fixture(t);
    const manifest = await writeDistributions(left, { version, files });
    await writeDistributions(right, {
        version,
        files: Object.fromEntries(Object.entries(files).reverse()),
    });
    assert.deepEqual(
        await verifyDistributions(left, { version, repository }),
        manifest,
    );
    const loader = await readFile(join(left, "example.user.js"), "utf8");
    assert.match(loader, /@name:zh-TW +範例/u);
    assert.match(loader, /^\/\/ @noframes$/mu);
    assert.equal([...loader.matchAll(/^\/\/ @match /gmu)].length, 2);
    for (const name of [
        "manifest.json",
        "SHA256SUMS",
        ...Object.keys(files),
    ]) {
        assert.deepEqual(
            await readFile(join(left, name)),
            await readFile(join(right, name)),
        );
    }
});

test("builds registered targets and keeps the previous distribution on invalid output", async (t) => {
    const root = await fixture(t);
    const directory = join(root, "dist");
    await writeFile(join(root, "LICENSE"), "Product license\n");
    await writeDistributions(directory, { version, files });
    const options = {
        root,
        version,
        targets: ["example", "tool"],
        buildArtifacts: async (name) =>
            new Map([
                [`${name}.min.js`, runtime],
                [`${name}.user.js`, renderUserscript(metadata, runtime)],
            ]),
    };
    const manifest = await buildDistributions(options);
    assert.deepEqual(
        manifest.files.map(({ name }) => name),
        [
            "LICENSE.txt",
            "example.min.js",
            "example.user.js",
            "tool.min.js",
            "tool.user.js",
        ],
    );
    assert.equal(
        await readFile(join(directory, "LICENSE.txt"), "utf8"),
        "Product license\n",
    );
    assert.deepEqual(await verifyDistributions(directory), manifest);

    await assert.rejects(
        buildDistributions({ ...options, targets: ["example", "example"] }),
        /Duplicate build artifact: example\.min\.js/u,
    );
    await assert.rejects(
        buildDistributions({
            ...options,
            buildArtifacts: (name) => new Map([[`${name}.min.js`, "("]]),
        }),
        SyntaxError,
    );
    assert.deepEqual(await verifyDistributions(directory), manifest);
});

test("rejects invalid metadata, unsafe names, and a loader dependency with different bytes", async (t) => {
    const dir = await fixture(t);
    assert.throws(
        () => renderUserscript([...metadata, ["name", "extra"]]),
        /requires one @name/u,
    );
    assert.throws(
        () => renderUserscript([...metadata, ["author", "line\nbreak"]]),
        /Invalid userscript metadata/u,
    );
    await assert.rejects(
        writeDistributions(dir, {
            version,
            files: { "../outside.js": runtime },
        }),
        /Invalid release artifact name/u,
    );
    await assert.rejects(
        writeDistributions(dir, {
            version,
            files: {
                ...files,
                "example.runtime.js": runtime + "// Changed\n",
            },
        }),
        /unverified runtime/u,
    );
});

test("detects changes at the distribution handoff", async (t) => {
    const dir = await fixture(t);
    await writeDistributions(dir, { version, files });
    await assert.rejects(
        verifyDistributions(dir, {
            version,
            repository: "For-Each-Next/wp-other",
        }),
        /unverified runtime/u,
    );
    await writeFile(join(dir, "extra.txt"), "Unlisted");
    await assert.rejects(verifyDistributions(dir, { version }), /inventory/u);
    await rm(join(dir, "extra.txt"));
    await writeFile(
        join(dir, "example.runtime.js"),
        runtime.replace("true", "null"),
    );
    await assert.rejects(
        verifyDistributions(dir, { version }),
        /checksum mismatch/u,
    );
});

test("release rehearsal verifies the built files and an optional exact tag", async (t) => {
    const dir = await fixture(t);
    function command(name, args) {
        return spawnSync(name, args, { cwd: dir, encoding: "utf8" });
    }
    const initialized = command("git", ["init", "--quiet"]);
    assert.equal(initialized.status, 0, initialized.stderr);
    const committed = command("git", [
        "-c",
        "user.name=Test",
        "-c",
        "user.email=user@bogon.com",
        "-c",
        "commit.gpgsign=false",
        "commit",
        "--quiet",
        "--allow-empty",
        "-m",
        "Fixture",
    ]);
    assert.equal(committed.status, 0, committed.stderr);
    await writeFile(
        join(dir, "package.json"),
        JSON.stringify(packageMetadata),
    );
    await writeDistributions(join(dir, "dist"), { version, files });
    const program = fileURLToPath(
        new URL("../tools/release.mjs", import.meta.url),
    );
    const args = [program, "publish", "--dry-run", "--repo", repository];
    const rehearsal = command(process.execPath, args);
    assert.equal(rehearsal.status, 0, rehearsal.stderr);
    assert.deepEqual(JSON.parse(rehearsal.stdout).assets, Object.keys(files));
    assert.notEqual(
        command(process.execPath, [...args, "--tag", `v${version}`]).status,
        0,
    );
    assert.equal(command("git", ["tag", `v${version}`]).status, 0);
    assert.equal(
        command(process.execPath, [...args, "--tag", `v${version}`]).status,
        0,
    );
});

test("verifies a saved distribution using its archived version and runtime URL", async (t) => {
    const dir = await fixture(t);
    const archivedVersion = "2026.11.30.0";
    const archivedFiles = Object.entries(files).map(([name, program]) => [
        name,
        program.replaceAll(version, archivedVersion),
    ]);
    const manifest = {
        version: archivedVersion,
        files: archivedFiles.map(([name, program]) => ({
            name,
            bytes: Buffer.byteLength(program),
            sha256: sha256(program),
        })),
    };
    await Promise.all([
        ...archivedFiles.map(([name, program]) =>
            writeFile(join(dir, name), program),
        ),
        writeFile(join(dir, "manifest.json"), JSON.stringify(manifest)),
        writeFile(
            join(dir, "SHA256SUMS"),
            manifest.files
                .map((file) => `${file.sha256}  ${file.name}\n`)
                .join(""),
        ),
    ]);
    await assert.rejects(verifyDistributions(dir), /YYYY\.MDD\.N/u);
    await assert.rejects(
        writeDistributions(dir, {
            version: archivedVersion,
            files: Object.fromEntries(archivedFiles),
        }),
        /YYYY\.MDD\.N/u,
    );
    assert.deepEqual(
        await verifyDistributions(dir, { repository, archived: true }),
        manifest,
    );
});
