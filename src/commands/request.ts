// request: an answer of the Knowledge API as it came

import { type Command } from 'commander'
import { type CommandContext } from '../context.js'

export function register(program: Command, { run, request }: CommandContext) {
  program
    .command('request')
    .description('Make an authenticated GET request to a Knowledge API path, e.g. /api/knowledge/profile')
    .argument('<path>')
    .action(run(async (path: string) => ({ data: await request(path) })))
}
