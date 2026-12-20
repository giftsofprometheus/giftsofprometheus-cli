import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { waitFor } from '../dist/wait.js'

const executable = fileURLToPath(new URL('../dist/index.js', import.meta.url))

test('a wait without a limit polls once more just before the expiry and ends expired, never as a limit', async () => {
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
  assert.deepEqual(polls, [0, 2500], 'the last poll goes out 1.5 s before the expiry, so a code confirmed then still signs in')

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
          response.statusCode = 400
          response.end(JSON.stringify({ error: answer, error_description: answer.replace('_', ' ') }))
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
