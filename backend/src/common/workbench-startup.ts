/** One stamp per Web process start, independent of FOP, publication and account caches. */
export const WORKBENCH_PAGINATION_RESET_VERSION = Date.now()
export const workbenchStartup = { paginationResetVersion: WORKBENCH_PAGINATION_RESET_VERSION }
