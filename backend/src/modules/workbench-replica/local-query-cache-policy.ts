/** Retention bounds memory reuse, not source freshness: keys include live authorization and published resource versions. */
export const VERSIONED_QUERY_CACHE_RETENTION_MS = 4 * 60 * 60_000
/** Relative SQL windows can change even without a source publication. */
export const TIME_DEPENDENT_QUERY_CACHE_MS = 30_000
export function localQueryCacheRetention(sql:string):number {
 return /\bnow\s*\(|\bcurrent_(?:date|timestamp)\b/i.test(sql)
  ? TIME_DEPENDENT_QUERY_CACHE_MS : VERSIONED_QUERY_CACHE_RETENTION_MS
}
