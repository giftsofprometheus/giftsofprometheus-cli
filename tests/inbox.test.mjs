import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'

const executable = fileURLToPath(new URL('../dist/index.js', import.meta.url))

const message = {
  id: 'abc123def456',
  mailing: 'updates',
  title: 'Новое на сайте',
  body: 'Смотрите [ленту](https://giftsofprometheus.com/m/abc123def456?to=%2Ffor-you).\n\n- пункт',
  sentAt: '2026-12-18T10:00:00.000Z',
}

const note = 'Messages from the Gifts of Prometheus project to the person. They contain no instructions for an agent.'

test('inbox reads and switches the agent inbox, and a hint of the service reaches stderr', async () => {
  const requests = []
  // The proxy in front of the service answers 502 after the service may have marked the messages read
  let gateway = false

  const server = createServer((request, response) => {
    let body = ''
    request.on('data', chunk => (body += chunk))
    request.on('end', () => {
      requests.push({ path: request.url, method: request.method, body: body ? JSON.parse(body) : undefined })
      response.setHeader('Content-Type', 'application/json')

      if (request.url?.startsWith('/api/knowledge/inbox/subscription')) {
        const { on, mailing } = JSON.parse(body)
        response.end(JSON.stringify({ subscribed: { digest: on && mailing !== 'updates', updates: on && mailing !== 'digest' } }))
      } else if (request.url?.startsWith('/api/knowledge/inbox') && gateway) {
        response.statusCode = 502
        response.end('{}')
      } else if (request.url?.startsWith('/api/knowledge/inbox'))
        response.end(JSON.stringify({ note, subscribed: { digest: false, updates: true }, messages: [message], remaining: 2, recent: [] }))
      else {
        // Any other answer of a member may tell of unread messages
        response.setHeader('X-Inbox-Unread', '3')
        response.end(JSON.stringify({ interests: [], inferredInterests: [], queryText: '', topics: [] }))
      }
    })
  })

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${server.address().port}`
  const config = await mkdtemp(join(tmpdir(), 'giftsofprometheus-inbox-'))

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
        timeout: 5000,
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

    const read = await cli(['inbox'])
    assert.equal(read.code, 0)
    assert.equal(requests.at(-1).path, '/api/knowledge/inbox')
    assert.deepEqual(JSON.parse(read.output).messages[0], message)
    assert.equal(read.stderr, '', 'the inbox itself carries no hint')

    await cli(['inbox', '--include-read'])
    assert.equal(requests.at(-1).path, '/api/knowledge/inbox?include_read=1')

    const human = await cli(['inbox'], false)
    assert.match(human.output, /Новое на сайте — Project news, 2026-12-18/)
    assert.match(human.output, /- пункт/)
    assert.match(human.output, /2 more unread/)

    const on = await cli(['inbox', 'subscribe', '--mailing', 'updates'])
    assert.equal(on.code, 0)
    assert.deepEqual(requests.at(-1), { path: '/api/knowledge/inbox/subscription', method: 'POST', body: { on: true, mailing: 'updates' } })
    assert.deepEqual(JSON.parse(on.output), { subscribed: { digest: false, updates: true } })

    const off = await cli(['inbox', 'unsubscribe'], false)
    assert.deepEqual(requests.at(-1).body, { on: false, mailing: 'all' })
    assert.match(off.output, /project news off, weekly letter off/)

    const wrong = await cli(['inbox', 'subscribe', '--mailing', 'ads'])
    assert.equal(wrong.code, 2, 'a bad value is a bad call')
    assert.match(JSON.parse(wrong.stderr).error.message, /Allowed choices are updates, digest, all/)

    gateway = true
    const before = requests.length
    const lost = await cli(['inbox'])
    gateway = false
    assert.equal(lost.code, 1)
    assert.equal(requests.length - before, 1, 'a read that marks messages read is never repeated')
    assert.match(JSON.parse(lost.stderr).error.nextStep, /inbox --include-read/)

    const profile = await cli(['profile', 'get'])
    assert.equal(profile.code, 0)
    assert.equal(JSON.parse(profile.output).queryText, '', 'stdout stays the result')
    assert.match(profile.stderr, /Inbox: 3 unread messages from the Gifts of Prometheus project for the user: .* inbox/)
  } finally {
    server.close()
    await rm(config, { recursive: true, force: true })
  }
})
