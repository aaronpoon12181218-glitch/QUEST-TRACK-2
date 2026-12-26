// 이기면 날리는 색종이 (꾸미기만 함 — 게임 규칙·서버 값은 건드리지 않는다)
//
// 두 화면에서 똑같이 보이게 하는 방법
// 1) 씨앗(seed): 두 화면이 똑같이 받은 서버 값(판·몇 번째 판·이긴 자리)으로 만든다.
//    같은 씨앗 → 같은 "정해진 무작위" → 색종이 모양·색·자리·속도가 똑같다.
// 2) 위치는 화면 비율(0~1)로 계산해서 폰이든 컴퓨터든 같은 자리에서 날린다.
// 3) 위치는 "시작한 뒤 몇 초" 로만 계산한다. 그래서 화면이 빠르든 느리든 같은 시각에 같은 자리.

const DURATION = 4500; // 4.5초
const COUNT = 140;

// 글자 → 숫자 (씨앗)
function hash(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

// 씨앗이 같으면 늘 같은 순서로 나오는 무작위 수 (0 이상 1 미만)
function seeded(seed) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// 이긴 사람 색을 많이, 다른 색을 조금 섞는다
const WIN_COLORS = {
  p1: ["#e5383b", "#ff6b6b", "#c1121f", "#ff8fa3"],
  p2: ["#f5c518", "#ffd95a", "#ffb703", "#fff1a8"],
};
const MIX = ["#3b6cf6", "#22a55a", "#9b5de5", "#00bbf9", "#ffffff"];

// 서버 값으로 씨앗 글자를 만든다 (두 화면이 같은 값을 받았으니 같은 글자)
export function seedOf(game) {
  return `${game.board}|${game.round}|${game.winner}|${game.score.p1}:${game.score.p2}`;
}

// 씨앗으로 색종이 조각들을 정한다
export function makePieces(seedText, winner) {
  const rnd = seeded(hash(seedText));
  const main = WIN_COLORS[winner] || MIX;
  const pieces = [];
  for (let i = 0; i < COUNT; i++) {
    const fromLeft = i % 2 === 0; // 왼쪽 아래·오른쪽 아래에서 번갈아 쏜다
    pieces.push({
      x0: fromLeft ? 0.02 + rnd() * 0.1 : 0.88 + rnd() * 0.1,   // 화면 너비 비율
      y0: 1.02,                                                  // 화면 높이 비율 (아래 바깥)
      vx: (fromLeft ? 1 : -1) * (0.12 + rnd() * 0.28),           // 1초에 화면 너비의 몇 배
      vy: -(0.95 + rnd() * 0.55),                                // 1초에 화면 높이의 몇 배 (위로)
      delay: rnd() * 0.6,                                        // 초
      w: 6 + rnd() * 6,                                          // 픽셀
      h: 10 + rnd() * 8,
      spin: (rnd() - 0.5) * 14,                                  // 1초에 도는 각도(라디안)
      sway: rnd() * Math.PI * 2,
      color: rnd() < 0.7 ? main[Math.floor(rnd() * main.length)] : MIX[Math.floor(rnd() * MIX.length)],
    });
  }
  return pieces;
}

// 시작한 뒤 t 초일 때 조각 하나의 자리 (비율). 같은 t 면 어느 화면에서나 같다.
const GRAVITY = 1.1; // 화면 높이/초²
export function placeAt(p, t) {
  const s = t - p.delay;
  if (s < 0) return null;
  const drag = 1 - Math.min(0.6, s * 0.18); // 옆으로는 점점 느려진다
  return {
    x: p.x0 + p.vx * s * drag + Math.sin(p.sway + s * 5) * 0.012 * s,
    y: p.y0 + p.vy * s + 0.5 * GRAVITY * s * s,
    angle: p.spin * s,
    flip: Math.cos(p.sway + s * 9), // 뒤집히며 반짝이는 느낌
  };
}

let running = null;

// 화면 전체에 색종이를 날린다
export function launch(seedText, winner) {
  stop();
  const canvas = document.createElement("canvas");
  canvas.id = "confetti";
  canvas.setAttribute("aria-hidden", "true");
  Object.assign(canvas.style, {
    position: "fixed", inset: "0", width: "100vw", height: "100vh",
    pointerEvents: "none", zIndex: "50",
  });
  document.body.append(canvas);
  const ctx = canvas.getContext("2d");
  const pieces = makePieces(seedText, winner);
  const start = performance.now();
  // 확인 도구가 두 화면을 견줄 때 쓰는 표시
  document.body.dataset.confetti = `${hash(seedText)}:${pieces.length}`;
  document.body.dataset.confettiSeed = seedText;
  document.body.dataset.confettiWinner = winner;

  function frame(now) {
    const dpr = window.devicePixelRatio || 1;
    const W = window.innerWidth, H = window.innerHeight;
    if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const t = (now - start) / 1000;
    const fade = t > DURATION / 1000 - 0.8 ? Math.max(0, (DURATION / 1000 - t) / 0.8) : 1;
    ctx.globalAlpha = fade;
    for (const p of pieces) {
      const at = placeAt(p, t);
      if (!at || at.y > 1.1) continue;
      ctx.save();
      ctx.translate(at.x * W, at.y * H);
      ctx.rotate(at.angle);
      ctx.scale(1, Math.max(0.15, Math.abs(at.flip)));
      ctx.fillStyle = p.color;
      ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
      ctx.restore();
    }
    if (now - start < DURATION) running.raf = requestAnimationFrame(frame);
    else stop();
  }
  running = { canvas, raf: requestAnimationFrame(frame) };
}

export function stop() {
  if (!running) return;
  cancelAnimationFrame(running.raf);
  running.canvas.remove();
  running = null;
}
