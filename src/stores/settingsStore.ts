import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { SettingsConfig, TextSize, Theme, Language } from '@/types';
import type { GameFont } from '@/types/ui';
import { DEFAULT_SETTINGS } from '@/types';
import type { Generation } from '@/lib/chat-completion';

interface SettingsState extends SettingsConfig {
  setProvider: (provider: Generation['provider']) => void;
  setTextSize:     (size: TextSize)     => void;
  setTypingSpeed:  (speed: number)      => void;
  setAutoPlaySpeed:(speed: number)      => void;
  setMusicVolume:  (volume: number)     => void;
  setSfxVolume:    (volume: number)     => void;
  setTheme:        (theme: Theme)       => void;
  setLanguage:     (language: Language) => void;
  setGameFont:     (font: GameFont)     => void;
  resetSettings:   ()                   => void;
}

export const useSettingsStore = create<SettingsState>()(
  persist(
    (set) => ({
      ...DEFAULT_SETTINGS,
      setProvider: (provider) => set({ provider }),
      setTextSize:     (size)    => set({ textSize: size }),
      setTypingSpeed:  (speed)   => set({ typingSpeed: Math.max(20, Math.min(100, speed)) }),
      setAutoPlaySpeed:(speed)   => set({ autoPlaySpeed: Math.max(1000, Math.min(5000, speed)) }),
      setMusicVolume:  (volume)  => set({ musicVolume: Math.max(0, Math.min(100, volume)) }),
      setSfxVolume:    (volume)  => set({ sfxVolume: Math.max(0, Math.min(100, volume)) }),
      setTheme:        (theme)   => set({ theme }),
      setLanguage:     (language)=> set({ language }),
      setGameFont:     (font)    => set({ gameFont: font }),
      resetSettings:   ()        => set(DEFAULT_SETTINGS),
    }),
    {
      name: 'visual-novel-settings',
      onRehydrateStorage: () => (state) => {
        if (state && state.provider !== 'kado' && state.provider !== 'groq') {
          state.provider = DEFAULT_SETTINGS.provider;
        }
        // Migrate old font values to new ones
        const validFonts = ['inter', 'source_serif', 'spectral'];
        if (state && !validFonts.includes(state.gameFont)) {
          state.gameFont = 'inter';
        }
        // Migrate old default textSize
        if (state && !state.textSize) {
          state.textSize = 'large';
        }
      },
      partialize: (state) => ({
        provider:      state.provider,
        textSize:      state.textSize,
        typingSpeed:   state.typingSpeed,
        autoPlaySpeed: state.autoPlaySpeed,
        musicVolume:   state.musicVolume,
        sfxVolume:     state.sfxVolume,
        theme:         state.theme,
        language:      state.language,
        gameFont:      state.gameFont,
      }),
    }
  )
);

export const selectTextSize     = (s: SettingsState) => s.textSize;
export const selectTypingSpeed  = (s: SettingsState) => s.typingSpeed;
export const selectGameFont     = (s: SettingsState) => s.gameFont;

// Keep the anonymous Kado ID across stories and settings resets.
export function currentGeneration(): Generation {
  const { provider } = useSettingsStore.getState();
  if (provider === 'groq') return { provider };
  const key = 'ai-novel:kado-user';
  let userId = localStorage.getItem(key);
  if (!userId) {
    userId = crypto.randomUUID();
    localStorage.setItem(key, userId);
  }
  return { provider, userId };
}
