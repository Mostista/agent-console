#!/usr/bin/env bash
# source me: defines cc() that runs claude with a clean env
cc() {
  local clean=()
  while IFS='=' read -r k v; do
    case "$k" in CLAUDE*|ANTHROPIC*|AI_AGENT|BAGGAGE|Claude) ;; *) clean+=("$k=$v");; esac
  done < <(env)
  env -i "${clean[@]}" "$@"
}
