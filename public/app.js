/**
 * ==========================================================================
 * CUMBEAR v4 — SHORTS-ONLY LIQUID GLASS ENGINE
 * --------------------------------------------------------------------------
 * - Shared 10-video batch cache (grows 10 -> 20 -> ... -> 100, 30m TTL)
 * - Automatic fallback to legacy /api/videos if backend v4 not yet deployed
 * - Per-user seed shuffle + never-repeat seenIds tracking
 * - 3-video bandwidth budget:
 *     Previous (20%): warm metadata, paused
 *     Playing  (50%): preload="auto", high priority playback
 *     Next     (30%): preload="metadata" + adaptive Range warm-up prefetch
 *     Others:         torn down completely (frees bandwidth immediately)
 * - Persistent banner ad below header across all reels
 * - 5-second unskippable VAST ad after every 3 shorts (zone 6072050)
 * - Crypto Tip modal (TRON, BTC, ETH & BNB) with one-tap copy
 * - Full Videos player (/video/:id) seamlessly linked from every short
 * ==========================================================================
 */
(function () {
  'use strict';
  if (window.__cumbearV4Loaded) return;
  window.__cumbearV4Loaded = true;

  var CFG = window.CUMBEAR || {};
  var SHORTS = CFG.shorts || {};
  var BW = SHORTS.bandwidth || {
    nextPrefetchBytesFast: 524288,
    nextPrefetchBytesSlow: 163840
  };
  var AD_EVERY = SHORTS.adEvery || 3;
  var AD_DURATION_MS = SHORTS.adDurationMs || 5000;
  var AD_LOCK_MAX_MS = SHORTS.adLockMaxMs || 6500;
  var PREVIEW_MAX = SHORTS.previewMaxSeconds || 180;
  var MAX_CACHE = SHORTS.maxCacheVideos || 100;
  var PREFETCH_AHEAD = SHORTS.prefetchAheadThreshold || 3;
  var SEEN_STORAGE_KEY = 'cumbear_v4_seen_ids';
  var SEED_STORAGE_KEY = 'cumbear_v4_user_seed';

  /* ---------- State ---------- */
  var state = {
    view: 'shorts', // 'shorts' | 'player'
    videos: [],
    renderedCount: 0,
    batchIndex: 0,
    hasMore: true,
    loadingBatch: false,
    poolSize: 0,
    cacheExpiresInSec: 1800,
    activeCardIndex: -1,
    savedScrollTop: 0,
    isMuted: true,
    firstInteraction: false,
    legacyMode: false,
    legacyPool: [],
    vastReqId: 0,
    adSkipTimer: null,
    adLockTimer: null,
    currentVideo: null,
    playerAdTimer: null,
    playerAdFinished: false,
    seenIds: loadSeenIds(),
    userSeed: loadUserSeed(),
    nextPrefetchCtrl: null,
    nextPrefetchUrl: '',
    prefetchedUrls: new Set(),
    likedIds: new Set()
  };

  var observer = null;
  var toastTimer = null;

  /* ---------- Utilities ---------- */
  function escapeHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatCount(n) {
    n = Number(n) || 0;
    if (n >= 1000000) return (n / 1000000).toFixed(1) + 'M';
    if (n >= 1000) return (n / 1000).toFixed(1) + 'k';
    return String(n);
  }

  function hashString(str) {
    var h = 2166136261;
    str = String(str || '');
    for (var i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function stableViews(id) { return 10000 + (hashString(id + 'v') % 980000); }
  function stableLikes(id) { return 1200 + (hashString(id + 'l') % 88000); }

  function loadUserSeed() {
    try {
      var s = sessionStorage.getItem(SEED_STORAGE_KEY);
      if (s) return s;
      s = 'u_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
      sessionStorage.setItem(SEED_STORAGE_KEY, s);
      return s;
    } catch (e) {
      return 'u_' + Math.random().toString(36).slice(2, 10);
    }
  }

  function loadSeenIds() {
    try {
      var raw = localStorage.getItem(SEEN_STORAGE_KEY);
      if (!raw) return new Set();
      var arr = JSON.parse(raw);
      return Array.isArray(arr) ? new Set(arr.slice(-300)) : new Set();
    } catch (e) {
      return new Set();
    }
  }

  function markSeen(id) {
    if (!id) return;
    id = String(id);
    if (state.seenIds.has(id)) return;
    state.seenIds.add(id);
    try {
      var arr = Array.from(state.seenIds).slice(-300);
      localStorage.setItem(SEEN_STORAGE_KEY, JSON.stringify(arr));
    } catch (e) {}
  }

  function getExcludeList() {
    return Array.from(state.seenIds).slice(-120).join(',');
  }

  function showToast(msg, ms) {
    var el = document.getElementById('glassToast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      el.classList.remove('show');
    }, ms || 2400);
  }

  function getNetworkInfo() {
    var c = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
    var saveData = !!(c && c.saveData);
    var eff = (c && c.effectiveType) || '4g';
    var slow = saveData || eff === 'slow-2g' || eff === '2g' || eff === '3g' ||
      (c && typeof c.downlink === 'number' && c.downlink > 0 && c.downlink < 1.5);
    return { online: navigator.onLine !== false, saveData: saveData, effectiveType: eff, slow: slow };
  }

  function updateNetworkPill() {
    var pill = document.getElementById('netStatusPill');
    var txt = document.getElementById('netStatusText');
    if (!pill || !txt) return;
    var net = getNetworkInfo();
    pill.classList.remove('slow', 'offline');
    if (!net.online) {
      pill.classList.add('offline');
      txt.textContent = 'OFFLINE';
    } else if (net.saveData) {
      pill.classList.add('slow');
      txt.textContent = 'SAVER';
    } else if (net.slow) {
      pill.classList.add('slow');
      txt.textContent = String(net.effectiveType || 'SLOW').toUpperCase();
    } else {
      txt.textContent = 'FAST';
    }
  }

  function updateCacheStatsUi() {
    var row = document.getElementById('cacheStatsRow');
    if (row) {
      var mins = Math.max(0, Math.round((state.cacheExpiresInSec || 0) / 60));
      row.textContent =
        'Cache: ' + (state.poolSize || state.videos.length) + '/' + MAX_CACHE +
        ' · Refresh ' + mins + 'm · 20/50/30';
    }
    var badge = document.getElementById('poolBadge');
    if (badge) {
      badge.textContent = (state.poolSize || state.videos.length) + ' Cached';
    }
  }

  function consentAllows() {
    try {
      return !window.CumBearConsent || window.CumBearConsent.isAdAllowed() === true;
    } catch (e) { return true; }
  }

  function triggerJuicyPop() {
    try {
      var last = parseInt(sessionStorage.getItem('cumbear_juicy_play_ms') || '0', 10);
      if (last && Date.now() - last < 8000) return;
      sessionStorage.setItem('cumbear_juicy_play_ms', String(Date.now()));
    } catch (e) {}
    var src = (CFG.juicy && CFG.juicy.script) ||
      'https://js.juicyads.com/jp.php?c=4474y213u284u4r2p2d453a424&u=https%3A%2F%2Fwww.juicyads.rocks';
    var old = document.querySelector('script[src*="js.juicyads.com/jp.php"]');
    if (old && old.parentNode) old.parentNode.removeChild(old);
    var s = document.createElement('script');
    s.type = 'text/javascript';
    s.src = src + (src.indexOf('?') >= 0 ? '&' : '?') + '_=' + Date.now();
    (document.body || document.documentElement).appendChild(s);
  }

  /* ---------- Batch Loader (10 -> 20 -> ... -> 100) ---------- */
  function shuffleClient(list) {
    var arr = list.slice();
    for (var i = arr.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var tmp = arr[i];
      arr[i] = arr[j];
      arr[j] = tmp;
    }
    return arr;
  }

  async function fetchNextBatch(isInitial) {
    if (state.loadingBatch) return;
    if (!state.hasMore && !isInitial) return;
    state.loadingBatch = true;

    var container = document.getElementById('shortsContainer');

    try {
      var items = [];

      if (state.legacyMode) {
        items = state.legacyPool.splice(0, SHORTS.batchSize || 10);
        if (!items.length) {
          var legacyRes = await fetch(CFG.helpers.videoListUrl({ _: Date.now() }), { credentials: 'omit' });
          if (!legacyRes.ok) throw new Error('HTTP ' + legacyRes.status);
          var legacyJson = await legacyRes.json();
          var raw = ((legacyJson && legacyJson.data) || []).filter(function (v) {
            return v && v.playableUrl && !state.seenIds.has(String(v._id));
          });
          if (!raw.length) {
            // If user exhausted all seen IDs, reset rolling seen list cleanly
            state.seenIds.clear();
            raw = ((legacyJson && legacyJson.data) || []).filter(function (v) { return v && v.playableUrl; });
          }
          state.legacyPool = shuffleClient(raw);
          items = state.legacyPool.splice(0, SHORTS.batchSize || 10);
        }
        state.poolSize = state.videos.length + items.length + state.legacyPool.length;
        state.hasMore = state.legacyPool.length > 0 || state.videos.length < MAX_CACHE;
      } else {
        var url = CFG.helpers.batchUrl({
          batch: state.batchIndex,
          seed: state.userSeed,
          exclude: getExcludeList()
        });
        var res = await fetch(url, { credentials: 'omit' });

        // Seamless backwards compatibility with old backend (404/400 on /batch)
        if (res.status === 404 || res.status === 400) {
          state.legacyMode = true;
          state.loadingBatch = false;
          return fetchNextBatch(isInitial);
        }
        if (!res.ok) throw new Error('HTTP ' + res.status);

        var json = await res.json();
        if (!json || !json.success || !Array.isArray(json.data)) {
          throw new Error('Malformed batch payload');
        }
        items = json.data.filter(function (v) {
          return v && v.playableUrl && !state.seenIds.has(String(v._id));
        });
        var meta = json.meta || {};
        state.poolSize = meta.poolSize || state.videos.length + items.length;
        state.cacheExpiresInSec = meta.cacheExpiresInSec || 1800;
        state.hasMore = meta.hasMore !== false;
        state.batchIndex = typeof meta.nextBatch === 'number' ? meta.nextBatch : (state.batchIndex + 1);
      }

      if (items.length > 0) {
        if (isInitial && container) container.innerHTML = '';
        appendShortCards(items);
        updateCacheStatsUi();
      } else if (isInitial && container) {
        container.innerHTML =
          '<div class="shorts-skeleton"><div class="skeleton-text">No videos found — tap to retry</div></div>';
      }
    } catch (err) {
      console.warn('[CumBearV4] batch fetch failed:', err);
      if (isInitial && container) {
        container.innerHTML =
          '<div class="shorts-skeleton">' +
            '<div class="skeleton-text">Connection issue — check internet</div>' +
            '<button class="glass-pill" id="retryLoadBtn" type="button">Retry</button>' +
          '</div>';
        var rb = document.getElementById('retryLoadBtn');
        if (rb) rb.onclick = function () { fetchNextBatch(true); };
      }
    } finally {
      state.loadingBatch = false;
    }
  }

  /* ---------- Build & Append Short Cards + 5s VAST Ads ---------- */
  function appendShortCards(newVideos) {
    var container = document.getElementById('shortsContainer');
    if (!container) return;

    var frag = document.createDocumentFragment();

    newVideos.forEach(function (video) {
      var idx = state.videos.length;
      state.videos.push(video);
      markSeen(video._id);

      var card = buildShortCard(video, idx);
      frag.appendChild(card);

      // Every 3 shorts => insert 5s unskippable VAST ad
      if ((idx + 1) % AD_EVERY === 0) {
        frag.appendChild(buildVastCard(idx));
      }
    });

    container.appendChild(frag);
    observeNewCards();
  }

  function buildShortCard(video, index) {
    var card = document.createElement('article');
    card.className = 'short-card';
    card.dataset.index = String(index);
    card.dataset.id = String(video._id);

    var id = String(video._id);
    var title = escapeHtml(video.title || 'Untitled Short');
    var thumb = escapeHtml(video.thumbnailUrl || '/cumb-header.png');
    var likes = formatCount(stableLikes(id));
    var views = formatCount(video.views || stableViews(id));
    var isFirst = index === 0;

    card.innerHTML =
      '<div class="short-stage-frame">' +
        '<img class="short-poster" src="' + thumb + '" loading="' + (isFirst ? 'eager' : 'lazy') + '" decoding="async" alt="">' +
        '<video class="short-video" playsinline webkit-playsinline loop preload="none" data-src="' + escapeHtml(video.playableUrl) + '"></video>' +
        '<div class="video-spinner"></div>' +
        (isFirst
          ? '<div class="first-play-cover" id="firstPlayCover">' +
              '<div class="first-play-ring"><svg viewBox="0 0 24 24"><polygon points="5 3 19 12 5 21 5 3"/></svg></div>' +
              '<span class="first-play-hint">Tap to play Shorts</span>' +
            '</div>'
          : '') +
        '<div class="center-hud">' +
          '<svg class="hud-play" viewBox="0 0 24 24"><polygon points="5 3 19 12 5 21 5 3"/></svg>' +
          '<svg class="hud-pause hidden" viewBox="0 0 24 24"><rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/></svg>' +
        '</div>' +
        '<div class="heart-burst"><svg viewBox="0 0 24 24"><path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/></svg></div>' +
        '<div class="speed-pill">⚡ 2× SPEED</div>' +
        '<div class="hold-zone left"></div>' +
        '<div class="hold-zone right"></div>' +
        '<div class="short-scrim"></div>' +
        '<div class="short-actions">' +
          '<button class="action-unit like-btn" type="button" aria-label="Like">' +
            '<span class="action-circle"><svg viewBox="0 0 24 24"><path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/></svg></span>' +
            '<span class="action-label">' + likes + '</span>' +
          '</button>' +
          '<div class="action-unit">' +
            '<span class="action-circle"><svg viewBox="0 0 24 24"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg></span>' +
            '<span class="action-label">' + views + '</span>' +
          '</div>' +
          '<button class="action-unit share-btn" type="button" aria-label="Share">' +
            '<span class="action-circle"><svg viewBox="0 0 24 24"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49" stroke="#fff" stroke-width="2"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49" stroke="#fff" stroke-width="2"/></svg></span>' +
            '<span class="action-label">Share</span>' +
          '</button>' +
          '<button class="action-unit more-btn" type="button" aria-label="More">' +
            '<span class="action-circle"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="2"/><circle cx="12" cy="5" r="2"/><circle cx="12" cy="19" r="2"/></svg></span>' +
            '<span class="action-label">More</span>' +
          '</button>' +
        '</div>' +
        '<div class="short-info">' +
          '<div class="creator-chip"><span class="creator-dot"></span><span>CumBear</span></div>' +
          '<div class="short-title">' + title + '</div>' +
          '<button class="watch-full-btn" type="button" data-id="' + escapeHtml(id) + '">' +
            '<span>Full Video</span>' +
            '<svg viewBox="0 0 24 24"><polyline points="9 18 15 12 9 6"/></svg>' +
          '</button>' +
        '</div>' +
        '<div class="progress-track"><div class="progress-fill"></div></div>' +
        '<div class="preview-ended hidden">' +
          '<h3>Preview Ended</h3>' +
          '<p>Watch the full video in HD on the CumBear Full Videos page.</p>' +
          '<button class="watch-full-btn" type="button" data-id="' + escapeHtml(id) + '">Watch Full Video</button>' +
        '</div>' +
      '</div>';

    wireShortCard(card, video, index);
    return card;
  }

  function buildVastCard(afterIndex) {
    var card = document.createElement('div');
    card.className = 'vast-card';
    card.dataset.isVast = '1';
    card.dataset.adAfter = String(afterIndex);

    card.innerHTML =
      '<div class="vast-stage">' +
        '<button class="vast-skip-pill" type="button" disabled>Ad · 5s</button>' +
        '<video class="vast-video" muted playsinline webkit-playsinline preload="none"></video>' +
        '<div class="vast-bottom-bar">' +
          '<span class="vast-label">Sponsored</span>' +
          '<button class="vast-cta-btn" type="button">Visit Sponsor →</button>' +
        '</div>' +
      '</div>';

    var clickUrl = CFG.helpers.clickUrl((CFG.exo && CFG.exo.zones && CFG.exo.zones.shortsVast) || '6072050');
    card.dataset.clickUrl = clickUrl;

    var open = function (e) {
      e.preventDefault();
      e.stopPropagation();
      window.open(card.dataset.clickUrl || clickUrl, '_blank', 'noopener,noreferrer');
    };
    card.querySelector('.vast-stage').addEventListener('click', open);
    card.querySelector('.vast-cta-btn').addEventListener('click', open);

    card.querySelector('.vast-skip-pill').addEventListener('click', function (e) {
      e.preventDefault();
      e.stopPropagation();
      var next = card.nextElementSibling;
      if (next) next.scrollIntoView({ behavior: 'smooth' });
    });

    return card;
  }

  /* ---------- Gestures & Card Events ---------- */
  function wireShortCard(card, video, index) {
    var videoEl = card.querySelector('.short-video');
    var poster = card.querySelector('.short-poster');
    var progressFill = card.querySelector('.progress-fill');
    var endedOverlay = card.querySelector('.preview-ended');
    var hud = card.querySelector('.center-hud');
    var hudPlay = card.querySelector('.hud-play');
    var hudPause = card.querySelector('.hud-pause');
    var heart = card.querySelector('.heart-burst');
    var speedPill = card.querySelector('.speed-pill');
    var firstCover = card.querySelector('#firstPlayCover');
    var likeBtn = card.querySelector('.like-btn');
    var shareBtn = card.querySelector('.share-btn');
    var moreBtn = card.querySelector('.more-btn');
    var fullBtns = card.querySelectorAll('.watch-full-btn');
    var holdZones = card.querySelectorAll('.hold-zone');

    videoEl.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    poster.addEventListener('contextmenu', function (e) { e.preventDefault(); });

    videoEl.addEventListener('waiting', function () { card.classList.add('buffering'); });
    videoEl.addEventListener('playing', function () {
      card.classList.remove('buffering');
      poster.classList.add('loaded');
      endedOverlay.classList.add('hidden');
    });
    videoEl.addEventListener('canplay', function () { card.classList.remove('buffering'); });
    videoEl.addEventListener('timeupdate', function () {
      if (progressFill) {
        progressFill.style.width = Math.min(100, (videoEl.currentTime / PREVIEW_MAX) * 100) + '%';
      }
      if (videoEl.currentTime >= PREVIEW_MAX) {
        videoEl.pause();
        endedOverlay.classList.remove('hidden');
      }
    });

    // First reel play button unlocks autoplay & triggers popunder AFTER playback starts
    if (firstCover) {
      firstCover.addEventListener('click', function (e) {
        e.preventDefault();
        e.stopPropagation();
        firstCover.classList.add('hidden');
        state.firstInteraction = true;
        applyBandwidthWindow(0);
        playVideoSafe(videoEl);
        setTimeout(function () {
          try {
            if (consentAllows() && CFG.helpers.cooldownPassed(CFG.consent.cookies.shortsFirstTap)) {
              if (window.CumBearPopunder && window.CumBearPopunder.trigger) {
                window.CumBearPopunder.trigger('shorts-first-tap');
              }
              CFG.helpers.markCooldown(CFG.consent.cookies.shortsFirstTap, CFG.consent.shortsFirstTapCooldownMs);
            }
          } catch (err) {}
        }, 120);
      });
    }

    likeBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      var liked = likeBtn.classList.toggle('liked');
      if (liked) {
        state.likedIds.add(String(video._id));
        triggerHeart(heart);
      } else {
        state.likedIds.delete(String(video._id));
      }
    });

    shareBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      var url = window.location.origin + '/video/' + encodeURIComponent(video._id);
      if (navigator.share) {
        navigator.share({ title: video.title || 'CumBear', url: url }).catch(function () { copyText(url, 'Link copied'); });
      } else {
        copyText(url, 'Link copied');
      }
    });

    moreBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      updateCacheStatsUi();
      openModal('moreModal');
    });

    fullBtns.forEach(function (btn) {
      btn.addEventListener('click', function (e) {
        e.stopPropagation();
        openFullVideo(video._id);
      });
    });

    // Single tap pause/play + double tap heart burst
    var lastTap = 0;
    var tapTimer = null;
    var holdTimer = null;
    var holdStartY = 0;
    var holdingSpeed = false;
    var speedLocked = false;

    card.addEventListener('pointerup', function (e) {
      if (e.target.closest('.short-actions, .watch-full-btn, .first-play-cover, .preview-ended')) return;
      if (holdingSpeed) return;
      if (speedLocked) {
        speedLocked = false;
        videoEl.playbackRate = 1.0;
        speedPill.classList.remove('active', 'locked');
        return;
      }

      var now = Date.now();
      if (now - lastTap > 0 && now - lastTap < 280) {
        if (tapTimer) { clearTimeout(tapTimer); tapTimer = null; }
        triggerHeart(heart);
        likeBtn.classList.add('liked');
        lastTap = 0;
      } else {
        lastTap = now;
        tapTimer = setTimeout(function () {
          tapTimer = null;
          if (videoEl.paused) {
            playVideoSafe(videoEl);
            flashHud(hud, hudPlay, hudPause, false);
          } else {
            videoEl.pause();
            flashHud(hud, hudPlay, hudPause, true);
          }
        }, 240);
      }
    });

    // Edge hold => 2x speed, pull down => lock 2x
    holdZones.forEach(function (z) {
      z.addEventListener('pointerdown', function (e) {
        holdStartY = e.clientY;
        holdTimer = setTimeout(function () {
          holdingSpeed = true;
          videoEl.playbackRate = 2.0;
          speedPill.textContent = '⚡ 2× SPEED (Pull down to lock)';
          speedPill.classList.add('active');
        }, 280);
      });
      z.addEventListener('pointermove', function (e) {
        if (!holdingSpeed || speedLocked) return;
        if (e.clientY - holdStartY > 48) {
          speedLocked = true;
          speedPill.textContent = '🔒 2× SPEED LOCKED';
          speedPill.classList.add('locked');
        }
      });
      var endHold = function () {
        if (holdTimer) { clearTimeout(holdTimer); holdTimer = null; }
        if (holdingSpeed && !speedLocked) {
          holdingSpeed = false;
          videoEl.playbackRate = 1.0;
          speedPill.classList.remove('active');
        }
      };
      z.addEventListener('pointerup', endHold);
      z.addEventListener('pointercancel', endHold);
      z.addEventListener('pointerleave', endHold);
    });
  }

  function triggerHeart(el) {
    if (!el) return;
    el.classList.remove('animate');
    void el.offsetWidth;
    el.classList.add('animate');
  }

  function flashHud(hud, playIcon, pauseIcon, isPaused) {
    if (!hud) return;
    playIcon.classList.toggle('hidden', !isPaused);
    pauseIcon.classList.toggle('hidden', isPaused);
    hud.classList.add('show');
    setTimeout(function () { hud.classList.remove('show'); }, 380);
  }

  function playVideoSafe(videoEl) {
    if (!videoEl) return;
    videoEl.muted = state.isMuted;
    var p = videoEl.play();
    if (p && typeof p.catch === 'function') {
      p.catch(function () {
        videoEl.muted = true;
        videoEl.play().catch(function () {});
      });
    }
  }

  /* ==========================================================================
     20% / 50% / 30% BANDWIDTH-AWARE 3-VIDEO WINDOW MANAGER
     - Previous (idx - 1): 20% budget -> keep src attached with preload="metadata"
     - Active   (idx):     50% budget -> preload="auto", high priority, playing
     - Next     (idx + 1): 30% budget -> preload="metadata" + Range prefetch bytes
     - All others:         completely torn down (aborts network requests)
     ========================================================================== */
  function applyBandwidthWindow(activeIdx) {
    state.activeCardIndex = activeIdx;
    var cards = document.querySelectorAll('.short-card');
    var net = getNetworkInfo();

    cards.forEach(function (card) {
      var idx = parseInt(card.dataset.index, 10);
      var v = card.querySelector('.short-video');
      var poster = card.querySelector('.short-poster');
      if (!v) return;
      var src = v.dataset.src || '';

      if (idx === activeIdx) {
        // 50% ACTIVE PLAYING PRIORITY
        v.setAttribute('fetchpriority', 'high');
        v.preload = 'auto';
        if (v.getAttribute('src') !== src) {
          v.src = src;
          v.load();
        }
        v.playbackRate = 1.0;
        if (idx > 0 || state.firstInteraction) playVideoSafe(v);
      } else if (idx === activeIdx - 1) {
        // 20% PREVIOUS VIDEO (warm metadata, paused so scrolling back is instant)
        v.pause();
        v.setAttribute('fetchpriority', 'low');
        v.preload = 'metadata';
        if (v.getAttribute('src') !== src && !net.saveData) {
          v.src = src;
        }
      } else if (idx === activeIdx + 1) {
        // 30% NEXT VIDEO (metadata + adaptive Range byte warm-up)
        v.pause();
        v.setAttribute('fetchpriority', 'auto');
        v.preload = net.saveData ? 'none' : 'metadata';
        if (v.getAttribute('src') !== src && !net.saveData) {
          v.src = src;
        }
        if (!net.saveData && src) {
          prefetchNextBytes(src, net.slow ? BW.nextPrefetchBytesSlow : BW.nextPrefetchBytesFast);
        }
      } else {
        // OUTSIDE 3-VIDEO WINDOW -> TEAR DOWN COMPLETELY
        if (v.getAttribute('src')) {
          try {
            v.pause();
            v.removeAttribute('src');
            v.load();
            v.currentTime = 0;
          } catch (e) {}
          card.classList.remove('buffering');
          if (poster) poster.classList.remove('loaded');
        }
      }
    });

    // Silently fetch next 10-video batch when approaching end
    if (state.videos.length - activeIdx <= PREFETCH_AHEAD && state.hasMore && !state.loadingBatch) {
      fetchNextBatch(false);
    }
  }

  function prefetchNextBytes(url, byteCount) {
    if (!url || state.prefetchedUrls.has(url)) return;
    if (state.nextPrefetchCtrl && state.nextPrefetchUrl !== url) {
      try { state.nextPrefetchCtrl.abort(); } catch (e) {}
    }
    state.nextPrefetchUrl = url;
    var ctrl = new AbortController();
    state.nextPrefetchCtrl = ctrl;

    fetch(url, {
      method: 'GET',
      headers: { Range: 'bytes=0-' + (byteCount - 1) },
      signal: ctrl.signal,
      mode: 'cors',
      credentials: 'omit'
    })
      .then(function (r) {
        if (r.ok || r.status === 206) {
          state.prefetchedUrls.add(url);
          // Read body stream to warm HTTP cache then ignore
          return r.arrayBuffer();
        }
      })
      .catch(function () {
        // Ignore CORS/abort gracefully — <video preload="metadata"> still warms next reel
      });
  }

  /* ---------- Intersection Observer ---------- */
  function setupObserver() {
    if (observer) return;
    var root = document.getElementById('shortsContainer');
    if (!root) return;

    observer = new IntersectionObserver(function (entries) {
      if (state.view !== 'shorts') return;
      entries.forEach(function (entry) {
        var el = entry.target;
        var active = entry.isIntersecting && entry.intersectionRatio >= 0.6;

        if (el.dataset.isVast === '1') {
          if (active) activateVast(el, root);
          else deactivateVast(el, root);
          return;
        }

        if (active) {
          var idx = parseInt(el.dataset.index, 10);
          applyBandwidthWindow(idx);
        }
      });
    }, { root: root, threshold: [0.6] });
  }

  function observeNewCards() {
    setupObserver();
    if (!observer) return;
    document.querySelectorAll('.short-card:not([data-obs]), .vast-card:not([data-obs])').forEach(function (el) {
      el.dataset.obs = '1';
      observer.observe(el);
    });
  }

  /* ---------- 5-Second Unskippable VAST Pre-Roll (Every 3 Shorts) ---------- */
  async function activateVast(card, root) {
    // Pause active short while ad runs
    document.querySelectorAll('.short-video').forEach(function (v) { try { v.pause(); } catch (e) {} });

    var adVideo = card.querySelector('.vast-video');
    var skipBtn = card.querySelector('.vast-skip-pill');
    if (!adVideo || !skipBtn) return;

    if (card.dataset.adLoaded === '1') {
      adVideo.play().catch(function () {});
      return;
    }

    var reqId = ++state.vastReqId;
    root.classList.add('scroll-locked');
    if (state.adLockTimer) clearTimeout(state.adLockTimer);
    state.adLockTimer = setTimeout(function () {
      root.classList.remove('scroll-locked');
      skipBtn.disabled = false;
      skipBtn.classList.add('unlocked');
      skipBtn.textContent = 'Skip Ad ✕';
      state.adLockTimer = null;
    }, AD_LOCK_MAX_MS);

    skipBtn.disabled = true;
    skipBtn.classList.remove('unlocked');
    skipBtn.textContent = 'Ad · 5s';

    var mediaUrl = null;
    var clickUrl = null;
    try {
      var ctrl = new AbortController();
      var t = setTimeout(function () { ctrl.abort(); }, 3800);
      var vastUrl = (CFG.exo && CFG.exo.vastShortsUrl) || 'https://s.magsrv.com/v1/vast.php?idzone=6072050';
      var res = await fetch(vastUrl, { signal: ctrl.signal, credentials: 'omit' });
      clearTimeout(t);
      if (res.ok) {
        var xml = new DOMParser().parseFromString(await res.text(), 'text/xml');
        var files = xml.querySelectorAll('MediaFile');
        for (var i = 0; i < files.length; i++) {
          var s = (files[i].textContent || '').trim();
          if (s.indexOf('http') === 0) { mediaUrl = s; break; }
        }
        var ct = xml.querySelector('ClickThrough');
        if (ct && (ct.textContent || '').trim().indexOf('http') === 0) {
          clickUrl = ct.textContent.trim();
        }
      }
    } catch (e) {}

    if (reqId !== state.vastReqId) return;
    if (clickUrl) card.dataset.clickUrl = clickUrl;

    if (!mediaUrl) {
      root.classList.remove('scroll-locked');
      if (state.adLockTimer) { clearTimeout(state.adLockTimer); state.adLockTimer = null; }
      skipBtn.disabled = false;
      skipBtn.classList.add('unlocked');
      skipBtn.textContent = 'Skip ✕';
      return;
    }

    card.dataset.adLoaded = '1';
    adVideo.src = mediaUrl;
    adVideo.muted = true;
    adVideo.load();
    adVideo.play().catch(function () {});

    var secs = Math.ceil(AD_DURATION_MS / 1000);
    skipBtn.textContent = 'Ad · ' + secs + 's';
    if (state.adSkipTimer) clearInterval(state.adSkipTimer);
    state.adSkipTimer = setInterval(function () {
      secs--;
      if (secs > 0) {
        skipBtn.textContent = 'Ad · ' + secs + 's';
      } else {
        clearInterval(state.adSkipTimer);
        state.adSkipTimer = null;
        root.classList.remove('scroll-locked');
        if (state.adLockTimer) { clearTimeout(state.adLockTimer); state.adLockTimer = null; }
        skipBtn.disabled = false;
        skipBtn.classList.add('unlocked');
        skipBtn.textContent = 'Skip Ad ✕';
      }
    }, 1000);
  }

  function deactivateVast(card, root) {
    root.classList.remove('scroll-locked');
    if (state.adSkipTimer) { clearInterval(state.adSkipTimer); state.adSkipTimer = null; }
    if (state.adLockTimer) { clearTimeout(state.adLockTimer); state.adLockTimer = null; }
    var v = card.querySelector('.vast-video');
    if (v && card.dataset.adLoaded === '1') {
      try { v.pause(); v.removeAttribute('src'); v.load(); } catch (e) {}
      card.dataset.adLoaded = '';
    }
  }

  /* ---------- Sound Sync ---------- */
  function toggleSound() {
    state.isMuted = !state.isMuted;
    var btn = document.getElementById('headerSoundBtn');
    if (btn) {
      btn.querySelector('.icon-muted').classList.toggle('hidden', !state.isMuted);
      btn.querySelector('.icon-unmuted').classList.toggle('hidden', state.isMuted);
    }
    document.querySelectorAll('.short-video').forEach(function (v) { v.muted = state.isMuted; });
    showToast(state.isMuted ? 'Muted' : 'Sound on', 1200);
  }

  /* ---------- Crypto Tip Modal ---------- */
  function renderTipWallets() {
    var list = document.getElementById('tipWalletsList');
    if (!list) return;
    var tips = CFG.tips || [];
    list.innerHTML = '';

    tips.forEach(function (w) {
      var card = document.createElement('button');
      card.type = 'button';
      card.className = 'tip-wallet-card';
      card.innerHTML =
        '<div class="tip-wallet-top">' +
          '<span class="tip-chain"><span class="tip-dot" style="background:' + escapeHtml(w.accent) + '"></span>' + escapeHtml(w.name) + '</span>' +
          '<span class="tip-network">' + escapeHtml(w.network) + '</span>' +
        '</div>' +
        '<div class="tip-address-row">' +
          '<span class="tip-address">' + escapeHtml(w.address) + '</span>' +
          '<span class="copy-chip">Copy</span>' +
        '</div>';

      card.addEventListener('click', function () {
        copyText(w.address, w.name + ' address copied!');
        card.classList.add('copied');
        var chip = card.querySelector('.copy-chip');
        if (chip) chip.textContent = 'Copied ✓';
        setTimeout(function () {
          card.classList.remove('copied');
          if (chip) chip.textContent = 'Copy';
        }, 1800);
      });
      list.appendChild(card);
    });
  }

  function copyText(text, toastMsg) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () {
        showToast(toastMsg || 'Copied');
      }).catch(function () { fallbackCopy(text, toastMsg); });
    } else {
      fallbackCopy(text, toastMsg);
    }
  }

  function fallbackCopy(text, toastMsg) {
    try {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      showToast(toastMsg || 'Copied');
    } catch (e) {
      showToast(text);
    }
  }

  function openModal(id) {
    var m = document.getElementById(id);
    if (m) m.classList.remove('hidden');
  }
  function closeModal(id) {
    var m = document.getElementById(id);
    if (m) m.classList.add('hidden');
  }

  /* ---------- Full Videos Player View (/video/:id) ---------- */
  function openFullVideo(id, pushHistory) {
    if (!id) return;
    var root = document.getElementById('shortsContainer');
    if (state.view === 'shorts' && root) {
      state.savedScrollTop = root.scrollTop;
    }

    // Pause all shorts immediately
    document.querySelectorAll('.short-video, .vast-video').forEach(function (v) {
      try { v.pause(); } catch (e) {}
    });

    state.view = 'player';
    document.getElementById('shortsView').classList.add('hidden');
    document.getElementById('playerView').classList.remove('hidden');

    if (pushHistory !== false) {
      try {
        history.pushState({ view: 'player', videoId: String(id) }, '', '/video/' + encodeURIComponent(id));
      } catch (e) {}
    }
    loadFullVideo(id);
  }

  function backToShorts(pushHistory) {
    stopFullPlayer();
    state.view = 'shorts';
    document.getElementById('playerView').classList.add('hidden');
    document.getElementById('shortsView').classList.remove('hidden');

    if (pushHistory !== false) {
      try { history.pushState({ view: 'shorts' }, '', '/'); } catch (e) {}
    }

    var root = document.getElementById('shortsContainer');
    if (root && state.savedScrollTop) {
      root.scrollTop = state.savedScrollTop;
    }
    if (state.activeCardIndex >= 0) {
      applyBandwidthWindow(state.activeCardIndex);
    } else if (!state.videos.length) {
      fetchNextBatch(true);
    }
  }

  function stopFullPlayer() {
    state.playerAdFinished = true;
    if (state.playerAdTimer) { clearInterval(state.playerAdTimer); state.playerAdTimer = null; }
    var main = document.getElementById('mainPlayerVideo');
    var ad = document.getElementById('playerVastVideo');
    var ov = document.getElementById('playerVastOverlay');
    try { if (main) { main.pause(); main.removeAttribute('src'); main.load(); } } catch (e) {}
    try { if (ad) { ad.pause(); ad.removeAttribute('src'); ad.load(); } } catch (e) {}
    if (ov) ov.classList.add('hidden');
    state.currentVideo = null;
  }

  function loadFullVideo(videoId) {
    stopFullPlayer();
    state.playerAdFinished = false;

    var titleEl = document.getElementById('playerTitle');
    var posterCover = document.getElementById('playerPosterCover');
    var posterImg = document.getElementById('playerPosterImg');
    var viewsEl = document.getElementById('playerViewsCount');
    var likeCountEl = document.getElementById('playerLikeCount');

    titleEl.textContent = 'Loading…';
    posterCover.classList.remove('hidden');
    posterImg.src = '/cumb-header.png';

    fetch(CFG.helpers.singleVideoUrl(videoId), { credentials: 'omit' })
      .then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      })
      .then(function (json) {
        var d = json && (json.data || json.video || json);
        if (!d || !d.playableUrl) throw new Error('Missing stream');
        state.currentVideo = d;
        titleEl.textContent = d.title || 'Untitled Video';
        posterImg.src = d.thumbnailUrl || '/cumb-header.png';
        viewsEl.textContent = formatCount(d.views || stableViews(d._id));
        likeCountEl.textContent = formatCount(stableLikes(d._id));
        renderRelatedVideos(d._id);

        posterCover.onclick = function (e) {
          e.preventDefault();
          triggerJuicyPop();
          startPlayerVast();
        };
      })
      .catch(function () {
        titleEl.textContent = 'Video unavailable';
        showToast('Could not load this video');
      });
  }

  async function startPlayerVast() {
    var ov = document.getElementById('playerVastOverlay');
    var ad = document.getElementById('playerVastVideo');
    var skip = document.getElementById('playerVastSkipBtn');
    var cover = document.getElementById('playerPosterCover');
    cover.classList.add('hidden');
    ov.classList.remove('hidden');

    var mediaUrl = null;
    var clickUrl = null;
    try {
      var ctrl = new AbortController();
      var t = setTimeout(function () { ctrl.abort(); }, 4500);
      var res = await fetch((CFG.exo && CFG.exo.vastPlayerUrl) || 'https://s.magsrv.com/v1/vast.php?idz=6072046', {
        signal: ctrl.signal, credentials: 'omit'
      });
      clearTimeout(t);
      if (res.ok) {
        var xml = new DOMParser().parseFromString(await res.text(), 'text/xml');
        var files = xml.querySelectorAll('MediaFile');
        for (var i = 0; i < files.length; i++) {
          var s = (files[i].textContent || '').trim();
          if (s.indexOf('http') === 0) { mediaUrl = s; break; }
        }
        var ct = xml.querySelector('ClickThrough');
        if (ct && (ct.textContent || '').trim().indexOf('http') === 0) clickUrl = ct.textContent.trim();
      }
    } catch (e) {}

    if (!mediaUrl) return finishPlayerVast();

    ad.muted = true;
    ad.src = mediaUrl;
    ad.play().catch(function () { finishPlayerVast(); });
    ad.onended = finishPlayerVast;
    ov.onclick = clickUrl ? function () { window.open(clickUrl, '_blank', 'noopener,noreferrer'); } : null;

    var rem = 5;
    skip.disabled = true;
    skip.classList.remove('unlocked');
    skip.textContent = 'Ad · ' + rem + 's';
    state.playerAdTimer = setInterval(function () {
      rem--;
      if (rem <= 0) {
        clearInterval(state.playerAdTimer);
        state.playerAdTimer = null;
        skip.disabled = false;
        skip.classList.add('unlocked');
        skip.textContent = 'Skip Ad';
        skip.onclick = finishPlayerVast;
        finishPlayerVast();
      } else {
        skip.textContent = 'Ad · ' + rem + 's';
      }
    }, 1000);
  }

  function finishPlayerVast() {
    if (state.playerAdFinished) return;
    state.playerAdFinished = true;
    if (state.playerAdTimer) { clearInterval(state.playerAdTimer); state.playerAdTimer = null; }
    var ov = document.getElementById('playerVastOverlay');
    var ad = document.getElementById('playerVastVideo');
    var main = document.getElementById('mainPlayerVideo');
    try { ad.pause(); ad.removeAttribute('src'); ad.load(); } catch (e) {}
    ov.classList.add('hidden');
    if (state.currentVideo && state.currentVideo.playableUrl) {
      main.src = state.currentVideo.playableUrl;
      main.load();
      playVideoSafe(main);
    }
  }

  function renderRelatedVideos(excludeId) {
    var grid = document.getElementById('relatedGrid');
    if (!grid) return;
    grid.innerHTML = '';
    var list = state.videos.filter(function (v) { return String(v._id) !== String(excludeId); }).slice(0, 12);
    list.forEach(function (v) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'related-card';
      btn.innerHTML =
        '<img src="' + escapeHtml(v.thumbnailUrl || '/cumb-header.png') + '" loading="lazy" alt="">' +
        '<span>' + escapeHtml(v.title || 'Untitled') + '</span>';
      btn.addEventListener('click', function () {
        if (window.CumBearAds && window.CumBearAds.beforeOpenPlayer) {
          window.CumBearAds.beforeOpenPlayer(function () { openFullVideo(v._id, true); });
        } else {
          openFullVideo(v._id, true);
        }
      });
      grid.appendChild(btn);
    });
  }

  /* ---------- Global Wiring & Boot ---------- */
  function wireGlobalControls() {
    document.getElementById('brandHomeBtn').addEventListener('click', function () {
      if (state.view === 'player') backToShorts(true);
      else {
        var root = document.getElementById('shortsContainer');
        if (root) root.scrollTo({ top: 0, behavior: 'smooth' });
      }
    });

    document.getElementById('headerSoundBtn').addEventListener('click', toggleSound);
    document.getElementById('playerBackBtn').addEventListener('click', function () { backToShorts(true); });

    document.getElementById('playerCtaBtn').addEventListener('click', function () {
      if (window.CumBearAds && window.CumBearAds.openCrak) window.CumBearAds.openCrak();
    });

    document.getElementById('playerLikeBtn').addEventListener('click', function () {
      this.classList.toggle('liked');
    });

    document.getElementById('playerShareBtn').addEventListener('click', function () {
      if (!state.currentVideo) return;
      var url = window.location.origin + '/video/' + encodeURIComponent(state.currentVideo._id);
      if (navigator.share) navigator.share({ title: state.currentVideo.title || 'CumBear', url: url }).catch(function () { copyText(url, 'Link copied'); });
      else copyText(url, 'Link copied');
    });

    // All Tip buttons open the glass Crypto Tip modal
    document.addEventListener('click', function (e) {
      if (e.target.closest('.tip-trigger-btn')) {
        closeModal('moreModal');
        openModal('tipModal');
      }
    });

    document.getElementById('closeTipModal').addEventListener('click', function () { closeModal('tipModal'); });
    document.getElementById('closeMoreModal').addEventListener('click', function () { closeModal('moreModal'); });

    ['tipModal', 'moreModal'].forEach(function (id) {
      var overlay = document.getElementById(id);
      overlay.addEventListener('click', function (e) {
        if (e.target === overlay) closeModal(id);
      });
    });

    window.addEventListener('popstate', function () {
      var m = (window.location.pathname || '/').match(/^\/(?:video|watch|shorts)\/([A-Za-z0-9_-]+)/);
      if (m) openFullVideo(m[1], false);
      else backToShorts(false);
    });

    window.addEventListener('online', function () { updateNetworkPill(); showToast('Back online'); });
    window.addEventListener('offline', function () { updateNetworkPill(); showToast('No internet connection'); });
    var conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
    if (conn && conn.addEventListener) conn.addEventListener('change', updateNetworkPill);
  }

  function boot() {
    renderTipWallets();
    wireGlobalControls();
    updateNetworkPill();

    // Support direct deep link to /video/:id or /watch/:id
    var m = (window.location.pathname || '/').match(/^\/(?:video|watch|shorts)\/([A-Za-z0-9_-]+)/);
    fetchNextBatch(true);
    if (m) {
      openFullVideo(m[1], false);
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
