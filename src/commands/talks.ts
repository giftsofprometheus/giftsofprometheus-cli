// talks: the catalog, one talk, its transcript, and what the user said about it

import { z } from 'zod'
import { Argument, type Command } from 'commander'
import * as text from '../render.js'
import { agentView } from '../agent-view.js'
import { type CommandContext, context } from '../context.js'
import { input, positiveArg, recIdArg, recIdOption } from '../options.js'
import { shellArg, shellQuote } from '../package.js'
import { withNextPage } from '../paging.js'
import { printable } from '../render.js'
import { withList } from '../request.js'
import { view } from '../run.js'
import { burst, burstHint, rememberSearch, repeatHint, stopSearching, withSearchFacts } from '../search-history.js'
import { stored } from '../state.js'
import { event, resolveTalk } from '../talk-events.js'
import { checked, keepRaw, UsageError } from '../transport.js'

const videoShape = z.object({ url: z.string().nullish(), availability: z.string().optional() }).loose()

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
function weakSearchHint(launcher: string, query: string, options: CatalogFilters, page: z.infer<typeof weakPage>, signedIn: boolean): string | null {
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
    ? `${found}shorter queries from these words: ${alternatives.map(a => `${shellQuote(printable(a.q))} (${a.total})`).join(', ')}; run ${launcher} ${search(printable(alternatives[0]?.q ?? ''))}`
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
    ? `a task or a question is searched in the transcripts: ${launcher} ask --q '<in the user language>' -- '<the core in English>'`
    : 'a task or a question is searched in the transcripts (ask), which needs sign-in: tell the user in one line and offer it; do not start login without their agreement'

  const editor = signedIn
    ? `${launcher} suggest --query ${shellQuote(printable(query).slice(0, 200))} -- '<the request in the user words>'`
    : 'suggest, which needs sign-in'

  return `Next: ${shorten}. Then, ${transcripts}. Last, if the catalog lacks the topic, offer to send it to the editor (${editor}) and send only the text the user agreed to.`
}

const reactionTypes = { like: 'like', dislike: 'dislike', 'not-interested': 'not_interested', clear: 'clear_reaction' } as const

export function register(program: Command, { run, request, hint, cmd, jsonMode }: CommandContext) {
  const talks = program.command('talks').description('Browse talks')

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

        if (stopSearching(seen)) hint(repeatHint(cmd(), seen, signedIn), null)
        else {
          if (burst(seen)) hint(burstHint(seen), null)
          const advice = page.success ? weakSearchHint(cmd(), query, options, page.data, signedIn) : null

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

  talks
    .command('get')
    .description('Show one talk: summary, speakers, topics and links')
    .argument('<slug-or-id>')
    .action(
      run(
        async (id: string) => {
          const talk = await resolveTalk(request, id)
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
          const talk = await resolveTalk(request, id)

          const raw = await withList(hint, options.recId, list =>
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
          const talk = await resolveTalk(request, id)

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

          return { data: await event({ request, hint }, id, reactionTypes[type], options.recId) }
        },
        (_, id: string, reaction: string) =>
          reaction === 'clear' ? `Cleared the reaction to ${printable(id)}.` : `Recorded: ${printable(reaction)} for ${printable(id)}.`
      )
    )
}
