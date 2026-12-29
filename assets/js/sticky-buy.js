(function () {
  var cta = document.querySelector('#buy-cta, #vault-buy');
  if (!cta) return;
  var bar = document.createElement('div');
  bar.className = 'sticky-buy';
  var a = document.createElement('a');
  a.className = 'btn-gold';
  a.textContent = cta.textContent.replace(/\s+/g, ' ').trim();
  bar.appendChild(a);
  document.body.appendChild(bar);
  // click the real button so its GA4 begin_checkout and the email gate both fire
  a.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); cta.click(); });
  var hero = document.querySelector('[data-buy-cta]');
  // show once the hero CTA has been scrolled past, hide while the main buy block is on screen
  function sync() {
    var c = cta.getBoundingClientRect();
    a.href = cta.href;
    bar.classList.toggle('on', hero.getBoundingClientRect().bottom < 0 && !(c.top < window.innerHeight && c.bottom > 0));
  }
  window.addEventListener('scroll', sync, { passive: true });
  window.addEventListener('resize', sync);
  sync();
})();
