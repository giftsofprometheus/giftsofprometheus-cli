// Requests to the service: which paths are allowed, what is repeated and how long it may take, and what a failure means

import { z } from 'zod'
import { EXIT, USAGE_CODE } from './exit.js'
import { printable } from './render.js'
import { LOCAL_HOSTS } from './telemetry.js'
import { sleep } from './wait.js'

export const base = (process.env.GIFTSOFPROMETHEUS_URL || 'https://giftsofprometheus.com').replace(/\/$/, '')

// The CLI talks only to the public Knowledge and account APIs
const publicApi = ['/api/knowledge/', '/api/account/', '/api/auth/device/']

/** `code` and `nextStep` come from the service: the code is stable, the next step says what to do about it */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status = 1,
    readonly code?: string,
    readonly nextStep?: string,
    // What `share create` found that keeps an answer from being stored: the kind, the line and a cut excerpt
    readonly findings?: Array<{ kind: string; excerpt: string; line: number }>,
    // The `error` of an OAuth answer (RFC 8628: authorization_pending, slow_down, access_denied, expired_token)
    readonly oauth?: string
  ) {
    super(message)
  }
}

/** A call the CLI refuses before any request: an agent fixes the call itself (exit 2) */
export class UsageError extends ApiError {
  constructor(message: string, nextStep?: string) {
    // `status` of a CLI error is its exit code: 2, as the exit of a bad call
    super(message, EXIT.usage, USAGE_CODE, nextStep)
  }
}

/** The service could not be reached or its proxy failed: a matter of the network, not of the CLI */
export class TransportError extends ApiError {}

/** A wait for a person reached its `--timeout` while a request was out or before a repeat; a wait ends there with exit 4 */
export class DeadlineReached extends ApiError {
  constructor() {
    super('The wait reached its --timeout before the service answered', 1, 'wait_timeout')
  }
}

// Two repeats after a gateway error or a connection failure: a deploy switch or a dropped keep-alive connection passes in seconds
const RETRY_DELAYS_MS = [500, 1500]

const GATEWAY_STATUSES = new Set([502, 503, 504])

/**
 * An optional report (`skill personalize`) waits briefly and never repeats. `deadline` is the end of a wait for a person:
 * the request and its repeats stop there, so `--timeout` bounds the whole wait
 */
export type Limits = { timeoutMs?: number; retry?: boolean; deadline?: number }

/** A call of the service as a command makes it, with the session unless `authenticated` is false; the answer is checked by the caller */
export type ServiceRequest = (path: string, method?: string, body?: unknown, authenticated?: boolean, limits?: Limits) => Promise<unknown>

/** `unread` is the number of unread messages of the agent inbox, which the service tells in every answer until they are read */
type Answer = { data: unknown; unread?: number }

/** One call of the service. `clientHeaders` names this client; it is asked only once the path is allowed */
export async function send(
  path: string,
  {
    method,
    body,
    token,
    clientHeaders,
    timeoutMs = 30_000,
    retry = true,
    deadline = Infinity,
  }: { method: string; body?: unknown; token?: string; clientHeaders: () => Promise<Record<string, string>> } & Limits
): Promise<Answer> {
  if (!path.startsWith('/') || path.includes('\\'))
    throw new UsageError(`Invalid API path: pass a full path starting with ${publicApi.join(', ')}, e.g. /api/knowledge/profile`)
  const target = new URL(base + path)

  // Checked after URL normalization, so `..` cannot leave the public API
  if (target.origin !== new URL(base).origin || !publicApi.some(prefix => target.pathname.startsWith(prefix)))
    throw new UsageError(`Path must start with ${publicApi.join(', ')}`)

  if (target.protocol !== 'https:' && !LOCAL_HOSTS.includes(target.hostname)) throw new ApiError('HTTPS is required outside localhost')
  const headers = new Headers({ 'Content-Type': 'application/json', ...(await clientHeaders()) })

  if (token !== undefined) headers.set('Authorization', `Bearer ${token}`)

  // A repeat that would start after the deadline is not made
  const pause = async (ms: number) => {
    if (Date.now() + ms >= deadline) throw new DeadlineReached()
    await sleep(ms)
  }

  for (let attempt = 1; ; attempt++) {
    let response: Response | undefined
    let answer: string
    const left = deadline - Date.now()

    if (left <= 0) throw new DeadlineReached()

    // The headers and the body in one scope: the time limit covers both, and a body that breaks off is a transport failure
    const limit = new AbortController()
    const timer = setTimeout(() => limit.abort(new DOMException('The request timed out', 'TimeoutError')), Math.min(timeoutMs, left))

    try {
      response = await fetch(target, {
        method,
        headers,
        redirect: 'error',
        signal: limit.signal,
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      })
      answer = await bodyWithin(response, limit.signal)
    } catch (e) {
      const timedOut = e instanceof Error && e.name === 'TimeoutError'

      if (timedOut && left < timeoutMs) throw new DeadlineReached()

      // A GET is safe to repeat. Any other method repeats only when its request surely never left: the connection was
      // refused or the host was not found. A reset, a timeout or an answer that broke off may come after the service
      // acted, so such a change is not sent twice
      if (retry && attempt < RETRY_DELAYS_MS.length + 1 && !timedOut && (method === 'GET' || (response === undefined && neverSent(e)))) {
        await pause(RETRY_DELAYS_MS[attempt - 1])
        continue
      }

      const reason = e instanceof Error ? e.message : 'network error'

      throw new TransportError(
        response === undefined
          ? `The service is unreachable: ${reason}. Try again in a minute.`
          : `The answer of the service broke off (HTTP ${response.status}): ${reason}. Whether the request took effect is unknown.`,
        response?.status
      )
    } finally {
      clearTimeout(timer)
    }

    // Parsed from the text, which --raw prints as it came. An empty body is an answer without data; a broken one is not
    const data = answer.trim() === '' ? {} : parsedJson(answer)

    if (response.ok) {
      if (data === undefined)
        throw new TransportError(
          `The answer of the service is not complete JSON (HTTP ${response.status}): it broke off or came from a proxy. Whether the request took effect is unknown.`,
          response.status
        )

      if (data instanceof Object) rawBodies.set(data, answer)
      const unread = Number(response.headers.get('X-Inbox-Unread'))

      return { data, ...(Number.isSafeInteger(unread) && unread >= 1 && unread <= 10_000 ? { unread } : {}) }
    }

    const failure = z
      .object({
        error_description: z.string().optional(),
        error: z.string().optional(),
        code: z.string().optional(),
        nextStep: z.string().optional(),
      })
      .safeParse(data)

    // Read on their own: findings the CLI cannot read must not hide the error message and its code
    const listed = z
      .object({ findings: z.array(z.object({ kind: z.string().max(40), excerpt: z.string().max(40), line: z.number() })).max(20) })
      .safeParse(data)

    const code = failure.success ? failure.data.code : undefined

    // 502-504 without a service error code come from the proxy in front of the service: a restart or a dropped connection.
    // A change repeats only after 503, which the proxy gives when no service runs; a 502 or a 504 may come after it acted
    if (GATEWAY_STATUSES.has(response.status) && code === undefined) {
      if (retry && attempt < RETRY_DELAYS_MS.length + 1 && (method === 'GET' || response.status === 503)) {
        await pause(RETRY_DELAYS_MS[attempt - 1])
        continue
      }

      throw new TransportError(`The service is temporarily unavailable (HTTP ${response.status}). Try again in a minute.`, response.status)
    }

    const message = failure.success ? failure.data.error_description || failure.data.error || `HTTP ${response.status}` : `HTTP ${response.status}`
    const nextStep = failure.success && failure.data.nextStep ? printable(failure.data.nextStep).slice(0, 500) : undefined

    const findings = listed.success
      ? listed.data.findings.map(found => ({ kind: printable(found.kind), excerpt: printable(found.excerpt), line: found.line }))
      : undefined

    const oauth = failure.success ? failure.data.error?.slice(0, 100) : undefined

    throw new ApiError(
      printable(message).slice(0, 500),
      response.status,
      code === undefined ? undefined : printable(code).slice(0, 100),
      nextStep,
      findings,
      oauth
    )
  }
}

/** Codes of a connection that never opened, so the request never reached the service */
const NEVER_SENT = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN'])

/** Whether a failed fetch never sent its request: the code of its cause, as Node gives it */
function neverSent(e: unknown): boolean {
  const cause = z.object({ cause: z.object({ code: z.string() }) }).safeParse(e)

  return cause.success && NEVER_SENT.has(cause.data.cause.code)
}

/**
 * The text of a body, ended by `signal` too: Node 22 aborts the request on the signal but may never settle a read of a body
 * that stalled after its headers. The body is read with a reader of its own, so the signal can cancel it and its
 * connection does not keep the process alive.
 */
async function bodyWithin(response: Response, signal: AbortSignal): Promise<string> {
  if (!response.body) return ''
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  const stop = () => reader.cancel(signal.reason).catch(() => {})
  let text = ''

  // A signal that fired before the read gets no abort event: the reader is cancelled here
  if (signal.aborted) {
    await stop()
    throw signal.reason
  }

  signal.addEventListener('abort', stop, { once: true })

  try {
    for (;;) {
      if (signal.aborted) throw signal.reason
      const chunk = await reader.read()

      if (signal.aborted) throw signal.reason

      if (chunk.done) return text + decoder.decode()
      text += decoder.decode(chunk.value, { stream: true })
    }
  } finally {
    signal.removeEventListener('abort', stop)
  }
}

/** JSON of a body, or undefined when it does not parse */
function parsedJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

// The body of every service answer, by the value it was parsed into: `--raw` prints it instead of the command's result
const rawBodies = new WeakMap<object, string>()

/** The body a value was parsed from; undefined for a value the CLI built */
export const rawBody = (value: unknown) => (value instanceof Object ? rawBodies.get(value) : undefined)

/** A result built from one answer of the service keeps that answer for `--raw` */
export function keepRaw<T>(from: unknown, to: T): T {
  const body = rawBody(from)

  if (body !== undefined && to instanceof Object) rawBodies.set(to, body)

  return to
}

/** An answer of the service checked by `schema`, keeping its body for --raw */
export const checked = <T>(schema: z.ZodType<T>, answer: unknown): T => keepRaw(answer, schema.parse(answer))
