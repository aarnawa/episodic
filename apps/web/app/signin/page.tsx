import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { AuthForm } from '@/components/auth-form';
import { getSession } from '@/lib/api';
import { safeNext } from '@/lib/format';

export const metadata: Metadata = { title: 'Sign in' };

export default async function SignIn({ searchParams }: PageProps<'/signin'>) {
  const { next } = await searchParams;
  const to = safeNext(typeof next === 'string' ? next : undefined);
  if (await getSession()) redirect(to);
  return (
    <section className="panel mx-auto mt-6 max-w-md overflow-hidden">
      <div className="strip px-6 py-3" data-step="5">
        <h1 className="text-2xl">Sign in</h1>
      </div>
      <div className="p-6">
        <AuthForm mode="signin" next={to} />
      </div>
    </section>
  );
}
