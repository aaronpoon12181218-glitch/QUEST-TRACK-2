// 네 개 잇기 — 게임 규칙만 모아 둔 파일 (서버와 주고받는 코드는 없음).
// realtime.js 가 방의 state 칸을 고칠 때 이 규칙으로 "다음 state" 를 만든다.
// 확인 도구도 이 파일을 그대로 불러 규칙을 시험한다.

export const COLS = 7;   // 가로 7줄
export const ROWS = 6;   // 세로 6칸
export const EMPTY_BOARD = "0".repeat(COLS * ROWS);
export const SEATS = ["p1", "p2"];             // p1 = 빨강, p2 = 노랑
export const COLOR = { p1: "빨강", p2: "노랑" };
export const WAIT_MS = 20000; // 친구가 나가면 기다려 주는 시간 (20초)
const other = (seat) => (seat === "p1" ? "p2" : "p1");

// ---------- 서버 값 다듬기 ----------
// 이상한 값이 들어 있어도 화면과 규칙이 깨지지 않게, 늘 같은 모양으로 바꿔 준다.
function cleanSeat(v) {
  if (!v || typeof v !== "object" || typeof v.uid !== "string") return null;
  return { uid: v.uid, name: typeof v.name === "string" ? v.name : "(이름 없음)" };
}
const nat = (v) => (Number.isInteger(v) && v >= 0 ? v : 0);

export function clean(raw) {
  const v = raw && typeof raw === "object" ? raw : {};
  const seats = { p1: cleanSeat(v.seats && v.seats.p1), p2: cleanSeat(v.seats && v.seats.p2) };
  const board = typeof v.board === "string" && /^[012]{42}$/.test(v.board) ? v.board : EMPTY_BOARD;
  let status = ["waiting", "playing", "over"].includes(v.status) ? v.status : "waiting";
  if (!seats.p1 || !seats.p2) status = "waiting";
  const starter = SEATS.includes(v.starter) ? v.starter : "p1";
  const turn = SEATS.includes(v.turn) ? v.turn : starter;
  const winner = status === "over" && ["p1", "p2", "draw"].includes(v.winner) ? v.winner : "";
  const line = Array.isArray(v.line) ? v.line.filter((i) => Number.isInteger(i) && i >= 0 && i < 42) : [];
  const score = { p1: nat(v.score && v.score.p1), p2: nat(v.score && v.score.p2), draw: nat(v.score && v.score.draw) };
  const again = { p1: !!(v.again && v.again.p1 === true), p2: !!(v.again && v.again.p2 === true) };
  const last = Number.isInteger(v.last) && v.last >= 0 && v.last < 42 ? v.last : -1;
  const round = Number.isInteger(v.round) && v.round >= 1 ? v.round : 1;
  // 멈춤: 하는 중에 한 사람이 나가면 { seat: 나간 자리, since: 나간 서버 시각 }
  const pause = status === "playing" && v.pause && SEATS.includes(v.pause.seat) && Number.isFinite(v.pause.since)
    ? { seat: v.pause.seat, since: v.pause.since } : null;
  // 어떻게 끝났는지: "left" = 상대가 돌아오지 않아서
  const reason = status === "over" && v.reason === "left" ? "left" : "";
  return { seats, board, status, turn, starter, winner, line, score, again, last, round, pause, reason };
}

// 서버에 넣을 모양 (빈 값은 빼서 깔끔하게)
function pack(s) {
  const out = {
    seats: {}, board: s.board, status: s.status, turn: s.turn, starter: s.starter,
    score: s.score, last: s.last, round: s.round,
  };
  for (const k of SEATS) if (s.seats[k]) out.seats[k] = s.seats[k];
  if (s.winner) out.winner = s.winner;
  if (s.line.length) out.line = s.line;
  if (s.pause) out.pause = s.pause;
  if (s.reason) out.reason = s.reason;
  if (s.again.p1 || s.again.p2) out.again = { ...(s.again.p1 ? { p1: true } : {}), ...(s.again.p2 ? { p2: true } : {}) };
  return out;
}

export function seatOf(s, uid) {
  return SEATS.find((k) => s.seats[k] && s.seats[k].uid === uid) || null;
}

// ---------- 네 개 이어졌는지 ----------
// idx 에 막 놓은 돌로 같은 색이 4개 이상 이어졌으면 그 칸 번호들을, 아니면 null.
export function findLine(board, idx) {
  const color = board[idx];
  if (color === "0") return null;
  const r0 = Math.floor(idx / COLS), c0 = idx % COLS;
  for (const [dr, dc] of [[0, 1], [1, 0], [1, 1], [1, -1]]) {
    const cells = [idx];
    for (const sign of [1, -1]) {
      let r = r0 + dr * sign, c = c0 + dc * sign;
      while (r >= 0 && r < ROWS && c >= 0 && c < COLS && board[r * COLS + c] === color) {
        cells.push(r * COLS + c);
        r += dr * sign; c += dc * sign;
      }
    }
    if (cells.length >= 4) return cells.sort((a, b) => a - b);
  }
  return null;
}

// ---------- 할 수 있는 일 세 가지 ----------
// 모두 { next: 서버에 넣을 새 state } 또는 { next: null, why: 못 하는 까닭 } 을 돌려준다.

// ① 자리 잡기: 방에 들어오면 저절로 부른다. 빈 자리가 있으면 앉고, 둘이 되면 시작.
export function claimSeat(raw, uid, name) {
  const s = clean(raw);
  const mine = seatOf(s, uid);
  if (mine) {
    if (s.seats[mine].name === name) return { next: null, why: "already" };
    s.seats[mine] = { uid, name }; // 별명을 바꿔 다시 들어온 경우
    return { next: pack(s) };
  }
  const empty = SEATS.find((k) => !s.seats[k]);
  if (!empty) return { next: null, why: "full" }; // 세 번째 사람 → 구경
  s.seats[empty] = { uid, name };
  if (s.seats.p1 && s.seats.p2 && s.status === "waiting") {
    s.status = "playing";
    s.board = EMPTY_BOARD;
    s.turn = s.starter;
    s.last = -1;
  }
  return { next: pack(s) };
}

// ② 돌 떨어뜨리기
export function drop(raw, uid, col) {
  const s = clean(raw);
  const seat = seatOf(s, uid);
  if (!seat) return { next: null, why: "구경하는 사람은 돌을 놓을 수 없어요." };
  if (s.status === "waiting") return { next: null, why: "아직 상대가 오지 않았어요." };
  if (s.status === "over") return { next: null, why: "이번 판은 끝났어요. \"한 판 더\" 를 눌러 주세요." };
  if (s.pause) return { next: null, why: "게임이 멈췄어요. 친구가 돌아올 때까지 기다려 주세요." };
  if (s.turn !== seat) return { next: null, why: "지금은 상대 차례예요." };
  if (!Number.isInteger(col) || col < 0 || col >= COLS) return { next: null, why: "그런 줄은 없어요." };
  let idx = -1;
  for (let r = ROWS - 1; r >= 0; r--) {
    if (s.board[r * COLS + col] === "0") { idx = r * COLS + col; break; }
  }
  if (idx < 0) return { next: null, why: "그 줄은 꽉 찼어요. 다른 줄을 골라 주세요." };
  const mark = seat === "p1" ? "1" : "2";
  s.board = s.board.slice(0, idx) + mark + s.board.slice(idx + 1);
  s.last = idx;
  const line = findLine(s.board, idx);
  if (line) {
    s.status = "over"; s.winner = seat; s.line = line; s.score[seat]++;
  } else if (!s.board.includes("0")) {
    s.status = "over"; s.winner = "draw"; s.score.draw++;
  } else {
    s.turn = other(seat);
  }
  return { next: pack(s) };
}

// ③ 한 판 더: 두 사람이 모두 눌러야 새 판. 먼저 두는 사람은 판마다 바뀐다.
export function playAgain(raw, uid) {
  const s = clean(raw);
  const seat = seatOf(s, uid);
  if (!seat) return { next: null, why: "구경하는 사람은 누를 수 없어요." };
  if (s.status !== "over") return { next: null, why: "아직 판이 끝나지 않았어요." };
  if (s.again[seat]) return { next: null, why: "이미 눌렀어요. 상대를 기다리는 중이에요." };
  s.again[seat] = true;
  if (s.again.p1 && s.again.p2) {
    s.starter = other(s.starter);
    s.turn = s.starter;
    s.board = EMPTY_BOARD;
    s.status = "playing";
    s.winner = "";
    s.line = [];
    s.last = -1;
    s.again = { p1: false, p2: false };
    s.round++;
    s.pause = null;
    s.reason = "";
  }
  return { next: pack(s) };
}

// ---------- 친구가 나갔을 때 ----------
// 세 가지 모두 남아 있는 사람(또는 돌아온 사람)의 화면이 저절로 부른다.

// ④ 멈추기: 하는 중에 상대(awaySeat)가 나갔다. since = 나간 것을 본 서버 시각.
export function pauseFor(raw, uid, awaySeat, since) {
  const s = clean(raw);
  const me = seatOf(s, uid);
  if (!me || awaySeat === me || !SEATS.includes(awaySeat)) return { next: null, why: "already" };
  if (s.status !== "playing" || s.pause) return { next: null, why: "already" };
  s.pause = { seat: awaySeat, since };
  return { next: pack(s) };
}

// ⑤ 이어서 하기: 나갔던 자리(backSeat)의 사람이 돌아왔다. 판·차례는 그대로.
export function resume(raw, backSeat) {
  const s = clean(raw);
  if (!s.pause || s.pause.seat !== backSeat) return { next: null, why: "already" };
  s.pause = null;
  return { next: pack(s) };
}

// ⑥ 20초가 지나도 안 돌아왔다 → 남은 사람이 이긴 것으로 끝.
export function forfeit(raw, uid, now) {
  const s = clean(raw);
  const me = seatOf(s, uid);
  if (!me || !s.pause || s.pause.seat === me) return { next: null, why: "already" };
  if (now < s.pause.since + WAIT_MS) return { next: null, why: "already" };
  s.status = "over";
  s.winner = me;
  s.reason = "left";
  s.score[me]++;
  s.line = [];
  s.pause = null;
  return { next: pack(s) };
}
