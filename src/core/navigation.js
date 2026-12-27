// Stable, allowlisted section names shared by the UI and authenticated counter.
export const sections = ["Overview", "Projects", "Memory", "Work", "Artifacts", "Admin", "Board"];

function windowStart(ms) {
  return new Date(ms - 29 * 86400000).toISOString().slice(0, 10);
}

export async function countNavigation(db, section, ms) {
  if (!sections.includes(section)) return false;
  await db.batch([
    db.prepare("DELETE FROM navigation_daily WHERE day < ?").bind(windowStart(ms)),
    db.prepare(`INSERT INTO navigation_daily (day, section, clicks) VALUES (?, ?, 1)
      ON CONFLICT(day, section) DO UPDATE SET clicks = clicks + 1`)
      .bind(new Date(ms).toISOString().slice(0, 10), section),
  ]);
  return true;
}

export async function navigationUsage(db, ms) {
  const { results } = await db.prepare(`SELECT section, SUM(clicks) AS clicks, COUNT(*) AS days
    FROM navigation_daily WHERE day >= ? GROUP BY section`).bind(windowStart(ms)).all();
  return sections.map(section =>
    results.find(row => row.section === section) || { section, clicks: 0, days: 0 }
  ).sort((a, b) => b.clicks - a.clicks);
}
