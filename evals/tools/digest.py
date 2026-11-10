"""Digest of finished arms: for each .tmp/ab/<arm>.log, find its run folder and print the overview row, failures, per-run lines and the cost row."""
import os
import re
import sys

ROOT = r'C:\agent-console'
for a in sys.argv[1:]:
    path = os.path.join(ROOT, '.tmp', 'ab', a + '.log')
    if not os.path.exists(path):
        print('==', a, 'no log')
        continue
    log = open(path, encoding='utf8', errors='replace').read()
    m = re.search(r'results: (.*?)[\\/]results\.json', log)
    if not m:
        last = [l for l in log.splitlines() if l.startswith('[eval')]
        print('==', a, 'not finished;', last[-1][:120] if last else '(no eval lines)')
        continue
    d = m.group(1)
    print('==', a, '->', os.path.basename(d))
    summ = open(os.path.join(d, 'summary.md'), encoding='utf8', errors='replace').read()
    sec = summ.split('### overview')[1] if '### overview' in summ else ''
    for line in sec.splitlines():
        if line.startswith('| ') and not line.startswith('| scenario') and not line.startswith('| ---') and not line.startswith('| ALL'):
            print('  overview:', line)
            break
    fails = summ.split('## Failures')[1].split('## All runs')[0] if '## Failures' in summ else ''
    for line in fails.splitlines():
        if line.strip() and not line.startswith('## ') and line.strip() != 'None.':
            print('  ', line[:160])
    runs = summ.split('## All runs')[1] if '## All runs' in summ else ''
    seen = set()
    for line in runs.splitlines():
        if line.startswith('- ') and line not in seen:
            seen.add(line)
            print('  ', re.sub(r', 0 question\(s\).*?prompt\(s\),', ',', line)[:170])
    tok = os.path.join(d, 'tokens.md')
    if os.path.exists(tok):
        for line in open(tok, encoding='utf8', errors='replace').read().splitlines():
            if re.match(r'^\| (opus|sonnet) \| (kanban|bugfix|fixit|team|team-shared) ', line):
                print('  cost:', line)
                break
    # quality signals row
    q = summ.split('### quality signals')[1] if '### quality signals' in summ else ''
    for line in q.splitlines():
        if line.startswith('| ') and not line.startswith('| scenario') and not line.startswith('| ---'):
            print('  quality:', line)
            break
