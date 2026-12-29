/* The pages of the tutorial, one at a time. It stands in a frame in Studio (TutorialModal.svelte), and also works as a page
   of its own. Back and Next, or the arrow keys. Done and Escape ask the page that holds the frame to close it.
   A person closes it to do the steps, so it opens again at the page where they were. */
(function () {
  var slides = Array.prototype.slice.call(document.querySelectorAll(".slide"));
  var prev = document.querySelector(".prev"), next = document.querySelector(".next"), count = document.querySelector(".count");
  var PLACE = "archie.tutorialPage", i = 0;
  function keep(n) { try { sessionStorage.setItem(PLACE, String(n)); } catch (e) { /* no storage: it starts at the first page */ } }
  function kept() { try { return Number(sessionStorage.getItem(PLACE)) || 0; } catch (e) { return 0; } }

  function show(n, moved) {
    i = Math.max(0, Math.min(slides.length - 1, n));
    slides.forEach(function (s, at) { s.classList.toggle("active", at === i); });
    prev.disabled = i === 0;
    next.textContent = atEnd() ? "Done" : "Next";
    count.textContent = "Page " + (i + 1) + " of " + slides.length;
    slides[i].parentNode.scrollTop = 0;
    keep(i);
    if (moved && document.activeElement === document.body) next.focus(); // Back is disabled on the first page and loses the focus
  }
  function atEnd() { return i === slides.length - 1; }
  // The holder checks who sent this. "*" because a desktop webview may give its pages no origin to name.
  function close() { window.parent.postMessage("archie-learn:close", "*"); }

  prev.addEventListener("click", function () { show(i - 1, true); });
  next.addEventListener("click", function () {
    if (!atEnd()) show(i + 1, true);
    else if (keep(0), window.parent !== window) close();
    else location.href = "../"; // opened as a page of its own: Studio is one folder up
  });
  document.addEventListener("keydown", function (e) {
    if (e.altKey || e.ctrlKey || e.metaKey) return; // Alt and an arrow is the browser's own Back
    if (e.key === "ArrowRight" && !atEnd()) show(i + 1);
    else if (e.key === "ArrowLeft") show(i - 1);
    else if (e.key === "Escape" && !e.defaultPrevented) close();
  });
  show(kept());
})();
