"""Local anime subject segmentation using isnet-anime.onnx (with disk cache and GrabCut fallback)."""
import hashlib
import io
import os
import sys
import urllib.request
from pathlib import Path

import numpy as np
from PIL import Image

PFP_DIR = Path(__file__).resolve().parent
CACHE_DIR = PFP_DIR / ".cache"
MASK_CACHE_DIR = CACHE_DIR / "masks"
MODEL_PATH = CACHE_DIR / "isnet-anime.onnx"
MODEL_URL = "https://github.com/danielgatis/rembg/releases/download/v0.0.0/isnet-anime.onnx"


def _ensure_model() -> bool:
    if MODEL_PATH.exists() and MODEL_PATH.stat().st_size > 10_000_000:
        return True
    try:
        import onnxruntime  # noqa: F401
    except Exception:
        return False
    try:
        CACHE_DIR.mkdir(parents=True, exist_ok=True)
        tmp_path = MODEL_PATH.with_suffix(".onnx.part")
        sys.stderr.write(f"Downloading isnet-anime.onnx into {MODEL_PATH}...\n")
        urllib.request.urlretrieve(MODEL_URL, tmp_path)
        tmp_path.replace(MODEL_PATH)
        return MODEL_PATH.exists() and MODEL_PATH.stat().st_size > 10_000_000
    except Exception as err:
        sys.stderr.write(f"Model download skipped ({err}); falling back to GrabCut.\n")
        return False


def _run_isnet_anime(img: Image.Image) -> Image.Image:
    import onnxruntime as ort

    sess_opts = ort.SessionOptions()
    sess_opts.intra_op_num_threads = max(1, min(8, os.cpu_count() or 4))
    session = ort.InferenceSession(
        str(MODEL_PATH),
        sess_options=sess_opts,
        providers=["CPUExecutionProvider"],
    )

    rgb = img.convert("RGB")
    orig_size = rgb.size
    resized = rgb.resize((1024, 1024), Image.Resampling.LANCZOS)
    arr = np.asarray(resized, dtype=np.float32)
    peak = float(arr.max())
    if peak > 0.0:
        arr = arr / peak

    # Exact rembg DisSession (isnet-anime) normalization
    mean = np.array([0.485, 0.456, 0.406], dtype=np.float32)
    arr = (arr - mean) / 1.0
    inp = np.transpose(arr, (2, 0, 1))[None, ...].astype(np.float32)

    input_name = session.get_inputs()[0].name
    pred = session.run(None, {input_name: inp})[0][0, 0]
    p_min = float(pred.min())
    p_max = float(pred.max())
    if p_max - p_min > 1e-6:
        pred = (pred - p_min) / (p_max - p_min)
    else:
        pred = np.zeros_like(pred)

    mask_u8 = np.clip(pred * 255.0, 0, 255).astype(np.uint8)
    return Image.fromarray(mask_u8, mode="L").resize(orig_size, Image.Resampling.LANCZOS)


def _run_grabcut_fallback(img: Image.Image) -> Image.Image:
    import cv2

    rgb = np.asarray(img.convert("RGB"))
    h, w = rgb.shape[:2]
    scale = min(1.0, 512.0 / max(w, h))
    sw, sh = max(32, int(w * scale)), max(32, int(h * scale))
    small = cv2.resize(rgb, (sw, sh), interpolation=cv2.INTER_AREA)

    mask = np.zeros((sh, sw), np.uint8)
    rect = (int(sw * 0.08), int(sh * 0.04), int(sw * 0.84), int(sh * 0.94))
    bgd = np.zeros((1, 65), np.float64)
    fgd = np.zeros((1, 65), np.float64)
    cv2.grabCut(small, mask, rect, bgd, fgd, 5, cv2.GC_INIT_WITH_RECT)
    fg = np.where((mask == cv2.GC_FGD) | (mask == cv2.GC_PR_FGD), 255, 0).astype(np.uint8)
    fg = cv2.GaussianBlur(fg, (5, 5), 0)
    return Image.fromarray(fg, mode="L").resize((w, h), Image.Resampling.LANCZOS)


def compute_mask_png_bytes(image_bytes: bytes) -> bytes:
    MASK_CACHE_DIR.mkdir(parents=True, exist_ok=True)
    digest = hashlib.sha256(image_bytes).hexdigest()[:24]
    use_isnet = _ensure_model()
    cache_tag = "isnet" if use_isnet else "grabcut"
    cache_file = MASK_CACHE_DIR / f"{digest}_{cache_tag}.png"
    if cache_file.exists():
        return cache_file.read_bytes()

    img = Image.open(io.BytesIO(image_bytes))
    mask = _run_isnet_anime(img) if use_isnet else _run_grabcut_fallback(img)
    buf = io.BytesIO()
    mask.save(buf, format="PNG")
    out = buf.getvalue()
    cache_file.write_bytes(out)
    return out


def main() -> None:
    if len(sys.argv) >= 2 and sys.argv[1] != "-":
        data = Path(sys.argv[1]).read_bytes()
    else:
        data = sys.stdin.buffer.read()

    if not data:
        sys.stderr.write("No input image bytes provided\n")
        sys.exit(1)

    png_bytes = compute_mask_png_bytes(data)
    if len(sys.argv) >= 3:
        Path(sys.argv[2]).write_bytes(png_bytes)
    else:
        sys.stdout.buffer.write(png_bytes)


if __name__ == "__main__":
    main()
