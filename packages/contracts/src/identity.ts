import { z } from 'zod';
import { Handle, Id, IdList, IsoDateTime, Ok, PageQuery, Role, page } from './common.ts';
import { defineRoute } from './route.ts';

export const PublicUser = z.object({
  id: Id,
  handle: Handle,
  displayName: z.string(),
  avatarHue: z.number().int().min(0).max(359),
  bio: z.string(),
  createdAt: IsoDateTime,
  followers: z.number().int(),
  following: z.number().int(),
});
export type PublicUser = z.infer<typeof PublicUser>;

export const UserLite = PublicUser.pick({ id: true, handle: true, displayName: true, avatarHue: true });
export type UserLite = z.infer<typeof UserLite>;

export const Me = PublicUser.extend({ email: z.email(), role: Role });
export type Me = z.infer<typeof Me>;

export const RegisterBody = z.object({
  email: z.email().max(254).transform((e) => e.toLowerCase()),
  handle: Handle,
  displayName: z.string().trim().min(1).max(50),
  password: z.string().min(10, 'at least 10 characters').max(200),
});
export type RegisterBody = z.infer<typeof RegisterBody>;

export const LoginBody = z.object({
  email: z.email().max(254).transform((e) => e.toLowerCase()),
  password: z.string().min(1).max(200),
});

export const UpdateProfileBody = z.object({
  displayName: z.string().trim().min(1).max(50).optional(),
  bio: z.string().trim().max(280).optional(),
});

const UserIdParams = z.object({ id: Id });

export const identityRoutes = {
  register: defineRoute({
    method: 'POST',
    path: '/users',
    summary: 'Create an account',
    auth: 'internal',
    status: 201,
    body: RegisterBody,
    response: z.object({ user: Me }),
  }),
  verifyCredentials: defineRoute({
    method: 'POST',
    path: '/credentials/verify',
    summary: 'Check an email and password; returns the user on success',
    auth: 'internal',
    body: LoginBody,
    response: z.object({ user: Me }),
  }),
  me: defineRoute({
    method: 'GET',
    path: '/users/me',
    summary: 'The signed-in user',
    auth: 'user',
    response: Me,
  }),
  updateMe: defineRoute({
    method: 'PATCH',
    path: '/users/me',
    summary: 'Update display name or bio',
    auth: 'user',
    body: UpdateProfileBody,
    response: Me,
  }),
  byHandle: defineRoute({
    method: 'GET',
    path: '/users/by-handle/:handle',
    summary: 'A public profile by handle',
    auth: 'optional',
    params: z.object({ handle: Handle }),
    response: PublicUser.extend({ isFollowing: z.boolean() }),
  }),
  many: defineRoute({
    method: 'GET',
    path: '/users',
    summary: 'Batch lookup used to attach authors to posts and activity',
    auth: 'internal',
    query: z.object({ ids: IdList }),
    response: z.object({ items: z.array(UserLite) }),
  }),
  follow: defineRoute({
    method: 'PUT',
    path: '/users/:id/follow',
    summary: 'Follow a user',
    auth: 'user',
    params: UserIdParams,
    response: Ok,
  }),
  unfollow: defineRoute({
    method: 'DELETE',
    path: '/users/:id/follow',
    summary: 'Stop following a user',
    auth: 'user',
    params: UserIdParams,
    response: Ok,
  }),
  following: defineRoute({
    method: 'GET',
    path: '/users/:id/following',
    summary: 'Who a user follows',
    auth: 'optional',
    params: UserIdParams,
    query: PageQuery,
    response: page(UserLite),
  }),
  followingIds: defineRoute({
    method: 'GET',
    path: '/internal/users/:id/following-ids',
    summary: 'Ids a user follows, for feed fan-out',
    auth: 'internal',
    params: UserIdParams,
    response: z.object({ ids: z.array(Id) }),
  }),
} as const;
