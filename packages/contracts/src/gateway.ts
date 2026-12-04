import { z } from 'zod';
import { Episode, EpisodeSummary, RemoteShow, Show, ShowSummary } from './catalog.ts';
import { Handle, Id, Ok, PageQuery, Position, page } from './common.ts';
import { Post, PostBody, PostSort, Thread, ThreadBody } from './discussion.ts';
import { LoginBody, Me, PublicUser, RegisterBody, UpdateProfileBody, UserLite } from './identity.ts';
import { OverviewStatus } from './insight.ts';
import { Activity, LogBody, LogEntry, Progress, UserStats } from './journal.ts';
import { defineRoute } from './route.ts';

/** Public API served by the gateway at /api/v1. These are the shapes the web app reads. */

export const PostView = Post.extend({ author: UserLite });
export type PostView = z.infer<typeof PostView>;
export type PostNodeView = PostView & { replies: PostNodeView[] };
export const PostNodeView: z.ZodType<PostNodeView> = PostView.extend({
  get replies() {
    return z.array(PostNodeView);
  },
});

export const ReviewView = LogEntry.extend({ author: UserLite });
export type ReviewView = z.infer<typeof ReviewView>;

export const ActivityView = Activity.extend({
  actor: UserLite,
  show: ShowSummary.nullable(),
});
export type ActivityView = z.infer<typeof ActivityView>;

export const Spoiler = z.object({
  /** True when the reader has not watched this far: thread and overview start face-down. */
  locked: z.boolean(),
  position: Position.nullable(),
});
export type Spoiler = z.infer<typeof Spoiler>;

/** Parts of a page that could not load. The page still renders without them. */
export const Degraded = z.array(z.enum(['catalog', 'discussion', 'journal', 'insight', 'identity']));

export const EpisodePage = z.object({
  show: ShowSummary,
  episode: Episode,
  seasonEpisodes: z.array(EpisodeSummary),
  thread: Thread.nullable(),
  overview: OverviewStatus.nullable(),
  me: z.object({ logs: z.array(LogEntry), progress: Progress.nullable() }).nullable(),
  spoiler: Spoiler,
  degraded: Degraded,
});
export type EpisodePage = z.infer<typeof EpisodePage>;

export const ShowPage = z.object({
  show: Show,
  episodes: z.array(EpisodeSummary),
  overview: OverviewStatus.nullable(),
  /** The show overview covers seasons up to and including this one (null = none fits yet). */
  overviewThroughSeason: z.number().int().nullable(),
  threads: z.array(Thread),
  reviews: z.array(ReviewView),
  progress: Progress.nullable(),
  degraded: Degraded,
});
export type ShowPage = z.infer<typeof ShowPage>;

export const TonightItem = z.object({
  show: ShowSummary,
  episode: EpisodeSummary,
  postCount: z.number().int(),
  threadId: Id.nullable(),
  spoiler: Spoiler,
});
export type TonightItem = z.infer<typeof TonightItem>;

export const HomePage = z.object({
  tonight: z.array(TonightItem),
  continueWatching: z.array(
    z.object({ show: ShowSummary, progress: Progress, next: EpisodeSummary.nullable() }),
  ),
  feed: z.array(ActivityView),
  trending: z.array(
    z.object({ thread: Thread, show: ShowSummary, recentPosts: z.number().int(), spoiler: Spoiler }),
  ),
  degraded: Degraded,
});
export type HomePage = z.infer<typeof HomePage>;

export const UserPage = z.object({
  user: PublicUser.extend({ isFollowing: z.boolean() }),
  stats: UserStats,
  diary: z.array(LogEntry.extend({ show: ShowSummary.nullable(), episodeName: z.string().nullable() })),
  degraded: Degraded,
});
export type UserPage = z.infer<typeof UserPage>;

export const Session = z.object({ user: Me.nullable() });

export const RumMetric = z.object({
  name: z.enum(['LCP', 'INP', 'CLS', 'FCP', 'TTFB']),
  value: z.number().min(0).max(120_000),
  route: z.string().max(100),
  rating: z.enum(['good', 'needs-improvement', 'poor']),
});

export const gatewayRoutes = {
  session: defineRoute({ method: 'GET', path: '/v1/session', summary: 'Who is signed in', auth: 'optional', response: Session }),
  register: defineRoute({
    method: 'POST',
    path: '/v1/auth/register',
    summary: 'Create an account and sign in',
    auth: 'none',
    status: 201,
    body: RegisterBody,
    response: Session,
  }),
  login: defineRoute({ method: 'POST', path: '/v1/auth/login', summary: 'Sign in', auth: 'none', body: LoginBody, response: Session }),
  logout: defineRoute({ method: 'POST', path: '/v1/auth/logout', summary: 'Sign out', auth: 'optional', response: Ok }),
  updateMe: defineRoute({ method: 'PATCH', path: '/v1/me', summary: 'Update your profile', auth: 'user', body: UpdateProfileBody, response: Me }),

  home: defineRoute({ method: 'GET', path: '/v1/pages/home', summary: 'Home page data', auth: 'optional', response: HomePage }),
  showPage: defineRoute({
    method: 'GET',
    path: '/v1/pages/show/:show',
    summary: 'Show page data',
    auth: 'optional',
    params: z.object({ show: z.string().min(1).max(120) }),
    response: ShowPage,
  }),
  episodePage: defineRoute({
    method: 'GET',
    path: '/v1/pages/episode/:show/:season/:number',
    summary: 'Episode page data',
    auth: 'optional',
    params: z.object({
      show: z.string().min(1).max(120),
      season: z.coerce.number().int().min(0),
      number: z.coerce.number().int().min(0),
    }),
    response: EpisodePage,
  }),
  userPage: defineRoute({
    method: 'GET',
    path: '/v1/pages/user/:handle',
    summary: 'Profile page data',
    auth: 'optional',
    params: z.object({ handle: Handle }),
    response: UserPage,
  }),

  search: defineRoute({
    method: 'GET',
    path: '/v1/search',
    summary: 'Search shows',
    auth: 'optional',
    query: z.object({ q: z.string().trim().min(1).max(100) }),
    response: z.object({ items: z.array(ShowSummary), remote: z.array(RemoteShow) }),
  }),
  importShow: defineRoute({
    method: 'POST',
    path: '/v1/shows/import',
    summary: 'Import a show from TVmaze',
    auth: 'user',
    body: z.object({ tvmazeId: z.number().int().positive() }),
    response: z.object({ show: ShowSummary, created: z.boolean() }),
  }),
  browse: defineRoute({
    method: 'GET',
    path: '/v1/shows',
    summary: 'Browse shows',
    auth: 'optional',
    query: z.object({ sort: z.enum(['popular', 'rating', 'recent']).default('popular') }),
    response: z.object({ items: z.array(ShowSummary) }),
  }),

  posts: defineRoute({
    method: 'GET',
    path: '/v1/threads/:id/posts',
    summary: 'Posts in a thread, with authors',
    auth: 'optional',
    params: z.object({ id: Id }),
    query: PageQuery.extend({ sort: PostSort.default('top') }),
    response: page(PostNodeView),
  }),
  createPost: defineRoute({
    method: 'POST',
    path: '/v1/threads/:id/posts',
    summary: 'Post or reply',
    auth: 'user',
    status: 201,
    params: z.object({ id: Id }),
    body: PostBody,
    response: PostView,
  }),
  createThread: defineRoute({
    method: 'POST',
    path: '/v1/threads',
    summary: 'Start a thread',
    auth: 'user',
    status: 201,
    body: ThreadBody,
    response: z.object({ thread: Thread }),
  }),
  vote: defineRoute({
    method: 'PUT',
    path: '/v1/posts/:id/vote',
    summary: 'Vote on a post',
    auth: 'user',
    params: z.object({ id: Id }),
    body: z.object({ value: z.union([z.literal(-1), z.literal(0), z.literal(1)]) }),
    response: z.object({ score: z.number().int(), myVote: z.number().int() }),
  }),
  deletePost: defineRoute({ method: 'DELETE', path: '/v1/posts/:id', summary: 'Delete your post', auth: 'user', params: z.object({ id: Id }), response: Ok }),
  report: defineRoute({
    method: 'POST',
    path: '/v1/posts/:id/report',
    summary: 'Report a post',
    auth: 'user',
    params: z.object({ id: Id }),
    body: z.object({ reason: z.enum(['spoiler', 'abuse', 'spam', 'other']), note: z.string().max(500).optional() }),
    response: Ok,
  }),
  citations: defineRoute({
    method: 'GET',
    path: '/v1/citations',
    summary: 'The posts and reviews an AI overview cites',
    auth: 'optional',
    query: z.object({ ids: z.string().max(4000) }),
    response: z.object({ posts: z.array(PostView), reviews: z.array(ReviewView) }),
  }),

  log: defineRoute({
    method: 'POST',
    path: '/v1/logs',
    summary: 'Log an episode',
    auth: 'user',
    status: 201,
    body: LogBody.omit({ runtime: true }),
    response: z.object({ log: LogEntry, progress: Progress }),
  }),
  deleteLog: defineRoute({ method: 'DELETE', path: '/v1/logs/:id', summary: 'Delete a log', auth: 'user', params: z.object({ id: Id }), response: Ok }),
  setProgress: defineRoute({
    method: 'PUT',
    path: '/v1/progress/:showId',
    summary: 'Set where you are in a show',
    auth: 'user',
    params: z.object({ showId: Id }),
    body: Position,
    response: Progress,
  }),
  reviews: defineRoute({
    method: 'GET',
    path: '/v1/reviews',
    summary: 'Reviews for a show or episode',
    auth: 'optional',
    query: z.object({
      showId: Id,
      season: z.coerce.number().int().optional(),
      episode: z.coerce.number().int().optional(),
      cursor: z.string().optional(),
    }),
    response: page(ReviewView),
  }),
  feed: defineRoute({ method: 'GET', path: '/v1/feed', summary: 'Your feed', auth: 'user', query: PageQuery, response: page(ActivityView) }),
  follow: defineRoute({ method: 'PUT', path: '/v1/users/:id/follow', summary: 'Follow', auth: 'user', params: z.object({ id: Id }), response: Ok }),
  unfollow: defineRoute({ method: 'DELETE', path: '/v1/users/:id/follow', summary: 'Unfollow', auth: 'user', params: z.object({ id: Id }), response: Ok }),

  rum: defineRoute({
    method: 'POST',
    path: '/v1/rum',
    summary: 'Web vitals from the browser',
    auth: 'none',
    body: z.object({ metrics: z.array(RumMetric).max(20) }),
    response: Ok,
  }),
} as const;
