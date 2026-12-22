import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'

const executable = fileURLToPath(new URL('../dist/index.js', import.meta.url))

const page = {
  id: 'abcdefghijkm',
  url: 'https://giftsofprometheus.com/shared/abcdefghijkm',
  status: 'draft',
  visibility: 'unlisted',
  hasPassword: false,
  title: 'T',
  talks: 0,
  warnings: [],
  updatedAt: '2026-12-20T00:00:00.000Z',
}

// Served as is, with its own spacing and a field the CLI does not know, so --raw can be told from the parsed answer
const LIST = '{ "items": [], "page": 1, "totalPages": 2,  "extra": true }'

const CONTENT = '{"slug":"one","transcript":[{"startMs":0,"text":"a"},{"startMs":60000,"text":"b"}]}'

// Answers the CLI reshapes, each with a field it does not know: --raw must still print them as they came
const TELEGRAM = '{"linked":null,"link":null,"extra":"telegram"}'

const DECK = '{"deck":[],"extra":"deck"}'

test('--dry-run sends nothing that changes data, --confirm guards deletion and publishing, - reads stdin, --raw prints the answer as it came', async () => {
  const requests = []

  const server = createServer((request, response) => {
    let body = ''
    request.on('data', chunk => (body += chunk))
    request.on('end', () => {
      requests.push({ path: request.url, method: request.method, body: body ? JSON.parse(body) : undefined })
      response.setHeader('Content-Type', 'application/json')

      if (request.url === '/api/knowledge/profile' && request.method === 'GET')
        response.end(JSON.stringify({ interests: [{ topic: 'rag', level: 'interested' }], queryText: 'old' }))
      else if (request.url.startsWith('/api/knowledge/talks?')) response.end(LIST)
      else if (request.url === '/api/knowledge/talks/one') response.end(JSON.stringify({ id: 1, slug: 'one' }))
      else if (request.url?.startsWith('/api/knowledge/talks/one/content')) response.end(CONTENT)
      else if (request.url === '/api/knowledge/requests') response.end(JSON.stringify({ id: 7 }))
      else if (request.url === '/api/knowledge/telegram') response.end(TELEGRAM)
      else if (request.url === '/api/knowledge/onboarding/deck') response.end(DECK)
      else if (request.url === '/api/auth/device/token') response.end(JSON.stringify({ access_token: 'token-secret', expires_in: 60, extra: 'token' }))
      else response.end(JSON.stringify(page))
    })
  })

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${server.address().port}`
  const config = await mkdtemp(join(tmpdir(), 'giftsofprometheus-safety-'))
  await mkdir(join(config, 'giftsofprometheus'), { mode: 0o700 })
  await writeFile(join(config, 'giftsofprometheus', 'credentials.json'), JSON.stringify({ base, token: 'secret' }), { mode: 0o600 })
  const answer = join(config, 'answer.md')
  await writeFile(answer, '# Answer\n\nText.\n')

  const cli = (args, input = '', json = true) =>
    new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [executable, ...(json ? ['--json'] : []), ...args], {
        env: {
          ...process.env,
          GIFTSOFPROMETHEUS_URL: base,
          XDG_CONFIG_HOME: config,
          GIFTSOFPROMETHEUS_NO_UPDATE_CHECK: '1',
          GOP_NO_TELEMETRY: '1',
          GIFTSOFPROMETHEUS_NO_BROWSER: '1',
        },
        timeout: 10000,
      })

      let stdout = ''
      let stderr = ''
      child.stdout.on('data', chunk => (stdout += chunk))
      child.stderr.on('data', chunk => (stderr += chunk))
      child.on('error', reject)
      child.on('close', code => resolve({ code, stdout, stderr }))
      child.stdin.end(input)
    })

  const changing = () => requests.filter(item => item.method !== 'GET').length

  try {
    // --dry-run: checked like the real call, printed, not sent
    const created = await cli(['share', 'create', '--title', 'T', '--question', 'Q', '--file', answer, '--dry-run'])
    assert.equal(created.code, 0, created.stderr)
    const shown = JSON.parse(created.stdout)
    assert.equal(shown.dryRun, true)
    assert.deepEqual([shown.request.method, shown.request.path], ['POST', '/api/account/shared-answers'])
    assert.deepEqual(shown.request.body.markdown, { bytes: 16, start: '# Answer\n\nText.\n' }, 'the size and the start of the Markdown')
    assert.match(shown.note, /The service checks the sign-in, secrets in the text/)
    assert.equal(created.stderr, '', 'no hint to publish a draft that does not exist')

    const piped = await cli(['share', 'update', page.id, '--file', '-', '--dry-run'], 'New text\n')
    assert.deepEqual(JSON.parse(piped.stdout).request, {
      method: 'PATCH',
      path: `/api/account/shared-answers/${page.id}`,
      body: { markdown: { bytes: 9, start: 'New text\n' } },
    })

    // The limits of the service, checked the same way with and without --dry-run
    for (const dry of [['--dry-run'], []]) {
      for (const [args, message] of [
        [['--title', ' ', '--question', 'Q'], /--title is empty/],
        [['--title', 'T'.repeat(201), '--question', 'Q'], /--title is longer than 200/],
        [['--title', 'T', '--question', 'Q'.repeat(4001)], /--question is longer than 4000/],
      ]) {
        const refused = await cli(['share', 'create', ...args, '--file', answer, ...dry])
        assert.equal(refused.code, 2, args.join(' '))
        assert.match(JSON.parse(refused.stderr).error.message, message)
      }

      assert.equal((await cli(['share', 'update', page.id, '--question', '', ...dry])).code, 2)
    }

    const profile = await cli(['profile', 'update', '--interest', 'evals=high', '--dry-run'])
    assert.deepEqual(JSON.parse(profile.stdout).request.body, {
      interests: [
        { topic: 'rag', level: 'interested' },
        { topic: 'evals', level: 'high' },
      ],
      queryText: 'old',
    })
    assert.equal(changing(), 0, 'a dry run, or a call over a limit, sends nothing that changes data')
    assert.equal((await cli(['profile', 'update', '--interest', 'evals=urgent', '--dry-run'])).code, 2, 'a dry run checks the input too')

    const human = await cli(['--text', 'share', 'create', '--title', 'T', '--question', 'Q', '--file', answer, '--dry-run'], '', false)
    assert.match(human.stdout, /^Dry run: nothing was sent\. The call would be POST \/api\/account\/shared-answers with:/)

    // An empty stdin is a bad call
    assert.equal((await cli(['share', 'create', '--title', 'T', '--question', 'Q', '--file', '-'], '  \n')).code, 2)
    assert.match(JSON.parse((await cli(['suggest', '-'])).stderr).error.message, /Nothing came on stdin/)

    // Reading stops past the limit of the command
    const long = await cli(['suggest', '-'], 'x'.repeat(20_000))
    assert.equal(long.code, 2)
    assert.match(JSON.parse(long.stderr).error.message, /stdin is longer than this command takes/)

    const suggested = await cli(['suggest', '-'], 'Talks on voice agents latency\n')
    assert.equal(suggested.code, 0, suggested.stderr)
    assert.equal(requests.at(-1).body.text, 'Talks on voice agents latency')

    // --confirm: deleting needs it; public access sends the consent with it or with the older --confirm-public
    const before = changing()
    const refused = await cli(['share', 'delete', page.id])
    assert.equal(refused.code, 3)
    assert.match(JSON.parse(refused.stderr).error.nextStep, /share delete abcdefghijkm --confirm/)
    assert.equal(changing(), before)
    assert.equal((await cli(['share', 'delete', page.id, '--confirm'])).code, 0)
    assert.equal(requests.at(-1).method, 'DELETE')

    // Public without --confirm is refused before the request: the user is asked first (exit 3)
    for (const args of [
      ['share', 'publish', page.id, '--visibility', 'public'],
      ['share', 'visibility', page.id, 'public'],
    ]) {
      const unasked = await cli(args)
      assert.equal(unasked.code, 3, args.join(' '))
      assert.equal(JSON.parse(unasked.stderr).error.code, 'public_consent_required')
      assert.match(JSON.parse(unasked.stderr).error.nextStep, / public --confirm$/)
    }

    assert.equal(changing(), before + 1, 'only the confirmed delete went out')
    assert.doesNotMatch((await cli(['share', 'publish', '--help'], '', false)).stdout, /--confirm-public/, 'the older name works but is not offered')

    for (const flag of ['--confirm', '--confirm-public']) {
      await cli(['share', 'publish', page.id, '--visibility', 'public', flag])
      assert.deepEqual(requests.at(-1).body, { visibility: 'public', confirmPublic: true }, flag)
      await cli(['share', 'visibility', page.id, 'public', flag])
      assert.deepEqual(requests.at(-1).body, { visibility: 'public', confirmPublic: true }, flag)
    }

    // --raw: the answer of the service as it came, without nextPage or the cut of a range
    assert.equal((await cli(['--raw', 'talks', 'list'])).stdout, `${LIST}\n`)
    assert.equal(JSON.parse((await cli(['talks', 'list'])).stdout).nextPage, 2)
    assert.equal((await cli(['--raw', 'talks', 'content', 'one', '--to', '0:30'])).stdout, `${CONTENT}\n`)
    assert.equal(JSON.parse((await cli(['talks', 'content', 'one', '--to', '0:30'])).stdout).transcript.length, 1)
    assert.equal((await cli(['--raw', '--text', 'talks', 'list'], '', false)).stdout, `${LIST}\n`, '--raw wins over the text form')
    assert.equal(JSON.parse((await cli(['--raw', 'share', 'create', '--title', 'T', '--question', 'Q', '--file', answer, '--dry-run'])).stdout).dryRun, true)

    // Answers the CLI reshapes keep their original for --raw
    assert.equal((await cli(['--raw', 'telegram', 'status'])).stdout, `${TELEGRAM}\n`)
    assert.equal((await cli(['--raw', 'onboarding', 'deck', '--interest', 'rag=interested'])).stdout, `${DECK}\n`)

    // The answer of the token endpoint never becomes the output of login, with or without --raw
    await writeFile(
      join(config, 'giftsofprometheus', 'login.json'),
      JSON.stringify({ base, deviceCode: 'dc', userCode: 'ABCD-1234', interval: 1, deadline: Date.now() + 600_000 }),
      { mode: 0o600 }
    )
    const signed = await cli(['--raw', 'login', '--wait'])
    assert.equal(signed.code, 0, signed.stderr)
    assert.deepEqual(JSON.parse(signed.stdout), { signedIn: true, expiresIn: 60 })
    assert.doesNotMatch(signed.stdout + signed.stderr, /token-secret|extra/)
  } finally {
    server.close()
  }
})

const hasScript = process.platform === 'linux' && spawnSync('script', ['--version']).status === 0

const noScript = hasScript ? false : 'a terminal for the CLI comes from script(1) of util-linux, on Linux only'

test('- refuses a terminal on stdin at once instead of waiting for input', { skip: noScript }, async () => {
  const config = await mkdtemp(join(tmpdir(), 'giftsofprometheus-safety-'))

  const result = await new Promise((resolve, reject) => {
    // `script` gives the CLI a terminal on stdin; without the check it would wait for input until the timeout
    const child = spawn('script', ['-qec', `${process.execPath} ${executable} --json suggest -`, '/dev/null'], {
      env: {
        ...process.env,
        XDG_CONFIG_HOME: config,
        GIFTSOFPROMETHEUS_URL: 'http://127.0.0.1:9',
        GIFTSOFPROMETHEUS_NO_UPDATE_CHECK: '1',
        GOP_NO_TELEMETRY: '1',
      },
      timeout: 5000,
    })

    let output = ''
    child.stdout.on('data', chunk => (output += chunk))
    child.on('error', reject)
    child.on('close', (code, signal) => resolve({ code, signal, output }))
  })

  assert.equal(result.signal, null, 'it did not hang')
  assert.equal(result.code, 2)
  assert.match(result.output, /stdin is a terminal/)
})
