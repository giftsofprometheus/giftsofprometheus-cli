import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'

const executable = fileURLToPath(new URL('../dist/index.js', import.meta.url))

async function serve(handler) {
  const requests = []

  const server = createServer((request, response) => {
    requests.push({ path: request.url, method: request.method })
    handler(request, response, requests.length)
  })

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))

  return { requests, base: `http://127.0.0.1:${server.address().port}`, close: () => new Promise(resolve => server.close(resolve)) }
}

async function cli(base, args, json = true) {
  const config = await mkdtemp(join(tmpdir(), 'giftsofprometheus-errors-'))

  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [executable, ...(json ? ['--json'] : []), ...args], {
      env: {
        ...process.env,
        GIFTSOFPROMETHEUS_URL: base,
        XDG_CONFIG_HOME: config,
        GIFTSOFPROMETHEUS_NO_UPDATE_CHECK: '1',
        GOP_NO_TELEMETRY: '1',
        GIFTSOFPROMETHEUS_NO_BROWSER: '1',
        GOP_OUTPUT: 'text',
      },
      timeout: 10000,
    })

    let stdout = ''
    let stderr = ''
    child.stdout.on('data', chunk => (stdout += chunk))
    child.stderr.on('data', chunk => (stderr += chunk))
    child.on('error', reject)
    child.on('close', code => resolve({ code, stdout, stderr }))
  })
}

const json = (response, status, body) => {
  response.statusCode = status
  response.setHeader('Content-Type', 'application/json')
  response.end(JSON.stringify(body))
}

test('repeats a request after a gateway error from the proxy and returns the answer', async () => {
  const server = await serve((request, response, count) =>
    count < 3 ? (response.writeHead(502), response.end('Bad Gateway')) : json(response, 200, { items: [], page: 1 })
  )

  try {
    const result = await cli(server.base, ['talks', 'list'])
    assert.equal(result.code, 0)
    assert.equal(JSON.parse(result.stdout).page, 1)
    assert.equal(server.requests.length, 3, 'and no feedback command: the network is not the CLI')
  } finally {
    await server.close()
  }
})

test('gives up after two repeats with a clear message', async () => {
  const server = await serve((request, response) => (response.writeHead(503), response.end('no available server')))

  try {
    const result = await cli(server.base, ['talks', 'list'])
    assert.equal(result.code, 1)
    assert.equal(result.stdout, '', 'stdout holds only data')
    assert.deepEqual(JSON.parse(result.stderr), {
      error: {
        message: 'The service is temporarily unavailable (HTTP 503). Try again in a minute.',
        status: 503,
      },
    })
    assert.equal(server.requests.length, 3)
  } finally {
    await server.close()
  }
})

test('does not repeat a service error and passes its code and next step on', async () => {
  const server = await serve((request, response) =>
    json(response, 503, {
      error: 'Поиск по фрагментам временно недоступен.',
      code: 'passages_unavailable',
      nextStep: 'Используйте giftsofprometheus talks search',
    })
  )

  try {
    const result = await cli(server.base, ['talks', 'get', 'missing'])
    assert.equal(server.requests.length, 1)
    assert.equal(result.code, 1)
    assert.deepEqual(JSON.parse(result.stderr), {
      error: {
        message: 'Поиск по фрагментам временно недоступен.',
        status: 503,
        code: 'passages_unavailable',
        nextStep: 'Используйте giftsofprometheus talks search',
        feedback: "giftsofprometheus feedback --command 'talks get' -- '<what went wrong and what you expected>'",
      },
    })

    const text = await cli(server.base, ['talks', 'get', 'missing'], false)
    assert.equal(text.code, 1)
    assert.equal(text.stderr, 'Поиск по фрагментам временно недоступен.\nNext: Используйте giftsofprometheus talks search\n')
  } finally {
    await server.close()
  }
})

test('keeps its own sign-in steps on 401 and adds the service code', async () => {
  const server = await serve((request, response) =>
    json(response, 401, { error: 'Требуется вход', code: 'login_required', nextStep: 'Войдите: giftsofprometheus login' })
  )

  try {
    const result = await cli(server.base, ['feed'])
    assert.equal(result.code, 3, 'a person signs in next')
    const { error } = JSON.parse(result.stderr)
    assert.equal(error.code, 'login_required')
    assert.equal(error.status, 401)
    assert.match(
      error.nextStep,
      /^This needs the user to sign in\. If the user did not ask for this exact action, offer the sign-in .* Then run `login --start`/
    )
  } finally {
    await server.close()
  }
})

test('repeats a refused connection and then reports the service as unreachable', async () => {
  const server = await serve(() => undefined)
  const { base } = server
  await server.close()
  const started = Date.now()
  const result = await cli(base, ['talks', 'list'])
  assert.equal(result.code, 1)
  assert.match(JSON.parse(result.stderr).error.message, /^The service is unreachable: .*Try again in a minute\.$/)
  assert.ok(Date.now() - started >= 2000, 'two repeats with backoff')
})

test('refuses an empty search query before any request and points to talks list', async () => {
  const server = await serve((request, response) => json(response, 200, { items: [], page: 1 }))

  try {
    for (const query of ['', '   ']) {
      const result = await cli(server.base, ['talks', 'search', query])
      assert.equal(result.code, 2)
      assert.match(JSON.parse(result.stderr).error.message, /talks list/)
    }

    assert.equal(server.requests.length, 0)
  } finally {
    await server.close()
  }
})

test('exit codes say who acts next; --no-fail turns 1, 3 and 4 into 0; JSON errors go to stderr only', async () => {
  const server = await serve((request, response) =>
    request.url.startsWith('/api/account/shared-answers')
      ? json(response, 400, { error: 'Нужно согласие на публикацию', code: 'public_consent_required' })
      : request.url.startsWith('/api/knowledge/feed')
        ? json(response, 401, { error: 'Требуется вход' })
        : json(response, 404, { error: 'Not found', code: 'talk_not_found' })
  )

  try {
    // A bad call: commander's own errors, in JSON on stderr with the usage code
    for (const args of [
      ['talks', 'bogus'],
      ['talks', 'list', '--pag', '2'],
      ['--output', 'xml', 'talks', 'list'],
    ]) {
      const result = await cli(server.base, args)
      assert.equal(result.code, 2, args.join(' '))
      assert.equal(result.stdout, '')
      assert.equal(JSON.parse(result.stderr).error.code, 'invalid_usage')
    }

    const text = await cli(server.base, ['talks', 'bogus'], false)
    assert.equal(text.code, 2)
    assert.match(text.stderr, /unknown command 'bogus'/)

    // A person is needed: 401 and a refused public page
    assert.equal((await cli(server.base, ['feed'])).code, 3)
    const consent = await cli(server.base, ['share', 'publish', 'abcdefghijkm', '--visibility', 'public'])
    assert.equal(consent.code, 3)
    assert.equal(JSON.parse(consent.stderr).error.code, 'public_consent_required')

    assert.equal((await cli(server.base, ['talks', 'get', 'missing'])).code, 1)

    for (const args of [['talks', 'get', 'missing'], ['feed']]) {
      const soft = await cli(server.base, ['--no-fail', ...args])
      assert.equal(soft.code, 0, args.join(' '))
      assert.ok(JSON.parse(soft.stderr).error, 'the error is printed as usual')
    }

    assert.equal((await cli(server.base, ['--no-fail', 'talks', 'bogus'])).code, 2, 'a bad call stays 2')
  } finally {
    await server.close()
  }
})

test('Ctrl-C exits with 130', async () => {
  // A server that never answers keeps the command waiting until the signal
  const server = await serve(() => undefined)

  try {
    const config = await mkdtemp(join(tmpdir(), 'giftsofprometheus-errors-'))

    const code = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [executable, '--json', 'talks', 'list'], {
        env: { ...process.env, GIFTSOFPROMETHEUS_URL: server.base, XDG_CONFIG_HOME: config, GIFTSOFPROMETHEUS_NO_UPDATE_CHECK: '1', GOP_NO_TELEMETRY: '1' },
        timeout: 10000,
      })

      child.on('error', reject)
      child.on('close', resolve)
      setTimeout(() => child.kill('SIGINT'), 700)
    })

    assert.equal(code, 130)
  } finally {
    server.close()
  }
})

test('help is not an error; known values are refused with 2 before any request', async () => {
  const server = await serve((request, response) => json(response, 401, { error: 'Требуется вход' }))

  try {
    for (const args of [['help'], ['help', 'talks'], ['--help']]) {
      const result = await cli(server.base, args)
      assert.equal(result.code, 0, args.join(' '))
      assert.equal(result.stderr, '', args.join(' '))
    }

    for (const args of [
      ['profile', 'update', '--interest', 'agents=urgent'],
      ['favorites', 'list', '--page', 'abc'],
      ['favorites', 'list', '--limit', '0'],
      ['talks', 'list', '--page', '-1'],
      ['favorites', 'add', 'some-talk', '--rec-id', 'not-a-uuid'],
      ['talks', 'react', 'some-talk', 'like', '--rec-id', 'not-a-uuid'],
      ['talks', 'content', 'some-talk', '--rec-id', 'not-a-uuid'],
    ]) {
      const result = await cli(server.base, args)
      assert.equal(result.code, 2, args.join(' '))
      assert.equal(JSON.parse(result.stderr).error.code, 'invalid_usage', args.join(' '))
    }

    assert.deepEqual(server.requests, [], 'no request for a call that cannot succeed')
  } finally {
    await server.close()
  }
})

test('login --wait after the login finished elsewhere says signed in', async () => {
  const server = await serve((request, response) => json(response, 404, { error: 'Not found' }))
  const config = await mkdtemp(join(tmpdir(), 'giftsofprometheus-errors-'))

  try {
    await mkdir(join(config, 'giftsofprometheus'), { recursive: true })
    await writeFile(join(config, 'giftsofprometheus', 'credentials.json'), JSON.stringify({ base: server.base, token: 'session' }))

    const result = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [executable, '--json', 'login', '--wait'], {
        env: { ...process.env, GIFTSOFPROMETHEUS_URL: server.base, XDG_CONFIG_HOME: config, GIFTSOFPROMETHEUS_NO_UPDATE_CHECK: '1', GOP_NO_TELEMETRY: '1' },
        timeout: 10000,
      })

      let stdout = ''
      child.stdout.on('data', chunk => (stdout += chunk))
      child.on('error', reject)
      child.on('close', code => resolve({ code, stdout }))
    })

    assert.equal(result.code, 0)
    assert.deepEqual(JSON.parse(result.stdout), { signedIn: true })
  } finally {
    await server.close()
  }
})
