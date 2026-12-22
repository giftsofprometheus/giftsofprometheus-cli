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

/** Commands without the view: why, and for one that prints an answer of the service, how to call it */
const AS_IT_IS = {
  login: { why: 'the CLI builds the link and the code' },
  logout: { why: 'the CLI builds the outcome' },
  whoami: { why: 'the account', args: ['whoami'] },
  doctor: { why: 'a report the CLI builds' },
  commands: { why: 'the manifest of the CLI' },
  'talks react': { why: 'the outcome of a change', args: ['talks', 'react', 'one', 'like'] },
  'favorites add': { why: 'the outcome of a change', args: ['favorites', 'add', 'one'] },
  'favorites remove': { why: 'the outcome of a change', args: ['favorites', 'remove', 'one'] },
  'profile get': { why: 'interests and topics', args: ['profile', 'get'] },
  'profile update': { why: 'the outcome of a change' },
  'onboarding topics': { why: 'topics, cut to their fields' },
  'onboarding deck': { why: 'cards the CLI builds: no video, no times' },
  'onboarding react': { why: 'cards the CLI builds: no video, no times' },
  'onboarding finish': { why: 'the CLI builds the outcome' },
  inbox: { why: 'letters of the project' },
  'inbox subscribe': { why: 'the outcome of a change', args: ['inbox', 'subscribe'] },
  'inbox unsubscribe': { why: 'the outcome of a change', args: ['inbox', 'unsubscribe'] },
  mailings: { why: 'switches of mailings' },
  'mailings set': { why: 'the outcome of a change', args: ['mailings', 'set', 'all', 'off'] },
  'telegram connect': { why: 'the link to the bot' },
  'telegram status': { why: 'the state of the link' },
  suggest: { why: 'the outcome of a change', args: ['suggest', 'more talks'] },
  feedback: { why: 'the outcome of a change', args: ['feedback', 'went wrong'] },
  'share create': { why: 'a page of the user: it counts its talks and holds none' },
  'share publish': { why: 'a page of the user', args: ['share', 'publish', 'abcdefghijkm'] },
  'share list': { why: 'pages of the user', args: ['share', 'list'] },
  'share get': { why: 'a page of the user', args: ['share', 'get', 'abcdefghijkm'] },
  'share update': { why: 'a page of the user', args: ['share', 'update', 'abcdefghijkm', '--title', 'T'] },
  'share visibility': { why: 'a page of the user', args: ['share', 'visibility', 'abcdefghijkm', 'unlisted'] },
  'share delete': { why: 'the outcome of a change', args: ['share', 'delete', 'abcdefghijkm', '--confirm'] },
  request: { why: 'the answer as it came is its purpose', args: ['request', '/api/knowledge/talks/one'] },
  skill: { why: 'prints the file of the skill' },
  'skill update': { why: 'local files of the skill' },
  'skill topics': { why: 'topics shipped with the CLI' },
  'skill read': { why: 'topics shipped with the CLI' },
  'skill search': { why: 'topics shipped with the CLI' },
  'skill personalize': { why: 'the CLI builds the outcome' },
}

test('every command declares the view or is listed without it, and then prints the answer as it is', async () => {
  const pc = await machine(() => ({ body: talk }), { signedIn: true })

  try {
    const { commands } = JSON.parse((await pc.cli(['--json', 'commands'])).stdout)

    assert.deepEqual(
      commands.map(command => command.name).sort(),
      [...Object.keys(TALKS), ...Object.keys(AS_IT_IS)].sort(),
      'a new command is added to one of the lists'
    )

    for (const [name, { args }] of Object.entries(AS_IT_IS)) {
      if (!args) continue
      const { code, stdout, stderr } = await pc.cli(['--json', ...args])

      assert.equal(code, 0, `${name}: ${stderr}`)
      assert.deepEqual(probes(JSON.parse(stdout)), [probe], name)
    }
  } finally {
    await pc.close()
  }
})
