import { useEffect, useState } from 'react';
import { loadAutoEqBundle, type AutoEqProfile } from '../../../utils/autoEqDatabase';
import { errorMessage } from '../../../api/ipc';

type AutoEqLoadState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; profiles: AutoEqProfile[] };

/** Loads the built-in catalog (a lazy chunk) when the modal opens. */
export function useBuiltInAutoEqProfiles(): AutoEqLoadState {
  const [state, setState] = useState<AutoEqLoadState>({ status: 'loading' });

  useEffect(() => {
    let cancelled = false;
    loadAutoEqBundle()
      .then((bundle) => {
        if (!cancelled) setState({ status: 'ready', profiles: bundle.profiles });
      })
      .catch((e: unknown) => {
        if (!cancelled) setState({ status: 'error', message: errorMessage(e) });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return state;
}
