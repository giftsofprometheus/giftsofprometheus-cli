// Sends one usage report of the CLI, then exits. The CLI starts it detached after a run and does not wait for it

import { readFile } from 'node:fs/promises'
import { z } from 'zod'
import { installationId } from './installation.js'
import { telemetryTarget } from './telemetry.js'

const jobSchema = z.object({
  url: z.string(),
  headers: z.record(z.string(), z.string()),
  body: z.string(),
  credentials: z.string(),
  clientFile: z.string(),
  base: z.string(),
  timeoutMs: z.number().int().positive(),
})

const credentialsSchema = z.object({ base: z.string(), token: z.string() })

/** The session of the same service, read from its file; anything else is no session */
async function session(file: string, base: string): Promise<string | null> {
  try {
    const parsed = credentialsSchema.safeParse(JSON.parse(await readFile(file, 'utf8')))

    return parsed.success && parsed.data.base === base ? parsed.data.token : null
  } catch {
    return null
  }
}

/** The job as the CLI wrote it; a broken one is no job */
function given() {
  try {
    return JSON.parse(process.env.GOP_TELEMETRY_JOB ?? 'null')
  } catch {
    return null
  }
}

async function main(signal: AbortSignal) {
  const job = jobSchema.safeParse(given())

  if (!job.success) return
  const { url, headers, body, credentials, clientFile, base } = job.data

  // The job is checked again: the session goes only to the telemetry path of the service it belongs to
  if (telemetryTarget(base)?.href !== url) return
  const [token, client] = await Promise.all([session(credentials, base), installationId(clientFile)])

  // One try: a report that does not arrive is lost, never repeated
  await fetch(url, {
    method: 'POST',
    headers: { ...headers, ...(client ? { 'X-Client-Id': client } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body,
    redirect: 'error',
    signal,
  })
}

const bound = z.object({ timeoutMs: z.number().int().positive() }).safeParse(given())

const limit = bound.success ? bound.data.timeoutMs : 3000

const abort = new AbortController()

// The whole life of the sender is bounded, reading the files included
setTimeout(() => {
  abort.abort()
  process.exit(0)
}, limit)

main(abort.signal)
  .catch(() => {})
  .finally(() => process.exit(0))
