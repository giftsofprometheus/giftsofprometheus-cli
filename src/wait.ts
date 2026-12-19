// Waiting for a person (GOP-209): a sign-in confirmed in the browser, Telegram linked in the bot. One shape for every wait,
// a pending request reused while it lives, and a limit on one wait, so an agent never hangs on a person

/** One `--wait` waits at most this long by default; agents run commands with a timeout of about two minutes */
export const WAIT_LIMIT_S = 90

/** The longest `--timeout` of one wait: the life of a sign-in code or a Telegram link */
export const WAIT_LIMIT_MAX_S = 900

/** A pending request is reused while it has at least this much life left, so the person has time to act on it */
export const REUSE_MARGIN_MS = 60_000

/** RFC 8628: after `slow_down` the interval grows by five seconds for every later poll */
export const SLOW_DOWN_S = 5

const MAX_INTERVAL_S = 60

/** What a person still has to do and what the agent does next: the result of `login --start` and of a wait that hit its limit */
export type PendingDocument = { status: 'pending'; url: string | null; code: string | null; expiresAt: string | null; nextStep: string }

export const pendingDocument = (url: string | null, code: string | null, expiresAt: number | null, nextStep: string): PendingDocument => ({
  status: 'pending',
  url,
  code,
  expiresAt: expiresAt === null ? null : new Date(expiresAt).toISOString(),
  nextStep,
})

/** A pending request that can still be used: it does not expire within the margin */
export const reusable = (expiresAt: number, now = Date.now()) => expiresAt - now > REUSE_MARGIN_MS

/** One poll: done with a value, not yet, or not yet and poll slower */
export type Poll<T> = { done: T } | { pending: true; slowDown?: boolean }

export type WaitResult<T> = { done: T } | { expired: true } | { limit: true; interval: number }

/**
 * Polls until the person acts, the request expires, or this wait reaches `limitMs`; the first poll goes out at once. `interval` is in seconds and grows on
 * `slow_down`; the result gives the last one back, so the next wait starts with it.
 */
export async function waitFor<T>(options: {
  poll: () => Promise<Poll<T>>
  interval: number
  expiresAt: number
  limitMs: number
  sleep: (ms: number) => Promise<void>
  onSlowDown?: (interval: number) => Promise<void>
}): Promise<WaitResult<T>> {
  let interval = options.interval
  const until = Math.min(options.expiresAt, Date.now() + options.limitMs)

  // The first poll goes out at once: the person may have acted long before this wait started
  for (;;) {
    const result = await options.poll()

    if ('done' in result) return result

    if (result.slowDown) {
      interval = Math.min(interval + SLOW_DOWN_S, MAX_INTERVAL_S)
      await options.onSlowDown?.(interval)
    }

    if (Date.now() + interval * 1000 > until) break
    await options.sleep(interval * 1000)
  }

  return Date.now() + interval * 1000 > options.expiresAt ? { expired: true } : { limit: true, interval }
}
