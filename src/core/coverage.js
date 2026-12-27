// Read-only projection of scheduled slots onto the bounded loop_runs history.
// A gap means no report, never permission to rerun a job.
const DAY = 86400000;
const MIN = 60000;
const iso = ms => Number.isFinite(ms) ? new Date(ms).toISOString() : null;

function field(raw, lo, hi) {
  const values = new Set();
  for (const part of raw.split(",")) {
    const m = /^(\*|\d+)(?:-(\d+))?(?:\/(\d+))?$/.exec(part);
    if (!m || (m[1] === "*" && m[2])) throw Error("unsupported cron");
    const start = m[1] === "*" ? lo : Number(m[1]);
    const end = m[2] ? Number(m[2]) : m[1] === "*" || m[3] ? hi : start;
    const step = Number(m[3] ?? 1);
    if (start < lo || end > hi || start > end || !step) throw Error("bad range");
    for (let n = start; n <= end; n += step) values.add(n);
  }
  return values;
}

function calendar(cron) {
  const parts = cron.trim().split(/\s+/);
  if (parts.length !== 5) throw Error("bad cron");
  const [min, hour, dom, month, dow] = [[0,59],[0,23],[1,31],[1,12],[0,7]]
    .map(([lo,hi],i) => field(parts[i],lo,hi));
  if (dow.has(7)) dow.add(0);
  const times = [...hour].flatMap(h => [...min].map(m => (h*60 + m)*MIN));
  return day => {
    const d = new Date(day);
    if (!month.has(d.getUTCMonth()+1)) return [];
    const a = dom.has(d.getUTCDate()), b = dow.has(d.getUTCDay());
    const match = parts[2].startsWith("*") || parts[4].startsWith("*") ? a && b : a || b;
    return match ? times : [];
  };
}

// Use UTC arithmetic for wall dates. Round-trip candidate offsets to skip
// nonexistent minutes and keep both instants during a fall-back hour.
function zonedDays(schedule) {
  const calendars = [schedule.cron, ...(schedule.extra_crons || [])].map(calendar);
  const fmt = new Intl.DateTimeFormat("en-GB", {
    timeZone: schedule.tz || "UTC", hourCycle: "h23", year:"numeric",
    month:"2-digit", day:"2-digit", hour:"2-digit", minute:"2-digit",
  });
  function wall(ms) {
    const [d,m,y,h,i] = fmt.format(ms).match(/\d+/g).map(Number);
    return Date.UTC(y,m-1,d,h,i);
  }
  const cache = new Map();
  function slots(day) {
    if (cache.has(day)) return cache.get(day);
    const times = new Set(calendars.flatMap(c => c(day)));
    if (!times.size) return [];
    const offsets = new Set([-1,0,1,2].map(n => {
      const t = day + n*DAY;
      return wall(t) - t;
    }));
    const out = [];
    for (const time of times) {
      for (const offset of offsets) {
        const t = day + time - offset;
        if (offsets.size === 1 || wall(t) === day + time) out.push(t);
      }
    }
    cache.set(day, out.sort((a,b) => a-b));
    return out;
  }
  return function around(t, direction, count) {
    const start = Math.floor(wall(t)/DAY)*DAY;
    const result = [];
    for (let i=0; i<=1462; i++) {
      const values = slots(start + direction*i*DAY);
      for (const v of direction > 0 ? values : [...values].reverse()) {
        if (direction > 0 ? v > t : v <= t) result.push(v);
        if (result.length === count) return result;
      }
    }
    return result;
  };
}

export function coverage(loop, runs, nowIso) {
  const s = loop.schedule;
  if (loop.status !== "ACTIVE" || s.on_event) return null;
  const now = Date.parse(nowIso);
  const start = Date.parse(loop.created_at);
  const end = loop.lifecycle.ends_at;
  const until = !end ? Infinity : Date.parse(end.length === 10 ? end+"T23:59:59.999Z" : end);
  const slack = s.slack ? Number(s.slack.slice(0,-1))*({m:MIN,h:60*MIN,d:DAY}[s.slack.at(-1)])
    : loop.health.stale_after_sec*1000;
  if (!Number.isFinite(slack) || !Number.isFinite(now)) return { unsupported: true };
  let next, around, due = [], recent = [];
  if (s.once_at) {
    const once = Date.parse(s.once_at);
    if (!Number.isFinite(once)) return { unsupported: true };
    if (once > now && !loop.health.last_ok_at) next = once;
    else if (once <= now-slack) due = [once];
    if (once <= now) recent = [once];
  } else {
    try {
      around = zonedDays(s);
      [next] = around(now,1,1);
      due = around(Math.min(now-slack,until),-1,3);
      recent = around(Math.min(now,until),-1,3);
      if (!next && !due.length) return { unsupported: true };
    } catch {
      return { unsupported: true };
    }
  }
  const attempts = runs.map(r => ({ ...r, time:Date.parse(r.started_at || r.finished_at) }));
  const oldest = runs.length >= 50 ? Math.min(...attempts.map(r => Date.parse(r.finished_at))) : -Infinity;
  const missing = [], duplicates = [];
  const windows = [...new Set([...due,...recent])].sort((a,b) => b-a);
  for (const slot of windows) {
    if (slot > until || slot < oldest || (!s.once_at && slot < start)) continue;
    const boundary = around ? around(slot,1,1)[0] ?? Infinity : Infinity;
    const matches = attempts.filter(r => r.time >= slot && r.time < boundary);
    if (due.includes(slot) && !matches.length && !(s.once_at && loop.health.last_ok_at)) missing.push(iso(slot));
    const completed = matches.filter(r => ["OK","NOOP"].includes(r.result));
    if (completed.length > 1) duplicates.push(iso(slot));
  }
  // A newer report ends the alert, even if its own grace period is still open.
  // Keep every gap in the audit window. Failed runs alert via loop health.
  const overdue = missing.length > 0 && !attempts.some(r => r.time >= Date.parse(missing[0]) && r.time <= now);
  return { next_expected_at: next <= until ? iso(next) : null, overdue,
    missing_reports: missing, possible_duplicates: duplicates };
}
