import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'

const executable = fileURLToPath(new URL('../dist/index.js', import.meta.url))

const GUEST = '00000000-0000-4000-8000-0000000000a1'

const MEMBER = '00000000-0000-4000-8000-0000000000b2'

const OTHER = '00000000-0000-4000-8000-0000000000c3'

const SECOND = '00000000-0000-4000-8000-0000000000d4'

const talk = { id: 1, slug: 'one', title: 'One', speakers: [], topics: [] }

test('a talk found as a guest is read and saved after sign-in: the guest recId goes, the refusal of any other stays', async () => {
  const requests = []
  // The recIds the next guest searches get, in turn
  const guestIds = [GUEST]

  // As the service: a list a guest got belongs to no account, so a signed-in call with its recId is refused
  const server = createServer((request, response) => {
    let body = ''
    request.on('data', chunk => (body += chunk))
    request.on('end', () => {
      const url = new URL(request.url, 'http://x')
      const member = Boolean(request.headers.authorization)
      const recId = url.searchParams.get('recId') ?? (body ? JSON.parse(body)[0]?.recId : undefined) ?? null

      requests.push({ path: url.pathname, recId })
      response.setHeader('Content-Type', 'application/json')

      const refuse = () => {
        response.statusCode = 400
        response.end(JSON.stringify({ error: 'The recId is not of a list of this account', code: 'unknown_recommendation' }))
      }

      if (url.pathname === '/api/knowledge/talks')
        response.end(JSON.stringify({ items: [talk], recId: member ? MEMBER : (guestIds.shift() ?? GUEST), page: 1, totalPages: 1 }))
      else if (url.pathname === '/api/knowledge/talks/one') response.end(JSON.stringify(talk))
      else if (member && recId !== null && recId !== MEMBER) refuse()
      else if (url.pathname === '/api/knowledge/talks/one/content') response.end(JSON.stringify({ slug: 'one', transcript: [{ startMs: 0, text: 'a' }] }))
      else if (url.pathname === '/api/knowledge/events') response.end(JSON.stringify({ accepted: 1 }))
      else {
        response.statusCode = 404
        response.end('{}')
      }
    })
  })

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${server.address().port}`
  const config = await mkdtemp(join(tmpdir(), 'giftsofprometheus-guest-'))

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
        timeout: 10000,
      })

      let stdout = ''
      let stderr = ''
      child.stdout.on('data', chunk => (stdout += chunk))
      child.stderr.on('data', chunk => (stderr += chunk))
      child.on('error', reject)
      child.on('close', code => resolve({ code, stdout, stderr }))
    })

  try {
    // A guest finds the talk; searches run at once keep each other's recId
    guestIds.push(SECOND)
    const [found] = await Promise.all([cli(['talks', 'search', 'agents']), cli(['talks', 'search', 'memory'])])
    assert.equal(found.code, 0, found.stderr)
    assert.ok([GUEST, SECOND].includes(JSON.parse(found.stdout).recId))
    assert.deepEqual(JSON.parse(await readFile(join(config, 'giftsofprometheus', 'guest-lists.json'), 'utf8')).ids.sort(), [GUEST, SECOND].sort())

    // Then signs in and opens it with the recId of that list, as the skill says
    await writeFile(join(config, 'giftsofprometheus', 'credentials.json'), JSON.stringify({ base, token: 'secret' }), { mode: 0o600 })
    const read = await cli(['talks', 'content', 'one', '--rec-id', GUEST])
    assert.equal(read.code, 0, read.stderr)
    assert.equal(JSON.parse(read.stdout).transcript[0].text, 'a')
    assert.match(read.stderr, /found before sign-in/)
    assert.deepEqual(
      requests.filter(item => item.path === '/api/knowledge/talks/one/content').map(item => item.recId),
      [GUEST, null],
      'refused with the guest recId, then read without it'
    )

    const saved = await cli(['favorites', 'add', 'one', '--rec-id', GUEST])
    assert.equal(saved.code, 0, saved.stderr)

    // A recId of a list of this account still goes with the call; a recId this machine never got as a guest stays refused
    assert.equal((await cli(['talks', 'content', 'one', '--rec-id', MEMBER])).code, 0)
    const other = await cli(['talks', 'content', 'one', '--rec-id', OTHER])
    assert.equal(other.code, 2)
    assert.equal(JSON.parse(other.stderr).error.code, 'unknown_recommendation')
  } finally {
    server.close()
  }
})
