// Loaded before the app's own code. If that code fails before it has drawn
// anything, this puts a plain message in the window instead of leaving it
// blank. It is a separate file (not an inline script) so that it keeps working
// when the content security policy is switched on.
(function () {
  function show() {
    var root = document.getElementById('root');
    if (!root || root.children.length > 0) return;
    var box = document.createElement('div');
    box.setAttribute('role', 'alert');
    box.style.cssText = 'max-width:560px;margin:80px auto;padding:24px;font-family:system-ui,sans-serif;line-height:1.5';
    var heading = document.createElement('h1');
    heading.style.cssText = 'font-size:22px;margin:0 0 12px';
    heading.textContent = 'PIToolkit could not start';
    var first = document.createElement('p');
    first.textContent = 'Nothing has been changed. Your records and case files are where they were.';
    var second = document.createElement('p');
    second.textContent =
      'Close PIToolkit and open it again. If you see this again, install the version you had before, and tell whoever looks after PIToolkit for you.';
    box.appendChild(heading);
    box.appendChild(first);
    box.appendChild(second);
    root.appendChild(box);
  }
  // Only while nothing has been drawn: once the app is on screen it reports
  // its own errors.
  window.addEventListener('error', show);
})();
