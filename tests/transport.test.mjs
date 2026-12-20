import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'

const executable = fileURLToPath(new URL('../dist/index.js', import.meta.url))

test('an answer that breaks off after its headers is a transport failure, never data or a fault of the CLI', async () => {
  // Requests of the read that breaks off once and then answers
  let cutOnce = 0
  // Reads of a transcript, which the service counts: each POST that reached it
  const contentPosts = { reset: 0, gateway: 0 }

  const server = createServer((request, response) => {
    request.resume()
    request.on('end', () => {
      const path = new URL(request.url, 'http://x').pathname

      if (path === '/api/knowledge/cut') {
        // Headers and the start of the body, then the connection drops
        response.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': '100' })
        response.write('{"items":[')
        setTimeout(() => response.socket.destroy(), 50)
      } else if (path === '/api/knowledge/cut-once') {
        cutOnce += 1

        if (cutOnce === 1) {
          response.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': '100' })
          response.write('{"items":[')
          setTimeout(() => response.socket.destroy(), 50)
        } else {
          response.setHeader('Content-Type', 'application/json')
          response.end('{"items":[]}')
        }
      } else if (path === '/api/knowledge/talks/reset' || path === '/api/knowledge/talks/gateway') {
        response.setHeader('Content-Type', 'application/json')
        response.end(JSON.stringify({ id: 1, slug: path.split('/').at(-1) }))
      } else if (path === '/api/knowledge/talks/reset/content') {
        // The service took the POST and the connection dropped before the answer: it may have counted the read
        contentPosts.reset += 1
        request.socket.destroy()
      } else if (path === '/api/knowledge/talks/gateway/content') {
        contentPosts.gateway += 1
        response.statusCode = 502
        response.end('')
      } else if (path === '/api/knowledge/broken') {
        response.setHeader('Content-Type', 'application/json')
        response.end('<html>proxy</html>')
      } else if (path === '/api/knowledge/empty') {
        response.statusCode = 200
        response.end()
      } else if (path === '/api/auth/device/token') {
        // Headers at once, the body never: the wait must end at its --timeout with exit 4
        response.writeHead(200, { 'Content-Type': 'application/json' })
        response.write('{')
      } else if (path === '/api/knowledge/requests' || path === '/api/knowledge/inbox') {
        // The request reached the service and the connection dropped before an answer
        request.socket.destroy()
      } else {
        response.statusCode = 404
        response.end('{}')
      }
    })
  })

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${server.address().port}`
  const config = await mkdtemp(join(tmpdir(), 'giftsofprometheus-transport-'))
  await mkdir(join(config, 'giftsofprometheus'), { mode: 0o700 })
  await writeFile(join(config, 'giftsofprometheus', 'credentials.json'), JSON.stringify({ base, token: 'secret' }), { mode: 0o600 })

  const pending = { base, deviceCode: 'device-1', userCode: 'CODE-0001', interval: 1, deadline: Date.now() + 600_000 }
  await writeFile(join(config, 'giftsofprometheus', 'login.json'), JSON.stringify(pending), { mode: 0o600 })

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

  const errorOf = result => JSON.parse(result.stderr).error

  try {
    const cut = await cli(['request', '/api/knowledge/cut'])
    assert.equal(cut.code, 1)
    assert.equal(cut.stdout, '', 'no {} as data')
    assert.match(errorOf(cut).message, /broke off/)
    assert.equal(errorOf(cut).feedback, undefined, 'a network failure is not a fault of the CLI')

    // A read is safe to repeat: a GET whose body broke off is sent again
    const again = await cli(['request', '/api/knowledge/cut-once'])
    assert.equal(again.code, 0, again.stderr)
    assert.deepEqual(JSON.parse(again.stdout), { items: [] })
    assert.equal(cutOnce, 2)

    // An error of the call itself carries its exit code as status
    const usage = await cli(['talks', 'list', '--page', 'x'])
    assert.equal(usage.code, 2)
    assert.deepEqual([errorOf(usage).code, errorOf(usage).status], ['invalid_usage', 2])

    const broken = await cli(['request', '/api/knowledge/broken'])
    assert.equal(broken.code, 1)
    assert.equal(broken.stdout, '')
    assert.match(errorOf(broken).message, /not complete JSON/)
    assert.equal(errorOf(broken).feedback, undefined)

    // An empty body is an answer without data, not a failure
    const empty = await cli(['request', '/api/knowledge/empty'])
    assert.equal(empty.code, 0, empty.stderr)
    assert.deepEqual(JSON.parse(empty.stdout), {})

    // A body that stalls past --timeout ends the wait like any slow answer: exit 4, the same code to continue with
    const started = Date.now()
    const stalled = await cli(['login', '--wait', '--timeout', '1'])
    assert.equal(stalled.code, 4, stalled.stderr)
    assert.ok(Date.now() - started < 4000, `took ${Date.now() - started} ms`)
    assert.equal(JSON.parse(stalled.stdout).code, 'CODE-0001')

    // A change whose request may have reached the service is sent once: a reset connection, a 502 of the proxy
    for (const slug of ['reset', 'gateway']) {
      const failed = await cli(['talks', 'content', slug])
      assert.equal(failed.code, 1, failed.stderr)
      assert.equal(contentPosts[slug], 1, slug)
    }

    // A write with an unknown outcome and a read that marks messages read keep their advice, without an invitation to report the CLI
    for (const args of [['suggest', 'More talks on evals'], ['inbox']]) {
      const failed = await cli(args)
      assert.equal(failed.code, 1, args.join(' '))
      assert.equal(errorOf(failed).feedback, undefined, args.join(' '))
      assert.ok(errorOf(failed).nextStep, args.join(' '))
    }
  } finally {
    server.closeAllConnections()
    server.close()
  }
})
