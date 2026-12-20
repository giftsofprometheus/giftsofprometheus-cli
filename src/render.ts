// Text a person reads in a terminal. With --json the CLI prints the service's JSON instead; that output is the agents' contract
import { z } from 'zod'
import { detectAgent } from './output.js'

// Server text reaches a terminal: remove control characters so a response cannot inject ANSI or OSC escape sequences
// oxlint-disable-next-line no-control-regex -- matching control characters is the purpose of this function
export const printable = (value: string) => value.replace(/[\u0000-\u001f\u007f-\u009f]/g, '')

/** Multi-line text such as Markdown: line breaks and tabs stay, other control characters go */
// oxlint-disable-next-line no-control-regex -- control characters are what this removes, keeping only the line break and the tab
export const printableLines = (value: string) => value.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, '')

/** Like printable, but keeps line breaks: talk summaries are Markdown paragraphs and lists */
const clean = (value: string) =>
  value
    .split(/\r?\n/)
    .map(line => printable(line).replace(/\*\*(.+?)\*\*/g, (_, inner: string) => bold(inner)))
    .join('\n')

// Colour is for a person: not in a pipe, not under an agent, never with NO_COLOR
const color = Boolean(process.stdout.isTTY) && !process.env.NO_COLOR && process.env.TERM !== 'dumb' && !detectAgent(process.env).agent

const style = (code: string) => (text: string) => (color ? `\u001b[${code}m${text}\u001b[0m` : text)

export const bold = style('1')

export const dim = style('2')

/** 75 s → 1:15, 3725 s → 1:02:05 */
export function clock(ms: number) {
  const total = Math.max(0, Math.floor(ms / 1000))
  const [h, m, s] = [Math.floor(total / 3600), Math.floor((total % 3600) / 60), total % 60]
  const two = (n: number) => String(n).padStart(2, '0')

  return h ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`
}

const minutes = (ms: number) => `${Math.max(1, Math.round(ms / 60_000))} min`

const days = (seconds: number) => {
  const n = Math.round(seconds / 86_400)

  return n >= 1 ? `${n} day${n === 1 ? '' : 's'}` : `${Math.max(1, Math.round(seconds / 3600))} h`
}

const speaker = z.object({ name: z.string(), organization: z.string().nullish(), jobTitle: z.string().nullish() })

export const talkSchema = z.object({
  slug: z.string(),
  title: z.string(),
  description: z.string().nullish(),
  speakers: z.array(speaker).default([]),
  topics: z.array(z.object({ title: z.string() })).default([]),
  event: z.object({ name: z.string() }).nullish(),
  durationMs: z.number().nullish(),
  publication: z.object({ url: z.string().nullish(), availability: z.string().optional() }).nullish(),
  reason: z.string().nullish(),
  bookmarked: z.boolean().nullish(),
  // The site page of the talk from the service, with the recId of the list when it has one; an older service sends none
  url: z.string().nullish(),
})

type Talk = z.infer<typeof talkSchema>

type Context = { launcher: string; base: string }

/** The page the service names; without it (an older service) the CLI builds the address from the slug */
const talkUrl = (context: Context, talk: Pick<Talk, 'slug' | 'url'>) =>
  talk.url ? printable(talk.url) : `${context.base}/talks/${encodeURIComponent(talk.slug)}`

const people = (talk: Talk) => talk.speakers.map(s => (s.organization ? `${s.name} (${s.organization})` : s.name)).join(', ')

const meta = (talk: Talk) => [people(talk), talk.event?.name, talk.durationMs ? minutes(talk.durationMs) : null].filter(Boolean).join(' · ')

/** The first paragraph of the summary is its TL;DR sentence */
const tldr = (talk: Talk) => talk.description?.split(/\n\s*\n/)[0]?.trim() ?? ''

function card(context: Context, talk: Talk, n: number) {
  const lines = [`${dim(`${n}.`)} ${bold(printable(talk.title))}${talk.bookmarked ? dim('  ★ saved') : ''}`]
  const details = meta(talk)

  if (details) lines.push(`   ${dim(printable(details))}`)

  if (tldr(talk)) lines.push(`   ${printable(tldr(talk))}`)

  if (talk.reason) lines.push(`   ${dim('Why:')} ${printable(talk.reason)}`)
  lines.push(`   ${dim(talkUrl(context, talk))}`)

  return lines.join('\n')
}

const cards = (context: Context, items: Talk[]) => items.map((talk, i) => card(context, talk, i + 1)).join('\n\n')

const recId = z.uuid().optional()

/** A list with a recId attributes what the user opens or saves from it to that list */
const opened = (context: Context, id: string | undefined) =>
  id ? [`open one: ${context.launcher} talks content <slug> --rec-id ${id}`, `save one: ${context.launcher} favorites add <slug> --rec-id ${id}`] : []

const entity = z.object({
  slug: z.string(),
  name: z.string(),
  talks: z.number(),
  url: z.string(),
  // A conference without talks: its start; a speaker without talks: the conference of the calendar they speak at
  date: z.string().nullish(),
  event: z.string().nullish(),
})

/** What a match has: its talks, or the conference a speaker speaks at, or the date of a conference */
function matchMeta(hit: z.infer<typeof entity>) {
  if (hit.talks) return `· ${hit.talks} talk${hit.talks === 1 ? '' : 's'}`

  if (hit.event) return `· speaker at ${printable(hit.event)}`

  if (!hit.date) return '· no talks yet'

  const day = printable(hit.date.slice(0, 10))

  return Date.parse(hit.date) < Date.now() ? `· took place ${day}, no talks yet` : `· ${day}`
}

const entities = z.array(entity).default([])

/** Organizers, conferences, speakers and topics whose names a search named (page 1 of `talks search`) */
const matchesSchema = z.object({ organizers: entities, events: entities, speakers: entities, topics: entities })

export const pageSchema = z.object({
  items: z.array(talkSchema),
  page: z.number(),
  totalPages: z.number(),
  total: z.number().optional(),
  recId,
  matches: matchesSchema.optional(),
  alternatives: z.array(z.object({ q: z.string(), total: z.number() })).optional(),
})

/** Kinds of a match: heading and the `talks list` option that lists its talks (a speaker has a page only) */
const MATCH_KINDS = [
  ['organizers', 'Organizers', 'organizer'],
  ['events', 'Conferences', 'event'],
  ['speakers', 'Speakers', null],
  ['topics', 'Topics', 'topic'],
] as const

function matchLines(context: Context, matches: z.infer<typeof matchesSchema> | undefined) {
  const groups = MATCH_KINDS.flatMap(([kind, heading, option]) => {
    const hits = matches?.[kind] ?? []

    return hits.length
      ? [
          bold(heading),
          ...hits.map(hit =>
            [
              // A conference or a speaker of the event calendar has a page before any talk is published
              `  ${printable(hit.name)} ${dim(matchMeta(hit))}`,
              `    ${dim(option && hit.talks ? `${context.launcher} talks list --${option} ${printable(hit.slug)}` : printable(hit.url))}`,
            ].join('\n')
          ),
        ]
      : []
  })

  return groups.length ? [dim('Matches by name'), ...groups, ''] : []
}

/** A page of talks with a hint for the next one; `next` builds the command for a page number */
/** The shorter queries of a weak search (`alternatives`), each as the command that runs it */
function shorterLines(context: Context, alternatives: z.infer<typeof pageSchema>['alternatives'], search: ((q: string) => string) | undefined) {
  if (!alternatives?.length || !search) return []

  return ['Shorter queries from these words:', ...alternatives.map(a => `  ${context.launcher} ${search(printable(a.q))}  ${dim(`(${a.total} talks)`)}`)]
}

export function talkPage(context: Context, value: z.infer<typeof pageSchema>, next: (page: number) => string, empty: string, search?: (q: string) => string) {
  const matches = matchLines(context, value.matches)
  const shorter = shorterLines(context, value.alternatives, search)

  if (!value.items.length) return [...matches, empty, ...(shorter.length ? ['', ...shorter] : [])].join('\n')
  const footer = [`Page ${value.page} of ${value.totalPages}${value.total === undefined ? '' : ` · ${value.total} talks`}`]

  if (value.page < value.totalPages) footer.push(`next: ${context.launcher} ${next(value.page + 1)}`)

  return [
    ...matches,
    cards(context, value.items),
    '',
    dim(footer.join(' · ')),
    ...opened(context, value.recId).map(dim),
    ...(shorter.length ? ['', ...shorter] : []),
  ].join('\n')
}

export const listSchema = z.object({ items: z.array(talkSchema), recId })

export function talkList(context: Context, value: z.infer<typeof listSchema>, empty: string) {
  return value.items.length ? [cards(context, value.items), '', ...opened(context, value.recId).map(dim)].join('\n').trimEnd() : empty
}

export function talkDetails(context: Context, talk: Talk) {
  const lines = [bold(printable(talk.title))]

  const details = [talk.event?.name, talk.durationMs ? minutes(talk.durationMs) : null].filter(Boolean).join(' · ')

  if (details) lines.push(dim(printable(details)))

  for (const s of talk.speakers) lines.push(dim(printable([s.name, s.jobTitle, s.organization || 'company not listed'].filter(Boolean).join(', '))))

  if (talk.topics.length) lines.push(dim(`Topics: ${printable(talk.topics.map(t => t.title).join(', '))}`))

  if (talk.description) lines.push('', clean(talk.description))
  lines.push('', `${dim('Page:')}  ${talkUrl(context, talk)}`)

  // A video that no longer plays is not offered, as in JSON
  if (talk.publication?.url && talk.publication.availability !== 'unavailable') lines.push(`${dim('Video:')} ${printable(talk.publication.url)}`)

  return lines.join('\n')
}

const chapter = z.object({ title: z.string(), startMs: z.number() })

const contentBase = z.object({ title: z.string(), speakers: z.array(speaker).default([]), chapters: z.array(chapter).default([]) })

export const contentSchema = contentBase.extend({ transcript: z.array(z.object({ startMs: z.number(), text: z.string() })) })

export const outlineSchema = contentBase.extend({ transcriptSegments: z.number() })

/** Transcript lines with a heading where each chapter starts; an outline lists the chapters only */
export function transcript(value: z.infer<typeof contentSchema> | z.infer<typeof outlineSchema>) {
  const lines = [bold(printable(value.title))]
  const names = value.speakers.map(s => [s.name, s.jobTitle, s.organization || 'company not listed'].filter(Boolean).join(', '))

  if (names.length) lines.push(dim(printable(names.join('; '))))

  if (!('transcript' in value)) {
    lines.push('', ...value.chapters.map(c => `${dim(clock(c.startMs).padStart(8))}  ${printable(c.title)}`))
    lines.push('', dim(`${value.transcriptSegments} transcript segments`))

    return lines.join('\n')
  }

  const chapters = [...value.chapters].sort((a, b) => a.startMs - b.startMs)
  let next = 0

  for (const segment of value.transcript) {
    let heading: z.infer<typeof chapter> | undefined

    while (next < chapters.length && (chapters[next]?.startMs ?? Infinity) <= segment.startMs) heading = chapters[next++]

    if (heading) lines.push('', bold(`## ${printable(heading.title)}`))
    lines.push(`${dim(`[${clock(segment.startMs)}]`)} ${printable(segment.text)}`)
  }

  if (!value.transcript.length) lines.push('', 'No transcript segments in this range.')

  return lines.join('\n')
}

export const passagesSchema = z.object({
  recId,
  items: z.array(
    z.object({
      talk: talkSchema,
      passages: z.array(z.object({ startMs: z.number(), chapter: z.string().nullish(), text: z.string(), url: z.string() })),
    })
  ),
})

export function passages(context: Context, value: z.infer<typeof passagesSchema>) {
  if (!value.items.length) return 'No passages found.'

  return value.items
    .map((item, i) => {
      const lines = [`${dim(`${i + 1}.`)} ${bold(printable(item.talk.title))}`]

      if (meta(item.talk)) lines.push(`   ${dim(printable(meta(item.talk)))}`)
      lines.push(`   ${dim(talkUrl(context, item.talk))}`)

      for (const passage of item.passages) {
        lines.push('', `   ${dim(`[${clock(passage.startMs)}]${passage.chapter ? ` ${printable(passage.chapter)}` : ''}`)}`)
        lines.push(`   ${printable(passage.text)}`)
        lines.push(`   ${dim(printable(passage.url))}`)
      }

      return lines.join('\n')
    })
    .concat(value.recId ? [opened(context, value.recId).map(dim).join('\n')] : [])
    .join('\n\n')
}

const topicSchema = z.object({ slug: z.string(), title: z.string(), section: z.string().nullable() })

export const topicsSchema = z.object({ topics: z.array(topicSchema) })

/** Sections first, each followed by its subtopics */
export function topicTree(value: z.infer<typeof topicsSchema>) {
  const sections = value.topics.filter(t => !t.section)
  const orphans = value.topics.filter(t => t.section && !sections.some(s => s.slug === t.section))
  const row = (t: z.infer<typeof topicSchema>, indent: string) => `${indent}${printable(t.title)}  ${dim(printable(t.slug))}`
  const lines = []

  for (const section of sections) {
    lines.push(bold(row(section, '')))

    for (const topic of value.topics.filter(t => t.section === section.slug)) lines.push(row(topic, '  '))
    lines.push('')
  }

  lines.push(...orphans.map(t => row(t, '')))

  return lines.join('\n').trimEnd()
}

export const profileSchema = z.object({
  interests: z.array(z.object({ topic: z.string().optional(), level: z.enum(['high', 'interested', 'not_interested']) })),
  inferredInterests: z.array(z.object({ topic: z.string(), basis: z.object({ talks: z.number(), episodes: z.number() }) })).default([]),
  queryText: z.string(),
  topics: z.array(topicSchema).default([]),
})

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

const levelNames = { high: 'Very interested', interested: 'Interested', not_interested: 'Not interested' } as const

export function profile(value: z.infer<typeof profileSchema>) {
  const titles = new Map(value.topics.map(t => [t.slug, t.title]))
  const lines = [`${bold('Current task:')} ${value.queryText.trim() ? printable(value.queryText) : dim('not set')}`]

  for (const level of ['high', 'interested', 'not_interested'] as const) {
    const topics = value.interests.flatMap(i => (i.level === level && i.topic ? [printable(titles.get(i.topic) ?? i.topic)] : []))

    if (topics.length) lines.push('', bold(`${levelNames[level]}:`), ...topics.map(t => `  ${t}`))
  }

  if (!value.interests.length) lines.push('', dim('No interests yet. Set them with: profile update --interest <topic>=interested'))

  if (value.inferredInterests.length) {
    lines.push(
      '',
      bold('From your activity (not saved):'),
      ...value.inferredInterests.map(i => {
        const basis = i.basis.talks ? plural(i.basis.talks, 'talk') : plural(i.basis.episodes, 'search session')

        return `  ${printable(titles.get(i.topic) ?? i.topic)} ${dim(`— ${basis}`)}`
      })
    )
  }

  return lines.join('\n')
}

export const doctorSchema = z.object({
  base: z.string(),
  reachable: z.boolean(),
  authenticated: z.boolean(),
  configPath: z.string(),
  update: z.object({ installed: z.boolean(), current: z.string(), latest: z.string().nullable(), available: z.boolean(), command: z.string() }),
  skills: z.array(z.object({ path: z.string(), status: z.string(), version: z.string().nullable() })),
  nextStep: z.string().nullable(),
  output: z.object({ mode: z.string(), reason: z.string(), agent: z.string().nullable(), detail: z.string() }).optional(),
  telemetry: z.object({ on: z.boolean(), offBy: z.string().optional() }).optional(),
})

export function doctor(context: Context, value: z.infer<typeof doctorSchema>) {
  // ok, a problem, or plain information
  const row = (state: boolean | null, label: string, detail: string) => `${state === null ? '  ' : state ? 'ok' : '!!'}  ${label.padEnd(8)}${detail}`
  const cli = value.update.available ? `${value.update.current}; ${value.update.latest} is available: ${value.update.command}` : value.update.current

  const lines = [
    row(value.reachable, 'Service', `${value.base}${value.reachable ? '' : ' is unreachable'}`),
    row(value.authenticated, 'Account', value.authenticated ? 'signed in' : 'not signed in'),
    row(null, 'Session', value.configPath),
    row(!value.update.available, 'CLI', cli),
    ...(value.output ? [row(null, 'Output', `${printable(value.output.mode)} (${printable(value.output.detail)})`)] : []),
    ...(value.telemetry
      ? [row(null, 'Reports', value.telemetry.on ? 'usage report after each command is on' : `usage report is off (${printable(value.telemetry.offBy ?? '')})`)]
      : []),
  ]

  if (!value.skills.length) lines.push(row(null, 'Skill', 'not installed in any agent'))

  for (const skill of value.skills) lines.push(row(skill.status !== 'outdated', 'Skill', `${skill.path}: ${skill.status}`))

  // The JSON names the installed command; a person gets the one that ran the CLI
  if (value.nextStep) lines.push('', `Next: ${value.reachable && !value.authenticated ? `run ${context.launcher} login` : value.nextStep}`)

  return lines.join('\n')
}

export const loginPromptSchema = z.object({
  verificationUrl: z.string(),
  userCode: z.string(),
  expiresIn: z.number(),
  nextStep: z.string().optional(),
  message: z.string().optional(),
})

export function loginPrompt(context: Context, value: z.infer<typeof loginPromptSchema>) {
  return [
    ...(value.message ? [printable(value.message)] : []),
    `Open ${value.verificationUrl}`,
    `and confirm the code ${bold(value.userCode)} within ${Math.ceil(value.expiresIn / 60)} min.`,
    value.nextStep ? `Next: ${printable(value.nextStep)}` : `Then run: ${context.launcher} login --wait`,
  ].join('\n')
}

/** A wait for a person that ran out of time (exit 4), or a pending request without a form of its own */
export const pendingSchema = z.object({
  status: z.literal('pending'),
  url: z.string().nullable(),
  code: z.string().nullable(),
  expiresAt: z.string().nullable(),
  nextStep: z.string(),
})

export function pending(value: z.infer<typeof pendingSchema>) {
  return [
    'Still waiting for the confirmation.',
    ...(value.url ? [`Link: ${printable(value.url)}`] : []),
    ...(value.code ? [`Code: ${bold(printable(value.code))}`] : []),
    `Next: ${printable(value.nextStep)}`,
  ].join('\n')
}

export const signedInSchema = z.object({ signedIn: z.literal(true), expiresIn: z.number().optional() })

export function signedIn(value: z.infer<typeof signedInSchema>) {
  return `Signed in.${value.expiresIn ? ` The session lasts ${days(value.expiresIn)}.` : ''}`
}

export const accountSchema = z.object({ email: z.string() })

export const account = (value: z.infer<typeof accountSchema>) => `Signed in as ${bold(printable(value.email))}`

// Onboarding cards are already shortened by the CLI: names and titles as strings, the summary's first paragraph
const briefSchema = z.object({
  slug: z.string(),
  title: z.string(),
  summary: z.string().nullable(),
  speakers: z.array(z.string()),
  event: z.string().nullable(),
  reason: z.string().optional(),
  url: z.string().optional(),
})

const fromBrief = (t: z.infer<typeof briefSchema>): Talk => ({
  slug: t.slug,
  title: t.title,
  description: t.summary,
  speakers: t.speakers.map(name => ({ name })),
  topics: [],
  event: t.event ? { name: t.event } : null,
  reason: t.reason,
  url: t.url,
})

export const deckSchema = z.object({ deck: z.array(briefSchema.extend({ n: z.number() })) })

export function deck(context: Context, value: z.infer<typeof deckSchema>) {
  if (!value.deck.length) return 'No talks for these topics. Try other topics.'

  return `${value.deck.map(t => card(context, fromBrief(t), t.n)).join('\n\n')}\n\n${dim(`Judge the talks by number: ${context.launcher} onboarding react 1=like 2=dislike`)}`
}

export const previewSchema = z.object({
  preview: z.array(briefSchema),
  answered: z.array(z.object({ n: z.number(), reaction: z.string().optional() })),
  unanswered: z.array(z.number()),
})

export function preview(context: Context, value: z.infer<typeof previewSchema>) {
  const lines = [
    bold('Recommendations for these answers:'),
    '',
    value.preview.length ? cards(context, value.preview.map(fromBrief)) : 'None yet: like a few more talks.',
    '',
  ]

  if (value.unanswered.length) lines.push(dim(`Not judged yet: ${value.unanswered.join(', ')}`))
  lines.push(dim(`Save to the account: ${context.launcher} onboarding finish`))

  return lines.join('\n')
}

export const skillTopicsSchema = z.object({ topics: z.array(z.object({ name: z.string(), summary: z.string() })) })

export function skillTopics(context: Context, value: z.infer<typeof skillTopicsSchema>) {
  const width = Math.max(0, ...value.topics.map(topic => topic.name.length))

  return [...value.topics.map(topic => `${topic.name.padEnd(width)}  ${topic.summary}`), '', `Read one: ${context.launcher} skill read <topic>`].join('\n')
}

export const skillTopicSchema = z.object({ text: z.string() })

export const skillTopic = (value: z.infer<typeof skillTopicSchema>) => value.text

export const skillSearchSchema = z.object({
  query: z.string(),
  partial: z.boolean(),
  topics: z.array(z.object({ name: z.string(), summary: z.string(), lines: z.array(z.object({ line: z.number(), text: z.string() })) })),
})

export function skillSearch(context: Context, value: z.infer<typeof skillSearchSchema>) {
  if (!value.topics.length) return `No topic mentions "${printable(value.query)}". List them: ${context.launcher} skill topics`

  const found = value.topics.map(topic => [`${topic.name}: ${topic.summary}`, ...topic.lines.map(line => `  ${line.line}: ${line.text}`)].join('\n'))

  const head = value.partial ? `No line holds every word of "${printable(value.query)}"; the lines with the most of them:\n\n` : ''

  return `${head}${found.join('\n\n')}\n\nRead one: ${context.launcher} skill read <topic> [--lines <from>:<to>]`
}

export const skillUpdateSchema = z.object({
  version: z.string(),
  updated: z.array(z.object({ path: z.string(), from: z.string().nullable() })),
  unchanged: z.array(z.object({ path: z.string(), status: z.string() })),
})

export function skillUpdate(context: Context, value: z.infer<typeof skillUpdateSchema>) {
  const lines = value.updated.map(s => `Updated ${s.path}${s.from ? ` from ${s.from}` : ''} to ${value.version}`)

  for (const s of value.unchanged)
    lines.push(
      s.status === 'modified'
        ? `Kept ${s.path}: edited by hand; replace it with ${context.launcher} skill update --force`
        : `Kept ${s.path}: ${s.status === 'linked' ? 'linked to this CLI' : 'already current'}`
    )

  return lines.length ? lines.join('\n') : 'No installed copies of the skill found.'
}

export const personalizeSchema = z.object({
  personalized: z.boolean(),
  changed: z.boolean().optional(),
  path: z.string(),
  topics: z.array(z.string()),
  source: z.enum(['explicit', 'inferred', 'mixed']).optional(),
  reading: z.enum(['agreed', 'declined', 'unasked']).optional(),
  suggested: z.array(z.string()).optional(),
  reason: z.string().optional(),
  command: z.string().optional(),
})

export function personalize(value: z.infer<typeof personalizeSchema>) {
  if (!value.personalized) return `Could not write ${value.path}: ${printable(value.reason ?? '')}\nRun in your terminal: ${value.command ?? ''}`
  const topics = value.topics.map(printable).join(', ')
  const from = value.source === 'inferred' ? ' (from your activity)' : value.source === 'mixed' ? ' (from your interests and activity)' : ''

  const result = !value.topics.length
    ? value.changed
      ? `Removed the personal topics from ${value.path}`
      : `No topics for ${value.path} yet`
    : value.changed
      ? `Added your topics${from} to ${value.path}: ${topics}`
      : `${value.path} already lists your topics${from}: ${topics}`

  const offer = value.suggested?.length
    ? `\nFrom your activity it would also add: ${value.suggested.map(printable).join(', ')}. Add them with --reading agree, or keep them out with --reading decline.`
    : ''

  return result + offer
}

const shareWarningSchema = z.object({ kind: z.string(), excerpt: z.string() })

export const shareSchema = z.object({
  id: z.string(),
  url: z.string(),
  status: z.string(),
  visibility: z.string(),
  hasPassword: z.boolean(),
  title: z.string(),
  talks: z.number(),
  warnings: z.array(shareWarningSchema),
  updatedAt: z.string(),
  expiresAt: z.string().optional(),
})

export const shareListSchema = z.object({ items: z.array(shareSchema) })

const WARNING_KINDS = new Map([
  ['email', 'email'],
  ['internal_host', 'internal host'],
  ['local_path', 'local path'],
  ['token', 'possible token'],
  ['unknown_talk', 'talk not in the catalog'],
  ['show_me_removed', 'removed from show-me'],
])

const ACCESS = new Map([
  ['unlisted', 'anyone with the link'],
  ['password', 'link and password'],
  ['public', 'public, indexed by search engines'],
])

/** One shared answer: where it is, who can open it and what the upload check found */
export function share(value: z.infer<typeof shareSchema>) {
  const lines = [
    `${bold(printable(value.title))}`,
    `${value.status === 'draft' ? 'Draft (only you can open it)' : `Published, ${ACCESS.get(value.visibility) ?? printable(value.visibility)}`}: ${printable(value.url)}`,
  ]

  if (value.expiresAt) lines.push(dim(`Deleted on ${printable(value.expiresAt.slice(0, 10))} unless published`))

  if (value.talks) lines.push(dim(`Cites ${value.talks} catalog talk${value.talks === 1 ? '' : 's'}`))

  if (value.warnings.length) {
    lines.push('', value.status === 'draft' ? 'Check before publishing:' : 'The upload check found:')

    for (const warning of value.warnings) lines.push(`  ${WARNING_KINDS.get(warning.kind) ?? printable(warning.kind)}: ${printable(warning.excerpt)}`)
  }

  return lines.join('\n')
}

export const sharePageSchema = shareSchema.extend({ question: z.string(), markdown: z.string() })

/** One page with its question and Markdown, as `share update` takes them back */
export function sharePage(value: z.infer<typeof sharePageSchema>) {
  return [share(value), '', `${bold('Question:')} ${printable(value.question)}`, '', printableLines(value.markdown)].join('\n')
}

export function shareList(value: z.infer<typeof shareListSchema>, empty: string) {
  if (!value.items.length) return empty

  return value.items
    .map(
      item =>
        `${bold(printable(item.title))}\n  ${item.status === 'draft' ? 'draft' : printable(item.visibility)} · ${printable(item.url)} · ${printable(item.updatedAt.slice(0, 10))}`
    )
    .join('\n')
}

const inboxMessageSchema = z.object({
  id: z.string(),
  mailing: z.enum(['digest', 'updates']),
  title: z.string(),
  body: z.string(),
  sentAt: z.string(),
})

const subscribedSchema = z.object({ digest: z.boolean(), updates: z.boolean() })

export const inboxSchema = z.object({
  note: z.string(),
  subscribed: subscribedSchema,
  messages: z.array(inboxMessageSchema),
  remaining: z.number(),
  recent: z.array(inboxMessageSchema).default([]),
})

const mailingNames = { digest: 'Weekly letter', updates: 'Project news' } as const

const inboxMessage = (message: z.infer<typeof inboxMessageSchema>) =>
  [
    `${bold(printable(message.title))} ${dim(`— ${mailingNames[message.mailing]}, ${printable(message.sentAt.slice(0, 10))}`)}`,
    printableLines(message.body),
  ].join('\n')

export function inbox(value: z.infer<typeof inboxSchema>) {
  const off = !value.subscribed.digest && !value.subscribed.updates
  const lines = [dim(printable(value.note))]

  if (value.messages.length) lines.push('', ...value.messages.flatMap(message => [inboxMessage(message), '']))
  else lines.push('', off ? 'The inbox is off. Turn it on with: inbox subscribe' : 'No unread messages.')

  if (value.remaining) lines.push(dim(`${value.remaining} more unread: run inbox again.`))

  if (value.recent.length) lines.push('', bold('Read before:'), '', ...value.recent.flatMap(message => [inboxMessage(message), '']))

  return lines.join('\n').trimEnd()
}

export const subscriptionSchema = z.object({ subscribed: subscribedSchema })

export const subscription = (value: z.infer<typeof subscriptionSchema>) =>
  `Agent inbox: project news ${value.subscribed.updates ? 'on' : 'off'}, weekly letter ${value.subscribed.digest ? 'on' : 'off'}.`

export const telegramSchema = z.object({
  linked: z.object({ username: z.string().nullable(), mailings: subscribedSchema }).nullable(),
  link: z.object({ url: z.string(), expiresAt: z.string() }).nullable(),
})

export const suggestedSchema = z.object({ id: z.number() })

export function suggested(value: z.infer<typeof suggestedSchema>) {
  return `Sent to the editor (request ${value.id}). The editor reads every request personally; an answer, if any, comes by email.`
}

export function telegram(value: z.infer<typeof telegramSchema>) {
  if (value.linked) {
    const who = value.linked.username ? ` as @${printable(value.linked.username)}` : ''

    return `Telegram is linked${who}: project news ${value.linked.mailings.updates ? 'on' : 'off'}, weekly letter ${value.linked.mailings.digest ? 'on' : 'off'}. Unlink on https://giftsofprometheus.com/account or in the bot.`
  }

  if (!value.link) return 'Telegram is not linked.'

  return `Open this link in Telegram and press Start (it works once, for 15 minutes):\n${printable(value.link.url)}\nLinking turns on project news and the weekly letter in Telegram.`
}

const onOff = (switches: z.infer<typeof subscribedSchema>) => `weekly letter ${switches.digest ? 'on' : 'off'}, project news ${switches.updates ? 'on' : 'off'}`

export const mailingsSchema = z.object({
  email: subscribedSchema,
  agent: subscribedSchema,
  telegram: z.union([z.null(), z.object({ linked: z.literal(false) }), z.object({ linked: z.literal(true), mailings: subscribedSchema })]),
})

/** Every channel of the mailings; Telegram only when the service has it */
export function mailings(value: z.infer<typeof mailingsSchema>) {
  const lines = [`Email: ${onOff(value.email)}.`, `Agent inbox: ${onOff(value.agent)}.`]

  if (value.telegram?.linked) lines.push(`Telegram: ${onOff(value.telegram.mailings)}.`)
  else if (value.telegram) lines.push('Telegram: not linked (telegram connect).')

  return lines.join('\n')
}

export const mailingSetSchema = z.object({ channel: z.enum(['email', 'agent']), subscribed: subscribedSchema })

export const mailingSet = (value: z.infer<typeof mailingSetSchema>) => `${value.channel === 'email' ? 'Email' : 'Agent inbox'}: ${onOff(value.subscribed)}.`
