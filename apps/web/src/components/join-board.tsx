'use client';

import { useEffect, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { routing } from '@/i18n/routing';
import { AccountControls } from '@/components/account-controls';
import {
  acceptInvite,
  forgetPendingInvite,
  openBoardNext,
  previewInvite,
  SharingError,
  takePendingInvite,
  type InvitePreview,
} from '@/lib/board-sharing';
import { reloadClientSession, type ClientSession } from '@/lib/client-session';
import { brand, neutral, status, surface } from '@/lib/tokens';

type State =
  | { step: 'loading' }
  | { step: 'sign-in' }
  | { step: 'offer'; token: string; invite: InvitePreview; session: ClientSession }
  | { step: 'gone' }
  | { step: 'failed' };

/**
 * Opens a shared-board link (`/join#secret`). Signed out, it keeps the secret in
 * this tab and asks to sign in; signed in, it says which board it is and what
 * the person will be able to do, and joins only when they accept.
 */
export function JoinBoard(): React.ReactNode {
  const t = useTranslations('sharing');
  const locale = useLocale();
  const prefix = locale === routing.defaultLocale ? '' : `/${locale}`;
  const [state, setState] = useState<State>({ step: 'loading' });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    let cancelled = false;
    const show = (next: State) => {
      if (!cancelled) setState(next);
    };
    void (async () => {
      const token = takePendingInvite(window);
      if (!token) return show({ step: 'gone' });
      const session = await reloadClientSession();
      if (session.status === 'unknown') return show({ step: 'failed' });
      if (!session.signedIn) return show({ step: 'sign-in' });
      try {
        show({ step: 'offer', token, invite: await previewInvite(token), session });
      } catch (err) {
        const gone = err instanceof SharingError && err.code === 'INVITE_NOT_FOUND';
        if (gone) forgetPendingInvite(window);
        show({ step: gone ? 'gone' : 'failed' });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  // The page changes under the reader: move them to the new heading.
  useEffect(() => {
    if (state.step !== 'loading') headingRef.current?.focus();
  }, [state.step]);

  const open = async () => {
    if (state.step !== 'offer') return;
    setBusy(true);
    setProblem(null);
    try {
      const { boardId } = await acceptInvite(state.token);
      forgetPendingInvite(window);
      openBoardNext(window, boardId);
      window.location.assign(`${prefix}/app`);
    } catch (err) {
      const code = err instanceof SharingError ? err.code : 'OTHER';
      if (code === 'INVITE_NOT_FOUND') {
        forgetPendingInvite(window);
        setState({ step: 'gone' });
      } else {
        setProblem(t(code === 'EDITOR_LIMIT' ? 'join.ownerFull' : `errors.${code}`));
      }
      setBusy(false);
    }
  };

  const heading =
    state.step === 'offer'
      ? t('join.offer', { name: state.invite.boardName })
      : state.step === 'gone'
        ? t('join.gone')
        : t('join.title');

  return (
    <main style={pageStyle}>
      <section style={cardStyle} aria-busy={state.step === 'loading'}>
        <h1 ref={headingRef} tabIndex={-1} style={{ margin: '0 0 12px', fontSize: '1.375rem', lineHeight: 1.3, outline: 'none', overflowWrap: 'anywhere' }}>
          {heading}
        </h1>

        {state.step === 'loading' ? <p style={textStyle}>{t('join.loading')}</p> : null}

        {state.step === 'sign-in' ? (
          <>
            <p style={textStyle}>{t('join.signInBody')}</p>
            <a href={`${prefix}/auth/signin?redirect_to=${encodeURIComponent(`${prefix}/join`)}`} style={primaryStyle}>
              {t('join.signIn')}
            </a>
          </>
        ) : null}

        {state.step === 'offer' ? (
          <>
            <p style={textStyle}>{t(`join.can.${state.invite.role}`)}</p>
            {problem ? (
              <p role="alert" style={{ ...textStyle, color: status.danger }}>
                {problem}
              </p>
            ) : null}
            <button type="button" onClick={() => void open()} disabled={busy} style={{ ...primaryStyle, opacity: busy ? 0.6 : 1 }}>
              {t('join.open')}
            </button>
            <p style={{ ...textStyle, fontSize: '0.875rem', margin: '16px 0 8px' }}>
              {t('join.signedInAs', { account: state.session.email ?? state.session.name ?? '' })}
            </p>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              <AccountControls redirectTo={`${prefix}/join`} buttonStyle={secondaryStyle} />
            </div>
          </>
        ) : null}

        {state.step === 'gone' ? (
          <>
            <p style={textStyle}>{t('join.goneBody')}</p>
            <a href={`${prefix}/app`} style={secondaryStyle}>
              {t('join.goToBoards')}
            </a>
          </>
        ) : null}

        {state.step === 'failed' ? (
          <>
            <p role="alert" style={textStyle}>
              {t('join.failed')}
            </p>
            <button
              type="button"
              onClick={() => {
                setState({ step: 'loading' });
                setAttempt((n) => n + 1);
              }}
              style={primaryStyle}
            >
              {t('join.retry')}
            </button>
          </>
        ) : null}
      </section>
    </main>
  );
}

const pageStyle: React.CSSProperties = {
  minHeight: '100dvh',
  display: 'grid',
  placeItems: 'center',
  padding: 24,
  background: surface.base,
  color: neutral.text,
};

const cardStyle: React.CSSProperties = {
  width: '100%',
  maxWidth: 440,
  boxSizing: 'border-box',
  border: `1px solid ${neutral.border}`,
  borderRadius: 12,
  padding: 24,
  background: surface.raised,
};

const textStyle: React.CSSProperties = { margin: '0 0 20px', color: neutral.textSecondary, lineHeight: 1.6 };

const secondaryStyle: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  minHeight: 44,
  padding: '8px 14px',
  borderRadius: 8,
  border: `1px solid ${neutral.border}`,
  background: 'transparent',
  color: neutral.text,
  fontSize: '0.9375rem',
  textDecoration: 'none',
  cursor: 'pointer',
};

const primaryStyle: React.CSSProperties = {
  ...secondaryStyle,
  width: '100%',
  boxSizing: 'border-box',
  minHeight: 48,
  border: 'none',
  background: brand.primary,
  color: surface.white,
  fontWeight: 600,
  fontSize: '1rem',
};
