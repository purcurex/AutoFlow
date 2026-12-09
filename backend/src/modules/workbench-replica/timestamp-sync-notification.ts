/** Send operational alerts without including source payloads or credentials. */
export async function notifyTimestampSyncFailure(
  webhook: string | undefined,
  reason: string,
  occurredAt = new Date(),
): Promise<'disabled' | 'sent' | 'failed'> {
  if (!webhook?.trim()) return 'disabled'
  try {
    const url = new URL(webhook.trim())
    if (url.origin !== 'https://qyapi.weixin.qq.com' ||
        url.pathname !== '/cgi-bin/webhook/send' ||
        url.username || url.password || url.hash ||
        !/^[a-f0-9-]{36}$/i.test(url.searchParams.get('key') ?? '')) return 'failed'

    const errorCode = /^[a-z0-9_-]{1,100}$/i.test(reason) ? reason : 'timestamp_sync_failed'
    const time = new Intl.DateTimeFormat('sv-SE', {
      timeZone: 'Asia/Shanghai', dateStyle: 'short', timeStyle: 'medium',
    }).format(occurredAt)
    const response = await fetch(url, {
      method: 'POST',
      redirect: 'error',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(5000),
      body: JSON.stringify({
        msgtype: 'text',
        text: { content: `HyperZone 生产定时同步失败\n北京时间 ${time}\n原因 ${errorCode}` },
      }),
    })
    if (!response.ok) return 'failed'
    const result = await response.json()
    return result?.errcode === 0 ? 'sent' : 'failed'
  } catch {
    return 'failed'
  }
}
