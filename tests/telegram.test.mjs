import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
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

  const server = createServer((request, response) => {
    requests.push({ path: request.url, method: request.method })
    response.setHeader('Content-Type', 'application/json')

    if (request.url === '/api/knowledge/telegram/link') response.end(JSON.stringify({ linked: null, link }))
    else if (request.url === '/api/knowledge/telegram') {
      if (pending > 0) {
        pending--
        response.end(JSON.stringify({ linked: null, link: null }))
      } else response.end(JSON.stringify(linked))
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

    const connect = await cli(['telegram', 'connect'])
    assert.equal(connect.code, 3, 'the user opens the link in Telegram next')
    assert.deepEqual(requests.at(-1), { path: '/api/knowledge/telegram/link', method: 'POST' })
    assert.deepEqual(JSON.parse(connect.output), { linked: null, link })

    const human = await cli(['telegram', 'connect'], false)
    assert.match(human.output, /Open this link in Telegram and press Start/)
    assert.match(human.output, /start=link_AbCdEf1234/)

    pending = 1
    const before = requests.length
    const waited = await cli(['telegram', 'connect', '--wait'])
    assert.equal(waited.code, 0)
    assert.match(waited.stderr, /start=link_AbCdEf1234/, 'the link is shown before the wait')
    assert.deepEqual(JSON.parse(waited.output), linked)
    assert.deepEqual(
      requests.slice(before).map(item => item.path),
      ['/api/knowledge/telegram/link', '/api/knowledge/telegram', '/api/knowledge/telegram']
    )

    const status = await cli(['telegram', 'status'], false)
    assert.equal(status.code, 0)
    assert.match(status.output, /Telegram is linked as @tester: project news on, weekly letter on/)
  } finally {
    server.close()
    await rm(config, { recursive: true, force: true })
  }
})
