import fs from 'node:fs/promises';
import { constants as fsConstants } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getCommuteCastHome } from './appPaths.ts';

export const DEFAULT_LOCAL_TTS_MODEL_ID = 'Qwen/Qwen3-TTS-12Hz-1.7B-Base';
const FALLBACK_LOCAL_TTS_MODEL_ID = 'Qwen/Qwen3-TTS-12Hz-0.6B-Base';

export const LOCAL_TTS_PYTHON_PACKAGES = [
  'torch',
  'torchaudio',
  'qwen-tts',
  'fastapi',
  'uvicorn',
  'soundfile',
  'modelscope',
] as const;

export function getLocalTtsRootDir(): string {
  return path.join(getCommuteCastHome(), 'local-tts');
}

export function getLocalTtsVenvDir(): string {
  return path.join(getLocalTtsRootDir(), '.venv');
}

export function getLocalTtsVenvPython(platform: NodeJS.Platform = process.platform): string {
  return platform === 'win32'
    ? path.join(getLocalTtsVenvDir(), 'Scripts', 'python.exe')
    : path.join(getLocalTtsVenvDir(), 'bin', 'python');
}

function getLocalTtsServerScriptPath(): string {
  return path.join(getLocalTtsRootDir(), 'server.py');
}

function getLocalTtsModelsDir(): string {
  return path.join(getLocalTtsRootDir(), 'models');
}

export function getLocalTtsModelDir(modelId: string): string {
  const repoName = modelId.includes('/') ? modelId.split('/').pop()! : modelId;
  return path.join(getLocalTtsModelsDir(), repoName);
}

async function fileExists(targetPath: string): Promise<boolean> {
  try {
    await fs.access(targetPath, fsConstants.F_OK);
    return true;
  } catch {
    return false;
  }
}

export async function detectLocalTtsInstallation(
  platform: NodeJS.Platform = process.platform
): Promise<{
  installed: boolean;
  pythonPath: string;
  serverPath: string;
}> {
  const pythonPath = getLocalTtsVenvPython(platform);
  const serverPath = getLocalTtsServerScriptPath();
  const [hasPy, hasServer] = await Promise.all([fileExists(pythonPath), fileExists(serverPath)]);
  return {
    installed: hasPy && hasServer,
    pythonPath,
    serverPath,
  };
}

async function findCachedModelDir(modelId: string): Promise<string | null> {
  const localDir = getLocalTtsModelDir(modelId);
  if (await fileExists(path.join(localDir, 'config.json'))) {
    return localDir;
  }
  const parts = modelId.split('/');
  if (parts.length === 2) {
    const [org, repo] = parts;
    const msBase = path.join(os.homedir(), '.cache', 'modelscope', 'hub');
    for (const candidate of [
      path.join(msBase, 'models', org, repo),
      path.join(msBase, org, repo),
    ]) {
      if (await fileExists(path.join(candidate, 'config.json'))) {
        return candidate;
      }
    }
  }
  return null;
}

export async function resolveLocalTtsModelSource(configuredModel?: string): Promise<string> {
  const trimmed = (configuredModel || '').trim();
  const isExplicitNonMlx = Boolean(trimmed) && !trimmed.startsWith('mlx-community/');

  if (isExplicitNonMlx) {
    return (await findCachedModelDir(trimmed)) ?? trimmed;
  }

  // Prefer cached 1.7B-Base for high-fidelity cloning, falling back to cached 0.6B-Base
  const preferred17b = await findCachedModelDir(DEFAULT_LOCAL_TTS_MODEL_ID);
  if (preferred17b) return preferred17b;

  const fallback06b = await findCachedModelDir(FALLBACK_LOCAL_TTS_MODEL_ID);
  if (fallback06b) return fallback06b;

  return DEFAULT_LOCAL_TTS_MODEL_ID;
}

const LOCAL_TTS_SERVER_PY = `"""Local OpenAI-compatible Qwen3-TTS Voice Cloning Server for CommuteCast Studio."""

from __future__ import annotations

import base64
import binascii
import hashlib
import io
import os
import re
import subprocess
import tempfile
import threading
from pathlib import Path
from typing import Any

# Avoid AMD ROCm MIOpen exhaustive Conv1D solver search stalls on variable-length TTS audio
os.environ.setdefault("MIOPEN_FIND_MODE", "FAST")

import soundfile as sf
import torch
import uvicorn
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response
from pydantic import BaseModel

DEFAULT_MODEL_ID = "Qwen/Qwen3-TTS-12Hz-1.7B-Base"
FALLBACK_MODEL_ID = "Qwen/Qwen3-TTS-12Hz-0.6B-Base"
MODEL_ID = os.environ.get("LOCAL_TTS_MODEL", "").strip() or DEFAULT_MODEL_ID
HOST = os.environ.get("LOCAL_TTS_HOST", "127.0.0.1")
PORT = int(os.environ.get("LOCAL_TTS_PORT", "8001"))

REF_PREPROCESS_FILTER = (
    "silenceremove=start_periods=1:start_duration=0.05:start_threshold=-40dB"
    ":stop_periods=-1:stop_duration=0.45:stop_threshold=-40dB,"
    "loudnorm=I=-18:TP=-1.5:LRA=9"
)
REF_LOUDNORM_FILTER = "loudnorm=I=-18:TP=-1.5:LRA=9"
MIN_TRIMMED_WAV_BYTES = 16000  # ~0.33s at 24kHz 16-bit mono

app = FastAPI(title="CommuteCast Local Qwen3-TTS Server")
app.add_middleware(
    CORSMiddleware,
    allow_origin_regex=r"^https?://(127\\.0\\.0\\.1|localhost)(:\\d+)?$",
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

_model_lock = threading.Lock()
_model: Any = None
_prompt_cache: dict[str, Any] = {}
_cache_dir = Path(tempfile.gettempdir()) / "commutecast-local-tts-refs"
_cache_dir.mkdir(parents=True, exist_ok=True)


def _find_local_model_dir(model_id: str) -> str | None:
    candidate = Path(model_id)
    if candidate.exists() and (candidate / "config.json").exists():
        return str(candidate)
    repo_name = model_id.split("/")[-1]
    local_dir = Path(__file__).resolve().parent / "models" / repo_name
    if (local_dir / "config.json").exists():
        return str(local_dir)
    if "/" in model_id:
        org, repo = model_id.split("/", 1)
        ms_root = Path.home() / ".cache" / "modelscope" / "hub"
        for p in (ms_root / "models" / org / repo, ms_root / org / repo):
            if (p / "config.json").exists():
                return str(p)
    return None


def resolve_model_source(model_id: str) -> str:
    found = _find_local_model_dir(model_id)
    if found:
        return found
    if not os.environ.get("LOCAL_TTS_MODEL", "").strip():
        fallback = _find_local_model_dir(FALLBACK_MODEL_ID)
        if fallback:
            return fallback
    return model_id


def get_model() -> Any:
    global _model
    if _model is not None:
        return _model
    with _model_lock:
        if _model is not None:
            return _model
        from qwen_tts import Qwen3TTSModel

        device = "cuda:0" if torch.cuda.is_available() else "cpu"
        dtype = torch.bfloat16 if device != "cpu" else torch.float32
        source = resolve_model_source(MODEL_ID)
        print(f"[local-tts] Loading {source} on {device} ({dtype})...", flush=True)
        _model = Qwen3TTSModel.from_pretrained(
            source,
            device_map=device,
            dtype=dtype,
        )
        print(f"[local-tts] Model {MODEL_ID} loaded and ready!", flush=True)
        return _model


def _run_ffmpeg_decode(src_path: Path, wav_path: Path, af_filter: str | None) -> tuple[bool, str]:
    cmd = ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-i", str(src_path)]
    if af_filter:
        cmd.extend(["-af", af_filter])
    cmd.extend(["-ar", "24000", "-ac", "1", "-c:a", "pcm_s16le", str(wav_path)])
    res = subprocess.run(cmd, capture_output=True, text=True)
    return res.returncode == 0 and wav_path.exists(), res.stderr[:200]


def decode_ref_audio_to_wav(ref_audio: str) -> str:
    raw = ref_audio.strip()
    digest = hashlib.sha256(raw.encode("utf-8")).hexdigest()[:16]
    wav_path = _cache_dir / f"ref-v2-{digest}.wav"
    if wav_path.exists() and wav_path.stat().st_size > 1000:
        return str(wav_path)

    try:
        if raw.startswith("data:"):
            m = re.match(r"^data:([^;,]+);base64,(.+)$", raw, flags=re.DOTALL)
            if not m:
                raise HTTPException(status_code=400, detail="Invalid data URI for ref_audio")
            mime = m.group(1).lower()
            b64_data = m.group(2)
            ext = (
                ".webm"
                if "webm" in mime
                else ".mp3"
                if "mpeg" in mime or "mp3" in mime
                else ".m4a"
                if "mp4" in mime or "m4a" in mime
                else ".wav"
            )
            audio_bytes = base64.b64decode(b64_data, validate=True)
        else:
            ext = ".wav"
            audio_bytes = base64.b64decode(raw, validate=True)
    except (ValueError, binascii.Error) as exc:
        raise HTTPException(status_code=400, detail="Invalid base64 payload for ref_audio") from exc

    src_path = _cache_dir / f"src-{digest}{ext}"
    src_path.write_bytes(audio_bytes)

    # 1) Silence-trim + loudness normalize; fallback cleanly if trimming empties the clip
    ok, err = _run_ffmpeg_decode(src_path, wav_path, REF_PREPROCESS_FILTER)
    if not ok or wav_path.stat().st_size < MIN_TRIMMED_WAV_BYTES:
        ok, err = _run_ffmpeg_decode(src_path, wav_path, REF_LOUDNORM_FILTER)
    if not ok or wav_path.stat().st_size <= 1000:
        ok, err = _run_ffmpeg_decode(src_path, wav_path, None)
    if not ok or wav_path.stat().st_size <= 1000:
        raise HTTPException(
            status_code=400,
            detail=f"Failed to decode ref_audio via ffmpeg: {err}",
        )
    return str(wav_path)


def resolve_language(text: str, lang_code: str | None) -> str:
    code = (lang_code or "").strip().lower()
    if code.startswith("zh"):
        return "Chinese"
    if code.startswith("en"):
        return "English"
    if code.startswith("ja"):
        return "Japanese"
    if re.search(r"[\\u4e00-\\u9fff]", text):
        return "Chinese"
    return "English"


class SpeechRequest(BaseModel):
    model: str | None = None
    input: str
    voice: str | None = None
    instruct: str | None = None
    lang_code: str | None = None
    speed: float | None = None
    response_format: str | None = "wav"
    ref_audio: str | None = None
    ref_text: str | None = None


@app.get("/v1/models")
def list_models() -> dict[str, Any]:
    return {
        "object": "list",
        "data": [{"id": MODEL_ID, "object": "model"}],
    }


@app.get("/health")
def health() -> dict[str, Any]:
    return {"ok": True, "model": MODEL_ID, "loaded": _model is not None}


def _apply_tempo_wav(wav_bytes: bytes, speed: float | None) -> bytes:
    base = float(speed) if speed and speed > 0 else 0.92
    # Gentle 0.94 clarity factor keeps cloned conversational voices crisp and unhurried
    factor = max(0.75, min(1.15, round(base * 0.94, 3)))
    if abs(factor - 1.0) < 0.02:
        return wav_bytes
    res = subprocess.run(
        [
            "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
            "-f", "wav", "-i", "pipe:0",
            "-af", f"atempo={factor:.3f}",
            "-f", "wav", "-c:a", "pcm_s16le", "pipe:1",
        ],
        input=wav_bytes,
        capture_output=True,
    )
    return res.stdout if res.returncode == 0 and len(res.stdout) > 44 else wav_bytes


@app.post("/v1/audio/speech")
def create_speech(req: SpeechRequest) -> Response:
    text = (req.input or "").strip()
    if not text:
        raise HTTPException(status_code=400, detail="input text is empty")
    if not req.ref_audio:
        raise HTTPException(
            status_code=400,
            detail="Qwen3-TTS-Base requires ref_audio for zero-shot voice cloning. Please bind a voice from the Voice Library.",
        )

    wav_ref_path = decode_ref_audio_to_wav(req.ref_audio)
    ref_text = (req.ref_text or "").strip() or None
    x_vector_only = ref_text is None
    language = resolve_language(text, req.lang_code)
    model = get_model()

    cache_key = hashlib.sha256(
        f"{wav_ref_path}|{ref_text or ''}|{x_vector_only}".encode("utf-8")
    ).hexdigest()

    with _model_lock:
        prompt_items = _prompt_cache.get(cache_key)
        if prompt_items is None and hasattr(model, "create_voice_clone_prompt"):
            prompt_items = model.create_voice_clone_prompt(
                ref_audio=wav_ref_path,
                ref_text=ref_text,
                x_vector_only_mode=x_vector_only,
            )
            _prompt_cache[cache_key] = prompt_items

        if prompt_items is not None:
            wavs, sr = model.generate_voice_clone(
                text=text,
                language=language,
                voice_clone_prompt=prompt_items,
            )
        else:
            wavs, sr = model.generate_voice_clone(
                text=text,
                language=language,
                ref_audio=wav_ref_path,
                ref_text=ref_text,
                x_vector_only_mode=x_vector_only,
            )

    audio_arr = wavs[0]
    buf = io.BytesIO()
    sf.write(buf, audio_arr, sr, format="WAV", subtype="PCM_16")
    paced = _apply_tempo_wav(buf.getvalue(), req.speed)
    return Response(content=paced, media_type="audio/wav")


if __name__ == "__main__":
    get_model()
    uvicorn.run(app, host=HOST, port=PORT, log_level="info")
`;

export async function writeLocalTtsServerScript(): Promise<string> {
  const rootDir = getLocalTtsRootDir();
  await fs.mkdir(rootDir, { recursive: true });
  await fs.mkdir(getLocalTtsModelsDir(), { recursive: true });
  const scriptPath = getLocalTtsServerScriptPath();
  await fs.writeFile(scriptPath, LOCAL_TTS_SERVER_PY, 'utf8');
  return scriptPath;
}
