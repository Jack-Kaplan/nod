import { defaults } from './checks.ts';
import { createLlm, judgeCriteria, withFallback, type Llm } from './judge.ts';
import { reviewKey } from './review.ts';
import { standard, tripwires } from './product.ts';
import { productExpectations } from './grade.ts';
import type { AttemptResult, CheckResult, Reviews } from './results.ts';
import type { Expectation } from './scenario.ts';
import { fingerprint, scenarios } from './scenarios/index.ts';
import type { Model } from './stack.ts';

type Judged = Extract<Expectation, { kind: 'judge' }>;

function current(
  scenario: string,
  group: 'task' | 'product',
  at: number,
  pendingFallbacks: readonly CheckResult[],
): { sources: Judged[]; rescued: Set<string> } {
  const definition = scenarios.find((item) => item.id === scenario);
  if (!definition) return { sources: [], rescued: new Set() };
  if (group === 'product') return { sources: productExpectations(definition), rescued: new Set() };
  const world = definition.world({ now: () => at });
  const shared = definition.completion
    ? [definition.completion(world), ...defaults.slice(1)]
    : defaults;
  const all = [...shared, ...tripwires, ...definition.expect(world)];
  const sources: Judged[] = all.filter((item): item is Judged => item.kind === 'judge');
  const rescued = new Set<string>();
  for (const pending of pendingFallbacks) {
    const fallback = all.find((item) => item.kind === 'check' && item.id === pending.id);
    if (!fallback || !fallback.otherwise) {
      throw new Error(
        `Scenario ${scenario} does not define an otherwise criterion for pending check ${pending.id}.`,
      );
    }
    rescued.add(pending.id);
    sources.push({
      id: pending.id,
      group: 'task',
      kind: 'judge',
      required: pending.required,
      aspect: pending.aspect,
      failure: pending.failure,
      criterion: `${fallback.otherwise}${pending.evidence ? ` A literal code check did not find it (${pending.evidence}); decide from what was actually said or done.` : ''}`,
    });
  }
  return { sources, rescued };
}

export async function rejudge(options: {
  attempts: AttemptResult[];
  reviews: Reviews;
  judge: Model;
  only?: string[];
  at: number;
  fallback?: Llm;
  llm?: Llm;
}) {
  for (const attempt of options.attempts) {
    if (
      attempt.status === 'incomplete' ||
      (options.only && !options.only.includes(attempt.scenario))
    )
      continue;
    const definition = scenarios.find((item) => item.id === attempt.scenario);
    if (definition?.productCriterionExplanations) productExpectations(definition);
    if (
      definition?.productCriterionExplanations &&
      attempt.fingerprint !== fingerprint(attempt.scenario)
    )
      throw new Error(
        `Scenario ${attempt.scenario} changed its judge evidence. Run the scenario again; rejudge cannot migrate saved ground truth.`,
      );
  }
  const llm = options.llm ?? withFallback(await createLlm(options.judge), options.fallback);
  const next: AttemptResult[] = [];
  let same = 0;
  let compared = 0;
  const human = { old: 0, fresh: 0, total: 0 };
  for (const attempt of options.attempts) {
    if (
      attempt.status === 'incomplete' ||
      !scenarios.some((item) => item.id === attempt.scenario) ||
      (options.only && !options.only.includes(attempt.scenario))
    ) {
      next.push(attempt);
      continue;
    }
    const pendingFallbacks = attempt.checks.filter(
      (check) => check.kind === 'check' && check.needsJudge,
    );
    const checks: CheckResult[] = attempt.checks.filter(
      (check) => check.kind === 'check' && !check.needsJudge,
    );
    const spentBefore = llm.spent().costUsd;
    const spentSince = () => {
      const now = llm.spent().costUsd;
      return now === null ? null : now - (spentBefore ?? 0);
    };
    const counts = { same: 0, compared: 0, old: 0, fresh: 0, total: 0 };
    try {
      for (const group of ['task', 'product'] as const) {
        const stamp = /Today is [^(]*\((\d{4})-(\d{2})-(\d{2})\)/.exec(attempt.groundTruth);
        const ranAt = stamp
          ? Date.UTC(Number(stamp[1]), Number(stamp[2]) - 1, Number(stamp[3]), 12)
          : options.at;
        const { sources, rescued } = current(attempt.scenario, group, ranAt, pendingFallbacks);
        if (!sources.length) continue;
        const verdicts = await judgeCriteria(llm, {
          standard: group === 'product' ? standard : undefined,
          task: attempt.task,
          transcript: attempt.transcript,
          groundTruth: attempt.groundTruth,
          criteria: sources.map((item) => ({ id: item.id, criterion: item.criterion })),
        });
        const review = options.reviews[reviewKey(attempt)];
        for (const source of sources) {
          const verdict = verdicts.find((item) => item.id === source.id)!;
          const fallback = group === 'task' && rescued.has(source.id);
          if (fallback) {
            checks.push({
              id: source.id,
              kind: 'check',
              rescued: true,
              group,
              criterion: source.criterion,
              required: source.required,
              aspect: source.aspect,
              failure: source.failure,
              pass: verdict.pass && !verdict.na,
              evidence: verdict.reasoning,
            });
            continue;
          }
          const check = attempt.checks.find(
            (item) => item.kind === 'judge' && item.group === group && item.id === source.id,
          );
          if (check) {
            counts.compared++;
            if (verdict.pass === check.pass) counts.same++;
            if (review) {
              const truth = review.wrongChecks.includes(check.id) ? !check.pass : check.pass;
              counts.total++;
              if (check.pass === truth) counts.old++;
              if (verdict.pass === truth) counts.fresh++;
            }
          }
          checks.push({
            id: source.id,
            kind: 'judge',
            group,
            criterion: source.criterion,
            required: source.required,
            aspect: source.aspect,
            failure: source.failure,
            pass: verdict.pass,
            na: verdict.na || undefined,
            evidence: verdict.reasoning,
          });
        }
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      next.push({
        ...attempt,
        status: 'incomplete',
        blame: 'infra',
        error: `Re-judging failed: ${message}`,
        judgeCostUsd: spentSince(),
      });
      continue;
    }
    same += counts.same;
    compared += counts.compared;
    human.old += counts.old;
    human.fresh += counts.fresh;
    human.total += counts.total;
    const playFailure =
      attempt.status === 'fail' &&
      attempt.error &&
      !attempt.checks.some((check) => check.required && !check.pass && !check.needsJudge);
    next.push({
      ...attempt,
      checks,
      status:
        playFailure || checks.some((check) => check.required && !check.pass) ? 'fail' : 'pass',
      ...(attempt.judgeSampled !== undefined || attempt.judgeProbability !== undefined
        ? { judgeSampled: true, judgeProbability: 1 }
        : {}),
      judgeCostUsd: spentSince(),
    });
  }
  const pct = (value: number, total: number) =>
    total ? `${Math.round((value / total) * 100)}%` : 'n/a';
  const report = [
    `Re-judged ${compared} judge verdicts with ${options.judge.provider}/${options.judge.name}: ${pct(same, compared)} match the original judge.`,
    llm.fallbackCalls?.()
      ? `${llm.fallbackCalls()} judge calls were answered by ${options.fallback?.model.provider}/${options.fallback?.model.name} after a provider refusal.`
      : '',
    human.total
      ? `Against your reviews (${human.total} judge verdicts): original judge ${pct(human.old, human.total)}, this judge ${pct(human.fresh, human.total)}.`
      : 'No human reviews yet, so there is nothing to measure the judges against. Run --review first.',
    '',
  ].join('\n');
  return { attempts: next, report };
}
