import type React from 'react';
import { Bluetooth, Sliders, Speaker, Tv, Usb } from '../../../components/ui/icons';
import type { AudioSinkKind } from '../../../types/audioDevices';

export const SINK_ICONS: Record<AudioSinkKind, React.ComponentType<{ className?: string }>> = {
  usb: Usb,
  hdmi: Tv,
  bluetooth: Bluetooth,
  analog: Speaker,
  virtual: Sliders,
  other: Speaker,
};
