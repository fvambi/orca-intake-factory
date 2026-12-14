// Orca starts agents with a shell command line such as
//   claude '--dangerously-skip-permissions' '--' 'Add priority levels to tasks'
// A launch prompt travels as the last single-quoted argument after '--', not through
// agent.prompt.before, so the launch hook reads and rewrites it here.

export const shellQuote = (value: string) => `'${value.replace(/'/g, `'\\''`)}'`

/** One POSIX single-quoted word, possibly with `'\''` escapes inside. */
const QUOTED_WORD = `(?:'[^']*'|\\\\')+`
const TRAILING_PROMPT = new RegExp(`(\\s'--'\\s+|\\s--\\s+)(${QUOTED_WORD})\\s*$`)

const unquote = (word: string) => word.replace(/'([^']*)'|\\'/g, (_m, inner: string | undefined) => inner ?? "'")

/** Splits off the launch prompt when the command ends with `-- '<prompt>'`. */
export function splitPrompt(command: string): { head: string; separator: string; prompt: string } | null {
  const match = TRAILING_PROMPT.exec(command)
  if (!match) return null
  return { head: command.slice(0, match.index), separator: match[1], prompt: unquote(match[2]) }
}

export function withPrompt(parts: { head: string; separator: string }, prompt: string): string {
  return `${parts.head}${parts.separator}${shellQuote(prompt)}`
}

/** Inserts flags right after the executable, so they come before any `--` and the prompt. */
export function insertAfterExecutable(command: string, flags: string): string {
  const match = /^(\s*(?:'[^']*'|"[^"]*"|\S+))/.exec(command)
  if (!match) return `${command} ${flags}`
  return `${match[1]} ${flags}${command.slice(match[1].length)}`
}
