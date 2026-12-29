# Copies from the worlds repo

`instrument.mts`, `tracer.mts` and `inspect.mts` are copies of `playground/javascript/instrument.ts`, `tracer.ts` and `inspect.ts` in https://github.com/exercism/worlds, at commit `65b62a9`.
The page uses them to trace JavaScript, and this runner uses them to trace TypeScript once Node has removed the types.
`acorn/` is the copy of Acorn 8.19.2 from the worlds repo's `playground/vendor/acorn`, unchanged, with its licence.

The copies differ from the originals in these ways, so that Node can run them with its type stripping:

- Each import names its file with the extension.
- `instrument.mts` reads the program as a module, and reports no line for an `import`.
- `tracer.mts` imports `Session` from `../pipe.mts`, which sends the events on the calls pipe.
- `tracer.mts` declares its fields in the class body, because Node can't remove a constructor's parameter properties.
- `instrument.mts` also returns its insertions, from which `../source-map.mts` builds the source map.

Formatting is left as in the worlds repo, so that a diff against the originals shows only these changes.
