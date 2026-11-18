#!/usr/bin/env node
// PostToolUse hook (matcher "mcp__console__deliver"): the agent's `deliver` call was accepted, so end its turn right here.
// Without it the CLI makes one more API call (re-reading the whole context, about 11k cached tokens) only to get a closing
// line nobody needs: the report already carries the outcome. Returning `continue: false` stops the loop before that call.
// The agent stays on: only this turn ends. A refused `deliver` ("error: ...") is left alone so the agent can fix it and try again.
// Settings: {"hooks":{"PostToolUse":[{"matcher":"mcp__console__deliver","hooks":[{"type":"command","command":"node \"<dir>/deliver-stop-hook.mjs\""}]}]}}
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
  if (input.tool_name !== 'mcp__console__deliver') return;
  // An accepted delivery replies "ok: delivered. ..." (after "Marked N open board items done. " when it closed some).
  const text = responseText(input.tool_response).trim();
  if (!/(^|\. )ok: delivered\./.test(text)) return;
  process.stdout.write(JSON.stringify({ continue: false, stopReason: 'delivered: the report has the outcome' }));
}
