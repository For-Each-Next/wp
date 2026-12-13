import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Script } from "node:vm";

import {
    checksumsName,
    describeReleaseBytes,
    manifestName,
} from "./release-assets.mjs";
import {
    releaseAssetBase,
    sha256,
    validateUserscript,
} from "./userscripts.mjs";
import { parseArchivedReleaseVersion, parseCalVer } from "./version.mjs";

export {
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
    toNpmVersion,
} from "./version.mjs";

const filenamePattern = /^[A-Za-z0-9][A-Za-z0-9._-]*$/u;
const digestPattern = /^[a-f0-9]{64}$/u;

function validateFilename(name) {
    if (
        typeof name !== "string" ||
        !filenamePattern.test(name) ||
        name === checksumsName ||
        name === manifestName
    ) {
        throw new Error(`Invalid release artifact name: ${name}`);
    }
}

function checksums(files) {
    return files.map(({ name, sha256 }) => `${sha256}  ${name}\n`).join("");
}

function validateProgram(name, bytes, version, requirements, archived) {
    if (name.endsWith(".user.js")) {
        const entries = validateUserscript(bytes.toString("utf8"), {
            version,
            filename: name,
            archived,
        }).get("require");
        if (entries) requirements.set(name, entries);
    } else if (name.endsWith(".js")) {
        new Script(bytes.toString("utf8"), { filename: name });
    }
}

function verifyRequirements(requirements, manifest, repository, archived) {
    const base = repository
        ? releaseAssetBase(repository, manifest.version, { archived })
        : null;
    const digests = new Map(
        manifest.files.map(({ name, sha256 }) => [name, sha256]),
    );
    for (const [name, entries] of requirements) {
        for (const entry of entries) {
            const url = new URL(entry);
            const segments = url.pathname.split("/");
            const basename = segments.at(-1);
            const release = segments.slice(-4, -1).join("/");
            const digest = digests.get(basename);
            if (
                url.protocol !== "https:" ||
                url.hostname !== "github.com" ||
                release !== `releases/download/v${manifest.version}` ||
                (base && !url.href.startsWith(base)) ||
                !digest ||
                basename.endsWith(".user.js") ||
                url.hash !== `#sha256=${digest}`
            ) {
                throw new Error(`${name} has an unverified runtime: ${entry}`);
            }
        }
    }
}

/** Write flat release files and their reproducible integrity manifest. */
export async function writeDistributions(directory, { version, files }) {
    parseCalVer(version);
    const names = Object.keys(files).sort();
    if (!names.length) {
        throw new Error("A distribution requires at least one artifact");
    }
    const manifest = { version, files: [] };
    const artifacts = new Map();
    const requirements = new Map();
    for (const name of names) {
        validateFilename(name);
        const bytes = Buffer.from(files[name]);
        validateProgram(name, bytes, version, requirements);
        manifest.files.push(describeReleaseBytes(name, bytes));
        artifacts.set(name, bytes);
    }
    verifyRequirements(requirements, manifest);
    await mkdir(directory, { recursive: true });
    for (const [name, bytes] of artifacts) {
        await writeFile(join(directory, name), bytes);
    }
    await writeFile(join(directory, checksumsName), checksums(manifest.files));
    await writeFile(
        join(directory, manifestName),
        JSON.stringify(manifest, null, 2) + "\n",
    );
    return manifest;
}

/** Verify the artifact set as received at a distribution handoff. */
export async function verifyDistributions(
    directory,
    { version, repository, archived = false } = {},
) {
    const files = await readdir(directory, { withFileTypes: true });
    const actual = files.map((file) => file.name).sort();
    if (files.some((file) => !file.isFile())) {
        throw new Error("Release directory must contain regular files");
    }
    const manifest = JSON.parse(
        await readFile(join(directory, manifestName), "utf8"),
    );
    (archived ? parseArchivedReleaseVersion : parseCalVer)(manifest.version);
    if (version !== undefined && manifest.version !== version) {
        throw new Error(`Distribution version differs from ${version}`);
    }
    if (!Array.isArray(manifest.files) || !manifest.files.length) {
        throw new Error("Distribution manifest requires files");
    }
    const expected = [manifestName, checksumsName];
    for (const { name, bytes, sha256 } of manifest.files) {
        validateFilename(name);
        if (
            !Number.isSafeInteger(bytes) ||
            bytes < 0 ||
            !digestPattern.test(sha256)
        ) {
            throw new Error(`Invalid manifest entry: ${name}`);
        }
        expected.push(name);
    }
    if (
        expected.length !== actual.length ||
        expected.sort().some((name, index) => name !== actual[index])
    ) {
        throw new Error("Distribution inventory differs from its manifest");
    }
    if (
        (await readFile(join(directory, checksumsName), "utf8")) !==
        checksums(manifest.files)
    ) {
        throw new Error("SHA256SUMS differs from the distribution manifest");
    }
    const requirements = new Map();
    for (const entry of manifest.files) {
        const bytes = await readFile(join(directory, entry.name));
        if (bytes.length !== entry.bytes || sha256(bytes) !== entry.sha256) {
            throw new Error(`Distribution checksum mismatch: ${entry.name}`);
        }
        validateProgram(
            entry.name,
            bytes,
            manifest.version,
            requirements,
            archived,
        );
    }
    verifyRequirements(requirements, manifest, repository, archived);
    return manifest;
}
