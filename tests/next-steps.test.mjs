import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'

const executable = fileURLToPath(new URL('../dist/index.js', import.meta.url))

const recId = '6f1c2a40-1111-4a2b-9c3d-0123456789ab'

const talk = {
  id: 7,
  slug: 'agents-building-agents',
  title: 'Агенты создают агентов',
  description: 'Coding агент улучшает production-агента.',
  speakers: [{ id: 1, name: 'Alfonso Graziano', organization: 'Nearform', jobTitle: null }],
  topics: [],
  durationMs: 1814000,
  event: null,
  url: 'https://giftsofprometheus.com/talks/agents-building-agents',
  contentUrl: '/api/knowledge/talks/agents-building-agents/content',
}

// An older service sends no `url`
const { url: _url, ...older } = talk

const routes = {
  'POST /api/auth/device/code': { user_code: 'ABCD-1234', device_code: 'dc', interval: 1, expires_in: 30 },
  'GET /api/knowledge/talks/agents-building-agents': talk,
  'GET /api/knowledge/talks/older': { ...older, slug: 'older' },
  'GET /api/knowledge/talks?q=agents&page=1': {
    recId,
    items: [{ ...talk, url: `${talk.url}?recId=${recId}`, contentUrl: `${talk.contentUrl}?recId=${recId}` }],
    page: 1,
    totalPages: 1,
    total: 1,
    queryWords: 1,
  },
  'GET /api/knowledge/talks?q=%20Agents&page=1': { recId, items: [talk], page: 1, totalPages: 1, total: 1, queryWords: 1 },
  'GET /api/knowledge/passages?q=agents&slides=1': {
    recId,
    items: [
      {
        talk: { ...talk, url: `${talk.url}?recId=${recId}` },
        passages: [{ startMs: 60000, endMs: 90000, chapter: null, text: 'An agent is an LLM in a loop.', url: `${talk.url}?recId=${recId}&t=60` }],
      },
    ],
  },
  'GET /api/knowledge/passages?q=underwater+basket+weaving&slides=1': { recId, items: [] },
  'GET /api/knowledge/passages?q=nothing+one&slides=1': { recId, items: [] },
  'GET /api/knowledge/passages?q=nothing+two&slides=1': { recId, items: [] },
  'GET /api/knowledge/passages?q=nothing+three&slides=1': { recId, items: [] },
  'GET /api/knowledge/passages?q=nothing+four&slides=1': { recId, items: [] },
  'POST /api/knowledge/onboarding/deck': { deck: [talk, { ...older, id: 8, slug: 'older' }] },
  'POST /api/knowledge/onboarding/preview': {
    preview: [{ ...talk, id: 9, slug: 'next-talk', url: 'https://giftsofprometheus.com/talks/next-talk', reason: 'r' }],
    next: null,
  },
}

async function harness() {
  const config = await mkdtemp(join(tmpdir(), 'giftsofprometheus-next-'))

  const server = createServer((request, response) => {
    const body = routes[`${request.method} ${request.url}`]

    // The stored code is polled once by a repeated login --start: nobody confirmed it
    if (request.url === '/api/auth/device/token') {
      response.statusCode = 400
      response.end(JSON.stringify({ error: 'authorization_pending' }))

      return
    }

    response.statusCode = body ? 200 : 404
    response.setHeader('Content-Type', 'application/json')
    response.end(JSON.stringify(body ?? { error: 'not found' }))
  })

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${server.address().port}`

  // The same search runs in JSON and in text on purpose: without the history of recent searches, so it is no repeat
  const cli = async (args, { keepSearches = false } = {}) => {
    if (!keepSearches) await rm(join(config, 'giftsofprometheus', 'searches.json'), { force: true })

    return new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [executable, ...args], {
        env: {
          ...process.env,
          GIFTSOFPROMETHEUS_URL: base,
          XDG_CONFIG_HOME: config,
          GIFTSOFPROMETHEUS_NO_UPDATE_CHECK: '1',
          GOP_NO_TELEMETRY: '1',
          GIFTSOFPROMETHEUS_NO_BROWSER: '1',
          // Tests read text unless they pass --json: under an agent or in a pipe the CLI would print JSON
          GOP_OUTPUT: 'text',
        },
        timeout: 10000,
      })

      let stdout = ''
      let stderr = ''
      child.stdout.on('data', chunk => (stdout += chunk))
      child.stderr.on('data', chunk => (stderr += chunk))
      child.on('error', reject)
      child.on('close', code => resolve({ code, stdout, stderr }))
    })
  }

  return { base, cli, close: () => new Promise(resolve => server.close(resolve)) }
}

test('a talk prints the site page the service names, with its recId, and keeps it in JSON; without it the CLI builds the page', async () => {
  const h = await harness()

  try {
    const details = await h.cli(['talks', 'get', 'agents-building-agents'])
    assert.equal(details.code, 0, details.stderr)
    assert.match(details.stdout, /Page: {2}https:\/\/giftsofprometheus\.com\/talks\/agents-building-agents\n/)
    assert.equal(JSON.parse((await h.cli(['--json', 'talks', 'get', 'agents-building-agents'])).stdout).url, talk.url)

    const found = await h.cli(['talks', 'search', 'agents'])
    assert.match(found.stdout, new RegExp(`talks/agents-building-agents\\?recId=${recId}\\n`))
    assert.equal(JSON.parse((await h.cli(['--json', 'talks', 'search', 'agents'])).stdout).items[0].url, `${talk.url}?recId=${recId}`)

    const passages = await h.cli(['ask', 'agents'])
    assert.match(passages.stdout, new RegExp(` {3}https://giftsofprometheus\\.com/talks/agents-building-agents\\?recId=${recId}\\n`))

    const older = await h.cli(['talks', 'get', 'older'])
    assert.match(older.stdout, new RegExp(`Page: {2}${h.base}/talks/older\\n`))

    // JSON makes the same page link, without the API path of the content
    const olderJson = JSON.parse((await h.cli(['--json', 'talks', 'get', 'older'])).stdout)
    assert.deepEqual([olderJson.url, olderJson.contentUrl], [`${h.base}/talks/older`, undefined])

    // request prints the answer of the service as it came
    const asServed = JSON.parse((await h.cli(['--json', 'request', '/api/knowledge/talks/older'])).stdout)
    assert.deepEqual([asServed.url, asServed.contentUrl], [undefined, talk.contentUrl])
  } finally {
    await h.close()
  }
})

test('login --start tells the agent to show the link and the code and end the turn before login --wait', async () => {
  const h = await harness()

  try {
    const started = await h.cli(['--json', 'login', '--start'])
    assert.equal(started.code, 3, 'the user confirms the code next')
    const prompt = JSON.parse(started.stdout)
    assert.equal(prompt.userCode, 'ABCD-1234')
    assert.equal(
      prompt.nextStep,
      'Give the user url and code in one message and end your turn, so they see them. When they reply, run `giftsofprometheus login --wait` (it waits for the confirmation), then repeat the command that needed the account. If they say they declined or the code expired, the sign-in has ended: tell them which of the two, continue without the account and start another login only if they ask.'
    )

    const text = await h.cli(['login', '--start'])
    assert.equal(text.code, 3, text.stderr)
    assert.match(
      text.stdout,
      /confirm the code ABCD-1234 within 1 min\.\nNext: Give the user the link and the code in one message and end your turn, .* run `giftsofprometheus login --wait`/
    )
  } finally {
    await h.close()
  }
})

test('an empty ask says not to repeat the search with new wordings and offers the editor', async () => {
  const h = await harness()

  try {
    const empty = await h.cli(['--json', 'ask', 'underwater basket weaving'])
    assert.equal(empty.code, 0, empty.stderr)
    assert.deepEqual(JSON.parse(empty.stdout).items, [])
    assert.equal(
      empty.stderr,
      "Next: no transcript passage matches. Do not repeat the search with new wordings of the same question. For a name, a title or a conference use giftsofprometheus talks search, as passages may miss them. Otherwise tell the user the catalog has no talk on it, and offer to send the topic to the editor (giftsofprometheus suggest -- '<the request in the user words>'); send only the text the user agreed to.\n"
    )

    const text = await h.cli(['ask', 'underwater basket weaving'])
    assert.equal(text.stdout, 'No passages found.\n')
    // A person reads what to try, without the instructions for an agent
    assert.match(text.stderr, /^No transcript passage matches\. For a name, a title or a conference try giftsofprometheus talks search/)
    assert.doesNotMatch(text.stderr, /tell the user/)

    const found = await h.cli(['--json', 'ask', 'agents'])
    assert.equal(found.stderr, '', 'a result with passages has no hint')
  } finally {
    await h.close()
  }
})

test('a repeated search and a run of fruitless ones say to stop searching, in a field and a hint', async () => {
  const h = await harness()
  const keep = { keepSearches: true }

  // A guest is told that suggest needs sign-in; ask needs it already
  const stop =
    /^Next: (this exact search already ran a moment ago and returns the same results|the last 6 searches found nothing useful)\. Stop searching: tell the user what the catalog has on the request, or that it has no talk on it, and offer to send the topic to the editor \((giftsofprometheus suggest -- '<the request in the user words>'|suggest, which needs sign-in)\); send only the text the user agreed to\.\n$/

  try {
    const first = await h.cli(['--json', 'talks', 'search', 'agents'], keep)
    assert.match(first.stderr, /^Next: a talk's `description` is the site's summary/)
    assert.equal(JSON.parse(first.stdout).repeated, undefined)

    // Case and spaces do not make another query
    const again = await h.cli(['--json', 'talks', 'search', ' Agents'], keep)
    assert.equal(JSON.parse(again.stdout).repeated, true)
    assert.match(again.stderr, stop)
    assert.match(again.stderr, /already ran/)

    // Another kind with the same words is another search
    const passages = await h.cli(['--json', 'ask', 'agents'], keep)
    assert.equal(passages.stderr, '')

    // The same formulations in another order repeat an ask
    const empty = ['--json', 'ask', 'underwater basket weaving']
    await h.cli(empty, keep)
    const repeatedAsk = await h.cli(empty, keep)
    assert.equal(JSON.parse(repeatedAsk.stdout).repeated, true)
    assert.match(repeatedAsk.stderr, /already ran/)

    // Six fruitless searches in a row, the repeat above included, though each query is new
    for (const word of ['one', 'two', 'three']) await h.cli(['--json', 'ask', `nothing ${word}`], keep)
    const sixth = await h.cli(['--json', 'ask', 'nothing four'], keep)
    assert.equal(JSON.parse(sixth.stdout).fruitlessSearches, 6)
    assert.equal(JSON.parse(sixth.stdout).repeated, undefined)
    assert.match(sixth.stderr, stop)
    assert.match(sixth.stderr, /the last 6 searches/)

    // --raw prints the body as it came
    const raw = await h.cli(['--raw', 'talks', 'search', 'agents'], keep)
    assert.equal(JSON.parse(raw.stdout).repeated, undefined)

    // A person in a terminal gets no hint addressed to an agent
    const person = await h.cli(['talks', 'search', 'agents'], keep)
    assert.doesNotMatch(person.stderr, /Stop searching/)
  } finally {
    await h.close()
  }
})

test('onboarding cards keep the talk url in JSON and print it, and build the page without it', async () => {
  const h = await harness()

  try {
    const deck = await h.cli(['--json', 'onboarding', 'deck', '--interest', 'agents=interested'])
    assert.equal(deck.code, 0, deck.stderr)
    const cards = JSON.parse(deck.stdout).deck
    assert.equal(cards[0].url, talk.url)
    assert.equal(cards[1].url, `${h.base}/talks/older`, 'an older service sends no url: the page of the slug')

    const text = await h.cli(['onboarding', 'deck', '--interest', 'agents=interested'])
    assert.match(text.stdout, /https:\/\/giftsofprometheus\.com\/talks\/agents-building-agents\n/)
    assert.match(text.stdout, new RegExp(`${h.base}/talks/older\\n`))

    const react = await h.cli(['--json', 'onboarding', 'react', '1=like'])
    assert.equal(react.code, 0, react.stderr)
    assert.equal(JSON.parse(react.stdout).preview[0].url, 'https://giftsofprometheus.com/talks/next-talk')
    assert.match((await h.cli(['onboarding', 'react', '2=dislike'])).stdout, /https:\/\/giftsofprometheus\.com\/talks\/next-talk\n/)
  } finally {
    await h.close()
  }
})
