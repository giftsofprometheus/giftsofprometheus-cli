import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { cp, mkdir, mkdtemp, rm, symlink } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'

const executable = fileURLToPath(new URL('../dist/index.js', import.meta.url))

const talk = {
  id: 7,
  slug: 'agents-building-agents',
  title: 'Агенты создают агентов',
  description: 'Coding агент улучшает production-агента.\n\n- **Цикл с откатом** — каждая гипотеза в своей ветке.',
  publication: { platform: 'youtube', url: 'https://www.youtube.com/watch?v=x' },
  speakers: [{ id: 1, name: 'Alfonso Graziano', organization: 'Nearform', jobTitle: 'Staff Engineer' }],
  topics: [{ slug: 'evals', title: 'Evals и бенчмарки' }],
  durationMs: 1814000,
  event: { name: "AI Engineer World's Fair 2026", year: 2026 },
}

const recId = '6f1c2a40-1111-4a2b-9c3d-0123456789ab'

// DEL and C1 characters: JSON.stringify keeps them, and a terminal may interpret them
// oxlint-disable-next-line no-control-regex -- the tests assert that control characters are absent
const control = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/

const routes = {
  'POST /api/auth/device/code': { user_code: 'ABCD-1234', device_code: 'dc', interval: 1, expires_in: 30 },
  'POST /api/auth/device/token': { access_token: 'tok', expires_in: 2592000 },
  'GET /api/account/me': { email: 'reader@example.com' },
  'GET /api/knowledge/talks?page=1': { items: [{ ...talk, title: 'Агенты \u001b]52;c;x\u0007создают агентов' }], page: 1, totalPages: 3, total: 50 },
  'GET /api/knowledge/talks/agents-building-agents': talk,
  'POST /api/knowledge/talks/agents-building-agents/content': {
    id: 7,
    title: 'Agents Building Agents',
    speakers: talk.speakers,
    chapters: [
      { title: 'Введение', startMs: 0 },
      { title: 'Архитектура', startMs: 114000 },
    ],
    transcript: [
      { startMs: 60000, text: 'So today we will see.' },
      { startMs: 120000, text: 'An agent is an LLM in a loop.' },
    ],
  },
  'POST /api/knowledge/events': { accepted: 1 },
  'GET /api/knowledge/talks': { items: [], page: 1, totalPages: 1, total: 0 },
  'GET /api/knowledge/talks?q=-foo&page=1': { recId, items: [talk], page: 1, totalPages: 2, total: 30 },
  'GET /api/knowledge/talks?q=lenny&page=1': {
    recId,
    items: [],
    page: 1,
    totalPages: 1,
    total: 0,
    matches: {
      organizers: [{ slug: 'lennys-podcast', name: "Lenny's Podcast", talks: 7, url: 'https://giftsofprometheus.com/organizers/lennys-podcast' }],
      events: [
        {
          slug: 'lenny-live-2027',
          name: 'Lenny Live 2027',
          talks: 0,
          url: 'https://giftsofprometheus.com/events/lenny-live-2027',
          date: '2027-03-12T09:00:00.000Z',
          event: null,
        },
      ],
      speakers: [{ slug: 'lenny-rachitsky', name: 'Lenny Rachitsky', talks: 1, url: 'https://giftsofprometheus.com/speakers/lenny-rachitsky' }],
      topics: [],
    },
  },
  'GET /api/knowledge/talks?q=flaky%20retry%20budget%20llm%20evals%20pipeline&page=1': {
    recId,
    items: [],
    page: 1,
    totalPages: 1,
    total: 0,
    queryWords: 6,
    weak: true,
    alternatives: [
      { q: 'flaky evals', total: 7 },
      { q: 'retry budget llm', total: 6 },
    ],
  },
  // A typo of one word; and an older service (no `queryWords`) that answers page 2 of an empty search with page 1
  'GET /api/knowledge/talks?q=lenyy&page=1': { recId, items: [], page: 1, totalPages: 1, total: 0, queryWords: 1, weak: true },
  'GET /api/knowledge/talks?q=lenyy%20podcast&page=2': { recId, items: [], page: 1, totalPages: 1, total: 0 },
  // A few talks of 3 words, no shorter query: they may already answer
  'GET /api/knowledge/talks?q=prompt%20cache%20warmup&page=1': { recId, items: [talk], page: 1, totalPages: 1, total: 1, queryWords: 3, weak: true },
  // The service counts «llms» and «llm» once: 2 words and no talks is weak, 2 words with 2 talks is not
  'GET /api/knowledge/talks?q=llms%20llm%20routing&page=1': { recId, items: [talk, talk], page: 1, totalPages: 1, total: 2, queryWords: 2 },
  'GET /api/knowledge/talks?page=2&organizer=lennys-podcast': { items: [talk], page: 2, totalPages: 3, total: 50 },
  'GET /api/knowledge/favorites?page=1&limit=1': { items: [talk], page: 1, totalPages: 2, total: 2 },
  'GET /api/knowledge/feed': { recId, items: [{ ...talk, reason: 'Похоже на ваши интересы' }] },
  'GET /api/knowledge/profile': {
    interests: [{ topic: 'evals', level: 'high' }],
    inferredInterests: [
      { topic: 'rag', score: 1, basis: { talks: 3, episodes: 0 } },
      { topic: 'voice', score: 0.6, basis: { talks: 0, episodes: 2 } },
    ],
    queryText: '',
    topics: [
      { slug: 'evals', title: 'Evals и бенчмарки', section: 'quality' },
      { slug: 'rag', title: 'RAG, поиск и эмбеддинги', section: 'data' },
      { slug: 'voice', title: 'Голосовые агенты', section: 'interfaces' },
    ],
    needsOnboarding: false,
  },
  'GET /api/knowledge/raw': { text: 'a\u009b31mb' },
  'GET /api/knowledge/talks/evil': { ...talk, id: 8, slug: 'ev\u009b31mil' },
  'POST /api/knowledge/talks/renamed/content': { title: 'Renamed', speakers: [], chapters: [], segments: [], transcriptSegments: 5 },
  'POST /api/knowledge/talks/renamed/content?part=outline': { title: 'Renamed', speakers: [], chapters: [], segments: [] },
  'GET /api/knowledge/talks/renamed': { ...talk, id: 9, slug: 'renamed' },
  'GET /api/knowledge/talks?q=broken&page=1': { items: [{ ...talk, slug: '\ud800' }], page: 1, totalPages: 1 },
}

async function harness(program = executable) {
  const config = await mkdtemp(join(tmpdir(), 'giftsofprometheus-human-'))

  const server = createServer((request, response) => {
    // These routes are of a service before paragraphs, which ignores the request for them
    const body = routes[`${request.method} ${request.url?.replace(/[?&]paragraphs=1$/, '')}`]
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
      const child = spawn(process.execPath, [program, ...args], {
        env: {
          ...process.env,
          GIFTSOFPROMETHEUS_URL: base,
          XDG_CONFIG_HOME: config,
          GIFTSOFPROMETHEUS_NO_UPDATE_CHECK: '1',
          GOP_NO_TELEMETRY: '1',
          GIFTSOFPROMETHEUS_NO_BROWSER: '1',
          // Tests read text unless they pass --json: under an agent or in a pipe the CLI would print JSON
          GOP_OUTPUT: 'text',
          // A person runs these, also when the tests run under an agent
          GOP_AGENT: '0',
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

  return { cli, close: () => new Promise(resolve => server.close(resolve)) }
}

test('without --json commands print text for a person; with --json the same commands print JSON', async () => {
  const h = await harness()

  try {
    // The agent contract is unchanged: doctor names the plain command, talks content keeps its hint
    assert.equal(
      JSON.parse((await h.cli(['--json', 'doctor'])).stdout).nextStep,
      'Sign in when the user agrees: run giftsofprometheus login --start and follow its nextStep'
    )

    // A weak search of a guest: stdout stays the service's JSON with `alternatives`, stderr names the shorter query to run and
    // says that transcript search needs a sign-in the user agrees to
    const weakGuest = await h.cli(['--json', 'talks', 'search', 'flaky retry budget llm evals pipeline'])
    assert.deepEqual(JSON.parse(weakGuest.stdout).alternatives, [
      { q: 'flaky evals', total: 7 },
      { q: 'retry budget llm', total: 6 },
    ])
    assert.equal(
      weakGuest.stderr,
      "Next: no talk has every word; shorter queries from these words: 'flaky evals' (7), 'retry budget llm' (6); run giftsofprometheus talks search -- 'flaky evals'. Then, a task or a question is searched in the transcripts (ask), which needs sign-in: tell the user in one line and offer it; do not start login without their agreement. Last, if the catalog lacks the topic, offer to send it to the editor (suggest, which needs sign-in) and send only the text the user agreed to.\n"
    )
    // A few talks are read first; the service, not a split of the query, decides that a result is weak
    assert.match(
      (await h.cli(['--json', 'talks', 'search', 'prompt cache warmup'])).stderr,
      /^Next: few talks have every word: answer only with those that match the request and say plainly that there are few, without neighbouring talks; if none match, drop a word that is not a topic, a technology or a name/
    )
    // A strong result has no hint to search on; a guest learns what the found talks are without the account
    assert.match((await h.cli(['--json', 'talks', 'search', 'llms llm routing'])).stderr, /^Next: a talk's `description` is the site's summary of it/)
    // One word that nothing has: a typo or another term
    assert.match((await h.cli(['--json', 'talks', 'search', 'lenyy'])).stderr, /^Next: no talk has this word, and typos are not corrected/)
    // A name that matched is listed by its filter, not called a typo
    assert.match((await h.cli(['--json', 'talks', 'search', 'lenny'])).stderr, /^Next: no talk has every word, but the names above match/)
    assert.equal((await h.cli(['--json', 'talks', 'search', '--page', '2', 'lenyy podcast'])).stderr, '')
    assert.match((await h.cli(['--json', 'talks', 'search', '--', '-foo'])).stderr, /^Next: a talk's `description` is the site's summary/)

    const login = await h.cli(['login'])
    assert.equal(login.code, 0, login.stderr)
    assert.equal(login.stdout, 'Signed in. The session lasts 30 days.\n')
    assert.match(login.stderr, /confirm the code ABCD-1234/)

    assert.equal((await h.cli(['whoami'])).stdout, 'Signed in as reader@example.com\n')

    const list = await h.cli(['talks', 'list'])
    assert.match(list.stdout, /^1\. Агенты \]52;c;xсоздают агентов\n {3}Alfonso Graziano \(Nearform\) · AI Engineer World's Fair 2026 · 30 min\n/)
    assert.match(list.stdout, /\/talks\/agents-building-agents\n/)
    assert.match(list.stdout, /Page 1 of 3 · 50 talks · next: giftsofprometheus talks list --page 2\n$/)
    // oxlint-disable-next-line no-control-regex -- asserts that control characters from the service do not reach the terminal
    assert.doesNotMatch(list.stdout, /[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/)

    const get = await h.cli(['talks', 'get', 'agents-building-agents'])
    assert.match(get.stdout, /Alfonso Graziano, Staff Engineer, Nearform/)
    assert.match(get.stdout, /Topics: Evals и бенчмарки/)
    assert.match(get.stdout, /- Цикл с откатом — каждая/, 'Markdown bold is not printed as asterisks')
    assert.match(get.stdout, /Video: https:\/\/www\.youtube\.com\/watch\?v=x/)
    assert.match(get.stderr, /^Next: the full transcript/)

    const content = await h.cli(['talks', 'content', 'agents-building-agents'])
    assert.match(content.stdout, /## Введение\n\[1:00\] So today we will see\.\n\n## Архитектура\n\[2:00\] An agent is an LLM in a loop\.\n$/)

    assert.equal((await h.cli(['favorites', 'add', 'agents-building-agents'])).stdout, 'Saved agents-building-agents to favorites.\n')

    const profile = await h.cli(['profile', 'get'])
    assert.match(profile.stdout, /Very interested:\n {2}Evals и бенчмарки\n/)
    assert.match(profile.stdout, /From your activity \(not saved\):\n {2}RAG, поиск и эмбеддинги .*— 3 talks.*\n {2}Голосовые агенты .*— 2 search sessions/)

    const contentJson = await h.cli(['--json', 'talks', 'content', 'agents-building-agents'])
    assert.equal(
      contentJson.stderr,
      'Next: similar talks — giftsofprometheus talks similar agents-building-agents; save it if the user asks — giftsofprometheus favorites add agents-building-agents\n'
    )

    // Next-page commands keep the query after `--` and the page size; lists with a recId show how to pass it on
    const search = await h.cli(['talks', 'search', '--', '-foo'])
    assert.match(search.stdout, /next: giftsofprometheus talks search --page 2 -- '-foo'\n/)
    // Search is public: with an expired session its recId is an anonymous one, which the service accepts only from the site
    assert.doesNotMatch(search.stdout, /--rec-id/)

    // A search names the organizers and speakers it matches, with the command that lists an organizer's talks
    const named = await h.cli(['talks', 'search', 'lenny'])
    assert.equal(
      named.stdout,
      [
        'Matches by name',
        'Organizers',
        "  Lenny's Podcast · 7 talks",
        '    giftsofprometheus talks list --organizer lennys-podcast',
        'Conferences',
        '  Lenny Live 2027 · 2027-03-12',
        '    https://giftsofprometheus.com/events/lenny-live-2027',
        'Speakers',
        '  Lenny Rachitsky · 1 talk',
        '    https://giftsofprometheus.com/speakers/lenny-rachitsky',
        '',
        "Nothing found. Search the transcripts instead: giftsofprometheus ask -- 'lenny'",
        '',
      ].join('\n')
    )
    // A weak search: a person gets the shorter queries as commands; a signed-in agent is sent to ask
    const weak = await h.cli(['talks', 'search', 'flaky retry budget llm evals pipeline'])
    assert.match(
      weak.stdout,
      /Shorter queries from these words:\n {2}giftsofprometheus talks search -- 'flaky evals' {2}\(7 talks\)\n {2}giftsofprometheus talks search -- 'retry budget llm' {2}\(6 talks\)\n$/
    )
    assert.equal(weak.stderr, '')
    const weakMember = await h.cli(['--json', 'talks', 'search', 'flaky retry budget llm evals pipeline'])
    assert.match(
      weakMember.stderr,
      /Then, a task or a question is searched in the transcripts: giftsofprometheus ask --q '<in the user language>' -- '<the core in English>'\. Last, if the catalog lacks the topic, offer to send it to the editor \(giftsofprometheus suggest --query 'flaky retry budget llm evals pipeline' -- '<the request in the user words>'\) and send only the text the user agreed to\.\n$/
    )
    // The suggested command parses: it reaches the service (404 of the stub), not a usage error
    const suggested = await h.cli(['--json', 'ask', '--q', 'по-русски', '--', 'the core in English'])
    assert.equal(JSON.parse(suggested.stderr).error.status, 404, suggested.stderr)

    const organizer = await h.cli(['talks', 'list', '--organizer', 'lennys-podcast', '--page', '2'])
    assert.match(organizer.stdout, /next: giftsofprometheus talks list --organizer 'lennys-podcast' --page 3\n$/)
    assert.match((await h.cli(['favorites', 'list', '--limit', '1'])).stdout, /next: giftsofprometheus favorites list --page 2 --limit '1'\n/)
    const feed = await h.cli(['feed'])
    assert.match(feed.stdout, /Why: Похоже на ваши интересы/)
    assert.match(feed.stdout, new RegExp(`talks content <slug> --rec-id ${recId}\\n.*favorites add <slug> --rec-id ${recId}\\n$`))

    // Server text never reaches the terminal with control characters: the JSON fallback escapes them, hints drop them
    const raw = await h.cli(['request', '/api/knowledge/raw'])
    assert.doesNotMatch(raw.stdout, control)
    assert.equal(JSON.parse(raw.stdout).text, 'a\u009b31mb')
    const evil = await h.cli(['talks', 'get', 'evil'])
    assert.doesNotMatch(evil.stdout + evil.stderr, control)

    // An unexpected shape, or one the text form cannot show, prints the JSON instead of failing
    const renamed = await h.cli(['talks', 'content', 'renamed'])
    assert.equal(renamed.code, 0)
    assert.deepEqual(JSON.parse(renamed.stdout).segments, [])
    const outline = await h.cli(['talks', 'content', 'renamed', '--outline'])
    assert.equal(outline.code, 0, outline.stderr)
    assert.deepEqual(JSON.parse(outline.stdout).segments, [])
    assert.equal((await h.cli(['--json', 'talks', 'content', 'renamed', '--outline'])).code, 1, '--json fails on it as before')
    const broken = await h.cli(['talks', 'search', 'broken'])
    assert.equal(broken.code, 0, broken.stderr)
    assert.equal(JSON.parse(broken.stdout).items.length, 1)

    // Raw API access keeps JSON: it has no text form
    assert.equal(JSON.parse((await h.cli(['request', '/api/account/me'])).stdout).email, 'reader@example.com')

    assert.deepEqual(JSON.parse((await h.cli(['--json', 'whoami'])).stdout), { email: 'reader@example.com' })
    assert.equal(JSON.parse((await h.cli(['--json', 'talks', 'list'])).stdout).totalPages, 3)
  } finally {
    await h.close()
  }
})

// Copies the package to where a launcher keeps it, so the CLI sees the same path as when that launcher runs it
async function launched(...path) {
  const packageRoot = join(await mkdtemp(join(tmpdir(), 'giftsofprometheus-launcher-')), ...path, 'node_modules', '@giftsofprometheus', 'cli')
  const source = fileURLToPath(new URL('../', import.meta.url))
  await mkdir(packageRoot, { recursive: true })

  for (const entry of ['dist', 'skills', 'package.json']) await cp(join(source, entry), join(packageRoot, entry), { recursive: true })
  await symlink(join(source, 'node_modules'), join(packageRoot, 'node_modules'))

  return harness(join(packageRoot, 'dist', 'index.js'))
}

test('hints name the launcher that ran the CLI for a person; --json keeps the plain command', async () => {
  // The layout bunx leaves in its cache: <tmp>/bunx-<uid>-<package>/node_modules/@giftsofprometheus/cli
  const bunx = await launched('bunx-1000-@giftsofprometheus', 'cli@latest')

  try {
    assert.match(
      (await bunx.cli(['talks', 'get', 'agents-building-agents'])).stderr,
      /^Next: the full transcript — bunx @giftsofprometheus\/cli talks content agents-building-agents/
    )
    assert.equal(
      (await bunx.cli(['--json', 'talks', 'get', 'agents-building-agents'])).stderr,
      "Next: the full transcript — giftsofprometheus talks content agents-building-agents (asks the user to sign in in the browser first). Until then `description` is all there is: the site's summary of the talk, not the speakers' words.\n"
    )
  } finally {
    await bunx.close()
  }

  const npx = await launched('_npx', '0123abcd')

  try {
    assert.equal(
      JSON.parse((await npx.cli(['--json', 'doctor'])).stdout).nextStep,
      'Sign in when the user agrees: run giftsofprometheus login --start and follow its nextStep'
    )
    assert.match((await npx.cli(['doctor'])).stdout, /Next: run npx @giftsofprometheus\/cli login\n$/)
  } finally {
    await npx.close()
  }
})
