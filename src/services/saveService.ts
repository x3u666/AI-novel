import type { SaveSlot, GameState } from '@/types';
import { DEFAULT_GAME_STATE } from '@/types';
import { generateShortId } from '@/utils/generateId';

/**
 * Slot layout:
 *   index 0  — auto-save (last active game, never shown in UI as a named slot)
 *   index 1-3 — user-chosen slots (shown in UI)
 */
export const SAVE_SLOT_KEYS = [
  'save_slot_0',
  'save_slot_1',
  'save_slot_2',
  'save_slot_3',
] as const;

export const USER_SLOT_INDICES = [1, 2, 3] as const;
export const AUTO_SAVE_INDEX = 0;

export function getUserSlotIndex(index: number | null | undefined): number | null {
  return USER_SLOT_INDICES.find((slot) => slot === index) ?? null;
}

function isSaveSlotIndex(index: number): boolean {
  return Number.isInteger(index) && index >= 0 && index < SAVE_SLOT_KEYS.length;
}

// ─── localStorage helpers ───────────────────────────────────────────────────

export function isLocalStorageAvailable(): boolean {
  try {
    const k = '__test__';
    window.localStorage.setItem(k, k);
    window.localStorage.removeItem(k);
    return true;
  } catch {
    return false;
  }
}

// ─── Low-level read/write ────────────────────────────────────────────────────

export function loadSlot(index: number): SaveSlot | null {
  if (!isSaveSlotIndex(index)) return null;
  try {
    const raw = window.localStorage.getItem(SAVE_SLOT_KEYS[index]);
    if (!raw) return null;
    const slot: unknown = JSON.parse(raw);
    return slot && typeof slot === 'object' && !Array.isArray(slot) ? slot as SaveSlot : null;
  } catch {
    return null;
  }
}

function writeSlot(index: number, slot: SaveSlot): void {
  if (!isSaveSlotIndex(index) || !isLocalStorageAvailable()) return;
  localStorage.setItem(SAVE_SLOT_KEYS[index], JSON.stringify(slot));
}

// ─── Build a SaveSlot from current GameState ─────────────────────────────────

export function createSaveSnapshot(gameState: GameState): Partial<GameState> {
  return {
    currentSceneId: gameState.currentSceneId,
    narrativeBlocks: gameState.narrativeBlocks,
    chatHistory: gameState.chatHistory,
    currentNarrative: gameState.currentNarrative,
    availableChoices: gameState.availableChoices,
    characters: gameState.characters,
    currentLocation: gameState.currentLocation,
    visitedLocations: gameState.visitedLocations,
    entityMemory: gameState.entityMemory,
    worldState: gameState.worldState,
    decisions: gameState.decisions,
    currentChapter: gameState.currentChapter,
    totalChapters: gameState.totalChapters,
    selectedNarrator: gameState.selectedNarrator,
    isFinished: gameState.isFinished,
    endingId: gameState.endingId,
    selectedSlotIndex: gameState.selectedSlotIndex,
  };
}

function recordOrEmpty<T>(record: Record<string, T> | undefined): Record<string, T> {
  return record && typeof record === 'object' && !Array.isArray(record) ? record : {};
}

export function normalizeSaveSnapshot(saved: Partial<GameState>) {
  const chatHistory = Array.isArray(saved.chatHistory) ? saved.chatHistory : [];
  const narrativeBlocks = Array.isArray(saved.narrativeBlocks) ? saved.narrativeBlocks : [];
  const decisions = Array.isArray(saved.decisions) ? saved.decisions : [];
  const availableChoices = Array.isArray(saved.availableChoices) ? saved.availableChoices : [];
  const currentNarrative = typeof saved.currentNarrative === 'string' ? saved.currentNarrative : '';
  let currentSceneId = typeof saved.currentSceneId === 'string' ? saved.currentSceneId.trim() : '';
  if (!currentSceneId) {
    const narratorTurns = chatHistory.filter((message) => message.role === 'narrator').length;
    const hasProgress = narratorTurns >= 2 || decisions.length > 0 || currentNarrative.trim()
      || narrativeBlocks.some((block) => block.content.trim())
      || availableChoices.some((choice) => !choice.disabled && !choice.isSelected);
    if (saved.isFinished && saved.endingId) {
      currentSceneId = `llm_ending_${saved.endingId}`;
    } else {
      currentSceneId = hasProgress ? `llm_turn_${Math.max(2, narratorTurns)}` : DEFAULT_GAME_STATE.currentSceneId;
    }
  }

  return {
    ...saved,
    currentSceneId,
    chatHistory,
    narrativeBlocks,
    currentNarrative,
    decisions,
    availableChoices,
    totalChapters: saved.totalChapters ?? DEFAULT_GAME_STATE.totalChapters,
    selectedSlotIndex: getUserSlotIndex(saved.selectedSlotIndex),
    entityMemory: recordOrEmpty(saved.entityMemory),
    worldState: {
      ...DEFAULT_GAME_STATE.worldState,
      ...saved.worldState,
      currentLocation: saved.worldState?.currentLocation ?? saved.currentLocation ?? DEFAULT_GAME_STATE.worldState.currentLocation,
      keyFacts: Array.isArray(saved.worldState?.keyFacts)
        ? saved.worldState.keyFacts.filter((fact) => typeof fact === 'string') : [],
      npcMemory: recordOrEmpty(saved.worldState?.npcMemory),
    },
  };
}

function buildSlot(gameState: GameState, index: number): SaveSlot {
  const now = Date.now();
  const isAuto = index === AUTO_SAVE_INDEX;

  const sessionTime = gameState.sessionStartTime
    ? now - gameState.sessionStartTime
    : 0;
  const totalPlayTime = gameState.totalPlayTime + sessionTime;

  const preview =
    gameState.currentNarrative?.slice(0, 100) ||
    (gameState.narrativeBlocks.at(-1)?.content.slice(0, 100)) ||
    'Начало приключения';

  return {
    id: generateShortId(),
    name: isAuto ? 'Автосохранение' : `Слот ${index}`,
    timestamp: now,
    chapter: gameState.currentChapter,
    preview,
    playTime: totalPlayTime,
    decisions: gameState.decisions,
    narratorId: gameState.selectedNarrator,
    gameState: createSaveSnapshot(gameState),
  };
}

// ─── Public API ──────────────────────────────────────────────────────────────

/** Auto-save to slot 0 only. */
export function saveAutoSlot(gameState: GameState): void {
  writeSlot(AUTO_SAVE_INDEX, buildSlot(gameState, AUTO_SAVE_INDEX));
}

/** Save to a user slot (1-3) only. */
export function saveToSelectedSlot(slotIndex: number, gameState: GameState): void {
  if (getUserSlotIndex(slotIndex) === null) return;
  writeSlot(slotIndex, buildSlot(gameState, slotIndex));
}

/**
 * Save to both slot 0 (auto) and the user slot (1-3).
 * This is the main save function used during gameplay.
 */
export function saveGame(slotIndex: number | null, gameState: GameState): void {
  saveAutoSlot(gameState);
  if (slotIndex !== null) {
    saveToSelectedSlot(slotIndex, gameState);
  }
}

/** Legacy saveSlot — keeps compatibility with existing call-sites. */
export function saveSlot(index: number, gameState: GameState): void {
  writeSlot(index, buildSlot(gameState, index));
}

/** Load the auto-save (slot 0) — used for "Continue" button. */
export function loadAutoSave(): SaveSlot | null {
  return loadSlot(AUTO_SAVE_INDEX);
}

/** True when an auto-save exists (slot 0 is not empty). */
export function hasAutoSave(): boolean {
  return loadAutoSave() !== null;
}

/** Returns slots 1-3 (user slots shown in UI). */
export function getUserSlots(): (SaveSlot | null)[] {
  return USER_SLOT_INDICES.map((i) => loadSlot(i));
}

/** Returns all 4 slots (0-3). */
export function getAllSlots(): (SaveSlot | null)[] {
  return SAVE_SLOT_KEYS.map((_, i) => loadSlot(i));
}

export function deleteSlot(index: number): void {
  if (!isSaveSlotIndex(index) || !isLocalStorageAvailable()) return;
  localStorage.removeItem(SAVE_SLOT_KEYS[index]);
}

export function hasAnySave(): boolean {
  return getAllSlots().some((s) => s !== null);
}

export function clearAllSaves(): void {
  if (!isLocalStorageAvailable()) return;
  SAVE_SLOT_KEYS.forEach((k) => localStorage.removeItem(k));
}

export function getLatestAutoSave(): SaveSlot | null {
  return loadAutoSave();
}

export function getSavesSortedByTime(): SaveSlot[] {
  return getAllSlots()
    .filter((s): s is SaveSlot => s !== null)
    .sort((a, b) => b.timestamp - a.timestamp);
}

export type { SaveSlot };
