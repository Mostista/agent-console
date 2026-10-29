#!/usr/bin/env bash
# PART 2.1: real tool call in the lean config, tool search on vs off
cd "$(dirname "$0")"; source lean.sh
export PROMPT="Call the set_milestones tool once with milestones ['a','b'], then reply DONE." MAXT=3
rm -f raw/calls.log
./run.sh CALL_on "${LEAN_ENV[@]}" -- "${LEAN_ARGS[@]}"
./run.sh CALL_off "${LEAN_ENV[@]}" ENABLE_TOOL_SEARCH=false -- "${LEAN_ARGS[@]}"
cat raw/calls.log
