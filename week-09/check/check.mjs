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
import { fileURLToPath } from "node:url";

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
const COUNT = `document.getElementById('count').textContent`;
const PLUS_READY = `!document.getElementById('plus-btn').disabled`;
const CLICK_PLUS = `(document.getElementById('plus-btn').click(), true)`;
const has = (expr, text) => `(${expr}).includes(${JSON.stringify(text)})`;
const countIs = (n) => `${COUNT} === ${JSON.stringify(String(n))}`;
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

  await step("② 두 사람이 별명을 넣고 들어감", async () => {
    await a.evaluate(join2(code, "가람"));
    await a.waitFor(has(PEOPLE, "가람 (나)들어와 있음"), "A 가 자기를 봄");
    await b.evaluate(join2(code.toLowerCase(), "나래"));
    await b.waitFor(has(PEOPLE, "나래 (나)들어와 있음"), "B 가 자기를 봄");
  });

  await step("③ 서로 들어와 있는 것으로 보임", async () => {
    await a.waitFor(has(PEOPLE, "나래들어와 있음"), "A 가 B 를 봄");
    await b.waitFor(has(PEOPLE, "가람들어와 있음"), "B 가 A 를 봄");
  });

  await step("채팅은 없음", async () => {
    const chat = await a.evaluate(`!!document.querySelector('#messages, #send-form, #text-input')`);
    if (chat) throw new Error("채팅 칸이 남아 있음");
  });

  await step("새 방은 두 화면 모두 큰 숫자 0 과 +1 단추", async () => {
    await a.waitFor(countIs(0) + " && " + PLUS_READY, "A 0");
    await b.waitFor(countIs(0) + " && " + PLUS_READY, "B 0");
  });

  await step("A 가 +1 → 두 화면 모두 1", async () => {
    await a.evaluate(CLICK_PLUS);
    const t = Date.now();
    await b.waitFor(countIs(1), "B 가 1 을 봄", 5000);
    await a.waitFor(countIs(1), "A 가 1 을 봄", 5000);
    console.log(`        B 화면에 뜨기까지 ${Date.now() - t}ms`);
  });

  await step("B 가 +1 → 두 화면 모두 2", async () => {
    await b.evaluate(CLICK_PLUS);
    await a.waitFor(countIs(2), "A 가 2 를 봄", 5000);
    await b.waitFor(countIs(2), "B 가 2 를 봄", 5000);
  });

  await step("누른 순간 화면이 먼저 바뀌지 않음 (서버가 받아 준 값만)", async () => {
    // 누르고 곧바로(서버 답을 받기 전) 숫자를 읽는다
    const right = await a.evaluate(`(() => { document.getElementById('plus-btn').click(); return ${COUNT}; })()`);
    if (right !== "2") throw new Error(`누르자마자 ${right} 로 바뀜`);
    await a.waitFor(countIs(3), "A 가 3 을 봄", 5000);
    await b.waitFor(countIs(3), "B 가 3 을 봄", 5000);
  });

  await step("두 사람이 같은 순간 5번씩 눌러도 하나도 안 빠지고 13", async () => {
    const tap5 = `(async () => { for (let i = 0; i < 5; i++) document.getElementById('plus-btn').click(); return true; })()`;
    await Promise.all([a.evaluate(tap5), b.evaluate(tap5)]);
    await a.waitFor(countIs(13), "A 가 13 을 봄", 10000);
    await b.waitFor(countIs(13), "B 가 13 을 봄", 10000);
    await sleep(800);
    const [ca, cb] = [await a.evaluate(COUNT), await b.evaluate(COUNT)];
    if (ca !== "13" || cb !== "13") throw new Error(`A ${ca} · B ${cb}`);
  });

  await step("새로 고침해도 같은 방, 같은 숫자 (로그인 다시 안 함)", async () => {
    await b.goto(URL_);
    await b.waitFor(has(PEOPLE, "나래 (나)들어와 있음"), "B 가 방으로 돌아옴");
    await b.waitFor(countIs(13), "B 가 13 을 봄");
  });

  await step("B 가 나가면 A 화면에 나가 있음", async () => {
    await b.goto("about:blank");
    await a.waitFor(has(PEOPLE, "나래나가 있음"), "A 가 B 나가 있음을 봄", 5000);
  });

  await step("오류 글이 남아 있지 않음", async () => {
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
