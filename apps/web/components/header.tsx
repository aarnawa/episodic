import type { Me } from '@episodic/contracts';
import Link from 'next/link';
import { Avatar, initials } from './avatar';
import { NavLink, SignOut } from './nav-client';
import { SearchButton } from './search-dialog';
import { CardsIcon, DiaryIcon, FriendsIcon, TonightIcon } from './icons';

const LINKS = [
  { href: '/', label: 'Tonight', Icon: TonightIcon },
  { href: '/shows', label: 'Shows', Icon: CardsIcon },
  { href: '/diary', label: 'Diary', Icon: DiaryIcon },
  { href: '/friends', label: 'Friends', Icon: FriendsIcon },
];

export function Header({ me }: { me: Me | null }) {
  return (
    <header className="on-bar sticky top-0 z-30 bg-(--bar) text-white">
      <div className="mx-auto flex h-15 max-w-[90rem] items-center gap-6 px-4 sm:px-6 lg:px-10">
        <Link href="/" className="code text-2xl tracking-tight" aria-label="Episodic, home">
          episodic
        </Link>
        <nav aria-label="Main" className="hidden self-stretch sm:flex">
          {LINKS.map((l) => (
            <NavLink key={l.href} href={l.href}>
              {l.label}
            </NavLink>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-3">
          <SearchButton signedIn={!!me} />
          {me ? (
            <div className="flex items-center gap-1">
              <button
                type="button"
                popoverTarget="account-menu"
                className="grid size-11 place-items-center rounded-full"
                aria-label={`Your account, ${initials(me.displayName)}`}
                style={{ anchorName: '--account' } as React.CSSProperties}
              >
                <Avatar user={me} size={34} />
              </button>
              <div
                id="account-menu"
                popover="auto"
                className="account-menu panel m-0 min-w-48 p-1.5 text-ink"
              >
                <p className="px-3 py-2 text-sm">
                  <span className="block font-bold">{me.displayName}</span>
                  <span className="text-soft">@{me.handle}</span>
                </p>
                <Link href={`/u/${me.handle}`} className="block rounded-[4px] px-3 py-2.5 font-semibold hover:bg-tint">
                  Your profile
                </Link>
                <SignOut />
              </div>
            </div>
          ) : (
            <Link href="/signin" className="btn btn-sm bg-white text-(--bar) hover:bg-(--yellow) hover:text-(--on-yellow)">
              Sign in
            </Link>
          )}
        </div>
      </div>
    </header>
  );
}

export function BottomNav() {
  return (
    <nav
      aria-label="Main"
      className="on-bar fixed inset-x-0 bottom-0 z-30 grid grid-cols-4 bg-(--bar) pb-[env(safe-area-inset-bottom)] text-white sm:hidden"
    >
      {LINKS.map(({ href, label, Icon }) => (
        <NavLink key={href} href={href} stacked>
          <Icon size={22} />
          {label}
        </NavLink>
      ))}
    </nav>
  );
}

export function Footer() {
  return (
    <footer className="mx-auto mt-20 w-full max-w-[90rem] px-4 pb-28 text-sm text-soft sm:px-6 sm:pb-12 lg:px-10">
      <div className="border-t border-line" />
      <p className="max-w-[68ch] pt-6">
        Show and episode data, posters and stills come from{' '}
        <a className="link" href="https://www.tvmaze.com" rel="noopener">
          TVmaze
        </a>{' '}
        under{' '}
        <a className="link" href="https://creativecommons.org/licenses/by-sa/4.0/" rel="noopener license">
          CC BY-SA
        </a>
        . Episodic is a learning project: the people and posts here are made up for the demo.
      </p>
    </footer>
  );
}
