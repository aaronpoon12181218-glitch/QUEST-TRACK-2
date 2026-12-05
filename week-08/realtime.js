// 주고받는 코드는 모두 이 파일에 모아 둔다.
// 화면(index.html)은 여기서 넘겨주는 "서버가 받아 준 값"만 그린다.

import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getAuth, onAuthStateChanged, signInAnonymously,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  getDatabase, ref, get, set, push, remove, query, limitToLast,
  onValue, onChildAdded, onChildChanged, onChildRemoved,
  onDisconnect, serverTimestamp, goOffline, goOnline, runTransaction,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";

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
  if (code === "poll" || code === "no-room") return msg;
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

// 다시 열었을 때: 이미 이 방 사람인지 서버에 물어본다. 사람이 아니면 읽기가 막혀서 false.
export async function myNameIn(code) {
  try {
    const snap = await get(ref(db, `${ROOMS}/${code}/members/${myUid}/name`));
    return snap.exists() ? snap.val() : null;
  } catch {
    return null;
  }
}

// ---------- 투표 값 다듬기 ----------
// state/poll = { id, question, options:[..], by(uid), byName, closed, votes:{ uid: 보기 번호 } }
function cleanPoll(v) {
  if (!v || typeof v !== "object" || typeof v.id !== "string") return null;
  const options = Array.isArray(v.options) ? v.options : Object.values(v.options || {});
  if (typeof v.question !== "string" || options.length < 2 || options.length > 4) return null;
  const counts = options.map(() => 0);
  const votes = {};
  for (const [uid, choice] of Object.entries(v.votes || {})) {
    if (Number.isInteger(choice) && choice >= 0 && choice < options.length) {
      votes[uid] = choice;
      counts[choice]++;
    }
  }
  return {
    id: v.id, question: v.question, options: options.map(String),
    by: v.by, byName: typeof v.byName === "string" ? v.byName : "",
    closed: v.closed === true, votes, counts,
  };
}

function stopWith(message) {
  const err = new Error(message);
  err.code = "poll";
  return err;
}

// ③ ④ 방 안: 사람들, 들어와 있는지, 대화, 투표를 듣는다.
// handlers: { onMembers(map), onOnline(set), onMessages(list), onPoll(poll|null), onError(text) }
// 돌려주는 함수를 부르면 방에서 나간다.
export function enterRoom(code, handlers) {
  const roomPath = `${ROOMS}/${code}`;
  const stops = [];
  const fail = (e) => handlers.onError(errorText(e));

  // --- ③ 사람들 ---
  stops.push(onValue(ref(db, `${roomPath}/members`), (snap) => {
    const members = {};
    snap.forEach((child) => {
      const v = child.val();
      members[child.key] = (v && typeof v.name === "string") ? v.name : "(이름 없음)";
    });
    handlers.onMembers(members);
  }, fail));

  // --- ③ 들어와 있는지 ---
  // 탭마다 online/(내 uid)/(탭 번호) 를 하나씩 둔다.
  // 탭이 하나라도 남아 있으면 그 사람은 들어와 있는 것.
  const tabRef = push(ref(db, `${roomPath}/online/${myUid}`));
  let tabConfirmed = false; // 내 탭 표시를 서버가 받아 줬는지
  let lastOnline = null;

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

  // --- ④ 대화 ---
  const messages = new Map();   // key → 서버에 있는 값
  const pending = new Set();    // 내가 보냈지만 아직 서버가 받아 주지 않은 것

  const emitMessages = () => {
    const list = [];
    for (const [key, v] of messages) {
      if (pending.has(key)) continue;
      if (!v || typeof v.at !== "number") continue; // 서버 시각이 붙은 것만
      list.push({ key, uid: v.uid, name: v.name, text: v.text, at: v.at });
    }
    list.sort((a, b) => (a.at - b.at) || (a.key < b.key ? -1 : 1));
    handlers.onMessages(list);
  };

  const msgQuery = query(ref(db, `${roomPath}/messages`), limitToLast(100));
  stops.push(onChildAdded(msgQuery, (s) => { messages.set(s.key, s.val()); emitMessages(); }, fail));
  stops.push(onChildChanged(msgQuery, (s) => { messages.set(s.key, s.val()); emitMessages(); }, fail));
  stops.push(onChildRemoved(msgQuery, (s) => { messages.delete(s.key); emitMessages(); }, fail));

  async function send(name, text) {
    const msgRef = push(ref(db, `${roomPath}/messages`));
    pending.add(msgRef.key); // 서버가 받아 주기 전에는 화면에 내지 않는다
    try {
      await set(msgRef, { uid: myUid, name, text, at: serverTimestamp() });
    } finally {
      pending.delete(msgRef.key);
      emitMessages();
    }
  }

  // --- 투표 (그 방의 state 칸) ---
  // 모든 투표 쓰기는 트랜잭션으로 하고 applyLocally:false 로 둔다.
  // → 서버가 받아 준 뒤에야 onValue 가 불려 화면이 바뀐다.
  const pollRef = ref(db, `${roomPath}/state/poll`);
  stops.push(onValue(pollRef, (s) => handlers.onPoll(cleanPoll(s.val())), fail));

  const NO_LOCAL = { applyLocally: false };

  async function openPoll(name, question, options) {
    const id = push(pollRef).key; // 투표 번호만 만든다 (서버에 쓰지 않음)
    const r = await runTransaction(pollRef, (cur) => {
      if (cur && cur.closed !== true) return; // 진행 중인 투표가 있으면 그만
      return { id, question, options, by: myUid, byName: name, closed: false };
    }, NO_LOCAL);
    if (!r.committed) throw stopWith("이미 진행 중인 투표가 있어요. 그 투표가 마감된 뒤에 새 투표를 열 수 있어요.");
  }

  async function vote(pollId, choice) {
    const r = await runTransaction(pollRef, (cur) => {
      if (!cur || cur.id !== pollId || cur.closed === true) return;
      if (cur.votes && cur.votes[myUid] != null) return; // 한 사람 한 표
      cur.votes = { ...(cur.votes || {}), [myUid]: choice };
      return cur;
    }, NO_LOCAL);
    if (!r.committed) {
      const now = r.snapshot.val();
      if (!now || now.id !== pollId) throw stopWith("그 투표는 이제 없어요. 새 투표를 확인해 주세요.");
      if (now.closed === true) throw stopWith("이미 마감된 투표예요.");
      throw stopWith("이미 투표했어요. 한 사람이 한 표만 누를 수 있어요.");
    }
  }

  async function closePoll(pollId) {
    const r = await runTransaction(pollRef, (cur) => {
      if (!cur || cur.id !== pollId || cur.closed === true) return;
      if (cur.by !== myUid) return; // 연 사람만 마감
      cur.closed = true;
      return cur;
    }, NO_LOCAL);
    if (!r.committed) {
      const now = r.snapshot.val();
      if (!now || now.id !== pollId) throw stopWith("그 투표는 이제 없어요.");
      if (now.closed === true) throw stopWith("이미 마감된 투표예요.");
      throw stopWith("투표를 연 사람만 마감할 수 있어요.");
    }
  }

  function leave() {
    stops.forEach((stop) => stop());
    window.removeEventListener("pagehide", onPageHide);
    window.removeEventListener("pageshow", onPageShow);
    markToken++;
    onDisconnect(tabRef).cancel().catch(() => {});
    remove(tabRef).catch(() => {});
  }

  return { send, openPoll, vote, closePoll, leave, myUid };
}
