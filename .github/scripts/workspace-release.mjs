import { appendFile } from "node:fs/promises";

import {
    checkReleaseSource,
    readJson,
    releaseMembers,
    verifyReleaseSet,
    writeBuildReceipt,
} from "./workspace-release-artifacts.mjs";

async function main() {
    const [operation, input, path, recordDirectory, ...extra] =
        process.argv.slice(2);
    const expected = {
        check: 1,
        receipt: 2,
        matrix: 1,
        validate: 3,
        publish: 3,
    };
    if (
        !Object.hasOwn(expected, operation) ||
        [input, path, recordDirectory].filter(Boolean).length !==
            expected[operation] ||
        extra.length
    ) {
        throw new Error(
            [
                "Usage: workspace-release check <member>",
                "       workspace-release receipt <member> <directory>",
                "       workspace-release matrix <plan>",
                "       workspace-release validate|publish <plan> <artifacts> <record>",
            ].join("\n"),
        );
    }
    if (operation === "check" || operation === "receipt") {
        const member = JSON.parse(input);
        if (operation === "check") {
            await checkReleaseSource(member, process.cwd());
        } else {
            await writeBuildReceipt(member, process.cwd(), path);
        }
        return;
    }

    const plan = await readJson(input);
    if (operation === "matrix") {
        const include = releaseMembers(plan);
        const repositories = include.map(({ id }) => id);
        await appendFile(
            process.env.GITHUB_OUTPUT,
            `matrix=${JSON.stringify({ include })}\nrepositories=${repositories.join(",")}\n`,
        );
        return;
    }

    const releases = await verifyReleaseSet(plan, path, recordDirectory);
    if (operation === "validate") return;
    const { githubReleaseApi, publishWorkspace } =
        await import("./github-workspace-release.mjs");
    await publishWorkspace(githubReleaseApi(process.env.GH_TOKEN), releases);
}

main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
});
