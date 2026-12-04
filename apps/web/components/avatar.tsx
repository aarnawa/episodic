import type { UserLite } from '@episodic/contracts';
import Link from 'next/link';

export const initials = (name: string) =>
  name
    .split(/\s+/)
    .map((w) => [...w][0] ?? '')
    .slice(0, 2)
    .join('')
    .toUpperCase();

export function Avatar({ user, size = 32 }: { user: Pick<UserLite, 'displayName' | 'avatarHue'>; size?: number }) {
  return (
    <span
      aria-hidden="true"
      className="inline-grid shrink-0 place-items-center rounded-full font-bold text-white"
      style={{
        width: size,
        height: size,
        fontSize: size * 0.38,
        background: `oklch(0.45 0.11 ${user.avatarHue})`,
      }}
    >
      {initials(user.displayName)}
    </span>
  );
}

export function UserName({ user, className = '' }: { user: UserLite; className?: string }) {
  return (
    <Link href={`/u/${user.handle}`} className={`font-bold hover:underline ${className}`}>
      {user.displayName}
    </Link>
  );
}
