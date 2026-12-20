// Sends one usage report of the CLI, then exits. The CLI starts it detached after a run and does not wait for it

import { readFile } from 'node:fs/promises'
import { z } from 'zod'

const jobSchema = z.object({
  url: z.string(),
  headers: z.record(z.string(), z.string()),
  body: z.string(),
  credentials: z.string().nullable(),
  base: z.string(),
  timeoutMs: z.number().int().positive(),
})

const credentialsSchema = z.object({ base: z.string(), token: z.string() })

/** The session of the same service, read from its file; anything else is no session */
async function session(file: string | null, base: string): Promise<string | null> {
  if (!file) return null

  try {
    const parsed = credentialsSchema.safeParse(JSON.parse(await readFile(file, 'utf8')))

    return parsed.success && parsed.data.base === base ? parsed.data.token : null
  } catch {
    return null
  }
}

async function main() {
  const job = jobSchema.safeParse(JSON.parse(process.env.GOP_TELEMETRY_JOB ?? 'null'))

  if (!job.success) return
  const { url, headers, body, credentials, base, timeoutMs } = job.data
  const token = await session(credentials, base)

  // One try: a report that does not arrive is lost, never repeated
  await fetch(url, {
    method: 'POST',
    headers: { ...headers, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body,
    redirect: 'error',
    signal: AbortSignal.timeout(timeoutMs),
  })
}

main()
  .catch(() => {})
  .finally(() => process.exit(0))
