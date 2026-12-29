#!/usr/bin/env bash

# Synopsis:
# Runs a student's program once.
# The program talks to its caller over two named pipes.
# The caller sets INTEROP_CALLS and INTEROP_REPLIES to the pipes' paths
# before it starts this script, and the program's library uses them.

# Arguments:
# $1: path to the folder that holds main.ts

# Output:
# The program's own output, error output and exit code.
# The program also sends "line_started" for each line of main.ts that it runs,
# and "variable_changed" for each variable a line changes, on the calls pipe.

# Example:
# INTEROP_CALLS=/tmp/calls INTEROP_REPLIES=/tmp/replies ./bin/run-program.sh path/to/folder/

if [ -z "$1" ]; then
  echo "Requires 1 argument:"
  echo "1: path to the folder that holds main.ts"
  echo ""
  echo "Usage:"
  echo "  run-program.sh path/to/folder/"
  exit 1
fi

# The program inherits this open end of the calls pipe, so a caller that reads
# the pipe until it closes also reads the program's calls.
if [ -n "${INTEROP_CALLS:-}" ]; then
    exec 9> "${INTEROP_CALLS}"
    printf '@launched\ttests.results_per_test\ttests.task_ids\tprograms.stdout\tprograms.executed_lines\tprograms.stdout_per_line\tprograms.structured_errors\n' >&9
fi

trace="$(cd "$(dirname "$0")/.." && pwd)/trace/register.mts"
stdout_per_line="$(cd "$(dirname "$0")/.." && pwd)/stdout/stdout-per-line.mjs"
errors="$(cd "$(dirname "$0")/.." && pwd)/errors/register.mts"

cd "$1" || exit 1

# Node runs TypeScript itself, by removing the types as it loads each file.
# The trace rewrites main.ts as Node loads it, so that it reports each line it
# runs (see docs/programs/executed_lines.md). The trace calls Node's
# stripTypeScriptTypes, and Node would print a warning to the student that it
# is experimental, so experimental warnings are turned off.
# stdout/stdout-per-line.mjs sends each print to the caller with its line, and
# errors/register.mts sends an error that stops the program. trace/register.mts
# gives main.ts a source map, so an error's columns are the student's.
exec node --disable-warning=ExperimentalWarning --enable-source-maps --import "${stdout_per_line}" --import "${errors}" --import "${trace}" main.ts
