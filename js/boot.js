/**
 * Apply the saved theme, font size, and timezone before first paint.
 * Classic script (not a module) so it runs while the parser is still in the head.
 * No inline script: the page CSP allows only same-origin script files.
 */
(function () {
  "use strict";
  var themes = { light: 1, horizon: 1, "hc-green": 1, "hc-blue": 1, "hc-orange": 1 };
  try {
    var theme = localStorage.getItem("gityard-theme");
    if (theme && themes[theme]) document.documentElement.setAttribute("data-theme", theme);
    var tz = localStorage.getItem("gityard-tz");
    document.documentElement.setAttribute("data-tz", tz === "utc" ? "utc" : "local");
    var font = parseInt(localStorage.getItem("gityard-font"), 10);
    if (!(font >= 8 && font <= 20)) font = 13;
    document.documentElement.setAttribute("data-font", String(font));
  } catch (error) {
    /* storage unavailable */
  }
})();
