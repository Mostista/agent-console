#!/usr/bin/env bash
# Usage: ./run.sh LABEL [ENV=VAL ...] -- [claude args...]
# Runs claude headlessly from this dir with a CLEAN environment (no inherited CLAUDE_*/ANTHROPIC_* vars),
# saving the raw stream-json to raw/LABEL.jsonl.
cd "$(dirname "$0")"
mkdir -p raw
label="$1"; shift
extra=()
while [ "$1" != "--" ] && [ $# -gt 0 ]; do extra+=("$1"); shift; done
shift
PROMPT="${PROMPT:-Reply with just: OK}"
MAXT="${MAXT:-1}"
# build clean env: drop CLAUDE*, ANTHROPIC*, AI_AGENT, BAGGAGE etc.
clean=()
while IFS='=' read -r k v; do
  case "$k" in CLAUDE*|ANTHROPIC*|AI_AGENT|BAGGAGE|Claude) ;; *) clean+=("$k=$v");; esac
done < <(env)
env -i "${clean[@]}" "${extra[@]}" \
  claude -p "$PROMPT" --model haiku --max-turns "$MAXT" --output-format stream-json --verbose "$@" \
  > "raw/$label.jsonl" 2> "raw/$label.err" < /dev/null
echo "$label exit=$? lines=$(wc -l < raw/$label.jsonl)"
