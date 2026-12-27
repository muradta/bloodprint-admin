"use strict";
const MAY = {players: "See players", emails: "See email addresses", ban: "Ban and unban", rename: "Rename players", coins: "Give and take coins",
  rooms: "See live rooms", rooms_edit: "Create and close rooms", stats: "See statistics", log: "See the log"};
const PRESET = {admin: Object.keys(MAY), moderator: ["players", "ban", "rename", "rooms", "stats"], viewer: ["players", "rooms", "stats"]};
const ROLE = {owner: "Owner", admin: "Admin", moderator: "Moderator", viewer: "Viewer"};
const app = document.getElementById("app");
let session = null, me = null, page = "overview", ticket = 0, who = "";
const filter = {show: "all", find: "", skip: 0};
const rank = {mode: "online", sort: "kills", skip: 0};
try { session = JSON.parse(sessionStorage.getItem("session")); } catch (e) { }

// ---- small helpers. Text from the server is only ever put in as text, never as HTML.
function el(tag, props, ...kids) {
  const n = document.createElement(tag);
  for (const k in props || {}) {
    if (k === "on") for (const e in props.on) n.addEventListener(e, props.on[e]);
    else if (k in n) n[k] = props[k]; else n.setAttribute(k, props[k]);
  }
  n.append(...kids.flat().filter(k => k !== null && k !== undefined && k !== false));
  return n;
}
const when = t => new Date(t).toLocaleString([], {dateStyle: "medium", timeStyle: "short"});
const say = (n, text, kind) => { n.textContent = text; n.className = "say " + (kind || ""); };

async function post(path, body, pass) {
  let r;
  try {
    r = await fetch(SERVER + path, {method: "POST", headers: {apikey: KEY, "Content-Type": "application/json", ...(pass ? {Authorization: "Bearer " + pass} : {})}, body: JSON.stringify(body || {})});
  } catch (e) { throw new Error("Can't reach the server. Check your internet."); }
  const text = await r.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch (e) { }
  if (!r.ok) { const e = new Error(r.status === 429 ? "Too many tries. Wait a minute." : "The server said no."); e.status = r.status; throw e; }
  return data;
}
function keep(s) {
  session = s && s.access_token ? {access: s.access_token, refresh: s.refresh_token, until: Date.now() + (s.expires_in - 60) * 1000} : null;
  if (session) sessionStorage.setItem("session", JSON.stringify(session)); else sessionStorage.removeItem("session");
}
let renewing = null;
async function call(name, body) {
  if (session && Date.now() > session.until) {
    renewing = renewing || post("/auth/v1/token?grant_type=refresh_token", {refresh_token: session.refresh}).then(keep).finally(() => renewing = null);
    try { await renewing; } catch (e) { if (e.status) { keep(null); start(); } throw e; }
  }
  try { return await post("/rest/v1/rpc/" + name, body, session.access); }
  catch (e) {
    if (e.status === 401) { keep(null); start(); }
    if (e.status === 403) e.message = "You aren't allowed to do that.";
    throw e;
  }
}

// ---- signing in
const b64 = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
async function google() {
  const verifier = b64(crypto.getRandomValues(new Uint8Array(48)));
  sessionStorage.setItem("verifier", verifier);
  const hash = b64(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
  location.href = SERVER + "/auth/v1/authorize?" + new URLSearchParams({provider: "google", redirect_to: location.origin + location.pathname, code_challenge: hash, code_challenge_method: "s256"});
}
function login(message) {
  let email = "";
  const note = el("p", {className: "say bad", textContent: message || "", role: "status"});
  const box = el("div", {className: "login"});
  const first = () => {
    const field = el("input", {type: "email", placeholder: "Email", autocomplete: "email", value: email, "aria-label": "Email"});
    const go = el("button", {className: "main", textContent: "Send me a code", on: {click: async () => {
      email = field.value.trim();
      if (!email) return field.focus();
      go.disabled = true;
      try { await post("/auth/v1/otp", {email, create_user: false}); say(note, "Code sent. Look in your email.", "good"); second(); }
      catch (e) { say(note, e.status && e.status !== 429 ? "That didn't work. Use the email of your game account." : e.message, "bad"); go.disabled = false; }
    }}});
    field.addEventListener("keydown", e => { if (e.key === "Enter") go.click(); });
    box.replaceChildren(el("h1", {textContent: "Bloodprint admin"}), el("p", {className: "dim", textContent: "Sign in with your game account."}),
      el("button", {textContent: "Sign in with Google", on: {click: google}}), field, go, note);
  };
  const second = () => {
    const field = el("input", {inputMode: "numeric", autocomplete: "one-time-code", placeholder: "Code from the email", "aria-label": "Code from the email"});
    const go = el("button", {className: "main", textContent: "Sign in", on: {click: async () => {
      go.disabled = true;
      try { keep(await post("/auth/v1/verify", {type: "email", email, token: field.value.trim()})); start(); }
      catch (e) { say(note, e.status && e.status !== 429 ? "Wrong or old code." : e.message, "bad"); go.disabled = false; }
    }}});
    field.addEventListener("keydown", e => { if (e.key === "Enter") go.click(); });
    box.replaceChildren(el("h1", {textContent: "Bloodprint admin"}), field, go, el("button", {textContent: "Back", on: {click: () => { say(note, ""); first(); }}}), note);
    field.focus();
  };
  first();
  app.replaceChildren(box);
}
async function signOut() {
  const old = session;
  keep(null); me = null; login();
  if (old) try { await post("/auth/v1/logout?scope=local", {}, old.access); } catch (e) { }
}

// ---- pages
const can = what => me.role === "owner" || (what !== "team" && me.may.includes(what));
const PAGES = {
  overview: {title: "Overview", show: () => true, draw: overview, every: 30},
  players: {title: "Players", show: () => can("players"), draw: players},
  player: {title: "Player", show: () => false, draw: player},
  rooms: {title: "Live rooms", show: () => can("rooms"), draw: rooms, every: 10},
  stats: {title: "Statistics", show: () => can("stats"), draw: stats},
  team: {title: "Team", show: () => can("team"), draw: team},
  log: {title: "Log", show: () => can("log"), draw: log},
};
function draw() {
  const main = el("main", {}, el("p", {className: "dim", textContent: "Loading..."}));
  app.replaceChildren(el("header", {}, el("b", {textContent: "Bloodprint admin"}),
    el("nav", {}, Object.entries(PAGES).filter(([, p]) => p.show()).map(([id, p]) => {
      const b = el("button", {textContent: p.title, on: {click: () => { page = id; draw(); }}});
      if (id === page || (id === "players" && page === "player")) b.setAttribute("aria-current", "page");
      return b;
    })),
    el("span", {className: "dim", textContent: me.name + " · " + ROLE[me.role]}), el("button", {textContent: "Sign out", on: {click: signOut}})), main);
  const mine = ++ticket, now = PAGES[page];
  // Live pages ask again by themselves, but not while hidden or while someone is in the middle of a choice on them.
  const again = () => now.every && setTimeout(async () => {
    if (mine !== ticket) return;
    if (!document.hidden && !main.querySelector("[data-asking]")) {
      try { const kids = await now.draw(); if (mine === ticket && !main.querySelector("[data-asking]")) main.replaceChildren(...kids); } catch (e) { }
    }
    if (mine === ticket) again();
  }, now.every * 1000);
  now.draw().then(kids => { if (mine === ticket) { main.replaceChildren(...kids); again(); } })
    .catch(e => { if (mine === ticket) main.replaceChildren(el("p", {className: "say bad", textContent: e.message}), el("button", {textContent: "Try again", on: {click: draw}})); });
}
async function overview() {
  const c = await call("admin_overview");
  const group = (title, list) => [el("h2", {textContent: title}), el("div", {className: "numbers"}, list.filter(([k]) => k in c).map(([k, t]) => el("div", {}, el("strong", {textContent: Number(c[k]).toLocaleString()}), el("span", {className: "dim", textContent: t}))))];
  return [el("h1", {textContent: "Overview"}),
    ...group("Right now", [["playing_now", "playing"], ["in_story_now", "in Story"], ["online_now", "in online matches"], ["signed_in_now", "signed in"], ["rooms_now", "open rooms"]]),
    ...group("Players", [["players_today", "today"], ["players_last_7_days", "last 7 days"], ["players_total", "computers, all time"], ["accounts", "accounts"], ["played_story", "ever played Story"], ["played_online", "ever played online"]])];
}
const WHY = {none: "It isn't there any more. Refresh the page.", staff: "They are on the team. An owner has to take them off the team first.", self: "You can't change your own coins.",
  reason: "Write a reason.", hours: "Pick how long.", amount: "Type a number from 1 to 100,000.", size: "Pick a size.", many: "There are 20 rooms already. Close one first.", low: "They don't have that many coins.", name: "Type a name."};
const MODE = {menu: "In the menu", story: "In Story", online: "In a match"};
const state = p => p.banned || p.ban ? "Banned" : p.online ? MODE[p.mode] || "Online" : "Offline";
const mark = p => el("span", {className: "state " + (p.banned || p.ban ? "off" : p.online ? "on" : "dim"), textContent: state(p)});
const cells = list => list.map(c => el("td", {}, c instanceof Node ? c : String(c)));
const grid = (heads, rows) => el("div", {className: "scroll"}, el("table", {}, el("thead", {}, el("tr", {}, heads.map(t => el("th", {textContent: t})))), el("tbody", {}, rows)));
const link = (text, code) => can("players") ? el("button", {className: "link", textContent: text, on: {click: () => { who = code; page = "player"; draw(); }}}) : el("span", {textContent: text});

async function players() {
  const out = el("div"), show = el("select", {"aria-label": "Show"}, [["all", "Everyone"], ["online", "Online now"], ["story", "In Story now"], ["match", "In a match now"], ["banned", "Banned"]].map(([v, t]) => el("option", {value: v, textContent: t})));
  show.value = filter.show;
  const find = el("input", {type: "search", value: filter.find, maxLength: 80, placeholder: can("emails") ? "Name, friend code or email" : "Name or friend code", "aria-label": "Search"});
  let turn = 0;
  const load = async () => {
    const mine = ++turn, d = await call("admin_players", {p_show: filter.show, p_find: filter.find, p_skip: filter.skip});
    if (mine !== turn) return;
    const go = by => { filter.skip = Math.max(0, filter.skip + by); safe(); };
    out.replaceChildren(d.players.length ? grid(["Name", ...(d.emails ? ["Email"] : []), "Friend code", "Now", "Coins", "Last seen", "Joined"], d.players.map(p => el("tr", {}, cells([link(p.name, p.code), ...(d.emails ? [p.email] : []), el("code", {textContent: p.code}), mark(p), p.coins.toLocaleString(), when(p.seen), when(p.made)]))))
      : el("p", {className: "dim", textContent: "Nobody here."}),
      el("div", {className: "row"}, el("span", {className: "dim", textContent: d.total.toLocaleString() + (d.total === 1 ? " player" : " players")}),
        filter.skip > 0 && el("button", {textContent: "Previous", on: {click: () => go(-50)}}), filter.skip + 50 < d.total && el("button", {textContent: "Next", on: {click: () => go(50)}})));
  };
  const safe = () => load().catch(e => out.replaceChildren(el("p", {className: "say bad", textContent: e.message})));
  show.addEventListener("change", () => { filter.show = show.value; filter.skip = 0; safe(); });
  const form = el("form", {className: "row", on: {submit: e => { e.preventDefault(); filter.find = find.value.trim(); filter.skip = 0; safe(); }}}, show, find, el("button", {textContent: "Search"}));
  await load();
  return [el("h1", {textContent: "Players"}), form, out, el("p", {className: "dim", textContent: "Only players with an account. People who play Story without signing in are counted in the Overview."})];
}

// One small form: its own fields, one button, and what went wrong.
function action(title, text, fields, ask, bad) {
  const note = el("p", {className: "say", role: "status"}), go = el("button", {className: bad ? "bad" : "", textContent: text});
  return el("form", {className: "edit", on: {submit: async e => {
    e.preventDefault();
    const [what, body, problem] = ask();
    if (problem) return say(note, WHY[problem], "bad");
    go.disabled = true;
    try { const why = await call(what, body); if (!why) return draw(); say(note, WHY[why] || "That didn't work.", "bad"); }
    catch (x) { say(note, x.status ? x.message : "No answer. Refresh the page to see if it was done, before you try again.", "bad"); }
    go.disabled = false;
  }}}, el("h2", {textContent: title}), el("div", {className: "row"}, fields, go), note);
}
async function player() {
  const p = await call("admin_player", {p_code: who}), back = el("button", {textContent: "Back to players", on: {click: () => { page = "players"; draw(); }}});
  if (!p) return [back, el("p", {textContent: "No player has that friend code."})];
  const field = (t, n) => el("label", {}, t, n), fact = (t, v) => [el("dt", {textContent: t}), el("dd", {}, v)];
  const kids = [back, el("h1", {textContent: p.name}), el("dl", {},
    fact("Now", mark(p)), p.email && fact("Email", p.email), fact("Friend code", el("code", {textContent: p.code})), fact("Coins", p.coins.toLocaleString()), fact("Private room cards", String(p.cards)),
    fact("Friends", String(p.friends)), fact("Owns", p.owned.join(", ") || "Nothing yet"), fact("Last seen", when(p.seen)), fact("Joined", when(p.made)),
    p.version && fact("Game version", p.version), p.staff && fact("Team", ROLE[p.staff]), p.name_until && fact("Name can't be changed until", when(p.name_until)),
    p.ban && fact("Banned", (p.ban.until ? "until " + when(p.ban.until) : "for good") + ". " + p.ban.reason))];
  if (p.stats) kids.push(...numbers(p.stats));
  if (can("ban") && p.ban) kids.push(action("Ban", "Unban", [], () => ["admin_unban", {p_code: p.code}]));
  else if (can("ban") && !p.staff) {
    const time = el("select", {}, [["", "Pick"], [1, "1 hour"], [24, "1 day"], [72, "3 days"], [168, "7 days"], [720, "30 days"], ["ever", "For good"]].map(([v, t]) => el("option", {value: v, textContent: t}))), why = el("input", {maxLength: 120});
    kids.push(action("Ban from online play", "Ban", [field("How long", time), field("Reason (the player sees it)", why)],
      () => ["admin_ban", {p_code: p.code, p_hours: time.value === "ever" ? null : Number(time.value), p_reason: why.value}, !time.value ? "hours" : !why.value.trim() && "reason"], true));
  }
  if (can("rename") && (!p.staff || me.role === "owner" || p.code === me.code)) {
    const name = el("input", {maxLength: 16, value: p.name});
    kids.push(action("Name", "Rename", [field("New name (kept for 30 days)", name)], () => ["admin_rename", {p_code: p.code, p_name: name.value}, !name.value.trim() && "name"]));
  }
  if (can("coins") && (p.code !== me.code || me.role === "owner")) {
    const what = el("select", {}, el("option", {value: 1, textContent: "Give"}), el("option", {value: -1, textContent: "Take"})), many = el("input", {type: "number", min: 1, max: 100000, step: 1}), why = el("input", {maxLength: 100});
    const n = () => Number(many.value);
    kids.push(action("Coins", "Save", [field("Give or take", what), field("Coins", many), field("Reason", why)],
      () => ["admin_coins", {p_code: p.code, p_amount: n() * Number(what.value), p_reason: why.value}, !(Number.isInteger(n()) && n() >= 1 && n() <= 100000) ? "amount" : !why.value.trim() && "reason"]));
  }
  if (p.coin_log && p.coin_log.length) kids.push(el("h2", {textContent: "Last coin changes"}), grid(["When", "Change", "Left", "Why"], p.coin_log.map(l => el("tr", {}, cells([when(l.at), (l.amount > 0 ? "+" : "") + l.amount.toLocaleString(), l.balance.toLocaleString(), l.reason])))));
  return kids;
}
async function rooms() {
  const list = await call("admin_rooms");
  const shut = r => {
    let sure = false;
    return el("button", {className: "bad", textContent: "Close", on: {click: async e => {
      const b = e.target;
      if (!sure) { sure = true; b.dataset.asking = "1"; b.textContent = "Sure? Ends the match"; setTimeout(() => { if (!b.disabled) { sure = false; delete b.dataset.asking; b.textContent = "Close"; } }, 5000); return; }
      b.disabled = true;
      try { const why = await call("admin_room_close", {p_code: r.code, p_room: r.room}); b.textContent = why ? "Already closed" : "Closed"; }
      catch (x) { b.textContent = x.message; }
      delete b.dataset.asking;
    }}});
  };
  const spot = el("div"), add = can("rooms_edit") && el("p", {}, el("button", {className: "main", textContent: "Create a room", on: {click: () => make(spot)}}));
  return [el("h1", {textContent: "Live rooms"}), add || "", spot, list.length ? grid(["Room", "Name", "Type", "Host", "Players", "Signed-in guests", "Open since", ""], list.map(r => el("tr", {}, cells([el("code", {textContent: r.room}), r.name || "", r.public ? "Public" : "Private", r.waiting ? "Waiting for a first player" : link(r.host, r.code),
    r.waiting ? "0 of " + r.most : r.most ? r.players + " of " + r.most : "?", r.guests.join(", ") || "None", when(r.since) + (r.until ? " (until " + when(r.until) + ")" : ""), can("rooms_edit") ? shut(r) : ""]))))
    : el("p", {className: "dim", textContent: "No rooms are open now."}), el("p", {className: "dim", textContent: "Refreshes every 10 seconds. A closed room ends within about 10 seconds."})];
}
function make(spot) {
  const note = el("p", {className: "say", role: "status"}), name = el("input", {maxLength: 16});
  const pick = list => el("select", {}, list.map(([v, t]) => el("option", {value: v, textContent: t})));
  const kind = pick([["1", "Public (in everyone's list)"], ["", "Private (only with the code)"]]), most = pick([[8, "8 players"], [10, "10 players"], [12, "12 players"]]), time = pick([[3, "3 hours"], [24, "1 day"], [168, "7 days"], [720, "30 days"]]);
  most.value = 10; time.value = 24;
  const go = el("button", {className: "main", textContent: "Create"});
  const form = el("form", {className: "edit", on: {submit: async e => {
    e.preventDefault();
    if (!name.value.trim()) return say(note, WHY.name, "bad");
    go.disabled = true;
    try {
      const a = await call("admin_room_make", {p_public: !!kind.value, p_name: name.value, p_max: Number(most.value), p_hours: Number(time.value)});
      if (!a.why) { spot.replaceChildren(el("p", {className: "say good", role: "status"}, "Room made. Its code is ", el("code", {textContent: a.code}), ". The first player who goes in hosts it."),
        el("button", {textContent: "Show it in the list", on: {click: draw}})); spot.dataset.asking = "1"; return; }
      say(note, WHY[a.why] || "That didn't work.", "bad");
    } catch (x) { say(note, x.message, "bad"); }
    go.disabled = false;
  }}}, el("h2", {textContent: "Create a room"}), el("div", {className: "row"}, [["Name", name], ["Kind", kind], ["Size", most], ["Open for", time]].map(([t, n]) => el("label", {}, t, n)), go, el("button", {type: "button", textContent: "Cancel", on: {click: () => { spot.replaceChildren(); delete spot.dataset.asking; }}})), note);
  spot.dataset.asking = "1"; // no refresh while typing
  spot.replaceChildren(form);
  name.focus();
}

// ---- statistics
const GUN = {ak47: "AK-47", ak47_wood: "AK-47 (wood)", m1911: "M1911", mp5: "MP5", ump45: "UMP45", uzi: "Uzi", rpg7: "RPG-7", shotgun: "Shotgun", revolver: "Revolver", flamethrower: "Flamethrower", melee: "Hand weapons", other: "Fire, blasts and other"};
const gun = id => GUN[id] || id.replace(/_/g, " ").toUpperCase();
const n = v => Number(v || 0).toLocaleString();
const long = s => s >= 3600 ? (s / 3600).toFixed(1) + " h" : Math.round(s / 60) + " min";
const part = (a, b) => b > 0 ? (100 * a / b).toFixed(1) + "%" : "";
const counted = id => id !== "melee" && id !== "other";
const guns = list => grid(["Weapon", "Kills", "Shots", "Hits", "Accuracy", "Headshots"], list.map(g => el("tr", {}, cells([gun(g.weapon), n(g.kills), counted(g.weapon) ? n(g.shots) : "", n(g.hits), counted(g.weapon) ? part(g.hits, g.shots) : "", counted(g.weapon) ? n(g.heads) : ""]))));
const box = list => el("div", {className: "numbers"}, list.map(([t, v]) => el("div", {}, el("strong", {textContent: v}), el("span", {className: "dim", textContent: t}))));
function numbers(s) {
  const out = [];
  for (const m of s.modes) {
    const mine = s.guns.filter(g => g.mode === m.mode), shots = mine.filter(g => counted(g.weapon)), sum = k => shots.reduce((a, g) => a + g[k], 0), online = m.mode === "online";
    out.push(el("h2", {textContent: online ? "Online" : "Story"}), box([["kills", n(m.kills)], ["deaths", n(m.deaths)], ["kills per death", (m.kills / Math.max(1, m.deaths)).toFixed(2)], ["accuracy", part(sum("hits"), sum("shots")) || "-"], ["headshots", n(sum("heads"))], ["played", long(m.seconds)],
      ...(online ? [["matches", n(m.matches)], ["won", n(m.wins)], ["lost", n(m.losses)], ["draws", n(m.draws)], ["left early", n(m.left_early)], ["most kills in a match", n(m.best_kills)], ["blood samples", n(m.extractions)], ["codes cracked", n(m.cracks)], ["sabotages", n(m.sabotages)]] : [])]));
    if (mine.length) out.push(guns(mine));
  }
  if (!s.modes.length) out.push(el("h2", {textContent: "Statistics"}), el("p", {className: "dim", textContent: "Nothing yet. They come from game version 0.1.18 on, while signed in."}));
  if (s.odd) out.push(el("p", {className: "say bad", textContent: s.odd + (s.odd === 1 ? " report" : " reports") + " claimed more than is possible. The extra wasn't counted."}));
  out.push(el("h2", {textContent: "Achievements: " + s.goals.filter(g => g.at).length + " of " + s.goals.length}), grid(["Name", "How", "Progress", "Earned"], s.goals.map(g => el("tr", {}, cells([g.name, g.about, n(g.now) + " of " + n(g.goal), g.at ? when(g.at) : ""])))));
  return out;
}
async function stats() {
  const out = el("div"), pick = (key, label, list) => {
    const s = el("select", {"aria-label": label, on: {change: () => { rank[key] = s.value; rank.skip = 0; safe(); }}}, list.map(([v, t]) => el("option", {value: v, textContent: t})));
    s.value = rank[key];
    return s;
  };
  let turn = 0;
  const load = async () => {
    const mine = ++turn, d = await call("admin_stats", {p_mode: rank.mode, p_sort: rank.sort, p_skip: rank.skip});
    if (mine !== turn) return;
    const go = by => { rank.skip = Math.max(0, rank.skip + by); safe(); }, story = rank.mode === "story";
    if (!d.total) return out.replaceChildren(el("p", {className: "dim", textContent: "Nothing yet. Statistics come from game version 0.1.18 on, while signed in."}));
    out.replaceChildren(box([["players", n(d.total)], ["kills", n(d.sums.kills)], ["deaths", n(d.sums.deaths)], ["played", long(d.sums.seconds)]]), el("h2", {textContent: "Players"}),
      grid(["", "Name", "Kills", "Deaths", "K/D", "Accuracy", "Headshots", ...(story ? [] : ["Won", "Lost", "Matches"]), "Played", "Achievements"], d.players.map(p => el("tr", {}, cells([p.place, link(p.name, p.code), n(p.kills), n(p.deaths), (p.kills / Math.max(1, p.deaths)).toFixed(2), p.accuracy === null ? "" : p.accuracy + "%", n(p.heads),
        ...(story ? [] : [n(p.wins), n(p.losses), n(p.matches)]), long(p.seconds), p.goals + " of " + d.goals])))),
      el("div", {className: "row"}, rank.skip > 0 && el("button", {textContent: "Previous", on: {click: () => go(-50)}}), rank.skip + 50 < d.total && el("button", {textContent: "Next", on: {click: () => go(50)}})),
      el("h2", {textContent: "Weapons"}), guns(d.guns));
  };
  const safe = () => load().catch(e => out.replaceChildren(el("p", {className: "say bad", textContent: e.message})));
  const row = el("div", {className: "row"}, pick("mode", "Mode", [["online", "Online"], ["story", "Story"], ["both", "Both"]]), pick("sort", "Order", [["kills", "Most kills"], ["kd", "Best K/D"], ["wins", "Most wins"], ["accuracy", "Best accuracy (100 shots or more)"], ["heads", "Most headshots"], ["matches", "Most matches"], ["seconds", "Most time played"], ["goals", "Most achievements"]]));
  await load();
  return [el("h1", {textContent: "Statistics"}), row, out];
}
async function team() {
  const list = await call("admin_team");
  const spot = el("div");
  const table = el("div", {className: "scroll"}, el("table", {}, el("tr", {}, ["Name", "Email", "Friend code", "Role", "May", ""].map(t => el("th", {textContent: t}))),
    list.map(p => el("tr", {}, el("td", {textContent: p.name}), el("td", {textContent: p.email || ""}), el("td", {}, el("code", {textContent: p.code})), el("td", {textContent: ROLE[p.role] + (p.disabled ? " (off)" : "")}),
      el("td", {textContent: p.role === "owner" ? "Everything" : p.may.map(m => MAY[m]).join(", ") || "Only the overview"}),
      el("td", {}, p.role !== "owner" && el("button", {textContent: "Edit", on: {click: () => edit(spot, p)}}))))));
  return [el("h1", {textContent: "Team"}), table, el("p", {}, el("button", {className: "main", textContent: "Add someone", on: {click: () => edit(spot, null)}})), spot];
}
function edit(spot, p) {
  const note = el("p", {className: "say", role: "status"});
  const code = el("input", {value: p ? p.code : "", disabled: !!p, maxLength: 12, placeholder: "8 characters"});
  const role = el("select", {}, Object.keys(PRESET).map(r => el("option", {value: r, textContent: ROLE[r]})));
  role.value = p ? p.role : "viewer";
  const boxes = Object.entries(MAY).map(([id, text]) => el("label", {}, el("input", {type: "checkbox", value: id, checked: (p ? p.may : PRESET.viewer).includes(id)}), text));
  role.addEventListener("change", () => boxes.forEach(b => b.firstChild.checked = PRESET[role.value].includes(b.firstChild.value)));
  const off = el("input", {type: "checkbox", checked: !!p && p.disabled});
  const run = async (what, body) => {
    try {
      const why = await call(what, body);
      if (!why) return draw();
      say(note, why === "none" ? "No player has that friend code." : why === "owner" ? "An owner can't be changed here." : "That didn't work.", "bad");
    } catch (e) { say(note, e.message, "bad"); }
  };
  let sure = false;
  spot.replaceChildren(el("form", {className: "edit", on: {submit: e => { e.preventDefault(); run("admin_team_set", {p_code: code.value, p_role: role.value, p_may: boxes.map(b => b.firstChild).filter(b => b.checked).map(b => b.value), p_disabled: off.checked}); }}},
    el("div", {className: "row"}, el("label", {}, "Friend code", code), el("label", {}, "Role", role)),
    el("fieldset", {}, el("legend", {textContent: "What they may do"}), boxes),
    el("fieldset", {}, el("label", {}, off, "Switched off (keeps their settings, no access)")), note,
    el("div", {className: "row"}, el("button", {className: "main", textContent: "Save"}), el("button", {type: "button", textContent: "Cancel", on: {click: () => spot.replaceChildren()}}),
      p && el("button", {type: "button", className: "bad", textContent: "Remove from the team", on: {click: e => { if (sure) return run("admin_team_remove", {p_code: p.code}); sure = true; e.target.textContent = "Sure? Press again to remove"; }}}))));
  (p ? role : code).focus();
}
async function log() {
  const body = el("tbody"), more = el("button", {textContent: "Older", hidden: true, on: {click: () => add().catch(e => { more.textContent = e.message; })}});
  let last = null;
  const add = async () => {
    const rows = await call("admin_log", {p_before: last});
    rows.forEach(r => body.append(el("tr", {}, [when(r.at), r.name, r.action, r.target, r.detail].map(t => el("td", {textContent: t})))));
    if (rows.length) last = rows[rows.length - 1].id;
    more.hidden = rows.length < 50;
    return rows.length;
  };
  const n = await add();
  return [el("h1", {textContent: "Log"}), n ? el("div", {className: "scroll"}, el("table", {}, el("thead", {}, el("tr", {}, ["When", "Who", "What", "Player", "Details"].map(t => el("th", {textContent: t})))), body)) : el("p", {className: "dim", textContent: "Nothing yet. Every change the team makes shows here."}), more];
}

// ---- start
async function start() {
  const q = new URLSearchParams(location.search);
  if (q.has("code") || q.has("error")) {
    history.replaceState(null, "", location.pathname);
    const verifier = sessionStorage.getItem("verifier");
    sessionStorage.removeItem("verifier");
    try { if (!q.has("code") || !verifier) throw 0; keep(await post("/auth/v1/token?grant_type=pkce", {auth_code: q.get("code"), code_verifier: verifier})); }
    catch (e) { return login("Google sign in didn't work. Try again."); }
  }
  if (!session) return login();
  try { me = await call("admin_me"); }
  catch (e) { if (session) app.replaceChildren(el("div", {className: "login"}, el("p", {className: "say bad", textContent: e.message}), el("button", {textContent: "Try again", on: {click: start}}), el("button", {textContent: "Sign out", on: {click: signOut}}))); return; }
  if (!me.role) { await signOut(); return login("This account isn't on the admin team."); }
  page = "overview"; who = ""; Object.assign(filter, {show: "all", find: "", skip: 0});
  draw();
}
start();
