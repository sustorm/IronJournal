import { isDebugMode } from './debug.js';

const prefix = isDebugMode ? 'ij_debug_' : 'ij_';

export const storage = {
  getProgram: () => JSON.parse(localStorage.getItem(prefix + 'prog') || 'null'),
  setProgram: p => localStorage.setItem(prefix + 'prog', JSON.stringify(p)),
  getSets: () => JSON.parse(localStorage.getItem(prefix + 'sets4') || '{}'),
  setSets: s => localStorage.setItem(prefix + 'sets4', JSON.stringify(s)),
  getSessions: () => JSON.parse(localStorage.getItem(prefix + 'sess4') || '[]'),
  setSessions: s => localStorage.setItem(prefix + 'sess4', JSON.stringify(s)),
  // Which exercises' "aim for next session" hints were accepted for the
  // session in progress, by day: { [dayId]: { [exId]: true } }. Cleared for a
  // day when that day's session is saved.
  getAims: () => JSON.parse(localStorage.getItem(prefix + 'aims') || '{}'),
  setAims: a => localStorage.setItem(prefix + 'aims', JSON.stringify(a)),
};
