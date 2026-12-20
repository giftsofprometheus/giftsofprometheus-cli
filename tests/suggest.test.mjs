import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'

const executable = fileURLToPath(new URL('../dist/index.js', import.meta.url))

test('suggest sends the request to the editor once, and checks the text and the links first', async () => {
  const requests = []
  // The status the next request answers with
  let status = 200

  const server = createServer((request, response) => {
    let body = ''
    request.on('data', chunk => (body += chunk))
    request.on('end', () => {
      requests.push({ path: request.url, method: request.method, body: body ? JSON.parse(body) : null })
      response.setHeader('Content-Type', 'application/json')
      response.statusCode = status

      if (status === 200) response.end(JSON.stringify({ id: 42 }))
      else response.end(JSON.stringify({ error: 'Bad gateway' }))
    })
  })

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${server.address().port}`
  const config = await mkdtemp(join(tmpdir(), 'giftsofprometheus-suggest-'))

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

    const sent = await cli(['suggest', '--query', 'voice agents', '--link', 'https://www.youtube.com/watch?v=abc', '--', 'Доклады про голосовых', 'агентов'])
    assert.equal(sent.code, 0)
    assert.deepEqual(JSON.parse(sent.output), { id: 42 })
    assert.deepEqual(requests.at(-1), {
      path: '/api/knowledge/requests',
      method: 'POST',
      body: { text: 'Доклады про голосовых агентов', links: ['https://www.youtube.com/watch?v=abc'], query: 'voice agents' },
    })

    const human = await cli(['suggest', '--', 'Доклады про eval'], false)
    assert.match(human.output, /Sent to the editor \(request 42\)/)

    // Wrong input never reaches the service
    const before = requests.length

    for (const [args, message] of [
      [['suggest', '--', 'ab'], /Use: suggest/],
      [['suggest', ...Array.from({ length: 6 }, (_, i) => ['--link', `https://example.com/${i}`]).flat(), '--', 'Доклады про RAG'], /Use: suggest/],
      [['suggest', '--link', 'ftp://example.com/talk', '--', 'Доклады про RAG'], /Not an http\(s\) address/],
      [['suggest', '--link', 'http://localhost:3000/x', '--', 'Доклады про RAG'], /Not the address of a website: localhost/],
      [['suggest', '--link', `https://example.com/${'a'.repeat(500)}`, '--', 'Доклады про RAG'], /longer than 500/],
    ]) {
      const refused = await cli(args)
      assert.equal(refused.code, 2, args.join(' '))
      assert.match(JSON.parse(refused.stderr).error.message, message)
    }

    assert.equal(requests.length, before)

    // A Cyrillic domain is a website
    assert.equal((await cli(['suggest', '--link', 'https://пример.рф/доклад', '--', 'Доклады про RAG'])).code, 0)
    assert.deepEqual(requests.at(-1).body.links, ['https://пример.рф/доклад'])

    // A gateway error is not repeated, and the error says the request may be stored already
    status = 502
    const failed = await cli(['suggest', '--', 'Доклады про MCP'])
    assert.equal(failed.code, 1)
    assert.equal(requests.length, before + 2)
    const error = JSON.parse(failed.stderr).error
    assert.match(error.message, /may have been stored already/)
    assert.doesNotMatch(error.message, /Try again/)
    assert.match(error.nextStep, /Do not send it again/)
  } finally {
    server.close()
    await rm(config, { recursive: true, force: true })
  }
})
