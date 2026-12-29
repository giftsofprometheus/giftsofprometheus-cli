// The answers of the service as its own contract test gives them (`tests/fixtures/contract/answers.json`), read by the
// schemas of the CLI. A failure after `pnpm contract:sync` means the released CLI would not understand the service
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { absent, faults, READS, schemas } from './support/contract.mjs'

const samples = JSON.parse(await readFile(new URL('./fixtures/contract/answers.json', import.meta.url), 'utf8'))

/** Schemas of a part of an answer: the readers of whole answers include them */
const PARTS = ['interestLevel', 'publicationSchema', 'topicSchema']

/** Fields a reader knows and this answer does not have: the schema is shared with an answer that has them */
const NOT_IN = {
  'GET /api/knowledge/talks': ['items[].reason', 'items[].bookmarked'],
  'GET /api/knowledge/talks/:key': ['reason', 'bookmarked'],
  'GET /api/knowledge/talks/:key/similar': ['items[].bookmarked'],
  // `slides` is only on a talk that a slide found
  'GET /api/knowledge/passages': ['items[].talk.reason', 'items[].talk.bookmarked', 'items[].slides'],
  // Only when slides are asked for
  'POST /api/knowledge/talks/:key/content': ['slides', 'slideCount'],
  // A page of favorites is no search
  'GET /api/knowledge/favorites': ['items[].reason', 'items[].bookmarked', 'recId', 'matches', 'alternatives'],
  // Only when the service could not compute the inferred interests
  'GET /api/knowledge/profile': ['inferredUnavailable'],
}

for (const [route, readers] of Object.entries(READS))
  test(`the CLI reads the answer of ${route}`, () => {
    const sample = samples[route]

    assert.ok(sample, 'no sample of this route: run pnpm contract:sync')
    assert.ok(sample.status >= 200 && sample.status < 300, `status ${sample.status}`)
    assert.deepEqual(faults(route, sample.body), [])

    // An optional field that is gone or renamed breaks no schema: the CLI would silently stop showing it
    const missing = new Set(readers.flatMap(name => absent(schemas[name], sample.body)))

    assert.deepEqual([...missing].toSorted(), (NOT_IN[route] ?? []).toSorted(), 'the fields the CLI knows and the service does not send')
  })

// With --from or --to the text form prints the paragraphs in place of the transcript, and `paragraphTimes` knows only their start
test('the CLI prints the paragraphs of a range as a transcript', () => {
  const route = 'POST /api/knowledge/talks/:key/content'
  const { body } = samples[route]

  assert.deepEqual(faults(route, { ...body, transcript: body.paragraphs }, ['contentSchema']), [])
})

test('the samples are of the routes the CLI reads, and every schema of an answer has one', () => {
  assert.deepEqual(Object.keys(samples).toSorted(), Object.keys(READS).toSorted())
  assert.deepEqual([...new Set([...Object.values(READS).flat(), ...PARTS])].toSorted(), Object.keys(schemas).toSorted())
})
