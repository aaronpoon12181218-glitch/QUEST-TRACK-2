// week-08 채팅방 확인 도구. 따로 설치할 것 없음 (Node 22 이상, 크롬 또는 엣지).
// 창 없는 크롬 두 개(= 두 사람)를 띄워 진짜 데이터베이스로 시험한다.
//   node week-08/check/check.mjs                 → 이 컴퓨터에서 week-08 을 띄워 시험
//   node week-08/check/check.mjs <Pages 주소>    → 배포된 주소로 시험
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, existsSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, dirname, extname } from "node:path";
import { fileURLToPath } from "node:url";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const CHROME_PATHS = [
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
];

// ---------- 작은 서버 ----------
function startServer() {
  const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".json": "application/json" };
  return new Promise((ok) => {
    const server = createServer((req, res) => {
      let p = decodeURIComponent(new URL(req.url, "http://x").pathname);
      if (p.endsWith("/")) p += "index.html";
      const file = join(ROOT, p);
      if (!file.startsWith(ROOT) || !existsSync(file)) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { "content-type": types[extname(file)] || "application/octet-stream" });
      res.end(readFileSync(file));
    });
    server.listen(0, "127.0.0.1", () => ok(server));
  });
}

// ---------- 크롬 조종 ----------
async function launchBrowser() {
  const exe = CHROME_PATHS.find(existsSync);
  if (!exe) throw new Error("크롬이나 엣지를 찾지 못했어요.");
  const profile = mkdtempSync(join(tmpdir(), "week08-check-"));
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
      close: async () => {
        await fetch(`http://127.0.0.1:${port}/json/close/${target.id}`); // 답은 글자라 JSON 으로 읽지 않는다
        ws.close();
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
    firstTab: () => attach(first),
    newTab: async (url) => attach(await http(`/json/new?${encodeURI(url)}`, "PUT")),
    close: () => { proc.kill(); sleep(500).then(() => { try { rmSync(profile, { recursive: true, force: true }); } catch {} }); },
  };
}

// ---------- 화면 읽기 ----------
const PEOPLE = `[...document.querySelectorAll('#people li')].map(li => li.textContent).join(' | ')`;
const MESSAGES = `[...document.querySelectorAll('#messages .msg')].map(m => m.textContent).join(' | ')`;
const ERROR = `(() => { const e = document.getElementById('error'); return e.classList.contains('hidden') ? '' : e.textContent; })()`;
const CONNECTED = `document.getElementById('status').textContent === '서버에 연결됨'`;
const has = (expr, text) => `(${expr}).includes(${JSON.stringify(text)})`;
const join2 = (code, name) => `(() => {
  document.getElementById('code-input').value = ${JSON.stringify(code)};
  document.getElementById('name-input').value = ${JSON.stringify(name)};
  document.getElementById('join-form').requestSubmit(); return true; })()`;
const POLL = `(document.getElementById('poll-view').classList.contains('hidden') ? '' : document.getElementById('poll-view').innerText.replace(/\\s+/g, ''))`;
const WINNER = `(document.getElementById('poll-winner').classList.contains('hidden') ? '' : document.getElementById('poll-winner').textContent)`;
const CLOSE_SHOWN = `!document.getElementById('close-btn').classList.contains('hidden')`;
const clickOpt = (i) => `(document.querySelectorAll('#poll-options .opt')[${i}].click(), true)`;
const openPoll = (q, opts) => `(() => {
  document.getElementById('poll-question').value = ${JSON.stringify(q)};
  const ins = document.querySelectorAll('.poll-opt');
  ins.forEach((el, i) => { el.value = ${JSON.stringify(opts)}[i] || ''; });
  document.getElementById('poll-form').requestSubmit(); return true; })()`;
const say = (text) => `(() => {
  document.getElementById('text-input').value = ${JSON.stringify(text)};
  document.getElementById('send-form').requestSubmit(); return true; })()`;

// ---------- 시험 ----------
const server = process.argv[2] ? null : await startServer();
const URL_ = process.argv[2] ? process.argv[2].replace(/\/?$/, "/") : `http://127.0.0.1:${server.address().port}/`;
console.log("시험 주소:", URL_);

let pass = 0, fail = 0;
async function step(name, fn) {
  const t = Date.now();
  try { await fn(); pass++; console.log(`  통과  ${name} (${Date.now() - t}ms)`); }
  catch (e) { fail++; console.log(`  실패  ${name} → ${e.message}`); }
}

const A = await launchBrowser();   // 사람 A (가람)
const B = await launchBrowser();   // 사람 B (나래)
let a1, a2, b1, code;
try {
  a1 = await A.firstTab();
  b1 = await B.firstTab();
  await a1.goto(URL_);
  await b1.goto(URL_);

  await step("페이지를 열면 저절로 익명 로그인", async () => {
    await a1.waitFor(CONNECTED, "A 연결");
    await b1.waitFor(CONNECTED, "B 연결");
    const loginUi = await a1.evaluate(`/로그인 단추|비밀번호|메일/.test(document.body.innerText) || !!document.querySelector('input[type=password],input[type=email]')`);
    if (loginUi) throw new Error("로그인 창이나 메일 칸이 있음");
  });

  await step("없는 방 코드면 오류 글이 보임", async () => {
    await b1.evaluate(join2("ZZZ9", "나래"));
    await b1.waitFor(has(ERROR, "없어요"), "오류 글");
  });

  await step("① 방 만들기 → 코드 네 글자", async () => {
    await a1.evaluate(`document.getElementById('create-btn').click(), true`);
    code = await a1.waitFor(`document.getElementById('new-code-text').textContent`, "방 코드");
    if (!/^[A-Z0-9]{4}$/.test(code)) throw new Error(`코드 모양이 이상함: ${code}`);
    console.log("        방 코드:", code);
  });

  await step("② 두 사람이 별명을 넣고 들어감", async () => {
    await a1.evaluate(join2(code, "가람"));
    await a1.waitFor(has(PEOPLE, "가람 (나)들어와 있음"), "A 가 자기를 봄");
    await b1.evaluate(join2(code.toLowerCase(), "나래"));
    await b1.waitFor(has(PEOPLE, "나래 (나)들어와 있음"), "B 가 자기를 봄");
  });

  await step("③ 서로 들어와 있는 것으로 보임", async () => {
    await a1.waitFor(has(PEOPLE, "나래들어와 있음"), "A 가 B 를 봄");
    await b1.waitFor(has(PEOPLE, "가람들어와 있음"), "B 가 A 를 봄");
  });

  await step("④ 보내면 두 화면에 곧바로, 이름·시각과 함께", async () => {
    await a1.evaluate(say("안녕 나래"));
    const t = Date.now();
    await b1.waitFor(has(MESSAGES, "가람 · ") + " && " + has(MESSAGES, "안녕 나래"), "B 가 메시지를 봄", 5000);
    await a1.waitFor(has(MESSAGES, "안녕 나래"), "A 가 메시지를 봄", 5000);
    console.log(`        B 화면에 뜨기까지 ${Date.now() - t}ms`);
    await b1.evaluate(say("반가워 가람"));
    await a1.waitFor(has(MESSAGES, "나래 · ") + " && " + has(MESSAGES, "반가워 가람"), "A 가 답장을 봄", 5000);
    const okTime = await b1.evaluate(`/\\d{1,2}:\\d{2}/.test(${MESSAGES})`);
    if (!okTime) throw new Error("보낸 시각이 안 보임");
  });

  await step("두 사람이 같은 순간 보내도 두 화면의 순서가 같고, 서버 시각 순서임", async () => {
    const ROUNDS = 8;
    for (let i = 1; i <= ROUNDS; i++) {
      // 두 사람이 같은 순간에 보낸다
      await Promise.all([a1.evaluate(say(`가람-${i}`)), b1.evaluate(say(`나래-${i}`))]);
    }
    const want = `document.querySelectorAll('#messages .msg').length >= ${2 + ROUNDS * 2}`;
    await a1.waitFor(want, "A 화면에 모두 도착", 8000);
    await b1.waitFor(want, "B 화면에 모두 도착", 8000);
    await sleep(500);
    const ORDER = `[...document.querySelectorAll('#messages .msg')].map(m => ({ key: m.dataset.key, at: Number(m.dataset.at), text: m.querySelector('.text').textContent }))`;
    const oa = await a1.evaluate(ORDER);
    const ob = await b1.evaluate(ORDER);
    const ka = oa.map((m) => m.key).join(",");
    const kb = ob.map((m) => m.key).join(",");
    if (ka !== kb) {
      throw new Error("두 화면 순서가 다름\n        A: " + oa.map((m) => m.text).join(" ") + "\n        B: " + ob.map((m) => m.text).join(" "));
    }
    for (let i = 1; i < oa.length; i++) {
      const p = oa[i - 1], c = oa[i];
      if (p.at > c.at || (p.at === c.at && p.key > c.key)) {
        throw new Error(`서버 시각 순서가 아님: "${p.text}"(${p.at}) 다음에 "${c.text}"(${c.at})`);
      }
    }
    const same = oa.filter((m, i) => i > 0 && m.at === oa[i - 1].at).length;
    console.log(`        ${oa.length}개 메시지 순서 같음 · 서버 시각이 똑같은 쌍 ${same}개`);
    console.log("        " + oa.slice(2).map((m) => m.text).join(" "));
  });

  await step("투표 열기 → 두 화면에 투표가 뜸, 마감 단추는 연 사람에게만", async () => {
    await a1.evaluate(openPoll("점심 뭐 먹지?", ["짜장", "짬뽕", "볶음밥"]));
    await b1.waitFor(has(POLL, "점심뭐먹지?") + " && " + has(POLL, "볶음밥0표"), "B 가 투표를 봄", 5000);
    await a1.waitFor(has(POLL, "내가연투표"), "A 가 투표를 봄", 5000);
    if (!(await a1.evaluate(CLOSE_SHOWN))) throw new Error("A 에게 마감 단추가 없음");
    if (await b1.evaluate(CLOSE_SHOWN)) throw new Error("B 에게도 마감 단추가 보임");
  });

  await step("누르면 두 화면의 표 수·막대가 곧바로 바뀜", async () => {
    await a1.evaluate(clickOpt(0));
    let t = Date.now();
    await b1.waitFor(has(POLL, "짜장1표"), "B 화면에 짜장 1표", 5000);
    console.log(`        B 화면에 뜨기까지 ${Date.now() - t}ms`);
    await b1.evaluate(clickOpt(1));
    t = Date.now();
    await a1.waitFor(has(POLL, "짬뽕1표") + " && " + has(POLL, "모두2표"), "A 화면에 짬뽕 1표", 5000);
    console.log(`        A 화면에 뜨기까지 ${Date.now() - t}ms`);
    const width = await a1.evaluate(`document.querySelector('#poll-options .opt .bar > span').style.width`);
    if (width !== "50%") throw new Error(`짜장 막대 길이가 ${width} (50% 여야 함)`);
  });

  await step("한 사람 한 표: 두 번째 표는 막히고 오류 글", async () => {
    if (!(await b1.evaluate(`[...document.querySelectorAll('#poll-options .opt')].every(b => b.disabled)`))) {
      throw new Error("투표한 뒤에도 단추가 눌림");
    }
    await b1.evaluate(`(() => { const b = document.querySelectorAll('#poll-options .opt')[2]; b.disabled = false; b.click(); return true; })()`);
    await b1.waitFor(has(ERROR, "이미 투표했어요"), "오류 글", 5000);
    await sleep(500);
    if (!(await a1.evaluate(has(POLL, "볶음밥0표")))) throw new Error("두 번째 표가 들어감");
  });

  await step("진행 중에는 새 투표를 열 수 없음", async () => {
    await b1.evaluate(openPoll("다른 질문", ["가", "나"]));
    await b1.waitFor(has(ERROR, "이미 진행 중인 투표"), "오류 글", 5000);
  });

  await step("연 사람이 마감 → 가장 많이 받은 보기가 크게 (같으면 공동 1등)", async () => {
    await a1.evaluate(`document.getElementById('close-btn').click(), true`);
    await b1.waitFor(has(WINNER, "공동 1등") + " && " + has(WINNER, "짜장 · 짬뽕"), "B 화면에 공동 1등", 5000);
    await a1.waitFor(has(WINNER, "짜장 · 짬뽕"), "A 화면에 공동 1등", 5000);
  });

  await step("마감 뒤 다른 사람이 새 투표를 열고 마감 → 1등이 크게", async () => {
    await b1.evaluate(openPoll("오늘 축구 할까?", ["좋아", "싫어"]));
    await a1.waitFor(has(POLL, "오늘축구할까?") + " && " + has(POLL, "나래님이연투표"), "A 가 새 투표를 봄", 5000);
    await a1.evaluate(clickOpt(0));
    await b1.waitFor(has(POLL, "좋아1표"), "B 화면 1표", 5000);
    await b1.evaluate(clickOpt(0));
    await a1.waitFor(has(POLL, "좋아2표"), "A 화면 2표", 5000);
    await b1.evaluate(`document.getElementById('close-btn').click(), true`);
    await a1.waitFor(`document.getElementById('poll-winner-text').textContent === '좋아'`, "A 화면에 1등 '좋아'", 5000);
    const big = await a1.evaluate(`parseFloat(getComputedStyle(document.getElementById('poll-winner-text')).fontSize)`);
    if (big < 28) throw new Error(`1등 글씨가 작음 (${big}px)`);
  });

  await step("투표 중에도 대화가 됨", async () => {
    await b1.evaluate(say("축구 가자"));
    await a1.waitFor(has(MESSAGES, "축구 가자"), "A 가 메시지를 봄", 5000);
  });

  await step("같은 브라우저로 다시 열면 같은 사람·같은 방", async () => {
    a2 = await A.newTab(URL_);
    await a2.waitFor(has(PEOPLE, "가람 (나)들어와 있음"), "A 둘째 탭이 같은 사람으로 들어감");
    const count = await a2.evaluate(`document.querySelectorAll('#people li').length`);
    if (count !== 2) throw new Error(`사람이 ${count}명으로 보임 (2명이어야 함)`);
    await a2.waitFor(has(MESSAGES, "안녕 나래"), "지난 대화가 보임");
  });

  // 하나만 닫은 뒤 5초 동안 0.1초마다 친구 화면을 본다. 한 번이라도 나가 있음이면 실패.
  async function staysOnline(ms = 5000) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (!(await b1.evaluate(has(PEOPLE, "가람들어와 있음")))) {
        throw new Error("B 화면에서 가람이 나가 있음으로 바뀜");
      }
      await sleep(100);
    }
  }
  async function goesAwayFast() {
    const t = Date.now();
    await b1.waitFor(has(PEOPLE, "가람나가 있음"), "B 가 A 나가 있음을 봄", 5000);
    const ms = Date.now() - t;
    console.log(`        나가 있음이 보이기까지 ${ms}ms`);
    if (ms > 2000) throw new Error(`나가 있음이 ${ms}ms 뒤에야 보임 (2초 안이어야 함)`);
  }

  await step("[1회] 먼저 연 탭만 닫으면 계속 들어와 있음", async () => {
    await a1.close();
    await staysOnline();
  });

  await step("[1회] 남은 탭도 닫으면 곧바로 나가 있음", async () => {
    await a2.close();
    await goesAwayFast();
  });

  await step("[2회] 다시 탭 두 개로 들어옴", async () => {
    a1 = await A.newTab(URL_);
    await b1.waitFor(has(PEOPLE, "가람들어와 있음"), "B 가 A 돌아옴을 봄");
    a2 = await A.newTab(URL_);
    await a2.waitFor(has(PEOPLE, "가람 (나)들어와 있음"), "A 둘째 탭");
    await sleep(500);
  });

  await step("[2회] 나중에 연 탭만 닫으면 계속 들어와 있음", async () => {
    await a2.close();
    await staysOnline();
  });

  await step("[2회] 남은 탭도 닫으면 곧바로 나가 있음", async () => {
    await a1.close();
    await goesAwayFast();
  });

  await step("돌아오면 다시 들어온 것으로 보임", async () => {
    a1 = await A.newTab(URL_);
    await b1.waitFor(has(PEOPLE, "가람들어와 있음"), "B 가 A 돌아옴을 봄");
  });

  await step("다른 주소로 가면 곧바로 나가 있음, 뒤로 가면 다시 들어옴", async () => {
    await a1.waitFor(has(PEOPLE, "나래들어와 있음"), "A 가 B 를 봄");
    await b1.goto("about:blank");
    let t = Date.now();
    await a1.waitFor(has(PEOPLE, "나래나가 있음"), "A 가 B 나가 있음을 봄", 5000);
    console.log(`        나가 있음이 보이기까지 ${Date.now() - t}ms`);
    await b1.evaluate(`history.back(), true`);
    t = Date.now();
    await a1.waitFor(has(PEOPLE, "나래들어와 있음"), "A 가 B 돌아옴을 봄");
    console.log(`        다시 들어옴이 보이기까지 ${Date.now() - t}ms`);
  });

  await step("오류 글이 남아 있지 않음", async () => {
    const e1 = await a1.evaluate(ERROR);
    if (e1) throw new Error("A 화면 오류: " + e1);
  });
} finally {
  A.close();
  B.close();
  server && server.close();
}

console.log(`\n결과: 통과 ${pass} · 실패 ${fail}`);
process.exit(fail ? 1 : 0);
