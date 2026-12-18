/* ==========================================================================
   Jiya Ganwani: rippling water, moving wings and radiating glow

   How it works (in plain words):
   1. The painting is drawn on a <canvas> with WebGL, so the browser's graphics
      chip can bend it every frame.
   2. A small grid of numbers (the "water height") is updated 60 times a second.
      Moving the cursor pushes the water up, and the push spreads out as ripples.
   3. The slope of the water bends the picture a little, and adds a soft shine
      on the ripples. The angel is protected, so she only wobbles very slightly.
   ========================================================================== */

(function () {
  "use strict";

  const hero = document.querySelector(".hero");
  const canvas = document.getElementById("water");
  if (!hero || !canvas) return;

  // Visitors who asked for less motion just get the still painting.
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  if (reduceMotion.matches) return;

  // ---- Settings you can tweak -------------------------------------------
  const CONFIG = {
    // The painting. hero-data.js embeds a copy so this works from a double-clicked file.
    image: window.HERO_IMAGE_DATA || "assets/hero.webp",
    // Cut-out of the angel (white = angel). The ripples never touch anything white.
    mask: window.HERO_MASK_DATA || "assets/hero-mask.png",
    // Wing and glow maps (red = wings, green = tight halo around her, blue = wide halo)
    fx: window.HERO_FX_DATA || "assets/hero-fx.png",

    wingAmount: 0.035,      // how far the wings swing, in radians (0.035 is about 2 degrees; 0 = still)
    wingSeconds: 7,         // time for one slow wing beat (bigger = slower)
    glowAmount: 1,          // strength of the light radiating from her (0 = off, 1.5 = strong)
    glowSeconds: 5,         // time for one pulse of light

    gridRows: 150,         // water resolution (more = finer ripples, heavier)
    damping: 0.988,         // how fast ripples fade (closer to 1 = they last longer)
    bendStrength: 0.017,    // how much ripples bend the picture

    cursorRadius: 3.6,      // size of the push made by the cursor (in grid cells)
    cursorStrength: 1,      // multiplier for the cursor's push
    clickRadius: 6,         // size of the ring made by a click or tap
    clickStrength: 1.3,

    ambientMs: [2400, 4600]    // random tiny raindrops on the water: min and max wait
  };

  const gl = canvas.getContext("webgl", { alpha: false, antialias: false });
  if (!gl) return;   // no WebGL: the plain painting stays visible

  /* ---------- Shaders ---------- */
  const VERTEX = `
    attribute vec2 aPos;
    varying vec2 vUv;
    void main() {
      vUv = aPos * 0.5 + 0.5;
      gl_Position = vec4(aPos, 0.0, 1.0);
    }`;

  const FRAGMENT = `
    precision mediump float;
    varying vec2 vUv;
    uniform sampler2D uImage;   // the painting
    uniform sampler2D uWave;    // slope of the water (red = left/right, green = up/down)
    uniform sampler2D uMask;    // cut-out of the angel: white = angel, black = water
    uniform vec2 uScale;        // maps the screen onto the painting ("cover" fit)
    uniform vec2 uOffset;
    uniform float uStrength;
    uniform sampler2D uFx;      // red = wings, green = tight halo, blue = wide halo
    uniform float uAspect;      // width / height of the painting
    uniform float uWing;        // current wing angle (radians), computed in script.js
    uniform vec2 uPulse;        // current light pulse (x = close to her, y = further out), 0..1
    uniform float uGlow;        // overall glow strength

    // 1 on the angel, 0 on the water (soft edge). Coordinates: painting, y up.
    float angel(vec2 p) {
      return smoothstep(0.02, 0.5, texture2D(uMask, p).r);
    }

    // Turn a point around a pivot (done in real proportions, so wings turn rather than stretch)
    vec2 turn(vec2 p, vec2 pivot, float a) {
      vec2 d = (p - pivot) * vec2(uAspect, 1.0);
      float c = cos(a), s = sin(a);
      d = vec2(c * d.x - s * d.y, s * d.x + c * d.y);
      return pivot + d / vec2(uAspect, 1.0);
    }

    void main() {
      vec2 uv = vUv * uScale + uOffset;
      vec4 fx = texture2D(uFx, uv);

      // ---- Wings: each wing turns a little about its shoulder, mirrored left/right.
      //      Only pixels inside the wing map move, and the turn fades to nothing near the
      //      shoulder (only the outer part of each wing swings), so her body, head, hair and arms stay perfectly still.
      bool left = uv.x < 0.4965;
      vec2 pivot = left ? vec2(0.444, 0.705) : vec2(0.547, 0.705);
      float near = smoothstep(0.10, 0.28, length((uv - pivot) * vec2(uAspect, 1.0)));
      float w = fx.r * near;
      vec2 uvw = mix(uv, turn(uv, pivot, left ? -uWing : uWing), w);

      vec2 g = (texture2D(uWave, vec2(vUv.x, 1.0 - vUv.y)).rg - 0.5) * 2.0;
      float prot = angel(uvw);

      // Bend the picture by the slope of the water...
      vec2 shift = vec2(g.x, -g.y) * uStrength * uScale;
      // ...but never on the angel, and never in a way that would drag her into the water
      shift *= (1.0 - prot) * (1.0 - angel(uvw + shift));
      vec3 col = texture2D(uImage, uvw + shift).rgb;

      // Soft shine on the ripple crests, shadow on the other side
      float light = dot(g, normalize(vec2(-0.6, 0.8)));
      col += vec3(0.85, 0.95, 0.9) * pow(max(light, 0.0), 3.0) * 0.5 * (1.0 - prot);
      col *= 1.0 - max(-light, 0.0) * 0.18 * (1.0 - prot);

      // ---- Radiating glow: warm light that swells from her outline into the water and fades back.
      //      The two halos pulse slightly out of step, so the light seems to travel outward.
      float halo = fx.g * (0.26 + 0.34 * uPulse.x) + fx.b * (0.18 + 0.42 * uPulse.y);
      float onHer = mix(1.0, 0.3, prot);                // gentler on the angel herself, so her face stays clear
      vec3 glow = vec3(1.0, 0.92, 0.66) * halo * onHer * uGlow;
      col = 1.0 - (1.0 - col) * (1.0 - clamp(glow, 0.0, 0.9));   // "screen" blend: only ever brightens

      gl_FragColor = vec4(col, 1.0);
    }`;

  function compile(type, src) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      console.warn("Shader error:", gl.getShaderInfoLog(s));
      return null;
    }
    return s;
  }

  const vs = compile(gl.VERTEX_SHADER, VERTEX);
  const fs = compile(gl.FRAGMENT_SHADER, FRAGMENT);
  if (!vs || !fs) return;

  const program = gl.createProgram();
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return;
  gl.useProgram(program);

  // One rectangle that covers the whole canvas
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const aPos = gl.getAttribLocation(program, "aPos");
  gl.enableVertexAttribArray(aPos);
  gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

  const loc = {
    image: gl.getUniformLocation(program, "uImage"),
    wave: gl.getUniformLocation(program, "uWave"),
    mask: gl.getUniformLocation(program, "uMask"),
    fx: gl.getUniformLocation(program, "uFx"),
    aspect: gl.getUniformLocation(program, "uAspect"),
    wing: gl.getUniformLocation(program, "uWing"),
    pulse: gl.getUniformLocation(program, "uPulse"),
    glow: gl.getUniformLocation(program, "uGlow"),
    scale: gl.getUniformLocation(program, "uScale"),
    offset: gl.getUniformLocation(program, "uOffset"),
    strength: gl.getUniformLocation(program, "uStrength")
  };

  function makeTexture(unit) {
    const t = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }
  makeTexture(0);                // unit 0: painting
  makeTexture(1);                // unit 1: water slope
  makeTexture(2);                // unit 2: angel cut-out
  makeTexture(3);                // unit 3: wing and glow maps
  gl.uniform1i(loc.fx, 3);
  gl.uniform1i(loc.image, 0);
  gl.uniform1i(loc.wave, 1);
  gl.uniform1i(loc.mask, 2);

  /* ---------- Water simulation ---------- */
  let W = 0, H = 0;              // grid size
  let cur, prev, waveBytes;      // heights (now / before) and the bytes sent to the graphics chip
  let heroW = 1, heroH = 1;
  let imgW = 1, imgH = 1;        // size of the painting
  let activity = 0;              // >0 while there are ripples on the water

  function initGrid() {
    H = CONFIG.gridRows;
    W = Math.max(40, Math.round(H * (heroW / heroH)));
    cur = new Float32Array(W * H);
    prev = new Float32Array(W * H);
    waveBytes = new Uint8Array(W * H * 4);
    for (let i = 0; i < W * H; i++) { waveBytes[i * 4] = 128; waveBytes[i * 4 + 1] = 128; waveBytes[i * 4 + 3] = 255; }
    uploadWave();
  }

  function step() {
    // Each point becomes the average of its neighbours minus what it was before.
    // That single rule makes waves spread, bounce and slowly fade.
    const d = CONFIG.damping;
    for (let y = 1; y < H - 1; y++) {
      let i = y * W + 1;
      for (let x = 1; x < W - 1; x++, i++) {
        const n = (cur[i - 1] + cur[i + 1] + cur[i - W] + cur[i + W]) * 0.5 - prev[i];
        prev[i] = n * d;
      }
    }
    const t = cur; cur = prev; prev = t;
  }

  function encode() {
    // Turn the slope of the water into two bytes per point (red and green)
    const gain = 2.5;
    for (let y = 1; y < H - 1; y++) {
      let i = y * W + 1;
      for (let x = 1; x < W - 1; x++, i++) {
        let dx = (cur[i + 1] - cur[i - 1]) * gain;
        let dy = (cur[i + W] - cur[i - W]) * gain;
        dx = dx > 1 ? 1 : dx < -1 ? -1 : dx;
        dy = dy > 1 ? 1 : dy < -1 ? -1 : dy;
        const j = i * 4;
        waveBytes[j] = 128 + dx * 127;
        waveBytes[j + 1] = 128 + dy * 127;
      }
    }
  }

  function uploadWave() {
    gl.activeTexture(gl.TEXTURE1);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, W, H, 0, gl.RGBA, gl.UNSIGNED_BYTE, waveBytes);
  }

  // Push the water up in a smooth round bump
  function splash(gx, gy, radius, amount) {
    const cx = Math.round(gx), cy = Math.round(gy);
    const r = Math.ceil(radius);
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        const d = Math.sqrt(dx * dx + dy * dy);
        if (d >= radius) continue;
        const x = cx + dx, y = cy + dy;
        if (x < 1 || x >= W - 1 || y < 1 || y >= H - 1) continue;
        cur[y * W + x] += amount * 0.5 * (1 + Math.cos(Math.PI * d / radius));
      }
    }
    activity = Math.max(activity, 420);   // keep simulating for about 7 seconds
  }

  // Same, but in pixels relative to the hero
  function splashPx(x, y, radius, amount) {
    splash((x / heroW) * W, (y / heroH) * H, radius, amount);
  }

  /* ---------- Drawing ---------- */
  function draw() {
    // "cover" fit, with the painting anchored 30% from the top (same as the CSS fallback)
    const ca = heroW / heroH, ia = imgW / imgH;
    let sx = 1, sy = 1;
    if (ca > ia) sy = ia / ca; else sx = ca / ia;
    gl.uniform2f(loc.scale, sx, sy);
    gl.uniform2f(loc.offset, (1 - sx) * 0.5, (1 - sy) * 0.7);
    gl.uniform1f(loc.strength, CONFIG.bendStrength);

    // Slow wing beat: one main swing plus a smaller, faster flutter on top, so it feels alive rather than mechanical
    const t = performance.now() / 1000;
    const TAU = Math.PI * 2;
    const beat = Math.sin(TAU * t / CONFIG.wingSeconds) + 0.3 * Math.sin(TAU * t / (CONFIG.wingSeconds * 0.43) + 1.3);
    gl.uniform1f(loc.wing, CONFIG.wingAmount * beat / 1.3);
    gl.uniform1f(loc.aspect, imgW / imgH);

    // Light pulse: the far halo trails the close one a little, so the glow seems to travel outward
    const ph = TAU * t / CONFIG.glowSeconds;
    gl.uniform2f(loc.pulse, 0.5 + 0.5 * Math.sin(ph), 0.5 + 0.5 * Math.sin(ph - 1.4));
    gl.uniform1f(loc.glow, CONFIG.glowAmount);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  function resize() {
    heroW = hero.clientWidth || 1;
    heroH = hero.clientHeight || 1;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    canvas.width = Math.round(heroW * dpr);
    canvas.height = Math.round(heroH * dpr);
    gl.viewport(0, 0, canvas.width, canvas.height);
    initGrid();
  }

  /* ---------- Cursor ---------- */
  let lastPointer = null;

  hero.addEventListener("pointermove", (e) => {
    const r = hero.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    const now = performance.now();
    if (lastPointer) {
      const dist = Math.hypot(x - lastPointer.x, y - lastPointer.y);
      if (dist >= 1) {
        const speed = dist / Math.max(now - lastPointer.t, 8);          // pixels per millisecond
        const amount = Math.min(0.55, 0.1 + speed * 0.22) * CONFIG.cursorStrength;
        const cell = heroW / W;
        const n = Math.max(1, Math.ceil(dist / (cell * 2)));            // fill the gaps on fast moves
        for (let i = 1; i <= n; i++) {
          const t = i / n;
          splashPx(lastPointer.x + (x - lastPointer.x) * t, lastPointer.y + (y - lastPointer.y) * t,
                   CONFIG.cursorRadius, amount);
        }
      }
    }
    lastPointer = { x, y, t: now };
  });

  hero.addEventListener("pointerleave", () => { lastPointer = null; });

  // Click or tap: a bigger ring
  hero.addEventListener("pointerdown", (e) => {
    const r = hero.getBoundingClientRect();
    splashPx(e.clientX - r.left, e.clientY - r.top, CONFIG.clickRadius, CONFIG.clickStrength);
  });

  /* ---------- Things that ripple on their own ---------- */
  const rand = (a, b) => Math.random() * (b - a) + a;

  // Tiny raindrops
  function ambient() {
    setTimeout(() => {
      if (!document.hidden) splashPx(rand(0.05, 0.95) * heroW, rand(0.15, 0.95) * heroH, 3, 0.3);
      ambient();
    }, rand(CONFIG.ambientMs[0], CONFIG.ambientMs[1]));
  }

  /* ---------- Main loop ---------- */
  let last = performance.now(), acc = 0;
  function frame(now) {
    requestAnimationFrame(frame);
    if (document.hidden) { last = now; return; }
    const dt = Math.min(64, now - last);
    last = now;

    if (activity > 0) {
      acc += dt;
      while (acc >= 16.67 && activity > 0) { step(); acc -= 16.67; activity--; }
      encode();
      uploadWave();
    }
    // The wings and the glow move all the time, so the picture is redrawn every frame
    // (but not while the page is scrolled out of view)
    if (heroVisible) draw();
  }

  /* ---------- Start: load the painting, then go ---------- */
  function loadImage(src) {
    return new Promise((resolve, reject) => {
      const im = new Image();
      im.onload = () => resolve(im);
      im.onerror = () => reject(new Error("could not load " + src.slice(0, 40)));
      im.src = src;
    });
  }

  // Both the painting and the angel cut-out are needed. Without the cut-out the angel
  // would ripple too, so in that case the water effect stays off and the plain painting shows.
  // Stop drawing when the hero is scrolled out of view, to save battery
  let heroVisible = true;
  if ("IntersectionObserver" in window) {
    new IntersectionObserver((entries) => { heroVisible = entries[0].isIntersecting; }).observe(hero);
  }

  Promise.all([loadImage(CONFIG.image), loadImage(CONFIG.mask), loadImage(CONFIG.fx)]).then(([img, maskImg, fxImg]) => {
    try {
      imgW = img.naturalWidth;
      imgH = img.naturalHeight;
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      gl.activeTexture(gl.TEXTURE0);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, img);
      gl.activeTexture(gl.TEXTURE2);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, maskImg);
      gl.activeTexture(gl.TEXTURE3);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, fxImg);
    } catch (err) {
      // The browser refused to use the images (happens when they are loaded from a plain file).
      console.warn("Water effect off:", err.message);
      return;
    }
    resize();
    draw();
    canvas.classList.add("is-ready");
    requestAnimationFrame(frame);

    setTimeout(() => splashPx(heroW * 0.78, heroH * 0.55, 5, 0.9), 700);   // a first ring to show the water is alive
    ambient();

    let timer;
    window.addEventListener("resize", () => { clearTimeout(timer); timer = setTimeout(resize, 150); });
  }).catch((err) => {
    console.warn("Water effect off:", err.message);
  });
})();
