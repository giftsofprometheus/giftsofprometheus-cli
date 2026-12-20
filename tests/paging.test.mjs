import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'

const executable = fileURLToPath(new URL('../dist/index.js', import.meta.url))

const talk = { id: 1, slug: 'one', title: 'One', speakers: [], topics: [] }

test('lists give the next page in JSON, null on the last, and the command for it in text', async () => {
  const server = createServer((request, response) => {
    const url = new URL(request.url, 'http://localhost')
    const page = Number(url.searchParams.get('page') ?? 1)
    response.setHeader('Content-Type', 'application/json')

    if (url.pathname === '/api/account/shared-answers') response.end(JSON.stringify({ items: [] }))
    // An empty list: the service says there are no pages at all
    else if (url.searchParams.get('topic') === 'empty') response.end(JSON.stringify({ items: [], page: 1, totalPages: 0, total: 0 }))
    else response.end(JSON.stringify({ items: [talk], page, totalPages: 2, total: 2 }))
  })

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${server.address().port}`
  const config = await mkdtemp(join(tmpdir(), 'giftsofprometheus-paging-'))
  await mkdir(join(config, 'giftsofprometheus'), { mode: 0o700 })
  await writeFile(join(config, 'giftsofprometheus', 'credentials.json'), JSON.stringify({ base, token: 'secret' }), { mode: 0o600 })

  const cli = args =>
    new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [executable, ...args], {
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
      child.stdout.on('data', chunk => (stdout += chunk))
      child.on('error', reject)
      child.on('close', code => resolve({ code, stdout }))
    })

  const next = async args => JSON.parse((await cli(['--json', ...args])).stdout).nextPage

  try {
    assert.equal(await next(['talks', 'list']), 2)
    assert.equal(await next(['talks', 'list', '--page', '2']), null, 'null on the last page')
    assert.equal(await next(['talks', 'search', 'agents']), 2)
    assert.equal(await next(['favorites', 'list', '--page', '2']), null)
    assert.equal(await next(['favorites', 'list']), 2)
    assert.equal(await next(['share', 'list']), null, 'the service gives every page of the user at once')
    assert.equal(await next(['talks', 'list', '--topic', 'empty']), null, 'no next page of an empty list')

    assert.match((await cli(['--text', 'talks', 'list', '--topic', 'agents'])).stdout, /next: giftsofprometheus talks list --topic 'agents' --page 2/)
    assert.match((await cli(['--text', 'favorites', 'list'])).stdout, /next: giftsofprometheus favorites list --page 2 --limit '20'/)
    assert.doesNotMatch((await cli(['--text', 'talks', 'list', '--page', '2'])).stdout, /next:/)
  } finally {
    server.close()
  }
})
