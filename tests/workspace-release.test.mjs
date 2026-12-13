import assert from "node:assert/strict";
import test from "node:test";

import { publishWorkspace } from "../.github/scripts/github-workspace-release.mjs";
import { releaseMembers } from "../.github/scripts/workspace-release-artifacts.mjs";

const initial = "2026.1130.0";
const now = new Date("2026-12-01T01:30Z");

function selection(version = initial, recordDigest = "1".repeat(64)) {
    return [
        ["wp", "umbrella", "release-record.json", recordDigest],
        ["wp-kanade", "distribution", "kanade.user.js", "2".repeat(64)],
        [
            "wp-aranami",
            "distribution",
            "aranami-source.tar.gz",
            "3".repeat(64),
        ],
    ].map(([id, kind, name, sha256], index) => ({
        id,
        kind,
        version,
        tag: `v${version}`,
        repository: `For-Each-Next/${id}`,
        revision: String(index + 1).repeat(40),
        tree: String(index + 4).repeat(40),
        assets: [{ name, bytes: 19, sha256 }],
    }));
}

function mockGitHub() {
    const events = [];
    const repositories = new Map(
        selection().map(({ id }) => [
            id,
            { tags: new Map(), releases: new Map(), assets: new Map() },
        ]),
    );
    let nextId = 42;
    let interrupt;
    const repo = (spec) => repositories.get(spec.id);
    const record = (event) => {
        events.push(event);
        if (event === interrupt) {
            interrupt = undefined;
            throw new Error(`Interrupted at ${event}`);
        }
    };
    const api = {
        commit: async ({ revision, tree }) => ({
            sha: revision,
            tree: { sha: tree },
        }),
        immutableReleases: async () => ({ enabled: true }),
        tag: async (spec) => repo(spec).tags.get(spec.tag),
        tagNames: async (spec) =>
            [...repo(spec).tags.keys()].map((name) => ({ name })),
        async createTag(spec, annotation) {
            record(`tag:${spec.id}`);
            assert(!repo(spec).tags.has(spec.tag));
            repo(spec).tags.set(spec.tag, {
                revision: spec.revision,
                annotation,
            });
        },
        releases: async (spec) =>
            [...repo(spec).releases.values()].map((release) => ({
                ...release,
            })),
        assets: async (spec, id) => [...repo(spec).assets.get(id)],
        async createDraft(spec) {
            record(`draft:${spec.id}`);
            const id = nextId++;
            const draft = {
                id,
                tag_name: spec.tag,
                draft: true,
                prerelease: false,
                html_url: `https://github.com/${spec.repository}/releases/tag/${spec.tag}`,
            };
            assert(!repo(spec).releases.has(spec.tag));
            repo(spec).releases.set(spec.tag, draft);
            repo(spec).assets.set(id, []);
            return { ...draft };
        },
        async upload(spec, id, asset) {
            record(`upload:${spec.id}`);
            const files = repo(spec).assets.get(id);
            assert(!files.some(({ name }) => name === asset.name));
            files.push({
                id: nextId++,
                name: asset.name,
                size: asset.bytes,
                state: "uploaded",
                digest: `sha256:${asset.sha256}`,
            });
        },
        async removeUnfinishedAsset(spec, id) {
            record(`discard-starter:${spec.id}`);
            for (const [key, entries] of repo(spec).assets) {
                repo(spec).assets.set(
                    key,
                    entries.filter((file) => file.id !== id),
                );
            }
        },
        async publish(spec, id, latest) {
            record(`publish:${spec.id}:${latest}`);
            const draft = repo(spec).releases.get(spec.tag);
            assert(draft.draft && draft.id === id);
            draft.draft = false;
            draft.immutable = true;
            if (latest) repo(spec).latest = draft;
            return { ...draft };
        },
        latest: async (spec) => repo(spec).latest,
        async setLatest(spec, id) {
            record(`latest:${spec.id}`);
            const release = [...repo(spec).releases.values()].find(
                (entry) => entry.id === id,
            );
            assert.equal(release.draft, false);
            repo(spec).latest = release;
            return { ...release };
        },
        async verifyPublicAssets(spec, stable) {
            record(`verify:${spec.id}:${stable ? "stable" : "versioned"}`);
            const release = stable
                ? repo(spec).latest
                : repo(spec).releases.get(spec.tag);
            assert.equal(release?.draft, false);
            assert.equal(release?.tag_name, spec.tag);
        },
    };
    return {
        api,
        events,
        repo,
        failOnceAt: (event) => {
            interrupt = event;
        },
        publish: (releases = selection()) =>
            publishWorkspace(api, releases, () => {}, now),
    };
}

test("selects exactly WP, Aranami, and Kanade for release verification", () => {
    const members = selection();
    const plan = { version: initial, tag: `v${initial}`, members };
    assert.deepEqual(releaseMembers(plan), members);
    assert.throws(
        () => releaseMembers({ ...plan, members: members.slice(0, 2) }),
        /must contain WP, Aranami, and Kanade/u,
    );
    const other = {
        ...members[2],
        id: "wp-other",
        repository: "For-Each-Next/wp-other",
    };
    assert.throws(
        () => releaseMembers({ ...plan, members: [...members, other] }),
        /Invalid release member wp-other/u,
    );
});

test("stages every member and advances Kanade Latest before releasing WP", async () => {
    const mock = mockGitHub();
    await mock.publish();
    assert.equal(mock.events[0], "tag:wp");
    const staged = mock.events.filter((entry) => entry.startsWith("upload:"));
    assert.equal(staged.length, 3);
    const publication = mock.events.slice(
        mock.events.indexOf("publish:wp-aranami:true"),
    );
    assert.deepEqual(publication, [
        "publish:wp-aranami:true",
        "verify:wp-aranami:versioned",
        "publish:wp-kanade:false",
        "verify:wp-kanade:versioned",
        "latest:wp-kanade",
        "verify:wp-kanade:stable",
        "publish:wp:true",
        "verify:wp:versioned",
    ]);

    mock.events.length = 0;
    await mock.publish();
    assert.deepEqual(mock.events, [
        "verify:wp-aranami:versioned",
        "verify:wp-kanade:versioned",
        "verify:wp-kanade:stable",
        "verify:wp:versioned",
    ]);
});

test("resumes after a partial publication with the latest Kanade pointer held back", async () => {
    const mock = mockGitHub();
    const [wp, kanade] = selection();
    mock.failOnceAt("verify:wp-kanade:versioned");
    await assert.rejects(
        mock.publish(),
        /Interrupted at verify:wp-kanade:versioned/u,
    );
    assert.equal(mock.repo(kanade).releases.get(kanade.tag).draft, false);
    assert.equal(mock.repo(kanade).latest, undefined);
    assert.equal(mock.repo(wp).releases.get(wp.tag).draft, true);

    mock.events.length = 0;
    await mock.publish();
    assert.deepEqual(mock.events, [
        "verify:wp-aranami:versioned",
        "verify:wp-kanade:versioned",
        "latest:wp-kanade",
        "verify:wp-kanade:stable",
        "publish:wp:true",
        "verify:wp:versioned",
    ]);
});

test("a changed artifact set cannot resume an existing WP reservation", async () => {
    const mock = mockGitHub();
    mock.failOnceAt("tag:wp-aranami");
    await assert.rejects(mock.publish(), /Interrupted/u);
    await assert.rejects(
        mock.publish(selection(initial, "7".repeat(64))),
        /reserves a different release plan/u,
    );
    assert.equal(mock.events.filter((entry) => entry === "tag:wp").length, 1);
    await mock.publish();
});

test("rejects a release with a competing Git tag before publication", async () => {
    const mock = mockGitHub();
    const [, , aranami] = selection();
    mock.repo(aranami).tags.set(aranami.tag, { revision: "8".repeat(40) });
    await assert.rejects(mock.publish(), /must resolve to/u);
    assert.deepEqual(mock.events, []);
});

test("detects mismatched upload digests without replacing any asset", async () => {
    const mock = mockGitHub();
    const [, , aranami] = selection();
    mock.failOnceAt("publish:wp-aranami:true");
    await assert.rejects(mock.publish(), /Interrupted/u);
    const id = mock.repo(aranami).releases.get(aranami.tag).id;
    mock.repo(aranami).assets.get(id)[0].digest = "sha256:mismatched";
    mock.events.length = 0;
    await assert.rejects(mock.publish(), /Unexpected uploaded release asset/u);
    assert.deepEqual(mock.events, []);
});

test("recovers a known empty upload starter still present on a matching draft", async () => {
    const mock = mockGitHub();
    const [, , aranami] = selection();
    mock.failOnceAt("upload:wp-aranami");
    await assert.rejects(mock.publish(), /Interrupted/u);
    const id = mock.repo(aranami).releases.get(aranami.tag).id;
    mock.repo(aranami).assets.get(id).push({
        id: 1000,
        name: aranami.assets[0].name,
        state: "starter",
        size: 0,
    });

    mock.events.length = 0;
    await mock.publish();
    assert.deepEqual(mock.events.slice(0, 2), [
        "discard-starter:wp-aranami",
        "upload:wp-aranami",
    ]);
});

test("incomplete newer reservations and older retries always block regression", async () => {
    const mock = mockGitHub();
    await mock.publish();
    const next = selection("2026.1201.0", "9".repeat(64));
    mock.failOnceAt("draft:wp-aranami");
    await assert.rejects(mock.publish(next), /Interrupted/u);
    mock.events.length = 0;
    await assert.rejects(
        mock.publish(),
        /already reserved the newer release/u,
    );
    await assert.rejects(
        mock.publish(selection("2026.1201.1")),
        /Finish WP release 2026.1201.0/u,
    );
    assert.deepEqual(mock.events, []);
    await mock.publish(next);
});

test("rejects a proposed version out of sequence under the UTC release day", async () => {
    const mock = mockGitHub();
    await mock.publish();
    mock.events.length = 0;
    await assert.rejects(
        mock.publish(selection("2026.1201.5")),
        /next WP release version is 2026.1201.0/u,
    );
    assert.deepEqual(mock.events, []);
});

test("requires immutable release settings before creating any tag or draft", async () => {
    const mock = mockGitHub();
    mock.api.immutableReleases = async ({ id }) => ({
        enabled: id !== "wp-kanade",
    });
    await assert.rejects(
        mock.publish(),
        /Immutable releases must be enabled in For-Each-Next\/wp-kanade/u,
    );
    assert.deepEqual(mock.events, []);
});

test("restores the prior immutable Latest after a failed stable download", async () => {
    const mock = mockGitHub();
    await mock.publish();
    mock.events.length = 0;
    const next = selection("2026.1201.0", "9".repeat(64));
    const [wp, kanade] = next;
    mock.failOnceAt("verify:wp-kanade:stable");
    await assert.rejects(
        mock.publish(next),
        /Interrupted at verify:wp-kanade:stable/u,
    );
    assert.equal(mock.repo(kanade).latest.tag_name, "v2026.1130.0");
    assert.equal(mock.repo(wp).releases.get(wp.tag).draft, true);

    await mock.publish(next);
    assert.equal(mock.repo(kanade).latest.tag_name, kanade.tag);
});

test("a completed release replay preserves a deliberate rollback of Latest", async () => {
    const mock = mockGitHub();
    await mock.publish();
    const next = selection("2026.1201.0", "9".repeat(64));
    await mock.publish(next);
    const [, kanade] = next;
    const previous = mock.repo(kanade).releases.get("v2026.1130.0");
    mock.repo(kanade).latest = previous;
    mock.events.length = 0;

    await assert.rejects(
        mock.publish(next),
        /is not the latest Kanade release/u,
    );
    assert.equal(mock.repo(kanade).latest.id, previous.id);
    assert.deepEqual(mock.events, [
        "verify:wp-aranami:versioned",
        "verify:wp-kanade:versioned",
    ]);
});
