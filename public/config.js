/**
 * CUMBEAR v5 — Production Config (Exact Ads + Clean Shorts-Only Spec)
 * Only authorized ExoClick zones:
 *   Banner (mobile 300x100):  6072026
 *   Banner (desktop 728x90):  6072024
 *   Video Slider:             6072056 (15s after open, 5m cooldown)
 *   Shorts VAST (vertical):   6072050 (every 3 shorts, 5s unskippable)
 *   Player VAST (in-stream):  6072046 (5s pre-roll before full video)
 *   Popunder Mobile redirect: 6071798
 *   Popunder Web redirect:    6071818
 */
(function () {
  'use strict';
  if (window.CUMBEAR) return;

  var CONFIG = {
    api: {
      base: 'https://cumbear-backend.vercel.app',
      batchPath: '/api/videos/batch',
      videosPath: '/api/videos',
      singleVideoPath: '/api/videos'
    },
    supportUrl: 'https://support.cumbear.in',
    tips: [
      {
        id: 'tron',
        name: 'TRON',
        network: 'TRC20 / USDT',
        address: 'TT5jGmkQi83sigqwP4qbXj1CQb4hix8ZFt',
        accent: '#EF4444'
      },
      {
        id: 'btc',
        name: 'BTC',
        network: 'Bitcoin',
        address: 'bc1qaz08t8qhpumzs0hfrrx9z3auufyjm5aax3epd7',
        accent: '#F59E0B'
      },
      {
        id: 'evm',
        name: 'ETH & BNB',
        network: 'ERC20 / BEP20',
        address: '0x552354406247a69557cc61fa295Ffb48C8Abb6b8',
        accent: '#60A5FA'
      }
    ],
    exo: {
      providerScript: 'https://a.magsrv.com/ad-provider.js',
      zones: {
        mobileBanner: '6072026',
        webBanner: '6072024',
        videoSlider: '6072056',
        shortsVast: '6072050',
        playerVast: '6072046',
        popMobile: '6071798',
        popWeb: '6071818'
      },
      vastPlayerUrl: 'https://s.magsrv.com/v1/vast.php?idz=6072046',
      vastShortsUrl: 'https://s.magsrv.com/v1/vast.php?idzone=6072050',
      popMobileUrl: 'https://s.pemsrv.com/v1/link.php?cat=&idzone=6071798&type=8',
      popWebUrl: 'https://s.pemsrv.com/v1/link.php?cat=&idzone=6071818&type=8',
      sliderDelayMs: 15000,         // 15 seconds after user opens site
      sliderCooldownMs: 5 * 60000   // once per 5 minutes
    },
    shorts: {
      batchSize: 10,
      maxCacheVideos: 100,
      prefetchAheadThreshold: 3,
      adEvery: 3,                   // vertical 5s pre-roll every 3 shorts
      adDurationMs: 5000,
      adLockMaxMs: 6500,
      previewMaxSeconds: 180,       // play for 3 minutes only
      bandwidth: {
        nextPrefetchBytesFast: 524288, // 512 KB on fast networks
        nextPrefetchBytesSlow: 163840  // 160 KB on 2G/3G
      }
    }
  };

  window.CUMBEAR = CONFIG;
  window.CUMBEAR.helpers = {
    isMobile: function () {
      return /Android|iPhone|iPad|iPod|Mobile|Opera Mini|IEMobile/i.test(navigator.userAgent || '');
    },
    popunderUrl: function () {
      return window.CUMBEAR.helpers.isMobile() ? CONFIG.exo.popMobileUrl : CONFIG.exo.popWebUrl;
    },
    batchUrl: function (params) {
      var q = new URLSearchParams(params || {}).toString();
      return CONFIG.api.base + CONFIG.api.batchPath + (q ? '?' + q : '');
    },
    videoListUrl: function (params) {
      var q = new URLSearchParams(params || {}).toString();
      return CONFIG.api.base + CONFIG.api.videosPath + (q ? '?' + q : '');
    },
    singleVideoUrl: function (id) {
      return CONFIG.api.base + CONFIG.api.singleVideoPath + '/' + encodeURIComponent(id);
    },
    triggerPopunder: function () {
      var url = window.CUMBEAR.helpers.popunderUrl();
      try {
        var win = window.open(url, '_blank', 'noopener,noreferrer');
        if (!win) {
          var a = document.createElement('a');
          a.href = url;
          a.target = '_blank';
          a.rel = 'noopener noreferrer';
          document.body.appendChild(a);
          a.click();
          setTimeout(function () { try { a.remove(); } catch (e) {} }, 300);
        }
      } catch (e) {}
      return url;
    }
  };
})();
