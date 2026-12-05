import { uiLocale } from '@/i18n/ui-text'

/** Presentation only: never use these labels as account IDs or query parameters. */
export function salespersonName(value?: string | null, englishName?: string | null): string {
 const name=value?.trim() || ''
 if(uiLocale()==='zh-CN')return name || englishName?.trim() || '—'
 const candidates=[englishName?.trim(),...Array.from(name.matchAll(/[（(]([^（）()]+)[）)]/g),m=>m[1]?.trim()),name]
 return candidates.find(candidate=>candidate&&/[A-Za-z]/.test(candidate)&&!/[\p{Script=Han}]/u.test(candidate)) || '—'
}
const carriers:readonly [string,RegExp][]=[
 ['HCD',/瀚程达/i],['YFH',/原飞航|yuan\s*fei\s*hang|yfhex/i],['WB',/万邦|wanb/i],['YT',/云途|yunexpress/i],
 ['JS',/急速|极速|jisu/i],['4PX',/递四方|4px/i],['SY',/顺友|sunyou/i],['HH',/华翰|huahan/i],['YW',/燕文|yanwen/i],
]
export function logisticsProviderName(value?:string|null):string {
 const name=value?.trim()||''
 if(!name)return '—'
 if(uiLocale()==='zh-CN')return name
 const code=name.match(/(?:^|[^A-Za-z0-9])(YFH|HCD|4PX|WB|YT|JS|SY|HH|YW)(?=$|[^A-Za-z0-9])/i)?.[1]
 return code?.toUpperCase() || carriers.find(([,pattern])=>pattern.test(name))?.[0] || name
}
