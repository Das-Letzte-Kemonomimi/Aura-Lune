import type { AutoEqForm, AutoEqProfile } from '../utils/autoEqDatabase';

/** State of the downloaded online catalog (`autoeq_catalog_status`). */
export interface AutoEqCatalogStatus {
  cached: boolean;
  entry_count: number;
  /** Unix time in seconds of the last download; null while never downloaded. */
  fetched_at_secs: number | null;
  /** Older than a week: a refresh is due. */
  stale: boolean;
  /** Measurement sources in the catalog, most profiles first. */
  sources: string[];
}

/** One model measured by one source, as listed by the online catalog. */
export interface AutoEqCatalogEntry {
  name: string;
  source: string;
  /** Measurement rig; empty when the source used only one. */
  rig: string;
  form: AutoEqForm;
}

/** One page of `autoeq_search_catalog`. */
export interface AutoEqCatalogPage {
  total: number;
  items: AutoEqCatalogEntry[];
}

/** The 10-band profile of one entry (`autoeq_fetch_profile`). */
export interface AutoEqRemoteProfile {
  preamp_db: number;
  bands: AutoEqProfile['bands'];
}
