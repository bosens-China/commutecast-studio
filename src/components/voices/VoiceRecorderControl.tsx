import { useEffect, useRef, useState } from 'react';
import { Mic, Square } from 'lucide-react';
import { Button } from '@/components/ui/button';

interface VoiceRecorderControlProps {
  idleLabel?: string;
  onRecorded: (file: File, previewUrl: string, durationSec?: number) => void;
  onError: (msg: string) => void;
}

export function VoiceRecorderControl({
  idleLabel = '现场录制 3 到 10 秒干声',
  onRecorded,
  onError,
}: VoiceRecorderControlProps) {
  const [recording, setRecording] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<number | null>(null);
  const startedAtRef = useRef<number>(0);
  const chunksRef = useRef<Blob[]>([]);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (timerRef.current !== null) window.clearInterval(timerRef.current);
      const rec = recorderRef.current;
      if (rec) {
        rec.ondataavailable = null;
        rec.onstop = null;
        if (rec.state !== 'inactive') rec.stop();
        recorderRef.current = null;
      }
      if (streamRef.current) {
        for (const track of streamRef.current.getTracks()) track.stop();
        streamRef.current = null;
      }
    };
  }, []);

  const stopRecording = () => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    }
    setRecording(false);
  };

  const startRecording = async () => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      onError('当前浏览器不支持麦克风录音，请改用「上传干声文件」。');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!mountedRef.current) {
        for (const track of stream.getTracks()) track.stop();
        return;
      }
      streamRef.current = stream;
      chunksRef.current = [];
      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/webm')
          ? 'audio/webm'
          : '';
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);
      recorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };

      recorder.onstop = () => {
        for (const track of stream.getTracks()) track.stop();
        streamRef.current = null;
        if (!mountedRef.current) return;
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        if (blob.size === 0) {
          onError('未录制到有效音频，请重试。');
          return;
        }
        const ext = blob.type.includes('mp4') ? 'm4a' : blob.type.includes('ogg') ? 'ogg' : 'webm';
        const file = new File([blob], `recorded-voice-${Date.now()}.${ext}`, { type: blob.type });
        const previewUrl = URL.createObjectURL(blob);
        const durationSec =
          startedAtRef.current > 0
            ? Math.max(0.5, Number(((Date.now() - startedAtRef.current) / 1000).toFixed(2)))
            : undefined;
        startedAtRef.current = 0;
        onRecorded(file, previewUrl, durationSec);
      };

      setElapsedSec(0);
      setRecording(true);
      startedAtRef.current = Date.now();
      recorder.start();

      timerRef.current = window.setInterval(() => {
        setElapsedSec((prev) => {
          const next = prev + 1;
          if (next >= 15) stopRecording();
          return next;
        });
      }, 1000);
    } catch (err) {
      onError(err instanceof Error ? `无法访问麦克风：${err.message}` : '麦克风权限被拒绝。');
    }
  };

  return (
    <div className="flex items-center gap-2">
      {recording ? (
        <Button
          type="button"
          variant="destructive"
          size="sm"
          onClick={stopRecording}
          className="tabular-nums"
        >
          <Square className="h-3.5 w-3.5" aria-hidden="true" />
          停止录制（{elapsedSec}s / 15s）
        </Button>
      ) : (
        <Button type="button" variant="outline" size="sm" onClick={() => void startRecording()}>
          <Mic className="h-3.5 w-3.5" aria-hidden="true" />
          {idleLabel}
        </Button>
      )}
    </div>
  );
}
