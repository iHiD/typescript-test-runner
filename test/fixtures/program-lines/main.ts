interface Robot {
  position: number
}

function walk(steps: number): number {
  let taken: number = 0
  for (let i = 0; i < steps; i++) {
    taken += 1
  }
  return taken * 10
}

function forward(robot: Robot): void {
  robot.position += 1
}

const robot: Robot = { position: 0 }
const far = walk(2)
forward(robot)
const label = 'a\tb'
