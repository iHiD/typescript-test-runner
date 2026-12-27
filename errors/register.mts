// Node loads this file before the student's program, when bin/run-program.sh
// passes it to --import. If the program stops with an error that nothing
// catches, it sends the error to the caller on the calls pipe. Node still
// prints the error and exits with code 1.

import { closeSync, openSync, writeSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const FILE = 'main.ts'
const calls = process.env.INTEROP_CALLS
const path = process.argv[1] && resolve(process.argv[1])

type Place = { line: number; column: number; name: string }

function escape(field: string | number): string {
  return String(field)
    .replace(/\\/g, '\\\\')
    .replace(/\t/g, '\\t')
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r')
}

function send(fd: number, name: string, ...fields: (string | number)[]) {
  writeSync(fd, [`@${name}`, ...fields.map(escape)].join('\t') + '\n')
}

// A frame is "at walk (/folder/main.ts:5:3)", or "at /folder/main.ts:7:1" at
// the top level of a module.
function places(stack: string, where: string[]): Place[] {
  const found: Place[] = []
  for (const row of stack.split('\n')) {
    const frame = row.match(/^\s+at (?:(.+?) \()?(.+):(\d+):(\d+)\)?$/)
    if (!frame || !where.includes(frame[2])) continue
    const name = (frame[1] ?? '')
      .replace(/^(async |new )/, '')
      .replace(/^Object\./, '')
      .replace(/^<anonymous>$/, '')
    found.push({ line: Number(frame[3]), column: Number(frame[4]), name })
  }
  return found
}

// Node's text for the error, without the folder the program is in and
// without Node's own frames.
function raw(stack: string, folder: string): string {
  return stack
    .split('\n')
    .filter((row) => !/^\s+at .*\bnode:/.test(row))
    .join('\n')
    .replaceAll(pathToFileURL(folder).href + '/', '')
    .replaceAll(folder + '/', '')
}

function report(error: unknown) {
  if (!calls || !path) return
  const folder = resolve(path, '..')
  const where = [path, pathToFileURL(path).href]
  const thrown = error instanceof Error ? error : null
  const stack = thrown?.stack ?? ''
  const fd = openSync(calls, 'w')

  // A syntax error stops Node before the program runs. Its stack starts
  // with the place, as "/folder/main.ts:3".
  if (thrown instanceof SyntaxError) {
    const place = stack.split('\n')[0].match(/^(.+):(\d+)$/)
    if (place && where.includes(place[1])) {
      send(
        fd,
        'error_raised',
        'syntax',
        place[2],
        thrown.name,
        thrown.message,
        'file',
        FILE,
        'raw',
        raw(stack, folder)
      )
      closeSync(fd)
      return
    }
  }

  const found = places(stack, where)
  const details = found.length > 0 ? ['start_column', found[0].column] : []
  const message = thrown ? thrown.message : String(error)
  const text = thrown ? raw(stack, folder) : `Uncaught ${message}`
  send(
    fd,
    'error_raised',
    'runtime',
    found[0]?.line ?? '',
    thrown?.name ?? '',
    message,
    'file',
    FILE,
    ...details,
    'raw',
    text
  )
  for (const place of found) {
    send(fd, 'error_frame_added', place.line, FILE, place.name)
  }
  closeSync(fd)
}

// The monitor sees the error before Node prints it, and leaves Node to
// handle it as it would without this file.
process.on('uncaughtExceptionMonitor', report)
