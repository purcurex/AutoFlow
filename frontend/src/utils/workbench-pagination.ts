export const DEFAULT_WORKBENCH_PAGE_SIZE = 100
export const WORKBENCH_PAGE_SIZES = [20, 50, 100, 200, 500, 1000, 2000]

export function workbenchPageSize(value: unknown): number {
  const size = Number(value)
  return WORKBENCH_PAGE_SIZES.includes(size) ? size : DEFAULT_WORKBENCH_PAGE_SIZE
}
