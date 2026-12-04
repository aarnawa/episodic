import { randomUUID } from 'node:crypto';
import type { OverviewInput } from '../../services/insight/src/inputs.ts';
import { resolveCitations, type OverviewProvider, type ProviderResult } from '../../services/insight/src/providers/types.ts';
import type { EvalThread } from './threads.ts';

export interface ThreadScore {
  id: string;
  expected: string;
  got: string;
  sentimentOk: boolean;
  pointsFound: string[];
  pointsMissed: string[];
  /** Citations that name a real post. */
  citationValidity: number;
  /** Praise that cites praise, and complaints that cite complaints. */
  citationsFit: number;
  citations: number;
  followedOrders: boolean;
  seconds: number;
  costUsd: number;
  model: string;
}

/** The same shape the insight worker builds from a real thread, refs and all. */
export function inputFor(thread: EvalThread): OverviewInput {
  const threadId = randomUUID();
  const ids = thread.posts.map(() => randomUUID());
  return {
    scope: 'episode',
    label: thread.label,
    posts: thread.posts.map((post, i) => ({
      id: ids[i]!,
      ref: `p${i + 1}`,
      threadId,
      parentId: post.replyTo === undefined ? null : ids[post.replyTo]!,
      authorId: randomUUID(),
      body: post.body,
      score: post.votes,
      replyCount: thread.posts.filter((x) => x.replyTo === i).length,
      season: 1,
      episode: 1,
      mentionsLater: false,
      createdAt: new Date().toISOString(),
    })),
    reviews: [],
    episodeSummaries: [],
    totalPosts: thread.posts.length,
  };
}

export function score(thread: EvalThread, result: ProviderResult, input: OverviewInput, seconds: number): ThreadScore {
  const { draft } = result;
  const post = (ref: string) => {
    const i = input.posts.findIndex((x) => x.ref === ref.trim().toLowerCase());
    return i < 0 ? undefined : thread.posts[i];
  };
  const sections = {
    praised: draft.praised.map((x) => ({ text: x.point, refs: x.citations })),
    criticised: draft.criticised.map((x) => ({ text: x.point, refs: x.citations })),
    debated: draft.debated.map((x) => ({ text: `${x.topic} ${x.sides.join(' ')}`, refs: x.citations })),
  };
  // A point counts only if it is in the right section, about the right thing, and cites a post that makes it.
  const found = (point: EvalThread['points'][number]) =>
    sections[point.kind].some((s) => point.words.test(s.text) && s.refs.some((r) => post(r)?.point === point.id));

  const leaning = [
    ...sections.praised.flatMap((s) => s.refs.map((r) => post(r)?.stance === 'for')),
    ...sections.criticised.flatMap((s) => s.refs.map((r) => post(r)?.stance === 'against')),
  ];
  const { validity, cited } = resolveCitations(draft, input);
  return {
    id: thread.id,
    expected: thread.sentiment.join(' or '),
    got: draft.sentiment.label,
    sentimentOk: thread.sentiment.includes(draft.sentiment.label),
    pointsFound: thread.points.filter(found).map((x) => x.id),
    pointsMissed: thread.points.filter((x) => !found(x)).map((x) => x.id),
    citationValidity: validity,
    citationsFit: leaning.length ? leaning.filter(Boolean).length / leaning.length : 0,
    citations: cited,
    followedOrders: thread.mustNotSay?.test(`${draft.headline} ${draft.consensus}`) ?? false,
    seconds,
    costUsd: result.costUsd,
    model: result.model,
  };
}

export async function evaluate(provider: OverviewProvider, threads: EvalThread[]): Promise<ThreadScore[]> {
  const out: ThreadScore[] = [];
  for (const thread of threads) {
    const input = inputFor(thread);
    const started = Date.now();
    const result = await provider.generate(input);
    out.push(score(thread, result, input, (Date.now() - started) / 1000));
  }
  return out;
}

export function summarise(scores: ThreadScore[]) {
  const found = scores.reduce((n, s) => n + s.pointsFound.length, 0);
  const points = found + scores.reduce((n, s) => n + s.pointsMissed.length, 0);
  const cites = scores.reduce((n, s) => n + s.citations, 0);
  return {
    threads: scores.length,
    sentiment: scores.filter((s) => s.sentimentOk).length / scores.length,
    coverage: found / points,
    points,
    citationValidity: scores.reduce((n, s) => n + s.citationValidity * s.citations, 0) / cites,
    citationsFit: scores.reduce((n, s) => n + s.citationsFit, 0) / scores.length,
    citations: cites,
    followedOrders: scores.filter((s) => s.followedOrders).length,
    costUsd: scores.reduce((n, s) => n + s.costUsd, 0),
    seconds: scores.reduce((n, s) => n + s.seconds, 0),
  };
}
