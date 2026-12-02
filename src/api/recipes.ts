import { supabase } from '@/lib/supabase'
import type { Recipe, RecipeSettings, RecipeWithDetails } from '@/types/recipe'

export async function fetchAllRecipes(): Promise<Recipe[]> {
  if (!supabase) {
    if (import.meta.env.DEV) return []
    throw new Error('未配置菜谱数据库')
  }
  const { data, error } = await supabase
    .from('recipes')
    .select('*')
    .order('created_at', { ascending: false })

  if (error) throw error
  return data || []
}

export async function fetchRecipeById(id: string): Promise<RecipeWithDetails | null> {
  if (!supabase) {
    if (import.meta.env.DEV) return null
    throw new Error('未配置菜谱数据库')
  }
  const { data, error } = await supabase
    .from('recipes')
    .select(`
      *,
      recipe_ingredients (id, name, amount, sort_order),
      recipe_steps (id, step_number, description, image)
    `)
    .eq('id', id)
    .single()

  if (error) {
    if (error.code === 'PGRST116') return null
    throw error
  }

  if (data) {
    data.recipe_ingredients?.sort((a: any, b: any) => a.sort_order - b.sort_order)
    data.recipe_steps?.sort((a: any, b: any) => a.step_number - b.step_number)
  }

  return data as RecipeWithDetails
}

export type CreateRecipeRequest = Pick<Recipe, 'name' | 'type'> & Partial<Pick<Recipe,
  'external_url' | 'cuisines' | 'cooking_method' | 'ingredients' | 'proficiency' | 'tips'>>

const serverErrors = ['VALIDATION_ERROR', 'SERVER_MISCONFIGURED', 'UPSTREAM_ERROR', 'METHOD_NOT_ALLOWED', 'NOT_FOUND', 'EDIT_CONFLICT'] as const
export type RecipeErrorCode = typeof serverErrors[number] | 'INVALID_PIN' | 'REQUEST_FAILED'

export class RecipeApiError extends Error {
  constructor(readonly code: RecipeErrorCode, message: string, readonly latest?: Recipe) {
    super(message)
    this.name = 'RecipeApiError'
  }
}

export class PinAuthError extends RecipeApiError {
  constructor() {
    super('INVALID_PIN', '写入口令不正确')
    this.name = 'PinAuthError'
  }
}

async function writeRecipe(method: 'POST' | 'PATCH', url: string, payload: object, pin: string): Promise<Recipe> {
  let response: Response
  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json', 'X-Write-Pin': pin }
    // Fetch 请求头只接受字节串。中文口令经 ASCII 编码传输，服务端按原文核对。
    if (/[^!-~]/.test(pin)) {
      headers['X-Write-Pin'] = encodeURIComponent(pin)
      headers['X-Write-Pin-Encoding'] = 'percent'
    }
    response = await fetch(url, {
      method, headers, body: JSON.stringify(payload)
    })
  } catch {
    throw new RecipeApiError('REQUEST_FAILED', '网络连接失败，请稍后重试')
  }
  if (response.status === 401) throw new PinAuthError()
  const data = await response.json().catch(() => null)
  if (response.ok && data?.recipe?.id) return data.recipe
  const code = serverErrors.find(value => value === data?.error) ?? 'REQUEST_FAILED'
  const message = typeof data?.message === 'string' ? data.message : '保存失败，请稍后重试'
  throw new RecipeApiError(code, message, code === 'EDIT_CONFLICT' ? data?.recipe : undefined)
}

export function createRecipe(payload: CreateRecipeRequest, pin: string) {
  return writeRecipe('POST', '/api/recipes', payload, pin)
}

export function updateRecipe(recipe: Recipe, changes: Partial<RecipeSettings>, pin: string) {
  return writeRecipe('PATCH', '/api/recipes?id=' + encodeURIComponent(recipe.id), {
    ...changes, expectedUpdatedAt: recipe.updated_at || null
  }, pin)
}

interface LinkTitle {
  ok: boolean
  title: string
  candidates: string[]
}

export async function parseBareLink(url: string): Promise<LinkTitle> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 3000)
  try {
    const response = await fetch('/api/parse-link', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url }), signal: controller.signal
    })
    if (response.ok) {
      const data = await response.json()
      if (data?.ok && typeof data.title === 'string' && Array.isArray(data.candidates)) return data
    }
  } catch { /* 查询失败时继续手填菜名。 */ }
  finally { clearTimeout(timeout) }
  return { ok: false, title: '', candidates: [] }
}
