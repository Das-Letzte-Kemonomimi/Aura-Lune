import { act, renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { getTranslations } from '../i18n';
import { invokeMock } from '../test/ipcMock';
import { fmt } from '../utils/fmt';
import { useAudioDevices } from './useAudioDevices';

const loc = getTranslations('en');

it('changes the Bluetooth codec through its card profile', async () => {
  const showMessage = vi.fn();
  invokeMock.mockResolvedValue(null);
  const { result } = renderHook(() => useAudioDevices({ showMessage, loc }));
  await act(() => result.current.handleSetBluetoothCodec('bluez_card.1', 'a2dp-sink-sbc', 'SBC'));

  expect(invokeMock).toHaveBeenCalledWith('set_card_profile', { cardName: 'bluez_card.1', profile: 'a2dp-sink-sbc' });
  expect(showMessage).toHaveBeenCalledWith(fmt(loc.notifications.bluetoothCodecChanged, 'SBC'));
});
