import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, readFile } from 'node:fs/promises'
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
    limitMs: 600_000,
    sleep,
  })

  assert.deepEqual(done, { done: 'ok' })
  assert.deepEqual(slept, [6000, 6000], 'slow_down adds five seconds for every later poll')

  const limited = await waitFor({ poll: async () => ({ pending: true }), interval: 5, expiresAt: Date.now() + 600_000, limitMs: 1000, sleep })
  assert.deepEqual(limited, { limit: true, interval: 5 })

  const expired = await waitFor({ poll: async () => ({ pending: true }), interval: 5, expiresAt: Date.now() + 1000, limitMs: 600_000, sleep })
  assert.deepEqual(expired, { expired: true })
})

test('login --start reuses a living code, --wait stops at its limit with exit 4 and keeps a slower interval', async () => {
  const requests = []
  let codes = 0
  // What the token endpoint answers next
  let answer = 'authorization_pending'

  const server = createServer((request, response) => {
    requests.push(request.url)
    response.setHeader('Content-Type', 'application/json')

    if (request.url === '/api/auth/device/code') {
      codes++
      response.end(JSON.stringify({ user_code: `CODE-000${codes}`, device_code: `device-${codes}`, interval: 1, expires_in: 900 }))
    } else if (answer === 'ok') response.end(JSON.stringify({ access_token: 'tok', expires_in: 60 }))
    else {
      response.statusCode = 400
      response.end(JSON.stringify({ error: answer, error_description: answer.replace('_', ' ') }))
    }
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

    assert.equal((await cli(['login', '--wait', '--timeout', 'x'])).code, 2)
    assert.equal((await cli(['login', '--start', '--timeout', '5'])).code, 2, '--timeout goes with --wait')

    const started = Date.now()
    const limited = await cli(['login', '--wait', '--timeout', '2'])
    assert.equal(limited.code, 4, limited.stderr)
    assert.ok(Date.now() - started < 8000, 'the wait stops at its limit')
    const still = JSON.parse(limited.stdout)
    assert.deepEqual([still.status, still.code], ['pending', 'CODE-0001'])
    assert.match(still.nextStep, /Run `giftsofprometheus --json login --wait` again/)

    // slow_down makes the interval longer, and the pending login keeps it for the next wait
    answer = 'slow_down'
    assert.equal((await cli(['login', '--wait', '--timeout', '1'])).code, 4)
    const saved = JSON.parse(await readFile(join(config, 'giftsofprometheus', 'login.json'), 'utf8'))
    assert.equal(saved.interval, 6)

    answer = 'ok'
    const waited = await cli(['login', '--wait'])
    assert.equal(waited.code, 0, waited.stderr)
    assert.equal(JSON.parse(waited.stdout).signedIn, true)

    // A new login after that starts a new code; a declined one ends the wait with its own code
    answer = 'access_denied'
    assert.equal(JSON.parse((await cli(['login', '--start'])).stdout).code, 'CODE-0002')
    const denied = await cli(['login', '--wait'])
    assert.equal(denied.code, 1)
    assert.equal(JSON.parse(denied.stderr).error.code, 'login_denied')

    answer = 'expired_token'
    await cli(['login', '--start'])
    const expired = await cli(['login', '--wait'])
    assert.equal(JSON.parse(expired.stderr).error.code, 'login_expired')
    assert.equal((await cli(['login', '--wait'])).code, 2, 'an expired login is forgotten')
  } finally {
    server.close()
  }
})
