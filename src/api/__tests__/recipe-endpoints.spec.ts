import { IncomingMessage, ServerResponse } from 'node:http'
import { Socket } from 'node:net'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import recipes, { handleCreateRecipe } from '../../../api/recipes'
import parseLink from '../../../api/parse-link'
import type { ApiRequest } from '../../../server/http'
import { createRecipe, parseBareLink, PinAuthError } from '@/api/recipes'

async function request(
  handler: typeof recipes, body: unknown, pin = 'test-pin', method = 'POST'
) {
  const req = Object.assign(new IncomingMessage(new Socket()), { body, method })
  req.headers['x-write-pin'] = pin
  const res = new ServerResponse(req)
  const end = vi.spyOn(res, 'end')
  await handler(req, res)
  return { status: res.statusCode, data: JSON.parse(String(end.mock.calls[0]?.[0])) }
}

const fetchMock = vi.fn<typeof fetch>()
beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock.mockReset())
  vi.stubEnv('WRITE_PIN', 'test-pin')
  vi.stubEnv('VITE_SUPABASE_URL', 'https://db.example.org')
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-service-key')
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('POST /api/recipes', () => {
  const dish = { name: '  姜葱鸡 ', type: ' 主菜 ' }

  it('仅允许 POST，缺失服务端口令和错误口令均不写库', async () => {
    expect((await request(recipes, dish, '', 'GET')).status).toBe(405)
    expect(await request(recipes, dish, 'bad')).toMatchObject({ status: 401, data: { error: 'INVALID_PIN' } })
    vi.stubEnv('WRITE_PIN', '')
    expect(await request(recipes, dish)).toMatchObject({ status: 500, data: { error: 'SERVER_MISCONFIGURED' } })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('使用服务端凭据写入清洗后的行，保留数据库生成的 ID', async () => {
    fetchMock.mockResolvedValue(Response.json([{ id: 'new-id', name: '姜葱鸡' }], { status: 201 }))
    expect(await request(recipes, { ...dish, cuisines: [' 粤菜', '', '粤菜 '], id: 'ignored' }))
      .toEqual({ status: 201, data: { recipe: { id: 'new-id', name: '姜葱鸡' } } })
    const [url, init] = fetchMock.mock.calls[0]!
    expect(String(url)).toBe('https://db.example.org/rest/v1/recipes')
    expect(init).toMatchObject({ method: 'POST', headers: {
      apikey: 'test-service-key', Authorization: 'Bearer test-service-key', Prefer: 'return=representation'
    } })
    expect(JSON.parse(String(init?.body))).toEqual({
      name: '姜葱鸡', type: '主菜', cuisines: ['粤菜'], cooking_method: '', ingredients: [],
      proficiency: '', external_url: '', tips: '', cover_image: '', notion_url: '', difficulty: '', cooking_time: null
    })
  })

  it.each([
    { name: ' ' }, { name: '菜'.repeat(61) }, { type: '' }, { external_url: '没有链接' },
    { external_url: 'mailto:kitchen@example.org' }, { cuisines: Array.from({ length: 11 }, (_, i) => String(i)) },
    { ingredients: ['字'.repeat(21)] }, { cooking_method: 3 }, { tips: '字'.repeat(501) }
  ])('字段无效时返回中文校验错误 %j', async fields => {
    expect(await request(recipes, { ...dish, ...fields })).toMatchObject({
      status: 400, data: { error: 'VALIDATION_ERROR', message: expect.stringMatching(/[\u4e00-\u9fff]/) }
    })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('数据库失败返回 502，生产环境缺失 service role 不接受模拟写入', async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 503 }))
    expect(await request(recipes, dish)).toMatchObject({ status: 502, data: { error: 'UPSTREAM_ERROR' } })
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', '')
    expect((await request(recipes, dish)).status).toBe(500)
  })

  it('本地无配置时返回带 UUID 和时间戳的模拟菜品，配置口令后同样鉴权', async () => {
    const local = (env: NodeJS.ProcessEnv) => (req: ApiRequest, res: ServerResponse) => handleCreateRecipe(req, res, env, true)
    const { status, data } = await request(local({}), dish, '')
    expect(status).toBe(201)
    expect(data.recipe.id).toMatch(/^[\da-f-]{36}$/)
    expect(Date.parse(data.recipe.created_at)).toBeGreaterThan(0)
    expect(data.recipe.updated_at).toBe(data.recipe.created_at)
    expect((await request(local({ WRITE_PIN: 'another-pin' }), dish)).status).toBe(401)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('POST /api/parse-link', () => {
  const shortLink = { url: 'https://xhslink.cn/o/sample' }
  const noTitle = { status: 200, data: { ok: false, title: '', candidates: [] } }
  it('只接受 POST，只请求白名单域名，每次跳转前复核', async () => {
    expect((await request(parseLink, shortLink, '', 'GET')).status).toBe(405)
    expect(await request(parseLink, { url: 'https://example.org/recipe' })).toEqual(noTitle)
    expect(fetchMock).not.toHaveBeenCalled()
    fetchMock.mockResolvedValue(Response.redirect('https://example.org/dish'))
    expect(await request(parseLink, shortLink)).toEqual(noTitle)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it.each([
    '<meta property="og:title" content="葱油 &amp; 豆腐 - 小红书">',
    '<meta content="葱油 &amp; 豆腐 - 抖音" property="og:title">'
  ])('支持两种 og:title 属性顺序、跳转与实体解码', async meta => {
    fetchMock.mockResolvedValueOnce(Response.redirect('https://www.xiaohongshu.com/explore/sample'))
      .mockResolvedValueOnce(new Response('<title>备用标题</title>' + meta))
    expect(await request(parseLink, shortLink)).toMatchObject({ status: 200, data: {
      ok: true, title: '葱油 & 豆腐', candidates: expect.arrayContaining(['葱油 & 豆腐'])
    } })
    expect(fetchMock.mock.calls[1]?.[1]?.signal).toBe(fetchMock.mock.calls[0]?.[1]?.signal)
  })

  it('回退至 title，剔除平台标题、超时与超出前 64 KiB 的内容', async () => {
    fetchMock.mockResolvedValueOnce(new Response('<title>炒面_哔哩哔哩_bilibili</title>'))
    expect((await request(parseLink, shortLink)).data).toEqual({ ok: true, title: '炒面', candidates: ['炒面'] })
    for (const title of ['小红书 - 你的生活指南', '安全验证 - 抖音', '登录']) {
      fetchMock.mockResolvedValueOnce(new Response(`<title>${title}</title>`))
      expect(await request(parseLink, shortLink)).toEqual(noTitle)
    }
    fetchMock.mockResolvedValueOnce(new Response('字'.repeat(22000) + '<title>太晚</title>'))
    expect(await request(parseLink, shortLink)).toEqual(noTitle)
    fetchMock.mockRejectedValueOnce(new DOMException('timeout', 'TimeoutError'))
    expect(await request(parseLink, shortLink)).toEqual(noTitle)
  })
})

describe('前端添菜请求', () => {
  it('中文口令通过 Fetch 请求头往返后，服务端可按原文校验', async () => {
    const pin = '厨房的口令%'
    const dish = { name: '姜葱鸡', type: '主菜' }
    fetchMock.mockImplementationOnce(async (url, init) => {
      expect(url).toBe('/api/recipes')
      const headers = new Headers(init?.headers)
      const local = (req: ApiRequest, res: ServerResponse) => {
        req.headers['x-write-pin-encoding'] = headers.get('X-Write-Pin-Encoding') ?? undefined
        return handleCreateRecipe(req, res, { WRITE_PIN: pin }, true)
      }
      const result = await request(local, JSON.parse(String(init?.body)), headers.get('X-Write-Pin')!)
      return Response.json(result.data, { status: result.status })
    })
    expect(await createRecipe(dish, pin)).toMatchObject(dish)
  })

  it('只有 401 转入口令重试，保留字段校验与网络错误的区别', async () => {
    const dish = { name: '姜葱鸡', type: '主菜' }
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 401 }))
    await expect(createRecipe(dish, 'pin')).rejects.toBeInstanceOf(PinAuthError)
    fetchMock.mockResolvedValueOnce(Response.json({ error: 'VALIDATION_ERROR', message: '请选择类型' }, { status: 400 }))
    await expect(createRecipe(dish, 'pin')).rejects.toMatchObject({ code: 'VALIDATION_ERROR', message: '请选择类型' })
    fetchMock.mockRejectedValueOnce(new Error('offline'))
    await expect(createRecipe(dish, 'pin')).rejects.toMatchObject({ code: 'REQUEST_FAILED' })
  })

  it('裸链接超时会取消请求并返回空标题', async () => {
    vi.useFakeTimers()
    fetchMock.mockImplementationOnce((_url, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new Error('aborted')))
    }))
    const result = parseBareLink('https://xhslink.cn/o/sample')
    await vi.advanceTimersByTimeAsync(3000)
    expect(await result).toEqual({ ok: false, title: '', candidates: [] })
  })
})
