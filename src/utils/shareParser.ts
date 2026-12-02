export type SharePlatform = 'xhs' | 'douyin' | 'other' | null

export interface ParsedShareResult {
  url: string
  platform: SharePlatform
  title: string
  candidates: string[]
  hashtags: string[]
  isBareUrl: boolean
}

const urlPattern = /https?:\/\/[A-Za-z0-9._~:/?#[\]@!$&'()*+,;=%-]+/gi
const trailingPunctuation = /[.,;:!?)\]}>'"，。！？、；：）》】」』]+$/
const hashtagPattern = /#\s*([^\s#，。！!？?、；：\]】]+)/g
const genericHashtags = new Set([
  '家常菜', '美食', '做菜', '美食教程', '学做菜', '今天吃什么', '一人食',
  '抖音美食推荐官', '小红书美食', '学会快去试试吧', '抖音美食', '创作者扶持计划'
])

export function parseHttpUrl(value: string): URL | null {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' || url.protocol === 'http:' ? url : null
  } catch {
    return null
  }
}

function identifyPlatform(host: string): SharePlatform {
  if (/(^|\.)(xhslink\.cn|xhslink\.com|xiaohongshu\.com)$/.test(host)) return 'xhs'
  if (/(^|\.)(douyin\.com|iesdouyin\.com)$/.test(host)) return 'douyin'
  return 'other'
}

function scoreSegment(segment: string, index: number) {
  let score = 100 - index * 15
  if (/天花板|巨好吃|巨下饭|超下饭|太香了|绝了|神仙吃法|必做|不翻车|零失败|看一遍就会|学会这道|连吃三碗|米饭杀手|香迷糊了|比肉还香|好吃到|这样做|这么做|教程来了|安排上|快去试试|太绝了|全家夸/.test(segment)) score -= 45
  if (/^(?:这个|这道|今天分享|教你在家|在家做)/.test(segment)) score -= 30
  return score
}

export function parseShareText(raw: unknown): ParsedShareResult {
  const text = String(raw ?? '').replace(/[\u200B-\u200D\uFEFF]/g, '').replace(/\r\n?/g, '\n')
  const result: ParsedShareResult = {
    url: '', platform: null, title: '', candidates: [], hashtags: [], isBareUrl: false
  }
  let body = text.replace(urlPattern, match => {
    const url = match.replace(trailingPunctuation, '')
    const parsed = !result.url && parseHttpUrl(url)
    if (parsed) {
      result.platform = identifyPlatform(parsed.hostname)
      result.url = url
    }
    return ' '
  }).trim()

  if (result.url && !body.replace(trailingPunctuation, '').trim()) {
    result.isBareUrl = true
    return result
  }

  const tags = new Set<string>()
  body = body.replace(hashtagPattern, (_, tag: string) => {
    if (!genericHashtags.has(tag)) tags.add(tag)
    return ' '
  })
  result.hashtags = [...tags]

  body = body
    .replace(/[\u{1F300}-\u{1FAFF}]\s*[A-Za-z0-9_-]{4,}\s*[\u{1F300}-\u{1FAFF}]/gu, ' ')
    .replace(/\s*[-_]\s*[^|｜\n]{1,20}\s*[|｜]\s*小红书[^】\n]*/g, '')
    .replace(/[|｜]\s*小红书[^】\n]*/g, '')
    .replace(/(?:小伙伴)?复制(?:一下|本条信息|后打开|这段文字)[\s\S]*$/, '')
    .replace(/(?:打开|去)【?小红书】?[\s\S]*$/, '')
    .replace(/发布了一篇小红书笔记[,，！!\s]*[\s\S]*$/, '')
    .replace(/^\s*\d+\.\d+\s+(?:[A-Za-z0-9@.:/_-]+\s+)*(?:复制打开抖音[,，]?\s*)?/, '')
    .replace(/(?:复制打开抖音[,，]?\s*)?看看【[^】]*】\s*/g, '')
    .replace(/复制此链接[,，]?\s*打开[\s\S]*$/, '')
    .replace(/^\s*\d{1,3}(?:\.\d{1,2})?\s+(?=[\u4e00-\u9fa5【《「])/, '')
  if (result.platform === 'douyin' || text.includes('复制打开抖音')) {
    body = body.replace(/(?:\s+\d{2}\/\d{2})?(?:\s+[A-Za-z0-9@.:/_-]{3,}){1,4}\s*$/, '')
  }

  const segments = body.replace(/\.{2,}|…+/g, '\n')
    .split(/\s+|[,，。！!？?；;：:｜|—~～]+/)
    .map(segment => segment.replace(/^[【《「『"']+|[\]】》」』"']+$/g, ''))
    .filter(segment => segment.length >= 2 && segment.length <= 24)
  let best = ''
  let highest = -Infinity
  segments.forEach((segment, index) => {
    const score = scoreSegment(segment, index)
    if (score > highest) {
      best = segment
      highest = score
    }
  })
  const trimmed = best.replace(/(?:的家常做法|家常做法|的做法|详细做法|做法教程|教程|菜谱|食谱)$/, '')
  result.title = trimmed.length >= 2 ? trimmed : best || result.hashtags[0] || ''
  if (result.title) {
    result.candidates = [...new Set([result.title, ...segments.filter(s => s !== best)])].slice(0, 4)
  }
  return result
}

interface TagOptions {
  types: string[]
  cookingMethods: string[]
  ingredients: string[]
}

export function matchExistingTags(
  rawText: string, dishName: string, options: TagOptions,
  hashtags = parseShareText(rawText).hashtags
) {
  function longestMatch(values: string[], text: string) {
    return [...values].sort((a, b) => b.length - a.length).find(value => value && text.includes(value))
  }
  const soup = /[汤羹]$/.test(dishName) && options.types.includes('汤')
  return {
    type: longestMatch(options.types, rawText) || (soup ? '汤' : ''),
    cooking_method: longestMatch(options.cookingMethods, dishName) || '',
    ingredients: options.ingredients.filter(item =>
      item && (dishName.includes(item) || hashtags.some(tag => tag.includes(item)))
    ).slice(0, 3)
  }
}
