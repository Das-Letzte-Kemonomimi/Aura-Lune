import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { SettingRow } from './Card';
import { ToggleSwitch } from '../common/ToggleSwitch';

afterEach(cleanup);

describe('SettingRow in a group', () => {
  it('labels the switch by the row title through htmlFor', () => {
    render(<SettingRow compact title="Close to tray" htmlFor="tray" control={<ToggleSwitch id="tray" label="Close to tray" checked={false} onChange={() => {}} />} />);
    expect(screen.getByLabelText('Close to tray', { selector: 'input' }).id).toBe('tray');
    expect((screen.getByText('Close to tray').closest('label') as HTMLLabelElement).htmlFor).toBe('tray');
  });
});
