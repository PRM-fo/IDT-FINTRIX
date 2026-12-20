/**
 * FINTRIX — Public Firebase Web App Config (for syncing with Fintrix Android App)
 *
 * Fill in apiKey, messagingSenderId, and appId from:
 * Firebase Console → project `gen-lang-client-0603982153` → Project Settings → Your apps → Web (`</>`).
 *
 * IMPORTANT: Always keep databaseId set to the shared named Firestore database ID
 * so web writes appear in the Fintrix Android app.
 */
(function (global) {
  'use strict';

  const DEFAULT_CONFIG = {
    apiKey: '',
    authDomain: 'gen-lang-client-0603982153.firebaseapp.com',
    projectId: 'gen-lang-client-0603982153',
    storageBucket: 'gen-lang-client-0603982153.firebasestorage.app',
    messagingSenderId: '',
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
    return {
      apiKey: saved.apiKey || DEFAULT_CONFIG.apiKey,
      authDomain: saved.authDomain || DEFAULT_CONFIG.authDomain,
      projectId: saved.projectId || DEFAULT_CONFIG.projectId,
      storageBucket: saved.storageBucket || DEFAULT_CONFIG.storageBucket,
      messagingSenderId: saved.messagingSenderId || DEFAULT_CONFIG.messagingSenderId,
      appId: saved.appId || DEFAULT_CONFIG.appId,
      databaseId: saved.databaseId || DEFAULT_CONFIG.databaseId
    };
  }

  function isConfigured() {
    const cfg = getConfig();
    return Boolean(cfg.apiKey && cfg.appId && cfg.projectId && cfg.databaseId);
  }

  function saveConfigOverride(partial) {
    const next = { ...getSavedConfig(), ...partial };
    global.localStorage.setItem('fintrix_firebase_config', JSON.stringify(next));
    return getConfig();
  }

  global.FINTRIX_FIREBASE_HELPERS = {
    DEFAULT_CONFIG,
    getConfig,
    isConfigured,
    saveConfigOverride
  };
  global.FINTRIX_FIREBASE = getConfig();
})(window);
