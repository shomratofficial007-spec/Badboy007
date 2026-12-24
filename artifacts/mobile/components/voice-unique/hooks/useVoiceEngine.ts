import { useCallback, useRef, useState } from 'react';

/**
 * Tiny voice engine state machine.
 * Owns selection + preview + download without fighting other sessions.
 */

type EngineStatus = 'idle' | 'previewing' | 'downloading' | 'ready';

export function useVoiceEngine(initialId = 'bn-nabanita') {
  const [selectedId, setSelectedId] = useState(initialId);
  const [status, setStatus] = useState<EngineStatus>('idle');
  const [activePreviewId, setActivePreviewId] = useState<string | null>(null);
  const [downloaded, setDownloaded] = useState<Set<string>>(
    () => new Set(['bn-nabanita', 'bn-ananya', 'bn-pradeep', 'bn-bashkar'])
  );
  const previewToken = useRef(0);

  const select = useCallback((id: string) => {
    setSelectedId(id);
  }, []);

  const preview = useCallback(async (id: string) => {
    const token = ++previewToken.current;
    setActivePreviewId(id);
    setStatus('previewing');

    await new Promise((r) => setTimeout(r, 1400));

    if (previewToken.current === token) {
      setActivePreviewId(null);
      setStatus('idle');
    }
  }, []);

  const download = useCallback(async (id: string) => {
    if (downloaded.has(id)) return;
    setStatus('downloading');
    setActivePreviewId(id);

    await new Promise((r) => setTimeout(r, 2200));

    setDownloaded((prev) => new Set(prev).add(id));
    setActivePreviewId(null);
    setStatus('ready');

    setTimeout(() => setStatus('idle'), 600);
  }, [downloaded]);

  const isReady = useCallback(
    (id: string) => downloaded.has(id),
    [downloaded]
  );

  return {
    selectedId,
    status,
    activePreviewId,
    select,
    preview,
    download,
    isReady,
  };
}
