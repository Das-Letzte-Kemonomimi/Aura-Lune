// @vitest-environment jsdom
import { renderHook, waitFor } from '@testing-library/react';
import { useLayoutEffect } from 'react';
import { expect, it, vi } from 'vitest';
import { useLoad } from './useLoad';

it('hands each key its own answer, also when an older one arrives while the new key is being shown', async () => {
  const answers: Record<string, (value: string) => void> = {};
  const applied: string[] = [];
  const { rerender } = renderHook(
    ({ id }) => {
      useLoad(
        id,
        () => new Promise<string>((resolve) => (answers[id] = resolve)),
        (value) => applied.push(`${id}: ${value}`),
        vi.fn(),
      );
      // After the commit, before the effect of the old key is cleaned up.
      useLayoutEffect(() => {
        if (id === 'b') answers.a('answer a');
      }, [id]);
    },
    { initialProps: { id: 'a' } },
  );

  rerender({ id: 'b' });
  answers.b('answer b');

  await waitFor(() => expect(applied).toEqual(['b: answer b']));
});
