import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { getTranslations } from '../../i18n';
import { invokeMock } from '../../test/ipcMock';
import type { AnalysisCapabilities } from '../../types/analysis';
import { ModelManagerModal } from './ModelManagerModal';

afterEach(cleanup);

const loc = getTranslations('en');

function renderWith(capabilities: AnalysisCapabilities) {
  invokeMock.mockImplementation((command: string) =>
    Promise.resolve(command === 'get_analysis_capabilities' ? capabilities : []),
  );
  render(<ModelManagerModal isOpen onClose={() => {}} />);
}

describe('ModelManagerModal', () => {
  it('names the GPU backend that the engine found', async () => {
    renderWith({ gpu_available: true, acceleration_provider: 'CUDA', models: [] });
    expect(await screen.findByText('CUDA')).toBeTruthy();
    expect(screen.getByText(loc.aiModels.gpuDetected)).toBeTruthy();
  });

  it('says that the CPU is used without a GPU', async () => {
    renderWith({ gpu_available: false, acceleration_provider: 'CPU', models: [] });
    expect(await screen.findByText(loc.aiModels.cpuDetected)).toBeTruthy();
  });
});
