/* Checkout email capture.
 *
 * Stripe will not give us the email of a buyer who abandons checkout (its recovery
 * feature is refused on our account), so every buy.stripe.com click first asks where
 * to send the purchase. The email goes to /.netlify/functions/checkout-start, which
 * schedules up to three reminders that the Stripe webhook cancels on purchase. The
 * buyer then lands on Stripe with the email prefilled, so nobody types it twice.
 *
 * Load after attribution.js so the GA4 client id is already on the link.
 *
 * Friction rules (email audit 2026-12-16): the gate is measured (gate_open, gate_submit,
 * gate_close, gate_skip GA4 events), everyone gets a visible "Skip, take me to checkout"
 * link (Stripe collects the email anyway), and a visitor who arrives from one of our emails
 * (utm_source=email or utm_medium=email, remembered in sessionStorage) never sees the gate.
 * No email address is ever put in a URL we create besides Stripe's own prefilled_email.
 */
(function () {
  var KEY = 'he_checkout_email';
  var FROM_EMAIL = 'he_from_email';
  var EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/;
  var pendingHref = null;
  var modal, input, err, btn;

  function track(name, params) {
    if (typeof gtag === 'function') gtag('event', name, params || {});
  }

  // Remember an email click for the rest of the session, so the buy click on the next page
  // (the sales page the email linked to, then /maps/, then checkout) still counts.
  (function () {
    try {
      var q = new URLSearchParams(location.search);
      if (q.get('utm_source') === 'email' || q.get('utm_medium') === 'email') sessionStorage.setItem(FROM_EMAIL, '1');
    } catch (e) {}
  })();
  function fromEmail() {
    try { return sessionStorage.getItem(FROM_EMAIL) === '1'; } catch (e) { return false; }
  }

  function css() {
    var s = document.createElement('style');
    s.textContent =
      '.cc-back{position:fixed;inset:0;background:rgba(4,3,1,.82);display:none;align-items:center;justify-content:center;z-index:9999;padding:20px}' +
      '.cc-back.on{display:flex}' +
      '.cc-box{background:#0d0a06;border:1px solid rgba(212,175,55,.45);border-top:2px solid #D4AF37;max-width:440px;width:100%;padding:34px 30px 28px;position:relative;text-align:center}' +
      '.cc-box h3{font-family:Cinzel,"Times New Roman",serif;color:#f0ead8;font-size:1.35rem;margin:0 0 10px;font-weight:600;line-height:1.3}' +
      '.cc-box p{font-family:"EB Garamond",Georgia,serif;color:#c8c2b4;font-size:1.05rem;margin:0 0 20px;line-height:1.5}' +
      '.cc-box input[type=email]{width:100%;box-sizing:border-box;padding:15px 14px;font-size:1.1rem;background:#070502;border:1px solid #4a3d1c;color:#f0ead8;border-radius:2px;margin:0 0 12px;font-family:Georgia,serif}' +
      '.cc-box input[type=email]:focus{outline:none;border-color:#D4AF37}' +
      '.cc-box button.btn-gold{width:100%;font-size:1.05rem;padding:16px 20px;cursor:pointer;border:0}' +
      '.cc-err{color:#e0806a;font-size:.95rem;min-height:1.2em;margin:0 0 8px;font-family:Georgia,serif}' +
      '.cc-x{position:absolute;top:8px;right:12px;background:none;border:0;color:#8a8372;font-size:1.6rem;cursor:pointer;line-height:1}' +
      '.cc-skip{display:inline-block;margin-top:14px;font-family:"EB Garamond",Georgia,serif;font-size:1rem;color:#D4AF37;text-decoration:underline}' +
      '.cc-note{font-size:.85rem!important;color:#8a8372!important;margin:14px 0 0!important}' +
      '.cc-hp{position:absolute;left:-9999px;width:1px;height:1px;opacity:0}';
    document.head.appendChild(s);
  }

  function build() {
    css();
    modal = document.createElement('div');
    modal.className = 'cc-back';
    modal.innerHTML =
      '<form class="cc-box" novalidate>' +
      '<button type="button" class="cc-x" aria-label="Close">&times;</button>' +
      '<h3>Where should we send it?</h3>' +
      '<p>Your download goes to this inbox the second payment clears.</p>' +
      '<input type="email" name="email" placeholder="you@example.com" autocomplete="email" required />' +
      '<input type="text" name="website" class="cc-hp" tabindex="-1" autocomplete="off" aria-hidden="true" />' +
      '<div class="cc-err" role="alert"></div>' +
      '<button type="submit" class="btn-gold">Continue to secure checkout &rarr;</button>' +
      '<a class="cc-skip" href="#">Skip, take me to checkout</a>' +
      '<p class="cc-note">Secure payment by Stripe, card or Apple Pay.</p>' +
      '</form>';
    document.body.appendChild(modal);
    input = modal.querySelector('input[type=email]');
    err = modal.querySelector('.cc-err');
    btn = modal.querySelector('button[type=submit]');
    modal.querySelector('.cc-x').addEventListener('click', close);
    modal.querySelector('.cc-skip').addEventListener('click', function (e) {
      e.preventDefault();
      var href = pendingHref;
      track('gate_skip', { reason: 'link' });
      if (href) window.location.href = href;
    });
    modal.addEventListener('click', function (e) { if (e.target === modal) close(); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') close(); });
    modal.querySelector('form').addEventListener('submit', submit);
  }

  function open(href) {
    if (!modal) build();
    pendingHref = href;
    err.textContent = '';
    btn.disabled = false;
    try { input.value = localStorage.getItem(KEY) || ''; } catch (e) {}
    modal.classList.add('on');
    track('gate_open', { link: href.split('?')[0] });
    setTimeout(function () { input.focus(); }, 30);
  }

  function close() {
    if (modal && modal.classList.contains('on')) track('gate_close');
    if (modal) modal.classList.remove('on');
    pendingHref = null;
  }

  function go(href, email) {
    try {
      var u = new URL(href);
      u.searchParams.set('prefilled_email', email);
      window.location.href = u.toString();
    } catch (e) { window.location.href = href; }
  }

  function submit(e) {
    e.preventDefault();
    var email = (input.value || '').trim();
    if (!EMAIL_RE.test(email)) { err.textContent = 'Enter the email you want it delivered to.'; return; }
    var hp = modal.querySelector('.cc-hp').value;
    var href = pendingHref;
    track('gate_submit', { link: href.split('?')[0] });
    btn.disabled = true;
    try { localStorage.setItem(KEY, email); } catch (e2) {}
    var done = false;
    function finish() { if (!done) { done = true; go(href, email); } }
    try {
      fetch('/.netlify/functions/checkout-start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email, link: href, website: hp }),
        keepalive: true
      }).then(finish, finish);
    } catch (e3) {}
    setTimeout(finish, 1500); // never hold the buyer back on a slow function
  }

  document.addEventListener('click', function (e) {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey) return;
    var a = e.target && e.target.closest ? e.target.closest('a[href*="buy.stripe.com"]') : null;
    if (!a) return;
    if (fromEmail()) { track('gate_skip', { reason: 'email_visitor' }); return; }
    e.preventDefault();
    open(a.href);
  });
})();
