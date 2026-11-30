import { spawnSync } from "node:child_process";
import { setTimeout } from "node:timers/promises";

import {
    INITIAL_RELEASE_VERSION,
    compareReleaseVersions,
    isReleaseVersion,
    nextReleaseVersion,
    parseCalVer,
} from "./version.mjs";

const allocationRef = "refs/wp/release-allocation";
const selectionPattern = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u;

function git(root, args, input) {
    const result = spawnSync("git", args, {
        cwd: root,
        input,
        encoding: "utf8",
        env: { ...process.env, LC_ALL: "C" },
    });
    if (result.error) throw result.error;
    return result;
}

function gitOutput(root, args, input) {
    const result = git(root, args, input);
    if (result.status !== 0) throw new Error(result.stderr.trim());
    return result.stdout.trim();
}

function validSelection(selection) {
    return (
        typeof selection === "string" &&
        selectionPattern.exec(selection)?.[0] === selection
    );
}

function readAllocations(root) {
    const ref = git(root, ["rev-parse", "--verify", "--quiet", allocationRef]);
    if (ref.status === 1) return { revision: undefined, allocations: [] };
    if (ref.status !== 0) throw new Error(ref.stderr.trim());
    const revision = ref.stdout.trim();
    const allocations = JSON.parse(
        gitOutput(root, ["cat-file", "blob", revision]),
    );
    const previousSelections = new Set();
    if (!Array.isArray(allocations))
        throw new Error("Invalid WP allocation record");
    for (const [index, allocation] of allocations.entries()) {
        if (
            !validSelection(allocation?.selection) ||
            previousSelections.has(allocation.selection) ||
            !isReleaseVersion(allocation.version) ||
            (index > 0 &&
                compareReleaseVersions(
                    allocation.version,
                    allocations[index - 1].version,
                ) <= 0)
        ) {
            throw new Error("Invalid WP allocation record");
        }
        previousSelections.add(allocation.selection);
    }
    return { revision, allocations };
}

function compareAndSetAllocations(root, oldRevision, allocations) {
    const revision = gitOutput(
        root,
        ["hash-object", "-w", "--stdin"],
        JSON.stringify(allocations) + "\n",
    );
    const result = git(root, [
        "update-ref",
        allocationRef,
        revision,
        oldRevision ?? "0".repeat(revision.length),
    ]);
    if (result.status === 0) return true;
    if (
        result.stderr.includes(`cannot lock ref '${allocationRef}'`) &&
        /(?:but expected|reference already exists|File exists)/u.test(
            result.stderr,
        )
    ) {
        return false;
    }
    throw new Error(result.stderr.trim());
}

function latestTag(root) {
    const tags = gitOutput(root, ["tag", "--list", "v*"]);
    return tags
        .split("\n")
        .map((tag) => tag.slice(1))
        .filter(isReleaseVersion)
        .sort(compareReleaseVersions)
        .at(-1);
}

/** Reserve a candidate in the shared Git ref of a WP checkout. */
export async function allocateReleaseVersion(
    root,
    { selection, current, initial = false, now = new Date() },
) {
    if (!validSelection(selection)) {
        throw new Error(
            "Expected a release candidate ID with letters, digits, dots, underscores, or hyphens",
        );
    }
    if (current !== undefined) parseCalVer(current);
    const published = latestTag(root);
    for (let attempt = 0; attempt < 100; attempt++) {
        const { revision, allocations } = readAllocations(root);
        const match = allocations.find(
            (entry) => entry.selection === selection,
        );
        if (match) {
            if (initial && match.version !== INITIAL_RELEASE_VERSION) {
                throw new Error(
                    `Candidate ${selection} already reserved ${match.version}`,
                );
            }
            if (
                [current, published].some(
                    (baseline) =>
                        baseline !== undefined &&
                        compareReleaseVersions(match.version, baseline) < 0,
                )
            ) {
                throw new Error(
                    `Candidate ${selection} reserved an earlier version ${match.version}`,
                );
            }
            return match.version;
        }

        let version;
        if (initial) {
            if (
                allocations.length ||
                published !== undefined ||
                (current !== undefined && current !== INITIAL_RELEASE_VERSION)
            ) {
                throw new Error(
                    "The fixed initial release must be the first reservation",
                );
            }
            version = INITIAL_RELEASE_VERSION;
        } else {
            const previous = [current, published, allocations.at(-1)?.version]
                .filter((value) => value !== undefined)
                .sort(compareReleaseVersions)
                .at(-1);
            version = nextReleaseVersion(previous, now);
        }
        if (
            compareAndSetAllocations(root, revision, [
                ...allocations,
                { selection, version },
            ])
        ) {
            return version;
        }
        await setTimeout(20);
    }
    throw new Error(
        "WP release allocation is busy. Retry with the same candidate ID.",
    );
}
