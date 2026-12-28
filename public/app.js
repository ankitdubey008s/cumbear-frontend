/**
 * ==========================================================================
 * CUMBEAR v6 (PRODUCTION) — SHORTS + SINGLE-PAGE PLAYER + ROBUST VAST
 * Fixes in v6:
 *  1. Instream VAST resolver now follows <Wrapper>/<VASTAdTagURI> (up to 3 hops),
 *     filters specifically for browser-playable MP4/WebM <MediaFile>s,
 *     fires <Impression> beacons, parses <Linear skipoffset="...">, and
 *     lets each ad keep its own click/controls naturally.
 *  2. 9:16 vertical screen stage with Banner tightly above video (no big gap).
 *  3. Vertical ad card (every 3 shorts) has NO banner — pure vertical instream.
 *  4. Right toolbar: Like (+count), Mute/Unmute, Share, Support.
 *  5. Player (/video/:id) is a single non-scrolling page with ONLY that video.
 *  6. Keeps 10->20->100 shared batch cache (legacy fallback) + 20/50/30 preload.
 * ==========================================================================
 */
(function () {
  'use strict';
  if (window.__cumbearV6Loaded) return;
  window.__cumbearV6Loaded = true;

  var CFG = window.CUMBEAR;
  var SHORTS = CFG.shorts;
  var BW = SHORTS.bandwidth;
  var SEEN_KEY = 'cumbear_v6_seen';
  var SEED_KEY = 'cumbear_v6_seed';

  var state = {
    view: 'shorts',
    videos: [],
    batchIndex: 0,
    hasMore: true,
    loadingBatch: false,
    legacyMode: false,
    legacyPool: [],
    activeIdx: -1,
    savedScrollTop: 0,
    isMuted: true,
    firstTapDone: false,
    seenIds: loadSeen(),
    seed: loadSeed(),
    nextPrefetchCtrl: null,
    nextPrefetchUrl: '',
    prefetched: new Set(),
    vastReqId: 0,
    playerAdDone: false,
    playerAdTimer: null,
    currentVideo: null
  };

  var observer = null;
  var toastTimer = null;

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function fmt(n) {
    n = Number(n) || 0;
    if (n >= 1000000) return (n / 1000000).toFixed(1) + 'M';
    if (n >= 1000) return (n / 1000).toFixed(1) + 'k';
    return String(n);
  }
  function hash(str) {
    var h = 2166136261;
    str = String(str || '');
    for (var i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }
  function likesFor(id) { return 1200 + (hash(id + 'l') % 88000); }

  function loadSeed() {
    try {
      var s = sessionStorage.getItem(SEED_KEY);
      if (s) return s;
      s = 's_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7);
      sessionStorage.setItem(SEED_KEY, s);
      return s;
    } catch (e) { return 's_' + Math.random().toString(36).slice(2, 8); }
  }
  function loadSeen() {
    try {
      var a = JSON.parse(localStorage.getItem(SEEN_KEY) || '[]');
      return Array.isArray(a) ? new Set(a.slice(-300)) : new Set();
    } catch (e) { return new Set(); }
  }
  function markSeen(id) {
    if (!id) return;
    id = String(id);
    if (state.seenIds.has(id)) return;
    state.seenIds.add(id);
    try { localStorage.setItem(SEEN_KEY, JSON.stringify(Array.from(state.seenIds).slice(-300))); } catch (e) {}
  }

  function toast(msg, ms) {
    var el = document.getElementById('glassToast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('show'); }, ms || 2200);
  }
  function copy(text, msg) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { toast(msg || 'Copied!'); }).catch(function () { fallbackCopy(text, msg); });
    } else fallbackCopy(text, msg);
  }
  function fallbackCopy(text, msg) {
    try {
      var ta = document.createElement('textarea');
      ta.value = text; ta.style.cssText = 'position:fixed;opacity:0';
      document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove();
      toast(msg || 'Copied!');
    } catch (e) { toast(text); }
  }
  function netInfo() {
    var c = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
    var saveData = !!(c && c.saveData);
    var eff = (c && c.effectiveType) || '4g';
    var slow = saveData || eff === 'slow-2g' || eff === '2g' || eff === '3g' ||
      (c && typeof c.downlink === 'number' && c.downlink > 0 && c.downlink < 1.5);
    return { saveData: saveData, slow: slow };
  }
  function serveExo() {
    try { window.AdProvider = window.AdProvider || []; window.AdProvider.push({ serve: {} }); } catch (e) {}
  }

  /* ==========================================================================
     ROBUST VAST RESOLVER (Follows <Wrapper>, filters MP4/WebM, fires Impression)
     ========================================================================== */
  function parseSkipOffset(str) {
    if (!str) return null;
    str = String(str).trim();
    var m = str.match(/^(\d+):(\d+):(\d+(?:\.\d+)?)$/);
    if (m) return Math.round(parseInt(m[1], 10) * 3600 + parseInt(m[2], 10) * 60 + parseFloat(m[3]));
    if (/^\d+$/.test(str)) return parseInt(str, 10);
    return null;
  }

  function firePixel(url) {
    if (!url || url.indexOf('http') !== 0) return;
    try { var img = new Image(); img.referrerPolicy = 'no-referrer-when-downgrade'; img.src = url; } catch (e) {}
  }

  async function resolveVast(tagUrl, depth, impressions) {
    depth = depth || 0;
    impressions = impressions || [];
    if (depth > 3 || !tagUrl || tagUrl.indexOf('http') !== 0) return null;

    var ctrl = new AbortController();
    var timer = setTimeout(function () { ctrl.abort(); }, 4500);
    try {
      var res = await fetch(tagUrl, { signal: ctrl.signal, credentials: 'omit' });
      clearTimeout(timer);
      if (!res.ok) return null;
      var xmlText = await res.text();
      if (!xmlText || xmlText.indexOf('<VAST') === -1) return null;

      var doc = new DOMParser().parseFromString(xmlText, 'text/xml');

      // Collect Impression beacons at every hop
      doc.querySelectorAll('Impression').forEach(function (el) {
        var u = (el.textContent || '').trim();
        if (u.indexOf('http') === 0) impressions.push(u);
      });

      // Follow Wrapper <VASTAdTagURI> if present
      var wrapperUri = doc.querySelector('Wrapper VASTAdTagURI, VASTAdTagURI');
      if (wrapperUri) {
        var nextUrl = (wrapperUri.textContent || '').trim();
        if (nextUrl.indexOf('http') === 0 && nextUrl !== tagUrl) {
          return resolveVast(nextUrl, depth + 1, impressions);
        }
      }

      // Filter MediaFiles for browser-playable MP4/WebM first
      var mediaUrl = null;
      var fallbackUrl = null;
      doc.querySelectorAll('MediaFile').forEach(function (el) {
        var u = (el.textContent || '').trim();
        var type = (el.getAttribute('type') || '').toLowerCase();
        if (u.indexOf('http') !== 0) return;
        if (!fallbackUrl) fallbackUrl = u;
        if (!mediaUrl && (type.indexOf('mp4') !== -1 || type.indexOf('webm') !== -1 || /\.(mp4|webm)(\?|$)/i.test(u))) {
          mediaUrl = u;
        }
      });

      var chosen = mediaUrl || fallbackUrl;
      if (!chosen) return null;

      var clickEl = doc.querySelector('ClickThrough');
      var clickUrl = clickEl ? (clickEl.textContent || '').trim() : '';
      if (clickUrl.indexOf('http') !== 0) clickUrl = null;

      var linear = doc.querySelector('Linear');
      var skipOffset = linear ? parseSkipOffset(linear.getAttribute('skipoffset')) : null;

      return { mediaUrl: chosen, clickUrl: clickUrl, skipOffset: skipOffset, impressions: impressions };
    } catch (e) {
      clearTimeout(timer);
      return null;
    }
  }

  /* ---------- Batch Loader (10 -> 20 -> ... -> 100, legacy fallback) ---------- */
  function shuffle(arr) {
    var a = arr.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }

  async function fetchBatch(isInitial) {
    if (state.loadingBatch || (!state.hasMore && !isInitial)) return;
    state.loadingBatch = true;
    var root = document.getElementById('shortsContainer');

    try {
      var items = [];
      if (state.legacyMode) {
        items = state.legacyPool.splice(0, SHORTS.batchSize);
        if (!items.length) {
          var lr = await fetch(CFG.helpers.videoListUrl({ _: Date.now() }), { credentials: 'omit' });
          if (!lr.ok) throw new Error('HTTP ' + lr.status);
          var lj = await lr.json();
          var raw = ((lj && lj.data) || []).filter(function (v) { return v && v.playableUrl && !state.seenIds.has(String(v._id)); });
          if (!raw.length) {
            state.seenIds.clear();
            raw = ((lj && lj.data) || []).filter(function (v) { return v && v.playableUrl; });
          }
          state.legacyPool = shuffle(raw);
          items = state.legacyPool.splice(0, SHORTS.batchSize);
        }
        state.hasMore = state.legacyPool.length > 0 || state.videos.length < SHORTS.maxCacheVideos;
      } else {
        var res = await fetch(CFG.helpers.batchUrl({
          batch: state.batchIndex,
          seed: state.seed,
          exclude: Array.from(state.seenIds).slice(-120).join(',')
        }), { credentials: 'omit' });

        if (res.status === 404 || res.status === 400) {
          state.legacyMode = true;
          state.loadingBatch = false;
          return fetchBatch(isInitial);
        }
        if (!res.ok) throw new Error('HTTP ' + res.status);
        var json = await res.json();
        if (!json || !json.success || !Array.isArray(json.data)) throw new Error('Bad JSON');

        items = json.data.filter(function (v) { return v && v.playableUrl && !state.seenIds.has(String(v._id)); });
        var meta = json.meta || {};
        state.hasMore = meta.hasMore !== false;
        state.batchIndex = typeof meta.nextBatch === 'number' ? meta.nextBatch : (state.batchIndex + 1);
      }

      if (items.length) {
        if (isInitial && root) root.innerHTML = '';
        appendCards(items);
        serveExo();
      } else if (isInitial && root) {
        root.innerHTML = '<div class="shorts-skeleton"><div class="skeleton-text">No videos available</div></div>';
      }
    } catch (e) {
      if (isInitial && root) {
        root.innerHTML =
          '<div class="shorts-skeleton">' +
            '<div class="skeleton-text">Connection issue — tap retry</div>' +
            '<button class="gold-tip-btn" id="retryBtn" type="button">Retry</button>' +
          '</div>';
        var rb = document.getElementById('retryBtn');
        if (rb) rb.onclick = function () { fetchBatch(true); };
      }
    } finally {
      state.loadingBatch = false;
    }
  }

  function appendCards(list) {
    var root = document.getElementById('shortsContainer');
    if (!root) return;
    var frag = document.createDocumentFragment();

    list.forEach(function (v) {
      var idx = state.videos.length;
      state.videos.push(v);
      markSeen(v._id);
      frag.appendChild(buildShortCard(v, idx));
      // Every 3 shorts => pure vertical instream ad (NO banner!)
      if ((idx + 1) % SHORTS.adEvery === 0) {
        frag.appendChild(buildVastCard(idx));
      }
    });

    root.appendChild(frag);
    observeCards();
  }

  /* ---------- Build Short Card (9:16 screen: tight Banner + 3m Video + Toolbar) ---------- */
  function buildShortCard(video, index) {
    var id = String(video._id);
    var title = esc(video.title || 'Untitled Short');
    var thumb = esc(video.thumbnailUrl || '/cumb-header.png');
    var likes = fmt(likesFor(id));
    var isFirst = index === 0;

    var card = document.createElement('article');
    card.className = 'short-card';
    card.dataset.index = String(index);
    card.dataset.id = id;

    card.innerHTML =
      '<div class="reel-frame">' +
        '<div class="reel-core-stack">' +
          '<div class="reel-banner-slot">' +
            '<div class="ad-banner-mobile"><ins class="eas6a97888e10" data-zoneid="6072026"></ins></div>' +
            '<div class="ad-banner-desktop"><ins class="eas6a97888e2" data-zoneid="6072024"></ins></div>' +
          '</div>' +
          '<div class="short-video-stage">' +
            '<img class="short-poster" src="' + thumb + '" loading="' + (isFirst ? 'eager' : 'lazy') + '" decoding="async" alt="">' +
            '<video class="short-video" playsinline webkit-playsinline loop preload="none" data-src="' + esc(video.playableUrl) + '"></video>' +
            '<div class="video-spinner"></div>' +
            (isFirst
              ? '<div class="first-play-cover" id="firstPlayCover">' +
                  '<div class="first-play-ring"><svg viewBox="0 0 24 24"><polygon points="5 3 19 12 5 21 5 3"/></svg></div>' +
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
            '<div class="progress-track"><div class="progress-fill"></div></div>' +
            '<div class="preview-ended hidden">' +
              '<h3>3-Minute Preview Ended</h3>' +
              '<button class="watch-full-btn" type="button">Watch Full Video</button>' +
            '</div>' +
          '</div>' +
        '</div>' +

        '<div class="card-scrim"></div>' +

        /* Right Toolbar: Like (+count), Mute/Unmute, Share, Support */
        '<div class="short-actions">' +
          '<button class="action-unit like-btn" type="button" aria-label="Like">' +
            '<span class="action-circle"><svg viewBox="0 0 24 24"><path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/></svg></span>' +
            '<span class="action-label">' + likes + '</span>' +
          '</button>' +
          '<button class="action-unit mute-btn" type="button" aria-label="Mute or Unmute">' +
            '<span class="action-circle">' +
              '<svg class="i-muted" viewBox="0 0 24 24"><path d="M16.5 12c0-1.77-1.02-3.29-2.5-4.03v2.21l2.45 2.45c.03-.2.05-.41.05-.63zm2.5 0c0 .94-.2 1.82-.54 2.64l1.51 1.51C20.63 14.91 21 13.5 21 12c0-4.28-2.99-7.86-7-8.77v2.06c2.89.86 5 3.54 5 6.71zM4.27 3L3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06c1.38-.31 2.63-.95 3.69-1.81L19.73 21 21 19.73l-9-9L4.27 3zM12 4L9.91 6.09 12 8.18V4z"/></svg>' +
              '<svg class="i-sound hidden" viewBox="0 0 24 24"><path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z"/></svg>' +
            '</span>' +
            '<span class="action-label mute-lbl">Mute</span>' +
          '</button>' +
          '<button class="action-unit share-btn" type="button" aria-label="Share">' +
            '<span class="action-circle stroke-icon"><svg viewBox="0 0 24 24"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/></svg></span>' +
            '<span class="action-label">Share</span>' +
          '</button>' +
          '<a class="action-unit support-unit" href="' + CFG.supportUrl + '" target="_blank" rel="noopener noreferrer" aria-label="Support">' +
            '<span class="action-circle stroke-icon"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg></span>' +
            '<span class="action-label">Support</span>' +
          '</a>' +
        '</div>' +

        /* Bottom-Left: CumBear + Title + Watch Full Video */
        '<div class="short-info">' +
          '<div class="creator-chip"><span class="creator-dot"></span><span>CumBear</span></div>' +
          '<div class="short-title">' + title + '</div>' +
          '<button class="watch-full-btn" type="button">' +
            '<span>Watch Full Video</span>' +
            '<svg viewBox="0 0 24 24"><polyline points="9 18 15 12 9 6"/></svg>' +
          '</button>' +
        '</div>' +
      '</div>';

    wireShortCard(card, video);
    return card;
  }

  /* ---------- Vertical Instream Ad Card (NO banner — natural ad controls) ---------- */
  function buildVastCard(afterIdx) {
    var card = document.createElement('div');
    card.className = 'vast-card';
    card.dataset.isVast = '1';
    card.dataset.after = String(afterIdx);

    card.innerHTML =
      '<div class="reel-frame">' +
        '<div class="vast-stage">' +
          '<span class="vast-sponsor-tag">Ad</span>' +
          '<button class="vast-skip-btn hidden" type="button">Skip</button>' +
          '<video class="vast-video" controls muted playsinline webkit-playsinline preload="none"></video>' +
        '</div>' +
      '</div>';

    card.querySelector('.vast-skip-btn').addEventListener('click', function (e) {
      e.stopPropagation();
      var next = card.nextElementSibling;
      if (next) next.scrollIntoView({ behavior: 'smooth' });
    });

    return card;
  }

  function wireShortCard(card, video) {
    var v = card.querySelector('.short-video');
    var poster = card.querySelector('.short-poster');
    var fill = card.querySelector('.progress-fill');
    var ended = card.querySelector('.preview-ended');
    var hud = card.querySelector('.center-hud');
    var hudPlay = card.querySelector('.hud-play');
    var hudPause = card.querySelector('.hud-pause');
    var heart = card.querySelector('.heart-burst');
    var speedPill = card.querySelector('.speed-pill');
    var firstCover = card.querySelector('#firstPlayCover');
    var muteBtn = card.querySelector('.mute-btn');
    var likeBtn = card.querySelector('.like-btn');
    var shareBtn = card.querySelector('.share-btn');
    var fullBtns = card.querySelectorAll('.watch-full-btn');
    var stage = card.querySelector('.short-video-stage');
    var holdZones = card.querySelectorAll('.hold-zone');
    var shareUrl = window.location.origin + '/video/' + encodeURIComponent(video._id);

    v.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    v.addEventListener('waiting', function () { card.classList.add('buffering'); });
    v.addEventListener('playing', function () {
      card.classList.remove('buffering');
      poster.classList.add('loaded');
      ended.classList.add('hidden');
    });
    v.addEventListener('canplay', function () { card.classList.remove('buffering'); });
    v.addEventListener('timeupdate', function () {
      if (fill) fill.style.width = Math.min(100, (v.currentTime / SHORTS.previewMaxSeconds) * 100) + '%';
      if (v.currentTime >= SHORTS.previewMaxSeconds) {
        v.pause();
        ended.classList.remove('hidden');
      }
    });

    if (firstCover) {
      firstCover.addEventListener('click', function (e) {
        e.stopPropagation();
        firstCover.classList.add('hidden');
        state.firstTapDone = true;
        applyWindow(0);
        playSafe(v);
      });
    }

    muteBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      state.isMuted = !state.isMuted;
      syncMuteUI();
    });

    likeBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      if (likeBtn.classList.toggle('liked')) {
        heart.classList.remove('animate'); void heart.offsetWidth; heart.classList.add('animate');
      }
    });

    shareBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      if (navigator.share) navigator.share({ title: video.title || 'CumBear', url: shareUrl }).catch(function () { copy(shareUrl, 'Link copied!'); });
      else copy(shareUrl, 'Link copied!');
    });

    fullBtns.forEach(function (btn) {
      btn.addEventListener('click', function (e) {
        e.stopPropagation();
        openFullVideo(video._id, true);
      });
    });

    var lastTap = 0, tapTimer = null, holdTimer = null, holdY = 0, holding = false, locked = false;
    stage.addEventListener('pointerup', function (e) {
      if (e.target.closest('.first-play-cover, .preview-ended')) return;
      if (holding) return;
      if (locked) { locked = false; v.playbackRate = 1.0; speedPill.classList.remove('active', 'locked'); return; }
      var now = Date.now();
      if (now - lastTap > 0 && now - lastTap < 280) {
        if (tapTimer) { clearTimeout(tapTimer); tapTimer = null; }
        heart.classList.remove('animate'); void heart.offsetWidth; heart.classList.add('animate');
        likeBtn.classList.add('liked');
        lastTap = 0;
      } else {
        lastTap = now;
        tapTimer = setTimeout(function () {
          tapTimer = null;
          var willPause = !v.paused;
          if (willPause) v.pause(); else playSafe(v);
          hudPlay.classList.toggle('hidden', !willPause);
          hudPause.classList.toggle('hidden', willPause);
          hud.classList.add('show');
          setTimeout(function () { hud.classList.remove('show'); }, 340);
        }, 220);
      }
    });

    holdZones.forEach(function (z) {
      z.addEventListener('pointerdown', function (e) {
        holdY = e.clientY;
        holdTimer = setTimeout(function () {
          holding = true; v.playbackRate = 2.0;
          speedPill.textContent = '⚡ 2× SPEED'; speedPill.classList.add('active');
        }, 280);
      });
      z.addEventListener('pointermove', function (e) {
        if (holding && !locked && e.clientY - holdY > 45) {
          locked = true; speedPill.textContent = '🔒 2× LOCKED'; speedPill.classList.add('locked');
        }
      });
      var stop = function () {
        if (holdTimer) { clearTimeout(holdTimer); holdTimer = null; }
        if (holding && !locked) { holding = false; v.playbackRate = 1.0; speedPill.classList.remove('active'); }
      };
      z.addEventListener('pointerup', stop);
      z.addEventListener('pointercancel', stop);
      z.addEventListener('pointerleave', stop);
    });
  }

  function syncMuteUI() {
    document.querySelectorAll('.short-card').forEach(function (card) {
      var v = card.querySelector('.short-video');
      var btn = card.querySelector('.mute-btn');
      if (v) v.muted = state.isMuted;
      if (btn) {
        btn.querySelector('.i-muted').classList.toggle('hidden', !state.isMuted);
        btn.querySelector('.i-sound').classList.toggle('hidden', state.isMuted);
        btn.querySelector('.mute-lbl').textContent = state.isMuted ? 'Mute' : 'Sound';
      }
    });
  }

  function playSafe(v) {
    if (!v) return;
    v.muted = state.isMuted;
    var p = v.play();
    if (p && typeof p.catch === 'function') {
      p.catch(function () { v.muted = true; v.play().catch(function () {}); });
    }
  }

  /* ---------- 20% / 50% / 30% Bandwidth Window ---------- */
  function applyWindow(activeIdx) {
    state.activeIdx = activeIdx;
    var net = netInfo();

    document.querySelectorAll('.short-card').forEach(function (card) {
      var idx = parseInt(card.dataset.index, 10);
      var v = card.querySelector('.short-video');
      var poster = card.querySelector('.short-poster');
      if (!v) return;
      var src = v.dataset.src || '';

      if (idx === activeIdx) {
        v.setAttribute('fetchpriority', 'high');
        v.preload = 'auto';
        if (v.getAttribute('src') !== src) { v.src = src; v.load(); }
        v.playbackRate = 1.0;
        if (idx > 0 || state.firstTapDone) playSafe(v);
      } else if (idx === activeIdx - 1) {
        v.pause(); v.setAttribute('fetchpriority', 'low'); v.preload = 'metadata';
        if (v.getAttribute('src') !== src && !net.saveData) v.src = src;
      } else if (idx === activeIdx + 1) {
        v.pause(); v.setAttribute('fetchpriority', 'auto'); v.preload = net.saveData ? 'none' : 'metadata';
        if (v.getAttribute('src') !== src && !net.saveData) v.src = src;
        if (!net.saveData && src) prefetchNext(src, net.slow ? BW.nextPrefetchBytesSlow : BW.nextPrefetchBytesFast);
      } else if (v.getAttribute('src')) {
        try { v.pause(); v.removeAttribute('src'); v.load(); v.currentTime = 0; } catch (e) {}
        card.classList.remove('buffering');
        if (poster) poster.classList.remove('loaded');
      }
    });

    if (state.videos.length - activeIdx <= SHORTS.prefetchAheadThreshold && state.hasMore && !state.loadingBatch) {
      fetchBatch(false);
    }
  }

  function prefetchNext(url, bytes) {
    if (!url || state.prefetched.has(url)) return;
    if (state.nextPrefetchCtrl && state.nextPrefetchUrl !== url) {
      try { state.nextPrefetchCtrl.abort(); } catch (e) {}
    }
    state.nextPrefetchUrl = url;
    var ctrl = new AbortController();
    state.nextPrefetchCtrl = ctrl;
    fetch(url, { headers: { Range: 'bytes=0-' + (bytes - 1) }, signal: ctrl.signal, credentials: 'omit' })
      .then(function (r) { if (r.ok || r.status === 206) { state.prefetched.add(url); return r.arrayBuffer(); } })
      .catch(function () {});
  }

  function observeCards() {
    var root = document.getElementById('shortsContainer');
    if (!observer && root) {
      observer = new IntersectionObserver(function (entries) {
        if (state.view !== 'shorts') return;
        entries.forEach(function (entry) {
          var el = entry.target;
          var on = entry.isIntersecting && entry.intersectionRatio >= 0.6;
          if (el.dataset.isVast === '1') {
            if (on) activateVerticalVast(el);
            else deactivateVerticalVast(el);
          } else if (on) {
            applyWindow(parseInt(el.dataset.index, 10));
          }
        });
      }, { root: root, threshold: [0.6] });
    }
    document.querySelectorAll('.short-card:not([data-obs]), .vast-card:not([data-obs])').forEach(function (el) {
      el.dataset.obs = '1';
      observer.observe(el);
    });
  }

  /* ---------- Vertical Instream Ad (respects ad's own choices/skip/controls) ---------- */
  async function activateVerticalVast(card) {
    document.querySelectorAll('.short-video').forEach(function (v) { try { v.pause(); } catch (e) {} });
    var ad = card.querySelector('.vast-video');
    var skip = card.querySelector('.vast-skip-btn');
    if (!ad) return;

    if (card.dataset.loaded === '1') {
      ad.play().catch(function () {});
      return;
    }

    var reqId = ++state.vastReqId;
    var parsed = await resolveVast(CFG.exo.vastShortsUrl);
    if (reqId !== state.vastReqId) return;

    if (!parsed || !parsed.mediaUrl) {
      if (skip) { skip.classList.remove('hidden'); skip.textContent = 'Continue'; }
      return;
    }

    card.dataset.loaded = '1';
    parsed.impressions.forEach(firePixel);
    ad.src = parsed.mediaUrl;
    ad.muted = true;
    ad.load();
    ad.play().catch(function () {});

    if (parsed.clickUrl) {
      ad.onclick = function () { window.open(parsed.clickUrl, '_blank', 'noopener,noreferrer'); };
    }

    // Only show skip button after ad's own skipoffset (or if ad ends)
    if (skip) {
      if (typeof parsed.skipOffset === 'number' && parsed.skipOffset > 0) {
        skip.classList.remove('hidden');
        skip.disabled = true;
        var rem = parsed.skipOffset;
        skip.textContent = 'Skip in ' + rem + 's';
        var iv = setInterval(function () {
          rem--;
          if (rem <= 0) { clearInterval(iv); skip.disabled = false; skip.textContent = 'Skip Ad'; }
          else skip.textContent = 'Skip in ' + rem + 's';
        }, 1000);
      } else {
        skip.classList.remove('hidden');
        skip.disabled = false;
        skip.textContent = 'Skip';
      }
    }
  }

  function deactivateVerticalVast(card) {
    var ad = card.querySelector('.vast-video');
    if (ad && card.dataset.loaded === '1') {
      try { ad.pause(); ad.removeAttribute('src'); ad.load(); } catch (e) {}
      card.dataset.loaded = '';
    }
  }

  /* ---------- Single Non-Scrolling Full Video Player (/video/:id) ---------- */
  function openFullVideo(id, push) {
    if (!id) return;
    var root = document.getElementById('shortsContainer');
    if (state.view === 'shorts' && root) state.savedScrollTop = root.scrollTop;
    document.querySelectorAll('.short-video, .vast-video').forEach(function (v) { try { v.pause(); } catch (e) {} });

    state.view = 'player';
    document.getElementById('shortsView').classList.add('hidden');
    document.getElementById('playerView').classList.remove('hidden');
    document.getElementById('playerBackBtn').classList.remove('hidden');

    if (push !== false) try { history.pushState({ view: 'player', id: id }, '', '/video/' + encodeURIComponent(id)); } catch (e) {}
    serveExo();
    loadFullVideo(id);
  }

  function backToShorts(push) {
    stopPlayer();
    state.view = 'shorts';
    document.getElementById('playerView').classList.add('hidden');
    document.getElementById('shortsView').classList.remove('hidden');
    document.getElementById('playerBackBtn').classList.add('hidden');

    if (push !== false) try { history.pushState({ view: 'shorts' }, '', '/'); } catch (e) {}
    var root = document.getElementById('shortsContainer');
    if (root && state.savedScrollTop) root.scrollTop = state.savedScrollTop;
    if (state.activeIdx >= 0) applyWindow(state.activeIdx);
  }

  function stopPlayer() {
    state.playerAdDone = true;
    if (state.playerAdTimer) { clearInterval(state.playerAdTimer); state.playerAdTimer = null; }
    var m = document.getElementById('mainPlayerVideo');
    var a = document.getElementById('playerVastVideo');
    var ov = document.getElementById('playerVastOverlay');
    try { if (m) { m.pause(); m.removeAttribute('src'); m.load(); } } catch (e) {}
    try { if (a) { a.pause(); a.removeAttribute('src'); a.load(); } } catch (e) {}
    if (ov) ov.classList.add('hidden');
    state.currentVideo = null;
  }

  function loadFullVideo(id) {
    stopPlayer();
    state.playerAdDone = false;
    var titleEl = document.getElementById('playerTitle');
    var cover = document.getElementById('playerPosterCover');
    var img = document.getElementById('playerPosterImg');

    titleEl.textContent = 'Loading…';
    cover.classList.remove('hidden');
    img.src = '/cumb-header.png';

    fetch(CFG.helpers.singleVideoUrl(id), { credentials: 'omit' })
      .then(function (r) { if (!r.ok) throw new Error(); return r.json(); })
      .then(function (json) {
        var d = json && (json.data || json.video || json);
        if (!d || !d.playableUrl) throw new Error();
        state.currentVideo = d;
        titleEl.textContent = d.title || 'Untitled Video';
        img.src = d.thumbnailUrl || '/cumb-header.png';
        cover.onclick = function (e) { e.preventDefault(); startPlayerVast(); };
      })
      .catch(function () { titleEl.textContent = 'Video unavailable'; toast('Could not load video'); });
  }

  async function startPlayerVast() {
    var ov = document.getElementById('playerVastOverlay');
    var ad = document.getElementById('playerVastVideo');
    var skip = document.getElementById('playerVastSkipBtn');
    document.getElementById('playerPosterCover').classList.add('hidden');

    var parsed = await resolveVast(CFG.exo.vastPlayerUrl);
    if (!parsed || !parsed.mediaUrl) {
      return finishPlayerVast();
    }

    ov.classList.remove('hidden');
    parsed.impressions.forEach(firePixel);
    ad.muted = true;
    ad.src = parsed.mediaUrl;
    ad.load();
    ad.play().catch(function () { finishPlayerVast(); });
    ad.onended = finishPlayerVast;
    ad.onerror = finishPlayerVast;
    ad.onclick = parsed.clickUrl ? function () { window.open(parsed.clickUrl, '_blank', 'noopener,noreferrer'); } : null;

    skip.classList.remove('hidden');
    var rem = (typeof parsed.skipOffset === 'number' && parsed.skipOffset > 0) ? parsed.skipOffset : 5;
    skip.disabled = true;
    skip.textContent = 'Skip in ' + rem + 's';
    skip.onclick = finishPlayerVast;

    if (state.playerAdTimer) clearInterval(state.playerAdTimer);
    state.playerAdTimer = setInterval(function () {
      rem--;
      if (rem <= 0) {
        clearInterval(state.playerAdTimer); state.playerAdTimer = null;
        skip.disabled = false; skip.textContent = 'Skip Ad';
      } else {
        skip.textContent = 'Skip in ' + rem + 's';
      }
    }, 1000);
  }

  function finishPlayerVast() {
    if (state.playerAdDone) return;
    state.playerAdDone = true;
    if (state.playerAdTimer) { clearInterval(state.playerAdTimer); state.playerAdTimer = null; }
    var ov = document.getElementById('playerVastOverlay');
    var ad = document.getElementById('playerVastVideo');
    var main = document.getElementById('mainPlayerVideo');
    try { ad.pause(); ad.removeAttribute('src'); ad.load(); } catch (e) {}
    ov.classList.add('hidden');
    if (state.currentVideo && state.currentVideo.playableUrl) {
      main.src = state.currentVideo.playableUrl;
      main.load();
      playSafe(main);
    }
  }

  /* ---------- Crypto Tip Modal ---------- */
  function renderTips() {
    var list = document.getElementById('tipWalletsList');
    if (!list) return;
    list.innerHTML = '';
    CFG.tips.forEach(function (w) {
      var card = document.createElement('button');
      card.type = 'button';
      card.className = 'tip-wallet-card';
      card.innerHTML =
        '<div class="tip-wallet-top">' +
          '<span class="tip-chain"><span class="tip-dot" style="background:' + esc(w.accent) + '"></span>' + esc(w.name) + '</span>' +
          '<span class="tip-network">' + esc(w.network) + '</span>' +
        '</div>' +
        '<div class="tip-address-row">' +
          '<span class="tip-address">' + esc(w.address) + '</span>' +
          '<span class="copy-chip">Copy</span>' +
        '</div>';
      card.addEventListener('click', function () {
        copy(w.address, w.name + ' address copied!');
        card.classList.add('copied');
        var chip = card.querySelector('.copy-chip');
        chip.textContent = 'Copied ✓';
        setTimeout(function () { card.classList.remove('copied'); chip.textContent = 'Copy'; }, 1800);
      });
      list.appendChild(card);
    });
  }

  /* ---------- Boot ---------- */
  function boot() {
    renderTips();

    document.getElementById('brandHomeBtn').addEventListener('click', function () {
      if (state.view === 'player') backToShorts(true);
      else document.getElementById('shortsContainer').scrollTo({ top: 0, behavior: 'smooth' });
    });
    document.getElementById('playerBackBtn').addEventListener('click', function () { backToShorts(true); });
    document.getElementById('headerTipBtn').addEventListener('click', function () {
      document.getElementById('tipModal').classList.remove('hidden');
    });
    document.getElementById('closeTipModal').addEventListener('click', function () {
      document.getElementById('tipModal').classList.add('hidden');
    });
    document.getElementById('tipModal').addEventListener('click', function (e) {
      if (e.target === this) this.classList.add('hidden');
    });

    window.addEventListener('popstate', function () {
      var m = (window.location.pathname || '/').match(/^\/(?:video|watch|shorts)\/([A-Za-z0-9_-]+)/);
      if (m) openFullVideo(m[1], false); else backToShorts(false);
    });

    fetchBatch(true);
    var m = (window.location.pathname || '/').match(/^\/(?:video|watch|shorts)\/([A-Za-z0-9_-]+)/);
    if (m) openFullVideo(m[1], false);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
