'use client';

import { useEffect, useState, useCallback, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { motion } from 'framer-motion';
import {
  BookOpen,
  Users,
  Map,
  Settings,
  Home,
  Loader2,
  Trophy,
  Music2,
  type LucideIcon,
} from 'lucide-react';
import { NarrativePanel } from '@/components/game/NarrativePanel';
import { ChatPanel } from '@/components/game/ChatPanel';

import { CharactersPanel } from '@/components/game/CharactersPanel';
import { DecisionMap } from '@/components/game/DecisionMap';
import { GameBackground } from '@/components/game/GameBackground';
import { MusicPlayer } from '@/components/game/MusicPlayer';
import { SettingsModal } from '@/components/modals/SettingsModal';
import { createDecision, prepareChoices, useGameStore } from '@/stores/gameStore';
import { useUIStore } from '@/stores/uiStore';
import { useSettingsStore } from '@/stores/settingsStore';
import { useAutoSave } from '@/hooks/useAutoSave';
import { saveGame } from '@/services/saveService';
import { getPresetById, presets } from '@/data/presets';
import {
  getInitialNarrative,
  processChoice,
  processUserInput,
  getEndingInfo,
  NarrativeRequestError,
  type NarrativeResponse,
} from '@/services/narrativeService';
import { EndingScreen } from '@/components/game/EndingScreen';
import type { Character, Choice, ChatMessage, GameState, NarrativeBlock, WorldState } from '@/types';
import { generateId } from '@/utils/generateId';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';

type PlayerAction =
  | { kind: 'message'; text: string }
  | { kind: 'choice'; choiceId: string };

type FailedNarrativeAction = { message: string } & (
  | { kind: 'initialize' }
  | { kind: 'response' }
  | PlayerAction
);

// Placeholder names the model uses before knowing the real name
const PLACEHOLDER_NAMES = new Set([
  'неизвестный', 'неизвестная', 'незнакомец', 'незнакомка',
  'unknown', '???', 'npc', 'персонаж',
]);

// ── Helper: apply character updates with deduplication by id OR name ─────────
function applyCharacterUpdates(
  characters: Character[],
  worldState: WorldState,
  characterUpdates: NonNullable<NarrativeResponse['characterUpdates']>,
): Character[] {
  let updated = characters;
  for (const cu of characterUpdates) {
    // Skip entries with placeholder/unknown names
    if (PLACEHOLDER_NAMES.has(cu.name.toLowerCase().trim())) continue;

    const attitude = worldState.npcMemory[cu.name]?.attitude ?? 0;

    // 1. Match by exact id
    // 2. Match by name (case-insensitive)
    // 3. Match by id prefix (model sometimes appends numbers: "karl" vs "karl_2")
    // 4. Match if existing placeholder record has description containing new name
    const existing =
      updated.find(c => c.id === cu.id) ??
      updated.find(c => c.name.toLowerCase() === cu.name.toLowerCase()) ??
      updated.find(c => c.id.startsWith(cu.id.slice(0, 4)) && cu.id.length >= 4) ??
      updated.find(c =>
        PLACEHOLDER_NAMES.has(c.name.toLowerCase()) &&
        c.description.toLowerCase().includes(cu.name.toLowerCase())
      );

    const character = {
      ...existing,
      id: existing?.id ?? cu.id,
      name: cu.name,
      description: cu.description || existing?.description || '',
      traits: [cu.role, cu.lastInteraction].filter(Boolean),
      relationships: { protagonist: attitude },
      isUnlocked: existing?.isUnlocked ?? true,
    };
    updated = existing
      ? updated.map((item) => item.id === existing.id ? character : item)
      : [...updated, character];
  }
  return updated;
}

function storyMessage(role: ChatMessage['role'], content: string): ChatMessage {
  return { id: generateId(), timestamp: Date.now(), role, content };
}

function completedTurn(state: GameState, response: NarrativeResponse): Partial<GameState> {
  const chatHistory = [...state.chatHistory, storyMessage('narrator', response.narratorMessage)];
  const narratorTurns = chatHistory.filter((message) => message.role === 'narrator').length;
  const currentChapter = Math.max(state.currentChapter, 1 + Math.floor((narratorTurns - 1) / 3));
  const worldState = { ...state.worldState, ...response.worldStateUpdate };
  const block: NarrativeBlock = {
    id: generateId(), timestamp: Date.now(), type: 'narration',
    content: response.narrativeBlock, chapter: state.currentChapter,
  };
  const ending = getEndingInfo(response.nextSceneId);

  return {
    chatHistory,
    decisions: state.decisions,
    narrativeBlocks: [...state.narrativeBlocks, block],
    currentNarrative: response.narrativeBlock,
    currentSceneId: response.nextSceneId,
    currentChapter,
    worldState,
    characters: applyCharacterUpdates(state.characters, worldState, response.characterUpdates ?? []),
    availableChoices: prepareChoices(response.choices),
    ...(ending && { isFinished: true, isGamePaused: true, endingId: ending.type }),
  };
}

// Toolbar button component
function ToolbarButton({
  icon: Icon,
  label,
  onClick,
  disabled = false,
  active = false,
}: {
  icon: LucideIcon;
  label: string;
  onClick: () => void;
  disabled?: boolean;
  active?: boolean;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <motion.button
          onClick={onClick}
          disabled={disabled}
          whileHover={{ scale: 1.1 }}
          whileTap={{ scale: 0.95 }}
          className={`
            w-9 h-9 rounded-lg flex items-center justify-center
            transition-all duration-200
            ${disabled
              ? 'opacity-30 cursor-not-allowed'
              : active
                ? 'bg-[#d4af37]/20 text-[#d4af37]'
                : 'text-white/50 hover:text-white/80 hover:bg-white/5'
            }
          `}
        >
          <Icon className="w-4 h-4" />
        </motion.button>
      </TooltipTrigger>
      <TooltipContent
        side="bottom"
        className="bg-black/80 border border-white/10 text-white/80 text-xs"
      >
        {label}
      </TooltipContent>
    </Tooltip>
  );
}

export default function GamePage() {
  const router = useRouter();
  
  const {
    isGameStarted,
    selectedNarrator,
    narrativeBlocks,
    chatHistory,
    availableChoices,
    decisions,
    currentChapter,
    currentSceneId,
    isFinished,
    endingId,
    selectedSlotIndex,
    startNewGame,
  } = useGameStore();

  const { isTyping, setTyping, setLoading, isLoading } = useUIStore();
  const { textSize, gameFont } = useSettingsStore();
  const [showSettings, setShowSettings] = useState(false);
  const [showCharacters, setShowCharacters] = useState(false);
  const [showDecisionMap, setShowDecisionMap] = useState(false);
  const [showExitDialog, setShowExitDialog] = useState(false);
  const [showEndingOverlay, setShowEndingOverlay] = useState(false);
  const [showMusicPlayer, setShowMusicPlayer] = useState(false);
  const [failedNarrativeAction, setFailedNarrativeAction] = useState<FailedNarrativeAction | null>(null);
  const mountedRef = useRef(false);
  const initializingRef = useRef(false);
  const endingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const isInitialized = chatHistory.length > 0 || currentSceneId !== 'scene_intro';
  const preset = selectedNarrator ? getPresetById(selectedNarrator) : presets[0];

  useAutoSave({ enabled: isInitialized && isGameStarted, interval: 5 * 60 * 1000 });

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (endingTimerRef.current) clearTimeout(endingTimerRef.current);
      setTyping(false);
      setLoading(false);
    };
  }, [setLoading, setTyping]);

  useEffect(() => {
    if (!selectedNarrator && !isGameStarted) {
      startNewGame('knight', selectedSlotIndex ?? 1);
    }
  }, [selectedNarrator, isGameStarted, selectedSlotIndex, startNewGame]);

  const isCurrentGame = useCallback((start: GameState) => {
    const current = useGameStore.getState();
    return mountedRef.current && current.isGameStarted
      && current.selectedSlotIndex === start.selectedSlotIndex
      && current.selectedNarrator === start.selectedNarrator
      && current.currentSceneId === start.currentSceneId
      && current.chatHistory === start.chatHistory;
  }, []);

  const saveCheckpoint = useCallback(() => {
    const state = useGameStore.getState();
    try {
      saveGame(state.selectedSlotIndex, state);
    } catch (error) {
      console.error('[Save] Failed:', error);
      setFailedNarrativeAction({ kind: 'response', message: 'Не удалось записать сохранение в браузере.' });
    }
  }, []);

  const initializeGame = useCallback(async () => {
    if (initializingRef.current || !mountedRef.current) return;
    const start = useGameStore.getState();
    initializingRef.current = true;
    setFailedNarrativeAction(null);
    setLoading(true, 'Загрузка истории...');

    try {
      const response = await getInitialNarrative();
      if (!isCurrentGame(start)) return;

      useGameStore.setState(completedTurn(start, response));
      saveCheckpoint();
    } catch {
      if (mountedRef.current) {
        setFailedNarrativeAction({ kind: 'initialize', message: 'Не удалось начать историю.' });
      }
    } finally {
      initializingRef.current = false;
      if (mountedRef.current) setLoading(false);
    }
  }, [isCurrentGame, saveCheckpoint, setLoading]);

  useEffect(() => {
    if (!isGameStarted || isInitialized || isFinished) return;
    const timer = setTimeout(() => { void initializeGame(); }, 0);
    return () => clearTimeout(timer);
  }, [isGameStarted, isInitialized, isFinished, initializeGame]);

  const handleTurn = useCallback(async (action: PlayerAction) => {
    const ui = useUIStore.getState();
    const start = useGameStore.getState();
    if (!mountedRef.current || !start.isGameStarted || start.isFinished || ui.isTyping || ui.isLoading) return;

    const firstMessage = action.kind === 'message' && start.currentSceneId === 'scene_intro';
    let input: Choice | string;
    if (action.kind === 'choice') {
      const choice = start.availableChoices.find((item) => item.id === action.choiceId);
      if (!choice || choice.disabled) return;
      input = choice;
    } else {
      input = action.text;
    }

    const text = typeof input === 'string' ? input : input.text;
    // The provider sees the attempted move, but the game keeps its previous checkpoint until the reply arrives.
    const draft: GameState = {
      ...start,
      chatHistory: [...start.chatHistory, storyMessage('user', text)],
      decisions: firstMessage ? start.decisions : [...start.decisions, createDecision(start, input)],
    };
    setFailedNarrativeAction(null);
    setTyping(true);
    setLoading(true, action.kind === 'choice' ? 'Обдумываю последствия...' : 'Обдумываю ответ...');

    let responseReceived = false;
    try {
      const response = firstMessage
        ? await processUserInput(text, draft)
        : await processChoice(start.currentSceneId, action.kind === 'choice' ? action.choiceId : '', draft);
      responseReceived = true;

      await new Promise((resolve) => setTimeout(resolve, 500));
      if (!isCurrentGame(start)) return;

      useGameStore.setState(completedTurn(draft, response));
      saveCheckpoint();
      if (useGameStore.getState().isFinished) {
        endingTimerRef.current = setTimeout(() => router.push('/ending'), 2000);
      }
    } catch (error) {
      if (!mountedRef.current) return;
      setFailedNarrativeAction(responseReceived
        ? { kind: 'response', message: 'Не удалось завершить ход рассказчика.' }
        : {
          ...action,
          message: error instanceof NarrativeRequestError ? error.message : 'Не удалось получить ответ рассказчика.',
        });
    } finally {
      if (mountedRef.current) {
        setTyping(false);
        setLoading(false);
      }
    }
  }, [isCurrentGame, router, saveCheckpoint, setLoading, setTyping]);

  const handleSendMessage = (text: string) => { void handleTurn({ kind: 'message', text }); };
  const handleChoose = (choice: Choice) => { void handleTurn({ kind: 'choice', choiceId: choice.id }); };

  const retryNarrativeAction = () => {
    if (!failedNarrativeAction || failedNarrativeAction.kind === 'response') return;
    if (failedNarrativeAction.kind === 'initialize') {
      void initializeGame();
      return;
    }
    void handleTurn(failedNarrativeAction);
  };

  const confirmExit = () => {
    // Drop a provider reply that arrives between choosing to leave and unmounting the page.
    mountedRef.current = false;
    const state = useGameStore.getState();
    if (isInitialized && state.isGameStarted && !state.isFinished) saveCheckpoint();
    router.push('/');
  };

  // Get text size class
  const getTextSizeClass = () => {
    switch (textSize) {
      case 'small': return 'text-sm';
      case 'large': return 'text-lg';
      case 'xlarge': return 'text-xl';
      default: return 'text-base';
    }
  };

  const fontFamilyMap: Record<string, string> = {
    inter:    '"Inter", sans-serif',
    bookerly: '"Bookerly", "Georgia", serif',
    literata: '"Literata", "Georgia", serif',
    garamond: '"Garamond", "EB Garamond", serif',
    georgia:  '"Georgia", serif',
  };
  const gameFontFamily = fontFamilyMap[gameFont ?? 'inter'] ?? '"Inter", sans-serif';

  return (
    <div
      className={`h-screen flex flex-col relative ${getTextSizeClass()}`}
      style={{ '--game-font': gameFontFamily } as React.CSSProperties}
    >
      {/* Themed narrator background */}
      <GameBackground
        narratorId={preset.id}
        accentColor={preset.accentColor}
      />

      {/* Content above background */}
      <div className="relative z-10 h-full flex flex-col bg-black/30">
      {/* Toolbar */}
      <header className="flex items-center justify-between px-4 py-2 border-b border-white/5 bg-black/30 backdrop-blur-sm">
        {/* Left: Logo + Narrator info */}
        <div className="flex items-center gap-4">
          <div className="flex items-center gap-2">
            <span
              className="font-serif font-semibold"
              style={{ color: preset.accentColor, fontSize: '1.1em' }}
            >
              GenNarrative
            </span>
          </div>
          
          <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-white/5">
            <div
              className="w-3 h-3 rounded-full flex-shrink-0"
              style={{ backgroundColor: preset.accentColor }}
            />
            <span className="text-white/70">{preset.name}</span>
          </div>
        </div>

        {/* Center: Chapter indicator */}
        <div className="flex items-center gap-2">
          <span className="text-white/50">Глава</span>
          <span
            className="font-medium"
            style={{ color: preset.accentColor }}
          >
            {currentChapter}
          </span>
        </div>

        {/* Right: Icon buttons */}
        <div className="flex items-center gap-1">
          <ToolbarButton
            icon={Music2}
            label="Музыка"
            onClick={() => setShowMusicPlayer((v) => !v)}
            active={showMusicPlayer}
          />

          <ToolbarButton
            icon={Users}
            label="Персонажи"
            onClick={() => setShowCharacters(true)}
            active={showCharacters}
          />
          <ToolbarButton
            icon={Map}
            label="Карта решений"
            onClick={() => setShowDecisionMap(true)}
            active={showDecisionMap}
          />
          <ToolbarButton
            icon={Settings}
            label="Настройки"
            onClick={() => setShowSettings(true)}
            active={showSettings}
          />
          {isFinished && (
            <ToolbarButton
              icon={Trophy}
              label="Концовка"
              onClick={() => setShowEndingOverlay(true)}
              active={showEndingOverlay}
            />
          )}
          <div className="w-px h-6 bg-white/10 mx-1" />
          <ToolbarButton
            icon={Home}
            label="В меню"
            onClick={() => setShowExitDialog(true)}
          />
        </div>
      </header>

      {/* Music Player */}
      <MusicPlayer
        open={showMusicPlayer}
        onClose={() => setShowMusicPlayer(false)}
        accentColor={preset.accentColor}
        trackName={preset.name}
      />
      {failedNarrativeAction && (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-amber-300/30 bg-black/70 px-4 py-2 text-sm text-amber-100">
          <p role="alert">{failedNarrativeAction.message}</p>
          {failedNarrativeAction.kind !== 'response' && (
            <Button
              variant="outline"
              size="sm"
              onClick={retryNarrativeAction}
              disabled={isLoading || isTyping}
              className="border-amber-300/35 bg-transparent text-amber-100 hover:bg-amber-300/15 hover:text-amber-50"
            >
              Повторить запрос
            </Button>
          )}
        </div>
      )}
      <main className="flex-1 flex overflow-hidden">
        {/* Loading overlay */}
        {isLoading && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            className="absolute inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm"
          >
            <div className="flex flex-col items-center gap-3">
              <Loader2
                className="w-8 h-8 animate-spin"
                style={{ color: preset.accentColor }}
              />
              <span className="text-white/70 text-sm">
                {useUIStore.getState().loadingMessage || 'Загрузка...'}
              </span>
            </div>
          </motion.div>
        )}

        {/* Left Panel - Narrative — 60% */}
        <div className="w-[60%] min-w-[380px] max-w-[900px] border-r border-white/15" style={{ fontFamily: gameFontFamily }}>
          <NarrativePanel
            blocks={narrativeBlocks}
            decisions={decisions}
            currentChapter={currentChapter}
            accentColor={preset.accentColor}
          />
        </div>

        {/* Right Panel - Chat — 40% */}
        <div className="flex-1" style={{ fontFamily: gameFontFamily }}>
          <ChatPanel
            messages={chatHistory}
            preset={preset}
            choices={isFinished ? [] : availableChoices}
            isTyping={isTyping}
            onSendMessage={handleSendMessage}
            onChoose={handleChoose}
            isDisabled={!isInitialized || isLoading || isFinished}
            isFinished={isFinished}
            useTypewriter={true}
          />
        </div>
      </main>

      {/* Settings Modal */}
      <SettingsModal
        open={showSettings}
        onOpenChange={setShowSettings}
      />



      {/* Characters Panel */}
      <CharactersPanel
        open={showCharacters}
        onClose={() => setShowCharacters(false)}
      />

      {/* Decision Map */}
      <DecisionMap
        open={showDecisionMap}
        onClose={() => setShowDecisionMap(false)}
      />

      {/* Exit confirmation dialog */}
      <Dialog open={showExitDialog} onOpenChange={setShowExitDialog}>
        <DialogContent className="bg-[#1a1a24] border-white/10 text-white">
          <DialogHeader>
            <DialogTitle className="text-white">Выйти в главное меню?</DialogTitle>
          </DialogHeader>
          <p className="text-white/60 text-sm">
            Прогресс будет сохранён автоматически. Вы уверены, что хотите выйти?
          </p>
          <DialogFooter className="gap-2">
            <Button
              variant="outline"
              onClick={() => setShowExitDialog(false)}
              className="bg-transparent border-white/10 text-white/70 hover:bg-white/5 hover:text-white"
            >
              Отмена
            </Button>
            <Button
              onClick={confirmExit}
              className="bg-[#d4af37]/20 border border-[#d4af37]/30 text-[#d4af37] hover:bg-[#d4af37]/30"
            >
              Выйти
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      </div>{/* end z-10 content wrapper */}

      {/* Ending overlay — shown manually via Trophy button, not auto */}
      {showEndingOverlay && isFinished && endingId && (
        <div className="fixed inset-0 z-50 overflow-y-auto">
          <EndingScreen
            endingId={endingId}
            onNewGame={() => {
              setShowEndingOverlay(false);
              router.push('/select-narrator');
            }}
            onMainMenu={() => {
              setShowEndingOverlay(false);
              router.push('/');
            }}
          />
          {/* Close button */}
          <button
            onClick={() => setShowEndingOverlay(false)}
            className="fixed top-4 right-4 z-50 w-9 h-9 rounded-lg flex items-center justify-center text-white/50 hover:text-white/90 hover:bg-white/10 transition-all"
          >
            ✕
          </button>
        </div>
      )}

    </div>
  );
}
