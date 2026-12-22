// What a person at a terminal gets: the sign-in in the middle of a command, colour, and exits that wait for a person
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { hasTerminal, machine } from './support/machine.mjs'

const talk = { id: 1, slug: 'one', title: 'One' }

const refused = { status: 401, body: { error: 'Sign in required', code: 'login_required' } }

const signedIn = request => request.headers.authorization === 'Bearer token-1'

/** The device flow: pending once, then what `outcome` says; undefined for any other request */
function device(outcome = 'ok', expiresIn = 900) {
  let polls = 0

  return ({ route }) => {
    if (route.endsWith('/device/code')) return { body: { user_code: 'CODE-0001', device_code: 'device-1', interval: 1, expires_in: expiresIn } }

    if (!route.endsWith('/device/token')) return undefined
    polls += 1

    return polls > 1 && outcome === 'ok'
      ? { body: { access_token: 'token-1', expires_in: 3600 } }
      : { status: 400, body: { error: polls > 1 && outcome !== 'ok' ? outcome : 'authorization_pending' } }
  }
}

test('a 401 takes a person through the sign-in and runs the whole command again', { skip: !hasTerminal }, async () => {
  const flow = device()

  const pc = await machine(request => {
    const step = flow(request)

    if (step) return step

    // The talk is public: the first run gets past it, with an unread message told in its answer
    if (request.route.startsWith('GET /api/knowledge/talks/')) return { body: talk, headers: { 'X-Inbox-Unread': '1' } }

    return signedIn(request) ? { body: { accepted: 1 } } : refused
  })

  const inbox = 'Inbox: 1 unread message from the Gifts of Prometheus project for the user: giftsofprometheus inbox'

  try {
    const result = await pc.terminal(['--text', 'favorites', 'add', 'one'], { stdout: true, env: { NO_COLOR: '1', GOP_NO_TELEMETRY: '' } })

    assert.equal(result.code, 0, result.screen)
    assert.equal(result.stdout, 'Saved one to favorites.\n', 'the result of the second run only')
    // The first run got as far as its first answer: its message is told next to the one of the second run
    assert.equal(result.screen, `Sign-in needed. Open ${pc.base}/device?user_code=CODE-0001 and confirm the code CODE-0001\nSigned in.\n${inbox}\n${inbox}\n`)

    assert.deepEqual(pc.routes(), [
      'GET /api/knowledge/talks/one',
      'POST /api/knowledge/events',
      'POST /api/auth/device/code',
      'POST /api/auth/device/token',
      'POST /api/auth/device/token',
      'GET /api/knowledge/talks/one',
      'POST /api/knowledge/events',
    ])
    assert.equal(pc.requests[2].headers.authorization, undefined)
    assert.equal(new Set(pc.requests.map(request => request.headers['x-client-id'])).size, 1)
    assert.notEqual(pc.requests[1].body[0].id, pc.requests[6].body[0].id, 'an event of its own for each run')
    assert.deepEqual(await pc.files(), ['client.json', 'credentials.json'])

    const { durationMs, command, exitCode, error, options, output } = await pc.report()
    assert.ok(durationMs > 900)
    assert.deepEqual([command, exitCode, error, options, output], ['favorites add', 0, undefined, ['text'], 'text'])
  } finally {
    await pc.close()
  }
})

test('--raw after a sign-in prints the answer of the second run as it came', { skip: !hasTerminal }, async () => {
  const flow = device()
  const pc = await machine(request => flow(request) ?? (signedIn(request) ? { body: '{ "email":"a@example.com" }' } : refused))

  try {
    const result = await pc.terminal(['--text', '--raw', 'whoami'], { stdout: true })
    assert.equal(result.code, 0, result.screen)
    assert.equal(result.stdout, '{ "email":"a@example.com" }\n')
  } finally {
    await pc.close()
  }
})

test('a sign-in that does not help ends the command: refused again, declined, expired', { skip: !hasTerminal }, async () => {
  const cases = [
    {
      flow: device(),
      code: 3,
      error: 'login_required',
      last: ['Signed in.', 'Sign in required', 'Next: sign in with giftsofprometheus login, then repeat this command'],
      files: ['client.json', 'credentials.json'],
    },
    {
      flow: device('access_denied'),
      code: 1,
      error: 'login_denied',
      last: [
        'The user declined the sign-in in the browser',
        'Next: Tell the user they declined the sign-in, then continue without the account; start another login only if they ask',
      ],
      files: ['client.json'],
    },
    {
      flow: device('authorization_pending', 2),
      code: 1,
      error: 'login_expired',
      last: [
        'The sign-in code expired before the user confirmed it',
        'Next: Tell the user the sign-in code expired, then continue without the account. Start a new one with giftsofprometheus login --start only if they ask',
      ],
      files: ['client.json'],
    },
  ]

  await Promise.all(
    cases.map(async ({ flow, code, error, last, files }) => {
      const pc = await machine(request => flow(request) ?? refused)

      try {
        const result = await pc.terminal(['--text', 'feed'], { stdout: true, env: { NO_COLOR: '1', GOP_NO_TELEMETRY: '' } })

        assert.equal(result.code, code, result.screen)
        assert.equal(result.stdout, '')
        assert.deepEqual(result.screen.trimEnd().split('\n').slice(1), last)
        assert.deepEqual(await pc.files(), files, 'an ended code is not kept')
        assert.equal(pc.routes().filter(route => route.endsWith('/device/code')).length, 1, 'one sign-in per run')
        const report = await pc.report()

        assert.deepEqual([report.exitCode, report.error], [code, error])
      } finally {
        await pc.close()
      }
    })
  )
})

test('login at a terminal waits in one run', { skip: !hasTerminal }, async () => {
  const pc = await machine(device())

  try {
    const result = await pc.terminal(['login'], { env: { NO_COLOR: '1' } })
    const lines = result.screen.split('\n')

    assert.equal(result.code, 0, result.screen)
    assert.deepEqual(lines.slice(0, 2), [`Open ${pc.base}/device?user_code=CODE-0001 and confirm the code CODE-0001`, 'Waiting for the confirmation…'])
    assert.match(lines[2], /^Signed in/)
  } finally {
    await pc.close()
  }
})

test('colour is for a terminal only; JSON there escapes the control characters a pipe gets', { skip: !hasTerminal }, async () => {
  const pc = await machine(() => ({ body: { ...talk, title: 'One\u009b31m' } }), { signedIn: true })
  // oxlint-disable-next-line no-control-regex -- the test looks for the escape character of colours
  const colour = /\u001b\[/

  try {
    assert.match((await pc.terminal(['talks', 'get', 'one'])).screen, colour)
    assert.doesNotMatch((await pc.terminal(['talks', 'get', 'one'], { env: { NO_COLOR: '1' } })).screen, colour)

    for (const flag of ['--json', '--raw']) {
      const { screen } = await pc.terminal([flag, 'talks', 'get', 'one'], { env: { NO_COLOR: '1' } })

      assert.match(screen, /One\\u009b31m/, flag)
      assert.ok((await pc.cli([flag, 'talks', 'get', 'one'])).stdout.includes('One\u009b31m'), flag)
    }
  } finally {
    await pc.close()
  }
})

test('exits that wait for a person: data on stdout, nothing on stderr, softened by --no-fail, reported as they were', async () => {
  const telegram = { linked: null, link: { url: 'https://t.me/bot?start=x', expiresAt: '2999-01-01T00:00:00.000Z' } }

  const cases = [
    { args: ['login', '--start'], code: 3 },
    { args: ['login', '--wait', '--timeout', '1'], code: 4 },
    { args: ['telegram', 'connect'], code: 3 },
    { args: ['telegram', 'connect', '--wait', '--timeout', '1'], code: 4 },
  ]

  await Promise.all(
    cases.flatMap(({ args, code }) =>
      [false, true].map(async soft => {
        const flow = device('authorization_pending')
        const pc = await machine(request => flow(request) ?? { body: telegram }, { signedIn: args[0] === 'telegram' })
        const name = `${args.join(' ')}${soft ? ' --no-fail' : ''}`

        try {
          if (args[1] === '--wait')
            await pc.save('login.json', { base: pc.base, deviceCode: 'device-1', userCode: 'CODE-0001', interval: 1, deadline: Date.now() + 600_000 })

          const result = await pc.cli([...(soft ? ['--no-fail'] : []), '--json', ...args], { GOP_NO_TELEMETRY: '' })

          assert.equal(result.code, soft ? 0 : code, name)
          assert.equal(JSON.parse(result.stdout).status, 'pending', name)
          assert.equal(result.stderr, '', name)
          const report = await pc.report()

          assert.deepEqual([report.exitCode, report.error], [code, undefined], name)
        } finally {
          await pc.close()
        }
      })
    )
  )
})
