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
import {
    readPackageReleaseVersion,
    verifyDistributions,
} from "../../packages/distribution/release.mjs";
import { formatReleaseTag } from "../../packages/distribution/version.mjs";

const receiptName = "build-receipt.json";
export const releaseRecordName = "release-record.json";
const stableEntry = "kanade.user.js";
const sourceId = /^wp(?:-[a-z0-9]+)*$/u;
const commitId = /^[a-f0-9]{40}$/u;
const distributionKinds = ["distribution", "script", "integration"];

export async function readJson(filename) {
    return JSON.parse(await readFile(filename, "utf8"));
}

function distributes({ kind }) {
    return distributionKinds.includes(kind);
}

function verifyMember(member) {
    if (
        !member ||
        !sourceId.test(member.id) ||
        member.repository !== `For-Each-Next/${member.id}` ||
        !commitId.test(member.revision) ||
        !commitId.test(member.tree) ||
        !["umbrella", "source", ...distributionKinds].includes(member.kind) ||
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
    const [wp] = result.filter(({ kind }) => kind === "umbrella");
    const integration = result.filter(({ kind }) => kind === "integration");
    if (
        wp?.id !== "wp" ||
        result.some(({ id, kind }) => id !== "wp" && kind === "umbrella") ||
        integration.length !== 1 ||
        integration[0].id !== "wp-kanade"
    ) {
        throw new Error(
            "The release plan must contain WP and the Kanade integration",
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
    if (
        lock.version !== project.version ||
        lock.packages?.[""]?.version !== project.version
    ) {
        throw new Error(
            `${member.id} lockfile must record npm version ${project.version}`,
        );
    }
}

async function verifiedAssets(member, directory) {
    if (!distributes(member)) return [];
    const manifest = await verifyDistributions(directory, {
        version: member.version,
        repository: member.repository,
    });
    const assets = await distributionReleaseAssets(directory, manifest);
    if (member.kind === "integration") {
        const names = new Set(assets.map(({ name }) => name));
        for (const required of [
            stableEntry,
            "kanade.min.js",
            "kanade-release.json",
            "script-index.json",
        ]) {
            if (!names.has(required)) {
                throw new Error(`Kanade distribution is missing ${required}`);
            }
        }
        await readKanadeRelease(member, directory);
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
    if (distributes(member)) {
        await cp(join(source, "dist"), dist, { recursive: true });
    }
    const assets = await verifiedAssets(member, dist);
    await writeFile(
        join(directory, receiptName),
        `${JSON.stringify(receipt(member, assets), null, 2)}\n`,
    );
}

export async function verifyBuildReceipt(member, artifactRoot) {
    verifyMember(member);
    const directory = join(artifactRoot, member.id);
    const entries = await readdir(directory, { withFileTypes: true });
    if (
        !entries.some(
            (entry) => entry.name === receiptName && entry.isFile(),
        ) ||
        (distributes(member) &&
            !entries.some(
                (entry) => entry.name === "dist" && entry.isDirectory(),
            )) ||
        entries.length !== (distributes(member) ? 2 : 1)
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

function checkSource(candidate, { repository, revision, tree }) {
    return (
        candidate?.repository === repository &&
        candidate.revision === revision &&
        candidate.tree === tree
    );
}

async function readKanadeRelease(integration, directory) {
    const built = await readJson(join(directory, "kanade-release.json"));
    if (
        built.schema !== 1 ||
        built.mode !== "release" ||
        built.version !== integration.version ||
        built.tag !== integration.tag ||
        !checkSource(built.source, integration)
    ) {
        throw new Error(
            "Kanade release provenance differs from its build receipt",
        );
    }
    return built;
}

async function checkKanadeProvenance(integration, scripts) {
    const built = await readKanadeRelease(
        integration,
        integration.assetDirectory,
    );
    if (
        !Array.isArray(built.scripts) ||
        built.scripts.length !== scripts.length
    ) {
        throw new Error(
            "Kanade release provenance differs from its verified script inventory",
        );
    }
    const builtScripts = new Map(
        built.scripts.map((script) => [script.id, script]),
    );
    for (const script of scripts) {
        const detail = builtScripts.get(script.id);
        if (
            !checkSource(detail, script) ||
            detail.version !== script.version ||
            detail.tag !== script.tag ||
            detail.script !== script.artifact.id ||
            detail.basename !== script.artifact.basename ||
            !Array.isArray(detail.artifacts)
        ) {
            throw new Error(
                `${script.id} release provenance differs from its verified source`,
            );
        }
        const files = new Map(
            detail.artifacts.map((file) => [file.name, file]),
        );
        const aggregateAssets = new Map(
            integration.assets.map((file) => [file.name, file]),
        );
        for (const extension of ["user.js", "min.js"]) {
            const name = `${detail.basename}.${extension}`;
            const expected = script.assets.find((file) => file.name === name);
            if (
                !expected ||
                !isDeepStrictEqual(files.get(name), expected) ||
                !isDeepStrictEqual(aggregateAssets.get(name), expected)
            ) {
                throw new Error(
                    `Kanade asset ${name} differs from its verified script build`,
                );
            }
        }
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
    const integration = releases.find(({ kind }) => kind === "integration");
    const umbrella = releases.find(({ kind }) => kind === "umbrella");
    await checkKanadeProvenance(
        integration,
        releases.filter(({ kind }) => kind === "script"),
    );
    const record = {
        version: plan.version,
        tag: plan.tag,
        stableEntry: `https://github.com/${integration.repository}/releases/latest/download/${stableEntry}`,
        members: releases.map((release) => ({
            ...receipt(release, release.assets),
            kind: release.kind,
            dependsOn: release.dependsOn,
            verification: release.verification,
            artifact: release.artifact,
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
