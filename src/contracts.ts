// The answers of the service, each described once. Commands check them and `render.ts` takes its types from here.
//
// Two readers of one answer share a schema only when they need the same of it. A command refuses an answer that breaks its
// schema, so it asks for no more than it uses; a renderer that cannot read an answer prints its JSON. Where the two differ,
// the smaller schema is next to the full one and says what it is for. Every field a service may lack has a fallback, and
// a field that is not named here still reaches the JSON.

import { z } from 'zod'

// ── talks ──

const speakerName = z.object({ name: z.string() })

const speaker = speakerName.extend({ organization: z.string().nullish(), jobTitle: z.string().nullish() })

/** The video of a talk */
export const publicationSchema = z.object({ url: z.string().nullish(), availability: z.string().optional() })

const topicTitles = z.array(z.object({ title: z.string() })).default([])

const eventName = z.object({ name: z.string() }).nullish()

export const talkSchema = z.object({
  slug: z.string(),
  title: z.string(),
  description: z.string().nullish(),
  speakers: z.array(speaker).default([]),
  topics: topicTitles,
  event: eventName,
  durationMs: z.number().nullish(),
  publication: publicationSchema.nullish(),
  reason: z.string().nullish(),
  bookmarked: z.boolean().nullish(),
  // The site page of the talk from the service, with the recId of the list when it has one; an older service sends none
  url: z.string().nullish(),
})

/** A talk as a command needs it, to name it in the next call */
export const talkRef = z.object({ id: z.number(), slug: z.string() }).loose()

const recId = z.uuid()

/** Any answer that is a list the service recorded */
export const recordedList = z.object({ recId })

const entity = z.object({
  slug: z.string(),
  name: z.string(),
  talks: z.number(),
  url: z.string(),
  // A conference without talks: its start; a speaker without talks: the conference of the calendar they speak at
  date: z.string().nullish(),
  event: z.string().nullish(),
})

export type Entity = z.infer<typeof entity>

const entities = z.array(entity).default([])

/** Shorter queries of the words of a weak search */
const alternatives = z.array(z.object({ q: z.string(), total: z.number() })).optional()

export const pageSchema = z.object({
  items: z.array(talkSchema),
  page: z.number(),
  totalPages: z.number(),
  total: z.number().optional(),
  recId: recId.optional(),
  /** Organizers, conferences, speakers and topics whose names a search named (page 1 of `talks search`) */
  matches: z.object({ organizers: entities, events: entities, speakers: entities, topics: entities }).optional(),
  alternatives,
})

/** Where a page stands among the others, for the next one: only whole numbers name a page */
export const pagePosition = z.object({ page: z.number().int().min(1), totalPages: z.number().int().min(0) })

/**
 * What the hint after a weak search needs of the page: its talks are not read, so one the CLI cannot read costs no hint.
 * The service counts the words and says whether the page is weak (`queryWords`, `weak`); an older one sends neither and no
 * `alternatives`, and the hint then estimates the words itself
 */
export const searchPage = z.object({
  items: z.array(z.unknown()),
  total: z.number(),
  page: z.number(),
  queryWords: z.number().optional(),
  weak: z.boolean().optional(),
  alternatives,
  // Names of organizers, conferences, speakers or topics that matched: their talks are listed by the filter, not by the words
  matches: z.record(z.string(), z.array(z.unknown())).optional(),
})

export const listSchema = z.object({ items: z.array(talkSchema), recId: recId.optional() })

/** The list of similar talks as the command needs it, for the hint with its recId */
export const similarList = z.object({ recId: z.string().optional() }).loose()

const contentBase = z.object({
  title: z.string(),
  speakers: z.array(speaker).default([]),
  chapters: z.array(z.object({ title: z.string(), startMs: z.number() })).default([]),
})

/** The text recognized on the screen of a talk, not the speaker's words; absent when it was not asked for or the service has none */
const slides = z
  .array(z.object({ startMs: z.number(), kind: z.string(), title: z.string(), text: z.string(), url: z.string(), imageUrl: z.string().nullish() }))
  .optional()

export const contentSchema = contentBase.extend({ transcript: z.array(z.object({ startMs: z.number(), text: z.string() })), slides })

export const outlineSchema = contentBase.extend({ transcriptSegments: z.number(), slideCount: z.number().optional() })

const timed = z.array(z.object({ startMs: z.number() }).loose())

/** A transcript as the command needs it, to cut a range */
export const transcriptTimes = z.object({ transcript: timed }).loose()

/**
 * JSON asks the service for paragraphs with a ready link to each start, made of the segments in the range; an older
 * service ignores the request and sends the segments, which are then cut by the command
 */
export const paragraphTimes = z.object({ paragraphs: timed }).loose()

/** An outline as the service answers `part=outline`: the chapters and the number of segments, no transcript */
export const outlineCount = z.object({ transcriptSegments: z.number() }).loose()

export const passagesSchema = z.object({
  recId: recId.optional(),
  items: z.array(
    z.object({
      talk: talkSchema,
      passages: z.array(
        z.object({
          startMs: z.number(),
          chapter: z.string().nullish(),
          text: z.string(),
          url: z.string(),
          slide: z.object({ title: z.string(), imageUrl: z.string().nullish() }).optional(),
        })
      ),
      slides,
    })
  ),
})

/** How many talks have passages, also when the CLI cannot read one of them */
export const passagesCount = z.object({ items: z.array(z.unknown()) })

// ── topics, the profile and the onboarding ──

export const topicSchema = z.object({ slug: z.string(), title: z.string(), section: z.string().nullable() })

export const topicsSchema = z.object({ topics: z.array(topicSchema) })

export const interestLevel = z.enum(['high', 'interested', 'not_interested'])

// The service omits the slug of a deleted topic
const interests = z.array(z.object({ topic: z.string().optional(), level: interestLevel }))

/** The part of the profile an update replaces: the rest of the answer is not its concern */
export const editableProfile = z.object({ interests })

export const profileSchema = editableProfile.extend({
  queryText: z.string(),
  inferredInterests: z.array(z.object({ topic: z.string(), basis: z.object({ talks: z.number(), episodes: z.number() }) })).default([]),
  topics: z.array(topicSchema).default([]),
})

/** The topics of the profile for the skill: their titles are needed, the current task is not */
export const profileTopics = z.object({
  interests,
  // A service before inferred interests sends none
  inferredInterests: z.array(z.object({ topic: z.string(), score: z.number() })).default([]),
  // The service could not compute them this time: the list is empty, but it does not mean «no topics»
  inferredUnavailable: z.literal(true).optional(),
  topics: z.array(topicSchema),
})

/** A talk of the onboarding: only what the CLI shows of it is checked */
const card = z.object({
  id: z.number().int().positive(),
  slug: z.string(),
  title: z.string(),
  description: z.string().nullish(),
  speakers: z.array(speakerName).default([]),
  topics: topicTitles,
  event: eventName,
  url: z.string().optional(),
})

export type Card = z.infer<typeof card>

export const deckAnswer = z.object({ deck: z.array(card) })

export const previewAnswer = z.object({ preview: z.array(card.extend({ reason: z.string() })) })

export const savedSchema = z.object({ saved: z.literal(true) })

// ── the account ──

export const deviceCodeSchema = z.object({
  // Bounded: a zero interval would poll without pause and a huge expiry would poll forever
  user_code: z.string().regex(/^[A-Z0-9-]{4,32}$/i),
  device_code: z.string().min(1).max(512),
  interval: z.number().int().min(1).max(60).optional(),
  expires_in: z.number().int().min(1).max(1800).optional(),
})

export const tokenSchema = z.object({ access_token: z.string().min(1), expires_in: z.number().optional() })

export const accountSchema = z.object({ email: z.string() })

export const shareSchema = z.object({
  id: z.string(),
  url: z.string(),
  status: z.string(),
  visibility: z.string(),
  hasPassword: z.boolean(),
  title: z.string(),
  talks: z.number(),
  warnings: z.array(z.object({ kind: z.string(), excerpt: z.string() })),
  updatedAt: z.string(),
  expiresAt: z.string().optional(),
})

export const shareListSchema = z.object({ items: z.array(shareSchema) })

export const sharePageSchema = shareSchema.extend({ question: z.string(), markdown: z.string() })

// ── mailings ──

const inboxMessage = z.object({
  id: z.string(),
  mailing: z.enum(['digest', 'updates']),
  title: z.string(),
  body: z.string(),
  sentAt: z.string(),
})

export type InboxMessage = z.infer<typeof inboxMessage>

const subscribed = z.object({ digest: z.boolean(), updates: z.boolean() })

export type Subscribed = z.infer<typeof subscribed>

export const inboxSchema = z.object({
  note: z.string(),
  subscribed,
  messages: z.array(inboxMessage),
  remaining: z.number(),
  recent: z.array(inboxMessage).default([]),
})

export const subscriptionSchema = z.object({ subscribed })

export const mailingsSchema = z.object({
  email: subscribed,
  agent: subscribed,
  telegram: z.union([z.null(), z.object({ linked: z.literal(false) }), z.object({ linked: z.literal(true), mailings: subscribed })]),
})

export const mailingSetSchema = z.object({ channel: z.enum(['email', 'agent']), subscribed })

export const telegramSchema = z.object({
  linked: z.object({ username: z.string().nullable(), mailings: subscribed }).nullable(),
  link: z.object({ url: z.string(), expiresAt: z.string() }).nullable(),
})

export const suggestedSchema = z.object({ id: z.number() })
