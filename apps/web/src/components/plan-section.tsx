'use client';

import { useCallback, useEffect, useId, useState } from 'react';
import { useTranslations } from 'next-intl';
import { VOXA_PLANS, type VoxaPlanName } from '@voxa/core';
import { Link } from '@/i18n/navigation';
import { loadPlan, MANAGE_PLAN_URL, refreshPlan } from '@/lib/plan';
import { brand, neutral, status, surface } from '@/lib/tokens';

type Note = { kind: 'changed'; plan: VoxaPlanName } | { kind: 'unchanged' | 'failed' };

/**
 * Settings section: the plan this account holds and what it allows, as the API
 * grants it, a way to pick up a plan bought a moment ago, and the way to
 * manage or cancel a plan paid online.
 */
export function PlanSection(): React.ReactNode {
  const t = useTranslations('plan');
  const id = useId();
  const [plan, setPlan] = useState<VoxaPlanName | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<Note | null>(null);

  useEffect(() => {
    let cancelled = false;
    loadPlan().then(
      (loaded) => {
        if (!cancelled) setPlan(loaded);
      },
      () => {
        if (!cancelled) setNote({ kind: 'failed' });
      },
    );
    return () => {
      cancelled = true;
    };
  }, []);

  const update = useCallback(async () => {
    setBusy(true);
    setNote(null);
    try {
      const next = await refreshPlan();
      setNote(next === plan ? { kind: 'unchanged' } : { kind: 'changed', plan: next });
      setPlan(next);
    } catch {
      setNote({ kind: 'failed' });
    } finally {
      setBusy(false);
    }
  }, [plan]);

  const limits = plan ? VOXA_PLANS[plan] : null;

  return (
    <section
      data-voxa-plan={plan ?? ''}
      aria-labelledby={`${id}-title`}
      style={{ borderTop: `1px solid ${neutral.borderSubtle}`, paddingTop: 12, marginTop: 8, marginBottom: 16 }}
    >
      <h3 id={`${id}-title`} style={{ margin: '0 0 4px', fontSize: '0.9375rem' }}>
        {t('title')}
        {plan ? `: ${t(`names.${plan}`)}` : null}
      </h3>
      {limits ? (
        <p style={{ margin: '0 0 8px', fontSize: '0.8125rem', lineHeight: 1.5 }}>
          {limits.boards === null ? t('boardsUnlimited') : t('boards', { limit: limits.boards })}{' '}
          {limits.editors === null ? t('editorsUnlimited') : t('editors', { limit: limits.editors })}
        </p>
      ) : null}
      <p aria-live="polite" style={{ margin: 0, fontSize: '0.8125rem', lineHeight: 1.5, color: note?.kind === 'failed' ? status.danger : neutral.textSecondary }}>
        {note ? (note.kind === 'changed' ? t('changed', { plan: t(`names.${note.plan}`) }) : t(note.kind)) : null}
      </p>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', marginTop: 8 }}>
        <button type="button" onClick={() => void update()} disabled={busy} style={buttonStyle}>
          {busy ? t('refreshing') : t('refresh')}
        </button>
        {plan === 'free' ? (
          <Link href="/#pricing" style={{ color: brand.link, fontSize: '0.875rem' }}>
            {t('seePlans')}
          </Link>
        ) : null}
        {/* Family is paid online, so its payer cancels online. An institutional plan is invoiced apart. */}
        {plan === 'family' ? (
          <a
            href={MANAGE_PLAN_URL}
            style={{ color: brand.link, fontSize: '0.875rem', display: 'inline-flex', alignItems: 'center', minHeight: 44 }}
          >
            {t('manage')}
          </a>
        ) : null}
      </div>
    </section>
  );
}

const buttonStyle: React.CSSProperties = {
  background: surface.overlay,
  color: surface.white,
  border: `1px solid ${neutral.border}`,
  borderRadius: 6,
  padding: '8px 12px',
  minHeight: 44,
  cursor: 'pointer',
  fontSize: '0.875rem',
};
