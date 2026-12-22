import type { Metadata, Viewport } from 'next';
import { NextIntlClientProvider } from 'next-intl';
import { getMessages, getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { ConsentBanner } from '@/components/consent-banner';
import { ServiceWorkerRegistration } from '@/components/service-worker-registration';
import { routing } from '@/i18n/routing';
import { surface, textFont } from '@/lib/tokens';

// Pages render per request: the Content-Security-Policy carries a fresh nonce
// (src/middleware.ts) that Next.js stamps on its scripts, which a prerendered
// page cannot carry. A nonce CSP is preferred over edge-caching the landing.
export const dynamic = 'force-dynamic';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'metadata' });
  return {
    title: t('title'),
    description: t('description'),
    manifest: '/manifest.webmanifest',
    appleWebApp: {
      capable: true,
      statusBarStyle: 'black-translucent',
      title: 'Voxa',
    },
    icons: {
      icon: '/icons/icon.svg',
      apple: '/icons/icon.svg',
    },
  };
}

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: surface.base,
};

export default async function LocaleLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}): Promise<React.ReactNode> {
  const { locale } = await params;
  if (!routing.locales.includes(locale as (typeof routing.locales)[number])) {
    notFound();
  }

  setRequestLocale(locale);
  const messages = await getMessages();

  return (
    <html lang={locale}>
      <body style={{ margin: 0, minHeight: '100dvh', fontFamily: textFont }}>
        <NextIntlClientProvider locale={locale} messages={messages}>
          <ServiceWorkerRegistration />
          {children}
          <ConsentBanner />
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
