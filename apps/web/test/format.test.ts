import type { EpisodeSummary } from '@episodic/contracts';
import { describe, expect, it } from 'vitest';
import { ago, airDate, average, cardState, cardTone, count, nextUp, ratingStep, safeNext, stars } from '../lib/format';

const ep = (season: number, number: number, aired = true) => ({ season, number, aired }) as EpisodeSummary;

describe('ratings', () => {
  it('shows 1–10 as half stars', () => {
    expect([1, 2, 9, 10].map(stars)).toEqual(['0.5', '1', '4.5', '5']);
    expect(average(8.46)).toBe('4.2');
    expect(average(null)).toBeNull();
  });

  it('puts every average on one of five steps', () => {
    expect([null, 0, 4.9, 5, 6.5, 7.5, 8.5, 10].map(ratingStep)).toEqual([0, 1, 1, 2, 3, 4, 5, 5]);
  });
});

describe('spoiler cards', () => {
  const at = { season: 1, episode: 2 };
  const list = [ep(1, 1), ep(1, 2), ep(1, 3), ep(2, 1), ep(2, 2, false), ep(0, 1)];

  it('finds the next aired episode across seasons and skips specials', () => {
    expect(nextUp(list, at)).toEqual({ season: 1, episode: 3 });
    expect(nextUp(list, { season: 1, episode: 3 })).toEqual({ season: 2, episode: 1 });
    expect(nextUp(list, { season: 2, episode: 1 })).toBeNull();
    expect(nextUp(list, null)).toBeNull();
  });

  it('turns everything past the next episode face down', () => {
    const next = nextUp(list, at);
    expect(list.slice(0, 5).map((e) => cardState(e, at, next))).toEqual(['watched', 'watched', 'next', 'facedown', 'upcoming']);
  });

  it('leaves aired cards open when the reader has not said where they are', () => {
    expect(cardState(ep(3, 1), null, null)).toBe('open');
  });
});

describe('card tone', () => {
  const now = Date.parse('2026-12-03T12:00:00Z');
  const aired = (airstamp: string | null) => ({ airstamp, rating: { average: 8.8 } });
  it('is red for three days, then follows the rating', () => {
    expect(cardTone(aired('2026-12-03T02:00:00Z'), false, now)).toBe('tonight');
    expect(cardTone(aired('2026-11-29T02:00:00Z'), true, now)).toBe(5);
  });
  it('never gives away a rating while face down, or colours an episode that has not aired', () => {
    expect(cardTone(aired('2026-11-29T02:00:00Z'), false, now)).toBe(0);
    expect(cardTone({ airstamp: '2026-12-09T02:00:00Z', rating: { average: null } }, false, now)).toBe(0);
  });
});

describe('dates and counts', () => {
  it('says how long ago', () => {
    const now = Date.parse('2026-12-03T12:00:00Z');
    expect(ago('2026-12-03T11:59:40Z', now)).toBe('just now');
    expect(ago('2026-12-03T11:57:00Z', now)).toBe('3 minutes ago');
    expect(ago('2026-12-02T11:00:00Z', now)).toBe('yesterday');
  });

  it('never shifts an air date across midnight', () => {
    expect(airDate('2026-11-30', new Date('2026-12-03T00:00:00Z'))).toBe('Nov 30');
    expect(airDate('2019-01-01', new Date('2026-12-03T00:00:00Z'))).toBe('Jan 1, 2019');
    expect(airDate(null)).toBe('No date yet');
  });

  it('counts one and many', () => {
    expect([count(1, 'reply', 'replies'), count(0, 'post'), count(1200, 'post')]).toEqual(['1 reply', '0 posts', '1,200 posts']);
  });
});

describe('safeNext', () => {
  it.each(['//evil.example', '/\\evil.example', 'https://evil.example', 'javascript:alert(1)', '/\t/evil.example', '/\n/evil.example', undefined])(
    'refuses %j',
    (next) => expect(safeNext(next)).toBe('/'),
  );
  it('keeps same-site paths', () => expect(safeNext('/shows/a/1/2?sort=new#thread')).toBe('/shows/a/1/2?sort=new#thread'));
});
