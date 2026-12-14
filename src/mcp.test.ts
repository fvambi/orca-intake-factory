// The MCP server's request guard and port-holder check, without opening a socket.
import { assert, test } from 'orca/testing'
import { holderOf, refusal } from './mcp'

const head = (method: string, url: string, headers: Record<string, string>) => ({ method, url, headers })
const json = { host: '127.0.0.1:47713', 'content-type': 'application/json' }

test('local JSON posts to /mcp and health checks are served', () => {
  assert.equal(refusal(head('POST', '/mcp', json), 47713), null)
  assert.equal(refusal(head('POST', '/mcp', { host: 'localhost:47713', 'content-type': 'application/json; charset=utf-8' }), 47713), null)
  assert.equal(refusal(head('GET', '/health', { host: '127.0.0.1:47713' }), 47713), null)
})

test('browser and rebinding requests are refused', () => {
  assert.equal(refusal(head('POST', '/mcp', { ...json, origin: 'https://evil.example' }), 47713), 403)
  assert.equal(refusal(head('POST', '/mcp', { ...json, host: 'evil.example:47713' }), 47713), 403)
  assert.equal(refusal(head('POST', '/mcp', { ...json, host: '127.0.0.1:80' }), 47713), 403)
  assert.equal(refusal(head('POST', '/mcp', { host: '127.0.0.1:47713', 'content-type': 'text/plain' }), 47713), 415)
  assert.equal(refusal(head('POST', '/mcp', { host: '127.0.0.1:47713' }), 47713), 415)
  assert.equal(refusal(head('GET', '/mcp', json), 47713), 405)
  assert.equal(refusal(head('POST', '/other', json), 47713), 404)
})

test('a port held by another Intake Factory is shared; anything else blocks it', () => {
  assert.deepEqual(holderOf({ name: 'intake-factory', version: '0.2.0', pid: 4242 }, 'intake-factory'), { kind: 'shared', pid: 4242 })
  assert.deepEqual(holderOf({ name: 'something' }, 'intake-factory'), { kind: 'blocked' })
  assert.deepEqual(holderOf(null, 'intake-factory'), { kind: 'blocked' })
})
