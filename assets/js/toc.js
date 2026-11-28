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
})();
