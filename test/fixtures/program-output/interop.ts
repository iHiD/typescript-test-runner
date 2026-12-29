import { openSync, readSync, writeSync } from "node:fs";

const calls = openSync(process.env.INTEROP_CALLS!, "w");
const replies = openSync(process.env.INTEROP_REPLIES!, "r");
const byte = Buffer.alloc(1);

function readReply(): string {
  const bytes: number[] = [];
  while (readSync(replies, byte, 0, 1, null) === 1 && byte[0] !== 10) {
    bytes.push(byte[0]);
  }
  return Buffer.from(bytes).toString();
}

function studentLine(): number {
  const frames = new Error().stack?.split("\n") ?? [];
  for (const frame of frames) {
    const match = frame.match(/[\\/]main\.ts:(\d+):\d+\)?$/);
    if (match) return Number(match[1]);
  }
  return 0;
}

export function exec(name: string, ...args: (number | string | boolean)[]): string {
  writeSync(calls, [name, studentLine(), ...args].join("\t") + "\n");

  const reply = readReply();
  const tab = reply.indexOf("\t");
  const status = tab === -1 ? reply : reply.slice(0, tab);
  if (status === "done") process.exit(0);
  if (status !== "ok") process.exit(1);
  return tab === -1 ? "" : reply.slice(tab + 1);
}

exec("program_started");
