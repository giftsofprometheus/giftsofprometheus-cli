// What an answer of the service may lack or bring: a command refuses an answer only for what it needs itself, a renderer
// that cannot read one prints its JSON, and a field the CLI does not know reaches the JSON
import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { machine } from './support/machine.mjs'

const talk = { id: 1, slug: 'one', title: 'One' }

const card = { ...talk, speakers: [{ name: 'Ann' }], topics: [{ title: 'Agents' }], event: { name: 'Conf' } }

const page = { items: [talk], page: 1, totalPages: 2, total: 2 }

const topic = { slug: 'agents', title: 'Agents', section: null }

const profile = { interests: [{ topic: 'agents', level: 'high' }], queryText: 'task', topics: [topic] }

const segment = { startMs: 1000, text: 'Hello' }

/**
 * `json`: the exit code in JSON; `text`: what a person gets, `text` of the renderer, `json` when it cannot read the
 * answer, or the exit code of a refusal. `has`: a part of the JSON output
 */
const CASES = [
  // A talk: the command needs the id and the slug, the renderer the title
  ['talks get one', talk, { json: 0, text: 'text' }],
  ['talks get one', { ...talk, extra: { a: 1 }, publication: { url: null, extra: 1 } }, { json: 0, text: 'text', has: '"extra":{"a":1}' }],
  ['talks get one', { ...talk, publication: { url: 'https://v.example/1', extra: 1 } }, { json: 0, text: 'text', has: '"videoUrl":"https://v.example/1"' }],
  ['talks get one', { ...talk, publication: { url: 5 } }, { json: 0, text: 'json' }],
  ['talks get one', { ...talk, id: '1' }, { json: 1, text: 1 }],
  ['talks get one', { ...talk, title: null }, { json: 0, text: 'json' }],
  ['talks get one', { ...talk, url: null, description: null, event: null }, { json: 0, text: 'text' }],
  // A list: one talk the CLI cannot read costs the text, not the JSON, the next page or the number of results
  ['talks list', page, { json: 0, text: 'text', has: '"nextPage":2' }],
  ['talks search a', { ...page, items: [{ odd: true }] }, { json: 0, text: 'json', has: '"nextPage":2' }],
  ['talks search a', { ...page, total: undefined }, { json: 0, text: 'text' }],
  ['talks list', { ...page, page: 1.5 }, { json: 0, text: 'text', has: '"nextPage":null' }],
  ['talks similar one', { items: [talk], recId: 'odd' }, { json: 0, text: 'json' }],
  ['talks similar one', { items: [talk], recId: null }, { json: 1, text: 1 }],
  ['ask a', { items: 'none' }, { json: 0, text: 'json' }],
  ['ask a', { items: [], extra: 1 }, { json: 0, text: 'text', has: '"extra":1' }],
  // A transcript: a range needs the times, the renderer also the title and the text
  [
    'talks content one --from 0:01',
    { title: 'One', transcript: [segment, { startMs: 0, text: 'Before' }], extra: 1 },
    { json: 0, text: 'text', has: '"extra":1' },
  ],
  ['talks content one --from 0:01', { transcript: [{ startMs: 1000, extra: 1 }] }, { json: 0, text: 'json', has: '"extra":1' }],
  ['talks content one --from 0:01', { title: 'One', transcript: [{ text: 'Hello' }] }, { json: 1, text: 'json' }],
  ['talks content one --outline', { transcriptSegments: 5 }, { json: 0, text: 'json' }],
  ['talks content one --outline', { title: 'One', transcript: [segment] }, { json: 0, text: 'text', has: '"transcriptSegments":1' }],
  // A profile: three readers, each with its own needs
  ['profile get', profile, { json: 0, text: 'text' }],
  ['profile get', { ...profile, topics: undefined }, { json: 0, text: 'text' }],
  ['profile get', { ...profile, inferredInterests: [{ topic: 'agents', score: 1 }] }, { json: 0, text: 'json' }],
  ['profile update --query-text b --dry-run', { ...profile, topics: 1, inferredInterests: 1 }, { json: 0, text: 'text' }],
  ['profile update --query-text b --dry-run', { ...profile, queryText: undefined }, { json: 0, text: 'text' }],
  ['profile update --query-text b --dry-run', { ...profile, interests: undefined }, { json: 1, text: 1 }],
  ['skill personalize --file SKILL.md', { ...profile, queryText: undefined, inferredInterests: [{ topic: 'agents', score: 1 }] }, { json: 0, text: 'text' }],
  ['skill personalize --file SKILL.md', { ...profile, topics: undefined }, { json: 1, text: 1 }],
  ['skill personalize --file SKILL.md', { ...profile, inferredInterests: [{ topic: 'agents', basis: { talks: 1, episodes: 0 } }] }, { json: 1, text: 1 }],
  // Cards of the onboarding: what the CLI shows of a talk, and nothing else, is checked
  ['onboarding deck', { deck: [card] }, { json: 0, text: 'text' }],
  ['onboarding deck', { deck: [talk] }, { json: 0, text: 'text' }],
  ['onboarding deck', { deck: [{ ...card, speakers: [{ name: 'Ann', organization: 5 }], durationMs: 'long', reason: 1 }] }, { json: 0, text: 'text' }],
  ['onboarding deck', { deck: [{ ...card, url: null }] }, { json: 1, text: 1 }],
  ['onboarding deck', { deck: [{ ...card, id: 0 }] }, { json: 1, text: 1 }],
  ['onboarding topics', { topics: [topic], extra: 1 }, { json: 0, text: 'text' }],
  ['onboarding topics', { topics: [{ slug: 'agents', title: 'Agents' }] }, { json: 1, text: 1 }],
  // Checked and rendered by one schema
  ['mailings', { email: { digest: true, updates: true }, agent: { digest: true, updates: true }, telegram: null, extra: 1 }, { json: 0, text: 'text' }],
  ['mailings', { email: { digest: true, updates: true }, telegram: null }, { json: 1, text: 1 }],
  ['telegram status', { linked: null, link: null, extra: 1 }, { json: 0, text: 'text' }],
  ['telegram status', { linked: null }, { json: 1, text: 1 }],
  ['whoami', { email: 'a@example.com', extra: 1 }, { json: 0, text: 'text', has: '"extra":1' }],
  ['whoami', { name: 'Ann' }, { json: 0, text: 'json' }],
]

/** Commands that read the talk before the answer of the case */
const READS_TALK = /^talks (content|similar)/

const isJson = text => {
  try {
    return Boolean(JSON.parse(text))
  } catch {
    return false
  }
}

const SKILL = '---\nname: giftsofprometheus\ndescription: Talks.\n---\n'

async function check(line, body, expected) {
  const pc = await machine(({ route }) => ({ body: READS_TALK.test(line) && route === 'GET /api/knowledge/talks/one' ? talk : body }), { signedIn: true })

  const run = async mode => {
    await writeFile(join(pc.work, 'SKILL.md'), SKILL)

    return pc.cli([mode, ...line.split(' ')])
  }

  try {
    const json = await run('--json')

    assert.equal(json.code, expected.json, json.stderr)

    if (expected.has) assert.ok(json.stdout.includes(expected.has), json.stdout)
    const person = await run('--text')

    assert.equal(person.code || (isJson(person.stdout) ? 'json' : 'text'), expected.text, person.stdout + person.stderr)
  } finally {
    await pc.close()
  }
}

test('what each reader of an answer needs, and what it lets through', { concurrency: 4 }, async t => {
  await Promise.all(CASES.map(([line, body, expected]) => t.test(`${line}: ${JSON.stringify(body)}`.slice(0, 160), () => check(line, body, expected))))
})
