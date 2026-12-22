/** Unique identifiers */
export type BoardId = string & { readonly __brand: 'BoardId' };
export type ButtonId = string & { readonly __brand: 'ButtonId' };
export type ProfileId = string & { readonly __brand: 'ProfileId' };

export type LocaleCode = string;

/**
 * Modified Fitzgerald Key part-of-speech tag for button styling. `social`
 * covers social words and interjections (yes, no, please, thank you, sorry);
 * it shares the pink of the key's "Preposition / Social" row.
 */
export type PartOfSpeechTag =
  | 'adjective'
  | 'verb'
  | 'pronoun'
  | 'noun'
  | 'preposition'
  | 'social'
  | 'conjunction';

/** Team roles for collaborative board editing */
export type TeamRole = 'communicator' | 'editor' | 'admin';

export interface TeamMember {
  userId: string;
  role: TeamRole;
  displayName?: string;
}

export interface BoardAccess {
  boardId: BoardId;
  members: TeamMember[];
}

/** Grid position — immutable for motor-planning core slots */
export interface GridPosition {
  row: number;
  column: number;
}

export interface MediaAsset {
  url: string;
  mimeType: string;
  thumbnailUrl?: string;
}

export interface RecordedSpeech {
  url: string;
  recordedBy: string;
  durationMs?: number;
}

/** Alternate spoken forms (tenses, plurals, etc.) for analytic buttons */
export interface SpeechForm {
  id: string;
  label: string;
  speechText: string;
}

/** Analytic single-word or short-phrase button */
export interface AnalyticButton {
  kind: 'analytic';
  id: ButtonId;
  label: string;
  symbolUrl?: string;
  /** ARASAAC pictogram metadata for diversity traits and re-rendering. */
  symbolRef?: import('./symbol-ref.js').SymbolRef;
  speechText: string;
  audio?: RecordedSpeech;
  /** Alternate inflected forms; active form selected via activeSpeechFormId or tap-cycle */
  speechForms?: SpeechForm[];
  activeSpeechFormId?: string;
  locale: LocaleCode;
}

/** Gestalt Language Processing phrase chunk */
export interface GlpButton {
  kind: 'glp';
  id: ButtonId;
  phrase: string;
  symbolUrl?: string;
  symbolRef?: import('./symbol-ref.js').SymbolRef;
  audio?: RecordedSpeech;
  video?: MediaAsset;
  intonationNotes?: string;
  locale: LocaleCode;
}

export type BoardButton = (AnalyticButton | GlpButton) & {
  position: GridPosition;
  locked: boolean;
  partOfSpeech?: PartOfSpeechTag;
  /** Hidden from communicator view until revealed by editor (OpenAAC hide/show). */
  hidden?: boolean;
  /** Navigate to another board on activation. */
  navigateToBoardId?: BoardId;
  /** Single-character literacy keyboard key behavior. */
  keyboardRole?: import('./keyboard-input.js').KeyboardRole;
};

export interface BoardGrid {
  rows: number;
  columns: number;
  buttons: BoardButton[];
}

export interface CommunicatorProfile {
  id: ProfileId;
  displayName: string;
  primaryLocale: LocaleCode;
  secondaryLocale?: LocaleCode;
  accessMode: 'touch' | 'switch' | 'eye-tracking';
  theme: 'default' | 'cvi-dark' | 'cvi-high-contrast';
  targetScale: number;
}

export interface BoardDisplayPreferences {
  /** Overrides profile hideSymbols when set. */
  hideSymbols?: boolean;
  /** Overrides profile hideLabels when set. */
  hideLabels?: boolean;
}

export interface Board {
  id: BoardId;
  name: string;
  profileId: ProfileId;
  grid: BoardGrid;
  version: number;
  /** Literacy keyboard uses character-level typing into the message bar. */
  layout?: 'grid' | 'literacy-keyboard' | 'visual-schedule';
  updatedAt: string;
  ownerUserId?: string;
  orgId?: string;
  /** Per-board communicator display overrides (OpenAAC symbol/label modes). */
  display?: BoardDisplayPreferences;
}

export interface Utterance {
  buttonIds: ButtonId[];
  composedText: string;
  spokenAt: string;
}

/** Real-time sync envelope broadcast to connected clients */
export type SyncEventType = 'board.updated' | 'board.created' | 'presence.join' | 'presence.leave';

export interface SyncEvent {
  id: string;
  type: SyncEventType;
  boardId: BoardId;
  version: number;
  actorUserId: string;
  timestamp: string;
  payload?: Record<string, unknown>;
}

/** Stands where the account id of a person who deleted their data was. */
export const FORMER_USER_ID = 'former-user';

export interface BoardUpdateResult {
  board: Board;
  event: SyncEvent;
}

export interface MotorPlanningConflict {
  code: 'MOTOR_PLANNING_VIOLATION';
  message: string;
  violations: Array<{ buttonId: string; previous: GridPosition; next: GridPosition }>;
}

export interface ApiErrorBody {
  error: string;
  code?: string;
  details?: unknown;
}

export function createBoardId(id: string): BoardId {
  return id as BoardId;
}

export function createButtonId(id: string): ButtonId {
  return id as ButtonId;
}

export function createProfileId(id: string): ProfileId {
  return id as ProfileId;
}

export function buttonRecordedSpeech(btn: BoardButton): RecordedSpeech | undefined {
  if (btn.kind === 'glp') return btn.audio;
  return btn.audio;
}

export function buttonMediaVideo(btn: BoardButton): MediaAsset | undefined {
  return btn.kind === 'glp' ? btn.video : undefined;
}

export function resolveButtonSpeech(btn: BoardButton, formIndex?: number): string {
  if (btn.kind === 'glp') return btn.phrase;

  const forms = btn.speechForms;
  if (forms?.length) {
    if (formIndex !== undefined && forms[formIndex]) {
      return forms[formIndex].speechText;
    }
    if (btn.activeSpeechFormId) {
      const active = forms.find((form) => form.id === btn.activeSpeechFormId);
      if (active) return active.speechText;
    }
  }

  return btn.speechText;
}

export { createDemoBoard, DEMO_BOARD_ID } from './demo-board.js';
export {
  boardForDemoScene,
  createDemoAccessBoard,
  createDemoCoreBoard,
  createDemoLiteracyBoard,
  createDemoScheduleBoard,
  DEMO_SCENE_META,
  type DemoSceneId,
  type DemoSceneMeta,
} from './demo-experience.js';
export {
  boardContentLocale,
  demoContentLocale,
  isStarterContentLocale,
  localizeBoardContent,
  localizeDemoBoard,
  STARTER_CONTENT_LOCALES,
  type DemoUiLocale,
  type StarterContentLocale,
} from './demo-locale.js';
export {
  applyCoreSymbols,
  CORE_SYMBOL_ALLOW_MAP,
  coreSymbolFields,
  MULBERRY_SYMBOL_BASE,
  mulberrySymbolUrl,
  type CoreSymbolEntry,
} from './core-symbols.js';
export type {
  ArasaacHairColor,
  ArasaacSkinTone,
  ArasaacSymbolRef,
  MulberrySymbolRef,
  SymbolDisplayDefaults,
  SymbolRef,
} from './symbol-ref.js';
export {
  CORE_GRID_SIZES,
  CORE_ORDER_BY_LOCALE,
  CORE_VOCABULARY_REVIEW,
  coreGridSize,
  coreGrowthOrder,
  DEFAULT_CORE_GRID_TEMPLATE,
  isCoreGridTemplateId,
  type CoreGridSize,
  type CoreGridTemplateId,
  type CoreVocabularyReview,
} from './core-grid-sizes.js';
export {
  createStarterBoard,
  isStarterTemplateId,
  listStarterTemplates,
  type StarterBoardOptions,
  type StarterTemplateId,
  type StarterTemplateMeta,
} from './starter-boards.js';
export {
  applyKeyboardActivation,
  formatKeyboardUtterance,
  insertKeyboardChar,
  insertKeyboardSpace,
  isKeyboardSpeakButton,
  isLiteracyKeyboardBoard,
  keyboardBackspace,
  type KeyboardRole,
} from './keyboard-input.js';
export { createLiteracyKeyboardBoard } from './literacy-keyboard.js';
export {
  createVisualScheduleBoard,
  isVisualScheduleBoard,
  listScheduleSteps,
  scheduleProgress,
} from './visual-schedule.js';
export { mapTeamRoleFromClaims, VOXA_APP_ROLE_PREFIX } from './team-role.js';
export {
  isVoxaPlanName,
  VOXA_PLAN_NAMES,
  VOXA_PLANS,
  type VoxaPlanLimits,
  type VoxaPlanName,
} from './plans.js';
export {
  isSyncedSettingKey,
  isValidSyncedSettingValue,
  isValidSyncTimestamp,
  parseSyncedSettingsDocument,
  SYNCED_SETTING_KEYS,
  SYNCED_SETTING_RULES,
  SYNCED_SETTINGS_MAX_BYTES,
  validateSyncedFields,
  type SyncedFieldsProblem,
  type SyncedSettingEntry,
  type SyncedSettingFields,
  type SyncedSettingKey,
  type SyncedSettingsDocument,
  type SyncedSettingValue,
} from './synced-settings.js';
