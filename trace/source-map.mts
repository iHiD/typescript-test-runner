// Builds a source map from main.ts to the rewritten code, so that with
// --enable-source-maps an error's stack and Node's own report of it give the
// student's columns. Each character of main.ts gets its own mapping, because
// a source map gives the column of the nearest mapping before a place, and
// that column only matches when nothing was inserted between the two. Code
// that was inserted maps to the place it was inserted at.

export type Insertion = { at: number; text: string }

const DIGITS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

function vlq(value: number): string {
  let rest = value < 0 ? (-value << 1) | 1 : value << 1
  let text = ''
  do {
    let digit = rest & 31
    rest >>>= 5
    if (rest > 0) digit |= 32
    text += DIGITS[digit]
  } while (rest > 0)
  return text
}

export function sourceMap(code: string, insertions: Insertion[], source: string, file: string) {
  const lines: string[] = []
  let segments: string[] = []
  // The place in the rewritten code, and the place in main.ts.
  let column = 0
  let line = 0
  let lineStart = 0
  // Each field of a segment is relative to the same field of the one before.
  let lastColumn = 0
  let lastLine = 0
  let lastOriginalColumn = 0

  const segment = (at: number) => {
    const original = at - lineStart
    segments.push(vlq(column - lastColumn) + 'A' + vlq(line - lastLine) + vlq(original - lastOriginalColumn))
    lastColumn = column
    lastLine = line
    lastOriginalColumn = original
  }
  const newLine = () => {
    lines.push(segments.join(','))
    segments = []
    column = 0
    lastColumn = 0
  }
  const copy = (from: number, to: number) => {
    for (let at = from; at < to; at++) {
      if (code[at] === '\n') {
        newLine()
        line += 1
        lineStart = at + 1
      } else {
        segment(at)
        column += 1
      }
    }
  }

  let from = 0
  for (const { at, text } of insertions) {
    copy(from, at)
    from = at
    let start = true
    for (let index = 0; index < text.length; index++) {
      if (text[index] === '\n') {
        newLine()
        start = true
        continue
      }
      if (start) segment(at)
      start = false
      column += 1
    }
  }
  copy(from, code.length)
  newLine()

  return { version: 3, file, sources: [file], sourcesContent: [source], names: [], mappings: lines.join(';') }
}
