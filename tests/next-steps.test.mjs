import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp } from 'node:fs/promises'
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
  'GET /api/knowledge/passages?q=agents': {
    recId,
    items: [
      {
        talk: { ...talk, url: `${talk.url}?recId=${recId}` },
        passages: [{ startMs: 60000, endMs: 90000, chapter: null, text: 'An agent is an LLM in a loop.', url: `${talk.url}?recId=${recId}&t=60` }],
      },
    ],
  },
  'GET /api/knowledge/passages?q=underwater+basket+weaving': { recId, items: [] },
}

async function harness() {
  const config = await mkdtemp(join(tmpdir(), 'giftsofprometheus-next-'))

  const server = createServer((request, response) => {
    const body = routes[`${request.method} ${request.url}`]
    response.statusCode = body ? 200 : 404
    response.setHeader('Content-Type', 'application/json')
    response.end(JSON.stringify(body ?? { error: 'not found' }))
  })

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${server.address().port}`

  const cli = args =>
    new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [executable, ...args], {
        env: {
          ...process.env,
          GIFTSOFPROMETHEUS_URL: base,
          XDG_CONFIG_HOME: config,
          GIFTSOFPROMETHEUS_NO_UPDATE_CHECK: '1',
          GIFTSOFPROMETHEUS_NO_BROWSER: '1',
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
  } finally {
    await h.close()
  }
})

test('login --start tells the agent to show the link and the code and end the turn before login --wait', async () => {
  const h = await harness()

  try {
    const started = await h.cli(['--json', 'login', '--start'])
    assert.equal(started.code, 0, started.stderr)
    const prompt = JSON.parse(started.stdout)
    assert.equal(prompt.userCode, 'ABCD-1234')
    assert.equal(
      prompt.nextStep,
      'Give the user verificationUrl and userCode in one message and end your turn, so they see them. When they reply, run `giftsofprometheus --json login --wait` (it waits for the confirmation), then repeat the command that needed the account.'
    )

    const text = await h.cli(['login', '--start'])
    assert.equal(text.code, 0, text.stderr)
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
      "Next: no talk in the catalog has a passage on this. Do not repeat the search with new wordings of the same question. Tell the user the catalog has no talk on it, and offer to send the topic to the editor (giftsofprometheus suggest -- '<the request in the user words>'); send only the text the user agreed to.\n"
    )

    const text = await h.cli(['ask', 'underwater basket weaving'])
    assert.equal(text.stdout, 'No passages found.\n')
    assert.match(text.stderr, /^Next: no talk in the catalog has a passage on this\. Do not repeat/)

    const found = await h.cli(['--json', 'ask', 'agents'])
    assert.equal(found.stderr, '', 'a result with passages has no hint')
  } finally {
    await h.close()
  }
})
