import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, readFile, stat } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { waitFor } from '../dist/wait.js'

const executable = fileURLToPath(new URL('../dist/index.js', import.meta.url))

test('waitFor polls at once, honours slow_down, and tells a limit from an expiry', async () => {
  const slept = []
  const sleep = async ms => slept.push(ms)
  let polls = 0

  const done = await waitFor({
    poll: async () => (++polls === 3 ? { done: 'ok' } : { pending: true, slowDown: polls === 1 }),
    interval: 1,
    expiresAt: Date.now() + 600_000,
    deadline: Date.now() + 600_000,
    sleep,
  })

  assert.deepEqual(done, { done: 'ok' })
  assert.deepEqual(slept, [6000, 6000], 'slow_down adds five seconds for every later poll')

  const limited = await waitFor({ poll: async () => ({ pending: true }), interval: 5, expiresAt: Date.now() + 600_000, deadline: Date.now() + 1000, sleep })
  assert.deepEqual(limited, { limit: true, interval: 5 })

  // Four seconds of life and an interval of five: the next poll would land after the expiry, but the code still lives
  const living = await waitFor({ poll: async () => ({ pending: true }), interval: 5, expiresAt: Date.now() + 4000, deadline: Date.now() + 1000, sleep })
  assert.deepEqual(living, { limit: true, interval: 5 }, 'not expired while the code lives')

  // A slow poll that ends past the expiry: expired only then
  let clock = 0

  const expired = await waitFor({
    poll: async () => ((clock += 1000), { pending: true }),
    interval: 1,
    expiresAt: 2500,
    deadline: 600_000,
    now: () => clock,
    sleep: async ms => (clock += ms),
  })

  assert.deepEqual(expired, { expired: true })
  assert.equal(clock, 3000)

  // The poll gets the deadline, so the request can stop there
  const seen = []
  await waitFor({ poll: async deadline => (seen.push(deadline), { pending: true }), interval: 5, expiresAt: 10_000_000_000_000, deadline: 12345, sleep })
  assert.deepEqual(seen, [12345])
})

test('login --start reuses a living code, --wait stops at its limit with exit 4 and keeps a slower interval', async () => {
  const requests = []
  let codes = 0
  // What the token endpoint answers next, and after how long
  let answer = 'authorization_pending'
  let delay = 0

  const server = createServer((request, response) => {
    requests.push(request.url)
    response.setHeader('Content-Type', 'application/json')

    if (request.url === '/api/auth/device/code') {
      codes++
      response.end(JSON.stringify({ user_code: `CODE-000${codes}`, device_code: `device-${codes}`, interval: 1, expires_in: 900 }))
    } else
      setTimeout(() => {
        if (answer === 'ok') response.end(JSON.stringify({ access_token: 'tok', expires_in: 60 }))
        else {
          response.statusCode = 400
          response.end(JSON.stringify({ error: answer, error_description: answer.replace('_', ' ') }))
        }
      }, delay)
  })

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${server.address().port}`
  const config = await mkdtemp(join(tmpdir(), 'giftsofprometheus-wait-'))

  const cli = args =>
    new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [executable, '--json', ...args], {
        env: {
          ...process.env,
          GIFTSOFPROMETHEUS_URL: base,
          XDG_CONFIG_HOME: config,
          GIFTSOFPROMETHEUS_NO_UPDATE_CHECK: '1',
          GOP_NO_TELEMETRY: '1',
          GIFTSOFPROMETHEUS_NO_BROWSER: '1',
        },
        timeout: 15000,
      })

      let stdout = ''
      let stderr = ''
      child.stdout.on('data', chunk => (stdout += chunk))
      child.stderr.on('data', chunk => (stderr += chunk))
      child.on('error', reject)
      child.on('close', code => resolve({ code, stdout, stderr }))
    })

  try {
    const first = await cli(['login', '--start'])
    assert.equal(first.code, 3)
    const shown = JSON.parse(first.stdout)
    assert.deepEqual(
      [shown.status, shown.url, shown.code, shown.userCode, shown.verificationUrl],
      ['pending', `${base}/device?user_code=CODE-0001`, 'CODE-0001', 'CODE-0001', `${base}/device?user_code=CODE-0001`]
    )
    assert.ok(Date.parse(shown.expiresAt) > Date.now() + 800_000)

    const repeated = JSON.parse((await cli(['login', '--start'])).stdout)
    assert.equal(repeated.code, 'CODE-0001', 'a repeat gives the same code while it lives')
    assert.equal(codes, 1)

    // A plain login in JSON mode does not wait with the code hidden on stderr: it answers like --start
    const plain = await cli(['login'])
    assert.equal(plain.code, 3)
    assert.equal(JSON.parse(plain.stdout).code, 'CODE-0001')

    // A slow poll is cut by --timeout: the wait ends at its limit, not after the 30 s of a request
    delay = 5000
    const slowStarted = Date.now()
    const slow = await cli(['login', '--wait', '--timeout', '1'])
    assert.equal(slow.code, 4, slow.stderr)
    assert.ok(Date.now() - slowStarted < 3500, `took ${Date.now() - slowStarted} ms`)
    delay = 0

    assert.equal((await cli(['login', '--wait', '--timeout', 'x'])).code, 2)
    assert.equal((await cli(['login', '--start', '--timeout', '5'])).code, 2, '--timeout goes with --wait')

    const started = Date.now()
    const limited = await cli(['login', '--wait', '--timeout', '2'])
    assert.equal(limited.code, 4, limited.stderr)
    assert.ok(Date.now() - started < 8000, 'the wait stops at its limit')
    const still = JSON.parse(limited.stdout)
    assert.deepEqual([still.status, still.code], ['pending', 'CODE-0001'])
    assert.match(still.nextStep, /Run `giftsofprometheus login --wait` again/)

    // slow_down makes the interval longer, and the pending login keeps it for the next wait
    answer = 'slow_down'
    assert.equal((await cli(['login', '--wait', '--timeout', '1'])).code, 4)
    const saved = JSON.parse(await readFile(join(config, 'giftsofprometheus', 'login.json'), 'utf8'))
    assert.equal(saved.interval, 6)

    // The person confirmed already: a repeated --start signs in instead of showing the used code again
    answer = 'ok'
    const confirmed = await cli(['login', '--start'])
    assert.equal(confirmed.code, 0, confirmed.stderr)
    assert.equal(JSON.parse(confirmed.stdout).signedIn, true)
    assert.equal(codes, 1)
    await assert.rejects(stat(join(config, 'giftsofprometheus', 'login.json')), 'the pending login is done')

    const waited = await cli(['login', '--wait'])
    assert.equal(waited.code, 0, waited.stderr)
    assert.equal(JSON.parse(waited.stdout).signedIn, true, 'a wait after the login says signed in')

    // A new login after that starts a new code; a declined one ends the wait with its own code
    answer = 'access_denied'
    assert.equal(JSON.parse((await cli(['login', '--start'])).stdout).code, 'CODE-0002')
    const denied = await cli(['login', '--wait'])
    assert.equal(denied.code, 1)
    // A declined or expired sign-in is an outcome on stdout with a sentence for the user, not an error of the CLI to report
    const declined = JSON.parse(denied.stdout)
    assert.deepEqual([declined.signedIn, declined.status, declined.code], [false, 'denied', 'login_denied'])
    assert.equal(declined.message, 'The sign-in was declined in the browser.')
    assert.equal(denied.stderr, '')

    answer = 'expired_token'
    await cli(['login', '--start'])
    const expired = await cli(['login', '--wait'])
    assert.equal(expired.code, 1)
    assert.deepEqual([JSON.parse(expired.stdout).status, JSON.parse(expired.stdout).code], ['expired', 'login_expired'])
    assert.equal(JSON.parse(expired.stdout).message, 'The sign-in code expired before it was confirmed.')
    await assert.rejects(stat(join(config, 'giftsofprometheus', 'login.json')), 'an expired login is forgotten')

    // A repeated --start after the user declined the code gives the same outcome, not an error, and forgets the code
    answer = 'access_denied'
    await cli(['login', '--start'])
    const deniedStart = await cli(['login', '--start'])
    assert.equal(deniedStart.code, 1)
    assert.equal(deniedStart.stderr, '')
    assert.deepEqual([JSON.parse(deniedStart.stdout).status, JSON.parse(deniedStart.stdout).message], ['denied', 'The sign-in was declined in the browser.'])
    await assert.rejects(stat(join(config, 'giftsofprometheus', 'login.json')), 'a declined login is forgotten')

    // After a code that expired, --start gives a new one and says the earlier one expired
    answer = 'expired_token'
    const shownBefore = JSON.parse((await cli(['login', '--start'])).stdout).code
    const renewed = await cli(['login', '--start'])
    assert.equal(renewed.code, 3)
    const fresh = JSON.parse(renewed.stdout)
    assert.equal(fresh.status, 'pending')
    assert.equal(fresh.previous, 'expired')
    assert.match(fresh.message, /previous sign-in code expired/)
    assert.notEqual(fresh.code, shownBefore)

    // The declared contract of exit 1 names both: an error on stderr, and the outcome of a sign-in that ended on stdout
    const commands = JSON.parse((await cli(['commands'])).stdout)
    assert.match(commands.exitCodes.find(row => row.code === 1).meaning, /error\.message.*stderr.*outcome on stdout/s)
  } finally {
    server.close()
  }
})

test('two login --start at once issue one code', async () => {
  let codes = 0

  const server = createServer((request, response) => {
    response.setHeader('Content-Type', 'application/json')

    if (request.url === '/api/auth/device/code') {
      codes++
      const n = codes
      // A slow issue, so both runs are inside it at once without the lock
      setTimeout(() => response.end(JSON.stringify({ user_code: `CODE-000${n}`, device_code: `device-${n}`, interval: 1, expires_in: 900 })), 500)
    } else {
      response.statusCode = 400
      response.end(JSON.stringify({ error: 'authorization_pending' }))
    }
  })

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${server.address().port}`
  const config = await mkdtemp(join(tmpdir(), 'giftsofprometheus-wait-'))

  const start = () =>
    new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [executable, '--json', 'login', '--start'], {
        env: {
          ...process.env,
          GIFTSOFPROMETHEUS_URL: base,
          XDG_CONFIG_HOME: config,
          GIFTSOFPROMETHEUS_NO_UPDATE_CHECK: '1',
          GOP_NO_TELEMETRY: '1',
          GIFTSOFPROMETHEUS_NO_BROWSER: '1',
        },
        timeout: 15000,
      })

      let stdout = ''
      child.stdout.on('data', chunk => (stdout += chunk))
      child.on('error', reject)
      child.on('close', code => resolve({ code, stdout }))
    })

  try {
    const [one, two] = await Promise.all([start(), start()])
    assert.deepEqual([one.code, two.code], [3, 3])
    assert.equal(JSON.parse(one.stdout).code, JSON.parse(two.stdout).code)
    assert.equal(codes, 1)
  } finally {
    server.close()
  }
})
