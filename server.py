#!/usr/bin/env python3
"""
FINTRIX — Authenticated Real-Time Multi-Device Sync Server & SQLite Database
Zero external Python dependencies (uses stdlib sqlite3, hashlib, hmac, secrets, http.server).

Features:
- Persistent SQLite database (fintrix.db, WAL mode) storing users, sessions,
  settings, transactions, 24h wishlist holds, equity holdings, trades, and live stocks.
- Salted PBKDF2-SHA256 password hashing & bearer/cookie session auth.
- Per-user isolated real-time SSE streams so logging into the same FINTRIX account
  from any device (local or deployed online via PORT) auto-syncs all data live.
- 2-second simulated live stock market ticker broadcast to all signed-in sessions.

Run locally: python3 server.py --host 0.0.0.0 --port 8000
Deploy:      python3 server.py --host 0.0.0.0 --port $PORT
"""
import argparse
import hashlib
import hmac
import json
import os
import queue
import random
import secrets
import socket
import sqlite3
import threading
import time
from http.cookies import SimpleCookie
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DB_PATH = os.environ.get('FINTRIX_DB_PATH', os.path.join(BASE_DIR, 'fintrix.db'))

SIMULATED_BANK_EVENTS = [
    {'name': 'Swiggy Instamart Auto-Debit', 'amount': 345, 'category': 'Groceries'},
    {'name': 'Namma Metro Smart Card', 'amount': 150, 'category': 'Transport'},
    {'name': 'Spotify Premium (UPI)', 'amount': 119, 'category': 'Electronics'},
    {'name': 'Third Wave Coffee UPI', 'amount': 260, 'category': 'Dining & Cafes'},
    {'name': 'Rapido Auto — Indiranagar', 'amount': 95, 'category': 'Transport'},
    {'name': 'Zara Online Refund', 'amount': -850, 'category': 'Style & Apparel'},
]

DEFAULT_STOCK_SEEDS = [
    ('RELIANCE', 'Reliance Industries', 'NSE', 2945.50, 12, 2870.00, 0.0065),
    ('TCS', 'Tata Consultancy', 'NSE', 4118.20, 6, 3985.00, 0.006),
    ('INFY', 'Infosys Ltd', 'NSE', 1842.75, 18, 1790.00, 0.0075),
    ('HDFCBANK', 'HDFC Bank', 'NSE', 1712.40, 20, 1680.00, 0.0055),
    ('TATAMOTORS', 'Tata Motors', 'NSE', 948.60, 25, 962.00, 0.0095),
    ('ZOMATO', 'Zomato Ltd', 'NSE', 268.30, 80, 241.00, 0.012),
]

SESSION_TTL_MS = 30 * 24 * 3600 * 1000  # 30 days
SERVER_PORT = 8000
LOCK = threading.RLock()
# Subscribers: list of (user_id, queue)
SUBSCRIBERS = set()


def now_ms():
    return int(time.time() * 1000)


def fmt_time():
    return time.strftime('%I:%M %p').lstrip('0')


def get_lan_ip():
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(('10.255.255.255', 1))
        ip = s.getsockname()[0]
    except Exception:
        ip = '127.0.0.1'
    finally:
        s.close()
    return ip


def hash_password(password, salt=None):
    if salt is None:
        salt = secrets.token_hex(16)
    dk = hashlib.pbkdf2_hmac('sha256', password.encode('utf-8'), salt.encode('utf-8'), 120_000)
    return f"{salt}${dk.hex()}"


def verify_password(password, stored):
    try:
        salt, expected = stored.split('$', 1)
        computed = hashlib.pbkdf2_hmac('sha256', password.encode('utf-8'), salt.encode('utf-8'), 120_000).hex()
        return hmac.compare_digest(computed, expected)
    except Exception:
        return False


def make_seed_history(base_price, volatility=0.008, points=40):
    hist = []
    p = base_price * (1 - random.uniform(-0.015, 0.015))
    for _ in range(points):
        p = max(10.0, p * (1 + random.uniform(-volatility, volatility)))
        hist.append(round(p, 2))
    return hist


def connect_db():
    conn = sqlite3.connect(DB_PATH, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute('PRAGMA journal_mode=WAL;')
    conn.execute('PRAGMA foreign_keys=ON;')
    return conn


DB = connect_db()


def init_db():
    with LOCK:
        DB.executescript('''
            CREATE TABLE IF NOT EXISTS users (
                id TEXT PRIMARY KEY,
                email TEXT UNIQUE NOT NULL,
                display_name TEXT NOT NULL,
                password_hash TEXT NOT NULL,
                created_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS sessions (
                token TEXT PRIMARY KEY,
                user_id TEXT NOT NULL,
                created_at INTEGER NOT NULL,
                expires_at INTEGER NOT NULL,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS user_settings (
                user_id TEXT PRIMARY KEY,
                environment TEXT NOT NULL DEFAULT 'mall',
                mall_allowance REAL NOT NULL DEFAULT 20000,
                monthly_income REAL NOT NULL DEFAULT 65000,
                savings_goal REAL NOT NULL DEFAULT 25000,
                current_day INTEGER NOT NULL DEFAULT 14,
                bank_name TEXT NOT NULL DEFAULT 'HDFC Bank (Simulated Feed)',
                account_mask TEXT NOT NULL DEFAULT '•••• 4821',
                interval_hours REAL NOT NULL DEFAULT 3,
                last_synced_at INTEGER NOT NULL,
                next_sync_at INTEGER,
                synced_account_balance REAL NOT NULL DEFAULT 48250,
                sync_count INTEGER NOT NULL DEFAULT 4,
                event_cursor INTEGER NOT NULL DEFAULT 0,
                baseline_json TEXT NOT NULL,
                version INTEGER NOT NULL DEFAULT 1,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS transactions (
                id TEXT PRIMARY KEY,
                user_id TEXT NOT NULL,
                name TEXT NOT NULL,
                amount REAL NOT NULL,
                category TEXT NOT NULL,
                time_label TEXT NOT NULL,
                timestamp INTEGER NOT NULL,
                source TEXT NOT NULL,
                sync_status TEXT NOT NULL,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            );
            CREATE INDEX IF NOT EXISTS idx_tx_user_ts ON transactions(user_id, timestamp DESC);

            CREATE TABLE IF NOT EXISTS wishlist (
                id TEXT PRIMARY KEY,
                user_id TEXT NOT NULL,
                title TEXT NOT NULL,
                price REAL NOT NULL,
                category TEXT NOT NULL,
                source TEXT NOT NULL,
                added_at INTEGER NOT NULL,
                expires_at INTEGER NOT NULL,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS stocks (
                symbol TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                exchange TEXT NOT NULL,
                price REAL NOT NULL,
                open_price REAL NOT NULL,
                prev_price REAL NOT NULL,
                volatility REAL NOT NULL,
                history_json TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS holdings (
                user_id TEXT NOT NULL,
                symbol TEXT NOT NULL,
                shares INTEGER NOT NULL,
                avg_buy REAL NOT NULL,
                PRIMARY KEY (user_id, symbol),
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
                FOREIGN KEY (symbol) REFERENCES stocks(symbol) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS trades (
                id TEXT PRIMARY KEY,
                user_id TEXT NOT NULL,
                symbol TEXT NOT NULL,
                side TEXT NOT NULL,
                shares INTEGER NOT NULL,
                price REAL NOT NULL,
                total REAL NOT NULL,
                time_label TEXT NOT NULL,
                timestamp INTEGER NOT NULL,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            );
            CREATE INDEX IF NOT EXISTS idx_trades_user_ts ON trades(user_id, timestamp DESC);
        ''')

        # Seed global live market stocks if empty
        existing_stocks = DB.execute('SELECT COUNT(*) AS c FROM stocks').fetchone()['c']
        if existing_stocks == 0:
            for sym, name, ex, price, _qty, _avg, vol in DEFAULT_STOCK_SEEDS:
                hist = make_seed_history(price, vol, 40)
                cur = hist[-1]
                open_p = round(cur * (1 - random.uniform(-0.012, 0.012)), 2)
                DB.execute(
                    'INSERT INTO stocks (symbol, name, exchange, price, open_price, prev_price, volatility, history_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
                    (sym, name, ex, cur, open_p, hist[-2], vol, json.dumps(hist))
                )

        # Ensure a ready-to-try demo account exists
        demo = DB.execute('SELECT id FROM users WHERE email = ?', ('demo@fintrix.app',)).fetchone()
        if not demo:
            create_user_record('demo@fintrix.app', 'Demo Investor', 'fintrix123')
        DB.commit()


def seed_user_data(user_id):
    t = now_ms()
    baseline = {'Apparel': 2210, 'Tech': 6800, 'Dining': 3020, 'Groceries': 290, 'Transport': 1980}
    DB.execute('DELETE FROM transactions WHERE user_id = ?', (user_id,))
    DB.execute('DELETE FROM wishlist WHERE user_id = ?', (user_id,))
    DB.execute('DELETE FROM holdings WHERE user_id = ?', (user_id,))
    DB.execute('DELETE FROM trades WHERE user_id = ?', (user_id,))
    DB.execute('DELETE FROM user_settings WHERE user_id = ?', (user_id,))

    DB.execute('''
        INSERT INTO user_settings (
            user_id, environment, mall_allowance, monthly_income, savings_goal, current_day,
            bank_name, account_mask, interval_hours, last_synced_at, next_sync_at,
            synced_account_balance, sync_count, event_cursor, baseline_json, version
        ) VALUES (?, 'mall', 20000, 65000, 25000, 14, 'HDFC Bank (Simulated Feed)', '•••• 4821',
                  3, ?, ?, 48250, 4, 0, ?, 1)
    ''', (user_id, t - 42 * 60 * 1000, t + (3 * 3600 - 42 * 60) * 1000, json.dumps(baseline)))

    seed_txs = [
        (f'tx-{user_id}-1', 'Nature’s Basket Gourmet', 4810, 'Groceries', '12:50 PM', t - 35 * 60 * 1000, 'mall', 'synced'),
        (f'tx-{user_id}-2', 'Uniqlo Supima Tee', 1990, 'Style & Apparel', '12:15 PM', t - 70 * 60 * 1000, 'mall', 'synced'),
        (f'tx-{user_id}-3', 'Uber Premier — Mall', 420, 'Transport', '11:45 AM', t - 100 * 60 * 1000, 'mall', 'synced'),
        (f'tx-{user_id}-4', 'Blue Tokai Cortado', 280, 'Dining & Cafes', '11:10 AM', t - 135 * 60 * 1000, 'mall', 'synced'),
    ]
    for row in seed_txs:
        DB.execute(
            'INSERT INTO transactions (id, user_id, name, amount, category, time_label, timestamp, source, sync_status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
            (row[0], user_id, row[1], row[2], row[3], row[4], row[5], row[6], row[7])
        )

    for sym, _name, _ex, _price, qty, avg, _vol in DEFAULT_STOCK_SEEDS:
        DB.execute('INSERT INTO holdings (user_id, symbol, shares, avg_buy) VALUES (?, ?, ?, ?)', (user_id, sym, qty, avg))

    seed_trades = [
        (f'tr-{user_id}-1', 'RELIANCE', 'BUY', 2, 2912.40, 5824.80, '11:05 AM', t - 140 * 60 * 1000),
        (f'tr-{user_id}-2', 'ZOMATO', 'BUY', 30, 259.80, 7794.00, '10:30 AM', t - 175 * 60 * 1000),
        (f'tr-{user_id}-3', 'TATAMOTORS', 'SELL', 5, 954.10, 4770.50, '09:42 AM', t - 220 * 60 * 1000),
    ]
    for row in seed_trades:
        DB.execute(
            'INSERT INTO trades (id, user_id, symbol, side, shares, price, total, time_label, timestamp) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
            (row[0], user_id, row[1], row[2], row[3], row[4], row[5], row[6], row[7])
        )


def create_user_record(email, display_name, password):
    uid = f"u-{secrets.token_hex(8)}"
    DB.execute(
        'INSERT INTO users (id, email, display_name, password_hash, created_at) VALUES (?, ?, ?, ?, ?)',
        (uid, email.strip().lower(), display_name.strip()[:40], hash_password(password), now_ms())
    )
    seed_user_data(uid)
    DB.commit()
    return {'id': uid, 'email': email.strip().lower(), 'displayName': display_name.strip()[:40]}


def create_session(user_id):
    tok = secrets.token_urlsafe(32)
    t = now_ms()
    DB.execute(
        'INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)',
        (tok, user_id, t, t + SESSION_TTL_MS)
    )
    DB.commit()
    return tok


def get_user_by_token(token):
    if not token:
        return None
    with LOCK:
        row = DB.execute('''
            SELECT u.id, u.email, u.display_name, s.expires_at
            FROM sessions s JOIN users u ON u.id = s.user_id
            WHERE s.token = ?
        ''', (token,)).fetchone()
        if not row:
            return None
        if row['expires_at'] < now_ms():
            DB.execute('DELETE FROM sessions WHERE token = ?', (token,))
            DB.commit()
            return None
        return {'id': row['id'], 'email': row['email'], 'displayName': row['display_name']}


def bump_version(user_id):
    DB.execute('UPDATE user_settings SET version = version + 1 WHERE user_id = ?', (user_id,))


def build_user_state(user_id):
    with LOCK:
        u = DB.execute('SELECT id, email, display_name FROM users WHERE id = ?', (user_id,)).fetchone()
        st = DB.execute('SELECT * FROM user_settings WHERE user_id = ?', (user_id,)).fetchone()
        if not u or not st:
            return None

        txs = DB.execute('SELECT * FROM transactions WHERE user_id = ? ORDER BY timestamp DESC LIMIT 120', (user_id,)).fetchall()
        wls = DB.execute('SELECT * FROM wishlist WHERE user_id = ? ORDER BY added_at DESC', (user_id,)).fetchall()
        trs = DB.execute('SELECT * FROM trades WHERE user_id = ? ORDER BY timestamp DESC LIMIT 60', (user_id,)).fetchall()
        stock_rows = DB.execute('''
            SELECT s.symbol, s.name, s.exchange, s.price, s.open_price, s.prev_price, s.volatility, s.history_json,
                   COALESCE(h.shares, 0) AS shares, COALESCE(h.avg_buy, s.price) AS avg_buy
            FROM stocks s
            LEFT JOIN holdings h ON h.symbol = s.symbol AND h.user_id = ?
            ORDER BY s.symbol ASC
        ''', (user_id,)).fetchall()

        return {
            'user': {'id': u['id'], 'email': u['email'], 'displayName': u['display_name']},
            'environment': st['environment'],
            'mallAllowance': st['mall_allowance'],
            'monthlyIncome': st['monthly_income'],
            'savingsGoal': st['savings_goal'],
            'currentDay': st['current_day'],
            'baselineCategoryTotals': json.loads(st['baseline_json']),
            'version': st['version'],
            'bank': {
                'bankName': st['bank_name'],
                'accountMask': st['account_mask'],
                'connected': True,
                'intervalHours': st['interval_hours'],
                'lastSyncedAt': st['last_synced_at'],
                'nextSyncAt': st['next_sync_at'],
                'syncedAccountBalance': st['synced_account_balance'],
                'syncCount': st['sync_count'],
                'eventCursor': st['event_cursor'],
            },
            'transactions': [
                {
                    'id': r['id'], 'name': r['name'], 'amount': r['amount'],
                    'category': r['category'], 'time': r['time_label'],
                    'timestamp': r['timestamp'], 'source': r['source'], 'syncStatus': r['sync_status']
                } for r in txs
            ],
            'wishlist': [
                {
                    'id': r['id'], 'title': r['title'], 'price': r['price'],
                    'category': r['category'], 'source': r['source'],
                    'addedAt': r['added_at'], 'expiresAt': r['expires_at']
                } for r in wls
            ],
            'stocks': [
                {
                    'symbol': r['symbol'], 'name': r['name'], 'exchange': r['exchange'],
                    'price': r['price'], 'openPrice': r['open_price'], 'prevPrice': r['prev_price'],
                    'volatility': r['volatility'], 'shares': r['shares'], 'avgBuy': r['avg_buy'],
                    'history': json.loads(r['history_json'])
                } for r in stock_rows
            ],
            'trades': [
                {
                    'id': r['id'], 'symbol': r['symbol'], 'side': r['side'],
                    'shares': r['shares'], 'price': r['price'], 'total': r['total'],
                    'time': r['time_label'], 'timestamp': r['timestamp']
                } for r in trs
            ],
        }


def count_user_clients(user_id):
    return sum(1 for uid, _q in SUBSCRIBERS if uid == user_id)


def broadcast_to_user(user_id, event_type='state', extra=None):
    st = build_user_state(user_id)
    if not st:
        return
    with LOCK:
        payload = {
            'type': event_type,
            'state': st,
            'clients': count_user_clients(user_id),
        }
        if extra:
            payload['meta'] = extra
        msg = f"data: {json.dumps(payload)}\n\n"
        dead = []
        for uid, q in list(SUBSCRIBERS):
            if uid != user_id:
                continue
            try:
                q.put_nowait(msg)
            except Exception:
                dead.append((uid, q))
        for item in dead:
            SUBSCRIBERS.discard(item)


def run_bank_sync_for_user(user_id, inject_external=False):
    """Reconciles ONLY real pending transactions for this user (no fake/random entries)."""
    t = now_ms()
    with LOCK:
        st = DB.execute('SELECT * FROM user_settings WHERE user_id = ?', (user_id,)).fetchone()
        if not st:
            return None
        pending = DB.execute("SELECT id, amount FROM transactions WHERE user_id = ? AND sync_status = 'pending'", (user_id,)).fetchall()
        pending_total = sum(float(r['amount']) for r in pending)
        if pending:
            DB.execute("UPDATE transactions SET sync_status = 'synced' WHERE user_id = ? AND sync_status = 'pending'", (user_id,))
        bal = max(0, round(st['synced_account_balance'] - pending_total))

        interval_h = float(st['interval_hours'])
        next_at = int(t + interval_h * 3600 * 1000) if interval_h > 0 else None
        DB.execute('''
            UPDATE user_settings
            SET synced_account_balance = ?, last_synced_at = ?, next_sync_at = ?,
                sync_count = sync_count + 1, version = version + 1
            WHERE user_id = ?
        ''', (bal, t, next_at, user_id))
        DB.commit()
    return {'settledCount': len(pending), 'settledTotal': pending_total, 'pulledTx': None}


def stock_ticker_loop():
    while True:
        time.sleep(2.0)
        with LOCK:
            rows = DB.execute('SELECT * FROM stocks').fetchall()
            for r in rows:
                vol = float(r['volatility'])
                open_p = float(r['open_price'])
                cur = float(r['price'])
                drift = (open_p - cur) / max(open_p, 1.0) * 0.04
                shock = random.gauss(0, vol * 0.72)
                nxt = max(10.0, round(cur * (1 + drift + shock), 2))
                hist = json.loads(r['history_json'])
                hist.append(nxt)
                if len(hist) > 60:
                    hist = hist[-60:]
                DB.execute(
                    'UPDATE stocks SET prev_price = ?, price = ?, history_json = ? WHERE symbol = ?',
                    (cur, nxt, json.dumps(hist), r['symbol'])
                )
            DB.commit()
            active_users = {uid for uid, _q in SUBSCRIBERS}
        for uid in active_users:
            broadcast_to_user(uid, 'stock_tick')


def auto_sync_loop():
    while True:
        time.sleep(10)
        due_users = []
        t = now_ms()
        with LOCK:
            rows = DB.execute('SELECT user_id FROM user_settings WHERE next_sync_at IS NOT NULL AND next_sync_at <= ?', (t,)).fetchall()
            due_users = [r['user_id'] for r in rows]
        for uid in due_users:
            meta = run_bank_sync_for_user(uid, inject_external=False)
            broadcast_to_user(uid, 'bank_sync', meta)


class FintrixHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=BASE_DIR, **kwargs)

    def log_message(self, fmt, *args):
        pass

    def _get_token(self, query=None):
        auth = self.headers.get('Authorization', '')
        if auth.startswith('Bearer '):
            return auth[7:].strip()
        if query and query.get('token'):
            return query['token'][0]
        raw_cookie = self.headers.get('Cookie', '')
        if raw_cookie:
            c = SimpleCookie()
            try:
                c.load(raw_cookie)
                if 'fintrix_session' in c:
                    return c['fintrix_session'].value
            except Exception:
                pass
        return None

    def _require_user(self, query=None):
        tok = self._get_token(query)
        return get_user_by_token(tok), tok

    def _send_json(self, obj, status=200, extra_headers=None):
        raw = json.dumps(obj).encode('utf-8')
        self.send_response(status)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Access-Control-Allow-Origin', self.headers.get('Origin') or '*')
        self.send_header('Access-Control-Allow-Credentials', 'true')
        if extra_headers:
            for k, v in extra_headers:
                self.send_header(k, v)
        self.send_header('Content-Length', str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def _read_json(self):
        length = int(self.headers.get('Content-Length', 0))
        if length <= 0:
            return {}
        try:
            return json.loads(self.rfile.read(length).decode('utf-8'))
        except Exception:
            return {}

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header('Access-Control-Allow-Origin', self.headers.get('Origin') or '*')
        self.send_header('Access-Control-Allow-Credentials', 'true')
        self.send_header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type, Authorization')
        self.end_headers()

    def do_GET(self):
        parsed = urlparse(self.path)
        path = parsed.path
        query = parse_qs(parsed.query)

        if path == '/api/health':
            return self._send_json({'ok': True, 'db': os.path.basename(DB_PATH)})

        if path == '/api/info':
            ip = get_lan_ip()
            user, _ = self._require_user(query)
            count = count_user_clients(user['id']) if user else 0
            return self._send_json({
                'lanIp': ip,
                'port': SERVER_PORT,
                'mobileUrl': f"http://{ip}:{SERVER_PORT}/mobile.html",
                'desktopUrl': f"http://{ip}:{SERVER_PORT}/",
                'loginUrl': f"http://{ip}:{SERVER_PORT}/login.html",
                'clients': count,
            })

        if path == '/api/auth/me':
            user, _ = self._require_user(query)
            if not user:
                return self._send_json({'authenticated': False}, 401)
            return self._send_json({'authenticated': True, 'user': user})

        if path == '/api/state':
            user, _ = self._require_user(query)
            if not user:
                return self._send_json({'error': 'Authentication required'}, 401)
            st = build_user_state(user['id'])
            return self._send_json({'state': st, 'clients': count_user_clients(user['id'])})

        if path == '/api/events':
            user, _ = self._require_user(query)
            if not user:
                return self._send_json({'error': 'Authentication required'}, 401)
            self.send_response(200)
            self.send_header('Content-Type', 'text/event-stream')
            self.send_header('Cache-Control', 'no-cache')
            self.send_header('Connection', 'keep-alive')
            self.send_header('Access-Control-Allow-Origin', self.headers.get('Origin') or '*')
            self.send_header('Access-Control-Allow-Credentials', 'true')
            self.end_headers()

            q = queue.Queue(maxsize=48)
            sub_item = (user['id'], q)
            with LOCK:
                SUBSCRIBERS.add(sub_item)
            broadcast_to_user(user['id'], 'clients')
            try:
                init_payload = {
                    'type': 'connected',
                    'state': build_user_state(user['id']),
                    'clients': count_user_clients(user['id']),
                }
                self.wfile.write(f"data: {json.dumps(init_payload)}\n\n".encode('utf-8'))
                self.wfile.flush()
                while True:
                    try:
                        msg = q.get(timeout=15)
                        self.wfile.write(msg.encode('utf-8'))
                        self.wfile.flush()
                    except queue.Empty:
                        self.wfile.write(b": heartbeat\n\n")
                        self.wfile.flush()
            except Exception:
                pass
            finally:
                with LOCK:
                    SUBSCRIBERS.discard(sub_item)
                broadcast_to_user(user['id'], 'clients')
            return

        if path == '/':
            self.path = '/index.html'
        return super().do_GET()

    def do_POST(self):
        parsed = urlparse(self.path)
        path = parsed.path
        body = self._read_json()

        # --- PUBLIC AUTH ENDPOINTS ---
        if path == '/api/auth/register':
            email = str(body.get('email') or '').strip().lower()
            name = str(body.get('displayName') or '').strip()
            password = str(body.get('password') or '')
            if '@' not in email or len(email) < 5:
                return self._send_json({'error': 'Enter a valid email address.'}, 400)
            if len(name) < 2:
                return self._send_json({'error': 'Enter your name (at least 2 characters).'}, 400)
            if len(password) < 6:
                return self._send_json({'error': 'Password must be at least 6 characters.'}, 400)
            with LOCK:
                exists = DB.execute('SELECT id FROM users WHERE email = ?', (email,)).fetchone()
                if exists:
                    return self._send_json({'error': 'An account with that email already exists.'}, 409)
                user = create_user_record(email, name, password)
                tok = create_session(user['id'])
            cookie = f"fintrix_session={tok}; Path=/; Max-Age={30*86400}; SameSite=Lax"
            return self._send_json(
                {'ok': True, 'user': user, 'token': tok, 'state': build_user_state(user['id'])},
                201,
                [('Set-Cookie', cookie)]
            )

        if path == '/api/auth/login':
            email = str(body.get('email') or '').strip().lower()
            password = str(body.get('password') or '')
            with LOCK:
                row = DB.execute('SELECT id, email, display_name, password_hash FROM users WHERE email = ?', (email,)).fetchone()
                if not row or not verify_password(password, row['password_hash']):
                    return self._send_json({'error': 'Invalid email or password.'}, 401)
                user = {'id': row['id'], 'email': row['email'], 'displayName': row['display_name']}
                tok = create_session(user['id'])
            cookie = f"fintrix_session={tok}; Path=/; Max-Age={30*86400}; SameSite=Lax"
            return self._send_json(
                {'ok': True, 'user': user, 'token': tok, 'state': build_user_state(user['id'])},
                200,
                [('Set-Cookie', cookie)]
            )

        if path == '/api/auth/logout':
            _user, tok = self._require_user()
            if tok:
                with LOCK:
                    DB.execute('DELETE FROM sessions WHERE token = ?', (tok,))
                    DB.commit()
            return self._send_json(
                {'ok': True},
                200,
                [('Set-Cookie', 'fintrix_session=; Path=/; Max-Age=0; SameSite=Lax')]
            )

        # --- PROTECTED USER DATA ENDPOINTS ---
        user, _tok = self._require_user()
        if not user:
            return self._send_json({'error': 'Authentication required'}, 401)
        uid = user['id']

        if path == '/api/tx':
            amt = float(body.get('amount') or 0)
            if amt <= 0:
                return self._send_json({'error': 'Invalid amount'}, 400)
            tx = {
                'id': f"tx-{now_ms()}-{secrets.token_hex(3)}",
                'name': str(body.get('name') or 'Quick Purchase').strip()[:80],
                'amount': round(amt),
                'category': str(body.get('category') or 'Style & Apparel'),
                'time': fmt_time(),
                'timestamp': now_ms(),
                'source': str(body.get('source') or 'app'),
                'syncStatus': 'pending',
            }
            with LOCK:
                DB.execute(
                    'INSERT INTO transactions (id, user_id, name, amount, category, time_label, timestamp, source, sync_status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
                    (tx['id'], uid, tx['name'], tx['amount'], tx['category'], tx['time'], tx['timestamp'], tx['source'], tx['syncStatus'])
                )
                wl_id = body.get('wishlistId')
                if wl_id:
                    DB.execute('DELETE FROM wishlist WHERE user_id = ? AND id = ?', (uid, wl_id))
                bump_version(uid)
                DB.commit()
            broadcast_to_user(uid, 'tx_added', {'tx': tx})
            return self._send_json({'ok': True, 'tx': tx, 'state': build_user_state(uid)})

        if path == '/api/trade':
            symbol = str(body.get('symbol') or '').upper()
            side = 'SELL' if str(body.get('side') or '').upper() == 'SELL' else 'BUY'
            qty = max(1, int(body.get('shares') or 1))
            with LOCK:
                stock = DB.execute('SELECT price FROM stocks WHERE symbol = ?', (symbol,)).fetchone()
                if not stock:
                    return self._send_json({'error': 'Stock not found'}, 404)
                hold = DB.execute('SELECT shares, avg_buy FROM holdings WHERE user_id = ? AND symbol = ?', (uid, symbol)).fetchone()
                cur_shares = hold['shares'] if hold else 0
                cur_avg = hold['avg_buy'] if hold else stock['price']
                if side == 'SELL' and cur_shares < qty:
                    return self._send_json({'error': 'Insufficient shares'}, 400)
                px = float(stock['price'])
                total = round(px * qty, 2)
                st_row = DB.execute('SELECT synced_account_balance FROM user_settings WHERE user_id = ?', (uid,)).fetchone()
                bal = float(st_row['synced_account_balance'])
                if side == 'BUY':
                    new_shares = cur_shares + qty
                    new_avg = round(((cur_shares * cur_avg) + total) / max(1, new_shares), 2)
                    bal = max(0, round(bal - total))
                else:
                    new_shares = cur_shares - qty
                    new_avg = cur_avg
                    bal = round(bal + total)

                if hold:
                    DB.execute('UPDATE holdings SET shares = ?, avg_buy = ? WHERE user_id = ? AND symbol = ?', (new_shares, new_avg, uid, symbol))
                else:
                    DB.execute('INSERT INTO holdings (user_id, symbol, shares, avg_buy) VALUES (?, ?, ?, ?)', (uid, symbol, new_shares, new_avg))
                DB.execute('UPDATE user_settings SET synced_account_balance = ?, version = version + 1 WHERE user_id = ?', (bal, uid))
                trade = {
                    'id': f"tr-{now_ms()}-{secrets.token_hex(3)}",
                    'symbol': symbol, 'side': side, 'shares': qty, 'price': px,
                    'total': total, 'time': fmt_time(), 'timestamp': now_ms()
                }
                DB.execute(
                    'INSERT INTO trades (id, user_id, symbol, side, shares, price, total, time_label, timestamp) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
                    (trade['id'], uid, symbol, side, qty, px, total, trade['time'], trade['timestamp'])
                )
                tx_id = f"tx-tr-{now_ms()}-{secrets.token_hex(2)}"
                DB.execute(
                    'INSERT INTO transactions (id, user_id, name, amount, category, time_label, timestamp, source, sync_status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
                    (tx_id, uid, f"{side} {qty} {symbol} @ ₹{px:,.2f}", round(total) if side == 'BUY' else -round(total), 'Investments', trade['time'], trade['timestamp'], 'trade', 'synced')
                )
                DB.commit()
            broadcast_to_user(uid, 'trade_executed', {'trade': trade})
            return self._send_json({'ok': True, 'trade': trade, 'state': build_user_state(uid)})

        if path == '/api/wishlist/add':
            item = {
                'id': f"wl-{now_ms()}-{secrets.token_hex(3)}",
                'title': str(body.get('title') or 'Saved Item').strip()[:80],
                'price': round(float(body.get('price') or 0)),
                'category': str(body.get('category') or 'Style & Apparel'),
                'source': str(body.get('source') or 'app'),
                'addedAt': now_ms(),
                'expiresAt': now_ms() + 24 * 3600 * 1000,
            }
            with LOCK:
                DB.execute(
                    'INSERT INTO wishlist (id, user_id, title, price, category, source, added_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
                    (item['id'], uid, item['title'], item['price'], item['category'], item['source'], item['addedAt'], item['expiresAt'])
                )
                bump_version(uid)
                DB.commit()
            broadcast_to_user(uid, 'wishlist_updated', {'item': item})
            return self._send_json({'ok': True, 'item': item, 'state': build_user_state(uid)})

        if path == '/api/wishlist/remove':
            wl_id = body.get('id')
            with LOCK:
                DB.execute('DELETE FROM wishlist WHERE user_id = ? AND id = ?', (uid, wl_id))
                bump_version(uid)
                DB.commit()
            broadcast_to_user(uid, 'wishlist_updated')
            return self._send_json({'ok': True, 'state': build_user_state(uid)})

        if path == '/api/bank/interval':
            hours = float(body.get('hours', 3))
            next_at = int(now_ms() + hours * 3600 * 1000) if hours > 0 else None
            with LOCK:
                DB.execute('UPDATE user_settings SET interval_hours = ?, next_sync_at = ?, version = version + 1 WHERE user_id = ?', (hours, next_at, uid))
                DB.commit()
            broadcast_to_user(uid, 'bank_interval')
            return self._send_json({'ok': True, 'state': build_user_state(uid)})

        if path == '/api/bank/sync':
            meta = run_bank_sync_for_user(uid, inject_external=False)
            broadcast_to_user(uid, 'bank_sync', meta)
            return self._send_json({'ok': True, 'meta': meta, 'state': build_user_state(uid)})

        if path == '/api/env':
            env_id = 'street' if body.get('environment') == 'street' else 'mall'
            with LOCK:
                DB.execute('UPDATE user_settings SET environment = ?, version = version + 1 WHERE user_id = ?', (env_id, uid))
                DB.commit()
            broadcast_to_user(uid, 'env_changed', {'environment': env_id})
            return self._send_json({'ok': True, 'state': build_user_state(uid)})

        if path == '/api/day':
            day = max(1, min(30, int(body.get('day', 14))))
            with LOCK:
                DB.execute('UPDATE user_settings SET current_day = ?, version = version + 1 WHERE user_id = ?', (day, uid))
                DB.commit()
            broadcast_to_user(uid, 'day_changed', {'day': day})
            return self._send_json({'ok': True, 'state': build_user_state(uid)})

        if path == '/api/reset':
            with LOCK:
                seed_user_data(uid)
                DB.commit()
            broadcast_to_user(uid, 'reset')
            return self._send_json({'ok': True, 'state': build_user_state(uid)})

        return self._send_json({'error': 'Not found'}, 404)


def main():
    global SERVER_PORT
    parser = argparse.ArgumentParser()
    parser.add_argument('--host', default='0.0.0.0')
    parser.add_argument('--port', type=int, default=int(os.environ.get('PORT', 8000)))
    args = parser.parse_args()
    SERVER_PORT = args.port

    init_db()
    threading.Thread(target=auto_sync_loop, daemon=True).start()
    threading.Thread(target=stock_ticker_loop, daemon=True).start()

    server = ThreadingHTTPServer((args.host, args.port), FintrixHandler)
    lan_ip = get_lan_ip()
    print(f"FINTRIX Auth + SQLite Sync Server running (DB: {DB_PATH}):")
    print(f"  Desktop Login  : http://127.0.0.1:{args.port}/login.html")
    print(f"  Mobile Login   : http://127.0.0.1:{args.port}/mobile-login.html")
    print(f"  Desktop 3D AR  : http://127.0.0.1:{args.port}/")
    print(f"  Mobile Live    : http://127.0.0.1:{args.port}/mobile.html")
    print(f"  LAN Mobile     : http://{lan_ip}:{args.port}/login.html")
    print("  Demo Account   : demo@fintrix.app / fintrix123")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == '__main__':
    main()
