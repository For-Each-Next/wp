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
            "Usage: workspace-release check|receipt <member> [directory], matrix <plan>, or validate|publish <plan> <artifacts> <record>",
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
        const members = releaseMembers(plan);
        const include = members.filter(({ kind }) => kind !== "integration");
        const integration = members.find(({ kind }) => kind === "integration");
        const repositories = members.map(({ id }) => id);
        await appendFile(
            process.env.GITHUB_OUTPUT,
            `matrix=${JSON.stringify({ include })}\nintegration=${JSON.stringify(integration)}\nrepositories=${repositories.join(",")}\n`,
        );
        return;
    }

    const releases = await verifyReleaseSet(plan, path, recordDirectory);
    if (operation === "validate") return;
    if (operation === "publish") {
        const { githubReleaseApi, publishWorkspace } =
            await import("./github-workspace-release.mjs");
        await publishWorkspace(
            githubReleaseApi(process.env.GH_TOKEN),
            releases,
        );
        return;
    }
}

main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
});
