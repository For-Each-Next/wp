import assert from "node:assert/strict";
import test from "node:test";

import {
    isNonNegativeSafeInteger,
    isPositiveSafeInteger,
    readActionQuery,
    readFirstRevision,
    readQueryPages,
} from "@for-each-next/wp/mediawiki";

test("accepts formatversion 2 records without interpreting product fields", () => {
    const revision = { revid: 23, slots: { main: { content: "Article" } } };
    const page = { title: "Example", revisions: [revision] };
    const query = { pages: [page], normalized: [] };
    assert.equal(readActionQuery({ query }), query);
    assert.equal(readQueryPages(query), query.pages);
    assert.equal(readFirstRevision(page), revision);
    assert.deepEqual(readQueryPages({ pages: [] }), []);
});

test("reports malformed or absent fields at the API boundary", () => {
    assert.equal(
        readActionQuery({ error: { code: "badtoken" }, query: {} }),
        null,
    );
    assert.equal(readActionQuery({ errors: [], query: {} }), null);
    assert.equal(readActionQuery({ query: [] }), null);
    assert.equal(readQueryPages({ pages: { 1: {} } }), null);
    assert.equal(readQueryPages({ pages: [null] }), null);
    assert.equal(readFirstRevision({ revisions: ["invalid", {}] }), null);
    assert.equal(readFirstRevision({ missing: true }), null);
    assert.equal(isNonNegativeSafeInteger(0), true);
    assert.equal(isPositiveSafeInteger(0), false);
    assert.equal(isPositiveSafeInteger("7"), false);
    assert.equal(isPositiveSafeInteger(200), true);
});
