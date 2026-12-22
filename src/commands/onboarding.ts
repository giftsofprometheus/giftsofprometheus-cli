// onboarding: a starting profile from topics and judged talks

import { z } from 'zod'
import { type Command } from 'commander'
import { unlink } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import * as text from '../render.js'
import { type CommandContext, context } from '../context.js'
import { collect } from '../options.js'
import { printable } from '../render.js'
import { type ServiceRequest } from '../request.js'
import { view } from '../run.js'
import { onboardingDraft, readState, saveJson, stored } from '../state.js'
import { ApiError, base, checked, keepRaw, UsageError } from '../transport.js'

const TELEGRAM_CHANNEL = 'https://t.me/giftsofprometheus'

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

async function onboardingDeck(request: ServiceRequest, o: { interest: string[]; queryText?: string }) {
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
async function onboardingReact(request: ServiceRequest, answers: string[]) {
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

async function onboardingFinish(request: ServiceRequest, o: { queryText?: string }) {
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
function onboardingSaved(launcher: string, value: { mailings: z.infer<typeof text.mailingsSchema> | null }) {
  return [
    `Saved to your account. Recommendations: ${launcher} feed`,
    ...(value.mailings ? ['', text.mailings(value.mailings)] : []),
    '',
    `The weekly letter is a selection of new talks for the user's interests. Channels: ${launcher} mailings set digest on|off --channel email|agent, ${launcher} telegram connect.`,
    `Also: answers published as pages (${launcher} share), AI conference calendar ${base}/events, articles ${base}/articles, docs ${base}/docs, Telegram channel ${TELEGRAM_CHANNEL}.`,
  ].join('\n')
}

export function register(program: Command, { run, request, cmd }: CommandContext) {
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
        (options: { interest: string[]; queryText?: string }) => onboardingDeck(request, options),
        view(text.deckSchema, value => text.deck(context, value))
      )
    )

  onboarding
    .command('react')
    .description('Judge deck cards by number and get the recommendations they lead to; no account needed')
    .argument('<answers...>', 'card=like|dislike|skip, e.g. 1=like 3=dislike')
    .action(
      run(
        (answers: string[]) => onboardingReact(request, answers),
        view(text.previewSchema, value => text.preview(context, value))
      )
    )

  onboarding
    .command('finish')
    .description('Save the draft to the signed-in account')
    .option('--query-text <text>', 'replace the query text kept in the draft')
    .action(
      run(
        (options: { queryText?: string }) => onboardingFinish(request, options),
        view(z.object({ saved: z.literal(true), mailings: text.mailingsSchema.nullable() }), value => onboardingSaved(cmd(), value))
      )
    )
}
