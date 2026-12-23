"""Serveur local de VisionGuide Edge : python -m server.app  puis http://127.0.0.1:8321"""
from __future__ import annotations

import argparse
import asyncio
import contextlib
import json
import re
import time
from contextlib import asynccontextmanager

import numpy as np
from fastapi import FastAPI, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

from .board import original_files
from .lab import FRAME_LEN, ROOT, Lab

PORT = 8321
HOSTS = {"127.0.0.1", "localhost"}
lab = Lab()


@asynccontextmanager
async def lifespan(_: FastAPI):
    lab.loop = asyncio.get_running_loop()
    task = asyncio.create_task(lab.build(original_files()))
    yield
    task.cancel()
    lab.board.stop()
    lab.journal.close()


app = FastAPI(title="VisionGuide Edge", lifespan=lifespan)


def local_only(headers) -> bool:
    """Ce serveur compile et exécute du code : seules les pages servies par ce PC peuvent lui parler."""
    host = (headers.get("host") or "").rsplit(":", 1)[0]
    origin = headers.get("origin")
    return host in HOSTS and (origin is None or re.fullmatch(r"http://(127\.0\.0\.1|localhost):\d+", origin) is not None)


@app.middleware("http")
async def guard(request: Request, call_next):
    if not local_only(request.headers):
        return JSONResponse({"detail": "origine refusée"}, status_code=403)
    r = await call_next(request)
    r.headers["Cache-Control"] = "no-cache"
    return r


@app.get("/api/health")
def health() -> dict:
    return {"ok": True, "board": lab.state, "model": lab.model.version, "frames": lab.metrics.frames}


@app.get("/api/report")
def report() -> dict:
    """Bilan hors ligne : entraînement, comparaison d'architectures, mesures sur le binaire ESP32."""
    art = ROOT / "ml" / "artifacts"
    read = lambda p: json.loads(p.read_text(encoding="utf-8")) if p.exists() else None  # noqa: E731
    return {"metrics": read(art / "metrics.json"), "esp32": read(art / "esp32_profile.json"), "ablation": [read(p) for p in sorted(art.glob("ablation_*.json"))]}


@app.get("/api/firmware/original")
def firmware() -> dict:
    return original_files()


@app.post("/api/build")
async def build(request: Request) -> dict:
    body = await request.body()
    if len(body) > 2_000_000:
        raise HTTPException(413, "programme trop volumineux")
    try:
        files = json.loads(body)["files"]
    except (ValueError, KeyError, TypeError):
        raise HTTPException(422, "attendu : {\"files\": {nom: texte}}") from None
    if not isinstance(files, dict) or not all(isinstance(k, str) and isinstance(v, str) for k, v in files.items()):
        raise HTTPException(422, "fichiers invalides")
    return await lab.build(files)


@app.post("/api/samples")
async def sample(request: Request, label: int, person: str = "inconnu", place: str = "inconnu", distance: float = 0) -> dict:
    """Collecte S5 : une image 64x64 réelle, son étiquette, la personne et le lieu."""
    body = await request.body()
    if len(body) != 4096 or not 0 <= label < 5:
        raise HTTPException(422, "image 64x64 et classe 0..4 attendues")
    clean = lambda s: re.sub(r"[^\w-]+|_{2,}", "_", re.sub(r"[^\w-]+", "_", s))[:40].strip("_") or "inconnu"  # noqa: E731
    from PIL import Image
    folder = ROOT / "data" / "real" / f"{label}"
    folder.mkdir(parents=True, exist_ok=True)
    name = f"{clean(person)}__{clean(place)}__{int(max(0, min(400, distance)))}__{time.time_ns()}.png"
    Image.fromarray(np.frombuffer(body, np.uint8).reshape(64, 64)).save(folder / name)
    return {"counts": [len(list((ROOT / "data" / "real" / str(k)).glob("*.png"))) for k in range(5)]}


@app.websocket("/ws")
async def ws(sock: WebSocket) -> None:
    if not local_only(sock.headers):
        await sock.close(1008)
        return
    await sock.accept()
    q: asyncio.Queue = asyncio.Queue()
    lab.join(q)

    async def writer() -> None:
        while True:
            await sock.send_text(json.dumps(await q.get(), ensure_ascii=False))

    task = asyncio.create_task(writer())
    try:
        while True:
            m = await sock.receive()
            if m["type"] == "websocket.disconnect":
                break
            if (data := m.get("bytes")) is not None:
                if len(data) == FRAME_LEN and data[0] == 1 and lab.pilot is q:
                    lab.on_frame(data)
            elif text := m.get("text"):
                try:
                    lab.command(json.loads(text), q)
                except (ValueError, KeyError, TypeError) as e:
                    q.put_nowait({"t": "refused", "text": str(e)})
    except WebSocketDisconnect:
        pass
    finally:
        lab.leave(q)
        task.cancel()
        with contextlib.suppress(asyncio.CancelledError, Exception):
            await task


dist = ROOT / "web" / "dist"
if dist.exists():
    app.mount("/", StaticFiles(directory=dist, html=True), name="web")


def main() -> None:
    import uvicorn
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=PORT)
    a = ap.parse_args()
    uvicorn.run(app, host="127.0.0.1", port=a.port, log_level="warning", ws_max_size=1 << 20)


if __name__ == "__main__":
    main()
