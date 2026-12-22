// What every command is given

import { detectedLauncher } from './package.js'
import { type ServiceRequest } from './request.js'
import { type createRun } from './run.js'
import { base } from './transport.js'

/** What a command needs from its run: how it runs, what it tells next to the result, and the service */
export type CommandContext = Pick<ReturnType<typeof createRun>, 'run' | 'hint' | 'cmd' | 'output' | 'jsonMode'> & { request: ServiceRequest }

/** What the texts for a person name: the launcher of this copy and the service */
export const context = { launcher: detectedLauncher, base }
