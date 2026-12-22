// What the CLI reads of the service: every route whose answer it checks, with the schemas of `src/contracts.ts` that read it.
// One table checks both the factories of `answers.mjs` and the samples of the service in `tests/fixtures/contract/`
import assert from 'node:assert/strict'
import * as contracts from '../../dist/contracts.js'

/** Every schema of an answer by its name */
export const schemas = { ...contracts }

export const READS = {
  'GET /api/knowledge/talks': ['pageSchema', 'pagePosition', 'searchPage', 'recordedList'],
  'GET /api/knowledge/talks/:key': ['talkSchema', 'talkRef'],
  'GET /api/knowledge/talks/:key/similar': ['listSchema', 'similarList', 'recordedList'],
  // The sample has the fields of every form of the answer at once: the transcript, the paragraphs and the outline
  'POST /api/knowledge/talks/:key/content': ['contentSchema', 'transcriptTimes', 'paragraphTimes', 'outlineSchema', 'outlineCount'],
  'GET /api/knowledge/passages': ['passagesSchema', 'passagesCount'],
  'GET /api/knowledge/topics': ['topicsSchema'],
  'GET /api/knowledge/feed': ['listSchema'],
  'GET /api/knowledge/favorites': ['pageSchema', 'pagePosition'],
  'GET /api/knowledge/profile': ['profileSchema', 'editableProfile', 'profileTopics'],
  'POST /api/knowledge/onboarding/deck': ['deckAnswer'],
  'POST /api/knowledge/onboarding/preview': ['previewAnswer'],
  'POST /api/knowledge/onboarding': ['savedSchema'],
  'GET /api/knowledge/inbox': ['inboxSchema'],
  'POST /api/knowledge/inbox/subscription': ['subscriptionSchema'],
  'GET /api/knowledge/mailings': ['mailingsSchema'],
  'POST /api/knowledge/mailings': ['mailingSetSchema'],
  'GET /api/knowledge/telegram': ['telegramSchema'],
  'POST /api/knowledge/telegram/link': ['telegramSchema'],
  'POST /api/knowledge/requests': ['suggestedSchema'],
  'GET /api/account/me': ['accountSchema'],
  'GET /api/account/shared-answers': ['shareListSchema'],
  'POST /api/account/shared-answers': ['shareSchema'],
  'GET /api/account/shared-answers/:id': ['sharePageSchema'],
  'PATCH /api/account/shared-answers/:id': ['shareSchema'],
  'POST /api/account/shared-answers/:id/publish': ['shareSchema'],
  'PATCH /api/account/shared-answers/:id/visibility': ['shareSchema'],
  'POST /api/auth/device/code': ['deviceCodeSchema'],
  'POST /api/auth/device/token': ['tokenSchema'],
}

/** Why the CLI would refuse `body` as the answer of `route`: a line for each fault, none when every reader takes it */
export const faults = (route, body, readers = READS[route]) =>
  readers.flatMap(name =>
    (schemas[name].safeParse(body).error?.issues ?? []).map(issue => `${name}: ${issue.path.join('.') || 'the answer'}: ${issue.message}`)
  )

/** What the client gets of `body`: a field set to `undefined` is not sent */
const sent = body => JSON.parse(JSON.stringify(body))

/** `body`, once the CLI takes it as the answer of `route`; `readers` are the ones of this form of the answer */
export function valid(route, body, readers) {
  assert.deepEqual(faults(route, sent(body), readers), [], `${route}: the service does not answer like this; an answer broken on purpose goes through broken()`)

  return body
}

/** An answer of `route` that is broken on purpose: each of `readers`, the ones the test needs to refuse it, must do so */
export function broken(route, readers, body) {
  for (const name of readers) {
    assert.ok(READS[route].includes(name), `${name} does not read ${route}`)
    assert.notDeepEqual(faults(route, sent(body), [name]), [], `${route}: ${name} takes this answer, so it is not broken for the test`)
  }

  return body
}

/**
 * The fields a schema names and `value` does not have, by their path (`items[].reason`). A schema lets a missing optional
 * field pass, so a renamed one shows only here. A null and an empty list hide what is under them
 */
export function absent(schema, value, path = '') {
  const { type, shape, element, innerType, options } = schema.def

  if (value === null) return []

  if (type === 'object')
    return Object.entries(shape).flatMap(([key, field]) => {
      const at = path ? `${path}.${key}` : key

      return value[key] === undefined ? [at] : absent(field, value[key], at)
    })

  if (type === 'array') return [...new Set(value.flatMap(item => absent(element, item, `${path}[]`)))]

  if (type === 'union') {
    const taken = options.find(option => option.safeParse(value).success)

    return taken ? absent(taken, value, path) : []
  }

  return innerType ? absent(innerType, value, path) : []
}
