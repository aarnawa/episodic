import { SentimentLabel, Support, type OverviewContent } from '@episodic/contracts';
import { z } from 'zod';
import type { OverviewInput } from '../inputs.ts';

const Refs = z.array(z.string()).describe('Refs of the posts or reviews this rests on, e.g. ["p3", "r1"]');
const Point = z.object({
  point: z.string().describe('One sentence, in plain words'),
  support: Support.describe('How much of the community says this'),
  citations: Refs,
});

/** What a provider returns: the overview with citations as input refs (p1, r2). */
export const DraftOverview = z.object({
  headline: z.string().describe('At most 12 words; the community verdict, no spoilers beyond the input'),
  consensus: z.string().describe('2 to 4 sentences on what most people think and why'),
  sentiment: z.object({
    score: z.number().min(-1).max(1).describe('-1 hated … 0 mixed … 1 loved'),
    label: SentimentLabel,
  }),
  praised: z.array(Point).describe('Up to 4 things people liked, most-supported first'),
  criticised: z.array(Point).describe('Up to 4 complaints, most-supported first'),
  debated: z
    .array(z.object({ topic: z.string(), sides: z.array(z.string()), citations: Refs }))
    .describe('Up to 3 questions people disagree about, with each side in a few words'),
  standoutMoments: z
    .array(z.object({ moment: z.string(), citations: Refs }))
    .describe('Up to 3 scenes or moments people keep bringing up'),
  confidence: z.enum(['low', 'medium', 'high']).describe('How well the input supports this summary'),
});
export type DraftOverview = z.infer<typeof DraftOverview>;

export interface Usage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

export interface ProviderResult {
  draft: DraftOverview;
  provider: 'claude' | 'preview';
  /** The model that actually wrote it (a fallback model when the requested one declined). */
  model: string;
  usage: Usage;
  costUsd: number;
  /** "fallback" when a server-side fallback model produced the answer. */
  outcome: 'success' | 'fallback';
}

export interface OverviewProvider {
  readonly name: 'claude' | 'preview';
  generate(input: OverviewInput): Promise<ProviderResult>;
}

/** The model (and every fallback) declined to answer. */
export class ProviderRefusal extends Error {}
/** The answer was cut off or did not match the schema. */
export class ProviderOutputError extends Error {}

/** Map refs back to ids, drop the ones that don't exist, and report how many were valid. */
export function resolveCitations(
  draft: DraftOverview,
  input: OverviewInput,
): { content: OverviewContent; validity: number; cited: number } {
  const byRef = new Map<string, { postId: string; kind: 'post' | 'review' }>([
    ...input.posts.map((p) => [p.ref, { postId: p.id, kind: 'post' as const }] as const),
    ...input.reviews.map((r) => [r.ref, { postId: r.id, kind: 'review' as const }] as const),
  ]);
  let total = 0;
  let valid = 0;
  const resolve = (refs: string[]) => {
    const seen = new Set<string>();
    const out: { postId: string; kind: 'post' | 'review' }[] = [];
    for (const raw of refs) {
      const ref = raw.trim().toLowerCase();
      total++;
      const hit = byRef.get(ref);
      if (!hit) continue;
      valid++;
      if (!seen.has(hit.postId)) {
        seen.add(hit.postId);
        out.push(hit);
      }
    }
    return out;
  };
  const content: OverviewContent = {
    headline: draft.headline.trim(),
    consensus: draft.consensus.trim(),
    sentiment: { score: Math.max(-1, Math.min(1, draft.sentiment.score)), label: draft.sentiment.label },
    praised: draft.praised.slice(0, 4).map((p) => ({ ...p, citations: resolve(p.citations) })),
    criticised: draft.criticised.slice(0, 4).map((p) => ({ ...p, citations: resolve(p.citations) })),
    debated: draft.debated.slice(0, 3).map((d) => ({ ...d, citations: resolve(d.citations) })),
    standoutMoments: draft.standoutMoments.slice(0, 3).map((m) => ({ ...m, citations: resolve(m.citations) })),
    confidence: draft.confidence,
  };
  return { content, validity: total === 0 ? 0 : valid / total, cited: total };
}
