// The manifest of `commands`: every command with its arguments, options, sign-in, examples and exit codes, read
// from the same commander tree that runs them. The README table and the reference part of the skill are generated from it
import type { Command, Option } from 'commander'
import { z } from 'zod'
import { EXIT_BY_CODE, EXIT_TABLE } from './exit.js'
import type { Output } from './output.js'
import { SERVICE_ERRORS, TELEMETRY_ERRORS } from './telemetry.js'

/** Whether a command needs the user's account: `required` fails with exit 3 without it, `optional` works for a guest and gives more with it */
/** `path`: the command reaches several endpoints, and the endpoint decides (`request`) */
type SignIn = 'required' | 'optional' | 'none' | 'path'

type CommandMeta = {
  signIn: SignIn
  /** Full command lines without the launcher */
  examples: string[]
  /** What the command does, in Russian, for the README table */
  readme: string
  /** Arguments and options that read stdin when given `-` */
  stdin?: string[]
}

/**
 * What commander does not know about a command. Every command that runs something has an entry, and every entry names
 * a command: `tests/manifest.test.mjs` fails otherwise.
 */
export const COMMAND_META = new Map<string, CommandMeta>(
  Object.entries({
    login: {
      signIn: 'none',
      examples: ['login --start', 'login --wait', 'login --wait --timeout 300', 'login'],
      readme:
        'Подключить CLI к аккаунту через подтверждение в браузере. `--start` сразу печатает ссылку, код и следующий шаг для агента, `--wait` ждёт подтверждения',
    },
    logout: { signIn: 'none', examples: ['logout'], readme: 'Отключить это устройство от аккаунта' },
    whoami: { signIn: 'required', examples: ['whoami'], readme: 'Текущий аккаунт' },
    doctor: { signIn: 'none', examples: ['doctor'], readme: 'Проверить настройку, сервис, вход, версию, установленный skill и режим вывода' },
    commands: {
      signIn: 'none',
      examples: ['commands', 'commands --json'],
      readme: 'Все команды с аргументами, флагами, примерами и кодами выхода: справочник для агента',
    },
    ask: {
      signIn: 'required',
      examples: ["ask 'how to evaluate agents' --q 'agent evaluation' --q '智能体评估'", "ask 'prompt caching' --limit 5 --per-talk 1"],
      readme:
        'Фрагменты транскриптов с цитатами и ссылками на секунду; `--q` повторяется до двух раз. Если ничего не нашлось, подсказка `Next:` говорит агенту не повторять поиск другими словами',
    },
    'talks list': {
      signIn: 'optional',
      examples: ['talks list --page 2', 'talks list --organizer <slug>', 'talks list --topic <slug> --event <slug>'],
      readme: 'Каталог по страницам: весь или доклады одного организатора, конференции или темы',
    },
    'talks search': {
      signIn: 'optional',
      examples: ["talks search 'agent evaluation'", "talks search 'mcp' --topic <slug> --page 2"],
      readme:
        'Поиск опубликованных докладов по 1–3 ключевым словам в названии, описании, спикере и теме; на первой странице — организаторы, конференции, спикеры и темы, чьи названия совпали с запросом, а при слабом результате — более короткие запросы из тех же слов',
    },
    'talks get': { signIn: 'none', examples: ['talks get <slug>'], readme: 'Доклад с описанием, спикерами (компания и должность), темами и видео' },
    'talks content': {
      signIn: 'required',
      examples: ['talks content <slug> --rec-id <recId>', 'talks content <slug> --outline', 'talks content <slug> --from 12:30 --to 18:00'],
      readme:
        'Транскрипт на языке доклада: целиком, отрезок (`--from 12:30 --to 18:00`) или только спикеры и главы (`--outline`, не считается чтением доклада)',
    },
    'talks similar': { signIn: 'optional', examples: ['talks similar <slug>'], readme: 'До четырёх похожих докладов, у каждого причина' },
    'talks react': {
      signIn: 'required',
      examples: ['talks react <slug> like', 'talks react <slug> not-interested --rec-id <recId>', 'talks react <slug> clear'],
      readme: 'Отметить, понравился ли доклад; учитывается в подборке',
    },
    'favorites list': { signIn: 'required', examples: ['favorites list', 'favorites list --page 2 --limit 50'], readme: 'Ваше избранное' },
    'favorites add': { signIn: 'required', examples: ['favorites add <slug> --rec-id <recId>'], readme: 'Добавить доклад в избранное' },
    'favorites remove': { signIn: 'required', examples: ['favorites remove <slug>'], readme: 'Убрать доклад из избранного' },
    'profile get': { signIn: 'required', examples: ['profile get'], readme: 'Ваши интересы, темы из вашей активности и текущая задача' },
    'profile update': {
      signIn: 'required',
      examples: [
        'profile update --interest agents=high --remove-interest rag',
        "profile update --query-text 'building a support agent'",
        'profile update --interest evals=high --dry-run',
      ],
      readme:
        'Изменить интересы (`high`, `interested`, `not_interested`) или добавить задачу; остальное не меняется. `--dry-run` показывает, что будет сохранено',
    },
    'onboarding topics': { signIn: 'none', examples: ['onboarding topics'], readme: 'Темы для выбора интересов' },
    'onboarding deck': {
      signIn: 'none',
      examples: ["onboarding deck --interest agents=interested --interest rag=not_interested --query-text 'building a support agent'"],
      readme: 'Новый черновик по темам (`interested`, `not_interested`) и до 8 пронумерованных докладов для оценки',
    },
    'onboarding react': {
      signIn: 'none',
      examples: ['onboarding react 1=like 3=dislike 4=skip'],
      readme: 'Оценить доклады из колоды по номерам и получить рекомендации, к которым они ведут',
    },
    'onboarding finish': { signIn: 'required', examples: ['onboarding finish'], readme: 'Сохранить черновик в аккаунт' },
    inbox: {
      signIn: 'required',
      examples: ['inbox', 'inbox --include-read'],
      readme: 'Входящие агента: новости проекта и письмо недели, если вы на них подписались. Выданные сообщения считаются прочитанными',
    },
    'inbox subscribe': {
      signIn: 'required',
      examples: ['inbox subscribe --mailing digest'],
      readme: 'Включить входящие агента; почта — `mailings set`, Telegram — `telegram connect`',
    },
    'inbox unsubscribe': { signIn: 'required', examples: ['inbox unsubscribe'], readme: 'Выключить входящие агента' },
    mailings: { signIn: 'required', examples: ['mailings'], readme: 'Рассылки по каналам: почта, инбокс агента, Telegram' },
    'mailings set': {
      signIn: 'required',
      examples: ['mailings set digest off', 'mailings set all on --channel agent'],
      readme: 'Включить или выключить письмо недели и новости проекта на почте или в инбоксе агента',
    },
    'telegram connect': {
      signIn: 'required',
      examples: ['telegram connect', 'telegram connect --wait'],
      readme: 'Одноразовая ссылка на бота: откройте её в Telegram и нажмите Start, рассылки начнут приходить туда. С `--wait` ждёт подключения',
    },
    'telegram status': {
      signIn: 'required',
      examples: ['telegram status', 'telegram status --wait', 'telegram status --wait --timeout 300'],
      readme: 'Подключён ли Telegram и какие рассылки в нём включены',
    },
    suggest: {
      signIn: 'required',
      examples: [
        "suggest --query 'voice agents latency' -- 'Talks on latency of voice agents'",
        "suggest --link 'https://www.youtube.com/watch?v=<id>' -- 'Worth adding'",
        'suggest -',
      ],
      readme:
        'Рассказать редактору, каких докладов не хватает в каталоге: задача, тема или ссылки на видео; `-` читает текст из stdin. Не больше 5 запросов в сутки',
      stdin: ['text'],
    },
    feedback: {
      signIn: 'optional',
      examples: ["feedback --command 'talks search' -- 'An empty result for a Russian query did not say to try English'", 'feedback -'],
      readme:
        'Сообщить проекту, где CLI подвёл агента: непонятная ошибка, нет нужного флага, странный результат. Без входа отзыв анонимный, со входом уходит с сессией: проект видит, чей он. В ошибке JSON о сбое CLI есть готовая команда',
      stdin: ['text'],
    },
    feed: { signIn: 'required', examples: ['feed'], readme: 'Подборка по вашему профилю' },
    'share create': {
      signIn: 'required',
      examples: [
        "share create --title 'Evals of agents' --question 'How do teams evaluate agents?' --file answer.md",
        "share create --title '…' --question '…' --file -",
        "share create --title '…' --question '…' --file answer.md --dry-run",
      ],
      readme:
        'Загрузить ответ агента черновиком страницы: его видите только вы. Печатает ссылку на предпросмотр и что стоит проверить. `--file -` читает stdin, `--dry-run` только проверяет',
      stdin: ['--file'],
    },
    'share publish': {
      signIn: 'required',
      examples: ['share publish <id>', "share publish <id> --password '<chosen by the user>'", 'share publish <id> --visibility public --confirm'],
      readme: 'Опубликовать черновик: по ссылке (по умолчанию), по ссылке и паролю или публично для поисковиков',
    },
    'share list': { signIn: 'required', examples: ['share list'], readme: 'Ваши страницы: черновики и опубликованные' },
    'share get': { signIn: 'required', examples: ['share get <id>'], readme: 'Одна страница с её вопросом и Markdown' },
    'share update': {
      signIn: 'required',
      examples: ['share update <id> --file answer.md', "share update <id> --title 'New title'", 'share update <id> --file - --dry-run'],
      readme: 'Заменить содержимое страницы; адрес тот же. `--dry-run` только проверяет',
      stdin: ['--file'],
    },
    'share visibility': {
      signIn: 'required',
      examples: ['share visibility <id> unlisted', 'share visibility <id> public --confirm'],
      readme: 'Сменить доступ к опубликованной странице',
    },
    'share delete': {
      signIn: 'required',
      examples: ['share delete <id> --confirm'],
      readme: 'Удалить страницу; нужен `--confirm` после согласия пользователя',
    },
    request: {
      signIn: 'path',
      examples: ['request /api/knowledge/talks/<slug>/state'],
      readme: 'GET-запрос только на чтение к `/api/knowledge/…` или `/api/account/…`; печатает ответ сервиса как JSON',
    },
    skill: { signIn: 'none', examples: ['skill', 'skill --path'], readme: 'Skill для агента той же версии, что CLI' },
    'skill topics': { signIn: 'none', examples: ['skill topics'], readme: 'Темы skill: подробности по каждому виду задач' },
    'skill read': {
      signIn: 'none',
      examples: ['skill read answer', 'skill read share --lines 20:40'],
      readme: 'Прочитать тему skill целиком или строки `--lines`',
    },
    'skill search': { signIn: 'none', examples: ["skill search 'public page'"], readme: 'Найти темы skill и строки со словами запроса' },
    'skill update': { signIn: 'none', examples: ['skill update', 'skill update --force'], readme: 'Обновить установленные копии skill до версии CLI' },
    'skill personalize': {
      signIn: 'required',
      examples: ['skill personalize --file ~/.claude/skills/giftsofprometheus', 'skill personalize --file <path> --reading agree'],
      readme: 'Добавить ваши темы в описание skill: интересы, а с вашего согласия и темы из вашей активности',
    },
  } satisfies Record<string, CommandMeta>)
)

const defaultValue = z.union([z.string(), z.boolean(), z.array(z.string())]).optional()

/** The full name of a command, without the program: `talks search` */
export function commandPath(command: Command): string {
  const names: string[] = []

  for (let current: Command | null = command; current?.parent; current = current.parent) names.unshift(current.name())

  return names.join(' ')
}

/** Commands that run something: a group without an action of its own (`talks`) has no entry */
export function runnable(program: Command): Command[] {
  const found: Command[] = []

  const walk = (command: Command) => {
    for (const child of command.commands) {
      if (COMMAND_META.get(commandPath(child)) || !child.commands.length) found.push(child)
      walk(child)
    }
  }

  walk(program)

  return found
}

function optionEntry(option: Option, repeatable: (option: Option) => boolean, stdin: string[]) {
  const parsedDefault = defaultValue.safeParse(option.defaultValue)
  const value = option.flags.replace(/^-\w,\s*/, '')

  return {
    name: option.long ?? option.flags,
    ...(option.short ? { short: option.short } : {}),
    flags: value,
    type: option.isBoolean() ? 'boolean' : 'string',
    required: option.mandatory,
    repeatable: repeatable(option),
    ...(option.argChoices ? { choices: option.argChoices } : {}),
    ...(parsedDefault.success && parsedDefault.data !== undefined && !option.negate ? { default: parsedDefault.data } : {}),
    ...(option.envVar ? { env: option.envVar } : {}),
    ...(option.long && stdin.includes(option.long) ? { stdin: true } : {}),
    description: option.description,
  }
}

/**
 * The manifest. `repeatable` tells an option that collects every value it is given: commander parses it with a
 * function it cannot name.
 */
export function buildManifest(program: Command, version: string, output: Output, repeatable: (option: Option) => boolean) {
  const options = (command: Command, stdin: string[]) => command.options.filter(option => !option.hidden).map(option => optionEntry(option, repeatable, stdin))

  return {
    name: program.name(),
    version,
    output,
    exitCodes: EXIT_TABLE,
    errorCodes: Object.fromEntries(EXIT_BY_CODE),
    environment: [
      { name: 'GOP_OUTPUT', description: 'json or text: the output mode unless a flag sets it' },
      { name: 'GOP_AGENT', description: '0 turns the agent detection off, 1 turns it on' },
      { name: 'GIFTSOFPROMETHEUS_URL', description: 'the service address; plain HTTP only for localhost' },
      { name: 'NO_COLOR', description: 'any value turns bold and dim text off' },
      { name: 'GOP_NO_TELEMETRY', description: '1 turns the usage report and the chat number off in every run' },
      { name: 'DO_NOT_TRACK', description: '1 turns the usage report and the chat number off in every run' },
    ],
    globalOptions: options(program, []),
    commands: runnable(program).map(command => {
      const path = commandPath(command)
      const meta = COMMAND_META.get(path)
      const stdin = meta?.stdin ?? []

      return {
        name: path,
        description: command.description(),
        aliases: command.aliases(),
        signIn: meta?.signIn ?? 'none',
        arguments: command.registeredArguments.map(argument => ({
          name: argument.name(),
          required: argument.required,
          variadic: argument.variadic,
          ...(argument.argChoices ? { choices: argument.argChoices } : {}),
          ...(stdin.includes(argument.name()) ? { stdin: true } : {}),
          description: argument.description,
        })),
        options: options(command, stdin),
        examples: meta?.examples ?? [],
      }
    }),
  }
}

export type Manifest = ReturnType<typeof buildManifest>

/** What the README table and the skill reference read of the manifest; the docs tool checks the output of `commands` with it */
export const docsManifestSchema = z.object({
  name: z.string(),
  commands: z.array(
    z.object({
      name: z.string(),
      description: z.string(),
      signIn: z.enum(['required', 'optional', 'none', 'path']),
      arguments: z.array(z.object({ name: z.string(), required: z.boolean(), variadic: z.boolean() })),
      options: z.array(z.object({ flags: z.string(), required: z.boolean(), repeatable: z.boolean() })),
    })
  ),
})

type DocsManifest = z.infer<typeof docsManifestSchema>

type ManifestCommand = DocsManifest['commands'][number]

/** `talks search <query> [--page <page>] …`: the command as it is typed */
export function usage(command: ManifestCommand) {
  const parts = [command.name]

  for (const argument of command.arguments) {
    const name = `${argument.name}${argument.variadic ? '...' : ''}`
    parts.push(argument.required ? `<${name}>` : `[${name}]`)
  }

  for (const option of command.options) {
    const flag = `${option.flags}${option.repeatable ? '…' : ''}`
    parts.push(option.required ? flag : `[${flag}]`)
  }

  return parts.join(' ')
}

const README_ACCOUNT = new Map<SignIn, string>([
  ['required', '✓'],
  ['optional', 'по желанию'],
  ['path', 'зависит от пути'],
])

const SKILL_ACCOUNT = new Map<SignIn, string>([
  ['required', ' Requires sign-in.'],
  ['optional', ' Works without sign-in, gives more with it.'],
  ['path', ' Sign-in depends on the path.'],
])

/** The account line of `--help` */
export const HELP_ACCOUNT = new Map<SignIn, string>([
  ['required', 'Account: requires sign-in.'],
  ['optional', 'Account: works without sign-in, gives more with it.'],
  ['path', 'Account: depends on the path.'],
])

const cell = (value: string) => value.replaceAll('|', '\\|')

/** The commands table of the README */
export function readmeTable(manifest: DocsManifest) {
  const rows = manifest.commands.map(command => {
    const meta = COMMAND_META.get(command.name)

    return `| \`${cell(usage(command))}\` | ${cell(meta?.readme ?? command.description)} | ${README_ACCOUNT.get(command.signIn) ?? ''} |`
  })

  return ['| Команда | Что делает | Аккаунт |', '|---|---|---|', ...rows].join('\n')
}

/** The reference part of the skill: one line a command; the details are in `commands` */
export function skillReference(manifest: DocsManifest) {
  const lines = manifest.commands.map(command => {
    const account = SKILL_ACCOUNT.get(command.signIn) ?? ''

    return `- \`${usage(command)}\`: ${command.description.replace(/\.?$/, '.')}${account}`
  })

  return [
    `All commands of this CLI version. \`${manifest.name} commands\` prints them with every option, its type and default, examples and the exit codes.`,
    '',
    ...lines,
  ].join('\n')
}

/** Text for a person: each command, what it does and an example */
export function manifestText(manifest: Manifest, launcher: string) {
  return manifest.commands
    .map(command =>
      [
        `${launcher} ${usage(command)}`,
        `  ${command.description}${command.signIn === 'required' ? ' (requires sign-in)' : ''}`,
        ...command.examples.slice(0, 1).map(example => `  e.g. ${launcher} ${example}`),
      ].join('\n')
    )
    .join('\n\n')
}

/** Replaces the text between `<!-- name:start -->` and `<!-- name:end -->`; null when the markers are missing */
export function replaceGenerated(document: string, name: string, body: string): string | null {
  const start = `<!-- ${name}:start -->`
  const end = `<!-- ${name}:end -->`
  const from = document.indexOf(start)
  const to = document.indexOf(end)

  if (from < 0 || to < from) return null

  return `${document.slice(0, from + start.length)}\n${body}\n${document.slice(to)}`
}

export const namesManifestSchema = z.object({
  version: z.string(),
  globalOptions: z.array(z.object({ name: z.string() })),
  commands: z.array(z.object({ name: z.string(), options: z.array(z.object({ name: z.string() })) })),
})

const bare = (option: { name: string }) => option.name.replace(/^-+/, '')

/**
 * `skills/commands.json`: the names the usage report may carry, from the manifest of `commands`. The service syncs it
 * and turns any other command, option or error into a fixed label, so a report never brings a word of its own. `errors`
 * are the codes of the CLI itself; `serviceErrors` are those of the service this version knows, for the service to
 * compare with its own.
 */
export function telemetryNames(manifest: z.infer<typeof namesManifestSchema>) {
  return {
    version: manifest.version,
    globalOptions: manifest.globalOptions.map(bare).filter(name => name !== 'version'),
    commands: Object.fromEntries(manifest.commands.map(command => [command.name, command.options.map(bare)])),
    errors: [...TELEMETRY_ERRORS],
    serviceErrors: [...SERVICE_ERRORS],
  }
}
