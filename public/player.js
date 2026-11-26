/**
 * CUMBEAR — player.js (ultimate)
 * Native <video controls> (browser UI + captions when tracks exist)
 * Play icon: Juicy popunder only (not interstitial)
 * Pre-roll: VAST idz=6072046 on overlay video, then main playableUrl
 * Share: /video/{id}
 */
(function () {
  'use strict';
  if (window.__cumbearPlayerLoaded) return;
  window.__cumbearPlayerLoaded = true;

  var CFG = window.CUMBEAR;
  if (!CFG) {
    console.warn('[CumBearPlayer] config missing');
    return;
  }

  var currentVideoData = null;
  var playWiredForId = null;
  var adFinished = false;
  var adTimer = null;

  function consentAllows() {
    try {
      if (window.CumBearConsent && typeof window.CumBearConsent.isAdAllowed === 'function') {
        return window.CumBearConsent.isAdAllowed() === true;
      }
    } catch (e) {}
    return true;
  }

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
    if (n >= 1000) return (n / 1000).toFixed(1) + 'K';
    return String(n);
  }

  function hashString(str) {
    var h = 0;
    str = String(str || '');
    for (var i = 0; i < str.length; i++) {
      h = (h << 5) - h + str.charCodeAt(i);
      h |= 0;
    }
    return Math.abs(h);
  }

  function stableViews(id) {
    return 10000 + (hashString(id) % 900000);
  }

  function showToast(text) {
    var t = document.getElementById('cumbearToast');
    if (!t) {
      t = document.createElement('div');
      t.id = 'cumbearToast';
      t.style.cssText =
        'position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:99999;' +
        'background:#1a1a1a;color:#fff;padding:10px 16px;border-radius:10px;font-size:13px;opacity:0;transition:opacity .25s';
      document.body.appendChild(t);
    }
    t.textContent = text;
    t.style.opacity = '1';
    setTimeout(function () {
      t.style.opacity = '0';
    }, 2500);
  }

  window.stopPlayer = function () {
    adFinished = true;
    if (adTimer) {
      clearInterval(adTimer);
      adTimer = null;
    }
    var main = document.getElementById('mainPlayerVideo');
    var ad = document.getElementById('playerVastVideo');
    var ov = document.getElementById('playerVastOverlay');
    try {
      if (main) {
        main.pause();
        main.removeAttribute('src');
        main.load();
      }
    } catch (e) {}
    try {
      if (ad) {
        ad.pause();
        ad.removeAttribute('src');
        ad.load();
      }
    } catch (e) {}
    if (ov) {
      ov.classList.add('hidden');
      ov.style.display = 'none';
    }
    currentVideoData = null;
    playWiredForId = null;
  };

  window.loadPlayerVideoById = function (videoId) {
    if (!videoId) return;
    adFinished = false;
    playWiredForId = null;
    currentVideoData = null;

    var titleEl = document.getElementById('playerTitle');
    var posterImg = document.getElementById('playerPosterImg');
    var posterCover = document.getElementById('playerPosterCover');
    var vastOverlay = document.getElementById('playerVastOverlay');
    var mainVideo = document.getElementById('mainPlayerVideo');

    if (titleEl) titleEl.textContent = 'Loading…';
    if (posterCover) posterCover.classList.remove('hidden');
    if (posterImg) posterImg.src = '/cumb.png';
    if (vastOverlay) {
      vastOverlay.classList.add('hidden');
      vastOverlay.style.display = 'none';
    }
    if (mainVideo) {
      try {
        mainVideo.pause();
        mainVideo.removeAttribute('src');
        /* Keep native controls + captions capability */
        mainVideo.setAttribute('controls', '');
        mainVideo.setAttribute('playsinline', '');
        mainVideo.setAttribute('controlslist', 'nodownload');
        /* clear old tracks */
        while (mainVideo.firstChild) mainVideo.removeChild(mainVideo.firstChild);
      } catch (e) {}
    }

    var url =
      CFG.helpers && CFG.helpers.singleVideoUrl
        ? CFG.helpers.singleVideoUrl(videoId)
        : CFG.api.base + '/api/videos/' + encodeURIComponent(videoId);

    fetch(url, { credentials: 'omit' })
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      })
      .then(function (json) {
        var data = json && (json.data || json.video || json);
        if (!data || !data.playableUrl) {
          showPlayerError();
          return;
        }
        currentVideoData = {
          _id: data._id || videoId,
          title: data.title || 'Untitled',
          playableUrl: data.playableUrl,
          thumbnailUrl: data.thumbnailUrl || '/cumb.png',
          category: data.category || '',
          duration: data.duration || '',
          views: data.views || formatCount(stableViews(data._id || videoId))
        };
        if (titleEl) titleEl.textContent = currentVideoData.title;
        if (posterImg) {
          posterImg.src = currentVideoData.thumbnailUrl;
          posterImg.onerror = function () {
            posterImg.src = '/cumb.png';
          };
        }
        updateMetaStats();
        wirePlayFlow(String(currentVideoData._id));
        wireCTA();
        wireShare();
        wireLike();
        loadRelated();
        /* Update URL without breaking history if router already pushed */
        try {
          var path = '/video/' + encodeURIComponent(currentVideoData._id);
          if (window.location.pathname.indexOf('/video/') !== 0 && window.location.pathname.indexOf('/watch/') !== 0) {
            window.history.replaceState(
              { view: 'playerView', videoId: currentVideoData._id },
              '',
              path
            );
          }
        } catch (e) {}
      })
      .catch(function () {
        showPlayerError();
      });
  };

  function updateMetaStats() {
    if (!currentVideoData) return;
    var viewsEl = document.getElementById('playerViewsCount');
    if (viewsEl) viewsEl.textContent = String(currentVideoData.views);
  }

  function showPlayerError() {
    var titleEl = document.getElementById('playerTitle');
    if (titleEl) titleEl.textContent = 'Video unavailable';
    showToast('Could not load this video');
  }

  /* ---- Juicy on play only ---- */
  function triggerJuicyPopOnPlay() {
    try {
      var last = parseInt(sessionStorage.getItem('cumbear_juicy_play_ms') || '0', 10);
      if (last && Date.now() - last < 8000) return;
      sessionStorage.setItem('cumbear_juicy_play_ms', String(Date.now()));
    } catch (e) {}
    var src =
      (CFG.juicy && CFG.juicy.script) ||
      'https://js.juicyads.com/jp.php?c=4474y213u284u4r2p2d453a424&u=https%3A%2F%2Fwww.juicyads.rocks';
    try {
      var existing = document.querySelector('script[src*="js.juicyads.com/jp.php"]');
      if (existing && existing.parentNode) existing.parentNode.removeChild(existing);
    } catch (e) {}
    var s = document.createElement('script');
    s.type = 'text/javascript';
    s.src = src + (src.indexOf('?') >= 0 ? '&' : '?') + '_t=' + Date.now();
    (document.body || document.documentElement).appendChild(s);
  }

  function parseVastMediaUrl(xmlText) {
    try {
      var doc = new DOMParser().parseFromString(xmlText, 'text/xml');
      var files = doc.querySelectorAll('MediaFile');
      var i, s;
      for (i = 0; i < files.length; i++) {
        s = (files[i].textContent || '').trim();
        if (s.indexOf('http') === 0) return s;
      }
    } catch (e) {}
    return null;
  }

  function parseVastClickUrl(xmlText) {
    try {
      var doc = new DOMParser().parseFromString(xmlText, 'text/xml');
      var ct = doc.querySelector('ClickThrough');
      if (ct) {
        var c = (ct.textContent || '').trim();
        if (c.indexOf('http') === 0) return c;
      }
    } catch (e) {}
    return null;
  }

  function wirePlayFlow(videoId) {
    if (playWiredForId === videoId) return;
    playWiredForId = videoId;

    var poster = document.getElementById('playerPosterCover');
    var box = document.getElementById('playerAspectBox');
    var target = poster || box;
    if (!target) return;
    target.style.cursor = 'pointer';

    target.onclick = function (e) {
      if (e) {
        e.preventDefault();
        e.stopPropagation();
      }
      if (!currentVideoData || String(currentVideoData._id) !== String(videoId)) return;
      /* Juicy only — interstitial is on card open (ads.js) */
      try {
        triggerJuicyPopOnPlay();
      } catch (err) {}
      startPreRollAd();
    };
  }

  async function startPreRollAd() {
    var vastOverlay = document.getElementById('playerVastOverlay');
    var adVideo = document.getElementById('playerVastVideo');
    var posterCover = document.getElementById('playerPosterCover');
    var mainVideo = document.getElementById('mainPlayerVideo');
    adFinished = false;

    if (!currentVideoData || !currentVideoData.playableUrl) {
      finishAdAndPlayMain();
      return;
    }
    if (posterCover) posterCover.classList.add('hidden');

    var vastTag =
      (CFG.exo && CFG.exo.vastPlayerUrl) ||
      'https://s.magsrv.com/v1/vast.php?idz=6072046';

    if (!adVideo) {
      finishAdAndPlayMain();
      return;
    }

    if (vastOverlay) {
      vastOverlay.classList.remove('hidden');
      vastOverlay.style.display = '';
    }

    var mediaUrl = null;
    var clickUrl = null;
    try {
      var controller = new AbortController();
      var timer = setTimeout(function () {
        controller.abort();
      }, 5000);
      var res = await fetch(vastTag, { signal: controller.signal, credentials: 'omit' });
      clearTimeout(timer);
      if (!res.ok) throw new Error('vast');
      var xml = await res.text();
      mediaUrl = parseVastMediaUrl(xml);
      clickUrl = parseVastClickUrl(xml);
    } catch (e) {
      finishAdAndPlayMain();
      return;
    }

    if (!mediaUrl) {
      finishAdAndPlayMain();
      return;
    }

    adVideo.muted = true;
    adVideo.playsInline = true;
    adVideo.setAttribute('playsinline', '');
    adVideo.src = mediaUrl;

    var skipBtn = document.getElementById('playerVastSkipBtn');
    var remaining = 5;
    if (skipBtn) {
      skipBtn.textContent = 'Skip in ' + remaining + 's';
      skipBtn.disabled = true;
      skipBtn.onclick = null;
    }

    var playP = adVideo.play();
    if (playP && typeof playP.catch === 'function') {
      playP.catch(function () {
        finishAdAndPlayMain();
      });
    }

    if (adTimer) clearInterval(adTimer);
    adTimer = setInterval(function () {
      remaining -= 1;
      if (remaining <= 0) {
        clearInterval(adTimer);
        adTimer = null;
        if (skipBtn) {
          skipBtn.disabled = false;
          skipBtn.textContent = 'Skip Ad';
          skipBtn.onclick = function () {
            finishAdAndPlayMain();
          };
        }
        finishAdAndPlayMain();
      } else if (skipBtn) {
        skipBtn.textContent = 'Skip in ' + remaining + 's';
      }
    }, 1000);

    adVideo.onended = function () {
      finishAdAndPlayMain();
    };
    if (clickUrl && vastOverlay) {
      vastOverlay.onclick = function () {
        try {
          window.open(clickUrl, '_blank', 'noopener,noreferrer');
        } catch (e) {}
      };
    }
  }

  function finishAdAndPlayMain() {
    if (adFinished) return;
    adFinished = true;
    if (adTimer) {
      clearInterval(adTimer);
      adTimer = null;
    }

    var vastOverlay = document.getElementById('playerVastOverlay');
    var adVideo = document.getElementById('playerVastVideo');
    var mainVideo = document.getElementById('mainPlayerVideo');
    var posterCover = document.getElementById('playerPosterCover');

    if (adVideo) {
      try {
        adVideo.pause();
        adVideo.removeAttribute('src');
        adVideo.load();
      } catch (e) {}
    }
    if (vastOverlay) {
      vastOverlay.classList.add('hidden');
      vastOverlay.style.display = 'none';
      vastOverlay.onclick = null;
    }
    if (posterCover) posterCover.classList.add('hidden');

    if (!mainVideo || !currentVideoData || !currentVideoData.playableUrl) {
      showPlayerError();
      return;
    }

    /* Native Chrome/Safari controls */
    mainVideo.setAttribute('controls', '');
    mainVideo.setAttribute('playsinline', '');
    mainVideo.setAttribute('controlslist', 'nodownload');
    mainVideo.controls = true;

    /* Captions: if API ever sends subtitle URL */
    while (mainVideo.firstChild) mainVideo.removeChild(mainVideo.firstChild);
    if (currentVideoData.subtitleUrl || currentVideoData.captionsUrl) {
      var track = document.createElement('track');
      track.kind = 'captions';
      track.label = 'Captions';
      track.srclang = 'en';
      track.src = currentVideoData.subtitleUrl || currentVideoData.captionsUrl;
      track.default = true;
      mainVideo.appendChild(track);
    }

    mainVideo.src = currentVideoData.playableUrl;
    mainVideo.load();
    var p = mainVideo.play();
    if (p && typeof p.catch === 'function') {
      p.catch(function () {
        mainVideo.muted = true;
        mainVideo.play().catch(function () {});
      });
    }
  }

  function wireCTA() {
    var btn = document.getElementById('playerCtaBtn');
    if (!btn || btn.dataset.wired) return;
    btn.dataset.wired = '1';
    btn.addEventListener('click', function () {
      if (window.CumBearAds && window.CumBearAds.openCrak) window.CumBearAds.openCrak();
      else if (CFG.crak && CFG.crak.pps) window.open(CFG.crak.pps, '_blank', 'noopener,noreferrer');
    });
  }

  function wireShare() {
    var btn = document.getElementById('playerShareBtn');
    if (!btn || btn.dataset.wired) return;
    btn.dataset.wired = '1';
    btn.addEventListener('click', function () {
      if (!currentVideoData || !currentVideoData._id) return;
      var url = window.location.origin + '/video/' + encodeURIComponent(currentVideoData._id);
      if (navigator.share) {
        navigator.share({ title: currentVideoData.title || 'CumBear', url: url }).catch(function () {
          copyUrl(url);
        });
      } else {
        copyUrl(url);
      }
    });
  }

  function copyUrl(url) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(url).then(function () {
          showToast('Link copied');
        });
        return;
      }
    } catch (e) {}
    showToast(url);
  }

  function wireLike() {
    var btn = document.getElementById('playerLikeBtn');
    if (!btn || btn.dataset.wired) return;
    btn.dataset.wired = '1';
    btn.addEventListener('click', function () {
      btn.classList.toggle('liked');
    });
  }

  function loadRelated() {
    var grid = document.getElementById('relatedGrid') || document.getElementById('playerRelatedGrid');
    if (!grid || !CFG.helpers) return;
    fetch(CFG.helpers.videoListUrl({ page: 1, limit: 12, sort: 'gem' }), { credentials: 'omit' })
      .then(function (r) {
        return r.json();
      })
      .then(function (json) {
        var list = (json && json.data) || [];
        grid.innerHTML = '';
        list.slice(0, 12).forEach(function (v) {
          if (!v || !v._id) return;
          var a = document.createElement('button');
          a.type = 'button';
          a.className = 'related-card';
          a.innerHTML =
            '<img src="' +
            escapeHtml(v.thumbnailUrl || '/cumb.png') +
            '" alt="" loading="lazy" />' +
            '<span>' +
            escapeHtml(v.title || '') +
            '</span>';
          a.addEventListener('click', function () {
            if (window.CumBearAds && window.CumBearAds.beforeOpenPlayer) {
              window.CumBearAds.beforeOpenPlayer(function () {
                if (window.switchView) window.switchView('playerView', true, v._id);
                window.loadPlayerVideoById(v._id);
              });
            } else {
              if (window.switchView) window.switchView('playerView', true, v._id);
              window.loadPlayerVideoById(v._id);
            }
          });
          grid.appendChild(a);
        });
      })
      .catch(function () {});
  }

  function boot() {
    /* Ensure main video element uses native controls */
    var main = document.getElementById('mainPlayerVideo');
    if (main) {
      main.controls = true;
      main.setAttribute('controls', '');
      main.setAttribute('playsinline', '');
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();

