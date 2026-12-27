// What the rewritten code calls as it runs. instrument.ts puts the calls in.
// The tracer turns them into the record's lines, each with the variables it changed.

import type { Session } from "../pipe.mts";
import { inspect } from "./inspect.mts";

export const LINE_LIMIT = 10_000;

type Readers = Record<string, () => unknown>;

// Thrown to stop the student's code when the run is over.
export class RunOver {
  readonly exitCode: number;
  readonly timedOut: boolean;

  constructor(exitCode: number, timedOut = false) {
    this.exitCode = exitCode;
    this.timedOut = timedOut;
  }
}

// instrument.ts puts this in front of the name of a variable that belongs to the whole program.
export const GLOBAL = "@";

export class Tracer {
  private depth = 0;
  private lines = 0;
  private stopped = false;
  // What each variable held when it was last read. A variable of the whole
  // program is in one list, and the others are in a list for each function that is running.
  private readonly global: Record<string, string> = {};
  private readonly local: Record<string, string>[] = [];
  // The line that last started in each function that is running.
  private readonly lastLine: number[] = [];
  // True straight after a for...of or for...in loop reports that it is starting.
  private starting = false;
  private readonly deadline: number;
  private readonly session: Session;
  private readonly now: () => number;

  constructor(session: Session, timeoutSeconds: number, now: () => number = () => performance.now()) {
    this.session = session;
    this.now = now;
    this.deadline = this.now() + timeoutSeconds * 1000;
  }

  // A line is about to run. Any change seen now was made by the line before it.
  // own has the variables that this line sets as it is reached, such as a loop's counter.
  l(line: number, depth: number, variables: Readers, own?: Readers): void {
    this.depth = depth;
    this.starting = false;
    if (this.now() >= this.deadline) {
      if (!this.stopped) this.note(depth, variables);
      this.session.errorRaised({ kind: "timeout", message: "", file: "main.js", start_line: line });
      throw new RunOver(1, true);
    }
    if (this.stopped) return;
    this.lines += 1;
    if (this.lines > LINE_LIMIT) {
      this.stopped = true;
      this.session.linesStopped(line);
      return;
    }

    if (this.local[depth]) {
      this.note(depth, variables);
      this.start(line, depth);
    } else {
      // A function starts with what the code that called it can see, so that
      // only its own variables count as changes on its first line.
      this.local[depth] = { ...this.local[depth - 1] };
      this.note(depth, variables, true);
      this.start(line, depth);
      this.note(depth, variables);
    }
    if (own) this.note(depth, own);
  }

  // A for...of or for...in loop is starting.
  p(line: number, depth: number, variables: Readers): void {
    this.l(line, depth, variables);
    this.starting = true;
  }

  // A turn of a for...of or for...in loop is starting. The first turn belongs
  // to the line that p reported, so that the loop's first line isn't shown twice.
  n(line: number, depth: number, variables: Readers, own: Readers): void {
    if (!this.starting || this.stopped) return this.l(line, depth, variables, own);
    this.starting = false;
    this.note(depth, own);
  }

  // A function or the program reached its end.
  e(depth: number, variables: Readers): void {
    if (!this.stopped && this.local[depth]) this.note(depth, variables);
  }

  // A function started. Returns its depth.
  i(): number {
    this.depth += 1;
    this.local.length = Math.min(this.local.length, this.depth);
    this.lastLine.length = Math.min(this.lastLine.length, this.depth);
    return this.depth;
  }

  // A function ended.
  o(depth: number): void {
    this.depth = depth - 1;
  }

  // The student's code caught something.
  c(thrown: unknown): void {
    if (thrown instanceof RunOver) throw thrown;
  }

  private start(line: number, depth: number): void {
    this.lastLine[depth] = line;
    this.session.lineStarted(line);
  }

  // Reports each variable that has changed as set by the line that last
  // started. Before a function's first line, that is the line that called it,
  // which can only have changed the program's own variables.
  private note(depth: number, variables: Readers, globalOnly = false): void {
    let line: number | undefined;
    for (let at = depth; at >= 0 && line === undefined; at--) line = this.lastLine[at];

    for (const key of Object.keys(variables)) {
      const isGlobal = key.startsWith(GLOBAL);
      if (globalOnly && !isGlobal) continue;
      let value: unknown;
      try {
        value = variables[key]();
      } catch {
        // The variable isn't set yet.
        continue;
      }
      if (typeof value === "function") continue;
      const name = isGlobal ? key.slice(GLOBAL.length) : key;
      const held = isGlobal ? this.global : this.local[depth];
      const text = inspect(value);
      if ((held[name] ?? "undefined") !== text && line !== undefined) this.session.variableChanged(line, name, text);
      held[name] = text;
    }
  }
}
