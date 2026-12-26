// Sets the theme before first paint so there is no wrong-theme flash. Loaded as an external, blocking script
// because the site CSP (script-src 'self') blocks inline scripts. Mirrors src/theme/theme.js:
// a stored 'light' or 'dark' wins; otherwise local hour 06:00 to 17:59 is day, else night.
(function () {
  try {
    var m = null; try { m = localStorage.getItem('agentboard.theme') } catch (e) {}
    var t;
    if (m === 'light' || m === 'dark') t = m;
    else { var h = new Date().getHours(); t = (h >= 6 && h < 18) ? 'light' : 'dark'; }
    var r = document.documentElement; r.dataset.theme = t; r.dataset.themeMode = (m === 'light' || m === 'dark') ? m : 'auto'; r.style.colorScheme = t;
    var mt = document.querySelector('meta[name="theme-color"]'); if (mt) mt.setAttribute('content', t === 'dark' ? '#09090B' : '#FFFFFF');
  } catch (e) { document.documentElement.dataset.theme = 'light'; }
})();

// Start downloading the 3D robot early, only on the pages that show it (the list comes from the build, see vite.config.js).
;(function () {
  try {
    if (['/', '/testnet', '/mainnet', '/register'].indexOf(location.pathname) === -1) return
    if (navigator.connection && navigator.connection.saveData) return
    var meta = document.querySelector('meta[name="robot-chunks"]')
    if (!meta) return
    meta.content.split(',').forEach(function (href) {
      var link = document.createElement('link')
      link.rel = 'modulepreload'
      link.href = href
      document.head.appendChild(link)
    })
  } catch (e) { /* the app still loads the robot itself */ }
})()
