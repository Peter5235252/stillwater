import { describe, expect, test } from 'bun:test';
import { LOCATIONS } from '../locations';
import {
  TRAIL_NOTES,
  buildTrailNotesState,
  getTotalNoteCount,
  getTrailNotesForLocation,
} from '../notes';

describe('trail notes', () => {
  test('every location has four unique notes with non-empty text', () => {
    for (const loc of LOCATIONS) {
      const notes = getTrailNotesForLocation(loc.id);
      expect(notes.length).toBe(4);
      expect(new Set(notes.map((n) => n.id)).size).toBe(4);
      for (const note of notes) {
        expect(note.id.startsWith(`${loc.id}:`)).toBe(true);
        expect(note.title.length).toBeGreaterThan(2);
        expect(note.body.length).toBeGreaterThan(20);
      }
    }
    expect(getTotalNoteCount()).toBe(LOCATIONS.length * 4);
    expect(Object.keys(TRAIL_NOTES).length).toBe(LOCATIONS.length);
  });

  test('builds progress state for active location and global total', () => {
    const first = LOCATIONS[0];
    const state = buildTrailNotesState(first.id, {
      [first.id]: [`${first.id}:note-1`, `${first.id}:note-3`, 'bogus-id'],
    });
    expect(state.total).toBe(4);
    expect(state.collected).toBe(2);
    expect(state.collectedAll).toBe(2);
    expect(state.totalAll).toBe(getTotalNoteCount());
    expect(state.notes.filter((n) => n.collected).length).toBe(2);
  });
});
