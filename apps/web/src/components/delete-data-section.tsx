'use client';

import { useId, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import type { AppDialogApi } from '@/components/app-dialog';
import { purgeAccountData } from '@/lib/account-data';
import { editorPinIsConfigured, isEditorUnlocked, unlockEditor } from '@/lib/editor-pin';
import {
  deletePersonalData,
  isConfirmed,
  loadPersonalData,
  type PersonalDataSummary,
} from '@/lib/personal-data';
import { neutral, status, surface } from '@/lib/tokens';

type Step =
  | { kind: 'closed'; problem?: 'loadFailed' | 'pinWrong' }
  | { kind: 'loading' }
  | { kind: 'review'; summary: PersonalDataSummary; problem?: 'mismatch' | 'failed' }
  | { kind: 'deleting'; summary: PersonalDataSummary };

/**
 * Settings section: delete everything Voxa's server keeps about this account.
 * It first says what goes and what stays, with this account's own numbers, and
 * asks for a typed word. On a tablet with an editor PIN it asks for the PIN
 * too, because the communicator in front of it may not be the account's owner.
 * Afterwards it empties this browser and signs out.
 */
export function DeleteDataSection({ dialogs }: { dialogs: AppDialogApi }): React.ReactNode {
  const t = useTranslations('deleteData');
  const id = useId();
  const [step, setStep] = useState<Step>({ kind: 'closed' });
  const [typed, setTyped] = useState('');
  const signOutRef = useRef<HTMLFormElement>(null);
  const word = t('word');

  const review = async () => {
    if (editorPinIsConfigured() && !isEditorUnlocked()) {
      const pin = await dialogs.prompt(t('pinPrompt'), { secret: true });
      if (pin === null) return;
      if (!(await unlockEditor(pin))) {
        setStep({ kind: 'closed', problem: 'pinWrong' });
        return;
      }
    }
    setStep({ kind: 'loading' });
    try {
      setStep({ kind: 'review', summary: await loadPersonalData() });
    } catch {
      setStep({ kind: 'closed', problem: 'loadFailed' });
    }
  };

  const erase = async (summary: PersonalDataSummary) => {
    if (!isConfirmed(typed, word)) {
      setStep({ kind: 'review', summary, problem: 'mismatch' });
      return;
    }
    setStep({ kind: 'deleting', summary });
    try {
      await deletePersonalData();
    } catch {
      setStep({ kind: 'review', summary, problem: 'failed' });
      return;
    }
    await purgeAccountData();
    signOutRef.current?.submit();
  };

  const summary = step.kind === 'review' || step.kind === 'deleting' ? step.summary : null;
  const busy = step.kind === 'loading' || step.kind === 'deleting';
  const problem = 'problem' in step ? step.problem : undefined;

  return (
    <section
      data-voxa-delete-data={step.kind}
      aria-labelledby={`${id}-title`}
      style={{ borderTop: `1px solid ${neutral.borderSubtle}`, paddingTop: 12, marginTop: 24 }}
    >
      <h3 id={`${id}-title`} style={{ margin: '0 0 4px', fontSize: '0.9375rem' }}>
        {t('title')}
      </h3>
      <p style={textStyle}>{t('intro')}</p>

      {summary ? (
        <form
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            if (!busy) void erase(summary);
          }}
        >
          <Consequences summary={summary} />
          <p style={textStyle}>{t('final')}</p>
          <label htmlFor={`${id}-word`} style={{ display: 'block', marginBottom: 6, fontSize: '0.875rem' }}>
            {t('confirmLabel', { word })}
          </label>
          <input
            id={`${id}-word`}
            type="text"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            value={typed}
            readOnly={busy}
            aria-invalid={problem === 'mismatch'}
            aria-describedby={`${id}-problem`}
            onChange={(event) => setTyped(event.target.value)}
            style={inputStyle}
          />
          <p id={`${id}-problem`} aria-live="polite" style={problemStyle}>
            {problem ? t(problem, { word }) : null}
          </p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <button type="submit" disabled={busy} style={dangerButton}>
              {busy ? t('deleting') : t('confirm')}
            </button>
            <CancelButton
              disabled={busy}
              onClick={() => {
                setTyped('');
                setStep({ kind: 'closed' });
              }}
            />
          </div>
        </form>
      ) : (
        <>
          <button type="button" onClick={() => void review()} disabled={busy} style={buttonStyle}>
            {busy ? t('loading') : t('start')}
          </button>
          <p aria-live="polite" style={problemStyle}>
            {problem ? t(problem, { word }) : null}
          </p>
        </>
      )}
      <form ref={signOutRef} method="post" action="/auth/signout" hidden />
    </section>
  );
}

function CancelButton({ disabled, onClick }: { disabled: boolean; onClick: () => void }) {
  const t = useTranslations('dialog');
  return (
    <button type="button" disabled={disabled} onClick={onClick} style={buttonStyle}>
      {t('cancel')}
    </button>
  );
}

function Consequences({ summary }: { summary: PersonalDataSummary }) {
  const t = useTranslations('deleteData');
  const { boards, sharedBoards, organizationBoards, sharedWithThem } = summary;
  return (
    <>
      <h4 style={listTitle}>{t('deleted')}</h4>
      <ul style={listStyle}>
        {boards > 0 ? (
          <li>
            {t('boards', { count: boards })}
            {sharedBoards > 0 ? ` ${t('sharedBoards', { count: sharedBoards })}` : null}
          </li>
        ) : null}
        <li>{t('account')}</li>
        {sharedWithThem > 0 ? <li>{t('sharedWithThem', { count: sharedWithThem })}</li> : null}
      </ul>
      <h4 style={listTitle}>{t('kept')}</h4>
      <ul style={listStyle}>
        {organizationBoards > 0 ? <li>{t('organizationBoards', { count: organizationBoards })}</li> : null}
        <li>{t('plan')}</li>
        <li>{t('contributions')}</li>
        <li>{t('device')}</li>
      </ul>
    </>
  );
}

const textStyle: React.CSSProperties = { margin: '0 0 12px', fontSize: '0.875rem', lineHeight: 1.5 };

const problemStyle: React.CSSProperties = {
  margin: '6px 0 12px',
  fontSize: '0.875rem',
  lineHeight: 1.5,
  color: status.danger,
};

const listTitle: React.CSSProperties = { margin: '0 0 4px', fontSize: '0.875rem' };

const listStyle: React.CSSProperties = {
  margin: '0 0 16px',
  paddingLeft: 20,
  display: 'grid',
  gap: 6,
  fontSize: '0.875rem',
  lineHeight: 1.5,
};

const inputStyle: React.CSSProperties = {
  width: '100%',
  boxSizing: 'border-box',
  minHeight: 44,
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
  minHeight: 44,
  cursor: 'pointer',
  fontSize: '0.875rem',
};

const dangerButton: React.CSSProperties = {
  ...buttonStyle,
  color: status.danger,
  border: `1px solid ${status.danger}`,
  fontWeight: 600,
};
