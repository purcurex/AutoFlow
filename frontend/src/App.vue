<script setup lang="ts">
import { workbenchViewEpoch } from '@/utils/retained-workbench'
import { sessionEpoch } from '@/utils/session'
</script>

<template>
  <RouterView :key="$route.meta.guest ? 'guest' : sessionEpoch" v-slot="{ Component }">
    <KeepAlive :key="$route.meta.guest ? 'guest' : workbenchViewEpoch" include="WorkbenchView" :max="1">
      <component :is="Component" />
    </KeepAlive>
  </RouterView>
</template>
