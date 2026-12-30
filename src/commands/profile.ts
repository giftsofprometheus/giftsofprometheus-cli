// profile: the interests and the current task

import { type Command } from 'commander'
import * as text from '../render.js'
import { editableProfile, interestLevel, profileSchema } from '../contracts.js'
import { type CommandContext } from '../context.js'
import { dryRun, orDryRun } from '../dry-run.js'
import { collect } from '../options.js'
import { printable } from '../render.js'
import { type ServiceRequest } from '../request.js'
import { view } from '../run.js'
import { UsageError } from '../transport.js'

type ProfileOptions = { interest: string[]; removeInterest: string[]; queryText?: string }

// Flags only, no file input: an agent steered by untrusted text cannot be made to upload a local file
async function updateProfile(request: ServiceRequest, o: ProfileOptions & { dryRun?: boolean }) {
  // A bad level exits 2 before the profile is read, so a guest is not sent to sign in for a call that would fail anyway
  const changes = o.interest.map(entry => {
    const [topic, level, ...rest] = entry.split('=')
    const parsed = interestLevel.safeParse(level)

    if (!topic || rest.length || !parsed.success) throw new UsageError(`Invalid --interest ${printable(entry)}: use topic=high|interested|not_interested`)

    return [topic, parsed.data] as const
  })

  // The service keeps several tasks and deletes them only on the site, so there is nothing an empty text could mean
  if (o.queryText !== undefined && !o.queryText.trim()) {
    throw new UsageError('--query-text needs the text of a task. Tasks are deleted or marked solved at https://giftsofprometheus.com/tasks')
  }

  // An interest in a deleted topic has no slug and is dropped
  const current = editableProfile.parse(await request('/api/knowledge/profile'))
  const interests = new Map(current.interests.flatMap(i => (i.topic ? [[i.topic, i.level] as const] : [])))

  for (const topic of o.removeInterest) interests.delete(topic)

  for (const [topic, level] of changes) interests.set(topic, level)

  // The task goes only when it was given: a text sent back could restore a task the user changed on the site meanwhile
  const body = { interests: [...interests].map(([topic, level]) => ({ topic, level })), ...(o.queryText === undefined ? {} : { queryText: o.queryText }) }

  // A dry run reads the profile, which changes nothing, and shows the whole profile that would replace it
  return o.dryRun ? dryRun('PUT', '/api/knowledge/profile', body) : request('/api/knowledge/profile', 'PUT', body)
}

export function register(program: Command, { run, request, cmd }: CommandContext) {
  const profile = program.command('profile').description('Read or update interests')

  profile
    .command('get')
    .description('Show interests, topics inferred from reading and the current task')
    .action(run(async () => ({ data: await request('/api/knowledge/profile') }), view(profileSchema, text.profile)))

  profile
    .command('update')
    .description('Change interests or add a task; what you do not pass stays as it is')
    .option('--interest <topic=level>', 'set a topic to high, interested or not_interested; repeatable', collect, [])
    .option('--remove-interest <topic>', 'remove a topic; repeatable', collect, [])
    .option('--query-text <text>', 'add a task to the saved ones; the feed follows the newest')
    .option('--dry-run', 'check the input and print the profile that would be saved, without saving it')
    .action(
      run(
        async (options: ProfileOptions & { dryRun?: boolean }) => ({ data: await updateProfile(request, options) }),
        orDryRun(() => `Profile updated. See it with: ${cmd()} profile get`)
      )
    )
}
