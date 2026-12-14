// The line a conductor puts at the top of every task spec, so the prompt hook knows the role:
// [intake-factory role=lane run=run_123 lane=api board="/repo/.intake-factory/invites/board.md"]
import type { RoleTag } from './types.ts'

const TAG = /\[intake-factory((?:\s+[a-z]+=(?:"[^"]*"|[^\s\]"]+))+)\s*\]/i
const PAIR = /([a-z]+)=(?:"([^"]*)"|([^\s\]"]+))/gi

export function formatTag(tag: RoleTag): string {
  const value = (v: string) => (/[\s"\]]/.test(v) ? `"${v.replace(/"/g, '')}"` : v)
  const lane = tag.lane ? ` lane=${value(tag.lane)}` : ''
  const focus = tag.focus ? ` focus=${value(tag.focus)}` : ''
  return `[intake-factory role=${value(tag.role)} run=${value(tag.run)}${lane} board=${value(tag.board)}${focus}]`
}

export function parseTag(text: string): RoleTag | null {
  const match = TAG.exec(text)
  if (!match) return null
  const fields: Record<string, string> = {}
  for (const [, key, quoted, bare] of match[1].matchAll(PAIR)) fields[key.toLowerCase()] = quoted ?? bare
  if (!fields.role || !fields.run || !fields.board) return null
  // The conductor's own instructions show the tag with `<placeholders>`: that is an example, not a worker.
  if (Object.values(fields).some((v) => /[<>]/.test(v))) return null
  return { role: fields.role, run: fields.run, board: fields.board, lane: fields.lane, ...(fields.focus ? { focus: fields.focus } : {}) }
}
