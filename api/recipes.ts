import { randomUUID, timingSafeEqual } from 'node:crypto'
import type { IncomingHttpHeaders, ServerResponse } from 'node:http'
import { methodNotAllowed, readJson, sendJson, type ApiRequest } from '../server/http.js'
import type { Recipe, RecipeSettings } from '../src/types/recipe.js'
import { getRecipeSettings } from '../src/utils/recipeSettings.js'
import { parseHttpUrl } from '../src/utils/shareParser.js'

function cleanText(value: unknown, label: string, limit: number, required = false): string {
  if (value === undefined) value = ''
  if (typeof value !== 'string') throw new Error(`${label}须为文字`)
  const text = value.trim()
  if (required && !text) throw new Error(`请填写${label}`)
  if (text.length > limit) throw new Error(`${label}最多 ${limit} 个字`)
  return text
}

function cleanTags(value: unknown, label: string, limit: number): string[] {
  if (value === undefined) return []
  if (!Array.isArray(value)) throw new Error(`${label}须为标签数组`)
  const tags = new Set(value.map(tag => cleanText(tag, label, 20)).filter(Boolean))
  if (tags.size > limit) throw new Error(`${label}最多 ${limit} 项`)
  return [...tags]
}

function cleanLink(value: unknown) {
  const text = cleanText(value, '原菜谱链接', 500)
  if (text && !parseHttpUrl(text)) throw new Error('请填写有效的 http 或 https 链接')
  return text
}

const validators = {
  name: value => cleanText(value, '菜名', 60, true),
  type: value => cleanText(value, '类型', 20, true),
  external_url: cleanLink,
  cuisines: value => cleanTags(value, '菜系', 10),
  cooking_method: value => cleanText(value, '做法', 20),
  ingredients: value => cleanTags(value, '主材料', 20),
  proficiency: value => cleanText(value, '擅长程度', 20),
  tips: value => cleanText(value, '备注', 500)
} satisfies { [K in keyof RecipeSettings]: (value: unknown) => RecipeSettings[K] }

function cleanSettings(fields: Record<string, unknown>, partial: boolean): Partial<RecipeSettings> {
  const entries = Object.entries(validators).filter(([key]) => !partial || key in fields)
  if (!entries.length) throw new Error('请至少修改一项菜谱设置')
  return Object.fromEntries(entries.map(([key, clean]) => [key, clean(fields[key])]))
}

function editTarget(req: ApiRequest, version: unknown) {
  const id = new URL(req.url ?? '/', 'http://localhost').searchParams.get('id')
  if (!id || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(id)) throw new Error('菜谱编号无效')
  if (version != null && (typeof version !== 'string' || !Number.isFinite(Date.parse(version)))) {
    throw new Error('菜谱版本无效，请重新打开')
  }
  return { id, version }
}

function notFound(res: ServerResponse) {
  return sendJson(res, 404, { error: 'NOT_FOUND', message: '这道菜已经不存在了' })
}

function conflict(res: ServerResponse, current: Recipe) {
  return sendJson(res, 409, { error: 'EDIT_CONFLICT', message: '这道菜已在别处修改，请载入最新设置后再编辑', recipe: current })
}

async function readRow(url: URL, key: string): Promise<Recipe | undefined> {
  const response = await fetch(url, { headers: { apikey: key, Authorization: `Bearer ${key}` } })
  if (!response.ok) throw new Error('读取菜谱失败')
  const rows = await response.json()
  if (!Array.isArray(rows)) throw new Error('菜谱响应无效')
  return rows[0]
}

function validPin(headers: IncomingHttpHeaders, expected: string) {
  let header = headers['x-write-pin']
  if (typeof header !== 'string') return false
  if (headers['x-write-pin-encoding'] === 'percent') {
    try { header = decodeURIComponent(header) } catch { return false }
  }
  const supplied = Buffer.from(header)
  const pin = Buffer.from(expected)
  return supplied.length === pin.length && timingSafeEqual(supplied, pin)
}

export async function handleRecipeWrite(
  req: ApiRequest, res: ServerResponse, env: NodeJS.ProcessEnv, localRecipes?: Map<string, Recipe>
) {
  if (req.method !== 'POST' && req.method !== 'PATCH') return methodNotAllowed(res, 'POST, PATCH')
  if (!env.WRITE_PIN && !localRecipes) {
    return sendJson(res, 500, { error: 'SERVER_MISCONFIGURED', message: '服务端未配置 WRITE_PIN' })
  }
  if (env.WRITE_PIN && !validPin(req.headers, env.WRITE_PIN)) {
    return sendJson(res, 401, { error: 'INVALID_PIN', message: '写入口令不正确' })
  }

  let settings: Partial<RecipeSettings>
  let target: ReturnType<typeof editTarget> | undefined
  try {
    const body = await readJson(req)
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('请提交菜品信息')
    const fields = body as Record<string, unknown>
    if (req.method === 'PATCH') target = editTarget(req, fields.expectedUpdatedAt)
    settings = cleanSettings(fields, !!target)
  } catch (error) {
    return sendJson(res, 400, {
      error: 'VALIDATION_ERROR', message: error instanceof Error ? error.message : '菜品信息有误'
    })
  }

  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY
  const supabaseUrl = env.VITE_SUPABASE_URL || env.SUPABASE_URL
  try {
    const url = supabaseUrl ? new URL(supabaseUrl.replace(/\/+$/, '') + '/rest/v1/recipes') : null
    if (target) url?.searchParams.set('id', 'eq.' + target.id)
    const now = new Date().toISOString()
    const insertDefaults = { cooking_time: null, difficulty: '', cover_image: '', notion_url: '' }

    if (localRecipes && !serviceKey) {
      let recipe: Recipe
      if (target) {
        let current = localRecipes.get(target.id)
        if (!current && url && env.VITE_SUPABASE_ANON_KEY) current = await readRow(url, env.VITE_SUPABASE_ANON_KEY)
        if (!current) return notFound(res)
        if (target.version !== undefined && target.version !== (current.updated_at || null)) return conflict(res, current)
        const nextTime = Math.max(Date.now(), (Date.parse(current.updated_at) || 0) + 1)
        recipe = { ...current, ...settings, updated_at: new Date(nextTime).toISOString() }
      } else {
        recipe = { ...getRecipeSettings(settings), ...insertDefaults, id: randomUUID(), created_at: now, updated_at: now }
      }
      localRecipes.set(recipe.id, recipe)
      return sendJson(res, target ? 200 : 201, { recipe })
    }

    if (!url || !serviceKey) {
      return sendJson(res, 500, { error: 'SERVER_MISCONFIGURED', message: '服务端未配置菜谱数据库' })
    }
    if (target?.version !== undefined) {
      url.searchParams.set('updated_at', target.version === null ? 'is.null' : 'eq.' + target.version)
    }
    const row = target ? { ...settings, updated_at: now } : { ...settings, ...insertDefaults }
    const response = await fetch(url, {
      method: req.method,
      headers: {
        apikey: serviceKey, Authorization: `Bearer ${serviceKey}`,
        'Content-Type': 'application/json', Prefer: 'return=representation'
      },
      body: JSON.stringify(row)
    })
    if (response.ok) {
      const data = await response.json()
      if (Array.isArray(data) && data[0]?.id) return sendJson(res, target ? 200 : 201, { recipe: data[0] })
      if (target && Array.isArray(data) && data.length === 0) {
        if (target.version !== undefined) {
          url.searchParams.delete('updated_at')
          const current = await readRow(url, serviceKey)
          if (current) return conflict(res, current)
        }
        return notFound(res)
      }
    }
  } catch { /* 上游错误不暴露密钥或数据库响应。 */ }
  return sendJson(res, 502, { error: 'UPSTREAM_ERROR', message: '写入数据库失败' })
}

export default function handler(req: ApiRequest, res: ServerResponse) {
  return handleRecipeWrite(req, res, process.env)
}
