import { execFileSync, spawn } from 'node:child_process'
import {
  constants,
  cpSync,
  mkdtempSync,
  openSync,
  writeFileSync,
} from 'node:fs'
import { Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import shelljs from 'shelljs'
import { bin, fixtures } from './paths.mjs'

const runProgram = join(bin, 'run-program.sh')
const END = '@end'
const LAUNCHED =
  '@launched\ttests.results_per_test\ttests.task_ids\tprograms.stdout\tprograms.stdout_per_line'

if (!process.features.typescript) {
  shelljs.echo('run-program > skipped, because this Node cannot run TypeScript')
  shelljs.exit(0)
}

// Stands in for the caller. It makes the two pipes, starts the program, and
// answers each call with whatever `reply` returns for it.
function run(dir, reply) {
  const pipes = mkdtempSync(join(tmpdir(), 'pipes-'))
  const paths = { calls: join(pipes, 'calls'), replies: join(pipes, 'replies') }
  execFileSync('mkfifo', [paths.calls, paths.replies])

  // Opening a pipe for reading and writing never waits for the other end, so
  // a program that never opens the pipes cannot leave the test waiting.
  const open = (path, readable) =>
    new Socket({
      fd: openSync(path, constants.O_RDWR | constants.O_NONBLOCK),
      readable,
      writable: true,
    })
  const calls = open(paths.calls, true)
  const replies = open(paths.replies, false)

  return new Promise((resolve) => {
    const received = []
    const result = { calls: received, stdout: '', stderr: '', code: null }

    const program = spawn('bash', [runProgram, dir], {
      env: {
        ...process.env,
        INTEROP_CALLS: paths.calls,
        INTEROP_REPLIES: paths.replies,
      },
    })
    program.stdout.on('data', (data) => (result.stdout += data))
    program.stderr.on('data', (data) => (result.stderr += data))
    program.on('close', (code) => {
      result.code = code
      // The program's calls are already in the pipe, so this line follows them.
      calls.write(`${END}\n`)
    })

    let buffer = ''
    calls.on('data', (data) => {
      buffer += data
      const lines = buffer.split('\n')
      buffer = lines.pop()

      for (const line of lines) {
        if (line === END) {
          calls.destroy()
          replies.destroy()
          resolve(result)
          return
        }
        received.push(line)
        if (!line.startsWith('@')) {
          replies.write(`${reply(line.split('\t')[0])}\n`)
        }
      }
    })
  })
}

function assert(condition, message) {
  if (!condition) {
    shelljs.echo(`run-program failed: ${message}`)
    shelljs.exit(1)
  }
  shelljs.echo(`assert ${message}`)
}

function copyOf(fixture) {
  const dir = mkdtempSync(join(tmpdir(), 'program-'))
  cpSync(join(fixtures, fixture), dir, { recursive: true })
  return dir
}

shelljs.echo('run-program > calls and replies')
{
  let free = 2
  const result = await run(copyOf('program-maze'), (name) =>
    name === 'can_move' ? `ok\t${free-- > 0}` : 'ok'
  )

  assert(
    result.calls.join('|') ===
      [
        LAUNCHED,
        'program_started\t0',
        'can_move\t5',
        'move\t6',
        'can_move\t5',
        'move\t6',
        'can_move\t5',
        'turn_left\t10',
        '@stdout_written\t11\tMoved 2 times.\\n',
      ].join('|'),
    'each call and print arrives with the line that made it'
  )
  assert(
    result.stdout === '',
    'the replies reach the program, and its print goes to the pipe'
  )
  assert(result.code === 0, 'the exit code is 0')
}

shelljs.echo('run-program > prints')
{
  const result = await run(copyOf('program-output'), () => 'ok')

  assert(
    result.calls.join('|') ===
      [
        LAUNCHED,
        'program_started\t0',
        '@stdout_written\t9\tstart\\n',
        '@stdout_written\t5\twalking\\n',
        'move\t6',
        '@stdout_written\t11\ta\\tb 1\\n',
        'turn_left\t11',
        '@stdout_written\t11\tc\\\\1\\n',
      ].join('|'),
    'each print arrives whole and in order, with the line that printed it'
  )
  assert(
    result.stdout === 'from a subprocess\n',
    "a subprocess's output still goes to the program's output"
  )
  assert(
    result.stderr.includes('to the error output'),
    'console.error still goes to the error output'
  )
}

shelljs.echo('run-program > a call that fails')
{
  const result = await run(copyOf('program-maze'), (name) =>
    name === 'move' ? 'error\tYou walked into a wall.' : 'ok\ttrue'
  )

  assert(result.calls.at(-1) === 'move\t6', 'the program stops at that call')
  assert(result.code === 1, 'the exit code is 1')
}

shelljs.echo('run-program > the exit code of the program')
{
  const dir = mkdtempSync(join(tmpdir(), 'program-'))
  writeFileSync(join(dir, 'main.ts'), 'process.exit(7)\n')
  const result = await run(dir, () => 'ok')

  assert(result.code === 7, 'the exit code is the one the program chose')
}

shelljs.echo('run-program > a syntax error')
{
  const dir = copyOf('program-maze')
  writeFileSync(join(dir, 'main.ts'), 'const steps: number = \n')
  const result = await run(dir, () => 'ok')

  assert(
    result.calls.join('|') === LAUNCHED,
    'the program makes no calls after the features'
  )
  assert(result.stderr.includes('SyntaxError'), 'the error is printed')
  assert(result.code === 1, 'the exit code is 1')
}
