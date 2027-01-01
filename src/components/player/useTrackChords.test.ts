import { act, renderHook, waitFor } from '@testing-library/react';
import { expect, it } from 'vitest';
import { invokeMock } from '../../test/ipcMock';
import { mergeChordSegments } from '../../utils/chordChart';
import { useTrackChords } from './useTrackChords';

it('shows the stored name again, and why, when a renamed chord cannot be saved', async () => {
  const chord = { start_ms: 0, end_ms: 2000, chord: 'C', root: 'C', quality: 'maj', confidence: 1 };
  invokeMock.mockImplementation((command: string) =>
    command === 'detect_track_chords'
      ? Promise.resolve({ bpm: 120, key: 'C Maj', camelot: '8B', chords: [chord] })
      : Promise.reject({ code: 'storage', message: 'database is locked' }),
  );
  const { result } = renderHook(() => useTrackChords(7, '/music/a.flac'));
  await waitFor(() => expect(result.current.data).not.toBeNull());

  const [cell] = mergeChordSegments(result.current.data!.chords);
  await act(() => result.current.rename(cell, 'Am'));

  expect(result.current.data?.chords[0].chord).toBe('C');
  expect(result.current.error).toBe('database is locked');
});
