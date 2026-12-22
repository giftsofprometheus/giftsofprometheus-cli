// Parsers and checks of the arguments and options that commands share

import { z } from 'zod'
import { InvalidArgumentError } from 'commander'
import { UsageError } from './transport.js'

/** A value of an argument or an option, checked by its schema; a wrong one is a bad call */
export function input<T>(schema: z.ZodType<T>, value: string, message: string): T {
  const parsed = schema.safeParse(value)

  if (!parsed.success) throw new UsageError(message)

  return parsed.data
}

/** The parser of a repeatable option: every value it is given, in order. `commands` names such options as repeatable */
export const collect = (value: string, previous: string[]) => [...previous, value]

// The service checks the recId against its own deliveries; the CLI only refuses what cannot be one
export const recIdOption = z.uuid()

/** `--rec-id` checked while parsing, so a typo exits 2 before any request */
export function recIdArg(value: string) {
  if (!recIdOption.safeParse(value).success) throw new InvalidArgumentError('the recId of a list is a UUID')

  return value
}

/** `--page` and `--limit` checked while parsing; the value stays a string for the URL and the next-page command */
export function positiveArg(value: string) {
  if (!/^[1-9]\d{0,5}$/.test(value)) throw new InvalidArgumentError('expected a whole number from 1')

  return value
}
