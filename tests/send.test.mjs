// The request policy of src/transport.ts, without a command around it
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { after, test } from 'node:test'

const calls = []

/** What the service does with a request, by its path; a repeat of the path takes the next step, the last one stays */
const steps = {}

const server = createServer((request, response) => {
  request.resume()
  request.on('end', () => {
    const path = request.url
    const seen = calls.filter(call => call.path === path).length

    calls.push({ path, method: request.method, headers: request.headers })
    const step = steps[path][Math.min(seen, steps[path].length - 1)]

    if (step === 'reset') return request.socket.destroy()

    if (step === 'cut') {
      response.writeHead(200, { 'Content-Length': '100' })
      response.write('{"items":[')

      return setTimeout(() => response.socket.destroy(), 20)
    }

    if (step === 'stall') {
      response.writeHead(200)

      return response.write('{')
    }

    if (step === 'silent') return undefined
    response.writeHead(step.status ?? 200, step.headers)

    return response.end(step.body ?? '')
  })
})

await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))

after(() => {
  server.closeAllConnections()
  server.close()
})

// Read when the module is loaded
process.env.GIFTSOFPROMETHEUS_URL = `http://127.0.0.1:${server.address().port}`

const { ApiError, checked, DeadlineReached, keepRaw, rawBody, send, TransportError, UsageError } = await import('../dist/transport.js')

const { z } = await import('zod')

const ok = { body: '{ "done":true }' }

let next = 0

/** Runs a request against `plan`; gives its outcome and how many times it was sent */
async function sent(plan, options = {}) {
  const path = `/api/knowledge/case-${(next += 1)}`

  steps[path] = plan
  const outcome = await send(path, { method: 'GET', clientHeaders: async () => ({ 'X-Client-Id': 'pc' }), ...options }).catch(e => e)

  return { outcome, times: calls.filter(call => call.path === path).length, call: calls.findLast(call => call.path === path) }
}

test('which failures are repeated depends on the method and on what may have reached the service', async () => {
  const gateway = { status: 502 }
  const closed = { status: 503 }

  const cases = [
    ['GET after a 502', [gateway, ok], {}, 2, 'done'],
    ['GET after a dropped connection', ['reset', ok], {}, 2, 'done'],
    ['GET after a broken body', ['cut', ok], {}, 2, 'done'],
    ['GET that never works', [gateway], {}, 3, TransportError],
    ['GET, repeats off', [gateway, ok], { retry: false }, 1, TransportError],
    ['GET after a 503 of the service itself', [{ status: 503, body: '{"error":"x","code":"internal"}' }], {}, 1, ApiError],
    ['GET after a 500', [{ status: 500 }], {}, 1, ApiError],
    ['POST after a 503 of the proxy', [closed, ok], { method: 'POST' }, 2, 'done'],
    ['POST after a 502', [gateway, ok], { method: 'POST' }, 1, TransportError],
    ['POST after a dropped connection', ['reset', ok], { method: 'POST' }, 1, TransportError],
    ['POST after a broken body', ['cut', ok], { method: 'POST' }, 1, TransportError],
    ['POST after a 503, repeats off', [closed, ok], { method: 'POST', retry: false }, 1, TransportError],
    ['an answer that is no JSON', [{ body: '<html>' }], {}, 1, TransportError],
  ]

  await Promise.all(
    cases.map(async ([name, plan, options, times, expected]) => {
      const result = await sent(plan, options)

      assert.equal(result.times, times, name)

      if (expected === 'done') assert.deepEqual(result.outcome, { data: { done: true } }, name)
      else assert.equal(result.outcome.constructor, expected, name)
    })
  )
})

test('a deadline cuts a slow answer, a stalled body and the pause before a repeat; a time limit is a network failure', async () => {
  const soon = () => ({ deadline: Date.now() + 200 })
  const started = Date.now()

  const [silent, stalled, repeat, passed, slow] = await Promise.all([
    sent(['silent'], soon()),
    sent(['stall'], soon()),
    sent([{ status: 502 }, ok], soon()),
    sent([ok], { deadline: Date.now() - 1 }),
    sent(['silent'], { timeoutMs: 200 }),
  ])

  assert.ok(Date.now() - started < 1500)

  for (const { outcome } of [silent, stalled, repeat, passed]) assert.equal(outcome.constructor, DeadlineReached)
  assert.deepEqual([silent.times, stalled.times, repeat.times, passed.times], [1, 1, 1, 0])
  assert.equal(slow.outcome.constructor, TransportError)
  assert.equal(slow.times, 1, 'a request that timed out is not sent again')
})

test('headers of the client are asked for only once the path is allowed, and the session goes only when given', async () => {
  let asked = 0

  for (const path of ['/admin', '/api/knowledge/../../admin', 'api/knowledge/talks', '//elsewhere.example/api/knowledge/talks', '/api/knowledge\\talks'])
    await assert.rejects(send(path, { method: 'GET', clientHeaders: async () => ((asked += 1), {}) }), UsageError, path)
  assert.equal(asked, 0)

  const guest = await sent([ok])
  assert.deepEqual([guest.call.headers['x-client-id'], guest.call.headers.authorization], ['pc', undefined])
  assert.equal((await sent([ok], { token: 'secret' })).call.headers.authorization, 'Bearer secret')
})

test('an answer carries the unread messages and keeps its body', async () => {
  const unread = async value => (await sent([{ ...ok, headers: { 'X-Inbox-Unread': value } }])).outcome.unread

  assert.deepEqual([await unread('3'), await unread('0'), await unread('1.5'), await unread('10001'), await unread('x')], [3, ...Array(4).fill(undefined)])

  const { data } = (await sent([ok])).outcome
  assert.equal(rawBody(data), ok.body)
  assert.equal(rawBody(checked(z.object({ done: z.boolean() }), data)), ok.body)
  assert.equal(rawBody(keepRaw(data, { built: 1 })), ok.body)
  assert.equal(rawBody({ done: true }), undefined, 'a value the CLI built has none')
  assert.deepEqual((await sent([{ body: ' ' }])).outcome.data, {}, 'an empty body is an answer without data')
})
