import React from 'react';

export interface ToggleSwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  /** Accessible name for screen readers. */
  label: string;
  disabled?: boolean;
  /** Id of the checkbox, so a `<label htmlFor>` (e.g. a `SettingRow` title) can target it. */
  id?: string;
}

/**
 * Slider switch (a pill with a white knob) built on a native checkbox, so it works from the keyboard.
 * The track and knob are styled from the checkbox state (`peer-checked:`), so they can never
 * disagree with what assistive tech reads.
 */
export const ToggleSwitch: React.FC<ToggleSwitchProps> = ({ checked, onChange, label, disabled, id }) => (
  <label className="relative inline-block h-6.5 w-12 shrink-0 cursor-pointer has-disabled:cursor-not-allowed has-disabled:opacity-45">
    <input
      type="checkbox"
      role="switch"
      id={id}
      aria-label={label}
      checked={checked}
      disabled={disabled}
      onChange={(e) => onChange(e.target.checked)}
      className="peer absolute inset-0 cursor-[inherit] opacity-0"
    />
    <span
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 rounded-full bg-white/20 transition-[background-color,box-shadow] duration-200 peer-checked:bg-accent-gradient peer-checked:shadow-halo-sm peer-checked:shadow-accent-purple/45 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-accent-purple"
    />
    <span
      aria-hidden="true"
      className="pointer-events-none absolute top-0.75 left-0.75 size-5 rounded-full bg-white shadow-lift motion-safe:transition-[translate] motion-safe:duration-200 motion-safe:ease-in-out peer-checked:translate-x-5.5"
    />
  </label>
);
