'use client';

import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import { SiteFooter, SiteNav } from '@/components/site-chrome';
import { PwaInstallBanner } from '@/components/pwa-install-banner';
import { VOXA_PLANS } from '@voxa/core';
import type { PlanOffers } from '@/lib/plan-offers';
import { DISCOVERY_CALL_URL, formatMxn, formatMxnGross, clinicListMonthlyGross } from '@/lib/pricing';
import { brand, neutral, status, surface } from '@/lib/tokens';

const section: React.CSSProperties = {
  maxWidth: 1100,
  margin: '0 auto',
  padding: '64px 24px',
};

const card: React.CSSProperties = {
  background: surface.raised,
  border: `1px solid ${neutral.borderSubtle}`,
  borderRadius: 16,
  padding: 24,
};

/** What is waiting for review, item by item, and how the review is recorded. */
const CLINICAL_REVIEW_URL = 'https://github.com/madfam-org/voxa/blob/main/docs/launch/SLP_SIGNOFF.md';

const FEATURE_KEYS = ['motor', 'cvi', 'voices', 'ai', 'obf', 'offline', 'janua'] as const;

export function LandingPage({ offers }: { offers: PlanOffers }): React.ReactNode {
  const t = useTranslations('landing');
  const familyMonthly = formatMxnGross(offers.family.monthly);
  const familyAnnual = offers.family.yearly === null ? null : formatMxnGross(offers.family.yearly);
  const clinicFrom = formatMxn(clinicListMonthlyGross(offers.clinic));
  const { familyCheckout } = offers;

  return (
    <div style={{ minHeight: '100dvh', background: surface.base, color: neutral.text }}>
      <SiteNav active="home" />

      {/* Hero */}
      <section
        style={{
          ...section,
          paddingTop: 48,
          paddingBottom: 48,
          display: 'grid',
          gap: 40,
          alignItems: 'center',
          gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))',
        }}
      >
        <div>
          <p
            style={{
              margin: '0 0 12px',
              color: brand.link,
              fontWeight: 600,
              letterSpacing: '0.06em',
              textTransform: 'uppercase',
              fontSize: '0.8125rem',
            }}
          >
            {t('heroEyebrow')}
          </p>
          <h1 style={{ margin: '0 0 16px', fontSize: 'clamp(2rem, 5vw, 3rem)', lineHeight: 1.1 }}>
            {t('heroTitle')}
          </h1>
          <p style={{ margin: '0 0 28px', color: neutral.muted, fontSize: '1.125rem', lineHeight: 1.65, maxWidth: 540 }}>
            {t('heroBody')}
          </p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
            <Link href="/demo" style={primaryCta}>
              {t('tryDemo')}
            </Link>
            <Link href="/auth/signin?redirect_to=%2Fapp" style={secondaryCta}>
              {t('signInFree')}
            </Link>
          </div>
          <PwaInstallBanner />
        </div>
        <div style={{ ...card, background: `linear-gradient(145deg, ${brand.gradientDeep} 0%, ${surface.raised} 60%)` }}>
          <h2 style={{ margin: '0 0 12px', fontSize: '1.125rem' }}>{t('whyChangingTitle')}</h2>
          <ul style={{ margin: 0, paddingLeft: 20, color: neutral.textSecondary, lineHeight: 1.7 }}>
            <li>{t('whyChangingList1')}</li>
            <li>{t('whyChangingList2')}</li>
            <li>{t('whyChangingList3')}</li>
            <li>{t('whyChangingList4')}</li>
          </ul>
          <p style={{ margin: '16px 0 0', fontSize: '0.875rem', color: brand.link }}>
            {t('whyChangingNote')}
          </p>
        </div>
      </section>

      {/* Why AAC deep dive */}
      <section id="why-aac" style={{ background: surface.section, borderBlock: `1px solid ${surface.overlay}` }}>
        <div style={section}>
          <h2 style={{ margin: '0 0 12px', fontSize: '1.75rem' }}>{t('humanRightTitle')}</h2>
          <p style={{ margin: '0 0 32px', color: neutral.muted, maxWidth: 720, lineHeight: 1.65 }}>
            {t('humanRightBody')}
          </p>
          <div
            style={{
              display: 'grid',
              gap: 20,
              gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))',
            }}
          >
            {FEATURE_KEYS.map((key) => (
              <div key={key} style={card}>
                <h3 style={{ margin: '0 0 8px', fontSize: '1.0625rem' }}>{t(`features.${key}.title`)}</h3>
                <p style={{ margin: 0, color: neutral.muted, lineHeight: 1.6, fontSize: '0.9375rem' }}>
                  {t(`features.${key}.body`)}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Demo CTA */}
      <section style={section}>
        <div
          style={{
            ...card,
            display: 'grid',
            gap: 24,
            gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
            alignItems: 'center',
            borderColor: brand.primary,
          }}
        >
          <div>
            <h2 style={{ margin: '0 0 8px', fontSize: '1.5rem' }}>{t('demoCtaTitle')}</h2>
            <p style={{ margin: 0, color: neutral.muted, lineHeight: 1.6 }}>{t('demoCtaBody')}</p>
          </div>
          <Link href="/demo" style={{ ...primaryCta, textAlign: 'center', justifyContent: 'center' }}>
            {t('openDemo')}
          </Link>
        </div>
      </section>

      {/* Pricing */}
      <section id="pricing" style={{ background: surface.section, borderBlock: `1px solid ${surface.overlay}` }}>
        <div style={section}>
          <h2 style={{ margin: '0 0 8px', fontSize: '1.75rem', textAlign: 'center' }}>{t('pricingTitle')}</h2>
          <p style={{ margin: '0 0 40px', textAlign: 'center', color: neutral.muted }}>
            {t('pricingSubtitle')}
          </p>
          <div
            style={{
              display: 'grid',
              gap: 24,
              gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
            }}
          >
            <div style={{ ...card, borderColor: brand.primary }}>
              <p style={{ margin: '0 0 4px', color: brand.link, fontWeight: 700, fontSize: '0.8125rem' }}>
                {t('parentsLabel')}
              </p>
              <h3 style={{ margin: '0 0 8px', fontSize: '1.5rem' }}>{t('free')}</h3>
              <p style={{ margin: '0 0 4px', fontSize: '2rem', fontWeight: 800, letterSpacing: '-0.02em' }}>
                {t('priceFree')}
              </p>
              <p style={{ margin: '0 0 16px', color: neutral.muted, fontSize: '0.8125rem' }}>
                {t('priceFreeForever')}
              </p>
              <p style={{ margin: '0 0 16px', color: neutral.muted, fontSize: '0.9375rem' }}>
                {t('parentsBody')}
              </p>
              <ul style={{ margin: '0 0 20px', paddingLeft: 18, color: neutral.textSecondary, lineHeight: 1.7, fontSize: '0.9375rem' }}>
                <li>{t('parentsLi1')}</li>
                <li>{t('parentsLi2')}</li>
                <li>{t('parentsLi3')}</li>
                <li>{t('parentsLi4')}</li>
                <li>{t('parentsLi5')}</li>
                <li>{t('parentsLi6')}</li>
              </ul>
              <Link href="/auth/signin?redirect_to=%2Fapp" style={primaryCta}>
                {t('createAccount')}
              </Link>
            </div>
            <div style={card}>
              <p style={{ margin: '0 0 4px', color: neutral.muted, fontWeight: 700, fontSize: '0.8125rem' }}>
                {t('familyLabel')}
              </p>
              <h3 style={{ margin: '0 0 8px', fontSize: '1.5rem' }}>{t('family')}</h3>
              <p style={{ margin: '0 0 4px', fontSize: '2rem', fontWeight: 800, letterSpacing: '-0.02em' }}>
                {familyMonthly}
                <span style={{ fontSize: '1rem', fontWeight: 600, color: neutral.muted }}>{t('pricePerMonth')}</span>
              </p>
              <p style={{ margin: '0 0 16px', color: neutral.muted, fontSize: '0.8125rem' }}>
                {familyAnnual ? `${t('priceAnnualOption', { annual: familyAnnual })} · ` : null}
                {t('priceIvaNote')}
              </p>
              <p style={{ margin: '0 0 16px', color: neutral.muted, fontSize: '0.9375rem' }}>{t('familyBody')}</p>
              <ul style={{ margin: '0 0 20px', paddingLeft: 18, color: neutral.textSecondary, lineHeight: 1.7, fontSize: '0.9375rem' }}>
                <li>{t('boardsUpTo', { boards: VOXA_PLANS.family.boards ?? 0 })}</li>
                <li>{t('editorsUpTo', { others: (VOXA_PLANS.family.editors ?? 1) - 1 })}</li>
                <li>{t('everythingFree')}</li>
              </ul>
              {/* Buttons follow the billing service: a checkout link appears only
                  while the plan can be bought online (lib/plan-offers.ts). */}
              {familyCheckout.monthly ? (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
                  <a href={familyCheckout.monthly} style={secondaryCta}>
                    {t('buyMonthly')}
                  </a>
                  {familyCheckout.yearly ? (
                    <a href={familyCheckout.yearly} style={secondaryCta}>
                      {t('buyYearly')}
                    </a>
                  ) : null}
                </div>
              ) : (
                <a href={DISCOVERY_CALL_URL} style={secondaryCta} rel="noopener">
                  {t('bookCall')}
                </a>
              )}
            </div>
            <div id="institutions" style={{ ...card, borderColor: status.premiumBorder }}>
              <p style={{ margin: '0 0 4px', color: status.warning, fontWeight: 700, fontSize: '0.8125rem' }}>
                {t('instLabel')}
              </p>
              <h3 style={{ margin: '0 0 8px', fontSize: '1.5rem' }}>{t('institutional')}</h3>
              <p style={{ margin: '0 0 4px', fontSize: '1.625rem', fontWeight: 800, letterSpacing: '-0.02em', color: status.premium }}>
                {t('priceFrom')} {clinicFrom}
                <span style={{ fontSize: '0.9375rem', fontWeight: 600, color: neutral.muted }}>{t('pricePerMonth')}</span>
              </p>
              <p style={{ margin: '0 0 8px', color: neutral.muted, fontSize: '0.8125rem' }}>
                {t('priceClinicDetail', {
                  // Net parts: IVA is applied to the whole total, then ceiled.
                  base: formatMxn(offers.clinic.baseMonthly),
                  seat: formatMxn(offers.clinic.seatMonthly),
                  minSeats: offers.clinic.minSeats,
                })}
              </p>
              <p style={{ margin: '0 0 16px', color: neutral.muted, fontSize: '0.8125rem' }}>{t('seatMeaning')}</p>
              <p style={{ margin: '0 0 16px', color: neutral.muted, fontSize: '0.9375rem' }}>{t('instBody')}</p>
              <ul style={{ margin: '0 0 20px', paddingLeft: 18, color: neutral.textSecondary, lineHeight: 1.7, fontSize: '0.9375rem' }}>
                <li>{t('instLi1')}</li>
                <li>{t('instLi2')}</li>
                <li>{t('instLi3')}</li>
                <li>{t('everythingFree')}</li>
              </ul>
              <a
                href={DISCOVERY_CALL_URL}
                rel="noopener"
                style={{ ...secondaryCta, borderColor: status.premiumBorder, color: status.premium }}
              >
                {t('bookCall')}
              </a>
            </div>
          </div>
        </div>
      </section>

      {/* What a buyer has to know before choosing Voxa for someone (ruling R89). */}
      <section style={{ ...section, paddingBottom: 0, maxWidth: 760 }}>
        <h2 style={{ margin: '0 0 12px', fontSize: '1.25rem' }}>{t('clinicalTitle')}</h2>
        <p style={{ margin: 0, color: neutral.textSecondary, lineHeight: 1.6 }}>
          {t('clinicalBody')}{' '}
          <a href={CLINICAL_REVIEW_URL} style={{ color: brand.link }} rel="noopener">
            {t('clinicalLink')}
          </a>
        </p>
      </section>

      {/* Conversion footer CTA */}
      <section style={{ ...section, textAlign: 'center', paddingBottom: 32 }}>
        <h2 style={{ margin: '0 0 12px', fontSize: '1.75rem' }}>{t('footerCtaTitle')}</h2>
        <p style={{ margin: '0 0 24px', color: neutral.muted, maxWidth: 560, marginInline: 'auto', lineHeight: 1.6 }}>
          {t('footerCtaBody')}
        </p>
        <div style={{ display: 'flex', gap: 12, justifyContent: 'center', flexWrap: 'wrap' }}>
          <Link href="/demo" style={primaryCta}>
            {t('tryDemoShort')}
          </Link>
          <Link href="/app" style={secondaryCta}>
            {t('openMyCommunicator')}
          </Link>
        </div>
      </section>

      <SiteFooter />
    </div>
  );
}

const primaryCta: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  padding: '14px 22px',
  borderRadius: 10,
  background: brand.primary,
  color: surface.white,
  fontWeight: 700,
  textDecoration: 'none',
  fontSize: '1rem',
};

const secondaryCta: React.CSSProperties = {
  ...primaryCta,
  background: 'transparent',
  border: `1px solid ${neutral.border}`,
  color: neutral.borderLight,
};
