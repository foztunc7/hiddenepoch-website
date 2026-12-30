/* Golden book email-capture popup. Self-contained: include this script (and book-popup.css) on any page.
   Posts to the same /.netlify/functions/subscribe endpoint as every other form (Resend audience "Hidden Epoch Inner Circle"). */
(function () {
  var KEY = 'he_book_popup_v1';
  var DELAY_MS = 45000; // fallback only; scroll depth is the main trigger (funnel 2026-12-29, see arm())
  var store;
  try { store = window.localStorage; store.getItem(KEY); } catch (e) { return; }
  if (store.getItem(KEY)) return;

  var el, lastFocus, timer;

  function build() {
    el = document.createElement('div');
    el.className = 'bp';
    el.hidden = true;
    el.innerHTML =
      '<div class="bp-back"></div>' +
      '<div class="bp-card" role="dialog" aria-modal="true" aria-labelledby="bp-title">' +
        '<button type="button" class="bp-x" aria-label="Close">&times;</button>' +
        '<div class="bp-stage" aria-hidden="true">' +
          '<div class="bp-rays"></div><div class="bp-glow"></div>' +
          '<div class="bp-bounce"><div class="bp-book">' +
            '<div class="bp-pages"><i></i><i></i><i></i><i></i><i></i><i></i></div>' +
            '<div class="bp-cover">' +
              '<svg viewBox="0 0 64 64" fill="none" stroke="#4a3708" stroke-width="3"><path d="M4 32C14 16 50 16 60 32 50 48 14 48 4 32Z"/><circle cx="32" cy="32" r="8" fill="#4a3708"/></svg>' +
              '<span>Forbidden<br>Books</span>' +
            '</div>' +
          '</div></div>' +
          '<span class="bp-spark"></span><span class="bp-spark"></span><span class="bp-spark"></span><span class="bp-spark"></span><span class="bp-spark"></span>' +
        '</div>' +
        '<p class="bp-eyebrow">Free PDF &middot; 11 Pages</p>' + // funnel 12/30: copy matched to /lost-books, which turns 34 sessions into 17 leads/7d; popup turned 67 views into 1 form start (12/23-12/29)
        '<h3 id="bp-title">7 books they cut from your Bible.</h3>' + // funnel 12/23: was abstract "Open the book they closed."; 64 views -> ~5 form starts/7d. Specific + named beats generic (gauravtiwari.org lead-magnet data)
        '<p class="bp-desc">Enoch, Jubilees, Jasher, Thomas, Mary Magdalene and two more, plus one bonus. Real translations, the date each was cut. Yours free.</p>' +
        '<form class="bp-form" novalidate>' +
          '<input type="email" name="email" placeholder="your@email.com" autocomplete="email" aria-label="Email address" required />' +
          '<button type="submit" class="btn-gold">Send Me the PDF &rarr;</button>' +
        '</form>' +
        '<p class="bp-note" role="status" aria-live="polite">Instant delivery to your inbox. No spam.</p>' +
        '<button type="button" class="bp-skip">No thanks</button>' +
      '</div>';
    document.body.appendChild(el);

    el.querySelector('.bp-x').addEventListener('click', close);
    el.querySelector('.bp-skip').addEventListener('click', close);
    el.querySelector('.bp-back').addEventListener('click', close);
    el.querySelector('.bp-form').addEventListener('submit', submit);
    el.addEventListener('keydown', trap);
  }

  function open() {
    if (!el) build();
    if (store.getItem(KEY)) return;
    lastFocus = document.activeElement;
    el.hidden = false;
    document.body.style.overflow = 'hidden';
    store.setItem(KEY, '1'); // once per visitor, set on show
    requestAnimationFrame(function () { el.classList.add('show'); });
    setTimeout(function () { var i = el.querySelector('input'); if (i) i.focus({ preventScroll: true }); }, 500);
    document.addEventListener('keydown', onEsc);
    if (typeof gtag === 'function') gtag('event', 'book_popup_view');
  }

  function close() {
    if (!el || el.hidden) return;
    el.classList.remove('show');
    el.hidden = true;
    document.body.style.overflow = '';
    document.removeEventListener('keydown', onEsc);
    if (lastFocus && lastFocus.focus) lastFocus.focus({ preventScroll: true });
  }

  function onEsc(e) { if (e.key === 'Escape') close(); }

  function trap(e) {
    if (e.key !== 'Tab') return;
    var f = el.querySelectorAll('button, input');
    if (!f.length) return;
    var first = f[0], last = f[f.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }

  async function submit(e) {
    e.preventDefault();
    var input = el.querySelector('input');
    var btn = el.querySelector('.btn-gold');
    var note = el.querySelector('.bp-note');
    var label = btn.textContent;
    var email = (input.value || '').trim();
    if (!/^\S+@\S+\.\S+$/.test(email)) { note.textContent = 'Enter a valid email address.'; input.focus(); return; }
    btn.textContent = 'Sending...';
    btn.disabled = true;
    try {
      var res = await fetch('/.netlify/functions/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email, source: 'lead_magnet' })
      });
      var data = await res.json();
      if (data.success) {
        btn.textContent = 'Check your inbox';
        note.textContent = 'On its way. Welcome to the Inner Circle.';
        try { sessionStorage.setItem('he_lead_fired', '1'); } catch (e) {} // /welcome/ skips its own generate_lead (audit C10: it fired twice per signup)
        if (typeof gtag === 'function') gtag('event', 'generate_lead', { method: 'book_popup' });
        window.location.href = '/welcome/' + (window.location.search || '');
      } else {
        btn.textContent = label; btn.disabled = false;
        note.textContent = data.error || 'Something went wrong. Try again.';
      }
    } catch (err) {
      btn.textContent = label; btn.disabled = false;
      note.textContent = 'Network error. Try again.';
    }
  }

  // funnel 2026-12-29: the 8s timer drew 73 views -> 2 off-page form starts in 7d (12/22-12/28), 30 of 110 views on the
  // homepage before a scroll. Open on engagement instead: 50% scroll depth, or DELAY_MS if the reader is still on the page.
  // Ref: Gatilab 2026 popup data (topic-matched, engaged-reader popups 1.5-4% vs homepage 0.4-1.2%), OptiMonk trigger tests.
  var SCROLL_DEPTH = 0.5;
  function onScroll() {
    var doc = document.documentElement;
    var max = doc.scrollHeight - window.innerHeight;
    if (max > 0 && window.scrollY / max >= SCROLL_DEPTH) fire();
  }
  function fire() {
    window.removeEventListener('scroll', onScroll);
    clearTimeout(timer);
    open();
  }
  function arm() {
    timer = setTimeout(fire, DELAY_MS);
    window.addEventListener('scroll', onScroll, { passive: true });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', arm); else arm();

  window.HEBookPopup = { show: function () { store.removeItem(KEY); open(); } };
})();
