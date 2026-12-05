<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import { ChevronRight,BriefcaseBusiness,Send,Boxes,PackageCheck,Warehouse,Users,Target,MessagesSquare } from 'lucide-vue-next'
import { AppLayout } from '@/components/layout'
import { useWorkbenchAccess } from '@/composables/useWorkbenchAccess'
import { workbenchNames } from '@/utils/workbench'
import { mobileQueues,queuePath } from './navigation'
const route=useRoute(),{roles}=useWorkbenchAccess()
const customer=computed(()=>route.name==='MobileCustomers')
const icons={sales:BriefcaseBusiness,dispatch:Send,procurement:Boxes,allocation:PackageCheck,warehouse:Warehouse}
const links=[{title:'客户线索',note:'客户资料与跟进记录',path:'/m/leads',icon:Users},{title:'商机管理',note:'商机阶段、预计订单与跟进计划',path:'/m/opportunities',icon:Target},{title:'客户跟进',note:'客户经营概况与跟进记录',path:'/m/follow-ups',icon:MessagesSquare}]
</script>
<template><AppLayout><div class="mobile-page"><div class="mobile-page-title"><span class="mobile-eyebrow">{{customer?'CUSTOMER RELATIONSHIPS':'WORKBENCH'}}</span><h1>{{customer?'客户管理':'工作台'}}</h1><p>{{customer?'连接线索、商机与每一次跟进':'按业务阶段快速进入待办清单'}}</p></div>
 <template v-if="customer"><RouterLink v-for="item in links" :key="item.path" :to="item.path" class="mobile-menu-row"><span class="mobile-menu-icon"><component :is="item.icon" :size="21"/></span><span><strong>{{item.title}}</strong><small>{{item.note}}</small></span><ChevronRight :size="18"/></RouterLink></template>
 <template v-else><section v-for="role in roles" :key="role" class="mobile-section"><div class="mobile-section-heading"><h2><component :is="icons[role]" :size="19"/>{{workbenchNames[role][0]}}</h2></div><RouterLink v-for="queue in mobileQueues[role]" :key="queue.queue" :to="queuePath(role,queue.queue)" class="mobile-queue-row"><span><strong>{{queue.label}}</strong><small>{{queue.caption}}</small></span><ChevronRight :size="17"/></RouterLink></section><p v-if="!roles.length" role="status" class="mobile-empty">暂无工作台权限，请联系管理员。</p></template>
 </div></AppLayout></template>
