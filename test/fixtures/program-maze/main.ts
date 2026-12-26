import { canMove, move, turnLeft } from './maze.ts'

let steps: number = 0

while (canMove()) {
  move()
  steps++
}

turnLeft()
console.log(`Moved ${steps} times.`)
