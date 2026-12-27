// bin/run-program.sh loads this with "node --import" before main.ts. It puts
// its own write in place of process.stdout.write, so that each console.log,
// and each write to process.stdout, reaches the caller as a stdout_written
// event with the line of main.ts that printed it, in place of the program's
// output. A subprocess's output still goes to the program's output.

import { openSync, writeSync } from 'node:fs'

const callsPath = process.env.INTEROP_CALLS

const ESCAPES = { '\\': '\\\\', '\t': '\\t', '\n': '\\n', '\r': '\\r' }

function line() {
  const { prepareStackTrace, stackTraceLimit } = Error
  Error.prepareStackTrace = (_, sites) => sites
  Error.stackTraceLimit = Infinity
  const sites = new Error().stack
  Error.prepareStackTrace = prepareStackTrace
  Error.stackTraceLimit = stackTraceLimit

  const site = sites.find((site) => /[\\/]main\.ts$/.test(site.getFileName() ?? ''))
  return site ? site.getLineNumber() : ''
}

if (callsPath) {
  const calls = openSync(callsPath, 'w')

  process.stdout.write = function (chunk, encoding, callback) {
    if (typeof encoding === 'function') {
      callback = encoding
      encoding = undefined
    }
    const text =
      typeof chunk === 'string'
        ? chunk
        : Buffer.from(chunk).toString(typeof encoding === 'string' ? encoding : 'utf8')
    if (text !== '') {
      const escaped = text.replace(/[\\\t\n\r]/g, (character) => ESCAPES[character])
      writeSync(calls, `@stdout_written\t${line()}\t${escaped}\n`)
    }
    if (callback) process.nextTick(callback)
    return true
  }
}
