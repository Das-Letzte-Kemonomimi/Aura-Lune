import { useEffect, useState } from 'react';
import { vinylSimulator, type VinylSimConfig } from '../../utils/vinylSimulator';

/** Settings of the vinyl or tape noise, as they change. */
export function useLoFiNoise(): VinylSimConfig {
  const [config, setConfig] = useState(() => vinylSimulator.getConfig());
  useEffect(() => vinylSimulator.subscribe(setConfig), []);
  return config;
}
