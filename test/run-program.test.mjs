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
  '@launched\ttests.results_per_test\ttests.task_ids\tprograms.stdout\tprograms.executed_lines\tprograms.stdout_per_line\tprograms.structured_errors'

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

// The checks of calls and prints leave out the lines and the variables.
function withoutLines(calls) {
  return calls.filter((call) => !/^@(line_started|variable_changed)\t/.test(call))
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
        '@line_started\t3',
        '@variable_changed\t3\tsteps\t0',
        '@line_started\t5',
        'can_move\t5',
        '@line_started\t6',
        'move\t6',
        '@line_started\t7',
        '@variable_changed\t7\tsteps\t1',
        '@line_started\t5',
        'can_move\t5',
        '@line_started\t6',
        'move\t6',
        '@line_started\t7',
        '@variable_changed\t7\tsteps\t2',
        '@line_started\t5',
        'can_move\t5',
        '@line_started\t10',
        'turn_left\t10',
        '@line_started\t11',
        '@stdout_written\t11\tMoved 2 times.\\n',
      ].join('|'),
    'each call, line and print arrives in order, with the line that made it'
  )
  assert(
    result.stdout === '',
    'the replies reach the program, and its print goes to the pipe'
  )
  assert(result.code === 0, 'the exit code is 0')
}

shelljs.echo('run-program > lines and the variables they change')
{
  const result = await run(copyOf('program-lines'), () => 'ok')

  assert(
    result.calls.join('|') ===
      [
        LAUNCHED,
        '@line_started\t17',
        '@variable_changed\t17\trobot\t{position: 0}',
        '@line_started\t18',
        '@line_started\t6',
        '@variable_changed\t6\tsteps\t2',
        '@variable_changed\t6\ttaken\t0',
        '@line_started\t7',
        '@variable_changed\t7\ti\t0',
        '@line_started\t8',
        '@variable_changed\t8\ttaken\t1',
        '@line_started\t7',
        '@variable_changed\t7\ti\t1',
        '@line_started\t8',
        '@variable_changed\t8\ttaken\t2',
        '@line_started\t7',
        '@variable_changed\t7\ti\t2',
        '@line_started\t10',
        '@variable_changed\t18\tfar\t20',
        '@line_started\t19',
        '@line_started\t14',
        '@variable_changed\t14\trobot\t{position: 0}',
        '@variable_changed\t14\trobot\t{position: 1}',
        '@variable_changed\t19\trobot\t{position: 1}',
        '@line_started\t20',
        '@variable_changed\t20\tlabel\t"a\\\\tb"',
      ].join('|'),
    'a change arrives before the next line, and a function call returns into its line'
  )
  assert(result.code === 0, 'the exit code is 0')
}

shelljs.echo('run-program > prints')
{
  const result = await run(copyOf('program-output'), () => 'ok')
  const calls = withoutLines(result.calls)

  assert(
    calls.join('|') ===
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
  const calls = withoutLines(result.calls)
  const error = calls[1]?.split('\t') ?? []

  assert(calls.length === 2, 'the program makes no calls')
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
  const calls = withoutLines(result.calls)
  const error = calls[3]?.split('\t') ?? []

  assert(
    calls.slice(0, 3).join('|') ===
      [LAUNCHED, 'program_started\t0', 'move\t8'].join('|'),
    'the calls before the error arrive'
  )
  assert(
    error.slice(0, 7).join('|') ===
      "@error_raised|runtime|4|TypeError|Cannot read properties of undefined (reading 'valueOf')|file|main.ts",
    'the error is sent with its line, type and message'
  )
  assert(
    error[7] === 'raw' &&
      error[8].includes('at stepsLeft (main.ts:4:20)') &&
      !error[8].includes('node:'),
    "the raw text has the stack in main.ts, without Node's own frames"
  )
  assert(
    calls.slice(4).join('|') ===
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
  const calls = withoutLines(result.calls)

  assert(
    calls[1] ===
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
