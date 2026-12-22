'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import { routing } from '@/i18n/routing';
import { useAppDialog } from '@/components/app-dialog';
import {
  createShareLink,
  loadSharing,
  shareUrl,
  SharingError,
  stopSharingWith,
  withdrawShareLink,
  type BoardSharing,
  type MemberRole,
} from '@/lib/board-sharing';
import { brand, neutral, status, surface } from '@/lib/tokens';

const MAX_LABEL = 40;
const ROLES: readonly MemberRole[] = ['communicator', 'editor'];

interface SharePanelProps {
  boardId: string;
  /** The board has buttons that open other boards, which are shared one by one. */
  opensOthers: boolean;
  onClose: () => void;
}

/**
 * Share the board on screen: make a single-use link, see who has the board,
 * stop sharing. For people who manage the board (the API refuses others).
 */
export function SharePanel({ boardId, opensOthers, onClose }: SharePanelProps): React.ReactNode {
  const t = useTranslations('sharing');
  const tc = useTranslations('common');
  const locale = useLocale();
  const ids = useId();
  const dialogs = useAppDialog();
  const [sharing, setSharing] = useState<BoardSharing | null>(null);
  const [role, setRole] = useState<MemberRole>('communicator');
  const [label, setLabel] = useState('');
  const [link, setLink] = useState<{ url: string; expiresAt: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const linkRef = useRef<HTMLInputElement>(null);

  const explain = useCallback(
    (err: unknown): string => {
      const code = err instanceof SharingError ? err.code : 'OTHER';
      return t(`errors.${code}`);
    },
    [t],
  );

  const load = useCallback(async () => {
    try {
      setSharing(await loadSharing(boardId));
      setError(null);
    } catch {
      setError(t('loadFailed'));
    }
  }, [boardId, t]);

  useEffect(() => {
    setSharing(null);
    setLink(null);
    void load();
  }, [load]);

  const date = (iso: string) =>
    new Date(iso).toLocaleDateString(locale, { day: 'numeric', month: 'long' });

  /** Runs one change, then reads the list again; the message says what failed. */
  const change = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
      await load();
    } catch (err) {
      setError(explain(err));
    } finally {
      setBusy(false);
    }
  };

  const makeLink = () =>
    change(async () => {
      const made = await createShareLink(boardId, role, label);
      const prefix = locale === routing.defaultLocale ? '' : `/${locale}`;
      setLink({ url: shareUrl(window.location.origin, prefix, made.token), expiresAt: made.invite.expiresAt });
      setCopied(false);
      setLabel('');
      // The link is on screen once: put it under the person's hands.
      requestAnimationFrame(() => linkRef.current?.select());
    });

  const copyLink = async () => {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link.url);
      setCopied(true);
    } catch {
      // No clipboard permission: leave it selected to copy by hand.
      linkRef.current?.select();
    }
  };

  const nameOf = (person: { label?: string }) => person.label ?? t('unnamed');

  const confirmRemove = async (memberId: string, name: string) => {
    if (await dialogs.confirm(t('removeConfirm', { name }), { confirmLabel: t('remove') })) {
      void change(() => stopSharingWith(boardId, memberId));
    }
  };

  const editors = sharing?.editors;
  const editorsFull = editors?.limit != null && editors.used >= editors.limit;
  const onlyForEditors = role === 'editor' && editorsFull && (editors?.onOtherBoards ?? 0) > 0;
  const blocked = role === 'editor' && editorsFull && !onlyForEditors;

  return (
    <aside role="dialog" aria-label={t('title')} data-voxa-share="" style={panelStyle}>
      {dialogs.dialog}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
        <h2 style={{ margin: 0, fontSize: '1rem' }}>{t('title')}</h2>
        <button type="button" onClick={onClose} style={buttonStyle}>
          {tc('close')}
        </button>
      </div>
      <p style={noteStyle}>{t('description')}</p>
      {opensOthers ? <p style={noteStyle}>{t('opensOthers')}</p> : null}

      <form
        onSubmit={(event) => {
          event.preventDefault();
          void makeLink();
        }}
      >
        <fieldset style={{ border: 'none', margin: '0 0 16px', padding: 0 }}>
          <legend style={{ padding: 0, marginBottom: 8, fontSize: '0.875rem', fontWeight: 600 }}>{t('roleLegend')}</legend>
          {ROLES.map((option) => (
            <label key={option} style={choiceStyle(role === option)}>
              <input
                type="radio"
                name={`${ids}-role`}
                value={option}
                checked={role === option}
                onChange={() => setRole(option)}
                aria-describedby={`${ids}-${option}`}
                style={{ width: 20, height: 20, margin: '2px 0 0', flex: 'none', accentColor: brand.primary }}
              />
              <span>
                <span style={{ fontWeight: 600 }}>{t(`roles.${option}`)}</span>
                <span id={`${ids}-${option}`} style={{ ...noteStyle, display: 'block', margin: '2px 0 0' }}>
                  {t(`roleHelp.${option}`)}
                </span>
              </span>
            </label>
          ))}
        </fieldset>

        {blocked ? (
          <p role="status" style={{ ...noteStyle, color: status.warning }}>
            {t('editorLimit', { limit: editors!.limit! })} <Link href="/#pricing" style={{ color: brand.link }}>{t('seePlans')}</Link>
          </p>
        ) : null}

        {onlyForEditors ? (
          <p role="status" style={noteStyle}>
            {t('editorLimitOthers')}
          </p>
        ) : null}

        <label htmlFor={`${ids}-label`} style={{ display: 'block', fontSize: '0.875rem', fontWeight: 600 }}>
          {t('labelField')}
        </label>
        <input
          id={`${ids}-label`}
          value={label}
          maxLength={MAX_LABEL}
          autoComplete="off"
          onChange={(event) => setLabel(event.target.value)}
          aria-describedby={`${ids}-label-help`}
          style={fieldStyle}
        />
        <p id={`${ids}-label-help`} style={noteStyle}>
          {t('labelHelp')}
        </p>

        <button type="submit" disabled={busy || blocked} style={{ ...primaryStyle, opacity: busy || blocked ? 0.6 : 1 }}>
          {busy ? tc('loading') : t('createLink')}
        </button>
      </form>

      <div aria-live="polite">
        {error ? <p style={{ ...noteStyle, color: status.danger, marginTop: 12 }}>{error}</p> : null}
        {link ? (
          <div style={{ marginTop: 16, padding: 12, borderRadius: 8, background: surface.base, border: `1px solid ${neutral.border}` }}>
            <label htmlFor={`${ids}-link`} style={{ display: 'block', fontSize: '0.875rem', fontWeight: 600 }}>
              {t('linkReady')}
            </label>
            <input ref={linkRef} id={`${ids}-link`} readOnly value={link.url} onFocus={(e) => e.target.select()} style={fieldStyle} />
            <button type="button" onClick={() => void copyLink()} style={{ ...buttonStyle, width: '100%', minHeight: 44 }}>
              {copied ? t('copied') : t('copy')}
            </button>
            <p style={{ ...noteStyle, margin: '8px 0 0' }}>{t('linkOnce', { date: date(link.expiresAt) })}</p>
          </div>
        ) : null}
      </div>

      {sharing ? (
        <>
          <PeopleList
            title={t('members')}
            empty={t('membersEmpty')}
            people={sharing.members}
            describe={(p) => ({ name: nameOf(p), detail: t(`roles.${p.role}`) })}
            actionLabel={t('remove')}
            actionName={(p) => t('removeNamed', { name: nameOf(p) })}
            busy={busy}
            onAction={(p) => void confirmRemove(p.id, nameOf(p))}
          />
          {sharing.invites.length > 0 ? (
            <PeopleList
              title={t('waiting')}
              people={sharing.invites}
              describe={(p) => ({
                name: nameOf(p),
                detail: `${t(`roles.${p.role}`)}. ${t('expires', { date: date(p.expiresAt) })}`,
              })}
              actionLabel={t('withdraw')}
              actionName={(p) => t('withdrawNamed', { name: nameOf(p) })}
              busy={busy}
              onAction={(p) => void change(() => withdrawShareLink(boardId, p.id))}
            />
          ) : null}
          {editors && editors.limit !== null && editors.limit > 1 ? (
            <p style={{ ...noteStyle, marginTop: 16 }}>{t('editorsUsed', { used: editors.used, limit: editors.limit })}</p>
          ) : null}
        </>
      ) : null}
    </aside>
  );
}

function PeopleList<P extends { id: string }>({
  title,
  empty,
  people,
  describe,
  actionLabel,
  actionName,
  busy,
  onAction,
}: {
  title: string;
  empty?: string;
  people: P[];
  describe: (person: P) => { name: string; detail: string };
  actionLabel: string;
  /** What the action does and to whom, for a screen reader. */
  actionName: (person: P) => string;
  busy: boolean;
  onAction: (person: P) => void;
}): React.ReactNode {
  return (
    <section style={{ marginTop: 20 }}>
      <h3 style={{ margin: '0 0 8px', fontSize: '0.875rem' }}>{title}</h3>
      {people.length === 0 && empty ? <p style={{ ...noteStyle, margin: 0 }}>{empty}</p> : null}
      <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
        {people.map((person) => {
          const { name, detail } = describe(person);
          return (
            <li
              key={person.id}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                padding: '10px 0',
                borderTop: `1px solid ${neutral.borderSubtle}`,
              }}
            >
              <span style={{ minWidth: 0 }}>
                <span style={{ display: 'block', fontSize: '0.875rem', fontWeight: 600, overflowWrap: 'anywhere' }}>{name}</span>
                <span style={{ display: 'block', fontSize: '0.8125rem', color: neutral.muted }}>{detail}</span>
              </span>
              <button type="button" disabled={busy} onClick={() => onAction(person)} aria-label={actionName(person)} style={buttonStyle}>
                {actionLabel}
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

const panelStyle: React.CSSProperties = {
  width: 340,
  maxWidth: '100%',
  boxSizing: 'border-box',
  background: surface.section,
  color: neutral.textSubtle,
  borderLeft: `1px solid ${neutral.borderSubtle}`,
  padding: 16,
  overflowY: 'auto',
};

const noteStyle: React.CSSProperties = {
  margin: '0 0 12px',
  fontSize: '0.8125rem',
  color: neutral.muted,
  lineHeight: 1.5,
};

const fieldStyle: React.CSSProperties = {
  width: '100%',
  boxSizing: 'border-box',
  minHeight: 44,
  margin: '6px 0 8px',
  background: surface.base,
  color: neutral.textSubtle,
  border: `1px solid ${neutral.border}`,
  borderRadius: 6,
  padding: '8px 10px',
  fontSize: '1rem',
};

const buttonStyle: React.CSSProperties = {
  background: surface.overlay,
  color: surface.white,
  border: `1px solid ${neutral.border}`,
  borderRadius: 6,
  padding: '8px 12px',
  minWidth: 44,
  minHeight: 44,
  cursor: 'pointer',
  fontSize: '0.875rem',
};

const primaryStyle: React.CSSProperties = {
  ...buttonStyle,
  width: '100%',
  background: brand.primary,
  border: 'none',
  fontWeight: 600,
};

const choiceStyle = (chosen: boolean): React.CSSProperties => ({
  display: 'flex',
  gap: 10,
  padding: '10px 12px',
  marginBottom: 8,
  borderRadius: 8,
  cursor: 'pointer',
  fontSize: '0.875rem',
  border: `1px solid ${chosen ? brand.link : neutral.border}`,
  background: chosen ? surface.overlay : 'transparent',
});
