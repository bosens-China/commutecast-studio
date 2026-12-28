import { useEffect, useState } from 'react';
import type { DownloadProgressPayload, JobChunkPayload, JobProgressPayload } from '../../types';
import { sharedWsClient } from '../../utils/wsClient';

export function useExtractLiveProgress() {
  const [liveProgress, setLiveProgress] = useState<JobProgressPayload | null>(null);
  const [downloadProgress, setDownloadProgress] = useState<DownloadProgressPayload | null>(null);
  const [liveChunks, setLiveChunks] = useState<JobChunkPayload[]>([]);

  useEffect(() => {
    const unsubscribe = sharedWsClient.subscribe((msg) => {
      if (msg.type === 'job:progress') {
        setLiveProgress(msg.payload as unknown as JobProgressPayload);
      } else if (msg.type === 'download:progress' || msg.type === 'download:status') {
        const dp = msg.payload as unknown as DownloadProgressPayload;
        if (dp.kind === 'yt-dlp') setDownloadProgress(dp);
      } else if (msg.type === 'job:chunk') {
        const chunk = msg.payload as unknown as JobChunkPayload;
        setLiveChunks((prev) => {
          const exists = prev.findIndex((c) => c.chunkIndex === chunk.chunkIndex);
          if (exists >= 0) {
            const copy = [...prev];
            copy[exists] = chunk;
            return copy;
          }
          return [...prev, chunk].sort((a, b) => a.chunkIndex - b.chunkIndex);
        });
      }
    });
    return unsubscribe;
  }, []);

  return {
    liveProgress,
    setLiveProgress,
    downloadProgress,
    liveChunks,
    setLiveChunks,
  };
}
