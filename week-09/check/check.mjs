// week-09 게임 확인 도구. 따로 설치할 것 없음 (Node 22 이상, 크롬 또는 엣지).
// 창 없는 크롬 두 개(= 두 사람)를 띄워 진짜 데이터베이스로 시험한다.
//   node week-09/check/check.mjs                 → 이 컴퓨터에서 week-09 를 띄워 시험
//   node week-09/check/check.mjs <Pages 주소>    → 배포된 주소로 시험
//
// 이번 주 규칙: 새로 로그인하지 않고, 시험용 브라우저 두 개를 계속 다시 쓴다.
// → 브라우저 기록을 check/profiles/A, check/profiles/B 에 남겨 두고 매번 그대로 다시 연다.
//   그래서 익명 계정(uid)이 시험할 때마다 같다. (이 폴더는 GitHub 에 올리지 않는다)
import { spawn } from "node:child_process";
import { mkdirSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join, dirname, extname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..");
const PROFILES = join(HERE, "profiles");
const CHROME_PATHS = [
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
];
// 시험할 때마다 주소가 같아야 브라우저가 저장해 둔 로그인을 다시 쓴다 (저장은 주소마다 따로).
const PORT = 8909;

// ---------- 작은 서버 ----------
function startServer() {
  const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".json": "application/json" };
  return new Promise((ok, bad) => {
    const server = createServer((req, res) => {
      let p = decodeURIComponent(new URL(req.url, "http://x").pathname);
      if (p.endsWith("/")) p += "index.html";
      const file = join(ROOT, p);
      if (!file.startsWith(ROOT) || file.startsWith(PROFILES) || !existsSync(file)) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { "content-type": types[extname(file)] || "application/octet-stream" });
      res.end(readFileSync(file));
    });
    server.on("error", bad);
    server.listen(PORT, "127.0.0.1", () => ok(server));
  });
}

// ---------- 크롬 조종 (시험용 브라우저 하나) ----------
async function launchBrowser(who) {
  const exe = CHROME_PATHS.find(existsSync);
  if (!exe) throw new Error("크롬이나 엣지를 찾지 못했어요.");
  const profile = join(PROFILES, who);
  mkdirSync(profile, { recursive: true });
  const port = 9300 + Math.floor(Math.random() * 600);
  const proc = spawn(exe, [
    "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
    `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, "about:blank",
  ], { stdio: "ignore" });
  const http = (path, method = "GET") => fetch(`http://127.0.0.1:${port}${path}`, { method }).then((r) => r.json());
  for (let i = 0; i < 50; i++) {
    await sleep(200);
    try { await http("/json/version"); break; } catch {}
  }

  async function attach(target) {
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((ok, bad) => { ws.onopen = ok; ws.onerror = bad; });
    let id = 0;
    const waiting = new Map();
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.id && waiting.has(m.id)) {
        const { ok, bad } = waiting.get(m.id);
        waiting.delete(m.id);
        m.error ? bad(new Error(m.error.message)) : ok(m.result);
      }
    };
    const send = (method, params = {}) => new Promise((ok, bad) => {
      const n = ++id;
      waiting.set(n, { ok, bad });
      ws.send(JSON.stringify({ id: n, method, params }));
    });
    const evaluate = async (expr) => {
      const r = await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || "스크립트 오류");
      return r.result.value;
    };
    return {
      evaluate,
      goto: (url) => send("Page.navigate", { url }),
      // 화면 사진 (SHOT=폴더 를 주고 돌리면 그 폴더에 저장)
      async shot(name) {
        if (!process.env.SHOT) return;
        await send("Emulation.setDeviceMetricsOverride", { width: 900, height: 1250, deviceScaleFactor: 1, mobile: false });
        const r = await send("Page.captureScreenshot", { format: "png" });
        writeFileSync(join(process.env.SHOT, name), Buffer.from(r.data, "base64"));
      },
      async waitFor(expr, what, ms = 15000) {
        const end = Date.now() + ms;
        let last;
        while (Date.now() < end) {
          try { last = await evaluate(expr); if (last) return last; } catch {}
          await sleep(150);
        }
        throw new Error(`기다려도 안 됨: ${what}`);
      },
    };
  }

  const first = (await http("/json/list")).find((t) => t.type === "page");
  return {
    tab: () => attach(first),
    close: () => { proc.kill(); }, // 브라우저 기록(로그인)은 지우지 않는다
  };
}

// ---------- 화면 읽기 ----------
const PEOPLE = `[...document.querySelectorAll('#people li')].map(li => li.textContent).join(' | ')`;
const ERROR = `(() => { const e = document.getElementById('error'); return e.classList.contains('hidden') ? '' : e.textContent; })()`;
const CONNECTED = `document.getElementById('status').textContent === '서버에 연결됨'`;
const BOARD = `document.getElementById('board').dataset.board`;
const STATUS_IS = (st) => `document.getElementById('board').dataset.status === ${JSON.stringify(st)}`;
const MESSAGE = `document.getElementById('message').textContent`;
const SCORE = `document.getElementById('score').textContent.replace(/\\s+/g, '')`;
const AGAIN = `document.getElementById('again-status').textContent`;
const CLICK_TOP = (col) => `(document.querySelectorAll('#board .cell')[${col}].click(), true)`;
// 꺼진 칸 단추를 억지로 켜고 누른다 (화면을 속여도 규칙이 막는지 보려고)
const FORCE_CLICK = (col) => `(() => { const c = document.querySelectorAll('#board .cell')[${col}]; c.disabled = false; c.click(); return true; })()`;
const has = (expr, text) => `(${expr}).includes(${JSON.stringify(text)})`;
const join2 = (code, name) => `(() => {
  document.getElementById('code-input').value = ${JSON.stringify(code)};
  document.getElementById('name-input').value = ${JSON.stringify(name)};
  document.getElementById('join-form').requestSubmit(); return true; })()`;
// Firebase 가 브라우저에 저장해 둔 익명 계정 uid 를 읽는다 (로그인을 다시 했는지 보려고)
const STORED_UID = `new Promise((ok) => {
  const r = indexedDB.open('firebaseLocalStorageDb');
  r.onerror = () => ok(null);
  r.onsuccess = () => {
    try {
      const q = r.result.transaction('firebaseLocalStorage').objectStore('firebaseLocalStorage').getAll();
      q.onsuccess = () => { const u = q.result.find((x) => x.fbase_key.startsWith('firebase:authUser:')); ok(u ? u.value.uid : null); };
      q.onerror = () => ok(null);
    } catch { ok(null); }
  };
})`;

// ---------- 시험 ----------
const server = process.argv[2] ? null : await startServer();
const URL_ = process.argv[2] ? process.argv[2].replace(/\/?$/, "/") : `http://127.0.0.1:${PORT}/`;
console.log("시험 주소:", URL_);

let pass = 0, fail = 0;
async function step(name, fn) {
  const t = Date.now();
  try { await fn(); pass++; console.log(`  통과  ${name} (${Date.now() - t}ms)`); }
  catch (e) { fail++; console.log(`  실패  ${name} → ${e.message}`); }
}

// ---------- 규칙 시험 (game.js, 브라우저 없이) ----------
// 세 번째 사람(구경)은 시험용 브라우저가 두 개뿐이라 여기서 가짜 uid 로 시험한다.
const G = await import(pathToFileURL(join(ROOT, "game.js")).href);
const put = (b, i, v) => b.slice(0, i) + v + b.slice(i + 1);
function rule(name, fn) {
  try { fn(); pass++; console.log(`  통과  [규칙] ${name}`); }
  catch (e) { fail++; console.log(`  실패  [규칙] ${name} → ${e.message}`); }
}
const must = (ok, msg) => { if (!ok) throw new Error(msg); };
let st = null;
rule("첫 사람은 빨강, 아직 시작 안 함", () => {
  st = G.claimSeat(null, "u1", "가람").next;
  must(st.seats.p1.uid === "u1" && st.status === "waiting", JSON.stringify(st));
});
rule("둘째 사람은 노랑, 들어오면 시작 (빨강 먼저)", () => {
  st = G.claimSeat(st, "u2", "나래").next;
  must(st.seats.p2.uid === "u2" && st.status === "playing" && st.turn === "p1", JSON.stringify(st));
});
rule("세 번째 사람은 자리가 없어 구경 (state 그대로)", () => {
  const r = G.claimSeat(st, "u3", "다온");
  must(r.next === null && r.why === "full", JSON.stringify(r));
  must(G.seatOf(G.clean(st), "u3") === null, "구경꾼에게 자리가 생김");
});
rule("같은 사람이 다시 들어와도 자리 그대로", () => {
  must(G.claimSeat(st, "u1", "가람").next === null, "자리가 바뀜");
});
rule("구경꾼·차례 아닌 사람은 못 둠", () => {
  must(G.drop(st, "u3", 0).next === null, "구경꾼이 둠");
  must(G.drop(st, "u2", 0).next === null, "나래가 가람 차례에 둠");
});
rule("꽉 찬 줄에는 못 둠", () => {
  let s2 = { ...st, board: "1212121" + "0".repeat(35) };
  for (let r = 0; r < 6; r++) s2.board = put(s2.board, r * 7, r % 2 ? "1" : "2");
  must(G.drop(s2, "u1", 0).next === null, "꽉 찬 줄에 둠");
});
for (const [name, cells] of [
  ["가로", [35, 36, 37, 38]], ["세로", [14, 21, 28, 35]],
  ["대각선 ↘", [14, 22, 30, 38]], ["대각선 ↙", [17, 23, 29, 35]],
]) {
  rule(`${name} 넷 이으면 이김`, () => {
    let b = G.EMPTY_BOARD;
    for (const i of cells) b = put(b, i, "1");
    const line = G.findLine(b, cells[3]);
    must(line && cells.every((i) => line.includes(i)), JSON.stringify(line));
  });
}
rule("셋만 이으면 안 이김", () => {
  let b = G.EMPTY_BOARD;
  for (const i of [35, 36, 37]) b = put(b, i, "1");
  must(G.findLine(b, 37) === null, "셋인데 이김");
});
rule("판이 꽉 차고 아무도 못 이으면 비김", () => {
  // 넷이 이어지지 않게 채운 판에서 마지막 한 칸(0번)만 비워 둔다
  const rows = ["1122112", "2211221", "1122112", "2211221", "1122112", "2211221"];
  let b = rows.join("");
  const last = b[0];
  b = "0" + b.slice(1);
  const seat = last === "1" ? "p1" : "p2";
  const s2 = { ...st, board: b, turn: seat };
  const r = G.drop(s2, seat === "p1" ? "u1" : "u2", 0);
  must(r.next && r.next.status === "over" && r.next.winner === "draw" && r.next.score.draw === 1, JSON.stringify(r));
});
rule("한 판 더: 둘 다 눌러야 새 판, 먼저 두는 사람이 바뀜, 점수는 남음", () => {
  const over = { ...st, status: "over", winner: "p1", line: [35, 36, 37, 38], score: { p1: 1, p2: 0, draw: 0 } };
  const one = G.playAgain(over, "u1").next;
  must(one.status === "over" && one.again.p1 === true, "한 사람만 눌렀는데 바뀜");
  must(G.playAgain(one, "u1").next === null, "같은 사람이 두 번 누름");
  must(G.playAgain(one, "u3").next === null, "구경꾼이 누름");
  const two = G.playAgain(one, "u2").next;
  must(two.status === "playing" && two.turn === "p2" && two.board === G.EMPTY_BOARD && two.score.p1 === 1 && two.round === 2,
    JSON.stringify(two));
});
rule("친구가 나가면 멈춤: 멈춘 동안은 아무도 못 둠", () => {
  const p = G.pauseFor(st, "u1", "p2", 1000).next;
  must(p.pause.seat === "p2" && p.pause.since === 1000 && p.status === "playing", JSON.stringify(p));
  must(G.drop(p, "u1", 0).next === null, "멈췄는데 둠");
  must(G.pauseFor(st, "u3", "p2", 1000).next === null, "구경꾼이 멈춤");
  must(G.pauseFor(st, "u1", "p1", 1000).next === null, "나 자신을 나갔다고 함");
});
rule("20초 안에 돌아오면 이어서 (판·차례 그대로)", () => {
  const p = G.pauseFor(st, "u1", "p2", 1000).next;
  must(G.forfeit(p, "u1", 1000 + G.WAIT_MS - 1).next === null, "20초 전에 끝남");
  const r = G.resume(p, "p2").next;
  must(!r.pause && r.status === "playing" && r.board === st.board && r.turn === st.turn, JSON.stringify(r));
});
rule("20초가 지나면 남은 사람이 이김 (점수 +1), 나간 사람은 못 끝냄", () => {
  const p = G.pauseFor(st, "u1", "p2", 1000).next;
  must(G.forfeit(p, "u2", 1000 + G.WAIT_MS).next === null, "나간 사람이 끝냄");
  const f = G.forfeit(p, "u1", 1000 + G.WAIT_MS).next;
  must(f.status === "over" && f.winner === "p1" && f.reason === "left" && f.score.p1 === st.score.p1 + 1 && !f.pause, JSON.stringify(f));
  must(G.resume(f, "p2").next === null, "끝난 뒤에 이어짐");
  const again = G.playAgain(G.playAgain(f, "u1").next, "u2").next;
  must(again.status === "playing" && !again.reason, "한 판 더 뒤에 '나가서 끝남' 이 남음");
});

// 두 화면에 같은 글이 보이는지
async function sameOnBoth(text) {
  await a.waitFor(has(MESSAGE, text), `A 에 '${text}'`, 8000);
  await b.waitFor(has(MESSAGE, text), `B 에 '${text}'`, 8000);
}

// 지난번 시험 때의 uid (있으면 이번에도 같아야 한다)
const UID_FILE = join(PROFILES, "uids.json");
const before = existsSync(UID_FILE) ? JSON.parse(readFileSync(UID_FILE, "utf8")) : {};

const A = await launchBrowser("A");   // 시험용 브라우저 A (가람)
const B = await launchBrowser("B");   // 시험용 브라우저 B (나래)
let a, b, code;
try {
  a = await A.tab();
  b = await B.tab();
  await a.goto(URL_);
  await b.goto(URL_);

  await step("두 브라우저가 서버에 연결됨", async () => {
    await a.waitFor(CONNECTED, "A 연결");
    await b.waitFor(CONNECTED, "B 연결");
  });

  await step("새로 로그인하지 않고 지난번 계정을 그대로 씀", async () => {
    const now = { A: await a.waitFor(STORED_UID, "A uid"), B: await b.waitFor(STORED_UID, "B uid") };
    console.log(`        A uid ${now.A.slice(0, 6)}… · B uid ${now.B.slice(0, 6)}…`);
    if (now.A === now.B) throw new Error("두 브라우저가 같은 계정임");
    if (!before.A) {
      console.log("        (처음 시험이라 비교할 uid 없음 → 이번 uid 를 저장)");
      writeFileSync(UID_FILE, JSON.stringify(now, null, 2));
      return;
    }
    if (before.A !== now.A || before.B !== now.B) throw new Error("uid 가 지난번과 다름 (새로 로그인함)");
  });

  await step("없는 방 코드면 오류 글이 보임", async () => {
    await b.evaluate(join2("ZZZ9", "나래"));
    await b.waitFor(has(ERROR, "없어요"), "오류 글");
  });

  await step("① 방 만들기 → 코드 네 글자", async () => {
    await a.evaluate(`document.getElementById('create-btn').click(), true`);
    code = await a.waitFor(`document.getElementById('new-code-text').textContent`, "방 코드");
    if (!/^[A-Z0-9]{4}$/.test(code)) throw new Error(`코드 모양이 이상함: ${code}`);
    console.log("        방 코드:", code);
  });

  // 시험용 브라우저는 지난번 방을 기억하고 있어서, 열자마자 그 방으로 돌아가 있을 수 있다.
  // → "새 방 코드" 가 제목에 뜬 뒤에야 들어간 것으로 본다.
  const inRoom = (c) => `document.getElementById('room-title').textContent.includes(${JSON.stringify(`방 ${c} `)})`;

  await step("② 두 사람이 별명을 넣고 들어감", async () => {
    await a.evaluate(join2(code, "가람"));
    await a.waitFor(inRoom(code), "A 가 새 방에 들어감");
    await a.waitFor(has(PEOPLE, "가람 (나)들어와 있음"), "A 가 자기를 봄");
    // 먼저 들어온 사람이 빨강 자리를 잡을 때까지 기다린 뒤 둘째가 들어온다 (실제로도 몇 초 차이가 남)
    await a.waitFor(`document.getElementById('role').textContent.includes('빨강')`, "A 가 빨강 자리를 잡음");
    await a.waitFor(STATUS_IS("waiting") + " && " + has(MESSAGE, "기다리는 중"), "A 가 상대를 기다림");
    await b.evaluate(join2(code.toLowerCase(), "나래"));
    await b.waitFor(inRoom(code), "B 가 새 방에 들어감");
    await b.waitFor(has(PEOPLE, "나래 (나)들어와 있음"), "B 가 자기를 봄");
  });

  await step("③ 서로 들어와 있는 것으로 보임", async () => {
    await a.waitFor(has(PEOPLE, "나래들어와 있음"), "A 가 B 를 봄");
    await b.waitFor(has(PEOPLE, "가람들어와 있음"), "B 가 A 를 봄");
  });

  await step("채팅·+1 단추는 없음", async () => {
    const old = await a.evaluate(`!!document.querySelector('#messages, #send-form, #text-input, #plus-btn')`);
    if (old) throw new Error("채팅 칸이나 +1 단추가 남아 있음");
  });

  await step("둘이 모이면 저절로 시작: 판 42칸, 두 화면 모두 가람(빨강) 차례", async () => {
    await a.waitFor(STATUS_IS("playing"), "A 시작", 8000);
    await b.waitFor(STATUS_IS("playing"), "B 시작", 8000);
    const n = await a.evaluate(`document.querySelectorAll('#board .cell').length`);
    if (n !== 42) throw new Error(`칸이 ${n}개`);
    await sameOnBoth("가람 차례 (빨강)");
    if (!(await a.evaluate(`document.getElementById('sub').textContent.includes('내 차례')`))) throw new Error("A 에 '내 차례' 안내가 없음");
    if (!(await b.evaluate(`[...document.querySelectorAll('#board .cell')].every(c => c.disabled)`))) throw new Error("B 판이 눌림");
  });

  await step("차례가 아닌 사람은 못 둠 (단추를 억지로 켜고 눌러도 서버가 그만둠)", async () => {
    const before = await a.evaluate(BOARD);
    await b.evaluate(FORCE_CLICK(3));
    await b.waitFor(has(ERROR, "상대 차례"), "B 오류 글");
    await sleep(600);
    const after = await a.evaluate(BOARD);
    if (after !== before) throw new Error(`판이 바뀜: ${before} → ${after} · A: ${await a.evaluate(MESSAGE)} · B: ${await b.evaluate(MESSAGE)} / ${await b.evaluate(ERROR)}`);
  });

  await step("돌은 맨 아래로 떨어지고, 두면 차례가 바뀜 (두 화면 같은 판)", async () => {
    await a.evaluate(CLICK_TOP(0)); // 맨 위 칸을 눌러도
    await a.waitFor(`${BOARD}[35] === '1'`, "A 화면 맨 아래 빨강");
    await b.waitFor(`${BOARD}[35] === '1'`, "B 화면 맨 아래 빨강");
    await sameOnBoth("나래 차례 (노랑)");
  });

  await step("누른 순간 화면이 먼저 바뀌지 않음 (서버가 받아 준 값만)", async () => {
    const right = await b.evaluate(`(() => { document.querySelectorAll('#board .cell')[1].click(); return ${BOARD}[36]; })()`);
    if (right !== "0") throw new Error("누르자마자 돌이 그려짐");
    await a.waitFor(`${BOARD}[36] === '2'`, "A 가 노랑을 봄");
    await b.waitFor(`${BOARD}[36] === '2'`, "B 가 노랑을 봄");
  });

  await step("가람이 세로로 넷 이음 → 두 화면 모두 '가람 이겼어요', 점수 1 : 0, 이은 칸 4개 표시", async () => {
    // 지금: 가람 0줄, 나래 1줄. 가람 0,0,0 / 나래 1,1 → 가람 0줄에 넷
    for (const [who, col] of [[a, 0], [b, 1], [a, 0], [b, 1], [a, 0]]) {
      const n = (await who.evaluate(BOARD)).replace(/0/g, "").length;
      await who.waitFor(`!document.querySelectorAll('#board .cell')[0].disabled`, "내 차례가 옴");
      await who.evaluate(CLICK_TOP(col));
      await a.waitFor(`${BOARD}.replace(/0/g, '').length === ${n + 1}`, "A 판 반영");
      await b.waitFor(`${BOARD}.replace(/0/g, '').length === ${n + 1}`, "B 판 반영");
    }
    await a.waitFor(STATUS_IS("over"), "A 끝남");
    await b.waitFor(STATUS_IS("over"), "B 끝남");
    await sameOnBoth("가람 이겼어요");
    for (const t of [a, b]) {
      const sc = await t.evaluate(SCORE);
      if (!sc.includes("가람1:0나래")) throw new Error(`점수가 이상함: ${sc}`);
      const w = await t.evaluate(`document.querySelectorAll('#board .cell.win').length`);
      if (w !== 4) throw new Error(`이은 칸 표시가 ${w}개`);
    }
    if ((await a.evaluate(BOARD)) !== (await b.evaluate(BOARD))) throw new Error("두 화면의 판이 다름");
  });

  await step("이기면 두 화면에 같은 색종이가 날림", async () => {
    const CONF = `(document.getElementById('confetti') ? document.body.dataset.confetti : '')`;
    const ca = await a.waitFor(CONF, "A 색종이", 3000);
    const cb = await b.waitFor(CONF, "B 색종이", 3000);
    console.log(`        색종이 표시 A ${ca} · B ${cb}`);
    if (ca !== cb) throw new Error("두 화면의 색종이가 다름");
    // 같은 시각(시작 1.2초 뒤)에 조각들이 같은 자리인지: 두 화면에서 직접 계산해 견준다
    const AT = `import('./confetti.js').then((c) => JSON.stringify(c.makePieces(document.body.dataset.confettiSeed, document.body.dataset.confettiWinner).map((p) => c.placeAt(p, 1.2))))`;
    const [pa, pb] = [await a.evaluate(AT), await b.evaluate(AT)];
    if (pa !== pb) throw new Error("같은 시각의 색종이 자리가 다름");
    await a.shot("w09-confetti-A.png");
    await b.shot("w09-confetti-B.png");
    await a.waitFor(`!document.getElementById('confetti')`, "A 색종이가 끝남", 8000);
    await a.shot("w09-win-A.png");
    await b.shot("w09-win-B.png");
  });

  await step("끝나면 더 둘 수 없음", async () => {
    const before = await a.evaluate(BOARD);
    await b.evaluate(FORCE_CLICK(5));
    await b.waitFor(has(ERROR, "끝났어요"), "B 오류 글");
    await sleep(500);
    if ((await a.evaluate(BOARD)) !== before) throw new Error("판이 바뀜");
  });

  await step("한 판 더: 한 사람만 누르면 그대로, 둘 다 누르면 새 판 (이번엔 나래 먼저)", async () => {
    await a.evaluate(`(document.getElementById('again-btn').click(), true)`);
    await b.waitFor(has(AGAIN, "가람 ✓ 눌렀음") + " && " + has(AGAIN, "나래 기다리는 중"), "B 가 A 눌렀음을 봄");
    await sleep(500);
    if (!(await a.evaluate(STATUS_IS("over")))) throw new Error("한 사람만 눌렀는데 새로 시작함");
    await b.evaluate(`(document.getElementById('again-btn').click(), true)`);
    await a.waitFor(STATUS_IS("playing") + ` && ${BOARD} === '${"0".repeat(42)}'`, "A 새 판");
    await b.waitFor(STATUS_IS("playing") + ` && ${BOARD} === '${"0".repeat(42)}'`, "B 새 판");
    await sameOnBoth("나래 차례 (노랑)");
    for (const t of [a, b]) {
      const sc = await t.evaluate(SCORE);
      if (!sc.includes("가람1:0나래") || !sc.includes("2번째판")) throw new Error(`점수가 이상함: ${sc}`);
    }
  });

  await step("두 사람이 같은 순간 눌러도 차례인 사람 돌 하나만 들어감", async () => {
    await Promise.all([a.evaluate(FORCE_CLICK(2)), b.evaluate(FORCE_CLICK(4))]);
    await sleep(1200);
    const ba = await a.evaluate(BOARD), bb = await b.evaluate(BOARD);
    if (ba !== bb) throw new Error("두 화면의 판이 다름");
    if (ba.replace(/0/g, "") !== "2" || ba[39] !== "2") throw new Error(`판이 이상함: ${ba}`);
    await sameOnBoth("가람 차례 (빨강)");
    await a.waitFor(has(ERROR, "상대 차례"), "A 에 '상대 차례' 오류 글");
  });

  await step("차례가 된 가람이 두면 오류 글이 사라지고 두 화면 같은 판", async () => {
    await a.evaluate(CLICK_TOP(2));
    await a.waitFor(`${BOARD}[37] === '1'`, "A 판 반영");
    await b.waitFor(`${BOARD}[37] === '1'`, "B 판 반영");
    if (await a.evaluate(ERROR)) throw new Error("오류 글이 남음");
  });

  const PAUSE = `document.getElementById('board').dataset.pause`;
  const WAIT_SEC = `(document.getElementById('wait').classList.contains('hidden') ? -1 : parseInt(document.getElementById('wait-sec').textContent, 10))`;
  const HOME_SHOWN = `!document.getElementById('home-btn').classList.contains('hidden')`;

  await step("새로 고침해도 같은 방, 같은 판 (로그인 다시 안 함)", async () => {
    const want = await a.evaluate(BOARD);
    await b.goto(URL_);
    await b.waitFor(has(PEOPLE, "나래 (나)들어와 있음"), "B 가 방으로 돌아옴");
    await b.waitFor(`${BOARD} === '${want}'`, "B 판이 그대로");
    await b.waitFor(`document.getElementById('role').textContent.includes('노랑')`, "B 는 여전히 노랑");
    // 새로 고침이 길었으면 잠깐 멈췄다가 저절로 이어진다
    await a.waitFor(`${PAUSE} === '' && ${STATUS_IS("playing")}`, "A 이어서 하는 중");
    await b.waitFor(`${PAUSE} === '' && ${STATUS_IS("playing")}`, "B 이어서 하는 중");
  });

  await step("나래가 나가면 가람 화면: 게임 멈춤, 남은 시간이 20초부터 줄어듦", async () => {
    await b.goto("about:blank");
    const t = Date.now();
    await a.waitFor(has(PEOPLE, "나래나가 있음"), "A 가 B 나가 있음을 봄", 5000);
    await a.waitFor(`${PAUSE} === 'p2'`, "A 화면 멈춤", 6000);
    console.log(`        멈추기까지 ${Date.now() - t}ms`);
    if (!(await a.evaluate(has(MESSAGE, "게임 멈춤")))) throw new Error("멈춤 글이 없음");
    const s1 = await a.waitFor(`${WAIT_SEC} > 0 && ${WAIT_SEC}`, "남은 시간이 보임");
    await sleep(2100);
    const s2 = await a.evaluate(WAIT_SEC);
    console.log(`        남은 시간 ${s1}초 → 2초 뒤 ${s2}초`);
    await a.shot("w09-pause-A.png");
    if (!(s1 <= 20 && s1 >= 16 && s2 <= s1 - 2 && s2 >= s1 - 3)) throw new Error(`남은 시간이 이상함: ${s1} → ${s2}`);
  });

  await step("멈춘 동안은 둘 수 없음", async () => {
    const before = await a.evaluate(BOARD);
    await a.evaluate(FORCE_CLICK(6));
    await a.waitFor(has(ERROR, "멈췄어요"), "A 오류 글");
    await sleep(400);
    if ((await a.evaluate(BOARD)) !== before) throw new Error("판이 바뀜");
  });

  await step("20초 안에 돌아오면 하던 데서 이어서 (판·차례 그대로)", async () => {
    const board = await a.evaluate(BOARD), turn = await a.evaluate(`document.getElementById('board').dataset.turn`);
    await b.goto(URL_);
    await b.waitFor(`${BOARD} === '${board}'`, "B 판 그대로");
    await a.waitFor(`${PAUSE} === '' && ${STATUS_IS("playing")}`, "A 멈춤 풀림");
    await b.waitFor(`${PAUSE} === '' && ${STATUS_IS("playing")}`, "B 멈춤 풀림");
    if ((await a.evaluate(`document.getElementById('board').dataset.turn`)) !== turn) throw new Error("차례가 바뀜");
    if (!(await a.evaluate(`document.getElementById('wait').classList.contains('hidden')`))) throw new Error("남은 시간이 그대로 보임");
    await sameOnBoth(turn === "p1" ? "가람 차례 (빨강)" : "나래 차례 (노랑)");
    // 차례인 사람이 이어서 둘 수 있음
    const [who, see, mark] = turn === "p1" ? [a, b, "1"] : [b, a, "2"];
    await who.evaluate(CLICK_TOP(6));
    await see.waitFor(`${BOARD}[41] === '${mark}'`, "상대가 이어서 둔 돌을 봄");
    await a.evaluate(`(document.getElementById('error').classList.add('hidden'), true)`); // 멈춤 때 본 오류 글은 지운다
  });

  await step("20초 지나도 안 돌아오면 가람이 이김 (점수 +1), '처음 화면으로' 단추", async () => {
    const before = await a.evaluate(SCORE);
    await b.goto("about:blank");
    const t = Date.now();
    await a.waitFor(STATUS_IS("over"), "A 끝남", 30000);
    const ms = Date.now() - t;
    console.log(`        끝나기까지 ${ms}ms`);
    if (ms < 19000) throw new Error(`20초 전에 끝남 (${ms}ms)`);
    if (!(await a.evaluate(has(MESSAGE, "가람 이겼어요")))) throw new Error("이긴 사람 글이 없음");
    if (!(await a.evaluate(has(`document.getElementById('sub').textContent`, "나래 님이 20초 안에 돌아오지 않았어요")))) throw new Error("까닭 글이 없음");
    const after = await a.evaluate(SCORE);
    console.log(`        점수 ${before} → ${after}`);
    if (!before.includes("가람1:0나래") || !after.includes("가람2:0나래")) throw new Error("점수가 이상함");
    if (!(await a.evaluate(HOME_SHOWN))) throw new Error("'처음 화면으로' 단추가 없음");
    await a.shot("w09-left-A.png");
    if (!(await a.evaluate(`document.getElementById('wait').classList.contains('hidden')`))) throw new Error("남은 시간이 그대로 보임");
  });

  await step("나래가 나중에 돌아와도 같은 결과가 보임", async () => {
    await b.goto(URL_);
    await b.waitFor(STATUS_IS("over") + " && " + has(MESSAGE, "가람 이겼어요"), "B 가 결과를 봄");
    await b.waitFor(has(SCORE, "가람2:0나래"), "B 점수");
    await b.waitFor(HOME_SHOWN, "B 에도 단추");
  });

  await step("'처음 화면으로' → 방 화면이 닫히고, 새로 고침해도 처음 화면", async () => {
    await a.evaluate(`(document.getElementById('home-btn').click(), true)`);
    await a.waitFor(`document.getElementById('game-card').classList.contains('hidden') && document.getElementById('people-card').classList.contains('hidden')`, "A 처음 화면");
    await b.waitFor(has(PEOPLE, "가람나가 있음"), "B 가 A 나감을 봄", 5000);
    await a.goto(URL_);
    await a.waitFor(CONNECTED, "A 다시 연결");
    await sleep(2500);
    if (!(await a.evaluate(`document.getElementById('game-card').classList.contains('hidden')`))) throw new Error("지난 방으로 다시 들어감");
  });

  await step("오류 글이 남아 있지 않음 (A)", async () => {
    const e1 = await a.evaluate(ERROR);
    if (e1) throw new Error("A 화면 오류: " + e1);
  });
} finally {
  A.close();
  B.close();
  server && server.close();
}

console.log(`\n결과: 통과 ${pass} · 실패 ${fail}`);
process.exit(fail ? 1 : 0);
