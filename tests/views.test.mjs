// Which commands print an answer in the agent's view of a talk (src/agent-view.ts), and which as the service sent it
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { machine } from './support/machine.mjs'

/** Under a field the CLI does not know, at any depth: everything the view rewrites */
const probe = {
  list: [
    {
      slug: 'a b',
      title: 'Talk',
      publication: { url: 'https://video.example' },
      contentUrl: '/content',
      speakers: [
        { name: 'Bo', organization: null },
        { name: 'Ada', organization: 'Acme' },
      ],
    },
    { url: 'https://page.example', publication: null },
    { slug: 'topic', title: 'A topic' },
  ],
  parts: [
    { title: 'Chapter', startMs: 61_500, endMs: 3_661_500 },
    { text: 'Words', startMs: 0 },
    { note: 'no title, no text', startMs: 5 },
  ],
  found: { talk: { title: 'T', description: 'The summary' }, passages: [] },
}

const viewed = base => ({
  list: [
    {
      slug: 'a b',
      title: 'Talk',
      speakers: [
        { name: 'Bo', organization: null, organizationNote: 'no company in the data' },
        { name: 'Ada', organization: 'Acme' },
      ],
      url: `${base}/talks/a%20b`,
    },
    { url: 'https://page.example' },
    { slug: 'topic', title: 'A topic' },
  ],
  parts: [
    { title: 'Chapter', startMs: 61_500, endMs: 3_661_500, from: '1:01', to: '1:01:02' },
    { text: 'Words', startMs: 0, from: '0:00' },
    { note: 'no title, no text', startMs: 5 },
  ],
  found: { talk: { title: 'T' }, passages: [] },
})

const talk = { id: 1, slug: 'one', title: 'One', probe }

const REC_ID = '00000000-0000-4000-8000-000000000001'

/** Commands with talks in their answer, and an answer with the probe in a talk or next to it */
const TALKS = {
  'talks list': { args: ['talks', 'list'], body: { items: [talk], page: 1, totalPages: 1 } },
  'talks search': { args: ['talks', 'search', 'one'], body: { items: [talk], page: 1, totalPages: 1, total: 1 } },
  'talks get': { args: ['talks', 'get', 'one'], body: talk },
  'talks content': { args: ['talks', 'content', 'one'], body: { ...talk, paragraphs: [{ startMs: 0, text: 'a', probe }] } },
  'talks similar': { args: ['talks', 'similar', 'one'], body: { items: [talk], recId: REC_ID } },
  ask: { args: ['ask', 'one'], body: { items: [{ talk, passages: [{ startMs: 0, text: 'a', probe }] }] } },
  'favorites list': { args: ['favorites', 'list'], body: { items: [talk], page: 1, totalPages: 1 } },
  feed: { args: ['feed'], body: { items: [talk], recId: REC_ID } },
}

/** Every `probe` in a value, at any depth */
function probes(value) {
  if (!(value instanceof Object)) return []

  return Object.entries(value).flatMap(([key, field]) => (key === 'probe' ? [field] : probes(field)))
}

test('an answer with talks is printed in the view of an agent, also in fields the CLI does not know', async () => {
  let body

  const pc = await machine(({ route }) => ({ body: route === 'GET /api/knowledge/talks/one' ? talk : body }), { signedIn: true })

  try {
    for (const [name, item] of Object.entries(TALKS)) {
      body = item.body
      const { code, stdout, stderr } = await pc.cli(['--json', ...item.args])

      assert.equal(code, 0, stderr)
      const shown = probes(JSON.parse(stdout))

      assert.equal(shown.length, probes(item.body).length, name)

      for (const one of shown) assert.deepEqual(one, viewed(pc.base), name)
      // --raw keeps the answer
      assert.deepEqual(JSON.parse((await pc.cli(['--raw', '--json', ...item.args])).stdout), item.body, name)
    }
  } finally {
    await pc.close()
  }
})
