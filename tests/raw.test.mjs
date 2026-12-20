import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'

const executable = fileURLToPath(new URL('../dist/index.js', import.meta.url))

const talk = { id: 1, slug: 'one', title: 'One', speakers: [], topics: [], url: 'https://giftsofprometheus.com/talks/one' }

const subscribed = { digest: true, updates: false }

const share = {
  id: 'abcdefghijkm',
  url: 'https://giftsofprometheus.com/shared/abcdefghijkm',
  status: 'draft',
  visibility: 'unlisted',
  hasPassword: false,
  title: 'T',
  talks: 0,
  warnings: [],
  updatedAt: '2026-12-20T00:00:00.000Z',
}

/**
 * Every answer with its own spacing and a field the CLI does not know, so --raw can be told from an answer the CLI
 * parsed or reshaped. Keyed by method and path, without the query.
 */
const raw = value => JSON.stringify(value).replace(/,"/g, ',  "').replace(/\}$/, ', "unknownField": "kept"}')

const BODIES = {
  'GET /api/account/me': raw({ email: 'a@example.com', name: null }),
  'GET /api/knowledge/talks': raw({ items: [talk], page: 1, totalPages: 1 }),
  'GET /api/knowledge/talks/one': raw(talk),
  'POST /api/knowledge/talks/one/content': raw({ slug: 'one', transcript: [{ startMs: 0, text: 'a' }] }),
  'GET /api/knowledge/talks/one/similar': raw({ items: [talk], recId: '00000000-0000-4000-8000-000000000001' }),
  'GET /api/knowledge/passages': raw({ items: [], query: 'agents' }),
  'GET /api/knowledge/favorites': raw({ items: [talk] }),
  'GET /api/knowledge/feed': raw({ items: [talk] }),
  'GET /api/knowledge/profile': raw({ interests: [], queryText: 'q' }),
  'GET /api/knowledge/topics': raw({ topics: [{ slug: 'rag', title: 'RAG', section: null }] }),
  'POST /api/knowledge/onboarding/deck': raw({ deck: [] }),
  'GET /api/knowledge/inbox': raw({ note: 'n', subscribed, messages: [], remaining: 0, recent: [] }),
  'GET /api/knowledge/mailings': raw({ email: subscribed, agent: subscribed, telegram: null }),
  'GET /api/knowledge/telegram': raw({ linked: null, link: null }),
  'GET /api/account/shared-answers': raw({ items: [share] }),
  'GET /api/account/shared-answers/abcdefghijkm': raw({ ...share, question: 'Q', markdown: 'M' }),
}

/** Commands that print an answer of the service, with the route whose body --raw must print */
const PRINTS_ANSWER = [
  { args: ['whoami'], route: 'GET /api/account/me' },
  { args: ['talks', 'list'], route: 'GET /api/knowledge/talks' },
  { args: ['talks', 'search', 'agents'], route: 'GET /api/knowledge/talks' },
  { args: ['talks', 'get', 'one'], route: 'GET /api/knowledge/talks/one' },
  { args: ['talks', 'content', 'one'], route: 'POST /api/knowledge/talks/one/content' },
  { args: ['talks', 'similar', 'one'], route: 'GET /api/knowledge/talks/one/similar' },
  { args: ['ask', 'agents'], route: 'GET /api/knowledge/passages' },
  { args: ['favorites', 'list'], route: 'GET /api/knowledge/favorites' },
  { args: ['feed'], route: 'GET /api/knowledge/feed' },
  { args: ['profile', 'get'], route: 'GET /api/knowledge/profile' },
  { args: ['onboarding', 'topics'], route: 'GET /api/knowledge/topics' },
  { args: ['onboarding', 'deck', '--interest', 'rag=interested'], route: 'POST /api/knowledge/onboarding/deck' },
  { args: ['inbox'], route: 'GET /api/knowledge/inbox' },
  { args: ['mailings'], route: 'GET /api/knowledge/mailings' },
  { args: ['telegram', 'status'], route: 'GET /api/knowledge/telegram' },
  { args: ['share', 'list'], route: 'GET /api/account/shared-answers' },
  { args: ['share', 'get', 'abcdefghijkm'], route: 'GET /api/account/shared-answers/abcdefghijkm' },
  { args: ['request', '/api/knowledge/profile'], route: 'GET /api/knowledge/profile' },
]

/** Commands left out here, and why: they change data (their answers are covered by their own tests) or print what the CLI builds */
const NOT_HERE = {
  login: 'prints what the CLI builds, never the token answer (safety.test.mjs)',
  logout: 'a local change and a revoke',
  doctor: 'a report the CLI builds',
  commands: 'the manifest of the CLI',
  'talks react': 'a write',
  'favorites add': 'a write',
  'favorites remove': 'a write',
  'profile update': 'a write',
  'onboarding react': 'a write',
  'onboarding finish': 'a write',
  'inbox subscribe': 'a write',
  'inbox unsubscribe': 'a write',
  'mailings set': 'a write',
  'telegram connect': 'a write that issues a link',
  suggest: 'a write',
  feedback: 'a write',
  'share create': 'a write',
  'share publish': 'a write',
  'share update': 'a write',
  'share visibility': 'a write',
  'share delete': 'a write',
  skill: 'local files of the skill',
  'skill update': 'local files of the skill',
  'skill topics': 'topics shipped with the CLI',
  'skill read': 'topics shipped with the CLI',
  'skill search': 'topics shipped with the CLI',
  'skill personalize': 'a write to a local skill file',
}

test('--raw prints the answer of the service as it came for every command that prints one', async () => {
  const server = createServer((request, response) => {
    request.resume()
    request.on('end', () => {
      const route = `${request.method} ${new URL(request.url, 'http://x').pathname}`
      const body = BODIES[route]

      response.setHeader('Content-Type', 'application/json')

      if (body === undefined) {
        response.statusCode = 404
        response.end(JSON.stringify({ error: `no route ${route}` }))
      } else response.end(body)
    })
  })

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${server.address().port}`
  const config = await mkdtemp(join(tmpdir(), 'giftsofprometheus-raw-'))
  await mkdir(join(config, 'giftsofprometheus'), { mode: 0o700 })
  await writeFile(join(config, 'giftsofprometheus', 'credentials.json'), JSON.stringify({ base, token: 'secret' }), { mode: 0o600 })

  const env = {
    ...process.env,
    GIFTSOFPROMETHEUS_URL: base,
    XDG_CONFIG_HOME: config,
    GIFTSOFPROMETHEUS_NO_UPDATE_CHECK: '1',
    GOP_NO_TELEMETRY: '1',
    GIFTSOFPROMETHEUS_NO_BROWSER: '1',
  }

  const cli = args =>
    new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [executable, ...args], { env, timeout: 10000 })
      let stdout = ''
      let stderr = ''
      child.stdout.on('data', chunk => (stdout += chunk))
      child.stderr.on('data', chunk => (stderr += chunk))
      child.on('error', reject)
      child.on('close', code => resolve({ code, stdout, stderr }))
    })

  try {
    const manifest = JSON.parse((await cli(['--json', 'commands'])).stdout)
    const names = manifest.commands.map(command => command.name)
    // The command a line runs: the longest name of the manifest its arguments start with
    const commandOf = args => names.filter(name => `${args.join(' ')} `.startsWith(`${name} `)).sort((a, b) => b.length - a.length)[0]
    const covered = new Set(PRINTS_ANSWER.map(item => commandOf(item.args)))

    // Every command of the CLI is either checked here or left out with a reason
    for (const name of names) assert.ok(covered.has(name) || name in NOT_HERE, `--raw is not checked for ${name}`)

    for (const { args, route } of PRINTS_ANSWER) {
      const result = await cli(['--raw', ...args])

      assert.equal(result.code, 0, `${args.join(' ')}: ${result.stderr}`)
      assert.equal(result.stdout, `${BODIES[route]}\n`, args.join(' '))
    }
  } finally {
    server.close()
  }
})
