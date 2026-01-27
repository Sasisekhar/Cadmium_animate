let DATA = null,
  idx = 0,
  timer = null,
  connectMode = false,
  pending = null,
  zoom = 1;
const layoutKey = "cadmium_v5_layout";

let panX = 0, panY = 0, isPanning = false, panSX = 0, panSY = 0, panStartX = 0, panStartY = 0, playMode = 'time'; // 'time' | 'event'

const els = {
  file: document.getElementById("file"),
  hierarchyFile: document.getElementById("hierarchyFile"),
  toggleHierarchy: document.getElementById("toggleHierarchy"),
  dz: document.getElementById("dz"),
  newCsv: document.getElementById("newCsv"),
  theme: document.getElementById("theme"),
  fileInfo: document.getElementById("fileInfo"),
  play: document.getElementById("play"),
  pause: document.getElementById("pause"),
  next: document.getElementById("next"),
  prev: document.getElementById("prev"),
  slider: document.getElementById("slider"),
  timeLabel: document.getElementById("timeLabel"),
  speed: document.getElementById("speed"),
  stage: document.getElementById("stage"),
  inner: document.getElementById("inner"),
  wires: document.getElementById("wires"),
  modeBtn: document.getElementById("modeConnect"),
  clearLinks: document.getElementById("clearLinks"),
  goto: document.getElementById("goto"),
  gotoBtn: document.getElementById("gotoBtn"),
  zoomIn: document.getElementById("zoomIn"),
  zoomOut: document.getElementById("zoomOut"),
  zoomReset: document.getElementById("zoomReset"),
  modal: document.getElementById("modal"),
  portRows: document.getElementById("portRows"),
  addIn: document.getElementById("addIn"),
  addOut: document.getElementById("addOut"),
  savePorts: document.getElementById("savePorts"),
  closeModal: document.getElementById("closeModal"),
  modeTime: document.getElementById("modeTime"),
  modeEvent: document.getElementById("modeEvent"),
};


// ===== Hierarchy state =====
let hierarchyData = null;
let hierarchyEnabled = false;

// Maps leafName -> full.path.in.tree
const leafToFullPath = new Map();

// Maps full.path.in.tree -> DOM node
const pathToDomNode = new Map();

// ===== Hierarchy JSON handling =====
els.hierarchyFile.addEventListener("change", async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  try {
    hierarchyData = JSON.parse(await f.text());
    alert("Hierarchy JSON loaded.");
  } catch (err) {
    alert("Invalid hierarchy JSON");
    console.error(err);
  }
});

els.toggleHierarchy.onclick = () => {
  hierarchyEnabled = !hierarchyEnabled;
  els.toggleHierarchy.textContent = "Hierarchy: " + (hierarchyEnabled ? "ON" : "OFF");
  rebuildScene();
};

function rebuildScene() {
  if (!DATA) return;

  if (hierarchyEnabled && hierarchyData) {
    buildNodesFromHierarchy(hierarchyData);
  } else {
    buildNodes(DATA.models);
  }

  setMode(playMode);
  render(0);
}

function indexHierarchy(node, parentPath) {
  const fullPath = parentPath ? parentPath + "." + node.id : node.id;

  if (node.type === "atomic") {
    // Map leaf name -> full path
    leafToFullPath.set(node.id, fullPath);
  }

  if (node.children) {
    for (const ch of node.children) {
      indexHierarchy(ch, fullPath);
    }
  }
}

function buildNodesFromHierarchy(tree) {
  resetUI();
  els.dz.style.display = "none";

  leafToFullPath.clear();
  pathToDomNode.clear();

  // Build index first
  indexHierarchy(tree, "");

  // Recursively build DOM
  const rootX = 40, rootY = 80;
  buildTreeRec(tree, "", rootX, rootY);
}

function buildTreeRec(node, parentPath, x, y) {
  const fullPath = parentPath ? parentPath + "." + node.id : node.id;

  // Create visual node
  const nodeKey = fullPath;   // unique key
  createNode(nodeKey, x, y);
  const obj = nodes.get(nodeKey);

  // But display only short name:
  obj.el.querySelector(".title").textContent = node.id;
  const el = obj.el;

  el.dataset.fullPath = fullPath;
  pathToDomNode.set(fullPath, el);

  if (node.type === "coupled") {
    el.classList.add("coupled");

    // Add collapse button
    const hdr = el.querySelector(".hdr");
    const btn = document.createElement("button");
    btn.textContent = "−";
    btn.onclick = () => {
      el.classList.toggle("collapsed");
      btn.textContent = el.classList.contains("collapsed") ? "+" : "−";
    };
    hdr.appendChild(btn);
  }

  // Simple grid layout of children
  if (node.children && node.children.length) {
    const baseX = x + 40;
    const baseY = y + 120;
    let col = 0, row = 0;

    for (const ch of node.children) {
      const cx = baseX + col * 280;
      const cy = baseY + row * 200;

      buildTreeRec(ch, fullPath, cx, cy);

      col++;
      if (col >= 3) {
        col = 0;
        row++;
      }
    }
  }
}


// ===== Nodes / Ports / Links =====
const nodes = new Map();
let links = [];

function resetUI() {
  for (const n of nodes.values()) n.el.remove();
  nodes.clear();
  links = [];
  els.wires.innerHTML = `<defs>
    <marker id="arrow" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 0 L 10 5 L 0 10 z"></path>
    </marker></defs>`;
  els.slider.max = 0;   // was using DATA.times / DATA.events
  els.slider.value = 0;
  els.timeLabel.innerHTML = "t = <b>—</b> (0/0)";
  els.fileInfo.textContent = "";
}

function createNode(name, x, y, ports, size) {
  const n = document.createElement("div");
  n.className = "node";
  n.style.left = (x || 40) + "px";
  n.style.top = (y || 80) + "px";
  if (size) {
    n.style.width = size.w + "px";
    n.style.height = size.h + "px";
  }
  n.innerHTML = `
    <div class="hdr">
      <div class="title">${name}</div>
      <div style="display:flex;gap:6px;align-items:center;">
        <span class="badge">idle</span>
        <button class="edit">Ports</button>
      </div>
    </div>
    <div class="content"><div class="state">—</div></div>
    <div class="ports"></div>
    <div class="resizer" title="Resize"></div>
  `;
  els.inner.appendChild(n);

  const hdr = n.querySelector(".hdr");
  const content = n.querySelector(".content");
  const badge = n.querySelector(".badge");
  const portsBox = n.querySelector(".ports");

  // Drag
  let dragging = false,
    sx = 0,
    sy = 0,
    bx = 0,
    by = 0;
  hdr.addEventListener("mousedown", (e) => {
    dragging = true;
    sx = e.clientX;
    sy = e.clientY;
    bx = parseFloat(n.style.left || "0");
    by = parseFloat(n.style.top || "0");
    hdr.style.cursor = "grabbing";
    e.preventDefault();
  });
  window.addEventListener("mousemove", (e) => {
    if (!dragging) return;
    const dx = (e.clientX - sx) / zoom,
      dy = (e.clientY - sy) / zoom;
    n.style.left = bx + dx + "px";
    n.style.top = by + dy + "px";
    updateAllWires();
  });
  window.addEventListener("mouseup", () => {
    if (dragging) {
      dragging = false;
      hdr.style.cursor = "grab";
      saveLayout();
    }
  });

  // Resize
  const res = n.querySelector(".resizer");
  let resizing = false,
    rw = 0,
    rh = 0,
    rsx = 0,
    rsy = 0;
  res.addEventListener("mousedown", (e) => {
    resizing = true;
    rsx = e.clientX;
    rsy = e.clientY;
    rw = n.clientWidth;
    rh = n.clientHeight;
    e.preventDefault();
    e.stopPropagation();
  });
  window.addEventListener("mousemove", (e) => {
    if (!resizing) return;
    const dw = (e.clientX - rsx) / zoom,
      dh = (e.clientY - rsy) / zoom;
    n.style.width = Math.max(200, rw + dw) + "px";
    n.style.height = Math.max(140, rh + dh) + "px";
    layoutPorts(name);
    updateAllWires();
  });
  window.addEventListener("mouseup", () => {
    if (resizing) {
      resizing = false;
      saveLayout();
    }
  });

  // Ports click
  portsBox.addEventListener("click", (e) => {
    const btn = e.target.closest(".port");
    if (!btn) return;
    const side = btn.dataset.side,
      pid = btn.dataset.pid;
    if (!connectMode) return;
    if (side === "out") {
      pending = { node: name, side, pid };
      btn.classList.add("pending");
    }
    if (side === "in" && pending) {
      addLink(pending.node, pending.pid, name, pid);
      document
        .querySelectorAll(".port.pending")
        .forEach((p) => p.classList.remove("pending"));
      pending = null;
    }
    e.stopPropagation();
  });

  // Port editor
  n.querySelector(".edit").onclick = () => openPortEditor(name);

  nodes.set(name, {
    el: n,
    hdr,
    content,
    badge,
    ports: ports || {
      in: [{ id: "in", name: "in" }],
      out: [{ id: "out", name: "out" }],
    },
    size: size || null,
  });
  layoutPorts(name);
}

function getTextWidth(text, font) {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  ctx.font = font || "12px sans-serif";
  return ctx.measureText(text).width;
}

function layoutPorts(name) {
  const obj = nodes.get(name);
  const box = obj.el.querySelector(".ports");
  box.innerHTML = "";
  const H = obj.el.clientHeight;

  const pin = obj.ports.in,
    pout = obj.ports.out;
  const inCount = Math.max(1, pin.length),
    outCount = Math.max(1, pout.length);
  // In ports (left side)
  pin.forEach((p, i) => {
    const y = ((i + 1) / (inCount + 1)) * H;
    const d = document.createElement("div");
    d.className = "port in";
    d.dataset.side = "in";
    d.dataset.pid = p.id;
    d.style.left = "-6px";
    d.style.top = `${y - 6}px`;
    const lab = document.createElement("div");
    lab.className = "port-label";
    lab.textContent = p.name;

    // Position above the port circle
    lab.style.position = "absolute";
    lab.style.left = `${-1 * Math.ceil(getTextWidth(p.name)) - 5}px`;
    lab.style.top = `${y - 5}px`; // move up from port
    lab.style.whiteSpace = "nowrap"; // keep text in one line

    box.appendChild(d);
    box.appendChild(lab);
  });
  // Out ports (right side)
  pout.forEach((p, i) => {
    const y = ((i + 1) / (outCount + 1)) * H;
    const d = document.createElement("div");
    d.className = "port out";
    d.dataset.side = "out";
    d.dataset.pid = p.id;
    d.style.right = "-6px";
    d.style.top = `${y - 6}px`;
    const lab = document.createElement("div");
    lab.className = "port-label";
    lab.textContent = p.name;
    // Position above the port circle
    lab.style.position = "absolute";
    lab.style.right = `${-1 * Math.ceil(getTextWidth(p.name)) - 5}px`;
    lab.style.top = `${y - 5}px`; // move up from port
    lab.style.whiteSpace = "nowrap"; // keep text in one line
    lab.classList.add("out");
    box.appendChild(d);
    box.appendChild(lab);
  });
  updateAllWires();
}

function portCenter(name, side, pid) {
  const obj = nodes.get(name);
  const el = [...obj.el.querySelectorAll(`.port.${side}`)].find(
    (e) => e.dataset.pid === pid
  );
  const pr = el.getBoundingClientRect(),
    ir = els.inner.getBoundingClientRect();
  return {
    x: (pr.left - ir.left) / zoom + pr.width / (2 * zoom),
    y: (pr.top - ir.top) / zoom + pr.height / (2 * zoom),
  };
}

function addLink(from, fromPid, to, toPid) {
  if (
    links.find(
      (l) =>
        l.from === from &&
        l.fromPort === fromPid &&
        l.to === to &&
        l.toPort === toPid
    )
  )
    return;
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("class", "wire");
  path.setAttribute("marker-end", "url(#arrow)");
  els.wires.appendChild(path);
  const link = { from, fromPort: fromPid, to, toPort: toPid, path };
  links.push(link);
  requestAnimationFrame(() => updateWire(link));
  saveLayout();
}

function updateWire(link) {
  const a = portCenter(link.from, "out", link.fromPort),
    b = portCenter(link.to, "in", link.toPort);
  const dx = Math.max(40, Math.abs(b.x - a.x) * 0.35);
  const d = `M ${a.x},${a.y} C ${a.x + dx},${a.y} ${b.x - dx},${b.y} ${b.x},${
    b.y
  }`;
  link.path.setAttribute("d", d);
}

function updateAllWires() {
  links.forEach(updateWire);
}
function clearWireHighlights() {
  links.forEach((l) => l.path.classList.remove("active"));
}

// ===== Port Editor Modal =====
let editingNode = null;
function openPortEditor(name) {
  editingNode = name;
  const obj = nodes.get(name);
  els.portRows.innerHTML = "";
  const mkRow = (side, p) => {
    const row = document.createElement("div");
    row.className = "row";
    row.dataset.side = side;
    row.dataset.id = p.id;
    row.innerHTML = `<input value="${p.name}" /><span class="kind">${side}</span><button class="del">Remove</button>`;
    els.portRows.appendChild(row);
    row.querySelector(".del").onclick = () => {
      row.remove();
    };
  };
  obj.ports.in.forEach((p) => mkRow("in", p));
  obj.ports.out.forEach((p) => mkRow("out", p));
  els.modal.style.display = "flex";
}
els.closeModal.onclick = () => (els.modal.style.display = "none");
els.addIn.onclick = () => {
  const r = document.createElement("div");
  r.className = "row";
  r.dataset.side = "in";
  r.dataset.id = "in" + Math.random().toString(36).slice(2, 7);
  r.innerHTML = `<input value="in"/><span class="kind">in</span><button class="del">Remove</button>`;
  els.portRows.appendChild(r);
  r.querySelector(".del").onclick = () => r.remove();
};
els.addOut.onclick = () => {
  const r = document.createElement("div");
  r.className = "row";
  r.dataset.side = "out";
  r.dataset.id = "out" + Math.random().toString(36).slice(2, 7);
  r.innerHTML = `<input value="out"/><span class="kind">out</span><button class="del">Remove</button>`;
  els.portRows.appendChild(r);
  r.querySelector(".del").onclick = () => r.remove();
};
els.savePorts.onclick = () => {
  if (!editingNode) return;
  const rows = [...els.portRows.querySelectorAll(".row")];
  const inPorts = [],
    outPorts = [];
  rows.forEach((r) => {
    const rec = {
      id: r.dataset.id,
      name: r.querySelector("input").value.trim() || "(unnamed)",
    };
    if (r.dataset.side === "in") inPorts.push(rec);
    else outPorts.push(rec);
  });
  nodes.get(editingNode).ports = { in: inPorts, out: outPorts };
  els.modal.style.display = "none";
  layoutPorts(editingNode);
  links = links.filter((l) => {
    const nFrom = nodes.get(l.from).ports.out.some((p) => p.id === l.fromPort);
    const nTo = nodes.get(l.to).ports.in.some((p) => p.id === l.toPort);
    if (!nFrom || !nTo) {
      l.path.remove();
      return false;
    }
    return true;
  });
  saveLayout();
};

/// ===== CSV / Data =====
function parseCSV(text) {
  const lines = text
    .replace(/\r/g, "")
    .split("\n")
    .filter((l) => l.trim().length > 0);
  if (!lines.length) throw new Error("Empty file");
  let i = 0;
  if (/^\s*sep\s*=\s*;\s*$/i.test(lines[0])) i = 1;
  const header = lines[i++].split(";").map((h) => h.trim());
  const need = ["time", "model_id", "model_name", "port_name", "data"];
  if (!need.every((c) => header.includes(c)))
    throw new Error("Missing required columns. Found: " + header.join(", "));
  const idx = Object.fromEntries(header.map((h, k) => [h, k]));
  const rows = [];
  for (; i < lines.length; i++) {
    const raw = lines[i];
    if (!raw.trim()) continue;
    const cols = raw.split(";");
    if (cols.length < header.length) continue;
    rows.push({
      time: parseFloat(cols[idx.time]),
      model_id: parseInt(cols[idx.model_id], 10),
      model_name: cols[idx.model_name].trim(),
      port_name: (cols[idx.port_name] || "").trim(),
      data: (cols[idx.data] || "").trim(),
    });
  }
  return rows;
}

function toDataset(rows) {
  const uniq = Array.from(new Set(rows.map((r) => r.time))).sort(
    (a, b) => a - b
  );
  const times = uniq.map((t) => t.toString());
  const tmap = new Map();
  uniq.forEach((t) => tmap.set(t.toFixed(9), []));
  rows.forEach((r) => {
    const k = r.time.toFixed(9);
    if (!tmap.has(k)) tmap.set(k, []);
    tmap.get(k).push({
      model_id: r.model_id,
      model_name: r.model_name,
      port: r.port_name,
      data: r.data,
      type: r.port_name && r.port_name.trim() !== "" ? "output" : "transition",
      rawTime: r.time,
    });
  });
  const timeline = {};
  uniq.forEach((t) => (timeline[t.toString()] = tmap.get(t.toFixed(9)) || []));
  const seen = new Set(),
    models = [];
  rows.forEach((r) => {
    if (!seen.has(r.model_name)) {
      seen.add(r.model_name);
      models.push(r.model_name);
    }
  });
  return { models, times, timeline, events: rows }; // <- add events
}

function tryJSON(s) {
  if (!s) return null;
  try {
    return JSON.parse(s);
  } catch (e) {
    return null;
  }
}
function jsonTable(obj) {
  const tbl = document.createElement("table");
  tbl.className = "kv";
  const tb = document.createElement("tbody");
  for (const [k, v] of Object.entries(obj)) {
    const tr = document.createElement("tr");
    tr.innerHTML = `<td class="k">${k}</td><td class="v">${
      typeof v === "object" ? JSON.stringify(v) : String(v)
    }</td>`;
    tb.appendChild(tr);
  }
  tbl.appendChild(tb);
  return tbl.outerHTML;
}
function stateHTML(s) {
  const j = tryJSON(s);
  if (j) return jsonTable(j);
  let t = (s || "").trim();
  if (t.startsWith("{") && t.endsWith("}")) t = t.slice(1, -1);
  const parts = t ? t.split(",") : [];
  const tbl = document.createElement("table");
  tbl.className = "kv";
  const tb = document.createElement("tbody");
  parts.forEach((p) => {
    const a = p.split(":");
    if (a.length < 2) return;
    const k = a.shift().trim();
    const v = a.join(":").trim();
    const tr = document.createElement("tr");
    tr.innerHTML = `<td class="k">${k}</td><td class="v">${v}</td>`;
    tb.appendChild(tr);
  });
  if (!tb.children.length) return "—";
  tbl.appendChild(tb);
  return tbl.outerHTML;
}

function outputHTML(val, port) {
  const j = tryJSON(val);
  if (j) return jsonTable({ port: port || "", ...j });
  const tbl = document.createElement("table");
  tbl.className = "kv";
  const tb = document.createElement("tbody");
  tb.innerHTML = `<tr><td class="k">port</td><td class="v">${
    (port || "").trim() || "—"
  }</td></tr>
                  <tr><td class="k">value</td><td class="v">${
                    (val || "").trim() || "—"
                  }</td></tr>`;
  tbl.appendChild(tb);
  return tbl.outerHTML;
}

function renderTime(i){
  if(!DATA) return;
  idx = Math.max(0, Math.min(i, DATA.times.length-1));
  const t = DATA.times[idx];
  els.timeLabel.innerHTML = `t = <b>${t}</b> (${idx+1}/${DATA.times.length})`;
  els.slider.value = idx;

  nodes.forEach(({el})=>{
    el.classList.remove('highlight','outputNode');
    el.querySelector('.badge').textContent = 'idle';
  });
  clearWireHighlights();

  const events = DATA.timeline[t] || [];
  events.forEach(e=>{
    if (hierarchyEnabled && hierarchyData) {
      highlightHierarchyByLeaf(e.model_name);
    } else {
      const node = nodes.get(e.model_name); if(!node) return;
      const isOut = e.port && e.port.trim() !== '';
      node.el.classList.add('highlight'); if(isOut) node.el.classList.add('outputNode');
      node.el.querySelector('.badge').textContent = isOut ? `output: ${e.port}` : 'transition';
      node.el.querySelector('.content').innerHTML = isOut ? outputHTML(e.data, e.port) : stateHTML(e.data);
      if(isOut) links.filter(l=>l.from===e.model_name).forEach(l=>l.path.classList.add('active'));
    }
  });
}

function renderEvent(i){
  if(!DATA) return;
  idx = Math.max(0, Math.min(i, DATA.events.length-1));
  const e = DATA.events[idx];
  els.timeLabel.innerHTML = `t = <b>${e.time}</b> (event ${idx+1}/${DATA.events.length})`;
  els.slider.value = idx;

  nodes.forEach(({el})=>{
    el.classList.remove('highlight','outputNode');
    el.querySelector('.badge').textContent = 'idle';
  });
  clearWireHighlights();

  if (hierarchyEnabled && hierarchyData) {
    highlightHierarchyByLeaf(e.model_name);
  } else {
    const node = nodes.get(e.model_name);
    if(!node) return;
    const isOut = e.port_name && e.port_name.trim() !== '';
    node.el.classList.add('highlight'); if(isOut) node.el.classList.add('outputNode');
    node.el.querySelector('.badge').textContent = isOut ? `output: ${e.port_name}` : 'transition';
    node.el.querySelector('.content').innerHTML = isOut ? outputHTML(e.data, e.port_name) : stateHTML(e.data);
    if(isOut) links.filter(l=>l.from===e.model_name).forEach(l=>l.path.classList.add('active'));
  }
}

function render(i){
  if(playMode === 'time') renderTime(i);
  else renderEvent(i);
}

function setMode(mode){
  playMode = mode;
  // slider bounds switch to the active mode
  els.slider.max = (mode === 'time') ? (DATA?.times.length||1)-1 : (DATA?.events.length||1)-1;
  // UI highlight
  els.modeTime.classList.toggle('active', mode==='time');
  els.modeEvent.classList.toggle('active', mode==='event');
  // re-render current index appropriately
  render(0);
}

function step(d) {
  render(idx + d);
}
function play(){
  if (timer || !DATA) return;
  timer = setInterval(() => {
    const end = (playMode === 'time')
      ? DATA.times.length - 1
      : DATA.events.length - 1;
    if (idx >= end) { pause(); return; }
    step(1);
  }, 800 / parseFloat(els.speed.value));
}

function pause() {
  clearInterval(timer);
  timer = null;
}

function goToClosestTime(val){
  if(!DATA) return;
  if(playMode === 'event'){
    // treat input as event index (1-based allowed)
    const n = parseFloat(val);
    if(Number.isNaN(n)) return;
    const idx0 = Math.min(Math.max(0, Math.round(n-1)), DATA.events.length-1);
    render(idx0);
  } else {
    // time mode: nearest time
    const target = parseFloat(val); if(Number.isNaN(target)) return;
    let best=0, dist=Infinity;
    for(let i=0;i<DATA.times.length;i++){
      const d = Math.abs(parseFloat(DATA.times[i]) - target);
      if(d < dist){ dist = d; best = i; }
    }
    render(best);
  }
}

// ===== Layout persistence =====
function saveLayout() {
  const data = { nodes: {}, links: [], zoom };
  for (const [name, obj] of nodes) {
    data.nodes[name] = {
      x: parseFloat(obj.el.style.left),
      y: parseFloat(obj.el.style.top),
      w: obj.el.clientWidth,
      h: obj.el.clientHeight,
      ports: obj.ports,
    };
  }
  data.links = links.map((l) => ({
    from: l.from,
    fromPort: l.fromPort,
    to: l.to,
    toPort: l.toPort,
  }));
  localStorage.setItem(layoutKey, JSON.stringify(data));
}
function loadLayout() {
  try {
    return JSON.parse(localStorage.getItem(layoutKey) || "{}");
  } catch (e) {
    return {};
  }
}

function buildNodes(models) {
  resetUI();
  els.dz.style.display = "none";
  const saved = loadLayout();
  models.forEach((name, i) => {
    const rec = (saved.nodes && saved.nodes[name]) || null;
    const ports = rec
      ? rec.ports
      : { in: [{ id: "in", name: "in" }], out: [{ id: "out", name: "out" }] };
    const size = rec ? { w: rec.w, h: rec.h } : null;
    const pos = rec ? { x: rec.x, y: rec.y } : { x: 40 + i * 280, y: 80 };
    createNode(name, pos.x, pos.y, ports, size);
  });
  if (saved.links)
    saved.links.forEach((l) => addLink(l.from, l.fromPort, l.to, l.toPort));
  if (saved.zoom) {
    zoom = saved.zoom;
    applyZoom();
  }
  requestAnimationFrame(updateAllWires);
}

// ===== Wire + Zoom controls =====
function applyZoom(){
  els.inner.style.transform = `translate(${panX}px, ${panY}px) scale(${zoom})`;
  requestAnimationFrame(updateAllWires);
}
els.zoomIn.onclick = () => {
  zoom = Math.min(4.0, zoom + 0.1);
  applyZoom();
  saveLayout();
};
els.zoomOut.onclick = () => {
  zoom = Math.max(0.1, zoom - 0.1);
  applyZoom();
  saveLayout();
};
els.zoomReset.onclick = () => {
  zoom = 1;
  applyZoom();
  saveLayout();
};

// start panning when dragging the empty stage (not a node)
els.stage.addEventListener('mousedown', (e) => {
  if (e.button !== 0) return;                       // left button only; adjust if you want middle
  if (e.target.closest('.node')) return;            // ignore clicks on nodes
  isPanning = true;
  panSX = e.clientX; panSY = e.clientY;
  panStartX = panX; panStartY = panY;
  els.stage.style.cursor = 'grabbing';
  e.preventDefault();
});

window.addEventListener('mousemove', (e) => {
  if (!isPanning) return;
  panX = panStartX + (e.clientX - panSX);
  panY = panStartY + (e.clientY - panSY);
  applyZoom();
});

window.addEventListener('mouseup', () => {
  if (!isPanning) return;
  isPanning = false;
  els.stage.style.cursor = 'default';
  saveLayout();
});

// ===== Controls wiring =====
els.modeTime.onclick  = () => setMode('time');
els.modeEvent.onclick = () => setMode('event');
els.play.onclick = play;
els.pause.onclick = pause;
els.next.onclick = () => step(1);
els.prev.onclick = () => step(-1);
els.slider.oninput = e => render(parseInt(e.target.value,10));
els.speed.oninput = () => {
  if (timer) {
    pause();
    play();
  }
};
els.modeBtn.onclick = () => {
  connectMode = !connectMode;
  els.modeBtn.textContent = "Connect: " + (connectMode ? "ON" : "OFF");
  document
    .querySelectorAll(".port.pending")
    .forEach((p) => p.classList.remove("pending"));
  pending = null;
};
els.clearLinks.onclick = () => {
  links.forEach((l) => l.path.remove());
  links = [];
  saveLayout();
  updateAllWires();
};

els.gotoBtn.onclick = () => goToClosestTime(els.goto.value);
els.goto.addEventListener("keydown", (e) => {
  if (e.key === "Enter") goToClosestTime(els.goto.value);
});

// Theme toggle
els.theme.onclick = () => {
  document.body.classList.toggle("dark");
  saveLayout();
};

// CSV Handling
function handleRows(rows, filename){
  DATA = toDataset(rows);
  rebuildScene();
  els.fileInfo.textContent = filename ? `• ${filename}` : '';
}


els.file.addEventListener("change", async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  try {
    handleRows(parseCSV(await f.text()), f.name);
  } catch (err) {
    alert("Parse error: " + err.message);
    resetUI();
  }
});
els.newCsv.onclick = () => els.file.click();

["dragenter", "dragover"].forEach((evt) =>
  els.dz.addEventListener(evt, (e) => {
    e.preventDefault();
    e.stopPropagation();
    els.dz.classList.add("drag");
  })
);
["dragleave", "drop"].forEach((evt) =>
  els.dz.addEventListener(evt, (e) => {
    e.preventDefault();
    e.stopPropagation();
    els.dz.classList.remove("drag");
  })
);
els.dz.addEventListener("drop", async (e) => {
  const f = e.dataTransfer.files[0];
  if (!f) return;
  try {
    handleRows(parseCSV(await f.text()), f.name);
  } catch (err) {
    alert("Parse error: " + err.message);
    resetUI();
  }
});

// Optional "Load Sample" button support if present
const btnSample = document.getElementById("loadSample");
if (btnSample) {
  btnSample.onclick = () => {
    const demo = `sep=;
time;model_id;model_name;port_name;data
0;1;processor 3;;{"busy": false, "jobQueue": {}}
0;2;processor 2;;{"busy": false, "jobQueue": {}}
0;3;processor 1;;{"busy": false, "jobQueue": {}}
0;4;generator;;{"jid": 0}
0.5;3;processor 1;;{"busy": true, "jobQueue": {"0": true}}
0.5;4;generator;out;0
0.9;2;processor 2;;{"busy": true, "jobQueue": {"0": true}}
0.9;3;processor 1;out;0
1.0;3;processor 1;;{"busy": true, "jobQueue": {"1": true}}
1.0;4;generator;out;{"val": 1}
`;
    try {
      handleRows(parseCSV(demo), "sample.csv");
    } catch (err) {
      alert("Parse error: " + err.message);
      resetUI();
    }
  };
}

function highlightHierarchyByLeaf(leafName) {
  // Clear old
  document.querySelectorAll(".highlight, .outputNode").forEach(n => {
    n.classList.remove("highlight", "outputNode");
  });

  const fullPath = leafToFullPath.get(leafName);
  if (!fullPath) return;

  let p = fullPath;
  while (true) {
    const el = pathToDomNode.get(p);
    if (el) el.classList.add("highlight");

    if (!p.includes(".")) break;
    p = p.slice(0, p.lastIndexOf("."));
  }
}
