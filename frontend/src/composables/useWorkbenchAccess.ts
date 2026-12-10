import {observePaginationRestart} from '@/utils/workbench-pagination-reset'
import { localQueryRetryDelay } from '@/api/fop-access'
import { computed, shallowRef } from 'vue'
import { getWorkbenchAccess, type WorkbenchAccess } from '@/api/workbench-access'
import { assertCurrentSession, captureSession, onSessionReset } from '@/utils/session'
import { workbenchRoles } from '@/utils/workbench'

// This is a display snapshot only. Every workbench navigation refreshes it from the server.
const access = shallowRef<WorkbenchAccess>()
let requestId = 0
let inFlight: Promise<WorkbenchAccess> | undefined
export function clearWorkbenchAccess() { requestId++; access.value = undefined; inFlight = undefined }
onSessionReset(clearWorkbenchAccess)
export async function refreshWorkbenchAccess() {
  if (inFlight) return inFlight
  const session = captureSession()
  const request = ++requestId
  // Keep this session's display structure while the server rechecks authorization.
  // This display snapshot cannot authorize navigation; failures still reject below.
  const flight = (async () => {
    try {
      const result = await getWorkbenchAccess()
      assertCurrentSession(session)
      if (request !== requestId) throw new Error('Workbench access request superseded')
      const orderedAccess = { ...result, roles: workbenchRoles.filter(role => result.roles.includes(role)) }
      observePaginationRestart(result.paginationResetVersion)
      access.value = orderedAccess
      return orderedAccess
    } catch (cause) {
      if (request === requestId && !localQueryRetryDelay(cause)) access.value = undefined
      throw cause
    }
  })()
  inFlight = flight
  try {
    return await flight
  } finally {
    if (inFlight === flight) inFlight = undefined
  }
}
export function useWorkbenchAccess() {
  return { access, roles: computed(() => access.value?.roles ?? []), isAdmin: computed(() => access.value?.isAdmin === true) }
}
