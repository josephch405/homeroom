const GEAR_SVG = `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"/></svg>`;

export function navLinks(active) {
  const normalized =
    active === "/rules" || active === "/context"
      ? "/memory"
      : active === "/inbox" || active === "/tasks" || active === "/loops" || active === "/work"
        ? "/work"
        : active === "/audit" || active === "/clients" || active === "/admin"
          ? "/admin"
          : active;
  const items = [
    ["/", "Overview", "/"],
    ["/projects", "Projects", "/projects"],
    ["/memory", "Memory", "/memory"],
    ["/tasks", "Work", "/work"],
    ["/artifacts", "Artifacts", "/artifacts"],
  ];
  const mainLinks = items
    .map(([href, label, key]) => `<a data-section="${label}" href="${href}" class="${normalized === key ? "active" : ""}">${label}</a>`)
    .join("");
  const adminLink = `<span class="nav-sep" aria-hidden="true"></span><a data-section="Admin" href="/audit" class="gear${normalized === "/admin" ? " active" : ""}" title="Admin: Audit, Clients &amp; Usage" aria-label="Admin (Audit, Clients &amp; Usage)">${GEAR_SVG}</a>`;
  return `<nav class="top" aria-label="Main">${mainLinks}${adminLink}</nav>
  <script>
    (() => {
      function count(event) {
        if (!event.isTrusted || event.defaultPrevented) return;
        if (event.type === 'auxclick' && event.button !== 1) return;
        const link = event.target.closest('a[data-section]');
        if (!link) return;
        fetch('/ui/api/navigation', {
          method: 'POST', keepalive: true, referrerPolicy: 'origin',
          headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'hq-ui' },
          body: JSON.stringify({ section: link.dataset.section })
        }).catch(() => {});
      }
      document.addEventListener('click', count);
      document.addEventListener('auxclick', count);
    })();
  </script>`;
}
