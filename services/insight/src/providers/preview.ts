import type { OverviewInput } from '../inputs.ts';
import type { DraftOverview, OverviewProvider, ProviderResult } from './types.ts';

/**
 * A free, deterministic, extractive stand-in for the AI. It quotes the most-supported posts
 * instead of writing new prose, and the UI labels it "Preview". Used when no API key is set,
 * when the daily budget is spent, and in every test.
 */

const POSITIVE = [
  'love', 'loved', 'great', 'amazing', 'best', 'brilliant', 'incredible', 'perfect', 'fantastic', 'masterpiece',
  'beautiful', 'stunning', 'excellent', 'favorite', 'favourite', 'chills', 'wow', 'gorgeous', 'hilarious', 'superb',
  'strong', 'gripping', 'tense', 'moving', 'fun',
];
const NEGATIVE = [
  'hate', 'hated', 'boring', 'worst', 'bad', 'awful', 'terrible', 'slow', 'disappointing', 'disappointed', 'dumb',
  'ruined', 'pointless', 'filler', 'weak', 'mess', 'lazy', 'cringe', 'annoying', 'predictable', 'dragged', 'meh',
  'manipulative', 'frustrating', 'frustrated', 'confusing', 'rushed', 'overrated', 'unearned', 'forced', 'cheap',
];
const MOMENT = /\b(scene|moment|ending|cold open|finale|reveal|twist|last (?:five|ten|few) minutes|final shot|monologue|when (?:she|he|they))\b/i;

const words = (text: string) => text.toLowerCase().match(/[a-z']+/g) ?? [];

export function lexiconScore(text: string): number {
  let score = 0;
  const tokens = words(text);
  tokens.forEach((w, i) => {
    const negated = ['not', "didn't", "wasn't", "isn't", 'never', 'no'].includes(tokens[i - 1] ?? '');
    if (POSITIVE.includes(w)) score += negated ? -1 : 1;
    if (NEGATIVE.includes(w)) score += negated ? 0.5 : -1;
  });
  return score;
}

/** The first sentence, trimmed to a readable length, spoilers masked. */
function firstSentence(text: string, max = 140): string {
  const clean = text.replace(/\|\|[\s\S]*?\|\|/g, '[spoiler]').replace(/[*_`>]/g, '').replace(/\s+/g, ' ').trim();
  // At least 40 characters, so a short opening quote isn't left hanging on its own.
  const sentence = clean.match(/^.{40,}?[.!?]["”’]?(?=\s|$)/)?.[0] ?? clean;
  return sentence.length > max ? `${sentence.slice(0, max - 1).trimEnd()}…` : sentence;
}

const support = (share: number): 'most' | 'many' | 'some' | 'few' =>
  share >= 0.5 ? 'most' : share >= 0.25 ? 'many' : share >= 0.1 ? 'some' : 'few';

const labelFor = (score: number): DraftOverview['sentiment']['label'] =>
  score >= 0.6 ? 'loved' : score >= 0.2 ? 'liked' : score > -0.2 ? 'mixed' : score > -0.6 ? 'disliked' : 'hated';

export class PreviewProvider implements OverviewProvider {
  readonly name = 'preview' as const;

  async generate(input: OverviewInput): Promise<ProviderResult> {
    const items = [
      ...input.posts.map((p) => ({ ref: p.ref, text: p.body, weight: Math.max(1, p.score + 1 + p.replyCount), replies: p.replyCount, id: p.id, parentId: p.parentId })),
      ...input.reviews.map((r) => ({ ref: r.ref, text: r.review ?? '', weight: 2, replies: 0, id: r.id, parentId: null as string | null, rating: r.rating })),
    ].filter((i) => i.text.trim());
    const scored = items.map((i) => ({ ...i, s: lexiconScore(i.text) }));
    const totalWeight = scored.reduce((n, i) => n + i.weight, 0) || 1;

    // Sentiment: lexicon for posts, ratings for reviews (1–10 mapped to -1…1), weighted by votes.
    let num = 0;
    for (const i of scored) {
      const rating = 'rating' in i && typeof i.rating === 'number' ? (i.rating - 5.5) / 4.5 : null;
      num += i.weight * (rating ?? Math.max(-1, Math.min(1, i.s / 2)));
    }
    const sentiment = Math.round((num / totalWeight) * 100) / 100;

    const byWeight = (a: { weight: number }, b: { weight: number }) => b.weight - a.weight;
    // Sorted by the sentence that will be quoted, so "Incredible, but it felt forced" isn't filed as praise.
    const quoted = scored.map((i) => ({ ...i, q: lexiconScore(firstSentence(i.text)) }));
    const praisedItems = quoted.filter((i) => i.q > 0).sort(byWeight).slice(0, 3);
    const criticisedItems = quoted.filter((i) => i.q < 0).sort(byWeight).slice(0, 3);
    const used = new Set([...praisedItems, ...criticisedItems].map((i) => i.ref));
    const share = (w: number) => w / totalWeight;

    // Debates: posts with replies on both sides of the lexicon.
    const replies = new Map<string, typeof scored>();
    for (const i of scored) if (i.parentId) replies.set(i.parentId, [...(replies.get(i.parentId) ?? []), i]);
    const debated = scored
      .filter((i) => (replies.get(i.id) ?? []).some((r) => r.s > 0) && (replies.get(i.id) ?? []).some((r) => r.s < 0))
      .sort((a, b) => b.replies - a.replies)
      .slice(0, 2)
      .map((i) => {
        const rs = replies.get(i.id)!;
        const pro = rs.find((r) => r.s > 0)!;
        const con = rs.find((r) => r.s < 0)!;
        return { topic: firstSentence(i.text, 100), sides: [firstSentence(pro.text, 80), firstSentence(con.text, 80)], citations: [i.ref, pro.ref, con.ref] };
      });

    const moments = scored
      .filter((i) => !used.has(i.ref) && MOMENT.test(i.text))
      .sort(byWeight)
      .slice(0, 2)
      .map((i) => ({ moment: firstSentence(i.text), citations: [i.ref] }));

    const label = labelFor(sentiment);
    const n = input.posts.length + input.reviews.length;
    const lead = {
      loved: 'People loved this one',
      liked: 'Most people liked it',
      mixed: 'The room is split',
      disliked: 'Most people didn’t like it',
      hated: 'People hated this one',
    }[label];
    const praisedLine = praisedItems[0] ? ` Top praise: “${firstSentence(praisedItems[0].text, 90)}”` : '';
    const criticisedLine = criticisedItems[0] ? ` Top complaint: “${firstSentence(criticisedItems[0].text, 90)}”` : '';

    const draft: DraftOverview = {
      headline: lead,
      consensus: `Based on the ${n} most-discussed posts and reviews.${praisedLine}${criticisedLine}`.trim(),
      sentiment: { score: sentiment, label },
      praised: praisedItems.map((i) => ({ point: firstSentence(i.text), support: support(share(i.weight)), citations: [i.ref] })),
      criticised: criticisedItems.map((i) => ({ point: firstSentence(i.text), support: support(share(i.weight)), citations: [i.ref] })),
      debated,
      standoutMoments: moments,
      confidence: n >= 60 ? 'high' : n >= 20 ? 'medium' : 'low',
    };
    return { draft, provider: 'preview', model: 'preview-extractive-1', usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, costUsd: 0, outcome: 'success' };
  }
}
