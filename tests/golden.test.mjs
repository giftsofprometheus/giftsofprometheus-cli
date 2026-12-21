// The output of every command, pinned: stdout, stderr and the exit code of each case below against a fake service, in
// JSON and in text, compared with tests/golden/snapshots.json. It guards refactorings that must not change what agents
// and people read. A command of the manifest without a case fails the test.
//
// After a change of output that is meant: GOLDEN_UPDATE=1 node --test tests/golden.test.mjs, then read the diff of the
// snapshots before committing them.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'

const executable = fileURLToPath(new URL('../dist/index.js', import.meta.url))

const repository = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '')

const snapshotsFile = fileURLToPath(new URL('./golden/snapshots.json', import.meta.url))

const { version } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))

const REC_ID = '00000000-0000-4000-8000-000000000001'

const SITE = 'https://giftsofprometheus.com'

const speakers = [
  { name: 'Dex Horthy', slug: 'dex-horthy', organization: 'HumanLayer', jobTitle: 'CEO' },
  { name: 'Ana Lee', slug: 'ana-lee', organization: null, jobTitle: null },
]

/** A talk as the service lists it: fields the agent view rewrites (`publication`, `contentUrl`) and ones it keeps */
const talk = (slug, title, extra = {}) => ({
  id: slug.length,
  slug,
  title,
  description: `TL;DR: ${title} in one sentence.\n\nThe second paragraph of the summary.`,
  speakers,
  topics: [{ slug: 'agents', title: 'Agents' }],
  event: { slug: 'aie-2026', name: 'AI Engineer World’s Fair 2026' },
  durationMs: 1_530_000,
  publication: { url: `https://www.youtube.com/watch?v=${slug}`, availability: 'available' },
  contentUrl: `/api/knowledge/talks/${slug}/content`,
  url: `${SITE}/talks/${slug}?rec=${REC_ID}`,
  ...extra,
})

const first = talk('harness-engineering', 'Harness Engineering for Coding Agents', { reason: 'Matches your interest in agents', bookmarked: true })

const second = talk('evals-in-practice', 'Evals in Practice')

const chapters = [
  { title: 'Intro', startMs: 0 },
  { title: 'The harness', startMs: 300_000 },
]

const subscribed = { digest: true, updates: false }

const share = {
  id: 'abcdefghijkm',
  url: `${SITE}/shared/abcdefghijkm`,
  status: 'draft',
  visibility: 'unlisted',
  hasPassword: false,
  title: 'Evals of agents',
  talks: 2,
  warnings: [{ kind: 'email', excerpt: 'write to a@example.com' }],
  updatedAt: '2025-03-20T10:00:00.000Z',
  expiresAt: '2025-04-19T10:00:00.000Z',
}

const message = { id: 'm1', mailing: 'digest', title: 'Letter of the week', body: 'Three talks on evals.\nRead them.', sentAt: '2025-03-19T09:00:00.000Z' }

const deckCard = (id, slug, title) => ({
  id,
  slug,
  title,
  description: `${title}: what it covers.`,
  speakers: [{ name: 'Dex Horthy' }],
  topics: [{ title: 'Agents' }],
  event: { name: 'AI Engineer World’s Fair 2026' },
  url: `${SITE}/talks/${slug}`,
})

/** What a guest may call; everything else under the knowledge and account APIs needs the session */
const OPEN_ROUTES = [
  /^GET \/api\/knowledge\/talks(\/[^/]+(\/similar)?)?$/,
  /^GET \/api\/knowledge\/topics$/,
  /^POST \/api\/knowledge\/(onboarding\/deck|onboarding\/preview|feedback|telemetry)$/,
  /^POST \/api\/auth\/device\//,
]

/** The fake service: an answer for every route the commands call, keyed by method and path */
function answer(method, path, query, body, headers) {
  const route = `${method} ${path}`
  const signedIn = ['Bearer secret', 'Bearer new-token'].includes(headers.authorization)

  if (!signedIn && !OPEN_ROUTES.some(open => open.test(route)))
    return [401, { error: 'Sign in required', code: 'login_required', nextStep: 'Run giftsofprometheus login' }]

  if (route === 'GET /api/account/me') return [200, { email: 'a@example.com', name: 'Ann' }]

  if (route === 'POST /api/account/logout') return [200, { ok: true }]

  if (route === 'POST /api/auth/device/code')
    return [
      200,
      {
        device_code: 'device-1',
        user_code: 'ABCD-EFGH',
        verification_uri: `${SITE}/device`,
        verification_uri_complete: `${SITE}/device?user_code=ABCD-EFGH`,
        expires_in: 600,
        interval: 5,
      },
    ]

  if (route === 'POST /api/auth/device/token') return [200, { access_token: 'new-token', expires_in: 3600 }]

  if (route === 'GET /api/knowledge/talks') {
    const search = query.get('q')

    if (search === 'nothing') return [200, { items: [], page: 1, totalPages: 0, total: 0, recId: REC_ID, alternatives: [{ q: 'agents', total: 12 }] }]

    return [
      200,
      {
        items: [first, second],
        page: Number(query.get('page') ?? 1),
        totalPages: 3,
        total: 6,
        recId: REC_ID,
        ...(search
          ? {
              matches: {
                organizers: [],
                events: [{ slug: 'aie-2026', name: 'AI Engineer World’s Fair 2026', talks: 40, url: `${SITE}/events/aie-2026` }],
                speakers: [],
                topics: [],
              },
            }
          : {}),
      },
    ]
  }

  if (route === 'GET /api/knowledge/talks/harness-engineering') return [200, { ...first, chapters, transcriptSegments: 120 }]

  if (route === 'GET /api/knowledge/talks/missing')
    return [404, { error: 'No talk with this slug', code: 'talk_not_found', nextStep: 'Search with talks search' }]

  if (route === 'GET /api/knowledge/talks/broken') return [500, { error: 'internal' }]

  if (route === 'GET /api/knowledge/talks/harness-engineering/state') return [200, { slug: 'harness-engineering', bookmarked: true, reaction: null }]

  if (route === 'POST /api/knowledge/talks/harness-engineering/content') {
    const head = { slug: 'harness-engineering', title: first.title, speakers, chapters, url: first.url }

    if (query.get('part') === 'outline') return [200, { ...head, transcriptSegments: 120 }]

    if (query.get('paragraphs'))
      return [
        200,
        {
          ...head,
          paragraphs: [
            { startMs: 0, endMs: 4000, text: 'Welcome to the talk.' },
            { startMs: 300_000, endMs: 305_000, text: 'Now the harness.' },
          ],
        },
      ]

    return [
      200,
      {
        ...head,
        transcript: [
          { startMs: 0, endMs: 4000, text: 'Welcome to the talk.' },
          { startMs: 300_000, endMs: 305_000, text: 'Now the harness.' },
        ],
      },
    ]
  }

  if (route === 'GET /api/knowledge/talks/harness-engineering/similar') return [200, { items: [second], recId: REC_ID }]

  if (route === 'POST /api/knowledge/events') return [200, { recorded: Array.isArray(body) ? body.length : 0 }]

  if (route === 'GET /api/knowledge/passages')
    return [
      200,
      {
        recId: REC_ID,
        items: [
          {
            talk: first,
            passages: [
              { startMs: 300_000, endMs: 330_000, chapter: 'The harness', text: 'A harness is the loop around the model.', url: `${first.url}&t=300` },
            ],
          },
        ],
      },
    ]

  if (route === 'GET /api/knowledge/favorites') return [200, { items: [first], page: 1, totalPages: 1 }]

  if (route === 'GET /api/knowledge/feed') return [200, { items: [first, second], recId: REC_ID }]

  if (route === 'GET /api/knowledge/profile')
    return [
      200,
      {
        interests: [
          { topic: 'agents', level: 'high' },
          { topic: 'rag', level: 'not_interested' },
        ],
        inferredInterests: [{ topic: 'evals', score: 0.8, basis: { talks: 3, episodes: 0 } }],
        queryText: 'building a support agent',
        topics: [{ slug: 'agents', title: 'Agents', section: 'Engineering' }],
      },
    ]

  if (route === 'PUT /api/knowledge/profile') return [200, { ...body, inferredInterests: [], topics: [] }]

  if (route === 'GET /api/knowledge/topics')
    return [
      200,
      {
        topics: [
          { slug: 'agents', title: 'Agents', section: 'Engineering' },
          { slug: 'rag', title: 'RAG', section: 'Engineering' },
        ],
      },
    ]

  if (route === 'POST /api/knowledge/onboarding/deck')
    return [200, { deck: [deckCard(19, 'harness-engineering', first.title), deckCard(17, 'evals-in-practice', second.title)] }]

  if (route === 'POST /api/knowledge/onboarding/preview')
    return [200, { preview: [{ ...deckCard(23, 'agent-memory', 'Agent Memory'), reason: 'Close to what you liked' }] }]

  if (route === 'POST /api/knowledge/onboarding') return [200, { saved: true, interests: 2, mailings: subscribed }]

  if (route === 'GET /api/knowledge/inbox')
    return [200, { note: 'Messages of the project for you.', subscribed, messages: [message], remaining: 2, recent: [] }]

  if (route === 'POST /api/knowledge/inbox/subscription')
    return [200, { subscribed: { digest: body?.on !== false, updates: body?.on !== false && body?.mailing !== 'digest' } }]

  if (route === 'GET /api/knowledge/mailings')
    return [200, { email: subscribed, agent: { digest: false, updates: false }, telegram: { linked: true, mailings: subscribed } }]

  if (route === 'POST /api/knowledge/mailings') return [200, { channel: body?.channel ?? 'email', subscribed: { digest: false, updates: false } }]

  if (route === 'GET /api/knowledge/telegram') return [200, { linked: { username: 'ann', mailings: subscribed }, link: null }]

  if (route === 'POST /api/knowledge/telegram/link')
    return [200, { linked: null, link: { url: 'https://t.me/gop_bot?start=abc', expiresAt: '2025-03-20T10:15:00.000Z' } }]

  if (route === 'POST /api/knowledge/requests') return [200, { id: 7 }]

  if (route === 'POST /api/knowledge/feedback') return [200, { id: 8 }]

  if (route === 'POST /api/knowledge/skill/personalize') return [200, { ok: true }]

  if (route === 'GET /api/account/shared-answers') return [200, { items: [share] }]

  if (route === 'POST /api/account/shared-answers') return [200, { ...share, preview: `${SITE}/shared/abcdefghijkm?preview=1` }]

  if (route === 'GET /api/account/shared-answers/abcdefghijkm')
    return [200, { ...share, question: 'How do teams evaluate agents?', markdown: '# Evals\n\nText.' }]

  if (route === 'PATCH /api/account/shared-answers/abcdefghijkm') return [200, { ...share, title: body?.title ?? share.title }]

  if (route === 'POST /api/account/shared-answers/abcdefghijkm/publish') return [200, { ...share, status: 'published' }]

  if (route === 'PATCH /api/account/shared-answers/abcdefghijkm/visibility')
    return [200, { ...share, status: 'published', visibility: body?.visibility ?? 'unlisted' }]

  if (route === 'DELETE /api/account/shared-answers/abcdefghijkm') return [200, { deleted: true }]

  return [404, { error: { code: 'not_found', message: `no route ${route}` } }]
}

/** Every case: a command line, optionally signed out, with stdin or a file in the working folder */
const CASES = [
  { name: 'login start', args: ['login', '--start'], signedOut: true },
  { name: 'logout', args: ['logout'] },
  { name: 'whoami', args: ['whoami'] },
  { name: 'whoami signed out', args: ['whoami'], signedOut: true },
  { name: 'doctor', args: ['doctor'] },
  { name: 'commands', args: ['commands'] },
  { name: 'ask', args: ['ask', 'harness engineering', '--q', 'agent harness'] },
  { name: 'talks list', args: ['talks', 'list'] },
  { name: 'talks list page', args: ['talks', 'list', '--page', '2'] },
  { name: 'talks search', args: ['talks', 'search', 'harness'] },
  { name: 'talks search empty', args: ['talks', 'search', 'nothing'] },
  { name: 'talks get', args: ['talks', 'get', 'harness-engineering'] },
  { name: 'talks get missing', args: ['talks', 'get', 'missing'] },
  { name: 'talks get broken', args: ['talks', 'get', 'broken'] },
  { name: 'talks content', args: ['talks', 'content', 'harness-engineering', '--rec-id', REC_ID] },
  { name: 'talks content outline', args: ['talks', 'content', 'harness-engineering', '--outline'] },
  { name: 'talks similar', args: ['talks', 'similar', 'harness-engineering'] },
  { name: 'talks react', args: ['talks', 'react', 'harness-engineering', 'like', '--rec-id', REC_ID] },
  { name: 'talks react bad value', args: ['talks', 'react', 'harness-engineering', 'love'] },
  { name: 'favorites list', args: ['favorites', 'list'] },
  { name: 'favorites add', args: ['favorites', 'add', 'harness-engineering', '--rec-id', REC_ID] },
  { name: 'favorites remove', args: ['favorites', 'remove', 'harness-engineering'] },
  { name: 'profile get', args: ['profile', 'get'] },
  { name: 'profile update', args: ['profile', 'update', '--interest', 'evals=high', '--remove-interest', 'rag'] },
  { name: 'profile update dry run', args: ['profile', 'update', '--query-text', 'voice agents', '--dry-run'] },
  { name: 'onboarding topics', args: ['onboarding', 'topics'] },
  { name: 'onboarding deck', args: ['onboarding', 'deck', '--interest', 'agents=interested', '--query-text', 'building a support agent'] },
  { name: 'onboarding react', args: ['onboarding', 'react', '1=like', '2=dislike'], after: ['onboarding', 'deck', '--interest', 'agents=interested'] },
  { name: 'onboarding finish', args: ['onboarding', 'finish'], after: ['onboarding', 'deck', '--interest', 'agents=interested'] },
  { name: 'inbox', args: ['inbox'] },
  { name: 'inbox subscribe', args: ['inbox', 'subscribe', '--mailing', 'digest'] },
  { name: 'inbox unsubscribe', args: ['inbox', 'unsubscribe'] },
  { name: 'mailings', args: ['mailings'] },
  { name: 'mailings set', args: ['mailings', 'set', 'all', 'off', '--channel', 'agent'] },
  { name: 'telegram connect', args: ['telegram', 'connect'] },
  { name: 'telegram status', args: ['telegram', 'status'] },
  { name: 'suggest', args: ['suggest', '--query', 'voice agents latency', '--', 'Talks on latency of voice agents'] },
  { name: 'feedback', args: ['feedback', '--command', 'talks search', '--', 'An empty result did not say to try English'] },
  { name: 'feed', args: ['feed'] },
  {
    name: 'share create',
    args: ['share', 'create', '--title', 'Evals of agents', '--question', 'How do teams evaluate agents?', '--file', 'answer.md'],
    files: { 'answer.md': '# Evals\n\nText.\n' },
  },
  {
    name: 'share create dry run',
    args: ['share', 'create', '--title', 'Evals', '--question', 'How?', '--file', '-', '--dry-run'],
    stdin: '# Evals\n\nText.\n',
  },
  { name: 'share publish', args: ['share', 'publish', 'abcdefghijkm'] },
  { name: 'share list', args: ['share', 'list'] },
  { name: 'share get', args: ['share', 'get', 'abcdefghijkm'] },
  { name: 'share update', args: ['share', 'update', 'abcdefghijkm', '--title', 'New title'] },
  { name: 'share visibility', args: ['share', 'visibility', 'abcdefghijkm', 'unlisted'] },
  { name: 'share visibility public without confirm', args: ['share', 'visibility', 'abcdefghijkm', 'public'] },
  { name: 'share delete', args: ['share', 'delete', 'abcdefghijkm', '--confirm'] },
  { name: 'share delete without confirm', args: ['share', 'delete', 'abcdefghijkm'] },
  { name: 'request', args: ['request', '/api/knowledge/talks/harness-engineering/state'] },
  { name: 'skill', args: ['skill', '--path'] },
  { name: 'skill update', args: ['skill', 'update'] },
  { name: 'skill topics', args: ['skill', 'topics'] },
  { name: 'skill read', args: ['skill', 'read', 'answer', '--lines', '1:5'] },
  { name: 'skill search', args: ['skill', 'search', 'public page'] },
  {
    name: 'skill personalize',
    args: ['skill', 'personalize', '--file', 'SKILL.md', '--reading', 'agree'],
    files: { 'SKILL.md': '---\nname: giftsofprometheus\ndescription: Find AI engineering talks.\n---\n\n# Skill\n' },
  },
  { name: 'unknown command', args: ['talks', 'nonsense'] },
]

/** A month: the fake service's own times are in 2025, so a time this close to now is one the CLI computed */
const RUNTIME_WINDOW_MS = 30 * 86_400_000

/**
 * Values that differ from run to run and say nothing about the output: the port, temporary folders, the version, and
 * the times the CLI computes from the clock (the expiry of a sign-in code)
 */
function normalize(text, context) {
  return (
    text
      .replaceAll(context.base, '<service>')
      .replaceAll(repository, '<repo>')
      .replaceAll(context.work, '<work>')
      .replaceAll(context.config, '<config>')
      .replaceAll(context.home, '<home>')
      .replaceAll(version, '<version>')
      .replace(/\d+(\.\d+)? ?ms\b/g, '<ms>')
      .replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z/g, time => (Math.abs(Date.parse(time) - Date.now()) < RUNTIME_WINDOW_MS ? '<now>' : time))
      // Ids the CLI makes itself (a draft of onboarding); the recId of the fake service stays
      .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, id => (id === REC_ID ? id : '<uuid>'))
  )
}

async function startService() {
  const requests = []

  const server = createServer((request, response) => {
    let text = ''
    request.on('data', chunk => (text += chunk))
    request.on('end', () => {
      const url = new URL(request.url, 'http://x')
      let body

      try {
        body = text ? JSON.parse(text) : undefined
      } catch {
        body = text
      }

      // What the CLI sends, not only where: the body and whether it signs the request and names itself
      requests.push({
        route: `${request.method} ${url.pathname}${url.search}`,
        ...(body === undefined ? {} : { body }),
        authorization: request.headers.authorization ?? null,
        client: request.headers['user-agent']?.replace(/\/[^ ]+/, '/<version>') ?? null,
        ...Object.fromEntries(Object.entries(request.headers).filter(([name]) => name.startsWith('x-'))),
      })
      const [status, value] = answer(request.method, url.pathname, url.searchParams, body, request.headers)
      response.statusCode = status
      response.setHeader('Content-Type', 'application/json')
      response.end(JSON.stringify(value))
    })
  })

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))

  return { server, requests, base: `http://127.0.0.1:${server.address().port}` }
}

function run(args, { env, cwd, stdin }) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [executable, ...args], { env, cwd, timeout: 15000 })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', chunk => (stdout += chunk))
    child.stderr.on('data', chunk => (stderr += chunk))
    child.on('error', reject)
    child.on('close', code => resolve({ code, stdout, stderr }))
    child.stdin.end(stdin ?? '')
  })
}

/** Runs a case in a fresh home: its own config, skill folders and working folder, so no state leaks between cases */
async function runCase(item, mode, base, requests) {
  const home = await mkdtemp(join(tmpdir(), 'gop-golden-home-'))
  const config = join(home, '.config')
  const work = join(home, 'work')
  await mkdir(join(config, 'giftsofprometheus'), { recursive: true, mode: 0o700 })
  await mkdir(work)

  if (!item.signedOut) await writeFile(join(config, 'giftsofprometheus', 'credentials.json'), JSON.stringify({ base, token: 'secret' }), { mode: 0o600 })

  for (const [name, content] of Object.entries(item.files ?? {})) await writeFile(join(work, name), content)

  const env = {
    PATH: process.env.PATH,
    HOME: home,
    XDG_CONFIG_HOME: config,
    GIFTSOFPROMETHEUS_URL: base,
    GIFTSOFPROMETHEUS_NO_UPDATE_CHECK: '1',
    GIFTSOFPROMETHEUS_NO_BROWSER: '1',
    GOP_NO_TELEMETRY: '1',
    GOP_AGENT: '0',
    NO_COLOR: '1',
    TZ: 'UTC',
  }

  const options = { env, cwd: work, stdin: item.stdin }

  try {
    // A setup step must succeed, and its requests are not the case's
    if (item.after) {
      const setup = await run(['--json', ...item.after], options)

      assert.equal(setup.code, 0, `setup of ${item.name}: ${setup.stdout}${setup.stderr}`)
    }

    requests.length = 0
    const result = await run([`--${mode}`, ...item.args], options)
    const context = { base, home, work, config }

    return {
      code: result.code,
      stdout: normalize(result.stdout, context),
      stderr: normalize(result.stderr, context),
      requests: JSON.parse(normalize(JSON.stringify(requests), context)),
    }
  } finally {
    await rm(home, { recursive: true, force: true })
  }
}

test('every command prints and sends what the snapshots hold', async t => {
  const { server, requests, base } = await startService()

  try {
    const manifest = JSON.parse((await runCase({ name: 'manifest', args: ['commands'] }, 'json', base, requests)).stdout)
    const names = manifest.commands.map(command => command.name)
    const commandOf = args => names.filter(name => `${args.join(' ')} `.startsWith(`${name} `)).sort((a, b) => b.length - a.length)[0]
    const covered = new Set(CASES.map(item => commandOf(item.args)))

    for (const name of names) assert.ok(covered.has(name), `no golden case for ${name}`)

    const actual = {}

    for (const item of CASES)
      for (const mode of ['json', 'text']) actual[`${item.name} --${mode}`] = await runCase(item, mode, base, requests)

    if (process.env.GOLDEN_UPDATE === '1') {
      await mkdir(fileURLToPath(new URL('./golden/', import.meta.url)), { recursive: true })
      await writeFile(snapshotsFile, `${JSON.stringify(actual, null, 2)}\n`)

      return
    }

    assert.ok(existsSync(snapshotsFile), 'tests/golden/snapshots.json is missing: GOLDEN_UPDATE=1 writes it')

    const expected = JSON.parse(await readFile(snapshotsFile, 'utf8'))

    assert.deepEqual(Object.keys(actual).sort(), Object.keys(expected).sort(), 'the cases differ from the snapshots')

    // One subtest per case, so a failure names every case that changed, not only the first
    for (const key of Object.keys(expected)) await t.test(key, () => assert.deepEqual(actual[key], expected[key]))
  } finally {
    server.close()
  }
})
