<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import MobileLayout from '@/mobile/MobileLayout.vue'
import { isMobilePath } from '@/mobile/navigation'
import { useUserStore } from '@/stores'
import Sidebar from './Sidebar.vue'
import Header from './Header.vue'
import { scrollOuterPage } from '@/utils/pageWheel'

const props = defineProps<{ compactNavigation?: boolean }>()
const userStore = useUserStore()
const route = useRoute()
const mobile = computed(() => isMobilePath(route.path))
const isSidebarCollapsed = ref(false)
const pageScroller = ref<HTMLElement>()

onMounted(async () => {
  if (window.innerWidth < 768 || props.compactNavigation && window.innerWidth <= 1600) isSidebarCollapsed.value = true
  if (!mobile.value && userStore.isLoggedIn) await userStore.fetchUser()
})

function toggleSidebar() {
  isSidebarCollapsed.value = !isSidebarCollapsed.value
}

function closeMobileSidebar() {
  if (window.innerWidth < 768) isSidebarCollapsed.value = true
}
</script>

<template>
  <MobileLayout v-if="mobile"><slot /></MobileLayout>
  <div v-else class="flex h-screen overflow-hidden bg-[var(--color-background)]" @wheel.capture="scrollOuterPage($event, pageScroller)">
    <button v-if="!isSidebarCollapsed" class="fixed inset-0 z-30 bg-black/45 md:hidden" aria-label="Close Navigation" @click="closeMobileSidebar" />
    <Sidebar :collapsed="isSidebarCollapsed" @navigate="closeMobileSidebar" />
    <div class="flex min-w-0 flex-1 flex-col overflow-hidden">
      <Header :sidebar-collapsed="isSidebarCollapsed" @toggle-sidebar="toggleSidebar" />
      <main ref="pageScroller" data-page-scroll class="flex-1 overflow-auto bg-[var(--color-background)]" style="scrollbar-gutter:stable"><slot /></main>
    </div>
  </div>
</template>
