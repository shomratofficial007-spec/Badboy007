import type { DeveloperEngineMode } from './types';

export type ActiveDeveloperEngine = 'native';

export interface DeveloperEngineResolution {
  requestedEngine: DeveloperEngineMode;
  activeEngine: ActiveDeveloperEngine | null;
  status: 'ready' | 'fallback' | 'unavailable';
  reason?: string;
}

/**
 * Resolve only the Developer Agent engine. This never changes Chat or Voice routing.
 * Developer mode has exactly one engine — Badboy Native. Legacy copilot/auto
 * selections resolve to native; there is no other engine and no fallback.
 */
export function resolveDeveloperEngine(
  requestedEngine: DeveloperEngineMode,
  _copilotRuntimeAvailable = false,
): DeveloperEngineResolution {
  if (requestedEngine === 'native') {
    return { requestedEngine, activeEngine: 'native', status: 'ready' };
  }

  return {
    requestedEngine,
    activeEngine: 'native',
    status: 'ready',
    reason: 'Developer mode-এ শুধু Badboy Native engine আছে; অনুরোধটি native engine-এ পাঠানো হয়েছে। Task prompt ও context অক্ষত আছে।',
  };
}
