
const NODE_TYPES = [
  "component",
  "service",
  "database",
  "queue",
  "external_system",
  "process",
  "data_type",
  "module",
  "note",
];

const EDGE_RELATIONS = ["data_flow", "control_flow", "dependency"];
const EDGE_PROTOCOLS = ["", "HTTP", "gRPC", "Kafka", "SQS", "File", "SharedMemory", "Other"];
const SNAP_SIZE = 24;
const AUTOSAVE_KEY = "archmap.autosave.current";
const BACKUP_KEY = "archmap.autosave.backups";

const svg = document.getElementById("canvas");
const typeListEl = document.getElementById("type-list");
const validationListEl = document.getElementById("validation-list");
const inspectorEmptyEl = document.getElementById("inspector-empty");
const nodeFormEl = document.getElementById("node-form");
const edgeFormEl = document.getElementById("edge-form");
const outputMermaidEl = document.getElementById("output-mermaid");
const outputJsonEl = document.getElementById("output-json");
const outputLlmEl = document.getElementById("output-llm");

const state = {
  version: "1.0",
  nodes: [],
  edges: [],
  tool: "select",
  snapToGrid: false,
  selectedNodeIds: [],
  selectedEdgeId: null,
  view: { x: 0, y: 0, zoom: 1 },
  creationCounter: 0,
};

let history = [];
let historyIndex = -1;
let spacePressed = false;
let activeTab = "mermaid";
let tempInteraction = null;
let autosaveTimer = null;
let metadataHistoryTimer = null;

const viewport = createSvgEl("g", { id: "viewport" });
const edgeLayer = createSvgEl("g", { id: "edge-layer" });
const nodeLayer = createSvgEl("g", { id: "node-layer" });
const overlayLayer = createSvgEl("g", { id: "overlay-layer" });
viewport.append(edgeLayer, nodeLayer, overlayLayer);
svg.append(createDefs(), viewport);

initUi();
restoreAutosave();
if (!state.nodes.length) {
  seedExample();
}
pushHistory();
refreshAll();

function initUi() {
  NODE_TYPES.forEach((type) => {
    typeListEl.append(createChip(type));
    document.getElementById("node-type").append(new Option(type, type));
  });
  EDGE_RELATIONS.forEach((relation) => {
    document.getElementById("edge-relation").append(new Option(relation, relation));
  });
  EDGE_PROTOCOLS.forEach((protocol) => {
    document.getElementById("edge-protocol").append(new Option(protocol || "(none)", protocol));
  });

  bindToolbar();
  bindCanvasEvents();
  bindInspector();
  bindOutputs();
  bindKeyboard();
}

function bindToolbar() {
  document.getElementById("tool-select").addEventListener("click", () => setTool("select"));
  document.getElementById("tool-node").addEventListener("click", () => setTool("node"));
  document.getElementById("tool-connect").addEventListener("click", () => setTool("connect"));

  document.getElementById("snap-toggle").addEventListener("change", (e) => {
    state.snapToGrid = e.target.checked;
    markChanged();
  });

  document.getElementById("undo-btn").addEventListener("click", undo);
  document.getElementById("redo-btn").addEventListener("click", redo);
  document.getElementById("delete-btn").addEventListener("click", deleteSelection);

  document.getElementById("save-btn").addEventListener("click", () => {
    downloadFile("project.archmap.json", JSON.stringify(exportProject(), null, 2), "application/json");
  });

  document.getElementById("load-input").addEventListener("change", async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    try {
      const project = JSON.parse(text);
      loadProject(project);
      pushHistory();
      refreshAll();
    } catch {
      alert("Invalid project file.");
    }
    event.target.value = "";
  });
}

function bindCanvasEvents() {
  svg.addEventListener("pointerdown", onPointerDown);
  svg.addEventListener("pointermove", onPointerMove);
  window.addEventListener("pointerup", onPointerUp);
  svg.addEventListener("wheel", onWheel, { passive: false });
}

function bindInspector() {
  nodeFormEl.addEventListener("input", () => {
    const node = getSingleSelectedNode();
    if (!node) return;
    node.title = document.getElementById("node-title").value;
    node.type = document.getElementById("node-type").value;
    node.description = document.getElementById("node-description").value;
    node.tags = parseTags(document.getElementById("node-tags").value);
    node.tech = {
      language: document.getElementById("node-tech-language").value,
      framework: document.getElementById("node-tech-framework").value,
      runtime: document.getElementById("node-tech-runtime").value,
      repo: document.getElementById("node-tech-repo").value,
      owner: document.getElementById("node-tech-owner").value,
    };
    node.io = {
      inputs: parseIoLines(document.getElementById("node-inputs").value),
      outputs: parseIoLines(document.getElementById("node-outputs").value),
    };
    markChanged();
    queueMetadataHistoryCommit();
  });

  edgeFormEl.addEventListener("input", () => {
    const edge = getSelectedEdge();
    if (!edge) return;
    edge.relation = document.getElementById("edge-relation").value;
    edge.label = document.getElementById("edge-label").value;
    edge.protocol = document.getElementById("edge-protocol").value;
    edge.payload = document.getElementById("edge-payload").value;
    markChanged();
    queueMetadataHistoryCommit();
  });
}

function bindOutputs() {
  document.querySelectorAll(".tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      activeTab = tab.dataset.tab;
      document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", t === tab));
      outputMermaidEl.classList.toggle("hidden", activeTab !== "mermaid");
      outputJsonEl.classList.toggle("hidden", activeTab !== "json");
      outputLlmEl.classList.toggle("hidden", activeTab !== "llm");
    });
  });

  document.getElementById("copy-output").addEventListener("click", async () => {
    const text = activeTab === "mermaid" ? outputMermaidEl.textContent : activeTab === "json" ? outputJsonEl.textContent : outputLlmEl.textContent;
    await navigator.clipboard.writeText(text || "");
  });

  document.getElementById("copy-llm-pack").addEventListener("click", async () => {
    await navigator.clipboard.writeText(buildLlmPack());
  });

  document.getElementById("export-mermaid").addEventListener("click", () => {
    downloadFile("architecture.mmd", generateMermaid(), "text/plain");
  });

  document.getElementById("export-json").addEventListener("click", () => {
    downloadFile("architecture.json", JSON.stringify(generateArchitectureJson(), null, 2), "application/json");
  });

  document.getElementById("export-both").addEventListener("click", () => {
    downloadFile("architecture.mmd", generateMermaid(), "text/plain");
    downloadFile("architecture.json", JSON.stringify(generateArchitectureJson(), null, 2), "application/json");
  });
}

function bindKeyboard() {
  window.addEventListener("keydown", (e) => {
    const isMac = navigator.platform.toUpperCase().includes("MAC");
    const cmdOrCtrl = isMac ? e.metaKey : e.ctrlKey;

    if (e.key === " ") {
      spacePressed = true;
      svg.style.cursor = "grab";
    }

    if (cmdOrCtrl && e.key.toLowerCase() === "z") {
      e.preventDefault();
      if (e.shiftKey) {
        redo();
      } else {
        undo();
      }
      return;
    }

    if (e.key === "Delete" || e.key === "Backspace") {
      if (!isTypingContext(e.target)) {
        e.preventDefault();
        deleteSelection();
      }
      return;
    }

    if (isTypingContext(e.target)) return;

    if (e.key.toLowerCase() === "n") setTool("node");
    if (e.key.toLowerCase() === "c") setTool("connect");
    if (e.key.toLowerCase() === "v") setTool("select");
  });

  window.addEventListener("keyup", (e) => {
    if (e.key === " ") {
      spacePressed = false;
      svg.style.cursor = "default";
    }
  });
}
function onPointerDown(e) {
  const world = toWorld(e.clientX, e.clientY);
  const target = e.target;

  if (spacePressed) {
    tempInteraction = {
      kind: "pan",
      pointerId: e.pointerId,
      startClient: { x: e.clientX, y: e.clientY },
      startView: clone(state.view),
    };
    svg.setPointerCapture(e.pointerId);
    return;
  }

  const resizeHandle = target.closest(".resize-handle");
  if (resizeHandle) {
    const nodeId = resizeHandle.dataset.nodeId;
    const handle = resizeHandle.dataset.handle;
    const node = findNode(nodeId);
    if (!node) return;
    ensureNodeSelection(nodeId, e.shiftKey);
    tempInteraction = {
      kind: "resize",
      pointerId: e.pointerId,
      nodeId,
      handle,
      start: world,
      original: clone(node.position),
    };
    svg.setPointerCapture(e.pointerId);
    return;
  }

  const connector = target.closest(".connector");
  if (connector) {
    const from = connector.dataset.nodeId;
    tempInteraction = {
      kind: "connect",
      pointerId: e.pointerId,
      from,
      start: getConnectorPoint(from, connector.dataset.side),
      current: world,
    };
    svg.setPointerCapture(e.pointerId);
    render();
    return;
  }

  const edgeGroup = target.closest(".edge");
  if (edgeGroup && state.tool !== "node") {
    selectEdge(edgeGroup.dataset.edgeId, e.shiftKey);
    tempInteraction = {
      kind: "edge-click",
      pointerId: e.pointerId,
    };
    svg.setPointerCapture(e.pointerId);
    return;
  }

  const nodeGroup = target.closest(".node");
  if (nodeGroup && state.tool !== "node") {
    const nodeId = nodeGroup.dataset.nodeId;
    ensureNodeSelection(nodeId, e.shiftKey);
    const ids = state.selectedNodeIds.length ? [...state.selectedNodeIds] : [nodeId];
    const original = new Map(ids.map((id) => [id, clone(findNode(id).position)]));
    tempInteraction = {
      kind: "move",
      pointerId: e.pointerId,
      start: world,
      ids,
      original,
    };
    svg.setPointerCapture(e.pointerId);
    return;
  }

  if (state.tool === "node") {
    tempInteraction = {
      kind: "draw-node",
      pointerId: e.pointerId,
      start: world,
      current: world,
    };
    clearSelection();
    svg.setPointerCapture(e.pointerId);
    render();
    return;
  }

  clearSelection();
  tempInteraction = {
    kind: "marquee",
    pointerId: e.pointerId,
    start: world,
    current: world,
    append: e.shiftKey,
  };
  svg.setPointerCapture(e.pointerId);
  render();
}

function onPointerMove(e) {
  if (!tempInteraction || tempInteraction.pointerId !== e.pointerId) return;
  const world = toWorld(e.clientX, e.clientY);

  if (tempInteraction.kind === "pan") {
    const dx = e.clientX - tempInteraction.startClient.x;
    const dy = e.clientY - tempInteraction.startClient.y;
    state.view.x = tempInteraction.startView.x + dx;
    state.view.y = tempInteraction.startView.y + dy;
    refreshViewport();
    return;
  }

  if (tempInteraction.kind === "draw-node" || tempInteraction.kind === "marquee" || tempInteraction.kind === "connect") {
    tempInteraction.current = world;
    render();
    return;
  }

  if (tempInteraction.kind === "move") {
    const dx = world.x - tempInteraction.start.x;
    const dy = world.y - tempInteraction.start.y;
    for (const id of tempInteraction.ids) {
      const node = findNode(id);
      if (!node) continue;
      const origin = tempInteraction.original.get(id);
      node.position.x = snapMaybe(origin.x + dx);
      node.position.y = snapMaybe(origin.y + dy);
    }
    markChanged(false);
    render();
    return;
  }

  if (tempInteraction.kind === "resize") {
    const node = findNode(tempInteraction.nodeId);
    if (!node) return;
    const o = tempInteraction.original;
    const dx = world.x - tempInteraction.start.x;
    const dy = world.y - tempInteraction.start.y;
    const next = { ...o };

    if (tempInteraction.handle.includes("e")) next.w = Math.max(80, o.w + dx);
    if (tempInteraction.handle.includes("s")) next.h = Math.max(50, o.h + dy);
    if (tempInteraction.handle.includes("w")) {
      next.x = o.x + dx;
      next.w = Math.max(80, o.w - dx);
      if (next.w === 80) next.x = o.x + (o.w - 80);
    }
    if (tempInteraction.handle.includes("n")) {
      next.y = o.y + dy;
      next.h = Math.max(50, o.h - dy);
      if (next.h === 50) next.y = o.y + (o.h - 50);
    }

    node.position = {
      x: snapMaybe(next.x),
      y: snapMaybe(next.y),
      w: snapMaybe(next.w),
      h: snapMaybe(next.h),
    };

    markChanged(false);
    render();
  }
}

function onPointerUp(e) {
  if (!tempInteraction || tempInteraction.pointerId !== e.pointerId) return;
  const world = toWorld(e.clientX, e.clientY);

  if (tempInteraction.kind === "draw-node") {
    const rect = normalizeRect(tempInteraction.start, world);
    const isClick = rect.w < 6 && rect.h < 6;
    const node = createNode(
      isClick ? world.x - 60 : rect.x,
      isClick ? world.y - 35 : rect.y,
      isClick ? 120 : rect.w,
      isClick ? 70 : rect.h,
      "component"
    );
    state.nodes.push(node);
    selectNodeOnly(node.id);
    pushHistory();
    markChanged();
  }

  if (tempInteraction.kind === "marquee") {
    const r = normalizeRect(tempInteraction.start, world);
    const selected = state.nodes.filter((n) => rectContainsNode(r, n.position)).map((n) => n.id);
    if (!tempInteraction.append) {
      state.selectedNodeIds = selected;
    } else {
      const merged = new Set([...state.selectedNodeIds, ...selected]);
      state.selectedNodeIds = [...merged];
    }
    state.selectedEdgeId = null;
    renderInspector();
    render();
  }

  if (tempInteraction.kind === "connect") {
    const targetNode = findNodeFromPoint(world.x, world.y);
    if (targetNode && targetNode.id !== tempInteraction.from) {
      const edge = createEdge(tempInteraction.from, targetNode.id);
      state.edges.push(edge);
      state.selectedEdgeId = edge.id;
      state.selectedNodeIds = [];
      pushHistory();
      markChanged();
    } else {
      render();
    }
  }

  if (tempInteraction.kind === "move" || tempInteraction.kind === "resize") {
    pushHistory();
    markChanged();
  }

  tempInteraction = null;
}

function onWheel(e) {
  e.preventDefault();
  const worldBefore = toWorld(e.clientX, e.clientY);
  const zoomFactor = e.deltaY < 0 ? 1.1 : 0.9;
  const newZoom = clamp(state.view.zoom * zoomFactor, 0.25, 2.5);
  state.view.zoom = newZoom;
  const screen = toScreen(worldBefore.x, worldBefore.y);
  state.view.x += e.clientX - screen.x;
  state.view.y += e.clientY - screen.y;
  refreshViewport();
}

function setTool(tool) {
  state.tool = tool;
  document.querySelectorAll("button.tool").forEach((el) => el.classList.remove("active"));
  document.getElementById(`tool-${tool}`).classList.add("active");
}

function ensureNodeSelection(nodeId, additive) {
  if (additive) {
    const set = new Set(state.selectedNodeIds);
    if (set.has(nodeId)) set.delete(nodeId);
    else set.add(nodeId);
    state.selectedNodeIds = [...set];
  } else if (!state.selectedNodeIds.includes(nodeId)) {
    state.selectedNodeIds = [nodeId];
  }
  state.selectedEdgeId = null;
  renderInspector();
  render();
}

function selectEdge(edgeId, additive) {
  if (!additive) state.selectedNodeIds = [];
  state.selectedEdgeId = edgeId;
  renderInspector();
  render();
}

function selectNodeOnly(nodeId) {
  state.selectedNodeIds = [nodeId];
  state.selectedEdgeId = null;
  renderInspector();
}

function clearSelection() {
  state.selectedNodeIds = [];
  state.selectedEdgeId = null;
  renderInspector();
}

function deleteSelection() {
  if (!state.selectedNodeIds.length && !state.selectedEdgeId) return;
  const nodeSet = new Set(state.selectedNodeIds);
  state.nodes = state.nodes.filter((n) => !nodeSet.has(n.id));
  state.edges = state.edges.filter((e) => !nodeSet.has(e.from) && !nodeSet.has(e.to) && e.id !== state.selectedEdgeId);
  clearSelection();
  pushHistory();
  markChanged();
}

function render() {
  edgeLayer.innerHTML = "";
  nodeLayer.innerHTML = "";
  overlayLayer.innerHTML = "";

  const sortedEdges = [...state.edges].sort(sortByOrder);
  for (const edge of sortedEdges) {
    const fromNode = findNode(edge.from);
    const toNode = findNode(edge.to);
    if (!fromNode || !toNode) continue;

    const from = anchorPoint(fromNode.position, "right");
    const to = anchorPoint(toNode.position, "left");
    const cp1x = from.x + Math.max(40, (to.x - from.x) * 0.4);
    const cp2x = to.x - Math.max(40, (to.x - from.x) * 0.4);
    const d = `M ${from.x} ${from.y} C ${cp1x} ${from.y}, ${cp2x} ${to.y}, ${to.x} ${to.y}`;

    const g = createSvgEl("g", {
      class: `edge ${edge.relation}${edge.id === state.selectedEdgeId ? " selected" : ""}`,
      "data-edge-id": edge.id,
    });
    g.append(createSvgEl("path", { d }));
    g.append(createSvgEl("path", { d, stroke: "transparent", "stroke-width": 14, fill: "none" }));

    if (edge.label || edge.protocol || edge.payload) {
      const label = [edge.label, edge.protocol, edge.payload].filter(Boolean).join(" | ");
      const mid = cubicMidpoint(from, { x: cp1x, y: from.y }, { x: cp2x, y: to.y }, to);
      g.append(createSvgEl("text", { x: mid.x + 5, y: mid.y - 6, class: "edge-label" }, label));
    }

    edgeLayer.append(g);
  }

  const sortedNodes = [...state.nodes].sort(sortByOrder);
  for (const node of sortedNodes) {
    const p = node.position;
    const selected = state.selectedNodeIds.includes(node.id);
    const g = createSvgEl("g", { class: `node${selected ? " selected" : ""}`, "data-node-id": node.id });

    g.append(createSvgEl("rect", { x: p.x, y: p.y, width: p.w, height: p.h, rx: 8, ry: 8 }));
    g.append(createSvgEl("text", { x: p.x + 10, y: p.y + 20 }, node.title || "Untitled"));
    g.append(createSvgEl("text", { x: p.x + 10, y: p.y + 36, fill: "#7b766e", "font-size": 11 }, node.type));

    g.append(createSvgEl("circle", { class: "connector", "data-node-id": node.id, "data-side": "left", cx: p.x, cy: p.y + p.h / 2, r: 5 }));
    g.append(createSvgEl("circle", { class: "connector", "data-node-id": node.id, "data-side": "right", cx: p.x + p.w, cy: p.y + p.h / 2, r: 5 }));

    if (selected && state.selectedNodeIds.length === 1) {
      for (const handle of resizeHandlesFor(p)) {
        g.append(
          createSvgEl("rect", {
            class: "resize-handle",
            "data-node-id": node.id,
            "data-handle": handle.key,
            x: handle.x - 4,
            y: handle.y - 4,
            width: 8,
            height: 8,
            rx: 1,
            ry: 1,
          })
        );
      }
    }

    nodeLayer.append(g);
  }

  if (tempInteraction?.kind === "draw-node") {
    const r = normalizeRect(tempInteraction.start, tempInteraction.current);
    overlayLayer.append(createSvgEl("rect", { class: "marquee", x: r.x, y: r.y, width: r.w, height: r.h }));
  }

  if (tempInteraction?.kind === "marquee") {
    const r = normalizeRect(tempInteraction.start, tempInteraction.current);
    overlayLayer.append(createSvgEl("rect", { class: "marquee", x: r.x, y: r.y, width: r.w, height: r.h }));
  }

  if (tempInteraction?.kind === "connect") {
    const s = tempInteraction.start;
    const c = tempInteraction.current;
    overlayLayer.append(
      createSvgEl("path", {
        d: `M ${s.x} ${s.y} C ${s.x + 50} ${s.y}, ${c.x - 50} ${c.y}, ${c.x} ${c.y}`,
        stroke: "#d75a2c",
        "stroke-width": 2,
        fill: "none",
        "stroke-dasharray": "7 4",
      })
    );
  }
}

function renderInspector() {
  const oneNode = getSingleSelectedNode();
  const edge = getSelectedEdge();

  nodeFormEl.classList.add("hidden");
  edgeFormEl.classList.add("hidden");
  inspectorEmptyEl.classList.add("hidden");

  if (oneNode) {
    inspectorEmptyEl.classList.add("hidden");
    nodeFormEl.classList.remove("hidden");
    document.getElementById("node-title").value = oneNode.title || "";
    document.getElementById("node-type").value = oneNode.type || "component";
    document.getElementById("node-description").value = oneNode.description || "";
    document.getElementById("node-tags").value = (oneNode.tags || []).join(", ");

    document.getElementById("node-tech-language").value = oneNode.tech?.language || "";
    document.getElementById("node-tech-framework").value = oneNode.tech?.framework || "";
    document.getElementById("node-tech-runtime").value = oneNode.tech?.runtime || "";
    document.getElementById("node-tech-repo").value = oneNode.tech?.repo || "";
    document.getElementById("node-tech-owner").value = oneNode.tech?.owner || "";

    document.getElementById("node-inputs").value = stringifyIoLines(oneNode.io?.inputs || []);
    document.getElementById("node-outputs").value = stringifyIoLines(oneNode.io?.outputs || []);
    return;
  }

  if (edge) {
    edgeFormEl.classList.remove("hidden");
    document.getElementById("edge-relation").value = edge.relation || "data_flow";
    document.getElementById("edge-label").value = edge.label || "";
    document.getElementById("edge-protocol").value = edge.protocol || "";
    document.getElementById("edge-payload").value = edge.payload || "";
    return;
  }

  if (state.selectedNodeIds.length > 1) {
    inspectorEmptyEl.textContent = `${state.selectedNodeIds.length} nodes selected.`;
  } else {
    inspectorEmptyEl.textContent = "Select a node or edge.";
  }
  inspectorEmptyEl.classList.remove("hidden");
}

function refreshAll() {
  refreshViewport();
  renderInspector();
  render();
  regenerateOutputs();
  renderValidation();
}

function refreshViewport() {
  viewport.setAttribute("transform", `translate(${state.view.x} ${state.view.y}) scale(${state.view.zoom})`);
}

function markChanged(doRender = true) {
  scheduleAutosave();
  regenerateOutputsDebounced();
  renderValidation();
  if (doRender) render();
}

const regenerateOutputsDebounced = debounce(regenerateOutputs, 260);

function regenerateOutputs() {
  outputMermaidEl.textContent = generateMermaid();
  outputJsonEl.textContent = JSON.stringify(generateArchitectureJson(), null, 2);
  outputLlmEl.textContent = buildLlmPack();
}

function renderValidation() {
  const warnings = validateState();
  validationListEl.innerHTML = "";
  if (!warnings.length) {
    const ok = document.createElement("li");
    ok.style.color = "var(--ok)";
    ok.textContent = "No warnings.";
    validationListEl.append(ok);
    return;
  }
  warnings.forEach((warning) => {
    const li = document.createElement("li");
    li.textContent = warning;
    validationListEl.append(li);
  });
}

function validateState() {
  const warnings = [];
  const idSet = new Set(state.nodes.map((n) => n.id));

  for (const edge of state.edges) {
    if (!idSet.has(edge.from) || !idSet.has(edge.to)) {
      warnings.push(`Dangling edge ${edge.id} references missing node.`);
    }
  }

  const titleMap = new Map();
  state.nodes.forEach((node) => {
    const key = (node.title || "").trim().toLowerCase();
    if (!key) return;
    titleMap.set(key, (titleMap.get(key) || 0) + 1);
  });
  titleMap.forEach((count, key) => {
    if (count > 1) warnings.push(`Duplicate node title: "${key}".`);
  });

  state.nodes.forEach((node) => {
    if (!node.type) warnings.push(`Node ${node.id} missing type.`);
  });

  if (hasCycle()) warnings.push("Cycle detected in directed graph.");

  return warnings;
}

function hasCycle() {
  const graph = new Map();
  state.nodes.forEach((n) => graph.set(n.id, []));
  state.edges.forEach((e) => {
    if (graph.has(e.from) && graph.has(e.to)) graph.get(e.from).push(e.to);
  });

  const visited = new Set();
  const stack = new Set();

  const dfs = (nodeId) => {
    if (stack.has(nodeId)) return true;
    if (visited.has(nodeId)) return false;
    visited.add(nodeId);
    stack.add(nodeId);
    for (const next of graph.get(nodeId) || []) {
      if (dfs(next)) return true;
    }
    stack.delete(nodeId);
    return false;
  };

  for (const nodeId of graph.keys()) {
    if (dfs(nodeId)) return true;
  }
  return false;
}

function generateMermaid() {
  const lines = ["flowchart LR"];
  for (const node of [...state.nodes].sort(sortByOrder)) {
    lines.push(`  ${safeNodeId(node.id)}${mermaidShape(node.type, node.title || "Untitled")}`);
  }
  for (const edge of [...state.edges].sort(sortByOrder)) {
    const arrow = edge.relation === "control_flow" ? "-.->" : edge.relation === "dependency" ? "==>" : "-->";
    const label = [edge.label, edge.protocol, edge.payload].filter(Boolean).join(" ");
    const labelChunk = label ? `|${escapeMermaid(label)}|` : "";
    lines.push(`  ${safeNodeId(edge.from)} ${arrow}${labelChunk} ${safeNodeId(edge.to)}`);
  }
  return lines.join("\n");
}

function mermaidShape(type, label) {
  const escaped = escapeMermaid(label);
  if (type === "database") return `[("${escaped}")]`;
  if (type === "queue") return `{{"${escaped}"}}`;
  if (type === "process") return `(["${escaped}"])`;
  if (type === "external_system") return `[/"${escaped}"/]`;
  return `["${escaped}"]`;
}

function generateArchitectureJson() {
  const nodes = [...state.nodes].sort(sortByOrder).map((n) => clone(n));
  const edges = [...state.edges].sort(sortByOrder).map((e) => clone(e));

  const datatypes = nodes.filter((n) => n.type === "data_type").map((n) => n.title).filter(Boolean);
  const domains = [...new Set(nodes.flatMap((n) => n.tags || []))].sort();

  return {
    version: state.version,
    generatedAt: new Date().toISOString(),
    nodes,
    edges,
    glossary: {
      datatypes,
      domains,
    },
  };
}

function buildLlmPack() {
  const json = JSON.stringify(generateArchitectureJson(), null, 2);
  const summary = summarizeArchitecture();
  return [
    "# Architecture Prompt Pack",
    "",
    "## Summary",
    summary,
    "",
    "## Mermaid",
    "```mermaid",
    generateMermaid(),
    "```",
    "",
    "## Architecture JSON",
    "```json",
    json,
    "```",
    "",
    "## Guidance",
    "Use the JSON as canonical metadata and Mermaid as visual projection.",
  ].join("\n");
}

function summarizeArchitecture() {
  const typeCount = new Map();
  state.nodes.forEach((n) => typeCount.set(n.type, (typeCount.get(n.type) || 0) + 1));
  const topTypes = [...typeCount.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([type, count]) => `${count} ${type}`)
    .join(", ");

  const protocolCount = new Map();
  state.edges.forEach((e) => {
    if (!e.protocol) return;
    protocolCount.set(e.protocol, (protocolCount.get(e.protocol) || 0) + 1);
  });
  const protocolSummary = [...protocolCount.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([p, c]) => `${p}(${c})`)
    .join(", ");

  return `${state.nodes.length} nodes and ${state.edges.length} edges. Top node types: ${topTypes || "n/a"}. Protocols: ${protocolSummary || "none"}.`;
}
function pushHistory() {
  const snapshot = snapshotState();
  history = history.slice(0, historyIndex + 1);
  history.push(snapshot);
  historyIndex = history.length - 1;
}

function undo() {
  if (historyIndex <= 0) return;
  historyIndex -= 1;
  restoreSnapshot(history[historyIndex]);
  refreshAll();
}

function redo() {
  if (historyIndex >= history.length - 1) return;
  historyIndex += 1;
  restoreSnapshot(history[historyIndex]);
  refreshAll();
}

function snapshotState() {
  return {
    nodes: clone(state.nodes),
    edges: clone(state.edges),
    selectedNodeIds: clone(state.selectedNodeIds),
    selectedEdgeId: state.selectedEdgeId,
    view: clone(state.view),
    creationCounter: state.creationCounter,
  };
}

function restoreSnapshot(snapshot) {
  state.nodes = clone(snapshot.nodes);
  state.edges = clone(snapshot.edges);
  state.selectedNodeIds = clone(snapshot.selectedNodeIds);
  state.selectedEdgeId = snapshot.selectedEdgeId;
  state.view = clone(snapshot.view);
  state.creationCounter = snapshot.creationCounter;
}

function queueMetadataHistoryCommit() {
  clearTimeout(metadataHistoryTimer);
  metadataHistoryTimer = setTimeout(() => pushHistory(), 500);
}

function scheduleAutosave() {
  clearTimeout(autosaveTimer);
  autosaveTimer = setTimeout(() => {
    const project = exportProject();
    localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(project));
    let backups = [];
    try {
      backups = JSON.parse(localStorage.getItem(BACKUP_KEY) || "[]");
    } catch {
      backups = [];
    }
    backups.push({ ts: Date.now(), project });
    backups = backups.slice(-20);
    localStorage.setItem(BACKUP_KEY, JSON.stringify(backups));
  }, 300);
}

function restoreAutosave() {
  const raw = localStorage.getItem(AUTOSAVE_KEY);
  if (!raw) return;
  try {
    loadProject(JSON.parse(raw));
  } catch {
    console.warn("Unable to restore autosave");
  }
}

function exportProject() {
  return {
    version: state.version,
    nodes: [...state.nodes].sort(sortByOrder),
    edges: [...state.edges].sort(sortByOrder),
    creationCounter: state.creationCounter,
  };
}

function loadProject(project) {
  state.version = project.version || "1.0";
  state.nodes = (project.nodes || []).map((n) => ({
    ...n,
    io: n.io || { inputs: [], outputs: [] },
    tags: n.tags || [],
    tech: n.tech || {},
    position: n.position || { x: 50, y: 50, w: 120, h: 70 },
    order: n.order || 0,
  }));
  state.edges = (project.edges || []).map((e) => ({
    ...e,
    relation: e.relation || "data_flow",
    order: e.order || 0,
  }));
  state.creationCounter = project.creationCounter || inferCounter();
  state.selectedNodeIds = [];
  state.selectedEdgeId = null;
}

function inferCounter() {
  const ids = [...state.nodes, ...state.edges]
    .map((item) => Number((item.id || "").split("_").pop()))
    .filter((v) => Number.isFinite(v));
  return ids.length ? Math.max(...ids) + 1 : 1;
}

function seedExample() {
  const client = createNode(70, 90, 140, 80, "external_system", "Client");
  const auth = createNode(320, 90, 180, 90, "service", "Auth Service");
  const db = createNode(610, 85, 150, 90, "database", "User DB");
  const bus = createNode(610, 250, 150, 90, "queue", "Event Bus");
  state.nodes.push(client, auth, db, bus);

  const e1 = createEdge(client.id, auth.id);
  e1.label = "HTTP JSON";
  e1.protocol = "HTTP";

  const e2 = createEdge(auth.id, db.id);
  e2.label = "SQL";

  const e3 = createEdge(auth.id, bus.id);
  e3.label = "Publish";
  e3.protocol = "Kafka";

  state.edges.push(e1, e2, e3);
}

function createNode(x, y, w, h, type = "component", title = "New Node") {
  return {
    id: nextId("node"),
    title,
    type,
    description: "",
    tags: [],
    io: { inputs: [], outputs: [] },
    tech: { language: "", framework: "", runtime: "", repo: "", owner: "" },
    position: {
      x: snapMaybe(x),
      y: snapMaybe(y),
      w: Math.max(80, snapMaybe(w)),
      h: Math.max(50, snapMaybe(h)),
    },
    order: state.creationCounter,
  };
}

function createEdge(from, to) {
  return {
    id: nextId("edge"),
    from,
    to,
    relation: "data_flow",
    label: "",
    protocol: "",
    payload: "",
    order: state.creationCounter,
  };
}

function nextId(prefix) {
  state.creationCounter += 1;
  return `${prefix}_${state.creationCounter}`;
}

function anchorPoint(pos, side) {
  if (side === "left") return { x: pos.x, y: pos.y + pos.h / 2 };
  if (side === "right") return { x: pos.x + pos.w, y: pos.y + pos.h / 2 };
  return { x: pos.x + pos.w / 2, y: pos.y + pos.h / 2 };
}

function getConnectorPoint(nodeId, side) {
  const node = findNode(nodeId);
  return node ? anchorPoint(node.position, side) : { x: 0, y: 0 };
}

function findNode(id) {
  return state.nodes.find((n) => n.id === id);
}

function findNodeFromPoint(x, y) {
  for (let i = state.nodes.length - 1; i >= 0; i -= 1) {
    const n = state.nodes[i];
    const p = n.position;
    if (x >= p.x && x <= p.x + p.w && y >= p.y && y <= p.y + p.h) return n;
  }
  return null;
}

function getSingleSelectedNode() {
  if (state.selectedNodeIds.length !== 1 || state.selectedEdgeId) return null;
  return findNode(state.selectedNodeIds[0]);
}

function getSelectedEdge() {
  if (!state.selectedEdgeId || state.selectedNodeIds.length) return null;
  return state.edges.find((e) => e.id === state.selectedEdgeId) || null;
}

function resizeHandlesFor(pos) {
  const x = pos.x;
  const y = pos.y;
  const w = pos.w;
  const h = pos.h;
  return [
    { key: "nw", x, y },
    { key: "n", x: x + w / 2, y },
    { key: "ne", x: x + w, y },
    { key: "e", x: x + w, y: y + h / 2 },
    { key: "se", x: x + w, y: y + h },
    { key: "s", x: x + w / 2, y: y + h },
    { key: "sw", x, y: y + h },
    { key: "w", x, y: y + h / 2 },
  ];
}

function sortByOrder(a, b) {
  return (a.order || 0) - (b.order || 0) || String(a.id).localeCompare(String(b.id));
}
function toWorld(clientX, clientY) {
  const rect = svg.getBoundingClientRect();
  return {
    x: (clientX - rect.left - state.view.x) / state.view.zoom,
    y: (clientY - rect.top - state.view.y) / state.view.zoom,
  };
}

function toScreen(worldX, worldY) {
  const rect = svg.getBoundingClientRect();
  return {
    x: rect.left + worldX * state.view.zoom + state.view.x,
    y: rect.top + worldY * state.view.zoom + state.view.y,
  };
}

function normalizeRect(a, b) {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return {
    x,
    y,
    w: Math.abs(b.x - a.x),
    h: Math.abs(b.y - a.y),
  };
}

function rectContainsNode(rect, nodePos) {
  return (
    nodePos.x >= rect.x &&
    nodePos.y >= rect.y &&
    nodePos.x + nodePos.w <= rect.x + rect.w &&
    nodePos.y + nodePos.h <= rect.y + rect.h
  );
}

function parseTags(value) {
  return value
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function parseIoLines(value) {
  return value
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [name = "", datatype = "", description = ""] = line.split("|").map((part) => part.trim());
      return { name, datatype, description };
    });
}

function stringifyIoLines(items) {
  return (items || [])
    .map((i) => [i.name || "", i.datatype || "", i.description || ""].join("|"))
    .join("\n");
}

function snapMaybe(value) {
  if (!state.snapToGrid) return value;
  return Math.round(value / SNAP_SIZE) * SNAP_SIZE;
}

function safeNodeId(id) {
  return String(id).replace(/[^a-zA-Z0-9_]/g, "_");
}

function escapeMermaid(text) {
  return String(text).replace(/"/g, "'").replace(/\|/g, "/");
}

function cubicMidpoint(p0, p1, p2, p3) {
  const t = 0.5;
  const mt = 1 - t;
  const x = mt ** 3 * p0.x + 3 * mt ** 2 * t * p1.x + 3 * mt * t ** 2 * p2.x + t ** 3 * p3.x;
  const y = mt ** 3 * p0.y + 3 * mt ** 2 * t * p1.y + 3 * mt * t ** 2 * p2.y + t ** 3 * p3.y;
  return { x, y };
}

function createDefs() {
  const defs = createSvgEl("defs");
  const marker = createSvgEl("marker", {
    id: "arrowhead",
    viewBox: "0 0 10 10",
    refX: 9,
    refY: 5,
    markerWidth: 7,
    markerHeight: 7,
    orient: "auto-start-reverse",
  });
  marker.append(createSvgEl("path", { d: "M 0 0 L 10 5 L 0 10 z", fill: "#4f4b45" }));
  defs.append(marker);
  return defs;
}

function createChip(text) {
  const el = document.createElement("span");
  el.className = "type-chip";
  el.textContent = text;
  return el;
}

function createSvgEl(tag, attrs = {}, text) {
  const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
  Object.entries(attrs).forEach(([k, v]) => el.setAttribute(k, v));
  if (text) el.textContent = text;
  return el;
}

function clone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function debounce(fn, ms) {
  let timer = null;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), ms);
  };
}

function downloadFile(filename, content, contentType) {
  const blob = new Blob([content], { type: contentType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function isTypingContext(target) {
  if (!target) return false;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || target.isContentEditable;
}
