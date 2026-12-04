import type { PostNodeView } from '@episodic/contracts';

export type Posts = PostNodeView[];

/** Applies `change` to one post wherever it sits in the tree. */
export function updatePost(posts: Posts, id: string, change: (p: PostNodeView) => PostNodeView): Posts {
  return posts.map((p) => {
    if (p.id === id) return change(p);
    return p.replies.length ? { ...p, replies: updatePost(p.replies, id, change) } : p;
  });
}

/** Adds a post: replies go under their parent, new threads go first. Never adds one twice. */
export function addPost(posts: Posts, post: PostNodeView): Posts {
  if (hasPost(posts, post.id)) return posts;
  if (!post.parentId) return [post, ...posts];
  return updatePost(posts, post.parentId, (p) => ({
    ...p,
    replyCount: p.replyCount + 1,
    replies: [...p.replies, post],
  }));
}

export function replacePost(posts: Posts, id: string, post: PostNodeView): Posts {
  return updatePost(posts, id, (p) => ({ ...post, replies: p.replies }));
}

export function removePost(posts: Posts, id: string): Posts {
  return posts
    .filter((p) => p.id !== id)
    .map((p) => (p.replies.length ? { ...p, replies: removePost(p.replies, id) } : p));
}

export function hasPost(posts: Posts, id: string): boolean {
  return posts.some((p) => p.id === id || hasPost(p.replies, id));
}

/** The score after a reader's vote goes from `from` to `to`. */
export const votedScore = (score: number, from: number, to: number) => score - from + to;
