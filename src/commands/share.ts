// share: an answer of the agent as a page /shared/<id> on the site

import { z } from 'zod'
import { Argument, type Command, Option } from 'commander'
import { readFile, stat } from 'node:fs/promises'
import { resolve } from 'node:path'
import * as text from '../render.js'
import { shareListSchema, sharePageSchema, shareSchema } from '../contracts.js'
import { type CommandContext } from '../context.js'
import { dryRun, orDryRun } from '../dry-run.js'
import { EXIT } from '../exit.js'
import { detectAgent } from '../output.js'
import { version } from '../package.js'
import { withNextPage } from '../paging.js'
import { printable } from '../render.js'
import { view } from '../run.js'
import { readStdin } from '../stdin.js'
import { ApiError, UsageError } from '../transport.js'

const SHARES = '/api/account/shared-answers'

const shareId = (id: string) => {
  if (!/^[1-9A-HJ-NP-Za-km-z]{12}$/.test(id)) throw new UsageError('A page id is 12 characters from its address /shared/<id>; see share list')

  return id
}

const ANSWER_MAX_BYTES = 5 * 1024 * 1024

// The limits of the service for a page, checked before anything is sent
const SHARE_TITLE_MAX = 200

const SHARE_QUESTION_MAX = 4000

/** The answer file: a path that is wrong or too large is a bad call (exit 2), checked by its size before it is read */
async function answerFile(file: string) {
  const path = resolve(file)
  const fault = (e: Error) => z.object({ code: z.string() }).safeParse(e).data?.code ?? 'unreadable'

  const info = await stat(path).catch(e => {
    throw new UsageError(`Cannot read --file ${printable(file)}: ${fault(e)}`, 'Pass the path of an existing Markdown file, or - for stdin')
  })

  if (!info.isFile()) throw new UsageError(`--file ${printable(file)} is not a file`, 'Pass the path of a Markdown file, or - for stdin')

  if (info.size > ANSWER_MAX_BYTES) throw new UsageError('The answer is larger than 5 MB')

  return readFile(path, 'utf8').catch(e => {
    throw new UsageError(`Cannot read --file ${printable(file)}: ${fault(e)}`)
  })
}

/** The Markdown of an answer: a file, or `-` for stdin. Read as text, at most 5 MB like the service limit */
async function answerMarkdown(file: string) {
  const markdown = file === '-' ? await readStdin(ANSWER_MAX_BYTES) : await answerFile(file)

  if (Buffer.byteLength(markdown, 'utf8') > ANSWER_MAX_BYTES) throw new UsageError('The answer is larger than 5 MB')

  if (!markdown.trim()) throw new UsageError(file === '-' ? 'Nothing came on stdin: pipe the answer in' : 'The answer file is empty')

  return markdown
}

const shareText = (name: string, max: number) => z.string().trim().min(1, `--${name} is empty`).max(max, `--${name} is longer than ${max} characters`)

/**
 * The content of a page for `share create` (every field) or `share update` (the given ones), with the limits of the
 * service. The dry run and the real call build it here, so a dry run that passed does not fail on these
 */
async function shareContent(options: { title?: string; question?: string; file?: string }) {
  const checked = z
    .object({ title: shareText('title', SHARE_TITLE_MAX).optional(), question: shareText('question', SHARE_QUESTION_MAX).optional() })
    .safeParse({ title: options.title, question: options.question })

  if (!checked.success) throw new UsageError(checked.error.issues.map(issue => issue.message).join('; '))

  return {
    ...(checked.data.title !== undefined ? { title: checked.data.title } : {}),
    ...(checked.data.question !== undefined ? { question: checked.data.question } : {}),
    ...(options.file !== undefined ? { markdown: await answerMarkdown(options.file) } : {}),
  }
}

/** A dry run shows the size and the start of the Markdown, not all of it */
const shownContent = (body: { markdown?: string }) => {
  const { markdown, ...rest } = body

  return markdown === undefined ? rest : { ...rest, markdown: { bytes: Buffer.byteLength(markdown, 'utf8'), start: markdown.slice(0, 200) } }
}

type AccessOptions = { visibility?: string; password?: string; confirm?: boolean; confirmPublic?: boolean }

function accessBody(options: AccessOptions, retry: string) {
  if (options.visibility && !['unlisted', 'password', 'public'].includes(options.visibility))
    throw new UsageError('Access is one of: unlisted, password, public')

  // The consent is the user's: refused here, before anything is sent, with what to ask them
  if (options.visibility === 'public' && !options.confirm && !options.confirmPublic)
    throw new ApiError(
      'A public page is indexed by search engines, so it needs --confirm',
      EXIT.person,
      'public_consent_required',
      `Tell the user that anyone can find a public page in search and ask whether to make it public; only after they agree, run ${retry} --confirm`
    )
  // A password alone means the password mode; with another mode the service refuses it
  // An empty --password (an unset variable) is sent as is, so the service refuses it instead of publishing without one
  const visibility = options.visibility ?? (options.password !== undefined ? 'password' : undefined)

  return {
    ...(visibility ? { visibility } : {}),
    ...(options.password !== undefined ? { password: options.password } : {}),
    // --confirm-public is the older name of --confirm
    ...(options.confirm || options.confirmPublic ? { confirmPublic: true } : {}),
  }
}

const shareView = view(shareSchema, text.share)

export function register(program: Command, { run, request, hint, cmd }: CommandContext) {
  const share = program.command('share').description('Publish an answer as a page on the site: create a private draft, let the user check it, then publish')

  share
    .command('create')
    .description('Upload an answer as a private draft; prints the preview link that only the signed-in user can open')
    .requiredOption('--title <title>', 'page title, up to 200 characters')
    .requiredOption('--question <question>', "the user's question, up to 4000 characters")
    .requiredOption('--file <path>', 'the answer in Markdown, or - for stdin')
    .option('--dry-run', 'check the input and print what would be uploaded, without uploading')
    .action(
      run(async (options: { title: string; question: string; file: string; dryRun?: boolean }) => {
        // The agent that runs the CLI is only a label on the page record
        const body = { ...(await shareContent(options)), sourceAgent: detectAgent(process.env).name, cliVersion: version }

        if (options.dryRun) return { data: dryRun('POST', SHARES, body, shownContent(body)) }

        // Never repeated: a repeat after a lost answer would leave a second draft
        const result = await request(SHARES, 'POST', body, true, { timeoutMs: 60_000, retry: false })

        hint(
          'Give the user previewUrl to check the draft. Publish only after the user agrees: share publish <id>',
          'Check the draft at the link above, then publish it with: share publish <id>'
        )

        return { data: result }
      }, orDryRun(shareView))
    )

  share
    .command('publish')
    .description('Publish a draft: by default anyone with the link can open it, not search engines')
    .argument('<id>')
    .addOption(new Option('--visibility <mode>', 'unlisted (default), password or public').choices(['unlisted', 'password', 'public']))
    .option('--password <password>', 'at least 8 characters, chosen by the user; implies --visibility password')
    .option('--confirm', 'for --visibility public: the user agreed that search engines index the page; without it public is refused (exit 3)')
    .addOption(new Option('--confirm-public', 'the older name of --confirm').hideHelp())
    .action(
      run(
        async (id: string, options: AccessOptions) => ({
          data: await request(`${SHARES}/${shareId(id)}/publish`, 'POST', accessBody(options, `${cmd()} share publish ${shareId(id)} --visibility public`)),
        }),
        shareView
      )
    )

  share
    .command('list')
    .description("The user's drafts and published pages")
    .action(
      run(
        // The service returns every page of the user at once: there is never a next one
        async () => ({ data: withNextPage(await request(SHARES)) }),
        view(shareListSchema, value => text.shareList(value, `No pages yet. Upload an answer with: ${cmd()} share create`))
      )
    )

  share
    .command('get')
    .description('One page with its Markdown, for an update')
    .argument('<id>')
    .action(run(async (id: string) => ({ data: await request(`${SHARES}/${shareId(id)}`) }), view(sharePageSchema, text.sharePage)))

  share
    .command('update')
    .description('Replace the content of a page; the address stays, no history is kept')
    .argument('<id>')
    .option('--title <title>', 'new title')
    .option('--question <question>', 'new question')
    .option('--file <path>', 'new answer in Markdown, or - for stdin')
    .option('--dry-run', 'check the input and print what would be sent, without changing the page')
    .action(
      run(async (id: string, options: { title?: string; question?: string; file?: string; dryRun?: boolean }) => {
        const path = `${SHARES}/${shareId(id)}`

        if (options.title === undefined && options.question === undefined && options.file === undefined)
          throw new UsageError('Pass --title, --question or --file')

        // An empty value is refused, not dropped silently
        const body = await shareContent(options)

        return { data: options.dryRun ? dryRun('PATCH', path, body, shownContent(body)) : await request(path, 'PATCH', body, true, { timeoutMs: 60_000 }) }
      }, orDryRun(shareView))
    )

  share
    .command('visibility')
    .description('Change who can open a page: unlisted, password or public')
    .argument('<id>')
    .addArgument(new Argument('<mode>', 'unlisted, password or public').choices(['unlisted', 'password', 'public']))
    .option('--password <password>', 'a new password: at least 8 characters, chosen by the user')
    .option('--confirm', 'for public: the user agreed that search engines index the page; without it public is refused (exit 3)')
    .addOption(new Option('--confirm-public', 'the older name of --confirm').hideHelp())
    .action(
      run(
        async (id: string, mode: string, options: AccessOptions) => ({
          data: await request(
            `${SHARES}/${shareId(id)}/visibility`,
            'PATCH',
            accessBody({ ...options, visibility: mode }, `${cmd()} share visibility ${shareId(id)} public`)
          ),
        }),
        shareView
      )
    )

  share
    .command('delete')
    .description('Delete a page: its address then answers that the author removed it. Needs --confirm: without it nothing is deleted (exit 3)')
    .argument('<id>')
    .option('--confirm', 'the user agreed to delete the page; a deleted page cannot be restored')
    .action(
      run(
        async (id: string, options: { confirm?: boolean }) => {
          const path = `${SHARES}/${shareId(id)}`

          if (!options.confirm)
            throw new ApiError(
              'Deleting a page cannot be undone, so it needs --confirm',
              EXIT.person,
              'confirmation_required',
              `Ask the user whether to delete the page ${id}; only after they agree, run ${cmd()} share delete ${id} --confirm`
            )

          return { data: await request(path, 'DELETE') }
        },
        (_, id: string) => `Deleted ${printable(id)}.`
      )
    )
}
