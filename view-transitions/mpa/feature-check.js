const statusEl = document.querySelector("[data-vt-status]");
const supportsCrossDocVT =
  typeof CSS !== "undefined" &&
  typeof CSS.supports === "function" &&
  CSS.supports("selector(::view-transition-group(root))") &&
  "CSSViewTransitionRule" in window &&
  "onpagereveal" in window;

if (statusEl) {
  if (supportsCrossDocVT) {
    statusEl.dataset.state = "supported";
    statusEl.textContent = "Cross-document view transitions are supported.";
  } else {
    statusEl.dataset.state = "unsupported";
    statusEl.textContent =
      "Cross-document view transitions are not supported in this browser; using standard page navigation.";
  }
}
