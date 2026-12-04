'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ApiError, messageOf, send } from '@/lib/client';

const FIELDS = {
  signin: [
    { name: 'email', label: 'Email', type: 'email', autoComplete: 'email', hint: '' },
    { name: 'password', label: 'Password', type: 'password', autoComplete: 'current-password', hint: '' },
  ],
  signup: [
    { name: 'displayName', label: 'Name', type: 'text', autoComplete: 'name', hint: 'Shown next to your posts.' },
    { name: 'handle', label: 'Username', type: 'text', autoComplete: 'username', hint: '3 to 24 lowercase letters, numbers or underscores.' },
    { name: 'email', label: 'Email', type: 'email', autoComplete: 'email', hint: 'Only used to sign in.' },
    { name: 'password', label: 'Password', type: 'password', autoComplete: 'new-password', hint: 'At least 10 characters.' },
  ],
} as const;

export function AuthForm({ mode, next }: { mode: keyof typeof FIELDS; next: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const up = mode === 'signup';

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    setBusy(true);
    setError(null);
    setFields({});
    try {
      await send('POST', up ? '/v1/auth/register' : '/v1/auth/login', up ? { ...form, handle: form.handle?.trim().toLowerCase() } : form);
      router.push(next);
      router.refresh();
    } catch (err) {
      if (err instanceof ApiError) setFields(err.fields);
      setError(messageOf(err));
      setBusy(false);
    }
  }
  return (
    <form onSubmit={submit} className="grid gap-5" method="post">
      {FIELDS[mode].map((f) => {
        const problem = fields[f.name];
        return (
          <div key={f.name} className="grid gap-1.5">
            <label htmlFor={f.name} className="text-sm font-semibold">{f.label}</label>
            <input
              id={f.name}
              name={f.name}
              type={f.type}
              autoComplete={f.autoComplete}
              required
              className="field text-base"
              autoCapitalize={f.name === 'handle' ? 'none' : undefined}
              minLength={up && f.name === 'password' ? 10 : undefined}
              aria-invalid={problem ? true : undefined}
              aria-describedby={problem || f.hint ? `${f.name}-hint` : undefined}
            />
            {(problem || f.hint) && <p id={`${f.name}-hint`} className={`text-xs ${problem ? 'font-semibold text-red' : 'text-soft'}`}>{problem ?? f.hint}</p>}
          </div>
        );
      })}
      {error && <p role="alert" className="font-semibold text-red">{error}</p>}
      <button type="submit" className="btn btn-primary" disabled={busy}>
        {busy ? (up ? 'Creating…' : 'Signing in…') : up ? 'Create account' : 'Sign in'}
      </button>
      <p className="text-sm">
        {up ? 'Already have an account? ' : 'New here? '}
        <Link className="link" href={`${up ? '/signin' : '/signup'}?next=${encodeURIComponent(next)}`}>{up ? 'Sign in' : 'Create an account'}</Link>
      </p>
    </form>
  );
}
