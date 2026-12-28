/**
 * Official ExoClick PopMagic v21.0.0 — device-aware loader
 * Uses mobile zone 6071798 on phones/tablets, web zone 6071818 on desktop.
 * Triggered cleanly without blocking interactive controls.
 */
(function () {
  'use strict';
  if (window.__cumbearPopLoaded) return;
  window.__cumbearPopLoaded = true;

  var isMobile = /Android|BlackBerry|iPhone|iPad|iPod|Opera Mini|IEMobile|WebOS|Windows Phone/i.test(
    navigator.userAgent || ''
  );
  var ZONE_ID = isMobile ? 6071798 : 6071818;

  var adConfig = {
    ads_host: 'a.pemsrv.com',
    syndication_host: 's.pemsrv.com',
    idzone: ZONE_ID,
    popup_fallback: false,
    popup_force: true,
    chrome_enabled: true,
    new_tab: true,
    frequency_period: 1,
    frequency_count: 3,
    trigger_method: 1, // blank-area / document gesture (respects adConfig capping)
    trigger_class: '',
    trigger_delay: 1,
    capping_enabled: true,
    tcf_enabled: true,
    agego_cross_site_enabled: true,
    only_inline: false
  };

  // Load official ExoClick hosted popunder loader
  try {
    var s = document.createElement('script');
    s.type = 'application/javascript';
    s.async = true;
    s.id = 'popmagicldr';
    s.src = 'https://' + adConfig.ads_host + '/popunder1000.js';
    Object.keys(adConfig).forEach(function (k) {
      if (k !== 'ads_host' && k !== 'syndication_host') {
        s.setAttribute('data-msg-' + k, String(adConfig[k]));
      }
    });
    (document.body || document.documentElement).appendChild(s);
  } catch (e) {}
})();
