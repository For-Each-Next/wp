export function isObject(value) {
    return value !== null && typeof value === "object";
}

export function isRecord(value) {
    return isObject(value) && !Array.isArray(value);
}

export function readRecord(value) {
    return isRecord(value) ? value : null;
}

export function isNonNegativeSafeInteger(value) {
    return Number.isSafeInteger(value) && value >= 0;
}

export function isPositiveSafeInteger(value) {
    return Number.isSafeInteger(value) && value > 0;
}

/** Read the query record from an Action API response. */
export function readActionQuery(response) {
    const record = readRecord(response);
    if (record?.error != null || record?.errors != null) {
        return null;
    }
    return readRecord(record?.query);
}

/** Read page records from a formatversion=2 query. */
export function readQueryPages(query) {
    const pages = query?.pages;
    return Array.isArray(pages) && pages.every(isRecord) ? pages : null;
}

/** Read the first revision record of a page. */
export function readFirstRevision(page) {
    const revisions = page?.revisions;
    return Array.isArray(revisions) ? readRecord(revisions[0]) : null;
}
