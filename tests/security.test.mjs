import assert from 'node:assert/strict'
import { chmod, mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import * as answers from './support/answers.mjs'
import { machine } from './support/machine.mjs'

async function harness(service) {
  const pc = await machine(service)

  // PATH is empty so login never opens a real browser; text without --json, though stdout is a pipe
  const cli = (args, { json = true, env = {} } = {}) => pc.cli([...(json ? ['--json'] : []), ...args], { PATH: '', GOP_OUTPUT: 'text', ...env })

  return { ...pc, cli }
}

test('profile update takes flags, not files, and keeps fields that were not passed', async () => {
  const h = await harness({
    // The service leaves out the slug of a deleted topic
    'GET /api/knowledge/profile': answers.profile({
      interests: [{ topic: 'rag', level: 'high' }, { topic: 'evals', level: 'interested' }, { level: 'high' }],
      queryText: 'old',
    }),
    'PUT /api/knowledge/profile': answers.saved(),
  })

  try {
    const secret = join(h.work, 'secret.json')
    await writeFile(secret, JSON.stringify({ interests: [], queryText: 'SECRET' }))
    assert.equal((await h.cli(['profile', 'update', '--file', secret])).code, 2)
    assert.equal(h.requests.length, 0, 'a file argument is rejected before any request')
    assert.deepEqual(h.reports, [])

    const result = await h.cli(['profile', 'update', '--interest', 'agents=high', '--interest', 'evals=not_interested', '--remove-interest', 'rag'])
    assert.equal(result.code, 0, result.stdout)
    assert.deepEqual(h.requests.at(-1).body, {
      interests: [
        { topic: 'evals', level: 'not_interested' },
        { topic: 'agents', level: 'high' },
      ],
    })

    // The task goes only when it was given, and an empty one is refused before any request
    assert.equal((await h.cli(['profile', 'update', '--query-text', 'voice agents'])).code, 0)
    assert.equal(h.requests.at(-1).body.queryText, 'voice agents')

    const before = h.requests.length
    const empty = await h.cli(['profile', 'update', '--query-text', ' '])
    assert.equal(empty.code, 2)
    assert.match(empty.stderr, /giftsofprometheus\.com\/tasks/)
    assert.equal(h.requests.length, before)
    assert.equal((await h.cli(['profile', 'update', '--interest', 'agents=urgent'])).code, 2)
    assert.equal((await h.cli(['profile', 'update', '--interest', 'agents'])).code, 2)
    assert.equal(
      h.requests.slice(before).some(r => r.route.startsWith('PUT ')),
      false
    )
  } finally {
    await h.close()
  }
})

test('logout keeps a session that belongs to another service', async () => {
  const h = await harness(() => answers.serviceError(401, 'login_required'))

  try {
    const file = join(h.folder, 'credentials.json')
    await h.save('credentials.json', { base: 'https://giftsofprometheus.com', token: 'original' })
    const result = await h.cli(['logout'])
    assert.equal(result.code, 1)
    assert.match(JSON.parse(result.stderr).error.message, /giftsofprometheus\.com/)
    assert.equal(h.requests.length, 0)
    assert.deepEqual(h.reports, [])
    assert.equal(JSON.parse(await readFile(file, 'utf8')).token, 'original')

    await writeFile(file, JSON.stringify({ base: h.base, token: 'local' }))
    assert.equal((await h.cli(['logout'])).code, 0)
    assert.equal(h.requests.at(-1).headers.authorization, 'Bearer local')
    await assert.rejects(stat(file))

    // A damaged file may still hold a valid session: logout fails and keeps the file instead of reporting success
    const before = h.requests.length

    for (const damaged of ['{not json', JSON.stringify({ token: 'no base' })]) {
      await writeFile(file, damaged)
      const result = await h.cli(['logout'])
      assert.equal(result.code, 1, damaged)
      assert.match(JSON.parse(result.stderr).error.message, /\/account/)
      assert.equal(await readFile(file, 'utf8'), damaged)
    }

    assert.equal(h.requests.length, before)
    assert.deepEqual(h.reports, [])
  } finally {
    await h.close()
  }
})

test('server error text is stripped of terminal control characters', async () => {
  const h = await harness(() => answers.serviceError(400, undefined, { error: 'bad\u001b]52;c;cHduZWQ=\u0007\u001b[31mred' }))

  try {
    const result = await h.cli(['talks', 'list'], { json: false })
    assert.equal(result.code, 1)
    // oxlint-disable-next-line no-control-regex -- asserts that control characters are absent from terminal output
    assert.doesNotMatch(result.stderr, /[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/)
    assert.match(result.stderr, /bad\]52;c;cHduZWQ=\[31mred/)
  } finally {
    await h.close()
  }
})

test('login bounds the polling interval and stores the token atomically, 0600, outside a relative XDG_CONFIG_HOME', async () => {
  let interval = 0

  const h = await harness({
    // An interval of 0 would poll without pause: the CLI refuses it
    'POST /api/auth/device/code': () => ({
      body: interval
        ? answers.deviceCode({ interval })
        : answers.broken('POST /api/auth/device/code', ['deviceCodeSchema'], { ...answers.deviceCode(), interval }),
    }),
    'POST /api/auth/device/token': answers.deviceToken(),
  })

  try {
    // A person in a terminal: the plain login waits in this run (an agent or JSON gets the link and code at once)
    const person = { json: false, env: { GOP_AGENT: '0' } }
    assert.equal((await h.cli(['login'], person)).code, 1)
    assert.equal(
      h.requests.some(r => r.route.endsWith(' /api/auth/device/token')),
      false
    )

    interval = 1
    const directory = h.folder
    // The first command already created the folder for the installation id; loosen it to see login tighten it
    await mkdir(directory, { recursive: true })
    await chmod(directory, 0o755)
    await writeFile(join(directory, 'credentials.json'), '{}', { mode: 0o644 })
    const result = await h.cli(['login'], person)
    assert.equal(result.code, 0, result.stdout)
    assert.doesNotMatch(result.stdout + result.stderr, /tok/)
    assert.equal((await stat(join(directory, 'credentials.json'))).mode & 0o777, 0o600)
    assert.equal((await stat(directory)).mode & 0o777, 0o700)
    assert.deepEqual(JSON.parse(await readFile(join(directory, 'credentials.json'), 'utf8')), { base: h.base, token: 'tok' })
    assert.deepEqual((await readdir(directory)).sort(), ['client.json', 'credentials.json'])

    const home = join(h.home, 'another-home')
    await mkdir(home)
    assert.equal((await h.cli(['login'], { ...person, env: { ...person.env, XDG_CONFIG_HOME: '.config', HOME: home } })).code, 0)
    assert.deepEqual(await readdir(h.work), [], 'nothing is written under the working directory')
    await stat(join(home, '.config', 'giftsofprometheus', 'credentials.json'))
  } finally {
    await h.close()
  }
})

test('onboarding keeps a local draft, answers by card number and saves it only after login', async () => {
  const h = await harness({
    'GET /api/knowledge/topics': answers.topics(),
    // Cards of a service before page links
    'POST /api/knowledge/onboarding/deck': answers.deck(
      answers.talk({
        id: 11,
        slug: 'a',
        title: 'A',
        description: 'Short.\n\n- **Long** bullet',
        speakers: [{ id: 1, name: 'Ann', slug: 'ann' }],
        event: { name: 'Conf', year: 2026 },
        url: undefined,
      }),
      { id: 12, slug: 'b', title: 'B' },
      { id: 13, slug: 'c', title: 'C' }
    ),
    'POST /api/knowledge/onboarding/preview': answers.preview({ id: 20, slug: 'd', title: 'D', reason: 'r' }),
    'POST /api/knowledge/onboarding': answers.saved(),
  })

  const directory = h.folder
  const draftFile = join(directory, 'onboarding.json')

  try {
    assert.equal(JSON.parse((await h.cli(['onboarding', 'topics'])).stdout).topics[0].slug, 'agents')
    assert.equal((await h.cli(['onboarding', 'react', '1=like'])).code, 2, 'no draft yet')
    assert.equal((await h.cli(['onboarding', 'deck', '--interest', 'agents=high'])).code, 2)

    const deck = await h.cli(['onboarding', 'deck', '--interest', 'agents=interested', '--interest', 'rag=not_interested', '--query-text', ' build agents '])
    assert.equal(deck.code, 0, deck.stdout)
    const started = JSON.parse(deck.stdout)
    assert.deepEqual(
      started.deck.map(c => [c.n, c.slug]),
      [
        [1, 'a'],
        [2, 'b'],
        [3, 'c'],
      ]
    )
    // A service without page links: the card gets the page of its slug
    assert.deepEqual(started.deck[0], {
      n: 1,
      slug: 'a',
      title: 'A',
      summary: 'Short.',
      speakers: ['Ann'],
      topics: ['Agents'],
      event: 'Conf',
      url: `${h.base}/talks/a`,
    })
    assert.deepEqual(h.requests.at(-1).body, {
      interests: [
        { topic: 'agents', level: 'interested' },
        { topic: 'rag', level: 'not_interested' },
      ],
    })
    assert.equal(h.requests.at(-1).headers.authorization, undefined)
    assert.equal((await stat(draftFile)).mode & 0o777, 0o600)

    const sent = h.requests.length

    for (const bad of [['4=like'], ['1=love'], ['x=like'], ['1=like=1']]) assert.equal((await h.cli(['onboarding', 'react', ...bad])).code, 2, bad.join())
    assert.equal(h.requests.length, sent, 'invalid answers are rejected before any request')
    assert.deepEqual(h.reports, [])

    const react = JSON.parse((await h.cli(['onboarding', 'react', '1=like', '3=dislike', '2=like'])).stdout)
    assert.deepEqual(react.unanswered, [])
    assert.deepEqual(h.requests.at(-1).body.shownTalkIds, [11, 12, 13])
    const skipped = JSON.parse((await h.cli(['onboarding', 'react', '2=skip'])).stdout)
    assert.deepEqual(skipped.unanswered, [2])
    assert.equal(skipped.preview[0].reason, 'r')
    assert.deepEqual(h.requests.at(-1).body.reactions, [
      { talkId: 11, reaction: 'like' },
      { talkId: 13, reaction: 'dislike' },
    ])

    const anonymous = await h.cli(['onboarding', 'finish'])
    assert.equal(anonymous.code, 3, 'a person signs in next')
    assert.equal(JSON.parse(anonymous.stderr).error.status, 401)
    assert.match(
      JSON.parse(anonymous.stderr).error.nextStep,
      /login --start.*login --wait.*repeat this command/,
      'an agent learns from the error how to sign the user in'
    )
    assert.equal(
      h.requests.some(r => r.route.endsWith(' /api/knowledge/onboarding')),
      false
    )
    await stat(draftFile)

    await h.save('credentials.json', { base: h.base, token: 'tok' })
    const finished = await h.cli(['onboarding', 'finish'])
    assert.equal(finished.code, 0, finished.stdout)
    // finish then reads the mailings for its offer; the save is the last request to the onboarding
    const saved = h.requests.findLast(r => r.route === 'POST /api/knowledge/onboarding')
    assert.equal(saved.headers.authorization, 'Bearer tok')
    assert.equal(saved.body.draftId, started.draftId)
    assert.equal(saved.body.queryText, 'build agents')
    assert.equal(saved.body.reactions.length, 2)
    await assert.rejects(stat(draftFile), 'the draft is removed after saving')
  } finally {
    await h.close()
  }
})

test('login --start returns the link at once and --wait finishes it without printing secrets', async () => {
  const h = await harness({
    'POST /api/auth/device/code': answers.deviceCode({ device_code: 'secret-device' }),
    'POST /api/auth/device/token': answers.deviceToken(),
  })

  const directory = h.folder

  try {
    assert.equal((await h.cli(['login', '--wait'])).code, 2, 'nothing to wait for')
    const started = await h.cli(['login', '--start'])
    assert.equal(started.code, 3, 'the user confirms the code next')
    const prompt = JSON.parse(started.stdout)
    assert.equal(prompt.userCode, 'ABCD-1234')
    assert.equal(prompt.verificationUrl, `${h.base}/device?user_code=ABCD-1234`)
    assert.doesNotMatch(started.stdout + started.stderr, /secret-device/)
    assert.equal(
      h.requests.some(r => r.route.endsWith(' /api/auth/device/token')),
      false
    )
    assert.equal((await stat(join(directory, 'login.json'))).mode & 0o777, 0o600)

    const waited = await h.cli(['login', '--wait'])
    assert.equal(waited.code, 0, waited.stdout)
    assert.equal(JSON.parse(waited.stdout).signedIn, true)
    assert.equal(h.requests.at(-1).body.device_code, 'secret-device')
    assert.deepEqual((await readdir(directory)).sort(), ['client.json', 'credentials.json'])
  } finally {
    await h.close()
  }
})
