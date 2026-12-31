import fs from 'node:fs/promises';
import { constants as fsConstants } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getCommuteCastHome } from './appPaths.ts';

export const DEFAULT_LOCAL_TTS_MODEL_ID = 'Qwen/Qwen3-TTS-12Hz-1.7B-Base';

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
): Promise<{ installed: boolean; pythonPath: string; serverPath: string }> {
  const pythonPath = getLocalTtsVenvPython(platform);
  const serverPath = getLocalTtsServerScriptPath();
  const [hasPy, hasServer] = await Promise.all([fileExists(pythonPath), fileExists(serverPath)]);
  return { installed: hasPy && hasServer, pythonPath, serverPath };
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

  const preferred17b = await findCachedModelDir(DEFAULT_LOCAL_TTS_MODEL_ID);
  if (preferred17b) return preferred17b;

  return DEFAULT_LOCAL_TTS_MODEL_ID;
}

const LOCAL_TTS_SERVER_PY = `"""Local OpenAI-compatible Qwen3-TTS Voice Cloning Server for CommuteCast Studio."""

from __future__ import annotations

import base64
import binascii
import gc
import hashlib
import io
import os
import re
import subprocess
import tempfile
import threading
from collections import OrderedDict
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

ALLOWED_MODELS = {
    "Qwen/Qwen3-TTS-12Hz-1.7B-Base",
    "Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice",
    "Qwen/Qwen3-TTS-12Hz-1.7B-VoiceDesign",
}
MAX_REF_CACHE = 12
_model_lock = threading.Lock()
_model: Any = None
_loaded_model_source: str = ""
_prompt_cache: OrderedDict[str, Any] = OrderedDict()
_cache_dir = Path(tempfile.gettempdir()) / "commutecast-local-tts-refs"
_cache_dir.mkdir(parents=True, exist_ok=True)


def _find_local_model_dir(model_id: str) -> str | None:
    models_root = (Path(__file__).resolve().parent / "models").resolve()
    if model_id == MODEL_ID:
        candidate = Path(model_id)
        if candidate.exists() and (candidate / "config.json").exists():
            return str(candidate.resolve())
    repo_name = model_id.split("/")[-1]
    if repo_name and repo_name not in (".", "..") and "/" not in repo_name and "\\\\" not in repo_name:
        local_dir = (models_root / repo_name).resolve()
        if str(local_dir).startswith(str(models_root)) and (local_dir / "config.json").exists():
            return str(local_dir)
    if "/" in model_id:
        org, repo = model_id.split("/", 1)
        ms_root = Path.home() / ".cache" / "modelscope" / "hub"
        for p in (ms_root / "models" / org / repo, ms_root / org / repo):
            if (p / "config.json").exists():
                return str(p.resolve())
    return None


def resolve_model_source(model_id: str) -> str:
    requested = (model_id or "").strip() or MODEL_ID
    if requested != MODEL_ID and requested not in ALLOWED_MODELS:
        raise HTTPException(status_code=400, detail=f"Unsupported local TTS model: {requested}")
    found = _find_local_model_dir(requested)
    if found:
        return found
    if requested != MODEL_ID:
        raise HTTPException(
            status_code=400,
            detail=f"Local model {requested} is not downloaded yet. Please download it in Settings -> Engines.",
        )
    return requested


def _get_model_locked(target_model_id: str | None = None) -> Any:
    global _model, _loaded_model_source
    source = resolve_model_source(target_model_id or MODEL_ID)
    if _model is not None and _loaded_model_source == source:
        return _model
    if _model is not None:
        print(f"[local-tts] Unloading {_loaded_model_source} to switch to {source}...", flush=True)
        _model = None
        _loaded_model_source = ""
        _prompt_cache.clear()
        gc.collect()
        if torch.cuda.is_available():
            torch.cuda.empty_cache()
    from qwen_tts import Qwen3TTSModel

    device = "cuda:0" if torch.cuda.is_available() else "cpu"
    dtype = torch.bfloat16 if device != "cpu" else torch.float32
    print(f"[local-tts] Loading {source} on {device} ({dtype})...", flush=True)
    _model = Qwen3TTSModel.from_pretrained(source, device_map=device, dtype=dtype)
    _loaded_model_source = source
    print(f"[local-tts] Model {source} loaded and ready!", flush=True)
    return _model


def get_model(target_model_id: str | None = None) -> Any:
    with _model_lock:
        return _get_model_locked(target_model_id)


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
            ext = ".webm" if "webm" in mime else ".mp3" if ("mpeg" in mime or "mp3" in mime) else ".m4a" if ("mp4" in mime or "m4a" in mime) else ".wav"
            audio_bytes = base64.b64decode(m.group(2), validate=True)
        else:
            ext, audio_bytes = ".wav", base64.b64decode(raw, validate=True)
    except (ValueError, binascii.Error) as exc:
        raise HTTPException(status_code=400, detail="Invalid base64 payload for ref_audio") from exc

    src_path = _cache_dir / f"src-{digest}{ext}"
    try:
        src_path.write_bytes(audio_bytes)
        ok, err = _run_ffmpeg_decode(src_path, wav_path, REF_PREPROCESS_FILTER)
        if not ok or wav_path.stat().st_size < MIN_TRIMMED_WAV_BYTES:
            ok, err = _run_ffmpeg_decode(src_path, wav_path, REF_LOUDNORM_FILTER)
        if not ok or wav_path.stat().st_size <= 1000:
            ok, err = _run_ffmpeg_decode(src_path, wav_path, None)
        if not ok or wav_path.stat().st_size <= 1000:
            raise HTTPException(status_code=400, detail=f"Failed to decode ref_audio via ffmpeg: {err}")
    finally:
        src_path.unlink(missing_ok=True)
    cached_wavs = sorted(_cache_dir.glob("ref-v2-*.wav"), key=lambda p: p.stat().st_mtime, reverse=True)
    for stale in cached_wavs[MAX_REF_CACHE:]:
        stale.unlink(missing_ok=True)
    return str(wav_path)


def resolve_language(text: str, lang_code: str | None) -> str:
    code = (lang_code or "").strip().lower()
    if code.startswith("zh") or code.startswith("chinese"):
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
    return {"object": "list", "data": [{"id": MODEL_ID, "object": "model"}]}


@app.get("/health")
def health() -> dict[str, Any]:
    return {"ok": True, "model": MODEL_ID, "loaded": _model is not None}


def _apply_tempo_wav(wav_bytes: bytes, speed: float | None) -> bytes:
    factor = max(0.75, min(1.16, round(float(speed) if speed and speed > 0 else 1.0, 3)))
    if abs(factor - 1.0) < 0.02:
        return wav_bytes
    cmd = ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-f", "wav", "-i", "pipe:0", "-af", f"atempo={factor:.3f}", "-f", "wav", "-c:a", "pcm_s16le", "pipe:1"]
    res = subprocess.run(cmd, input=wav_bytes, capture_output=True)
    return res.stdout if res.returncode == 0 and len(res.stdout) > 44 else wav_bytes


@app.post("/v1/audio/speech")
def create_speech(req: SpeechRequest) -> Response:
    text = (req.input or "").strip()
    if not text:
        raise HTTPException(status_code=400, detail="input text is empty")
    language = resolve_language(text, req.lang_code)
    target_model = (req.model or "").strip() or MODEL_ID
    wav_ref_path = decode_ref_audio_to_wav(req.ref_audio) if req.ref_audio else None

    with _model_lock:
        model = _get_model_locked(target_model)
        if wav_ref_path:
            ref_text = (req.ref_text or "").strip() or None
            x_vector_only = ref_text is None
            cache_key = hashlib.sha256(
                f"{_loaded_model_source}|{wav_ref_path}|{ref_text or ''}|{x_vector_only}".encode("utf-8")
            ).hexdigest()
            prompt_items = _prompt_cache.get(cache_key)
            if prompt_items is not None:
                _prompt_cache.move_to_end(cache_key)
            elif hasattr(model, "create_voice_clone_prompt"):
                prompt_items = model.create_voice_clone_prompt(
                    ref_audio=wav_ref_path, ref_text=ref_text, x_vector_only_mode=x_vector_only
                )
                _prompt_cache[cache_key] = prompt_items
                while len(_prompt_cache) > MAX_REF_CACHE:
                    _prompt_cache.popitem(last=False)
            if prompt_items is not None:
                wavs, sr = model.generate_voice_clone(
                    text=text, language=language, voice_clone_prompt=prompt_items
                )
            else:
                wavs, sr = model.generate_voice_clone(
                    text=text, language=language, ref_audio=wav_ref_path, ref_text=ref_text, x_vector_only_mode=x_vector_only
                )
        else:
            speaker = (req.voice or "").strip() or "Vivian"
            if speaker == "default":
                speaker = "Vivian"
            if not hasattr(model, "generate_custom_voice"):
                raise HTTPException(
                    status_code=400,
                    detail="Current local model does not support built-in voices; switch to CustomVoice or supply ref_audio.",
                )
            wavs, sr = model.generate_custom_voice(
                text=text, language=language, speaker=speaker, instruct=(req.instruct or "").strip() or None
            )

    buf = io.BytesIO()
    sf.write(buf, wavs[0], sr, format="WAV", subtype="PCM_16")
    return Response(content=_apply_tempo_wav(buf.getvalue(), req.speed), media_type="audio/wav")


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
