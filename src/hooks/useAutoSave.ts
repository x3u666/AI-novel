'use client';

import { useEffect, useCallback } from 'react';
import { useGameStore } from '@/stores/gameStore';
import { saveGame } from '@/services/saveService';
import { useToast } from '@/hooks/use-toast';

interface UseAutoSaveOptions {
  enabled?: boolean;
  interval?: number;
  showToasts?: boolean;
}

export function useAutoSave({
  enabled = true,
  interval = 3 * 60 * 1000,
  showToasts = false,
}: UseAutoSaveOptions = {}) {
  const { toast } = useToast();
  const isGameStarted = useGameStore((state) => state.isGameStarted);
  const isFinished = useGameStore((state) => state.isFinished);

  const performSave = useCallback((reason: string) => {
    const state = useGameStore.getState();
    if (!state.isGameStarted || state.isFinished) return;

    try {
      saveGame(state.selectedSlotIndex, state);
      if (showToasts) {
        toast({ title: 'Автосохранение', description: `Игра сохранена (${reason})`, duration: 2000 });
      }
    } catch (error) {
      console.error('[AutoSave] Failed:', error);
      if (showToasts) {
        toast({ title: 'Ошибка сохранения', description: 'Не удалось сохранить игру', variant: 'destructive', duration: 3000 });
      }
    }
  }, [showToasts, toast]);

  useEffect(() => {
    if (!enabled || !isGameStarted || isFinished) return;
    const timer = setInterval(() => performSave('по таймеру'), interval);
    return () => clearInterval(timer);
  }, [enabled, isGameStarted, isFinished, interval, performSave]);

  const saveNow = useCallback((reason = 'ручное сохранение') => {
    performSave(reason);
  }, [performSave]);

  return { saveNow };
}
