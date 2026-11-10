"""Per scenario and arm: runs, check steps passed, workers, finish calls, USD and tokens per run.

usage: python evals/tools/armtable.py <arm>=<run folder name> [<arm>=<run folder name> ...]
  e.g. python evals/tools/armtable.py base=20261110-153826 base=20261110-154721 solo=20261110-155316
The same arm name may be given for several folders; their runs are pooled. Reads tokens.json, and per run outcome.json and run.json.
"""
import json
import os
import statistics as st
import sys

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '.runs')


def load(path):
    with open(path, encoding='utf-8') as f:
        return json.load(f)


def main(argv):
    if not argv:
        print(__doc__)
        return 1
    data = {}
    arm_order = []
    scenario_order = []
    for spec in argv:
        arm, _, stamp = spec.partition('=')
        if arm not in arm_order:
            arm_order.append(arm)
        root = os.path.join(ROOT, stamp)
        for r in load(os.path.join(root, 'tokens.json'))['runs']:
            run_dir = os.path.join(root, *r['dir'].replace('\\', '/').split('/'))
            outcome_file = os.path.join(run_dir, 'outcome.json')
            outcome = load(outcome_file) if os.path.exists(outcome_file) else {}
            hard = [s for s in outcome.get('steps', []) if not s.get('soft')]
            run = load(os.path.join(run_dir, 'run.json'))
            criteria = ((run.get('score') or {}).get('criteria')) or []
            finish = next((c for c in criteria if c.get('id') == 'finish'), None)
            total = r['total']
            if r['scenario'] not in scenario_order:
                scenario_order.append(r['scenario'])
            data.setdefault((r['scenario'], arm), []).append({
                'usd': total.get('usd', 0),
                'tokens': sum((total.get('usage') or {}).get(k, 0) for k in ('input', 'cacheWrite', 'cacheRead', 'output')),
                'steps_ok': sum(1 for s in hard if s['ok']),
                'steps': len(hard),
                'workers': len(run.get('workers') or []),
                'finish': None if finish is None else bool(finish.get('ok')),
                'total_keys': sorted((total.get('usage') or {}).keys()),
            })
    print('| scenario | arm | runs | steps ok | workers/run | finish called | USD/run | tokens/run |')
    print('|---|---|---|---|---|---|---|---|')
    for sc in scenario_order:
        for arm in arm_order:
            v = data.get((sc, arm))
            if not v:
                continue
            fin = [x['finish'] for x in v if x['finish'] is not None]
            fin_text = f"{sum(1 for f in fin if f)}/{len(fin)}" if fin else '-'
            print(f"| {sc} | {arm} | {len(v)} | {sum(x['steps_ok'] for x in v)}/{sum(x['steps'] for x in v)} | {st.mean(x['workers'] for x in v):.1f} | {fin_text} | ${st.mean(x['usd'] for x in v):.3f} | {st.mean(x['tokens'] for x in v) / 1000:.0f}k |")
    any_run = next(iter(data.values()))[0]
    print(f"\n(token fields read: {', '.join(any_run['total_keys'])})")
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
