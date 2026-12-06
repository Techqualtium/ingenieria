/* =====================================================================
   Techqualtium · modelo fotovoltaico horario (comparador de orientaciones)
   Necesita /ingenieria/datos/sol-horario.js (SOL_ES).
   Todo lo que se muestra en pantalla sale de estas funciones.
   ===================================================================== */
const SOLAR = (() => {
  const DIAS_MES = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  const MESES = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];
  const RAD = Math.PI / 180;
  const AR = 0.16;          // pérdidas angulares, Martin y Ruiz (2001), vidrio estándar
  const IAM0 = 1 - Math.exp(-1 / AR);

  // Orientaciones de un caso: lista de [fracción de la potencia, inclinación °, azimut desde el sur ° (E = −90, O = +90)]
  function planos(c) {
    if (c.tipo === "eo") return [[0.5, c.incl, -90], [0.5, c.incl, 90]];
    if (c.tipo === "sur") return [[1, c.incl, 0]];
    return [[1, c.incl, c.az]];
  }

  // Irradiancia en el plano (W/m²) para un punto [cenit, azimut solar (N=0), DNI, DHI]
  function poa(p, incl, azSur, albedo) {
    if (!p) return 0;
    const [z, as, dni, dhi] = p;
    const zr = z * RAD, b = incl * RAD, azN = (180 + azSur) * RAD;
    const cosZ = Math.cos(zr);
    const ghi = dni * Math.max(0, cosZ) + dhi;
    const cosT = cosZ * Math.cos(b) + Math.sin(zr) * Math.sin(b) * Math.cos(as * RAD - azN);
    const iam = cosT > 0 ? (1 - Math.exp(-cosT / AR)) / IAM0 : 0;
    const directa = dni * Math.max(0, cosT) * iam;
    const difusa = dhi * (1 + Math.cos(b)) / 2;            // cielo isótropo (Liu y Jordan)
    const suelo = ghi * albedo * (1 - Math.cos(b)) / 2;
    return directa + difusa + suelo;
  }

  // kWh por kWp y por hora (sin calibrar): [12 meses][24 horas], hora h = de h:00 a h+1:00 local
  function perfilBruto(ciudad, caso, albedo) {
    const pl = planos(caso);
    return ciudad.m.map(mes => {
      const h = new Array(24).fill(0);
      for (let i = 0; i < 48; i++) {
        let g = 0;
        for (const [f, inc, az] of pl) g += f * poa(mes.d[i], inc, az, albedo);
        h[i >> 1] += g / 1000 * 0.5;                          // dos medias horas
      }
      return h;
    });
  }
  const anual = perf => perf.reduce((s, h, m) => s + DIAS_MES[m] * h.reduce((a, b) => a + b, 0), 0);

  // Calibración por ciudad. Devuelve 12 factores (uno por mes).
  // - Si hay datos mensuales de PVGIS (PVGIS_MES): k_mes = E_mes(PVGIS) / E_mes(modelo) para su misma orientación.
  // - Si no: un único factor para que el sur con la inclinación óptima dé el kWh/kWp anual de PVGIS 5.3.
  const _k = {};
  function calibracion(ciudad, albedo) {
    const key = ciudad.n + "|" + albedo;
    if (_k[key]) return _k[key];
    const ref = typeof PVGIS_MES !== "undefined" ? PVGIS_MES[ciudad.n] : null;
    if (ref) {
      const raw = perfilBruto(ciudad, { tipo: "az", incl: ref.incl, az: ref.az }, albedo);
      _k[key] = raw.map((h, m) => ref.em[m] / (DIAS_MES[m] * h.reduce((a, b) => a + b, 0)));
    } else {
      const k = ciudad.pvgis / anual(perfilBruto(ciudad, { tipo: "sur", incl: ciudad.bopt }, albedo));
      _k[key] = new Array(12).fill(k);
    }
    return _k[key];
  }
  const calibracionMensual = c => typeof PVGIS_MES !== "undefined" && !!PVGIS_MES[c.n];

  // Perfiles de consumo DE EJEMPLO (forma ilustrativa, no medida). Pesos relativos por hora 0..23.
  const PERFILES = {
    fuera:  { n: "Fuera de casa de día", w: [2.6,2.2,2.0,1.9,1.9,2.0,2.8,4.6,4.2,2.8,2.6,2.6,2.8,3.4,3.6,3.0,2.9,3.4,4.6,5.8,6.8,7.2,6.0,4.0] },
    casa:   { n: "En casa o teletrabajo", w: [2.6,2.2,2.0,1.9,1.9,2.0,2.6,3.8,4.2,4.0,4.0,4.2,4.6,5.2,4.8,4.0,3.8,4.0,4.8,5.6,6.4,6.6,5.4,3.8] },
    mediodia: { n: "Lavadora y lavavajillas al mediodía", w: [2.6,2.2,2.0,1.9,1.9,2.0,2.8,4.4,4.0,2.8,3.4,4.8,5.4,5.6,5.0,3.4,2.9,3.2,4.2,5.0,5.8,6.0,5.2,3.8] }
  };
  function consumoHorario(kwhAnio, pesos) {
    const s = pesos.reduce((a, b) => a + b, 0) || 1, dia = kwhAnio / 365;
    return pesos.map(w => dia * w / s);                        // kWh en cada hora, igual todos los días
  }

  // Resultado de un caso
  function calcular(ciudad, caso, kwp, albedo, cons) {
    const k = calibracion(ciudad, albedo);
    const prod = perfilBruto(ciudad, caso, albedo).map((h, m) => h.map(v => v * k[m] * kwp));   // kWh/h = kW medios
    let total = 0, auto = 0, pico = 0;
    const mensual = prod.map((h, m) => {
      let e = 0;
      h.forEach((v, i) => { e += v; pico = Math.max(pico, v); if (cons) auto += DIAS_MES[m] * Math.min(v, cons[i]); });
      total += DIAS_MES[m] * e;
      return DIAS_MES[m] * e;
    });
    const consAnio = cons ? cons.reduce((a, b) => a + b, 0) * 365 : 0;
    return { prod, mensual, total, especifico: total / kwp, pico, k,
             auto, autoPct: cons ? auto / total : null, cobertura: cons ? auto / consAnio : null,
             excedente: cons ? total - auto : null, consAnio };
  }

  // ---------------- Dibujo: casa con paneles (vista 3D ortográfica) ----------------
  const V = {
    sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
    mul: (a, s) => [a[0] * s, a[1] * s, a[2] * s], dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
    cross: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
    norm: a => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; }
  };
  // vector unitario hacia el sol (x = este, y = norte, z = arriba)
  function solVec(p) { if (!p) return null; const z = p[0] * RAD, a = p[1] * RAD; return [Math.sin(z) * Math.sin(a), Math.sin(z) * Math.cos(a), Math.cos(z)]; }
  // punto interpolado para una hora decimal
  function puntoSol(mes, hora) {
    const x = hora * 2 - 0.5, i = Math.floor(x), f = x - i;
    const a = mes.d[Math.max(0, Math.min(47, i))], b = mes.d[Math.max(0, Math.min(47, i + 1))];
    if (!a || !b) return a || b || null;
    let da = b[1] - a[1]; if (da > 180) da -= 360; if (da < -180) da += 360;
    return [a[0] + (b[0] - a[0]) * f, a[1] + da * f, a[2] + (b[2] - a[2]) * f, a[3] + (b[3] - a[3]) * f];
  }

  function dibujarCasa(cv, caso, mes, hora, opts = {}) {
    const g = cv.getContext("2d"), W = cv.width, H = cv.height;
    const albedo = opts.albedo ?? 0.2, px = opts.px || 1;
    const p = puntoSol(mes, hora), s = solVec(p);
    const dia = s && s[2] > 0.01;
    // cielo y suelo
    const sky = g.createLinearGradient(0, 0, 0, H * .62);
    if (dia) { sky.addColorStop(0, "#bfe0ff"); sky.addColorStop(1, "#eef7ff"); } else { sky.addColorStop(0, "#26354a"); sky.addColorStop(1, "#48607c"); }
    g.fillStyle = sky; g.fillRect(0, 0, W, H);
    // cámara: desde el sur-sureste, elevada
    const azc = 200 * RAD, el = 32 * RAD;
    const d = [Math.sin(azc) * Math.cos(el), Math.cos(azc) * Math.cos(el), Math.sin(el)];
    const right = [-Math.cos(azc), Math.sin(azc), 0], up = V.cross(d, right);
    const sc = Math.min(W, H * 1.35) / 23, cx = W / 2, cy = H * .64;
    const P = q => [cx + V.dot(q, right) * sc, cy - V.dot(q, up) * sc];
    const poly = (pts, fill, stroke) => { g.beginPath(); pts.forEach((q, i) => { const [x, y] = P(q); i ? g.lineTo(x, y) : g.moveTo(x, y); }); g.closePath(); if (fill) { g.fillStyle = fill; g.fill(); } if (stroke) { g.strokeStyle = stroke; g.lineWidth = 1; g.stroke(); } };
    // suelo (césped) con rosa de los vientos
    g.fillStyle = dia ? "#cfe7c2" : "#5d7360";
    g.beginPath(); for (let i = 0; i <= 40; i++) { const t = i / 40 * 2 * Math.PI, [x, y] = P([Math.cos(t) * 11.5, Math.sin(t) * 11.5, 0]); i ? g.lineTo(x, y) : g.moveTo(x, y); } g.fill();
    g.font = `600 ${Math.round(12 * px)}px "IBM Plex Mono", monospace`; g.textAlign = "center"; g.textBaseline = "middle";
    for (const [lbl, v] of [["N", [0, 10.3, 0]], ["S", [0, -10.3, 0]], ["E", [10.3, 0, 0]], ["O", [-10.3, 0, 0]]]) { const [x, y] = P(v); g.fillStyle = lbl === "S" ? "#b13a26" : "#41604a"; g.fillText(lbl, x, y); }
    // casa en marco local: u = a lo largo de la cumbrera, v = hacia la cara con paneles
    const pl = planos(caso), incl = Math.max(5, Math.min(55, caso.incl));
    const azFront = caso.tipo === "eo" ? 90 : (caso.tipo === "sur" ? 0 : caso.az);   // desde el sur
    const azN = (180 + azFront) * RAD;
    const vdir = [Math.sin(azN), Math.cos(azN), 0], udir = [Math.cos(azN), -Math.sin(azN), 0];
    const L = 5.2, Dh = 3.6, hw = 2.9, rise = Dh * Math.tan(incl * RAD);
    const at = (u, v, z) => V.add(V.add(V.mul(udir, u), V.mul(vdir, v)), [0, 0, z]);
    const faces = [];
    const sunL = n => dia ? 0.62 + 0.38 * Math.max(0, V.dot(n, s)) : 0.55;
    const shade = (rgb, f) => `rgb(${rgb.map(c => Math.round(c * f)).join(",")})`;
    // sombra
    if (dia && s[2] > 0.05) {
      const k = -1 / s[2], sh = q => [q[0] + s[0] * q[2] * k, q[1] + s[1] * q[2] * k, 0];
      const top = [at(-L, 0, hw + rise), at(L, 0, hw + rise)];
      const base = [at(-L, -Dh, 0), at(L, -Dh, 0), at(L, Dh, 0), at(-L, Dh, 0)];
      const pts = [...base, ...base.map(q => sh([q[0], q[1], hw])), ...top.map(sh)];
      const pr = pts.map(P); // envolvente convexa sencilla
      pr.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
      const lo = [], hi = [];
      for (const q of pr) { while (lo.length > 1 && cr(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
      for (const q of pr.slice().reverse()) { while (hi.length > 1 && cr(hi[hi.length - 2], hi[hi.length - 1], q) <= 0) hi.pop(); hi.push(q); }
      const hull = lo.slice(0, -1).concat(hi.slice(0, -1));
      g.fillStyle = "rgba(30,50,40,.22)"; g.beginPath(); hull.forEach(([x, y], i) => i ? g.lineTo(x, y) : g.moveTo(x, y)); g.closePath(); g.fill();
    }
    const wall = [244, 238, 226], roofC = [184, 92, 70];
    const addFace = (pts, n, fill) => faces.push({ pts, n, fill });
    // paredes
    addFace([at(-L, Dh, 0), at(L, Dh, 0), at(L, Dh, hw), at(-L, Dh, hw)], vdir, wall);
    addFace([at(L, -Dh, 0), at(-L, -Dh, 0), at(-L, -Dh, hw), at(L, -Dh, hw)], V.mul(vdir, -1), wall);
    addFace([at(L, Dh, 0), at(L, -Dh, 0), at(L, -Dh, hw), at(L, 0, hw + rise), at(L, Dh, hw)], udir, wall);
    addFace([at(-L, -Dh, 0), at(-L, Dh, 0), at(-L, Dh, hw), at(-L, 0, hw + rise), at(-L, -Dh, hw)], V.mul(udir, -1), wall);
    // tejado (dos aguas, con un pequeño alero)
    const e = 0.35, nF = V.norm(V.add(V.mul(vdir, Math.sin(incl * RAD)), [0, 0, Math.cos(incl * RAD)])), nB = V.norm(V.add(V.mul(vdir, -Math.sin(incl * RAD)), [0, 0, Math.cos(incl * RAD)]));
    const ev = e * Math.tan(incl * RAD);
    addFace([at(-L - e, Dh + e, hw - ev), at(L + e, Dh + e, hw - ev), at(L + e, 0, hw + rise), at(-L - e, 0, hw + rise)], nF, roofC);
    addFace([at(L + e, -Dh - e, hw - ev), at(-L - e, -Dh - e, hw - ev), at(-L - e, 0, hw + rise), at(L + e, 0, hw + rise)], nB, roofC);
    // ventanas y puerta como caras planas pegadas a la pared delantera/trasera
    const win = (side, u0, u1, z0, z1) => { const v = side * (Dh + 0.02), n = V.mul(vdir, side); addFace([at(u0, v, z0), at(u1, v, z0), at(u1, v, z1), at(u0, v, z1)], n, [120, 170, 205]); };
    win(1, -3.6, -2.0, 1.2, 2.2); win(1, 2.0, 3.6, 1.2, 2.2); win(-1, -3.6, -2.0, 1.2, 2.2); win(-1, 2.0, 3.6, 1.2, 2.2);
    // paneles
    const panelSlopes = caso.tipo === "eo" ? [[1, nF], [-1, nB]] : [[1, nF]];
    const panelFaces = [];
    for (const [side, n] of panelSlopes) {
      const cols = 5, rows = 2, uu = (2 * L - 1.4) / cols, gapU = 0.12;
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
        const u0 = -L + 0.7 + c * uu + gapU / 2, u1 = u0 + uu - gapU;
        const v0 = side * (Dh * (0.1 + r * 0.43)), v1 = side * (Dh * (0.1 + r * 0.43 + 0.39));
        const z = vv => hw + rise * (1 - Math.abs(vv) / Dh) + 0.06;
        const pts = [at(u0, v0, z(v0)), at(u1, v0, z(v0)), at(u1, v1, z(v1)), at(u0, v1, z(v1))];
        panelFaces.push({ pts, n, panel: true, plane: side === 1 ? 0 : 1 });
      }
    }
    const all = faces.concat(panelFaces).filter(f => V.dot(f.n, d) > -0.02);
    const depth = f => f.pts.reduce((a, q) => a + V.dot(q, d), 0) / f.pts.length + (f.panel ? 0.5 : 0);
    all.sort((a, b) => depth(a) - depth(b));
    const pls = planos(caso);
    for (const f of all) {
      if (f.panel) {
        const [, inc, az] = pls[Math.min(f.plane, pls.length - 1)];
        const irr = poa(p, inc, az, albedo), t = Math.min(1, irr / 1000);
        const base = [28 + 60 * t, 52 + 90 * t, 92 + 80 * t];
        poly(f.pts, shade(base, 1), "rgba(220,230,240,.9)");
      } else poly(f.pts, shade(f.fill, sunL(f.n)), "rgba(60,60,60,.25)");
    }
    // sol
    if (dia) {
      const R = 13, sp = P(V.mul(s, R)), hc = P([0, 0, hw + rise / 2]);
      const m = 12 * px, [sx, sy] = [Math.max(m, Math.min(W - m, sp[0])), Math.max(m, Math.min(H - m, sp[1]))];
      g.strokeStyle = "rgba(240,165,0,.55)"; g.lineWidth = 2; g.setLineDash([5, 5]); g.beginPath(); g.moveTo(sx, sy); g.lineTo(hc[0], hc[1]); g.stroke(); g.setLineDash([]);
      g.fillStyle = "#f0a500"; g.beginPath(); g.arc(sx, sy, Math.max(sc * 1.1, 7 * px), 0, 7); g.fill();
    }
    return dia ? pls.reduce((acc, [f, inc, az]) => acc + f * poa(p, inc, az, albedo), 0) : 0;
  }

  // ---------------- Gráfica diaria ----------------
  function dibujarDia(cv, series, cons, opts = {}) {
    const g = cv.getContext("2d"), W = cv.width, H = cv.height;
    const f = opts.font || 1, padL = 54 * f, padR = 14 * f, padT = 16 * f, padB = 34 * f;
    g.clearRect(0, 0, W, H); g.fillStyle = "#fffdf8"; g.fillRect(0, 0, W, H);
    const max = Math.max(0.1, ...series.flatMap(s => s.v), ...(cons || [])) * 1.12;
    const X = h => padL + h / 24 * (W - padL - padR), Y = v => H - padB - v / max * (H - padT - padB);
    g.strokeStyle = "#e8edf1"; g.lineWidth = 1; g.fillStyle = "#5d6c79"; g.font = `${12 * f}px "IBM Plex Mono", monospace`; g.textAlign = "right"; g.textBaseline = "middle";
    const step = max > 4 ? 1 : max > 2 ? 0.5 : max > 1 ? 0.25 : 0.1;
    for (let v = 0; v <= max; v += step) { g.beginPath(); g.moveTo(padL, Y(v)); g.lineTo(W - padR, Y(v)); g.stroke(); g.fillText(v.toLocaleString("es-ES", { maximumFractionDigits: 2 }), padL - 6 * f, Y(v)); }
    g.textAlign = "center"; g.textBaseline = "top";
    for (let h = 0; h <= 24; h += 3) { g.fillText(String(h).padStart(2, "0") + "h", X(h), H - padB + 8 * f); }
    g.save(); g.translate(12 * f, padT + (H - padT - padB) / 2); g.rotate(-Math.PI / 2); g.textBaseline = "top"; g.fillText("kW", 0, 0); g.restore();
    const stepPath = (v, close) => { g.beginPath(); g.moveTo(X(0), Y(close ? 0 : v[0])); v.forEach((y, h) => { g.lineTo(X(h), Y(y)); g.lineTo(X(h + 1), Y(y)); }); if (close) g.lineTo(X(24), Y(0)); };
    if (cons) {
      for (const s of series) { const ov = s.v.map((v, i) => Math.min(v, cons[i])); stepPath(ov, true); g.closePath(); g.fillStyle = s.soft; g.fill(); }
      stepPath(cons); g.strokeStyle = "#0f9d74"; g.lineWidth = 2.5 * f; g.setLineDash([7 * f, 5 * f]); g.stroke(); g.setLineDash([]);
    }
    const smooth = v => { g.beginPath(); for (let i = 0; i <= 48; i++) { const h = i / 2; const k = Math.min(23, Math.floor(h - 0.5 < 0 ? 0 : h - 0.5)); const t = h - 0.5 - k; const a = v[Math.max(0, k)], b = v[Math.min(23, k + 1)]; const y = h < 0.5 ? v[0] : h > 23.5 ? v[23] : a + (b - a) * t; i ? g.lineTo(X(h), Y(y)) : g.moveTo(X(h), Y(y)); } };
    for (const s of series) { smooth(s.v); g.strokeStyle = s.color; g.lineWidth = 3 * f * (s.w || 1); g.stroke(); }
    if (opts.hora != null) { g.strokeStyle = "rgba(240,165,0,.9)"; g.lineWidth = 2 * f; g.beginPath(); g.moveTo(X(opts.hora), padT); g.lineTo(X(opts.hora), H - padB); g.stroke(); }
  }

  function dibujarMeses(cv, series, opts = {}) {
    const g = cv.getContext("2d"), W = cv.width, H = cv.height, f = opts.font || 1;
    const padL = 54 * f, padR = 10 * f, padT = 12 * f, padB = 30 * f;
    g.fillStyle = "#fffdf8"; g.fillRect(0, 0, W, H);
    const max = Math.max(1, ...series.flatMap(s => s.v)) * 1.1;
    const cw = (W - padL - padR) / 12, Y = v => H - padB - v / max * (H - padT - padB);
    g.strokeStyle = "#e8edf1"; g.fillStyle = "#5d6c79"; g.font = `${12 * f}px "IBM Plex Mono", monospace`; g.textAlign = "right"; g.textBaseline = "middle";
    const step = [50, 100, 200, 250, 500, 1000, 2000].find(s => max / s <= 5) || 5000;
    for (let v = 0; v <= max; v += step) { g.beginPath(); g.moveTo(padL, Y(v)); g.lineTo(W - padR, Y(v)); g.stroke(); g.fillText(v.toLocaleString("es-ES"), padL - 6 * f, Y(v)); }
    g.textAlign = "center"; g.textBaseline = "top";
    "EFMAMJJASOND".split("").forEach((m, i) => {
      const bw = cw * 0.36;
      series.forEach((s, k) => { const x = padL + i * cw + cw * 0.12 + k * bw; g.fillStyle = s.color; g.fillRect(x, Y(s.v[i]), bw - 2, H - padB - Y(s.v[i])); });
      g.fillStyle = opts.mes === i ? "#13202b" : "#5d6c79"; g.font = `${opts.mes === i ? "600 " : ""}${12 * f}px "IBM Plex Mono", monospace`; g.fillText(m, padL + i * cw + cw / 2, H - padB + 8 * f);
    });
    g.save(); g.translate(10 * f, padT); g.textAlign = "left"; g.fillStyle = "#5d6c79"; g.fillText("kWh/mes", 0, 0); g.restore();
  }

  return { DIAS_MES, MESES, PERFILES, planos, poa, perfilBruto, calibracion, calibracionMensual, consumoHorario, calcular, puntoSol, dibujarCasa, dibujarDia, dibujarMeses };
})();
