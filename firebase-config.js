/**
 * FINTRIX — Public Firebase Web App Config (for syncing with Fintrix Android App)
 *
 * Non-secret project identifiers are pre-filled. Do NOT hardcode apiKey or appId here —
 * enter them in the in-app Android App Sync setup card (stored in localStorage) or via
 * environment injection on a Next.js/Vercel build.
 *
 * IMPORTANT: Always pass databaseId to getFirestore(app, databaseId) — NEVER (default).
 */
(function (global) {
  'use strict';

  const DEFAULT_CONFIG = {
    apiKey: '',
    authDomain: 'gen-lang-client-0603982153.firebaseapp.com',
    projectId: 'gen-lang-client-0603982153',
    storageBucket: 'gen-lang-client-0603982153.firebasestorage.app',
    messagingSenderId: '525155006539',
    appId: '',
    databaseId: 'ai-studio-android-fintrix-d3521cd2-0c31-47db-82fc-7c0541eb3282'
  };

  function getSavedConfig() {
    try {
      const raw = global.localStorage.getItem('fintrix_firebase_config');
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch (_) {
      return {};
    }
  }

  function getConfig() {
    const saved = getSavedConfig();
    const env = global.FINTRIX_FIREBASE_ENV || {};
    return {
      apiKey: saved.apiKey || env.apiKey || DEFAULT_CONFIG.apiKey,
      authDomain: saved.authDomain || env.authDomain || DEFAULT_CONFIG.authDomain,
      projectId: saved.projectId || env.projectId || DEFAULT_CONFIG.projectId,
      storageBucket: saved.storageBucket || env.storageBucket || DEFAULT_CONFIG.storageBucket,
      messagingSenderId: saved.messagingSenderId || env.messagingSenderId || DEFAULT_CONFIG.messagingSenderId,
      appId: saved.appId || env.appId || DEFAULT_CONFIG.appId,
      databaseId: saved.databaseId || env.databaseId || DEFAULT_CONFIG.databaseId
    };
  }

  function getMissingKeys() {
    const cfg = getConfig();
    const missing = [];
    if (!cfg.apiKey) missing.push('NEXT_PUBLIC_FIREBASE_API_KEY');
    if (!cfg.appId) missing.push('NEXT_PUBLIC_FIREBASE_APP_ID');
    if (!cfg.projectId) missing.push('NEXT_PUBLIC_FIREBASE_PROJECT_ID');
    if (!cfg.databaseId) missing.push('NEXT_PUBLIC_FIREBASE_DATABASE_ID');
    return missing;
  }

  function isConfigured() {
    return getMissingKeys().length === 0;
  }

  function saveConfigOverride(partial) {
    const next = { ...getSavedConfig(), ...partial };
    global.localStorage.setItem('fintrix_firebase_config', JSON.stringify(next));
    return getConfig();
  }

  global.FINTRIX_FIREBASE_HELPERS = {
    DEFAULT_CONFIG,
    getConfig,
    getMissingKeys,
    isConfigured,
    saveConfigOverride
  };
  global.FINTRIX_FIREBASE = getConfig();
})(window);
