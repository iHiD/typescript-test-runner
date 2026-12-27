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
    printf '@launched\ttests.results_per_test\ttests.task_ids\tprograms.stdout\tprograms.stdout_per_line\n' >&9
fi

stdout_per_line="$(cd "$(dirname "$0")/.." && pwd)/stdout/stdout-per-line.mjs"

cd "$1" || exit 1

# Node runs TypeScript itself, by removing the types as it loads each file.
# stdout/stdout-per-line.mjs sends each print to the caller with its line.
exec node --import "${stdout_per_line}" main.ts
