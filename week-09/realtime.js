// 주고받는 코드는 모두 이 파일에 모아 둔다.
// 화면(index.html)은 여기서 넘겨주는 "서버가 받아 준 값"만 그린다.
// week-08 채팅방에서 방 만들기·들어가기·들어와 있는지 표시만 가져왔다 (대화·투표는 뺐다).
// 게임(네 개 잇기)의 규칙은 game.js 에 있고, 여기서는 그 규칙으로 state 칸을 고친다.

import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getAuth, onAuthStateChanged, signInAnonymously,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  getDatabase, ref, get, set, push, remove,
  onValue, onDisconnect, goOffline, goOnline, runTransaction,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";
import * as game from "./game.js";

// 선생님이 우리 반에 만들어 준 Firebase 프로젝트 (공개해도 되는 이름표)
const firebaseConfig = {
  apiKey: "AIzaSyBHAxOD0IbfXH7YK6uY4gI8bxf7dS3gszE",
  authDomain: "quest08-realtime-test.firebaseapp.com",
  databaseURL: "https://quest08-realtime-test-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "quest08-realtime-test",
  storageBucket: "quest08-realtime-test.firebasestorage.app",
  messagingSenderId: "318241573036",
  appId: "1:318241573036:web:ef37549ffaf0fe5adb7709"
};

// 내 방은 모두 apps/(내 GitHub 아이디)/rooms 아래에 둔다.
const APP_ID = "aaronpoon12181218-glitch";
const ROOMS = `apps/${APP_ID}/rooms`;

// 방 코드에 쓰는 글자 (헷갈리는 0·O·1·I 는 뺐다)
const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getDatabase(app);

let myUid = null;

// ---------- 오류 글 ----------

export function errorText(err) {
  const code = (err && err.code) || "";
  const msg = (err && err.message) || String(err);
  if (/PERMISSION_DENIED|permission[_ -]denied/i.test(code + msg)) {
    return "서버가 허락하지 않았어요 (보안 규칙에 맞지 않음).";
  }
  if (code === "no-room" || code === "game") return msg;
  if (/maxretry/i.test(code + msg)) {
    return "동시에 누른 사람이 많아 서버에 넣지 못했어요. 한 번 더 눌러 주세요.";
  }
  if (code === "auth/operation-not-allowed" || code === "auth/admin-restricted-operation") {
    return "익명 로그인이 꺼져 있어요. 선생님께 Firebase 익명 로그인을 켜 달라고 말해 주세요.";
  }
  if (code === "auth/network-request-failed") {
    return "인터넷에 연결되지 않아 로그인하지 못했어요.";
  }
  if (/API key|api-key/i.test(code + msg)) {
    return "Firebase 설정값(apiKey)을 서버가 받아 주지 않았어요: " + msg;
  }
  return msg;
}

// ---------- 로그인 (익명, 저절로) ----------

// 같은 브라우저로 돌아오면 Firebase 가 저장해 둔 익명 계정을 그대로 쓴다.
export function signIn() {
  return new Promise((resolve, reject) => {
    const stop = onAuthStateChanged(auth, (user) => {
      if (user) {
        stop();
        myUid = user.uid;
        resolve(user.uid);
      } else {
        signInAnonymously(auth).catch((e) => { stop(); reject(e); });
      }
    }, (e) => { stop(); reject(e); });
  });
}

// ---------- 서버 연결 상태 ----------

export function watchConnection(onChange) {
  return onValue(ref(db, ".info/connected"), (snap) => onChange(snap.val() === true));
}

// ---------- 방 코드 ----------

export function normalizeCode(text) {
  return String(text || "").trim().toUpperCase();
}

export function isValidCode(code) {
  return /^[A-Z0-9]{4}$/.test(code);
}

function randomCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(4));
  return Array.from(bytes, (b) => CODE_CHARS[b % CODE_CHARS.length]).join("");
}

// ① 방 만들기: owner 를 내 uid 로 적는다. 서버가 받아 준 뒤에야 코드를 돌려준다.
export async function createRoom() {
  let lastErr = null;
  for (let i = 0; i < 5; i++) {
    const code = randomCode();
    const ownerRef = ref(db, `${ROOMS}/${code}/owner`);
    try {
      const snap = await get(ownerRef);
      if (snap.exists()) continue; // 이미 있는 방 코드면 다른 코드로
      await set(ownerRef, myUid);
      return code;
    } catch (e) {
      lastErr = e; // 그 사이 누가 같은 코드를 만들었을 수도 있으니 다시 해 본다
    }
  }
  throw lastErr || new Error("방 코드를 만들지 못했어요. 다시 눌러 주세요.");
}

// ② 방에 들어가기: 방이 있는지 보고, members 에 내 별명을 적는다.
export async function joinRoom(code, name) {
  const owner = await get(ref(db, `${ROOMS}/${code}/owner`));
  if (!owner.exists()) {
    const err = new Error(`방 ${code} 이(가) 없어요. 코드를 다시 확인해 주세요.`);
    err.code = "no-room";
    throw err;
  }
  await set(ref(db, `${ROOMS}/${code}/members/${myUid}`), { name });
}

// 다시 열었을 때: 이미 이 방 사람인지 서버에 물어본다. 사람이 아니면 읽기가 막혀서 null.
export async function myNameIn(code) {
  try {
    const snap = await get(ref(db, `${ROOMS}/${code}/members/${myUid}/name`));
    return snap.exists() ? snap.val() : null;
  } catch {
    return null;
  }
}

// ③ 방 안: 사람들, 들어와 있는지, 게임 값(state)을 듣는다.
// handlers: { onMembers(map), onOnline(set), onState(게임 state), onError(text) }
// name: 내 별명 (자리를 잡을 때 state 에 같이 적는다)
// 돌려주는 함수를 부르면 방에서 나간다.
export function enterRoom(code, name, handlers) {
  const roomPath = `${ROOMS}/${code}`;
  const stops = [];
  const fail = (e) => handlers.onError(errorText(e));
  // 서버 값이 저장된 곳에서 곧바로 불릴 수도 있어서, 같이 쓰는 값은 맨 위에 둔다.
  let lastState = null;   // 서버가 받아 준 지금 게임 state
  let offset = 0;         // 서버 시각 - 내 시계
  let awaySince = null;   // 상대가 안 보이기 시작한 서버 시각
  let timer = null;
  let autoBusy = false, recheck = false, closed = false;

  // --- 사람들 ---
  stops.push(onValue(ref(db, `${roomPath}/members`), (snap) => {
    const members = {};
    snap.forEach((child) => {
      const v = child.val();
      members[child.key] = (v && typeof v.name === "string") ? v.name : "(이름 없음)";
    });
    handlers.onMembers(members);
  }, fail));

  // --- 들어와 있는지 ---
  // 탭마다 online/(내 uid)/(탭 번호) 를 하나씩 둔다.
  // 탭이 하나라도 남아 있으면 그 사람은 들어와 있는 것.
  const tabRef = push(ref(db, `${roomPath}/online/${myUid}`));
  let tabConfirmed = false; // 내 탭 표시를 서버가 받아 줬는지
  let lastOnline = null;
  let onlineNow = null; // 들어와 있는 uid (서버 값)

  const emitOnline = () => {
    if (!lastOnline) return;
    const onlineUids = new Set();
    lastOnline.forEach((userSnap) => {
      userSnap.forEach((tabSnap) => {
        // 내 탭 표시는 서버가 받아 준 뒤에만 센다
        if (tabSnap.key === tabRef.key && !tabConfirmed) return;
        onlineUids.add(userSnap.key);
      });
    });
    handlers.onOnline(onlineUids);
    onlineNow = onlineUids;
    watchAway();
  };

  stops.push(onValue(ref(db, `${roomPath}/online`), (snap) => {
    lastOnline = snap;
    emitOnline();
  }, fail));

  let markToken = 0;
  const markHere = async () => {
    const token = ++markToken;
    tabConfirmed = false;
    try {
      await onDisconnect(tabRef).remove(); // 연결이 끊기면 서버가 지운다
      await set(tabRef, true);
      if (token === markToken) { tabConfirmed = true; emitOnline(); }
    } catch (e) { fail(e); }
  };

  stops.push(onValue(ref(db, ".info/connected"), (snap) => {
    if (snap.val() === true) markHere();
    else { tabConfirmed = false; emitOnline(); }
  }));

  // 탭을 닫거나, 뒤로 가거나, 다른 주소로 가면 곧바로 내 탭 표시를 지운다.
  const onPageHide = () => {
    markToken++;
    tabConfirmed = false;
    remove(tabRef).catch(() => {});
    goOffline(db); // 연결도 끊어서 서버가 onDisconnect 를 바로 실행하게 한다
  };
  // 뒤로 가기로 돌아와 페이지가 그대로 살아나면 다시 연결한다.
  const onPageShow = (ev) => {
    if (ev.persisted) goOnline(db);
  };
  window.addEventListener("pagehide", onPageHide);
  window.addEventListener("pageshow", onPageShow);

  // --- 게임 값 (그 방의 state 칸) ---
  // 두 사람이 함께 쓰는 게임 값은 모두 state 칸에만 둔다. 규칙은 game.js 에 있다.
  // 쓰기는 모두 트랜잭션으로 하고 applyLocally:false 로 둔다.
  // → 서버가 받아 준 뒤에야 onValue 가 불려 화면이 바뀐다.
  // → 두 사람이 같은 순간 눌러도 서버가 하나씩 차례로 처리하고, 규칙에 안 맞으면 그만둔다.
  const stateRef = ref(db, `${roomPath}/state`);
  const NO_LOCAL = { applyLocally: false };

  // game.js 의 규칙 하나로 state 를 고친다. 못 하면 까닭을 담은 오류를 던진다.
  async function change(rule) {
    let why = "";
    const r = await runTransaction(stateRef, (cur) => {
      const out = rule(cur);
      why = out.why || "";
      return out.next || undefined; // undefined = 아무것도 바꾸지 않고 그만둠
    }, NO_LOCAL);
    if (!r.committed && why && why !== "already" && why !== "full") {
      const err = new Error(why);
      err.code = "game";
      throw err;
    }
    return r.committed ? "ok" : why;
  }

  let claimed = false;
  stops.push(onValue(stateRef, (s) => {
    lastState = game.clean(s.val());
    handlers.onState(lastState);
    watchAway();
    // 처음 state 를 받으면 자리를 잡는다 (빈 자리가 없으면 구경)
    if (!claimed) {
      claimed = true;
      change((cur) => game.claimSeat(cur, myUid, name)).catch(fail);
    }
  }, fail));

  // --- 친구가 나갔을 때 (남은 사람·돌아온 사람의 화면이 저절로 state 를 고친다) ---
  // 서버 시각: 두 화면의 남은 시간이 같게 보이도록 내 시계 대신 서버 시각을 쓴다.
  stops.push(onValue(ref(db, ".info/serverTimeOffset"), (s) => { offset = Number(s.val()) || 0; }));
  const serverNow = () => Date.now() + offset;

  const GRACE_MS = 1500; // 새로 고침처럼 잠깐 끊긴 것은 멈추지 않는다

  function auto(rule) {
    if (autoBusy) { recheck = true; return; }
    autoBusy = true;
    change(rule)
      .catch((e) => { if (e.code !== "game") fail(e); })
      .finally(() => {
        autoBusy = false;
        if (recheck) { recheck = false; watchAway(); }
      });
  }

  function watchAway() {
    if (closed) return;
    clearTimeout(timer);
    const s = lastState;
    if (!s || !onlineNow || !tabConfirmed) return; // 나도 서버에 들어와 있어야 판단한다
    const me = game.seatOf(s, myUid);
    if (!me || s.status !== "playing") { awaySince = null; return; }
    const other = me === "p1" ? "p2" : "p1";
    const isOn = (seat) => !!(s.seats[seat] && onlineNow.has(s.seats[seat].uid));

    if (s.pause) {
      awaySince = null;
      if (isOn(s.pause.seat)) return auto((cur) => game.resume(cur, s.pause.seat)); // 돌아옴 → 이어서
      if (s.pause.seat === other) {
        const left = s.pause.since + game.WAIT_MS - serverNow();
        if (left <= 0) return auto((cur) => game.forfeit(cur, myUid, serverNow())); // 20초 지남 → 끝
        timer = setTimeout(watchAway, Math.min(left + 50, 1000));
      }
      return;
    }
    if (isOn(other)) { awaySince = null; return; }
    if (awaySince == null) awaySince = serverNow();
    const wait = awaySince + GRACE_MS - serverNow();
    if (wait > 0) { timer = setTimeout(watchAway, wait + 50); return; }
    const since = awaySince;
    auto((cur) => game.pauseFor(cur, myUid, other, since)); // 상대가 나감 → 멈춤
  }

  const dropAt = (col) => change((cur) => game.drop(cur, myUid, col));
  const again = () => change((cur) => game.playAgain(cur, myUid));

  function leave() {
    closed = true;
    clearTimeout(timer);
    stops.forEach((stop) => stop());
    window.removeEventListener("pagehide", onPageHide);
    window.removeEventListener("pageshow", onPageShow);
    markToken++;
    onDisconnect(tabRef).cancel().catch(() => {});
    remove(tabRef).catch(() => {});
  }

  return { dropAt, again, leave, serverNow, myUid };
}
