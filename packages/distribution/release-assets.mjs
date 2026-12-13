import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { sha256 } from "./userscripts.mjs";

export const manifestName = "manifest.json";
export const checksumsName = "SHA256SUMS";

export function describeReleaseBytes(name, bytes) {
    return { name, bytes: bytes.length, sha256: sha256(bytes) };
}

export async function describeReleaseAsset(directory, name) {
    const bytes = await readFile(join(directory, name));
    return describeReleaseBytes(name, bytes);
}

/** List all release files, including the two distribution integrity files. */
export async function distributionReleaseAssets(directory, manifest) {
    const integrity = await Promise.all(
        [manifestName, checksumsName].map((name) =>
            describeReleaseAsset(directory, name),
        ),
    );
    return [...manifest.files, ...integrity];
}

/** Reject conflicting assets and return files that a draft still needs. */
export function missingReleaseAssets(uploaded, expected) {
    const remaining = new Map(expected.map((asset) => [asset.name, asset]));
    for (const asset of uploaded) {
        const file = remaining.get(asset.name);
        if (
            !file ||
            asset.state !== "uploaded" ||
            asset.size !== file.bytes ||
            asset.digest !== `sha256:${file.sha256}`
        ) {
            throw new Error(
                `Unexpected uploaded release asset: ${asset.name}`,
            );
        }
        remaining.delete(asset.name);
    }
    return [...remaining.values()];
}
