#!/usr/bin/env node
// PostToolUse hook (matcher "mcp__console__finish"): the agent's `finish` call was accepted, so end its turn right here.
// Without it the CLI makes one more API call (re-reading the whole context, about 11k cached tokens) only to get a closing
// line nobody needs: the completion report already carries the outcome. Returning `continue: false` stops the loop
// before that call. A refused `finish` ("error: ...") is left alone so the agent can fix it and try again.
// Settings: {"hooks":{"PostToolUse":[{"matcher":"mcp__console__finish","hooks":[{"type":"command","command":"node \"<dir>/finish-stop-hook.mjs\""}]}]}}
let raw = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => (raw += d));
process.stdin.on('end', () => {
  try {
    main(JSON.parse(raw));
  } catch {
    /* never get in the way of the tool call: on any doubt the agent just writes its closing line as before */
  }
});

/** The text of an MCP tool response, whatever shape the CLI hands over (string, content blocks, or an object around them). */
function responseText(response) {
  if (typeof response === 'string') return response;
  if (Array.isArray(response)) return response.map(responseText).join('\n');
  if (response && typeof response === 'object') {
    if (typeof response.text === 'string') return response.text;
    if (response.content !== undefined) return responseText(response.content);
  }
  return '';
}

function main(input) {
  if (input.tool_name !== 'mcp__console__finish') return;
  // An accepted finish replies "ok: you are finished. ..." (after "Marked N open board items done. " when it closed some).
  const text = responseText(input.tool_response).trim();
  if (!/(^|\. )ok: you are finished\./.test(text)) return;
  process.stdout.write(JSON.stringify({ continue: false, stopReason: 'finished: the completion report has the outcome' }));
}
