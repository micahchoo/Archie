// Asks again for a lost stylesheet, starts Studio once more when a startup script is lost, and tells the author when that does not help. index.html is static, so "Opening the library…" leaves only
// when main.ts runs; if a startup file is lost, main.ts never does. This stays a separate classic script
// because it must not depend on the bundle that failed, and the desktop CSP refuses inline scripts.
(function () {
  var RETRIED = "archie.startRetried";

  // A start can lose a file on a good connection: a browser drops its requests when the network changes, as
  // when a VPN connects. Only a reload asks again, because the page keeps a failed module. Once: the mark
  // stays until Studio starts. The page is asked for first, because a reload while offline loses it.
  var asking = false;
  function startAgain() {
    if (asking) return; // a script that is lost reports itself, and then `load` finds the start screen too
    asking = true;
    try {
      if (sessionStorage.getItem(RETRIED)) return show();
      sessionStorage.setItem(RETRIED, "1");
    } catch (e) { return show(); }
    fetch(location.href, { cache: "reload", signal: AbortSignal.timeout(15000) })
      .then(function (page) { if (page.ok) location.reload(); else show(); })
      .catch(show);
  }
  window.addEventListener("load", function () {
    if (document.querySelector("[data-archie-boot-shell]")) return startAgain(); // a script that was cut short reports nothing
    try { sessionStorage.removeItem(RETRIED); } catch (e) { /* no storage, so no mark */ }
  });

  function show() {
    var status = document.querySelector("[data-archie-boot-shell] .archie-boot-status");
    if (!status) return; // Studio has started (or this has already spoken): later errors are not ours.
    var message = document.createElement("div");
    message.setAttribute("role", "alert");
    var text = document.createElement("p");
    text.className = "archie-boot-failure";
    text.textContent = "Archie couldn’t load. Check your connection, then reload.";
    var reload = document.createElement("button");
    reload.type = "button";
    reload.className = "archie-boot-reload";
    reload.textContent = "Reload";
    reload.addEventListener("click", function () { location.reload(); });
    message.append(text, reload);
    status.replaceWith(message);
  }
  // Capture, because a file that fails to load raises an error on its own tag that does not bubble.
  window.addEventListener("error", function (event) {
    var tag = event.target;
    // A new tag asks for a stylesheet again, so that needs no reload. A reload for a part that loads later would take
    // Studio from under the author, and without end, because the mark goes at each start.
    if (tag instanceof HTMLLinkElement && tag.rel === "stylesheet" && !tag.dataset.again) {
      var next = tag.cloneNode();
      next.dataset.again = "yes";
      return tag.after(next);
    }
    if (!(tag instanceof HTMLScriptElement) || tag.type !== "module") return;
    // The failure can arrive before the page body has been read.
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", startAgain);
    else startAgain();
  }, true);
})();
