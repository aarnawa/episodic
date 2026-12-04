import type { SVGProps } from 'react';

/** One icon set: 24 grid, 2px round strokes. Decorative unless a label is given. */
function Icon({ children, size = 20, ...props }: SVGProps<SVGSVGElement> & { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    >
      {children}
    </svg>
  );
}
type P = { size?: number; className?: string };

export const SearchIcon = (p: P) => (<Icon {...p}><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4.500 4.500" /></Icon>);
export const CheckIcon = (p: P) => (<Icon {...p}><path d="m5 12.500 4.500 4.500L19 7.500" /></Icon>);
export const CloseIcon = (p: P) => (<Icon {...p}><path d="m6 6 12 12M18 6 6 18" /></Icon>);
export const UpIcon = (p: P) => (<Icon {...p}><path d="M12 19V5M6 11l6-6 6 6" /></Icon>);
export const DownIcon = (p: P) => (<Icon {...p}><path d="M12 5v14M6 13l6 6 6-6" /></Icon>);
export const ReplyIcon = (p: P) => (<Icon {...p}><path d="M9 7 4 12l5 5" /><path d="M4 12h9a6 6 0 0 1 6 6v1" /></Icon>);
export const MoreIcon = (p: P) => (<Icon {...p}><path d="M5 12h.01M12 12h.01M19 12h.01" strokeWidth={3} /></Icon>);
export const TurnIcon = (p: P) => (<Icon {...p}><path d="M4 12a8 8 0 0 1 13.700-5.600L20 8.500" /><path d="M20 4v4.500h-4.500" /><path d="M20 12a8 8 0 0 1-13.700 5.600L4 15.500" /><path d="M4 20v-4.500h4.500" /></Icon>);
export const CardsIcon = (p: P) => (<Icon {...p}><rect x="4" y="4" width="16" height="16" rx="2" /><path d="M4 9.500h16M8 14h8" /></Icon>);
export const TonightIcon = (p: P) => (<Icon {...p}><rect x="3" y="6" width="18" height="12" rx="2" /><path d="M9 21h6" /></Icon>);
export const DiaryIcon = (p: P) => (<Icon {...p}><path d="M6 4h11a1 1 0 0 1 1 1v15H7a2 2 0 0 1-2-2V5a1 1 0 0 1 1-1z" /><path d="M5 17.500A1.500 1.500 0 0 1 6.500 16H18M9 8h5" /></Icon>);
export const FriendsIcon = (p: P) => (<Icon {...p}><circle cx="9" cy="8" r="3.500" /><path d="M3 20a6 6 0 0 1 12 0M16 5a3.500 3.500 0 0 1 0 6.500M18 14.500a6 6 0 0 1 3 5.500" /></Icon>);
export const CalendarIcon = (p: P) => (<Icon {...p}><rect x="4" y="5" width="16" height="15" rx="2" /><path d="M4 10h16M8 3v4M16 3v4" /></Icon>);
export const ChatIcon = (p: P) => (<Icon {...p}><path d="M4 5.500h16v11H11l-4.500 4v-4H4z" /></Icon>);
export const HeartIcon = ({ filled, ...p }: P & { filled?: boolean }) => (
  <Icon {...p} fill={filled ? 'currentColor' : 'none'}><path d="M12 20S4 15 4 9.200A4.200 4.200 0 0 1 12 7a4.200 4.200 0 0 1 8 2.200C20 15 12 20 12 20z" /></Icon>
);

const STAR = 'M12 2.800l2.800 5.900 6.400.800-4.700 4.400 1.200 6.400L12 17.200l-5.700 3.100 1.200-6.400L2.800 9.500l6.400-.800z';

/** Read-only stars for a 1–10 rating. */
export function Stars({ rating, size = 16, className = '' }: { rating: number; size?: number; className?: string }) {
  const label = `${rating / 2} out of 5 stars`;
  return (
    <span role="img" aria-label={label} className={`inline-flex text-blue ${className}`}>
      {[0, 1, 2, 3, 4].map((i) => {
        const fill = Math.max(0, Math.min(1, rating / 2 - i));
        return <Star key={i} fill={fill} size={size} />;
      })}
    </span>
  );
}

export function Star({ fill, size = 16 }: { fill: number; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" className="shrink-0">
      <path d={STAR} fill="none" stroke="var(--line-strong)" strokeWidth="1.500" strokeLinejoin="round" />
      {fill > 0 && (
        <path
          d={STAR}
          fill="currentColor"
          stroke="currentColor"
          strokeWidth="1.500"
          strokeLinejoin="round"
          style={fill < 1 ? { clipPath: `inset(0 ${(1 - fill) * 100}% 0 0)` } : undefined}
        />
      )}
    </svg>
  );
}
