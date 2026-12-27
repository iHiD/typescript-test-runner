import { execFileSync } from 'node:child_process'
import { move, turnLeft } from './maze.ts'

function walk(): void {
  console.log('walking')
  move()
}

console.log('start')
walk()
console.log('a\tb', 1); turnLeft(); process.stdout.write('c\\1\n')
console.error('to the error output')
execFileSync('echo', ['from a subprocess'], { stdio: 'inherit' })
