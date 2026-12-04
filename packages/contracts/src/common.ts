import { z } from 'zod';

export const Id = z.uuid();
export const Slug = z
  .string()
  .max(120)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Use lowercase letters, numbers and single dashes.');
export const Handle = z
  .string()
  .min(3)
  .max(24)
  .regex(/^[a-z0-9_]+$/, 'Use lowercase letters, numbers and underscores.');
export const IsoDate = z.iso.date();
export const IsoDateTime = z.iso.datetime({ offset: true });

/** Ratings are stored on a 1–10 scale: 1 = half a star, 10 = five stars. */
export const Rating = z.number().int().min(1).max(10);

export const Role = z.enum(['member', 'admin']);
export type Role = z.infer<typeof Role>;

export const AuthUser = z.object({ id: Id, handle: Handle, role: Role });
export type AuthUser = z.infer<typeof AuthUser>;

export const PageQuery = z.object({
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const page = <T extends z.ZodType>(item: T) =>
  z.object({ items: z.array(item), nextCursor: z.string().nullable() });

export const Problem = z.object({
  type: z.string(),
  title: z.string(),
  status: z.number().int(),
  detail: z.string().optional(),
  instance: z.string().optional(),
  errors: z.array(z.object({ path: z.string(), message: z.string() })).optional(),
});
export type Problem = z.infer<typeof Problem>;

/** A position in a show: the last episode someone has watched. Season 0 episode 0 = nothing yet. */
export const Position = z.object({
  season: z.number().int().min(0),
  episode: z.number().int().min(0),
});
export type Position = z.infer<typeof Position>;

export const comparePosition = (a: Position, b: Position): number =>
  a.season === b.season ? a.episode - b.episode : a.season - b.season;

export const episodeCode = (season: number, episode: number): string =>
  `S${String(season).padStart(2, '0')}E${String(episode).padStart(2, '0')}`;

export const Ok = z.object({ ok: z.literal(true) });

/** Comma-separated id list in a query string, e.g. `?ids=a,b,c`. */
export const IdList = z
  .string()
  .transform((s) => s.split(',').filter(Boolean))
  .pipe(z.array(Id).max(200));
