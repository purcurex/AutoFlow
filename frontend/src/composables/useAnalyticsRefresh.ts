import { onBeforeUnmount, onMounted, onActivated, onDeactivated } from 'vue'
import { analyticsInterval, analyticsQueriedAt, analyticsAttemptedAt, analyticsRefreshDelay } from '@/utils/analytics-cache'
import { onSessionReset } from '@/utils/session'

/** Refresh mounted, visible analytics only; this never schedules FOP collection or list queries. */
export function useAnalyticsRefresh(refresh: () => Promise<unknown>, busy: () => boolean = () => false, checkRevision = false) {
  let timer: ReturnType<typeof setTimeout> | undefined
  let retryAt:number|undefined
  let queriedAt: number | undefined, mounted = false, active = true, disposed = false, running = false
  const stop = () => { if (timer !== undefined) clearTimeout(timer); timer = undefined }
  function schedule() {
    stop()
    if (!mounted || !active || disposed || queriedAt === undefined || document.hidden || running) return
    timer = setTimeout(tick, Math.max(1000, Math.min(checkRevision ? 60_000 : Infinity, retryAt===undefined?analyticsRefreshDelay(queriedAt):retryAt-Date.now())))
  }
  async function tick() {
    if (!active || disposed || document.hidden || queriedAt === undefined) return
    if (checkRevision || retryAt!==undefined || Date.now() - queriedAt >= analyticsInterval()) {
      if (busy()) { timer = setTimeout(tick, 1000); return }
      running = true; queriedAt = Date.now();retryAt=undefined
      try { await refresh() } catch { /* The chart owns its visible error; retry at the next cadence. */ }
      finally { running = false }
    }
    schedule()
  }
  function updated(result: unknown) { retryAt=undefined;queriedAt = analyticsAttemptedAt(result) ?? analyticsQueriedAt(result) ?? Date.now(); schedule() }
  const off = onSessionReset(() => { queriedAt = undefined; stop() })
  onMounted(() => { mounted = true; document.addEventListener('visibilitychange', schedule); schedule() })
  onActivated(() => { active = true; schedule() })
  onDeactivated(() => { active = false; stop() })
  onBeforeUnmount(() => { disposed = true; stop(); off(); document.removeEventListener('visibilitychange', schedule) })
  function failed(delay=10000){queriedAt=Date.now();retryAt=Date.now()+Math.max(10000,delay);schedule()}
  return { updated, failed }
}
