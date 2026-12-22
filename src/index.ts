#!/usr/bin/env node
import { z } from 'zod'
import { Argument, Command, InvalidArgumentError, Option } from 'commander'
import { readdir, readFile, stat, unlink } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { installationId as createdInstallationId } from './installation.js'
import * as text from './render.js'
import { printable } from './render.js'
import { parseLines, parseTopic, queryWords as topicQueryWords, renderTopic, searchTopics, sliceLines, type Topic } from './topics.js'
import { agentView, listShape } from './agent-view.js'
import { EXIT } from './exit.js'
import { createLogin, signInOutcomeSchema, waitLimitMs } from './login.js'
import { buildManifest, COMMAND_META, commandPath, HELP_ACCOUNT, manifestText, runnable } from './manifest.js'
import { detectAgent, OUTPUT_MODES } from './output.js'
import { detectedLauncher, installed, packageRoot, shellArg, shellQuote, updateCommand, version } from './package.js'
import { createRun, escapeC1, FEEDBACK_PLACEHOLDER, type Render, type Result, view } from './run.js'
import { newerVersion } from './skill-files.js'
import {
  bundledSkill,
  installedSkills,
  latestVersion,
  personalizeSkill,
  skillTailHeader,
  updateCheckDisabled,
  updateNotice,
  updateSkills,
} from './skill-install.js'
import {
  changePending,
  clientFile,
  credentials,
  forgetReading,
  guestListsFile,
  onboardingDraft,
  PENDING_LOCK_MS,
  pendingTelegram,
  readState,
  saveJson,
  searchesFile,
  secureDirectory,
  stored,
  storedAny,
  withLock,
} from './state.js'
import { NO_TELEMETRY_FLAG, telemetryOffBy, telemetryTarget } from './telemetry.js'
import { ApiError, base, checked, DeadlineReached, keepRaw, type Limits, send, TransportError, UsageError } from './transport.js'
import { living, pendingDocument, reusable, sleep, WAIT_LIMIT_S, waitFor } from './wait.js'

const program = new Command()

const { state, run, start, hint, cmd, output, jsonMode } = createRun(program, { signIn: () => signIn(), updateNotice })

const { login, signIn } = createLogin({ request, cmd, jsonMode })

const TELEGRAM_CHANNEL = 'https://t.me/giftsofprometheus'

const GUEST_LISTS_MAX = 50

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

const guestListsSchema = z.object({ base: z.string(), ids: z.array(z.string()).max(GUEST_LISTS_MAX) })

let clientId: Promise<string | null> | undefined

/** Created once, as the sender of reports creates it; a config folder that cannot be written only drops the header, it never fails a command */
function installationId(): Promise<string | null> {
  clientId ??= createdInstallationId(clientFile, secureDirectory)

  return clientId
}

/** A value of an argument or an option, checked by its schema; a wrong one is a bad call */
function input<T>(schema: z.ZodType<T>, value: unknown, message: string): T {
  const parsed = schema.safeParse(value)

  if (!parsed.success) throw new UsageError(message)

  return parsed.data
}

/** How this client names itself. Its parts are read from disk by the first request of a run, never by a run without one */
async function clientHeaders() {
  const installation = await installationId()
  const tail = await skillTailHeader()

  return {
    'X-Knowledge-Client': 'agent',
    'User-Agent': `giftsofprometheus/${version}`,
    ...(installation ? { 'X-Client-Id': installation } : {}),
    ...(tail ? { 'X-Skill-Tail': tail } : {}),
  }
}

/** A call of the service in this run: with the session when there is one, and with what its answer means for the run */
async function request(path: string, method = 'GET', body?: unknown, authenticated = true, limits: Limits = {}): Promise<unknown> {
  const credential = authenticated ? await stored() : null
  const { data, unread } = await send(path, { method, body, ...(credential ? { token: credential.token } : {}), clientHeaders, ...limits })

  if (unread) hint(`Inbox: ${unread} unread message${unread === 1 ? '' : 's'} from the Gifts of Prometheus project for the user: ${cmd()} inbox`)
  const list = credential === null ? z.object({ recId: z.uuid() }).safeParse(data) : null

  // Only kept to tell such a recId later: a config folder that cannot be written never fails the command
  if (list?.success) await rememberGuestList(list.data.recId).catch(() => {})

  return data
}

// What only the service checks, so a dry run cannot promise it
const DRY_RUN_NOTE = 'The input passed the checks of the CLI. The service checks the sign-in, secrets in the text and its own limits only on the real call'

/**
 * What a `--dry-run` would send: built and checked by the same code as the real call, and nothing that changes data is
 * sent. `shown` replaces the body in the output when the body is long (the Markdown of an answer).
 */
const dryRun = <Body extends object, Shown extends object = Body>(method: string, path: string, body: Body, shown?: Shown) => ({
  dryRun: true as const,
  request: { method, path, body: shown ?? body },
  note: DRY_RUN_NOTE,
})

const dryRunView = view(
  z.object({ dryRun: z.literal(true), request: z.object({ method: z.string(), path: z.string(), body: z.unknown() }), note: z.string() }),
  value =>
    [
      `Dry run: nothing was sent. The call would be ${value.request.method} ${value.request.path} with:`,
      escapeC1(JSON.stringify(value.request.body, null, 2)),
      value.note,
    ].join('\n')
)

/** A dry run or the result of the real call */
const orDryRun =
  <Args extends unknown[]>(render: Render<Args>): Render<Args> =>
  (value, ...args) =>
    dryRunView(value) ?? render(value, ...args)

const context = { launcher: detectedLauncher, base }

/** The parser of a repeatable option: every value it is given, in order. `commands` names such options as repeatable */
const collect = (value: string, previous: string[]) => [...previous, value]

const videoShape = z.object({ url: z.string().nullish(), availability: z.string().optional() }).loose()

async function resolveTalk(value: string) {
  return checked(
    z.object({ id: z.number(), slug: z.string() }).loose(),
    await request(`/api/knowledge/talks/${encodeURIComponent(value)}`, 'GET', undefined, false)
  )
}

// The service checks the recId against its own deliveries; the CLI only refuses what cannot be one
const recIdOption = z.uuid()

/** Read and written under a lock, so guest searches run at once keep each other's recId */
function rememberGuestList(recId: string) {
  return withLock(
    `${guestListsFile}.lock`,
    async () => {
      const known = (await readState(guestListsFile, guestListsSchema))?.ids ?? []

      if (known.includes(recId)) return
      await saveJson(guestListsFile, { base, ids: [...known, recId].slice(-GUEST_LISTS_MAX) })
    },
    Date.now() + PENDING_LOCK_MS
  )
}

/**
 * A call with the recId of a list. The service ties a list a guest got to no account and keeps refusing it for one; for a
 * recId this machine got without a session the call goes on once without it, and says so. Any other refusal stays.
 */
async function withList<T>(recId: string | undefined, call: (recId: string | undefined) => Promise<T>): Promise<T> {
  try {
    return await call(recId)
  } catch (e) {
    if (recId === undefined || !(e instanceof ApiError) || e.code !== 'unknown_recommendation') throw e

    if (!(await readState(guestListsFile, guestListsSchema))?.ids.includes(recId)) throw e
    hint(
      `The recId ${recId} is of a list found before sign-in, which the service does not tie to this account, so this ran without it. Lists found from now on carry a recId of this account.`
    )

    return call(undefined)
  }
}

/** `--rec-id` checked while parsing, so a typo exits 2 before any request */
function recIdArg(value: string) {
  if (!recIdOption.safeParse(value).success) throw new InvalidArgumentError('the recId of a list is a UUID')

  return value
}

/** `--page` and `--limit` checked while parsing; the value stays a string for the URL and the next-page command */
function positiveArg(value: string) {
  if (!/^[1-9]\d{0,5}$/.test(value)) throw new InvalidArgumentError('expected a whole number from 1')

  return value
}

/** The content query: `part=outline` asks the service for the chapters without the transcript, which it does not count as a read */
function contentQuery(recId: string | undefined, outline: boolean | undefined, paragraphs?: { from: number; to: number }) {
  const params = new URLSearchParams()

  if (recId !== undefined) params.set('recId', input(recIdOption, recId, '--rec-id is the recId UUID of a list'))

  if (outline) params.set('part', 'outline')
  else if (paragraphs) {
    params.set('paragraphs', '1')

    if (paragraphs.from > 0) params.set('fromMs', String(paragraphs.from))

    if (paragraphs.to !== Infinity) params.set('toMs', String(paragraphs.to))
  }

  const query = params.toString()

  return query ? `?${query}` : ''
}

async function event(talk: string, type: 'bookmark' | 'unbookmark' | 'like' | 'dislike' | 'not_interested' | 'clear_reaction', recId?: string) {
  const item = await resolveTalk(talk)

  // With a recId the service takes the context from that list; `similar` only passes its check
  const source = (list: string | undefined) =>
    list === undefined ? { context: 'talk_page' } : { context: 'similar', recId: input(recIdOption, list, '--rec-id is the recId UUID of a list') }

  return withList(recId, list => request('/api/knowledge/events', 'POST', [{ id: randomUUID(), type, talkId: item.id, ...source(list) }]))
}

program.exitOverride()

program.configureOutput({
  outputError: (str, write) => {
    if (!jsonMode()) write(str)
  },
  // The help commander prints for a group called without its command: JSON mode gets one error document instead
  writeErr: str => {
    if (!jsonMode()) process.stderr.write(str)
  },
})

program
  .name('giftsofprometheus')
  .description('Gifts of Prometheus catalog and personal account')
  .version(version)
  .option('--json', 'JSON output: one document on stdout; the default for agents and pipes')
  .option('--text', 'text for a person, also in a pipe or under an agent')
  .addOption(new Option('-o, --output <mode>', 'output mode').choices(OUTPUT_MODES).env('GOP_OUTPUT'))
  .option('--no-fail', 'exit 0 instead of 1, 3 or 4, for CI; the error is printed as usual')
  .option('--raw', "print the service's answer as it came, without the CLI's processing; a result the CLI builds itself prints as JSON")
  .option(NO_TELEMETRY_FLAG, 'send no usage report of this run; GOP_NO_TELEMETRY=1 or DO_NOT_TRACK=1 turn it off for every run')

program
  .command('login')
  .description('Authorize this CLI in a browser')
  .option(
    '--start',
    'print the confirmation link, the code and the next step, then exit: show the link and the code to the user, end the turn, then run login --wait'
  )
  .option('--wait', 'wait for the confirmation of a login started with --start; exits 4 with the same link and code when --timeout passes first')
  .option('--timeout <seconds>', `with --wait: how long this wait lasts, ${WAIT_LIMIT_S} by default`)
  .action(
    run(login, value => {
      const prompt = text.loginPromptSchema.safeParse(value)

      if (prompt.success) return text.loginPrompt(context, prompt.data)
      const outcome = signInOutcomeSchema.safeParse(value)

      if (outcome.success) return printable(outcome.data.message)

      return view(text.pendingSchema, text.pending)(value) ?? view(text.signedInSchema, text.signedIn)(value)
    })
  )

program
  .command('logout')
  .description('Revoke this CLI session')
  .action(
    run(
      async () => {
        const saved = await storedAny()

        // The session in an unreadable file cannot be revoked from here, and deleting the file would hide that it may still be valid
        if (saved === 'unreadable')
          throw new ApiError(
            `Cannot read ${credentials}, so this session was not revoked. Disconnect the device on ${new URL('/account', base)}, then delete the file`
          )

        // A session issued by another service is neither revoked nor deleted: removing the file would leave that session valid
        if (saved && saved.base !== base) throw new ApiError(`The stored session belongs to ${saved.base}; run logout with GIFTSOFPROMETHEUS_URL=${saved.base}`)

        if (!saved) return { data: { signedOut: true } }

        try {
          await request('/api/account/logout', 'POST')
        } catch (e) {
          if (!(e instanceof ApiError) || e.status !== 401) throw e
        }

        await unlink(credentials).catch(() => {})
        await unlink(pendingTelegram).catch(() => {})
        await forgetReading()

        return { data: { signedOut: true } }
      },
      () => 'Signed out.'
    )
  )

program
  .command('whoami')
  .description('Show the current account')
  .action(run(async () => ({ data: await request('/api/account/me') }), view(text.accountSchema, text.account)))

program
  .command('doctor')
  .description('Check configuration, server and authorization')
  .action(
    run(
      async () => {
        const credential = await stored()

        let reachable = false,
          authenticated = false

        try {
          await request('/api/knowledge/talks', 'GET', undefined, false)
          reachable = true

          if (credential) {
            await request('/api/account/me')
            authenticated = true
          }
        } catch {}

        const latest = installed && !updateCheckDisabled() ? (await latestVersion(true)).latest : null
        const skills = await installedSkills().catch(() => [])

        return {
          data: {
            base,
            reachable,
            authenticated,
            authSource: credential ? 'config' : 'missing',
            configPath: credentials,
            // `installed: false` for npx and source runs: they already use the version they asked for
            update: { installed, current: version, latest, available: Boolean(installed && latest && newerVersion(latest, version)), command: updateCommand },
            skills: skills.map(skill => ({ path: skill.path, status: skill.status, version: skill.version })),
            // The output mode and why: an agent that gets text, or a person who gets JSON, sees what to change
            output: output(),
            // Whether this run's usage report is sent, and what turned it off
            telemetry: telemetryState(),
            nextStep: !reachable
              ? 'Check GIFTSOFPROMETHEUS_URL and server availability'
              : !authenticated
                ? 'Sign in when the user agrees: run giftsofprometheus login --start and follow its nextStep'
                : null,
          },
        }
      },
      view(text.doctorSchema, value => text.doctor(context, value))
    )
  )

const manifest = () => buildManifest(program, version, output(), option => Object.is(option.parseArg, collect))

program
  .command('commands')
  .description('Every command of this CLI version: arguments, options, whether sign-in is needed, examples, exit codes and the output mode')
  .action(
    run(
      async () => ({ data: manifest() }),
      () => manifestText(manifest(), detectedLauncher)
    )
  )

program
  .command('ask')
  .description('Find relevant passages in talk transcripts; without any, a Next: hint says not to repeat the search with new wordings')
  .argument('<query>', 'question or search formulation')
  .option('--q <query>', 'another formulation; the query and --q together are at most three, so at most two --q', collect, [])
  .option('--limit <n>', 'maximum number of talks (1-20)')
  .option('--per-talk <n>', 'maximum passages per talk (1-3)')
  .action(
    run(
      async (query: string, options: { q: string[]; limit?: string; perTalk?: string }) => {
        const queries = askQueries([query, ...options.q])

        const number = z.string().regex(/^\d+$/)
        const params = new URLSearchParams()

        for (const value of queries) params.append('q', value)

        if (options.limit !== undefined) params.set('limit', input(number, options.limit, '--limit is a whole number'))

        if (options.perTalk !== undefined) params.set('perTalk', input(number, options.perTalk, '--per-talk is a whole number'))

        const result = await request(`/api/knowledge/passages?${params}`)
        const empty = emptyPassages.safeParse(result).success
        const found = z.object({ items: z.array(z.unknown()) }).safeParse(result)

        const seen = await rememberSearch('ask', [...queries].sort().join(' | '), !empty)

        // `ask` needs sign-in: the user is signed in here
        if (stopSearching(seen)) hint(repeatHint(seen, true), null)
        else {
          if (burst(seen)) hint(burstHint(seen), null)

          if (empty) hint(emptyAskHint(), emptyAskHuman())
        }

        return { data: withSearchFacts(result, seen), results: found.success ? found.data.items.length : undefined }
      },
      view(text.passagesSchema, value => text.passages(context, value)),
      { view: agentView }
    )
  )

// An answer of /api/knowledge/passages without a single talk
const emptyPassages = z.object({ items: z.array(z.unknown()).max(0) })

/**
 * After an empty `ask`: the search already matched the meaning of every formulation, so new wordings of the same question
 * find nothing either. Agents repeated it dozens of times without this
 */
const emptyAskHint = () =>
  `Next: no transcript passage matches. Do not repeat the search with new wordings of the same question. For a name, a title or a conference use ${cmd()} talks search, as passages may miss them. Otherwise tell the user the catalog has no talk on it, and offer to send the topic to the editor (${cmd()} suggest -- '<the request in the user words>'); send only the text the user agreed to.`

/** The same for a person in a terminal: what to try, without the instructions for an agent */
const emptyAskHuman = () =>
  `No transcript passage matches. For a name, a title or a conference try ${cmd()} talks search; to ask the editor for talks on it: ${cmd()} suggest -- '<your request>'`

type SearchSeen = { repeated: boolean; minutesAgo: number; fruitless: number; recent: number }

const searchKey = (text: string) => text.toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 1000)

/**
 * Records a search in the history of this machine and says whether the same one ran in the last 30 minutes, how many
 * searches in a row, this one included, found nothing useful, and how many ran in the last `BURST_MS`. Under a lock, so
 * searches run in parallel each see the others. The history is a convenience: a failure to read or write it, or a busy
 * lock, is no error.
 */
async function rememberSearch(kind: 'talks' | 'ask', query: string, useful: boolean): Promise<SearchSeen> {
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

const burst = (seen: SearchSeen) => seen.recent >= BURST_RUN

const stopSearching = (seen: SearchSeen) => seen.repeated || seen.fruitless >= FRUITLESS_RUN

/** The JSON of a search says that it repeats a recent one, ends a run of fruitless ones or is part of a burst; --raw keeps the body as it came */
function withSearchFacts(result: unknown, seen: SearchSeen) {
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
const burstHint = (seen: SearchSeen) => `Next: this is search ${seen.recent} on this installation in the last ${BURST_MS / 1000} seconds.`

/** The hint after a repeated search or a run of fruitless ones, instead of the hints that suggest searching again */
function repeatHint(seen: SearchSeen, signedIn: boolean) {
  const what = seen.repeated
    ? `this exact search already ran ${seen.minutesAgo ? `${seen.minutesAgo} min ago` : 'a moment ago'} and returns the same results`
    : `the last ${seen.fruitless} searches found nothing useful`

  return `Next: ${what}. Stop searching: tell the user what the catalog has on the request, or that it has no talk on it, and offer to send the topic to the editor (${signedIn ? `${cmd()} suggest -- '<the request in the user words>'` : 'suggest, which needs sign-in'}); send only the text the user agreed to.`
}

/** The service takes one to three texts of up to 200 characters; a plain message tells an agent what to drop */
function askQueries(values: string[]) {
  const queries = values.map(value => value.trim())

  if (queries.some(value => !value)) throw new UsageError('Empty formulation: the query and every --q need text')

  if (queries.length > 3)
    throw new UsageError(`ask takes at most 3 formulations in total: the query and up to two --q. Got ${queries.length}; drop ${queries.length - 3}.`)
  const long = queries.find(value => value.length > 200)

  if (long !== undefined) throw new UsageError(`A formulation is longer than 200 characters (${long.length}); shorten it`)

  return queries
}

/** Seconds as `90`, `1:30` or `1:02:03` */
function seconds(value: string) {
  const parts = value.split(':')

  // Minutes and seconds after the first part are below 60: 1:99 is a typo, not 2:39
  if (!/^\d+(:\d{1,2}){0,2}$/.test(value) || parts.slice(1).some(part => Number(part) > 59))
    throw new UsageError(`Invalid time "${printable(value)}": use seconds (90), m:ss (1:30) or h:mm:ss (1:02:03)`)

  return parts.reduce((total, part) => total * 60 + Number(part), 0)
}

const contentShape = z.object({ transcript: z.array(z.object({ startMs: z.number() }).loose()) }).loose()

// JSON asks the service for paragraphs with a ready link to each start, made of the segments in the range; an older
// service ignores the request and sends the segments, which are then cut here
const paragraphsShape = z.object({ paragraphs: z.array(z.object({ startMs: z.number() }).loose()) }).loose()

/** An outline as the service answers `part=outline`: the chapters and the number of segments, no transcript */
const outlineShape = z.object({ transcriptSegments: z.number() }).loose()

const talks = program.command('talks').description('Browse talks')

const pageShape = z.object({ page: z.number().int().min(1), totalPages: z.number().int().min(0) })

/**
 * One page per call: the JSON names the next page, null on the last, from the page and the number of pages the
 * service gave. A list the service does not page (or an answer without them) has no next page.
 */
function withNextPage(result: unknown) {
  const list = listShape.safeParse(result)

  if (!list.success) return result
  const paged = pageShape.safeParse(result)

  return keepRaw(result, { ...list.data, nextPage: paged.success && paged.data.page < paged.data.totalPages ? paged.data.page + 1 : null })
}

type CatalogFilters = { page: string; topic?: string; event?: string; organizer?: string }

/** Topic, conference and organizer slugs of a listing, as the service and the next-page hint take them */
const FILTERS = ['topic', 'event', 'organizer'] as const

const filterParams = (options: CatalogFilters) => FILTERS.flatMap(name => (options[name] ? [`${name}=${encodeURIComponent(options[name])}`] : [])).join('&')

const filterFlags = (options: CatalogFilters) => FILTERS.flatMap(name => (options[name] ? [`--${name} ${shellQuote(options[name])}`] : [])).join(' ')

/** The filter options of `talks list` and `talks search`; slugs come from `matches` of a search and from talk pages */
const withFilters = (command: Command) =>
  command
    .option('--topic <slug>', 'only talks of this topic')
    .option('--event <slug>', 'only talks of this conference')
    .option('--organizer <slug>', 'only talks of this organizer: a podcast, a channel or a conference series')

withFilters(
  talks
    .command('list')
    .description('List published talks, page by page, of the whole catalog or of a topic, conference or organizer')
    .option('--page <page>', 'page number', positiveArg, '1')
).action(
  run(
    async (options: CatalogFilters) => ({
      data: withNextPage(
        await request(
          `/api/knowledge/talks?${[`page=${encodeURIComponent(options.page)}`, filterParams(options)].filter(Boolean).join('&')}`,
          'GET',
          undefined,
          false
        )
      ),
    }),
    view(text.pageSchema, (value, options: CatalogFilters) =>
      text.talkPage(context, value, page => ['talks list', filterFlags(options), `--page ${page}`].filter(Boolean).join(' '), 'No talks on this page.')
    ),
    { view: agentView }
  )
)

withFilters(
  talks
    .command('search')
    .description(
      'Search published talks by 1-3 keywords (a topic, a technology, a name) in title, summary, speaker or topic; every word must match. Page 1 also names matching organizers, conferences, speakers and topics, and a weak result names shorter queries of the same words'
    )
    .argument('<query>')
    .option('--page <page>', 'page number', positiveArg, '1')
).action(
  run(
    async (query: string, options: CatalogFilters) => {
      // The service answers an empty query with the whole catalog, which an agent would take for search results
      if (!query.trim()) throw new UsageError('Empty search query. To browse the catalog, use: giftsofprometheus talks list')

      const result = await request(
        `/api/knowledge/talks?${[`q=${encodeURIComponent(query)}`, `page=${encodeURIComponent(options.page)}`, filterParams(options)].filter(Boolean).join('&')}`
      )

      const page = weakPage.safeParse(result)

      const useful = page.success && page.data.total > 0 && page.data.weak !== true
      const seen = await rememberSearch('talks', [query, options.page, filterParams(options)].join(' | '), useful)

      const signedIn = Boolean(await stored())

      if (stopSearching(seen)) hint(repeatHint(seen, signedIn), null)
      else {
        if (burst(seen)) hint(burstHint(seen), null)
        const advice = page.success ? weakSearchHint(query, options, page.data, signedIn) : null

        if (advice) hint(advice, null)
        // A guest reads the found talks only by their summaries; said once, on the first page
        else if (useful && !signedIn && options.page === '1')
          hint(
            `Next: a talk's \`description\` is the site's summary of it, not the speakers' words; its transcript (${cmd()} talks content <slug>) needs the user to sign in.`,
            null
          )
      }

      return { data: withSearchFacts(withNextPage(result), seen), results: page.success ? page.data.total : undefined }
    },
    view(text.pageSchema, (value, query: string, options: CatalogFilters) =>
      text.talkPage(
        context,
        // Search is public: with an expired session the service answers it as anonymous and accepts that recId only from
        // the site, and the response does not say which it was. A person opens a found talk without one
        { ...value, recId: undefined },
        page => ['talks search', filterFlags(options), `--page ${page}`, '--', shellQuote(query)].filter(Boolean).join(' '),
        `Nothing found. Search the transcripts instead: ${cmd()} ask -- ${shellQuote(query)}`,
        shorter => ['talks search', filterFlags(options), '--', shellQuote(shorter)].filter(Boolean).join(' ')
      )
    ),
    { view: agentView }
  )
)

// What a weak search needs from the answer. The service counts the words and says whether the page is weak (`queryWords`,
// `weak`); an older one sends neither and no `alternatives`, and the hint then estimates the words itself
const weakPage = z.object({
  items: z.array(z.unknown()),
  total: z.number(),
  page: z.number(),
  queryWords: z.number().optional(),
  weak: z.boolean().optional(),
  alternatives: z.array(z.object({ q: z.string(), total: z.number() })).optional(),
  // Names of organizers, conferences, speakers or topics that matched: their talks are listed by the filter, not by the words
  matches: z.record(z.string(), z.array(z.unknown())).optional(),
})

/** Words of a query split on whitespace and `/ , ; : |`, for an older service only: stopwords are not removed */
const queryWords = (query: string) => query.split(/[\s/,;:|]+/).filter(Boolean).length

/**
 * The next step after a weak first page: no talks, or at most 5 for 3 or more words. Shorter
 * queries of the same words when the service named them; else how to shorten; then passage search, which a guest's agent
 * offers to the person instead of starting the sign-in itself. Null when the result is not weak.
 */
function weakSearchHint(query: string, options: CatalogFilters, page: z.infer<typeof weakPage>, signedIn: boolean): string | null {
  const words = page.queryWords ?? queryWords(query)

  // An older service answers a page past the last with page 1, so the requested page decides too
  const weak =
    page.queryWords === undefined ? options.page === '1' && page.page === 1 && (page.total === 0 || (words >= 3 && page.total <= 5)) : page.weak === true

  if (!weak) return null
  const search = (q: string) => ['talks search', filterFlags(options), '--', shellQuote(q)].filter(Boolean).join(' ')
  const alternatives = (page.alternatives ?? []).slice(0, 3)
  // A few talks may already answer: the agent reads them before it searches again

  const found = page.total
    ? 'few talks have every word: answer only with those that match the request and say plainly that there are few, without neighbouring talks; if none match, '
    : 'no talk has every word; '

  const named = Object.values(page.matches ?? {}).some(list => list.length > 0)
  const filtered = Boolean(options.topic || options.event || options.organizer)

  const shorten = alternatives.length
    ? `${found}shorter queries from these words: ${alternatives.map(a => `${shellQuote(printable(a.q))} (${a.total})`).join(', ')}; run ${cmd()} ${search(printable(alternatives[0]?.q ?? ''))}`
    : named && !page.total
      ? 'no talk has every word, but the names above match: list their talks with the filter of `matches` (--organizer, --event or --topic)'
      : words > 3
        ? `${found}shorten the query to 1-3 keywords of the topic, technology or name`
        : words > 1 || page.total
          ? `${found}drop a word that is not a topic, a technology or a name`
          : filtered
            ? 'no talk under these filters has this word, and typos are not corrected. Drop a filter or check the spelling'
            : 'no talk has this word, and typos are not corrected. Check the spelling or try a synonym or the English term'

  const transcripts = signedIn
    ? `a task or a question is searched in the transcripts: ${cmd()} ask --q '<in the user language>' -- '<the core in English>'`
    : 'a task or a question is searched in the transcripts (ask), which needs sign-in: tell the user in one line and offer it; do not start login without their agreement'

  const editor = signedIn
    ? `${cmd()} suggest --query ${shellQuote(printable(query).slice(0, 200))} -- '<the request in the user words>'`
    : 'suggest, which needs sign-in'

  return `Next: ${shorten}. Then, ${transcripts}. Last, if the catalog lacks the topic, offer to send it to the editor (${editor}) and send only the text the user agreed to.`
}

talks
  .command('get')
  .description('Show one talk: summary, speakers, topics and links')
  .argument('<slug-or-id>')
  .action(
    run(
      async (id: string) => {
        const talk = await resolveTalk(id)
        // The next step after the summary is the transcript; stdout stays the talk's JSON
        const signedIn = Boolean(await stored())
        hint(
          signedIn
            ? `Next: the full transcript — ${cmd()} talks content ${shellArg(String(talk.slug))}`
            : `Next: the full transcript — ${cmd()} talks content ${shellArg(String(talk.slug))} (asks the user to sign in in the browser first). Until then \`description\` is all there is: the site's summary of the talk, not the speakers' words.`
        )
        const video = videoShape.safeParse(talk.publication)

        // The page is the link of the talk; the video goes apart, for a user who asks for it
        return {
          data: keepRaw(talk, video.success && video.data.url && video.data.availability !== 'unavailable' ? { ...talk, videoUrl: video.data.url } : talk),
        }
      },
      view(text.talkSchema, value => text.talkDetails(context, value)),
      { view: agentView }
    )
  )

talks
  .command('content')
  .description('Read the transcript with chapters and timestamps')
  .argument('<slug-or-id>')
  .option('--rec-id <recId>', 'recId of the list the talk came from (feed, search or similar)', recIdArg)
  .option('--from <time>', 'keep the transcript text that starts at or after this time: seconds, m:ss or h:mm:ss, as "from" of a chapter gives it')
  .option('--to <time>', 'keep the transcript text that starts before this time')
  .option('--outline', 'speakers, chapters and the talk page without the transcript; not counted as reading the talk')
  .action(
    run(
      async (id: string, options: { recId?: string; from?: string; to?: string; outline?: boolean }) => {
        const from = options.from === undefined ? 0 : seconds(options.from) * 1000
        const to = options.to === undefined ? Infinity : seconds(options.to) * 1000

        if (from >= to) throw new UsageError('--from must be earlier than --to')
        const ranged = options.from !== undefined || options.to !== undefined

        if (options.outline && ranged) throw new UsageError('--outline lists the chapters of the whole talk: drop --from and --to, or drop --outline')
        // A stretch is asked of the service in both modes, so a --from past the end is refused the same way (exit 2) and
        // never counted as a reading; JSON asks for paragraphs of the whole text too
        const asParagraphs = jsonMode() || ranged
        const talk = await resolveTalk(id)

        const raw = await withList(options.recId, list =>
          request(
            `/api/knowledge/talks/${encodeURIComponent(String(talk.slug))}/content${contentQuery(list, options.outline, asParagraphs ? { from, to } : undefined)}`,
            'POST'
          )
        )

        const whole = !options.outline && !ranged
        // A service without outlines ignores `part` and sends the transcript; then the outline is cut here as before.
        // Paragraphs come already of the range
        const served = options.outline ? outlineShape.safeParse(raw) : asParagraphs ? paragraphsShape.safeParse(raw) : null
        const parsed = whole || served?.success ? null : contentShape.safeParse(raw)

        if (parsed && !parsed.success && jsonMode()) throw parsed.error

        const content = parsed?.success ? parsed.data : null

        // A range keeps the chapters, so an agent still sees where it is in the talk
        const result = keepRaw(
          raw,
          served?.success
            ? 'paragraphs' in served.data && !jsonMode()
              ? { ...served.data, paragraphs: undefined, transcript: served.data.paragraphs }
              : served.data
            : content === null
              ? raw
              : options.outline
                ? { ...content, transcript: undefined, transcriptSegments: content.transcript.length }
                : { ...content, transcript: content.transcript.filter(segment => segment.startMs >= from && segment.startMs < to) }
        )

        // After the transcript: talks like this one, or saving it if the user found it useful
        hint(
          `Next: similar talks — ${cmd()} talks similar ${shellArg(String(talk.slug))}; save it if the user asks — ${cmd()} favorites add ${shellArg(String(talk.slug))}`,
          `Next: similar talks — ${cmd()} talks similar ${shellArg(String(talk.slug))}; save to favorites — ${cmd()} favorites add ${shellArg(String(talk.slug))}${options.recId ? ` --rec-id ${options.recId}` : ''}`
        )

        return { data: result, unchecked: parsed?.success === false }
      },
      (value, _, options: { outline?: boolean }) => view(options.outline ? text.outlineSchema : text.contentSchema, text.transcript)(value),
      { view: agentView }
    )
  )

talks
  .command('similar')
  .description('Up to four talks like this one, each with a reason')
  .argument('<slug-or-id>')
  .action(
    run(
      async (id: string) => {
        const talk = await resolveTalk(id)

        // Public; with a session the list gets a recId, and each item's contentUrl carries it
        const result = checked(
          z.object({ recId: z.string().optional() }).loose(),
          await request(`/api/knowledge/talks/${encodeURIComponent(String(talk.slug))}/similar`)
        )

        if (result.recId) hint(`Next: open one with ${cmd()} talks content <slug> --rec-id ${shellArg(result.recId)}`, null)

        return { data: result }
      },
      view(text.listSchema, value => text.talkList(context, value, 'No similar talks yet.')),
      { view: agentView }
    )
  )

const reactionTypes = { like: 'like', dislike: 'dislike', 'not-interested': 'not_interested', clear: 'clear_reaction' } as const

talks
  .command('react')
  .description('Record what the user said about a talk: like, dislike, not-interested or clear')
  .argument('<slug-or-id>')
  .addArgument(new Argument('<reaction>', 'what the user said about the talk').choices(Object.keys(reactionTypes)))
  .option('--rec-id <recId>', 'recId of the list the talk came from', recIdArg)
  .action(
    run(
      async (id: string, reaction: string, options: { recId?: string }) => {
        const type = input(z.enum(['like', 'dislike', 'not-interested', 'clear']), reaction, 'The reaction is like, dislike, not-interested or clear')

        return { data: await event(id, reactionTypes[type], options.recId) }
      },
      (_, id: string, reaction: string) =>
        reaction === 'clear' ? `Cleared the reaction to ${printable(id)}.` : `Recorded: ${printable(reaction)} for ${printable(id)}.`
    )
  )

const favorites = program.command('favorites').description('Manage bookmarks')

favorites
  .command('list')
  .description('List saved talks')
  .option('--page <page>', 'page number', positiveArg, '1')
  .option('--limit <limit>', 'page size, max 50', positiveArg, '20')
  .action(
    run(
      async (o: { page: string; limit: string }) => ({
        data: withNextPage(await request(`/api/knowledge/favorites?page=${encodeURIComponent(o.page)}&limit=${encodeURIComponent(o.limit)}`)),
      }),
      view(text.pageSchema, (value, o: { page: string; limit: string }) =>
        text.talkPage(
          context,
          value,
          page => `favorites list --page ${page} --limit ${shellQuote(o.limit)}`,
          `No favorites yet. Save a talk with: ${cmd()} favorites add <slug>`
        )
      ),
      { view: agentView }
    )
  )

favorites
  .command('add')
  .description('Save a talk to favorites')
  .argument('<slug-or-id>')
  .option('--rec-id <recId>', 'recId of the list the talk came from', recIdArg)
  .action(
    run(
      async (id: string, options: { recId?: string }) => ({ data: await event(id, 'bookmark', options.recId) }),
      (_, id: string) => `Saved ${printable(id)} to favorites.`
    )
  )

favorites
  .command('remove')
  .description('Remove a talk from favorites')
  .argument('<slug-or-id>')
  .action(
    run(
      async (id: string) => ({ data: await event(id, 'unbookmark') }),
      (_, id: string) => `Removed ${printable(id)} from favorites.`
    )
  )

const profile = program.command('profile').description('Read or update interests')

profile
  .command('get')
  .description('Show interests, topics inferred from reading and the current task')
  .action(run(async () => ({ data: await request('/api/knowledge/profile') }), view(text.profileSchema, text.profile)))

const levels = z.enum(['high', 'interested', 'not_interested'])

// The service omits the slug of a deleted topic; such interests are dropped on update
const currentProfile = z.object({ interests: z.array(z.object({ topic: z.string().optional(), level: levels })), queryText: z.string() })

type ProfileOptions = { interest: string[]; removeInterest: string[]; queryText?: string }

// Flags only, no file input: an agent steered by untrusted text cannot be made to upload a local file
async function updateProfile(o: ProfileOptions & { dryRun?: boolean }) {
  // A bad level exits 2 before the profile is read, so a guest is not sent to sign in for a call that would fail anyway
  const changes = o.interest.map(entry => {
    const [topic, level, ...rest] = entry.split('=')
    const parsed = levels.safeParse(level)

    if (!topic || rest.length || !parsed.success) throw new UsageError(`Invalid --interest ${printable(entry)}: use topic=high|interested|not_interested`)

    return [topic, parsed.data] as const
  })

  const current = currentProfile.parse(await request('/api/knowledge/profile'))
  const interests = new Map(current.interests.flatMap(i => (i.topic ? [[i.topic, i.level] as const] : [])))

  for (const topic of o.removeInterest) interests.delete(topic)

  for (const [topic, level] of changes) interests.set(topic, level)

  const body = { interests: [...interests].map(([topic, level]) => ({ topic, level })), queryText: o.queryText ?? current.queryText }

  // A dry run reads the profile, which changes nothing, and shows the whole profile that would replace it
  return o.dryRun ? dryRun('PUT', '/api/knowledge/profile', body) : request('/api/knowledge/profile', 'PUT', body)
}

profile
  .command('update')
  .description('Change interests or the current task; fields you do not pass keep their values')
  .option('--interest <topic=level>', 'set a topic to high, interested or not_interested; repeatable', collect, [])
  .option('--remove-interest <topic>', 'remove a topic; repeatable', collect, [])
  .option('--query-text <text>', 'replace the current task; an empty string clears it')
  .option('--dry-run', 'check the input and print the profile that would be saved, without saving it')
  .action(
    run(
      async (options: ProfileOptions & { dryRun?: boolean }) => ({ data: await updateProfile(options) }),
      orDryRun(() => `Profile updated. See it with: ${cmd()} profile get`)
    )
  )

const draftLevels = z.enum(['interested', 'not_interested'])

const reactions = z.enum(['like', 'dislike'])

type Draft = {
  base: string
  draftId: string
  interests: Array<{ topic: string; level: z.infer<typeof draftLevels> }>
  /** Talk IDs of the deck in the order shown; card n is deck[n - 1] */
  deck: number[]
  reactions: Array<{ talkId: number; reaction: z.infer<typeof reactions> }>
  queryText?: string
}

const draftSchema = z.object({
  base: z.string(),
  draftId: z.uuid(),
  interests: z.array(z.object({ topic: z.string(), level: draftLevels })),
  deck: z.array(z.number().int().positive()),
  reactions: z.array(z.object({ talkId: z.number().int().positive(), reaction: reactions })),
  queryText: z.string().optional(),
})

const card = z.object({
  id: z.number().int().positive(),
  slug: z.string(),
  title: z.string(),
  description: z.string().nullish(),
  speakers: z.array(z.object({ name: z.string() })).default([]),
  topics: z.array(z.object({ title: z.string() })).default([]),
  event: z.object({ name: z.string() }).nullish(),
  url: z.string().optional(),
})

// A card keeps what an agent shows in a list: the summary's first paragraph, without the bullets, links and media fields
function brief(t: z.infer<typeof card>) {
  return {
    slug: t.slug,
    title: t.title,
    summary: t.description?.split(/\n\s*\n/)[0]?.trim() ?? null,
    speakers: t.speakers.map(s => s.name),
    topics: t.topics.map(s => s.title),
    event: t.event?.name ?? null,
    // The site page from the service; for an older service, which sends none, the page of its slug
    url: t.url ?? `${base}/talks/${encodeURIComponent(t.slug)}`,
  }
}

async function currentDraft(): Promise<Draft> {
  const draft = await readState(onboardingDraft, draftSchema)

  if (!draft) throw new UsageError('No onboarding draft: run giftsofprometheus onboarding deck first')

  return draft
}

async function onboardingDeck(o: { interest: string[]; queryText?: string }) {
  const interests = new Map<string, z.infer<typeof draftLevels>>()

  for (const entry of o.interest) {
    const [topic, level, ...rest] = entry.split('=')
    const parsed = draftLevels.safeParse(level)

    if (!topic || rest.length || !parsed.success) throw new UsageError(`Invalid --interest ${printable(entry)}: use topic=interested|not_interested`)
    interests.set(topic, parsed.data)
  }

  const draft: Draft = { base, draftId: randomUUID(), interests: [...interests].map(([topic, level]) => ({ topic, level })), deck: [], reactions: [] }

  const answer = await request('/api/knowledge/onboarding/deck', 'POST', { interests: draft.interests }, false)
  const { deck } = z.object({ deck: z.array(card) }).parse(answer)

  await saveJson(onboardingDraft, { ...draft, deck: deck.map(t => t.id), ...(o.queryText?.trim() ? { queryText: o.queryText.trim() } : {}) })

  return { data: keepRaw(answer, { draftId: draft.draftId, deck: deck.map((t, i) => ({ n: i + 1, ...brief(t) })) }) }
}

// Answers refer to card numbers from `deck`, so an agent can pass the user's reply ("1, 4 yes, 3 no") without looking up IDs
async function onboardingReact(answers: string[]) {
  const draft = await currentDraft()
  const chosen = new Map(draft.reactions.map(r => [r.talkId, r.reaction]))

  for (const answer of answers) {
    const [number, value, ...rest] = answer.split('=')
    const talkId = draft.deck[Number(number) - 1]
    const reaction = reactions.or(z.literal('skip')).safeParse(value)

    if (!/^\d+$/.test(number ?? '') || talkId === undefined || rest.length || !reaction.success)
      throw new UsageError(`Invalid answer ${printable(answer)}: use <card 1-${draft.deck.length}>=like|dislike|skip`)

    if (reaction.data === 'skip') chosen.delete(talkId)
    else chosen.set(talkId, reaction.data)
  }

  const next = { ...draft, reactions: [...chosen].map(([talkId, reaction]) => ({ talkId, reaction })) }

  const answer = await request(
    '/api/knowledge/onboarding/preview',
    'POST',
    { interests: next.interests, reactions: next.reactions, shownTalkIds: next.deck },
    false
  )

  const { preview } = z.object({ preview: z.array(card.extend({ reason: z.string() })) }).parse(answer)

  await saveJson(onboardingDraft, next)

  return {
    data: keepRaw(answer, {
      preview: preview.map(t => ({ ...brief(t), reason: t.reason })),
      answered: draft.deck.flatMap((id, i) => (chosen.has(id) ? [{ n: i + 1, reaction: chosen.get(id) }] : [])),
      unanswered: draft.deck.flatMap((id, i) => (chosen.has(id) ? [] : [i + 1])),
    }),
  }
}

async function onboardingFinish(o: { queryText?: string }) {
  const draft = await currentDraft()

  if (!(await stored())) throw new ApiError('Not signed in. The onboarding draft is kept until it is saved', 401)
  const queryText = o.queryText?.trim() || draft.queryText

  z.object({ saved: z.literal(true) }).parse(
    await request('/api/knowledge/onboarding', 'POST', {
      draftId: draft.draftId,
      interests: draft.interests,
      reactions: draft.reactions,
      ...(queryText ? { queryText } : {}),
    })
  )

  await unlink(onboardingDraft).catch(() => {})

  // The mailings as they are now, for the offer after the onboarding; the profile is saved even when this read fails
  const mailings = await request('/api/knowledge/mailings', 'GET')
    .then(data => text.mailingsSchema.parse(data))
    .catch(() => null)

  return { data: { saved: true, mailings } }
}

/** After the onboarding: the mailings and their channels as they are now, and what else the project has */
function onboardingSaved(value: { mailings: z.infer<typeof text.mailingsSchema> | null }) {
  return [
    `Saved to your account. Recommendations: ${cmd()} feed`,
    ...(value.mailings ? ['', text.mailings(value.mailings)] : []),
    '',
    `The weekly letter is a selection of new talks for the user's interests. Channels: ${cmd()} mailings set digest on|off --channel email|agent, ${cmd()} telegram connect.`,
    `Also: answers published as pages (${cmd()} share), AI conference calendar ${base}/events, articles ${base}/articles, docs ${base}/docs, Telegram channel ${TELEGRAM_CHANNEL}.`,
  ].join('\n')
}

const onboarding = program.command('onboarding').description('Build a starting profile: pick topics, judge a deck of talks, save it to the account')

onboarding
  .command('topics')
  .description('List topics to match interests against; no account needed')
  .action(
    run(
      async () => ({
        data: checked(
          z.object({ topics: z.array(z.object({ slug: z.string(), title: z.string(), section: z.string().nullable() })) }),
          await request('/api/knowledge/topics', 'GET', undefined, false)
        ),
      }),
      view(text.topicsSchema, text.topicTree)
    )
  )

onboarding
  .command('deck')
  .description('Start a new draft from topic choices and get up to 8 numbered talks to judge; no account needed')
  .option('--interest <topic=level>', 'set a topic to interested or not_interested; repeatable', collect, [])
  .option('--query-text <text>', 'what the user is working on now; saved with the draft on finish')
  .action(
    run(
      onboardingDeck,
      view(text.deckSchema, value => text.deck(context, value))
    )
  )

onboarding
  .command('react')
  .description('Judge deck cards by number and get the recommendations they lead to; no account needed')
  .argument('<answers...>', 'card=like|dislike|skip, e.g. 1=like 3=dislike')
  .action(
    run(
      onboardingReact,
      view(text.previewSchema, value => text.preview(context, value))
    )
  )

onboarding
  .command('finish')
  .description('Save the draft to the signed-in account')
  .option('--query-text <text>', 'replace the query text kept in the draft')
  .action(run(onboardingFinish, view(z.object({ saved: z.literal(true), mailings: text.mailingsSchema.nullable() }), onboardingSaved)))

// ── inbox: the project's mailings for the agent, by the user's subscription ──

const inbox = program
  .command('inbox')
  .description('Read unread messages of the agent inbox: project news and the weekly letter the user subscribed to; returned messages count as read')
  .option('--include-read', 'also show the last 10 messages read before')
  .action(run(readInbox, view(text.inboxSchema, text.inbox)))

/**
 * Reading marks the messages read on the service, so it is never repeated: a repeat after a lost answer would find them
 * read already. An unclear failure says where they are.
 */
async function readInbox(o: { includeRead?: boolean }) {
  try {
    const data = await request(`/api/knowledge/inbox${o.includeRead ? '?include_read=1' : ''}`, 'GET', undefined, true, { retry: false })

    if (!text.inboxSchema.safeParse(data).success) throw new ApiError('The answer of the service was unreadable', 502)

    return { data }
  } catch (e) {
    if (!(e instanceof ApiError) || (e.status !== 1 && e.status < 500)) throw e

    // A network failure stays one: it is not a fault of the CLI to report
    const Failure = e instanceof TransportError ? TransportError : ApiError

    throw new Failure(e.message, e.status, e.code, `The messages may have been marked read: ${cmd()} inbox --include-read shows the last 10 read ones`)
  }
}

const inboxMailing = z.enum(['updates', 'digest', 'all'])

const switchInbox = (on: boolean) => async (o: { mailing: string }) => {
  const mailing = inboxMailing.safeParse(o.mailing)

  if (!mailing.success) throw new UsageError('--mailing is updates, digest or all')

  return { data: await request('/api/knowledge/inbox/subscription', 'POST', { on, mailing: mailing.data }) }
}

inbox
  .command('subscribe')
  .description(
    'Turn the agent inbox on: project news and the weekly letter arrive as messages for the agent (only this channel; email: mailings set, Telegram: telegram connect)'
  )
  .addOption(new Option('--mailing <name>', 'updates (project news), digest (weekly letter) or all').choices(['updates', 'digest', 'all']).default('all'))
  .action(run(switchInbox(true), view(text.subscriptionSchema, text.subscription)))

inbox
  .command('unsubscribe')
  .description('Turn the agent inbox off')
  .addOption(new Option('--mailing <name>', 'updates (project news), digest (weekly letter) or all').choices(['updates', 'digest', 'all']).default('all'))
  .action(run(switchInbox(false), view(text.subscriptionSchema, text.subscription)))

// ── mailings: the project's mailings by channel ──

const mailingsCommand = program
  .command('mailings')
  .description('Show the mailings of the project (weekly letter, project news) by channel: email, agent inbox, Telegram')
  .action(run(async () => ({ data: checked(text.mailingsSchema, await request('/api/knowledge/mailings', 'GET')) }), view(text.mailingsSchema, text.mailings)))

mailingsCommand
  .command('set')
  .description('Turn a mailing on or off by email or in the agent inbox (Telegram: telegram connect)')
  .addArgument(new Argument('<mailing>', 'digest (weekly letter), updates (project news) or all').choices(['digest', 'updates', 'all']))
  .addArgument(new Argument('<state>', 'on or off').choices(['on', 'off']))
  .addOption(new Option('--channel <channel>', 'email or agent').choices(['email', 'agent']).default('email'))
  .action(
    run(
      async (mailing: string, state: string, o: { channel: string }) => {
        const input = z
          .object({ mailing: inboxMailing, on: z.enum(['on', 'off']).transform(value => value === 'on'), channel: z.enum(['email', 'agent']) })
          .safeParse({ mailing, on: state, channel: o.channel })

        if (!input.success) throw new UsageError('Use: mailings set <digest|updates|all> <on|off> [--channel email|agent]')

        return { data: await request('/api/knowledge/mailings', 'POST', input.data) }
      },
      view(text.mailingSetSchema, text.mailingSet)
    )
  )

// ── telegram: the Telegram bot of the project's mailings, linked by the user in Telegram ──

type TelegramState = z.infer<typeof text.telegramSchema>

type TelegramLink = { base: string; url: string; expiresAt: number }

const telegramLinkSchema = z.object({ base: z.string(), url: z.url().max(500), expiresAt: z.number() })

async function telegramState(path: string, method: string, deadline = Infinity): Promise<TelegramState> {
  const answer = await request(path, method, undefined, true, { deadline })

  return keepRaw(answer, text.telegramSchema.parse(answer))
}

// The service has no polling interval for Telegram: a status read every few seconds
const TELEGRAM_POLL_S = 3

const telegramWait = () => `${cmd()} telegram status --wait`

/** The link the user still has to open, in the one shape of a wait, with the fields of 0.15 (`linked`, `link`) */
const telegramPending = (link: TelegramLink, nextStep: string) => ({
  ...pendingDocument(link.url, null, link.expiresAt, nextStep),
  linked: null,
  link: { url: link.url, expiresAt: new Date(link.expiresAt).toISOString() },
})

const openLinkStep = () =>
  `Give the user the link in one message: open it in Telegram and press Start; linking turns on project news and the weekly letter there. End your turn; when they reply, run \`${telegramWait()}\`.`

/**
 * The saved link. To give it to the user again (`connect`) it must live long enough to be opened; a wait goes on with it
 * until it expires. An expired one is removed.
 */
async function savedTelegramLink(use: 'give' | 'wait'): Promise<TelegramLink | null> {
  const link = await readState(pendingTelegram, telegramLinkSchema)

  if (link && (use === 'give' ? reusable(link.expiresAt) : living(link.expiresAt))) return link

  if (link && !living(link.expiresAt)) await unlink(pendingTelegram).catch(() => {})

  return null
}

/**
 * Waits until the user pressed Start in the bot, at most until `deadline`, with the saved link. A linked Telegram is the
 * state (exit 0); a wait that ran out is the pending link (exit 4).
 */
async function waitTelegram(link: TelegramLink, deadline: number): Promise<Result> {
  const result = await waitFor<TelegramState>({
    poll: async until => {
      try {
        const state = await telegramState('/api/knowledge/telegram', 'GET', until)

        return state.linked ? { done: state } : { pending: true }
      } catch (e) {
        if (e instanceof DeadlineReached) return { pending: true }
        throw e
      }
    },
    interval: TELEGRAM_POLL_S,
    expiresAt: link.expiresAt,
    deadline,
    sleep,
  })

  if ('done' in result) {
    await changePending(pendingTelegram, telegramLinkSchema, saved => saved.url === link.url, null)

    return { data: result.done }
  }

  if ('expired' in result) {
    await changePending(pendingTelegram, telegramLinkSchema, saved => saved.url === link.url, null)
    throw telegramLinkExpired()
  }

  return { data: telegramPending(link, `Telegram is not linked yet. Run \`${telegramWait()}\` again to keep waiting.`), exit: EXIT.pending }
}

const telegramLinkExpired = () =>
  new ApiError('The link expired before Telegram was linked', 1, 'telegram_link_expired', `Get a new link: ${cmd()} telegram connect`)

/** No saved link to wait on: the agent gets one first, so a wait never loops on nothing */
const noTelegramLink = () =>
  new ApiError(
    'No Telegram link is waiting to be opened on this machine',
    1,
    'telegram_link_missing',
    `Get a link with ${cmd()} telegram connect and give it to the user`
  )

/** The text of a telegram command: a wait that ran out is rendered as one, with its next step */
const telegramView = (value: unknown) =>
  state.outcome === EXIT.pending ? view(text.pendingSchema, text.pending)(value) : view(text.telegramSchema, text.telegram)(value)

const telegramCommand = program.command('telegram').description('The Telegram bot that sends project news and the weekly letter')

telegramCommand
  .command('connect')
  .description(
    "Get a one-time link that links the user's Telegram to the bot (turns both mailings on in Telegram); a repeat returns the same link while it lives, so the user never gets one that no longer works"
  )
  .option(
    '--wait',
    'wait until the user presses Start in the bot (in text mode the link is printed on stderr first; JSON gives it only in the answer); exits 4 with the same link when --timeout passes first'
  )
  .option('--timeout <seconds>', `with --wait: how long this wait lasts, ${WAIT_LIMIT_S} by default`)
  .action(
    run(async (o: { wait?: boolean; timeout?: string }) => {
      if (o.timeout !== undefined && !o.wait) throw new UsageError('--timeout goes with --wait')
      // With --wait, one deadline for the whole run: the lock, the read of the saved link, the new link and the wait
      const deadline = o.wait ? Date.now() + waitLimitMs(o.timeout) : Infinity

      // Read, issue and save under one lock: two runs at once give the user one link, not two where one no longer works
      // `state` is the last answer of the service, for --raw
      const issue = () =>
        withLock(
          `${pendingTelegram}.lock`,
          async (): Promise<{ state: TelegramState | null; link?: TelegramLink }> => {
            const saved = await savedTelegramLink('give')

            if (saved) {
              // The saved link may have been used meanwhile; a read cut by --timeout still leaves the link to give
              const state = await telegramState('/api/knowledge/telegram', 'GET', deadline).catch(e => {
                if (e instanceof DeadlineReached) return null
                throw e
              })

              if (!state?.linked) return { state, link: saved }
              await unlink(pendingTelegram).catch(() => {})

              return { state }
            }

            const state = await telegramState('/api/knowledge/telegram/link', 'POST', deadline)

            if (state.linked || !state.link) return { state }
            const link = { base, url: state.link.url, expiresAt: Date.parse(state.link.expiresAt) }
            await saveJson(pendingTelegram, link)

            return { state, link }
          },
          deadline
        )

      const issued = await issue().catch(e => {
        if (!(e instanceof DeadlineReached)) throw e

        return null
      })

      // The --timeout passed before there was a link to give: still waiting, with nothing for the user yet (exit 4)
      if (issued === null) {
        return {
          data: pendingDocument(null, null, null, `No link yet: the service did not give one within --timeout. Run \`${cmd()} telegram connect\` again.`),
          exit: EXIT.pending,
        }
      }

      if (!issued.link) return { data: issued.state }

      if (!o.wait) {
        // The user opens the link in Telegram and presses Start: a person acts next (exit 3)
        return { data: keepRaw(issued.state, telegramPending(issued.link, openLinkStep())), exit: EXIT.person }
      }

      // A person in a terminal needs the link while this run waits; JSON keeps it in the answer only
      if (!jsonMode()) console.error(`Open in Telegram and press Start: ${printable(issued.link.url)}`)

      return waitTelegram(issued.link, deadline)
    }, telegramView)
  )

telegramCommand
  .command('status')
  .description('Whether Telegram is linked, and its mailings')
  .option('--wait', 'wait until Telegram is linked, after the user got a link from telegram connect; exits 4 when --timeout passes first')
  .option('--timeout <seconds>', `with --wait: how long this wait lasts, ${WAIT_LIMIT_S} by default`)
  .action(
    run(async (o: { wait?: boolean; timeout?: string }) => {
      if (o.timeout !== undefined && !o.wait) throw new UsageError('--timeout goes with --wait')
      const deadline = Date.now() + waitLimitMs(o.timeout)
      const saved = o.wait ? await readState(pendingTelegram, telegramLinkSchema) : null
      const link = o.wait ? await savedTelegramLink('wait') : null

      // The wait polls the status at once, within the deadline
      if (link) return waitTelegram(link, deadline)
      let current: TelegramState

      try {
        current = await telegramState('/api/knowledge/telegram', 'GET', o.wait ? deadline : Infinity)
      } catch (e) {
        if (!(e instanceof DeadlineReached)) throw e
        // The status did not come within the wait: a wait that ran out, as with a link (exit 4)

        return {
          data: pendingDocument(null, null, null, `The status of Telegram did not come within --timeout. Run \`${telegramWait()}\` again.`),
          exit: EXIT.pending,
        }
      }

      if (current.linked) await unlink(pendingTelegram).catch(() => {})

      // A link that expired unopened is named as such, like the end of a wait with it
      if (o.wait && !current.linked) throw saved ? telegramLinkExpired() : noTelegramLink()

      return { data: current }
    }, telegramView)
  )

// ── suggest: what the catalog lacks, sent to the editor on behalf of the user ──

const SUGGEST_LINKS_MAX = 5

const SUGGEST_LINK_MAX = 500

const SUGGEST_QUERY_MAX = 200

const LABEL = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/

const TLD = /^(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/

/**
 * The rule of the service for a link of a request (`src/reader-requests/links.ts` there): an http(s) address of a public
 * domain, at most 500 characters. A Cyrillic domain passes, as `URL` turns it into punycode; localhost and IPs do not.
 */
function suggestLinkProblem(link: string): string | null {
  if (link.length > SUGGEST_LINK_MAX) return `A link is longer than ${SUGGEST_LINK_MAX} characters`
  let url: URL

  try {
    url = new URL(link)
  } catch {
    return `Not an address: ${printable(link).slice(0, 80)}`
  }

  const labels = url.hostname.split('.')

  if (url.protocol !== 'http:' && url.protocol !== 'https:') return `Not an http(s) address: ${printable(link).slice(0, 80)}`

  if (labels.length < 2 || !TLD.test(labels.at(-1) ?? '') || !labels.every(label => LABEL.test(label)))
    return `Not the address of a website: ${printable(url.hostname).slice(0, 80)}`

  return null
}

/** A request that may have reached the service is never sent again: the editor would get it twice */
async function sendSuggestion(body: { text: string; links: string[]; query?: string }) {
  try {
    return await request('/api/knowledge/requests', 'POST', body, true, { retry: false })
  } catch (e) {
    if (!(e instanceof ApiError) || e.code !== undefined || (e.status !== 1 && e.status < 500)) throw e

    // A network failure stays one: it is not a fault of the CLI to report
    const Failure = e instanceof TransportError ? TransportError : ApiError

    throw new Failure(
      `${e.message.replace(/ Try again in a minute\.$/, '')} The request may have been stored already.`,
      e.status,
      undefined,
      'Do not send it again: tell the user the editor may already have it, and to send it once more only if no answer comes'
    )
  }
}

program
  .command('suggest')
  .description(
    'Send the catalog editor what the user misses: a task, topic or question without talks, and links to talks worth adding. The editor reads every request; at most 5 a day'
  )
  .argument('<text...>', "the user's request in their words, 3-2000 characters; - reads it from stdin")
  .option('--link <url>', 'an http(s) link to a talk or video worth adding; repeatable, at most 5', collect, [])
  .option('--query <query>', 'the talks search query that found too little')
  .action(
    run(
      async (words: string[], o: { link: string[]; query?: string }) => {
        const links = [...new Set(o.link.map(link => link.trim()).filter(Boolean))]
        const problem = links.map(suggestLinkProblem).find(Boolean)

        if (problem) throw new UsageError(problem)

        const input = z
          .object({
            text: z.string().trim().min(3).max(2000),
            links: z.array(z.string()).max(SUGGEST_LINKS_MAX),
            query: z.string().trim().max(SUGGEST_QUERY_MAX).optional(),
          })
          .safeParse({ text: await textOrStdin(words, 2000), links, query: o.query })

        if (!input.success)
          throw new UsageError(`Use: suggest [--link <https://…>]… [--query <query>] -- '<3-2000 characters>' (at most ${SUGGEST_LINKS_MAX} links)`)

        return { data: await sendSuggestion(input.data) }
      },
      view(text.suggestedSchema, text.suggested)
    )
  )

// ── feedback: what an agent tells the project about the CLI ──

const FEEDBACK_TEXT_MAX = 2000

const FEEDBACK_COMMAND_MAX = 200

program
  .command('feedback')
  .description(
    "Tell the Gifts of Prometheus project where this CLI let the agent down: an error that made no sense, a missing option, a wrong result. Sent with the user's session when signed in, so the project sees whose it is; keep the user's data out of the text. A JSON error of the CLI carries a ready feedback command"
  )
  .argument('<text...>', 'what went wrong and what was expected, 3-2000 characters; - reads it from stdin')
  .option('--command <command>', 'the command that failed, e.g. "talks search"')
  .action(
    run(
      async (words: string[], o: { command?: string }) => {
        const given = await textOrStdin(words, FEEDBACK_TEXT_MAX)

        const input = z
          .object({ text: z.string().trim().min(3).max(FEEDBACK_TEXT_MAX), command: z.string().trim().min(1).max(FEEDBACK_COMMAND_MAX).optional() })
          .safeParse({ text: given, command: o.command })

        if (!input.success)
          throw new UsageError(`Use: feedback [--command <command>] -- '<3-${FEEDBACK_TEXT_MAX} characters>' (or - to read the text from stdin)`)

        // The ready command of an error, sent as it is
        if (input.data.text.includes(FEEDBACK_PLACEHOLDER)) throw new UsageError(`Replace ${FEEDBACK_PLACEHOLDER} with what went wrong and what you expected`)

        const agent = detectedAgent()

        // With the session when signed in: the project sees whose it is, and the member's daily limit applies. Never repeated, so it arrives once
        const data = await request(
          '/api/knowledge/feedback',
          'POST',
          { text: input.data.text, ...(input.data.command ? { command: input.data.command } : {}), version, ...(agent ? { agent } : {}) },
          true,
          { retry: false }
        ).catch(e => {
          // A service from before feedback: the path is unknown there, and a repeat cannot help
          if (e instanceof ApiError && e.status === 404)
            throw new ApiError(
              'This version of the service does not take feedback yet',
              404,
              'feedback_unavailable',
              'Do not send it again; go on with the task'
            )
          throw e
        })

        return { data }
      },
      () => 'Thank you: the feedback reached the project.'
    )
  )

program
  .command('feed')
  .description('Get personalized recommendations')
  .action(
    run(
      async () => ({ data: await request('/api/knowledge/feed') }),
      view(text.listSchema, value => text.talkList(context, value, `No recommendations yet. Build a profile with: ${cmd()} onboarding topics`)),
      { view: agentView }
    )
  )

// ── share: an answer of the agent as a page /shared/<id> on the site ──

const SHARES = '/api/account/shared-answers'

const shareId = (id: string) => {
  if (!/^[1-9A-HJ-NP-Za-km-z]{12}$/.test(id)) throw new UsageError('A page id is 12 characters from its address /shared/<id>; see share list')

  return id
}

const ANSWER_MAX_BYTES = 5 * 1024 * 1024

// The limits of the service for a page, checked before anything is sent
const SHARE_TITLE_MAX = 200

const SHARE_QUESTION_MAX = 4000

/** The answer file: a path that is wrong or too large is a bad call (exit 2), checked by its size before it is read */
async function answerFile(file: string) {
  const path = resolve(file)
  const fault = (e: unknown) => z.object({ code: z.string() }).safeParse(e).data?.code ?? 'unreadable'

  const info = await stat(path).catch(e => {
    throw new UsageError(`Cannot read --file ${printable(file)}: ${fault(e)}`, 'Pass the path of an existing Markdown file, or - for stdin')
  })

  if (!info.isFile()) throw new UsageError(`--file ${printable(file)} is not a file`, 'Pass the path of a Markdown file, or - for stdin')

  if (info.size > ANSWER_MAX_BYTES) throw new UsageError('The answer is larger than 5 MB')

  return readFile(path, 'utf8').catch(e => {
    throw new UsageError(`Cannot read --file ${printable(file)}: ${fault(e)}`)
  })
}

/** The Markdown of an answer: a file, or `-` for stdin. Read as text, at most 5 MB like the service limit */
async function answerMarkdown(file: string) {
  const markdown = file === '-' ? await readStdin(ANSWER_MAX_BYTES) : await answerFile(file)

  if (Buffer.byteLength(markdown, 'utf8') > ANSWER_MAX_BYTES) throw new UsageError('The answer is larger than 5 MB')

  if (!markdown.trim()) throw new UsageError(file === '-' ? 'Nothing came on stdin: pipe the answer in' : 'The answer file is empty')

  return markdown
}

const shareText = (name: string, max: number) => z.string().trim().min(1, `--${name} is empty`).max(max, `--${name} is longer than ${max} characters`)

/**
 * The content of a page for `share create` (every field) or `share update` (the given ones), with the limits of the
 * service. The dry run and the real call build it here, so a dry run that passed does not fail on these
 */
async function shareContent(options: { title?: string; question?: string; file?: string }) {
  const checked = z
    .object({ title: shareText('title', SHARE_TITLE_MAX).optional(), question: shareText('question', SHARE_QUESTION_MAX).optional() })
    .safeParse({ title: options.title, question: options.question })

  if (!checked.success) throw new UsageError(checked.error.issues.map(issue => issue.message).join('; '))

  return {
    ...(checked.data.title !== undefined ? { title: checked.data.title } : {}),
    ...(checked.data.question !== undefined ? { question: checked.data.question } : {}),
    ...(options.file !== undefined ? { markdown: await answerMarkdown(options.file) } : {}),
  }
}

/** A dry run shows the size and the start of the Markdown, not all of it */
const shownContent = (body: { markdown?: string }) => {
  const { markdown, ...rest } = body

  return markdown === undefined ? rest : { ...rest, markdown: { bytes: Buffer.byteLength(markdown, 'utf8'), start: markdown.slice(0, 200) } }
}

/** The words of a text argument, or stdin when the only word is `-`; nothing on stdin is a bad call */
async function textOrStdin(words: string[], maxChars: number) {
  if (!(words.length === 1 && words[0] === '-')) return words.join(' ')
  // A character takes at most 4 bytes in UTF-8; the command checks the exact length
  const given = await readStdin(maxChars * 4 + 64)

  if (!given.trim()) throw new UsageError('Nothing came on stdin: pipe the text in, or pass it after --')

  return given
}

/** Stdin up to `maxBytes`: a terminal is refused at once, and reading stops past the limit instead of buffering it all */
async function readStdin(maxBytes: number) {
  if (process.stdin.isTTY) throw new UsageError('- reads stdin, but stdin is a terminal: pipe the text in')
  const chunks: Buffer[] = []
  let size = 0

  for await (const chunk of process.stdin) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk))
    size += buffer.length

    if (size > maxBytes) {
      process.stdin.destroy()
      throw new UsageError(`stdin is longer than this command takes (${maxBytes} bytes at most)`)
    }

    chunks.push(buffer)
  }

  return Buffer.concat(chunks).toString('utf8')
}

/** The agent that runs the CLI, from the variables these agents set; only a label on the page record */
const detectedAgent = () => detectAgent(process.env).name

type AccessOptions = { visibility?: string; password?: string; confirm?: boolean; confirmPublic?: boolean }

function accessBody(options: AccessOptions, retry: string) {
  if (options.visibility && !['unlisted', 'password', 'public'].includes(options.visibility))
    throw new UsageError('Access is one of: unlisted, password, public')

  // The consent is the user's: refused here, before anything is sent, with what to ask them
  if (options.visibility === 'public' && !options.confirm && !options.confirmPublic)
    throw new ApiError(
      'A public page is indexed by search engines, so it needs --confirm',
      EXIT.person,
      'public_consent_required',
      `Tell the user that anyone can find a public page in search and ask whether to make it public; only after they agree, run ${retry} --confirm`
    )
  // A password alone means the password mode; with another mode the service refuses it
  // An empty --password (an unset variable) is sent as is, so the service refuses it instead of publishing without one
  const visibility = options.visibility ?? (options.password !== undefined ? 'password' : undefined)

  return {
    ...(visibility ? { visibility } : {}),
    ...(options.password !== undefined ? { password: options.password } : {}),
    // --confirm-public is the older name of --confirm
    ...(options.confirm || options.confirmPublic ? { confirmPublic: true } : {}),
  }
}

const shareView = view(text.shareSchema, text.share)

const share = program.command('share').description('Publish an answer as a page on the site: create a private draft, let the user check it, then publish')

share
  .command('create')
  .description('Upload an answer as a private draft; prints the preview link that only the signed-in user can open')
  .requiredOption('--title <title>', 'page title, up to 200 characters')
  .requiredOption('--question <question>', "the user's question, up to 4000 characters")
  .requiredOption('--file <path>', 'the answer in Markdown, or - for stdin')
  .option('--dry-run', 'check the input and print what would be uploaded, without uploading')
  .action(
    run(async (options: { title: string; question: string; file: string; dryRun?: boolean }) => {
      const body = { ...(await shareContent(options)), sourceAgent: detectedAgent(), cliVersion: version }

      if (options.dryRun) return { data: dryRun('POST', SHARES, body, shownContent(body)) }

      // Never repeated: a repeat after a lost answer would leave a second draft
      const result = await request(SHARES, 'POST', body, true, { timeoutMs: 60_000, retry: false })

      hint(
        'Give the user previewUrl to check the draft. Publish only after the user agrees: share publish <id>',
        'Check the draft at the link above, then publish it with: share publish <id>'
      )

      return { data: result }
    }, orDryRun(shareView))
  )

share
  .command('publish')
  .description('Publish a draft: by default anyone with the link can open it, not search engines')
  .argument('<id>')
  .addOption(new Option('--visibility <mode>', 'unlisted (default), password or public').choices(['unlisted', 'password', 'public']))
  .option('--password <password>', 'at least 8 characters, chosen by the user; implies --visibility password')
  .option('--confirm', 'for --visibility public: the user agreed that search engines index the page; without it public is refused (exit 3)')
  .addOption(new Option('--confirm-public', 'the older name of --confirm').hideHelp())
  .action(
    run(
      async (id: string, options: AccessOptions) => ({
        data: await request(`${SHARES}/${shareId(id)}/publish`, 'POST', accessBody(options, `${cmd()} share publish ${shareId(id)} --visibility public`)),
      }),
      shareView
    )
  )

share
  .command('list')
  .description("The user's drafts and published pages")
  .action(
    run(
      // The service returns every page of the user at once: there is never a next one
      async () => ({ data: withNextPage(await request(SHARES)) }),
      view(text.shareListSchema, value => text.shareList(value, `No pages yet. Upload an answer with: ${cmd()} share create`))
    )
  )

share
  .command('get')
  .description('One page with its Markdown, for an update')
  .argument('<id>')
  .action(run(async (id: string) => ({ data: await request(`${SHARES}/${shareId(id)}`) }), view(text.sharePageSchema, text.sharePage)))

share
  .command('update')
  .description('Replace the content of a page; the address stays, no history is kept')
  .argument('<id>')
  .option('--title <title>', 'new title')
  .option('--question <question>', 'new question')
  .option('--file <path>', 'new answer in Markdown, or - for stdin')
  .option('--dry-run', 'check the input and print what would be sent, without changing the page')
  .action(
    run(async (id: string, options: { title?: string; question?: string; file?: string; dryRun?: boolean }) => {
      const path = `${SHARES}/${shareId(id)}`

      if (options.title === undefined && options.question === undefined && options.file === undefined)
        throw new UsageError('Pass --title, --question or --file')

      // An empty value is refused, not dropped silently
      const body = await shareContent(options)

      return { data: options.dryRun ? dryRun('PATCH', path, body, shownContent(body)) : await request(path, 'PATCH', body, true, { timeoutMs: 60_000 }) }
    }, orDryRun(shareView))
  )

share
  .command('visibility')
  .description('Change who can open a page: unlisted, password or public')
  .argument('<id>')
  .addArgument(new Argument('<mode>', 'unlisted, password or public').choices(['unlisted', 'password', 'public']))
  .option('--password <password>', 'a new password: at least 8 characters, chosen by the user')
  .option('--confirm', 'for public: the user agreed that search engines index the page; without it public is refused (exit 3)')
  .addOption(new Option('--confirm-public', 'the older name of --confirm').hideHelp())
  .action(
    run(
      async (id: string, mode: string, options: AccessOptions) => ({
        data: await request(
          `${SHARES}/${shareId(id)}/visibility`,
          'PATCH',
          accessBody({ ...options, visibility: mode }, `${cmd()} share visibility ${shareId(id)} public`)
        ),
      }),
      shareView
    )
  )

share
  .command('delete')
  .description('Delete a page: its address then answers that the author removed it. Needs --confirm: without it nothing is deleted (exit 3)')
  .argument('<id>')
  .option('--confirm', 'the user agreed to delete the page; a deleted page cannot be restored')
  .action(
    run(
      async (id: string, options: { confirm?: boolean }) => {
        const path = `${SHARES}/${shareId(id)}`

        if (!options.confirm)
          throw new ApiError(
            'Deleting a page cannot be undone, so it needs --confirm',
            EXIT.person,
            'confirmation_required',
            `Ask the user whether to delete the page ${id}; only after they agree, run ${cmd()} share delete ${id} --confirm`
          )

        return { data: await request(path, 'DELETE') }
      },
      (_, id: string) => `Deleted ${printable(id)}.`
    )
  )

program
  .command('request')
  .description('Make an authenticated GET request to a Knowledge API path, e.g. /api/knowledge/profile')
  .argument('<path>')
  .action(run(async (path: string) => ({ data: await request(path) })))

const skill = program
  .command('skill')
  .description('Print the agent skill that matches this CLI version')
  .option('--path', 'print the skill directory instead, for linking into an agent')
  .action(async (options: { path?: boolean }) => {
    process.stdout.write(options.path ? `${bundledSkill}/\n` : await readFile(join(bundledSkill, 'SKILL.md'), 'utf8'))
  })

skill
  .command('update')
  .description('Replace installed copies of the skill that are older than this CLI; a custom description is kept')
  .option('--force', 'also replace copies that were edited by hand')
  .action(
    run(
      async (options: { force?: boolean }) => ({ data: await updateSkills(Boolean(options.force)) }),
      view(text.skillUpdateSchema, value => text.skillUpdate(context, value))
    )
  )

const topicsFolder = join(packageRoot, 'skills', 'topics')

/** The topics of the skill this CLI ships, by name */
async function skillTopics(): Promise<Topic[]> {
  const files = (await readdir(topicsFolder)).filter(file => file.endsWith('.md')).sort()

  return Promise.all(files.map(async file => parseTopic(file, await readFile(join(topicsFolder, file), 'utf8'))))
}

const cliTopics = async () => (await skillTopics()).filter(topic => topic.surfaces.includes('cli'))

async function readTopic(name: string, lines?: string) {
  const topics = await cliTopics()
  const topic = topics.find(item => item.name === name.trim().toLowerCase())

  if (!topic) throw new UsageError(`Unknown topic "${name}". Topics: ${topics.map(item => item.name).join(', ')}`, `${cmd()} skill topics`)
  const range = lines === undefined ? null : parseLines(lines)

  if (lines !== undefined && !range) throw new UsageError('--lines takes <from>:<to>, for example 10:40, 10: or :40')
  const text = renderTopic(topic, 'cli')
  const part = sliceLines(text, range)

  if (!part) throw new UsageError(`The topic ${topic.name} has ${text.split('\n').length} lines`)

  return { name: topic.name, summary: topic.summary, lines: { from: part.from, to: part.to, total: part.total }, text: part.text }
}

skill
  .command('topics')
  .alias('list')
  .description('List the topics of the skill: the details of each kind of task, read one with skill read')
  .action(
    run(
      async () => ({ data: { topics: (await cliTopics()).map(topic => ({ name: topic.name, summary: topic.summary })) } }),
      view(text.skillTopicsSchema, value => text.skillTopics(context, value))
    )
  )

skill
  .command('read')
  .description('Read one topic of the skill, or the lines of it given by --lines')
  .argument('<topic>', 'name of the topic, from skill topics')
  .option('--lines <from:to>', 'only these lines, for example 10:40 (from skill search)')
  .action(
    run(async (name: string, options: { lines?: string }) => ({ data: await readTopic(name, options.lines) }), view(text.skillTopicSchema, text.skillTopic))
  )

skill
  .command('search')
  .description('Find the topics of the skill and their lines in which every word of the query starts a word; else the lines with the most of them')
  .argument('<words...>')
  .action(
    run(
      async (query: string[]) => {
        const topics = (await cliTopics()).map(topic => ({ name: topic.name, summary: topic.summary, text: renderTopic(topic, 'cli') }))
        const joined = query.join(' ').trim()

        if (!topicQueryWords(joined).length) throw new UsageError('skill search needs a word of two or more letters', `${cmd()} skill topics`)

        const found = searchTopics(topics, joined)

        return { data: { query: joined, ...found }, results: found.topics.length }
      },
      view(text.skillSearchSchema, value => text.skillSearch(context, value))
    )
  )

skill
  .command('personalize')
  .description(
    "Add the user's topics (ten words at most) to the description of the skill copy at --file: their interests, then topics from their reading once they agreed"
  )
  .requiredOption('--file <path>', 'SKILL.md of the loaded skill, or its folder')
  .addOption(
    new Option('--reading <answer>', 'agree or decline: whether topics from their reading go into the tail; remembered on this machine').choices([
      'agree',
      'decline',
    ])
  )
  .action(
    run(
      async (options: { file: string; reading?: string }) => ({ data: await personalizeSkill({ request, cmd }, options) }),
      view(text.personalizeSchema, text.personalize)
    )
  )

// Examples under --help of every command, from the same table as the manifest
for (const command of runnable(program)) {
  const meta = COMMAND_META.get(commandPath(command))
  const examples = meta?.examples ?? []
  const account = meta ? HELP_ACCOUNT.get(meta.signIn) : undefined

  if (account) command.addHelpText('after', `\n${account}`)

  if (examples.length) command.addHelpText('after', `\nExamples:\n${examples.map(example => `  $ giftsofprometheus ${example}`).join('\n')}`)
}

/** Whether the usage report is sent, and what turned it off */
function telemetryState() {
  const off = telemetryOffBy(process.env, process.argv.slice(2)) ?? (telemetryTarget(base) ? null : 'GIFTSOFPROMETHEUS_URL')

  return { on: off === null, ...(off ? { offBy: off } : {}) }
}

start()
