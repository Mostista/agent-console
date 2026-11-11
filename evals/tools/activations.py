"""How often each console mechanism fired, per run folder, counted from the stored transcripts.

usage: python evals/tools/activations.py <run folder name> [<run folder name> ...]   (names under evals/.runs/)
Counts transcript items (messages and tool results) whose text carries the mechanism's marker. One line per folder, then a total.
"""
import glob
import io
import json
import os
import sys

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '.runs')

# mechanism -> substrings (lower case), any of which marks one activation
MARKERS = {
    'gate ran (report)': [' exit 0', ' exit 1', ' timed out after'],  # only counted when the text also starts a line with "gate: " (see GATE_PREFIX)
    'gate bounce': ['[console] gate failed:'],
    'ownership refusal': ['is owned by another worker or your parent'],
    'stall nudge': ['[console] stalled: restate'],
    'claim nudge': ['is still working: do not tell the user it is done'],
    'finish waits': ['waiting: '],
    'finish refused': ['error: you cannot finish yet'],
    'finish nudge': ['[console] your turn ended without finish'],
    'idle-team nudge': ['all workers have reported and nothing is open'],
    'typed-report bounce': ['your report has no verified section'],
    'vacuous/broken check': ['[console] vacuous check', '[console] broken check'],
    'evidence bounce': ['your report has no evidence for done-when'],
    'spawn refused': ['this call started nobody', 'cap reached'],
}

GATE_PREFIX = 'gate: '


def main(argv):
    if not argv:
        print(__doc__)
        return 1
    sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')
    total = {k: 0 for k in MARKERS}
    runs_total = 0
    spawns_total = 0
    for stamp in argv:
        counts = {k: 0 for k in MARKERS}
        runs = 0
        spawns = 0
        for run_dir in glob.glob(os.path.join(ROOT, stamp, '*', '*-*')):
            if not os.path.isdir(os.path.join(run_dir, 'transcripts')):
                continue
            runs += 1
            for f in glob.glob(os.path.join(run_dir, 'transcripts', '*.json')):
                with open(f, encoding='utf-8') as fh:
                    data = json.load(fh)
                items = data['items'] if isinstance(data, dict) else data
                for i in items:
                    if i.get('kind') == 'tool_call' and str(i.get('name', '')).endswith('__spawn'):
                        spawns += 1
                    if i.get('kind') not in ('user_message', 'tool_result'):
                        continue
                    text = str(i.get('text') or i.get('preview') or '').lower()
                    for k, needles in MARKERS.items():
                        if k == 'gate ran (report)' and GATE_PREFIX not in text:
                            continue
                        if any(n in text for n in needles):
                            counts[k] += 1
        fired = ', '.join(f'{k} {v}' for k, v in counts.items() if v) or 'nothing fired'
        print(f'{stamp}: {runs} runs, {spawns} spawn calls: {fired}')
        runs_total += runs
        spawns_total += spawns
        for k, v in counts.items():
            total[k] += v
    print(f'\nTOTAL over {runs_total} runs, {spawns_total} spawn calls:')
    for k, v in total.items():
        print(f'  {k:24} {v}')
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
