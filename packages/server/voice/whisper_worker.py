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
        segments, info = model.transcribe(req["path"], language=req.get("language"), beam_size=1, temperature=0,
                                          condition_on_previous_text=False, without_timestamps=not words,
                                          word_timestamps=words, vad_filter=True)
        segments = list(segments)
        text = "".join(s.text for s in segments).strip()
        res = {"id": req.get("id"), "text": text, "language": info.language, "seconds": round(time.time() - t, 2)}
        if words:
            res["words"] = [{"word": w.word.strip(), "start": round(w.start, 2), "end": round(w.end, 2)}
                            for s in segments for w in (s.words or []) if w.word.strip()]
        out(res)
    except Exception as e:
        out({"id": req.get("id"), "error": f"{type(e).__name__}: {e}"})
