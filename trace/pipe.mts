import { openSync, writeSync } from 'node:fs'

// The events that the tracer sends, as lines on the calls pipe.
// The interop layer writes the program's calls to the same pipe, so the
// caller reads lines, changes and calls in the order they happened.
export class Session {
  private calls: number | undefined
  private readonly path: string

  constructor(path: string) {
    this.path = path
  }

  lineStarted(line: number): void {
    this.send('@line_started', line)
  }

  variableChanged(line: number, name: string, value: string): void {
    this.send('@variable_changed', line, name, value)
  }

  linesStopped(line: number | null): void {
    this.send('@lines_stopped', line ?? '')
  }

  errorRaised(error: {
    kind: string
    message: string
    start_line: number | null
  }): void {
    this.send('@error_raised', error.kind, error.start_line ?? '', '', error.message)
  }

  private send(...fields: (string | number)[]): void {
    // Opening the pipe waits for the caller, so it waits until the first event.
    this.calls ??= openSync(this.path, 'a')
    writeSync(this.calls, fields.map((field) => escape(String(field))).join('\t') + '\n')
  }
}

// A tab or a new line inside a field would end the field or the event.
function escape(field: string): string {
  return field
    .replace(/\\/g, '\\\\')
    .replace(/\t/g, '\\t')
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r')
}
