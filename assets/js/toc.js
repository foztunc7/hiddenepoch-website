(function () {
  var body = document.querySelector('.article-body');
  if (!body) return;
  var hs = body.querySelectorAll(':scope > h2');
  if (hs.length < 4) return;
  var nav = document.createElement('div');
  nav.className = 'post-toc';
  nav.setAttribute('role', 'navigation');
  nav.setAttribute('aria-label', 'In this investigation');
  var label = document.createElement('span');
  label.className = 'post-toc-label';
  label.textContent = 'In this investigation';
  var ol = document.createElement('ol');
  hs.forEach(function (h, i) {
    if (!h.id) h.id = 'sec-' + (i + 1);
    var li = document.createElement('li');
    var a = document.createElement('a');
    a.href = '#' + h.id;
    a.textContent = h.textContent;
    li.appendChild(a);
    ol.appendChild(li);
  });
  nav.appendChild(label);
  nav.appendChild(ol);
  hs[0].parentNode.insertBefore(nav, hs[0]);

  // Wide screens: once the list scrolls away, keep a copy pinned in the left margin.
  var rail = nav.cloneNode(true);
  rail.className = 'post-toc post-toc-rail';
  document.body.appendChild(rail);
  var links = rail.querySelectorAll('a');
  var end = body.querySelector('.related-section');
  function update() {
    var past = nav.getBoundingClientRect().bottom < 0;
    var tail = (end || body).getBoundingClientRect();
    var before = (end ? tail.top : tail.bottom) > window.innerHeight * 0.75;
    rail.classList.toggle('is-on', past && before);
    var current = 0;
    hs.forEach(function (h, i) { if (h.getBoundingClientRect().top < 160) current = i; });
    links.forEach(function (a, i) {
      if (i === current) a.setAttribute('aria-current', 'location');
      else a.removeAttribute('aria-current');
    });
  }
  window.addEventListener('scroll', update, { passive: true });
  window.addEventListener('resize', update);
  update();
})();
