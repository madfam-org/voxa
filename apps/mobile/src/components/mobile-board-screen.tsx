import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import type { BoardButton } from '@voxa/core';
import {
  applyKeyboardActivation,
  formatKeyboardUtterance,
  isKeyboardSpeakButton,
  isLiteracyKeyboardBoard,
  isVisualScheduleBoard,
  listScheduleSteps,
  scheduleProgress,
} from '@voxa/core';
import { fitzgeraldColor, resolvePartOfSpeech } from '@voxa/vocabulary';
import type { ScanOrder, SwitchGroupStrategy } from '@voxa/access';
import { activatesOnPress, activatesOnRelease, touchGuardActive } from '@voxa/access';
import { buttonLabel, buttonSpeech, WEB_URL } from '@/lib/board-utils';
import { boardHidesSymbols, buttonSymbolUri, showsMulberrySymbol } from '@/lib/symbol-uri';
import { MobileButtonSymbol, MobileSymbolCredit } from '@/components/mobile-button-symbol';
import { speakButton, speakText } from '@/lib/play-button-speech';
import { useMobileAuth } from '@/hooks/use-mobile-auth';
import { useMobileSwitchScan } from '@/hooks/use-mobile-switch-scan';
import { useMobileSyncedBoard } from '@/hooks/use-mobile-synced-board';
import { MobileSwitchKeyCapture } from '@/components/mobile-switch-key-capture';
import {
  loadMobileSettings,
  saveMobileSettings,
  type MobileCommunicatorSettings,
} from '@/lib/mobile-settings';

/** 1 cm minimum touch target @ 96 dpi, scaled 1.2× */
const TARGET = Math.round(38 * 1.2);

export function MobileBoardScreen() {
  const [utterance, setUtterance] = useState<string[]>([]);
  const [completedStepIds, setCompletedStepIds] = useState<Set<string>>(() => new Set());
  const [settings, setSettings] = useState<MobileCommunicatorSettings>({
    accessMode: 'touch',
    switchIntervalMs: 1200,
    switchOrder: 'row-major',
    switchGroupStrategy: 'none',
    auditoryScanHighlight: true,
    auditoryScanVoice: false,
    auditoryScanBeep: true,
    touchGuardEnabled: false,
    touchGuardMask: 'both',
    touchActivation: 'press',
  });
  const pendingTouchRef = useRef<string | null>(null);
  const { accessToken, userId, isAuthenticated, configured, signIn, signOut, loading: authLoading } =
    useMobileAuth();
  const {
    board,
    boardCatalog,
    syncStatus,
    error,
    pendingSave,
    syncError,
    accessNotice,
    setBoardId,
    retryPendingSave,
  } = useMobileSyncedBoard({ accessToken, userId });

  useEffect(() => {
    void loadMobileSettings().then(setSettings);
  }, []);

  const switchScanEnabled = settings.accessMode === 'switch';

  const sorted = [...board.grid.buttons].sort(
    (a, b) => a.position.row - b.position.row || a.position.column - b.position.column,
  );

  const hideSymbols = boardHidesSymbols(board);
  const symbolUris = new Map(
    sorted.map((btn) => [btn.id as string, hideSymbols ? undefined : buttonSymbolUri(btn, WEB_URL)]),
  );
  const literacyMode = isLiteracyKeyboardBoard(board);
  const scheduleMode = isVisualScheduleBoard(board);
  const scheduleSteps = scheduleMode ? listScheduleSteps(board) : [];
  const scheduleState = scheduleMode
    ? scheduleProgress(completedStepIds, scheduleSteps)
    : { completed: 0, total: 0, currentStepId: null };
  const touchGuardOn =
    settings.accessMode === 'touch' &&
    touchGuardActive({ enabled: settings.touchGuardEnabled, mask: settings.touchGuardMask });

  useEffect(() => {
    setCompletedStepIds(new Set());
  }, [board.id]);

  const activate = useCallback(
    (btn: BoardButton) => {
      if (btn.navigateToBoardId) {
        void setBoardId(btn.navigateToBoardId as string);
        return;
      }

      if (literacyMode && btn.kind === 'analytic' && btn.keyboardRole) {
        if (isKeyboardSpeakButton(btn)) {
          const text = formatKeyboardUtterance(utterance);
          if (text) void speakText(text);
          return;
        }
        const result = applyKeyboardActivation(utterance, btn);
        setUtterance(result.utterance);
        return;
      }

      if (scheduleMode) {
        setCompletedStepIds((prev) => new Set(prev).add(btn.id as string));
        void speakButton(btn, { accessToken });
        return;
      }

      const text = buttonSpeech(btn);
      setUtterance((prev) => [...prev, text]);
      void speakButton(btn, { accessToken });
    },
    [accessToken, literacyMode, scheduleMode, setBoardId, utterance],
  );

  const { isHighlighted, isGroupHighlighted, advance, select, activeLabel } = useMobileSwitchScan({
    enabled: switchScanEnabled,
    rows: board.grid.rows,
    columns: board.grid.columns,
    buttons: sorted,
    intervalMs: settings.switchIntervalMs,
    order: settings.switchOrder,
    groupStrategy: settings.switchGroupStrategy,
    auditoryHighlight: settings.auditoryScanHighlight,
    auditoryVoice: settings.auditoryScanVoice,
    auditoryBeep: settings.auditoryScanBeep,
    onSelect: activate,
  });

  const toggleSwitchMode = useCallback(() => {
    const nextMode = settings.accessMode === 'switch' ? 'touch' : 'switch';
    const next = { ...settings, accessMode: nextMode as MobileCommunicatorSettings['accessMode'] };
    setSettings(next);
    void saveMobileSettings(next);
  }, [settings]);

  const patchSettings = useCallback((patch: Partial<MobileCommunicatorSettings>) => {
    const next = { ...settings, ...patch };
    setSettings(next);
    void saveMobileSettings(next);
  }, [settings]);

  const configureSwitchScan = useCallback(() => {
    const groupLabel =
      settings.switchGroupStrategy === 'rows'
        ? 'Row groups'
        : settings.switchGroupStrategy === 'regions'
          ? 'Region groups'
          : 'Single-level';
    Alert.alert(
      'Switch scan speed',
      `${settings.switchIntervalMs} ms · ${settings.switchOrder.replace('-', ' ')} · ${groupLabel}`,
      [
        { text: 'Faster (600 ms)', onPress: () => patchSettings({ switchIntervalMs: 600 }) },
        { text: 'Default (1200 ms)', onPress: () => patchSettings({ switchIntervalMs: 1200 }) },
        { text: 'Slower (2000 ms)', onPress: () => patchSettings({ switchIntervalMs: 2000 }) },
        {
          text: 'Row-major order',
          onPress: () => patchSettings({ switchOrder: 'row-major' as ScanOrder }),
        },
        {
          text: 'Column-major order',
          onPress: () => patchSettings({ switchOrder: 'column-major' as ScanOrder }),
        },
        {
          text: 'Group: single-level',
          onPress: () => patchSettings({ switchGroupStrategy: 'none' as SwitchGroupStrategy }),
        },
        {
          text: 'Group: rows',
          onPress: () => patchSettings({ switchGroupStrategy: 'rows' as SwitchGroupStrategy }),
        },
        {
          text: 'Group: regions',
          onPress: () => patchSettings({ switchGroupStrategy: 'regions' as SwitchGroupStrategy }),
        },
        {
          text: settings.auditoryScanBeep ? 'Beep: on' : 'Beep: off',
          onPress: () => patchSettings({ auditoryScanBeep: !settings.auditoryScanBeep }),
        },
        {
          text: settings.auditoryScanVoice ? 'Voice: on' : 'Voice: off',
          onPress: () => patchSettings({ auditoryScanVoice: !settings.auditoryScanVoice }),
        },
        { text: 'Cancel', style: 'cancel' },
      ],
    );
  }, [
    patchSettings,
    settings.auditoryScanBeep,
    settings.auditoryScanVoice,
    settings.switchGroupStrategy,
    settings.switchIntervalMs,
    settings.switchOrder,
  ]);

  const configureTouchAccess = useCallback(() => {
    Alert.alert(
      'Touch access',
      `${activatesOnRelease(settings.touchActivation) ? 'Release' : 'Press'} activation · ${
        settings.touchGuardEnabled ? `guard: ${settings.touchGuardMask}` : 'guard off'
      }`,
      [
        {
          text: 'Activation: press',
          onPress: () => patchSettings({ touchActivation: 'press' }),
        },
        {
          text: 'Activation: release',
          onPress: () => patchSettings({ touchActivation: 'release' }),
        },
        {
          text: settings.touchGuardEnabled ? 'Disable guard' : 'Enable guard',
          onPress: () => patchSettings({ touchGuardEnabled: !settings.touchGuardEnabled }),
        },
        {
          text: 'Guard: gutters + edge',
          onPress: () => patchSettings({ touchGuardEnabled: true, touchGuardMask: 'both' }),
        },
        {
          text: 'Guard: between cells',
          onPress: () => patchSettings({ touchGuardEnabled: true, touchGuardMask: 'gutter' }),
        },
        {
          text: 'Guard: board edge',
          onPress: () => patchSettings({ touchGuardEnabled: true, touchGuardMask: 'perimeter' }),
        },
        { text: 'Cancel', style: 'cancel' },
      ],
    );
  }, [
    patchSettings,
    settings.touchActivation,
    settings.touchGuardEnabled,
    settings.touchGuardMask,
  ]);

  const handleButtonPress = useCallback(
    (btn: BoardButton) => {
      if (switchScanEnabled) {
        if (isHighlighted(btn)) activate(btn);
        else if (isGroupHighlighted(btn)) select();
        return;
      }
      if (settings.accessMode === 'touch' && !activatesOnPress(settings.touchActivation)) {
        return;
      }
      activate(btn);
    },
    [
      activate,
      isGroupHighlighted,
      isHighlighted,
      select,
      settings.accessMode,
      settings.touchActivation,
      switchScanEnabled,
    ],
  );

  const renderBoardButton = (btn: BoardButton) => {
    const borderColor = fitzgeraldColor(resolvePartOfSpeech(btn));
    const highlighted = isHighlighted(btn);
    const groupHighlighted = isGroupHighlighted(btn);
    const symbolUri = symbolUris.get(btn.id as string);
    const stepCompleted = scheduleMode && completedStepIds.has(btn.id as string);
    const stepCurrent =
      scheduleMode && !stepCompleted && (btn.id as string) === scheduleState.currentStepId;

    return (
      <Pressable
        key={btn.id as string}
        accessibilityRole="button"
        accessibilityLabel={
          stepCompleted
            ? `${buttonLabel(btn)} (completed)`
            : stepCurrent
              ? `${buttonLabel(btn)} (current step)`
              : buttonLabel(btn)
        }
        accessibilityState={{ selected: highlighted || groupHighlighted }}
        onPressIn={() => {
          if (
            !switchScanEnabled &&
            settings.accessMode === 'touch' &&
            activatesOnRelease(settings.touchActivation)
          ) {
            pendingTouchRef.current = btn.id as string;
          }
        }}
        onPressOut={() => {
          if (
            !switchScanEnabled &&
            settings.accessMode === 'touch' &&
            activatesOnRelease(settings.touchActivation) &&
            pendingTouchRef.current === (btn.id as string)
          ) {
            handleButtonPress(btn);
          }
          pendingTouchRef.current = null;
        }}
        onPress={() => handleButtonPress(btn)}
        style={[
          scheduleMode ? styles.scheduleStep : styles.cell,
          {
            borderColor: highlighted
              ? '#facc15'
              : groupHighlighted
                ? '#ca8a04'
                : stepCompleted
                  ? '#22c55e'
                  : stepCurrent
                    ? '#facc15'
                    : borderColor,
          },
          highlighted
            ? styles.cellHighlighted
            : groupHighlighted
              ? styles.cellGroupHighlighted
              : stepCompleted
                ? styles.scheduleStepCompleted
                : stepCurrent
                  ? styles.scheduleStepCurrent
                  : null,
        ]}
      >
        {scheduleMode ? (
          <Text style={styles.scheduleStepIndex}>{stepCompleted ? '✓' : btn.position.row + 1}</Text>
        ) : null}
        {symbolUri ? (
          <MobileButtonSymbol uri={symbolUri} size={scheduleMode ? TARGET : Math.round(TARGET * 1.1)} />
        ) : null}
        <Text style={styles.cellLabel}>{buttonLabel(btn)}</Text>
      </Pressable>
    );
  };

  const gridRows = Array.from({ length: board.grid.rows }, (_, row) =>
    sorted.filter((btn) => btn.position.row === row),
  );

  const pickBoard = useCallback(() => {
    if (boardCatalog.length <= 1) return;
    Alert.alert(
      'Switch board',
      undefined,
      boardCatalog.map((item) => ({
        text: item.name,
        onPress: () => void setBoardId(item.id),
      })),
    );
  }, [boardCatalog, setBoardId]);

  const syncLabel =
    syncStatus === 'live'
      ? pendingSave
        ? '● Live (save queued)'
        : '● Live'
      : syncStatus === 'connecting'
        ? '… Connecting'
        : '○ Offline';

  return (
    <View style={styles.root}>
      <MobileSwitchKeyCapture enabled={switchScanEnabled} onAdvance={advance} onSelect={select} />
      <View style={styles.header}>
        <Text style={styles.title}>Voxa</Text>
        <Text style={styles.meta}>
          {board.name} · {syncLabel} v{board.version}
        </Text>
        {isAuthenticated && boardCatalog.length > 1 ? (
          <Pressable style={styles.headerBtnSecondary} onPress={pickBoard}>
            <Text style={styles.headerBtnText}>Boards</Text>
          </Pressable>
        ) : null}
        <Pressable style={styles.headerBtnSecondary} onPress={toggleSwitchMode}>
          <Text style={styles.headerBtnText}>
            {switchScanEnabled ? 'Switch on' : 'Switch off'}
          </Text>
        </Pressable>
        {!switchScanEnabled ? (
          <Pressable style={styles.headerBtnSecondary} onPress={configureTouchAccess}>
            <Text style={styles.headerBtnText}>
              {activatesOnRelease(settings.touchActivation)
                ? 'Release'
                : touchGuardOn
                  ? 'Guard on'
                  : 'Touch'}
            </Text>
          </Pressable>
        ) : null}
        {!authLoading && configured ? (
          isAuthenticated ? (
            <Pressable style={styles.headerBtnSecondary} onPress={() => void signOut()}>
              <Text style={styles.headerBtnText}>Sign out</Text>
            </Pressable>
          ) : (
            <Pressable style={styles.headerBtnSecondary} onPress={() => void signIn()}>
              <Text style={styles.headerBtnText}>Sign in</Text>
            </Pressable>
          )
        ) : null}
        <Text style={styles.utterance}>
          {scheduleMode
            ? scheduleState.completed >= scheduleState.total && scheduleState.total > 0
              ? 'Routine complete — tap Clear to start over'
              : `Step ${Math.min(scheduleState.completed + 1, scheduleState.total)} of ${scheduleState.total}`
            : literacyMode
              ? formatKeyboardUtterance(utterance) || 'Type on the keyboard…'
              : utterance.length
                ? utterance.join(' ')
                : 'Tap to communicate…'}
        </Text>
        <Pressable
          style={styles.headerBtn}
          onPress={() => {
            const text = literacyMode ? formatKeyboardUtterance(utterance) : utterance.join(' ');
            if (text) speakText(text);
          }}
        >
          <Text style={styles.headerBtnText}>Speak</Text>
        </Pressable>
        <Pressable style={styles.headerBtn} onPress={() => {
          setUtterance([]);
          setCompletedStepIds(new Set());
        }}>
          <Text style={styles.headerBtnText}>Clear</Text>
        </Pressable>
      </View>

      {error ? <Text style={styles.banner}>{error}</Text> : null}
      {accessNotice ? <Text style={styles.banner}>{accessNotice}</Text> : null}

      {syncStatus === 'offline' && !pendingSave ? (
        <View style={styles.offlineRow}>
          <Text style={styles.offlineText}>
            {error ?? 'Offline — using cached board until connection returns.'}
          </Text>
        </View>
      ) : null}

      {pendingSave ? (
        <View style={styles.pendingRow}>
          <Text style={styles.pendingText}>
            {syncError ? `Save queued — ${syncError}` : 'Save queued — will sync when online'}
          </Text>
          <Pressable style={styles.retryBtn} onPress={() => void retryPendingSave()}>
            <Text style={styles.retryBtnText}>Retry</Text>
          </Pressable>
        </View>
      ) : null}

      {switchScanEnabled ? (
        <View style={styles.switchBar}>
          <Text style={styles.switchMeta} numberOfLines={1}>
            Scan: {activeLabel || '—'}
          </Text>
          <Pressable style={styles.switchBtn} onPress={advance} accessibilityLabel="Advance scan">
            <Text style={styles.switchBtnText}>Next</Text>
          </Pressable>
          <Pressable style={styles.switchBtn} onPress={configureSwitchScan} accessibilityLabel="Switch scan settings">
            <Text style={styles.switchBtnText}>Tune</Text>
          </Pressable>
          <Pressable style={styles.switchBtnPrimary} onPress={select} accessibilityLabel="Select scanned cell">
            <Text style={styles.switchBtnText}>Select</Text>
          </Pressable>
        </View>
      ) : null}

      <ScrollView contentContainerStyle={scheduleMode ? styles.scheduleList : styles.grid}>
        {scheduleMode ? (
          sorted.map((btn, index) => (
            <View key={btn.id as string}>
              {touchGuardOn && index > 0 && settings.touchGuardMask !== 'perimeter' ? (
                <View style={styles.touchGuardStrip} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
              ) : null}
              {renderBoardButton(btn)}
            </View>
          ))
        ) : touchGuardOn ? (
          <View style={styles.guardedBoard}>
            {settings.touchGuardMask !== 'gutter' ? (
              <View style={styles.touchGuardStrip} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
            ) : null}
            {gridRows.map((rowButtons, rowIndex) => (
              <View key={`row-${rowIndex}`}>
                {rowIndex > 0 && settings.touchGuardMask !== 'perimeter' ? (
                  <View style={styles.touchGuardStrip} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
                ) : null}
                <View style={styles.gridRow}>
                  {rowButtons.map((btn, columnIndex) => (
                    <View key={btn.id as string} style={styles.gridCellWrap}>
                      {columnIndex > 0 && settings.touchGuardMask !== 'perimeter' ? (
                        <View style={styles.touchGuardColumnStrip} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
                      ) : null}
                      {renderBoardButton(btn)}
                    </View>
                  ))}
                </View>
              </View>
            ))}
            {settings.touchGuardMask !== 'gutter' ? (
              <View style={styles.touchGuardStrip} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
            ) : null}
          </View>
        ) : (
          sorted.map((btn) => renderBoardButton(btn))
        )}
      </ScrollView>
      {showsMulberrySymbol([...symbolUris.values()]) ? <MobileSymbolCredit /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#0a0a0a' },
  header: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
    padding: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#333',
  },
  title: { color: '#f5f5f5', fontSize: 18, fontWeight: '700' },
  meta: { color: '#a3a3a3', fontSize: 12 },
  utterance: {
    flexGrow: 1,
    minWidth: 160,
    color: '#f5f5f5',
    backgroundColor: '#171717',
    padding: 10,
    borderRadius: 8,
  },
  headerBtn: {
    backgroundColor: '#2563eb',
    minWidth: TARGET,
    minHeight: TARGET,
    borderRadius: 8,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 14,
  },
  headerBtnSecondary: {
    backgroundColor: '#262626',
    minHeight: 38,
    borderRadius: 8,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: '#404040',
  },
  headerBtnText: { color: '#fff', fontWeight: '600' },
  banner: { color: '#fcd34d', padding: 8, paddingHorizontal: 12, fontSize: 13 },
  pendingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: '#422006',
  },
  offlineRow: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: '#1e293b',
  },
  offlineText: { color: '#93c5fd', fontSize: 13 },
  pendingText: { flex: 1, color: '#fde68a', fontSize: 13 },
  retryBtn: {
    backgroundColor: '#78350f',
    borderRadius: 6,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  retryBtnText: { color: '#fff', fontWeight: '600', fontSize: 13 },
  switchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: '#172554',
  },
  switchMeta: { flex: 1, color: '#bfdbfe', fontSize: 13 },
  switchBtn: {
    backgroundColor: '#262626',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderWidth: 1,
    borderColor: '#404040',
  },
  switchBtnPrimary: {
    backgroundColor: '#2563eb',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  switchBtnText: { color: '#fff', fontWeight: '700', fontSize: 13 },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    padding: 12,
    gap: 8,
    justifyContent: 'center',
  },
  scheduleList: {
    padding: 12,
    gap: 10,
  },
  scheduleStep: {
    width: '100%',
    minHeight: TARGET * 1.4,
    borderWidth: 3,
    borderRadius: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    backgroundColor: '#111',
  },
  scheduleStepCompleted: {
    opacity: 0.78,
    backgroundColor: '#052e16',
  },
  scheduleStepCurrent: {
    backgroundColor: '#422006',
  },
  scheduleStepIndex: {
    width: 28,
    height: 28,
    borderRadius: 14,
    borderWidth: 2,
    borderColor: '#525252',
    color: '#f5f5f5',
    textAlign: 'center',
    lineHeight: 24,
    fontWeight: '700',
  },
  touchGuardStrip: {
    height: 10,
    backgroundColor: 'rgba(15, 23, 42, 0.38)',
  },
  guardedBoard: {
    width: '100%',
    paddingHorizontal: 4,
  },
  gridRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    justifyContent: 'center',
  },
  gridCellWrap: {
    flexDirection: 'row',
    alignItems: 'stretch',
  },
  touchGuardColumnStrip: {
    width: 10,
    alignSelf: 'stretch',
    backgroundColor: 'rgba(15, 23, 42, 0.38)',
  },
  cell: {
    width: TARGET * 2.2,
    minHeight: TARGET * 1.4,
    borderWidth: 3,
    borderRadius: 8,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 8,
    backgroundColor: '#111',
  },
  cellHighlighted: {
    backgroundColor: '#422006',
  },
  cellGroupHighlighted: {
    backgroundColor: '#1c1917',
  },
  cellLabel: { color: '#f5f5f5', fontWeight: '600', textAlign: 'center' },
});
