import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'

const executable = fileURLToPath(new URL('../dist/index.js', import.meta.url))

const state = {
  email: { digest: true, updates: true },
  agent: { digest: false, updates: false },
  telegram: { linked: false },
}

test('mailings shows every channel, mailings set switches email or the agent inbox, onboarding finish offers them', async () => {
  const requests = []

  const server = createServer((request, response) => {
    let body = ''
    request.on('data', chunk => (body += chunk))
    request.on('end', () => {
      requests.push({ path: request.url, method: request.method, body: body ? JSON.parse(body) : null })
      response.setHeader('Content-Type', 'application/json')

      if (request.url === '/api/knowledge/mailings' && request.method === 'GET') response.end(JSON.stringify(state))
      else if (request.url === '/api/knowledge/mailings' && request.method === 'POST') {
        const input = JSON.parse(body)
        response.end(JSON.stringify({ channel: input.channel, subscribed: { digest: input.on, updates: input.mailing === 'all' ? input.on : true } }))
      } else if (request.url === '/api/knowledge/onboarding') response.end(JSON.stringify({ saved: true }))
      else {
        response.statusCode = 404
        response.end('{}')
      }
    })
  })

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${server.address().port}`
  const config = await mkdtemp(join(tmpdir(), 'giftsofprometheus-mailings-'))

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

    const shown = await cli(['mailings'], false)
    assert.equal(shown.code, 0)
    assert.match(shown.output, /Email: weekly letter on, project news on\./)
    assert.match(shown.output, /Agent inbox: weekly letter off, project news off\./)
    assert.match(shown.output, /Telegram: not linked/)

    const set = await cli(['mailings', 'set', 'digest', 'off', '--channel', 'email'])
    assert.equal(set.code, 0)
    assert.deepEqual(requests.at(-1), { path: '/api/knowledge/mailings', method: 'POST', body: { mailing: 'digest', on: false, channel: 'email' } })
    assert.deepEqual(JSON.parse(set.output), { channel: 'email', subscribed: { digest: false, updates: true } })

    const agent = await cli(['mailings', 'set', 'all', 'on', '--channel', 'agent'], false)
    assert.equal(agent.code, 0)
    assert.match(agent.output, /Agent inbox: weekly letter on, project news on\./)

    const wrong = await cli(['mailings', 'set', 'digest', 'maybe'])
    assert.notEqual(wrong.code, 0)
    assert.equal(requests.filter(item => item.method === 'POST').length, 2, 'a wrong state sends nothing')

    // A draft kept by the deck, saved by finish: the answer carries the mailings for the offer
    await writeFile(
      join(config, 'giftsofprometheus', 'onboarding.json'),
      JSON.stringify({ base, draftId: '9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d', interests: [{ topic: 'agents', level: 'interested' }], reactions: [], deck: [] }),
      { mode: 0o600 }
    )
    const finished = await cli(['onboarding', 'finish'])
    assert.equal(finished.code, 0, finished.stderr)
    assert.deepEqual(JSON.parse(finished.output), { saved: true, mailings: state })
  } finally {
    server.close()
    await rm(config, { recursive: true, force: true })
  }
})
