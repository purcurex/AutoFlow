<script setup lang="ts">
import { sessionEpoch } from '@/utils/session'
</script>

<template>
  <RouterView :key="$route.meta.guest ? 'guest' : sessionEpoch" />
</template>
