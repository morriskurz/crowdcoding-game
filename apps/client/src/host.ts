// Host page: owns the WebSocket (net.ts) and nothing else. The game runs in
// <iframe sandbox="allow-scripts"> (opaque origin) and talks to us only via postMessage.
// No overlay: status goes to the game page to draw, and to #banner (hidden) for scripts.
import "./host.css";
import { connect, sendInput } from "./net.js";
import { SendBudget, parseGameMessage, type HostMessage } from "./bridge.js";
import { isPlayerName, randomPlayerName } from "@tcg/shared";

const frame = document.getElementById("game") as HTMLIFrameElement;
const banner = document.getElementById("banner")!;
const archivedBadge = document.getElementById("archived")!;
let ready = false;
let status: HostMessage | null = null;
let seenVersion: string | null = null;
let draining = false;
const budget = new SendBudget(8, 8, performance.now());

// /            this week's game, room ?room= (default main)
// /<slug>      an older game: its own page /<slug>/game and its archive room <slug> (the Worker
//              only serves this page for known slugs; the server decides what is archived)
// ?room=main&env=preview|live&name=you&drain=60&spectate=1 (watch without a player: the stream
// overlay, or a player who pressed V; the game page's camera then follows the action)
const q = new URLSearchParams(location.search);
const slug = /^\/([a-z0-9][a-z0-9-]{0,39})\/?$/.exec(location.pathname)?.[1] ?? null;
const roomName = slug ?? ((q.get("room") ?? "main").replace(/[^a-z0-9-_]/gi, "").slice(0, 32) || "main");
frame.src = slug ? `/${slug}/game` : "/game";
let archived = false;
const env = q.get("env") === "live" ? "live" : "preview";
const spectate = q.has("spectate") && q.get("spectate") !== "0" && q.get("spectate") !== "false";
const NAME_KEY = "tcg-name";
const name = pickName();
const touch = matchMedia?.("(pointer: coarse)").matches ?? false;

// A generated name (the server accepts nothing else, see @tcg/shared names.ts), kept per browser.
function pickName(): string {
  const asked = q.get("name");
  if (isPlayerName(asked)) return asked;
  let saved: string | null = null;
  try { saved = localStorage.getItem(NAME_KEY); } catch { /* storage blocked */ }
  if (isPlayerName(saved)) return saved;
  const fresh = randomPlayerName();
  try { localStorage.setItem(NAME_KEY, fresh); } catch { /* storage blocked */ }
  return fresh;
}

// The first-minute bar: what this is, who you are, where the stream is. Not in the stream overlay's
// embed (it is framed), not for recorders (?bare=1 or a webdriver browser): the clips stay clean.
// A game directory that frames the page uses ?embed=1, so its visitors still find the stream.
function showIntro(): boolean {
  const bar = document.getElementById("intro");
  if (!bar || (window.top !== window && q.get("embed") !== "1") || q.get("bare") === "1" || navigator.webdriver) return false;
  bar.hidden = false;
  document.body.classList.add("with-intro");
  const me = document.getElementById("intro-me")!;
  me.textContent = spectate ? "watching" : `you are ${name}`;
  const reroll = document.getElementById("intro-reroll") as HTMLButtonElement;
  reroll.hidden = spectate;
  reroll.addEventListener("click", () => {
    try { localStorage.setItem(NAME_KEY, randomPlayerName()); } catch { /* storage blocked */ }
    q.delete("name");
    const qs = q.toString();
    location.replace(`${location.pathname}${qs ? `?${qs}` : ""}`);
  });
  return true;
}
const intro = showIntro();

// The sandboxed frame has an opaque origin, so "*" is the only possible target. Nothing we send
// is secret: snapshots are what every player receives anyway.
function post(m: HostMessage): void {
  if (ready) frame.contentWindow?.postMessage(m, "*");
}

// `text` goes to #banner for scripts (version, env, room); players see `shown` on the canvas.
function setStatus(text: string, shown = text): void {
  banner.textContent = text;
  status = { t: "status", text: shown, me: spectate ? null : ws.id ?? null, draining, spectator: spectate };
  post(status);
}

function showArchived(title: string, prototype = false): void {
  archived = true;
  document.getElementById("archived-title")!.textContent = title ? `: ${title}` : "";
  // A game vote prototype: one of the games chat can vote in as next week's game.
  if (prototype) {
    document.getElementById("archived-label")!.textContent = "Candidate";
    document.getElementById("archived-vote")!.hidden = false;
  }
  // Embedded in the stream overlay the badge stays away: the overlay labels the game itself.
  archivedBadge.hidden = window.top !== window;
}

const ws = connect(roomName, (snap) => {
  if (snap.archived === true && !archived) showArchived(typeof snap.game === "string" ? snap.game : "", snap.prototype === true);
  if (snap.draining === true && !draining) { draining = true; setStatus("draining — new build coming, finish run"); }
  post({ t: "snap", snap });
}, (hello) => {
  if (hello.t === "drain" || hello.draining === true) {
    draining = true;
    setStatus(`draining — new build ${hello.version ?? ""}, finish run`);
    return;
  }
  if (seenVersion && hello.version && seenVersion !== hello.version) {
    const secs = Number(q.get("drain") ?? "60");
    setStatus(`new build ${hello.version} — auto-join in ${secs}s`);
    setTimeout(() => location.reload(), secs * 1000);
  } else {
    draining = false;
    if (hello.archived === true) showArchived(String(hello.title ?? hello.game ?? ""), hello.prototype === true);
    const controls = spectate ? (touch ? "" : "V: play") : touch ? `you are ${name}` : `${intro ? "" : `you are ${name} · `}WASD/arrows: move · Space: action · V: watch`;
    setStatus(`${hello.prototype === true ? "prototype" : archived ? "archived" : "live"} ${hello.version ?? "?"} [${env}:${roomName}] — ${spectate ? "spectating · V play" : "WASD play · V watch"}`, controls);
    seenVersion = hello.version ?? seenVersion;
  }
}, { env, name, spectate });

addEventListener("message", (e) => {
  if (e.source !== frame.contentWindow) return; // only our game frame, never other windows
  const m = parseGameMessage(e.data);
  if (!m) return;
  if (m.t === "ready") {
    ready = true;
    if (status) post({ ...status, me: spectate ? null : ws.id ?? null } as HostMessage);
    return;
  }
  if (m.t === "mode") {
    if (m.spectate === spectate) return;
    if (m.spectate) q.set("spectate", "1"); else q.delete("spectate");
    const qs = q.toString();
    location.replace(`${location.pathname}${qs ? `?${qs}` : ""}`);
    return;
  }
  if (spectate) return; // no player: nothing to steer
  if (budget.take(performance.now())) sendInput(ws, m.dx, m.dy, m.action, m.seq);
});

// Keys pressed while the host (not the frame) has focus still reach the game.
for (const type of ["keydown", "keyup"] as const) {
  addEventListener(type, (e) => { if (!e.repeat) post({ t: "key", key: e.key.toLowerCase(), down: type === "keydown" }); });
}
frame.addEventListener("load", () => frame.focus());
