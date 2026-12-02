import type { IncomingMessage, ServerResponse } from 'node:http'

// Vercel 已解析 body，Vite 的 Connect 中间件传入原始 Node 请求。
export type ApiRequest = IncomingMessage & { body?: unknown }

export async function readJson(req: ApiRequest): Promise<unknown> {
  try {
    let body = req.body
    if (body === undefined) {
      const chunks: Buffer[] = []
      let size = 0
      for await (const chunk of req) {
        const bytes = Buffer.from(chunk)
        size += bytes.length
        if (size > 65536) return null
        chunks.push(bytes)
      }
      body = Buffer.concat(chunks)
    }
    if (Buffer.isBuffer(body)) body = body.toString('utf8')
    return typeof body === 'string' ? JSON.parse(body) : body
  } catch {
    return null
  }
}

export function sendJson(res: ServerResponse, status: number, data: unknown) {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.end(JSON.stringify(data))
}

export function methodNotAllowed(res: ServerResponse, allow: string) {
  res.setHeader('Allow', allow)
  return sendJson(res, 405, { error: 'METHOD_NOT_ALLOWED' })
}
