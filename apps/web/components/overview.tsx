import type { OverviewStatus } from '@episodic/contracts';
import { ago, code, count } from '@/lib/format';
import { Citations, type Cite } from './citations';

const SUPPORT = { most: 'Most people', many: 'Many people', some: 'Some people', few: 'A few people' } as const;
const SENTIMENT = { loved: 'Loved it', liked: 'Liked it', mixed: 'Mixed', disliked: 'Disliked it', hated: 'Hated it' } as const;

/**
 * What the room thinks, with receipts. A solid outline means it is current; dashed means a newer
 * one is being written.
 */
export function OverviewCard({
  status,
  title,
  id = 'overview',
}: {
  status: OverviewStatus | null;
  title: string;
  id?: string;
}) {
  if (!status) {
    return (
      <section aria-labelledby={id} className="overview p-5" data-fresh="false">
        <h2 id={id} className="text-xl">{title}</h2>
        <p className="mt-2 text-sm text-soft">The overview can’t load right now. The rest of the page still works.</p>
      </section>
    );
  }
  const o = status.overview;
  if (!o) {
    const waiting = status.state === 'pending';
    return (
      <section aria-labelledby={id} className="overview p-5" data-fresh="false">
        <h2 id={id} className="text-xl">{title}</h2>
        <p className="mt-2 text-sm text-soft">
          {waiting
            ? 'The first overview is being written. It shows up here in a moment.'
            : `${count(status.postsNeeded, 'more post')} and the room has a summary. Say what you thought.`}
        </p>
      </section>
    );
  }

  const c = o.content;
  const preview = o.provider === 'preview';
  const points = [
    { heading: 'Praised', items: c.praised },
    { heading: 'Criticised', items: c.criticised },
  ].filter((g) => g.items.length > 0);
  const cites = (list: Array<{ postId: string; kind: 'post' | 'review' }>): Cite[] =>
    list.map((x) => ({ id: x.postId, kind: x.kind }));
  // −1…1 → 0…100, the exact place on the scale.
  const at = ((c.sentiment.score + 1) / 2) * 100;

  return (
    <section aria-labelledby={id} className="overview" data-fresh={status.regenerating ? 'false' : 'true'}>
      <div className="p-5">
        <h2 id={id} className="text-2xl">{c.headline}</h2>
        <p className="mt-3 max-w-[68ch]">{c.consensus}</p>

        <div className="mt-4">
          <div className="flex items-baseline justify-between text-sm">
            <span className="font-bold">{SENTIMENT[c.sentiment.label]}</span>
            <span className="text-soft">{c.confidence === 'low' ? 'Early read, few posts' : c.confidence === 'medium' ? 'Fairly settled' : 'Well settled'}</span>
          </div>
          <div
            className="relative mt-2 h-2 rounded-full bg-tint"
            role="img"
            aria-label={`Sentiment ${c.sentiment.score.toFixed(2)} on a scale from minus 1, hated it, to 1, loved it`}
          >
            <span className="absolute inset-y-0 left-1/2 w-0.5 bg-(--line-strong)" />
            <span
              className="absolute top-1/2 size-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-(--card) bg-(--blue-fill)"
              style={{ left: `${at}%` }}
            />
          </div>
        </div>

        {points.map((group) => (
          <div key={group.heading} className="mt-5">
            <h3 className="text-lg">{group.heading}</h3>
            <ul className="mt-1.5 grid gap-2.5">
              {group.items.map((p, i) => (
                <li key={i} className="text-sm">
                  {p.point} <span className="text-soft">{SUPPORT[p.support]}.</span>{' '}
                  <Citations cites={cites(p.citations)} />
                </li>
              ))}
            </ul>
          </div>
        ))}

        {c.debated.length > 0 && (
          <div className="mt-5">
            <h3 className="text-lg">Argued about</h3>
            <ul className="mt-1.5 grid gap-2.5">
              {c.debated.map((d, i) => (
                <li key={i} className="text-sm">
                  <span className="font-bold">{d.topic}</span>
                  {d.sides.length > 0 && <>: {d.sides.join(' Others: ')}</>} <Citations cites={cites(d.citations)} />
                </li>
              ))}
            </ul>
          </div>
        )}

        {c.standoutMoments.length > 0 && (
          <div className="mt-5">
            <h3 className="text-lg">Moments people keep mentioning</h3>
            <ul className="mt-1.5 grid gap-2.5">
              {c.standoutMoments.map((m, i) => (
                <li key={i} className="text-sm">
                  {m.moment} <Citations cites={cites(m.citations)} />
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      <div className="border-t border-line px-5 py-3 text-xs text-soft">
        <p>
          {preview ? 'Preview overview, picked from posts without AI. ' : 'Written by Claude. '}
          Based on {o.inputPosts.toLocaleString('en')} of {count(o.totalPosts, 'post')}
          {o.inputReviews > 0 && <> and {count(o.inputReviews, 'review')}</>}.
          {' '}Covers up to {code(o.through.season, o.through.episode)}.
        </p>
        <p className="mt-0.5">
          {status.regenerating ? 'A newer one is being written. ' : ''}
          Updated <time dateTime={o.generatedAt} suppressHydrationWarning>{ago(o.generatedAt)}</time>.
        </p>
      </div>
    </section>
  );
}
