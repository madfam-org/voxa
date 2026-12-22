import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { JoinBoard } from '@/components/join-board';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('sharing');
  return { title: `${t('join.title')} · Voxa`, robots: { index: false, follow: false }, referrer: 'no-referrer' };
}

export default function JoinPage(): React.ReactNode {
  return <JoinBoard />;
}
