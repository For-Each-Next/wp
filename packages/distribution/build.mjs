import { mkdtemp, readFile, rename, rm } from "node:fs/promises";
import { join } from "node:path";

import { writeDistributions } from "./release.mjs";

/** Build each target and replace the product's distribution after validation. */
export async function buildDistributions({
    root,
    version,
    targets,
    buildArtifacts,
}) {
    const [outputs, license] = await Promise.all([
        Promise.all(targets.map(async (target) => buildArtifacts(target))),
        readFile(join(root, "LICENSE")),
    ]);
    const files = new Map([["LICENSE.txt", license]]);
    for (const artifacts of outputs) {
        for (const [name, bytes] of artifacts) {
            if (typeof name !== "string") {
                throw new TypeError("Build artifact names must be strings");
            }
            if (files.has(name)) {
                throw new Error(`Duplicate build artifact: ${name}`);
            }
            files.set(name, bytes);
        }
    }
    if (files.size === 1) {
        throw new Error("A build requires at least one artifact");
    }

    const directory = join(root, "dist");
    const staging = await mkdtemp(join(root, ".wp-build-"));
    try {
        const manifest = await writeDistributions(staging, {
            version,
            files: Object.fromEntries(files),
        });
        await rm(directory, { recursive: true, force: true });
        await rename(staging, directory);
        return manifest;
    } finally {
        await rm(staging, { recursive: true, force: true });
    }
}
