export type ApiRecord = Readonly<Record<string, unknown>>;

export function isObject(value: unknown): value is Record<string, unknown>;
export function isRecord(value: unknown): value is Record<string, unknown>;
export function readRecord(value: unknown): Record<string, unknown> | null;
export function isNonNegativeSafeInteger(value: unknown): value is number;
export function isPositiveSafeInteger(value: unknown): value is number;
export function readActionQuery(response: unknown): ApiRecord | null;
export function readQueryPages(
    query: ApiRecord | null,
): readonly ApiRecord[] | null;
export function readFirstRevision(page: ApiRecord | null): ApiRecord | null;
