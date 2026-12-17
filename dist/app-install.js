// Averon Deals: floating "Download App" button on the main website.
// Sends visitors to the dedicated download page (/download.html).
(function () {
  if (window.__averonInstallLoaded) return;
  window.__averonInstallLoaded = true;

  var isStandalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
  if (isStandalone) return;

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('/sw.js').catch(function () {});
    });
  }

  var style = document.createElement('style');
  style.textContent = [
    '#averon-dl-btn{position:fixed;right:16px;bottom:16px;z-index:9999;display:flex;align-items:center;gap:8px;',
    'padding:12px 18px;border-radius:999px;border:0;cursor:pointer;text-decoration:none;background:linear-gradient(135deg,#0f172a,#1e293b);',
    'color:#fff;font:600 14px/1 "Plus Jakarta Sans",system-ui,sans-serif;box-shadow:0 10px 25px rgba(15,23,42,.35)}',
    '#averon-dl-btn img{width:20px;height:20px;border-radius:5px}',
    '@media(max-width:480px){#averon-dl-btn{right:12px;bottom:76px;padding:10px 14px;font-size:13px}}'
  ].join('');
  document.head.appendChild(style);

  var a = document.createElement('a');
  a.id = 'averon-dl-btn';
  a.href = '/download.html';
  a.setAttribute('aria-label', 'Download the Averon Deals app');
  a.innerHTML = '<img src="/averon-logo.png" alt="" />Download App';
  document.body.appendChild(a);
})();
