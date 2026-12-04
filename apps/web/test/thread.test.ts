import type { PostNodeView } from '@episodic/contracts';
import { describe, expect, it } from 'vitest';
import { addPost, hasPost, removePost, replacePost, updatePost, votedScore } from '../lib/thread';

const post = (id: string, parentId: string | null = null, replies: PostNodeView[] = []) =>
  ({ id, parentId, replies, replyCount: replies.length, score: 1 }) as PostNodeView;
const tree = () => [post('a', null, [post('b', 'a', [post('c', 'b')])]), post('d')];

describe('thread tree', () => {
  it('updates a nested post without touching the others', () => {
    const before = tree();
    const after = updatePost(before, 'c', (p) => ({ ...p, score: 9 }));
    expect(after[0]!.replies[0]!.replies[0]!.score).toBe(9);
    expect(before[0]!.replies[0]!.replies[0]!.score).toBe(1);
    expect(after[1]).toBe(before[1]);
  });

  it('puts new posts first, replies under their parent, and never adds one twice', () => {
    expect(addPost(tree(), post('e')).map((p) => p.id)).toEqual(['e', 'a', 'd']);
    const replied = addPost(tree(), post('e', 'c'));
    expect(replied[0]!.replies[0]!.replies[0]).toMatchObject({ replyCount: 1, replies: [{ id: 'e' }] });
    expect(addPost(replied, post('e', 'c'))).toBe(replied);
  });

  it('swaps a pending post for the saved one and keeps its replies', () => {
    const out = replacePost([post('tmp', null, [post('r', 'tmp')])], 'tmp', post('real'));
    expect(out[0]).toMatchObject({ id: 'real', replies: [{ id: 'r' }] });
  });

  it('removes at any depth', () => {
    expect(hasPost(tree(), 'c')).toBe(true);
    expect(hasPost(removePost(tree(), 'c'), 'c')).toBe(false);
    expect(hasPost(removePost(tree(), 'a'), 'b')).toBe(false);
  });

  it('moves a score by the change in vote', () => {
    expect([votedScore(5, 0, 1), votedScore(5, 1, 0), votedScore(5, 1, -1)]).toEqual([6, 4, 3]);
  });
});
