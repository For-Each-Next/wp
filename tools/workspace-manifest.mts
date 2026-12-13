import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { parseCalVer } from "../packages/distribution/version.mjs";

type Kind = "umbrella" | "distribution";

interface Verification {
    script: string;
    browser: boolean;
    python: string;
    uv: string;
}

export interface Repository {
    id: string;
    directory: string;
    repository: string;
    kind: Kind;
    dependsOn: string[];
    verification: Verification;
    build?: string;
    release: boolean;
}

export interface Workspace {
    rev: string;
    repositories: Repository[];
}

export const manifestName = "repositories.json";
export const revisionPattern = /^[a-f0-9]{40}$/u;
const repositoryPattern =
    /^For-Each-Next\/(wp(?:-[a-z0-9]+(?:-[a-z0-9]+)*)?)$/u;
const npmScript = /^[a-z][a-z0-9:-]*$/u;
const toolVersion = /^\d+\.\d+\.\d+$/u;

export function git(cwd: string, args: string[]): string {
    try {
        return execFileSync("git", args, {
            cwd,
            encoding: "utf8",
            stdio: ["ignore", "pipe", "pipe"],
        }).trimEnd();
    } catch (error) {
        const details = (error as { stderr?: string }).stderr?.trim();
        throw new Error(details || String(error), { cause: error });
    }
}

export function repositoryUrl(repository: string): string {
    return `https://github.com/${repository}.git`;
}

function object(
    value: unknown,
    label: string,
    fields: string[],
): Record<string, unknown> {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
        throw new Error(`Expected ${label} to be an object`);
    }
    const unknown = Object.keys(value).find((key) => !fields.includes(key));
    if (unknown) throw new Error(`Unknown ${label} field: ${unknown}`);
    return value as Record<string, unknown>;
}

function parseVerification(value: unknown, id: string): Verification {
    const {
        script = "verify",
        browser = false,
        python = "",
        uv = "",
    } = object(value === undefined ? {} : value, `${id} verification`, [
        "script",
        "browser",
        "python",
        "uv",
    ]);
    if (
        typeof script !== "string" ||
        !npmScript.test(script) ||
        typeof browser !== "boolean" ||
        typeof python !== "string" ||
        typeof uv !== "string" ||
        Boolean(python) !== Boolean(uv) ||
        (python && (!toolVersion.test(python) || !toolVersion.test(uv)))
    ) {
        throw new Error(`Invalid verification settings for ${id}`);
    }
    return { script, browser, python, uv };
}

function parseRepository(entry: unknown, index: number): Repository {
    const {
        directory,
        repository,
        kind,
        dependsOn,
        verification,
        build,
        release = true,
    } = object(entry, `repository entry ${index + 1}`, [
        "directory",
        "repository",
        "kind",
        "dependsOn",
        "verification",
        "build",
        "release",
    ]);
    const id =
        typeof repository === "string"
            ? repositoryPattern.exec(repository)?.[1]
            : undefined;
    if (
        typeof repository !== "string" ||
        !id ||
        directory !== (id === "wp" ? "." : id) ||
        (kind !== "umbrella" && kind !== "distribution") ||
        (id === "wp") !== (kind === "umbrella") ||
        !Array.isArray(dependsOn) ||
        dependsOn.some((dependency) => typeof dependency !== "string") ||
        new Set(dependsOn).size !== dependsOn.length ||
        typeof release !== "boolean" ||
        (build !== undefined &&
            (typeof build !== "string" || !npmScript.test(build))) ||
        (kind === "distribution" && build === undefined)
    ) {
        throw new Error(
            `Invalid repository entry: ${repository ?? index + 1}`,
        );
    }
    return {
        id,
        directory,
        repository,
        kind,
        dependsOn,
        verification: parseVerification(verification, id),
        ...(build && { build }),
        release,
    };
}

export function readManifest(root: string, committed = false): Workspace {
    const source = committed
        ? git(root, ["show", `HEAD:${manifestName}`])
        : readFileSync(join(root, manifestName), "utf8");
    const data = object(JSON.parse(source), "workspace manifest", [
        "rev",
        "repositories",
    ]);
    const rev = parseCalVer(data.rev);
    if (!Array.isArray(data.repositories)) {
        throw new Error("Expected a workspace repository list");
    }
    const repositories = data.repositories.map(parseRepository);
    const idIndex = new Map(repositories.map((item) => [item.id, item]));
    const platform = idIndex.get("wp");
    if (idIndex.size !== repositories.length) {
        throw new Error("Duplicate workspace repository identity");
    }
    if (!platform?.release || platform.dependsOn.length) {
        throw new Error("Declare WP as the independent release umbrella");
    }
    const ordered = dependencyOrder(repositories);
    for (const item of ordered.filter(({ release }) => release)) {
        for (const id of item.dependsOn) {
            if (!idIndex.get(id)?.release) {
                throw new Error(
                    `${item.id} depends on ${id}, which is excluded from releases`,
                );
            }
        }
    }
    return { rev, repositories: ordered };
}

export function dependencyOrder(
    repositories: Repository[],
    targets = repositories.map(({ id }) => id),
): Repository[] {
    const index = new Map(repositories.map((item) => [item.id, item]));
    const path: string[] = [];
    const ordered = new Map<string, Repository>();
    function visit(id: string) {
        if (ordered.has(id)) return;
        const cycle = path.indexOf(id);
        if (cycle !== -1) {
            throw new Error(
                `Circular workspace dependency: ${[...path.slice(cycle), id].join(" -> ")}`,
            );
        }
        const item = index.get(id);
        if (!item) {
            const owner = path.at(-1);
            throw new Error(
                owner
                    ? `Unknown workspace dependency ${id} in ${owner}`
                    : `Unknown workspace target: ${id}`,
            );
        }
        path.push(id);
        for (const dependency of item.dependsOn) visit(dependency);
        path.pop();
        ordered.set(id, item);
    }
    for (const id of targets) visit(id);
    return [...ordered.values()];
}

/** Start nodes as soon as their selected dependencies have finished. */
export async function runGraph<T extends Repository>(
    repositories: T[],
    run: (repository: T) => Promise<void> | void,
    requireSuccessfulDependencies: boolean,
    report: (repository: T, error: unknown) => void,
    concurrency = Infinity,
): Promise<boolean> {
    const pending = new Map<string, Promise<boolean>>();
    const waiting: (() => void)[] = [];
    let running = 0;
    async function inSlot(item: T) {
        if (running < concurrency) running++;
        else await new Promise<void>((resume) => waiting.push(resume));
        try {
            await run(item);
        } finally {
            const next = waiting.shift();
            if (next) next();
            else running--;
        }
    }
    for (const item of repositories) {
        pending.set(
            item.id,
            (async () => {
                const dependencies = await Promise.all(
                    item.dependsOn.map(async (id) => ({
                        id,
                        success: await (pending.get(id) ?? true),
                    })),
                );
                try {
                    const failed = dependencies.filter(
                        ({ success }) => !success,
                    );
                    if (requireSuccessfulDependencies && failed.length) {
                        throw new Error(
                            `Blocked by ${failed.map(({ id }) => id).join(", ")}`,
                        );
                    }
                    await inSlot(item);
                    return true;
                } catch (error) {
                    report(item, error);
                    return false;
                }
            })(),
        );
    }
    return (await Promise.all(pending.values())).every(Boolean);
}
