import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type {
  GameState,
  NarrativeBlock,
  ChatMessage,
  Choice,
  Decision,
  Character,
  EntityMemory,
  SaveSlot,
  EndingType,
  WorldState,
} from '@/types';
import { DEFAULT_GAME_STATE } from '@/types';
import { PresetId } from '@/types';
import { generateId } from '@/utils/generateId';
import { AUTO_SAVE_INDEX, createSaveSnapshot, loadSlot, normalizeSaveSnapshot } from '@/services/saveService';

type NewChoice = Omit<Choice, 'id' | 'isSelected'> & { id?: string };

export function prepareChoices(choices: NewChoice[]): Choice[] {
  return choices.map((choice) => ({ ...choice, id: choice.id || generateId(), isSelected: false }));
}

export function createDecision(state: GameState, input: Choice | string, isCustomInput = typeof input === 'string'): Decision {
  const choice = typeof input === 'string' ? { id: 'custom', text: input } : input;
  return {
    id: generateId(),
    choiceId: choice.id,
    choiceText: choice.text,
    chapter: state.currentChapter,
    timestamp: Date.now(),
    consequence: 'consequence' in choice ? choice.consequence : undefined,
    allChoices: state.availableChoices.map(({ id, text, consequence }) => ({ id, text, consequence })),
    isCustomInput,
  };
}

interface GameActions {
  // Game lifecycle
  startNewGame: (narratorId: PresetId, slotIndex: number) => void;
  loadGame: (slotIndex: number) => void;
  saveGame: (slotName: string) => void;
  deleteSaveSlot: (slotId: string) => void;
  pauseGame: () => void;
  resumeGame: () => void;
  endGame: () => void;
  resetGame: () => void;

  // Slot selection
  setSelectedSlot: (index: number) => void;

  // Ending
  setEnding: (endingId: EndingType) => void;
  
  // Narrative
  setCurrentSceneId: (sceneId: string) => void;
  addNarrativeBlock: (block: Omit<NarrativeBlock, 'id' | 'timestamp'>) => void;
  updateCurrentNarrative: (content: string) => void;
  clearNarrative: () => void;
  
  // Chat
  addChatMessage: (message: Omit<ChatMessage, 'id' | 'timestamp'>) => void;
  clearChatHistory: () => void;
  
  // Choices
  setAvailableChoices: (choices: NewChoice[]) => void;
  makeChoice: (choiceId: string, isCustomInput?: boolean) => void;
  addCustomDecision: (text: string) => void;
  clearChoices: () => void;
  
  // Chapter management
  updateChapter: (chapter: number) => void;
  setTotalChapters: (total: number) => void;
  
  // Characters
  addCharacter: (character: Character) => void;
  updateCharacter: (characterId: string, updates: Partial<Character>) => void;
  unlockCharacter: (characterId: string) => void;
  
  // World state
  setCurrentLocation: (location: string) => void;
  addVisitedLocation: (location: string) => void;
  updateEntityMemory: (entityId: string, updates: Partial<EntityMemory>) => void;
  updateWorldState: (updates: Partial<WorldState>) => void;
  
  // Narrator
  setNarrator: (narratorId: PresetId) => void;
  
  // Session
  updatePlayTime: () => void;
}

interface GameStore extends GameState, GameActions {}

export const useGameStore = create<GameStore>()(
  persist(
    (set, get) => ({
  // Default state
  ...DEFAULT_GAME_STATE,
  
  // Game lifecycle actions
  startNewGame: (narratorId, slotIndex) => {
    set({
      ...DEFAULT_GAME_STATE,
      isGameStarted: true,
      isGamePaused: false,
      selectedNarrator: narratorId,
      selectedSlotIndex: slotIndex,
      sessionStartTime: Date.now(),
      narrativeBlocks: [],
      chatHistory: [],
      decisions: [],
      currentChapter: 1,
    });
  },

  setSelectedSlot: (index) => {
    set({ selectedSlotIndex: index });
  },
  
  loadGame: (slotIndex) => {
    const slot = loadSlot(slotIndex);
    if (!slot) return;

    const saved = slot.gameState ?? {};
    const snapshot = normalizeSaveSnapshot({
      ...saved,
      currentChapter: saved.currentChapter ?? slot.chapter ?? DEFAULT_GAME_STATE.currentChapter,
      decisions: saved.decisions ?? slot.decisions,
      selectedNarrator: saved.selectedNarrator ?? slot.narratorId ?? 'knight',
    });

    set({
      ...DEFAULT_GAME_STATE,
      ...snapshot,
      isGameStarted: true,
      isGamePaused: false,
      saveSlots: get().saveSlots,
      currentSlotId: slot.id ?? null,
      selectedSlotIndex: slotIndex === AUTO_SAVE_INDEX ? snapshot.selectedSlotIndex : slotIndex,
      sessionStartTime: Date.now(),
      totalPlayTime: slot.playTime ?? DEFAULT_GAME_STATE.totalPlayTime,
      lastSaveTime: slot.timestamp ?? DEFAULT_GAME_STATE.lastSaveTime,
    });
  },
  
  saveGame: (slotName) => {
    const state = get();
    const now = Date.now();
    
    // Calculate play time
    const sessionTime = state.sessionStartTime ? now - state.sessionStartTime : 0;
    const totalPlayTime = state.totalPlayTime + sessionTime;
    
    const newSlot: SaveSlot = {
      id: generateId(),
      name: slotName,
      timestamp: now,
      chapter: state.currentChapter,
      preview: state.currentNarrative.slice(0, 100) || 'Начало игры',
      playTime: totalPlayTime,
      decisions: state.decisions,
      narratorId: state.selectedNarrator,
      gameState: createSaveSnapshot(state),
    };
    
    set((prev) => ({
      saveSlots: [...prev.saveSlots.filter(s => s.id !== prev.currentSlotId), newSlot],
      currentSlotId: newSlot.id,
      lastSaveTime: now,
      totalPlayTime,
      sessionStartTime: now,
    }));
  },
  
  deleteSaveSlot: (slotId) => {
    set((prev) => ({
      saveSlots: prev.saveSlots.filter(s => s.id !== slotId),
      currentSlotId: prev.currentSlotId === slotId ? null : prev.currentSlotId,
    }));
  },
  
  pauseGame: () => {
    set({ isGamePaused: true });
  },
  
  resumeGame: () => {
    set((prev) => ({
      isGamePaused: false,
      sessionStartTime: prev.sessionStartTime ? Date.now() : null,
    }));
  },
  
  endGame: () => {
    set(DEFAULT_GAME_STATE);
  },
  
  resetGame: () => {
    // Reset game state completely for a new game
    set(DEFAULT_GAME_STATE);
  },
  
  // Ending actions
  setEnding: (endingId) => {
    set({
      isFinished: true,
      endingId,
      currentSceneId: `llm_ending_${endingId}`,
      isGamePaused: true,
    });
  },
  
  // Narrative actions
  setCurrentSceneId: (sceneId) => {
    set({ currentSceneId: sceneId });
  },

  addNarrativeBlock: (block) => {
    const newBlock: NarrativeBlock = {
      ...block,
      id: generateId(),
      timestamp: Date.now(),
    };
    set((prev) => ({
      narrativeBlocks: [...prev.narrativeBlocks, newBlock],
    }));
  },
  
  updateCurrentNarrative: (content) => {
    set({ currentNarrative: content });
  },
  
  clearNarrative: () => {
    set({ narrativeBlocks: [], currentNarrative: '' });
  },
  
  // Chat actions
  addChatMessage: (message) => {
    const newMessage: ChatMessage = {
      ...message,
      id: generateId(),
      timestamp: Date.now(),
    };
    set((prev) => ({
      chatHistory: [...prev.chatHistory, newMessage],
    }));
  },
  
  clearChatHistory: () => {
    set({ chatHistory: [] });
  },
  
  // Choice actions
  setAvailableChoices: (choices) => {
    set({ availableChoices: prepareChoices(choices) });
  },
  
  makeChoice: (choiceId, isCustomInput) => {
    const state = get();
    const choice = state.availableChoices.find(c => c.id === choiceId);
    if (!choice) return;
    
    const decision = createDecision(state, choice, isCustomInput);
    
    set((prev) => ({
      availableChoices: prev.availableChoices.map(c => ({
        ...c,
        isSelected: c.id === choiceId,
        disabled: true,
      })),
      decisions: [...prev.decisions, decision],
    }));
  },
  
  clearChoices: () => {
    set({ availableChoices: [] });
  },

  addCustomDecision: (text) => {
    const decision = createDecision(get(), text);
    set((prev) => ({
      decisions: [...prev.decisions, decision],
    }));
  },
  
  // Chapter actions
  updateChapter: (chapter) => {
    set({ currentChapter: chapter });
  },
  
  setTotalChapters: (total) => {
    set({ totalChapters: total });
  },
  
  // Character actions
  addCharacter: (character) => {
    set((prev) => ({
      characters: [...prev.characters.filter(c => c.id !== character.id), character],
    }));
  },
  
  updateCharacter: (characterId, updates) => {
    set((prev) => ({
      characters: prev.characters.map(c =>
        c.id === characterId ? { ...c, ...updates } : c
      ),
    }));
  },
  
  unlockCharacter: (characterId) => {
    set((prev) => ({
      characters: prev.characters.map(c =>
        c.id === characterId ? { ...c, isUnlocked: true } : c
      ),
    }));
  },
  
  // World state actions
  setCurrentLocation: (location) => {
    set((prev) => ({
      currentLocation: location,
      visitedLocations: prev.visitedLocations.includes(location)
        ? prev.visitedLocations
        : [...prev.visitedLocations, location],
    }));
  },
  
  addVisitedLocation: (location) => {
    set((prev) => ({
      visitedLocations: prev.visitedLocations.includes(location)
        ? prev.visitedLocations
        : [...prev.visitedLocations, location],
    }));
  },
  
  updateEntityMemory: (entityId, updates) => {
    set((prev) => {
      const existing = prev.entityMemory[entityId];
      const updated: EntityMemory = existing
        ? { ...existing, ...updates, lastMentioned: Date.now(), mentionCount: existing.mentionCount + 1 }
        : {
            entityId,
            entityType: 'character',
            name: '',
            description: '',
            lastMentioned: Date.now(),
            mentionCount: 1,
            relationships: {},
            ...updates,
          };
      return {
        entityMemory: { ...prev.entityMemory, [entityId]: updated },
      };
    });
  },

  updateWorldState: (updates) => {
    set((prev) => ({
      worldState: { ...prev.worldState, ...updates },
    }));
  },
  
  // Narrator actions
  setNarrator: (narratorId) => {
    set({ selectedNarrator: narratorId });
  },
  
  // Session actions
  updatePlayTime: () => {
    const state = get();
    if (state.sessionStartTime) {
      const sessionTime = Date.now() - state.sessionStartTime;
      set({
        totalPlayTime: state.totalPlayTime + sessionTime,
        sessionStartTime: Date.now(),
      });
    }
  },
}),
    {
      name: 'visual-novel-game-state',
      merge: (persistedState, currentState) => {
        if (!persistedState || typeof persistedState !== 'object') return currentState;
        return { ...currentState, ...normalizeSaveSnapshot(persistedState as Partial<GameState>) };
      },
      partialize: (state) => ({
        isGameStarted: state.isGameStarted,
        isFinished: state.isFinished,
        endingId: state.endingId,
        selectedNarrator: state.selectedNarrator,
        selectedSlotIndex: state.selectedSlotIndex,
        currentChapter: state.currentChapter,
        totalChapters: state.totalChapters,
        currentSceneId: state.currentSceneId,
        chatHistory: state.chatHistory,
        narrativeBlocks: state.narrativeBlocks,
        decisions: state.decisions,
        characters: state.characters,
        currentLocation: state.currentLocation,
        visitedLocations: state.visitedLocations,
        currentNarrative: state.currentNarrative,
        totalPlayTime: state.totalPlayTime,
        availableChoices: state.availableChoices,
        saveSlots: state.saveSlots,
        entityMemory: state.entityMemory,
        worldState: state.worldState,
      }),
    }
  )
);

// Selectors
export const selectIsGameStarted = (state: GameStore) => state.isGameStarted;
export const selectCurrentChapter = (state: GameStore) => state.currentChapter;
export const selectNarrativeBlocks = (state: GameStore) => state.narrativeBlocks;
export const selectChatHistory = (state: GameStore) => state.chatHistory;
export const selectAvailableChoices = (state: GameStore) => state.availableChoices;
export const selectDecisions = (state: GameStore) => state.decisions;
export const selectCharacters = (state: GameStore) => state.characters;
export const selectSelectedNarrator = (state: GameStore) => state.selectedNarrator;
export const selectSaveSlots = (state: GameStore) => state.saveSlots;
export const selectIsFinished = (state: GameStore) => state.isFinished;
export const selectEndingId = (state: GameStore) => state.endingId;
export const selectSelectedSlotIndex = (state: GameStore) => state.selectedSlotIndex;
