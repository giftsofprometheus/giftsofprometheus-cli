// Answers of the service for the fake one of `machine`: each factory gives a whole answer, and a test names only the fields
// it is about. A field set to `undefined` is left out, as an older service does. The schemas of the CLI check each result, so a
// factory gives nothing the CLI would refuse; an answer broken on purpose goes through `broken`
import { valid } from './contract.mjs'

export { broken } from './contract.mjs'

export const REC_ID = '6f1c2a40-1111-4a2b-9c3d-0123456789ab'

const SITE = 'https://giftsofprometheus.com'

// ── talks ──

export const talk = (fields = {}) => {
  const slug = fields.slug ?? 'agents-in-production'

  return valid('GET /api/knowledge/talks/:key', {
    id: 1,
    slug,
    title: 'Agents in Production',
    description: 'How a team runs agents.\n\n- **Evals first** — every change is measured.',
    publication: { platform: 'youtube', url: 'https://www.youtube.com/watch?v=x', availability: 'available' },
    speakers: [{ id: 1, name: 'Ann Lee', slug: 'ann-lee', organization: 'Example Lab', jobTitle: 'Engineer' }],
    topics: [{ slug: 'agents', title: 'Agents' }],
    durationMs: 1_800_000,
    event: { name: 'Example Conference 2026', year: 2026 },
    url: `${SITE}/talks/${slug}`,
    contentUrl: `/api/knowledge/talks/${slug}/content`,
    ...fields,
  })
}

/** A page of talks: the catalog, a search or the favorites */
export const page = (fields = {}) => {
  const items = fields.items ?? [talk()]

  return valid('GET /api/knowledge/talks', { items, page: 1, totalPages: 1, total: items.length, ...fields }, ['pageSchema', 'pagePosition', 'searchPage'])
}

/** An organizer, a conference, a speaker or a topic that a search matched by its name */
export const entity = (kind, fields = {}) => {
  const slug = fields.slug ?? 'example'

  return { slug, name: 'Example', talks: 1, url: `${SITE}/${kind}/${slug}`, date: null, event: null, ...fields }
}

export const matches = (fields = {}) => ({ organizers: [], events: [], speakers: [], topics: [], ...fields })

export const feed = (fields = {}) => valid('GET /api/knowledge/feed', { recId: REC_ID, items: [talk({ reason: 'Matches your interests' })], ...fields })

/** A transcript in segments */
export const content = (fields = {}) =>
  valid(
    'POST /api/knowledge/talks/:key/content',
    {
      id: 1,
      title: 'Agents in Production',
      speakers: talk().speakers,
      chapters: [{ title: 'Introduction', startMs: 0 }],
      transcript: [{ startMs: 0, text: 'An agent is a model in a loop.' }],
      ...fields,
    },
    ['contentSchema', 'transcriptTimes']
  )

export const passage = (fields = {}) => ({
  startMs: 60_000,
  chapter: 'Introduction',
  text: 'An agent is a model in a loop.',
  url: `${SITE}/talks/agents-in-production?t=60`,
  ...fields,
})

/** What `ask` finds: talks with their passages */
export const passages = (fields = {}) => valid('GET /api/knowledge/passages', { recId: REC_ID, items: [{ talk: talk(), passages: [passage()] }], ...fields })

// ── the profile and the onboarding ──

export const topic = (fields = {}) => ({ slug: 'agents', title: 'Agents', section: null, ...fields })

export const profile = (fields = {}) =>
  valid('GET /api/knowledge/profile', {
    interests: [{ topic: 'agents', level: 'high' }],
    inferredInterests: [],
    queryText: '',
    topics: [topic()],
    needsOnboarding: false,
    ...fields,
  })

/** A topic the service read from the activity of the user */
export const inferred = (fields = {}) => ({ topic: 'agents', score: 1, basis: { talks: 1, episodes: 0 }, ...fields })

export const topics = (...items) => valid('GET /api/knowledge/topics', { topics: items.length ? items : [topic()] })

export const deck = (...cards) => valid('POST /api/knowledge/onboarding/deck', { deck: cards.length ? cards : [talk()] })

export const preview = (...cards) =>
  valid('POST /api/knowledge/onboarding/preview', { preview: cards.length ? cards : [talk({ reason: 'Matches your interests' })], next: null })

export const saved = () => valid('POST /api/knowledge/onboarding', { saved: true })

/** An action or a report the service has recorded; the CLI does not read this answer */
export const recorded = () => ({ recorded: true })

// ── the account ──

export const account = (fields = {}) => valid('GET /api/account/me', { email: 'reader@example.com', ...fields })

export const deviceCode = (fields = {}) =>
  valid('POST /api/auth/device/code', { user_code: 'ABCD-1234', device_code: 'device-1', interval: 1, expires_in: 30, ...fields })

export const deviceToken = (fields = {}) => valid('POST /api/auth/device/token', { access_token: 'tok', expires_in: 60, ...fields })

// ── refusals ──

/** A refusal with its status, as `machine` answers it: `serviceError(401, 'login_required')`; `fields` go into the body */
export const serviceError = (status, code, fields = {}) => ({ status, body: { error: `Refused: ${code}`, code, ...fields } })
