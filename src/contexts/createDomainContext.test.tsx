import { act, cleanup, render, screen } from '@testing-library/react';
import { useCallback, useState, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDomainContext } from './createDomainContext';

interface Counter {
  count: number;
  increment: () => void;
}

const { Provider, useDomainState, useActions } = createDomainContext<Counter>('counter');

function CounterProvider({ children }: { children: ReactNode }) {
  const [count, setCount] = useState(0);
  const increment = useCallback(() => setCount((c) => c + 1), []);
  return <Provider value={{ count, increment }}>{children}</Provider>;
}

describe('createDomainContext', () => {
  afterEach(cleanup);

  it('does not render a component that only calls actions when a value changes', () => {
    const onButtonRender = vi.fn();
    function Value() {
      return <output>{useDomainState().count}</output>;
    }
    function IncrementButton() {
      onButtonRender();
      return <button onClick={useActions().increment}>Add one</button>;
    }
    render(
      <CounterProvider>
        <Value />
        <IncrementButton />
      </CounterProvider>,
    );

    act(() => screen.getByRole('button', { name: 'Add one' }).click());
    expect(screen.getByRole('status').textContent).toBe('1');
    expect(onButtonRender).toHaveBeenCalledTimes(1);
  });

  it('names the domain when it is read outside its provider', () => {
    expect(() => render(<OutsideReader />)).toThrow(/counter state/);
    function OutsideReader() {
      return <output>{useDomainState().count}</output>;
    }
  });
});
