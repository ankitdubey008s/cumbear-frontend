/**
 * CUMBEAR v4 — Production Config (Shorts-Only Liquid Glass Edition)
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
    social: {
      facebook: 'https://www.facebook.com/share/1Cj5K1UMPX/',
      telegram: 'https://t.me/cumbear_offical',
      twitter: 'https://x.com/cumbear_offical',
      youtube: 'https://www.youtube.com/@cumbear',
      tiktok: 'https://www.tiktok.com/@cumbear_offical',
      instagram: 'https://www.instagram.com/cumbear_offical'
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
      pemsrvProvider: 'https://a.pemsrv.com/ad-provider.js',
      zones: {
        webBanner: '6072024',
        mobileBanner: '6072026',
        webIm: '6072030',
        mobileIm: '6072034',
        webSticky: '6072040',
        playerVast: '6072046',
        shortsVast: '6072050',
        videoSlider: '6072056',
        interstitialMobile: '6072358',
        interstitialWeb: '6072362',
        popMobile: '6071798',
        popWeb: '6071818',
        desktopLeaderboard: '6072024',
        mobilePopunder: '6071798',
        webPopunder: '6071818'
      },
      vastPlayerUrl: 'https://s.magsrv.com/v1/vast.php?idz=6072046',
      vastShortsUrl: 'https://s.magsrv.com/v1/vast.php?idzone=6072050',
      popLinkBase: 'https://s.pemsrv.com/v1/link.php'
    },
    juicy: {
      script: 'https://js.juicyads.com/jp.php?c=4474y213u284u4r2p2d453a424&u=https%3A%2F%2Fwww.juicyads.rocks'
    },
    crak: {
      dating: 'https://t.datsk3.com/425367/9986/0?target=pops&po=6456&aff_sub5=SF_006OG000004lmDN',
      native: 'https://t.datsk3.com/425367/3788/0?target=nativeads&po=6456&aff_sub5=SF_006OG000004lmDN',
      pps: 'https://t.datsk3.com/425367/5165?aff_sub5=SF_006OG000004lmDN',
      smartlinkDating: 'https://t.datsk3.com/425367/9986/0?target=pops&po=6456&aff_sub5=SF_006OG000004lmDN',
      smartlinkVideo: 'https://t.datsk3.com/425367/5165?aff_sub5=SF_006OG000004lmDN'
    },
    consent: {
      cookies: {
        popunder: 'cumbear_pop_ts',
        shortsFirstTap: 'cumbear_shorts_ft_ts'
      },
      popunderCooldownMs: 24 * 60 * 60 * 1000,
      shortsFirstTapCooldownMs: 12 * 60 * 60 * 1000
    },
    shorts: {
      batchSize: 10,
      maxCacheVideos: 100,
      cacheRefreshMs: 30 * 60 * 1000, // 30 minutes
      prefetchAheadThreshold: 3,      // load next batch when 3 reels remain
      adEvery: 3,                     // 5s unskippable VAST every 3 shorts
      adDurationMs: 5000,
      adLockMaxMs: 6500,
      previewMaxSeconds: 180,
      bandwidth: {
        prevWeight: 0.20,   // 20% previous short (warm metadata)
        activeWeight: 0.50, // 50% playing short (full priority)
        nextWeight: 0.30,   // 30% next short (range prefetch bytes)
        nextPrefetchBytesFast: 524288, // 512 KB on 4G/WiFi
        nextPrefetchBytesSlow: 163840  // 160 KB on 2G/3G
      }
    }
  };

  window.CUMBEAR = CONFIG;
  window.CUMBEAR.helpers = {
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
    clickUrl: function (zone) {
      return 'https://s.magsrv.com/click.php?idzone=' + encodeURIComponent(zone);
    },
    exoPopLinkUrl: function () {
      var mobile = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '');
      var zone = mobile ? CONFIG.exo.zones.popMobile : CONFIG.exo.zones.popWeb;
      return CONFIG.exo.popLinkBase + '?cat=&idzone=' + encodeURIComponent(zone) + '&type=8';
    },
    cooldownPassed: function (name) {
      try {
        if (!name) return true;
        return !document.cookie.match(new RegExp('(?:^|;\\s*)' + name + '=([^;]+)'));
      } catch (e) { return true; }
    },
    markCooldown: function (name, ms) {
      try {
        if (!name) return;
        var exp = new Date(Date.now() + (ms || 43200000));
        document.cookie = name + '=' + Date.now() + '; expires=' + exp.toUTCString() + '; path=/; SameSite=Lax';
      } catch (e) {}
    }
  };
})();
