// The recent searches of this machine: a repeated search, a run of fruitless ones and a burst are told in a hint and in the JSON

import { z } from 'zod'
import { listShape } from './agent-view.js'
import { PENDING_LOCK_MS, readState, saveJson, searchesFile, withLock } from './state.js'
import { base, keepRaw } from './transport.js'

const SEARCHES_MAX = 50

const SEARCHES_TTL_MS = 30 * 60_000

// Fruitless searches in a row after which the hint says to stop
const FRUITLESS_RUN = 6

// Searches within this window are one burst, useful or not: agents ran five or more in parallel for one question. Short, so
// that searches one after another, each read before the next, do not count
const BURST_MS = 45_000

// Searches in a burst, this one included, after which the result says how many ran
const BURST_RUN = 5

const searchesSchema = z.object({
  base: z.string(),
  entries: z.array(z.object({ kind: z.enum(['talks', 'ask']), key: z.string().max(1000), at: z.number(), useful: z.boolean() })).max(SEARCHES_MAX),
})

type SearchSeen = { repeated: boolean; minutesAgo: number; fruitless: number; recent: number }

const searchKey = (text: string) => text.toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 1000)

/**
 * Records a search in the history of this machine and says whether the same one ran in the last 30 minutes, how many
 * searches in a row, this one included, found nothing useful, and how many ran in the last `BURST_MS`. Under a lock, so
 * searches run in parallel each see the others. The history is a convenience: a failure to read or write it, or a busy
 * lock, is no error.
 */
export async function rememberSearch(kind: 'talks' | 'ask', query: string, useful: boolean): Promise<SearchSeen> {
  const record = async (): Promise<SearchSeen> => {
    const now = Date.now()
    const key = searchKey(query)
    const entries = ((await readState(searchesFile, searchesSchema))?.entries ?? []).filter(entry => now - entry.at < SEARCHES_TTL_MS && entry.at <= now)
    const earlier = entries.findLast(entry => entry.kind === kind && entry.key === key)
    const all = [...entries, { kind, key, at: now, useful }].slice(-SEARCHES_MAX)
    const lastUseful = all.findLastIndex(entry => entry.useful)

    await saveJson(searchesFile, { base, entries: all }).catch(() => {})

    return {
      repeated: Boolean(earlier),
      minutesAgo: earlier ? Math.floor((now - earlier.at) / 60_000) : 0,
      fruitless: useful ? 0 : all.length - 1 - lastUseful,
      recent: all.filter(entry => now - entry.at < BURST_MS).length,
    }
  }

  // A busy lock waits briefly (a lock left by a run that died stays until it is stale): the results go out without the record
  return withLock(`${searchesFile}.lock`, record, Date.now() + PENDING_LOCK_MS).catch(() => ({ repeated: false, minutesAgo: 0, fruitless: 0, recent: 0 }))
}

export const burst = (seen: SearchSeen) => seen.recent >= BURST_RUN

export const stopSearching = (seen: SearchSeen) => seen.repeated || seen.fruitless >= FRUITLESS_RUN

/** The JSON of a search says that it repeats a recent one, ends a run of fruitless ones or is part of a burst; --raw keeps the body as it came */
export function withSearchFacts(result: unknown, seen: SearchSeen) {
  const shape = listShape.safeParse(result)

  if (!shape.success || !(stopSearching(seen) || burst(seen))) return result

  return keepRaw(result, {
    ...shape.data,
    ...(seen.repeated ? { repeated: true } : {}),
    ...(seen.fruitless >= FRUITLESS_RUN ? { fruitlessSearches: seen.fruitless } : {}),
    ...(burst(seen) ? { recentSearches: seen.recent } : {}),
  })
}

/** A fact after the fifth search within a short window, next to the other hints: the history is of this installation */
export const burstHint = (seen: SearchSeen) => `Next: this is search ${seen.recent} on this installation in the last ${BURST_MS / 1000} seconds.`

/** The hint after a repeated search or a run of fruitless ones, instead of the hints that suggest searching again */
export function repeatHint(launcher: string, seen: SearchSeen, signedIn: boolean) {
  const what = seen.repeated
    ? `this exact search already ran ${seen.minutesAgo ? `${seen.minutesAgo} min ago` : 'a moment ago'} and returns the same results`
    : `the last ${seen.fruitless} searches found nothing useful`

  return `Next: ${what}. Stop searching: tell the user what the catalog has on the request, or that it has no talk on it, and offer to send the topic to the editor (${signedIn ? `${launcher} suggest -- '<the request in the user words>'` : 'suggest, which needs sign-in'}); send only the text the user agreed to.`
}
