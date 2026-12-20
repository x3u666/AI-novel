// Save service exports
export {
  SAVE_SLOT_KEYS,
  isLocalStorageAvailable,
  loadSlot,
  saveSlot,
  deleteSlot,
  getAllSlots,
  hasAnySave,
  getLatestAutoSave,
  getSavesSortedByTime,
  clearAllSaves,
} from './saveService';

// Narrative service exports
export {
  getInitialNarrative,
  processChoice,
  processUserInput,
  isEndingScene,
  getEndingInfo,
  getScenePreview,
  isValidTransition,
  getSceneChoices,
} from './narrativeService';

// Types
export type { NarrativeRequest, NarrativeResponse } from './narrativeService';
