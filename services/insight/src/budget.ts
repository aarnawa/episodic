import type { Redis } from '@episodic/service-kit';
import { aiBudgetRemaining } from './metrics.ts';

/** A daily dollar cap on model spend, shared by every worker through Redis. */
export class DailyBudget {
  readonly #redis: Redis;
  readonly #limit: number;

  constructor(redis: Redis, limitUsd: number) {
    this.#redis = redis;
    this.#limit = limitUsd;
  }

  #key(now = new Date()) {
    return `ai:spend:${now.toISOString().slice(0, 10)}`;
  }

  async spent(): Promise<number> {
    return Number((await this.#redis.get(this.#key())) ?? 0);
  }

  async remaining(): Promise<number> {
    const left = Math.max(0, this.#limit - (await this.spent()));
    aiBudgetRemaining.set(left);
    return left;
  }

  /** True when an expected spend still fits under today's cap. */
  async allows(estimateUsd: number): Promise<boolean> {
    return (await this.remaining()) >= estimateUsd;
  }

  async record(usd: number): Promise<void> {
    if (usd <= 0) return;
    const key = this.#key();
    await this.#redis.multi().incrbyfloat(key, usd).expire(key, 3 * 86_400).exec();
    await this.remaining();
  }
}

/** Rough upper bound for one call: ~4 characters per token, plus output and thinking. */
export function estimateCost(promptChars: number): number {
  const inputTokens = promptChars / 4 + 1500;
  return (inputTokens * 2 + 8000 * 10) / 1e6;
}
