/**
 * CumBear Reels — config
 */
(function () {
  'use strict';
  if (window.CUMBEAR) return;

  var CONFIG = {
    api: {
      base: 'https://cumbear-backend.vercel.app',
      videosPath: '/api/videos'
    },
    cache: {
      batchSize: 10,
      maxSize: 100,
      ttlMs: 30 * 60 * 1000,
      seenKey: 'cumbear_reels_seen_v1',
      poolKey: 'cumbear_reels_pool_v1'
    },
    prefetch: {
      prevWeight: 0.2,
      currentWeight: 0.5,
      nextWeight: 0.3
    },
    ads: {
      provider: 'https://a.magsrv.com/ad-provider.js',
      bannerMobile: '6072026',
      bannerWeb: '6072024',
      vastShorts: 'https://s.magsrv.com/v1/vast.php?idzone=6072050',
      everyN: 3,
      prerollSec: 5
    },
    juicy: {
      script:
        'https://js.juicyads.com/jp.php?c=4474y213u284u4r2p2d453a424&u=https%3A%2F%2Fwww.juicyads.rocks'
    },
    tip: {
      tron: 'TT5jGmkQi83sigqwP4qbXj1CQb4hix8ZFt',
      btc: 'bc1qaz08t8qhpumzs0hfrrx9z3auufyjm5aax3epd7',
      eth: '0x552354406247a69557cc61fa295Ffb48C8Abb6b8'
    },
    supportUrl: 'https://support.cumbear.in'
  };

  window.CUMBEAR = CONFIG;
  window.CUMBEAR.helpers = {
    videoListUrl: function (params) {
      var q = new URLSearchParams(params || {}).toString();
      return CONFIG.api.base + CONFIG.api.videosPath + (q ? '?' + q : '');
    },
    singleVideoUrl: function (id) {
      return CONFIG.api.base + CONFIG.api.videosPath + '/' + encodeURIComponent(id);
    }
  };
})();
