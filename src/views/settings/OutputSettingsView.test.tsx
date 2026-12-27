import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getTranslations } from '../../i18n';
import type { AudioCard, AudioOutputs } from '../../types/audioDevices';
import { fmt } from '../../utils/fmt';
import { OutputSettingsView, type OutputSettingsViewProps } from './OutputSettingsView';

const loc = getTranslations('en');
const text = loc.settings.output;

const outputs: AudioOutputs = {
  outputs: [
    { name: 'usb', label: 'USB DAC', detail: 'Analog Stereo', kind: 'usb', sample_rate_hz: 48000, sample_format: 's16le' },
    { name: 'hdmi', label: 'LG ULTRAGEAR', detail: null, kind: 'hdmi', sample_rate_hz: 48000, sample_format: 's32le' },
  ],
  system_default: 'usb',
  selected: null,
  active: 'usb',
  can_select: true,
};

const card: AudioCard = {
  index: 44,
  name: 'alsa_card.usb',
  description: 'USB DAC card',
  is_bluetooth: false,
  active_profile: 'output:analog-stereo',
  profiles: [
    {
      name: 'output:analog-stereo',
      description: 'Analog Stereo Output',
      available: true,
      is_pro_audio: false,
      bluetooth_codec: null,
    },
  ],
};

function renderView(patch: Partial<OutputSettingsViewProps> = {}) {
  const props: OutputSettingsViewProps = {
    loc,
    onOpenHealthCheck: vi.fn(),
    onRefreshDevices: vi.fn(),
    onRefreshOutputs: vi.fn(),
    onSelectOutput: vi.fn(),
    soundProfiles: { current: { device: 'usb', label: 'USB DAC' }, saved: [] },
    onRefreshSoundProfiles: vi.fn(),
    onRememberSoundProfile: vi.fn(),
    onForgetSoundProfile: vi.fn(),
    outputs,
    cards: [card],
    onDisableProAudio: vi.fn(),
    onEnableProAudio: vi.fn(),
    onSetCardProfile: vi.fn(),
    onSetBluetoothCodec: vi.fn(),
    ...patch,
  };
  render(<OutputSettingsView {...props} />);
  return props;
}

describe('OutputSettingsView', () => {
  afterEach(cleanup);

  it('says which device is playing, with its format', () => {
    renderView();
    const current = screen.getByTestId('playing-through');
    expect(current.textContent).toContain('USB DAC');
    expect(current.textContent).toContain('48 kHz · 16-bit');
  });

  it('reads the devices when the tab opens', () => {
    const props = renderView();
    expect(props.onRefreshDevices).toHaveBeenCalledOnce();
  });

  it('picks a device, or goes back to the system default', () => {
    const props = renderView({ outputs: { ...outputs, selected: 'usb' } });

    fireEvent.click(screen.getByRole('radio', { name: /LG ULTRAGEAR/ }));
    expect(props.onSelectOutput).toHaveBeenLastCalledWith('hdmi');

    fireEvent.click(screen.getByRole('radio', { name: new RegExp(text.systemDefault) }));
    expect(props.onSelectOutput).toHaveBeenLastCalledWith(null);
  });

  it('keeps an unplugged choice visible and explains the fallback', () => {
    renderView({ outputs: { ...outputs, selected: 'headset', active: null } });
    expect(screen.getByText(text.notConnected)).toBeTruthy();
    expect(screen.getByText(fmt(text.missingHint, 'USB DAC'))).toBeTruthy();
  });

  it('disables the list when the backend cannot choose a device', () => {
    renderView({ outputs: { ...outputs, can_select: false } });
    const radios = screen.getAllByRole('radio') as HTMLInputElement[];
    expect(radios.every((radio) => radio.disabled)).toBe(true);
  });

  it('keeps sound card controls folded until asked for', () => {
    renderView();
    expect(screen.queryByText(text.profile)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /USB DAC card/ }));
    expect(screen.getByRole('combobox', { name: `${text.profile}: USB DAC card` }).textContent).toContain('Analog Stereo Output');
  });

  it('switches to the profile behind a codec, not to one guessed from its name', () => {
    const profile = (name: string, codec: string) => ({ ...card.profiles[0], name, bluetooth_codec: codec });
    const props = renderView({
      cards: [{
        ...card,
        is_bluetooth: true,
        active_profile: 'a2dp-sink',
        profiles: [profile('a2dp-sink', 'Ldac'), profile('a2dp-sink-sbc', 'Sbc')],
      }],
    });
    fireEvent.click(screen.getByRole('button', { name: /USB DAC card/ }));
    fireEvent.click(screen.getByRole('button', { name: 'SBC' }));
    expect(props.onSetBluetoothCodec).toHaveBeenCalledWith('alsa_card.usb', 'a2dp-sink-sbc', 'SBC');
  });

  it('opts the current device into its own sound', () => {
    const props = renderView();
    fireEvent.click(screen.getByRole('switch', { name: fmt(text.soundProfiles.remember, 'USB DAC') }));
    expect(props.onRememberSoundProfile).toHaveBeenCalledOnce();
  });

  it('forgets the current device by switching it off, and others with their button', () => {
    const props = renderView({
      soundProfiles: {
        current: { device: 'usb', label: 'USB DAC' },
        saved: [
          { device: 'usb', label: 'USB DAC' },
          { device: 'bt', label: 'Headset' },
        ],
      },
    });

    fireEvent.click(screen.getByRole('switch', { name: fmt(text.soundProfiles.remember, 'USB DAC') }));
    expect(props.onForgetSoundProfile).toHaveBeenLastCalledWith('usb');

    fireEvent.click(screen.getByRole('button', { name: fmt(text.soundProfiles.forgetDevice, 'Headset') }));
    expect(props.onForgetSoundProfile).toHaveBeenLastCalledWith('bt');
  });
});
