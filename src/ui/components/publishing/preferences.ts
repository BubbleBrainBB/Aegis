import { create } from 'zustand';
import { readPreferences, type Preferences } from '../../../shared/publishing';
import { rendererStateStorage } from '../../utils/renderer-state-storage';

const key = 'aegis.publishing.v1';
export const usePublishing = create<{ prefs: Preferences; update: (prefs: Preferences) => void }>((set) => ({
  prefs: readPreferences(rendererStateStorage.getItem(key)),
  update(prefs) {
    const json = JSON.stringify(prefs);
    rendererStateStorage.setItem(key, json);
    if (rendererStateStorage.getItem(key) !== json) throw new Error('Unable to save publishing preferences.');
    set({ prefs });
  },
}));
