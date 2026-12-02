import { randomUUID, timingSafeEqual } from 'node:crypto'
import type { IncomingHttpHeaders, ServerResponse } from 'node:http'
import { readJson, sendJson, type ApiRequest } from '../server/http.js'
import type { Recipe } from '../src/types/recipe.js'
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

function cleanRecipe(input: unknown): Omit<Recipe, 'id' | 'created_at' | 'updated_at'> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('请提交菜品信息')
  const fields = input as Record<string, unknown>
  const name = cleanText(fields.name, '菜名', 60, true)
  const type = cleanText(fields.type, '类型', 20, true)
  const external_url = cleanText(fields.external_url, '原菜谱链接', 500)
  if (external_url && !parseHttpUrl(external_url)) {
    throw new Error('请填写有效的 http 或 https 链接')
  }
  return {
    name, type, external_url,
    cuisines: cleanTags(fields.cuisines, '菜系', 10),
    cooking_method: cleanText(fields.cooking_method, '做法', 20),
    ingredients: cleanTags(fields.ingredients, '主材料', 20),
    proficiency: cleanText(fields.proficiency, '擅长程度', 20),
    tips: cleanText(fields.tips, '备注', 500),
    cooking_time: null, difficulty: '', cover_image: '', notion_url: ''
  }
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

export async function handleCreateRecipe(
  req: ApiRequest, res: ServerResponse, env: NodeJS.ProcessEnv, localDev = false
) {
  if (req.method !== 'POST') return sendJson(res, 405, { error: 'METHOD_NOT_ALLOWED' })
  if (!env.WRITE_PIN && !localDev) {
    return sendJson(res, 500, { error: 'SERVER_MISCONFIGURED', message: '服务端未配置 WRITE_PIN' })
  }
  if (env.WRITE_PIN && !validPin(req.headers, env.WRITE_PIN)) {
    return sendJson(res, 401, { error: 'INVALID_PIN', message: '写入口令不正确' })
  }

  let row
  try {
    row = cleanRecipe(await readJson(req))
  } catch (error) {
    return sendJson(res, 400, {
      error: 'VALIDATION_ERROR', message: error instanceof Error ? error.message : '菜品信息有误'
    })
  }

  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY
  const supabaseUrl = env.VITE_SUPABASE_URL || env.SUPABASE_URL
  if (localDev && !serviceKey) {
    const now = new Date().toISOString()
    return sendJson(res, 201, { recipe: { ...row, id: randomUUID(), created_at: now, updated_at: now } })
  }
  if (!supabaseUrl || !serviceKey) {
    return sendJson(res, 500, { error: 'SERVER_MISCONFIGURED', message: '服务端未配置菜谱数据库' })
  }
  try {
    const response = await fetch(`${supabaseUrl.replace(/\/+$/, '')}/rest/v1/recipes`, {
      method: 'POST',
      headers: {
        apikey: serviceKey, Authorization: `Bearer ${serviceKey}`,
        'Content-Type': 'application/json', Prefer: 'return=representation'
      },
      body: JSON.stringify(row)
    })
    if (response.ok) {
      const data = await response.json()
      if (Array.isArray(data) && data[0]?.id) return sendJson(res, 201, { recipe: data[0] })
    }
  } catch { /* 上游错误不暴露密钥或数据库响应。 */ }
  return sendJson(res, 502, { error: 'UPSTREAM_ERROR', message: '写入数据库失败' })
}

export default function handler(req: ApiRequest, res: ServerResponse) {
  return handleCreateRecipe(req, res, process.env)
}
