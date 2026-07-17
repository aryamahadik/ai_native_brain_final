/* Vernais marketing site — minimal interactions: theme, nav blur, mobile menu, scroll reveal. */
(function () {
  var root = document.documentElement;

  /* theme: respect saved pref, else system */
  try {
    var saved = localStorage.getItem('atmos-site-theme');
    if (saved) root.setAttribute('data-theme', saved);
  } catch (e) {}
  window.toggleTheme = function () {
    var cur = root.getAttribute('data-theme');
    var next = cur === 'dark' ? 'light' : (cur === 'light' ? 'dark'
      : (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'light' : 'dark'));
    root.setAttribute('data-theme', next);
    try { localStorage.setItem('atmos-site-theme', next); } catch (e) {}
  };

  document.addEventListener('DOMContentLoaded', function () {
    /* nav shadow on scroll */
    var nav = document.querySelector('.nav');
    if (nav) {
      var onScroll = function () { nav.classList.toggle('is-scrolled', window.scrollY > 8); };
      onScroll();
      window.addEventListener('scroll', onScroll, { passive: true });
    }

    /* mobile menu */
    var sheet = document.querySelector('.msheet');
    window.toggleMenu = function () { if (sheet) sheet.classList.toggle('open'); };
    if (sheet) sheet.querySelectorAll('a').forEach(function (a) {
      a.addEventListener('click', function () { sheet.classList.remove('open'); });
    });

    /* scroll reveal */
    var els = document.querySelectorAll('.reveal');
    if (!('IntersectionObserver' in window) || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      els.forEach(function (el) { el.classList.add('in'); });
      return;
    }
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (en.isIntersecting) { en.target.classList.add('in'); io.unobserve(en.target); }
      });
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.08 });
    els.forEach(function (el, i) { el.style.transitionDelay = (Math.min(i % 4, 3) * 60) + 'ms'; io.observe(el); });
  });
})();
