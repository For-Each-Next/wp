import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

import { missingReleaseAssets } from "../../packages/distribution/release-assets.mjs";
import { sha256 } from "../../packages/distribution/userscripts.mjs";
import {
    compareReleaseVersions,
    INITIAL_RELEASE_VERSION,
    nextReleaseVersion,
    parseReleaseTag,
} from "../../packages/distribution/version.mjs";

const apiBase = "https://api.github.com/";
const uploadBase = "https://uploads.github.com/";
const releasePageSize = 100;
const requestTimeout = 60_000;

function releasePath(spec, suffix = "") {
    return `repos/${spec.repository}/releases${suffix}`;
}

function gitPath(spec, suffix) {
    return `repos/${spec.repository}/git/${suffix}`;
}

function assertBytes(bytes, asset, label) {
    if (bytes.length !== asset.bytes || sha256(bytes) !== asset.sha256) {
        throw new Error(`${label} has an unexpected byte length or SHA-256`);
    }
}

async function retry(read) {
    for (const wait of [0, 1000, 3000]) {
        if (wait) await delay(wait);
        try {
            return await read();
        } catch (error) {
            if (wait === 3000) throw error;
        }
    }
}

export function githubReleaseApi(token) {
    if (!token) throw new Error("A scoped GitHub release token is required");

    async function request(path, { method = "GET", json, bytes } = {}) {
        const url = new URL(path, bytes ? uploadBase : apiBase);
        async function send() {
            const response = await fetch(url, {
                method,
                redirect: "error",
                signal: AbortSignal.timeout(requestTimeout),
                headers: {
                    Accept: "application/vnd.github+json",
                    Authorization: `Bearer ${token}`,
                    "X-GitHub-Api-Version": "2022-11-28",
                    ...(json && { "Content-Type": "application/json" }),
                    ...(bytes && {
                        "Content-Type": "application/octet-stream",
                    }),
                },
                body: bytes ?? (json && JSON.stringify(json)),
            });
            if (method === "GET" && response.status === 404) return undefined;
            if (response.status === 204) return undefined;
            const body = await response.json().catch(() => ({}));
            if (!response.ok) {
                throw new Error(
                    `${method} ${url.pathname} failed (${response.status})${body.message ? `: ${body.message}` : ""}`,
                );
            }
            return body;
        }
        return method === "GET" ? retry(send) : send();
    }

    async function list(path) {
        const entries = [];
        for (let page = 1; ; page++) {
            const results = await request(
                `${path}?per_page=${releasePageSize}&page=${page}`,
            );
            if (!Array.isArray(results)) {
                throw new Error(`GitHub returned no list for ${path}`);
            }
            entries.push(...results);
            if (results.length < releasePageSize) return entries;
        }
    }

    async function readTag(spec) {
        const ref = await request(gitPath(spec, `ref/tags/${spec.tag}`));
        if (!ref) return undefined;
        let { object } = ref;
        let annotation;
        while (object.type === "tag") {
            const tag = await request(gitPath(spec, `tags/${object.sha}`));
            if (
                object === ref.object &&
                tag.tag === spec.tag &&
                tag.object.type === "commit"
            ) {
                annotation = tag.message.trimEnd();
            }
            object = tag.object;
        }
        if (object.type !== "commit") {
            throw new Error(
                `${spec.repository} ${spec.tag} must tag a commit`,
            );
        }
        return { revision: object.sha, annotation };
    }

    return {
        commit: (spec) => request(gitPath(spec, `commits/${spec.revision}`)),
        immutableReleases: (spec) =>
            request(`repos/${spec.repository}/immutable-releases`),
        tag: readTag,
        tagNames: (spec) => list(`repos/${spec.repository}/tags`),
        async createTag(spec, annotation) {
            const target = annotation
                ? await request(gitPath(spec, "tags"), {
                      method: "POST",
                      json: {
                          tag: spec.tag,
                          message: annotation,
                          object: spec.revision,
                          type: "commit",
                      },
                  })
                : { sha: spec.revision };
            await request(gitPath(spec, "refs"), {
                method: "POST",
                json: { ref: `refs/tags/${spec.tag}`, sha: target.sha },
            });
        },
        releases: (spec) => list(releasePath(spec)),
        latest: (spec) => request(releasePath(spec, "/latest")),
        assets: (spec, id) => list(releasePath(spec, `/${id}/assets`)),
        createDraft: (spec) =>
            request(releasePath(spec), {
                method: "POST",
                json: {
                    tag_name: spec.tag,
                    name: spec.tag,
                    body: spec.body,
                    draft: true,
                    prerelease: false,
                },
            }),
        async upload(spec, id, asset) {
            const bytes = await readFile(
                join(spec.assetDirectory, asset.name),
            );
            assertBytes(bytes, asset, `Local release asset ${asset.name}`);
            return request(
                releasePath(
                    spec,
                    `/${id}/assets?name=${encodeURIComponent(asset.name)}`,
                ),
                { method: "POST", bytes },
            );
        },
        removeUnfinishedAsset: (spec, id) =>
            request(releasePath(spec, `/assets/${id}`), { method: "DELETE" }),
        publish: (spec, id, latest) =>
            request(releasePath(spec, `/${id}`), {
                method: "PATCH",
                json: { draft: false, make_latest: latest ? "true" : "false" },
            }),
        setLatest: (spec, id) =>
            request(releasePath(spec, `/${id}`), {
                method: "PATCH",
                json: { make_latest: "true" },
            }),
        async verifyPublicAssets(spec, stable) {
            const path = stable ? "latest/download" : `download/${spec.tag}`;
            const base = `https://github.com/${spec.repository}/releases/${path}`;
            await Promise.all(
                spec.assets.map((asset) => {
                    const url = `${base}/${encodeURIComponent(asset.name)}`;
                    return retry(async () => {
                        const response = await fetch(url, {
                            signal: AbortSignal.timeout(requestTimeout),
                            cache: "no-store",
                        });
                        if (!response.ok) {
                            throw new Error(
                                `GET ${url} failed (${response.status})`,
                            );
                        }
                        assertBytes(
                            Buffer.from(await response.arrayBuffer()),
                            asset,
                            url,
                        );
                    });
                }),
            );
        },
    };
}

function phase({ kind }) {
    if (kind === "integration") return 1;
    if (kind === "umbrella") return 2;
    return 0;
}

function checkTag(spec, tag, required, annotation) {
    if ((required || tag) && tag?.revision !== spec.revision) {
        throw new Error(
            `${spec.repository} ${spec.tag} must resolve to ${spec.revision}`,
        );
    }
    if (annotation && tag?.annotation !== annotation) {
        throw new Error(
            `${spec.repository} ${spec.tag} reserves a different release plan`,
        );
    }
}

function checkRelease(spec, release) {
    if (
        !Number.isSafeInteger(release.id) ||
        release.id <= 0 ||
        release.tag_name !== spec.tag ||
        typeof release.draft !== "boolean" ||
        release.prerelease !== false ||
        (!release.draft && release.immutable !== true)
    ) {
        throw new Error(
            `Conflicting release in ${spec.repository} for ${spec.tag}`,
        );
    }
}

function canonicalVersion(tag) {
    try {
        return parseReleaseTag(tag);
    } catch {
        return undefined;
    }
}

function newerTag(tag, version) {
    const other = canonicalVersion(tag);
    return other && compareReleaseVersions(other, version) > 0;
}

function unfinishedDraftAssets(uploaded, spec, draft) {
    return draft
        ? uploaded.filter(
              (asset) =>
                  asset.state === "starter" &&
                  asset.size === 0 &&
                  !asset.digest &&
                  Number.isSafeInteger(asset.id) &&
                  asset.id > 0 &&
                  spec.assets.some(({ name }) => name === asset.name),
          )
        : [];
}

async function preflight(api, spec) {
    const [commit, tag, releases, settings] = await Promise.all([
        api.commit(spec),
        api.tag(spec),
        api.releases(spec),
        api.immutableReleases(spec),
    ]);
    if (settings?.enabled !== true) {
        throw new Error(
            `Immutable releases must be enabled in ${spec.repository}`,
        );
    }
    if (commit?.sha !== spec.revision || commit.tree?.sha !== spec.tree) {
        throw new Error(
            `${spec.repository} does not expose the planned commit and tree`,
        );
    }
    const newer = releases.find(({ tag_name: name }) =>
        newerTag(name, spec.version),
    );
    if (newer) {
        throw new Error(
            `${spec.repository} already stages or publishes the newer ${newer.tag_name}`,
        );
    }
    const matches = releases.filter(({ tag_name: name }) => name === spec.tag);
    if (matches.length > 1) {
        throw new Error(
            `Multiple releases match ${spec.repository} ${spec.tag}`,
        );
    }
    const [release] = matches;
    checkTag(spec, tag, Boolean(release));
    if (release) {
        checkRelease(spec, release);
        const uploaded = await api.assets(spec, release.id);
        const unfinished = unfinishedDraftAssets(
            uploaded,
            spec,
            release.draft,
        );
        const pending = missingReleaseAssets(
            uploaded.filter((asset) => !unfinished.includes(asset)),
            spec.assets,
        );
        if (!release.draft && pending.length) {
            throw new Error(
                `Published assets are incomplete for ${spec.repository} ${spec.tag}`,
            );
        }
    }
    return { spec, release, tag, releases };
}

async function ensureTag(api, spec, annotation) {
    let tag = await api.tag(spec);
    if (!tag) {
        try {
            await api.createTag(spec, annotation);
        } catch (error) {
            tag = await api.tag(spec);
            if (!tag) throw error;
        }
        tag ??= await api.tag(spec);
    }
    checkTag(spec, tag, true, annotation);
}

async function reserveVersion(api, { spec, releases, tag }, now) {
    const record = spec.assets.find(
        ({ name }) => name === "release-record.json",
    );
    if (!record) throw new Error("WP must publish the release record");
    const annotation = `WP release record SHA-256 ${record.sha256}`;
    const tags = await api.tagNames(spec);
    const previous = tags
        .map(({ name }) => canonicalVersion(name))
        .filter((version) => version && version !== spec.version)
        .sort(compareReleaseVersions)
        .at(-1);

    if (previous && compareReleaseVersions(previous, spec.version) >= 0) {
        throw new Error(`WP already reserved the newer release ${previous}`);
    }
    if (!tag) {
        if (
            previous &&
            !releases.some(
                (release) =>
                    canonicalVersion(release.tag_name) === previous &&
                    !release.draft &&
                    !release.prerelease &&
                    release.immutable === true,
            )
        ) {
            throw new Error(
                `Finish WP release ${previous} before reserving another version`,
            );
        }
        const next = previous
            ? nextReleaseVersion(previous, now)
            : INITIAL_RELEASE_VERSION;
        if (spec.version !== next) {
            throw new Error(
                `The next WP release version is ${next}, received ${spec.version}`,
            );
        }
    }
    await ensureTag(api, spec, annotation);
}

async function checkCompleteAssets(api, spec, releaseId) {
    const missing = missingReleaseAssets(
        await api.assets(spec, releaseId),
        spec.assets,
    );
    if (missing.length) {
        throw new Error(
            `Release assets are incomplete for ${spec.repository} ${spec.tag}`,
        );
    }
}

async function stage(api, { spec, release }) {
    await ensureTag(api, spec);
    if (!release) {
        release = await api.createDraft(spec);
        checkRelease(spec, release);
        if (!release.draft)
            throw new Error(`Could not stage ${spec.repository}`);
    }
    if (release.draft) {
        const uploaded = await api.assets(spec, release.id);
        const unfinished = unfinishedDraftAssets(uploaded, spec, true);
        const pending = missingReleaseAssets(
            uploaded.filter((asset) => !unfinished.includes(asset)),
            spec.assets,
        );
        // GitHub can leave an empty starter asset after a failed upload.
        for (const { id } of unfinished)
            await api.removeUnfinishedAsset(spec, id);
        for (const asset of pending) await api.upload(spec, release.id, asset);
    }
    await checkCompleteAssets(api, spec, release.id);
    return { spec, release };
}

async function publishMember(api, { spec, release }) {
    checkTag(spec, await api.tag(spec), true);
    await checkCompleteAssets(api, spec, release.id);
    const published = release.draft
        ? await api.publish(spec, release.id, spec.kind !== "integration")
        : release;
    checkRelease(spec, published);
    if (published.draft || published.id !== release.id) {
        throw new Error(
            `${spec.repository} ${spec.tag} did not become public`,
        );
    }
    await api.verifyPublicAssets(spec, false);
    return published;
}

async function verifyStableDistribution(api, spec, published) {
    await retry(async () => {
        if ((await api.latest(spec))?.id !== published.id) {
            throw new Error(
                `${spec.repository} ${spec.tag} is not the latest Kanade release`,
            );
        }
    });
    await api.verifyPublicAssets(spec, true);
}

async function advanceStableDistribution(api, spec, published) {
    const latest = await api.latest(spec);
    if (latest && newerTag(latest.tag_name, spec.version)) {
        throw new Error(
            `${spec.repository} latest is already ${latest.tag_name}`,
        );
    }
    const previous =
        latest?.id !== published.id && latest?.immutable ? latest : undefined;
    try {
        if (latest?.id !== published.id) {
            const promoted = await api.setLatest(spec, published.id);
            checkRelease(spec, promoted);
            if (promoted.id !== published.id) {
                throw new Error(
                    `${spec.repository} changed a different release`,
                );
            }
        }
        await verifyStableDistribution(api, spec, published);
    } catch (error) {
        if (previous) {
            try {
                if ((await api.latest(spec))?.id === published.id) {
                    const restored = await api.setLatest(spec, previous.id);
                    if (restored.id !== previous.id) {
                        throw new Error(
                            `Kanade could not restore ${previous.tag_name} as Latest`,
                            { cause: error },
                        );
                    }
                }
            } catch (restoreError) {
                throw new AggregateError(
                    [error, restoreError],
                    `${error.message}. ${restoreError.message}`,
                    { cause: restoreError },
                );
            }
        }
        throw error;
    }
}

/** Publish only the verified releases belonging to one immutable WP plan. */
export async function publishWorkspace(
    api,
    releases,
    log = console.log,
    now = new Date(),
) {
    const ordered = [...releases].sort(
        (left, right) => phase(left) - phase(right),
    );
    const observed = await Promise.all(
        ordered.map((spec) => preflight(api, spec)),
    );
    const wp = observed.find(({ spec }) => spec.kind === "umbrella");
    if (!wp) throw new Error("The release set is missing WP's release record");
    const next = observed.find(({ release }) => release?.draft !== false);
    if (
        next &&
        observed.some(
            ({ spec, release }) =>
                release?.draft === false && phase(spec) > phase(next.spec),
        )
    ) {
        throw new Error(
            "Existing releases are out of workspace publication order",
        );
    }
    await reserveVersion(api, wp, now);
    const staged = [];
    for (const item of observed) staged.push(await stage(api, item));
    for (const item of staged) {
        const published = await publishMember(api, item);
        if (item.spec.kind === "integration") {
            if (wp.release?.draft === false) {
                await verifyStableDistribution(api, item.spec, published);
            } else {
                await advanceStableDistribution(api, item.spec, published);
            }
        }
        log(published.html_url);
    }
}
