/* The Qixi site's one script (Q0060): the example on the home page, and the sky at its top. Nothing is sent or kept. */
{
  const el = document.getElementById("ai");
  if (el) {
    const q = (s) => el.querySelector(s), tabs = [...el.querySelectorAll("[data-q]")];
    const SAYS = {
      add: ["Add a low-pass filter at about 160 Hz", "Done: R1 is 10k and C1 is 100 nF, which puts the corner at 159 Hz."],
      holes: ["Add screw holes to the lid", "Done: four 3.2 mm holes for M3 screws, in line with the holes in the board."],
      sim: ["Simulate it at 1 kHz", "At 1 kHz the output is about 16% of the input (−16 dB)."],
      fit: ["Does the board fit its case?", "Yes. The tallest part clears the lid by 2 mm, and all four holes line up."],
    };
    const DRAWS = { add: "A schematic: a resistor R1 from IN to OUT, and a capacitor C1 from OUT to ground", holes: "A lid with a screw hole in each corner", fit: "A board inside its case, with a screw hole in each corner" };
    DRAWS.sim = DRAWS.add;
    let on = "add", kept = null; // null: waiting, true: kept, false: dropped
    const edits = (k) => k === "add" || k === "holes";
    const draw = () => {
      q(".me").textContent = SAYS[on][0];
      q(".it").textContent = SAYS[on][1];
      el.classList.toggle("kept", kept === true || !edits(on));
      el.classList.toggle("gone", kept === false && edits(on));
      el.classList.toggle("m", on === "holes" || on === "fit");
      el.classList.toggle("fit", on === "fit");
      q("svg").setAttribute("aria-label", DRAWS[on]);
      q(".keep").style.visibility = edits(on) ? "visible" : "hidden";
      q(".keep span").textContent = kept === null ? "Drawn by your AI, waiting for you" : kept ? "Kept by you" : "Dropped";
      for (const b of tabs) b.setAttribute("aria-pressed", String(b.dataset.q === on));
    };
    for (const b of tabs) b.onclick = () => { on = b.dataset.q; kept = null; draw(); };
    for (const b of el.querySelectorAll("[data-keep]")) b.onclick = () => { kept = b.dataset.keep === "yes"; draw(); };
    draw();
  }
}
{
  // Zhinü weaves on one shore, Niulang and his ox wait on the other, and magpies fly in to make the bridge.
  const sky = document.getElementById("sky"), g = sky?.getContext("2d");
  if (g) {
    const still = matchMedia("(prefers-reduced-motion: reduce)"), phone = matchMedia("(max-width:560px)");
    const load = (name) => { const i = new Image(); i.src = `art/${name}.png`; return i; };
    const wide = load("night"), tall = load("night-phone"), wideStars = load("night-stars"), tallStars = load("night-phone-stars"), sheet = load("characters");
    const rnd = (n) => { const x = Math.sin(n * 127.1) * 43758.5; return x - Math.floor(x); };
    // z, b, o: where she, he and the ox stand (the ox also walks o[1] pixels); n magpies from l to r, a high; s stars.
    const PLACES = { phone: { z: [1, 178], b: [66, 180], o: [97, 3, 179], n: 7, l: 38, r: 80, a: 30, s: 18 }, wide: { z: [47, 176], b: [363, 177], o: [408, 26, 177], n: 17, l: 112, r: 352, a: 46, s: 60 } };
    // Where the words are, in the sky's own pixels (a box around each text, with some room): no star is drawn there.
    const starry = document.createElement("canvas"), sg = starry.getContext("2d");
    let words = [], low = 0;
    const free = (x, y) => !words.some((b) => x >= b[0] && x < b[2] && y >= b[1] && y < b[3]);
    const place = () => {
      const m = phone.matches, at = sky.getBoundingClientRect(), k = (m ? 130 : 480) / at.width, room = 10, range = document.createRange();
      words = [];
      for (const e of document.querySelectorAll(".hero nav a,.hero h1,.hero p,.hero .btn")) {
        range.selectNodeContents(e);
        const b = (e.matches(".btn") ? e : range).getBoundingClientRect();
        words.push([Math.floor((b.left - at.left - room) * k), Math.floor((b.top - at.top - room) * k), Math.ceil((b.right - at.left + room) * k), Math.ceil((b.bottom - at.top + room) * k)]);
      }
      low = Math.max(...words.map((b) => b[3]));
      starry.width = m ? 130 : 480;
      starry.height = m ? 250 : 230;
      sg.drawImage(m ? tallStars : wideStars, 0, 0);
      for (const b of words) sg.clearRect(b[0], b[1], b[2] - b[0], b[3] - b[1]);
    };
    let start = 0, last = 0, seen = true, running = false;
    const paint = (t) => {
      const m = phone.matches, W = m ? 130 : 480, H = m ? 250 : 230, P = m ? PLACES.phone : PLACES.wide;
      if (sky.width !== W || sky.height !== H) { sky.width = W; sky.height = H; }
      g.imageSmoothingEnabled = false;
      g.drawImage(m ? tall : wide, 0, 0);
      g.drawImage(starry, 0, 0);
      const put = (frame, x, y, w = 44) => g.drawImage(sheet, frame * 44, 0, w, 40, Math.round(x), Math.round(y - 40), w, 40);
      for (let i = 0; i < P.s; i++) { // stars that twinkle
        const a = Math.sin(t / 600 + i * 2.4);
        const x = Math.floor(rnd(i + 1) * W), y = Math.floor(m ? 112 + rnd(i + 99) * 45 : 5 + rnd(i + 99) * 120);
        if (a > 0.55 && free(x, y)) { g.fillStyle = a > 0.9 ? "#fff" : "#c4ceff"; g.fillRect(x, y, 1, 1); }
      }
      for (let i = 0; i < (m ? 14 : 26); i++) { // the river runs
        const u = (rnd(i + 7) + t / 9000) % 1, y = 196 + u * (H - 196), k = (y - 190) / (H - 190), h = 3 + k * k * W * 0.075;
        g.fillStyle = "#f2efff";
        g.fillRect(Math.round(W / 2 + 5 * Math.sin(y / 9) + (rnd(i + 50) * 2 - 1) * h * 0.8), Math.round(y), k > 0.5 ? 2 : 1, 1);
      }
      const c = t % 11000; // now and then a shooting star
      if (c > 7000 && c < 7700) {
        const f = (c - 7000) / 700;
        for (let i = 0; i < 9; i++) {
          const x = Math.round(W * (m ? 0.8 : 0.62) + (f * 70 - i * 2) * (m ? -0.8 : 1)), y = Math.round((m ? 60 : 52) + f * 26 - i * 0.75);
          if (free(x, y)) { g.fillStyle = `rgba(255,255,255,${(1 - i / 9) * (1 - f * 0.5)})`; g.fillRect(x, y, 1, 1); }
        }
      }
      put(Math.floor(t / 420) % 12, ...P.z);
      const bt = t % 7000;
      put(12 + (bt > 5200 ? 2 + (Math.floor(bt / 260) % 2) : t % 4200 < 160 ? 1 : 0), ...P.b);
      const far = P.o[1], w = (t / 420) % (far * 2), out = w < far;
      put(16 + (Math.floor(t / 420) % 2) + (out ? 2 : 0), P.o[0] + (out ? w : far * 2 - w), P.o[2], 30);
      for (let i = 0; i < P.n; i++) { // the magpies
        const f = i / (P.n - 1), e = Math.min(1, Math.max(0, (t - 900 + Math.abs(f - 0.5) * 900 - rnd(i) * 500) / 2200)), d = 1 - (1 - e) ** 3;
        const x = P.l + f * (P.r - P.l), y = (m ? 186 : 183) - P.a * Math.sin(Math.PI * f) + (e === 1 ? Math.round(Math.sin(t / 500 + i * 0.9)) : 0);
        // They come in from the sides, under the words.
        const sx = f < 0.5 ? -30 : W + 30, sy = Math.max(40 + rnd(i + 20) * 70, m || f < 0.5 ? Math.min(150, low + 26) : 0), X = Math.round(sx + (x - sx) * d), Y = Math.max(Math.round(sy + (y - sy) * d - Math.sin(d * Math.PI) * 18), m || f < 0.5 ? Math.min(Math.round(y), low + 3) : 0);
        const frame = 20 + (Math.floor(t / (e < 1 ? 110 : 240) + i) % 2);
        if (f < 0.5) { g.save(); g.translate(X + 10, 0); g.scale(-1, 1); put(frame, 0, Y + 7, 10); g.restore(); } else put(frame, X, Y + 7, 10);
      }
    };
    // Moves only while it is on screen, in a page being looked at, for someone who hasn't asked for less motion.
    const moves = () => seen && !document.hidden && !still.matches;
    const tick = (now) => {
      if (!moves()) { running = false; if (still.matches) paint(4000); return; }
      if (now - last > 70) { last = now; paint(now - start); }
      requestAnimationFrame(tick);
    };
    const wake = () => { if (!running) { running = true; requestAnimationFrame(tick); } };
    Promise.all([wide, tall, wideStars, tallStars, sheet].map((i) => i.decode())).then(() => {
      start = performance.now();
      place();
      wake();
      const sizes = new ResizeObserver(() => { place(); wake(); }); // another width, larger letters: the words move
      for (const e of document.querySelectorAll(".hero,.hero nav,.hero .txt,.hero .txt>*")) sizes.observe(e);
      new IntersectionObserver((e) => { seen = e[e.length - 1].isIntersecting; wake(); }).observe(sky);
      document.addEventListener("visibilitychange", wake);
      still.addEventListener("change", wake);
      phone.addEventListener("change", () => { place(); wake(); });
    });
  }
}
