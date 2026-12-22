// Text from stdin, for an argument or a --file given as `-`

import { UsageError } from './transport.js'

/** The words of a text argument, or stdin when the only word is `-`; nothing on stdin is a bad call */
export async function textOrStdin(words: string[], maxChars: number) {
  if (!(words.length === 1 && words[0] === '-')) return words.join(' ')
  // A character takes at most 4 bytes in UTF-8; the command checks the exact length
  const given = await readStdin(maxChars * 4 + 64)

  if (!given.trim()) throw new UsageError('Nothing came on stdin: pipe the text in, or pass it after --')

  return given
}

/** Stdin up to `maxBytes`: a terminal is refused at once, and reading stops past the limit instead of buffering it all */
export async function readStdin(maxBytes: number) {
  if (process.stdin.isTTY) throw new UsageError('- reads stdin, but stdin is a terminal: pipe the text in')
  const chunks: Buffer[] = []
  let size = 0

  for await (const chunk of process.stdin) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk))
    size += buffer.length

    if (size > maxBytes) {
      process.stdin.destroy()
      throw new UsageError(`stdin is longer than this command takes (${maxBytes} bytes at most)`)
    }

    chunks.push(buffer)
  }

  return Buffer.concat(chunks).toString('utf8')
}
