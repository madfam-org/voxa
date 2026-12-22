'use client';

import { useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { neutral, surface } from '@/lib/tokens';

/** Up to this width a panel beside the board leaves neither of them usable. */
const PHONE = '(max-width: 640px)';

function onPhoneChange(changed: () => void): () => void {
  const query = window.matchMedia(PHONE);
  query.addEventListener('change', changed);
  return () => query.removeEventListener('change', changed);
}

/** True where an open `SidePanel` covers the board instead of standing beside it. */
export function usePanelsCoverBoard(): boolean {
  return useSyncExternalStore(
    onPhoneChange,
    () => window.matchMedia(PHONE).matches,
    () => false,
  );
}

interface SidePanelProps {
  label: string;
  /** Beside the board. On a phone the panel takes the whole screen. */
  width: number;
  onClose: () => void;
  children: React.ReactNode;
  'data-voxa-share'?: string;
}

/**
 * A panel of the board screen. Beside the board where there is room; on a phone,
 * a native modal over everything, so focus stays inside and Escape or the back
 * gesture closes it. One element for both, so turning the phone keeps what the
 * panel holds (a link just made, a word half typed).
 */
export function SidePanel({ label, width, onClose, children, ...data }: SidePanelProps): React.ReactNode {
  const ref = useRef<HTMLDialogElement>(null);
  const phone = usePanelsCoverBoard();

  useLayoutEffect(() => {
    const panel = ref.current;
    if (!panel) return;
    if (phone) {
      panel.showModal();
      return () => panel.close();
    }
    // Not `show()`, which would take the focus away from the board.
    panel.setAttribute('open', '');
    return () => panel.removeAttribute('open');
  }, [phone]);

  return (
    <dialog
      ref={ref}
      aria-label={label}
      style={{ ...baseStyle, ...(phone ? phoneStyle : { ...besideStyle, width }) }}
      onClose={(event) => {
        // Turning the phone closes and opens it again; only the person ends it.
        if (event.target === event.currentTarget && !event.currentTarget.open) onClose();
      }}
      {...data}
    >
      {children}
    </dialog>
  );
}

const baseStyle: React.CSSProperties = {
  boxSizing: 'border-box',
  margin: 0,
  border: 'none',
  maxHeight: 'none',
  background: surface.section,
  color: neutral.textSubtle,
  overflowY: 'auto',
};

const besideStyle: React.CSSProperties = {
  position: 'static',
  height: 'auto',
  maxWidth: '100%',
  borderLeft: `1px solid ${neutral.borderSubtle}`,
  padding: 16,
};

const phoneStyle: React.CSSProperties = {
  position: 'fixed',
  inset: 0,
  width: '100%',
  height: '100%',
  maxWidth: 'none',
  padding: '16px 16px calc(16px + env(safe-area-inset-bottom))',
  overscrollBehavior: 'contain',
};
