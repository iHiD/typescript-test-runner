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
  '@launched\ttests.results_per_test\ttests.task_ids\tprograms.stdout\tprograms.structured_errors'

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
      ].join('|'),
    'each call arrives with the line that made it'
  )
  assert(
    result.stdout === 'Moved 2 times.\n',
    'the replies reach the program, and its output comes back'
  )
  assert(result.code === 0, 'the exit code is 0')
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
  const error = result.calls[1]?.split('\t') ?? []

  assert(result.calls.length === 2, 'the program makes no calls')
  assert(
    error.slice(0, 7).join('|') ===
      '@error_raised|syntax|1|SyntaxError|Expression expected|file|main.ts',
    'the error is sent with its kind, line, type and message'
  )
  assert(
    error[7] === 'raw' && error[8].startsWith('main.ts:1\\n'),
    'the raw text starts with the place, without the folder'
  )
  assert(result.stderr.includes('SyntaxError'), 'the error is printed')
  assert(result.code === 1, 'the exit code is 1')
}

shelljs.echo('run-program > an error two calls deep')
{
  const dir = copyOf('program-maze')
  writeFileSync(
    join(dir, 'main.ts'),
    [
      "import { move } from './maze.ts'",
      '',
      'function stepsLeft(walked: number[]): number {',
      '  return walked[3].valueOf()',
      '}',
      '',
      'function walk(): void {',
      '  move()',
      '  stepsLeft([1, 2])',
      '}',
      '',
      'walk()',
      '',
    ].join('\n')
  )
  const result = await run(dir, () => 'ok')
  const error = result.calls[3]?.split('\t') ?? []

  assert(
    result.calls.slice(0, 3).join('|') ===
      [LAUNCHED, 'program_started\t0', 'move\t8'].join('|'),
    'the calls before the error arrive'
  )
  assert(
    error.slice(0, 9).join('|') ===
      "@error_raised|runtime|4|TypeError|Cannot read properties of undefined (reading 'valueOf')|file|main.ts|start_column|20",
    'the error is sent with its line, type, message and column'
  )
  assert(
    error[9] === 'raw' &&
      error[10].includes('at stepsLeft (main.ts:4:20)') &&
      !error[10].includes('node:'),
    "the raw text has the stack in main.ts, without Node's own frames"
  )
  assert(
    result.calls.slice(4).join('|') ===
      [
        '@error_frame_added\t4\tmain.ts\tstepsLeft',
        '@error_frame_added\t9\tmain.ts\twalk',
        '@error_frame_added\t12\tmain.ts\t',
      ].join('|'),
    'a frame follows for each place in main.ts, innermost first'
  )
  assert(result.code === 1, 'the exit code is 1')
}

shelljs.echo('run-program > a value thrown that is not an Error')
{
  const dir = copyOf('program-maze')
  writeFileSync(join(dir, 'main.ts'), "throw 'stuck'\n")
  const result = await run(dir, () => 'ok')

  assert(
    result.calls[1] ===
      '@error_raised\truntime\t\t\tstuck\tfile\tmain.ts\traw\tUncaught stuck',
    'the error is sent with no line or type'
  )
}

shelljs.echo('run-program > a failed call and an exit send no error')
{
  const failed = await run(copyOf('program-maze'), (name) =>
    name === 'move' ? 'error\tYou walked into a wall.' : 'ok\ttrue'
  )
  const dir = mkdtempSync(join(tmpdir(), 'program-'))
  writeFileSync(join(dir, 'main.ts'), 'process.exit(7)\n')
  const exited = await run(dir, () => 'ok')

  assert(
    ![...failed.calls, ...exited.calls].some((call) =>
      call.startsWith('@error')
    ),
    'no error is sent'
  )
}
