#!/usr/bin/env python3
"""
Persistent local RapidOCR (PP-OCRv6 ONNX CPU) worker for StudyReader.
Communicates via line-delimited JSON on stdin/stdout; all logs go to stderr.
Uses 0 VRAM so it never conflicts with local Qwen3.5-9B on 8GB GPUs.
"""

from __future__ import annotations

import base64
import io
import json
import logging
import re
import sys
import time
from typing import Any

# Route all RapidOCR / library logging to stderr so stdout stays pure JSON
logging.basicConfig(stream=sys.stderr, level=logging.WARNING)
for name in ("RapidOCR", "rapidocr", "onnxruntime"):
    lg = logging.getLogger(name)
    lg.handlers = [logging.StreamHandler(sys.stderr)]
    lg.propagate = False

import numpy as np
from PIL import Image
from rapidocr import RapidOCR


def _is_cjk(ch: str) -> bool:
    code = ord(ch)
    return (
        0x4E00 <= code <= 0x9FFF
        or 0x3400 <= code <= 0x4DBF
        or 0x3000 <= code <= 0x303F
        or 0xFF00 <= code <= 0xFFEF
    )


def _join_segments(parts: list[str]) -> str:
    out = ""
    for part in parts:
        p = part.strip()
        if not p:
            continue
        if not out:
            out = p
            continue
        prev_ch = out[-1]
        next_ch = p[0]
        if _is_cjk(prev_ch) or _is_cjk(next_ch):
            out += p
        else:
            out += " " + p
    return out


def format_ocr_result(res: Any) -> str:
    txts = getattr(res, "txts", None)
    boxes = getattr(res, "boxes", None)
    if not txts:
        return ""

    txt_list = [str(t).strip() for t in txts]
    if boxes is None or len(boxes) != len(txt_list):
        return "\n".join(t for t in txt_list if t)

    items: list[dict[str, float | str]] = []
    for box, txt in zip(boxes, txt_list):
        if not txt:
            continue
        xs = [float(pt[0]) for pt in box]
        ys = [float(pt[1]) for pt in box]
        x1, x2 = min(xs), max(xs)
        y1, y2 = min(ys), max(ys)
        h = max(1.0, y2 - y1)
        items.append({"x1": x1, "x2": x2, "y1": y1, "y2": y2, "yc": (y1 + y2) / 2.0, "h": h, "txt": txt})

    if not items:
        return ""

    # Sort top-to-bottom, then group fragments sharing the same horizontal line
    items.sort(key=lambda it: (float(it["yc"]), float(it["x1"])))
    lines: list[list[dict[str, float | str]]] = []
    for it in items:
        placed = False
        for line in lines:
            ref_yc = sum(float(x["yc"]) for x in line) / len(line)
            ref_h = sum(float(x["h"]) for x in line) / len(line)
            if abs(float(it["yc"]) - ref_yc) <= max(ref_h, float(it["h"])) * 0.55:
                line.append(it)
                placed = True
                break
        if not placed:
            lines.append([it])

    # Sort each line left-to-right and compute line geometry
    line_objs: list[dict[str, Any]] = []
    for line in lines:
        line.sort(key=lambda x: float(x["x1"]))
        text = _join_segments([str(x["txt"]) for x in line])
        y1 = min(float(x["y1"]) for x in line)
        y2 = max(float(x["y2"]) for x in line)
        x1 = min(float(x["x1"]) for x in line)
        x2 = max(float(x["x2"]) for x in line)
        line_objs.append({"text": text, "x1": x1, "x2": x2, "y1": y1, "y2": y2, "h": max(1.0, y2 - y1)})

    line_objs.sort(key=lambda l: l["y1"])
    if len(line_objs) == 1:
        return str(line_objs[0]["text"])

    median_h = sorted(l["h"] for l in line_objs)[len(line_objs) // 2]
    max_x2 = max(l["x2"] for l in line_objs)
    min_x1 = min(l["x1"] for l in line_objs)
    content_w = max(1.0, max_x2 - min_x1)

    paragraphs: list[str] = []
    buf: list[str] = []
    for idx, cur in enumerate(line_objs):
        if not buf:
            buf.append(cur["text"])
            continue
        prev = line_objs[idx - 1]
        v_gap = cur["y1"] - prev["y2"]
        indent = cur["x1"] - min_x1
        prev_short = (prev["x2"] - min_x1) < content_w * 0.78
        prev_ends_sent = bool(re.search(r"[。！？.!?：:；;”\"）)\]]$", prev["text"]))

        is_new_para = (
            v_gap > median_h * 0.85
            or indent > median_h * 1.4
            or (prev_short and prev_ends_sent)
        )
        if is_new_para:
            paragraphs.append(_join_segments(buf))
            buf = [cur["text"]]
        else:
            buf.append(cur["text"])

    if buf:
        paragraphs.append(_join_segments(buf))

    return "\n\n".join(p for p in paragraphs if p)


def decode_image(req: dict[str, Any]) -> Any:
    if req.get("imagePath"):
        return str(req["imagePath"])
    data_url = str(req.get("imageDataUrl") or "")
    if "," in data_url:
        _, b64 = data_url.split(",", 1)
    else:
        b64 = data_url
    raw = base64.b64decode(b64)
    img = Image.open(io.BytesIO(raw)).convert("RGB")
    return np.array(img)


def main() -> None:
    t0 = time.perf_counter()
    engine = RapidOCR()
    sys.stderr.write(f"[ocr_worker] RapidOCR ready in {time.perf_counter() - t0:.2f}s\n")
    sys.stderr.flush()

    # Signal readiness
    sys.stdout.write(json.dumps({"ready": True}, ensure_ascii=False) + "\n")
    sys.stdout.flush()

    for raw_line in sys.stdin:
        line = raw_line.strip()
        if not line:
            continue
        req_id = ""
        try:
            req = json.loads(line)
            req_id = str(req.get("id", ""))
            t_start = time.perf_counter()
            inp = decode_image(req)
            res = engine(inp)
            text = format_ocr_result(res)
            elapsed_ms = int((time.perf_counter() - t_start) * 1000)
            resp = {"id": req_id, "ok": True, "text": text, "elapsedMs": elapsed_ms}
        except Exception as exc:
            resp = {"id": req_id, "ok": False, "error": str(exc)}
        sys.stdout.write(json.dumps(resp, ensure_ascii=False) + "\n")
        sys.stdout.flush()


if __name__ == "__main__":
    main()
