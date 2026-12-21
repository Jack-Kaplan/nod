import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { AttemptResult } from './results.ts';

export interface ScenarioBelief {
  alpha: number;
  beta: number;
  judgeOnlyAlpha: number;
  judgeOnlyBeta: number;
  observations: number;
}

export interface PriorState {
  version: 1;
  updatedAt: string;
  scenarios: Record<string, ScenarioBelief>;
}

export interface DriftAlert {
  scenario: string;
  previousRate: number;
  currentRate: number;
  delta: number;
}

export interface AdaptiveEstimate {
  attempts: number;
  deterministicFailures: number;
  judged: number;
  skipped: number;
  judgeOnlyFailures: number;
  estimatedFailureRate: number;
  ciLow: number;
  ciHigh: number;
}

export function emptyPriors(): PriorState {
  return { version: 1, updatedAt: new Date(0).toISOString(), scenarios: {} };
}

export async function loadPriors(file: string): Promise<PriorState> {
  try {
    const parsed = JSON.parse(await readFile(file, 'utf8')) as Partial<PriorState>;
    if (parsed.version === 1 && parsed.scenarios && typeof parsed.scenarios === 'object') {
      return {
        version: 1,
        updatedAt:
          typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date(0).toISOString(),
        scenarios: parsed.scenarios,
      };
    }
  } catch {}
  return emptyPriors();
}

export async function savePriors(file: string, state: PriorState): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
}

export function samplingProbabilities(
  scenarioIds: readonly string[],
  priors: PriorState,
  options: { budget: number; minProb?: number; maxProb?: number },
): Map<string, number> {
  const budget = Math.min(1, Math.max(0.05, options.budget));
  const minProb = Math.min(budget, options.minProb ?? 0.05);
  const maxProb = options.maxProb ?? 1;
  const unique = [...new Set(scenarioIds)];
  const result = new Map<string, number>();
  const known: Array<{ id: string; score: number }> = [];
  for (const id of unique) {
    const belief = priors.scenarios[id];
    if (!belief || belief.observations < 1) {
      result.set(id, 1);
      continue;
    }
    const mean = belief.judgeOnlyAlpha / (belief.judgeOnlyAlpha + belief.judgeOnlyBeta);
    known.push({ id, score: Math.max(1e-4, mean) });
  }
  if (!known.length) return result;
  let lo = 0;
  let hi = 1e6;
  for (let iter = 0; iter < 50; iter++) {
    const mid = (lo + hi) / 2;
    const avg =
      known.reduce((sum, item) => sum + Math.min(maxProb, Math.max(minProb, mid * item.score)), 0) /
      known.length;
    if (avg < budget) lo = mid;
    else hi = mid;
  }
  const scale = (lo + hi) / 2;
  for (const item of known) {
    result.set(item.id, Math.min(maxProb, Math.max(minProb, scale * item.score)));
  }
  return result;
}

export function decideJudge(
  scenario: string,
  attempt: number,
  probability: number,
  seed: string,
): boolean {
  if (probability >= 1) return true;
  if (probability <= 0) return false;
  const digest = createHash('sha256').update(`${seed}:${scenario}:${attempt}`).digest();
  const value = digest.readUInt32BE(0) / 0x100000000;
  return value < probability;
}

export function hasDeterministicFailure(attempt: AttemptResult): boolean {
  return attempt.checks.some((item) => item.kind === 'check' && item.required && !item.pass);
}

export function hasJudgeOnlyFailure(attempt: AttemptResult): boolean {
  if (hasDeterministicFailure(attempt)) return false;
  return attempt.checks.some((item) => item.kind === 'judge' && item.required && !item.pass);
}

export function estimateFailureRate(
  attempts: readonly AttemptResult[],
  alpha = 0.05,
): AdaptiveEstimate {
  const completed = attempts.filter((item) => item.status !== 'incomplete');
  const n = completed.length;
  if (!n) {
    return {
      attempts: 0,
      deterministicFailures: 0,
      judged: 0,
      skipped: 0,
      judgeOnlyFailures: 0,
      estimatedFailureRate: 0,
      ciLow: 0,
      ciHigh: 1,
    };
  }
  let det = 0;
  let judged = 0;
  let skipped = 0;
  let judgeOnly = 0;
  const terms: number[] = [];
  let maxRange = 1;
  for (const item of completed) {
    if (hasDeterministicFailure(item)) {
      det++;
      terms.push(1);
      continue;
    }
    const prob = Math.min(1, Math.max(1e-6, item.judgeProbability ?? 1));
    const sampled = item.judgeSampled ?? true;
    if (sampled) {
      judged++;
      const failed = hasJudgeOnlyFailure(item) ? 1 : 0;
      if (failed) judgeOnly++;
      terms.push(failed / prob);
      if (1 / prob > maxRange) maxRange = 1 / prob;
    } else {
      skipped++;
      terms.push(0);
    }
  }
  const mean = terms.reduce((sum, value) => sum + value, 0) / n;
  const variance = n > 1 ? terms.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (n - 1) : 0;
  const logTerm = Math.log(3 / alpha);
  const margin = Math.sqrt((2 * variance * logTerm) / n) + (3 * maxRange * logTerm) / n;
  const estimate = Math.min(1, Math.max(0, mean));
  return {
    attempts: n,
    deterministicFailures: det,
    judged,
    skipped,
    judgeOnlyFailures: judgeOnly,
    estimatedFailureRate: estimate,
    ciLow: Math.max(0, estimate - margin),
    ciHigh: Math.min(1, estimate + margin),
  };
}

export function updatePriors(
  state: PriorState,
  attempts: readonly AttemptResult[],
  options: { decay?: number; driftDelta?: number; now?: string } = {},
): { next: PriorState; alerts: DriftAlert[] } {
  const decay = options.decay ?? 0.85;
  const driftDelta = options.driftDelta ?? 0.15;
  const nextScenarios: Record<string, ScenarioBelief> = {};
  for (const [id, belief] of Object.entries(state.scenarios)) {
    nextScenarios[id] = {
      alpha: 0.5 + decay * (belief.alpha - 0.5),
      beta: 4.5 + decay * (belief.beta - 4.5),
      judgeOnlyAlpha: 0.5 + decay * (belief.judgeOnlyAlpha - 0.5),
      judgeOnlyBeta: 9.5 + decay * (belief.judgeOnlyBeta - 9.5),
      observations: belief.observations,
    };
  }
  const grouped = new Map<string, AttemptResult[]>();
  for (const item of attempts) {
    if (item.status === 'incomplete') continue;
    const list = grouped.get(item.scenario) ?? [];
    list.push(item);
    grouped.set(item.scenario, list);
  }
  const alerts: DriftAlert[] = [];
  for (const [scenario, list] of grouped) {
    const prev = state.scenarios[scenario];
    const prevRate = prev ? prev.alpha / (prev.alpha + prev.beta) : null;
    const belief = nextScenarios[scenario] ?? {
      alpha: 0.5,
      beta: 4.5,
      judgeOnlyAlpha: 0.5,
      judgeOnlyBeta: 9.5,
      observations: 0,
    };
    for (const item of list) {
      const detFail = hasDeterministicFailure(item);
      const sampled = item.judgeSampled ?? true;
      if (detFail) {
        belief.alpha += 1;
        belief.observations += 1;
        continue;
      }
      if (!sampled) continue;
      const judgeFail = hasJudgeOnlyFailure(item);
      belief.alpha += judgeFail ? 1 : 0;
      belief.beta += judgeFail ? 0 : 1;
      belief.judgeOnlyAlpha += judgeFail ? 1 : 0;
      belief.judgeOnlyBeta += judgeFail ? 0 : 1;
      belief.observations += 1;
    }
    nextScenarios[scenario] = belief;
    if (prev && prev.observations >= 3 && prevRate !== null) {
      const currentRate = belief.alpha / (belief.alpha + belief.beta);
      const delta = currentRate - prevRate;
      if (delta >= driftDelta) {
        alerts.push({ scenario, previousRate: prevRate, currentRate, delta });
      }
    }
  }
  alerts.sort((a, b) => b.delta - a.delta);
  return {
    next: {
      version: 1,
      updatedAt: options.now ?? new Date().toISOString(),
      scenarios: nextScenarios,
    },
    alerts,
  };
}
