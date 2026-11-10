"""Print console refusals and finish replies in the orchestrator transcript(s) of a run folder (or every run of an arm folder)."""
import glob
import json
import os
import sys

pats = sys.argv[2:] or ['error:', 'waiting:', 'you cannot finish', 'bounced', 'Verified']
for f in sorted(glob.glob(os.path.join(sys.argv[1], '**', 'transcripts', '*.cli.jsonl'), recursive=True)):
    name = os.path.basename(f)
    if '-' not in name.replace('.cli.jsonl', '') or name.split('-')[0] not in ('fixit', 'kanban', 'team', 'bugfix', 'revisit', 'team'):
        pass
    hits = []
    for line in open(f, encoding='utf8', errors='replace'):
        try:
            e = json.loads(line)
        except Exception:
            continue
        msg = e.get('message', {})
        content = msg.get('content') if isinstance(msg, dict) else None
        if not isinstance(content, list):
            continue
        for c in content:
            if c.get('type') != 'tool_result':
                continue
            body = c.get('content')
            text = body if isinstance(body, str) else ' '.join(x.get('text', '') for x in body if isinstance(x, dict)) if isinstance(body, list) else ''
            if any(p in text for p in pats):
                hits.append(text[:220].replace('\n', ' '))
    if hits:
        print('==', os.path.relpath(f, sys.argv[1]))
        for h in hits:
            print('   ', h)
