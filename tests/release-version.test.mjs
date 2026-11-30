import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { promisify } from "node:util";

import {
    INITIAL_RELEASE_VERSION,
    compareReleaseVersions,
    formatCalVer,
    formatReleaseTag,
    isReleaseVersion,
    nextReleaseVersion,
    parseCalVer,
    parseReleaseTag,
    parseReleaseVersion,
    readPackageReleaseVersion,
    releaseVersionParts,
} from "@for-each-next/wp/release";
import { allocateReleaseVersion } from "../packages/distribution/release-allocation.mjs";

const run = promisify(execFile);
const firstDay = new Date("2026-11-30T23:59:00Z");

async function fixture(context) {
    const root = await mkdtemp(join(tmpdir(), "wp-release-version-"));
    context.after(() => rm(root, { recursive: true, force: true }));
    return root;
}

function git(root, ...args) {
    return execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
}

test("round trips real Gregorian dates and canonical Git tags", () => {
    for (const [version, year, month, day, sequence] of [
        ["2026.1130.0", 2026, 11, 30, 0],
        ["2026.1130.1", 2026, 11, 30, 1],
        ["2026.1201.0", 2026, 12, 1, 0],
        ["2027.101.0", 2027, 1, 1, 0],
        ["2027.101.5", 2027, 1, 1, 5],
        ["2027.109.0", 2027, 1, 9, 0],
        ["2027.201.0", 2027, 2, 1, 0],
        ["2028.229.0", 2028, 2, 29, 0],
        ["2000.229.0", 2000, 2, 29, 0],
        ["2028.229.9007199254740991", 2028, 2, 29, Number.MAX_SAFE_INTEGER],
    ]) {
        assert.equal(parseCalVer(version), version);
        assert.equal(parseReleaseVersion(version), version);
        assert.equal(isReleaseVersion(version), true);
        assert.deepEqual(releaseVersionParts(version), {
            year,
            month,
            day,
            sequence,
        });
        assert.equal(formatCalVer({ year, month, day, sequence }), version);
        assert.equal(formatReleaseTag(version), `v${version}`);
        assert.equal(parseReleaseTag(`v${version}`), version);
        assert.equal(readPackageReleaseVersion({ version }), version);
    }
});

test("rejects invalid dates, padded versions, and development suffixes", () => {
    for (const version of [
        undefined,
        2027.101,
        "0000.101.0",
        "0206.101.0",
        "2027.1.1.5",
        "2027.0101.5",
        "2027.01.01.5",
        "2027.101.05",
        "2027.101.-1",
        "2027.101.0\n",
        "2027.100.0",
        "2027.229.0",
        "1900.229.0",
        "2100.229.0",
        "2028.230.0",
        "2028.431.0",
        "2028.1301.0",
        "2028.101.9007199254740992",
        "2028.101.0-dev",
        "2028.101.0+test",
    ]) {
        assert.equal(isReleaseVersion(version), false);
        assert.throws(() => parseReleaseVersion(version), /YYYY\.MDD\.N/u);
    }
    assert.throws(
        () => parseReleaseTag("2026.1130.0"),
        /Expected a release tag/u,
    );
    assert.throws(() => parseReleaseTag("v2027.0101.5"), /YYYY\.MDD\.N/u);
    assert.throws(
        () => formatCalVer({ year: 2027, month: 2, day: 29, sequence: 0 }),
        /Invalid Gregorian date/u,
    );
    assert.throws(
        () =>
            readPackageReleaseVersion({
                version: INITIAL_RELEASE_VERSION,
                releaseVersion: INITIAL_RELEASE_VERSION,
            }),
        /single version field/u,
    );
});

test("compares numbers and moves to sequence zero on the next UTC date", () => {
    assert.equal(
        compareReleaseVersions("2026.1130.0", INITIAL_RELEASE_VERSION),
        0,
    );
    assert.equal(compareReleaseVersions("2026.1231.12", "2027.101.0"), -1);
    assert.equal(compareReleaseVersions("2028.1101.0", "2028.901.0"), 1);
    assert.equal(compareReleaseVersions("2027.101.10", "2027.101.9"), 1);
    assert.equal(compareReleaseVersions("2027.101.2", "2027.101.10"), -1);
    assert.equal(
        nextReleaseVersion(undefined, firstDay),
        INITIAL_RELEASE_VERSION,
    );
    assert.equal(nextReleaseVersion("2026.1130.9", firstDay), "2026.1130.10");
    assert.equal(
        nextReleaseVersion(
            "2026.1130.9",
            new Date("2026-12-01T08:00:00+08:00"),
        ),
        "2026.1201.0",
    );
    assert.equal(
        nextReleaseVersion("2026.1231.12", new Date("2027-01-01T00:00:00Z")),
        "2027.101.0",
    );
    assert.throws(
        () => nextReleaseVersion("2026.1201.0", firstDay),
        /UTC clock precedes/u,
    );
    assert.throws(
        () => nextReleaseVersion("2026.1130.9007199254740991", firstDay),
        /sequence is exhausted/u,
    );
});

test("npm writes the canonical version verbatim to package metadata and its lock", async (t) => {
    const root = await fixture(t);
    const name = "wp-version-test";
    const manifest = { name, version: INITIAL_RELEASE_VERSION };
    const lock = {
        ...manifest,
        lockfileVersion: 3,
        packages: { "": manifest },
    };
    const options = {
        cwd: root,
        env: { ...process.env, npm_config_cache: join(root, "cache") },
    };
    await writeFile(join(root, "package.json"), JSON.stringify(manifest));
    await writeFile(join(root, "package-lock.json"), JSON.stringify(lock));
    await run(
        "npm",
        [
            "version",
            "2027.101.5",
            "--no-git-tag-version",
            "--ignore-scripts",
            "--offline",
        ],
        options,
    );
    const project = JSON.parse(await readFile(join(root, "package.json")));
    const updatedLock = JSON.parse(
        await readFile(join(root, "package-lock.json")),
    );
    assert.equal(project.version, "2027.101.5");
    assert.equal(updatedLock.version, project.version);
    assert.equal(updatedLock.packages[""].version, project.version);
});

test("reserves the fixed first release and persists retries without regressing", async (t) => {
    const root = await fixture(t);
    git(root, "init", "--quiet");
    const first = {
        selection: "initial",
        initial: true,
        now: new Date("2027-01-01T00:00:00Z"),
    };
    assert.equal(
        await allocateReleaseVersion(root, first),
        INITIAL_RELEASE_VERSION,
    );
    assert.equal(
        await allocateReleaseVersion(root, { ...first, now: firstDay }),
        INITIAL_RELEASE_VERSION,
    );
    await assert.rejects(
        () =>
            allocateReleaseVersion(root, { ...first, selection: "duplicate" }),
        /fixed initial release must be the first reservation/u,
    );
    assert.equal(
        await allocateReleaseVersion(root, {
            selection: "next",
            now: first.now,
        }),
        "2027.101.0",
    );
    await assert.rejects(
        () =>
            allocateReleaseVersion(root, {
                selection: "before",
                now: firstDay,
            }),
        /UTC clock precedes/u,
    );
    await assert.rejects(
        () =>
            allocateReleaseVersion(root, { ...first, current: "2027.101.0" }),
        /reserved an earlier version/u,
    );
    assert.equal(
        await allocateReleaseVersion(root, {
            selection: "next",
            now: firstDay,
        }),
        "2027.101.0",
    );
});

test("separate processes and linked worktrees allocate distinct versions and share retries", async (t) => {
    const temporary = await fixture(t);
    const root = join(temporary, "wp");
    const worktree = join(temporary, "worktree");
    git(temporary, "init", "--quiet", root);
    git(
        root,
        "-c",
        "user.name=Release Test",
        "-c",
        "user.email=release-test@example.invalid",
        "-c",
        "commit.gpgsign=false",
        "commit",
        "--quiet",
        "--allow-empty",
        "-m",
        "Fixture",
    );
    git(root, "worktree", "add", "--quiet", "--detach", worktree);
    await allocateReleaseVersion(root, {
        selection: "initial",
        initial: true,
    });
    const moduleUrl = new URL(
        "../packages/distribution/release-allocation.mjs",
        import.meta.url,
    );
    const child = `
        import { allocateReleaseVersion } from ${JSON.stringify(moduleUrl.href)};
        console.log(await allocateReleaseVersion(process.cwd(), {
            selection: process.argv[1],
            now: new Date(${JSON.stringify(firstDay.toISOString())}),
        }));
    `;
    const selections = ["a", "b", "c", "d", "e", "f", "g", "a", "b", "h"];
    const allocated = await Promise.all(
        selections.map(async (selection, index) => {
            const result = await run(
                process.execPath,
                ["--input-type=module", "-e", child, selection],
                {
                    cwd: index % 2 ? root : worktree,
                },
            );
            return result.stdout.trim();
        }),
    );
    const versions = new Set(allocated);
    assert.equal(versions.size, 8);
    assert.equal(allocated[0], allocated[7]);
    assert.equal(allocated[1], allocated[8]);
    assert.deepEqual(
        [...versions].sort(compareReleaseVersions),
        Array.from({ length: 8 }, (_, index) => `2026.1130.${index + 1}`),
    );
});
