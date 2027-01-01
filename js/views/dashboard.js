import { h, keep, text, icon, run, fmt } from "../ui.js";
import { S, MODES, SRC, device, isOnline, now, select, sendCommands, setMode, commandStatus, mainChannel, tankState, troubles, synced, panelBlock } from "../store.js";
import * as M from "../model.js";
import { createScene, createPot } from "../scene.js";
import { chartSet, toRows } from "../charts.js";
import { emptyGarden } from "./devices.js";

const MODE_ICON = { auto: "leaf", manual: "monitor", panel: "hand", off: "stop" };
const VALVE_EXTRA = 3;                 // วินาทีที่วาล์วเปิดต่อหลังปั๊มหยุด
const DAY = ["อา.", "จ.", "อ.", "พ.", "พฤ.", "ศ.", "ส."];

/** เวลาถัดไปของเงื่อนไขแบบตั้งเวลา */
export function nextRun(rules, t) {
  let best = null;
  for (const [, r] of M.entries(rules)) {
    if (!r.on || r.t == null || !r.days) continue;
    for (let d = 0; d < 8; d++) {
      const x = new Date(t); x.setDate(x.getDate() + d); x.setHours(0, r.t, 0, 0);
      if (+x > t && (r.days >> x.getDay()) & 1) { if (!best || +x < best) best = +x; break; }
    }
  }
  return best;
}
const nextLabel = (t, n) => {
  const diff = Math.round((new Date(t).setHours(0, 0, 0, 0) - new Date(n).setHours(0, 0, 0, 0)) / 864e5);
  return `${diff === 0 ? "วันนี้" : diff === 1 ? "พรุ่งนี้" : DAY[new Date(t).getDay()]} ${fmt.time(t)}`;
};
const left = (s) => (s > 180 ? M.duration(Math.ceil(s / 60) * 60) : `${s} วินาที`);

export function dashboard() {
  const scene = createScene();
  const picker = h("select", { id: "device-pick", "aria-label": "เลือกอุปกรณ์", onchange: (e) => select(e.target.value) });
  const single = h("h1"), place = h("p", { class: "place" }), online = h("span", { class: "online" });
  const heroName = h("span"), heroNum = h("strong", { class: "hero-num" }), heroNote = h("p", { class: "soil-note" });
  const foreign = h("div"), potBox = h("div", { class: "pots" });

  let asked = null, sec = +(localStorage.getItem("vp-sec") || 20);
  const modeBtns = Object.entries(MODES).map(([k, m]) => h("button", {
    type: "button", role: "radio", class: "mode", "data-k": k, onclick: (e) => {
      const no = k === "panel" && device() && panelBlock(device());
      asked = no ? S.current : null;               // กดโหมดที่ยังใช้ไม่ได้ = บอกเหตุผลแทน
      if (no) return update();
      run(e.currentTarget, () => setMode(S.current, k));
    },
  }, icon(MODE_ICON[k], 24), h("b", {}, m.name)));
  const modeHint = h("p", { class: "hint" }), modeWhy = h("div", { role: "status" }), outBox = h("div", { class: "outs" });
  const panel = h("section", { class: "panel", "aria-label": "แผงควบคุม" },
    h("h2", {}, "ให้ระบบทำงานแบบไหน"),
    h("div", { class: "modes", role: "radiogroup", "aria-label": "โหมดการทำงาน" }, modeBtns), modeHint, modeWhy, outBox);

  const facts = h("dl", { class: "facts" }), alertBox = h("div", { class: "alerts" }), chartBox = h("div");
  const main = h("div", {},
    h("section", { class: "hero" }, h("div", { class: "wrap hero-grid" },
      h("div", { class: "stage" }, foreign, h("div", { class: "stage-head" }, h("div", {}, single, picker, place), online),
        h("div", { class: "stage-pic" }, scene.el, h("div", { class: "soil" }, heroName, heroNum, heroNote)), potBox),
      panel)),
    h("section", { class: "factband" }, h("div", { class: "wrap" }, alertBox, facts)),
    h("section", { class: "wrap band" }, h("div", { class: "sec-head" }, h("h2", {}, "24 ชั่วโมงที่ผ่านมา"), h("a", { href: "#/history" }, "ดูย้อนหลัง 7 วัน")), chartBox));
  const el = h("div");

  let hist = null, off = null, watched = null, drawn = "", charts = null, chartKey = "", rows = [], go = null, picked = new Set(), pots = [];
  function watchHist(id) {
    if (watched === id) return;
    off?.(); watched = id; hist = null; drawn = "";
    off = id ? S.be.watch(`history/${id}`, (v) => { hist = v || {}; drawn = ""; update(); }, () => {}) : null;
  }

  /** แผง OUTPUT: ติ๊กว่าจะเปิดอะไรบ้าง เลือกเวลา แล้วกดปุ่มใหญ่ครั้งเดียว อุปกรณ์ที่ไม่ใช่น้ำมีสวิตช์เปิดค้างแยกให้ */
  function buildOutputs(d) {
    const outs = M.entries(d.setup.out), water = outs.filter(([, x]) => M.isWater(x.type));
    rows = []; go = null;
    if (!outs.length) return h("p", { class: "muted" }, "อุปกรณ์นี้ยังไม่มี OUTPUT ", h("a", { href: `#/setup/${S.current}` }, "เพิ่มอุปกรณ์ที่ต้องการสั่งงาน"));
    const key = "vp-pick-" + S.current, had = localStorage.getItem(key);
    // มีอุปกรณ์น้ำตัวเดียวเลือกให้เลย ถ้ามีหลายตัวให้ผู้ใช้เลือกเอง แล้วจำไว้ครั้งต่อไป
    picked = new Set((had != null ? had.split(",") : water.length === 1 ? [water[0][0]] : []).filter((k) => d.setup.out[k]));
    const kids = water.length ? [h("h2", {}, "เลือกอุปกรณ์ที่จะเปิด")] : [];
    for (const [id, x] of outs) {
      const lid = `out-${id}`, note = h("small", { role: "status" }), info = [icon(M.OUT_TYPES[x.type].icon, 24), h("span", {}, h("b", { id: lid }, x.name), note)];
      const box = water.length ? h("input", { type: "checkbox", checked: picked.has(id), "aria-labelledby": lid, onchange: () => { if (box.checked) picked.add(id); else picked.delete(id); localStorage.setItem(key, [...picked].join()); update(); } }) : null;
      const btn = M.isWater(x.type) ? null : h("button", { type: "button", role: "switch", class: "switch", "aria-label": `เปิด${x.name}ค้างไว้`, onclick: (e) => { const on = !!device()?.state?.o?.[id]?.on; run(e.currentTarget, () => sendCommands(S.current, [[id]], !on)).then(update); } }, h("i"));
      rows.push({ id, x, box, btn, note });
      kids.push(h("div", { class: "outrow" }, h(box ? "label" : "div", { class: "outpick" }, box, info), btn));
    }
    if (!water.length) return kids;
    const chips = [10, 20, 30, 60, 120].map((n) => h("button", { type: "button", class: "chip", "data-n": n, onclick: () => { sec = n; localStorage.setItem("vp-sec", n); update(); } }, n < 60 ? `${n} วิ` : `${n / 60} นาที`));
    const btn = h("button", { type: "button", class: "water", onclick: (e) => { const p = plan(device()); run(e.currentTarget, () => (p.live.length ? sendCommands(S.current, p.live.map((k) => [k]), false) : sendCommands(S.current, p.start, true))).then(update); } }), note = h("p", { class: "cmd", role: "status" });
    go = { btn, note, chips };
    kids.push(h("h2", {}, "นานเท่าไร"), h("div", { class: "chips", role: "group", "aria-label": "ระยะเวลาที่เปิด" }, chips), btn, note);
    return kids;
  }
  /** ปุ่มใหญ่จะทำอะไร: live = ช่องที่กำลังเปิดและต้องหยุด, start = [[ช่อง, วินาที]] ที่จะเปิด */
  function plan(d) {
    const out = d.setup.out, st = (isOnline(d) && d.state?.o) || {}, pick = [...picked].filter((k) => out[k]), is = (t) => pick.some((k) => out[k].type === t);
    const live = Object.keys(out).filter((k) => st[k]?.on && (M.isWater(out[k].type) || (picked.has(k) && st[k].src === "manual" && st[k].left != null)));
    // ปั๊มต้องหยุดก่อนวาล์วปิด ไม่อย่างนั้นปั๊มจะดันน้ำใส่วาล์วที่ปิดแล้ว
    const start = pick.filter((k) => !st[k]?.on).map((k) => [k, out[k].type === "valve" && is("pump") ? sec + VALVE_EXTRA : sec]);
    return { live, start, pick, pump: is("pump"), valve: is("valve"), left: Math.max(0, ...live.map((k) => st[k].left ?? 0)) };
  }
  function paintOutputs(d, on) {
    const mode = d.control.mode, off = !on ? "ต้องรอให้ ESP32 ออนไลน์ก่อนจึงสั่งได้" : mode === "off" ? "เปลี่ยนจากโหมดหยุดทั้งหมดก่อนจึงสั่งได้" : mode === "panel" ? "ตอนนี้ให้เปิดที่หน้าตู้ ถ้าจะเปิดจากที่นี่ให้เลือก “สั่งจาก Dashboard”" : "";
    const p = go && plan(d), busy = !!p?.live.length, sent = [];
    for (const r of rows) {
      const st = on ? d.state?.o?.[r.id] : null, live = !!st?.on;
      let cs = commandStatus(S.current, r.id);
      if ((cs?.result === "started" && !live) || (off && cs?.state === "ok")) cs = null;
      if (cs) sent.push([r, cs]);
      if (r.box) r.box.disabled = busy;
      if (r.btn) { r.btn.disabled = (!live && !!off) || cs?.state === "waiting"; r.btn.setAttribute("aria-checked", live); }
      text(r.note, cs && cs.state !== "ok" ? cs.text : live ? `เปิดอยู่ · ${SRC[st.src] || ""}${st.left != null ? ` · เหลือ ${left(st.left)}` : ""}` : on ? "ปิดอยู่" : "ไม่ทราบสถานะ ESP32 ออฟไลน์");
    }
    if (!go) return;
    const wait = sent.some(([, c]) => c.state === "waiting"), bad = sent.find(([, c]) => c.state === "bad" || c.state === "timeout");
    const water = p.pump || p.valve || !p.pick.length;
    const blocked = busy ? "" : off || (!p.pick.length ? "เลือกอุปกรณ์ด้านบนอย่างน้อยหนึ่งอย่างก่อน" : p.pump && tankState(d) === false ? "เติมน้ำในถังก่อนจึงสั่งได้" : !p.start.length ? "อุปกรณ์ที่เลือกเปิดอยู่แล้ว" : "");
    const dry = !busy && p.pump && !p.valve && rows.some((r) => r.x.type === "valve");
    go.chips.forEach((c) => { c.setAttribute("aria-pressed", +c.dataset.n === sec); c.disabled = busy; });
    go.btn.disabled = !!blocked || wait;
    go.btn.classList.toggle("stopping", busy);
    keep(go.btn, [busy, p.left, water], () => (busy ? [icon("stop", 26), `หยุด · เหลือ ${left(p.left)}`] : [icon(water ? "drop" : "plug", 26), water ? "รดน้ำเลย" : "เปิดเลย"]));
    const [cls, msg] = wait ? ["waiting", "ส่งคำสั่งแล้ว กำลังรอ ESP32 ยืนยัน"] : bad ? ["bad", `${bad[0].x.name}: ${bad[1].text}`] : blocked ? ["bad", blocked]
      : dry ? ["bad", "ยังไม่ได้เลือกวาล์ว ถ้าน้ำจากปั๊มต้องผ่านวาล์ว ให้เลือกวาล์วด้วย"]
        : ["", !busy && p.pump && p.valve ? `ปั๊มหยุดเองเมื่อครบเวลา แล้ววาล์วปิดตามใน ${VALVE_EXTRA} วินาที` : "หยุดเองเมื่อครบเวลา"];
    go.note.className = "cmd " + cls;
    text(go.note, msg);
  }

  function update() {
    const d = device();
    if (!d) {
      watchHist(null);
      if (S.ids === null || (S.current && S.ids.includes(S.current))) return keep(el, "load", () => h("p", { class: "loading" }, "กำลังโหลดข้อมูลสวน"));
      return keep(el, "empty", () => emptyGarden());
    }
    watchHist(S.current);
    keep(el, "main", () => main);
    const st = d.state || {}, v = st.v || {}, mode = d.control.mode, on = isOnline(d), t = now(), never = !st.lastSeen;
    const mine = S.ids?.includes(S.current), chs = M.channels(d.setup), hero = mainChannel(d), tank = tankState(d);

    keep(foreign, mine ? 0 : S.current, () => mine ? [] : h("p", { class: "foreign" }, icon("shield"), "กำลังดูอุปกรณ์ของสมาชิกในฐานะแอดมิน ", h("a", { href: "#/admin/devices" }, "กลับหลังบ้าน")));
    const many = mine && S.ids.length > 1;
    single.hidden = many; picker.hidden = !many;
    text(single, d.meta.name);
    if (many) { keep(picker, S.ids.map((i) => [i, S.devices[i]?.meta.name]), () => S.ids.map((i) => h("option", { value: i }, S.devices[i]?.meta.name || i))); if (picker.value !== S.current) picker.value = S.current; }
    text(place, [d.meta.plant, d.meta.place].filter(Boolean).join(" · "));
    online.className = "online " + (on ? "yes" : "no");
    text(online, on ? "ESP32 ออนไลน์" : never ? "รอ ESP32 เชื่อมต่อครั้งแรก" : `ออฟไลน์ · ${fmt.ago(t - st.lastSeen)}`);

    // เส้นอ้างอิงจากเงื่อนไขข้อแรกที่ใช้เซนเซอร์นั้น
    const ruleOf = (id) => (mode === "auto" ? M.entries(d.setup.rules).map(([, r]) => r).find((r) => r.on && r.t == null && r.c0?.in === id && r.c0.op !== "is") : null);
    const dryOf = (c) => { const r = c.type === "soil" && ruleOf(c.id); return r && r.c0.op === "lt" ? r.c0.v : null; };
    const isSoil = hero?.type === "soil", val = hero ? v[hero.id] : null;
    const running = (types) => on && M.entries(d.setup.out).some(([k, x]) => types.includes(x.type) && st.o?.[k]?.on);
    scene.update({ soil: isSoil ? val : 55, tankOk: tank, pump: running(["pump", "valve"]), light: running(["light"]), online: on, dry: hero ? dryOf(hero) : null });
    text(heroName, hero?.name || "ยังไม่มีเซนเซอร์");
    text(heroNum, hero ? M.showValue(hero, val) : "–");
    heroNum.classList.toggle("words", !!hero?.words);
    const noteOf = (x, dry) => (x == null ? "ยังไม่มีค่าจากเซนเซอร์" : (on ? "" : "ค่าล่าสุดก่อนออฟไลน์ ") + (dry != null ? (x < dry ? "ดินแห้ง ถึงเวลารดน้ำ" : "ความชื้นพอดี") : ""));
    text(heroNote, hero ? noteOf(val, dryOf(hero)) : "เพิ่ม INPUT ในหน้าอุปกรณ์");

    // เซนเซอร์ดินตัวที่ 2 เป็นต้นไป มีกระถางของตัวเอง
    const more = chs.filter((c) => c.type === "soil" && c.id !== hero?.id);
    keep(potBox, [S.current, more.map((c) => [c.id, c.name])], () => {
      pots = more.map((c) => ({ id: c.id, pot: createPot(), num: h("strong"), note: h("p", { class: "soil-note" }), at: h("small") }));
      return pots.map((p, i) => h("div", { class: "potrow" }, p.pot.el, h("div", {}, h("span", {}, more[i].name), p.num, p.note, p.at)));
    });
    more.forEach((c, i) => {
      const x = v[c.id] ?? null, dry = dryOf(c), p = pots[i];
      p.pot.update({ soil: x, dry, online: on });
      text(p.num, M.showValue(c, x));
      text(p.note, noteOf(x, dry));
      text(p.at, dry != null ? `รดเมื่อต่ำกว่า ${dry}%` : "");
    });

    const noPanel = panelBlock(d);
    for (const b of modeBtns) { b.setAttribute("aria-checked", b.dataset.k === mode); if (b.dataset.k === "panel") b.classList.toggle("dim", !!noPanel && mode !== "panel"); }
    keep(modeWhy, [S.current, noPanel, noPanel && (mode === "panel" || asked === S.current)], () => !noPanel || (mode !== "panel" && asked !== S.current) ? [] : h("p", { class: "alert" }, icon("hand"), h("span", {},
      noPanel === "button" ? "ตู้นี้ยังไม่ได้ตั้งปุ่ม ถ้าตู้มีปุ่มจริง " : "โปรแกรมในบอร์ดยังเป็นรุ่นเก่า ไม่รู้จักปุ่มหน้าตู้ ", h("a", { href: `#/setup/${S.current}` }, noPanel === "button" ? "เพิ่ม INPUT สวิตช์หรือปุ่ม" : "เสียบ USB แล้วอัปโหลดอีกครั้ง"))));
    const pending = st.mode !== mode || !synced(d);
    text(modeHint, !never && pending ? (on ? "บันทึกแล้ว กำลังรอ ESP32 รับค่าใหม่" : "บันทึกแล้ว ESP32 จะรับค่าใหม่เมื่อกลับมาออนไลน์") : MODES[mode].hint);
    keep(outBox, [S.current, d.setup.out], () => buildOutputs(d));
    paintOutputs(d, on);

    const active = M.entries(d.setup.rules).filter(([, r]) => r.on).length, nx = mode === "auto" ? nextRun(d.setup.rules, t) : null;
    const list = chs.filter((c) => c.id !== hero?.id && c.type !== "soil").map((c) => [c.name, M.showValue(c, v[c.id])]);
    if (M.entries(d.setup.out).some(([, x]) => M.isWater(x.type))) list.push(["ให้น้ำล่าสุด", st.lastWater ? fmt.ago(t - st.lastWater) : "ยังไม่เคย"]);
    list.push(["เงื่อนไข", mode === "auto" ? (active ? `ใช้อยู่ ${active} ข้อ` : "ยังไม่ได้ตั้ง") : "พักไว้"]);
    if (nx) list.push(["ตั้งเวลารอบถัดไป", nextLabel(nx, t)]);
    keep(facts, list, () => list.map(([a, b]) => h("div", {}, h("dt", {}, a), h("dd", {}, b))));
    const al = troubles(d);
    keep(alertBox, [al, never, S.current], () => [never ? h("p", { class: "alert" }, icon("usb"), h("span", {}, "ESP32 ตัวนี้ยังไม่เคยเชื่อมต่อ ", h("a", { href: `#/setup/${S.current}` }, "เสียบ USB แล้วอัปโหลด"))) : null, al.map((a) => h("p", { class: "alert" }, icon("warn"), a))]);

    const ck = JSON.stringify([S.current, chs]);
    if (ck !== chartKey) { chartKey = ck; charts?.destroy(); charts = chartSet(chs); chartBox.replaceChildren(charts.el); drawn = ""; }
    const stamp = [S.current, hist && Object.keys(hist).length, Math.floor(t / 6e5), mode, d.control.rev].join();
    if (hist && stamp !== drawn) {
      drawn = stamp;
      const r = [t - 864e5, t];
      charts.set(toRows(hist, r[0]), r, (c) => { const u = ruleOf(c.id); return u ? [{ v: u.c0.v, label: "เริ่มที่", below: u.c0.op === "lt" }, ...(u.end != null ? [{ v: u.end, label: "หยุดที่", below: u.c0.op === "gt" }] : [])] : []; });
    }
  }
  return { el, update, destroy() { off?.(); charts?.destroy(); } };
}
