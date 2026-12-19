import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'

const executable = fileURLToPath(new URL('../dist/index.js', import.meta.url))

test('feedback reaches the project with or without a session, and every JSON error names it', async () => {
  const requests = []
  let gateway = false

  const server = createServer((request, response) => {
    let body = ''
    request.on('data', chunk => (body += chunk))
    request.on('end', () => {
      requests.push({ path: request.url, method: request.method, authorization: request.headers.authorization, body: body ? JSON.parse(body) : undefined })
      response.setHeader('Content-Type', 'application/json')

      if (request.url === '/api/knowledge/feedback') {
        if (gateway) response.statusCode = 502
        response.end(gateway ? '' : JSON.stringify({ id: requests.length }))
      } else {
        response.statusCode = 404
        response.end(JSON.stringify({ error: 'Talk not found', code: 'talk_not_found' }))
      }
    })
  })

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${server.address().port}`
  const config = await mkdtemp(join(tmpdir(), 'giftsofprometheus-feedback-'))

  const cli = (args, { input, env = {} } = {}) =>
    new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [executable, '--json', ...args], {
        env: {
          ...process.env,
          GIFTSOFPROMETHEUS_URL: base,
          XDG_CONFIG_HOME: config,
          GIFTSOFPROMETHEUS_NO_UPDATE_CHECK: '1',
          GIFTSOFPROMETHEUS_NO_BROWSER: '1',
          CLAUDECODE: '1',
          ...env,
        },
        timeout: 10000,
      })

      let stdout = ''
      let stderr = ''
      child.stdout.on('data', chunk => (stdout += chunk))
      child.stderr.on('data', chunk => (stderr += chunk))
      child.on('error', reject)
      child.on('close', code => resolve({ code, stdout, stderr }))
      child.stdin.end(input ?? '')
    })

  try {
    const { version } = JSON.parse((await cli(['commands'])).stdout)

    // A guest: no session is needed, and none is sent
    const guest = await cli(['feedback', '--command', 'talks search', '--', 'An empty result said nothing'])
    assert.equal(guest.code, 0, guest.stderr)
    assert.deepEqual(JSON.parse(guest.stdout), { id: 1 })
    assert.deepEqual(requests.at(-1), {
      path: '/api/knowledge/feedback',
      method: 'POST',
      authorization: undefined,
      body: { text: 'An empty result said nothing', command: 'talks search', version, agent: 'claude-code' },
    })

    // stdin through -, and the session goes along when there is one
    await mkdir(join(config, 'giftsofprometheus'), { recursive: true, mode: 0o700 })
    await writeFile(join(config, 'giftsofprometheus', 'credentials.json'), JSON.stringify({ base, token: 'secret' }), { mode: 0o600 })
    const piped = await cli(['feedback', '-'], { input: 'The --page option of share list is missing\n', env: { CLAUDECODE: '', GOP_AGENT: '0' } })
    assert.equal(piped.code, 0, piped.stderr)
    assert.deepEqual(requests.at(-1).body, { text: 'The --page option of share list is missing', version })
    assert.equal(requests.at(-1).authorization, 'Bearer secret')

    const before = requests.length

    for (const args of [
      ['feedback', 'ab'],
      ['feedback', '-'],
    ]) {
      const refused = await cli(args)
      assert.equal(refused.code, 2, args.join(' '))
      assert.match(JSON.parse(refused.stderr).error.message, /Use: feedback/)
      assert.equal(JSON.parse(refused.stderr).error.feedback, undefined, 'feedback does not point to itself')
    }

    assert.equal(requests.length, before, 'nothing is sent before the text is checked')

    // Never repeated after a gateway error: the project would get it twice
    gateway = true
    assert.equal((await cli(['feedback', '--', 'Lost answer'])).code, 1)
    assert.equal(requests.length, before + 1)

    // Every JSON error carries the ready command, with the command that failed when the CLI knows it
    const failed = JSON.parse((await cli(['talks', 'get', 'missing'])).stderr).error
    assert.equal(failed.feedback, "giftsofprometheus feedback --command 'talks get' -- '<what went wrong and what you expected>'")
    const unknown = JSON.parse((await cli(['tlks'])).stderr).error
    assert.equal(unknown.message, "unknown command 'tlks' (Did you mean talks?)")
    assert.equal(unknown.feedback, "giftsofprometheus feedback -- '<what went wrong and what you expected>'")
  } finally {
    server.close()
  }
})
