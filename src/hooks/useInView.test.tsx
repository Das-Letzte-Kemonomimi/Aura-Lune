import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useInView } from './useInView';

function Probe() {
  const [ref, inView] = useInView<HTMLDivElement>();
  return <div ref={ref} data-testid="probe" data-in-view={inView ? '' : undefined} />;
}

describe('useInView', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('counts the element as seen at once without IntersectionObserver', () => {
    vi.stubGlobal('IntersectionObserver', undefined);
    const { getByTestId } = render(<Probe />);
    expect(getByTestId('probe').hasAttribute('data-in-view')).toBe(true);
  });

  it('flips once the element intersects, then stops observing', () => {
    let trigger: (visible: boolean) => void = () => {};
    const disconnect = vi.fn();
    const observe = vi.fn();
    class FakeIO {
      constructor(cb: (entries: { isIntersecting: boolean }[]) => void) {
        trigger = (visible) => cb([{ isIntersecting: visible }]);
      }
      observe = observe;
      disconnect = disconnect;
    }
    vi.stubGlobal('IntersectionObserver', FakeIO);
    const { getByTestId } = render(<Probe />);
    const probe = getByTestId('probe');

    expect(observe).toHaveBeenCalledWith(probe);
    expect(probe.hasAttribute('data-in-view')).toBe(false);
    act(() => trigger(false));
    expect(probe.hasAttribute('data-in-view')).toBe(false);
    act(() => trigger(true));
    expect(probe.hasAttribute('data-in-view')).toBe(true);
    expect(disconnect).toHaveBeenCalled();

    // Scrolling away again does not hide it.
    act(() => trigger(false));
    expect(probe.hasAttribute('data-in-view')).toBe(true);
  });
});
