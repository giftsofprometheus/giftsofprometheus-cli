// The X-Skill-Tail value of src/skill-install.ts: which copies it reads, and when it is read again
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'

const home = await realpath(await mkdtemp(join(tmpdir(), 'gop-tail-')))

const start = process.cwd()

after(async () => {
  process.chdir(start)
  await rm(home, { recursive: true, force: true })
})

// No agent folders of the machine running the test
process.chdir(home)

Object.assign(process.env, {
  HOME: home,
  XDG_CONFIG_HOME: join(home, 'config'),
  GIFTSOFPROMETHEUS_URL: 'http://localhost:1',
  CLAUDE_CONFIG_DIR: '',
  CODEX_HOME: '',
})

const { bundledSkill, personalizeSkill, skillTailHeader } = await import('../dist/skill-install.js')

const bundled = await readFile(join(bundledSkill, 'SKILL.md'), 'utf8')

/** Installs a copy whose description ends with `tail` */
async function install(folder, tail = '') {
  const path = join(home, folder, 'giftsofprometheus')
  await mkdir(path, { recursive: true })
  await writeFile(
    join(path, 'SKILL.md'),
    bundled.replace(/^description:.*$/m, line => line + tail)
  )

  return path
}

test('the tail is the longest of the installed copies, read once per run and again after personalize', async () => {
  const topics = ['RAG', 'Evals', 'Voice'].map(title => ({ slug: title.toLowerCase(), title, section: 'data' }))
  const reports = []

  const request = async (path, method, body) => {
    // What the client headers of this request would carry
    if (method === 'POST') reports.push({ body, tail: await skillTailHeader() })

    return { interests: topics.map(({ slug }) => ({ topic: slug, level: 'high' })), topics }
  }

  await install('.claude/skills')
  await install('.codex/skills', ' Also good for RAG; Evals.')
  assert.equal(await skillTailHeader(), '2')

  // A copy outside the agent folders: the state file remembers it once personalize wrote it
  const own = await install('elsewhere')
  assert.equal(await skillTailHeader(), '2')
  const result = await personalizeSkill({ request, cmd: () => 'gop' }, { file: own })

  assert.deepEqual([result.personalized, result.changed, result.topics], [true, true, ['RAG', 'Evals', 'Voice']])
  assert.deepEqual(
    reports.map(({ body, tail }) => [body.result, body.topics, tail]),
    [['written', 3, '3']]
  )
})
