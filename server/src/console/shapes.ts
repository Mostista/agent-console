/**
 * The three team shapes an orchestrator may follow (docs/next-steps/cycle2-structures.md, section 3). `team { shapes: true }` returns
 * this text. They are starting points only: the server never spawns from them. Agents launch with explicit model ids.
 */
export const SHAPE_A =
  'A. Solo + verifier, for one to three tightly linked files, a bug fix or any sequential task. You (claude-opus-5-5) post a one-line plan and build the change yourself, with the gate as your definition of done. Then spawn one read-only reviewer (claude-sonnet-5-5) with: goal, files, the done bullets, and the check to run. It reports PASS or FIX with at most five findings, each naming the requirement, file:line and what it saw. Fix the findings that name a requirement, then finish.';

export const SHAPE_B =
  'B. Contract squad, for an app or feature made of independent pieces. You (claude-opus-5-5) file the plan and write the skeleton: the shell and the shared data module with its interface. Spawn a test-writer (claude-sonnet-5-5 or claude-haiku-5-5) first to write acceptance checks from the done bullets. Then spawn two or three builders (claude-sonnet-5-5), one per piece, each owning disjoint files, with goal, given interface, done bullets and a check. Merge, run the full gate, optionally add one reviewer, then finish and retire the team.';

export const SHAPE_C =
  'C. Scouts, then one writer, for an unfamiliar codebase, a library choice or a bug with several hypotheses. Spawn two to four read-only scouts (claude-haiku-5-5 or claude-sonnet-5-5), each with one question and an output format: files, functions and the facts a builder needs, with paths, no design. For a bug, give each scout one hypothesis to disprove. Synthesise the reports, then one writer (claude-sonnet-5-5, or you) builds, with the gate as its check. Parallel reads pay; parallel writes do not.';

export const TEAM_SHAPES = ['Three team shapes. Pick one, or mix; the server does not enforce them.', SHAPE_A, SHAPE_B, SHAPE_C].join('\n\n');

/** The text `team { shapes: true }` returns. */
export function shapesText(): string {
  return TEAM_SHAPES;
}
