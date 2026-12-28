/**
 * CUMBEAR v6 (Production) — Authorized ExoClick Zones Only
 *   Web Popunder:      6071818 (official popMagic v21)
 *   Mobile Popunder:   6071798 (official popMagic v21)
 *   Web Banner:        6072024 (728x90)
 *   Mobile Banner:     6072026 (300x100)
 *   Instream Video:    6072046 (player VAST)
 *   Instream Vertical: 6072050 (shorts VAST, every 3 reels)
 *   Video Slider:      6072056 (let ExoClick control UI/capping)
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
      zones: {
        webPopunder: 6071818,
        mobilePopunder: 6071798,
        webBanner: '6072024',
        mobileBanner: '6072026',
        playerVast: '6072046',
        shortsVast: '6072050',
        videoSlider: '6072056'
      },
      vastPlayerUrl: 'https://s.magsrv.com/v1/vast.php?idz=6072046',
      vastShortsUrl: 'https://s.magsrv.com/v1/vast.php?idzone=6072050',
      popWebUrl: 'https://s.pemsrv.com/v1/link.php?cat=&idzone=6071818&type=8',
      popMobileUrl: 'https://s.pemsrv.com/v1/link.php?cat=&idzone=6071798&type=8'
    },
    shorts: {
      batchSize: 10,
      maxCacheVideos: 100,
      prefetchAheadThreshold: 3,
      adEvery: 3,                    // vertical instream after every 3 shorts
      previewMaxSeconds: 180,        // 3 minutes max per short
      bandwidth: {
        nextPrefetchBytesFast: 524288, // 512 KB on fast networks
        nextPrefetchBytesSlow: 163840  // 160 KB on 2G/3G
      }
    }
  };

  window.CUMBEAR = CONFIG;
  window.CUMBEAR.helpers = {
    isMobile: function () {
      return /Android|iPhone|iPad|iPod|Mobile|Opera Mini|IEMobile|WebOS|Windows Phone/i.test(navigator.userAgent || '');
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
          a.href = url; a.target = '_blank'; a.rel = 'noopener noreferrer';
          document.body.appendChild(a); a.click();
          setTimeout(function () { try { a.remove(); } catch (e) {} }, 250);
        }
      } catch (e) {}
    }
  };
})();
