import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, mkdir, rm, stat, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'

const executable = fileURLToPath(new URL('../dist/index.js', import.meta.url))

const link = { url: 'https://t.me/giftsofprometheusbot?start=link_AbCdEf1234', expiresAt: new Date(Date.now() + 15 * 60_000).toISOString() }

const linked = { linked: { username: 'tester', mailings: { digest: true, updates: true } }, link: null }

test('telegram connect gives a link, and --wait polls until the user pressed Start', async () => {
  const requests = []
  // How many status reads answer «not linked» before the bot reports the link
  let pending = 0
  // How long a status read takes
  let delay = 0

  const server = createServer((request, response) => {
    requests.push({ path: request.url, method: request.method })
    response.setHeader('Content-Type', 'application/json')

    if (request.url === '/api/knowledge/telegram/link') response.end(JSON.stringify({ linked: null, link }))
    else if (request.url === '/api/knowledge/telegram') {
      setTimeout(() => {
        if (pending > 0) {
          pending--
          response.end(JSON.stringify({ linked: null, link: null }))
        } else response.end(JSON.stringify(linked))
      }, delay)
    } else {
      response.statusCode = 404
      response.end('{}')
    }
  })

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${server.address().port}`
  const config = await mkdtemp(join(tmpdir(), 'giftsofprometheus-telegram-'))

  const cli = (args, json = true) =>
    new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [executable, ...(json ? ['--json'] : []), ...args], {
        env: {
          ...process.env,
          GIFTSOFPROMETHEUS_URL: base,
          XDG_CONFIG_HOME: config,
          GIFTSOFPROMETHEUS_NO_UPDATE_CHECK: '1',
          GOP_NO_TELEMETRY: '1',
          GIFTSOFPROMETHEUS_NO_BROWSER: '1',
          // Tests read text unless they pass --json: under an agent or in a pipe the CLI would print JSON
          GOP_OUTPUT: 'text',
          NO_COLOR: '1',
        },
        timeout: 20000,
      })

      let output = ''
      let errors = ''
      child.stdout.on('data', chunk => (output += chunk))
      child.stderr.on('data', chunk => (errors += chunk))
      child.on('error', reject)
      child.on('close', code => resolve({ code, output, stderr: errors }))
    })

  try {
    await mkdir(join(config, 'giftsofprometheus'), { mode: 0o700 })
    await writeFile(join(config, 'giftsofprometheus', 'credentials.json'), JSON.stringify({ base, token: 'secret' }), { mode: 0o600 })

    // Nothing linked yet: every status read says so until the test lets the bot report the link
    pending = Infinity
    const connect = await cli(['telegram', 'connect'])
    assert.equal(connect.code, 3, 'the user opens the link in Telegram next')
    assert.deepEqual(requests.at(-1), { path: '/api/knowledge/telegram/link', method: 'POST' })
    const shown = JSON.parse(connect.output)
    assert.deepEqual(
      { ...shown, nextStep: undefined },
      { status: 'pending', url: link.url, code: null, expiresAt: link.expiresAt, nextStep: undefined, linked: null, link }
    )
    assert.match(shown.nextStep, /open it in Telegram and press Start.*End your turn; when they reply, run `giftsofprometheus telegram status --wait`/)

    // A repeat gives the same link and makes no new one, which would replace the link the user has
    const again = await cli(['telegram', 'connect'])
    assert.equal(again.code, 3)
    assert.equal(JSON.parse(again.output).url, link.url)
    assert.deepEqual(requests.at(-1), { path: '/api/knowledge/telegram', method: 'GET' })
    assert.equal(requests.filter(item => item.path === '/api/knowledge/telegram/link').length, 1)

    const human = await cli(['telegram', 'connect'], false)
    assert.match(human.output, /Open this link in Telegram and press Start/)
    assert.match(human.output, /start=link_AbCdEf1234/)

    // One wait is bounded: it exits 4 with the same link and the command that continues
    const limited = await cli(['telegram', 'status', '--wait', '--timeout', '1'])
    assert.equal(limited.code, 4, limited.stderr)
    const still = JSON.parse(limited.output)
    assert.equal(still.status, 'pending')
    assert.equal(still.url, link.url)
    assert.match(still.nextStep, /Run `giftsofprometheus telegram status --wait` again/)
    assert.equal((await cli(['--no-fail', 'telegram', 'connect', '--wait', '--timeout', '1'])).code, 0, '--no-fail turns 4 into 0')

    // A person reads the same wait as text, with its next step
    const humanWait = await cli(['telegram', 'status', '--wait', '--timeout', '1'], false)
    assert.equal(humanWait.code, 4)
    assert.match(
      humanWait.output,
      /Still waiting[\s\S]*start=link_AbCdEf1234[\s\S]*Next: Telegram is not linked yet\. Run `giftsofprometheus telegram status --wait` again/
    )

    // --timeout bounds a slow status read too, the first one included
    delay = 5000
    const slowStarted = Date.now()
    const slow = await cli(['telegram', 'status', '--wait', '--timeout', '1'])
    assert.equal(slow.code, 4, slow.stderr)
    assert.ok(Date.now() - slowStarted < 3500, `the wait stops at its limit, took ${Date.now() - slowStarted} ms`)
    assert.equal(JSON.parse(slow.output).url, link.url, 'the link stays for the next wait')
    delay = 0
    assert.equal((await cli(['telegram', 'status', '--timeout', '5'])).code, 2, '--timeout goes with --wait')

    pending = 1
    const before = requests.length
    const waited = await cli(['telegram', 'connect', '--wait'])
    assert.equal(waited.code, 0)
    assert.equal(waited.stderr, '', 'JSON keeps the link in the answer, not as a line on stderr')
    assert.deepEqual(JSON.parse(waited.output), linked)
    assert.deepEqual(
      requests.slice(before).map(item => item.path),
      ['/api/knowledge/telegram', '/api/knowledge/telegram'],
      'the saved link is reused: a status read, then the wait'
    )
    await assert.rejects(stat(join(config, 'giftsofprometheus', 'telegram.json')), 'a linked Telegram drops the saved link')

    const status = await cli(['telegram', 'status'], false)
    assert.equal(status.code, 0)
    assert.match(status.output, /Telegram is linked as @tester: project news on, weekly letter on/)

    // Nothing to wait on: no saved link, so the agent is sent to connect instead of a wait that never ends
    pending = Infinity
    const nothing = await cli(['telegram', 'status', '--wait', '--timeout', '1'])
    assert.equal(nothing.code, 1)
    assert.equal(JSON.parse(nothing.stderr).error.code, 'telegram_link_missing')
    assert.match(JSON.parse(nothing.stderr).error.nextStep, /telegram connect/)
  } finally {
    server.close()
    await rm(config, { recursive: true, force: true })
  }
})
