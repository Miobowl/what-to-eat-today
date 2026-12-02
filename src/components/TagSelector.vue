<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import AppIcon from './AppIcon.vue'

const props = defineProps<{
  label: string
  options: string[]
  modelValue: string | string[]
  required?: boolean
  multiple?: boolean
  allowCreate?: boolean
  collapseThreshold?: number
}>()
const emit = defineEmits<{ 'update:modelValue': [value: string | string[]] }>()

const temporary = ref<string[]>([])
const expanded = ref(false)
const creating = ref(false)
const draft = ref('')
const input = ref<HTMLInputElement | null>(null)
const selected = computed(() => {
  if (Array.isArray(props.modelValue)) return props.modelValue
  return props.modelValue ? [props.modelValue] : []
})
const all = computed(() => [...new Set([...props.options, ...temporary.value, ...selected.value])])
const collapsible = computed(() => !!props.collapseThreshold && all.value.length > props.collapseThreshold)
const visible = computed(() => {
  if (!props.collapseThreshold) return all.value
  const options = expanded.value ? all.value : all.value.slice(0, props.collapseThreshold)
  return [...new Set([...selected.value, ...options])]
})

function toggle(value: string) {
  const active = selected.value.includes(value)
  if (props.multiple) {
    emit('update:modelValue', active ? selected.value.filter(item => item !== value) : [...selected.value, value])
  } else if (!active || !props.required) {
    emit('update:modelValue', active ? '' : value)
  }
}

async function startCreating() {
  draft.value = ''
  creating.value = true
  await nextTick()
  input.value?.focus()
}

function finishCreating() {
  if (!creating.value) return
  creating.value = false
  const value = draft.value.trim()
  if (!value) return
  if (!all.value.includes(value)) temporary.value.push(value)
  if (!selected.value.includes(value)) toggle(value)
}

function onKey(event: KeyboardEvent) {
  if (event.isComposing || event.keyCode === 229) return
  if (event.key === 'Enter') {
    event.preventDefault()
    finishCreating()
  } else if (event.key === 'Escape') {
    event.preventDefault()
    creating.value = false
  }
}
</script>

<template>
  <section class="dimension" role="group" :aria-label="label">
    <div class="dim-head">
      <h2>{{ label }} <span v-if="required" class="required">*</span></h2>
      <button v-if="collapsible" type="button" class="expand" :aria-expanded="expanded" @click="expanded = !expanded">
        {{ expanded ? '收起' : `展开全部 ${all.length}` }}
        <AppIcon :name="expanded ? 'chevron-up' : 'chevron-down'" :size="13" />
      </button>
    </div>
    <div class="tags">
      <button
        v-for="option in visible" :key="option" type="button" class="tag"
        :aria-pressed="selected.includes(option)" @click="toggle(option)"
      >{{ option }}</button>
      <input
        v-if="creating" ref="input" v-model="draft" class="new-input" maxlength="20"
        :aria-label="`新增${label}标签`" placeholder="输入新标签" enterkeyhint="done"
        @blur="finishCreating" @keydown="onKey"
      >
      <button v-else-if="allowCreate" type="button" class="tag new-tag" @click="startCreating">
        <AppIcon name="plus" :size="12" /> 新标签
      </button>
    </div>
    <slot />
  </section>
</template>

<style scoped>
.dimension {
  border-top: 1px dashed var(--rule);
  padding: var(--space-md) 0;
}
.dim-head, .tags, .expand, .new-tag {
  display: flex;
  align-items: center;
}
.dim-head {
  justify-content: space-between;
  margin-bottom: var(--space-sm);
}
h2 {
  font: 400 15px/1.5 var(--font-display);
  color: var(--ink-2);
  letter-spacing: 0.05em;
}
.required { color: var(--seal); }
.expand {
  position: relative;
  gap: var(--space-xs);
  font-size: 12px;
  color: var(--ink-3);
}
.expand::after { content: ''; position: absolute; inset: -10px -2px; }
.tags { flex-wrap: wrap; gap: var(--space-sm); }
.tag, .new-input {
  border: 1px solid var(--rule);
  border-radius: var(--radius-full);
  color: var(--ink-2);
  background: transparent;
}
.tag {
  position: relative;
  min-height: 36px;
  min-width: 40px;
  padding: 7px 14px;
  font-size: 13px;
  transition: transform 0.15s;
  overflow-wrap: anywhere;
}
.tag::after { content: ''; position: absolute; inset: -2px 0; }
.tag:active { transform: scale(0.96); }
.tag[aria-pressed="true"] {
  border-color: var(--seal);
  box-shadow: inset 0 0 0 0.5px var(--seal);
  color: var(--seal);
  background: var(--seal-wash);
  font-weight: 600;
}
.new-tag, .new-input { border-style: dashed; border-color: var(--ink-3); }
.new-tag { gap: var(--space-xs); color: var(--ink-3); }
.new-input {
  width: 110px;
  height: 34px;
  padding: 0 10px;
  background: var(--paper-raised);
  font-size: 16px;
}
</style>
