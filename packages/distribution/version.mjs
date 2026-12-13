export const INITIAL_RELEASE_VERSION = "2026.1130.0";

const calVerPattern = /^([1-9]\d{3})\.([1-9]\d{2,3})\.(0|[1-9]\d*)$/u;
const archivedPattern = /^([1-9]\d{3})\.(\d{2})\.(\d{2})\.(0|[1-9]\d*)$/u;
const monthLengths = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

function validParts(year, month, day, sequence) {
    if (
        ![year, month, day, sequence].every(Number.isSafeInteger) ||
        year < 1000 ||
        year > 9999 ||
        month < 1 ||
        month > 12 ||
        day < 1 ||
        sequence < 0
    ) {
        return false;
    }
    const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
    const days = month === 2 && leap ? 29 : monthLengths[month - 1];
    return day <= days;
}

/** Decode the canonical version into Gregorian UTC calendar components. */
export function releaseVersionParts(version) {
    const match = typeof version === "string" && calVerPattern.exec(version);
    if (match) {
        const [, yearText, dateText, sequenceText] = match;
        const year = Number(yearText);
        const date = Number(dateText);
        const month = Math.floor(date / 100);
        const day = date % 100;
        const sequence = Number(sequenceText);
        if (validParts(year, month, day, sequence)) {
            return { year, month, day, sequence };
        }
    }
    throw new Error(
        `Expected a UTC release version YYYY.MDD.N: ${String(version)}`,
    );
}

/** Format the version without padding the month-day or sequence. */
export function formatCalVer({ year, month, day, sequence }) {
    if (!validParts(year, month, day, sequence)) {
        throw new Error("Invalid Gregorian date or release sequence");
    }
    return `${year}.${month * 100 + day}.${sequence}`;
}

export function parseCalVer(version) {
    releaseVersionParts(version);
    return version;
}

export function isReleaseVersion(version) {
    try {
        parseCalVer(version);
        return true;
    } catch {
        return false;
    }
}

export { parseCalVer as parseReleaseVersion, parseCalVer as toNpmVersion };

/** Return the literal version in an archived manifest and its URLs. */
export function parseArchivedReleaseVersion(version) {
    const match = typeof version === "string" && archivedPattern.exec(version);
    if (match && validParts(...match.slice(1).map(Number))) {
        return version;
    }
    return parseCalVer(version);
}

export function formatReleaseTag(version) {
    return `v${parseCalVer(version)}`;
}

export function parseReleaseTag(tag) {
    if (typeof tag === "string" && tag.startsWith("v")) {
        return parseCalVer(tag.slice(1));
    }
    throw new Error(`Expected a release tag vYYYY.MDD.N: ${String(tag)}`);
}

function compareDates(left, right) {
    return (
        left.year - right.year ||
        left.month - right.month ||
        left.day - right.day
    );
}

export function compareReleaseVersions(left, right) {
    const before = releaseVersionParts(left);
    const after = releaseVersionParts(right);
    return Math.sign(
        compareDates(before, after) || before.sequence - after.sequence,
    );
}

/** Return the next sequence on the supplied UTC date. */
export function nextReleaseVersion(current, now = new Date()) {
    const parts = {
        year: now.getUTCFullYear(),
        month: now.getUTCMonth() + 1,
        day: now.getUTCDate(),
        sequence: 0,
    };
    const next = formatCalVer(parts);
    if (current === undefined) return next;
    const previous = releaseVersionParts(current);
    const dateOrder = compareDates(parts, previous);
    if (dateOrder < 0) {
        throw new Error(`The UTC clock precedes release version ${current}`);
    }
    if (dateOrder > 0) return next;
    if (previous.sequence === Number.MAX_SAFE_INTEGER) {
        const previousDate = formatCalVer({ ...previous, sequence: 0 });
        throw new Error(
            `The release sequence is exhausted for ${previousDate}`,
        );
    }
    return formatCalVer({ ...parts, sequence: previous.sequence + 1 });
}

export function readPackageReleaseVersion(project) {
    if (Object.hasOwn(project, "releaseVersion")) {
        throw new Error(
            "Package metadata must declare a single version field",
        );
    }
    return parseCalVer(project.version);
}

export function lockRecordsReleaseVersion(lock, version) {
    return (
        lock.version === version && lock.packages?.[""]?.version === version
    );
}
