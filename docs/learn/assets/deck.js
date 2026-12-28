/* Archie Learn — slide deck.
   Each step is a deck of ≤2 slides; one visible at a time. Built to be embedded
   in the app's help section (fills its container, no full-window assumptions).
   Navigation: on-screen Back/Next, ←/→ keys, and progress dots. At the deck's
   edges, Back/Next flow to the previous/next step via data-prev / data-next.
   Done and Escape ask the page that holds the frame to close it (TutorialModal.svelte).

   Markup:
     <div class="deck" data-prev="0001-…html" data-next="0003-…html">
       <div class="deck-stage">
         <section class="slide active">…</section>
         <section class="slide">…</section>
       </div>
       <nav class="deck-nav">
         <button class="dnav prev"></button>
         <div class="dots"></div>
         <button class="dnav next"></button>
       </nav>
     </div>
*/
(function () {
  function wire(deck) {
    var slides = Array.prototype.slice.call(deck.querySelectorAll(".slide"));
    if (!slides.length) return;
    var prevBtn = deck.querySelector(".dnav.prev");
    var nextBtn = deck.querySelector(".dnav.next");
    var dotsBox = deck.querySelector(".dots");
    var prevStep = deck.getAttribute("data-prev") || "";
    var nextStep = deck.getAttribute("data-next") || "";
    var i = location.hash === "#last" ? slides.length - 1 : 0; // Back from the step after this one

    var dots = slides.map(function (_, n) {
      var d = document.createElement("button");
      d.type = "button";
      d.setAttribute("aria-label", "Slide " + (n + 1));
      d.addEventListener("click", function () { go(n); });
      dotsBox.appendChild(d);
      return d;
    });

    function render() {
      slides.forEach(function (s, n) { s.classList.toggle("active", n === i); });
      dots.forEach(function (d, n) { d.classList.toggle("on", n === i); });

      prevBtn.disabled = i === 0 && !prevStep;
      nextBtn.textContent = atEnd() ? "Done" : "Next ›";
    }

    function atEnd() { return i === slides.length - 1 && !nextStep; }
    function go(n) { i = Math.max(0, Math.min(slides.length - 1, n)); render(); }
    // The holder checks who sent this. "*" because a desktop webview may give its pages no origin to name.
    function close() { window.parent.postMessage("archie-learn:close", "*"); }

    prevBtn.addEventListener("click", function () {
      if (i > 0) go(i - 1);
      else if (prevStep) location.href = prevStep + "#last";
    });
    nextBtn.addEventListener("click", function () {
      if (i < slides.length - 1) go(i + 1);
      else if (nextStep) location.href = nextStep;
      else if (window.parent !== window) close();
      else location.href = "../"; // opened as a page of its own: Studio is one folder up
    });
    document.addEventListener("keydown", function (e) {
      if (e.key === "ArrowRight" && !atEnd()) nextBtn.click();
      else if (e.key === "ArrowLeft") prevBtn.click();
      else if (e.key === "Escape" && !e.defaultPrevented) close();
    });

    prevBtn.textContent = "‹ Back";
    render();
  }

  function init() { document.querySelectorAll(".deck").forEach(wire); }
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else { init(); }
})();
