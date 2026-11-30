import { createHash } from "node:crypto";
import { Script } from "node:vm";

import { parseArchivedReleaseVersion, parseCalVer } from "./version.mjs";

const start = "// ==UserScript==";
const end = "// ==/UserScript==";
const directive = /^[A-Za-z][\w-]*(?::[A-Za-z0-9-]+)?$/u;
const metadataLine = /^\/\/\s+@([\w:-]+)(?:[ \t]+(.+))?$/u;

function validateEntries(entries, parseVersion = parseCalVer) {
    const fields = new Map();
    for (const [key, value] of entries) {
        if (
            !directive.test(key) ||
            (value !== undefined &&
                (typeof value !== "string" ||
                    value.trim() !== value ||
                    value.length === 0 ||
                    /[\p{Cc}\p{Zl}\p{Zp}]/u.test(value)))
        ) {
            throw new Error(`Invalid userscript metadata: @${key}`);
        }
        const values = fields.get(key) ?? [];
        values.push(value);
        fields.set(key, values);
    }
    for (const key of ["name", "namespace", "version", "description"]) {
        const values = fields.get(key);
        if (values?.length !== 1 || values[0] === undefined) {
            throw new Error(`Userscript metadata requires one @${key}`);
        }
    }
    parseVersion(fields.get("version")[0]);
    return fields;
}

/** Format ordered metadata pairs without changing directive precedence. */
export function formatUserscriptMetadata(entries) {
    validateEntries(entries);
    const lines = entries.map(([key, value]) =>
        value === undefined ? `// @${key}` : `// @${key.padEnd(17)} ${value}`,
    );
    return [start, ...lines, end].join("\n");
}

export function renderUserscript(entries, program = "") {
    const metadata = formatUserscriptMetadata(entries);
    return program ? `${metadata}\n\n${program.trimEnd()}\n` : `${metadata}\n`;
}

/** Check metadata and syntax at the generated-artifact boundary. */
export function validateUserscript(
    source,
    { version, filename = "userscript", archived = false },
) {
    const lines = source.split(/\r?\n/u);
    const last = lines.indexOf(end);
    if (lines[0] !== start || last < 2) {
        throw new Error(`${filename} requires a userscript header`);
    }
    const entries = lines.slice(1, last).map((line) => {
        const match = metadataLine.exec(line);
        if (!match) {
            throw new Error(`Invalid metadata in ${filename}: ${line}`);
        }
        return [match[1], match[2]];
    });
    const fields = validateEntries(
        entries,
        archived ? parseArchivedReleaseVersion : parseCalVer,
    );
    if (fields.get("version")[0] !== version) {
        throw new Error(`${filename} requires @version ${version}`);
    }
    new Script(source, { filename });
    return fields;
}

export function sha256(bytes) {
    return createHash("sha256").update(bytes).digest("hex");
}

/** Add the Tampermonkey integrity fragment to a runtime dependency URL. */
export function withIntegrity(url, bytes) {
    const dependency = new URL(url);
    if (dependency.protocol !== "https:" || dependency.hash) {
        throw new Error(`Expected an HTTPS dependency URL: ${url}`);
    }
    dependency.hash = `sha256=${sha256(bytes)}`;
    return dependency.href;
}

export function releaseAssetBase(
    repository,
    version,
    { archived = false } = {},
) {
    if (!/^[\w-]+\/[\w.-]+$/u.test(repository)) {
        throw new Error(`Expected an owner/repository pair: ${repository}`);
    }
    const parsed = (archived ? parseArchivedReleaseVersion : parseCalVer)(
        version,
    );
    return `https://github.com/${repository}/releases/download/v${parsed}/`;
}
