#!/usr/bin/env python3
"""동네마켓 서비스 - Python 표준 라이브러리만으로 실행되는 단일 서버.

실행: python3 server.py
환경변수:
  PORT            (기본 8080)
  HOST            (기본 127.0.0.1, 외부 공개 시 리버스 프록시 뒤에서 실행 권장)
  DATA_DIR        (기본 ./data)
  UPLOAD_DIR      (기본 ./uploads)
  ADMIN_EMAIL     (선택) 서버 시작 시 관리자 계정 생성/승격
  ADMIN_PASSWORD  (선택) 관리자 비밀번호. 코드/문서에 적지 말고 환경변수로만 전달
  COOKIE_SECURE   (1이면 세션 쿠키에 Secure 속성, HTTPS 배포 시 권장)
  PG_PROVIDER     (선택) 결제 대행사 이름. 실제 연동 전에는 비워 둠
  PG_CLIENT_KEY   (선택) PG 공개 키 자리. 비밀 키는 서버 환경변수로만 관리
  PG_SECRET_KEY   (선택) PG 비밀 키 자리. 절대 코드/문서에 넣지 않음
"""
import base64
import hashlib
import hmac
import json
import os
import re
import secrets
import sqlite3
import time
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse, parse_qs

BASE = Path(__file__).resolve().parent
PUBLIC = BASE / "public"
DATA_DIR = Path(os.environ.get("DATA_DIR", BASE / "data"))
UPLOAD_DIR = Path(os.environ.get("UPLOAD_DIR", BASE / "uploads"))
DB_PATH = DATA_DIR / "market.db"
MAX_BODY = 8 * 1024 * 1024          # 요청 본문 최대 8MB
MAX_PHOTO = 3 * 1024 * 1024         # 사진 1장 최대 3MB
SESSION_DAYS = 30

PRODUCT_CATEGORIES = ["디지털기기", "가구·인테리어", "생활·주방", "의류·잡화", "도서·취미", "스포츠·레저", "유아동", "기타"]
SERVICE_CATEGORIES = ["AI·컴퓨터", "자격 과정 상담", "방과후·코딩", "스마트농업·드론", "공간정보·GIS", "외국어", "음악·미술", "생활 서비스", "기타"]
NEWS_CATEGORIES = ["새 강사 소개", "강의·행사 일정", "기관 출강 소식", "자격 과정 상담 안내", "공지"]


def now():
    return int(time.time())


def db():
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys=ON")
    conn.execute("PRAGMA journal_mode=WAL")
    return conn


def init_db():
    UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    with db() as c:
        c.executescript(
            """
            CREATE TABLE IF NOT EXISTS users(
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              email TEXT UNIQUE NOT NULL,
              password_hash TEXT NOT NULL,
              nickname TEXT NOT NULL,
              neighborhood TEXT DEFAULT '',
              is_admin INTEGER DEFAULT 0,
              suspended INTEGER DEFAULT 0,
              created_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS sessions(
              token_hash TEXT PRIMARY KEY,
              user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
              expires_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS listings(
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
              kind TEXT NOT NULL CHECK(kind IN ('product','service')),
              condition TEXT NOT NULL DEFAULT 'used' CHECK(condition IN ('new','used')),
              title TEXT NOT NULL,
              category TEXT NOT NULL,
              price INTEGER DEFAULT 0,
              description TEXT DEFAULT '',
              neighborhood TEXT DEFAULT '',
              photo TEXT DEFAULT '',
              status TEXT DEFAULT 'open',
              hidden INTEGER DEFAULT 0,
              created_at INTEGER NOT NULL,
              updated_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS favorites(
              user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
              listing_id INTEGER NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
              PRIMARY KEY(user_id, listing_id)
            );
            CREATE TABLE IF NOT EXISTS chats(
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              listing_id INTEGER NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
              buyer_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
              seller_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
              kind TEXT DEFAULT 'chat',
              created_at INTEGER NOT NULL,
              UNIQUE(listing_id, buyer_id)
            );
            CREATE TABLE IF NOT EXISTS messages(
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              chat_id INTEGER NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
              sender_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
              body TEXT NOT NULL,
              created_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS reports(
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              reporter_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
              target_type TEXT NOT NULL CHECK(target_type IN ('listing','user')),
              target_id INTEGER NOT NULL,
              reason TEXT NOT NULL,
              status TEXT DEFAULT 'open',
              created_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS blocks(
              user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
              blocked_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
              PRIMARY KEY(user_id, blocked_id)
            );
            CREATE TABLE IF NOT EXISTS news(
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              author_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
              category TEXT NOT NULL,
              title TEXT NOT NULL,
              body TEXT DEFAULT '',
              event_date TEXT DEFAULT '',
              pinned INTEGER DEFAULT 0,
              created_at INTEGER NOT NULL,
              updated_at INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_listings_kind ON listings(kind, hidden, created_at DESC);
            CREATE INDEX IF NOT EXISTS idx_news_created ON news(pinned DESC, created_at DESC);
            CREATE INDEX IF NOT EXISTS idx_messages_chat ON messages(chat_id, id);
            CREATE TABLE IF NOT EXISTS keyword_alerts(
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
              keyword TEXT NOT NULL,
              created_at INTEGER NOT NULL,
              UNIQUE(user_id, keyword)
            );
            CREATE TABLE IF NOT EXISTS recent_views(
              user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
              listing_id INTEGER NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
              viewed_at INTEGER NOT NULL,
              PRIMARY KEY(user_id, listing_id)
            );
            CREATE TABLE IF NOT EXISTS reviews(
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              listing_id INTEGER NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
              reviewer_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
              seller_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
              rating INTEGER NOT NULL CHECK(rating BETWEEN 1 AND 5),
              body TEXT DEFAULT '',
              created_at INTEGER NOT NULL,
              UNIQUE(listing_id, reviewer_id)
            );
            CREATE INDEX IF NOT EXISTS idx_reviews_seller ON reviews(seller_id, created_at DESC);
            CREATE INDEX IF NOT EXISTS idx_recent_user ON recent_views(user_id, viewed_at DESC);
            """
        )
        # 기존 DB 마이그레이션: 상품 새 상품/중고 구분 컬럼 (기존 상품은 중고로 간주)
        cols = [r[1] for r in c.execute("PRAGMA table_info(listings)").fetchall()]
        if "condition" not in cols:
            c.execute("ALTER TABLE listings ADD COLUMN condition TEXT NOT NULL DEFAULT 'used'")
        if "bumped_at" not in cols:
            c.execute("ALTER TABLE listings ADD COLUMN bumped_at INTEGER DEFAULT 0")
        if "view_count" not in cols:
            c.execute("ALTER TABLE listings ADD COLUMN view_count INTEGER DEFAULT 0")
        ucols = [r[1] for r in c.execute("PRAGMA table_info(users)").fetchall()]
        if "neighborhood_verified" not in ucols:
            c.execute("ALTER TABLE users ADD COLUMN neighborhood_verified INTEGER DEFAULT 0")
    # 관리자 초기 계정: 환경변수로만 받음
    email = os.environ.get("ADMIN_EMAIL", "").strip().lower()
    password = os.environ.get("ADMIN_PASSWORD", "")
    if email and password:
        with db() as c:
            row = c.execute("SELECT id FROM users WHERE email=?", (email,)).fetchone()
            if row:
                c.execute("UPDATE users SET is_admin=1, suspended=0 WHERE id=?", (row["id"],))
            else:
                c.execute(
                    "INSERT INTO users(email,password_hash,nickname,neighborhood,is_admin,created_at) VALUES(?,?,?,?,1,?)",
                    (email, hash_password(password), "관리자", "", now()),
                )


def hash_password(password):
    salt = secrets.token_bytes(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode(), salt, 240_000)
    return "pbkdf2_sha256$240000$" + base64.b64encode(salt).decode() + "$" + base64.b64encode(dk).decode()


def verify_password(password, stored):
    try:
        _, rounds, salt_b64, dk_b64 = stored.split("$")
        dk = hashlib.pbkdf2_hmac("sha256", password.encode(), base64.b64decode(salt_b64), int(rounds))
        return hmac.compare_digest(dk, base64.b64decode(dk_b64))
    except Exception:
        return False


def public_user(row):
    if row is None:
        return None
    return {
        "id": row["id"], "email": row["email"], "nickname": row["nickname"],
        "neighborhood": row["neighborhood"], "is_admin": bool(row["is_admin"]),
        "neighborhood_verified": bool(row["neighborhood_verified"]) if "neighborhood_verified" in row.keys() else False,
    }


def seller_stats(c, seller_id):
    total = c.execute("SELECT COUNT(*) n FROM listings WHERE user_id=? AND hidden=0", (seller_id,)).fetchone()["n"]
    done = c.execute("SELECT COUNT(*) n FROM listings WHERE user_id=? AND status='done'", (seller_id,)).fetchone()["n"]
    rev = c.execute("SELECT COUNT(*) n, COALESCE(AVG(rating),0) avg FROM reviews WHERE seller_id=?", (seller_id,)).fetchone()
    # 매너온도: 실제 거래완료·후기만 반영. 기록이 없으면 시작값 36.5도.
    temp = 36.5 + min(done, 20) * 0.2
    if rev["n"]:
        temp += (rev["avg"] - 3) * 0.8
    temp = max(0.0, min(99.0, round(temp, 1)))
    return {"listing_count": total, "done_count": done,
            "review_count": rev["n"], "review_avg": round(rev["avg"], 1) if rev["n"] else 0,
            "manner_temp": temp}


def listing_dict(c, row, user_id=None):
    fav = 0
    fav_count = c.execute("SELECT COUNT(*) n FROM favorites WHERE listing_id=?", (row["id"],)).fetchone()["n"]
    if user_id:
        fav = 1 if c.execute(
            "SELECT 1 FROM favorites WHERE user_id=? AND listing_id=?", (user_id, row["id"])
        ).fetchone() else 0
    return {
        "id": row["id"], "user_id": row["user_id"], "seller_nickname": row["seller_nickname"],
        "kind": row["kind"],
        "condition": (row["condition"] if "condition" in row.keys() else "used") or "used",
        "title": row["title"], "category": row["category"],
        "price": row["price"], "description": row["description"],
        "neighborhood": row["neighborhood"], "photo": row["photo"], "status": row["status"],
        "hidden": bool(row["hidden"]), "created_at": row["created_at"],
        "bumped_at": (row["bumped_at"] if "bumped_at" in row.keys() else 0) or 0,
        "view_count": (row["view_count"] if "view_count" in row.keys() else 0) or 0,
        "chat_count": c.execute("SELECT COUNT(*) n FROM chats WHERE listing_id=?", (row["id"],)).fetchone()["n"],
        "favorite": bool(fav), "favorite_count": fav_count,
        "seller": seller_stats(c, row["user_id"]),
    }


def news_dict(row):
    return {
        "id": row["id"], "category": row["category"], "title": row["title"],
        "body": row["body"], "event_date": row["event_date"],
        "pinned": bool(row["pinned"]), "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }


LISTING_SELECT = """
SELECT l.*, u.nickname AS seller_nickname FROM listings l
JOIN users u ON u.id=l.user_id
"""


class Handler(BaseHTTPRequestHandler):
    server_version = "DongneMarket/1.0"

    # ---------- helpers ----------
    def log_message(self, fmt, *args):
        pass

    def send_json(self, status, obj, extra_headers=None):
        body = json.dumps(obj, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("X-Content-Type-Options", "nosniff")
        for k, v in (extra_headers or {}).items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def error(self, status, message):
        self.send_json(status, {"ok": False, "error": message})

    def read_json(self):
        length = int(self.headers.get("Content-Length") or 0)
        if length > MAX_BODY:
            raise ValueError("요청이 너무 큽니다. 사진 용량을 줄여 주세요.")
        raw = self.rfile.read(length) if length else b"{}"
        return json.loads(raw.decode("utf-8") or "{}")

    def current_user(self, c):
        cookie = self.headers.get("Cookie") or ""
        token = None
        for part in cookie.split(";"):
            part = part.strip()
            if part.startswith("session="):
                token = part[len("session="):]
        if not token:
            return None
        token_hash = hashlib.sha256(token.encode()).hexdigest()
        row = c.execute(
            "SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id "
            "WHERE s.token_hash=? AND s.expires_at>?",
            (token_hash, now()),
        ).fetchone()
        return row

    def require_user(self, c):
        user = self.current_user(c)
        if not user:
            self.error(401, "로그인이 필요합니다.")
            return None
        if user["suspended"]:
            self.error(403, "정지된 계정입니다. 관리자에게 문의해 주세요.")
            return None
        return user

    def session_cookie(self, token):
        secure = "; Secure" if os.environ.get("COOKIE_SECURE") == "1" else ""
        return f"session={token}; Path=/; HttpOnly; SameSite=Lax; Max-Age={SESSION_DAYS*86400}{secure}"

    def start_session(self, c, user_id):
        token = secrets.token_urlsafe(32)
        c.execute(
            "INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)",
            (hashlib.sha256(token.encode()).hexdigest(), user_id, now() + SESSION_DAYS * 86400),
        )
        return token

    def save_photo(self, data_url):
        if not data_url:
            return ""
        m = re.match(r"data:image/(jpeg|png|webp);base64,(.+)$", data_url, re.S)
        if not m:
            raise ValueError("사진은 JPG·PNG·WEBP만 올릴 수 있습니다.")
        raw = base64.b64decode(m.group(2), validate=True)
        if len(raw) > MAX_PHOTO:
            raise ValueError("사진은 3MB 이하로 올려 주세요.")
        ext = {"jpeg": "jpg", "png": "png", "webp": "webp"}[m.group(1)]
        name = f"{uuid.uuid4().hex}.{ext}"
        UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
        (UPLOAD_DIR / name).write_bytes(raw)
        return f"/uploads/{name}"

    # ---------- routing ----------
    def do_GET(self):
        try:
            self.route("GET")
        except Exception as e:
            self.error(500, f"서버 오류: {e}")

    def do_POST(self):
        try:
            self.route("POST")
        except ValueError as e:
            self.error(400, str(e))
        except Exception as e:
            self.error(500, f"서버 오류: {e}")

    def do_PUT(self):
        try:
            self.route("PUT")
        except ValueError as e:
            self.error(400, str(e))
        except Exception as e:
            self.error(500, f"서버 오류: {e}")

    def do_DELETE(self):
        try:
            self.route("DELETE")
        except Exception as e:
            self.error(500, f"서버 오류: {e}")

    def do_PATCH(self):
        try:
            self.route("PATCH")
        except ValueError as e:
            self.error(400, str(e))
        except Exception as e:
            self.error(500, f"서버 오류: {e}")

    def route(self, method):
        parsed = urlparse(self.path)
        path = parsed.path.rstrip("/") or "/"
        query = {k: v[0] for k, v in parse_qs(parsed.query).items()}

        if not path.startswith("/api/"):
            return self.serve_static(path)

        with db() as c:
            # ----- 공개 정보 -----
            if method == "GET" and path == "/api/config":
                return self.send_json(200, {
                    "ok": True,
                    "product_categories": PRODUCT_CATEGORIES,
                    "service_categories": SERVICE_CATEGORIES,
                    "news_categories": NEWS_CATEGORIES,
                    "product_conditions": [{"value": "new", "label": "새 상품"}, {"value": "used", "label": "중고"}],
                    "brand": {"name": "동네마켓", "domain": "town.tgaitech.com", "operator": "대한민국4차산업협회·TGAI"},
                    "payment": {
                        "enabled": bool(os.environ.get("PG_PROVIDER")),
                        "provider": os.environ.get("PG_PROVIDER", ""),
                        "notice": "안전결제 준비 중입니다. 지금은 채팅으로 약속을 정하고 직접 거래해 주세요.",
                    },
                })

            # ----- 인증 -----
            if method == "POST" and path == "/api/auth/register":
                data = self.read_json()
                email = str(data.get("email", "")).strip().lower()
                password = str(data.get("password", ""))
                nickname = str(data.get("nickname", "")).strip()[:30]
                neighborhood = str(data.get("neighborhood", "")).strip()[:30]
                if not re.match(r"^[^@\s]+@[^@\s]+\.[^@\s]+$", email):
                    return self.error(400, "이메일 형식을 확인해 주세요.")
                if len(password) < 8:
                    return self.error(400, "비밀번호는 8자 이상으로 정해 주세요.")
                if not nickname:
                    return self.error(400, "닉네임을 입력해 주세요.")
                if c.execute("SELECT 1 FROM users WHERE email=?", (email,)).fetchone():
                    return self.error(409, "이미 가입된 이메일입니다. 로그인해 주세요.")
                cur = c.execute(
                    "INSERT INTO users(email,password_hash,nickname,neighborhood,created_at) VALUES(?,?,?,?,?)",
                    (email, hash_password(password), nickname, neighborhood, now()),
                )
                token = self.start_session(c, cur.lastrowid)
                user = c.execute("SELECT * FROM users WHERE id=?", (cur.lastrowid,)).fetchone()
                return self.send_json(201, {"ok": True, "user": public_user(user)},
                                      {"Set-Cookie": self.session_cookie(token)})

            if method == "POST" and path == "/api/auth/login":
                data = self.read_json()
                email = str(data.get("email", "")).strip().lower()
                password = str(data.get("password", ""))
                user = c.execute("SELECT * FROM users WHERE email=?", (email,)).fetchone()
                if not user or not verify_password(password, user["password_hash"]):
                    return self.error(401, "이메일 또는 비밀번호가 맞지 않습니다.")
                if user["suspended"]:
                    return self.error(403, "정지된 계정입니다. 관리자에게 문의해 주세요.")
                token = self.start_session(c, user["id"])
                return self.send_json(200, {"ok": True, "user": public_user(user)},
                                      {"Set-Cookie": self.session_cookie(token)})

            if method == "POST" and path == "/api/auth/logout":
                cookie = self.headers.get("Cookie") or ""
                for part in cookie.split(";"):
                    part = part.strip()
                    if part.startswith("session="):
                        token = part[len("session="):]
                        c.execute("DELETE FROM sessions WHERE token_hash=?",
                                  (hashlib.sha256(token.encode()).hexdigest(),))
                return self.send_json(200, {"ok": True},
                                      {"Set-Cookie": "session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0"})

            if method == "GET" and path == "/api/me":
                user = self.current_user(c)
                return self.send_json(200, {"ok": True, "user": public_user(user)})

            if method == "PATCH" and path == "/api/me":
                user = self.require_user(c)
                if not user:
                    return
                data = self.read_json()
                nickname = str(data.get("nickname", user["nickname"])).strip()[:30] or user["nickname"]
                neighborhood = str(data.get("neighborhood", user["neighborhood"])).strip()[:30]
                c.execute("UPDATE users SET nickname=?, neighborhood=? WHERE id=?",
                          (nickname, neighborhood, user["id"]))
                user = c.execute("SELECT * FROM users WHERE id=?", (user["id"],)).fetchone()
                return self.send_json(200, {"ok": True, "user": public_user(user)})

            # ----- 강사 소식 (읽기 전용) -----
            if method == "GET" and path == "/api/news":
                where, params = [], []
                if query.get("category"):
                    where.append("category=?"); params.append(query["category"])
                if query.get("q"):
                    where.append("(title LIKE ? OR body LIKE ?)")
                    like = f"%{query['q']}%"; params += [like, like]
                sql = "SELECT * FROM news"
                if where:
                    sql += " WHERE " + " AND ".join(where)
                sql += " ORDER BY pinned DESC, created_at DESC LIMIT 100"
                rows = c.execute(sql, params).fetchall()
                return self.send_json(200, {"ok": True, "news": [news_dict(r) for r in rows]})

            m = re.match(r"^/api/news/(\d+)$", path)
            if m and method == "GET":
                row = c.execute("SELECT * FROM news WHERE id=?", (int(m.group(1)),)).fetchone()
                if not row:
                    return self.error(404, "소식을 찾을 수 없습니다.")
                return self.send_json(200, {"ok": True, "news": news_dict(row)})

            # ----- 목록/상세 -----
            if method == "GET" and path == "/api/listings":
                user = self.current_user(c)
                kind = query.get("kind", "product")
                if kind not in ("product", "service"):
                    return self.error(400, "종류를 확인해 주세요.")
                where = ["l.kind=?", "l.hidden=0", "u.suspended=0"]
                params = [kind]
                if query.get("q"):
                    where.append("(l.title LIKE ? OR l.description LIKE ? OR l.category LIKE ?)")
                    like = f"%{query['q']}%"
                    params += [like, like, like]
                if query.get("category"):
                    where.append("l.category=?")
                    params.append(query["category"])
                if query.get("condition"):
                    if query["condition"] not in ("new", "used"):
                        return self.error(400, "새 상품 또는 중고를 선택해 주세요.")
                    where.append("COALESCE(l.condition,'used')=?")
                    params.append(query["condition"])
                if query.get("neighborhood"):
                    where.append("l.neighborhood=?")
                    params.append(query["neighborhood"])
                if user:
                    where.append("l.user_id NOT IN (SELECT blocked_id FROM blocks WHERE user_id=?)")
                    params.append(user["id"])
                rows = c.execute(
                    LISTING_SELECT + " WHERE " + " AND ".join(where) + " ORDER BY COALESCE(NULLIF(l.bumped_at,0), l.created_at) DESC LIMIT 200",
                    params,
                ).fetchall()
                return self.send_json(200, {"ok": True, "listings": [
                    listing_dict(c, r, user["id"] if user else None) for r in rows]})

            m = re.match(r"^/api/listings/(\d+)$", path)
            if m and method == "GET":
                user = self.current_user(c)
                row = c.execute(LISTING_SELECT + " WHERE l.id=?", (int(m.group(1)),)).fetchone()
                if not row or (row["hidden"] and not (user and (user["id"] == row["user_id"] or user["is_admin"]))):
                    return self.error(404, "글을 찾을 수 없습니다.")
                if not user or user["id"] != row["user_id"]:
                    c.execute("UPDATE listings SET view_count=COALESCE(view_count,0)+1 WHERE id=?", (row["id"],))
                if user:
                    c.execute("INSERT INTO recent_views(user_id,listing_id,viewed_at) VALUES(?,?,?) "
                              "ON CONFLICT(user_id,listing_id) DO UPDATE SET viewed_at=excluded.viewed_at",
                              (user["id"], row["id"], now()))
                row = c.execute(LISTING_SELECT + " WHERE l.id=?", (row["id"],)).fetchone()
                return self.send_json(200, {"ok": True, "listing": listing_dict(c, row, user["id"] if user else None)})

            # ----- 글 등록/수정/삭제 -----
            if method == "POST" and path == "/api/listings":
                user = self.require_user(c)
                if not user:
                    return
                data = self.read_json()
                kind = data.get("kind")
                if kind not in ("product", "service"):
                    return self.error(400, "상품 거래 또는 강사·서비스를 선택해 주세요.")
                condition = data.get("condition") or "used"
                if condition not in ("new", "used"):
                    return self.error(400, "새 상품 또는 중고를 선택해 주세요.")
                if kind == "service":
                    condition = "used"
                title = str(data.get("title", "")).strip()[:100]
                category = str(data.get("category", "")).strip()[:40]
                description = str(data.get("description", "")).strip()[:4000]
                neighborhood = str(data.get("neighborhood", "")).strip()[:30] or user["neighborhood"]
                try:
                    price = max(0, int(data.get("price") or 0))
                except (TypeError, ValueError):
                    return self.error(400, "가격은 숫자로 입력해 주세요.")
                if not title or not category:
                    return self.error(400, "제목과 카테고리를 입력해 주세요.")
                photo = self.save_photo(data.get("photo") or "")
                cur = c.execute(
                    "INSERT INTO listings(user_id,kind,condition,title,category,price,description,neighborhood,photo,created_at,updated_at)"
                    " VALUES(?,?,?,?,?,?,?,?,?,?,?)",
                    (user["id"], kind, condition, title, category, price, description, neighborhood, photo, now(), now()),
                )
                row = c.execute(LISTING_SELECT + " WHERE l.id=?", (cur.lastrowid,)).fetchone()
                return self.send_json(201, {"ok": True, "listing": listing_dict(c, row, user["id"])})

            if m and method in ("PUT", "DELETE"):
                user = self.require_user(c)
                if not user:
                    return
                row = c.execute("SELECT * FROM listings WHERE id=?", (int(m.group(1)),)).fetchone()
                if not row:
                    return self.error(404, "글을 찾을 수 없습니다.")
                if row["user_id"] != user["id"] and not user["is_admin"]:
                    return self.error(403, "본인 글만 수정·삭제할 수 있습니다.")
                if method == "DELETE":
                    c.execute("DELETE FROM listings WHERE id=?", (row["id"],))
                    return self.send_json(200, {"ok": True})
                data = self.read_json()
                title = str(data.get("title", row["title"])).strip()[:100] or row["title"]
                category = str(data.get("category", row["category"])).strip()[:40] or row["category"]
                description = str(data.get("description", row["description"])).strip()[:4000]
                neighborhood = str(data.get("neighborhood", row["neighborhood"])).strip()[:30]
                condition = data.get("condition", row["condition"] if "condition" in row.keys() else "used") or "used"
                if condition not in ("new", "used"):
                    return self.error(400, "새 상품 또는 중고를 선택해 주세요.")
                if row["kind"] == "service":
                    condition = "used"
                status = data.get("status", row["status"])
                if status not in ("open", "reserved", "done"):
                    status = row["status"]
                try:
                    price = max(0, int(data.get("price", row["price"]) or 0))
                except (TypeError, ValueError):
                    return self.error(400, "가격은 숫자로 입력해 주세요.")
                photo = row["photo"]
                if data.get("photo"):
                    photo = self.save_photo(data["photo"])
                c.execute(
                    "UPDATE listings SET title=?,category=?,price=?,description=?,neighborhood=?,photo=?,status=?,condition=?,updated_at=? WHERE id=?",
                    (title, category, price, description, neighborhood, photo, status, condition, now(), row["id"]),
                )
                row2 = c.execute(LISTING_SELECT + " WHERE l.id=?", (row["id"],)).fetchone()
                return self.send_json(200, {"ok": True, "listing": listing_dict(c, row2, user["id"])})

            # ----- 찜 -----
            m = re.match(r"^/api/listings/(\d+)/favorite$", path)
            if m and method == "POST":
                user = self.require_user(c)
                if not user:
                    return
                lid = int(m.group(1))
                if not c.execute("SELECT 1 FROM listings WHERE id=?", (lid,)).fetchone():
                    return self.error(404, "글을 찾을 수 없습니다.")
                exists = c.execute("SELECT 1 FROM favorites WHERE user_id=? AND listing_id=?",
                                   (user["id"], lid)).fetchone()
                if exists:
                    c.execute("DELETE FROM favorites WHERE user_id=? AND listing_id=?", (user["id"], lid))
                    return self.send_json(200, {"ok": True, "favorite": False})
                c.execute("INSERT INTO favorites(user_id,listing_id) VALUES(?,?)", (user["id"], lid))
                return self.send_json(200, {"ok": True, "favorite": True})

            # ----- 채팅/상담 문의 -----
            m = re.match(r"^/api/listings/(\d+)/chat$", path)
            if m and method == "POST":
                user = self.require_user(c)
                if not user:
                    return
                row = c.execute("SELECT * FROM listings WHERE id=? AND hidden=0", (int(m.group(1)),)).fetchone()
                if not row:
                    return self.error(404, "글을 찾을 수 없습니다.")
                if row["user_id"] == user["id"]:
                    return self.error(400, "내 글에는 채팅을 시작할 수 없습니다.")
                data = self.read_json()
                chat = c.execute("SELECT * FROM chats WHERE listing_id=? AND buyer_id=?",
                                 (row["id"], user["id"])).fetchone()
                if not chat:
                    kind = "inquiry" if row["kind"] == "service" else "chat"
                    cur = c.execute(
                        "INSERT INTO chats(listing_id,buyer_id,seller_id,kind,created_at) VALUES(?,?,?,?,?)",
                        (row["id"], user["id"], row["user_id"], kind, now()),
                    )
                    chat = c.execute("SELECT * FROM chats WHERE id=?", (cur.lastrowid,)).fetchone()
                body = str(data.get("message", "")).strip()[:2000]
                if body:
                    c.execute("INSERT INTO messages(chat_id,sender_id,body,created_at) VALUES(?,?,?,?)",
                              (chat["id"], user["id"], body, now()))
                return self.send_json(200, {"ok": True, "chat_id": chat["id"]})

            if method == "GET" and path == "/api/chats":
                user = self.require_user(c)
                if not user:
                    return
                rows = c.execute(
                    """
                    SELECT ch.id, ch.kind, ch.created_at, l.title AS listing_title, l.kind AS listing_kind,
                           l.photo, bu.nickname AS buyer_nickname, su.nickname AS seller_nickname,
                           ch.buyer_id, ch.seller_id,
                           (SELECT body FROM messages WHERE chat_id=ch.id ORDER BY id DESC LIMIT 1) AS last_message,
                           (SELECT MAX(created_at) FROM messages WHERE chat_id=ch.id) AS last_at
                    FROM chats ch
                    JOIN listings l ON l.id=ch.listing_id
                    JOIN users bu ON bu.id=ch.buyer_id
                    JOIN users su ON su.id=ch.seller_id
                    WHERE ch.buyer_id=? OR ch.seller_id=?
                    ORDER BY COALESCE(last_at, ch.created_at) DESC
                    """,
                    (user["id"], user["id"]),
                ).fetchall()
                chats = []
                for r in rows:
                    other = r["seller_nickname"] if r["buyer_id"] == user["id"] else r["buyer_nickname"]
                    chats.append({
                        "id": r["id"], "kind": r["kind"], "listing_title": r["listing_title"],
                        "listing_kind": r["listing_kind"], "photo": r["photo"], "other_nickname": other,
                        "last_message": r["last_message"] or "", "last_at": r["last_at"] or r["created_at"],
                    })
                return self.send_json(200, {"ok": True, "chats": chats})

            m = re.match(r"^/api/chats/(\d+)/messages$", path)
            if m and method in ("GET", "POST"):
                user = self.require_user(c)
                if not user:
                    return
                chat = c.execute(
                    "SELECT ch.*, l.title AS listing_title FROM chats ch JOIN listings l ON l.id=ch.listing_id WHERE ch.id=?",
                    (int(m.group(1)),),
                ).fetchone()
                if not chat or user["id"] not in (chat["buyer_id"], chat["seller_id"]):
                    return self.error(404, "채팅을 찾을 수 없습니다.")
                if method == "POST":
                    data = self.read_json()
                    body = str(data.get("body", "")).strip()[:2000]
                    if not body:
                        return self.error(400, "메시지를 입력해 주세요.")
                    # 차단 관계면 전송 불가
                    other = chat["seller_id"] if user["id"] == chat["buyer_id"] else chat["buyer_id"]
                    if c.execute("SELECT 1 FROM blocks WHERE user_id=? AND blocked_id=?",
                                 (other, user["id"])).fetchone():
                        return self.error(403, "상대방이 차단해 메시지를 보낼 수 없습니다.")
                    cur = c.execute("INSERT INTO messages(chat_id,sender_id,body,created_at) VALUES(?,?,?,?)",
                                    (chat["id"], user["id"], body, now()))
                    return self.send_json(201, {"ok": True, "message": {
                        "id": cur.lastrowid, "sender_id": user["id"], "body": body, "created_at": now()}})
                after = int(query.get("after") or 0)
                rows = c.execute(
                    "SELECT m.*, u.nickname FROM messages m JOIN users u ON u.id=m.sender_id "
                    "WHERE m.chat_id=? AND m.id>? ORDER BY m.id ASC LIMIT 300",
                    (chat["id"], after),
                ).fetchall()
                return self.send_json(200, {"ok": True, "listing_title": chat["listing_title"], "messages": [
                    {"id": r["id"], "sender_id": r["sender_id"], "nickname": r["nickname"],
                     "body": r["body"], "created_at": r["created_at"]} for r in rows]})

            # ----- 신고/차단 -----
            if method == "POST" and path == "/api/reports":
                user = self.require_user(c)
                if not user:
                    return
                data = self.read_json()
                target_type = data.get("target_type")
                reason = str(data.get("reason", "")).strip()[:500]
                try:
                    target_id = int(data.get("target_id"))
                except (TypeError, ValueError):
                    return self.error(400, "신고 대상을 확인해 주세요.")
                if target_type not in ("listing", "user") or not reason:
                    return self.error(400, "신고 사유를 입력해 주세요.")
                table = "listings" if target_type == "listing" else "users"
                if not c.execute(f"SELECT 1 FROM {table} WHERE id=?", (target_id,)).fetchone():
                    return self.error(404, "신고 대상을 찾을 수 없습니다.")
                c.execute("INSERT INTO reports(reporter_id,target_type,target_id,reason,created_at) VALUES(?,?,?,?,?)",
                          (user["id"], target_type, target_id, reason, now()))
                return self.send_json(201, {"ok": True})

            if method == "POST" and path == "/api/blocks":
                user = self.require_user(c)
                if not user:
                    return
                data = self.read_json()
                try:
                    blocked_id = int(data.get("user_id"))
                except (TypeError, ValueError):
                    return self.error(400, "차단할 사용자를 확인해 주세요.")
                if blocked_id == user["id"]:
                    return self.error(400, "자기 자신은 차단할 수 없습니다.")
                exists = c.execute("SELECT 1 FROM blocks WHERE user_id=? AND blocked_id=?",
                                   (user["id"], blocked_id)).fetchone()
                if exists:
                    c.execute("DELETE FROM blocks WHERE user_id=? AND blocked_id=?", (user["id"], blocked_id))
                    return self.send_json(200, {"ok": True, "blocked": False})
                c.execute("INSERT INTO blocks(user_id,blocked_id) VALUES(?,?)", (user["id"], blocked_id))
                return self.send_json(200, {"ok": True, "blocked": True})

            # ----- 내 정보 -----
            if method == "GET" and path == "/api/my":
                user = self.require_user(c)
                if not user:
                    return
                mine = c.execute(LISTING_SELECT + " WHERE l.user_id=? ORDER BY l.created_at DESC",
                                 (user["id"],)).fetchall()
                favs = c.execute(
                    LISTING_SELECT + " JOIN favorites f ON f.listing_id=l.id WHERE f.user_id=? AND l.hidden=0"
                    " ORDER BY l.created_at DESC", (user["id"],)).fetchall()
                blocks = c.execute(
                    "SELECT u.id, u.nickname FROM blocks b JOIN users u ON u.id=b.blocked_id WHERE b.user_id=?",
                    (user["id"],)).fetchall()
                recent = c.execute(
                    LISTING_SELECT + " JOIN recent_views rv ON rv.listing_id=l.id WHERE rv.user_id=? AND l.hidden=0"
                    " ORDER BY rv.viewed_at DESC LIMIT 12", (user["id"],)).fetchall()
                kws = c.execute("SELECT keyword FROM keyword_alerts WHERE user_id=? ORDER BY created_at",
                                (user["id"],)).fetchall()
                return self.send_json(200, {
                    "ok": True, "user": public_user(user), "seller": seller_stats(c, user["id"]),
                    "my_listings": [listing_dict(c, r, user["id"]) for r in mine],
                    "favorites": [listing_dict(c, r, user["id"]) for r in favs],
                    "recent": [listing_dict(c, r, user["id"]) for r in recent],
                    "keywords": [r["keyword"] for r in kws],
                    "blocks": [{"id": r["id"], "nickname": r["nickname"]} for r in blocks],
                })


            # ----- 끌올 -----
            m = re.match(r"^/api/listings/(\d+)/bump$", path)
            if m and method == "POST":
                user = self.require_user(c)
                if not user:
                    return
                row = c.execute("SELECT * FROM listings WHERE id=?", (int(m.group(1)),)).fetchone()
                if not row:
                    return self.error(404, "글을 찾을 수 없습니다.")
                if row["user_id"] != user["id"]:
                    return self.error(403, "내 글만 끌어올릴 수 있습니다.")
                if row["status"] == "done":
                    return self.error(400, "거래완료된 글은 끌어올릴 수 없습니다.")
                last = max(row["bumped_at"] or 0, row["created_at"])
                if now() - last < 3600:
                    return self.error(429, "끌어올리기는 1시간에 한 번 할 수 있습니다.")
                c.execute("UPDATE listings SET bumped_at=?, updated_at=? WHERE id=?", (now(), now(), row["id"]))
                return self.send_json(200, {"ok": True, "bumped_at": now()})

            # ----- 가격 제안 (채팅으로 전달, 안전결제 준비 중) -----
            m = re.match(r"^/api/listings/(\d+)/offer$", path)
            if m and method == "POST":
                user = self.require_user(c)
                if not user:
                    return
                row = c.execute("SELECT * FROM listings WHERE id=? AND hidden=0", (int(m.group(1)),)).fetchone()
                if not row:
                    return self.error(404, "글을 찾을 수 없습니다.")
                if row["user_id"] == user["id"]:
                    return self.error(400, "내 글에는 가격을 제안할 수 없습니다.")
                data = self.read_json()
                try:
                    offer = int(data.get("price") or 0)
                except (TypeError, ValueError):
                    return self.error(400, "제안 가격은 숫자로 입력해 주세요.")
                if offer <= 0:
                    return self.error(400, "제안 가격을 입력해 주세요.")
                chat = c.execute("SELECT * FROM chats WHERE listing_id=? AND buyer_id=?",
                                 (row["id"], user["id"])).fetchone()
                if not chat:
                    cur = c.execute("INSERT INTO chats(listing_id,buyer_id,seller_id,kind,created_at) VALUES(?,?,?,?,?)",
                                    (row["id"], user["id"], row["user_id"], "chat", now()))
                    chat = c.execute("SELECT * FROM chats WHERE id=?", (cur.lastrowid,)).fetchone()
                body = f"가격 제안: {offer:,}원에 거래 가능할까요?"
                extra = str(data.get("message", "")).strip()[:500]
                if extra:
                    body += " " + extra
                c.execute("INSERT INTO messages(chat_id,sender_id,body,created_at) VALUES(?,?,?,?)",
                          (chat["id"], user["id"], body, now()))
                return self.send_json(200, {"ok": True, "chat_id": chat["id"]})

            # ----- 거래 후기 (실제 채팅한 상대만) -----
            m = re.match(r"^/api/listings/(\d+)/review$", path)
            if m and method == "POST":
                user = self.require_user(c)
                if not user:
                    return
                row = c.execute("SELECT * FROM listings WHERE id=?", (int(m.group(1)),)).fetchone()
                if not row:
                    return self.error(404, "글을 찾을 수 없습니다.")
                if row["user_id"] == user["id"]:
                    return self.error(400, "내 글에는 후기를 남길 수 없습니다.")
                if not c.execute("SELECT 1 FROM chats WHERE listing_id=? AND buyer_id=?",
                                 (row["id"], user["id"])).fetchone():
                    return self.error(403, "이 글과 채팅한 분만 후기를 남길 수 있습니다.")
                data = self.read_json()
                try:
                    rating = int(data.get("rating") or 0)
                except (TypeError, ValueError):
                    return self.error(400, "별점을 선택해 주세요.")
                if rating < 1 or rating > 5:
                    return self.error(400, "별점은 1점부터 5점까지 선택해 주세요.")
                body = str(data.get("body", "")).strip()[:500]
                c.execute("INSERT INTO reviews(listing_id,reviewer_id,seller_id,rating,body,created_at) VALUES(?,?,?,?,?,?) "
                          "ON CONFLICT(listing_id,reviewer_id) DO UPDATE SET rating=excluded.rating, body=excluded.body, created_at=excluded.created_at",
                          (row["id"], user["id"], row["user_id"], rating, body, now()))
                return self.send_json(201, {"ok": True, "seller": seller_stats(c, row["user_id"])})

            # ----- 판매자 프로필 -----
            m = re.match(r"^/api/users/(\d+)$", path)
            if m and method == "GET":
                user = self.current_user(c)
                seller = c.execute("SELECT * FROM users WHERE id=? AND suspended=0", (int(m.group(1)),)).fetchone()
                if not seller:
                    return self.error(404, "사용자를 찾을 수 없습니다.")
                rows = c.execute(LISTING_SELECT + " WHERE l.user_id=? AND l.hidden=0 "
                                 "ORDER BY COALESCE(NULLIF(l.bumped_at,0), l.created_at) DESC LIMIT 50",
                                 (seller["id"],)).fetchall()
                revs = c.execute("SELECT r.*, u.nickname AS reviewer_nickname, l.title AS listing_title "
                                 "FROM reviews r JOIN users u ON u.id=r.reviewer_id JOIN listings l ON l.id=r.listing_id "
                                 "WHERE r.seller_id=? ORDER BY r.created_at DESC LIMIT 50", (seller["id"],)).fetchall()
                return self.send_json(200, {"ok": True,
                    "seller": {"id": seller["id"], "nickname": seller["nickname"],
                               "neighborhood": seller["neighborhood"],
                               "neighborhood_verified": bool(seller["neighborhood_verified"]) if "neighborhood_verified" in seller.keys() else False,
                               "joined_at": seller["created_at"], **seller_stats(c, seller["id"])},
                    "listings": [listing_dict(c, r, user["id"] if user else None) for r in rows],
                    "reviews": [{"id": r["id"], "rating": r["rating"], "body": r["body"],
                                 "reviewer_nickname": r["reviewer_nickname"], "listing_title": r["listing_title"],
                                 "created_at": r["created_at"]} for r in revs]})

            # ----- 관심 키워드 알림 -----
            if path == "/api/keywords" and method in ("GET", "POST", "DELETE"):
                user = self.require_user(c)
                if not user:
                    return
                if method == "POST":
                    data = self.read_json()
                    keyword = str(data.get("keyword", "")).strip()[:30]
                    if not keyword:
                        return self.error(400, "키워드를 입력해 주세요.")
                    count = c.execute("SELECT COUNT(*) n FROM keyword_alerts WHERE user_id=?", (user["id"],)).fetchone()["n"]
                    if count >= 10:
                        return self.error(400, "관심 키워드는 10개까지 등록할 수 있습니다.")
                    c.execute("INSERT OR IGNORE INTO keyword_alerts(user_id,keyword,created_at) VALUES(?,?,?)",
                              (user["id"], keyword, now()))
                if method == "DELETE":
                    data = self.read_json()
                    c.execute("DELETE FROM keyword_alerts WHERE user_id=? AND keyword=?",
                              (user["id"], str(data.get("keyword", "")).strip()))
                rows = c.execute("SELECT keyword FROM keyword_alerts WHERE user_id=? ORDER BY created_at", (user["id"],)).fetchall()
                out = []
                for r in rows:
                    like = f"%{r['keyword']}%"
                    n = c.execute("SELECT COUNT(*) n FROM listings WHERE hidden=0 AND user_id!=? AND (title LIKE ? OR description LIKE ?)",
                                  (user["id"], like, like)).fetchone()["n"]
                    out.append({"keyword": r["keyword"], "match_count": n})
                return self.send_json(200, {"ok": True, "keywords": out})

            # ----- 관리자 -----
            if path.startswith("/api/admin/"):
                user = self.require_user(c)
                if not user:
                    return
                if not user["is_admin"]:
                    return self.error(403, "관리자만 사용할 수 있습니다.")
                if method == "GET" and path == "/api/admin/reports":
                    rows = c.execute(
                        "SELECT r.*, u.nickname AS reporter_nickname FROM reports r "
                        "JOIN users u ON u.id=r.reporter_id ORDER BY r.created_at DESC LIMIT 200"
                    ).fetchall()
                    out = []
                    for r in rows:
                        label = ""
                        if r["target_type"] == "listing":
                            t = c.execute("SELECT title, hidden FROM listings WHERE id=?", (r["target_id"],)).fetchone()
                            label = t["title"] if t else "(삭제된 글)"
                        else:
                            t = c.execute("SELECT nickname, suspended FROM users WHERE id=?", (r["target_id"],)).fetchone()
                            label = t["nickname"] if t else "(삭제된 회원)"
                        out.append({"id": r["id"], "target_type": r["target_type"], "target_id": r["target_id"],
                                    "target_label": label, "reason": r["reason"], "status": r["status"],
                                    "reporter_nickname": r["reporter_nickname"], "created_at": r["created_at"]})
                    listings = c.execute(LISTING_SELECT + " ORDER BY l.created_at DESC LIMIT 100").fetchall()
                    users = c.execute("SELECT id,email,nickname,suspended,is_admin FROM users ORDER BY id").fetchall()
                    return self.send_json(200, {"ok": True, "reports": out,
                        "listings": [listing_dict(c, r, user["id"]) for r in listings],
                        "users": [{"id": u["id"], "email": u["email"], "nickname": u["nickname"],
                                   "suspended": bool(u["suspended"]), "is_admin": bool(u["is_admin"])} for u in users]})
                m = re.match(r"^/api/admin/listings/(\d+)/hide$", path)
                if m and method == "POST":
                    data = self.read_json()
                    c.execute("UPDATE listings SET hidden=? WHERE id=?",
                              (1 if data.get("hidden") else 0, int(m.group(1))))
                    return self.send_json(200, {"ok": True})
                m = re.match(r"^/api/admin/users/(\d+)/suspend$", path)
                if m and method == "POST":
                    data = self.read_json()
                    target = c.execute("SELECT * FROM users WHERE id=?", (int(m.group(1)),)).fetchone()
                    if not target:
                        return self.error(404, "회원을 찾을 수 없습니다.")
                    if target["is_admin"]:
                        return self.error(400, "관리자 계정은 정지할 수 없습니다.")
                    c.execute("UPDATE users SET suspended=? WHERE id=?",
                              (1 if data.get("suspended") else 0, target["id"]))
                    if data.get("suspended"):
                        c.execute("DELETE FROM sessions WHERE user_id=?", (target["id"],))
                    return self.send_json(200, {"ok": True})
                if method == "POST" and path == "/api/admin/news":
                    data = self.read_json()
                    category = str(data.get("category", "")).strip()[:40]
                    title = str(data.get("title", "")).strip()[:120]
                    body = str(data.get("body", "")).strip()[:6000]
                    event_date = str(data.get("event_date", "")).strip()[:40]
                    if category not in NEWS_CATEGORIES:
                        return self.error(400, "소식 종류를 선택해 주세요.")
                    if not title:
                        return self.error(400, "소식 제목을 입력해 주세요.")
                    cur = c.execute(
                        "INSERT INTO news(author_id,category,title,body,event_date,pinned,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)",
                        (user["id"], category, title, body, event_date, 1 if data.get("pinned") else 0, now(), now()))
                    row = c.execute("SELECT * FROM news WHERE id=?", (cur.lastrowid,)).fetchone()
                    return self.send_json(201, {"ok": True, "news": news_dict(row)})
                m = re.match(r"^/api/admin/news/(\d+)$", path)
                if m and method in ("PUT", "DELETE"):
                    row = c.execute("SELECT * FROM news WHERE id=?", (int(m.group(1)),)).fetchone()
                    if not row:
                        return self.error(404, "소식을 찾을 수 없습니다.")
                    if method == "DELETE":
                        c.execute("DELETE FROM news WHERE id=?", (row["id"],))
                        return self.send_json(200, {"ok": True})
                    data = self.read_json()
                    category = str(data.get("category", row["category"])).strip()[:40]
                    if category not in NEWS_CATEGORIES:
                        return self.error(400, "소식 종류를 선택해 주세요.")
                    title = str(data.get("title", row["title"])).strip()[:120] or row["title"]
                    body = str(data.get("body", row["body"])).strip()[:6000]
                    event_date = str(data.get("event_date", row["event_date"])).strip()[:40]
                    pinned = 1 if data.get("pinned", row["pinned"]) else 0
                    c.execute("UPDATE news SET category=?,title=?,body=?,event_date=?,pinned=?,updated_at=? WHERE id=?",
                              (category, title, body, event_date, pinned, now(), row["id"]))
                    row = c.execute("SELECT * FROM news WHERE id=?", (row["id"],)).fetchone()
                    return self.send_json(200, {"ok": True, "news": news_dict(row)})
                m = re.match(r"^/api/admin/reports/(\d+)/resolve$", path)
                if m and method == "POST":
                    c.execute("UPDATE reports SET status='done' WHERE id=?", (int(m.group(1)),))
                    return self.send_json(200, {"ok": True})

            return self.error(404, "요청한 기능을 찾을 수 없습니다.")

    def serve_static(self, path):
        if path == "/":
            path = "/index.html"
        if path.startswith("/uploads/"):
            name = Path(path).name
            target = UPLOAD_DIR / name
            if not target.is_file():
                return self.error(404, "사진을 찾을 수 없습니다.")
            data = target.read_bytes()
            ctype = {".jpg": "image/jpeg", ".png": "image/png", ".webp": "image/webp"}.get(target.suffix, "application/octet-stream")
        else:
            target = (PUBLIC / path.lstrip("/")).resolve()
            if PUBLIC.resolve() not in target.parents and target != PUBLIC.resolve():
                return self.error(404, "페이지를 찾을 수 없습니다.")
            if not target.is_file():
                target = PUBLIC / "index.html"
            data = target.read_bytes()
            ctype = {".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
                     ".js": "application/javascript; charset=utf-8"}.get(target.suffix, "application/octet-stream")
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(data)


def main():
    init_db()
    host = os.environ.get("HOST", "127.0.0.1")
    port = int(os.environ.get("PORT", "8080"))
    server = ThreadingHTTPServer((host, port), Handler)
    print(f"동네마켓 서버 실행 중: http://{host}:{port}  (종료: Ctrl+C)")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
