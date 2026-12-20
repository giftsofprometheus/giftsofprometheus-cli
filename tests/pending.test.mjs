import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { waitFor } from '../dist/wait.js'

const executable = fileURLToPath(new URL('../dist/index.js', import.meta.url))

test('a wait without a limit polls just before the expiry, ends expired only after it, never as a limit', async () => {
  let clock = 0
  const polls = []

  const result = await waitFor({
    poll: async () => (polls.push(clock), { pending: true }),
    interval: 5,
    expiresAt: 4000,
    deadline: Infinity,
    now: () => clock,
    sleep: async ms => (clock += ms),
  })

  assert.deepEqual(result, { expired: true })
  assert.deepEqual(polls, [0, 2500, 3750], 'the last polls go out 1.5 s and 0.25 s before the expiry')
  assert.equal(clock, 4000, 'expired only once the expiry has passed')

  // Confirmed in the last 1.5 s of the code: the final poll still finds it
  clock = 0

  const late = await waitFor({
    poll: async until => (assert.ok(until <= 4000, 'no poll waits past the expiry'), clock >= 3000 ? { done: 'token' } : { pending: true }),
    interval: 5,
    expiresAt: 4000,
    deadline: Infinity,
    now: () => clock,
    sleep: async ms => (clock += ms),
  })

  assert.deepEqual(late, { done: 'token' })

  // A wait whose own limit comes first still stops there, to be continued
  clock = 0

  const limited = await waitFor({
    poll: async () => ({ pending: true }),
    interval: 5,
    expiresAt: 600_000,
    deadline: 1000,
    now: () => clock,
    sleep: async ms => (clock += ms),
  })

  assert.deepEqual(limited, { limit: true, interval: 5 })
})

/** A fake service of the device flow: each code answers what `answers` says, after `delays` ms */
function deviceService() {
  const state = { codes: 0, answers: {}, delays: {}, telegramDelay: 0, linkDelay: 0, requests: [] }

  const server = createServer((request, response) => {
    let body = ''
    request.on('data', chunk => (body += chunk))
    request.on('end', () => {
      state.requests.push(request.url)
      response.setHeader('Content-Type', 'application/json')

      if (request.url === '/api/auth/device/code') {
        state.codes += 1
        response.end(JSON.stringify({ user_code: `CODE-000${state.codes}`, device_code: `device-${state.codes}`, interval: 1, expires_in: 900 }))
      } else if (request.url === '/api/auth/device/token') {
        const device = JSON.parse(body).device_code
        const answer = state.answers[device] ?? 'authorization_pending'

        setTimeout(() => {
          // `ok`: the person confirmed the code
          response.statusCode = answer === 'ok' ? 200 : 400
          response.end(JSON.stringify(answer === 'ok' ? { access_token: `token-${device}` } : { error: answer, error_description: answer.replace('_', ' ') }))
        }, state.delays[device] ?? 0)
      } else if (request.url === '/api/knowledge/telegram/link')
        setTimeout(
          () =>
            response.end(
              JSON.stringify({ linked: null, link: { url: 'https://t.me/bot?start=link_new', expiresAt: new Date(Date.now() + 600_000).toISOString() } })
            ),
          state.linkDelay
        )
      else if (request.url === '/api/knowledge/telegram') setTimeout(() => response.end(JSON.stringify({ linked: null, link: null })), state.telegramDelay)
      else {
        response.statusCode = 404
        response.end('{}')
      }
    })
  })

  return { server, state }
}

async function setUp() {
  const { server, state } = deviceService()
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${server.address().port}`
  const config = await mkdtemp(join(tmpdir(), 'giftsofprometheus-pending-'))
  const folder = join(config, 'giftsofprometheus')
  await mkdir(folder, { mode: 0o700 })

  const env = {
    ...process.env,
    GIFTSOFPROMETHEUS_URL: base,
    XDG_CONFIG_HOME: config,
    GIFTSOFPROMETHEUS_NO_UPDATE_CHECK: '1',
    GOP_NO_TELEMETRY: '1',
    GIFTSOFPROMETHEUS_NO_BROWSER: '1',
  }

  const spawned = (args, extra = {}) => spawn(process.execPath, [executable, ...args], { env: { ...env, ...extra }, timeout: 20000 })

  const cli = (args, extra = {}) =>
    new Promise((resolve, reject) => {
      const child = spawned(['--json', ...args], extra)
      let stdout = ''
      let stderr = ''
      child.stdout.on('data', chunk => (stdout += chunk))
      child.stderr.on('data', chunk => (stderr += chunk))
      child.on('error', reject)
      child.on('close', code => resolve({ code, stdout, stderr }))
    })

  const saved = async name => JSON.parse(await readFile(join(folder, name), 'utf8'))

  const close = () => {
    server.closeAllConnections()
    server.close()
  }

  return { base, folder, state, cli, spawned, saved, close }
}

test('a login in the terminal saves its code, so a run cut by Ctrl-C continues with --wait', async () => {
  const { state, cli, spawned, saved, close } = await setUp()

  try {
    // A person at the terminal: text output, not an agent
    const child = spawned(['--text', 'login'], { GOP_AGENT: '0', GOP_OUTPUT: 'text' })
    let stderr = ''
    child.stderr.on('data', chunk => (stderr += chunk))

    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`no code shown: ${stderr}`)), 10000)

      child.stderr.on('data', () => {
        if (/confirm the code CODE-0001/.test(stderr)) {
          clearTimeout(timer)
          resolve()
        }
      })
    })

    child.kill('SIGINT')
    await new Promise(resolve => child.on('close', resolve))
    assert.equal((await saved('login.json')).deviceCode, 'device-1', 'the code of the terminal login is kept')

    const waited = await cli(['login', '--wait', '--timeout', '1'])
    assert.equal(waited.code, 4, waited.stderr)
    assert.equal(JSON.parse(waited.stdout).code, 'CODE-0001')
    assert.equal(state.codes, 1)
  } finally {
    close()
  }
})

test('an old --wait never removes or slows down the code a newer --start issued', async () => {
  const { base, folder, state, cli, saved, close } = await setUp()

  try {
    for (const ending of ['expired_token', 'slow_down']) {
      // A code that still lives but not long enough to be given again: the next --start issues a new one
      const old = { base, deviceCode: `old-${ending}`, userCode: 'OLD-0001', interval: 1, deadline: Date.now() + 30_000 }
      await writeFile(join(folder, 'login.json'), JSON.stringify(old), { mode: 0o600 })
      state.answers[old.deviceCode] = ending
      state.delays[old.deviceCode] = 1500

      const waiting = cli(['login', '--wait', '--timeout', '2'])
      await new Promise(resolve => setTimeout(resolve, 400))
      const started = await cli(['login', '--start'])
      assert.equal(started.code, 3, started.stderr)
      const fresh = JSON.parse(started.stdout).code

      await waiting
      const kept = await saved('login.json')
      assert.equal(kept.userCode, fresh, `${ending}: the newer code survives the old wait`)
      assert.equal(kept.interval, 1, `${ending}: and keeps its own interval`)
    }
  } finally {
    close()
  }
})

test('telegram connect --wait keeps to --timeout through a slow link, a slow read and a lock held by another run', async () => {
  const { base, folder, state, cli, close } = await setUp()
  await writeFile(join(folder, 'credentials.json'), JSON.stringify({ base, token: 'secret' }), { mode: 0o600 })

  const timed = async args => {
    const started = Date.now()
    const result = await cli(args)

    return { ...result, ms: Date.now() - started }
  }

  try {
    // Cold: no saved link and the service is slow to give one
    state.linkDelay = 5000
    const cold = await timed(['telegram', 'connect', '--wait', '--timeout', '1'])
    assert.equal(cold.code, 4, cold.stderr)
    assert.ok(cold.ms < 3500, `cold took ${cold.ms} ms`)
    assert.deepEqual([JSON.parse(cold.stdout).status, JSON.parse(cold.stdout).url], ['pending', null])
    assert.match(JSON.parse(cold.stdout).nextStep, /telegram connect/)

    // Repeated: a saved link, and the read of its state is slow; the link is still given
    state.linkDelay = 0
    assert.equal((await cli(['telegram', 'connect'])).code, 3)
    state.telegramDelay = 5000
    const repeated = await timed(['telegram', 'connect', '--wait', '--timeout', '1'])
    assert.equal(repeated.code, 4, repeated.stderr)
    assert.ok(repeated.ms < 3500, `repeated took ${repeated.ms} ms`)
    assert.equal(JSON.parse(repeated.stdout).url, 'https://t.me/bot?start=link_new')

    // Concurrent: another run holds the lock
    state.telegramDelay = 0
    await writeFile(join(folder, 'telegram.json.lock'), '')
    const concurrent = await timed(['telegram', 'connect', '--wait', '--timeout', '1'])
    assert.equal(concurrent.code, 4, concurrent.stderr)
    assert.ok(concurrent.ms < 3500, `concurrent took ${concurrent.ms} ms`)
  } finally {
    close()
  }
})

test('login --start polls a stored code first, also one past its expiry by this clock', async () => {
  const { base, folder, cli, spawned, saved, state, close } = await setUp()

  const store = (deviceCode, deadline) =>
    writeFile(join(folder, 'login.json'), JSON.stringify({ base, deviceCode, userCode: 'OLD-0001', interval: 1, deadline }))

  try {
    // Confirmed in the last minute of the code: the sign-in finishes
    await store('late-ok', Date.now() + 30_000)
    state.answers['late-ok'] = 'ok'
    const signed = await cli(['login', '--start'])
    assert.deepEqual([signed.code, JSON.parse(signed.stdout).signedIn], [0, true], signed.stderr)
    assert.equal((await saved('credentials.json')).token, 'token-late-ok')
    await rm(join(folder, 'credentials.json'))

    // Expired by this clock: the service says so, and the new code names it
    await store('late-expired', Date.now() - 1000)
    state.answers['late-expired'] = 'expired_token'
    const renewed = await cli(['login', '--start'])
    assert.equal(renewed.code, 3, renewed.stderr)
    assert.deepEqual([JSON.parse(renewed.stdout).previous, JSON.parse(renewed.stdout).code], ['expired', 'CODE-0001'])
    assert.match(JSON.parse(renewed.stdout).message, /expired before it was confirmed/)

    // The text form says it too
    await store('late-expired', Date.now() - 1000)
    const child = spawned(['--text', 'login', '--start'], { GOP_AGENT: '0', GOP_OUTPUT: 'text' })
    let stdout = ''
    child.stdout.on('data', chunk => (stdout += chunk))
    await new Promise(resolve => child.on('close', resolve))
    assert.match(stdout, /^The previous sign-in code expired before it was confirmed; this is a new one\.\nOpen /)

    // Declined in the last minute: the outcome, and no new code
    await store('late-denied', Date.now() + 30_000)
    state.answers['late-denied'] = 'access_denied'
    const before = state.codes
    const denied = await cli(['login', '--start'])
    assert.deepEqual([denied.code, JSON.parse(denied.stdout).status], [1, 'denied'], denied.stderr)
    assert.equal(state.codes, before)
  } finally {
    close()
  }
})

test('an old code that finishes keeps the newer code, and a wait that lost the race to another one reports the sign-in', async () => {
  const { base, folder, cli, saved, state, close } = await setUp()

  const store = (deviceCode, userCode) =>
    writeFile(join(folder, 'login.json'), JSON.stringify({ base, deviceCode, userCode, interval: 1, deadline: Date.now() + 600_000 }))

  try {
    // A confirms its code while B has issued a newer one: B's code stays for the person who looks at it
    await store('device-a', 'CODE-A')
    state.answers['device-a'] = 'ok'
    state.delays['device-a'] = 800
    const waiting = cli(['login', '--wait', '--timeout', '5'])
    await new Promise(resolve => setTimeout(resolve, 300))
    await store('device-b', 'CODE-B')
    const finished = await waiting
    assert.equal(finished.code, 0, finished.stderr)
    assert.equal((await saved('login.json')).deviceCode, 'device-b')
    await rm(join(folder, 'credentials.json'))

    // Two waits on one code: the other one got the session, this one gets the used code refused
    await store('device-c', 'CODE-C')
    state.answers['device-c'] = 'invalid_grant'
    state.delays['device-c'] = 800
    const loser = cli(['login', '--wait', '--timeout', '5'])
    await new Promise(resolve => setTimeout(resolve, 300))
    await writeFile(join(folder, 'credentials.json'), JSON.stringify({ base, token: 'won' }), { mode: 0o600 })
    await rm(join(folder, 'login.json'))
    const lost = await loser
    assert.equal(lost.code, 0, lost.stderr)
    assert.deepEqual(JSON.parse(lost.stdout), { signedIn: true })
  } finally {
    close()
  }
})

test('telegram status --wait names an expired link, and a slow status is a wait that ran out', async () => {
  const { base, folder, cli, state, close } = await setUp()
  await writeFile(join(folder, 'credentials.json'), JSON.stringify({ base, token: 'secret' }), { mode: 0o600 })

  try {
    await writeFile(join(folder, 'telegram.json'), JSON.stringify({ base, url: 'https://t.me/bot?start=old', expiresAt: Date.now() - 1000 }))
    const expired = await cli(['telegram', 'status', '--wait', '--timeout', '1'])
    assert.equal(expired.code, 1)
    assert.equal(JSON.parse(expired.stderr).error.code, 'telegram_link_expired')

    const missing = await cli(['telegram', 'status', '--wait', '--timeout', '1'])
    assert.equal(JSON.parse(missing.stderr).error.code, 'telegram_link_missing')

    state.telegramDelay = 5000
    const slow = await cli(['telegram', 'status', '--wait', '--timeout', '1'])
    assert.equal(slow.code, 4, slow.stderr)
    assert.equal(JSON.parse(slow.stdout).status, 'pending')
  } finally {
    close()
  }
})

test('a lock left by a run that is gone is taken at once', async () => {
  const { folder, cli, close } = await setUp()
  const gone = spawn(process.execPath, ['-e', ''])
  await new Promise(resolve => gone.on('close', resolve))
  await writeFile(join(folder, 'login.json.lock'), String(gone.pid))

  try {
    const started = Date.now()
    const result = await cli(['login', '--start'])
    assert.equal(result.code, 3, result.stderr)
    assert.ok(Date.now() - started < 3000, `took ${Date.now() - started} ms`)
  } finally {
    close()
  }
})
