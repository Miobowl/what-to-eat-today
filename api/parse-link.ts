import type { ServerResponse } from 'node:http'
import { readJson, sendJson, type ApiRequest } from '../server/http.js'
import { parseHttpUrl, parseShareText } from '../src/utils/shareParser.js'

const allowedDomains = [
  'xhslink.cn', 'xhslink.com', 'xiaohongshu.com', 'douyin.com',
  'iesdouyin.com', 'b23.tv', 'bilibili.com', 'xiachufang.com'
]
const safari = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1'
const empty = { ok: false, title: '', candidates: [] }
const blockedTitle = /^(?:小红书\s*[-–—]?\s*你的生活指南|抖音\s*[-–—]?\s*记录美好生活|验证码|安全验证|访问受限|登录|404|页面不存在)$/i
const entities: Record<string, string> = {
  '&amp;': '&', '&quot;': '"', '&#39;': "'", '&#x27;': "'", '&lt;': '<', '&gt;': '>', '&nbsp;': ' '
}

function allowedUrl(value: string) {
  const url = parseHttpUrl(value)
  return url && allowedDomains.some(d => url.hostname === d || url.hostname.endsWith('.' + d))
}

async function fetchPage(url: string): Promise<Response | null> {
  const signal = AbortSignal.timeout(3000)
  // 所有跳转共用超时，并在发出下一跳请求前检查目标。
  for (let hop = 0; hop <= 5 && allowedUrl(url); hop++) {
    const response = await fetch(url, { headers: { 'User-Agent': safari }, redirect: 'manual', signal })
    if (response.status === 200 && allowedUrl(response.url || url)) return response
    void response.body?.cancel().catch(() => {})
    const location = response.headers.get('location')
    if (![301, 302, 303, 307, 308].includes(response.status) || !location) break
    url = new URL(location, url).href
  }
  return null
}

async function readHead(response: Response) {
  const reader = response.body?.getReader()
  if (!reader) return ''
  const decoder = new TextDecoder()
  let remaining = 65536
  let html = ''
  try {
    while (remaining > 0) {
      const { value, done } = await reader.read()
      if (done) break
      const bytes = value.subarray(0, remaining)
      html += decoder.decode(bytes, { stream: true })
      remaining -= bytes.length
    }
    return html + decoder.decode()
  } finally {
    void reader.cancel().catch(() => {})
  }
}

function extractTitle(html: string) {
  let title = ''
  for (const [meta] of html.matchAll(/<meta\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi)) {
    if (/\sproperty\s*=\s*(["'])og:title\1/i.test(meta)) {
      title = meta.match(/\scontent\s*=\s*(["'])([\s\S]*?)\1/i)?.[2]?.trim() || ''
      if (title) break
    }
  }
  if (!title) title = html.match(/<title\b[^>]*>([^<]+)<\/title\s*>/i)?.[1] || ''
  title = title.replace(/&(?:amp|quot|#39|#x27|lt|gt|nbsp);/gi, entity => entities[entity.toLowerCase()])
    .replace(/\s+/g, ' ').trim()
    .replace(/(?:\s*[-–—]\s*(?:小红书|抖音)|_哔哩哔哩_bilibili)$/i, '').trim()
  return blockedTitle.test(title) ? '' : title
}

export default async function handler(req: ApiRequest, res: ServerResponse) {
  if (req.method !== 'POST') return sendJson(res, 405, { error: 'METHOD_NOT_ALLOWED' })
  const body = await readJson(req)
  try {
    if (body && typeof body === 'object' && 'url' in body && typeof body.url === 'string') {
      const response = await fetchPage(body.url)
      const title = response && extractTitle(await readHead(response))
      if (title) {
        const candidates = [...new Set([title, ...parseShareText(title).candidates])].slice(0, 4)
        return sendJson(res, 200, { ok: true, title, candidates })
      }
    }
  } catch { /* 短链失效、平台风控、超时均允许继续手填。 */ }
  return sendJson(res, 200, empty)
}
