/**
 * FINTRIX — Shared State, Category Caps, Stocks Portfolio & Periodic Bank Sync Engine
 * Shared by both index.html (3D WebGL AR HUD) and mobile.html (Mobile Companion).
 *
 * NOTE: Bank feed and stock ticker are simulated for demo purposes. To connect real
 * data in production, wire server.py to authorized APIs (Account Aggregator / Setu /
 * Plaid for banking; broker WebSocket / exchange feed for equities).
 */
(function (global) {
  'use strict';

  const STORAGE_KEY = 'fintrix_state_v3';

  const ENVIRONMENTS = {
    mall: {
      id: 'mall',
      label: 'Luxury Mall',
      location: 'UB City Atrium, BLR',
      geofence: 'Weekend Mall Cap',
      allowanceLabel: 'Weekend Mall Allowance'
    },
    street: {
      id: 'street',
      label: 'Night Street',
      location: 'Church Street Bazaar, BLR',
      geofence: 'Evening Street Cap',
      allowanceLabel: 'Street Market Allowance'
    }
  };

  const CATEGORY_CAPS = {
    'Style & Apparel': 12000,
    Electronics: 10000,
    'Dining & Cafes': 6000,
    Groceries: 8000,
    Transport: 4000
  };

  const CATEGORY_KEY_MAP = {
    'Style & Apparel': 'Apparel',
    Electronics: 'Tech',
    'Dining & Cafes': 'Dining',
    Groceries: 'Groceries',
    Transport: 'Transport'
  };

  const SIMULATED_BANK_EVENTS = [
    { name: 'Swiggy Instamart Auto-Debit', amount: 345, category: 'Groceries', mode: 'bank' },
    { name: 'Namma Metro Smart Card', amount: 150, category: 'Transport', mode: 'bank' },
    { name: 'Spotify Premium (UPI)', amount: 119, category: 'Electronics', mode: 'bank' },
    { name: 'Third Wave Coffee UPI', amount: 260, category: 'Dining & Cafes', mode: 'bank' },
    { name: 'Rapido Auto — Indiranagar', amount: 95, category: 'Transport', mode: 'bank' },
    { name: 'Zara Online Refund', amount: -850, category: 'Style & Apparel', mode: 'bank' }
  ];

  function makeSeedHistory(base, vol, count) {
    const arr = [];
    let p = base;
    for (let i = 0; i < count; i++) {
      p = Math.max(10, Number((p * (1 + (Math.random() - 0.5) * 2 * vol)).toFixed(2)));
      arr.push(p);
    }
    return arr;
  }

  function makeInitialStocks() {
    const seeds = [
      ['RELIANCE', 'Reliance Industries', 'NSE', 2945.5, 12, 2870.0, 0.0065],
      ['TCS', 'Tata Consultancy', 'NSE', 4118.2, 6, 3985.0, 0.006],
      ['INFY', 'Infosys Ltd', 'NSE', 1842.75, 18, 1790.0, 0.0075],
      ['HDFCBANK', 'HDFC Bank', 'NSE', 1712.4, 20, 1680.0, 0.0055],
      ['TATAMOTORS', 'Tata Motors', 'NSE', 948.6, 25, 962.0, 0.0095],
      ['ZOMATO', 'Zomato Ltd', 'NSE', 268.3, 80, 241.0, 0.012]
    ];
    return seeds.map(([symbol, name, exchange, price, shares, avgBuy, volatility]) => {
      const history = makeSeedHistory(price, volatility, 36);
      const cur = history[history.length - 1];
      return {
        symbol, name, exchange, price: cur, openPrice: cur,
        prevPrice: history[history.length - 2] || cur, shares, avgBuy, volatility, history
      };
    });
  }

  function createInitialState() {
    const now = Date.now();
    const intervalHours = 3;
    return {
      environment: 'mall',
      mallAllowance: 20000,
      monthlyIncome: 65000,
      savingsGoal: 25000,
      currentDay: 14,
      wishlist: [],
      stocks: makeInitialStocks(),
      trades: [
        { id: 'tr-seed-1', symbol: 'RELIANCE', side: 'BUY', shares: 2, price: 2912.4, total: 5824.8, time: '11:05 AM', timestamp: now - 140 * 60 * 1000 },
        { id: 'tr-seed-2', symbol: 'ZOMATO', side: 'BUY', shares: 30, price: 259.8, total: 7794.0, time: '10:30 AM', timestamp: now - 175 * 60 * 1000 },
        { id: 'tr-seed-3', symbol: 'TATAMOTORS', side: 'SELL', shares: 5, price: 954.1, total: 4770.5, time: '09:42 AM', timestamp: now - 220 * 60 * 1000 }
      ],
      transactions: [
        {
          id: 'tx-seed-1',
          name: 'Nature’s Basket Gourmet',
          amount: 4810,
          category: 'Groceries',
          time: '12:50 PM',
          timestamp: now - 35 * 60 * 1000,
          source: 'mall',
          syncStatus: 'synced'
        },
        {
          id: 'tx-seed-2',
          name: 'Uniqlo Supima Tee',
          amount: 1990,
          category: 'Style & Apparel',
          time: '12:15 PM',
          timestamp: now - 70 * 60 * 1000,
          source: 'mall',
          syncStatus: 'synced'
        },
        {
          id: 'tx-seed-3',
          name: 'Uber Premier — Mall',
          amount: 420,
          category: 'Transport',
          time: '11:45 AM',
          timestamp: now - 100 * 60 * 1000,
          source: 'mall',
          syncStatus: 'synced'
        },
        {
          id: 'tx-seed-4',
          name: 'Blue Tokai Cortado',
          amount: 280,
          category: 'Dining & Cafes',
          time: '11:10 AM',
          timestamp: now - 135 * 60 * 1000,
          source: 'mall',
          syncStatus: 'synced'
        }
      ],
      bank: {
        bankName: 'HDFC Bank (Simulated Feed)',
        accountMask: '•••• 4821',
        connected: true,
        intervalHours,
        lastSyncedAt: now - 42 * 60 * 1000,
        nextSyncAt: now + (intervalHours * 3600 - 42 * 60) * 1000,
        syncedAccountBalance: 48250,
        syncCount: 4,
        eventCursor: 0
      },
      // Historical baseline spending before today's session (for 30-day chart)
      baselineCategoryTotals: {
        Apparel: 2210,
        Tech: 6800,
        Dining: 3020,
        Groceries: 290,
        Transport: 1980
      }
    };
  }

  function loadState() {
    try {
      const raw = global.localStorage.getItem(STORAGE_KEY);
      if (!raw) return createInitialState();
      const parsed = JSON.parse(raw);
      if (!parsed || !parsed.bank || !Array.isArray(parsed.transactions)) {
        return createInitialState();
      }
      if (!Array.isArray(parsed.stocks) || !parsed.stocks.length) {
        parsed.stocks = makeInitialStocks();
      }
      if (!Array.isArray(parsed.trades)) parsed.trades = [];
      return parsed;
    } catch (_) {
      return createInitialState();
    }
  }

  function saveState(state) {
    try {
      global.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (_) {
      // Ignore storage quota errors
    }
  }

  const TOKEN_KEY = 'fintrix_token';
  const listeners = new Set();
  let sseSource = null;
  let connectedClients = 1;
  let isLiveBackend = false;

  function getToken() {
    try {
      return global.localStorage.getItem(TOKEN_KEY) || '';
    } catch (_) {
      return '';
    }
  }

  function clearSession() {
    try {
      global.localStorage.removeItem(TOKEN_KEY);
      global.localStorage.removeItem(STORAGE_KEY);
    } catch (_) {}
  }

  function isMobileRoute() {
    return global.location.pathname.includes('mobile');
  }

  function redirectToLogin(nextPage) {
    if (isMobileRoute() || (nextPage && nextPage.includes('mobile'))) {
      global.location.href = './mobile-login.html';
      return;
    }
    const dest = nextPage || './index.html';
    global.location.href = `./login.html?next=${encodeURIComponent(dest)}`;
  }

  async function ensureAuth(nextPage) {
    if (!global.fetch || global.location.protocol === 'file:') return null;
    try {
      const tok = getToken();
      const res = await fetch('/api/auth/me', {
        credentials: 'same-origin',
        cache: 'no-store',
        headers: tok ? { Authorization: `Bearer ${tok}` } : {}
      });
      if (res.status === 401) {
        clearSession();
        redirectToLogin(nextPage);
        return false;
      }
      if (!res.ok) return null;
      const data = await res.json();
      return data.user || null;
    } catch (_) {
      return null;
    }
  }

  async function logout() {
    try {
      const tok = getToken();
      await fetch('/api/auth/logout', {
        method: 'POST',
        credentials: 'same-origin',
        headers: tok ? { Authorization: `Bearer ${tok}` } : {}
      });
    } catch (_) {}
    if (sseSource) {
      try { sseSource.close(); } catch (_) {}
    }
    clearSession();
    global.location.href = isMobileRoute() ? './mobile-login.html' : './login.html';
  }

  function notifyListeners(event) {
    listeners.forEach((cb) => {
      try {
        cb(event);
      } catch (_) {
        // Ignore subscriber error
      }
    });
  }

  function onUpdate(cb) {
    listeners.add(cb);
    return () => listeners.delete(cb);
  }

  function getSyncStatus() {
    return { live: isLiveBackend, clients: connectedClients };
  }

  async function postApi(path, payload) {
    if (!global.fetch || global.location.protocol === 'file:') return null;
    try {
      const tok = getToken();
      const headers = { 'Content-Type': 'application/json' };
      if (tok) headers.Authorization = `Bearer ${tok}`;
      const res = await fetch(path, {
        method: 'POST',
        headers,
        credentials: 'same-origin',
        body: JSON.stringify(payload || {})
      });
      if (res.status === 401) {
        clearSession();
        redirectToLogin();
        return null;
      }
      if (!res.ok) return null;
      const data = await res.json();
      if (data && data.state) {
        saveState(data.state);
      }
      isLiveBackend = true;
      return data;
    } catch (_) {
      return null;
    }
  }

  async function fetchServerInfo() {
    if (!global.fetch || global.location.protocol === 'file:') return null;
    try {
      const tok = getToken();
      const res = await fetch('/api/info', {
        cache: 'no-store',
        credentials: 'same-origin',
        headers: tok ? { Authorization: `Bearer ${tok}` } : {}
      });
      if (!res.ok) return null;
      return await res.json();
    } catch (_) {
      return null;
    }
  }

  function connectLiveSync(onStateReplace) {
    if (!global.EventSource || global.location.protocol === 'file:') return;
    if (sseSource) {
      try { sseSource.close(); } catch (_) {}
    }
    try {
      const tok = getToken();
      const url = tok ? `/api/events?token=${encodeURIComponent(tok)}` : '/api/events';
      sseSource = new EventSource(url, { withCredentials: true });
      sseSource.onopen = () => {
        isLiveBackend = true;
        notifyListeners({ type: 'connection', live: true, clients: connectedClients });
      };
      sseSource.onmessage = (evt) => {
        try {
          const data = JSON.parse(evt.data);
          isLiveBackend = true;
          if (typeof data.clients === 'number') connectedClients = data.clients;
          if (data.state) {
            saveState(data.state);
            if (typeof onStateReplace === 'function') onStateReplace(data.state, data.type, data.meta);
          }
          notifyListeners({
            type: data.type || 'state',
            state: data.state,
            meta: data.meta,
            clients: connectedClients,
            live: true
          });
        } catch (_) {
          // Ignore malformed event
        }
      };
      sseSource.onerror = () => {
        isLiveBackend = false;
        notifyListeners({ type: 'connection', live: false, clients: connectedClients });
      };
    } catch (_) {
      isLiveBackend = false;
    }
  }

  function resetState() {
    const fresh = createInitialState();
    saveState(fresh);
    postApi('/api/reset', {});
    return fresh;
  }

  function getSessionSpend(state) {
    return state.transactions
      .filter((tx) => tx.source !== 'trade')
      .reduce((sum, tx) => sum + Number(tx.amount || 0), 0);
  }

  function getPortfolioSummary(state) {
    const stocks = Array.isArray(state.stocks) ? state.stocks : [];
    let invested = 0;
    let value = 0;
    let dayOpen = 0;
    stocks.forEach((s) => {
      invested += Number(s.shares || 0) * Number(s.avgBuy || 0);
      value += Number(s.shares || 0) * Number(s.price || 0);
      dayOpen += Number(s.shares || 0) * Number(s.openPrice || s.price || 0);
    });
    const pnl = value - invested;
    const pnlPct = invested > 0 ? (pnl / invested) * 100 : 0;
    const dayChange = value - dayOpen;
    const dayPct = dayOpen > 0 ? (dayChange / dayOpen) * 100 : 0;
    return { invested, value, pnl, pnlPct, dayChange, dayPct };
  }

  function executeTrade(state, symbol, side, shares) {
    const qty = Math.max(1, Math.floor(Number(shares) || 1));
    const stock = (state.stocks || []).find((s) => s.symbol === symbol);
    if (!stock) return null;
    const dir = side === 'SELL' ? 'SELL' : 'BUY';
    if (dir === 'SELL' && stock.shares < qty) return null;

    const px = Number(stock.price);
    const total = Number((px * qty).toFixed(2));
    if (dir === 'BUY') {
      const oldCost = stock.shares * stock.avgBuy;
      const newShares = stock.shares + qty;
      stock.avgBuy = Number(((oldCost + total) / Math.max(1, newShares)).toFixed(2));
      stock.shares = newShares;
      state.bank.syncedAccountBalance = Math.max(0, Math.round(state.bank.syncedAccountBalance - total));
    } else {
      stock.shares -= qty;
      state.bank.syncedAccountBalance = Math.round(state.bank.syncedAccountBalance + total);
    }

    const timeStr = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const trade = { id: `tr-${Date.now()}`, symbol, side: dir, shares: qty, price: px, total, time: timeStr, timestamp: Date.now() };
    state.trades = state.trades || [];
    state.trades.unshift(trade);
    saveState(state);
    postApi('/api/trade', { symbol, side: dir, shares: qty });
    return trade;
  }

  function getPendingSpend(state) {
    return state.transactions
      .filter((tx) => tx.syncStatus === 'pending')
      .reduce((sum, tx) => sum + Number(tx.amount || 0), 0);
  }

  function getCategoryTotals(state) {
    const totals = {
      Apparel: state.baselineCategoryTotals.Apparel,
      Tech: state.baselineCategoryTotals.Tech,
      Dining: state.baselineCategoryTotals.Dining,
      Groceries: state.baselineCategoryTotals.Groceries,
      Transport: state.baselineCategoryTotals.Transport
    };
    state.transactions.forEach((tx) => {
      if (tx.source === 'trade') return;
      const key = CATEGORY_KEY_MAP[tx.category] || 'Transport';
      totals[key] += Number(tx.amount || 0);
    });
    return totals;
  }

  function getCategorySpentByName(state, categoryName) {
    const totals = getCategoryTotals(state);
    const key = CATEGORY_KEY_MAP[categoryName] || 'Transport';
    return totals[key] || 0;
  }

  function getCategoryRemaining(state, categoryName) {
    const cap = CATEGORY_CAPS[categoryName] || 10000;
    const spent = getCategorySpentByName(state, categoryName);
    return cap - spent;
  }

  /**
   * Evaluates whether a proposed purchase crosses either the session allowance
   * or its category cap so the UI can trigger the mandatory double-confirmation guard.
   */
  function evaluatePurchase(state, amount, category) {
    const numAmount = Number(amount) || 0;
    const currentSpent = getSessionSpend(state);
    const projectedSpent = currentSpent + numAmount;
    const allowanceRemaining = state.mallAllowance - currentSpent;
    const crossesAllowance = projectedSpent > state.mallAllowance;
    const allowanceOverage = Math.max(0, projectedSpent - state.mallAllowance);

    const categoryCap = CATEGORY_CAPS[category] || 10000;
    const categorySpent = getCategorySpentByName(state, category);
    const categoryRemaining = categoryCap - categorySpent;
    const crossesCategoryCap = categorySpent + numAmount > categoryCap;
    const categoryOverage = Math.max(0, categorySpent + numAmount - categoryCap);

    const requiresDoubleConfirm = crossesAllowance || crossesCategoryCap;

    return {
      amount: numAmount,
      category,
      currentSpent,
      projectedSpent,
      allowanceRemaining,
      crossesAllowance,
      allowanceOverage,
      categoryCap,
      categorySpent,
      categoryRemaining,
      crossesCategoryCap,
      categoryOverage,
      requiresDoubleConfirm,
      workHours: Math.max(0.2, numAmount / 740).toFixed(1),
      emi3Month: Math.round(numAmount / 3)
    };
  }

  function addTransaction(state, { name, amount, category, source }) {
    const numAmount = Number(amount);
    if (!numAmount || numAmount <= 0) return null;

    const timeStr = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const tx = {
      id: `tx-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      name: String(name || 'Quick Purchase').trim(),
      amount: Math.round(numAmount),
      category: category || 'Style & Apparel',
      time: timeStr,
      timestamp: Date.now(),
      source: source || state.environment || 'mall',
      syncStatus: 'pending'
    };
    state.transactions.unshift(tx);
    saveState(state);
    postApi('/api/tx', {
      name: tx.name,
      amount: tx.amount,
      category: tx.category,
      source: tx.source,
      wishlistId: arguments[1] && arguments[1].wishlistId ? arguments[1].wishlistId : null
    });
    return tx;
  }

  function addWishlistItem(state, item) {
    const entry = {
      id: `wl-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      title: item.title,
      price: Number(item.price) || 0,
      category: item.category || 'Style & Apparel',
      source: item.source || state.environment || 'mall',
      addedAt: Date.now(),
      expiresAt: Date.now() + 24 * 60 * 60 * 1000
    };
    state.wishlist.unshift(entry);
    saveState(state);
    postApi('/api/wishlist/add', entry);
    return entry;
  }

  function removeWishlistItem(state, id) {
    state.wishlist = state.wishlist.filter((item) => item.id !== id);
    saveState(state);
    postApi('/api/wishlist/remove', { id });
  }

  function setBankInterval(state, hours) {
    const numeric = Number(hours);
    state.bank.intervalHours = Number.isFinite(numeric) ? numeric : 3;
    if (state.bank.intervalHours > 0) {
      state.bank.nextSyncAt = Date.now() + state.bank.intervalHours * 3600 * 1000;
    } else {
      state.bank.nextSyncAt = null;
    }
    saveState(state);
    postApi('/api/bank/interval', { hours: state.bank.intervalHours });
  }

  function setEnvironment(state, envId) {
    state.environment = envId === 'street' ? 'street' : 'mall';
    saveState(state);
    postApi('/api/env', { environment: state.environment });
  }

  function setDay(state, day) {
    state.currentDay = Math.max(1, Math.min(30, Number(day) || 14));
    saveState(state);
    postApi('/api/day', { day: state.currentDay });
  }

  /**
   * Reconciles ONLY real pending transactions against the bank balance (no random fake entries).
   */
  function performBankSync(state) {
    const now = Date.now();
    const pendingItems = state.transactions.filter((tx) => tx.syncStatus === 'pending');
    const pendingTotal = pendingItems.reduce((sum, tx) => sum + Number(tx.amount || 0), 0);

    pendingItems.forEach((tx) => {
      tx.syncStatus = 'synced';
    });

    state.bank.syncedAccountBalance = Math.max(0, state.bank.syncedAccountBalance - pendingTotal);
    state.bank.lastSyncedAt = now;
    state.bank.syncCount += 1;
    state.bank.nextSyncAt =
      state.bank.intervalHours > 0 ? now + state.bank.intervalHours * 3600 * 1000 : null;

    saveState(state);
    postApi('/api/bank/sync', {});
    return {
      settledCount: pendingItems.length,
      settledTotal: pendingTotal,
      pulledTx: null,
      syncedBalance: state.bank.syncedAccountBalance
    };
  }

  function formatCountdown(msRemaining) {
    if (msRemaining === null || msRemaining === undefined) return 'Manual only';
    const totalSec = Math.max(0, Math.floor(msRemaining / 1000));
    const hrs = Math.floor(totalSec / 3600);
    const mins = Math.floor((totalSec % 3600) / 60);
    const secs = totalSec % 60;
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }

  function formatINR(num) {
    const abs = Math.abs(Math.round(Number(num) || 0));
    const sign = Number(num) < 0 ? '-' : '';
    return `${sign}₹${abs.toLocaleString('en-IN')}`;
  }

  function formatRelativeTime(ts) {
    const diffMin = Math.max(0, Math.floor((Date.now() - ts) / 60000));
    if (diffMin < 1) return 'just now';
    if (diffMin < 60) return `${diffMin}m ago`;
    const hrs = Math.floor(diffMin / 60);
    return `${hrs}h ${diffMin % 60}m ago`;
  }

  /**
   * Computes projected category spending for any day 1..30 using a realistic
   * weekday/weekend weighted cumulative curve instead of linear scaling.
   */
  function getTotalsForDay(state, day) {
    const base = getCategoryTotals(state);
    const targetDay = Math.max(1, Math.min(30, Number(day) || 14));
    const weightForDay = (d) => {
      const dow = d % 7;
      // Weekend spikes (Sat/Sun)
      return dow === 6 || dow === 0 ? 1.55 : dow === 5 ? 1.25 : 0.85;
    };
    let cumTarget = 0;
    let cumRef = 0;
    for (let d = 1; d <= 30; d++) {
      const w = weightForDay(d);
      if (d <= targetDay) cumTarget += w;
      if (d <= 14) cumRef += w;
    }
    const factor = cumTarget / cumRef;
    const out = {};
    Object.keys(base).forEach((k) => {
      out[k] = Math.round(base[k] * factor);
    });
    return out;
  }

  global.AuraStore = {
    STORAGE_KEY,
    ENVIRONMENTS,
    CATEGORY_CAPS,
    CATEGORY_KEY_MAP,
    loadState,
    saveState,
    resetState,
    getSessionSpend,
    getPortfolioSummary,
    executeTrade,
    getPendingSpend,
    getCategoryTotals,
    getCategorySpentByName,
    getCategoryRemaining,
    evaluatePurchase,
    addTransaction,
    addWishlistItem,
    removeWishlistItem,
    setBankInterval,
    setEnvironment,
    setDay,
    performBankSync,
    connectLiveSync,
    fetchServerInfo,
    ensureAuth,
    logout,
    getToken,
    onUpdate,
    getSyncStatus,
    formatCountdown,
    formatINR,
    formatRelativeTime,
    getTotalsForDay
  };
})(window);
