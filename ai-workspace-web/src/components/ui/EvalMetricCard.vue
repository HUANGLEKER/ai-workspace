<template>
  <MetricCard :label="label" :value="value" :icon="icon" />
</template>

<script setup lang="ts">
import type { Component } from 'vue'
import MetricCard from './MetricCard.vue'

defineProps<{ label: string; value: string | number; icon?: Component }>()
</script>
