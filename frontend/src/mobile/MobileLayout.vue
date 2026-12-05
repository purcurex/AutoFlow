<script setup lang="ts">
import { computed,onMounted,onBeforeUnmount,ref,watch,nextTick } from 'vue'
import { useRoute,useRouter } from 'vue-router'
import { Home,ChartNoAxesCombined,BriefcaseBusiness,Users,UserRound,ChevronLeft,SlidersHorizontal } from 'lucide-vue-next'
import { useWorkbenchAccess, refreshWorkbenchAccess } from '@/composables/useWorkbenchAccess'
import { BrandLogo } from '@/components/ui'
import { useUserStore } from '@/stores'
import { mobileNavigation,mobileTab,mobileQueues } from './navigation'
import { isWorkbenchRole } from '@/utils/workbench'

import { observeMobileTables } from './table-cards'
import './mobile.css'
const route=useRoute(),router=useRouter(),user=useUserStore()
const {access}=useWorkbenchAccess()
const accessError=ref(''), exceptionReason=ref('')
function explainException(event:Event){const badge=(event.target as Element)?.closest<HTMLElement>('.exception-type-badge');if(badge)exceptionReason.value=badge.dataset.appTooltip||badge.title||''}
async function restoreAccess(){accessError.value='';try{if(!access.value)await refreshWorkbenchAccess()}catch{accessError.value='暂时无法读取账号权限，请重试'}}
const root=ref<HTMLElement>(),scroller=ref<HTMLElement>(),filtersOpen=ref(false)
const icons={home:Home,chart:ChartNoAxesCombined,work:BriefcaseBusiness,users:Users,user:UserRound}
const active=computed(()=>mobileTab(route.path))
const title=computed(()=>isWorkbenchRole(route.params.role) ? mobileQueues[route.params.role].find(q=>q.queue===route.query.queue)?.label??'工作台' : mobileNavigation.find(n=>n.id===active.value)?.label??'HyperZone')
const top=computed(()=>mobileNavigation.some(n=>n.path===route.path))
let previousFocus:HTMLElement|undefined
watch(exceptionReason,async(value,old)=>{if(value){previousFocus=document.activeElement as HTMLElement;await nextTick();root.value?.querySelector<HTMLButtonElement>('.mobile-reason-card button')?.focus()}else if(old)previousFocus?.focus()})
let stop:(()=>void)|undefined
onMounted(()=>{if(root.value)stop=observeMobileTables(document.body);void user.fetchUser();void restoreAccess()})
onBeforeUnmount(()=>stop?.())
watch(()=>route.fullPath,async()=>{await nextTick();scroller.value?.scrollTo({top:0})})
function back(){const previous=router.options.history.state.back;if(typeof previous==='string'&&previous.startsWith('/m'))router.back();else void router.push(mobileNavigation.find(n=>n.id===active.value)?.path??'/m')}
</script>
<template>
 <div ref="root" class="mobile-app" :class="{'mobile-filters-open':filtersOpen}" @click="explainException" @keydown.enter="explainException" @keydown.esc="exceptionReason=''">
  <header class="mobile-header" :inert="!!exceptionReason"><button v-if="!top" class="mobile-icon" aria-label="返回" @click="back"><ChevronLeft :size="22"/></button><RouterLink to="/m" class="mobile-brand"><BrandLogo compact/><strong v-if="top" class="mobile-brand-name">HyperZone</strong></RouterLink><strong class="mobile-header-title">{{title}}</strong><button v-if="route.path.startsWith('/m/workbench/') || route.path==='/m/analysis'" class="mobile-filter-toggle" :aria-expanded="filtersOpen" @click="filtersOpen=!filtersOpen"><SlidersHorizontal :size="16"/>{{filtersOpen?'收起筛选':'筛选'}}</button></header>
  <main ref="scroller" class="mobile-content" :inert="!!exceptionReason" data-page-scroll><slot v-if="access"/><div v-else class="mobile-empty" role="status">{{accessError||'正在读取账号权限…'}}<button v-if="accessError" class="mobile-icon" @click="restoreAccess">重试</button></div></main>
  <div v-if="exceptionReason" class="mobile-reason-backdrop" @click.self="exceptionReason=''" ><section class="mobile-reason-card" role="dialog" aria-modal="true" aria-label="异常原因"><h2>异常原因</h2><p>{{exceptionReason}}</p><button autofocus @click="exceptionReason=''">知道了</button></section></div>
  <nav class="mobile-bottom" :inert="!!exceptionReason" aria-label="移动端主导航"><RouterLink v-for="item in mobileNavigation" :key="item.id" :to="item.path" :class="{selected:active===item.id}" :aria-current="active===item.id?'page':undefined"><component :is="icons[item.icon]" :size="21"/><span>{{item.label}}</span></RouterLink></nav>
 </div>
</template>
