import { execFileSync } from "node:child_process";
import { mkdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { format } from "prettier";

import prettier from "../../../configs/prettier.mjs";
import { parseCalVer } from "../../../packages/distribution/version.mjs";

const owner = "For-Each-Next";
const library = `${owner}/wp-kanade-library`;
const root = realpathSync(
    fileURLToPath(new URL("../../../", import.meta.url)),
);
const libraryRoot = join(root, "wp-kanade-library");

function git(directory, ...args) {
    return execFileSync("git", ["-C", directory, ...args], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
    });
}

function checkoutRevision(directory) {
    if (git(directory, "rev-parse", "--show-toplevel").trim() !== directory) {
        throw new Error(`${directory} must be an independent Git checkout`);
    }
    return git(directory, "rev-parse", "HEAD^{commit}").trim();
}

function libraryFile(revision, name) {
    return git(libraryRoot, "show", `${revision}:${name}`);
}

function packageMetadata(name, title, version, wpVersion, libraryPackage) {
    const commands = [
        "build",
        "verify",
        "check",
        "test",
        "check:dist",
        "test:ui",
    ];
    const tooling = [
        "@eslint/js",
        "@types/node",
        "@vue/compiler-sfc",
        "esbuild",
        "eslint",
        "globals",
        "knip",
        "prettier",
        "rolldown",
        "stylelint",
        "stylelint-config-recommended",
        "types-mediawiki",
        "typescript",
        "typescript-eslint",
    ];
    const devDependencies = Object.fromEntries(
        tooling.map((dependency) => {
            const pin = libraryPackage.devDependencies[dependency];
            if (!pin)
                throw new Error(`Missing library tooling pin ${dependency}`);
            return [dependency, pin];
        }),
    );
    return {
        name,
        version,
        private: true,
        type: "module",
        description: `${title} for Kanade.`,
        repository: {
            type: "git",
            url: `git+https://github.com/${owner}/${name}.git`,
        },
        license: "CC0-1.0",
        engines: libraryPackage.engines,
        scripts: {
            postinstall: "node scripts/install-library.mjs",
            ...Object.fromEntries(
                commands.map((command) => [
                    command,
                    `node .kanade/library/scripts/tool.mjs ${command}`,
                ]),
            ),
            format: "prettier --write .",
            "format:check": "prettier --check .",
        },
        devDependencies: {
            "@for-each-next/wp": `git+https://github.com/${owner}/wp.git#${wpVersion}`,
            ...devDependencies,
        },
        imports: {
            "#kanade-library/*": "./.kanade/library/src/library/*",
            "#kanade-tooling/*": "./.kanade/library/scripts/*",
            "#kanade-test/*": "./.kanade/library/tests/library/support/*",
        },
    };
}

function text(value) {
    return `${JSON.stringify(value, null, 4)}\n`;
}

function sourceFiles(id, title) {
    return {
        "tool.mjs": `/** Installation and build metadata for ${title}. */
export default {
    id: '${id}',
    basename: '${id}',
    name: '${title}',
    description: '${title} for Kanade.',
    license: 'CC0-1.0',
    matches: ['https://meta.wikimedia.org/*'],
    packages: [],
    noticeSections: [],
    sandbox: 'raw',
    noFrames: true,
    assets: {},
};
`,
        [`src/${id}/app/browser.ts`]: `import { start } from './main.ts';

start();
`,
        [`src/${id}/app/main.ts`]: `import { isToolEnabled } from '#kanade-library/browser-startup/selection.ts';
import {
    documentReady,
    getWikiPage,
    startOnWiki,
} from '#kanade-library/browser-startup/wiki-startup.ts';
import { isEligiblePage } from '../domain/eligibility.ts';

/** Start on an eligible MediaWiki page in its own browser realm. */
export function start(): void {
    if (
        window.top !== window ||
        !isEligiblePage(new URL(window.location.href)) ||
        !isToolEnabled('${id}', window.location.search)
    ) {
        return;
    }
    const page = getWikiPage(window);
    if (!page) return;
    void startOnWiki(window, page, '${id}', async (_wiki, document) => {
        await documentReady(document);
        document.documentElement.setAttribute('data-kanade-${id}-ready', '');
    });
}
`,
        [`src/${id}/domain/eligibility.ts`]: `/** Accept article URLs on Meta-Wiki. */
export function isEligiblePage(url: URL): boolean {
    return url.origin === 'https://meta.wikimedia.org' && url.pathname.startsWith('/wiki/');
}
`,
        [`tests/${id}/eligibility.test.ts`]: `import assert from 'node:assert/strict';
import { test } from 'node:test';

import { isEligiblePage } from '../../src/${id}/domain/eligibility.ts';

test('accepts only the configured HTTPS wiki and route', () => {
    assert.equal(isEligiblePage(new URL('https://meta.wikimedia.org/wiki/Main_Page')), true);
    assert.equal(isEligiblePage(new URL('https://en.wikipedia.org/wiki/Main_Page')), false);
    assert.equal(isEligiblePage(new URL('https://meta.wikimedia.org/w/index.php')), false);
});
`,
    };
}

async function scaffold(id) {
    const name = `wp-kanade-${id}`;
    const title = id.replace(
        /(^|-)([a-z])/gu,
        (_, prefix, letter) => `${prefix ? " " : ""}${letter.toUpperCase()}`,
    );
    const wpRevision = checkoutRevision(root);
    const libraryRevision = checkoutRevision(libraryRoot);
    const wpPackage = JSON.parse(
        git(root, "show", `${wpRevision}:package.json`),
    );
    const libraryPackage = JSON.parse(
        libraryFile(libraryRevision, "package.json"),
    );
    const version = parseCalVer(wpPackage.version);
    if (libraryPackage.version !== version) {
        throw new Error(
            `Select a Kanade library commit at WP version ${version}`,
        );
    }
    const tsconfig = JSON.parse(libraryFile(libraryRevision, "tsconfig.json"));
    tsconfig.files = [".kanade/library/src/library/types/assets.d.ts"];

    const files = {
        ...Object.fromEntries(
            [
                ".editorconfig",
                ".gitignore",
                ".prettierignore",
                "LICENSE",
                "prettier.config.mjs",
                "stylelint.config.mjs",
                "scripts/install-library.mjs",
            ].map((filename) => [
                filename,
                libraryFile(libraryRevision, filename),
            ]),
        ),
        "eslint.config.mjs":
            "export { default } from '#kanade-tooling/eslint.mjs';\n",
        "tsconfig.json": text(tsconfig),
        "package.json": text(
            packageMetadata(name, title, version, wpRevision, libraryPackage),
        ),
        "kanade-library.json": text({
            repository: library,
            revision: libraryRevision,
        }),
        ".github/workflows/ci.yml": `name: CI

on: [push, pull_request, workflow_dispatch]

permissions:
  contents: read

jobs:
  verify:
    uses: ${owner}/wp/.github/workflows/browser.yml@${wpRevision}
`,
        "README.md": `# ${title}

Kanade script for MediaWiki. See the [Kanade installation guide][kanade].

Use Node.js 26 and npm 11 or newer. Run \`npm ci\` and \`npm run verify\`.
Use \`npm run build\` to assemble the script and its handoff under \`dist/\`.

[kanade]: https://github.com/For-Each-Next/wp-kanade#install-and-use
`,
        "AGENTS.md": `# ${title}

Own the script behavior, entrypoints, tests, and public metadata here.
Use the pinned Kanade library for shared behavior and build tooling.
Read the [WP engineering workflows][workflows] and run \`npm ci\` and
\`npm run verify\`.

[workflows]: https://github.com/For-Each-Next/wp/blob/trunk/docs/workflows.md
`,
        "CHANGELOG.md": `# Changelog\n\n## ${version}\n\n- Initial release.\n`,
        ...sourceFiles(id, title),
    };

    const directory = join(root, name);
    mkdirSync(directory);
    try {
        for (const [filename, contents] of Object.entries(files)) {
            const path = join(directory, filename);
            mkdirSync(dirname(path), { recursive: true });
            const formatted = /\.(?:json|mjs|ts)$/u.test(filename)
                ? await format(contents, {
                      ...prettier,
                      filepath: filename,
                      singleQuote: true,
                  })
                : contents;
            writeFileSync(path, formatted);
        }
    } catch (error) {
        rmSync(directory, { recursive: true, force: true });
        throw error;
    }
    process.stdout.write(`Created ${name}\n`);
}

const [id, ...extra] = process.argv.slice(2);
try {
    if (
        !id ||
        id === "kanade" ||
        id === "library" ||
        !/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(id) ||
        extra.length
    ) {
        throw new Error(
            "Usage: node tools/templates/kanade-script/scaffold.mjs <script-id>",
        );
    }
    await scaffold(id);
} catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
}
