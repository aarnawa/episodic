import { redirect } from 'next/navigation';
import { getSession } from '@/lib/api';

export default async function Diary() {
  const me = await getSession();
  redirect(me ? `/u/${me.handle}` : '/signin?next=/diary');
}
