#!/usr/bin/env node

import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { parseArgs } from "node:util";

import { verifyDistributions } from "../packages/distribution/release.mjs";
import {
    formatReleaseTag,
    lockRecordsReleaseVersion,
    readPackageReleaseVersion,
} from "../packages/distribution/version.mjs";

function command(name, args, { quiet = false } = {}) {
    const result = spawnSync(name, args, {
        encoding: "utf8",
        stdio: quiet ? ["ignore", "pipe", "inherit"] : "inherit",
    });
    if (result.error) throw result.error;
    if (result.status !== 0) {
        throw new Error(
            `${name} ${args[0]} exited with status ${result.status}`,
        );
    }
    return result.stdout?.trim();
}

async function checkLock(version) {
    const lock = JSON.parse(await readFile("package-lock.json", "utf8"));
    if (!lockRecordsReleaseVersion(lock, version)) {
        throw new Error(
            `The npm lockfile must record package version ${version}`,
        );
    }
}

async function main() {
    const { positionals, values } = parseArgs({
        allowPositionals: true,
        options: {
            dist: { type: "string", default: "dist" },
            tag: { type: "string" },
            repo: { type: "string" },
            script: { type: "string", default: "build" },
            "dry-run": { type: "boolean", default: false },
        },
    });
    const [operation] = positionals;
    if (
        positionals.length !== 1 ||
        !["prepare", "check", "build", "verify", "publish"].includes(operation)
    ) {
        throw new Error(
            "Usage: wp-release prepare|check|build|verify or wp-release publish --dry-run",
        );
    }
    if (operation === "publish" && !values["dry-run"]) {
        throw new Error(
            "Publish lockstep releases through the WP release workflow.",
        );
    }

    const project = JSON.parse(await readFile("package.json", "utf8"));
    const version = readPackageReleaseVersion(project);
    const tag = formatReleaseTag(version);
    if (values.tag && values.tag !== tag) {
        throw new Error(`The release tag for ${version} is ${tag}`);
    }
    if (operation === "prepare") {
        console.log(JSON.stringify({ version, tag }));
        return;
    }
    if (operation === "check") {
        await checkLock(version);
        return;
    }
    if (operation === "build") {
        command("npm", ["run", values.script]);
        return;
    }
    const repository = values.repo ?? process.env.GH_REPO;
    const manifest = await verifyDistributions(resolve(values.dist), {
        version,
        repository,
    });
    if (operation === "verify") {
        console.log(`Verified ${manifest.files.length} artifacts for ${tag}`);
        return;
    }

    const revision = command("git", ["rev-parse", "HEAD"], { quiet: true });
    if (values.tag) {
        const tagged = command(
            "git",
            ["rev-parse", "--verify", `refs/tags/${tag}^{commit}`],
            { quiet: true },
        );
        if (tagged !== revision) {
            throw new Error(
                `${tag} does not resolve to the checked out commit`,
            );
        }
    }
    console.log(
        JSON.stringify(
            {
                repository,
                tag,
                revision,
                assets: manifest.files.map(({ name }) => name),
            },
            null,
            2,
        ),
    );
}

main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
});
