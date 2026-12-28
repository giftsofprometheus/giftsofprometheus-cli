// The number of the agent's chat in the requests: what the CLI really sends, and that the session id never does
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { conversationNumber } from '../dist/conversation.js'
import { machine } from './support/machine.mjs'

const CLAUDE = '11111111-2222-4333-8444-555555555555'

const CODEX = '01a2ad76-d4b1-7941-a4b2-7af21c110b25'

const CODEX_SUBAGENT = '01a2ad78-a0c0-78f3-a9ff-f7c2d51a81e1'

const OPENCODE = 'ses_d528a340affeyIVU0Jh7rI8iHK'

const HEADER = 'x-conversation-id'

// The fake machine turns telemetry off, and the number goes with it
const ON = { GOP_NO_TELEMETRY: '' }

const service = () => ({ body: { items: [], page: 1, totalPages: 1, total: 0 } })

/** The number each request of a run carried */
const numbers = pc => pc.requests.map(request => request.headers[HEADER])

test('searches of one chat carry one number, chats of an agent carry different ones', async () => {
  const pc = await machine(service, { signedIn: true })

  try {
    for (const env of [
      { CLAUDE_CODE_SESSION_ID: CLAUDE },
      { CLAUDE_CODE_SESSION_ID: CLAUDE },
      { CLAUDE_CODE_SESSION_ID: CODEX },
      { CODEX_SESSION_ID: CODEX },
    ]) {
      const run = await pc.cli(['--json', 'talks', 'search', 'one'], { ...ON, ...env })
      assert.equal(run.code, 0, run.stderr)
    }

    const [first, again, other, codex] = numbers(pc)

    assert.match(first, /^[0-9a-f]{32}$/)
    assert.equal(again, first)
    // The same id under another agent is another chat too
    assert.equal(new Set([first, other, codex]).size, 3)
  } finally {
    await pc.close()
  }
})

test('the session id of the agent is in nothing the CLI sends, the usage report included', async () => {
  const pc = await machine(service, { signedIn: true })
  const ids = { CLAUDE_CODE_SESSION_ID: CLAUDE, CODEX_SESSION_ID: CODEX, CODEX_THREAD_ID: CODEX_SUBAGENT, OPENCODE_SESSION_ID: OPENCODE }

  try {
    for (const args of [
      ['talks', 'search', 'one'],
      ['ask', 'how to test agents'],
      ['doctor'],
      ['feedback', 'the page option is missing'],
      ['request', '/api/knowledge/topics'],
    ]) {
      const reports = pc.reports.length
      await pc.cli(['--json', ...args], { ...ids, CLAUDECODE: '1', GOP_AGENT: '', GOP_NO_TELEMETRY: '' })
      const until = Date.now() + 5000

      while (pc.reports.length === reports && Date.now() < until) await new Promise(resolve => setTimeout(resolve, 20))
      assert.equal(pc.reports.length, reports + 1, args.join(' '))
    }

    assert.ok(pc.requests.length >= 5)
    assert.ok(numbers(pc).some(Boolean))
    const sent = JSON.stringify(pc.traffic).toLowerCase()

    for (const id of Object.values(ids)) for (const form of [id, id.replaceAll('-', '')]) assert.ok(!sent.includes(form.toLowerCase()), form)
  } finally {
    await pc.close()
  }
})

test('only requests to the knowledge API carry the number', async () => {
  const pc = await machine(service, { signedIn: true })

  try {
    await pc.cli(['--json', 'doctor'], { ...ON, CLAUDE_CODE_SESSION_ID: CLAUDE })
    const carried = Object.fromEntries(pc.requests.map(request => [request.route, HEADER in request.headers]))

    assert.deepEqual(carried, { 'GET /api/knowledge/talks': true, 'GET /api/account/me': false })
  } finally {
    await pc.close()
  }
})

test('no number without a session variable or with a telemetry opt-out, and the search works', async () => {
  const pc = await machine(service)
  const chat = { CLAUDE_CODE_SESSION_ID: CLAUDE, GOP_NO_TELEMETRY: '' }

  try {
    for (const [args, env] of [
      [[], { GOP_NO_TELEMETRY: '' }],
      [[], { CLAUDECODE: '1', CLAUDE_CODE_SESSION_ID: '', GOP_NO_TELEMETRY: '' }],
      [[], { ...chat, GOP_NO_TELEMETRY: '1' }],
      [[], { ...chat, DO_NOT_TRACK: '1' }],
      [['--no-telemetry'], chat],
    ]) {
      const run = await pc.cli(['--json', ...args, 'talks', 'search', 'one'], env)
      assert.equal(run.code, 0, run.stderr)
    }

    assert.deepEqual(numbers(pc), Array(5).fill(undefined))
    await pc.cli(['--json', 'talks', 'search', 'one'], chat)
    assert.match(numbers(pc).at(-1), /^[0-9a-f]{32}$/)
  } finally {
    await pc.close()
  }
})

test('a subagent of Codex shares the number of its chat, an older Codex names only the thread', () => {
  const main = conversationNumber({ CODEX_SESSION_ID: CODEX, CODEX_THREAD_ID: CODEX })

  assert.equal(conversationNumber({ CODEX_SESSION_ID: CODEX, CODEX_THREAD_ID: CODEX_SUBAGENT }), main)
  assert.equal(conversationNumber({ CODEX_THREAD_ID: CODEX }), main)
  assert.equal(conversationNumber({}), null)
})

test('an agent started by another one has a number of its own per chat', () => {
  const outer = { CLAUDE_CODE_SESSION_ID: CLAUDE }
  const inner = { ...outer, OPENCODE_SESSION_ID: OPENCODE }

  assert.equal(new Set([outer, inner, { ...outer, OPENCODE_SESSION_ID: 'ses_other' }].map(conversationNumber)).size, 3)
  assert.equal(conversationNumber({ ...inner }), conversationNumber(inner))
})
