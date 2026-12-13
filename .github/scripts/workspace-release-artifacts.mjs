import { execFileSync } from "node:child_process";
import {
    cp,
    mkdir,
    readFile,
    readdir,
    realpath,
    writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";

import {
    describeReleaseAsset,
    distributionReleaseAssets,
} from "../../packages/distribution/release-assets.mjs";
import { verifyDistributions } from "../../packages/distribution/release.mjs";
import {
    formatReleaseTag,
    lockRecordsReleaseVersion,
    readPackageReleaseVersion,
} from "../../packages/distribution/version.mjs";

const receiptName = "build-receipt.json";
const releaseRecordName = "release-record.json";
const stableEntry = "kanade.user.js";
const kanadeReleaseName = "kanade-release.json";
const commitId = /^[a-f0-9]{40}$/u;
const memberKinds = new Map([
    ["wp", "umbrella"],
    ["wp-aranami", "distribution"],
    ["wp-kanade", "distribution"],
]);

export async function readJson(filename) {
    return JSON.parse(await readFile(filename, "utf8"));
}

function verifyMember(member) {
    const kind = memberKinds.get(member?.id);
    if (
        !kind ||
        member.kind !== kind ||
        member.repository !== `For-Each-Next/${member.id}` ||
        typeof member.revision !== "string" ||
        !commitId.test(member.revision) ||
        typeof member.tree !== "string" ||
        !commitId.test(member.tree) ||
        member.tag !== formatReleaseTag(member.version)
    ) {
        throw new Error(`Invalid release member ${member?.id ?? ""}`);
    }
}

export function releaseMembers(plan) {
    const { version, tag, members } = plan;
    if (!Array.isArray(members) || tag !== formatReleaseTag(version)) {
        throw new Error("Invalid workspace release plan");
    }
    const ids = new Set();
    const result = members.map((member) => {
        const spec = { ...member, version, tag };
        verifyMember(spec);
        if (ids.has(spec.id))
            throw new Error(`Repeated release member ${spec.id}`);
        ids.add(spec.id);
        return spec;
    });
    if (ids.size !== memberKinds.size) {
        throw new Error(
            "The release plan must contain WP, Aranami, and Kanade",
        );
    }
    return result;
}

export async function checkReleaseSource(member, source) {
    verifyMember(member);
    const git = (args) =>
        execFileSync("git", args, { cwd: source, encoding: "utf8" }).trim();
    if (
        git(["rev-parse", "--show-toplevel"]) !== (await realpath(source)) ||
        git(["rev-parse", "HEAD"]) !== member.revision ||
        git(["rev-parse", "HEAD^{tree}"]) !== member.tree ||
        git(["status", "--porcelain"])
    ) {
        throw new Error(`${member.id} checkout differs from the release plan`);
    }
    const project = await readJson(join(source, "package.json"));
    if (readPackageReleaseVersion(project) !== member.version) {
        throw new Error(`${member.id} must use version ${member.version}`);
    }
    const lock = await readJson(join(source, "package-lock.json"));
    if (!lockRecordsReleaseVersion(lock, project.version)) {
        throw new Error(
            `${member.id} lockfile must record npm version ${project.version}`,
        );
    }
}

async function verifiedAssets(member, directory) {
    if (member.kind !== "distribution") return [];
    const manifest = await verifyDistributions(directory, {
        version: member.version,
        repository: member.repository,
    });
    const assets = await distributionReleaseAssets(directory, manifest);
    if (member.id === "wp-kanade") {
        const names = new Set(assets.map(({ name }) => name));
        for (const required of [
            stableEntry,
            "kanade.min.js",
            kanadeReleaseName,
            "script-index.json",
        ]) {
            if (!names.has(required)) {
                throw new Error(`Kanade distribution is missing ${required}`);
            }
        }
        await checkKanadeSource(member, directory);
    }
    return assets.sort((left, right) =>
        left.name.localeCompare(right.name, "en"),
    );
}

function receipt(member, assets) {
    const { id, repository, revision, tree, version, tag } = member;
    return { id, repository, revision, tree, version, tag, assets };
}

export async function writeBuildReceipt(member, source, directory) {
    await checkReleaseSource(member, source);
    await mkdir(directory, { recursive: true });
    const dist = join(directory, "dist");
    if (member.kind === "distribution") {
        await cp(join(source, "dist"), dist, { recursive: true });
    }
    const assets = await verifiedAssets(member, dist);
    await writeFile(
        join(directory, receiptName),
        `${JSON.stringify(receipt(member, assets), null, 2)}\n`,
    );
}

async function verifyBuildReceipt(member, artifactRoot) {
    const directory = join(artifactRoot, member.id);
    const entries = await readdir(directory, { withFileTypes: true });
    const hasDistribution = member.kind === "distribution";
    if (
        !entries.some(
            (entry) => entry.name === receiptName && entry.isFile(),
        ) ||
        (hasDistribution &&
            !entries.some(
                (entry) => entry.name === "dist" && entry.isDirectory(),
            )) ||
        entries.length !== (hasDistribution ? 2 : 1)
    ) {
        throw new Error(
            `Unexpected build artifact inventory for ${member.id}`,
        );
    }
    const dist = join(directory, "dist");
    const assets = await verifiedAssets(member, dist);
    if (
        !isDeepStrictEqual(
            await readJson(join(directory, receiptName)),
            receipt(member, assets),
        )
    ) {
        throw new Error(
            `${member.id} build receipt differs from its plan or files`,
        );
    }
    return { ...member, assets, assetDirectory: dist };
}

async function checkKanadeSource(member, directory) {
    const built = await readJson(join(directory, kanadeReleaseName));
    const source = built?.source;
    if (
        built?.schema !== 1 ||
        built.version !== member.version ||
        built.tag !== member.tag ||
        source?.repository !== member.repository ||
        source.revision !== member.revision ||
        source.tree !== member.tree
    ) {
        throw new Error(
            "Kanade release provenance differs from its build receipt",
        );
    }
}

export async function verifyReleaseSet(plan, artifactRoot, recordDirectory) {
    const members = releaseMembers(plan);
    const entries = await readdir(artifactRoot, { withFileTypes: true });
    if (
        entries.length !== members.length ||
        members.some(
            ({ id }) =>
                !entries.some(
                    (entry) => entry.name === id && entry.isDirectory(),
                ),
        )
    ) {
        throw new Error("The release artifact inventory must match the plan");
    }
    const releases = await Promise.all(
        members.map((member) => verifyBuildReceipt(member, artifactRoot)),
    );
    const kanade = releases.find(({ id }) => id === "wp-kanade");
    const umbrella = releases.find(({ id }) => id === "wp");
    const record = {
        version: plan.version,
        tag: plan.tag,
        stableEntry: `https://github.com/${kanade.repository}/releases/latest/download/${stableEntry}`,
        members: releases.map((release) => ({
            ...receipt(release, release.assets),
            kind: release.kind,
            dependsOn: release.dependsOn,
            verification: release.verification,
            url: `https://github.com/${release.repository}/releases/tag/${release.tag}`,
        })),
    };
    await mkdir(recordDirectory, { recursive: true });
    await writeFile(
        join(recordDirectory, releaseRecordName),
        `${JSON.stringify(record, null, 2)}\n`,
    );
    umbrella.assets = [
        await describeReleaseAsset(recordDirectory, releaseRecordName),
    ];
    umbrella.assetDirectory = recordDirectory;
    umbrella.body = [
        `Workspace release ${plan.version}.`,
        "",
        `Install [Kanade](${record.stableEntry}).`,
        "",
        ...record.members.map(
            ({ repository, revision, url }) =>
                `- [${repository}](${url}) at \`${revision}\``,
        ),
    ].join("\n");
    return releases;
}
