'use client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useState } from 'react';
import { send } from '@/lib/client';

export function NavLink({ href, children, stacked = false }: { href: string; children: React.ReactNode; stacked?: boolean }) {
  const path = usePathname();
  const on = href === '/' ? path === '/' : path === href || path.startsWith(`${href}/`);
  return (
    <Link
      href={href}
      aria-current={on ? 'page' : undefined}
      className={
        stacked
          ? `flex min-h-14 flex-col items-center justify-center gap-0.5 text-xs font-semibold ${on ? 'bg-(--bar-deep) text-(--yellow)' : 'text-(--on-bar-soft)'}`
          : `relative flex items-center px-3 font-semibold ${on ? 'text-white after:absolute after:inset-x-3 after:bottom-0 after:h-1 after:bg-(--yellow)' : 'text-(--on-bar-soft) hover:text-white'}`
      }
    >
      {children}
    </Link>
  );
}

export function SignOut() {
  const router = useRouter();
  const [error, setError] = useState(false);
  return (
    <button
      type="button"
      className="block w-full rounded-[4px] px-3 py-2.5 text-left font-semibold hover:bg-tint"
      onClick={async () => {
        try {
          await send('POST', '/v1/auth/logout');
          router.push('/');
          router.refresh();
        } catch {
          setError(true);
        }
      }}
    >
      {error ? 'Couldn’t sign out. Try again' : 'Sign out'}
    </button>
  );
}
