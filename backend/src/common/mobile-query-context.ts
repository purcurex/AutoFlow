import { AsyncLocalStorage } from 'node:async_hooks'
import type { Request, Response, NextFunction } from 'express'
/** A mobile request only narrows reads. It never alters stored account preferences. */
export const mobileQueryContext = new AsyncLocalStorage<boolean>()
export const isMobileQuery = () => mobileQueryContext.getStore() === true
export function mobileQueryMiddleware(req: Request, res: Response, next: NextFunction) {
  const mobile = req.headers['x-hyperzone-client'] === 'mobile'
  const path = req.path.replace(/^\/api(?=\/)/, '')
  const read = ['GET','HEAD','OPTIONS'].includes(req.method) || req.method === 'POST' && /\/export$/.test(path)
  const account = /^\/auth\/(login|logout|refresh)$/.test(path) || ['/users/profile','/users/avatar'].includes(path)
  if (mobile && !read && !account) return res.status(403).json({statusCode:403,code:'mobile_read_only',message:'移动端仅支持查询，请在PC端完成此操作'})
  mobileQueryContext.run(mobile, next)
}
