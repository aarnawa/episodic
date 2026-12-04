import {
  discussionRoutes as r,
  episodeCode,
  liveChannel,
  type InternalPost,
  type Post,
  type PostNode,
  type Thread,
} from '@episodic/contracts';
import type { EventPublisher } from '@episodic/events';
import {
  conflict,
  counter,
  createServer,
  decodeCursor,
  encodeCursor,
  notFound,
  route,
  uuidv7,
  type App,
  type InternalAuth,
  type Logger,
  type ReadinessCheck,
} from '@episodic/service-kit';
import { and, asc, desc, eq, gt, inArray, isNull, ne, or, sql, type SQL } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type * as schema from './db/schema.ts';
import { posts, reports, threads, votes, type PostRow, type ThreadRow } from './db/schema.ts';
import { excerpt, renderPost } from './render.ts';

export type Db = NodePgDatabase<typeof schema>;
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

export interface Deps {
  db: Db;
  events: EventPublisher;
  auth: InternalAuth;
  logger: Logger;
  readiness?: ReadinessCheck[];
  /** Distinct reports that hide a post until a moderator looks. */
  autoHideReports?: number;
}

const postsCreated = counter({
  name: 'discussion_posts_total',
  help: 'Posts written, by thread scope (show, season, episode)',
  labelNames: ['scope'] as const,
});
const votesCast = counter({
  name: 'discussion_votes_total',
  help: 'Votes cast, by value (up, down, clear)',
  labelNames: ['value'] as const,
});
const reportsFiled = counter({
  name: 'discussion_reports_total',
  help: 'Posts reported, by reason',
  labelNames: ['reason'] as const,
});

const REPLIES_PER_PARENT = 50;

export const toThread = (t: ThreadRow): Thread => ({
  id: t.id,
  showId: t.showId,
  scope: t.scope,
  season: t.season,
  episode: t.episode,
  kind: t.kind,
  title: t.title,
  authorId: t.authorId,
  postCount: t.postCount,
  lastPostAt: t.lastPostAt?.toISOString() ?? null,
  createdAt: t.createdAt.toISOString(),
});

const toPost = (p: PostRow, myVote = 0): Post => {
  const visible = p.state === 'visible';
  return {
    id: p.id,
    threadId: p.threadId,
    parentId: p.parentId,
    depth: p.depth,
    authorId: p.authorId,
    body: visible ? p.body : '',
    html: visible ? p.html : '',
    score: p.score,
    myVote: (myVote === 1 || myVote === -1 ? myVote : 0) as -1 | 0 | 1,
    replyCount: p.replyCount,
    mentionsLater: p.mentionsLater,
    state: p.state,
    createdAt: p.createdAt.toISOString(),
    editedAt: p.editedAt?.toISOString() ?? null,
  };
};

export const mainThreadTitle = (scope: Thread['scope'], season: number | null, episode: number | null) =>
  scope === 'episode' ? `${episodeCode(season ?? 0, episode ?? 0)} discussion` : scope === 'season' ? `Season ${season} discussion` : 'General discussion';

/** Get-or-create the main thread for a show, season or episode. */
export async function ensureMainThread(
  db: Db | Tx,
  key: { showId: string; scope: Thread['scope']; season: number | null; episode: number | null },
): Promise<{ thread: ThreadRow; created: boolean }> {
  const inserted = await db
    .insert(threads)
    .values({ id: uuidv7(), kind: 'main', title: mainThreadTitle(key.scope, key.season, key.episode), ...key })
    .onConflictDoNothing()
    .returning();
  if (inserted[0]) return { thread: inserted[0], created: true };
  const [existing] = await db
    .select()
    .from(threads)
    .where(
      and(
        eq(threads.showId, key.showId),
        eq(threads.scope, key.scope),
        eq(threads.kind, 'main'),
        sql`coalesce(${threads.season}, -1) = ${key.season ?? -1}`,
        sql`coalesce(${threads.episode}, -1) = ${key.episode ?? -1}`,
      ),
    )
    .limit(1);
  return { thread: existing!, created: false };
}

const controversy = sql`case when ${posts.upvotes} > 0 and ${posts.downvotes} > 0
  then power((${posts.upvotes} + ${posts.downvotes})::float, least(${posts.upvotes}, ${posts.downvotes})::float / greatest(${posts.upvotes}, ${posts.downvotes}))
  else 0 end`;

export async function buildApp(deps: Deps): Promise<App> {
  const { db, events, logger } = deps;
  const autoHide = deps.autoHideReports ?? 5;
  const app = await createServer({ name: 'discussion', logger, auth: deps.auth, readiness: deps.readiness });

  const threadOr404 = async (id: string) => {
    const [t] = await db.select().from(threads).where(eq(threads.id, id)).limit(1);
    if (!t) throw notFound('That thread');
    return t;
  };

  const myVotes = async (userId: string | undefined, ids: string[]) => {
    if (!userId || !ids.length) return new Map<string, number>();
    const rows = await db
      .select({ postId: votes.postId, value: votes.value })
      .from(votes)
      .where(and(eq(votes.userId, userId), inArray(votes.postId, ids)));
    return new Map(rows.map((v) => [v.postId, v.value]));
  };

  /** Insert a post and keep thread and parent counters right. */
  const writePost = async (
    tx: Tx,
    thread: ThreadRow,
    authorId: string,
    body: string,
    mentionsLater: boolean,
    parent: PostRow | null,
  ) => {
    const id = uuidv7();
    // Replies nest two levels deep; replying deeper attaches to the same conversation at depth 2.
    const attachTo = parent && parent.depth >= 2 ? { id: parent.parentId!, depth: 1, rootId: parent.rootId } : parent;
    const [post] = await tx
      .insert(posts)
      .values({
        id,
        threadId: thread.id,
        parentId: attachTo?.id ?? null,
        rootId: attachTo?.rootId ?? id,
        depth: attachTo ? attachTo.depth + 1 : 0,
        authorId,
        body,
        html: renderPost(body),
        mentionsLater,
      })
      .returning();
    const [updated] = await tx
      .update(threads)
      .set({ postCount: sql`${threads.postCount} + 1`, lastPostAt: post!.createdAt })
      .where(eq(threads.id, thread.id))
      .returning({ postCount: threads.postCount });
    if (attachTo) {
      await tx.update(posts).set({ replyCount: sql`${posts.replyCount} + 1` }).where(eq(posts.id, attachTo.id));
    }
    return { post: post!, postCount: updated!.postCount };
  };

  const announcePost = async (thread: ThreadRow, post: PostRow, postCount: number) => {
    postsCreated.inc({ scope: thread.scope });
    const envelope = await events.publish('post.created', {
      postId: post.id,
      threadId: thread.id,
      parentId: post.parentId,
      showId: thread.showId,
      scope: thread.scope,
      season: thread.season,
      episode: thread.episode,
      authorId: post.authorId,
      excerpt: excerpt(post.body),
      threadPostCount: postCount,
    });
    await events.live(liveChannel.thread(thread.id), {
      kind: 'post.created',
      threadId: thread.id,
      postId: post.id,
      parentId: post.parentId,
      authorId: post.authorId,
      occurredAt: envelope.occurredAt,
    });
  };

  route(app, r.episodeThread, async ({ params }) => {
    const { thread, created } = await ensureMainThread(db, {
      showId: params.showId,
      scope: 'episode',
      season: params.season,
      episode: params.episode,
    });
    if (created) {
      await events.publish('thread.created', {
        threadId: thread.id,
        showId: thread.showId,
        scope: thread.scope,
        season: thread.season,
        episode: thread.episode,
        authorId: null,
        title: thread.title,
      });
    }
    return toThread(thread);
  });

  route(app, r.thread, async ({ params }) => toThread(await threadOr404(params.id)));

  route(app, r.threads, async ({ query }) => {
    const rows = await db
      .select()
      .from(threads)
      .where(
        and(
          eq(threads.showId, query.showId),
          query.scope !== 'all' ? eq(threads.scope, query.scope) : undefined,
          // Main threads exist for every episode; list only the ones with something in them.
          or(eq(threads.kind, 'user'), gt(threads.postCount, 0)),
        ),
      )
      .orderBy(
        ...(query.sort === 'new'
          ? [desc(threads.createdAt)]
          : [sql`${threads.lastPostAt} desc nulls last`, desc(threads.createdAt)]),
      )
      .limit(query.limit);
    return { items: rows.map(toThread) };
  });

  route(app, r.createThread, async ({ body, user }) => {
    const scope = body.episode !== null ? 'episode' : body.season !== null ? 'season' : 'show';
    const { thread, post, postCount } = await db.transaction(async (tx) => {
      const [thread] = await tx
        .insert(threads)
        .values({
          id: uuidv7(),
          showId: body.showId,
          scope,
          season: body.season,
          episode: scope === 'episode' ? body.episode : null,
          kind: 'user',
          title: body.title,
          authorId: user.id,
        })
        .returning();
      const written = await writePost(tx, thread!, user.id, body.body, false, null);
      return { thread: { ...thread!, postCount: written.postCount, lastPostAt: written.post.createdAt }, ...written };
    });
    await events.publish('thread.created', {
      threadId: thread.id,
      showId: thread.showId,
      scope: thread.scope,
      season: thread.season,
      episode: thread.episode,
      authorId: user.id,
      title: thread.title,
    });
    await announcePost(thread, post, postCount);
    return { thread: toThread(thread), post: toPost(post) };
  });

  route(app, r.posts, async ({ params, query, user }) => {
    await threadOr404(params.id);
    const offset = decodeCursor<{ o: number }>(query.cursor)?.o ?? 0;
    const order =
      query.sort === 'new'
        ? [desc(posts.createdAt)]
        : query.sort === 'controversial'
          ? [desc(controversy), desc(posts.createdAt)]
          : [desc(posts.score), desc(posts.createdAt)];
    const roots = await db
      .select()
      .from(posts)
      .where(
        and(
          eq(posts.threadId, params.id),
          isNull(posts.parentId),
          // Removed posts stay only as placeholders that hold their replies together.
          or(eq(posts.state, 'visible'), gt(posts.replyCount, 0)),
        ),
      )
      .orderBy(...order)
      .limit(query.limit + 1)
      .offset(offset);
    const page = roots.slice(0, query.limit);
    const replies = page.length
      ? (
          await db.execute<{ id: string }>(sql`
            select id from (
              select id, row_number() over (partition by parent_id order by created_at asc) as rn
              from ${posts}
              where ${inArray(posts.rootId, page.map((p) => p.id))} and depth > 0
            ) ranked where rn <= ${REPLIES_PER_PARENT}`)
        ).rows.map((x) => x.id)
      : [];
    const replyRows = replies.length
      ? await db.select().from(posts).where(inArray(posts.id, replies)).orderBy(asc(posts.createdAt))
      : [];
    const mine = await myVotes(user?.id, [...page.map((p) => p.id), ...replyRows.map((p) => p.id)]);

    const nodes = new Map<string, PostNode>();
    for (const p of [...page, ...replyRows]) nodes.set(p.id, { ...toPost(p, mine.get(p.id)), replies: [] });
    for (const p of replyRows) {
      if (p.state !== 'visible' && p.replyCount === 0) continue;
      nodes.get(p.parentId!)?.replies.push(nodes.get(p.id)!);
    }
    return {
      items: page.map((p) => nodes.get(p.id)!),
      nextCursor: roots.length > query.limit ? encodeCursor({ o: offset + query.limit }) : null,
    };
  });

  route(app, r.createPost, async ({ params, body, user }) => {
    const thread = await threadOr404(params.id);
    let parent: PostRow | null = null;
    if (body.parentId) {
      const [p] = await db
        .select()
        .from(posts)
        .where(and(eq(posts.id, body.parentId), eq(posts.threadId, thread.id)))
        .limit(1);
      if (!p) throw notFound('The post you are replying to');
      if (p.state !== 'visible') throw conflict('That post was removed, so it can’t take new replies.');
      parent = p;
    }
    const { post, postCount } = await db.transaction((tx) =>
      writePost(tx, thread, user.id, body.body, body.mentionsLater, parent),
    );
    await announcePost(thread, post, postCount);
    return toPost(post);
  });

  route(app, r.vote, async ({ params, body, user }) => {
    const result = await db.transaction(async (tx) => {
      const [post] = await tx.select().from(posts).where(eq(posts.id, params.id)).for('update');
      if (!post || post.state !== 'visible') return null;
      if (post.authorId === user.id) throw conflict('You can’t vote on your own post.');
      const [prev] = await tx
        .select({ value: votes.value })
        .from(votes)
        .where(and(eq(votes.postId, post.id), eq(votes.userId, user.id)));
      const old = prev?.value ?? 0;
      const next = body.value;
      if (old === next) return { post, score: post.score, changed: false };
      if (next === 0) {
        await tx.delete(votes).where(and(eq(votes.postId, post.id), eq(votes.userId, user.id)));
      } else {
        await tx
          .insert(votes)
          .values({ postId: post.id, userId: user.id, value: next })
          .onConflictDoUpdate({ target: [votes.postId, votes.userId], set: { value: next } });
      }
      const up = (next === 1 ? 1 : 0) - (old === 1 ? 1 : 0);
      const down = (next === -1 ? 1 : 0) - (old === -1 ? 1 : 0);
      const [updated] = await tx
        .update(posts)
        .set({
          score: sql`${posts.score} + ${next - old}`,
          upvotes: sql`${posts.upvotes} + ${up}`,
          downvotes: sql`${posts.downvotes} + ${down}`,
        })
        .where(eq(posts.id, post.id))
        .returning({ score: posts.score });
      return { post, score: updated!.score, changed: true };
    });
    if (!result) throw notFound('That post');
    if (result.changed) {
      votesCast.inc({ value: body.value === 1 ? 'up' : body.value === -1 ? 'down' : 'clear' });
      const envelope = await events.publish('post.voted', { postId: result.post.id, threadId: result.post.threadId, score: result.score });
      await events.live(liveChannel.thread(result.post.threadId), {
        kind: 'post.voted',
        threadId: result.post.threadId,
        postId: result.post.id,
        score: result.score,
        occurredAt: envelope.occurredAt,
      });
    }
    return { score: result.score, myVote: body.value };
  });

  const removePost = async (id: string, state: 'deleted' | 'hidden', authorId?: string) => {
    const removed = await db.transaction(async (tx) => {
      const [current] = await tx
        .select()
        .from(posts)
        .where(and(eq(posts.id, id), authorId ? eq(posts.authorId, authorId) : undefined))
        .for('update');
      if (!current || current.state === 'deleted' || current.state === state) return null;
      // Deleting clears the text for good; hiding keeps it for moderators.
      await tx
        .update(posts)
        .set({ state, editedAt: new Date(), ...(state === 'deleted' ? { body: '', html: '' } : {}) })
        .where(eq(posts.id, id));
      const [thread] =
        current.state === 'visible'
          ? await tx
              .update(threads)
              .set({ postCount: sql`greatest(${threads.postCount} - 1, 0)` })
              .where(eq(threads.id, current.threadId))
              .returning()
          : await tx.select().from(threads).where(eq(threads.id, current.threadId));
      return { post: current, thread: thread!, wasVisible: current.state === 'visible' };
    });
    if (removed?.wasVisible) {
      await events.publish('post.deleted', { postId: id, threadId: removed.post.threadId, showId: removed.thread.showId });
    }
    return removed;
  };

  route(app, r.deletePost, async ({ params, user }) => {
    if (!(await removePost(params.id, 'deleted', user.id))) throw notFound('That post');
    return { ok: true as const };
  });

  route(app, r.hide, async ({ params }) => {
    const [post] = await db.select({ state: posts.state }).from(posts).where(eq(posts.id, params.id));
    if (!post) throw notFound('That post');
    if (post.state === 'visible') await removePost(params.id, 'hidden');
    return { ok: true as const };
  });

  route(app, r.report, async ({ params, body, user }) => {
    const [post] = await db.select().from(posts).where(eq(posts.id, params.id));
    if (!post) throw notFound('That post');
    const filed = await db
      .insert(reports)
      .values({ postId: post.id, reporterId: user.id, reason: body.reason, note: body.note ?? null })
      .onConflictDoNothing()
      .returning();
    if (filed.length) {
      reportsFiled.inc({ reason: body.reason });
      const [counted] = await db
        .update(posts)
        .set({ reportCount: sql`${posts.reportCount} + 1` })
        .where(eq(posts.id, post.id))
        .returning({ reportCount: posts.reportCount, state: posts.state });
      if (counted && counted.reportCount >= autoHide && counted.state === 'visible') {
        logger.info({ postId: post.id, reports: counted.reportCount }, 'post hidden after reports');
        await removePost(post.id, 'hidden');
      }
    }
    return { ok: true as const };
  });

  route(app, r.postsByIds, async ({ query, user }) => {
    if (!query.ids.length) return { items: [] };
    const ids = [...new Set(query.ids)];
    const rows = await db.select().from(posts).where(inArray(posts.id, ids));
    const mine = await myVotes(user?.id, ids);
    const byId = new Map(rows.map((p) => [p.id, p]));
    return { items: ids.flatMap((id) => (byId.has(id) ? [toPost(byId.get(id)!, mine.get(id))] : [])) };
  });

  route(app, r.trending, async ({ query }) => {
    const since = new Date(Date.now() - query.hours * 3600_000);
    const recent = db.$with('recent').as(
      db
        .select({ threadId: posts.threadId, n: sql<number>`count(*)::int`.as('n') })
        .from(posts)
        .where(and(gt(posts.createdAt, since), eq(posts.state, 'visible')))
        .groupBy(posts.threadId),
    );
    const rows = await db
      .with(recent)
      .select({ thread: threads, n: recent.n })
      .from(recent)
      .innerJoin(threads, eq(threads.id, recent.threadId))
      .orderBy(desc(recent.n), desc(threads.lastPostAt))
      .limit(query.limit);
    return { items: rows.map((x) => ({ thread: toThread(x.thread), recentPosts: Number(x.n) })) };
  });

  route(app, r.internalPosts, async ({ query }) => {
    const conditions: (SQL | undefined)[] = [eq(threads.showId, query.showId), eq(posts.state, 'visible')];
    if (query.episode !== undefined) {
      conditions.push(eq(threads.scope, 'episode'), eq(threads.season, query.season ?? -1), eq(threads.episode, query.episode));
    } else if (query.season !== undefined) {
      conditions.push(eq(threads.season, query.season));
    }
    if (query.throughSeason !== undefined) {
      // Spoiler scope: only threads at or before the reader's position, and no posts that
      // say they discuss later episodes. Show-wide threads can mention anything, so they wait.
      const throughEpisode = query.throughEpisode ?? 10_000;
      conditions.push(
        ne(threads.scope, 'show'),
        sql`(${threads.season}, coalesce(${threads.episode}, 0)) <= (${query.throughSeason}, ${throughEpisode})`,
        eq(posts.mentionsLater, false),
      );
    }
    const where = and(...conditions);
    const [rows, [total]] = await Promise.all([
      db
        .select({ p: posts, season: threads.season, episode: threads.episode })
        .from(posts)
        .innerJoin(threads, eq(threads.id, posts.threadId))
        .where(where)
        .orderBy(desc(posts.score), desc(posts.createdAt))
        .limit(query.limit),
      db
        .select({ n: sql<number>`count(*)::int` })
        .from(posts)
        .innerJoin(threads, eq(threads.id, posts.threadId))
        .where(where),
    ]);
    const items: InternalPost[] = rows.map(({ p, season, episode }) => ({
      id: p.id,
      threadId: p.threadId,
      parentId: p.parentId,
      authorId: p.authorId,
      body: p.body,
      score: p.score,
      replyCount: p.replyCount,
      season,
      episode,
      mentionsLater: p.mentionsLater,
      createdAt: p.createdAt.toISOString(),
    }));
    return { items, total: Number(total?.n ?? 0) };
  });

  return app;
}
