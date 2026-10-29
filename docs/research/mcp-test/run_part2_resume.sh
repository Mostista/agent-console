#!/usr/bin/env bash
# PART 2.5: resume / fork of the CALL_on session (run run_part2_call.sh first). Same lean flags so the cache prefix matches.
cd "$(dirname "$0")"; source lean.sh
SID=$(node -e 'const l=require("fs").readFileSync("raw/CALL_on.jsonl","utf8").split("\n").filter(Boolean).map(JSON.parse);console.log(l.find(e=>e.type==="result").session_id)')
export PROMPT="Reply with just: OK" MAXT=1
./run.sh FORK "${LEAN_ENV[@]}" -- "${LEAN_ARGS[@]}" --resume "$SID" --fork-session
./run.sh RESUME "${LEAN_ENV[@]}" -- "${LEAN_ARGS[@]}" --resume "$SID"
