// Waiting for a person: a sign-in confirmed in the browser, Telegram linked in the bot. One shape for every wait,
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

/** The last poll of a request that expires before the wait's limit goes out this long before the expiry, so a code confirmed in its last seconds still signs in */
export const LAST_POLL_MARGIN_MS = 1_500

/** What a person still has to do and what the agent does next: the result of `login --start` and of a wait that hit its limit */
export type PendingDocument = { status: 'pending'; url: string | null; code: string | null; expiresAt: string | null; nextStep: string }

export const pendingDocument = (url: string | null, code: string | null, expiresAt: number | null, nextStep: string): PendingDocument => ({
  status: 'pending',
  url,
  code,
  expiresAt: expiresAt === null ? null : new Date(expiresAt).toISOString(),
  nextStep,
})

/** A pending request worth giving to a person again: it does not expire within the margin */
export const reusable = (expiresAt: number, now = Date.now()) => expiresAt - now > REUSE_MARGIN_MS

/** A pending request the person may still act on: a wait goes on with it until it expires */
export const living = (expiresAt: number, now = Date.now()) => expiresAt > now

/** One poll: done with a value, not yet, or not yet and poll slower */
export type Poll<T> = { done: T } | { pending: true; slowDown?: boolean }

export type WaitResult<T> = { done: T } | { expired: true } | { limit: true; interval: number }

/** The last poll of all goes out this long before the expiry, after the one `LAST_POLL_MARGIN_MS` before it */
export const FINAL_POLL_MARGIN_MS = 250

/**
 * Polls until the person acts, the request expires, or the wait reaches `deadline` (a time, not a duration: the reads
 * before the wait count against it too); the first poll goes out at once. Each poll gets the earlier of the deadline and
 * the expiry, so a slow one is cut there. `interval` is in seconds and grows on `slow_down`; the result gives the last one
 * back, so the next wait starts with it. A limit is only the wait's own `deadline`. When the request expires first, the
 * last polls go out `LAST_POLL_MARGIN_MS` and `FINAL_POLL_MARGIN_MS` before the expiry, so a confirmation in its last
 * seconds still counts, and a wait whose last poll was still pending ends expired only once the expiry has passed.
 */
export async function waitFor<T>(options: {
  poll: (deadline: number) => Promise<Poll<T>>
  interval: number
  expiresAt: number
  deadline: number
  now?: () => number
  sleep: (ms: number) => Promise<void>
  onSlowDown?: (interval: number) => Promise<void>
}): Promise<WaitResult<T>> {
  const now = options.now ?? Date.now
  const { expiresAt, deadline } = options
  let interval = options.interval

  // The first poll goes out at once: the person may have acted long before this wait started
  for (;;) {
    const result = await options.poll(Math.min(deadline, expiresAt))

    if ('done' in result) return result

    if (result.slowDown) {
      interval = Math.min(interval + SLOW_DOWN_S, MAX_INTERVAL_S)
      await options.onSlowDown?.(interval)
    }

    const at = now()

    if (at >= expiresAt) return { expired: true }

    if (at + interval * 1000 <= Math.min(deadline, expiresAt)) {
      await options.sleep(interval * 1000)
      continue
    }

    // The wait's own limit comes first: it ends here, and the next wait continues with the same request
    if (deadline < expiresAt) return { limit: true, interval }

    // The request ends first (a wait without a limit, or a longer one): the last polls just before its expiry
    const final = [expiresAt - LAST_POLL_MARGIN_MS, expiresAt - FINAL_POLL_MARGIN_MS].find(time => time > at)

    await options.sleep(Math.max(0, (final ?? expiresAt) - at))

    // The last poll found it still pending and the expiry has now passed
    if (final === undefined) return { expired: true }
  }
}

export const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))
