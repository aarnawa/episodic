'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { messageOf, send } from '@/lib/client';

export function FollowButton({ userId, following, name }: { userId: string; following: boolean; name: string }) {
  const router = useRouter();
  const [on, setOn] = useState(following);
  const [error, setError] = useState<string | null>(null);
  async function toggle() {
    const next = !on;
    setOn(next);
    setError(null);
    try {
      await send(next ? 'PUT' : 'DELETE', `/v1/users/${userId}/follow`);
      router.refresh();
    } catch (err) {
      setOn(!next);
      setError(messageOf(err));
    }
  }
  return (
    <span>
      <button type="button" className={`btn ${on ? 'btn-quiet' : 'btn-primary'}`} onClick={toggle} aria-label={`${on ? 'Following' : 'Follow'} ${name}`}>
        {on ? 'Following' : 'Follow'}
      </button>
      {error && <span role="alert" className="ml-3 text-sm font-semibold text-red">{error}</span>}
    </span>
  );
}
