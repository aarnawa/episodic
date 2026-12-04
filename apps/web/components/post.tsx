'use client';
import type { PostNodeView, UserLite } from '@episodic/contracts';
import { useId, useState } from 'react';
import { messageOf, send } from '@/lib/client';
import { ago } from '@/lib/format';
import { Avatar, UserName } from './avatar';
import { Composer } from './composer';
import { DownIcon, MoreIcon, ReplyIcon, UpIcon } from './icons';
import { PostBody } from './post-body';

export interface PostActions {
  me: UserLite | null;
  vote: (post: PostNodeView, value: -1 | 0 | 1) => Promise<void>;
  reply: (parent: PostNodeView, body: string, later: boolean) => Promise<void>;
  remove: (post: PostNodeView) => Promise<void>;
  askSignIn: () => void;
  replyingTo: string | null;
  setReplyingTo: (id: string | null) => void;
}

const REASONS = { spoiler: 'Spoils something', abuse: 'Abusive', spam: 'Spam', other: 'Something else' } as const;

export function Post({ post, actions }: { post: PostNodeView; actions: PostActions }) {
  const menuId = useId();
  const [laterShown, setLaterShown] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const { me } = actions;
  const mine = me?.id === post.authorId;
  const pending = post.id.startsWith('pending-');
  const gone = post.state !== 'visible';

  async function run(fn: () => Promise<unknown>, done?: string) {
    setNote(null);
    try {
      await fn();
      if (done) setNote(done);
    } catch (err) {
      setNote(messageOf(err));
    }
  }
  const vote = (value: -1 | 1) => (me ? run(() => actions.vote(post, post.myVote === value ? 0 : value)) : actions.askSignIn());

  return (
    <li>
      <article
        id={`post-${post.id}`}
        data-post={post.id}
        tabIndex={-1}
        aria-label={gone ? 'Removed post' : `Post by ${post.author.displayName}`}
        className={`scroll-mt-24 rounded-[4px] py-4 target:bg-tint ${pending ? 'opacity-60' : ''}`}
      >
        {gone ? (
          <p className="text-soft line-through decoration-2">{post.state === 'deleted' ? 'Deleted by its author' : 'Hidden by a moderator'}</p>
        ) : (
          <div className="flex gap-3">
            <Avatar user={post.author} size={post.depth === 0 ? 38 : 30} />
            <div className="min-w-0 flex-1">
              <p className="flex flex-wrap items-baseline gap-x-2 text-sm">
                <UserName user={post.author} />
                <a href={`#post-${post.id}`} className="text-soft hover:underline">
                  <time dateTime={post.createdAt} suppressHydrationWarning>{pending ? 'posting…' : ago(post.createdAt)}</time>
                </a>
              </p>
              {post.mentionsLater && !laterShown ? (
                <p className="mt-1">
                  <button type="button" className="card-back rounded-[4px] px-3 py-2 text-sm font-bold" onClick={() => setLaterShown(true)}>
                    Talks about later episodes. Show it
                  </button>
                </p>
              ) : (
                <div className="mt-1"><PostBody html={post.html} /></div>
              )}
              <div className="mt-1.5 -ml-1.5 flex flex-wrap items-center gap-0.5 text-sm">
                <button type="button" className={`icon-btn ${post.myVote === 1 ? '!bg-(--blue-fill) !text-white' : ''}`} aria-pressed={post.myVote === 1} aria-label="Agree" onClick={() => vote(1)} disabled={pending}>
                  <UpIcon size={18} />
                </button>
                <span className="code min-w-[2.5ch] text-center text-base" aria-label={`Score ${post.score}`}>{post.score}</span>
                <button type="button" className={`icon-btn ${post.myVote === -1 ? '!bg-(--red-fill) !text-white' : ''}`} aria-pressed={post.myVote === -1} aria-label="Disagree" onClick={() => vote(-1)} disabled={pending}>
                  <DownIcon size={18} />
                </button>
                {post.depth < 2 && (
                  <button type="button" className="icon-btn gap-1.5 px-2 font-semibold" style={{ display: 'inline-flex' }} disabled={pending} onClick={() => (me ? actions.setReplyingTo(post.id) : actions.askSignIn())}>
                    <ReplyIcon size={18} /> Reply
                  </button>
                )}
                {me && !pending && (
                  <span className="relative">
                    <button type="button" className="icon-btn" popoverTarget={menuId} aria-label="More for this post" style={{ anchorName: `--m${menuId.replace(/\W/g, '')}` } as React.CSSProperties}>
                      <MoreIcon size={18} />
                    </button>
                    <span id={menuId} popover="auto" className="post-menu panel p-1.5 text-ink" style={{ positionAnchor: `--m${menuId.replace(/\W/g, '')}` } as React.CSSProperties}>
                      {mine ? (
                        <button type="button" popoverTarget={menuId} popoverTargetAction="hide" className="block w-full rounded-[4px] px-3 py-2.5 text-left font-semibold text-red hover:bg-tint" onClick={() => run(() => actions.remove(post))}>
                          Delete this post
                        </button>
                      ) : (
                        <>
                          <span className="block px-3 py-1.5 text-xs text-soft">Report this post</span>
                          {(Object.keys(REASONS) as Array<keyof typeof REASONS>).map((reason) => (
                            <button key={reason} type="button" popoverTarget={menuId} popoverTargetAction="hide" className="block w-full rounded-[4px] px-3 py-2.5 text-left font-semibold hover:bg-tint"
                              onClick={() => run(() => send('POST', `/v1/posts/${post.id}/report`, { reason }), 'Reported. Thanks for looking out.')}>
                              {REASONS[reason]}
                            </button>
                          ))}
                        </>
                      )}
                    </span>
                  </span>
                )}
              </div>
              {note && <p role="status" className="mt-1 text-sm font-semibold">{note}</p>}
            </div>
          </div>
        )}
      </article>
      {actions.replyingTo === post.id && (
        <div className="mb-3 ml-6 sm:ml-12">
          <Composer
            autoFocus
            draftKey={`reply:${post.id}`}
            label={`Reply to ${post.author.displayName}`}
            placeholder={`Reply to ${post.author.displayName}`}
            submitLabel="Reply"
            onCancel={() => actions.setReplyingTo(null)}
            onSubmit={(body, later) => actions.reply(post, body, later)}
          />
        </div>
      )}
      {post.replies.length > 0 && (
        <ul className="ml-4 border-l border-line pl-3 sm:ml-5 sm:pl-5">
          {post.replies.map((r) => <Post key={r.id} post={r} actions={actions} />)}
        </ul>
      )}
    </li>
  );
}
