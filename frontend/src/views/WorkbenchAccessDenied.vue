<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { AppLayout } from '@/components/layout'
const { locale } = useI18n()
const route=useRoute(), router=useRouter(), retrying=ref(false)
const text=(cn:string,en:string)=>locale.value.startsWith('zh')?cn:en
const unavailable=computed(()=>route.query.reason==='unavailable')
const mobile=computed(()=>route.path.startsWith('/m/'))
const home=computed(()=>mobile.value?'/m/workbenches':'/')
const target=computed(()=>{
 const value=route.query.redirect
 if(typeof value!=='string'||!value.startsWith('/')||value.startsWith('//')||value.includes('\\'))return home.value
 const resolved=router.resolve(value)
 return resolved.matched.length && resolved.meta.requiresAuth && resolved.name!=='WorkbenchAccessDenied'?value:home.value
})
let timer:ReturnType<typeof setTimeout>|undefined, active=true
function schedule(){
 clearTimeout(timer)
 const delay=Number(route.query.retry)
 if(active && unavailable.value && Number.isFinite(delay) && delay>0)timer=setTimeout(()=>void retry(),Math.max(5000,Math.min(60000,delay)))
}
async function retry(){
 if(retrying.value)return
 if(document.visibilityState==='hidden'||!navigator.onLine){schedule();return}
 retrying.value=true
 try{await router.replace(target.value)}finally{retrying.value=false;schedule()}
}
onMounted(schedule)
onBeforeUnmount(()=>{active=false;clearTimeout(timer)})
</script>
<template>
 <AppLayout><div class="app-page"><div class="panel p-10 text-center">
  <h1 class="text-xl font-bold">{{ unavailable ? text('工作台连接暂时不可用','Workbench connection temporarily unavailable') : text('工作台访问受限','Workbench access restricted') }}</h1>
  <p class="my-4 text-sm text-slate-500" role="alert">{{ unavailable ? text('本地服务暂时未响应，请重试。恢复后将返回原清单，查询条件保留。','The local service is temporarily unavailable. Retry to return to your list with its filters preserved.') : text('当前账号没有此工作台的访问权限，请联系管理员。','Your account does not have access to this workbench. Contact an administrator.') }}</p>
  <button v-if="unavailable" class="btn btn-secondary" :disabled="retrying" @click="retry">{{ retrying ? text('正在重试…','Retrying…') : text('重新连接','Retry connection') }}</button>
  <RouterLink v-else :to="home" class="btn btn-secondary">{{ text('进入我的工作台','Open my workbench') }}</RouterLink>
  <RouterLink :to="mobile?'/m':'/dashboard'" class="btn btn-ghost">Dashboard</RouterLink>
 </div></div></AppLayout>
</template>
