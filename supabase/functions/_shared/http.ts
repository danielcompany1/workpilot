const MAX_JSON_BYTES = 64 * 1024

function configuredOrigins() {
  const values = [Deno.env.get('SITE_URL') || '', Deno.env.get('CORS_ALLOWED_ORIGINS') || '']
  return new Set(values.flatMap(value => value.split(',')).map(value => value.trim().replace(/\/+$/, '')).filter(Boolean))
}

export function isAllowedOrigin(request: Request) {
  const origin = request.headers.get('origin')
  return !origin || configuredOrigins().has(origin.replace(/\/+$/, ''))
}

export function corsHeaders(request: Request): HeadersInit {
  const origin = request.headers.get('origin')
  const headers: Record<string, string> = {
    'Vary': 'Origin',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Max-Age': '600',
  }
  if (origin && configuredOrigins().has(origin.replace(/\/+$/, ''))) headers['Access-Control-Allow-Origin'] = origin
  return headers
}

export function respond(request: Request, status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders(request), 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  })
}

export function preflight(request: Request) {
  if (!isAllowedOrigin(request)) return respond(request, 403, { error: 'This request origin is not allowed.' })
  return new Response(null, { status: 204, headers: corsHeaders(request) })
}

export async function readBoundedBytes(request: Request, maximumBytes: number) {
  const contentLength = Number(request.headers.get('content-length'))
  if (Number.isFinite(contentLength) && contentLength > maximumBytes) throw new RangeError('Request is too large.')
  if (!request.body) throw new TypeError('Request body is missing.')

  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > maximumBytes) {
        await reader.cancel()
        throw new RangeError('Request is too large.')
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }

  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return bytes
}

export async function readBoundedJson(request: Request, maximumBytes = MAX_JSON_BYTES) {
  const bytes = await readBoundedBytes(request, maximumBytes)
  return JSON.parse(new TextDecoder().decode(bytes)) as unknown
}

export async function readBoundedFormData(request: Request, maximumBytes: number) {
  const bytes = await readBoundedBytes(request, maximumBytes)
  return new Request(request.url, { method: 'POST', headers: request.headers, body: bytes }).formData()
}
