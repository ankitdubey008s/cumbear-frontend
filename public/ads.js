/**
 * CUMBEAR — ads.js (ultimate)
 * --------------------------------------------------------------------------
 * - Official Exo tags only (no custom interstitial modal)
 * - beforeOpenPlayer: used by HOME card click → serve + open player
 * - Does NOT run on player play-icon (Juicy lives in player.js)
 * - Double-tap blank area → Exo popunder URL (mobile/web zone)
 * - Support/Report data-crak-gate: 1st Crak, 2nd real link
 * --------------------------------------------------------------------------
 */
(function () {
  'use strict';
  if (window.CumBearAds) return;

  var INTERSTITIAL_GAP_MS = 5 * 60 * 1000;
  var STORAGE_KEY = 'cumbear_interstitial_ts';

  function consentOk() {
    try {
      if (window.CumBearConsent && typeof window.CumBearConsent.isAdAllowed === 'function') {
        return window.CumBearConsent.isAdAllowed() === true;
      }
    } catch (e) {}
    return true;
  }

  function serve() {
    if (!consentOk()) return;
    window.AdProvider = window.AdProvider || [];
    try {
      window.AdProvider.push({ serve: {} });
    } catch (e) {}
  }

  function interstitialDue() {
    try {
      var last = parseInt(sessionStorage.getItem(STORAGE_KEY) || '0', 10);
      if (last && Date.now() - last < INTERSTITIAL_GAP_MS) return false;
    } catch (e) {}
    return true;
  }

  function markInterstitial() {
    try {
      sessionStorage.setItem(STORAGE_KEY, String(Date.now()));
    } catch (e) {}
  }

  /**
   * HOME / grid card → player only.
   * Re-serves Exo fullpage interstitial tags so they can use this user gesture.
   * Network owns the interstitial UI (skip/close). We do not draw a custom box.
   * Player play-button must NOT call this (Juicy only there).
   */
  function beforeOpenPlayer(onDone) {
    if (typeof onDone !== 'function') onDone = function () {};
    if (!consentOk()) {
      onDone();
      return;
    }
    serve();
    if (interstitialDue()) {
      markInterstitial();
      setTimeout(function () {
        onDone();
      }, 400);
    } else {
      onDone();
    }
  }

  function openCrak(url) {
    var cfg = window.CUMBEAR && window.CUMBEAR.crak;
    var u =
      url ||
      (cfg && (cfg.dating || cfg.smartlinkDating || cfg.pps || cfg.smartlinkVideo)) ||
      '#';
    try {
      window.open(u, '_blank', 'noopener,noreferrer');
    } catch (e) {
      window.location.href = u;
    }
  }

  /* Support / Report soft gate */
  document.addEventListener(
    'click',
    function (e) {
      var a = e.target && e.target.closest && e.target.closest('[data-crak-gate="1"]');
      if (!a) return;
      var key = 'crak_gate_' + (a.getAttribute('href') || 'x');
      var n = 0;
      try {
        n = parseInt(sessionStorage.getItem(key) || '0', 10) || 0;
      } catch (err) {}
      if (n < 1) {
        e.preventDefault();
        try {
          sessionStorage.setItem(key, '1');
        } catch (err) {}
        openCrak();
      }
    },
    true
  );

  /* Double-tap empty area → Exo popunder (not Juicy) */
  var lastTap = 0;
  document.addEventListener(
    'click',
    function (e) {
      var t = e.target;
      if (
        t.closest(
          'a, button, video, input, textarea, select, .video-card, .short-card-item, .view-tab, .site-header, .site-sidebar, .player-premium-card'
        )
      ) {
        return;
      }
      var now = Date.now();
      if (now - lastTap < 350) {
        lastTap = 0;
        try {
          if (window.CumBearPopunder && typeof window.CumBearPopunder.trigger === 'function') {
            window.CumBearPopunder.trigger('double-tap');
          } else if (
            window.CUMBEAR &&
            window.CUMBEAR.helpers &&
            typeof window.CUMBEAR.helpers.exoPopLinkUrl === 'function'
          ) {
            var u = window.CUMBEAR.helpers.exoPopLinkUrl();
            if (u) window.open(u, '_blank', 'noopener,noreferrer');
          }
        } catch (err) {}
      } else {
        lastTap = now;
      }
    },
    false
  );

  window.CumBearAds = {
    serve: serve,
    refreshBanners: serve,
    openCrak: openCrak,
    beforeOpenPlayer: beforeOpenPlayer,
    showInterstitialThen: beforeOpenPlayer
  };

  window.updateAdVisibility = function () {
    serve();
  };

  function boot() {
    if (consentOk()) serve();
    window.addEventListener('load', function () {
      if (consentOk()) serve();
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();

