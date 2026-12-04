<script setup lang="ts">
defineProps<{ label?: string; hint?: string; error?: string; forId?: string }>()
</script>

<template>
  <div class="field">
    <label v-if="label" :for="forId">{{ label }}</label>
    <slot />
    <p v-if="error" class="m-field__error">{{ error }}</p>
    <p v-else-if="hint" class="hint">{{ hint }}</p>
  </div>
</template>

<style scoped>
.m-field__error {
  font-size: 11.5px;
  color: var(--danger);
  font-weight: 600;
}
</style>
