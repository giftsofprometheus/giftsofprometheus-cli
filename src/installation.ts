// The installation id: one random id per config folder, created once by whichever run of the CLI or its sender comes first

import { randomUUID } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { z } from 'zod'

const clientSchema = z.object({ id: z.uuid() })

async function readId(file: string): Promise<string | null> {
  try {
    const parsed = clientSchema.safeParse(JSON.parse(await readFile(file, 'utf8')))

    return parsed.success ? parsed.data.id : null
  } catch {
    return null
  }
}

const folderOf = async (file: string) => {
  await mkdir(dirname(file), { recursive: true, mode: 0o700 })
}

/**
 * The id in `file`, created when there is none. It is written with `wx`, so of two runs at once the id of the first one
 * stays and the other reads it back. `prepare` makes the folder ready. Null when the folder cannot be written.
 */
export async function installationId(file: string, prepare: (file: string) => Promise<void> = folderOf): Promise<string | null> {
  const found = await readId(file)

  if (found) return found

  try {
    await prepare(file)
    const id = randomUUID()

    await writeFile(file, JSON.stringify({ id }), { mode: 0o600, flag: 'wx' })

    return id
  } catch {
    return readId(file)
  }
}
