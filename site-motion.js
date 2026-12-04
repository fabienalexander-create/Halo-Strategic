/* Halo Strategic — shared site motion.
   Scroll-reveal for section content blocks.
   No dependencies. Respects prefers-reduced-motion. */
(function () {
  var reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  var style = document.createElement('style');
  style.textContent =
    '.reveal{opacity:0;transform:translateY(22px);transition:opacity 700ms cubic-bezier(.4,0,.2,1),transform 700ms cubic-bezier(.4,0,.2,1);}' +
    '.reveal.is-visible{opacity:1;transform:none;}' +
    '.card,.stat,.evidence-claim{transition:box-shadow 220ms cubic-bezier(.4,0,.2,1),transform 220ms cubic-bezier(.4,0,.2,1);}' +
    '.card:hover{transform:translateY(-3px);}';
  document.head.appendChild(style);

  if (reduce) return;

  // Scroll reveal for section content blocks
  var targets = document.querySelectorAll(
    [
      'section:not(.hero) > .container',
      '.card', '.story', '.principle', '.step-row .step',
      '.evidence', '.pull', '.experience-panel', '.final-cta'
    ].join(',')
  );

  if (!('IntersectionObserver' in window) || targets.length === 0) return;

  var io = new IntersectionObserver(
    function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) {
          entry.target.classList.add('is-visible');
          io.unobserve(entry.target);
        }
      });
    },
    { threshold: 0, rootMargin: '0px 0px -10% 0px' }
  );

  targets.forEach(function (el) {
    var rect = el.getBoundingClientRect();
    var alreadyVisible = rect.top < window.innerHeight * 0.88 && rect.bottom > 0;
    if (!alreadyVisible) {
      el.classList.add('reveal');
    }
    io.observe(el);
  });
})();

/* Contact click tracking: pushes one `contact_click` event to the GTM dataLayer
   when a visitor taps a phone number, email address, WhatsApp link or the
   booking calendar. Records only which kind of link and which page; nothing
   about the visitor. Runs regardless of reduced-motion settings. */
(function () {
  function methodFor(href) {
    if (/^tel:/i.test(href)) return 'phone';
    if (/^mailto:/i.test(href)) return 'email';
    if (/^https?:\/\/(wa\.me|api\.whatsapp\.com)\//i.test(href)) return 'whatsapp';
    if (/^https?:\/\/(calendar\.app\.google|calendar\.google\.com)\//i.test(href)) return 'booking';
    return null;
  }
  document.addEventListener('click', function (e) {
    var a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
    if (!a) return;
    var href = a.getAttribute('href') || '';
    var method = methodFor(href);
    if (!method) return;
    window.dataLayer = window.dataLayer || [];
    window.dataLayer.push({
      event: 'contact_click',
      contact_method: method,
      contact_target: method === 'phone' ? href.replace(/^tel:/i, '') : method === 'email' ? href.replace(/^mailto:/i, '').split('?')[0] : href.split('?')[0],
      page_path: location.pathname
    });
  }, true);
})();
