"use strict";
const MAY = {players: "See players", ban: "Ban and unban", rename: "Rename players", coins: "Give and take coins",
  rooms: "See live rooms", rooms_edit: "Create and close rooms", stats: "See statistics", log: "See the log"};
const PRESET = {admin: Object.keys(MAY), moderator: ["players", "ban", "rename", "rooms", "stats"], viewer: ["players", "rooms", "stats"]};
const ROLE = {owner: "Owner", admin: "Admin", moderator: "Moderator", viewer: "Viewer"};
const app = document.getElementById("app");
let session = null, me = null, page = "overview", ticket = 0;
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
  overview: {title: "Overview", show: () => true, draw: overview},
  team: {title: "Team", show: () => can("team"), draw: team},
  log: {title: "Log", show: () => can("log"), draw: log},
};
function draw() {
  const main = el("main", {}, el("p", {className: "dim", textContent: "Loading..."}));
  app.replaceChildren(el("header", {}, el("b", {textContent: "Bloodprint admin"}),
    el("nav", {}, Object.entries(PAGES).filter(([, p]) => p.show()).map(([id, p]) => {
      const b = el("button", {textContent: p.title, on: {click: () => { page = id; draw(); }}});
      if (id === page) b.setAttribute("aria-current", "page");
      return b;
    })),
    el("span", {className: "dim", textContent: me.name + " · " + ROLE[me.role]}), el("button", {textContent: "Sign out", on: {click: signOut}})), main);
  const mine = ++ticket;
  PAGES[page].draw().then(kids => { if (mine === ticket) main.replaceChildren(...kids); })
    .catch(e => { if (mine === ticket) main.replaceChildren(el("p", {className: "say bad", textContent: e.message}), el("button", {textContent: "Try again", on: {click: draw}})); });
}
async function overview() {
  const c = await call("admin_overview");
  const group = (title, list) => [el("h2", {textContent: title}), el("div", {className: "numbers"}, list.map(([k, t]) => el("div", {}, el("strong", {textContent: Number(c[k]).toLocaleString()}), el("span", {className: "dim", textContent: t}))))];
  return [el("h1", {textContent: "Overview"}),
    ...group("Right now", [["playing_now", "playing"], ["in_story_now", "in Story"], ["online_now", "in online matches"]]),
    ...group("Players", [["players_today", "today"], ["players_last_7_days", "last 7 days"], ["players_total", "computers, all time"], ["accounts", "accounts"], ["played_story", "ever played Story"], ["played_online", "ever played online"]])];
}
async function team() {
  const list = await call("admin_team");
  const spot = el("div");
  const table = el("div", {className: "scroll"}, el("table", {}, el("tr", {}, ["Name", "Friend code", "Role", "May", ""].map(t => el("th", {textContent: t}))),
    list.map(p => el("tr", {}, el("td", {textContent: p.name}), el("td", {}, el("code", {textContent: p.code})), el("td", {textContent: ROLE[p.role] + (p.disabled ? " (off)" : "")}),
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
  page = "overview";
  draw();
}
start();
