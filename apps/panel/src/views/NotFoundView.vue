<script setup lang="ts">
import { Compass } from 'lucide-vue-next'
import MCard from '@maleo/ui/components/MCard.vue'
import MButton from '@maleo/ui/components/MButton.vue'
</script>

<template>
  <div style="max-width: 520px; margin: 8vh auto 0">
    <MCard>
      <div class="center stack-sm" style="align-items: center; padding: 18px 0">
        <Compass :size="28" style="color: var(--maleo-blue)" />
        <h2>That page is not in the panel</h2>
        <p class="muted small">The route may have moved, or the link is from an older build.</p>
        <RouterLink to="/overview">
          <MButton size="sm" style="margin-top: 8px">Back to overview</MButton>
        </RouterLink>
      </div>
    </MCard>
  </div>
</template>
