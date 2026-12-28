import { useCallback, useEffect, useRef, useState } from 'react';
import type { SpeakerBinding, TtsEngine } from '../types';

interface VoicePreviewTarget {
  key: string;
  source: SpeakerBinding['source'];
  voiceId: string;
  engine?: TtsEngine;
}

export interface VoicePreviewController {
  loadingKey: string | null;
  playingKey: string | null;
  error: string | null;
  clearError: () => void;
  stop: () => void;
  togglePreview: (target: VoicePreviewTarget) => Promise<void>;
}

function resolvePreviewEngine(source: SpeakerBinding['source'], fallback?: TtsEngine): TtsEngine {
  if (source === 'mimo-preset') return 'mimo';
  if (source === 'gemini-preset') return 'gemini';
  if (source === 'local-preset' || source === 'local-default') return 'local';
  return fallback ?? 'mimo';
}

export function useVoicePreview(): VoicePreviewController {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const requestSeqRef = useRef(0);
  const [loadingKey, setLoadingKey] = useState<string | null>(null);
  const [playingKey, setPlayingKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const stop = useCallback(() => {
    requestSeqRef.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
    const audio = audioRef.current;
    if (audio) {
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
      audioRef.current = null;
    }
    setLoadingKey(null);
    setPlayingKey(null);
  }, []);

  useEffect(() => {
    return () => {
      requestSeqRef.current += 1;
      abortRef.current?.abort();
      abortRef.current = null;
      const audio = audioRef.current;
      if (audio) {
        audio.pause();
        audio.removeAttribute('src');
        audio.load();
        audioRef.current = null;
      }
    };
  }, []);

  const playAudioUrl = useCallback((key: string, url: string, seq: number) => {
    if (requestSeqRef.current !== seq) return;
    if (audioRef.current) {
      audioRef.current.pause();
    }
    const nextAudio = new Audio(url);
    nextAudio.addEventListener('ended', () => {
      if (requestSeqRef.current === seq) {
        setPlayingKey(null);
      }
    });
    nextAudio.addEventListener('error', () => {
      if (requestSeqRef.current === seq) {
        setPlayingKey(null);
        setError('试听音频播放失败，请检查音频文件或稍后重试。');
      }
    });
    audioRef.current = nextAudio;
    setPlayingKey(key);
    void nextAudio.play().catch(() => {
      if (requestSeqRef.current === seq) {
        setPlayingKey(null);
        setError('浏览器拦截了音频播放，请再点击一次试听按钮。');
      }
    });
  }, []);

  const togglePreview = useCallback(
    async (target: VoicePreviewTarget) => {
      if (playingKey === target.key || loadingKey === target.key) {
        stop();
        return;
      }

      setError(null);
      stop();
      const seq = requestSeqRef.current;

      if (target.source === 'voice-library') {
        playAudioUrl(target.key, `/api/voices/${encodeURIComponent(target.voiceId)}/audio`, seq);
        return;
      }

      const engine = resolvePreviewEngine(target.source, target.engine);
      const controller = new AbortController();
      abortRef.current = controller;
      setLoadingKey(target.key);
      try {
        const res = await fetch('/api/voices/preview', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ engine, voiceId: target.voiceId }),
          signal: controller.signal,
        });
        const data = (await res.json().catch(() => ({}))) as {
          audioUrl?: string;
          error?: string;
        };
        if (requestSeqRef.current !== seq) return;
        if (!res.ok || !data.audioUrl) {
          setError(data.error || `试听生成失败（HTTP ${res.status}）`);
          return;
        }
        setLoadingKey(null);
        playAudioUrl(target.key, data.audioUrl, seq);
      } catch (err) {
        if (requestSeqRef.current !== seq) return;
        setError(err instanceof Error ? err.message : '试听请求失败，请检查网络连接。');
      } finally {
        if (requestSeqRef.current === seq) {
          setLoadingKey((cur) => (cur === target.key ? null : cur));
        }
      }
    },
    [loadingKey, playAudioUrl, playingKey, stop]
  );

  return {
    loadingKey,
    playingKey,
    error,
    clearError: useCallback(() => setError(null), []),
    stop,
    togglePreview,
  };
}
