// skill: the agent skill of this version, its topics and its copies on this machine

import { type Command, Option } from 'commander'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import * as text from '../render.js'
import { type CommandContext, context } from '../context.js'
import { packageRoot } from '../package.js'
import { view } from '../run.js'
import { bundledSkill, personalizeSkill, updateSkills } from '../skill-install.js'
import { parseLines, parseTopic, queryWords, renderTopic, searchTopics, sliceLines, type Topic } from '../topics.js'
import { UsageError } from '../transport.js'

const topicsFolder = join(packageRoot, 'skills', 'topics')

/** The topics of the skill this CLI ships, by name */
async function skillTopics(): Promise<Topic[]> {
  const files = (await readdir(topicsFolder)).filter(file => file.endsWith('.md')).sort()

  return Promise.all(files.map(async file => parseTopic(file, await readFile(join(topicsFolder, file), 'utf8'))))
}

const cliTopics = async () => (await skillTopics()).filter(topic => topic.surfaces.includes('cli'))

async function readTopic(launcher: string, name: string, lines?: string) {
  const topics = await cliTopics()
  const topic = topics.find(item => item.name === name.trim().toLowerCase())

  if (!topic) throw new UsageError(`Unknown topic "${name}". Topics: ${topics.map(item => item.name).join(', ')}`, `${launcher} skill topics`)
  const range = lines === undefined ? null : parseLines(lines)

  if (lines !== undefined && !range) throw new UsageError('--lines takes <from>:<to>, for example 10:40, 10: or :40')
  const text = renderTopic(topic, 'cli')
  const part = sliceLines(text, range)

  if (!part) throw new UsageError(`The topic ${topic.name} has ${text.split('\n').length} lines`)

  return { name: topic.name, summary: topic.summary, lines: { from: part.from, to: part.to, total: part.total }, text: part.text }
}

export function register(program: Command, { run, request, cmd }: CommandContext) {
  const skill = program
    .command('skill')
    .description('Print the agent skill that matches this CLI version')
    .option('--path', 'print the skill directory instead, for linking into an agent')
    .action(async (options: { path?: boolean }) => {
      process.stdout.write(options.path ? `${bundledSkill}/\n` : await readFile(join(bundledSkill, 'SKILL.md'), 'utf8'))
    })

  skill
    .command('update')
    .description('Replace installed copies of the skill that are older than this CLI; a custom description is kept')
    .option('--force', 'also replace copies that were edited by hand')
    .action(
      run(
        async (options: { force?: boolean }) => ({ data: await updateSkills(Boolean(options.force)) }),
        view(text.skillUpdateSchema, value => text.skillUpdate(context, value))
      )
    )

  skill
    .command('topics')
    .alias('list')
    .description('List the topics of the skill: the details of each kind of task, read one with skill read')
    .action(
      run(
        async () => ({ data: { topics: (await cliTopics()).map(topic => ({ name: topic.name, summary: topic.summary })) } }),
        view(text.skillTopicsSchema, value => text.skillTopics(context, value))
      )
    )

  skill
    .command('read')
    .description('Read one topic of the skill, or the lines of it given by --lines')
    .argument('<topic>', 'name of the topic, from skill topics')
    .option('--lines <from:to>', 'only these lines, for example 10:40 (from skill search)')
    .action(
      run(
        async (name: string, options: { lines?: string }) => ({ data: await readTopic(cmd(), name, options.lines) }),
        view(text.skillTopicSchema, text.skillTopic)
      )
    )

  skill
    .command('search')
    .description('Find the topics of the skill and their lines in which every word of the query starts a word; else the lines with the most of them')
    .argument('<words...>')
    .action(
      run(
        async (query: string[]) => {
          const topics = (await cliTopics()).map(topic => ({ name: topic.name, summary: topic.summary, text: renderTopic(topic, 'cli') }))
          const joined = query.join(' ').trim()

          if (!queryWords(joined).length) throw new UsageError('skill search needs a word of two or more letters', `${cmd()} skill topics`)

          const found = searchTopics(topics, joined)

          return { data: { query: joined, ...found }, results: found.topics.length }
        },
        view(text.skillSearchSchema, value => text.skillSearch(context, value))
      )
    )

  skill
    .command('personalize')
    .description(
      "Add the user's topics (ten words at most) to the description of the skill copy at --file: their interests, then topics from their reading once they agreed"
    )
    .requiredOption('--file <path>', 'SKILL.md of the loaded skill, or its folder')
    .addOption(
      new Option('--reading <answer>', 'agree or decline: whether topics from their reading go into the tail; remembered on this machine').choices([
        'agree',
        'decline',
      ])
    )
    .action(
      run(
        async (options: { file: string; reading?: string }) => ({ data: await personalizeSkill({ request, cmd }, options) }),
        view(text.personalizeSchema, text.personalize)
      )
    )
}
