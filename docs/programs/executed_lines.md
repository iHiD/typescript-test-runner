# Program runs: `executed_lines`

When `bin/run-program.sh` runs a program, the caller is told each line of `main.ts` as it runs.
A caller can use the lines to play the run back one line at a time.

## The events

An event is one line on the calls pipe, made of fields separated by tabs.
The first field is `@` and the event's name.
An event gets no reply.
Calls and events share one pipe, so the caller reads them in the order they happened.

| Event               | Fields                                                        | When                                  |
| ------------------- | ------------------------------------------------------------- | ------------------------------------- |
| `@line_started`     | The line                                                      | Before each line of `main.ts` runs    |
| `@variable_changed` | The line that made the change, the variable's name, its value | Once for each variable a line changed |
| `@lines_stopped`    | The line                                                      | After 10,000 `@line_started` events   |

- Inside a field, a tab is written `\t`, a new line `\n`, a carriage return `\r` and a backslash `\\`.
- The changes a line made are sent before the next line starts, or before its function returns.
- If a line calls a function and then sets a variable from the result, the change arrives after the called function's lines, and it names the calling line.
- A function's parameters are sent as changes on the function's first line, straight after its `@line_started`.
- No event carries a depth.
- Each value is text, cut at 100 characters, written as JavaScript would show it, such as `[1, 2]` or `{position: 3}`.
- After `@lines_stopped` the program carries on with no more line or variable events, and its calls still reach the caller.

For example, this program:

```typescript
import { move } from './maze.ts'

let steps: number = 0
for (let i = 0; i < 2; i++) {
  move()
  steps += 1
}
```

sends these lines after `@launched` and `program_started`:

```
@line_started	3
@variable_changed	3	steps	0
@line_started	4
@variable_changed	4	i	0
@line_started	5
move	5
@line_started	6
@variable_changed	6	steps	1
@line_started	4
@variable_changed	4	i	1
@line_started	5
move	5
@line_started	6
@variable_changed	6	steps	2
@line_started	4
@variable_changed	4	i	2
```

## How it works

JavaScript has no hook that calls you on every line, so the trace rewrites the program before it runs.
The worlds repo (https://github.com/exercism/worlds) already does this for JavaScript in the page, and this runner uses a copy of that code.
`trace/worlds/README.md` lists the copied files and how they differ.

1. `bin/run-program.sh` starts Node with `--import trace/register.mts`.
2. `trace/register.mts` adds a hook that runs as Node loads `main.ts`.
   The hook removes the types with Node's own `stripTypeScriptTypes`, which writes spaces in their place, so every line and column stays where it was.
3. The hook passes the result to `trace/worlds/instrument.mts`, which reads it with the Acorn parser and adds a call to the tracer in front of each statement.
   Each added call goes on the line it reports, so the line numbers in an error or a stack trace are still the student's.
4. As the program runs, `trace/worlds/tracer.mts` works out which variables each line changed, and `trace/pipe.mts` writes the events to the pipe named in `INTEROP_CALLS`.

Other files, such as the world's library and the interop layer, load as before and are not traced.

## What it leaves out

- If Node can't remove the types, such as for an `enum`, or Acorn can't read the result, the program loads untraced and Node reports the error as it would without the trace.
- Several statements on one line make one event.
  A statement that covers several lines reports its first line.
- A function's own variables are compared within each call, and the program's top-level variables across the whole run.
  So when a function changes a top-level object, the change is also sent on the line that called it.
- A tight loop stays slower than an untraced one after the events stop.
  A loop of 5,000,000 turns took 0.6 seconds, against 0.07 seconds untraced.
