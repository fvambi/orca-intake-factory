// The few Node built-ins the worker uses. Orca's tsconfig ships no @types/node.
declare module 'node:fs' {
  type Dirent = { name: string; isDirectory(): boolean }
  export function readdirSync(path: string, options: { withFileTypes: true }): Dirent[]
  export function statSync(path: string): { size: number; isFile(): boolean; isDirectory(): boolean }
  export function existsSync(path: string): boolean
  export function appendFileSync(path: string, data: string, encoding: 'utf8'): void
  export function readFileSync(path: string, encoding: 'utf8'): string
  export function writeFileSync(path: string, data: string, encoding: 'utf8'): void
  export function mkdirSync(path: string, options: { recursive: true }): void
  export function rmSync(path: string, options: { recursive: true; force: true }): void
}
declare module 'node:path' {
  export function join(...parts: string[]): string
  export function resolve(...parts: string[]): string
  export function relative(from: string, to: string): string
  export function dirname(path: string): string
  export function isAbsolute(path: string): boolean
  export const sep: string
}
declare module 'node:os' {
  export function tmpdir(): string
}
declare const process: { platform: string; pid: number }

declare module 'node:http' {
  type IncomingMessage = {
    url?: string
    method?: string
    headers: Record<string, string | string[] | undefined>
    setEncoding(encoding: 'utf8'): void
    on(event: 'data', listener: (chunk: string) => void): void
    on(event: 'end', listener: () => void): void
    destroy(): void
  }
  type ServerResponse = {
    writeHead(status: number, headers?: Record<string, string>): ServerResponse
    end(body?: string): void
  }
  type Server = {
    listen(port: number, host: string, callback?: () => void): Server
    on(event: 'error', listener: (error: Error & { code?: string }) => void): Server
    close(): void
  }
  export function createServer(handler: (req: IncomingMessage, res: ServerResponse) => void): Server
}
