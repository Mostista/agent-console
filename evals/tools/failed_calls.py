"""List every failed tool call (tool_result with is_error) in the CLI logs of one or more run folders.

  python evals/tools/failed_calls.py evals/.runs/<folder> [more folders]

One line per failed call: transcript, tool, the length of the command or file content, whether the command was rewritten by the
long-command hook (starts with `source '`), and the first 200 characters of the error.
"""
import glob
import json
import os
import sys


def calls(path):
    uses = {}
    for line in open(path, encoding='utf8', errors='replace'):
        try:
            e = json.loads(line)
        except Exception:
            continue
        msg = e.get('message')
        content = msg.get('content') if isinstance(msg, dict) else None
        if not isinstance(content, list):
            continue
        for c in content:
            if not isinstance(c, dict):
                continue
            if c.get('type') == 'tool_use':
                uses[c.get('id')] = c
            elif c.get('type') == 'tool_result' and c.get('is_error'):
                body = c.get('content')
                text = body if isinstance(body, str) else ' '.join(x.get('text', '') for x in body if isinstance(x, dict)) if isinstance(body, list) else ''
                yield uses.get(c.get('tool_use_id')), text


for folder in sys.argv[1:]:
    print('#', folder)
    for f in sorted(glob.glob(os.path.join(folder, '**', 'transcripts', '*.cli.jsonl'), recursive=True)):
        for use, text in calls(f):
            inp = (use or {}).get('input', {}) or {}
            cmd = inp.get('command') or inp.get('content') or inp.get('new_string') or ''
            name = (use or {}).get('name', '?')
            head = cmd[:60].replace('\n', ' ')
            print(f"{os.path.basename(f):44} {name:8} len={len(cmd):6} quotes={cmd.count(chr(39)):4} | {head!r} | {text[:200].replace(chr(10), ' ')!r}")
