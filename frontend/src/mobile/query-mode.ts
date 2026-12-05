import { invalidateSession } from '@/utils/session'
let mobile = typeof window !== 'undefined' && /^\/m(?:\/|$)/.test(window.location.pathname)
export const isMobileQueryMode = () => mobile
export function setMobileQueryMode(value: boolean) {
 if (value !== mobile) { mobile=value; invalidateSession() }
}
