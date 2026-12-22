// profile: the interests and the current task

import { z } from 'zod'
import { type Command } from 'commander'
import * as text from '../render.js'
import { type CommandContext } from '../context.js'
import { dryRun, orDryRun } from '../dry-run.js'
import { collect } from '../options.js'
import { printable } from '../render.js'
import { type ServiceRequest } from '../request.js'
import { view } from '../run.js'
import { UsageError } from '../transport.js'

const levels = z.enum(['high', 'interested', 'not_interested'])

// The service omits the slug of a deleted topic; such interests are dropped on update
const currentProfile = z.object({ interests: z.array(z.object({ topic: z.string().optional(), level: levels })), queryText: z.string() })

type ProfileOptions = { interest: string[]; removeInterest: string[]; queryText?: string }

// Flags only, no file input: an agent steered by untrusted text cannot be made to upload a local file
async function updateProfile(request: ServiceRequest, o: ProfileOptions & { dryRun?: boolean }) {
  // A bad level exits 2 before the profile is read, so a guest is not sent to sign in for a call that would fail anyway
  const changes = o.interest.map(entry => {
    const [topic, level, ...rest] = entry.split('=')
    const parsed = levels.safeParse(level)

    if (!topic || rest.length || !parsed.success) throw new UsageError(`Invalid --interest ${printable(entry)}: use topic=high|interested|not_interested`)

    return [topic, parsed.data] as const
  })

  const current = currentProfile.parse(await request('/api/knowledge/profile'))
  const interests = new Map(current.interests.flatMap(i => (i.topic ? [[i.topic, i.level] as const] : [])))

  for (const topic of o.removeInterest) interests.delete(topic)

  for (const [topic, level] of changes) interests.set(topic, level)

  const body = { interests: [...interests].map(([topic, level]) => ({ topic, level })), queryText: o.queryText ?? current.queryText }

  // A dry run reads the profile, which changes nothing, and shows the whole profile that would replace it
  return o.dryRun ? dryRun('PUT', '/api/knowledge/profile', body) : request('/api/knowledge/profile', 'PUT', body)
}

export function register(program: Command, { run, request, cmd }: CommandContext) {
  const profile = program.command('profile').description('Read or update interests')

  profile
    .command('get')
    .description('Show interests, topics inferred from reading and the current task')
    .action(run(async () => ({ data: await request('/api/knowledge/profile') }), view(text.profileSchema, text.profile)))

  profile
    .command('update')
    .description('Change interests or the current task; fields you do not pass keep their values')
    .option('--interest <topic=level>', 'set a topic to high, interested or not_interested; repeatable', collect, [])
    .option('--remove-interest <topic>', 'remove a topic; repeatable', collect, [])
    .option('--query-text <text>', 'replace the current task; an empty string clears it')
    .option('--dry-run', 'check the input and print the profile that would be saved, without saving it')
    .action(
      run(
        async (options: ProfileOptions & { dryRun?: boolean }) => ({ data: await updateProfile(request, options) }),
        orDryRun(() => `Profile updated. See it with: ${cmd()} profile get`)
      )
    )
}
