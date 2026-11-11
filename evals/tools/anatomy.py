"""Cost anatomy of team runs: USD per run split by role and price bucket.

Usage: PYTHONUTF8=1 python evals/tools/anatomy.py <folder> [<folder> ...] [--solo <folder>]

<folder> is a stored eval folder under evals/.runs (name or path). Reads only <folder>/tokens.json.
Scenarios without workers (no agent with role 'subagent') are skipped.

Prices: solved from the data, per (model, role): a least-squares fit of each agent's `usd` (= the CLI's costUsd) on its
cache write, cache read and output tokens, with the uncached-input price fixed at the tokens.ts list price (agents have only
tens of uncached tokens, too few to fit). The fit is per role because workers and orchestrators are billed different cache
write prices (Sonnet: workers 2.5, orchestrators 4 per million: 5-minute vs 1-hour cache writes); the tokens.ts list
(LIST_PRICES, 4 for Sonnet) is right for orchestrators only. Fitted prices and residuals are printed. Each agent's `usd`
is then split over the four buckets in proportion to fitted price x tokens (scaled to `usd`, the scale is ~1).

Orchestrator phases come from the tokens.ts partition prefix + work + consoleTurns + tiny = usd
(consoleSolo is a subset of consoleTurns and is not added again).

--solo <folder>: the one-agent reference (multi-N scenarios) for the per-app cut.

Lever comparison (arms run side by side against a baseline):
  PYTHONUTF8=1 python evals/tools/anatomy.py --compare base=<folder>[,<folder>...] <arm>=<folder>[,...] [<arm2>=...]
prints, per scenario present in base and in every arm, one table of per-run means (base, each arm, delta %), ranges and
run counts for USD and tokens, a ranges-overlap line for USD per run, and an ALL table (equal weight per scenario).
The transcript metrics (computed per run from <run dir>/transcripts/<agent>.json and .cli.jsonl) are:
  failed_call_output   output tokens of worker API calls (cli.jsonl assistant messages, deduped by message.id) whose every
                       tool_use failed (cli.jsonl tool_result is_error true, or .json tool_result ok false); also the count,
                       and the subset that is a Bash command with a heredoc (`<<`) longer than 3,000 characters
  report_chars         characters of each worker's last assistant_text before its last turn_end, mean per worker
  orch_turns           turn_end items of the orchestrator; orch_wakes_by_report / _by_console: turns whose first
                       user_message starts with "[result from" / "[console]"
  orch_recheck_calls   orchestrator Read/Grep/Glob/Bash calls after the first "[result from" message
  brief_chars          chars of task+goal+given+done+check+owns of each orchestrator spawn call, mean per spawn;
                       spawn_output_tokens: output tokens of orchestrator API calls that contain a spawn tool use
  worker_setup_calls   worker Bash calls that install or look for tooling (npm i, playwright, chrome, ...)
"""
import json
import os
import re
import sys
from collections import defaultdict

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '.runs')
KEYS = ['input', 'cacheWrite', 'cacheRead', 'output']
KEYNAME = {'input': 'uncached in', 'cacheWrite': 'cache write', 'cacheRead': 'cache read', 'output': 'output'}
# evals/subagents/tokens.ts LIST_PRICES, USD per million tokens
LIST = {
    'claude-haiku-5-5': [5, 10, 0.5, 25],
    'claude-sonnet-5-5': [2, 4, 0.2, 10],
    'claude-opus-5-5': [4, 8, 0.2, 20],
    'claude-fable-5-1': [10, 12.5, 0.25, 50],
}


def load(folder):
    p = folder if os.path.isdir(folder) else os.path.join(ROOT, folder)
    with open(os.path.join(p, 'tokens.json'), encoding='utf-8') as f:
        return json.load(f)


PRICES = {}  # (model, role) -> [in, cw, cr, out], filled by fit_prices


def price(agent):
    return PRICES.get((agent['model'], agent['role'])) or LIST.get(agent['model'], LIST['claude-sonnet-5-5'])


def list_usd(agent, u):
    p = price(agent)
    return sum(u[k] * p[i] for i, k in enumerate(KEYS)) / 1e6


def split(agent, u):
    """USD of usage u (part of this agent) by bucket, scaled to the agent's usd."""
    lst = list_usd(agent, agent['usage'])
    scale = agent['usd'] / lst if lst > 0 else 1.0
    p = price(agent)
    return {k: u[k] * p[i] / 1e6 * scale for i, k in enumerate(KEYS)}


def fit_prices(datasets):
    """Fit (model, role) prices; returns printable lines."""
    rows = defaultdict(list)
    for d in datasets:
        for run in d['runs']:
            for a in run['agents']:
                rows[(a['model'], a['role'])].append(a)
    lines = []
    for (m, role), agents in sorted(rows.items()):
        pin = LIST.get(m, LIST['claude-sonnet-5-5'])[0]
        R = [([a['usage'][kk] / 1e6 for kk in KEYS[1:]] + [0.0], a['usd'] - a['usage']['input'] * pin / 1e6) for a in agents]
        x = solve3(R)
        if x is None:
            continue
        PRICES[(m, role)] = [pin] + x
        resid = max(abs(sum(a[i] * x[i] for i in range(3)) - b) for a, b in R)
        lst = LIST.get(m)
        lres = max(abs(sum(a['usage'][kk] * lst[i] for i, kk in enumerate(KEYS)) / 1e6 - a['usd']) for a in agents) if lst else float('nan')
        lines.append(f'- {m}, role {role} ({len(agents)} agents): fitted {" / ".join(f"{v:.3f}" for v in PRICES[(m, role)])}, '
                     f'largest |fit - usd| ${resid:.1e}; tokens.ts list {" / ".join(str(v) for v in lst or [])}, largest |list - usd| ${lres:.1e}')
    return lines


def solve3(rows):
    n = 3
    M = [[0.0] * (n + 1) for _ in range(n)]
    for a, b in rows:
        for i in range(n):
            for j in range(n):
                M[i][j] += a[i] * a[j]
            M[i][n] += a[i] * b
    for c in range(n):
        if abs(M[c][c]) < 1e-18:
            return None
        for r in range(n):
            if r != c:
                f = M[r][c] / M[c][c]
                for j in range(c, n + 1):
                    M[r][j] -= f * M[c][j]
    return [M[i][n] / M[i][i] for i in range(n)]


def usd(x):
    return f'${x:.4f}'


def pct(x, t):
    return f'{100 * x / t:.1f}%' if t else '-'


def k(x):
    return f'{x / 1000:.1f}k' if abs(x) >= 1000 else f'{x:.0f}'


def run_anatomy(run):
    """Per-run line items: {(role, phase, bucket): usd} plus stats."""
    items = defaultdict(float)
    st = defaultdict(float)
    workers = [a for a in run['agents'] if a['role'] == 'subagent']
    orchs = [a for a in run['agents'] if a['role'] == 'orchestrator']
    other = [a for a in run['agents'] if a['role'] not in ('subagent', 'orchestrator')]
    for a in run['agents']:
        role = 'orchestrator' if a['role'] == 'orchestrator' else 'workers' if a['role'] == 'subagent' else a['role']
        phases = {'prefix': a['prefix']['usage'], 'work': a['work']['usage'], 'console+tiny': a['consoleTurns']['usage']}
        tiny = {kk: sum(b['usage'][kk] for b in a['tiny'].values()) for kk in KEYS}
        phases['console+tiny'] = {kk: phases['console+tiny'][kk] + tiny[kk] for kk in KEYS}
        for ph, u in phases.items():
            for b, v in split(a, u).items():
                items[(role, ph, b)] += v
        st[role + '_usd'] += a['usd']
    st['workers'] = len(workers)
    st['other_agents'] = len(other)
    st['worker_turns'] = sum(a['apiTurns'] for a in workers)
    st['worker_out'] = sum(a['usage']['output'] for a in workers)
    st['worker_fc_write'] = sum(a['firstCall']['cacheWrite'] for a in workers)
    st['worker_fc_read'] = sum(a['firstCall']['cacheRead'] for a in workers)
    st['worker_wake_write'] = sum(a['wakeTurnTokens'] for a in workers)
    st['orch_turns'] = sum(a['apiTurns'] for a in orchs)
    st['orch_out'] = sum(a['usage']['output'] for a in orchs)
    st['orch_wake_write'] = sum(a['wakeTurnTokens'] for a in orchs)
    st['orch_console_usd'] = sum(a['consoleTurns']['usd'] for a in orchs)
    st['orch_consoleSolo_usd'] = sum(a['consoleSolo']['usd'] for a in orchs)
    st['orch_tiny_usd'] = sum(b['usd'] for a in orchs for b in a['tiny'].values())
    st['orch_console_turns'] = sum(a['consoleTurns']['turns'] for a in orchs) + sum(b['turns'] for a in orchs for b in a['tiny'].values())
    st['usd'] = run['total']['usd']
    st['agents_usd'] = sum(a['usd'] for a in run['agents'])
    st['items_usd'] = sum(items.values())
    st['pass'] = 1.0 if run.get('pass') else 0.0
    return items, st


def collapse(items, level):
    out = defaultdict(float)
    for (role, ph, b), v in items.items():
        key = (role, b) if level == 'bucket' else (role, ph, b)
        out[key] += v
    return out


def print_group(name, runs):
    n = len(runs)
    items = defaultdict(float)
    st = defaultdict(float)
    for it, s in runs:
        for kk, v in it.items():
            items[kk] += v / n
        for kk, v in s.items():
            st[kk] += v / n
    total = st['usd']
    print(f'\n### {name} ({n} runs, pass {st["pass"] * n:.0f}/{n}, USD per run {usd(total)})\n')
    print('| role | uncached in | cache write | cache read | output | role total |')
    print('|---|---|---|---|---|---|')
    by = collapse(items, 'bucket')
    roles = sorted({r for r, _ in by}, key=lambda r: (r != 'orchestrator', r))
    for r in roles:
        cells = [f'{usd(by[(r, b)])} ({pct(by[(r, b)], total)})' for b in KEYS]
        rt = sum(by[(r, b)] for b in KEYS)
        print(f'| {r} | ' + ' | '.join(cells) + f' | {usd(rt)} ({pct(rt, total)}) |')
    cells = [f'{usd(sum(by[(r, b)] for r in roles))} ({pct(sum(by[(r, b)] for r in roles), total)})' for b in KEYS]
    print('| all | ' + ' | '.join(cells) + f' | {usd(total)} (100%) |')
    w = st['workers'] or 1
    print('\n| workers/run | API turns/worker | orch API turns | output tok/worker | orch output tok | worker 1st-call c.write | worker 1st-call c.read | orch console+solo+tiny USD | orch console+tiny USD (no double count) | orch console+tiny turns | orch cold-wake c.write tok |')
    print('|---|---|---|---|---|---|---|---|---|---|---|')
    print(f'| {st["workers"]:.2f} | {st["worker_turns"] / w:.1f} | {st["orch_turns"]:.1f} | {k(st["worker_out"] / w)} | {k(st["orch_out"])} | '
          f'{k(st["worker_fc_write"] / w)} | {k(st["worker_fc_read"] / w)} | '
          f'{usd(st["orch_console_usd"] + st["orch_consoleSolo_usd"] + st["orch_tiny_usd"])} | '
          f'{usd(st["orch_console_usd"] + st["orch_tiny_usd"])} ({pct(st["orch_console_usd"] + st["orch_tiny_usd"], total)}) | '
          f'{st["orch_console_turns"]:.1f} | {k(st["orch_wake_write"])} |')
    return items, st


def top_items(name, items, total, nshow=8):
    fine = collapse(items, 'phase')
    print(f'\n#### Largest line items, {name} (USD per run {usd(total)})\n')
    print('| # | line item | USD/run | share | run cost if halved |')
    print('|---|---|---|---|---|')
    for i, ((r, ph, b), v) in enumerate(sorted(fine.items(), key=lambda x: -x[1])[:nshow], 1):
        print(f'| {i} | {r} {KEYNAME[b]} ({ph}) | {usd(v)} | {pct(v, total)} | {usd(total - v / 2)} |')


def run_path(folder):
    return folder if os.path.isdir(folder) else os.path.join(ROOT, folder)


def read_json(p):
    try:
        with open(p, encoding='utf-8') as f:
            return json.load(f)
    except (OSError, ValueError):
        return None


def read_cli(p):
    """API calls of one agent from its cli.jsonl: {message.id: {'out', 'uses': [(id, name, input)]}} (ordered),
    plus {tool_use_id: is_error}."""
    calls = {}
    errs = {}
    final = {}  # message.id -> output_tokens of its message_delta (the `assistant` events carry the partial count at start)
    cur = None
    try:
        f = open(p, encoding='utf-8')
    except OSError:
        return None, None
    with f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            try:
                e = json.loads(line)
            except ValueError:
                continue
            msg = e.get('message') if isinstance(e.get('message'), dict) else None
            if e.get('type') == 'stream_event' and isinstance(e.get('event'), dict):
                ev = e['event']
                if ev.get('type') == 'message_start':
                    cur = (ev.get('message') or {}).get('id')
                elif ev.get('type') == 'message_delta' and cur and isinstance(ev.get('usage'), dict):
                    final[cur] = ev['usage'].get('output_tokens') or 0
            elif e.get('type') == 'assistant' and msg and msg.get('id'):
                c = calls.setdefault(msg['id'], {'out': 0, 'uses': []})
                c['out'] = max(c['out'], (msg.get('usage') or {}).get('output_tokens') or 0)
                for b in msg.get('content') or []:
                    if isinstance(b, dict) and b.get('type') == 'tool_use' and b.get('id') not in {u[0] for u in c['uses']}:
                        c['uses'].append((b.get('id'), b.get('name') or '', b.get('input') or {}))
            elif e.get('type') == 'user' and msg and isinstance(msg.get('content'), list):
                for b in msg['content']:
                    if isinstance(b, dict) and b.get('type') == 'tool_result':
                        errs[b.get('tool_use_id')] = bool(b.get('is_error'))
    for mid, c in calls.items():
        if mid in final:
            c['out'] = final[mid]
    return calls, errs


def is_spawn(name):
    return name == 'spawn' or name.endswith('__spawn')


SETUP_RE = re.compile(r'npm i\b|npm install|npx playwright|pip install|playwright install|where chrome|which chrome|chrome\.exe|chromium', re.I)
RECHECK_TOOLS = {'Read', 'Grep', 'Glob', 'Bash'}
BRIEF_FIELDS = ['task', 'goal', 'given', 'done', 'check', 'owns']


def field_chars(v):
    if isinstance(v, str):
        return len(v)
    if isinstance(v, list):
        return len(', '.join(str(x) for x in v))
    return 0


def run_metrics(folder, run):
    """Per-run metrics for --compare: tokens.json numbers plus transcript-derived lever metrics."""
    rdir = os.path.join(run_path(folder), run['dir'])
    tdir = os.path.join(rdir, 'transcripts')
    workers = [a for a in run['agents'] if a['role'] == 'subagent']
    orchs = [a for a in run['agents'] if a['role'] == 'orchestrator']
    m = {}
    m['usd'] = run['total']['usd']
    m['tokens'] = sum(run['total']['usage'][kk] for kk in KEYS)
    out = read_json(os.path.join(rdir, 'outcome.json')) or {}
    steps = out.get('steps') or []
    m['steps_ok'] = sum(1 for s in steps if s.get('ok'))
    m['steps_total'] = len(steps)
    m['workers'] = len(workers)
    m['worker_out'] = sum(a['usage']['output'] for a in workers)
    m['worker_usd'] = sum(a['usd'] for a in workers)
    m['orch_usd'] = sum(a['usd'] for a in orchs)

    # worker transcripts
    fco = fcn = fho = fhn = setup = cli_out = 0
    reports = []
    for a in workers:
        calls, errs = read_cli(os.path.join(tdir, a['name'] + '.cli.jsonl'))
        tj = read_json(os.path.join(tdir, a['name'] + '.json')) or {}
        items = tj.get('items') or []
        okmap = {it.get('toolUseId'): it.get('ok') for it in items if it.get('kind') == 'tool_result'}
        if calls is not None:
            cli_out += sum(c['out'] for c in calls.values())
            for c in calls.values():
                if not c['uses']:
                    continue
                failed = [errs.get(uid) is True or okmap.get(uid) is False for uid, _, _ in c['uses']]
                if all(failed):
                    fco += c['out']
                    fcn += 1
                    if any(n == 'Bash' and '<<' in str(inp.get('command', '')) and len(str(inp.get('command', ''))) > 3000
                           for _, n, inp in c['uses']):
                        fho += c['out']
                        fhn += 1
        for it in items:
            if it.get('kind') == 'tool_call' and it.get('name') == 'Bash' and SETUP_RE.search(str((it.get('input') or {}).get('command', ''))):
                setup += 1
        last_end = max((i for i, it in enumerate(items) if it.get('kind') == 'turn_end'), default=None)
        if last_end is not None:
            txt = [it.get('text') or '' for it in items[:last_end] if it.get('kind') == 'assistant_text']
            if txt:
                reports.append(len(txt[-1]))
    m['cli_worker_out'] = cli_out
    m['failed_call_output'] = fco
    m['failed_calls'] = fcn
    m['failed_heredoc_output'] = fho
    m['failed_heredoc_calls'] = fhn
    m['failed_share'] = fco / m['worker_out'] if m['worker_out'] else 0.0
    m['report_chars'] = sum(reports) / len(reports) if reports else None
    m['worker_setup_calls'] = setup

    # orchestrator transcript
    turns = by_rep = by_con = recheck = 0
    briefs = []
    spawn_out = 0
    for a in orchs:
        tj = read_json(os.path.join(tdir, a['name'] + '.json')) or {}
        items = tj.get('items') or []
        first = None  # first user_message of the current turn
        seen_result = False
        for it in items:
            kd = it.get('kind')
            if kd == 'user_message':
                t = it.get('text') or ''
                if first is None:
                    first = t
                if t.startswith('[result from'):
                    seen_result = True
            elif kd == 'turn_end':
                turns += 1
                if first is not None and first.startswith('[result from'):
                    by_rep += 1
                elif first is not None and first.startswith('[console]'):
                    by_con += 1
                first = None
            elif kd == 'tool_call':
                if seen_result and it.get('name') in RECHECK_TOOLS:
                    recheck += 1
                if is_spawn(it.get('name') or ''):
                    inp = it.get('input') or {}
                    briefs.append(sum(field_chars(inp.get(f)) for f in BRIEF_FIELDS))
        calls, _ = read_cli(os.path.join(tdir, a['name'] + '.cli.jsonl'))
        for c in (calls or {}).values():
            if any(is_spawn(n) for _, n, _ in c['uses']):
                spawn_out += c['out']
    m['orch_turns'] = turns
    m['orch_wakes_by_report'] = by_rep
    m['orch_wakes_by_console'] = by_con
    m['orch_recheck_calls'] = recheck
    m['brief_chars'] = sum(briefs) / len(briefs) if briefs else None
    m['spawns'] = len(briefs)
    m['spawn_output_tokens'] = spawn_out
    return m


# (key, label, formatter)
CMP_ROWS = [
    ('usd', 'USD per run', lambda v: usd(v)),
    ('tokens', 'total tokens per run', k),
    ('steps_ok', 'check steps passed', lambda v: f'{v:.1f}'),
    ('steps_total', 'check steps total', lambda v: f'{v:.1f}'),
    ('workers', 'workers per run', lambda v: f'{v:.2f}'),
    ('worker_out', 'worker output tokens', k),
    ('worker_usd', 'worker USD', lambda v: usd(v)),
    ('orch_usd', 'orchestrator USD', lambda v: usd(v)),
    ('failed_call_output', 'failed_call_output (tok)', k),
    ('failed_share', 'failed_call_output share of worker output', lambda v: f'{100 * v:.1f}%'),
    ('failed_calls', 'failed calls (count)', lambda v: f'{v:.1f}'),
    ('failed_heredoc_output', 'failed heredoc writes output (tok)', k),
    ('failed_heredoc_calls', 'failed heredoc writes (count)', lambda v: f'{v:.1f}'),
    ('report_chars', 'report_chars (per worker)', lambda v: f'{v:.0f}'),
    ('orch_turns', 'orch_turns', lambda v: f'{v:.1f}'),
    ('orch_wakes_by_report', 'orch_wakes_by_report', lambda v: f'{v:.1f}'),
    ('orch_wakes_by_console', 'orch_wakes_by_console', lambda v: f'{v:.1f}'),
    ('orch_recheck_calls', 'orch_recheck_calls', lambda v: f'{v:.1f}'),
    ('brief_chars', 'brief_chars (per spawn)', lambda v: f'{v:.0f}'),
    ('spawn_output_tokens', 'spawn_output_tokens', k),
    ('worker_setup_calls', 'worker_setup_calls', lambda v: f'{v:.1f}'),
]
RANGED = {'usd', 'tokens'}


def mean_of(runs, key):
    vals = [r[key] for r in runs if r.get(key) is not None]
    return sum(vals) / len(vals) if vals else None


def delta(b, a):
    if a is None or b is None:
        return '-'
    if b == 0:
        return '0%' if a == 0 else 'new'
    return f'{100 * (a - b) / b:+.1f}%'


def cmp_table(arms, means, ranges=None):
    """arms: [name], means: {arm: {key: value}}, ranges: {arm: {key: (min, max, n)}} or None."""
    names = arms[1:]
    hdr = ['metric', 'base'] + names + [f'{n} delta' for n in names]
    if ranges:
        hdr += ['base range (n)'] + [f'{n} range (n)' for n in names]
    print('| ' + ' | '.join(hdr) + ' |')
    print('|' + '---|' * len(hdr))
    for key, label, fmt in CMP_ROWS:
        f = lambda v: '-' if v is None else fmt(v)
        cells = [label] + [f(means[a].get(key)) for a in arms] + [delta(means['base'].get(key), means[n].get(key)) for n in names]
        if ranges:
            for a in arms:
                if key in RANGED and ranges[a].get(key):
                    lo, hi, n = ranges[a][key]
                    cells.append(f'{fmt(lo)} - {fmt(hi)} ({n})')
                else:
                    cells.append('')
        print('| ' + ' | '.join(cells) + ' |')


def compare(specs):
    arms = []
    data = {}  # arm -> scenario -> [metrics]
    folders = {}
    for s in specs:
        if '=' not in s:
            sys.exit(f'bad --compare argument {s!r}: expected name=folder[,folder]')
        name, fl = s.split('=', 1)
        arms.append(name)
        folders[name] = fl.split(',')
        data[name] = defaultdict(list)
        for f in folders[name]:
            for run in load(f)['runs']:
                if not any(a['role'] == 'subagent' for a in run['agents']):
                    continue
                data[name][run['scenario']].append(run_metrics(f, run))
    if 'base' not in arms:
        sys.exit('--compare needs a base=<folder> argument')
    arms.remove('base')
    arms = ['base'] + arms
    print('# Lever comparison\n')
    for a in arms:
        print(f'- {a}: {", ".join(folders[a])}')
    print('\nAll values are means per run unless noted. Delta = (arm - base) / base. Ranges are min - max over runs (n runs).')
    scen = sorted(set.intersection(*(set(data[a]) for a in arms)))
    all_means = {a: defaultdict(list) for a in arms}
    for sc in scen:
        means = {a: {key: mean_of(data[a][sc], key) for key, _, _ in CMP_ROWS} for a in arms}
        ranges = {a: {key: (min(r[key] for r in data[a][sc]), max(r[key] for r in data[a][sc]), len(data[a][sc])) for key in RANGED} for a in arms}
        print(f'\n## {sc}\n')
        cmp_table(arms, means, ranges)
        print()
        blo, bhi, _ = ranges['base']['usd']
        for a in arms[1:]:
            lo, hi, _ = ranges[a]['usd']
            ov = 'ranges overlap' if lo <= bhi and blo <= hi else 'ranges do not overlap'
            print(f'- {sc}, {a} vs base, USD per run: {ov}')
        for a in arms:
            for key, v in means[a].items():
                if v is not None:
                    all_means[a][key].append(v)
    if scen:
        print(f'\n## ALL ({len(scen)} scenarios, equal weight per scenario)\n')
        pooled = {a: {key: (sum(v) / len(v) if v else None) for key, v in all_means[a].items()} for a in arms}
        cmp_table(arms, pooled)
    print('\nCheck: USD per run equals the mean of tokens.json total.usd per scenario (computed directly):')
    for a in arms:
        for sc in scen:
            direct = []
            for f in folders[a]:
                direct += [r['total']['usd'] for r in load(f)['runs'] if r['scenario'] == sc and any(x['role'] == 'subagent' for x in r['agents'])]
            dm = sum(direct) / len(direct)
            tm = mean_of(data[a][sc], 'usd')
            print(f'- {a} {sc}: direct {usd(dm)}, table {usd(tm)}, |diff| {abs(dm - tm):.1e}')
    print('\nCheck: worker output tokens summed from cli.jsonl (deduped by message.id) vs tokens.json usage.output:')
    for a in arms:
        rs = [r for sc in scen for r in data[a][sc]]
        c, t = sum(r['cli_worker_out'] for r in rs), sum(r['worker_out'] for r in rs)
        print(f'- {a}: cli.jsonl {k(c)}, tokens.json {k(t)} ({pct(c, t)})')


def main(argv):
    if argv and argv[0] == '--compare':
        return compare(argv[1:])
    solo = None
    if '--solo' in argv:
        i = argv.index('--solo')
        solo = argv[i + 1]
        argv = argv[:i] + argv[i + 2:]
    folders = argv
    datasets = [load(f) for f in folders] + ([load(solo)] if solo else [])
    price_lines = fit_prices(datasets)
    groups = defaultdict(list)
    allruns = []
    maxdiff = 0.0
    maxdiff_agents = 0.0
    for d in datasets[:len(folders)]:
        for run in d['runs']:
            if not any(a['role'] == 'subagent' for a in run['agents']):
                continue
            it, s = run_anatomy(run)
            maxdiff = max(maxdiff, abs(s['items_usd'] - s['usd']))
            maxdiff_agents = max(maxdiff_agents, abs(s['agents_usd'] - s['usd']))
            groups[run['scenario']].append((it, s))
            allruns.append((it, s))

    print('## Prices (USD per million tokens: uncached in / cache write / cache read / output)\n')
    print('\n'.join(price_lines))
    print(f'\nCheck: largest |sum of line items - total.usd| over runs = {maxdiff:.2e}; largest |sum of agent usd - total.usd| = {maxdiff_agents:.2e}')

    print('\n## Per scenario (per-run averages)')
    res = {}
    for name in sorted(groups):
        res[name] = print_group(name, groups[name])
    print_group('ALL scenarios pooled', allruns)

    print('\n## Where the money is')
    for name in ('multi-4-team', 'multi-8-team'):
        if name in res:
            top_items(name, res[name][0], res[name][1]['usd'])

    if solo:
        d = load(solo)
        print(f'\n## Per app built: team workers vs one agent ({solo})\n')
        print('| scenario | apps | runs | pass | USD/app | output tok/app | USD/app (output only) | non-output USD/app | API turns/app |')
        print('|---|---|---|---|---|---|---|---|---|')
        sruns = defaultdict(list)
        for run in d['runs']:
            sruns[run['scenario']].append(run)
        for name in ('multi-4-team', 'multi-8-team'):
            napps = int(re.search(r'multi-(\d+)', name).group(1))
            if name in groups:
                rs = groups[name]
                n = len(rs)
                wusd = sum(sum(v for (r, _, _), v in it.items() if r == 'workers') for it, _ in rs) / n
                wout = sum(sum(v for (r, _, b), v in it.items() if r == 'workers' and b == 'output') for it, _ in rs) / n
                otok = sum(s['worker_out'] for _, s in rs) / n
                turns = sum(s['worker_turns'] for _, s in rs) / n
                ps = sum(s['pass'] for _, s in rs)
                print(f'| {name} workers | {napps} | {n} | {ps:.0f}/{n} | {usd(wusd / napps)} | {k(otok / napps)} | {usd(wout / napps)} | {usd((wusd - wout) / napps)} | {turns / napps:.1f} |')
                tusd = sum(s['usd'] for _, s in rs) / n
                print(f'| {name} whole run | {napps} | {n} | {ps:.0f}/{n} | {usd(tusd / napps)} | - | - | - | - |')
            sname = name.replace('-team', '')
            if sname in sruns:
                rs = sruns[sname]
                n = len(rs)
                tot = sum(r['total']['usd'] for r in rs) / n
                outu = sum(split(a, a['usage'])['output'] for r in rs for a in r['agents']) / n
                otok = sum(a['usage']['output'] for r in rs for a in r['agents']) / n
                turns = sum(a['apiTurns'] for r in rs for a in r['agents']) / n
                ps = sum(1 for r in rs if r.get('pass'))
                print(f'| {sname} solo | {napps} | {n} | {ps}/{n} | {usd(tot / napps)} | {k(otok / napps)} | {usd(outu / napps)} | {usd((tot - outu) / napps)} | {turns / napps:.1f} |')


if __name__ == '__main__':
    main(sys.argv[1:])
