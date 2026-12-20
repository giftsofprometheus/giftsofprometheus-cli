import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readdir, readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { parseLines, parseTopic, renderTopic, searchTopics, sliceLines } from '../dist/topics.js'

const executable = fileURLToPath(new URL('../dist/index.js', import.meta.url))

const folder = new URL('../skills/topics/', import.meta.url)

const run = args =>
  spawnSync(process.execPath, [executable, ...args], {
    encoding: 'utf8',
    env: { ...process.env, GIFTSOFPROMETHEUS_NO_UPDATE_CHECK: '1', GOP_NO_TELEMETRY: '1', GOP_AGENT: '0' },
    timeout: 10000,
  })

const files = (await readdir(folder)).filter(file => file.endsWith('.md')).sort()

const topics = await Promise.all(files.map(async file => parseTopic(file, await readFile(new URL(file, folder), 'utf8'))))

// Tools of the MCP server of the service: a CLI view never names them, an MCP view never names a CLI command
const MCP_TOOLS =
  /\b(search_talks|search_quotes|read_transcript|get_talk|find_similar_talks|get_onboarding_deck|finish_onboarding|get_my_feed|get_my_profile|update_my_profile|list_saved_talks|save_talk|unsave_talk|set_reaction|clear_reaction|create_shared_answer_draft|update_shared_answer|set_shared_answer_access|delete_shared_answer|list_my_shared_answers|get_inbox|set_mailing|connect_telegram|suggest_to_editor)\b/

test('every topic file parses, is named after its file and is listed in SKILL.md', async () => {
  const skill = await readFile(new URL('../skills/giftsofprometheus/SKILL.md', import.meta.url), 'utf8')

  for (const [index, topic] of topics.entries()) {
    assert.equal(`${topic.name}.md`, files[index])
    assert.ok(skill.includes(`- \`${topic.name}\`: `), `SKILL.md lists ${topic.name}`)
  }

  const listed = [...skill.matchAll(/^- `([a-z-]+)`: /gm)].map(match => match[1])

  assert.deepEqual(listed.toSorted(), topics.map(topic => topic.name).toSorted(), 'SKILL.md lists no topic without a file')
})

test('the core of the skill stays short and keeps the answer rules in brief', async () => {
  const skill = await readFile(new URL('../skills/giftsofprometheus/SKILL.md', import.meta.url), 'utf8')

  assert.ok(Buffer.byteLength(skill) < 12_000, `SKILL.md is ${Buffer.byteLength(skill)} bytes`)
  assert.match(skill, /Not from the talks:/)
  assert.match(skill, /link to that moment next to each claim/)
  // The page is stored as sent: what to leave out is in the core, not only in topic share
  assert.match(skill, /before `share create` or `share update`, remove names, emails, internal hosts, file paths/)
})

test('a CLI view names no MCP tool and an MCP view no CLI command', () => {
  for (const topic of topics) {
    if (topic.surfaces.includes('cli')) assert.doesNotMatch(renderTopic(topic, 'cli'), MCP_TOOLS, `${topic.name} for the CLI`)

    if (!topic.surfaces.includes('mcp')) continue
    const mcp = renderTopic(topic, 'mcp')

    assert.doesNotMatch(mcp, /giftsofprometheus [a-z]|`--[a-z]|stderr|exit code|`(ask|talks [a-z]+|share [a-z]+|profile [a-z]+)`/, `${topic.name} for MCP`)
    // Nothing that exists only in the CLI: its feedback, the skill and its personal topics, the command reference
    assert.doesNotMatch(
      `${topic.summary}\n${mcp}`,
      /feedback about|own feedback|skill offer|personaliz|this skill|this CLI|topic `(sign-in|personalize|commands|feedback|setup|errors)`/i,
      `${topic.name} for MCP`
    )
  }
})

test('no rendering of any topic for any surface keeps a comment marker', () => {
  for (const topic of topics) for (const surface of ['cli', 'mcp']) assert.doesNotMatch(renderTopic(topic, surface), /<!--/, `${topic.name} for ${surface}`)
})

test('the answer rules reach both surfaces', () => {
  const answer = topics.find(topic => topic.name === 'answer')

  assert.deepEqual(answer.surfaces, ['cli', 'mcp'])

  for (const surface of ['cli', 'mcp']) {
    const text = renderTopic(answer, surface)

    assert.match(text, /Not from the talks:/)
    assert.match(text, /only what you read in this conversation/)
    assert.match(text, /how teams that run X in production do it/)
  }

  assert.match(renderTopic(answer, 'mcp'), /"Cite:" line/)
  // What MCP returns: a card carries "Talk page:", passages and paragraphs carry "Cite:", Speakers is "Name — Job title, Company"
  assert.match(renderTopic(answer, 'mcp'), /A talk card has no "Cite:" line: it carries "Talk page:"/)
  assert.match(renderTopic(answer, 'mcp'), /`Name — Job title, Company`/)
  // The CLI and the service give ready links: the skill names them and builds none
  assert.match(renderTopic(answer, 'cli'), /the `url` of the passage \(`ask`\) or of the transcript paragraph \(`talks content`\)/)
  assert.doesNotMatch(renderTopic(answer, 'cli'), /startMs \/ 1000|`&t=/)
})

test('the texts carry no development context', async () => {
  const skill = await readFile(new URL('../skills/giftsofprometheus/SKILL.md', import.meta.url), 'utf8')

  for (const text of [skill, ...topics.map(topic => topic.body)]) assert.doesNotMatch(text, /GOP-\d|ADR|\.memory-bank|benchmark|\beval/i)

  // The published package: the README, the whole CHANGELOG and the built code with its comments name no task or decision
  const dist = new URL('../dist/', import.meta.url)
  const built = await Promise.all((await readdir(dist)).filter(file => file.endsWith('.js')).map(file => readFile(new URL(file, dist), 'utf8')))

  for (const file of ['../README.md', '../CHANGELOG.md'])
    assert.doesNotMatch(await readFile(new URL(file, import.meta.url), 'utf8'), /GOP-\d|ADR-\d|\.memory-bank/, file)

  for (const code of built) assert.doesNotMatch(code, /GOP-\d|ADR-\d|\.memory-bank/)
})

test('blocks of the other surface and markers are dropped; a broken file is refused', () => {
  const topic = parseTopic(
    'x.md',
    '---\nname: x\nsummary: X.\nsurfaces: cli, mcp\n---\nboth\n<!-- cli -->\nonly cli\n<!-- /cli -->\n<!-- mcp -->\nonly mcp\n<!-- /mcp -->\nend\n'
  )

  assert.equal(renderTopic(topic, 'cli'), 'both\nonly cli\nend')
  assert.equal(renderTopic(topic, 'mcp'), 'both\nonly mcp\nend')
  assert.throws(() => parseTopic('y.md', '---\nname: y\nsummary: Y.\nsurfaces: cli\n---\n<!-- cli -->\nopen\n'), /not closed/)
  assert.throws(() => parseTopic('z.md', '---\nname: z\nsummary: Z.\nsurfaces: web\n---\ntext\n'), /surfaces/)
  assert.throws(() => parseTopic('w.md', 'no frontmatter'), /frontmatter/)
  assert.throws(
    () => parseTopic('v.md', '---\nname: v\nsummary: V.\nsurfaces: cli\n---\n- item\n  <!-- mcp -->\n  only mcp\n  <!-- /mcp -->\n'),
    /alone on its line/
  )
  // Other comments are kept, so a stray one is caught by the test of every rendering
  assert.equal(
    renderTopic(parseTopic('u.md', '---\nname: u\nsummary: U.\nsurfaces: cli\n---\n<!-- commands:start -->\nx\n<!-- commands:end -->\n<!-- note -->\n'), 'cli'),
    'x\n<!-- note -->'
  )
})

test('line ranges and search', () => {
  assert.deepEqual(parseLines('3:5'), { from: 3, to: 5 })
  assert.deepEqual(parseLines('3:'), { from: 3, to: Number.MAX_SAFE_INTEGER })
  assert.deepEqual(parseLines(':2'), { from: 1, to: 2 })
  assert.equal(parseLines('5:3'), null)
  assert.equal(parseLines('0:3'), null)
  assert.equal(parseLines('abc'), null)
  assert.deepEqual(sliceLines('a\nb\nc', { from: 2, to: 9 }), { from: 2, to: 3, total: 3, text: 'b\nc' })
  assert.equal(sliceLines('a\nb', { from: 3, to: 4 }), null)

  const found = searchTopics(
    [
      { name: 'one', summary: 'First.', text: 'alpha beta\ngamma\nbeta' },
      { name: 'two', summary: 'Alpha and beta.', text: 'nothing here' },
    ],
    'Alpha  BETA'
  )

  assert.deepEqual(found, {
    partial: false,
    topics: [
      { name: 'two', summary: 'Alpha and beta.', lines: [] },
      { name: 'one', summary: 'First.', lines: [{ line: 1, text: 'alpha beta' }] },
    ],
  })
  const partial = searchTopics([{ name: 'one', summary: 'S.', text: 'alpha\nbeta' }], 'alpha beta')

  assert.equal(partial.partial, true, 'without a line of every word, lines of the most words, marked')
  assert.equal(partial.topics[0]?.lines.length, 2)
  assert.deepEqual(searchTopics([{ name: 'one', summary: 'S.', text: 'alpha' }], 'zeta'), { partial: false, topics: [] })
  // A word matches the start of a word: «ask» finds «asks», not «task»
  assert.deepEqual(searchTopics([{ name: 'one', summary: 'S.', text: 'the task\nit asks' }], 'ask').topics[0]?.lines, [{ line: 2, text: 'it asks' }])
})

test('skill topics, skill read and skill search', () => {
  const list = run(['--json', 'skill', 'topics'])

  assert.equal(list.status, 0, list.stderr)
  assert.deepEqual(
    JSON.parse(list.stdout).topics.map(topic => topic.name),
    topics.filter(topic => topic.surfaces.includes('cli')).map(topic => topic.name)
  )
  assert.equal(run(['--json', 'skill', 'list']).stdout, list.stdout, 'list is an alias')

  const read = JSON.parse(run(['--json', 'skill', 'read', 'answer']).stdout)

  assert.equal(read.name, 'answer')
  assert.equal(read.lines.from, 1)
  assert.equal(read.lines.to, read.lines.total)
  assert.doesNotMatch(read.text, /<!--|search_quotes/)

  const part = JSON.parse(run(['--json', 'skill', 'read', 'answer', '--lines', '2:3']).stdout)

  assert.deepEqual(part.lines, { from: 2, to: 3, total: read.lines.total })
  assert.equal(part.text, read.text.split('\n').slice(1, 3).join('\n'))
  assert.equal(run(['--text', 'skill', 'read', 'sign-in']).stdout.trim().split('\n')[0], '# Sign-in and waiting for a person')

  const unknown = run(['--json', 'skill', 'read', 'nope'])

  assert.equal(unknown.status, 2)
  assert.equal(unknown.stdout, '')
  const error = JSON.parse(unknown.stderr).error

  assert.equal(error.code, 'invalid_usage')
  assert.match(error.message, /Topics: answer, /)

  for (const lines of ['x', '9:1', '9999:']) assert.equal(run(['--json', 'skill', 'read', 'answer', '--lines', lines]).status, 2, `--lines ${lines}`)

  const search = JSON.parse(run(['--json', 'skill', 'search', 'not', 'from', 'the', 'talks']).stdout)

  assert.equal(search.query, 'not from the talks')
  assert.ok(search.topics.some(topic => topic.name === 'answer' && topic.lines.some(line => /Not from the talks:/.test(line.text))))
  const line = search.topics.find(topic => topic.name === 'answer').lines[0]

  const shown = JSON.parse(run(['--json', 'skill', 'read', 'answer', '--lines', `${line.line}:${line.line}`]).stdout).text.trim()

  assert.ok(shown.startsWith(line.text.replace(/…$/, '')), 'search gives the line numbers of read')
  assert.deepEqual(JSON.parse(run(['--json', 'skill', 'search', 'zzzqqq']).stdout).topics, [])

  for (const query of ['   ', 'a']) {
    const empty = run(['--json', 'skill', 'search', query])

    assert.equal(empty.status, 2, `skill search '${query}'`)
    assert.equal(JSON.parse(empty.stderr).error.code, 'invalid_usage')
  }

  assert.match(run(['--text', 'skill', 'search', 'zzzqqq', 'answer']).stdout, /^No line holds every word of "zzzqqq answer"/)
  assert.match(run(['--text', 'skill', 'search', 'zzzqqq']).stdout, /No topic mentions/)
})
