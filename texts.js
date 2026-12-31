"use strict";
// The Game texts page: pictures of every page of the game; a click on a text changes it in every copy of the game.
// slides/pages.json (made from the game itself) says which texts there are and where they are on the pictures.
const view = {group: "", slide: "", find: "", text: null, more: 60};
let book = null;

async function gameTexts() {
  if (!book) {
    const r = await fetch("slides/pages.json", {cache: "no-cache"});
    if (!r.ok) throw new Error("The pictures of the game couldn't be loaded.");
    book = await r.json();
  }
  const now = new Map();
  for (const t of (await call("game_texts")).texts) now.set(t.was, t.now);
  const root = el("div");
  const ALL = "All texts", CHANGED = "Changed";
  const groups = [...new Set(book.slides.map(s => s.group)), ALL, CHANGED];
  if (!groups.includes(view.group)) view.group = groups[0];

  const field = el("input", {type: "search", placeholder: "Find a text", value: view.find, "aria-label": "Find a text"});
  field.addEventListener("input", () => { view.find = field.value; view.text = null; view.more = 60; paint(); });
  const tabs = el("div", {className: "row tabs"}), body = el("div");
  root.append(tabs, body);

  const shown = i => now.has(book.texts[i].was) ? now.get(book.texts[i].was) : null;
  const pick = i => { view.text = i; paint(); const box = body.querySelector("textarea"); if (box) box.focus({preventScroll: true}); };

  function paint() {
    const find = view.find.trim().toLowerCase();
    tabs.replaceChildren(...groups.map(g => {
      const b = el("button", {textContent: g === CHANGED ? CHANGED + " (" + now.size + ")" : g, on: {click: () => { view.group = g; view.slide = ""; view.find = field.value = ""; view.text = null; view.more = 60; paint(); }}});
      if (!find && g === view.group) b.setAttribute("aria-current", "page");
      return b;
    }));
    if (find || view.group === ALL || view.group === CHANGED) list(find); else slides();
  }

  // ---- a picture of the game with its texts on it
  function slides() {
    const mine = book.slides.filter(s => s.group === view.group);
    const at = mine.find(s => s.id === view.slide) || mine[0];
    view.slide = at.id;
    const strip = el("div", {className: "strip"}, mine.map(s => {
      const b = el("button", {title: s.title, on: {click: () => { view.slide = s.id; view.text = null; paint(); }}}, el("img", {src: "slides/" + s.id + ".jpg", alt: "", loading: "lazy", width: 160, height: 90}), el("span", {textContent: s.title}));
      if (s === at) b.setAttribute("aria-current", "true");
      return b;
    }));
    const stage = el("div", {className: "stage"}, el("img", {src: "slides/" + at.id + ".jpg", alt: at.title, width: 1280, height: 720}));
    for (const [i, x, y, w, h] of at.boxes) {
      const t = book.texts[i], to = shown(i);
      const b = el("button", {title: to === null ? t.was : to, "aria-label": "Change: " + (to === null ? t.was : to), on: {click: () => pick(i)}});
      b.style.left = x + "%"; b.style.top = y + "%"; b.style.width = w + "%"; b.style.height = h + "%";
      if (to !== null) { b.className = "changed"; b.append(el("span", {textContent: to || "(nothing)"})); }
      if (view.text === i) b.setAttribute("aria-current", "true");
      stage.append(b);
    }
    const place = mine.indexOf(at);
    const step = d => { view.slide = mine[(place + d + mine.length) % mine.length].id; view.text = null; paint(); };
    body.replaceChildren(el("div", {className: "row slidehead"}, el("h2", {textContent: at.title}), el("button", {textContent: "Previous", on: {click: () => step(-1)}}), el("button", {textContent: "Next", on: {click: () => step(1)}})),
      stage, view.text === null ? el("p", {className: "dim", textContent: "Click a text on the picture to change it."}) : editor(view.text), strip);
    const on = strip.querySelector("[aria-current]");
    if (on) strip.scrollLeft = on.offsetLeft - strip.offsetLeft - 200;
  }

  // ---- every text, also the ones on no picture
  function list(find) {
    let all = book.texts.map((t, i) => i);
    if (!find && view.group === CHANGED) all = all.filter(i => shown(i) !== null);
    if (find) all = all.filter(i => (book.texts[i].was + "\n" + (book.texts[i].eg || "") + "\n" + (shown(i) || "")).toLowerCase().includes(find));
    const known = new Set(book.texts.map(t => t.was));
    const old = !find && view.group === CHANGED ? [...now.keys()].filter(w => !known.has(w)) : []; // the game doesn't say these any more
    const rows = [];
    let last = "";
    for (const i of all.slice(0, view.more)) {
      const t = book.texts[i], to = shown(i);
      if (t.where !== last) { last = t.where; rows.push(el("h2", {textContent: last})); }
      const b = el("button", {className: "text", on: {click: () => pick(i)}}, el("span", {textContent: t.was}), to !== null && el("span", {className: "state on", textContent: to || "(nothing)"}));
      rows.push(b);
      if (view.text === i) rows.push(editor(i));
    }
    for (const w of old) rows.push(el("div", {className: "row"}, el("span", {textContent: w}), el("button", {textContent: "Forget this change", on: {click: async () => { await call("admin_text_save", {p_was: w, p_now: null, p_reset: true}); now.delete(w); paint(); }}})));
    if (all.length > view.more) rows.push(el("button", {textContent: "Show more (" + (all.length - view.more) + " left)", on: {click: () => { view.more += 100; paint(); }}}));
    if (!rows.length) rows.push(el("p", {className: "dim", textContent: find ? "No text like that." : "Nothing is changed yet."}));
    body.replaceChildren(...rows);
  }

  function editor(i) {
    const t = book.texts[i], to = shown(i), parts = t.was.match(/\{\d\}/g) || [];
    const box = el("textarea", {value: to === null ? t.was : to, maxLength: 1200, rows: Math.min(8, Math.max(2, t.was.split("\n").length + (t.was.length > 90 ? 2 : 0))), dir: "auto", "aria-label": "The new text"});
    const note = el("p", {className: "say", role: "status"});
    const send = async (text, reset) => {
      const extra = (text.match(/\{\d\}/g) || []).filter(p => !parts.includes(p));
      if (extra.length) return say(note, extra[0] + " isn't in the game's own text, so it can't be filled in.", "bad");
      save.disabled = back.disabled = true;
      try {
        const why = await call("admin_text_save", {p_was: t.was, p_now: text, p_reset: reset});
        if (why) return say(note, why === "long" ? "That is too long." : why === "full" ? "Too many texts are changed. Put some back first." : "That didn't work.", "bad");
        if (reset || text === t.was) now.delete(t.was); else now.set(t.was, text);
        paint();
        const done = body.querySelector("[data-asking] .say");
        if (done) say(done, reset || text === t.was ? "Back to the game's own text." : "Saved. Players see it the next time their main menu opens.", "good");
      } catch (e) { say(note, e.message, "bad"); }
      finally { save.disabled = false; back.disabled = to === null; }
    };
    const save = el("button", {className: "main", textContent: "Save", on: {click: () => send(box.value, false)}});
    const back = el("button", {textContent: "Put the game's own text back", disabled: to === null, on: {click: () => send(t.was, true)}});
    box.addEventListener("keydown", e => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) save.click(); });
    return el("div", {className: "edit", "data-asking": ""}, el("div", {className: "dim", textContent: "The game's own text"}), el("p", {className: "was", textContent: t.was}),
      parts.length > 0 && el("p", {className: "dim", textContent: "Keep " + parts.join(", ") + ": the game fills in what changes there" + (t.eg && t.eg !== t.was ? ", as in: " + t.eg : "") + "."}),
      box, el("div", {className: "row"}, save, back, note));
  }

  paint();
  return [el("h1", {textContent: "Game texts"}), el("p", {className: "dim", textContent: "Pick a page of the game and click any text on it to change it. All players get it, no new version needed."}), el("div", {className: "row"}, field), root];
}
