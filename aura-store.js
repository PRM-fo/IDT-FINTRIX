/**
 * FINTRIX — Shared State, Category Caps, Stocks Portfolio & Supabase Realtime Store
 * Runs 100% natively in the browser (ideal for Vercel static hosting) backed by
 * Supabase Auth + PostgreSQL (with strict RLS) + Supabase Realtime.
 */
(function (global) {
  'use strict';

  const STORAGE_KEY = 'fintrix_state_v4';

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

  const DEFAULT_HOLDINGS = [
    ['RELIANCE', 'Reliance Industries', 'NSE', 2945.5, 12, 2870.0, 0.0065],
    ['TCS', 'Tata Consultancy', 'NSE', 4118.2, 6, 3985.0, 0.006],
    ['INFY', 'Infosys Ltd', 'NSE', 1842.75, 18, 1790.0, 0.0075],
    ['HDFCBANK', 'HDFC Bank', 'NSE', 1712.4, 20, 1680.0, 0.0055],
    ['TATAMOTORS', 'Tata Motors', 'NSE', 948.6, 25, 962.0, 0.0095],
    ['ZOMATO', 'Zomato Ltd', 'NSE', 268.3, 80, 241.0, 0.012]
  ];

  // --- Supabase Client Bootstrap ---
  let sb = null;
  let currentUser = null;
  let realtimeChannel = null;
  let stockTickTimer = null;
  let isLiveBackend = false;
  let reloadDebounce = null;
  let currentStateCache = null;

  function getClient() {
    if (sb) return sb;
    const cfg = global.FINTRIX_SUPABASE;
    if (global.supabase && cfg && cfg.url && cfg.publishableKey) {
      sb = global.supabase.createClient(cfg.url, cfg.publishableKey, {
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
      });
    }
    return sb;
  }

  function uid() {
    return currentUser ? currentUser.id : null;
  }

  function randId(prefix) {
    return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  }

  function makeSeedHistory(base, vol, count) {
    const arr = [];
    let p = Number(base) || 1000;
    for (let i = 0; i < count; i++) {
      p = Math.max(10, Number((p * (1 + (Math.random() - 0.5) * 2 * vol)).toFixed(2)));
      arr.push(p);
    }
    return arr;
  }

  function makeInitialStocks() {
    return DEFAULT_HOLDINGS.map(([symbol, name, exchange, price, shares, avgBuy, volatility]) => {
      const history = makeSeedHistory(price, volatility, 40);
      const cur = history[history.length - 1];
      return {
        symbol, name, exchange, price: cur, openPrice: price,
        prevPrice: history[history.length - 2] || cur, shares, avgBuy, volatility, history
      };
    });
  }

  function createInitialState() {
    const now = Date.now();
    const intervalHours = 3;
    return {
      user: currentUser
        ? { id: currentUser.id, email: currentUser.email, displayName: (currentUser.user_metadata && currentUser.user_metadata.display_name) || currentUser.email.split('@')[0] }
        : null,
      environment: 'mall',
      mallAllowance: 20000,
      streetAllowance: 20000,
      allowancesResetAt: null,
      openingBalanceSent: false,
      openingBalanceAmount: null,
      monthlyIncome: 65000,
      savingsGoal: 25000,
      currentDay: 14,
      wishlist: [],
      stocks: makeInitialStocks(),
      trades: [],
      transactions: [],
      bank: {
        bankName: 'HDFC Bank (Linked Account)',
        accountMask: '•••• 4821',
        connected: true,
        intervalHours,
        lastSyncedAt: now - 42 * 60 * 1000,
        nextSyncAt: now + (intervalHours * 3600 - 42 * 60) * 1000,
        syncedAccountBalance: 48250,
        syncCount: 0,
        eventCursor: 0
      },
      baselineCategoryTotals: {
        Apparel: 2210, Tech: 6800, Dining: 3020, Groceries: 290, Transport: 1980
      }
    };
  }

  function loadState() {
    if (currentStateCache) return currentStateCache;
    try {
      const raw = global.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.bank && Array.isArray(parsed.transactions)) {
          if (!Array.isArray(parsed.stocks) || !parsed.stocks.length) parsed.stocks = makeInitialStocks();
          if (!Array.isArray(parsed.trades)) parsed.trades = [];
          if (parsed.mallAllowance === undefined) parsed.mallAllowance = 20000;
          if (parsed.streetAllowance === undefined) parsed.streetAllowance = Number(parsed.mallAllowance ?? 20000);
          if (parsed.allowancesResetAt === undefined) parsed.allowancesResetAt = null;
          currentStateCache = parsed;
          return parsed;
        }
      }
    } catch (_) {}
    const fresh = createInitialState();
    currentStateCache = fresh;
    return fresh;
  }

  function saveState(state) {
    currentStateCache = state;
    try {
      global.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (_) {}
  }

  function clearLocalCache() {
    currentStateCache = null;
    try { global.localStorage.removeItem(STORAGE_KEY); } catch (_) {}
    try { global.localStorage.removeItem('fintrix_pending_web_trades_v1'); } catch (_) {}
  }

  function redirectToLogin(nextPage) {
    const dest = nextPage || './index.html';
    global.location.href = `./login.html?next=${encodeURIComponent(dest)}`;
  }

  // --- Supabase Auth API ---
  async function signIn(email, password) {
    const client = getClient();
    if (!client) return { error: 'Supabase client not loaded.' };
    const { data, error } = await client.auth.signInWithPassword({ email, password });
    if (error) return { error: error.message };
    currentUser = data.user;
    await fetchAndHydrateState(true);
    return { user: formatUser(data.user), state: loadState() };
  }

  async function sendWelcomeEmailIfNeeded() {
    const client = getClient();
    if (!client || !currentUser) return;
    if (currentStateCache && currentStateCache.welcomeEmailSent) return;
    try {
      const { data, error } = await client.functions.invoke('send-welcome-email', {
        body: { origin: global.location.origin }
      });
      if (error) {
        console.warn('[AuraStore] Welcome email skipped/failed:', error.message || error);
        return;
      }
      if (data && data.ok) {
        if (currentStateCache) {
          currentStateCache.welcomeEmailSent = true;
          saveState(currentStateCache);
        }
      }
    } catch (err) {
      console.warn('[AuraStore] Welcome email error:', (err && err.message) || err);
    }
  }

  async function signUp(email, password, displayName) {
    const client = getClient();
    if (!client) return { error: 'Supabase client not loaded.' };
    const { data, error } = await client.auth.signUp({
      email,
      password,
      options: { data: { display_name: displayName || email.split('@')[0] } }
    });
    if (error) return { error: error.message };
    if (data.session && data.user) {
      currentUser = data.user;
      await seedStarterDataForUser(data.user);
      await fetchAndHydrateState(true);
      sendWelcomeEmailIfNeeded();
      return { user: formatUser(data.user), state: loadState(), needsEmailConfirm: false };
    }
    return { user: data.user ? formatUser(data.user) : null, needsEmailConfirm: true };
  }

  function formatGoogleIdTokenError(err) {
    const raw = (err && err.message) ? err.message : String(err || 'Supabase Google sign-in failed.');
    const lower = raw.toLowerCase();
    if (lower.includes('not enabled') || lower.includes('unsupported provider')) {
      return `Supabase Google provider is disabled (${raw}). Fix: Supabase Dashboard → Authentication → Sign In / Providers → Google → toggle ON.`;
    }
    if (lower.includes('nonce')) {
      return `Supabase rejected the Firebase Google token nonce (${raw}). Fix: Supabase Dashboard → Authentication → Sign In / Providers → Google → enable "Skip nonce check".`;
    }
    if (lower.includes('audience') || lower.includes('client_id') || lower.includes('client id') || lower.includes('invalid id token') || lower.includes('bad id token')) {
      return `Google Client ID is not authorized in Supabase (${raw}). Fix: Supabase Dashboard → Authentication → Sign In / Providers → Google → add the Web OAuth Client ID from Google Cloud project gen-lang-client-0603982153 to "Client IDs".`;
    }
    return `Supabase Google sign-in failed: ${raw}. Check Supabase Dashboard → Authentication → Sign In / Providers → Google (enabled, Web Client ID added, and "Skip nonce check" ON).`;
  }

  async function signInWithGoogleIdToken(idToken) {
    const client = getClient();
    if (!client) return { error: 'Supabase client not loaded.' };
    if (!idToken) {
      return { error: 'Firebase Google sign-in did not return an ID token (GoogleAuthProvider.credentialFromResult(result).idToken was empty).' };
    }
    const { data, error } = await client.auth.signInWithIdToken({
      provider: 'google',
      token: idToken
    });
    if (error) {
      console.error('[AuraStore] signInWithIdToken failed:', error);
      return { error: formatGoogleIdTokenError(error), rawError: error.message };
    }
    currentUser = data.user;
    await fetchAndHydrateState(true);
    isLiveBackend = true;
    return { user: formatUser(data.user), state: loadState() };
  }

  function formatUser(u) {
    if (!u) return null;
    return {
      id: u.id,
      email: u.email,
      displayName: (u.user_metadata && u.user_metadata.display_name) || (u.email ? u.email.split('@')[0] : 'Investor')
    };
  }

  async function ensureAuth(nextPage) {
    const client = getClient();
    if (!client) return null;
    const { data, error } = await client.auth.getSession();
    if (error || !data || !data.session || !data.session.user) {
      clearLocalCache();
      redirectToLogin(nextPage);
      return false;
    }
    currentUser = data.session.user;
    await fetchAndHydrateState(true);
    isLiveBackend = true;
    return formatUser(currentUser);
  }

  async function logout(shouldRedirect = true) {
    const client = getClient();
    if (realtimeChannel && client) {
      try { await client.removeChannel(realtimeChannel); } catch (_) {}
      realtimeChannel = null;
    }
    if (stockTickTimer) {
      clearInterval(stockTickTimer);
      stockTickTimer = null;
    }
    if (client) {
      try { await client.auth.signOut(); } catch (_) {}
    }
    if (global.FintrixFirebase && typeof global.FintrixFirebase.signOutFromFintrix === 'function') {
      try { await global.FintrixFirebase.signOutFromFintrix(); } catch (_) {}
    }
    currentUser = null;
    isLiveBackend = false;
    clearLocalCache();
    if (shouldRedirect) {
      global.location.href = './login.html';
    }
  }

  // --- First-Login Starter Data Seed (Strict RLS — runs as the signed-in user) ---
  async function seedStarterDataForUser(user) {
    const client = getClient();
    if (!client || !user) return;
    const now = Date.now();
    const displayName = (user.user_metadata && user.user_metadata.display_name) || (user.email ? user.email.split('@')[0] : 'Investor');

    await client.from('user_settings').upsert({
      user_id: user.id,
      display_name: displayName,
      environment: 'mall',
      mall_allowance: 20000,
      monthly_income: 65000,
      savings_goal: 25000,
      current_day: 14,
      bank_name: 'HDFC Bank (Linked Account)',
      account_mask: '•••• 4821',
      interval_hours: 3,
      last_synced_at: now - 42 * 60 * 1000,
      next_sync_at: now + (3 * 3600 - 42 * 60) * 1000,
      synced_account_balance: 48250,
      sync_count: 1,
      baseline_json: { Apparel: 2210, Tech: 6800, Dining: 3020, Groceries: 290, Transport: 1980 }
    }, { onConflict: 'user_id' });

    const seedTx = [
      { id: `${user.id}-tx-1`, user_id: user.id, name: 'Nature’s Basket Gourmet', amount: 4810, category: 'Groceries', time_label: '12:50 PM', timestamp_ms: now - 35 * 60000, source: 'mall', sync_status: 'synced' },
      { id: `${user.id}-tx-2`, user_id: user.id, name: 'Uniqlo Supima Tee', amount: 1990, category: 'Style & Apparel', time_label: '12:15 PM', timestamp_ms: now - 70 * 60000, source: 'mall', sync_status: 'synced' },
      { id: `${user.id}-tx-3`, user_id: user.id, name: 'Uber Premier — Mall', amount: 420, category: 'Transport', time_label: '11:45 AM', timestamp_ms: now - 100 * 60000, source: 'mall', sync_status: 'synced' },
      { id: `${user.id}-tx-4`, user_id: user.id, name: 'Blue Tokai Cortado', amount: 280, category: 'Dining & Cafes', time_label: '11:10 AM', timestamp_ms: now - 135 * 60000, source: 'mall', sync_status: 'synced' }
    ];
    await client.from('transactions').upsert(seedTx, { onConflict: 'id' });

    const seedHoldings = DEFAULT_HOLDINGS.map(([symbol, , , , shares, avg_buy]) => ({
      user_id: user.id, symbol, shares, avg_buy
    }));
    await client.from('holdings').upsert(seedHoldings, { onConflict: 'user_id,symbol' });

    const seedTrades = [
      { id: `${user.id}-tr-1`, user_id: user.id, symbol: 'RELIANCE', side: 'BUY', shares: 2, price: 2912.4, total: 5824.8, time_label: '11:05 AM', timestamp_ms: now - 140 * 60000 },
      { id: `${user.id}-tr-2`, user_id: user.id, symbol: 'ZOMATO', side: 'BUY', shares: 30, price: 259.8, total: 7794.0, time_label: '10:30 AM', timestamp_ms: now - 175 * 60000 },
      { id: `${user.id}-tr-3`, user_id: user.id, symbol: 'TATAMOTORS', side: 'SELL', shares: 5, price: 954.1, total: 4770.5, time_label: '09:42 AM', timestamp_ms: now - 220 * 60000 }
    ];
    await client.from('trades').upsert(seedTrades, { onConflict: 'id' });
  }

  // --- Hydrate Canonical State from Supabase Postgres ---
  async function fetchAndHydrateState(seedIfMissing = false) {
    const client = getClient();
    const userId = uid();
    if (!client || !userId) return loadState();

    const [stRes, txRes, wlRes, trRes, stockRes, holdRes] = await Promise.all([
      client.from('user_settings').select('*').eq('user_id', userId).maybeSingle(),
      client.from('transactions').select('*').eq('user_id', userId).order('timestamp_ms', { ascending: false }).limit(120),
      client.from('wishlist').select('*').eq('user_id', userId).order('added_at', { ascending: false }),
      client.from('trades').select('*').eq('user_id', userId).order('timestamp_ms', { ascending: false }).limit(60),
      client.from('stocks').select('*').order('symbol', { ascending: true }),
      client.from('holdings').select('*').eq('user_id', userId)
    ]);

    if (!stRes.data && seedIfMissing) {
      await seedStarterDataForUser(currentUser);
      const hydrated = await fetchAndHydrateState(false);
      // Fires once for brand-new users (covers first-time Google sign-in & confirmed email signups).
      sendWelcomeEmailIfNeeded();
      return hydrated;
    }

    const prevStocks = (currentStateCache && currentStateCache.stocks) || [];
    const holdMap = new Map((holdRes.data || []).map((h) => [h.symbol, h]));
    const stocks = (stockRes.data || []).map((s) => {
      const prev = prevStocks.find((p) => p.symbol === s.symbol);
      const hold = holdMap.get(s.symbol);
      const price = prev ? prev.price : Number(s.price);
      const history = prev && Array.isArray(prev.history) && prev.history.length > 5
        ? prev.history
        : makeSeedHistory(Number(s.price), Number(s.volatility || 0.007), 40);
      return {
        symbol: s.symbol,
        name: s.name,
        exchange: s.exchange,
        price,
        openPrice: Number(s.open_price),
        prevPrice: prev ? prev.prevPrice : price,
        volatility: Number(s.volatility || 0.007),
        shares: hold ? Number(hold.shares) : 0,
        avgBuy: hold ? Number(hold.avg_buy) : Number(s.price),
        history
      };
    });

    const settings = stRes.data || {};
    const prevCached = currentStateCache || {};
    const hasStreetCol = Object.prototype.hasOwnProperty.call(settings, 'street_allowance');
    const hasResetCol = Object.prototype.hasOwnProperty.call(settings, 'allowances_reset_at');
    const mallAllowanceVal = Number(settings.mall_allowance ?? prevCached.mallAllowance ?? 20000);
    const streetAllowanceVal = hasStreetCol && settings.street_allowance !== null && settings.street_allowance !== undefined
      ? Number(settings.street_allowance)
      : Number(prevCached.streetAllowance ?? mallAllowanceVal);
    const resetAtVal = hasResetCol
      ? (settings.allowances_reset_at !== null && settings.allowances_reset_at !== undefined ? Number(settings.allowances_reset_at) : null)
      : (prevCached.allowancesResetAt !== undefined ? prevCached.allowancesResetAt : null);
    const hasOpeningFlagCol = Object.prototype.hasOwnProperty.call(settings, 'opening_balance_sent');
    const hasOpeningAmtCol = Object.prototype.hasOwnProperty.call(settings, 'opening_balance_amount');
    const openingBalanceSentVal = hasOpeningFlagCol
      ? Boolean(settings.opening_balance_sent)
      : Boolean(prevCached.openingBalanceSent);
    const openingBalanceAmountVal = hasOpeningAmtCol
      ? (settings.opening_balance_amount !== null && settings.opening_balance_amount !== undefined ? Number(settings.opening_balance_amount) : null)
      : (prevCached.openingBalanceAmount ?? null);
    const hasWelcomeCol = Object.prototype.hasOwnProperty.call(settings, 'welcome_email_sent');
    const welcomeEmailSentVal = hasWelcomeCol
      ? Boolean(settings.welcome_email_sent)
      : Boolean(prevCached.welcomeEmailSent);

    const state = {
      user: formatUser(currentUser),
      environment: settings.environment || 'mall',
      mallAllowance: mallAllowanceVal,
      streetAllowance: streetAllowanceVal,
      allowancesResetAt: resetAtVal,
      openingBalanceSent: openingBalanceSentVal,
      openingBalanceAmount: openingBalanceAmountVal,
      welcomeEmailSent: welcomeEmailSentVal,
      monthlyIncome: Number(settings.monthly_income ?? 65000),
      savingsGoal: Number(settings.savings_goal ?? 25000),
      currentDay: Number(settings.current_day ?? 14),
      baselineCategoryTotals: settings.baseline_json || { Apparel: 2210, Tech: 6800, Dining: 3020, Groceries: 290, Transport: 1980 },
      bank: {
        bankName: settings.bank_name || 'HDFC Bank (Linked Account)',
        accountMask: settings.account_mask || '•••• 4821',
        connected: true,
        intervalHours: Number(settings.interval_hours ?? 3),
        lastSyncedAt: Number(settings.last_synced_at ?? Date.now()),
        nextSyncAt: settings.next_sync_at ? Number(settings.next_sync_at) : null,
        syncedAccountBalance: Number(settings.synced_account_balance ?? 48250),
        syncCount: Number(settings.sync_count ?? 0),
        eventCursor: 0
      },
      transactions: (txRes.data || []).map((r) => ({
        id: r.id,
        firestoreId: r.firestore_id || (typeof r.id === 'string' && r.id.startsWith('fb-') ? r.id.slice(3) : null),
        name: r.name,
        amount: Number(r.amount),
        category: r.category,
        time: r.time_label,
        timestamp: Number(r.timestamp_ms),
        source: r.source,
        syncStatus: r.sync_status
      })),
      wishlist: (wlRes.data || []).map((r) => ({
        id: r.id, title: r.title, price: Number(r.price), category: r.category,
        source: r.source, addedAt: Number(r.added_at), expiresAt: Number(r.expires_at)
      })),
      trades: (trRes.data || []).map((r) => {
        const prev = ((currentStateCache && currentStateCache.trades) || []).find((p) => p.id === r.id);
        const isAndroid = r.source === 'android' || (typeof r.id === 'string' && r.id.startsWith('fbt-'));
        return {
          id: r.id,
          firestoreId: isAndroid && typeof r.id === 'string' && r.id.startsWith('fbt-') ? r.id.slice(4) : r.id,
          symbol: r.symbol,
          side: r.side,
          shares: Number(r.shares),
          price: Number(r.price),
          total: Number(r.total),
          time: r.time_label,
          timestamp: Number(r.timestamp_ms),
          source: isAndroid ? 'android' : (r.source || (prev && prev.source) || 'web'),
          syncStatus: isAndroid ? 'synced' : (r.sync_status || (prev && prev.syncStatus) || 'synced'),
          syncError: r.sync_error || (prev && prev.syncError) || null
        };
      }),
      stocks: stocks.length ? stocks : makeInitialStocks()
    };

    saveState(state);
    isLiveBackend = true;
    return state;
  }

  // --- Supabase Realtime Subscription + Smooth 2s Stock Ticker ---
  const listeners = new Set();
  function onUpdate(cb) { listeners.add(cb); return () => listeners.delete(cb); }
  function getSyncStatus() { return { live: isLiveBackend, clients: isLiveBackend ? 1 : 0 }; }

  async function fetchServerInfo() {
    return { desktopUrl: global.location.href, clients: 1 };
  }

  function connectLiveSync(onStateReplace) {
    const client = getClient();
    const userId = uid();
    if (!client || !userId) return;

    if (realtimeChannel) {
      try { client.removeChannel(realtimeChannel); } catch (_) {}
    }

    const triggerReload = (evtType) => {
      clearTimeout(reloadDebounce);
      reloadDebounce = setTimeout(async () => {
        const fresh = await fetchAndHydrateState(false);
        if (typeof onStateReplace === 'function') onStateReplace(fresh, evtType, null);
        listeners.forEach((cb) => { try { cb({ type: evtType, state: fresh, live: true }); } catch (_) {} });
      }, 120);
    };

    realtimeChannel = client
      .channel(`fintrix-user-${userId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'user_settings', filter: `user_id=eq.${userId}` }, () => triggerReload('settings_updated'))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'transactions', filter: `user_id=eq.${userId}` }, () => triggerReload('tx_added'))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'wishlist', filter: `user_id=eq.${userId}` }, () => triggerReload('wishlist_updated'))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'holdings', filter: `user_id=eq.${userId}` }, () => triggerReload('trade_executed'))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'trades', filter: `user_id=eq.${userId}` }, () => triggerReload('trade_executed'))
      .subscribe((status) => {
        isLiveBackend = status === 'SUBSCRIBED';
        if (typeof onStateReplace === 'function') onStateReplace(loadState(), 'connected', null);
      });

    // Smooth 2s live market simulation ticks for real-time rising/falling AR charts
    if (stockTickTimer) clearInterval(stockTickTimer);
    stockTickTimer = setInterval(() => {
      const st = loadState();
      if (!st || !Array.isArray(st.stocks)) return;
      st.stocks.forEach((s) => {
        const vol = Number(s.volatility || 0.007);
        const cur = Number(s.price);
        const drift = (Number(s.openPrice) - cur) / Math.max(Number(s.openPrice), 1) * 0.04;
        const shock = (Math.random() - 0.5) * 2 * vol * 0.85;
        const nxt = Math.max(10, Number((cur * (1 + drift + shock)).toFixed(2)));
        s.prevPrice = cur;
        s.price = nxt;
        s.history = [...(s.history || []), nxt].slice(-60);
      });
      saveState(st);
      if (typeof onStateReplace === 'function') onStateReplace(st, 'stock_tick', null);
    }, 2000);
  }

  // --- Financial Calculations ---
  function getAllowanceLimit(state, env) {
    const target = env || (state && state.environment) || 'mall';
    return target === 'street'
      ? Number(state.streetAllowance ?? state.mallAllowance ?? 20000)
      : Number(state.mallAllowance ?? 20000);
  }

  function getSessionSpend(state, env) {
    const resetAt = state && state.allowancesResetAt ? Number(state.allowancesResetAt) : 0;
    return (state.transactions || [])
      .filter((tx) => {
        if (tx.source === 'trade') return false;
        if (resetAt && Number(tx.timestamp || 0) <= resetAt) return false;
        if (env === 'street') return tx.source === 'street';
        if (env === 'mall') return tx.source !== 'street';
        return true;
      })
      .reduce((sum, tx) => sum + Number(tx.amount || 0), 0);
  }

  function getPendingSpend(state) {
    return (state.transactions || [])
      .filter((tx) => tx.syncStatus === 'pending')
      .reduce((sum, tx) => sum + Number(tx.amount || 0), 0);
  }

  function getAvailableWalletBalance(state) {
    const synced = state && state.bank ? Number(state.bank.syncedAccountBalance) : NaN;
    if (!Number.isFinite(synced)) return null;
    const pending = getPendingSpend(state);
    return Math.max(0, Math.round(synced - (Number.isFinite(pending) ? pending : 0)));
  }

  function getPortfolioSummary(state) {
    const stocks = Array.isArray(state.stocks) ? state.stocks : [];
    let invested = 0, value = 0, dayOpen = 0;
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

  function getCategoryTotals(state, env) {
    const includeBaseline = !env;
    const resetAt = env && state && state.allowancesResetAt ? Number(state.allowancesResetAt) : 0;
    const base = includeBaseline
      ? (state.baselineCategoryTotals || { Apparel: 0, Tech: 0, Dining: 0, Groceries: 0, Transport: 0 })
      : { Apparel: 0, Tech: 0, Dining: 0, Groceries: 0, Transport: 0 };
    const totals = {
      Apparel: Number(base.Apparel) || 0,
      Tech: Number(base.Tech) || 0,
      Dining: Number(base.Dining) || 0,
      Groceries: Number(base.Groceries) || 0,
      Transport: Number(base.Transport) || 0
    };
    (state.transactions || []).forEach((tx) => {
      if (tx.source === 'trade') return;
      if (resetAt && Number(tx.timestamp || 0) <= resetAt) return;
      if (env === 'street' && tx.source !== 'street') return;
      if (env === 'mall' && tx.source === 'street') return;
      const amt = Number(tx.amount);
      if (!Number.isFinite(amt)) return;
      const key = CATEGORY_KEY_MAP[tx.category];
      if (!key) return;
      totals[key] += amt;
    });
    return totals;
  }

  function getCategorySpentByName(state, categoryName, env) {
    const key = CATEGORY_KEY_MAP[categoryName];
    if (!key) return null;
    const totals = getCategoryTotals(state, env);
    return Number.isFinite(totals[key]) ? totals[key] : 0;
  }

  function getCategoryRemaining(state, categoryName, env) {
    const cap = Object.prototype.hasOwnProperty.call(CATEGORY_CAPS, categoryName)
      ? Number(CATEGORY_CAPS[categoryName])
      : null;
    if (cap === null || !Number.isFinite(cap)) return null;
    const spent = getCategorySpentByName(state, categoryName, env);
    return spent === null ? null : cap - spent;
  }

  function evaluatePurchase(state, amount, category, env) {
    const numAmount = Number(amount);
    const activeEnv = (env || (state && state.environment)) === 'street' ? 'street' : 'mall';
    const rawLimit = getAllowanceLimit(state, activeEnv);
    const hasValidAmount = Number.isFinite(numAmount) && numAmount >= 0;
    const hasValidLimit = Number.isFinite(rawLimit);
    const currentSpent = getSessionSpend(state, activeEnv);
    const hasValidSpent = Number.isFinite(currentSpent);

    const hasAllowanceData = hasValidAmount && hasValidLimit && hasValidSpent;
    const allowanceRemaining = hasAllowanceData ? rawLimit - currentSpent : null;
    const projectedSpent = hasAllowanceData ? currentSpent + numAmount : null;
    const crossesAllowance = hasAllowanceData ? numAmount > allowanceRemaining : false;
    const allowanceOverage = crossesAllowance ? numAmount - allowanceRemaining : 0;

    const rawCatCap = Object.prototype.hasOwnProperty.call(CATEGORY_CAPS, category)
      ? Number(CATEGORY_CAPS[category])
      : null;
    const hasValidCatCap = rawCatCap !== null && Number.isFinite(rawCatCap);
    const categorySpent = hasValidCatCap ? getCategorySpentByName(state, category, activeEnv) : null;
    const hasCategoryData = hasValidAmount && hasValidCatCap && categorySpent !== null && Number.isFinite(categorySpent);
    const categoryRemaining = hasCategoryData ? rawCatCap - categorySpent : null;
    const crossesCategoryCap = hasCategoryData ? numAmount > categoryRemaining : false;
    const categoryOverage = crossesCategoryCap ? numAmount - categoryRemaining : 0;

    const walletBalance = getAvailableWalletBalance(state);
    const hasWalletData = hasValidAmount && walletBalance !== null && Number.isFinite(walletBalance);
    const insufficientBalance = hasWalletData ? numAmount > walletBalance : false;
    const balanceShortfall = insufficientBalance ? numAmount - walletBalance : 0;
    const usableNow = hasAllowanceData && hasWalletData
      ? Math.min(Math.max(0, allowanceRemaining), walletBalance)
      : hasWalletData
        ? walletBalance
        : hasAllowanceData
          ? Math.max(0, allowanceRemaining)
          : null;
    const limitedByBalance = hasAllowanceData && hasWalletData && walletBalance < Math.max(0, allowanceRemaining);

    const isUnknown = !hasAllowanceData && !hasCategoryData && !hasWalletData;
    const blockReason = insufficientBalance
      ? 'Insufficient balance'
      : crossesAllowance
        ? 'Crosses allowance'
        : crossesCategoryCap
          ? 'Crosses category cap'
          : null;

    return {
      env: activeEnv,
      amount: hasValidAmount ? numAmount : 0,
      category,
      currentSpent: hasValidSpent ? currentSpent : 0,
      projectedSpent: projectedSpent ?? 0,
      allowanceLimit: hasValidLimit ? rawLimit : null,
      allowanceRemaining,
      crossesAllowance,
      allowanceOverage,
      walletBalance,
      insufficientBalance,
      balanceShortfall,
      usableNow,
      limitedByBalance,
      blockReason,
      categoryCap: hasValidCatCap ? rawCatCap : null,
      categorySpent,
      categoryRemaining,
      crossesCategoryCap,
      categoryOverage,
      isUnknown,
      requiresDoubleConfirm: insufficientBalance || crossesAllowance || crossesCategoryCap,
      workHours: hasValidAmount ? Math.max(0.2, numAmount / 740).toFixed(1) : '—',
      emi3Month: hasValidAmount ? Math.round(numAmount / 3) : 0
    };
  }

  // --- Mutations (Optimistic Local Update + Persisted to Supabase Postgres) ---
  function addTransaction(state, { name, amount, category, source, wishlistId }) {
    const numAmount = Number(amount);
    if (!Number.isFinite(numAmount) || numAmount <= 0 || numAmount > 10000000) return null;
    const cleanName = String(name || 'Quick Purchase').trim().slice(0, 80);
    if (!cleanName) return null;
    const cleanCategory = String(category || 'Style & Apparel').trim().slice(0, 40) || 'Other';
    const now = Date.now();
    const timeStr = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const tx = {
      id: randId('tx'),
      name: cleanName,
      amount: Math.round(numAmount),
      category: cleanCategory,
      time: timeStr,
      timestamp: now,
      source: source || state.environment || 'mall',
      syncStatus: 'pending'
    };
    state.transactions.unshift(tx);
    if (wishlistId) state.wishlist = state.wishlist.filter((w) => w.id !== wishlistId);
    saveState(state);

    const client = getClient();
    const userId = uid();
    if (client && userId) {
      client.from('transactions').insert({
        id: tx.id, user_id: userId, name: tx.name, amount: tx.amount,
        category: tx.category, time_label: tx.time, timestamp_ms: tx.timestamp,
        source: tx.source, sync_status: tx.syncStatus
      }).then(() => {});
      if (wishlistId) client.from('wishlist').delete().eq('user_id', userId).eq('id', wishlistId).then(() => {});
    }

    // Always attempt mirroring simulated purchases to Fintrix Android Firestore DB and surface REAL diagnostics (never fail silently!).
    if (global.FintrixFirebase && typeof global.FintrixFirebase.syncSimulatedPurchase === 'function') {
      global.FintrixFirebase.syncSimulatedPurchase({
        merchant: tx.name,
        amount: tx.amount,
        category: tx.category,
        dateMillis: tx.timestamp,
        note: 'Simulated on web'
      }).then((res) => {
        if (!res.ok) {
          console.error('[FINTRIX Android Sync] Purchase NOT mirrored to Android:', res.error);
        }
        global.dispatchEvent(new CustomEvent('fintrix-android-sync-result', { detail: { tx, res } }));
      }).catch((err) => {
        const msg = err && err.message ? err.message : 'Android Firestore sync failed.';
        console.error('[FINTRIX Android Sync] Unexpected error:', err);
        global.dispatchEvent(new CustomEvent('fintrix-android-sync-result', { detail: { tx, res: { ok: false, error: msg } } }));
      });
    } else {
      console.warn('[FINTRIX Android Sync] Firebase bridge not loaded yet.');
      global.dispatchEvent(new CustomEvent('fintrix-android-sync-result', {
        detail: { tx, res: { ok: false, error: 'Firebase bridge not loaded yet.' } }
      }));
    }

    return tx;
  }

  function makeWebTradeId() {
    if (global.crypto && typeof global.crypto.randomUUID === 'function') {
      return `web-${global.crypto.randomUUID()}`;
    }
    return `web-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  }

  function validateTrade(state, symbol, side, shares) {
    const rawStr = String(shares ?? '').trim();
    if (!rawStr || !/^\d+$/.test(rawStr)) {
      return { ok: false, error: 'Quantity must be a whole number ≥ 1.' };
    }
    const qty = Number(rawStr);
    if (!Number.isInteger(qty) || qty < 1) {
      return { ok: false, error: 'Quantity must be a whole number ≥ 1.' };
    }
    const stock = (state.stocks || []).find((s) => s.symbol === symbol);
    if (!stock) return { ok: false, error: 'Stock not found.' };
    const price = Number(stock.price);
    if (!Number.isFinite(price) || price <= 0) return { ok: false, error: 'Invalid stock price.' };
    const total = Number((price * qty).toFixed(2));
    const dir = side === 'SELL' ? 'SELL' : 'BUY';
    const balance = Number((state.bank && state.bank.syncedAccountBalance) || 0);
    if (dir === 'BUY' && total > balance) {
      return { ok: false, error: `Insufficient balance: need ${formatINR(total)}, have ${formatINR(balance)}.`, total, price, qty };
    }
    if (dir === 'SELL' && qty > Number(stock.shares || 0)) {
      return { ok: false, error: `Insufficient shares: trying to sell ${qty}, hold ${stock.shares || 0}.`, total, price, qty };
    }
    return { ok: true, qty, price, total, side: dir, stock };
  }

  function updateTradeSyncStatus(state, tradeId, status, errorMsg) {
    if (!state || !Array.isArray(state.trades)) return;
    const tr = state.trades.find((t) => t.id === tradeId);
    if (!tr) return;
    tr.syncStatus = status;
    tr.syncError = errorMsg || null;
    saveState(state);
    global.dispatchEvent(new CustomEvent('fintrix-trade-sync-updated', { detail: { tradeId, status, error: errorMsg || null } }));
  }

  function executeTrade(state, symbol, side, shares) {
    const check = validateTrade(state, symbol, side, shares);
    if (!check.ok) return null;
    const { qty, price: px, total, side: dir, stock } = check;

    if (dir === 'BUY') {
      const oldCost = Number(stock.shares || 0) * Number(stock.avgBuy || 0);
      const newShares = Number(stock.shares || 0) + qty;
      stock.avgBuy = Number(((oldCost + total) / Math.max(1, newShares)).toFixed(2));
      stock.shares = newShares;
      state.bank.syncedAccountBalance = Math.max(0, Math.round(state.bank.syncedAccountBalance - total));
    } else {
      stock.shares = Math.max(0, Number(stock.shares || 0) - qty);
      state.bank.syncedAccountBalance = Math.round(state.bank.syncedAccountBalance + total);
    }

    const now = Date.now();
    const timeStr = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const tradeId = makeWebTradeId();
    const trade = {
      id: tradeId,
      firestoreId: tradeId,
      symbol,
      side: dir,
      shares: qty,
      price: Number(px.toFixed(2)),
      total,
      time: timeStr,
      timestamp: now,
      source: 'web',
      syncStatus: 'pending',
      syncError: null
    };
    state.trades = state.trades || [];
    state.trades.unshift(trade);
    const tx = {
      id: `tx-${tradeId}`,
      name: `${dir} ${qty} ${symbol} @ ₹${px.toFixed(2)}`,
      amount: dir === 'BUY' ? Math.round(total) : -Math.round(total),
      category: 'Investments',
      time: timeStr,
      timestamp: now,
      source: 'trade',
      syncStatus: 'synced'
    };
    state.transactions.unshift(tx);
    saveState(state);

    const client = getClient();
    const userId = uid();
    if (client && userId) {
      Promise.all([
        client.from('holdings').upsert({ user_id: userId, symbol, shares: stock.shares, avg_buy: stock.avgBuy }, { onConflict: 'user_id,symbol' }),
        client.from('trades').insert({ id: trade.id, user_id: userId, symbol, side: dir, shares: qty, price: trade.price, total, time_label: timeStr, timestamp_ms: now }),
        client.from('transactions').insert({ id: tx.id, user_id: userId, name: tx.name, amount: tx.amount, category: tx.category, time_label: tx.time, timestamp_ms: tx.timestamp, source: 'trade', sync_status: 'synced' }),
        client.from('user_settings').update({ synced_account_balance: state.bank.syncedAccountBalance, updated_at: new Date().toISOString() }).eq('user_id', userId)
      ]).catch(() => {});
    }

    // Export trade + companion cash transaction to Firestore atomically in ONE writeBatch (or queue if signed out).
    if (global.FintrixFirebase && typeof global.FintrixFirebase.exportWebTrade === 'function') {
      global.FintrixFirebase.exportWebTrade(trade).then((res) => {
        if (res && res.ok) {
          updateTradeSyncStatus(state, trade.id, 'synced', null);
        } else if (res && res.status === 'pending') {
          updateTradeSyncStatus(state, trade.id, 'pending', res.error || 'Queued until Google sign-in');
        } else {
          updateTradeSyncStatus(state, trade.id, 'failed', (res && res.error) || 'Failed to sync trade');
        }
      }).catch((err) => {
        updateTradeSyncStatus(state, trade.id, 'failed', (err && err.message) || 'Failed to sync trade');
      });
    } else {
      updateTradeSyncStatus(state, trade.id, 'pending', 'Waiting for Firebase bridge');
    }

    return trade;
  }

  function applyTradeEffectToState(state, symbol, side, shares, price, total, sign) {
    // sign = +1 applies trade, sign = -1 reverses trade
    state.stocks = Array.isArray(state.stocks) ? state.stocks : [];
    let stock = state.stocks.find((s) => s.symbol === symbol);
    if (!stock) {
      stock = {
        symbol,
        name: symbol,
        exchange: 'NSE',
        price: Number(price) || 0,
        openPrice: Number(price) || 0,
        prevPrice: Number(price) || 0,
        volatility: 0.007,
        shares: 0,
        avgBuy: 0,
        history: [Number(price) || 0]
      };
      state.stocks.push(stock);
    }

    const qty = Math.max(0, Math.trunc(Number(shares) || 0));
    const tot = Number(total) || 0;
    const oldShares = Number(stock.shares || 0);
    const oldAvg = Number(stock.avgBuy || 0);
    let balanceDelta = 0;

    if (side === 'BUY') {
      if (sign === 1) {
        const newShares = oldShares + qty;
        stock.avgBuy = newShares > 0 ? Number(((oldShares * oldAvg + tot) / newShares).toFixed(2)) : 0;
        stock.shares = newShares;
        balanceDelta = -tot;
      } else {
        const newShares = Math.max(0, oldShares - qty);
        stock.avgBuy = newShares > 0 ? Number((Math.max(0, oldShares * oldAvg - tot) / newShares).toFixed(2)) : 0;
        stock.shares = newShares;
        balanceDelta = tot;
      }
    } else {
      // SELL
      if (sign === 1) {
        stock.shares = Math.max(0, oldShares - qty);
        balanceDelta = tot;
      } else {
        stock.shares = oldShares + qty;
        balanceDelta = -tot;
      }
    }

    return { stock, balanceDelta };
  }

  /**
   * Idempotently imports Android-originated Firestore trades (users/{uid}/trades)
   * using deterministic ID `fbt-${tradeId}` and companion tx `fbt-tx-${tradeId}` (source: 'trade').
   * Uses the trade's own recorded price/quantity/total (never live market price).
   * NEVER writes back to Firestore and NEVER counts toward Mall/Street allowances.
   */
  async function applyAndroidTradeChanges(state, changes) {
    if (!state || !Array.isArray(changes) || changes.length === 0) {
      return { added: 0, modified: 0, removed: 0, skipped: 0, balanceDelta: 0 };
    }
    state.trades = Array.isArray(state.trades) ? state.trades : [];
    state.transactions = Array.isArray(state.transactions) ? state.transactions : [];
    const client = getClient();
    const userId = uid();

    let added = 0;
    let modified = 0;
    let removed = 0;
    let skipped = 0;
    let totalBalanceDelta = 0;

    const touchedSymbols = new Set();
    const upsertTrades = [];
    const deleteTradeIds = [];
    const upsertTxs = [];
    const deleteTxIds = [];

    for (const ch of changes) {
      if (!ch || !ch.firestoreId) { skipped++; continue; }
      const fid = String(ch.firestoreId);
      if (fid.startsWith('web-')) { skipped++; continue; }
      const localTradeId = `fbt-${fid}`;
      const localTxId = `fbt-tx-${fid}`;
      const idx = state.trades.findIndex((t) => t.id === localTradeId || (t.firestoreId && t.firestoreId === fid));
      const existing = idx >= 0 ? state.trades[idx] : null;

      if (ch.changeType === 'removed') {
        if (!existing) { skipped++; continue; }
        const rev = applyTradeEffectToState(state, existing.symbol, existing.side, existing.shares, existing.price, existing.total, -1);
        totalBalanceDelta += rev.balanceDelta;
        touchedSymbols.add(existing.symbol);
        state.trades.splice(idx, 1);
        state.transactions = state.transactions.filter((t) => t.id !== localTxId);
        deleteTradeIds.push(existing.id);
        deleteTxIds.push(localTxId);
        removed++;
        continue;
      }

      const symbol = String(ch.symbol || '').trim().toUpperCase();
      const side = ch.side === 'SELL' ? 'SELL' : 'BUY';
      const shares = Math.trunc(Number(ch.shares || 0));
      const price = Number(ch.price || 0);
      const total = Number(ch.total ?? (price * shares));
      if (!symbol || shares <= 0 || !Number.isFinite(price) || price <= 0 || !Number.isFinite(total) || total <= 0) {
        skipped++;
        continue;
      }

      const timestamp = Number(ch.timestamp || ch.dateMillis || Date.now());
      const time = String(ch.time || new Date(timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
      const nextTrade = {
        id: localTradeId,
        firestoreId: fid,
        symbol,
        side,
        shares,
        price: Number(price.toFixed(2)),
        total: Number(total.toFixed(2)),
        time,
        timestamp,
        source: 'android',
        syncStatus: 'synced',
        syncError: null
      };
      const nextTx = {
        id: localTxId,
        name: `${side} ${shares} ${symbol} @ ₹${nextTrade.price.toFixed(2)}`,
        amount: side === 'BUY' ? Math.round(nextTrade.total) : -Math.round(nextTrade.total),
        category: 'Investments',
        time,
        timestamp,
        source: 'trade',
        origin: 'android',
        syncStatus: 'synced'
      };

      if (!existing) {
        const eff = applyTradeEffectToState(state, symbol, side, shares, nextTrade.price, nextTrade.total, +1);
        totalBalanceDelta += eff.balanceDelta;
        touchedSymbols.add(symbol);
        state.trades.push(nextTrade);
        state.transactions.push(nextTx);
        upsertTrades.push(nextTrade);
        upsertTxs.push(nextTx);
        added++;
      } else {
        const unchanged =
          existing.symbol === nextTrade.symbol &&
          existing.side === nextTrade.side &&
          Number(existing.shares) === nextTrade.shares &&
          Number(existing.price) === nextTrade.price &&
          Number(existing.total) === nextTrade.total;
        if (unchanged) { skipped++; continue; }

        // Reverse previous trade effect, then apply updated trade effect (exact delta!).
        const rev = applyTradeEffectToState(state, existing.symbol, existing.side, existing.shares, existing.price, existing.total, -1);
        const eff = applyTradeEffectToState(state, symbol, side, shares, nextTrade.price, nextTrade.total, +1);
        totalBalanceDelta += rev.balanceDelta + eff.balanceDelta;
        touchedSymbols.add(existing.symbol);
        touchedSymbols.add(symbol);
        state.trades[idx] = { ...existing, ...nextTrade };
        const txIdx = state.transactions.findIndex((t) => t.id === localTxId);
        if (txIdx >= 0) state.transactions[txIdx] = { ...state.transactions[txIdx], ...nextTx };
        else state.transactions.push(nextTx);
        upsertTrades.push(state.trades[idx]);
        upsertTxs.push(nextTx);
        modified++;
      }
    }

    if (added === 0 && modified === 0 && removed === 0) {
      return { added, modified, removed, skipped, balanceDelta: 0 };
    }

    state.trades.sort((a, b) => Number(b.timestamp || 0) - Number(a.timestamp || 0));
    state.transactions.sort((a, b) => Number(b.timestamp || 0) - Number(a.timestamp || 0));
    if (totalBalanceDelta !== 0 && state.bank) {
      state.bank.syncedAccountBalance = Math.round(Number(state.bank.syncedAccountBalance || 0) + totalBalanceDelta);
    }
    saveState(state);

    if (client && userId) {
      const jobs = [];
      for (const sym of touchedSymbols) {
        const s = (state.stocks || []).find((x) => x.symbol === sym);
        if (s) {
          jobs.push(
            client.from('holdings').upsert(
              { user_id: userId, symbol: sym, shares: s.shares, avg_buy: s.avgBuy },
              { onConflict: 'user_id,symbol' }
            ).then(({ error }) => {
              if (error) console.error('[AuraStore] Android holding upsert error:', error);
            })
          );
        }
      }
      if (upsertTrades.length > 0) {
        jobs.push(
          client.from('trades').upsert(
            upsertTrades.map((t) => ({
              id: t.id, user_id: userId, symbol: t.symbol, side: t.side,
              shares: t.shares, price: t.price, total: t.total,
              time_label: t.time, timestamp_ms: t.timestamp
            })),
            { onConflict: 'id' }
          ).then(({ error }) => {
            if (error) console.error('[AuraStore] Android trade upsert error:', error);
          })
        );
      }
      if (deleteTradeIds.length > 0) {
        jobs.push(
          client.from('trades').delete().eq('user_id', userId).in('id', deleteTradeIds).then(({ error }) => {
            if (error) console.error('[AuraStore] Android trade delete error:', error);
          })
        );
      }
      if (upsertTxs.length > 0) {
        jobs.push(
          client.from('transactions').upsert(
            upsertTxs.map((tx) => ({
              id: tx.id, user_id: userId, name: tx.name, amount: tx.amount,
              category: tx.category, time_label: tx.time, timestamp_ms: tx.timestamp,
              source: 'trade', sync_status: 'synced'
            })),
            { onConflict: 'id' }
          ).then(({ error }) => {
            if (error) console.error('[AuraStore] Android trade tx upsert error:', error);
          })
        );
      }
      if (deleteTxIds.length > 0) {
        jobs.push(
          client.from('transactions').delete().eq('user_id', userId).in('id', deleteTxIds).then(({ error }) => {
            if (error) console.error('[AuraStore] Android trade tx delete error:', error);
          })
        );
      }
      if (totalBalanceDelta !== 0 && state.bank) {
        jobs.push(
          client.from('user_settings').update({
            synced_account_balance: state.bank.syncedAccountBalance,
            updated_at: new Date().toISOString()
          }).eq('user_id', userId).then(({ error }) => {
            if (error) console.error('[AuraStore] Android trade balance update error:', error);
          })
        );
      }
      await Promise.all(jobs);
    }

    return { added, modified, removed, skipped, balanceDelta: totalBalanceDelta };
  }

  function addWishlistItem(state, item) {
    const numPrice = Number(item.price);
    if (!Number.isFinite(numPrice) || numPrice < 0 || numPrice > 10000000) return null;
    const cleanTitle = String(item.title || '').trim().slice(0, 80);
    if (!cleanTitle) return null;
    const cleanCategory = String(item.category || 'Style & Apparel').trim().slice(0, 40) || 'Other';
    const now = Date.now();
    const entry = {
      id: randId('wl'), title: cleanTitle, price: Math.round(numPrice),
      category: cleanCategory, source: item.source || state.environment || 'mall',
      addedAt: now, expiresAt: now + 24 * 3600 * 1000
    };
    state.wishlist.unshift(entry);
    saveState(state);
    const client = getClient();
    const userId = uid();
    if (client && userId) {
      client.from('wishlist').insert({
        id: entry.id, user_id: userId, title: entry.title, price: entry.price,
        category: entry.category, source: entry.source, added_at: entry.addedAt, expires_at: entry.expiresAt
      }).then(() => {});
    }
    return entry;
  }

  function removeWishlistItem(state, id) {
    state.wishlist = state.wishlist.filter((item) => item.id !== id);
    saveState(state);
    const client = getClient();
    const userId = uid();
    if (client && userId) {
      client.from('wishlist').delete().eq('user_id', userId).eq('id', id).then(() => {});
    }
  }

  function setBankInterval(state, hours) {
    const numeric = Number(hours);
    state.bank.intervalHours = Number.isFinite(numeric) ? numeric : 3;
    state.bank.nextSyncAt = state.bank.intervalHours > 0 ? Date.now() + state.bank.intervalHours * 3600 * 1000 : null;
    saveState(state);
    const client = getClient();
    const userId = uid();
    if (client && userId) {
      client.from('user_settings').update({
        interval_hours: state.bank.intervalHours, next_sync_at: state.bank.nextSyncAt, updated_at: new Date().toISOString()
      }).eq('user_id', userId).then(() => {});
    }
  }

  function isMissingColumnError(error, colName) {
    if (!error) return false;
    const msg = String(error.message || '').toLowerCase();
    const code = String(error.code || '');
    return code === 'PGRST204' || code === '42703' || msg.includes(colName.toLowerCase());
  }

  async function setAllowanceLimits(state, mallLimit, streetLimit) {
    const mall = Math.trunc(Number(mallLimit));
    const street = Math.trunc(Number(streetLimit));
    if (!Number.isInteger(mall) || mall < 0 || mall > 10000000) {
      return { ok: false, error: 'Mall allowance must be a whole number between 0 and 10,000,000.' };
    }
    if (!Number.isInteger(street) || street < 0 || street > 10000000) {
      return { ok: false, error: 'Street allowance must be a whole number between 0 and 10,000,000.' };
    }
    state.mallAllowance = mall;
    state.streetAllowance = street;
    saveState(state);

    const client = getClient();
    const userId = uid();
    if (!client || !userId) return { ok: true, localOnly: true };

    const nowIso = new Date().toISOString();
    const { error } = await client.from('user_settings').update({
      mall_allowance: mall,
      street_allowance: street,
      updated_at: nowIso
    }).eq('user_id', userId);

    if (!error) return { ok: true };

    if (isMissingColumnError(error, 'street_allowance')) {
      const fallback = await client.from('user_settings').update({
        mall_allowance: mall,
        updated_at: nowIso
      }).eq('user_id', userId);
      if (fallback.error) {
        return { ok: false, error: fallback.error.message };
      }
      return {
        ok: true,
        needsMigration: true,
        error: 'Mall limit saved to Supabase; Street limit cached locally until street_allowance column is added.'
      };
    }

    return { ok: false, error: error.message };
  }

  async function resetAllowances(state) {
    const ts = Date.now();
    state.allowancesResetAt = ts;
    saveState(state);

    const client = getClient();
    const userId = uid();
    if (!client || !userId) return { ok: true, allowancesResetAt: ts, localOnly: true };

    const { error } = await client.from('user_settings').update({
      allowances_reset_at: ts,
      updated_at: new Date().toISOString()
    }).eq('user_id', userId);

    if (!error) return { ok: true, allowancesResetAt: ts };

    if (isMissingColumnError(error, 'allowances_reset_at')) {
      return {
        ok: true,
        allowancesResetAt: ts,
        needsMigration: true,
        error: 'Reset saved locally. Add allowances_reset_at column in Supabase to sync across devices.'
      };
    }

    return { ok: false, error: error.message, allowancesResetAt: ts };
  }

  /**
   * Idempotently applies Android-originated Firestore docChanges() into AuraStore & Supabase.
   * NEVER calls addTransaction() and NEVER writes back to Firestore (zero loops / zero double-counting).
   *
   * Convention matching existing transactions/trades:
   *   amount > 0 => EXPENSE (subtracts from syncedAccountBalance)
   *   amount < 0 => INCOME  (adds to syncedAccountBalance)
   */
  async function applyAndroidTransactionChanges(state, changes) {
    if (!state || !Array.isArray(changes) || changes.length === 0) {
      return { added: 0, modified: 0, removed: 0, skipped: 0, balanceDelta: 0 };
    }
    state.transactions = Array.isArray(state.transactions) ? state.transactions : [];
    const client = getClient();
    const userId = uid();

    let added = 0;
    let modified = 0;
    let removed = 0;
    let skipped = 0;
    let balanceDelta = 0;
    const upsertRows = [];
    const deleteIds = [];

    for (const ch of changes) {
      if (!ch || !ch.firestoreId) { skipped++; continue; }
      const fid = String(ch.firestoreId);
      if (fid.startsWith('web-')) { skipped++; continue; }
      const txId = `fb-${fid}`;
      const idx = state.transactions.findIndex((t) => t.id === txId || (t.firestoreId && t.firestoreId === fid));
      const existing = idx >= 0 ? state.transactions[idx] : null;

      if (ch.changeType === 'removed') {
        if (!existing) { skipped++; continue; }
        // Reverse previous effect: removing an expense (+amt) adds back to balance; removing income (-amt) subtracts.
        const revDelta = Number(existing.amount || 0);
        balanceDelta += revDelta;
        state.transactions.splice(idx, 1);
        deleteIds.push(existing.id);
        removed++;
        continue;
      }

      const newSigned = Number(ch.amount);
      if (!Number.isFinite(newSigned) || newSigned === 0) { skipped++; continue; }

      const nextTx = {
        id: txId,
        firestoreId: fid,
        name: String(ch.name || 'Android Entry').trim().slice(0, 80),
        amount: newSigned,
        category: String(ch.category || 'Other'),
        time: String(ch.time || new Date(ch.dateMillis || Date.now()).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })),
        timestamp: Number(ch.timestamp || ch.dateMillis || Date.now()),
        source: 'android',
        syncStatus: 'synced'
      };

      if (!existing) {
        state.transactions.push(nextTx);
        balanceDelta += -newSigned;
        upsertRows.push(nextTx);
        added++;
      } else {
        const oldSigned = Number(existing.amount || 0);
        const unchanged =
          oldSigned === newSigned &&
          existing.name === nextTx.name &&
          existing.category === nextTx.category &&
          Number(existing.timestamp || 0) === nextTx.timestamp;
        if (unchanged) { skipped++; continue; }
        // Adjust balance only by the difference.
        balanceDelta += -(newSigned - oldSigned);
        state.transactions[idx] = { ...existing, ...nextTx };
        upsertRows.push(state.transactions[idx]);
        modified++;
      }
    }

    if (added === 0 && modified === 0 && removed === 0) {
      return { added, modified, removed, skipped, balanceDelta: 0 };
    }

    state.transactions.sort((a, b) => Number(b.timestamp || 0) - Number(a.timestamp || 0));
    if (balanceDelta !== 0 && state.bank) {
      state.bank.syncedAccountBalance = Math.round(Number(state.bank.syncedAccountBalance || 0) + balanceDelta);
    }
    saveState(state);

    if (client && userId) {
      const jobs = [];
      if (upsertRows.length > 0) {
        const payload = upsertRows.map((tx) => ({
          id: tx.id,
          user_id: userId,
          name: tx.name,
          amount: tx.amount,
          category: tx.category,
          time_label: tx.time,
          timestamp_ms: tx.timestamp,
          source: 'android',
          sync_status: 'synced'
        }));
        jobs.push(
          client.from('transactions').upsert(payload, { onConflict: 'id' }).then(({ error }) => {
            if (error) console.error('[AuraStore] Android tx upsert error:', error);
          })
        );
      }
      if (deleteIds.length > 0) {
        jobs.push(
          client.from('transactions').delete().eq('user_id', userId).in('id', deleteIds).then(({ error }) => {
            if (error) console.error('[AuraStore] Android tx delete error:', error);
          })
        );
      }
      if (balanceDelta !== 0 && state.bank) {
        jobs.push(
          client.from('user_settings').update({
            synced_account_balance: state.bank.syncedAccountBalance,
            updated_at: new Date().toISOString()
          }).eq('user_id', userId).then(({ error }) => {
            if (error) console.error('[AuraStore] Android balance update error:', error);
          })
        );
      }
      await Promise.all(jobs);
    }

    return { added, modified, removed, skipped, balanceDelta };
  }

  async function markOpeningBalanceSent(state, amount) {
    const safeAmt = amount !== null && amount !== undefined && Number.isFinite(Number(amount))
      ? Math.round(Number(amount))
      : null;
    state.openingBalanceSent = true;
    state.openingBalanceAmount = safeAmt;
    saveState(state);

    const client = getClient();
    const userId = uid();
    if (!client || !userId) return { ok: true, localOnly: true };

    const { error } = await client.from('user_settings').update({
      opening_balance_sent: true,
      opening_balance_amount: safeAmt,
      updated_at: new Date().toISOString()
    }).eq('user_id', userId);

    if (!error) return { ok: true };
    if (isMissingColumnError(error, 'opening_balance_sent') || isMissingColumnError(error, 'opening_balance_amount')) {
      return { ok: true, needsMigration: true, error: error.message };
    }
    return { ok: false, error: error.message };
  }

  function setEnvironment(state, envId) {
    state.environment = envId === 'street' ? 'street' : 'mall';
    saveState(state);
    const client = getClient();
    const userId = uid();
    if (client && userId) {
      client.from('user_settings').update({ environment: state.environment, updated_at: new Date().toISOString() }).eq('user_id', userId).then(() => {});
    }
  }

  function setDay(state, day) {
    state.currentDay = Math.max(1, Math.min(30, Number(day) || 14));
    saveState(state);
    const client = getClient();
    const userId = uid();
    if (client && userId) {
      client.from('user_settings').update({ current_day: state.currentDay, updated_at: new Date().toISOString() }).eq('user_id', userId).then(() => {});
    }
  }

  /**
   * Reconciles ONLY real pending transactions (NO fake/random entries!).
   */
  function performBankSync(state) {
    const now = Date.now();
    const pendingItems = (state.transactions || []).filter((tx) => tx.syncStatus === 'pending');
    const pendingTotal = pendingItems.reduce((sum, tx) => sum + Number(tx.amount || 0), 0);
    pendingItems.forEach((tx) => { tx.syncStatus = 'synced'; });

    state.bank.syncedAccountBalance = Math.max(0, Math.round(state.bank.syncedAccountBalance - pendingTotal));
    state.bank.lastSyncedAt = now;
    state.bank.syncCount += 1;
    state.bank.nextSyncAt = state.bank.intervalHours > 0 ? now + state.bank.intervalHours * 3600 * 1000 : null;
    saveState(state);

    const client = getClient();
    const userId = uid();
    if (client && userId) {
      const jobs = [
        client.from('user_settings').update({
          synced_account_balance: state.bank.syncedAccountBalance,
          last_synced_at: now,
          next_sync_at: state.bank.nextSyncAt,
          sync_count: state.bank.syncCount,
          updated_at: new Date().toISOString()
        }).eq('user_id', userId)
      ];
      if (pendingItems.length > 0) {
        jobs.push(client.from('transactions').update({ sync_status: 'synced' }).eq('user_id', userId).eq('sync_status', 'pending'));
      }
      Promise.all(jobs).catch(() => {});
    }
    return { settledCount: pendingItems.length, settledTotal: pendingTotal, pulledTx: null, syncedBalance: state.bank.syncedAccountBalance };
  }

  function resetState() {
    const client = getClient();
    if (client && currentUser) {
      seedStarterDataForUser(currentUser).then(() => fetchAndHydrateState(false));
    }
    const fresh = createInitialState();
    saveState(fresh);
    return fresh;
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
    return `${Number(num) < 0 ? '-' : ''}₹${abs.toLocaleString('en-IN')}`;
  }

  function formatRelativeTime(ts) {
    const diffMin = Math.max(0, Math.floor((Date.now() - ts) / 60000));
    if (diffMin < 1) return 'just now';
    if (diffMin < 60) return `${diffMin}m ago`;
    return `${Math.floor(diffMin / 60)}h ${diffMin % 60}m ago`;
  }

  function getTotalsForDay(state, day) {
    const base = getCategoryTotals(state);
    const targetDay = Math.max(1, Math.min(30, Number(day) || 14));
    const weight = (d) => (d % 7 === 6 || d % 7 === 0 ? 1.55 : d % 7 === 5 ? 1.25 : 0.85);
    let cumT = 0, cumR = 0;
    for (let d = 1; d <= 30; d++) {
      const w = weight(d);
      if (d <= targetDay) cumT += w;
      if (d <= 14) cumR += w;
    }
    const factor = cumT / cumR;
    const out = {};
    Object.keys(base).forEach((k) => { out[k] = Math.round(base[k] * factor); });
    return out;
  }

  global.AuraStore = {
    STORAGE_KEY, ENVIRONMENTS, CATEGORY_CAPS, CATEGORY_KEY_MAP,
    loadState, saveState, resetState,
    getSessionSpend, getAllowanceLimit, getAvailableWalletBalance, getPortfolioSummary, executeTrade, getPendingSpend,
    getCategoryTotals, getCategorySpentByName, getCategoryRemaining, evaluatePurchase,
    addTransaction, addWishlistItem, removeWishlistItem,
    setBankInterval, setAllowanceLimits, resetAllowances, markOpeningBalanceSent, applyAndroidTransactionChanges, applyAndroidTradeChanges, validateTrade, updateTradeSyncStatus, setEnvironment, setDay, performBankSync,
    connectLiveSync, fetchServerInfo,
    ensureAuth, signIn, signUp, signInWithGoogleIdToken, logout, onUpdate, getSyncStatus,
    formatCountdown, formatINR, formatRelativeTime, getTotalsForDay
  };
})(window);
