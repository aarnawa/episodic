import { z } from 'zod';
import { Id, IdList, IsoDateTime, Ok, PageQuery, type Position, page } from './common.ts';
import { defineRoute } from './route.ts';

export const ThreadScope = z.enum(['show', 'season', 'episode']);
export type ThreadScope = z.infer<typeof ThreadScope>;

export const Thread = z.object({
  id: Id,
  showId: Id,
  scope: ThreadScope,
  season: z.number().int().nullable(),
  episode: z.number().int().nullable(),
  kind: z.enum(['main', 'user']),
  title: z.string(),
  authorId: Id.nullable(),
  postCount: z.number().int(),
  lastPostAt: IsoDateTime.nullable(),
  createdAt: IsoDateTime,
});
export type Thread = z.infer<typeof Thread>;

export const Post = z.object({
  id: Id,
  threadId: Id,
  parentId: Id.nullable(),
  depth: z.number().int().min(0).max(2),
  authorId: Id,
  body: z.string(),
  html: z.string(),
  score: z.number().int(),
  myVote: z.union([z.literal(-1), z.literal(0), z.literal(1)]),
  replyCount: z.number().int(),
  /** Set when the author says the post discusses episodes after this one. */
  mentionsLater: z.boolean(),
  state: z.enum(['visible', 'deleted', 'hidden']),
  createdAt: IsoDateTime,
  editedAt: IsoDateTime.nullable(),
});
export type Post = z.infer<typeof Post>;

export type PostNode = Post & { replies: PostNode[] };
export const PostNode: z.ZodType<PostNode> = Post.extend({
  get replies() {
    return z.array(PostNode);
  },
});

export const PostSort = z.enum(['top', 'new', 'controversial']);

export const PostBody = z.object({
  parentId: Id.nullable().default(null),
  body: z.string().trim().min(1, 'Say something first').max(10_000),
  mentionsLater: z.boolean().default(false),
});

export const ThreadBody = z.object({
  showId: Id,
  season: z.number().int().min(0).nullable().default(null),
  episode: z.number().int().min(0).nullable().default(null),
  title: z.string().trim().min(3).max(140),
  body: z.string().trim().min(1).max(10_000),
});

export const InternalPost = z.object({
  id: Id,
  threadId: Id,
  parentId: Id.nullable(),
  authorId: Id,
  body: z.string(),
  score: z.number().int(),
  replyCount: z.number().int(),
  season: z.number().int().nullable(),
  episode: z.number().int().nullable(),
  mentionsLater: z.boolean(),
  createdAt: IsoDateTime,
});
export type InternalPost = z.infer<typeof InternalPost>;

export const PostScopeQuery = z.object({
  showId: Id,
  season: z.coerce.number().int().min(0).optional(),
  episode: z.coerce.number().int().min(0).optional(),
  /** Only include posts from episodes at or before this point (spoiler scope for show overviews). */
  throughSeason: z.coerce.number().int().min(0).optional(),
  throughEpisode: z.coerce.number().int().min(0).optional(),
});

export const TrendingThread = z.object({ thread: Thread, recentPosts: z.number().int() });

export const discussionRoutes = {
  episodeThread: defineRoute({
    method: 'GET',
    path: '/threads/episode/:showId/:season/:episode',
    summary: "An episode's main thread, created on first visit",
    auth: 'none',
    params: z.object({
      showId: Id,
      season: z.coerce.number().int().min(0),
      episode: z.coerce.number().int().min(0),
    }),
    response: Thread,
  }),
  thread: defineRoute({
    method: 'GET',
    path: '/threads/:id',
    summary: 'A thread',
    auth: 'none',
    params: z.object({ id: Id }),
    response: Thread,
  }),
  threads: defineRoute({
    method: 'GET',
    path: '/threads',
    summary: "A show's threads",
    auth: 'none',
    query: z.object({
      showId: Id,
      scope: z.enum(['show', 'season', 'episode', 'all']).default('all'),
      sort: z.enum(['active', 'new']).default('active'),
      limit: z.coerce.number().int().min(1).max(50).default(20),
    }),
    response: z.object({ items: z.array(Thread) }),
  }),
  createThread: defineRoute({
    method: 'POST',
    path: '/threads',
    summary: 'Start a thread about a show, season or episode',
    auth: 'user',
    status: 201,
    body: ThreadBody,
    response: z.object({ thread: Thread, post: Post }),
  }),
  posts: defineRoute({
    method: 'GET',
    path: '/threads/:id/posts',
    summary: 'Top-level posts with up to two levels of replies',
    auth: 'optional',
    params: z.object({ id: Id }),
    query: PageQuery.extend({ sort: PostSort.default('top') }),
    response: page(PostNode),
  }),
  createPost: defineRoute({
    method: 'POST',
    path: '/threads/:id/posts',
    summary: 'Post or reply in a thread',
    auth: 'user',
    status: 201,
    params: z.object({ id: Id }),
    body: PostBody,
    response: Post,
  }),
  vote: defineRoute({
    method: 'PUT',
    path: '/posts/:id/vote',
    summary: 'Vote on a post',
    auth: 'user',
    params: z.object({ id: Id }),
    body: z.object({ value: z.union([z.literal(-1), z.literal(0), z.literal(1)]) }),
    response: z.object({ score: z.number().int(), myVote: z.number().int() }),
  }),
  deletePost: defineRoute({
    method: 'DELETE',
    path: '/posts/:id',
    summary: 'Delete your post',
    auth: 'user',
    params: z.object({ id: Id }),
    response: Ok,
  }),
  report: defineRoute({
    method: 'POST',
    path: '/posts/:id/report',
    summary: 'Report a post to the moderators',
    auth: 'user',
    params: z.object({ id: Id }),
    body: z.object({ reason: z.enum(['spoiler', 'abuse', 'spam', 'other']), note: z.string().max(500).optional() }),
    response: Ok,
  }),
  hide: defineRoute({
    method: 'POST',
    path: '/posts/:id/hide',
    summary: 'Hide a post (admins)',
    auth: 'admin',
    params: z.object({ id: Id }),
    response: Ok,
  }),
  postsByIds: defineRoute({
    method: 'GET',
    path: '/posts',
    summary: 'Posts by id, used to open AI overview citations',
    auth: 'optional',
    query: z.object({ ids: IdList }),
    response: z.object({ items: z.array(Post) }),
  }),
  trending: defineRoute({
    method: 'GET',
    path: '/threads/trending',
    summary: 'Threads with the most new posts recently',
    auth: 'none',
    query: z.object({
      hours: z.coerce.number().int().min(1).max(168).default(48),
      limit: z.coerce.number().int().min(1).max(30).default(10),
    }),
    response: z.object({ items: z.array(TrendingThread) }),
  }),
  internalPosts: defineRoute({
    method: 'GET',
    path: '/internal/posts',
    summary: 'Posts in a scope for the AI overview',
    auth: 'internal',
    query: PostScopeQuery.extend({ limit: z.coerce.number().int().min(1).max(2000).default(600) }),
    response: z.object({ items: z.array(InternalPost), total: z.number().int() }),
  }),
} as const;

export type { Position };
