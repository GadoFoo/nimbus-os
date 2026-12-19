// Provider registry. Metadata adapters are tried in order; the first one that is configured serves the request.
// To add a provider, write an adapter with the same methods as tmdb.js (id, name, configured, genres, list,
// search, discover, movie) that returns the same normalized shapes, and add it to METADATA.
import { tmdb } from './tmdb.js';
import { fail } from '../lib.js';

export const METADATA = [tmdb];

export function metadataProvider(env) {
  const p = METADATA.find(a => a.configured(env));
  if (!p) fail(503, 'provider_not_configured', 'The movie data provider isn’t set up on this server yet.');
  return p;
}
