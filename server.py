#!/usr/bin/env python3
"""
FINTRIX — Real-Time Cross-Device Sync Server (Zero External Dependencies)
Serves index.html (3D AR Simulation), mobile.html (Live Companion Site),
and broadcasts transactions, bank sync, wishlist, and REAL-TIME stock/trade ticks
over Server-Sent Events (SSE) to every connected device on your network.

Run: python3 server.py [--port 8000] [--host 0.0.0.0]
"""
import argparse
import json
import os
import queue
import random
import socket
import threading
import time
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DATA_FILE = os.path.join(BASE_DIR, 'fintrix-data.json')

SIMULATED_BANK_EVENTS = [
    {'name': 'Swiggy Instamart Auto-Debit', 'amount': 345, 'category': 'Groceries'},
    {'name': 'Namma Metro Smart Card', 'amount': 150, 'category': 'Transport'},
    {'name': 'Spotify Premium (UPI)', 'amount': 119, 'category': 'Electronics'},
    {'name': 'Third Wave Coffee UPI', 'amount': 260, 'category': 'Dining & Cafes'},
    {'name': 'Rapido Auto — Indiranagar', 'amount': 95, 'category': 'Transport'},
    {'name': 'Zara Online Refund', 'amount': -850, 'category': 'Style & Apparel'},
]


def now_ms():
    return int(time.time() * 1000)


def fmt_time():
    return time.strftime('%I:%M %p').lstrip('0')


def make_seed_history(base_price, volatility=0.008, points=36):
    hist = []
    p = base_price * (1 - random.uniform(-0.015, 0.015))
    for _ in range(points):
        p = max(10.0, p * (1 + random.uniform(-volatility, volatility)))
        hist.append(round(p, 2))
    return hist


def make_initial_stocks():
    seeds = [
        ('RELIANCE', 'Reliance Industries', 'NSE', 2945.50, 12, 2870.00, 0.0065),
        ('TCS', 'Tata Consultancy', 'NSE', 4118.20, 6, 3985.00, 0.006),
        ('INFY', 'Infosys Ltd', 'NSE', 1842.75, 18, 1790.00, 0.0075),
        ('HDFCBANK', 'HDFC Bank', 'NSE', 1712.40, 20, 1680.00, 0.0055),
        ('TATAMOTORS', 'Tata Motors', 'NSE', 948.60, 25, 962.00, 0.0095),
        ('ZOMATO', 'Zomato Ltd', 'NSE', 268.30, 80, 241.00, 0.012),
    ]
    out = []
    for sym, name, ex, price, qty, avg, vol in seeds:
        hist = make_seed_history(price, vol, 40)
        cur = hist[-1]
        out.append({
            'symbol': sym,
            'name': name,
            'exchange': ex,
            'price': cur,
            'openPrice': round(cur * (1 - random.uniform(-0.012, 0.012)), 2),
            'prevPrice': hist[-2],
            'shares': qty,
            'avgBuy': avg,
            'volatility': vol,
            'history': hist,
        })
    return out


def make_initial_state():
    t = now_ms()
    interval_hours = 3
    stocks = make_initial_stocks()
    return {
        'environment': 'mall',
        'mallAllowance': 20000,
        'monthlyIncome': 65000,
        'savingsGoal': 25000,
        'currentDay': 14,
        'wishlist': [],
        'transactions': [
            {
                'id': 'tx-seed-1',
                'name': 'Nature’s Basket Gourmet',
                'amount': 4810,
                'category': 'Groceries',
                'time': '12:50 PM',
                'timestamp': t - 35 * 60 * 1000,
                'source': 'mall',
                'syncStatus': 'synced',
            },
            {
                'id': 'tx-seed-2',
                'name': 'Uniqlo Supima Tee',
                'amount': 1990,
                'category': 'Style & Apparel',
                'time': '12:15 PM',
                'timestamp': t - 70 * 60 * 1000,
                'source': 'mall',
                'syncStatus': 'synced',
            },
            {
                'id': 'tx-seed-3',
                'name': 'Uber Premier — Mall',
                'amount': 420,
                'category': 'Transport',
                'time': '11:45 AM',
                'timestamp': t - 100 * 60 * 1000,
                'source': 'mall',
                'syncStatus': 'synced',
            },
            {
                'id': 'tx-seed-4',
                'name': 'Blue Tokai Cortado',
                'amount': 280,
                'category': 'Dining & Cafes',
                'time': '11:10 AM',
                'timestamp': t - 135 * 60 * 1000,
                'source': 'mall',
                'syncStatus': 'synced',
            },
        ],
        'stocks': stocks,
        'trades': [
            {
                'id': 'tr-seed-1',
                'symbol': 'RELIANCE',
                'side': 'BUY',
                'shares': 2,
                'price': 2912.40,
                'total': 5824.80,
                'time': '11:05 AM',
                'timestamp': t - 140 * 60 * 1000,
            },
            {
                'id': 'tr-seed-2',
                'symbol': 'ZOMATO',
                'side': 'BUY',
                'shares': 30,
                'price': 259.80,
                'total': 7794.00,
                'time': '10:30 AM',
                'timestamp': t - 175 * 60 * 1000,
            },
            {
                'id': 'tr-seed-3',
                'symbol': 'TATAMOTORS',
                'side': 'SELL',
                'shares': 5,
                'price': 954.10,
                'total': 4770.50,
                'time': '09:42 AM',
                'timestamp': t - 220 * 60 * 1000,
            },
        ],
        'bank': {
            'bankName': 'HDFC Bank (Simulated Feed)',
            'accountMask': '•••• 4821',
            'connected': True,
            'intervalHours': interval_hours,
            'lastSyncedAt': t - 42 * 60 * 1000,
            'nextSyncAt': t + (interval_hours * 3600 - 42 * 60) * 1000,
            'syncedAccountBalance': 48250,
            'syncCount': 4,
            'eventCursor': 0,
        },
        'baselineCategoryTotals': {
            'Apparel': 2210,
            'Tech': 6800,
            'Dining': 3020,
            'Groceries': 290,
            'Transport': 1980,
        },
        'version': 1,
    }


def load_state():
    if os.path.exists(DATA_FILE):
        try:
            with open(DATA_FILE, 'r', encoding='utf-8') as f:
                data = json.load(f)
                if isinstance(data, dict) and 'transactions' in data and 'bank' in data:
                    if 'stocks' not in data or not data['stocks']:
                        data['stocks'] = make_initial_stocks()
                    if 'trades' not in data:
                        data['trades'] = []
                    return data
        except Exception:
            pass
    st = make_initial_state()
    save_state(st)
    return st


def save_state(st):
    try:
        with open(DATA_FILE, 'w', encoding='utf-8') as f:
            json.dump(st, f, indent=2)
    except Exception:
        pass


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


LOCK = threading.Lock()
STATE = load_state()
SUBSCRIBERS = set()
SERVER_PORT = 8000


def broadcast_state(event_type='state', extra=None):
    with LOCK:
        payload_obj = {
            'type': event_type,
            'state': STATE,
            'clients': len(SUBSCRIBERS),
        }
        if extra:
            payload_obj['meta'] = extra
        msg = f"data: {json.dumps(payload_obj)}\n\n"
        dead = []
        for q in list(SUBSCRIBERS):
            try:
                q.put_nowait(msg)
            except Exception:
                dead.append(q)
        for q in dead:
            SUBSCRIBERS.discard(q)


def run_bank_sync(inject_external=True):
    t = now_ms()
    pending_items = [tx for tx in STATE['transactions'] if tx.get('syncStatus') == 'pending']
    pending_total = sum(float(tx.get('amount', 0)) for tx in pending_items)
    for tx in pending_items:
        tx['syncStatus'] = 'synced'

    STATE['bank']['syncedAccountBalance'] = max(
        0, round(STATE['bank']['syncedAccountBalance'] - pending_total)
    )

    pulled = None
    if inject_external:
        cursor = STATE['bank'].get('eventCursor', 0)
        sample = SIMULATED_BANK_EVENTS[cursor % len(SIMULATED_BANK_EVENTS)]
        STATE['bank']['eventCursor'] = cursor + 1
        pulled = {
            'id': f"bank-{t}-{cursor + 1}",
            'name': sample['name'],
            'amount': sample['amount'],
            'category': sample['category'],
            'time': fmt_time(),
            'timestamp': t,
            'source': 'bank',
            'syncStatus': 'synced',
        }
        STATE['transactions'].insert(0, pulled)
        STATE['bank']['syncedAccountBalance'] = max(
            0, round(STATE['bank']['syncedAccountBalance'] - sample['amount'])
        )

    STATE['bank']['lastSyncedAt'] = t
    STATE['bank']['syncCount'] = STATE['bank'].get('syncCount', 0) + 1
    interval_h = float(STATE['bank'].get('intervalHours', 3))
    STATE['bank']['nextSyncAt'] = int(t + interval_h * 3600 * 1000) if interval_h > 0 else None
    STATE['version'] = STATE.get('version', 1) + 1
    save_state(STATE)
    return {
        'settledCount': len(pending_items),
        'settledTotal': pending_total,
        'pulledTx': pulled,
    }


def stock_ticker_loop():
    """Ticks all stock prices every 2 seconds and broadcasts live SSE updates."""
    ticks = 0
    while True:
        time.sleep(2.0)
        ticks += 1
        with LOCK:
            for st in STATE.get('stocks', []):
                vol = float(st.get('volatility', 0.007))
                # Gentle mean-reversion + momentum drift so charts look authentic
                open_p = float(st.get('openPrice', st['price']))
                cur = float(st['price'])
                drift = (open_p - cur) / max(open_p, 1.0) * 0.04
                shock = random.gauss(0, vol * 0.72)
                nxt = max(10.0, round(cur * (1 + drift + shock), 2))
                st['prevPrice'] = cur
                st['price'] = nxt
                hist = st.get('history', [])
                hist.append(nxt)
                if len(hist) > 60:
                    hist = hist[-60:]
                st['history'] = hist
            has_clients = len(SUBSCRIBERS) > 0
            if ticks % 15 == 0:
                save_state(STATE)
        if has_clients:
            broadcast_state('stock_tick', None)


def auto_sync_loop():
    """Background thread enforcing scheduled 3h/5h bank refresh even with no desktop open."""
    while True:
        time.sleep(10)
        did_sync = False
        meta = None
        with LOCK:
            next_at = STATE.get('bank', {}).get('nextSyncAt')
            if next_at and now_ms() >= next_at:
                meta = run_bank_sync(inject_external=True)
                did_sync = True
        if did_sync:
            broadcast_state('bank_sync', meta)


class FintrixHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=BASE_DIR, **kwargs)

    def log_message(self, fmt, *args):
        pass

    def _send_json(self, obj, status=200):
        raw = json.dumps(obj).encode('utf-8')
        self.send_response(status)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Access-Control-Allow-Origin', '*')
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
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type')
        self.end_headers()

    def do_GET(self):
        parsed = urlparse(self.path)
        path = parsed.path

        if path == '/api/info':
            ip = get_lan_ip()
            with LOCK:
                count = len(SUBSCRIBERS)
            return self._send_json({
                'lanIp': ip,
                'port': SERVER_PORT,
                'mobileUrl': f"http://{ip}:{SERVER_PORT}/mobile.html",
                'desktopUrl': f"http://{ip}:{SERVER_PORT}/",
                'clients': count,
            })

        if path == '/api/state':
            with LOCK:
                return self._send_json({'state': STATE, 'clients': len(SUBSCRIBERS)})

        if path == '/api/events':
            self.send_response(200)
            self.send_header('Content-Type', 'text/event-stream')
            self.send_header('Cache-Control', 'no-cache')
            self.send_header('Connection', 'keep-alive')
            self.send_header('Access-Control-Allow-Origin', '*')
            self.end_headers()

            q = queue.Queue(maxsize=48)
            with LOCK:
                SUBSCRIBERS.add(q)
                init_payload = {
                    'type': 'connected',
                    'state': STATE,
                    'clients': len(SUBSCRIBERS),
                }
            broadcast_state('clients', None)
            try:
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
                    SUBSCRIBERS.discard(q)
                broadcast_state('clients', None)
            return

        if path == '/':
            self.path = '/index.html'
        return super().do_GET()

    def do_POST(self):
        global STATE
        parsed = urlparse(self.path)
        path = parsed.path
        body = self._read_json()

        if path == '/api/tx':
            amt = float(body.get('amount') or 0)
            if amt <= 0:
                return self._send_json({'error': 'Invalid amount'}, 400)
            with LOCK:
                tx = {
                    'id': f"tx-{now_ms()}-{int(time.time() * 1000) % 1000}",
                    'name': str(body.get('name') or 'Quick Purchase').strip()[:80],
                    'amount': round(amt),
                    'category': str(body.get('category') or 'Style & Apparel'),
                    'time': fmt_time(),
                    'timestamp': now_ms(),
                    'source': str(body.get('source') or STATE.get('environment', 'mall')),
                    'syncStatus': 'pending',
                }
                STATE['transactions'].insert(0, tx)
                wl_id = body.get('wishlistId')
                if wl_id:
                    STATE['wishlist'] = [w for w in STATE['wishlist'] if w.get('id') != wl_id]
                STATE['version'] = STATE.get('version', 1) + 1
                save_state(STATE)
            broadcast_state('tx_added', {'tx': tx})
            return self._send_json({'ok': True, 'tx': tx, 'state': STATE})

        if path == '/api/trade':
            symbol = str(body.get('symbol') or '').upper()
            side = 'SELL' if str(body.get('side') or '').upper() == 'SELL' else 'BUY'
            qty = max(1, int(body.get('shares') or 1))
            with LOCK:
                stock = next((s for s in STATE.get('stocks', []) if s['symbol'] == symbol), None)
                if not stock:
                    return self._send_json({'error': 'Stock not found'}, 404)
                if side == 'SELL' and stock['shares'] < qty:
                    return self._send_json({'error': 'Insufficient shares'}, 400)
                px = float(stock['price'])
                total = round(px * qty, 2)
                if side == 'BUY':
                    old_cost = stock['shares'] * stock['avgBuy']
                    new_shares = stock['shares'] + qty
                    stock['avgBuy'] = round((old_cost + total) / max(1, new_shares), 2)
                    stock['shares'] = new_shares
                    STATE['bank']['syncedAccountBalance'] = max(0, round(STATE['bank']['syncedAccountBalance'] - total))
                else:
                    stock['shares'] -= qty
                    STATE['bank']['syncedAccountBalance'] = round(STATE['bank']['syncedAccountBalance'] + total)
                trade = {
                    'id': f"tr-{now_ms()}-{int(time.time() * 1000) % 1000}",
                    'symbol': symbol,
                    'side': side,
                    'shares': qty,
                    'price': px,
                    'total': total,
                    'time': fmt_time(),
                    'timestamp': now_ms(),
                }
                STATE['trades'].insert(0, trade)
                STATE['transactions'].insert(0, {
                    'id': f"tx-tr-{now_ms()}",
                    'name': f"{side} {qty} {symbol} @ ₹{px:,.2f}",
                    'amount': round(total) if side == 'BUY' else -round(total),
                    'category': 'Investments',
                    'time': fmt_time(),
                    'timestamp': now_ms(),
                    'source': 'trade',
                    'syncStatus': 'synced',
                })
                STATE['version'] = STATE.get('version', 1) + 1
                save_state(STATE)
            broadcast_state('trade_executed', {'trade': trade})
            return self._send_json({'ok': True, 'trade': trade, 'state': STATE})

        if path == '/api/wishlist/add':
            with LOCK:
                item = {
                    'id': f"wl-{now_ms()}-{int(time.time() * 1000) % 1000}",
                    'title': str(body.get('title') or 'Saved Item').strip()[:80],
                    'price': round(float(body.get('price') or 0)),
                    'category': str(body.get('category') or 'Style & Apparel'),
                    'source': str(body.get('source') or STATE.get('environment', 'mall')),
                    'addedAt': now_ms(),
                    'expiresAt': now_ms() + 24 * 3600 * 1000,
                }
                STATE['wishlist'].insert(0, item)
                STATE['version'] = STATE.get('version', 1) + 1
                save_state(STATE)
            broadcast_state('wishlist_updated', {'item': item})
            return self._send_json({'ok': True, 'item': item, 'state': STATE})

        if path == '/api/wishlist/remove':
            wl_id = body.get('id')
            with LOCK:
                STATE['wishlist'] = [w for w in STATE['wishlist'] if w.get('id') != wl_id]
                STATE['version'] = STATE.get('version', 1) + 1
                save_state(STATE)
            broadcast_state('wishlist_updated')
            return self._send_json({'ok': True, 'state': STATE})

        if path == '/api/bank/interval':
            hours = float(body.get('hours', 3))
            with LOCK:
                STATE['bank']['intervalHours'] = hours
                STATE['bank']['nextSyncAt'] = int(now_ms() + hours * 3600 * 1000) if hours > 0 else None
                STATE['version'] = STATE.get('version', 1) + 1
                save_state(STATE)
            broadcast_state('bank_interval')
            return self._send_json({'ok': True, 'state': STATE})

        if path == '/api/bank/sync':
            inject = bool(body.get('injectExternal', True))
            with LOCK:
                meta = run_bank_sync(inject_external=inject)
            broadcast_state('bank_sync', meta)
            return self._send_json({'ok': True, 'meta': meta, 'state': STATE})

        if path == '/api/env':
            env_id = 'street' if body.get('environment') == 'street' else 'mall'
            with LOCK:
                STATE['environment'] = env_id
                STATE['version'] = STATE.get('version', 1) + 1
                save_state(STATE)
            broadcast_state('env_changed', {'environment': env_id})
            return self._send_json({'ok': True, 'state': STATE})

        if path == '/api/day':
            day = max(1, min(30, int(body.get('day', 14))))
            with LOCK:
                STATE['currentDay'] = day
                STATE['version'] = STATE.get('version', 1) + 1
                save_state(STATE)
            broadcast_state('day_changed', {'day': day})
            return self._send_json({'ok': True, 'state': STATE})

        if path == '/api/reset':
            with LOCK:
                STATE = make_initial_state()
                save_state(STATE)
            broadcast_state('reset')
            return self._send_json({'ok': True, 'state': STATE})

        return self._send_json({'error': 'Not found'}, 404)


def main():
    global SERVER_PORT
    parser = argparse.ArgumentParser()
    parser.add_argument('--host', default='0.0.0.0')
    parser.add_argument('--port', type=int, default=8000)
    args = parser.parse_args()
    SERVER_PORT = args.port

    threading.Thread(target=auto_sync_loop, daemon=True).start()
    threading.Thread(target=stock_ticker_loop, daemon=True).start()

    server = ThreadingHTTPServer((args.host, args.port), FintrixHandler)
    lan_ip = get_lan_ip()
    print("FINTRIX Live Sync Server running:")
    print(f"  Desktop 3D Sim : http://127.0.0.1:{args.port}/")
    print(f"  Mobile Tracker : http://127.0.0.1:{args.port}/mobile.html")
    print(f"  On Your Phone  : http://{lan_ip}:{args.port}/mobile.html (same Wi-Fi)")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == '__main__':
    main()
