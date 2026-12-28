/**
 * CumBear Reels — single-page vertical feed
 * Shared batch cache (10), pool up to 100, TTL 30m, seen-set per user
 * Prefetch: prev 20% / current 50% / next 30%
 * Every 3rd item: 5s unskippable VAST preroll (zone 6072050)
 */
(function () {
  'use strict';

  var CFG = window.CUMBEAR;
  if (!CFG) {
    console.error('[Reels] config missing');
    return;
  }

  var BATCH = CFG.cache.batchSize || 10;
  var MAX_POOL = CFG.cache.maxSize || 100;
  var TTL = CFG.cache.ttlMs || 30 * 60 * 1000;
  var AD_EVERY = (CFG.ads && CFG.ads.everyN) || 3;
  var PREROLL_SEC = (CFG.ads && CFG.ads.prerollSec) || 5;
  var VAST_URL =
    (CFG.ads && CFG.ads.vastShorts) ||
    'https://s.magsrv.com/v1/vast.php?idzone=6072050';

  var feedEl = document.getElementById('feed');
  var bootEl = document.getElementById('bootScreen');
  var tipModal = document.getElementById('tipModal');
  var toastEl = document.getElementById('toast');

  var playlist = []; /* mixed: video | ad marker */
  var index = 0;
  var reelNodes = [];
  var observer = null;
  var globalMuted = true;
  var scrollLocked = false;
  var activeVideo = null;

  /* ---------- utils ---------- */
  function toast(msg) {
    if (!toastEl) return;
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    setTimeout(function () {
      toastEl.classList.remove('show');
    }, 2200);
  }

  function storageGet(key, fallback) {
    try {
      var raw = localStorage.getItem(key);
      if (!raw) return fallback;
      return JSON.parse(raw);
    } catch (e) {
      return fallback;
    }
  }

  function storageSet(key, val) {
    try {
      localStorage.setItem(key, JSON.stringify(val));
    } catch (e) {}
  }

  function getSeen() {
    var s = storageGet(CFG.cache.seenKey, []);
    return Array.isArray(s) ? s : [];
  }

  function markSeen(id) {
    var s = getSeen();
    if (s.indexOf(id) === -1) s.push(id);
    if (s.length > 2000) s = s.slice(s.length - 1500);
    storageSet(CFG.cache.seenKey, s);
  }

  function getPool() {
    var p = storageGet(CFG.cache.poolKey, null);
    if (!p || !p.items || !p.at) return { items: [], at: 0 };
    if (Date.now() - p.at > TTL) return { items: [], at: 0 };
    return p;
  }

  function setPool(items) {
    var capped = items.slice(0, MAX_POOL);
    storageSet(CFG.cache.poolKey, { items: capped, at: Date.now() });
    return capped;
  }

  function shuffle(arr) {
    var a = arr.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = a[i];
      a[i] = a[j];
      a[j] = t;
    }
    return a;
  }

  /* ---------- data ---------- */
  function fetchBatch(page) {
    var url = CFG.helpers.videoListUrl({
      page: page || 1,
      limit: BATCH,
      sort: 'gem',
      _: Date.now()
    });
    return fetch(url, { credentials: 'omit' })
      .then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      })
      .then(function (json) {
        var data = (json && json.data) || [];
        return data.filter(function (v) {
          return v && v.playableUrl && v._id;
        });
      });
  }

  function pickUnseen(pool, n) {
    var seen = getSeen();
    var seenMap = {};
    for (var i = 0; i < seen.length; i++) seenMap[seen[i]] = 1;
    var out = [];
    var rest = [];
    for (var j = 0; j < pool.length; j++) {
      var v = pool[j];
      if (!seenMap[v._id]) out.push(v);
      else rest.push(v);
      if (out.length >= n) break;
    }
    /* if not enough unseen, recycle shuffled rest */
    if (out.length < n) {
      rest = shuffle(rest);
      for (var k = 0; k < rest.length && out.length < n; k++) out.push(rest[k]);
    }
    return out;
  }

  function ensurePlaylist() {
    var pool = getPool();
    var need = BATCH;
    var available = pickUnseen(pool.items, need);

    if (available.length >= need) {
      return Promise.resolve(available);
    }

    /* fetch new pages until we have enough or fail */
    var page = 1 + Math.floor(Math.random() * 40);
    return fetchBatch(page)
      .then(function (items) {
        var merged = pool.items.slice();
        var ids = {};
        merged.forEach(function (x) {
          ids[x._id] = 1;
        });
        items.forEach(function (x) {
          if (!ids[x._id]) {
            merged.push(x);
            ids[x._id] = 1;
          }
        });
        merged = shuffle(merged);
        setPool(merged);
        return pickUnseen(merged, need);
      })
      .catch(function () {
        return pickUnseen(pool.items, need);
      });
  }

  function buildPlaylist(videos) {
    var list = [];
    videos.forEach(function (v, i) {
      list.push({ type: 'video', data: v });
      if ((i + 1) % AD_EVERY === 0) {
        list.push({ type: 'ad' });
      }
    });
    return list;
  }

  /* ---------- VAST ---------- */
  function parseVastMedia(xmlText) {
    try {
      var doc = new DOMParser().parseFromString(xmlText, 'text/xml');
      var files = doc.querySelectorAll('MediaFile');
      for (var i = 0; i < files.length; i++) {
        var s = (files[i].textContent || '').trim();
        if (s.indexOf('http') === 0) return s;
      }
    } catch (e) {}
    return null;
  }

  function loadVastUrl() {
    return fetch(VAST_URL, { credentials: 'omit' })
      .then(function (r) {
        if (!r.ok) throw new Error('vast');
        return r.text();
      })
      .then(parseVastMedia)
      .catch(function () {
        return null;
      });
  }

  /* ---------- DOM reels ---------- */
  function iconSvg(name) {
    if (name === 'mute')
      return '<svg viewBox="0 0 24 24"><path d="M11 5L6 9H2v6h4l5 4V5z"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>';
    if (name === 'unmute')
      return '<svg viewBox="0 0 24 24"><path d="M11 5L6 9H2v6h4l5 4V5z"/><path d="M19.07 4.93a10 10 0 010 14.14"/><path d="M15.54 8.46a5 5 0 010 7.07"/></svg>';
    if (name === 'share')
      return '<svg viewBox="0 0 24 24"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/></svg>';
    return '';
  }

  function createReelNode(item, idx) {
    var reel = document.createElement('section');
    reel.className = 'reel';
    reel.dataset.index = String(idx);
    reel.dataset.type = item.type;

    if (item.type === 'ad') {
      reel.innerHTML =
        '<div class="preroll active" data-ad="1">' +
        '<video playsinline webkit-playsinline muted></video>' +
        '<div class="preroll-badge">Ad · 5s</div>' +
        '</div>';
      return reel;
    }

    var v = item.data;
    var title = (v.title || 'CumBear').slice(0, 120);
    var thumb = v.thumbnailUrl || '/cumb.png';

    reel.innerHTML =
      '<img class="reel-poster" src="' +
      escapeAttr(thumb) +
      '" alt="" loading="lazy" />' +
      '<video playsinline webkit-playsinline preload="none" muted></video>' +
      '<div class="mute-hint">Tap for sound</div>' +
      '<div class="reel-ui">' +
      '<div class="reel-title"></div>' +
      '<div class="reel-meta"></div>' +
      '</div>' +
      '<div class="reel-actions">' +
      '<button type="button" class="action-btn mute-btn" aria-label="Mute">' +
      iconSvg('mute') +
      '</button>' +
      '<button type="button" class="action-btn share-btn" aria-label="Share">' +
      iconSvg('share') +
      '</button>' +
      '</div>';

    reel.querySelector('.reel-title').textContent = title;
    reel.querySelector('.reel-meta').textContent =
      (v.category || 'Reels') + (v.duration ? ' · ' + v.duration : '');

    var video = reel.querySelector('video');
    video.dataset.src = v.playableUrl;
    video.dataset.id = v._id;

    reel.querySelector('.mute-btn').addEventListener('click', function (e) {
      e.stopPropagation();
      globalMuted = !globalMuted;
      applyMuteAll();
    });

    reel.querySelector('.share-btn').addEventListener('click', function (e) {
      e.stopPropagation();
      var url = location.origin + '/?v=' + encodeURIComponent(v._id);
      if (navigator.share) {
        navigator.share({ title: title, url: url }).catch(function () {
          copyText(url);
        });
      } else {
        copyText(url);
      }
    });

    reel.addEventListener('click', function (e) {
      if (e.target.closest('.action-btn')) return;
      globalMuted = false;
      applyMuteAll();
      if (video.paused) video.play().catch(function () {});
      var hint = reel.querySelector('.mute-hint');
      if (hint) {
        hint.classList.remove('show');
      }
      /* Juicy on engagement */
      try {
        triggerJuicy();
      } catch (err) {}
    });

    return reel;
  }

  function escapeAttr(s) {
    return String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/"/g, '&quot;')
      .replace(/</g, '&lt;');
  }

  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () {
        toast('Copied');
      });
    } else {
      toast(text);
    }
  }

  function triggerJuicy() {
    try {
      var last = parseInt(sessionStorage.getItem('cb_juicy_ms') || '0', 10);
      if (last && Date.now() - last < 10000) return;
      sessionStorage.setItem('cb_juicy_ms', String(Date.now()));
    } catch (e) {}
    var src =
      (CFG.juicy && CFG.juicy.script) ||
      'https://js.juicyads.com/jp.php?c=4474y213u284u4r2p2d453a424&u=https%3A%2F%2Fwww.juicyads.rocks';
    var old = document.querySelector('script[src*="js.juicyads.com/jp.php"]');
    if (old && old.parentNode) old.parentNode.removeChild(old);
    var s = document.createElement('script');
    s.src = src + (src.indexOf('?') >= 0 ? '&' : '?') + '_=' + Date.now();
    document.body.appendChild(s);
  }

  function applyMuteAll() {
    reelNodes.forEach(function (node) {
      var vid = node.querySelector('video');
      if (vid) vid.muted = globalMuted;
      var btn = node.querySelector('.mute-btn');
      if (btn) btn.innerHTML = globalMuted ? iconSvg('mute') : iconSvg('unmute');
      var hint = node.querySelector('.mute-hint');
      if (hint) {
        if (globalMuted) hint.classList.add('show');
        else hint.classList.remove('show');
      }
    });
  }

  /* ---------- playback / prefetch ---------- */
  function pauseAllExcept(keep) {
    reelNodes.forEach(function (node) {
      var vid = node.querySelector('video');
      if (!vid) return;
      if (vid !== keep) {
        try {
          vid.pause();
        } catch (e) {}
      }
    });
  }

  function setVideoBandwidth(video, weight) {
    /* best-effort: control preload intensity */
    if (!video) return;
    if (weight >= 0.45) {
      video.preload = 'auto';
    } else if (weight >= 0.25) {
      video.preload = 'metadata';
    } else {
      video.preload = 'none';
    }
  }

  function attachSrc(video) {
    if (!video || video.src) return;
    var src = video.dataset.src;
    if (!src) return;
    video.src = src;
    video.load();
  }

  function detachFar(video, dist) {
    if (!video || dist <= 2) return;
    if (!video.paused) return;
    try {
      video.removeAttribute('src');
      video.load();
    } catch (e) {}
  }

  function playReelAt(i) {
    if (i < 0 || i >= reelNodes.length) return;
    index = i;
    var node = reelNodes[i];
    var item = playlist[i];

    if (item && item.type === 'ad') {
      runPreroll(node, i);
      return;
    }

    var video = node.querySelector('video');
    if (!video) return;

    /* weights: prev 20, current 50, next 30 */
    for (var d = -2; d <= 2; d++) {
      var j = i + d;
      if (j < 0 || j >= reelNodes.length) continue;
      var v = reelNodes[j].querySelector('video');
      if (!v || !v.dataset.src) continue;
      var w = 0.1;
      if (d === 0) w = CFG.prefetch.currentWeight || 0.5;
      else if (d === 1) w = CFG.prefetch.nextWeight || 0.3;
      else if (d === -1) w = CFG.prefetch.prevWeight || 0.2;
      setVideoBandwidth(v, w);
      if (Math.abs(d) <= 1) attachSrc(v);
      else if (d === 2) attachSrc(v);
      detachFar(v, Math.abs(d));
    }

    attachSrc(video);
    video.muted = globalMuted;
    pauseAllExcept(video);
    activeVideo = video;
    var p = video.play();
    if (p && p.catch) p.catch(function () {});

    if (video.dataset.id) markSeen(video.dataset.id);

    /* near end of playlist — append next batch */
    if (i >= playlist.length - 3) {
      appendMore();
    }
  }

  function runPreroll(node, i) {
    var shell = node.querySelector('.preroll');
    var video = shell && shell.querySelector('video');
    var badge = shell && shell.querySelector('.preroll-badge');
    if (!video) {
      goNext(i);
      return;
    }

    scrollLocked = true;
    feedEl.classList.add('locked');

    var remaining = PREROLL_SEC;
    if (badge) badge.textContent = 'Ad · ' + remaining + 's';

    function unlock() {
      scrollLocked = false;
      feedEl.classList.remove('locked');
      try {
        video.pause();
        video.removeAttribute('src');
      } catch (e) {}
      goNext(i);
    }

    loadVastUrl().then(function (media) {
      if (!media) {
        unlock();
        return;
      }
      video.muted = true;
      video.src = media;
      video.play().catch(function () {
        unlock();
      });
      var t = setInterval(function () {
        remaining -= 1;
        if (badge) badge.textContent = 'Ad · ' + Math.max(0, remaining) + 's';
        if (remaining <= 0) {
          clearInterval(t);
          unlock();
        }
      }, 1000);
      video.onended = function () {
        clearInterval(t);
        unlock();
      };
    });
  }

  function goNext(fromIndex) {
    var next = fromIndex + 1;
    if (next >= reelNodes.length) {
      appendMore().then(function () {
        if (reelNodes[next]) {
          reelNodes[next].scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      });
      return;
    }
    reelNodes[next].scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function appendMore() {
    return ensurePlaylist().then(function (videos) {
      if (!videos.length) return;
      var start = playlist.length;
      var more = buildPlaylist(videos);
      more.forEach(function (item) {
        playlist.push(item);
        var node = createReelNode(item, playlist.length - 1);
        feedEl.appendChild(node);
        reelNodes.push(node);
        if (observer) observer.observe(node);
      });
      applyMuteAll();
    });
  }

  function setupObserver() {
    if (observer) observer.disconnect();
    observer = new IntersectionObserver(
      function (entries) {
        if (scrollLocked) return;
        entries.forEach(function (en) {
          if (!en.isIntersecting || en.intersectionRatio < 0.65) return;
          var i = parseInt(en.target.dataset.index, 10);
          if (!isNaN(i)) playReelAt(i);
        });
      },
      { threshold: [0.65, 0.9] }
    );
    reelNodes.forEach(function (n) {
      observer.observe(n);
    });
  }

  /* ---------- tip modal ---------- */
  function wireTip() {
    var open = document.getElementById('tipBtn');
    var close = document.getElementById('tipClose');
    if (open)
      open.addEventListener('click', function () {
        tipModal.classList.add('open');
      });
    if (close)
      close.addEventListener('click', function () {
        tipModal.classList.remove('open');
      });
    tipModal.addEventListener('click', function (e) {
      if (e.target === tipModal) tipModal.classList.remove('open');
    });
    document.querySelectorAll('.copy-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var id = btn.getAttribute('data-copy');
        var el = document.getElementById(id);
        if (el) copyText(el.textContent.trim());
      });
    });
  }

  function wireFull() {
    var btn = document.getElementById('fullVideoBtn');
    if (!btn) return;
    btn.addEventListener('click', function () {
      var item = playlist[index];
      if (!item || item.type !== 'video' || !item.data) {
        toast('Scroll to a video first');
        return;
      }
      var v = item.data;
      /* open playable in new tab / full native player page */
      if (v.playableUrl) {
        try {
          triggerJuicy();
        } catch (e) {}
        window.open(v.playableUrl, '_blank', 'noopener,noreferrer');
      }
    });
  }

  /* deep link ?v=id */
  function maybeDeepLink() {
    try {
      var q = new URLSearchParams(location.search).get('v');
      if (!q) return Promise.resolve();
      return fetch(CFG.helpers.singleVideoUrl(q), { credentials: 'omit' })
        .then(function (r) {
          return r.json();
        })
        .then(function (json) {
          var data = json && (json.data || json);
          if (data && data.playableUrl) {
            playlist.unshift({ type: 'video', data: data });
          }
        })
        .catch(function () {});
    } catch (e) {
      return Promise.resolve();
    }
  }

  /* ---------- boot ---------- */
  function boot() {
    wireTip();
    wireFull();

    ensurePlaylist()
      .then(function (videos) {
        return maybeDeepLink().then(function () {
          return videos;
        });
      })
      .then(function (videos) {
        if (!videos.length && !playlist.length) {
          feedEl.innerHTML =
            '<section class="reel"><div class="reel-ui"><div class="reel-title">No videos available. Pull to retry later.</div></div></section>';
          bootEl.classList.add('hide');
          return;
        }
        if (videos.length) {
          var built = buildPlaylist(videos);
          /* if deep link already unshifted, append rest */
          built.forEach(function (item) {
            playlist.push(item);
          });
        }
        playlist.forEach(function (item, idx) {
          var node = createReelNode(item, idx);
          feedEl.appendChild(node);
          reelNodes.push(node);
        });
        applyMuteAll();
        setupObserver();
        bootEl.classList.add('hide');
        /* start first */
        setTimeout(function () {
          playReelAt(0);
        }, 100);
        try {
          window.AdProvider = window.AdProvider || [];
          window.AdProvider.push({ serve: {} });
        } catch (e) {}
      })
      .catch(function (err) {
        console.error(err);
        feedEl.innerHTML =
          '<section class="reel"><div class="reel-ui"><div class="reel-title">Could not load feed. Check connection.</div></div></section>';
        bootEl.classList.add('hide');
      });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
