import asyncio
import hashlib
import hmac
import json
import math
import os
import secrets
import sqlite3
import threading
import time
import urllib.request
from pathlib import Path
from typing import Literal

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

BASE = Path(__file__).parent
IS_VERCEL = bool(os.getenv("VERCEL"))
DB = Path(os.getenv("NEXTRASH_DB", "/tmp/nextrash.db" if IS_VERCEL else str(BASE / "nextrash.db")))

app = FastAPI(title="NEXTRASH API")
app.mount("/static", StaticFiles(directory=BASE / "static"), name="static")

WASTE_CATALOG = {
    "sisa_makanan": ("Sisa makanan", "organic", 9),
    "daun_ranting": ("Daun dan ranting", "organic", 7),
    "kulit_buah": ("Kulit buah", "organic", 8),
    "botol_plastik": ("Botol plastik", "inorganic", 10),
    "kardus_kertas": ("Kardus dan kertas", "inorganic", 8),
    "kaleng_minuman": ("Kaleng minuman", "inorganic", 9),
    "baterai_bekas": ("Baterai bekas", "b3", 8),
    "lampu_rusak": ("Lampu rusak", "b3", 9),
    "kemasan_kimia": ("Kemasan bahan kimia", "b3", 10),
}

COMPARTMENT_LABELS = {
    "organic": "Organik",
    "inorganic": "Anorganik",
    "b3": "B3",
}


SEED_BINS = [
    ("NX-001", "", "Universitas Pradita", -6.26071, 106.61855, 22, 35, 24, 94, 3, 0),
    ("NX-002", "", "Universitas Pradita", -6.25995, 106.61821, 34, 82, 45, 96, 6, 0),
    ("NX-003", "", "Cluster Dalton", -6.26008, 106.61523, 92, 18, 51, 81, 6, 30),
    ("NX-004", "", "Cluster Dalton", -6.26087, 106.61497, 15, 67, 36, 99, 6, 0),
    ("NX-005", "", "Cluster Dalton", -6.25916, 106.61522, 63, 82, 23, 89, 5, 0),
    ("NX-006", "", "Scientia Square Park", -6.25768, 106.61519, 66, 39, 31, 94, 3, 0),
    ("NX-007", "", "Scientia Square Park", -6.25716, 106.61644, 61, 99, 47, 92, 4, 30),
    ("NX-008", "", "Scientia Residence", -6.25606, 106.61530, 56, 60, 30, 96, 5, 0),
    ("NX-009", "", "Cluster Newton", -6.25452, 106.61572, 21, 81, 33, 91, 3, 0),
    ("NX-010", "", "Cluster Newton", -6.25419, 106.61455, 40, 52, 25, 93, 3, 0),
    ("NX-011", "", "Cluster Newton", -6.25464, 106.61723, 42, 47, 33, 97, 6, 0),
    ("NX-012", "", "Universitas Multimedia Nusantara", -6.25634, 106.61895, 68, 51, 98, 78, 4, 45),
    ("NX-013", "", "Cluster Darwin", -6.25563, 106.61074, 64, 23, 34, 79, 3, 0),
    ("NX-014", "", "Cluster Darwin", -6.25477, 106.60969, 83, 59, 37, 93, 4, 0),
    ("NX-015", "", "Cluster Darwin", -6.25635, 106.60958, 69, 22, 28, 92, 6, 0),
    ("NX-016", "", "Cluster Alloggio", -6.26557, 106.60485, 50, 69, 95, 94, 6, 53),
    ("NX-017", "", "Cluster Alloggio", -6.26673, 106.60492, 66, 40, 21, 84, 5, 0),
    ("NX-018", "", "Mozart", -6.27105, 106.61089, 76, 37, 10, 98, 6, 0),
    ("NX-019", "", "Symphonia", -6.27148, 106.61317, 66, 48, 37, 93, 5, 0),
    ("NX-020", "", "Vivaldi", -6.27114, 106.61379, 43, 98, 56, 93, 6, 44),
    ("NX-021", "", "Verdi", -6.26930, 106.61342, 50, 57, 37, 79, 5, 0),
    ("NX-022", "", "Maggiore", -6.27329, 106.63476, 40, 83, 16, 92, 4, 0),
    ("NX-023", "", "The Springs Club", -6.26678, 106.64009, 42, 68, 31, 93, 3, 0),
    ("NX-024", "", "Summarecon Mall Serpong", -6.24157, 106.62802, 92, 81, 35, 82, 6, 38),
    ("NX-025", "", "Summarecon Mall Serpong", -6.24034, 106.62909, 15, 20, 8, 92, 3, 0),
    ("NX-026", "", "Summarecon Mall Serpong", -6.23829, 106.62950, 79, 70, 22, 97, 3, 0),
]


def seed_initial_data(c: sqlite3.Connection):
    now = time.time()
    for bid, name, area, lat, lon, org, inorg, b3, bat, acc, full_mins in SEED_BINS:
        full_since = now - full_mins * 60 if max(org, inorg, b3) >= 90 else None
        c.execute(
            """
            INSERT INTO bins (id, name, area, lat, lon, organic, inorganic, b3, battery, gps_accuracy, updated, full_since)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (bid, name, area, lat, lon, org, inorg, b3, bat, acc, now - 60, full_since),
        )
        c.execute(
            """
            INSERT INTO readings (bin_id, organic, inorganic, b3, source, detail, ts)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (bid, org, inorg, b3, "sensor", "Pembacaan sensor ultrasonik", now - 60),
        )
    c.execute(
        """
        INSERT INTO reports (bin_id, category, description, reporter, status, ts)
        VALUES (?, ?, ?, ?, ?, ?)
        """,
        (
            "NX-003",
            "Penuh meluber",
            "Kompartemen organik sudah penuh sejak pagi, mohon segera diangkut.",
            "Rina Pratama (Cluster Dalton)",
            "Baru",
            now - 1400,
        ),
    )
    c.execute(
        """
        INSERT INTO reports (bin_id, category, description, reporter, status, ts)
        VALUES (?, ?, ?, ?, ?, ?)
        """,
        (
            "NX-009",
            "Pintu/sensor macet",
            "Tutup kompartemen B3 agak lambat menutup setelah digunakan.",
            "Budi Santoso (Cluster Newton)",
            "Diproses",
            now - 3600,
        ),
    )


def db():
    conn = sqlite3.connect(DB, timeout=10)
    conn.row_factory = sqlite3.Row
    return conn


def hashpw(password: str, salt: str | None = None) -> str:
    salt = salt or secrets.token_hex(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode(), salt.encode(), 300000).hex()
    return f"{salt}:{digest}"


def verify_pw(password: str, stored: str) -> bool:
    salt = stored.split(":")[0]
    return hmac.compare_digest(hashpw(password, salt), stored)


def compartment_status(value: int) -> str:
    if value >= 90:
        return "Penuh"
    if value >= 70:
        return "Hampir penuh"
    return "Tersedia"


def init_db():
    with db() as c:
        c.executescript(
            """
            CREATE TABLE IF NOT EXISTS bins (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                area TEXT NOT NULL,
                lat REAL NOT NULL,
                lon REAL NOT NULL,
                organic INTEGER NOT NULL DEFAULT 0,
                inorganic INTEGER NOT NULL DEFAULT 0,
                b3 INTEGER NOT NULL DEFAULT 0,
                battery INTEGER NOT NULL DEFAULT 92,
                gps_accuracy INTEGER NOT NULL DEFAULT 5,
                updated REAL NOT NULL,
                full_since REAL
            );
            CREATE TABLE IF NOT EXISTS users (
                email TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                role TEXT NOT NULL,
                password TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS readings (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                bin_id TEXT NOT NULL,
                organic INTEGER NOT NULL,
                inorganic INTEGER NOT NULL,
                b3 INTEGER NOT NULL,
                source TEXT NOT NULL,
                detail TEXT NOT NULL DEFAULT '',
                ts REAL NOT NULL
            );
            CREATE TABLE IF NOT EXISTS history (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                bin_id TEXT NOT NULL,
                compartment TEXT NOT NULL,
                staff TEXT NOT NULL,
                ts REAL NOT NULL
            );
            CREATE TABLE IF NOT EXISTS reports (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                bin_id TEXT NOT NULL,
                category TEXT NOT NULL,
                description TEXT NOT NULL,
                reporter TEXT NOT NULL DEFAULT 'Warga',
                status TEXT NOT NULL DEFAULT 'Baru',
                ts REAL NOT NULL
            );
            CREATE TABLE IF NOT EXISTS sessions (
                token TEXT PRIMARY KEY,
                email TEXT NOT NULL,
                expires REAL NOT NULL,
                name TEXT NOT NULL DEFAULT '',
                role TEXT NOT NULL DEFAULT '',
                cluster TEXT NOT NULL DEFAULT ''
            );
            """
        )

        cols = [r["name"] for r in c.execute("PRAGMA table_info(sessions)").fetchall()]
        if "name" not in cols:
            c.execute("ALTER TABLE sessions ADD COLUMN name TEXT NOT NULL DEFAULT ''")
        if "role" not in cols:
            c.execute("ALTER TABLE sessions ADD COLUMN role TEXT NOT NULL DEFAULT ''")
        if "cluster" not in cols:
            c.execute("ALTER TABLE sessions ADD COLUMN cluster TEXT NOT NULL DEFAULT ''")

        user_cols = [r["name"] for r in c.execute("PRAGMA table_info(users)").fetchall()]
        if "cluster" not in user_cols:
            c.execute("ALTER TABLE users ADD COLUMN cluster TEXT NOT NULL DEFAULT ''")

        for email, name, role, pw, cluster in (
            ("nicholas@email.com", "Nicholas", "admin", "nicholas", ""),
            ("kingston@email.com", "Kingston", "petugas", "kingston", ""),
            ("lukas@email.com", "Lukas", "warga", "lukas", "Cluster Dalton"),
        ):
            c.execute(
                """
                INSERT INTO users (email, name, role, password, cluster)
                VALUES (?, ?, ?, ?, ?)
                ON CONFLICT(email) DO UPDATE SET
                    name = excluded.name,
                    role = excluded.role,
                    password = excluded.password,
                    cluster = excluded.cluster
                """,
                (email, name, role, hashpw(pw), cluster),
            )

        if not c.execute("SELECT 1 FROM bins LIMIT 1").fetchone():
            now = time.time()
            seed_bins = [
                ("NX-001", "Lobi Utama Tower 1", "Universitas Pradita", -6.26071, 106.61824, 42, 68, 18, 96, 4, 0),
                ("NX-002", "Gerbang Utama", "Scientia Business Park", -6.25800, 106.61800, 94, 52, 24, 91, 5, 42),
                ("NX-003", "Taman Tengah", "Scientia Business Park", -6.25755, 106.61822, 61, 83, 15, 88, 6, 0),
                ("NX-004", "Jalur Pedestrian", "Scientia Business Park", -6.25835, 106.61755, 28, 35, 12, 95, 4, 0),
                ("NX-005", "Gerbang Cluster", "Cluster Dalton", -6.26300, 106.61550, 100, 74, 30, 84, 5, 55),
                ("NX-006", "Taman Bermain", "Cluster Dalton", -6.26255, 106.61572, 48, 39, 14, 93, 4, 0),
                ("NX-007", "Pos Keamanan", "Cluster Dalton", -6.26335, 106.61582, 76, 91, 22, 87, 6, 18),
                ("NX-008", "Gerbang Cluster", "Cluster Newton", -6.25520, 106.61380, 33, 44, 19, 94, 5, 0),
                ("NX-009", "Fasilitas Umum", "Cluster Newton", -6.25568, 106.61356, 86, 62, 92, 79, 5, 34),
                ("NX-010", "Taman Sudut", "Cluster Newton", -6.25475, 106.61402, 22, 29, 10, 97, 4, 0),
                ("NX-011", "Gerbang Cluster", "Cluster Darwin", -6.25380, 106.61080, 58, 79, 25, 90, 6, 0),
                ("NX-012", "Lapangan Olahraga", "Cluster Darwin", -6.25335, 106.61102, 96, 88, 40, 82, 5, 27),
                ("NX-013", "Pos Keamanan", "Cluster Darwin", -6.25415, 106.61112, 44, 51, 16, 92, 4, 0),
                ("NX-014", "Gerbang Cluster", "Cluster Alloggio", -6.25980, 106.60850, 71, 64, 28, 86, 5, 0),
                ("NX-015", "Jalur Pedestrian", "Cluster Alloggio", -6.25958, 106.60805, 19, 31, 9, 98, 4, 0),
                ("NX-016", "Taman Baca", "Scientia Garden", -6.25750, 106.61220, 84, 72, 21, 89, 5, 0),
                ("NX-017", "Area Parkir Timur", "Scientia Garden", -6.25798, 106.61196, 93, 49, 17, 85, 6, 12),
                ("NX-018", "Pos Keamanan Barat", "Scientia Garden", -6.25715, 106.61252, 37, 46, 11, 94, 4, 0),
                ("NX-019", "Pintu Utama Timur", "Summarecon Mall Serpong", -6.24075, 106.62830, 88, 92, 34, 91, 4, 25),
                ("NX-020", "Area Parkir Utara", "Scientia Square Park", -6.25645, 106.61510, 54, 77, 19, 95, 4, 0),
                ("NX-021", "Boulevard Utama", "The Springs Gading Serpong", -6.26980, 106.62690, 49, 63, 21, 93, 5, 0),
                ("NX-022", "Gerbang Kawasan", "Symphonia Gading Serpong", -6.27120, 106.61240, 91, 42, 16, 89, 5, 19),
            ]
            for (
                bid,
                name,
                area,
                lat,
                lon,
                org,
                inorg,
                b3,
                bat,
                acc,
                full_mins,
            ) in seed_bins:
                full_since = now - full_mins * 60 if max(org, inorg, b3) >= 90 else None
                c.execute(
                    """
                    INSERT INTO bins (id, name, area, lat, lon, organic, inorganic, b3, battery, gps_accuracy, updated, full_since)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (bid, name, area, lat, lon, org, inorg, b3, bat, acc, now - 60, full_since),
                )
                c.execute(
                    """
                    INSERT INTO readings (bin_id, organic, inorganic, b3, source, detail, ts)
                    VALUES (?, ?, ?, ?, ?, ?, ?)
                    """,
                    (bid, org, inorg, b3, "sensor", "Pembacaan sensor ultrasonik", now - 60),
                )

        if not c.execute("SELECT 1 FROM reports LIMIT 1").fetchone():
            now = time.time()
            c.execute(
                """
                INSERT INTO reports (bin_id, category, description, reporter, status, ts)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (
                    "NX-005",
                    "Penuh meluber",
                    "Kompartemen organik sudah penuh sejak pagi, mohon segera diangkut.",
                    "Rina Pratama (Cluster Dalton)",
                    "Baru",
                    now - 1400,
                ),
            )
            c.execute(
                """
                INSERT INTO reports (bin_id, category, description, reporter, status, ts)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (
                    "NX-009",
                    "Pintu/sensor macet",
                    "Tutup kompartemen B3 agak lambat menutup setelah digunakan.",
                    "Budi Santoso (Cluster Newton)",
                    "Diproses",
                    now - 3600,
                ),
            )

        # Clean any legacy demo/dummy wording in existing DB rows
        c.execute("UPDATE reports SET reporter = 'Rina Pratama (Cluster Dalton)' WHERE reporter LIKE '%(dummy)%' AND bin_id = 'NX-005'")
        c.execute("UPDATE reports SET reporter = 'Budi Santoso (Cluster Newton)' WHERE reporter LIKE '%(dummy)%' AND bin_id = 'NX-009'")
        c.execute("UPDATE readings SET detail = 'Pembacaan sensor ultrasonik' WHERE detail LIKE '%awal%'")
        for bid, name, area, lat, lon, org, inorg, b3, bat, acc, full_mins in [
            ("NX-019", "Pintu Utama Timur", "Summarecon Mall Serpong", -6.24075, 106.62830, 88, 92, 34, 91, 4, 25),
            ("NX-020", "Area Parkir Utara", "Scientia Square Park", -6.25645, 106.61510, 54, 77, 19, 95, 4, 0),
            ("NX-021", "Boulevard Utama", "The Springs Gading Serpong", -6.26980, 106.62690, 49, 63, 21, 93, 5, 0),
            ("NX-022", "Gerbang Kawasan", "Symphonia Gading Serpong", -6.27120, 106.61240, 91, 42, 16, 89, 5, 19),
        ]:
            now = time.time()
            full_since = now - full_mins * 60 if max(org, inorg, b3) >= 90 else None
            c.execute(
                "INSERT OR IGNORE INTO bins (id, name, area, lat, lon, organic, inorganic, b3, battery, gps_accuracy, updated, full_since) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (bid, name, area, lat, lon, org, inorg, b3, bat, acc, now - 60, full_since),
            )


init_db()


def serialize_bin(row) -> dict:
    org = row["organic"]
    inorg = row["inorganic"]
    b3 = row["b3"]
    peak = max(org, inorg, b3)
    full_compartments = [
        COMPARTMENT_LABELS[k]
        for k, val in (("organic", org), ("inorganic", inorg), ("b3", b3))
        if val >= 90
    ]
    return {
        "id": row["id"],
        "name": row["name"],
        "area": row["area"],
        "lat": row["lat"],
        "lon": row["lon"],
        "organic": org,
        "inorganic": inorg,
        "b3": b3,
        "fill": peak,
        "status": compartment_status(peak),
        "compartment_status": {
            "organic": compartment_status(org),
            "inorganic": compartment_status(inorg),
            "b3": compartment_status(b3),
        },
        "full_compartments": full_compartments,
        "battery": row["battery"],
        "gps_accuracy": row["gps_accuracy"],
        "updated": row["updated"],
        "full_since": row["full_since"],
    }


def list_bins() -> list[dict]:
    with db() as c:
        rows = c.execute(
            """
            SELECT id, name, area, lat, lon, organic, inorganic, b3, battery, gps_accuracy, updated, full_since
            FROM bins
            ORDER BY MAX(organic, inorganic, b3) DESC, COALESCE(full_since, 9999999999) ASC, id ASC
            """
        ).fetchall()
    return [serialize_bin(r) for r in rows]


def require_any_session(req: Request) -> dict:
    token = req.headers.get("authorization", "").removeprefix("Bearer ").strip()
    if not token:
        raise HTTPException(401, "Silakan masuk terlebih dahulu.")
    with db() as c:
        row = c.execute(
            """
            SELECT s.email,
                   COALESCE(NULLIF(s.name, ''), u.name, 'Warga') AS name,
                   COALESCE(NULLIF(s.role, ''), u.role, 'warga') AS role,
                   COALESCE(s.cluster, '') AS cluster
            FROM sessions s
            LEFT JOIN users u ON u.email = s.email
            WHERE s.token = ? AND s.expires > ?
            """,
            (token, time.time()),
        ).fetchone()
    if not row:
        raise HTTPException(401, "Sesi berakhir. Silakan masuk kembali.")
    return dict(row)


def require_user(req: Request, admin: bool = False) -> dict:
    u = require_any_session(req)
    if u["role"] not in ("admin", "petugas"):
        raise HTTPException(403, "Akses ini khusus untuk petugas atau pengelola.")
    if admin and u["role"] != "admin":
        raise HTTPException(403, "Akses ini khusus untuk admin.")
    return u


def update_bin_levels(
    c: sqlite3.Connection,
    bin_id: str,
    organic: int,
    inorganic: int,
    b3: int,
    source: str,
    detail: str = "",
) -> dict:
    row = c.execute("SELECT * FROM bins WHERE id = ?", (bin_id,)).fetchone()
    if not row:
        raise HTTPException(404, "Tong sampah tidak ditemukan.")
    now = time.time()
    org = max(0, min(100, int(organic)))
    inorg = max(0, min(100, int(inorganic)))
    b3_val = max(0, min(100, int(b3)))
    peak = max(org, inorg, b3_val)
    full_since = (row["full_since"] or now) if peak >= 90 else None
    c.execute(
        """
        UPDATE bins
        SET organic = ?, inorganic = ?, b3 = ?, updated = ?, full_since = ?
        WHERE id = ?
        """,
        (org, inorg, b3_val, now, full_since, bin_id),
    )
    c.execute(
        """
        INSERT INTO readings (bin_id, organic, inorganic, b3, source, detail, ts)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        """,
        (bin_id, org, inorg, b3_val, source, detail, now),
    )
    updated_row = c.execute("SELECT * FROM bins WHERE id = ?", (bin_id,)).fetchone()
    return serialize_bin(updated_row)


limits: dict = {}
limit_lock = threading.Lock()


@app.middleware("http")
async def rate_limit(req: Request, call_next):
    if req.url.path.startswith("/api/"):
        key = (
            req.client.host if req.client else "",
            req.url.path if req.url.path.endswith("login") else "api",
        )
        now = time.monotonic()
        with limit_lock:
            arr = limits.setdefault(key, [])
            arr[:] = [x for x in arr if now - x < 60]
            cap = 15 if key[1].endswith("login") else 240
            if len(arr) >= cap:
                return JSONResponse({"detail": "Terlalu banyak permintaan, coba sebentar lagi."}, 429)
            arr.append(now)
    return await call_next(req)


@app.get("/")
def home():
    return FileResponse(BASE / "static/index.html", headers={"Cache-Control": "no-store"})


@app.get("/api/v1/config")
def config():
    return {
        "mode": "prototype",
        "area": "Gading Serpong, Tangerang Selatan",
        "waste_catalog": [
            {"id": k, "label": v[0], "compartment": v[1], "compartment_label": COMPARTMENT_LABELS[v[1]], "delta": v[2]}
            for k, v in WASTE_CATALOG.items()
        ],
    }


@app.get("/api/v1/bins")
def get_bins():
    return list_bins()


@app.get("/api/v1/events")
async def events(req: Request):
    async def stream():
        if IS_VERCEL:
            yield f"data: {json.dumps(list_bins())}\n\n"
            return
        previous = ""
        while not await req.is_disconnected():
            payload = json.dumps(list_bins())
            if payload != previous:
                yield f"data: {payload}\n\n"
                previous = payload
            else:
                yield ": ping\n\n"
            await asyncio.sleep(3)

    return StreamingResponse(
        stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


class LoginRequest(BaseModel):
    email: str
    password: str


@app.post("/api/v1/login")
def login(v: LoginRequest):
    with db() as c:
        row = c.execute("SELECT * FROM users WHERE email = ?", (v.email.lower().strip(),)).fetchone()
        if not row or not verify_pw(v.password, row["password"]):
            raise HTTPException(401, "Email atau password salah.")
        token = secrets.token_urlsafe(32)
        cluster = row["cluster"] if "cluster" in row.keys() else ""
        c.execute(
            "INSERT INTO sessions (token, email, expires, name, role, cluster) VALUES (?, ?, ?, ?, ?, ?)",
            (token, row["email"], time.time() + 43200, row["name"], row["role"], cluster),
        )
        return {"token": token, "name": row["name"], "role": row["role"], "email": row["email"], "cluster": cluster}


class CitizenLoginRequest(BaseModel):
    name: str = Field(min_length=2, max_length=80)
    cluster: str = Field(min_length=2, max_length=80)
    phone_or_email: str = Field(default="", max_length=80)


@app.post("/api/v1/login/citizen")
def login_citizen(v: CitizenLoginRequest):
    token = secrets.token_urlsafe(32)
    ident = (v.phone_or_email or f"warga-{secrets.token_hex(4)}@gadingserpong.id").strip().lower()
    with db() as c:
        c.execute(
            "INSERT INTO sessions (token, email, expires, name, role, cluster) VALUES (?, ?, ?, ?, 'warga', ?)",
            (token, ident, time.time() + 43200, v.name.strip(), v.cluster.strip()),
        )
    return {
        "token": token,
        "name": v.name.strip(),
        "role": "warga",
        "email": ident,
        "cluster": v.cluster.strip(),
    }


@app.post("/api/v1/logout")
def logout(req: Request):
    token = req.headers.get("authorization", "").removeprefix("Bearer ").strip()
    with db() as c:
        c.execute("DELETE FROM sessions WHERE token = ?", (token,))
    return {"ok": True}


class DisposeRequest(BaseModel):
    item_id: str


@app.post("/api/v1/bins/{bin_id}/dispose")
def dispose_waste(bin_id: str, v: DisposeRequest):
    if v.item_id not in WASTE_CATALOG:
        raise HTTPException(422, "Jenis sampah simulasi tidak dikenal.")
    item_label, compartment, delta = WASTE_CATALOG[v.item_id]
    with db() as c:
        row = c.execute("SELECT * FROM bins WHERE id = ?", (bin_id,)).fetchone()
        if not row:
            raise HTTPException(404, "Tong sampah tidak ditemukan.")
        current = row[compartment]
        if current >= 100:
            raise HTTPException(
                409,
                f"Kompartemen {COMPARTMENT_LABELS[compartment]} pada {bin_id} sudah penuh (100%). Pilih tong terdekat lainnya.",
            )
        levels = {"organic": row["organic"], "inorganic": row["inorganic"], "b3": row["b3"]}
        levels[compartment] = min(100, current + delta)
        updated = update_bin_levels(
            c,
            bin_id,
            levels["organic"],
            levels["inorganic"],
            levels["b3"],
            source="buang_sampah",
            detail=f"Pemilahan otomatis: {item_label} -> {COMPARTMENT_LABELS[compartment]} (+{levels[compartment] - current}%)",
        )
    return {
        "ok": True,
        "item": item_label,
        "compartment": compartment,
        "compartment_label": COMPARTMENT_LABELS[compartment],
        "new_level": updated[compartment],
        "bin": updated,
    }


class EmptyRequest(BaseModel):
    compartment: Literal["all", "organic", "inorganic", "b3"] = "all"


@app.post("/api/v1/bins/{bin_id}/empty")
def empty_bin(bin_id: str, req: Request, v: EmptyRequest | None = None):
    u = require_user(req)
    comp = v.compartment if v else "all"
    with db() as c:
        row = c.execute("SELECT * FROM bins WHERE id = ?", (bin_id,)).fetchone()
        if not row:
            raise HTTPException(404, "Tong sampah tidak ditemukan.")
        org = 0 if comp in ("all", "organic") else row["organic"]
        inorg = 0 if comp in ("all", "inorganic") else row["inorganic"]
        b3_val = 0 if comp in ("all", "b3") else row["b3"]
        label = "Semua kompartemen" if comp == "all" else COMPARTMENT_LABELS[comp]
        updated = update_bin_levels(
            c,
            bin_id,
            org,
            inorg,
            b3_val,
            source="pengosongan",
            detail=f"Dikosongkan ({label}) oleh {u['name']}",
        )
        c.execute(
            "INSERT INTO history (bin_id, compartment, staff, ts) VALUES (?, ?, ?, ?)",
            (bin_id, label, u["email"], time.time()),
        )
    return {"ok": True, "bin": updated}


class DemoLevelsRequest(BaseModel):
    organic: int = Field(ge=0, le=100)
    inorganic: int = Field(ge=0, le=100)
    b3: int = Field(ge=0, le=100)


@app.post("/api/v1/demo/{bin_id}")
def update_demo(bin_id: str, v: DemoLevelsRequest, req: Request):
    require_user(req)
    with db() as c:
        updated = update_bin_levels(
            c,
            bin_id,
            v.organic,
            v.inorganic,
            v.b3,
            source="kalibrasi",
            detail=f"Pembaruan sensor (O:{v.organic}% A:{v.inorganic}% B3:{v.b3}%)",
        )
    return {"ok": True, "bin": updated}


class ReportCreate(BaseModel):
    bin_id: str
    category: Literal["Penuh meluber", "Pintu/sensor macet", "Bau menyengat", "Kerusakan fisik"]
    description: str = Field(min_length=5, max_length=300)


@app.get("/api/v1/reports")
def get_reports():
    with db() as c:
        rows = c.execute(
            """
            SELECT r.id, r.bin_id, b.area, b.name AS bin_name, r.category, r.description, r.reporter, r.status, r.ts
            FROM reports r
            LEFT JOIN bins b ON b.id = r.bin_id
            ORDER BY CASE r.status WHEN 'Baru' THEN 0 WHEN 'Diproses' THEN 1 ELSE 2 END, r.ts DESC
            LIMIT 60
            """
        ).fetchall()
    return [dict(r) for r in rows]


@app.post("/api/v1/reports")
def create_report(v: ReportCreate, req: Request):
    u = require_any_session(req)
    reporter_label = f"{u['name']} ({u['cluster']})" if u.get("cluster") else f"{u['name']} ({u['role'].title()})"
    with db() as c:
        exists = c.execute("SELECT 1 FROM bins WHERE id = ?", (v.bin_id,)).fetchone()
        if not exists:
            raise HTTPException(404, "Tong sampah tidak ditemukan.")
        cur = c.execute(
            """
            INSERT INTO reports (bin_id, category, description, reporter, status, ts)
            VALUES (?, ?, ?, ?, 'Baru', ?)
            """,
            (v.bin_id, v.category, v.description.strip(), reporter_label, time.time()),
        )
        rid = cur.lastrowid
    return {"ok": True, "id": rid, "reporter": reporter_label}


class ReportStatusUpdate(BaseModel):
    status: Literal["Baru", "Diproses", "Selesai"]


@app.patch("/api/v1/reports/{report_id}")
def update_report_status(report_id: int, v: ReportStatusUpdate, req: Request):
    require_user(req)
    with db() as c:
        cur = c.execute("UPDATE reports SET status = ? WHERE id = ?", (v.status, report_id))
        if cur.rowcount == 0:
            raise HTTPException(404, "Laporan tidak ditemukan.")
    return {"ok": True}


@app.get("/api/v1/history")
def get_history(req: Request):
    require_user(req)
    with db() as c:
        empties = [
            dict(r)
            for r in c.execute(
                """
                SELECT h.id, h.bin_id, b.area, b.name AS bin_name, h.compartment, h.staff, h.ts
                FROM history h
                LEFT JOIN bins b ON b.id = h.bin_id
                ORDER BY h.ts DESC
                LIMIT 60
                """
            ).fetchall()
        ]
        fills = [
            dict(r)
            for r in c.execute(
                """
                SELECT rd.id, rd.bin_id, b.area, b.name AS bin_name, rd.organic, rd.inorganic, rd.b3, rd.source, rd.detail, rd.ts
                FROM readings rd
                LEFT JOIN bins b ON b.id = rd.bin_id
                ORDER BY rd.ts DESC
                LIMIT 60
                """
            ).fetchall()
        ]
    return {"emptying": empties, "readings": fills}


class BinSave(BaseModel):
    id: str = Field(pattern=r"^[A-Za-z0-9_-]{1,32}$")
    name: str = Field(default="", max_length=100)
    area: str = Field(min_length=1, max_length=100)
    lat: float = Field(ge=-90, le=90)
    lon: float = Field(ge=-180, le=180)


@app.post("/api/v1/admin/bins")
def save_bin(v: BinSave, req: Request):
    require_user(req, admin=True)
    now = time.time()
    with db() as c:
        c.execute(
            """
            INSERT INTO bins (id, name, area, lat, lon, organic, inorganic, b3, battery, gps_accuracy, updated, full_since)
            VALUES (?, ?, ?, ?, ?, 0, 0, 0, 95, 5, ?, NULL)
            ON CONFLICT(id) DO UPDATE SET
                name = excluded.name,
                area = excluded.area,
                lat = excluded.lat,
                lon = excluded.lon
            """,
            (v.id.strip(), v.name.strip(), v.area.strip(), v.lat, v.lon, now),
        )
    return {"ok": True}


@app.delete("/api/v1/admin/bins/{bin_id}")
def delete_bin(bin_id: str, req: Request):
    require_user(req, admin=True)
    with db() as c:
        c.execute("DELETE FROM bins WHERE id = ?", (bin_id,))
    return {"ok": True}


@app.post("/api/v1/admin/reset")
def reset_all_data(req: Request):
    require_user(req, admin=True)
    with db() as c:
        c.execute("DELETE FROM bins")
        c.execute("DELETE FROM readings")
        c.execute("DELETE FROM history")
        c.execute("DELETE FROM reports")
        seed_initial_data(c)
    return {"ok": True}


class StaffCreate(BaseModel):
    email: str
    name: str = Field(min_length=1, max_length=80)
    password: str = Field(min_length=8)


@app.post("/api/v1/admin/staff")
def add_staff(v: StaffCreate, req: Request):
    require_user(req, admin=True)
    with db() as c:
        try:
            c.execute(
                "INSERT INTO users VALUES (?, ?, 'petugas', ?)",
                (v.email.lower().strip(), v.name.strip(), hashpw(v.password)),
            )
        except sqlite3.IntegrityError:
            raise HTTPException(409, "Email petugas sudah terdaftar.")
    return {"ok": True}


route_lock = threading.Lock()
route_cache: dict = {}
last_route = 0.0


def haversine_meters(a: tuple[float, float], b: tuple[float, float]) -> float:
    p, q = map(math.radians, (a[0], b[0]))
    dp = q - p
    dl = math.radians(b[1] - a[1])
    x = math.sin(dp / 2) ** 2 + math.cos(p) * math.cos(q) * math.sin(dl / 2) ** 2
    return 12742000 * math.asin(math.sqrt(max(0.0, min(1.0, x))))


@app.get("/api/v1/route")
def walking_route(lat: float, lon: float, id: str):
    global last_route
    if not (-90 <= lat <= 90 and -180 <= lon <= 180):
        raise HTTPException(422, "Koordinat tidak valid.")
    target = next((b for b in list_bins() if b["id"] == id), None)
    if not target:
        raise HTTPException(404, "Tong sampah tidak ditemukan.")
    key = ("foot", round(lat, 5), round(lon, 5), target["lat"], target["lon"])
    with route_lock:
        if key in route_cache:
            return route_cache[key]
        if time.monotonic() - last_route < 0.8:
            raise HTTPException(429, "Tunggu sebentar sebelum meminta rute baru.")
        last_route = time.monotonic()
        url = (
            f"https://routing.openstreetmap.de/routed-foot/route/v1/driving/"
            f"{lon},{lat};{target['lon']},{target['lat']}?overview=full&geometries=geojson"
        )
        try:
            req_obj = urllib.request.Request(url, headers={"User-Agent": "NEXTRASH/1.0"})
            with urllib.request.urlopen(req_obj, timeout=8) as r:
                data = json.load(r)["routes"][0]
            out = {k: data[k] for k in ("geometry", "distance", "duration")}
            if len(route_cache) > 200:
                route_cache.clear()
            route_cache[key] = out
            return out
        except Exception:
            raise HTTPException(503, "Layanan rute jalan sedang tidak tersedia.")


class DispatchRequest(BaseModel):
    lat: float = Field(ge=-90, le=90)
    lon: float = Field(ge=-180, le=180)
    include_warning: bool = False
    exclude: list[str] = Field(default_factory=list, max_length=200)


@app.post("/api/v1/dispatch/plan")
def dispatch_plan(v: DispatchRequest, req: Request):
    require_user(req)
    now = time.time()
    threshold = 70 if v.include_warning else 90
    remaining = [
        b
        for b in list_bins()
        if b["fill"] >= threshold and b["id"] not in v.exclude
    ]
    pos = (v.lat, v.lon)
    stops = []
    total_distance = 0.0
    while remaining:
        def rank(b):
            age = max(0.0, (now - (b["full_since"] or now)) / 60.0)
            d = haversine_meters(pos, (b["lat"], b["lon"]))
            tier = 0 if b["fill"] == 100 else 1 if b["fill"] >= 90 else 2
            return (tier, d - 100 * (b["fill"] - 90) - min(age, 180.0) * 12, b["id"])

        nxt = min(remaining, key=rank)
        remaining.remove(nxt)
        target = (nxt["lat"], nxt["lon"])
        leg_d = haversine_meters(pos, target)
        total_distance += leg_d
        pos = target
        stops.append(
            dict(
                nxt,
                leg_distance=round(leg_d),
                full_minutes=round(max(0.0, (now - nxt["full_since"]) / 60.0)) if nxt["full_since"] else 0,
                sequence=len(stops) + 1,
            )
        )
    geometry = (
        {
            "type": "LineString",
            "coordinates": [[v.lon, v.lat]] + [[s["lon"], s["lat"]] for s in stops],
        }
        if stops
        else None
    )
    return {
        "stops": stops,
        "distance": round(total_distance),
        "origin": [v.lat, v.lon],
        "geometry": geometry,
        "estimated": True,
    }


class RoadRequest(BaseModel):
    lat: float = Field(ge=-90, le=90)
    lon: float = Field(ge=-180, le=180)
    ids: list[str] = Field(min_length=1, max_length=50)


@app.post("/api/v1/dispatch/road")
def dispatch_road(v: RoadRequest, req: Request):
    global last_route
    require_user(req)
    lookup = {b["id"]: b for b in list_bins()}
    pts = [(v.lon, v.lat)]
    for bid in v.ids:
        if bid not in lookup:
            raise HTTPException(404, "Tong sampah tidak ditemukan.")
        b = lookup[bid]
        pts.append((b["lon"], b["lat"]))
    key = ("car", tuple((round(x, 5), round(y, 5)) for x, y in pts))
    with route_lock:
        if key in route_cache:
            return route_cache[key]
        if time.monotonic() - last_route < 0.8:
            raise HTTPException(429, "Tunggu sebentar sebelum meminta rute jalan.")
        last_route = time.monotonic()
        coords = ";".join(f"{x},{y}" for x, y in pts)
        url = f"https://routing.openstreetmap.de/routed-car/route/v1/driving/{coords}?overview=full&geometries=geojson&steps=false"
        try:
            req_obj = urllib.request.Request(url, headers={"User-Agent": "NEXTRASH/1.0"})
            with urllib.request.urlopen(req_obj, timeout=8) as r:
                data = json.load(r)["routes"][0]
            out = {
                "geometry": data["geometry"],
                "distance": data["distance"],
                "duration": data["duration"],
                "legs": [{"distance": leg["distance"], "duration": leg["duration"]} for leg in data["legs"]],
                "estimated": False,
            }
            if len(route_cache) > 200:
                route_cache.clear()
            route_cache[key] = out
            return out
        except Exception:
            raise HTTPException(503, "Rute jalan belum tersedia. Estimasi garis lurus tetap ditampilkan.")
