<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, shallowRef } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import AppIcon from '@/components/AppIcon.vue'
import PinDialog from '@/components/PinDialog.vue'
import TagSelector from '@/components/TagSelector.vue'
import { createRecipe, fetchRecipeById, parseBareLink, PinAuthError, RecipeApiError, updateRecipe } from '@/api/recipes'
import { useFilterStore } from '@/stores/filter'
import { useRecipeStore } from '@/stores/recipes'
import { TYPE_ORDER, type Recipe, type RecipeSettings } from '@/types/recipe'
import { changedRecipeSettings, getRecipeSettings } from '@/utils/recipeSettings'
import { matchExistingTags, parseHttpUrl, parseShareText, type ParsedShareResult } from '@/utils/shareParser'

const props = defineProps<{ id?: string }>()
const router = useRouter()
const route = useRoute()
const recipeStore = useRecipeStore()
const filterStore = useFilterStore()
const initialName = !props.id && typeof route.query.name === 'string' ? route.query.name.trim() : ''
const form = reactive(getRecipeSettings({ name: initialName }))
const showFields = ref(!!props.id || !!initialName)
const original = shallowRef<Recipe | null>(null)
const baseline = computed(() => getRecipeSettings(original.value ?? undefined))
const changes = computed(() => changedRecipeSettings(baseline.value, form))
const hasChanges = computed(() => Object.keys(changes.value).length > 0)
const loadingRecipe = ref(!!props.id)
const loadError = ref('')
const conflictingRecipe = shallowRef<Recipe | null>(null)
const pasteBox = ref<HTMLTextAreaElement | null>(null)
const formElement = ref<HTMLFormElement | null>(null)
const raw = ref('')
const share = ref<ParsedShareResult | null>(null)
const pasteHint = ref('')
const candidates = ref<string[]>([])
const attempted = ref(false)
const saving = ref(false)
const saveError = ref('')
const showPin = ref(false)
const invalidPin = ref(false)
const pinKey = 'caipu-write-pin'
let pasteTimer: ReturnType<typeof setTimeout> | undefined
let revision = 0
let active = true
let nameEdited = !!initialName
const touched = { type: false, cooking_method: false, ingredients: false }

const options = computed(() => {
  const library = recipeStore.filterOptions
  return {
    types: [...new Set([...TYPE_ORDER, ...library.types])],
    proficiencies: library.proficiencies.length ? library.proficiencies : ['拿手菜', '做过，还行', '学习中'],
    cookingMethods: library.cookingMethods.length ? library.cookingMethods : ['炒', '炖', '蒸', '煮', '烤', '煎', '拌', '卤'],
    cuisines: library.cuisines.length ? library.cuisines : ['中餐', '川菜', '粤菜', '本帮菜', '日料', '西餐'],
    ingredients: library.ingredients
  }
})
const receipt = computed(() => {
  if (!share.value) return '手动填写'
  if (share.value.isBareUrl) return '已提取原菜谱链接'
  if (share.value.platform === 'xhs') return '已从小红书口令提取'
  if (share.value.platform === 'douyin') return '已从抖音口令提取'
  return '已从粘贴内容提取'
})
const testUrl = computed(() => parseHttpUrl(form.external_url.trim())?.href)
const duplicate = computed(() => {
  const name = form.name.trim()
  const link = form.external_url.trim()
  return recipeStore.recipes.find(r => r.id !== props.id && (
    (name && r.name.trim() === name) || (link && (link === r.external_url || link === r.notion_url))
  ))
})
const errors = computed(() => {
  const name = form.name.trim()
  const link = form.external_url.trim()
  // 旧菜谱可能含有较长的导入字段，只校验这次会提交的设置。
  const check = (field: keyof RecipeSettings) => !props.id || field in changes.value
  return {
    name: check('name') && (!name ? '请填写菜名' : name.length > 60 ? '菜名最多 60 个字' : ''),
    link: check('external_url') && link && (link.length > 500 || !testUrl.value) ? '请填写 500 字以内的有效 http 或 https 链接' : '',
    type: check('type') && !form.type ? '请选择类型' : '',
    cuisines: check('cuisines') && form.cuisines.length > 10 ? '菜系最多选择 10 项' : '',
    ingredients: check('ingredients') && form.ingredients.length > 20 ? '主材料最多选择 20 项' : ''
  }
})

function suggestTags() {
  if (props.id || !showFields.value || (!share.value && !initialName)) return
  const matches = matchExistingTags(raw.value || initialName, form.name, {
    ...recipeStore.filterOptions, types: options.value.types
  }, share.value?.hashtags ?? [])
  if (!touched.type && !form.type) form.type = matches.type
  if (!touched.cooking_method && !form.cooking_method) form.cooking_method = matches.cooking_method
  if (!touched.ingredients && !form.ingredients.length) form.ingredients = matches.ingredients
}

function fillFromRecipe(recipe: Recipe) {
  original.value = recipe
  Object.assign(form, getRecipeSettings(recipe))
  attempted.value = false
  saveError.value = ''
  conflictingRecipe.value = null
}

async function loadRecipe() {
  if (!props.id) return
  loadingRecipe.value = true
  loadError.value = ''
  try {
    const cached = recipeStore.recipes.find(row => row.id === props.id)
    const recipe = cached ?? await fetchRecipeById(props.id)
    if (!active) return
    if (recipe) fillFromRecipe(recipeStore.latestSettings(recipe))
    else loadError.value = '找不到这道菜谱'
  } catch {
    if (active) loadError.value = '读取菜谱失败，请重试'
  } finally {
    if (active) loadingRecipe.value = false
  }
}

onMounted(async () => {
  window.scrollTo(0, 0)
  if (props.id) void loadRecipe()
  suggestTags()
  if (!recipeStore.recipes.length) {
    await recipeStore.initialize()
    if (active) suggestTags()
  }
})
onBeforeUnmount(() => {
  active = false
  revision++
  clearTimeout(pasteTimer)
})

async function useShare(text: string) {
  clearTimeout(pasteTimer)
  if (!text.trim()) return
  const version = ++revision
  const parsed = parseShareText(text)
  raw.value = text
  share.value = parsed
  candidates.value = parsed.candidates
  const keepName = parsed.isBareUrl && nameEdited && !!form.name.trim()
  if (!keepName) form.name = parsed.title
  form.external_url = parsed.url
  nameEdited = keepName
  pasteHint.value = ''
  showFields.value = true
  suggestTags()
  if (!parsed.isBareUrl) return

  const result = await parseBareLink(parsed.url)
  if (version !== revision || nameEdited || form.name || form.external_url !== parsed.url || !result.ok) return
  form.name = result.title
  candidates.value = result.candidates
  suggestTags()
}

function onPaste(event: ClipboardEvent) {
  const text = event.clipboardData?.getData('text/plain')
  if (!text?.trim()) return
  event.preventDefault()
  void useShare(text)
}
function scheduleParse(event: Event) {
  clearTimeout(pasteTimer)
  if ((event as InputEvent).isComposing) return
  pasteTimer = setTimeout(() => useShare(raw.value), 150)
}
async function readClipboard() {
  const version = ++revision
  try {
    const text = await navigator.clipboard.readText()
    if (version !== revision) return
    if (text.trim()) {
      void useShare(text)
      return
    }
  } catch { /* 某些 iOS WebView 只支持长按粘贴。 */ }
  if (version !== revision) return
  pasteHint.value = '请长按上方虚线框粘贴'
  pasteBox.value?.focus()
}
async function repaste() {
  revision++
  showFields.value = false
  raw.value = ''
  share.value = null
  pasteHint.value = ''
  attempted.value = false
  saveError.value = ''
  await nextTick()
  pasteBox.value?.focus()
}
function enterManually() {
  clearTimeout(pasteTimer)
  revision++
  share.value = null
  candidates.value = []
  showFields.value = true
}
function chooseName(value: string) {
  nameEdited = true
  form.name = value
  suggestTags()
}

function cachedPin() {
  try { return localStorage.getItem(pinKey) } catch { return null }
}
function rememberPin(pin: string | null) {
  try {
    if (pin === null) localStorage.removeItem(pinKey)
    else localStorage.setItem(pinKey, pin)
  } catch { /* 本机存储不可用时仍可完成本次保存。 */ }
}

async function requestSave() {
  if (saving.value || showPin.value) return
  if (props.id && (!original.value || !hasChanges.value || conflictingRecipe.value)) return
  attempted.value = true
  saveError.value = ''
  await nextTick()
  const missing = formElement.value?.querySelector<HTMLElement>('[aria-invalid="true"]')
  if (missing) {
    missing.focus({ preventScroll: true })
    missing.scrollIntoView({ block: 'center', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
    return
  }
  const pin = cachedPin()
  if (pin) await save(pin)
  else {
    invalidPin.value = false
    showPin.value = true
  }
}

async function save(pin: string) {
  if (saving.value) return
  saving.value = true
  saveError.value = ''
  try {
    const existing = original.value
    const saved = existing ? await updateRecipe(existing, changes.value, pin) : await createRecipe(form, pin)
    rememberPin(pin)
    if (existing) recipeStore.replaceRecipe(saved)
    else recipeStore.prependRecipe(saved)
    if (!active) return
    showPin.value = false
    if (!filterStore.matchesFilters(saved)) filterStore.clearAll()
    await router.replace({ name: 'home', query: existing ? { updated: saved.id } : { added: saved.id } })
  } catch (error) {
    if (error instanceof PinAuthError) {
      rememberPin(null)
      invalidPin.value = true
      showPin.value = true
    } else {
      showPin.value = false
      if (error instanceof RecipeApiError && error.code === 'EDIT_CONFLICT' && error.latest && error.latest.id === props.id) {
        conflictingRecipe.value = error.latest
        recipeStore.replaceRecipe(error.latest)
      }
      saveError.value = error instanceof Error ? error.message : '保存失败，请稍后重试'
    }
  } finally {
    saving.value = false
  }
}

function goBack() {
  if (window.history.state?.back) router.back()
  else void router.replace({ name: 'home' })
}
</script>

<template>
  <main class="add-recipe">
    <header class="topbar">
      <button type="button" class="back" :disabled="saving" @click="goBack"><AppIcon name="arrow-left" /> 返回</button>
      <h1>{{ id ? '菜谱设置' : '添一道新菜' }}</h1>
    </header>

    <p v-if="loadingRecipe" class="load-status" role="status">正在读取菜谱…</p>
    <div v-else-if="loadError" class="load-status" role="alert">
      {{ loadError }} <button type="button" class="text-action" @click="loadRecipe">重新加载</button>
    </div>
    <section v-else-if="!showFields" class="paste-area" aria-label="粘贴分享口令">
      <div class="paste-panel">
        <textarea
          ref="pasteBox" v-model="raw" rows="3" aria-label="分享口令" placeholder="粘贴小红书或抖音分享口令…"
          @paste="onPaste" @input="scheduleParse" @compositionend="scheduleParse"
        />
        <button type="button" class="clipboard" @click="readClipboard">
          <AppIcon name="clipboard" :size="16" /> 粘贴剪贴板内容
        </button>
      </div>
      <p v-if="pasteHint" role="status" class="paste-hint">{{ pasteHint }}</p>
      <button type="button" class="manual" @click="enterManually">
        不贴链接，直接手填 <AppIcon name="chevron-down" :size="13" />
      </button>
    </section>

    <form v-else ref="formElement" class="recipe-form" novalidate @submit.prevent="requestSave">
      <div v-if="id" class="edit-tools">
        <RouterLink class="text-action" :to="{ name: 'recipe-detail', params: { id } }">
          查看菜谱详情 <AppIcon name="arrow-up-right" :size="14" />
        </RouterLink>
      </div>
      <div v-else class="receipt">
        <span role="status"><AppIcon v-if="share" name="check" :size="15" />{{ receipt }}</span>
        <button type="button" :disabled="saving" @click="repaste"><AppIcon name="refresh" :size="13" />重新粘贴</button>
      </div>
      <fieldset :disabled="saving">
        <div class="field">
          <label for="dish-name">菜名 <span class="required">*</span></label>
          <div class="input-line">
            <input
              id="dish-name" v-model="form.name" class="dish-name" maxlength="60" placeholder="输入菜名" required
              :aria-invalid="attempted && !!errors.name" :aria-describedby="attempted && errors.name ? 'name-error' : undefined"
              @input="nameEdited = true"
            >
            <button v-if="form.name" type="button" class="icon-btn" aria-label="清空菜名" @click="chooseName('')"><AppIcon name="x" :size="15" /></button>
          </div>
          <p v-if="attempted && errors.name" id="name-error" class="error">{{ errors.name }}</p>
          <div v-if="candidates.length > 1" class="candidates" aria-label="候选菜名">
            <span>候选</span>
            <button v-for="name in candidates" :key="name" type="button" :aria-pressed="form.name === name" @click="chooseName(name)">{{ name }}</button>
          </div>
        </div>
        <div class="field">
          <label for="dish-link">原菜谱链接</label>
          <div class="input-line">
            <input
              id="dish-link" v-model="form.external_url" type="url" inputmode="url" maxlength="500"
              placeholder="https://" autocapitalize="none" :spellcheck="false" :aria-invalid="attempted && !!errors.link"
              :aria-describedby="attempted && errors.link ? 'link-error' : undefined"
            >
            <a v-if="testUrl" class="icon-btn" :href="testUrl" target="_blank" rel="noopener noreferrer" aria-label="测试打开原菜谱链接"><AppIcon name="arrow-up-right" :size="17" /></a>
          </div>
          <p v-if="attempted && errors.link" id="link-error" class="error">{{ errors.link }}</p>
        </div>
        <div v-if="duplicate" class="duplicate">
          <span>菜单里已有「{{ duplicate.name }}」</span>
          <RouterLink :to="{ name: 'recipe-detail', params: { id: duplicate.id } }">去看 <AppIcon name="arrow-up-right" :size="13" /></RouterLink>
        </div>
        <TagSelector
          v-model="form.type" label="类型" :options="options.types" required tabindex="-1"
          :aria-invalid="attempted && !!errors.type" :aria-describedby="attempted && errors.type ? 'type-error' : undefined"
          @update:model-value="touched.type = true"
        ><p v-if="attempted && errors.type" id="type-error" class="error">{{ errors.type }}</p></TagSelector>
        <TagSelector v-model="form.proficiency" label="擅长程度" :options="options.proficiencies" />
        <TagSelector v-model="form.cooking_method" label="做法" :options="options.cookingMethods" allow-create @update:model-value="touched.cooking_method = true" />
        <TagSelector
          v-model="form.cuisines" label="菜系" :options="options.cuisines" multiple allow-create tabindex="-1"
          :aria-invalid="attempted && !!errors.cuisines"
        ><p v-if="attempted && errors.cuisines" class="error">{{ errors.cuisines }}</p></TagSelector>
        <TagSelector
          v-model="form.ingredients" label="主材料" :options="options.ingredients" multiple allow-create
          :collapse-threshold="14" tabindex="-1" :aria-invalid="attempted && !!errors.ingredients"
          @update:model-value="touched.ingredients = true"
        ><p v-if="attempted && errors.ingredients" class="error">{{ errors.ingredients }}</p></TagSelector>
        <div class="field notes">
          <label for="dish-tips">备注 <small>（选填）</small></label>
          <div class="input-line"><input id="dish-tips" v-model="form.tips" maxlength="500" placeholder="下次做的时候…"></div>
        </div>
      </fieldset>
      <footer class="save-bar">
        <p v-if="saveError" class="error" role="alert">
          {{ saveError }}
          <button v-if="conflictingRecipe" type="button" class="text-action" @click="fillFromRecipe(conflictingRecipe)">载入最新设置</button>
        </p>
        <button class="save" :disabled="saving || (!!id && (!hasChanges || !!conflictingRecipe))">
          {{ saving ? '保存中…' : id ? '保存修改' : '收入菜单' }}
        </button>
      </footer>
    </form>
    <PinDialog v-if="showPin" :invalid="invalidPin" :busy="saving" @cancel="showPin = false" @confirm="save" />
  </main>
</template>

<style scoped>
.add-recipe {
  max-width: var(--content-max);
  min-height: 100dvh;
  margin: 0 auto;
  padding: calc(var(--space-sm) + env(safe-area-inset-top)) var(--space-md) calc(104px + env(safe-area-inset-bottom));
}
.topbar, .receipt, .duplicate, .input-line, .candidates {
  display: flex;
  align-items: center;
}
.topbar {
  justify-content: space-between;
  padding-bottom: var(--space-sm);
  border-bottom: 4px double var(--rule);
}
h1 { font: 400 18px/1.4 var(--font-display); letter-spacing: 0.06em; }
.back, .clipboard, .manual, .receipt span, .receipt button, .duplicate a, .icon-btn {
  display: inline-flex;
  align-items: center;
  gap: var(--space-xs);
}
.back, .receipt button, .duplicate a, .icon-btn, .manual { min-height: 40px; }
.back { font-size: 15px; color: var(--ink-2); }
.load-status { margin-top: var(--space-lg); text-align: center; color: var(--ink-2); }
.edit-tools { display: flex; justify-content: flex-end; margin-bottom: var(--space-sm); }
.text-action {
  display: inline-flex;
  align-items: center;
  gap: var(--space-xs);
  min-height: 40px;
  color: var(--ink-2);
  font-size: 13px;
  text-decoration: underline;
  text-underline-offset: 3px;
}
.paste-area { margin-top: var(--space-lg); text-align: center; }
.paste-panel {
  padding: var(--space-md);
  border: 1px dashed var(--ink-3);
  border-radius: var(--radius-sm);
  background: var(--paper-raised);
}
textarea {
  display: block;
  width: 100%;
  resize: vertical;
  margin-bottom: var(--space-sm);
  border: 0;
  background: transparent;
  color: var(--ink);
  font: 16px/1.6 var(--font-body);
}
textarea:focus-visible { outline: 2px solid var(--seal); outline-offset: 2px; }
::placeholder { color: var(--ink-3); opacity: 1; }
.clipboard {
  min-height: 40px;
  padding: 0 var(--space-md);
  border: 1px solid var(--rule);
  border-radius: var(--radius-full);
  color: var(--ink-2);
  font-size: 13px;
  transition: transform 0.15s;
}
.clipboard:active { transform: scale(0.96); }
.manual, .paste-hint { margin-top: var(--space-sm); font-size: 13px; color: var(--ink-3); }
fieldset { border: 0; min-width: 0; animation: fadeInUp 0.25s var(--ease-out); }
.receipt {
  justify-content: space-between;
  gap: var(--space-sm);
  margin: var(--space-sm) 0 var(--space-md);
  border-bottom: 1px solid var(--rule);
  color: var(--sage);
  font-size: 13px;
  animation: fadeIn 0.25s var(--ease-out);
}
.receipt button { font-size: 12px; color: var(--ink-3); }
.field { margin-bottom: var(--space-lg); }
.field label {
  display: block;
  font: 400 15px/1.5 var(--font-display);
  color: var(--ink-2);
  letter-spacing: 0.05em;
}
.required, .error { color: var(--seal); }
.error { font-size: 13px; margin-top: var(--space-xs); }
.input-line { border-bottom: 1px solid var(--rule); }
.input-line:focus-within { border-bottom-color: var(--seal); }
.input-line input {
  flex: 1;
  min-width: 0;
  min-height: 44px;
  padding: var(--space-xs) 0;
  border: 0;
  background: transparent;
  color: var(--ink);
  font-size: 14px;
}
.input-line input:focus-visible { outline: none; }
.input-line input.dish-name { font: 400 20px/1.4 var(--font-display); }
.input-line input[type="url"] { font-size: 13px; }
.icon-btn { min-width: 40px; justify-content: center; color: var(--ink-3); }
.candidates { flex-wrap: wrap; gap: var(--space-sm); margin-top: var(--space-sm); font-size: 12px; color: var(--ink-3); }
.candidates button {
  position: relative;
  max-width: 100%;
  overflow-wrap: anywhere;
  padding: var(--space-xs) 10px;
  border: 1px solid var(--rule);
  border-radius: var(--radius-full);
  font-size: 12px;
  color: var(--ink-2);
  transition: transform 0.15s;
}
.candidates button::after { content: ''; position: absolute; inset: -6px 0; }
.candidates button[aria-pressed="true"] { background: var(--seal-wash); color: var(--seal); border-color: var(--seal); }
.candidates button:active { transform: scale(0.96); }
.duplicate {
  justify-content: space-between;
  gap: var(--space-sm);
  padding: var(--space-xs) var(--space-sm);
  margin-bottom: var(--space-md);
  border: 1px dashed var(--mustard);
  border-radius: var(--radius-xs);
  color: var(--ink-2);
  font-size: 13px;
}
.duplicate a { flex-shrink: 0; color: inherit; text-underline-offset: 3px; }
.notes { border-top: 1px dashed var(--rule); padding-top: var(--space-md); }
.notes small { font: 12px var(--font-body); color: var(--ink-3); }
.save-bar {
  position: fixed;
  z-index: 5;
  bottom: 0;
  left: env(safe-area-inset-left);
  right: env(safe-area-inset-right);
  max-width: var(--content-max);
  margin: auto;
  padding: var(--space-sm) var(--space-md) calc(var(--space-sm) + env(safe-area-inset-bottom));
  background: var(--paper);
  border-top: 1px solid var(--rule);
}
.save-bar .error { margin: 0 0 var(--space-sm); }
.save {
  width: 100%;
  height: 48px;
  background: var(--seal);
  color: white;
  border-radius: var(--radius-sm);
  font-size: 15px;
  font-weight: 600;
  letter-spacing: 0.06em;
  transition: transform 0.15s;
}
.save:disabled { opacity: 0.6; }
.save:not(:disabled):active { transform: scale(0.96); background: var(--seal-deep); }
@media (pointer: coarse) {
  .input-line input:not(.dish-name):focus { font-size: 16px; }
}
</style>
