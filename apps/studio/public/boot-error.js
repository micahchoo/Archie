// Tells the author when Studio cannot start. index.html is static, so "Opening the library…" leaves only
// when main.ts runs; if a startup file is lost, main.ts never does. This stays a separate classic script
// because it must not depend on the bundle that failed, and the desktop CSP refuses inline scripts.
(function () {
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
  // Capture, because a script that fails to load raises an error on its own tag that does not bubble.
  window.addEventListener("error", function (event) {
    if (!(event.target instanceof HTMLScriptElement) || event.target.type !== "module") return;
    // The failure can arrive before the page body has been read.
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", show);
    else show();
  }, true);
})();
