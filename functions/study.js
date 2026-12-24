/* Japanese study counts for Today: WaniKani (official API v2) and Bunpro (the API its own website uses).
   Read-only: nothing is ever changed on either site. */
/* kanji you know on WaniKani (Guru or higher), as one string of characters, for furigana in the daily reading */
export async function fetchKnownKanji(token, level, fetchImpl = fetch) {
  const h = {Authorization: `Bearer ${token}`, "Wanikani-Revision": "20170710"};
  const all = async first => {
    const out = [];
    let url = first;
    for (let i = 0; url && i < 20; i++) {
      const r = await fetchImpl(url, {headers: h});
      if (!r.ok) throw Object.assign(new Error(`WaniKani ${r.status}`), {code: "unavailable"});
      const j = await r.json();
      out.push(...(j.data || []));
      url = j.pages && j.pages.next_url;
    }
    return out;
  };
  const lv = Math.max(1, Math.min(60, level || 60));
  const levels = Array.from({length: lv}, (_, i) => i + 1).join(",");
  const [subs, asg] = await Promise.all([
    all(`https://api.wanikani.com/v2/subjects?types=kanji&levels=${levels}`),
    all("https://api.wanikani.com/v2/assignments?subject_types=kanji&srs_stages=5,6,7,8,9")
  ]);
  const chars = new Map(subs.map(x => [x.id, x.data && x.data.characters]));
  return [...new Set(asg.map(a => chars.get(a.data && a.data.subject_id)).filter(Boolean))].join("");
}

export async function fetchWaniKani(token, now = Date.now(), fetchImpl = fetch, since = now - 24 * 3600e3) {
  const h = {Authorization: `Bearer ${token}`, "Wanikani-Revision": "20170710"};
  const get = async path => {
    const r = await fetchImpl(`https://api.wanikani.com/v2/${path}`, {headers: h});
    if (r.status === 401 || r.status === 403) throw Object.assign(new Error("WaniKani refused the token"), {code: "bad-token"});
    if (!r.ok) throw Object.assign(new Error(`WaniKani ${r.status}`), {code: "unavailable"});
    return (await r.json()).data || {};
  };
  const [sum, user] = await Promise.all([get("summary"), get("user")]);
  /* recent mistakes ≈ items whose last answer (in the past 24 h) was wrong: an incorrect answer resets the streak to 1 */
  let mistakes = 0, doneToday = 0;
  try {
    let url = `review_statistics?updated_after=${new Date(now - 24 * 3600e3).toISOString()}`;
    for (let i = 0; url && i < 4; i++) {
      const r = await fetchImpl(url.startsWith("http") ? url : `https://api.wanikani.com/v2/${url}`, {headers: h});
      if (!r.ok) break;
      const j = await r.json();
      for (const x of j.data || []) {
        const d = x.data || {};
        const wrongM = d.meaning_current_streak === 1 && d.meaning_incorrect > 0;
        const wrongR = d.reading_current_streak === 1 && d.reading_incorrect > 0;
        if (!d.hidden && (wrongM || wrongR)) mistakes++;
        /* anything answered since local midnight counts as today's work */
        if (Date.parse(x.data_updated_at) >= since) doneToday++;
      }
      url = j.pages && j.pages.next_url;
    }
  } catch (_) { mistakes = null; doneToday = null; }
  const count = (buckets, upTo) => (buckets || []).filter(b => Date.parse(b.available_at) <= upTo).reduce((a, b) => a + (b.subject_ids || []).length, 0);
  return {
    reviews: count(sum.reviews, now), lessons: count(sum.lessons, now),
    soon: count(sum.reviews, now + 24 * 3600e3) - count(sum.reviews, now),
    next: sum.next_reviews_at || null, level: user.level || null,
    vacation: !!user.current_vacation_started_at, mistakes, doneToday
  };
}

/* Bunpro's due endpoint isn't documented, so read whatever counts it returns */
export function parseBunproDue(j) {
  const d = j && typeof j === "object" && !Array.isArray(j) && j.data && typeof j.data === "object" ? j.data : j;
  if (Array.isArray(d)) return {reviews: d.length};
  const out = {reviews: 0};
  let found = false;
  for (const [k, v] of Object.entries(d || {})) {
    if (typeof v === "number" && /due/i.test(k)) {
      found = true;
      if (/grammar/i.test(k)) out.grammar = v; else if (/vocab/i.test(k)) out.vocab = v;
      if (!/total/i.test(k) || !Object.keys(d).some(x => /total/i.test(x) && x !== k)) out.reviews += v;
    } else if (Array.isArray(v) && /due|review/i.test(k)) { found = true; out.reviews += v.length; }
  }
  if (!found) for (const v of Object.values(d || {})) if (typeof v === "number") out.reviews += v;
  if (out.grammar != null || out.vocab != null) out.reviews = (out.grammar || 0) + (out.vocab || 0);
  return out;
}

/* finds a holiday / vacation flag anywhere in the first two levels; null if Bunpro doesn't say */
export function bunproHoliday(j) {
  const seen = [];
  const look = (o, depth) => {
    if (!o || typeof o !== "object" || depth > 2) return;
    for (const [k, v] of Object.entries(o)) {
      if (/vacation|holiday/i.test(k)) {
        if (typeof v === "boolean") seen.push(v);
        else if (v == null || v === "") seen.push(false);
        else if (typeof v === "string" || typeof v === "number") seen.push(!/^(false|0|off|none)$/i.test(String(v)));
        else if (typeof v === "object") { const on = v.active ?? v.enabled ?? v.on ?? v.is_active; if (typeof on === "boolean") seen.push(on); else look(v, depth + 1); }
      } else if (v && typeof v === "object" && !Array.isArray(v)) look(v, depth + 1);
    }
  };
  look(j, 0);
  return seen.length ? seen.some(Boolean) : null;
}

export async function fetchBunpro(token, fetchImpl = fetch) {
  /* Preferred: the long-lived token from bunpro.jp → Settings → API, with Bunpro's API-token flag (it doesn't expire every 2 weeks).
     Still accepted: the website's own token ("Token token=…"), which does expire. */
  const t = String(token).trim().replace(/^Bearer\s+/i, "");
  const base = "https://api.bunpro.jp/api/frontend/user/due";
  const flag = base + "?dangerously_authenticate_using_api_token=true";
  const v = t.replace(/^Token\s+token=/i, "").replace(/^token=/i, "");
  const tries = /^Token\s|^token=/i.test(t)
    ? [[base, /^Token\s/i.test(t) ? t : `Token ${t}`], [flag, `Bearer ${v}`]]
    : [[flag, `Bearer ${v}`], [flag, `Token token=${v}`], [base, `Token token=${v}`], [base, `Bearer ${v}`]];
  let r, used = tries[0];
  for (const tr of tries) {
    used = tr;
    r = await fetchImpl(tr[0], {headers: {Authorization: tr[1], accept: "application/json"}});
    if (r.status !== 401 && r.status !== 403) break;
  }
  if (r.status === 429) throw Object.assign(new Error("Bunpro asked us to slow down"), {code: "unavailable"});
  if (r.status === 401 || r.status === 403) throw Object.assign(new Error("Bunpro refused the token"), {code: "bad-token"});
  if (!r.ok) throw Object.assign(new Error(`Bunpro ${r.status}`), {code: "unavailable"});
  const j = await r.json();
  const d = j && j.data && typeof j.data === "object" ? j.data : j;
  const out = {...parseBunproDue(j), shape: d && typeof d === "object" ? Object.keys(d).slice(0, 12) : []};
  /* holiday mode lives on the user, not on the due counts: ask once, and never fail the counts over it */
  let hol = bunproHoliday(j);
  if (hol == null) for (const path of ["/user", "/user/me", "/users/me"]) {
    try {
      const u = used[0].replace("/user/due", path);
      const ru = await fetchImpl(u, {headers: {Authorization: used[1], accept: "application/json"}});
      if (!ru.ok) continue;
      const ju = await ru.json();
      hol = bunproHoliday(ju);
      if (hol == null) out.userShape = Object.keys((ju && ju.data && typeof ju.data === "object" ? ju.data : ju) || {}).slice(0, 30);
      break;
    } catch (_) { /* ignore */ }
  }
  if (hol != null) out.vacation = hol;
  return out;
}
