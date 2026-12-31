"""
Speech-to-text worker for Zhinü's voice input (D0036), using faster-whisper
(MIT) on this machine: audio never leaves it. Started once by the session
server; the model stays loaded.

Protocol: one JSON object per line.
  stdin:  {"id": 1, "path": "/tmp/clip.webm", "language": "en" | null, "words": false}
  stdout: {"id": 1, "text": "...", "language": "en", "seconds": 0.9}  or  {"id": 1, "error": "..."}
          with "words": true also "words": [{"word": "this", "start": 0.12, "end": 0.4}, ...] (D0165:
          each word's time, to place what was drawn while it was said)
First line out: {"ready": true, "model": "base"} once the model is loaded.
"""
import argparse
import json
import sys
import time

parser = argparse.ArgumentParser()
parser.add_argument("--model", default="base")
parser.add_argument("--download-root", default=None)
parser.add_argument("--threads", type=int, default=4)
parser.add_argument("--offline", action="store_true", help="only use models already on disk")
args = parser.parse_args()


def out(obj):
    sys.stdout.write(json.dumps(obj) + "\n")
    sys.stdout.flush()


try:
    from faster_whisper import WhisperModel

    model = WhisperModel(args.model, device="cpu", compute_type="int8", cpu_threads=args.threads,
                         download_root=args.download_root, local_files_only=args.offline)
except Exception as e:  # missing package or model
    out({"ready": False, "error": f"{type(e).__name__}: {e}"})
    sys.exit(1)

RATE = 16000


class TooLong(Exception):
    pass


def samples(path, most):
    """The sound at Whisper's rate, never more of it than `most` seconds: a tiny file can hold hours of silence, and
    faster-whisper's own reader takes all of it into memory first."""
    import av
    import numpy as np

    parts, n = [], 0
    with av.open(path, mode="r") as f:
        to = av.AudioResampler(format="s16", layout="mono", rate=RATE)

        def take(frames):
            nonlocal n
            for r in frames:
                n += r.samples
                if n > most * RATE:
                    raise TooLong(f"That was over {most} seconds, which is the most at once")
                parts.append(r.to_ndarray().reshape(-1))

        for frame in f.decode(audio=0):
            take(to.resample(frame))
        take(to.resample(None))
    if not parts:
        return np.zeros(0, dtype=np.float32)
    return np.concatenate(parts).astype(np.float32) / 32768.0


out({"ready": True, "model": args.model})

for line in sys.stdin:
    try:
        req = json.loads(line)
    except json.JSONDecodeError:
        continue
    t = time.time()
    try:
        # Short commands: greedy decoding, no fallback; the VAD filter drops silence (Whisper invents words in it).
        words = bool(req.get("words"))
        sound = samples(req["path"], req.get("most") or 3600)
        segments, info = model.transcribe(sound, language=req.get("language"), beam_size=1, temperature=0,
                                          condition_on_previous_text=False, without_timestamps=not words,
                                          word_timestamps=words, vad_filter=True)
        segments = list(segments)
        text = "".join(s.text for s in segments).strip()
        res = {"id": req.get("id"), "text": text, "language": info.language, "seconds": round(time.time() - t, 2)}
        if words:
            res["words"] = [{"word": w.word.strip(), "start": round(w.start, 2), "end": round(w.end, 2)}
                            for s in segments for w in (s.words or []) if w.word.strip()]
        out(res)
    except TooLong as e:
        out({"id": req.get("id"), "error": str(e)})
    except Exception as e:
        out({"id": req.get("id"), "error": f"{type(e).__name__}: {e}"})
