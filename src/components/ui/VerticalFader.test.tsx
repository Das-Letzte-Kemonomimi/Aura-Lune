import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { VerticalFader, type VerticalFaderProps } from './VerticalFader';

afterEach(cleanup);

/** A fader from -24 to +12 dB whose track is 360 px tall: 10 px per dB. */
function renderFader(props: Partial<VerticalFaderProps> = {}) {
  const onChange = vi.fn();
  const utils = render(
    <VerticalFader label="Band" min={-24} max={12} step={0.5} value={0} onChange={onChange} {...props} />,
  );
  const slider = screen.getByRole('slider', { name: 'Band' });
  const track = slider.firstElementChild as HTMLElement;
  track.getBoundingClientRect = () => ({ top: 0, height: 360 }) as DOMRect;
  return { ...utils, slider, onChange };
}

// jsdom has no PointerEvent, so the coordinates travel on a MouseEvent of the pointer type.
const pointer = (el: Element, type: string, clientY: number, button = 0) =>
  fireEvent(el, new MouseEvent(type, { bubbles: true, cancelable: true, clientY, button }));

describe('VerticalFader', () => {
  it('exposes the range and value to assistive technology', () => {
    const { slider } = renderFader({ value: 3, valueText: (v) => `+${v} dB` });
    expect(slider.getAttribute('aria-orientation')).toBe('vertical');
    expect(slider.getAttribute('aria-valuemin')).toBe('-24');
    expect(slider.getAttribute('aria-valuemax')).toBe('12');
    expect(slider.getAttribute('aria-valuenow')).toBe('3');
    expect(slider.getAttribute('aria-valuetext')).toBe('+3 dB');
  });

  it('jumps to the pressed point and follows the drag, clamped and snapped', () => {
    const { slider, onChange } = renderFader();
    pointer(slider, 'pointerdown', 60);
    expect(onChange).toHaveBeenLastCalledWith(6);
    pointer(slider, 'pointermove', 162);
    expect(onChange).toHaveBeenLastCalledWith(-4);
    pointer(slider, 'pointermove', 900);
    expect(onChange).toHaveBeenLastCalledWith(-24);
    pointer(slider, 'pointerup', 900);
    pointer(slider, 'pointermove', 0);
    expect(onChange).toHaveBeenCalledTimes(3);
  });

  it('keeps showing the dragged value until the pointer is released', () => {
    const { slider, rerender, onChange } = renderFader();
    pointer(slider, 'pointerdown', 60);
    rerender(<VerticalFader label="Band" min={-24} max={12} step={0.5} value={-2} onChange={onChange} />);
    expect(slider.getAttribute('aria-valuenow')).toBe('6');
    pointer(slider, 'pointerup', 60);
    expect(slider.getAttribute('aria-valuenow')).toBe('-2');
  });

  it('ignores other mouse buttons', () => {
    const { slider, onChange } = renderFader();
    pointer(slider, 'pointerdown', 60, 2);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('steps with the keyboard without reaching global shortcuts', () => {
    const { slider, onChange } = renderFader();
    const onWindowKey = vi.fn();
    window.addEventListener('keydown', onWindowKey);
    fireEvent.keyDown(slider, { key: 'ArrowUp' });
    fireEvent.keyDown(slider, { key: 'ArrowDown' });
    fireEvent.keyDown(slider, { key: 'PageUp' });
    fireEvent.keyDown(slider, { key: 'Home' });
    fireEvent.keyDown(slider, { key: 'End' });
    expect(onChange.mock.calls.map(([v]) => v)).toEqual([0.5, -0.5, 3, -24, 12]);
    expect(onWindowKey).not.toHaveBeenCalled();
    fireEvent.keyDown(slider, { key: ' ' });
    expect(onWindowKey).toHaveBeenCalledTimes(1);
    window.removeEventListener('keydown', onWindowKey);
  });

  it('steps with the wheel and resets on double-click', () => {
    const { slider, onChange } = renderFader({ value: 4, resetValue: 0 });
    fireEvent.wheel(slider, { deltaY: -100 });
    expect(onChange).toHaveBeenLastCalledWith(4.5);
    fireEvent.wheel(slider, { deltaY: 100 });
    expect(onChange).toHaveBeenLastCalledWith(3.5);
    fireEvent.doubleClick(slider);
    expect(onChange).toHaveBeenLastCalledWith(0);
  });
});
