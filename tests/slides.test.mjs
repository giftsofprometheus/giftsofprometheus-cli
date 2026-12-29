// The text of slides: found by `ask`, read by `talks content --slides`, and never shown as speech
import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as answers from './support/answers.mjs'
import { machine } from './support/machine.mjs'

const slide = (fields = {}) => ({
  startMs: 65_000,
  endMs: 90_000,
  kind: 'slide',
  title: 'Cost',
  text: 'Cost\nEvals: $3',
  url: 'https://giftsofprometheus.com/talks/agents-in-production?t=65',
  ...fields,
})

const CONTENT = 'POST /api/knowledge/talks/agents-in-production/content'

test('ask gives a talk found by a slide its slides, apart from the passages', async () => {
  const pc = await machine(
    { 'GET /api/knowledge/passages?q=cost&slides=1': answers.passages({ items: [{ talk: answers.talk(), passages: [], slides: [slide()] }] }) },
    { signedIn: true }
  )

  try {
    const json = await pc.cli(['--json', 'ask', 'cost'])
    const [item] = JSON.parse(json.stdout).items

    assert.deepEqual(item.passages, [])
    assert.deepEqual(item.slides, [{ ...slide(), from: '1:05', to: '1:30' }])
    assert.equal(item.talk.description, undefined)

    const text = await pc.cli(['--text', 'ask', 'cost'])

    assert.match(text.stdout, /\[1:05\] Slide: Cost\n {3}Cost\n {3}Evals: \$3\n {3}https:/)
  } finally {
    await pc.close()
  }
})

test('talks content reads slides only when asked, and prints each where it appears', async () => {
  const transcript = [
    { startMs: 60_000, text: 'before' },
    { startMs: 70_000, text: 'after' },
  ]

  const pc = await machine(
    {
      'GET /api/knowledge/talks/agents-in-production': answers.talk(),
      [CONTENT]: answers.content({ transcript }),
      [`${CONTENT}?slides=1`]: answers.content({ transcript, slides: [slide({ kind: 'demo' })] }),
      [`${CONTENT}?part=outline&slides=1`]: { ...answers.content(), transcript: undefined, transcriptSegments: 2, slideCount: 7 },
    },
    { signedIn: true }
  )

  try {
    assert.doesNotMatch((await pc.cli(['--text', 'talks', 'content', 'agents-in-production'])).stdout, /Demo screen/)
    const text = (await pc.cli(['--text', 'talks', 'content', 'agents-in-production', '--slides'])).stdout

    assert.match(text, /before\n\[1:05\] Demo screen: Cost\n {4}Cost\n {4}Evals: \$3\n\[1:10\] after/)
    assert.match(
      (await pc.cli(['--text', 'talks', 'content', 'agents-in-production', '--outline', '--slides'])).stdout,
      /2 transcript segments, 7 slides with text/
    )
  } finally {
    await pc.close()
  }
})
