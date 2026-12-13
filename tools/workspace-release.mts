import { execFile } from "node:child_process";
import { lstatSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { releaseMembers } from "../.github/scripts/workspace-release-artifacts.mjs";
import {
    formatReleaseTag,
    lockRecordsReleaseVersion,
    readPackageReleaseVersion,
} from "../packages/distribution/version.mjs";
import {
    git,
    readManifest,
    repositoryUrl,
    revisionPattern,
    type Repository,
} from "./workspace-manifest.mts";

const execute = promisify(execFile);
const wpPackage = "@for-each-next/wp";

type ReleaseMember = Repository & { revision: string; tree: string };

export interface ReleasePlan {
    version: string;
    tag: string;
    members: ReleaseMember[];
}

interface Snapshot {
    member: ReleaseMember;
    read: (path: string) => string;
}

export function assertCheckout(directory: string, item: Repository) {
    if (
        !lstatSync(directory, { throwIfNoEntry: false })?.isDirectory() ||
        git(directory, ["rev-parse", "--show-toplevel"]) !== directory
    ) {
        throw new Error(
            `Expected an independent Git checkout at ${directory}. Run workspace bootstrap.`,
        );
    }
    const origin = git(directory, [
        "config",
        "--get-all",
        "remote.origin.url",
    ]).replace(/\.git$/u, "");
    const equivalents = [
        `https://github.com/${item.repository}`,
        `git@github.com:${item.repository}`,
        `ssh://git@github.com/${item.repository}`,
    ];
    if (!equivalents.includes(origin)) {
        throw new Error(`Expected origin ${item.repository} at ${directory}`);
    }
}

export function assertClean(directory: string, item: Repository) {
    if (
        git(directory, ["status", "--porcelain", "--untracked-files=normal"])
    ) {
        throw new Error(`Commit or set aside local changes in ${item.id}`);
    }
}

export function checkVersion(
    read: Snapshot["read"],
    expectedVersion: string | undefined,
    label: string,
) {
    const project = JSON.parse(read("package.json"));
    const lock = JSON.parse(read("package-lock.json"));
    const version = readPackageReleaseVersion(project);
    const expected = expectedVersion ?? version;
    if (version !== expected || !lockRecordsReleaseVersion(lock, expected)) {
        throw new Error(
            `${label} package and lock must record release ${expected}`,
        );
    }
    return { project, lock, version };
}

function snapshot(
    item: Repository,
    directory: string,
    revision: string,
): Snapshot {
    const commit = git(directory, [
        "rev-parse",
        "--verify",
        `${revision}^{commit}`,
    ]);
    if (!revisionPattern.test(commit)) {
        throw new Error(`Expected a 40-digit Git commit for ${item.id}`);
    }
    return {
        member: {
            ...item,
            revision: commit,
            tree: git(directory, ["rev-parse", `${commit}^{tree}`]),
        },
        read: (path) => git(directory, ["show", `${commit}:${path}`]),
    };
}

function localSnapshot(
    root: string,
    item: Repository,
    clean: boolean,
): Snapshot {
    const directory = join(root, item.directory);
    assertCheckout(directory, item);
    if (clean) assertClean(directory, item);
    return snapshot(item, directory, "HEAD");
}

function readSelection(path: string, products: Repository[]) {
    const parsed = JSON.parse(readFileSync(path, "utf8"));
    if (
        !parsed ||
        typeof parsed !== "object" ||
        Array.isArray(parsed) ||
        Object.keys(parsed).length !== products.length
    ) {
        throw new Error(
            "Select one commit per participating repository other than WP",
        );
    }
    const revisions = new Map<string, string>();
    for (const { id } of products) {
        const commit = Object.hasOwn(parsed, id) && parsed[id];
        if (typeof commit !== "string" || !revisionPattern.test(commit)) {
            throw new Error(`Select a full lowercase Git commit for ${id}`);
        }
        revisions.set(id, commit);
    }
    return revisions;
}

async function remoteSnapshot(
    directory: string,
    item: Repository,
    commit: string,
): Promise<Snapshot> {
    const checkout = join(directory, item.id);
    await execute("git", ["init", "--bare", "--quiet", checkout]);
    await execute(
        "git",
        [
            "fetch",
            "--quiet",
            "--no-tags",
            "--depth=1",
            repositoryUrl(item.repository),
            commit,
        ],
        {
            cwd: checkout,
            env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
        },
    );
    if (git(checkout, ["rev-parse", "FETCH_HEAD"]) !== commit) {
        throw new Error(
            `Selected commit does not match the Git object fetched for ${item.id}`,
        );
    }
    const selected = snapshot(item, checkout, commit);
    if (selected.member.revision !== commit) {
        throw new Error(
            `Select a commit SHA instead of an annotated tag for ${item.id}`,
        );
    }
    return selected;
}

function plan(
    version: string,
    wp: Snapshot,
    products: Snapshot[],
): ReleasePlan {
    const selection = {
        version,
        tag: formatReleaseTag(version),
        members: [wp.member, ...products.map(({ member }) => member)],
    };
    releaseMembers(selection);

    const { repository, revision } = wp.member;
    const packagePin = `git+${repositoryUrl(repository)}#${revision}`;
    const sshPin = `git+ssh://git@github.com/${repository}.git#${revision}`;
    checkVersion(wp.read, version, wp.member.id);
    for (const { member, read } of products) {
        const { project, lock } = checkVersion(read, version, member.id);
        const dependencyField = ["dependencies", "devDependencies"].find(
            (field) => Object.hasOwn(project[field] ?? {}, wpPackage),
        );
        const resolved = lock.packages[`node_modules/${wpPackage}`];
        if (
            !dependencyField ||
            project[dependencyField][wpPackage] !== packagePin ||
            lock.packages[""][dependencyField]?.[wpPackage] !== packagePin ||
            resolved?.version !== version ||
            ![packagePin, sshPin].includes(resolved?.resolved)
        ) {
            throw new Error(
                `${member.id} package and lock must pin ${wpPackage} to the selected WP commit ${revision}`,
            );
        }
    }
    return selection;
}

/** Record exact commits from the committed catalog and validate their dependency pins. */
export async function releasePlan(
    root: string,
    selection?: string,
): Promise<ReleasePlan> {
    const { rev, repositories } = readManifest(root, true);
    const candidates = repositories.filter(({ release }) => release);
    const platform = candidates.find(({ kind }) => kind === "umbrella")!;
    const products = candidates.filter(({ kind }) => kind !== "umbrella");
    const wp = localSnapshot(root, platform, selection === undefined);
    if (selection === undefined) {
        const snapshots = products.map((item) =>
            localSnapshot(root, item, true),
        );
        return plan(rev, wp, snapshots);
    }

    const revisions = readSelection(selection, products);
    const temporary = mkdtempSync(join(tmpdir(), "wp-selection-"));
    try {
        const results = await Promise.allSettled(
            products.map((item) =>
                remoteSnapshot(temporary, item, revisions.get(item.id)!),
            ),
        );
        const snapshots = results.map((result, index) => {
            if (result.status === "rejected") {
                throw new Error(
                    `Cannot select ${products[index].id}: ${result.reason.message}`,
                    { cause: result.reason },
                );
            }
            return result.value;
        });
        return plan(rev, wp, snapshots);
    } finally {
        rmSync(temporary, { recursive: true, force: true });
    }
}
