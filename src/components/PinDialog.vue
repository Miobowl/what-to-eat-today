<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'

const props = defineProps<{ invalid: boolean; busy: boolean }>()
const emit = defineEmits<{ confirm: [pin: string]; cancel: [] }>()
const dialog = ref<HTMLDialogElement | null>(null)
const input = ref<HTMLInputElement | null>(null)
const pin = ref('')

onMounted(() => {
  dialog.value?.showModal()
  input.value?.focus()
})
onBeforeUnmount(() => dialog.value?.close())
watch(() => props.busy, busy => {
  if (!busy) input.value?.focus()
}, { flush: 'post' })

function confirm() {
  if (!pin.value || props.busy) return
  emit('confirm', pin.value)
  pin.value = ''
}
function cancel() {
  if (!props.busy) emit('cancel')
}
</script>

<template>
  <Teleport to="body">
    <dialog ref="dialog" aria-labelledby="pin-title" aria-describedby="pin-hint" @cancel.prevent="cancel" @click.self="cancel">
      <form @submit.prevent="confirm">
        <h2 id="pin-title">核对写入口令</h2>
        <p id="pin-hint" :class="{ error: invalid }" aria-live="polite">
          {{ invalid ? '口令不正确，请重新输入' : '首次在本机保存菜谱需输入口令，验证后自动记住' }}
        </p>
        <input
          ref="input" v-model="pin" aria-label="写入口令" type="password" autocomplete="current-password"
          enterkeyhint="done" :aria-invalid="invalid" :disabled="busy" required
        >
        <div class="actions">
          <button type="button" :disabled="busy" @click="cancel">取消</button>
          <button class="confirm" :disabled="busy || !pin">{{ busy ? '保存中…' : '确认保存' }}</button>
        </div>
      </form>
    </dialog>
  </Teleport>
</template>

<style scoped>
dialog {
  width: calc(100% - 32px);
  max-width: 320px;
  max-height: calc(100dvh - 32px);
  margin: auto;
  border: 1px solid var(--rule);
  border-radius: var(--radius-md);
  background: var(--paper-raised);
  color: var(--ink);
  box-shadow: var(--shadow-pop);
  overscroll-behavior: contain;
}
dialog::backdrop { background: oklch(0.25 0.04 45 / 0.45); }
form { padding: var(--space-lg); }
h2 { font: 400 18px/1.4 var(--font-display); }
p { margin: var(--space-sm) 0 var(--space-md); font-size: 12px; color: var(--ink-3); }
.error { color: var(--seal); }
input {
  width: 100%;
  min-height: 44px;
  padding: 0 var(--space-sm);
  background: var(--paper);
  color: var(--ink);
  border: 1px solid var(--rule);
  border-radius: var(--radius-xs);
  font-size: 16px;
}
.actions { display: flex; gap: var(--space-sm); margin-top: var(--space-md); }
button {
  flex: 1;
  min-height: 44px;
  border: 1px solid var(--rule);
  border-radius: var(--radius-sm);
  font-size: 14px;
  transition: transform 0.15s;
}
.confirm { border-color: var(--seal); background: var(--seal); color: white; font-weight: 600; }
button:not(:disabled):active { transform: scale(0.96); }
.confirm:not(:disabled):active { background: var(--seal-deep); }
button:disabled { opacity: 0.55; }
</style>
