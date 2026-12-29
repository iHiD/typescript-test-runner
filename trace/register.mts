// Node loads this file before the student's program, when bin/run-program.sh
// passes it to --import. It rewrites main.ts as Node loads it, so that the
// program reports each line it runs and each variable a line changes.

import { registerHooks, stripTypeScriptTypes } from 'node:module'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Session } from './pipe.mts'
import { HOOK, instrument } from './worlds/instrument.mts'
import { Tracer } from './worlds/tracer.mts'
import { sourceMap } from './source-map.mts'

const calls = process.env.INTEROP_CALLS
const main = process.argv[1] && pathToFileURL(resolve(process.argv[1])).href

if (calls && main) {
  // The caller stops a program that runs too long, so the tracer never does.
  Object.assign(globalThis, { [HOOK]: new Tracer(new Session(calls), Infinity) })

  registerHooks({
    load(url, context, nextLoad) {
      const loaded = nextLoad(url, context)
      if (url !== main) return loaded

      // Node replaces each type with spaces, so every line and column stays
      // where it was. Acorn can then read the code as JavaScript.
      let code: string
      try {
        code = stripTypeScriptTypes(String(loaded.source), { mode: 'strip' })
      } catch {
        // Node raises the same error when it loads the program itself.
        return loaded
      }
      const instrumented = instrument(code)
      if ('problem' in instrumented) return loaded
      // bin/run-program.sh turns on source maps, so errors give main.ts's columns.
      const map = sourceMap(code, instrumented.insertions, String(loaded.source), url)
      const comment = `\n//# sourceMappingURL=data:application/json;base64,${Buffer.from(JSON.stringify(map)).toString('base64')}\n`
      return { format: 'module', source: instrumented.code + comment, shortCircuit: true }
    },
  })
}
