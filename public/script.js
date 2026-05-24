let nodesDataset = new vis.DataSet([]);
let edgesDataset = new vis.DataSet([]);
let network;
let globalGraphData = { nodes: [], edges: [], areas: [] };
let currentNodeId = null;
let stagedConnections = [];
let currentAreaId = null;
let stagedAreaNodes = [];
let activeImageValue = '';
let _regionBondIds = [];
let _dragRegion = null;

const TYPE_COLORS = {
    Person:   '#e74c3c',
    Creature: '#e67e22',
    Town:     '#f1c40f',
    Region:   '#2ecc71',
    Item:     '#3498db',
    Power:    '#9b59b6'
};

function toggleSidebar() {
    const panel = document.getElementById('left-panel');
    const openBtn = document.getElementById('hamburger-open');
    const collapsed = panel.classList.toggle('collapsed');
    openBtn.style.display = collapsed ? 'block' : 'none';
}

function getVisNode(node) {
    const color = TYPE_COLORS[node.type] || '#888888';
    const visNode = { id: node.id, label: node.label, borderWidth: 3, hidden: false };
    if (node.x !== undefined) visNode.x = node.x;
    if (node.y !== undefined) visNode.y = node.y;
    if (node.image) {
        visNode.shape = 'circularImage';
        visNode.image = node.image;
        visNode.color = { border: color, background: 'transparent' };
    } else {
        visNode.shape = 'dot';
        visNode.color = { background: color + '99', border: color };
    }
    return visNode;
}

const socket = io();

socket.on('graph-update', (serverData) => {
    globalGraphData = serverData;
    globalGraphData.areas = globalGraphData.areas || [];
    globalGraphData.edges.forEach((edge, index) => {
        if (!edge.id) edge.id = 'edge-' + index;
    });
    nodesDataset.clear();
    edgesDataset.clear();
    nodesDataset.add(globalGraphData.nodes);
    edgesDataset.add(globalGraphData.edges);

    updateNodeSizes();
    updateRegionBonds();
    applyRegionEdgeLengths();
    updateUIElements();
});

function initGraph() {
    const container = document.getElementById('lore-graph');
    const data = { nodes: nodesDataset, edges: edgesDataset };

    const options = {
        nodes: {
            shape: 'dot', 
            color: { background: '#ffffff', border: '#ffffff' },
            font: { color: '#aaaaaa', size: 14, strokeWidth: 0 } 
        },
        edges: {
            color: '#444444', 
            font: { align: 'middle', color: '#888888', strokeWidth: 0 },
            arrows: { to: { enabled: true, scaleFactor: 0.5 } }
        },
        physics: {
            solver: 'repulsion',
            repulsion: { nodeDistance: 200, springLength: 150, centralGravity: 0.05, springConstant: 0.04, damping: 0.4 },
            stabilization: { enabled: true, iterations: 300, fit: true }
        }
    };

    network = new vis.Network(container, data, options);
    network.on('beforeDrawing', drawAreas);
    network.on('stabilized', kickNonMembersOut);
    network.once('stabilized', saveNodePositions);

    network.on('dragStart', (params) => {
        if (!params.nodes || params.nodes.length === 0) return;
        const draggedId = params.nodes[0];
        // Unpin so the user can drag freely (kick will re-pin if needed on dragEnd)
        nodesDataset.update([{ id: draggedId, fixed: false }]);
        const area = (globalGraphData.areas || []).find(a => a.nodeIds.includes(draggedId));
        if (!area) return;

        // Region members + every node directly connected to a member.
        // Moving the whole neighbourhood keeps spring distances unchanged
        // so physics doesn't snap the region back when re-enabled.
        const memberSet = new Set(area.nodeIds);
        const groupSet  = new Set(area.nodeIds);
        globalGraphData.edges.forEach(e => {
            if (memberSet.has(e.from) && !memberSet.has(e.to)) groupSet.add(e.to);
            if (memberSet.has(e.to)   && !memberSet.has(e.from)) groupSet.add(e.from);
        });

        _dragRegion = {
            draggedId,
            groupIds: [...groupSet].filter(id => id !== draggedId),
            lastPos: network.getPosition(draggedId)
        };
        network.setOptions({ physics: { enabled: false } });
    });

    network.on('dragging', (params) => {
        if (!_dragRegion || !params.nodes || !params.nodes.includes(_dragRegion.draggedId)) return;
        const cur = network.getPosition(_dragRegion.draggedId);
        const dx = cur.x - _dragRegion.lastPos.x;
        const dy = cur.y - _dragRegion.lastPos.y;
        _dragRegion.groupIds.forEach(id => {
            const p = network.getPosition(id);
            network.moveNode(id, p.x + dx, p.y + dy);
        });
        _dragRegion.lastPos = { x: cur.x, y: cur.y };
    });

    network.on('dragEnd', (params) => {
        if (_dragRegion) {
            network.setOptions({ physics: { enabled: true } });
            _dragRegion = null;
        }
        kickNonMembersOut();
        if (params.nodes && params.nodes.length > 0) saveNodePositions();
    });
    network.on("click", function (params) {
        if (params.nodes.length > 0) openReadMode(params.nodes[0]);
        else closePanel();
    });
}

function updateNodeSizes() {
    const updates = [];
    globalGraphData.nodes.forEach(node => {
        const connectionCount = globalGraphData.edges.filter(e => e.from === node.id || e.to === node.id).length;
        const visNode = getVisNode(node);
        visNode.size = 10 + (connectionCount * 5);
        visNode.mass = 1 + connectionCount * 0.8;
        updates.push(visNode);
    });
    nodesDataset.update(updates);
}

function updateUIElements() {
    const dataList = document.getElementById('node-names');
    dataList.innerHTML = '';
    globalGraphData.nodes.forEach(node => {
        const option = document.createElement('option');
        option.value = node.label;
        dataList.appendChild(option);
    });
    updateAreaFilter();
    renderSidebar();
}

function renderSidebar() {
    const sidebarList = document.getElementById('node-list');
    const searchInput = document.getElementById('sidebar-search').value.toLowerCase();
    const filterType = document.getElementById('sidebar-filter').value;
    const sortMode = document.getElementById('sidebar-sort').value;
    const filterArea = document.getElementById('sidebar-area-filter').value;

    sidebarList.innerHTML = '';

    let areaNodeIds = null;
    if (filterArea !== 'All') {
        const area = (globalGraphData.areas || []).find(a => a.id === filterArea);
        areaNodeIds = area ? area.nodeIds : [];
    }

    let displayNodes = globalGraphData.nodes.filter(node => {
        const matchesSearch = searchInput === '' ||
            node.label.toLowerCase().includes(searchInput) ||
            (node.content || '').toLowerCase().includes(searchInput);
        const matchesType = filterType === "All" || node.type === filterType;
        const matchesArea = areaNodeIds === null || areaNodeIds.includes(node.id);
        return matchesSearch && matchesType && matchesArea;
    });

    displayNodes.sort((a, b) => {
        if (sortMode === "A-Z") return a.label.localeCompare(b.label);
        if (sortMode === "Z-A") return b.label.localeCompare(a.label);
        const aCount = globalGraphData.edges.filter(e => e.from === a.id || e.to === a.id).length;
        const bCount = globalGraphData.edges.filter(e => e.from === b.id || e.to === b.id).length;
        return sortMode === "Size-Desc" ? bCount - aCount : aCount - bCount;
    });

    displayNodes.forEach(node => {
        const li = document.createElement('li');
        const tagColor = TYPE_COLORS[node.type] || '#888888';
        li.innerHTML = `<span>${node.label}</span> <span class="list-type-tag" style="color:${tagColor}">${node.type}</span>`;
        li.onclick = () => openReadMode(node.id);
        sidebarList.appendChild(li);
    });

    const total = globalGraphData.nodes.length;
    const shown = displayNodes.length;
    document.getElementById('sidebar-count').innerText =
        (shown < total) ? `Showing ${shown} of ${total}` : `${total} nodes`;
}

function openReadMode(nodeId) {
    currentNodeId = nodeId;
    const clickedNode = globalGraphData.nodes.find(n => n.id === nodeId);
    if (!clickedNode) return;
    
    network.focus(nodeId, { scale: 1.5, animation: { duration: 500, easingFunction: "easeInOutQuad" } });

    document.getElementById('panel-title').innerText = clickedNode.label;
    const typeEl = document.getElementById('panel-type');
    typeEl.innerText = clickedNode.type;
    const typeColor = TYPE_COLORS[clickedNode.type] || '#888888';
    typeEl.style.color = typeColor;
    typeEl.style.backgroundColor = typeColor + '33';
    document.getElementById('panel-content').innerText = clickedNode.content;
    
    // Populate Clickable Read-Only Connections
    const readConnectionsList = document.getElementById('read-connections-list');
    readConnectionsList.innerHTML = '';
    const nodeEdges = globalGraphData.edges.filter(e => e.from === nodeId || e.to === nodeId);

    if (nodeEdges.length === 0) {
        readConnectionsList.innerHTML = '<li style="color:#777; cursor:default; background:none; border:none;">No known connections.</li>';
    } else {
        nodeEdges.forEach(edge => {
            const targetId = edge.from === nodeId ? edge.to : edge.from;
            const targetNode = globalGraphData.nodes.find(n => n.id === targetId);
            if (targetNode) {
                const arrow = edge.from === nodeId ? '→' : '←';
                const edgeLabel = edge.label || 'Connected';
                const li = document.createElement('li');
                li.innerText = `${arrow} ${targetNode.label}  ·  ${edgeLabel}`;
                li.onclick = () => openReadMode(targetId);
                readConnectionsList.appendChild(li);
            }
        });
    }

    renderReadRegions(nodeId);
    document.getElementById('edit-view').style.display = 'none';
    document.getElementById('display-view').style.display = 'block';
    document.getElementById('side-panel').style.display = 'flex';
}

function openEditMode() {
    const clickedNode = globalGraphData.nodes.find(n => n.id === currentNodeId);
    document.getElementById('edit-header').innerText = "Edit Node";
    document.getElementById('edit-title').value = clickedNode.label;
    document.getElementById('edit-type').value = clickedNode.type;
    document.getElementById('edit-content').value = clickedNode.content;
    switchImgTab('url');
    document.getElementById('edit-image-url').value = clickedNode.image || '';
    setImagePreview(clickedNode.image || null);
    
    stagedConnections = [];
    renderStagedConnections();
    populateConnectionsList();
    renderEditRegions(currentNodeId);

    document.getElementById('delete-btn').style.display = 'block';
    document.getElementById('edit-connections-wrapper').style.display = 'block';
    document.getElementById('display-view').style.display = 'none';
    document.getElementById('edit-view').style.display = 'flex';
}

function openAddNode() {
    currentNodeId = null; 
    document.getElementById('edit-header').innerText = "Create New Node";
    document.getElementById('edit-title').value = "";
    document.getElementById('edit-type').value = "Person"; 
    document.getElementById('edit-content').value = "";
    
    stagedConnections = [];
    renderStagedConnections();
    renderEditRegions(null);
    switchImgTab('url');
    document.getElementById('edit-image-url').value = '';
    setImagePreview(null);

    document.getElementById('delete-btn').style.display = 'none';
    document.getElementById('edit-connections-wrapper').style.display = 'none';
    document.getElementById('display-view').style.display = 'none';
    document.getElementById('edit-view').style.display = 'flex';
    document.getElementById('side-panel').style.display = 'flex';
}

function autoStageConnection() {
    const input = document.getElementById('edit-connection');
    const targetName = input.value.trim();
    if (targetName === "") return;

    const targetNode = globalGraphData.nodes.find(n => n.label.toLowerCase() === targetName.toLowerCase());
    if (targetNode) {
        const isSelf = targetNode.id === currentNodeId;
        const alreadyStaged = stagedConnections.some(c => c.node.id === targetNode.id);
        const alreadyConnected = currentNodeId !== null && globalGraphData.edges.some(
            e => (e.from === currentNodeId && e.to === targetNode.id) ||
                 (e.from === targetNode.id && e.to === currentNodeId)
        );

        if (!isSelf && !alreadyStaged && !alreadyConnected) {
            stagedConnections.push({ node: targetNode, label: '' });
            renderStagedConnections();
        }
        input.value = '';
    }
}

function renderStagedConnections() {
    const list = document.getElementById('staged-connections-list');
    list.innerHTML = '';
    stagedConnections.forEach((conn, index) => {
        const li = document.createElement('li');
        li.className = 'staged-conn-row';

        const nameSpan = document.createElement('span');
        nameSpan.className = 'staged-conn-name';
        nameSpan.innerText = `→ ${conn.node.label}`;

        const labelInput = document.createElement('input');
        labelInput.type = 'text';
        labelInput.className = 'staged-conn-input';
        labelInput.placeholder = 'Relationship...';
        labelInput.value = conn.label;
        labelInput.oninput = () => { stagedConnections[index].label = labelInput.value; };

        const removeBtn = document.createElement('button');
        removeBtn.innerText = 'X';
        removeBtn.className = 'remove-stage-btn';
        removeBtn.onclick = () => { stagedConnections.splice(index, 1); renderStagedConnections(); };

        li.appendChild(nameSpan);
        li.appendChild(labelInput);
        li.appendChild(removeBtn);
        list.appendChild(li);
    });
}

function populateConnectionsList() {
    const connectionsList = document.getElementById('edit-connections-list');
    connectionsList.innerHTML = '';
    const nodeEdges = globalGraphData.edges.filter(e => e.from === currentNodeId || e.to === currentNodeId);
    
    if (nodeEdges.length === 0) {
        connectionsList.innerHTML = '<span style="color:#aaa; font-size:0.8em;">No connections yet.</span>';
        return;
    }

    nodeEdges.forEach(edge => {
        const targetId = edge.from === currentNodeId ? edge.to : edge.from;
        const targetNode = globalGraphData.nodes.find(n => n.id === targetId);
        const targetName = targetNode ? targetNode.label : "Unknown";
        const directionText = edge.from === currentNodeId ? `→ ${targetName}` : `← ${targetName}`;

        const row = document.createElement('div');
        row.className = 'connection-edit-row';
        
        const span = document.createElement('span');
        span.className = 'connection-target-name';
        span.innerText = directionText;
        span.style.width = '80px'; 
        
        const labelInput = document.createElement('input');
        labelInput.type = 'text';
        labelInput.className = 'edit-input';
        labelInput.style.marginBottom = '0';
        labelInput.style.flexGrow = '1';
        labelInput.value = edge.label || "";
        labelInput.dataset.edgeId = edge.id; 

        const flipBtn = document.createElement('button');
        flipBtn.innerText = '⇄';
        flipBtn.className = 'edge-action-btn flip-btn';
        flipBtn.onclick = (e) => { e.preventDefault(); flipEdge(edge.id); };

        const delBtn = document.createElement('button');
        delBtn.innerText = 'X';
        delBtn.className = 'edge-action-btn del-edge-btn';
        delBtn.onclick = (e) => { e.preventDefault(); deleteEdge(edge.id); };

        row.appendChild(span);
        row.appendChild(labelInput);
        row.appendChild(flipBtn);
        row.appendChild(delBtn);
        connectionsList.appendChild(row);
    });
}

function flipEdge(edgeId) {
    const edgeIndex = globalGraphData.edges.findIndex(e => e.id === edgeId);
    if (edgeIndex > -1) {
        const edge = globalGraphData.edges[edgeIndex];
        const oldFrom = edge.from;
        edge.from = edge.to;
        edge.to = oldFrom;

        edgesDataset.update({ id: edge.id, from: edge.from, to: edge.to });
        populateConnectionsList();
        socket.emit('save-graph', globalGraphData);
    }
}

function deleteEdge(edgeId) {
    if (!confirm("Are you sure you want to delete this connection?")) return;
    globalGraphData.edges = globalGraphData.edges.filter(e => e.id !== edgeId);
    edgesDataset.remove(edgeId);
    populateConnectionsList();
    updateNodeSizes();
    socket.emit('save-graph', globalGraphData);
}

function cancelEdit() {
    if (currentNodeId === null) closePanel(); 
    else openReadMode(currentNodeId); 
}

function closePanel() {
    document.getElementById('side-panel').style.display = 'none';
    currentNodeId = null;
    network.fit({ animation: { duration: 500, easingFunction: "easeInOutQuad" } });
}

function saveEdits() {
    const newTitle = document.getElementById('edit-title').value;
    const newType = document.getElementById('edit-type').value;
    const newContent = document.getElementById('edit-content').value;

    if (newTitle.trim() === "") return alert("Node must have a name!");

    let activeNodeId = currentNodeId;

    if (activeNodeId === null) {
        const maxId = globalGraphData.nodes.length > 0 ? Math.max(...globalGraphData.nodes.map(n => n.id)) : 0;
        activeNodeId = maxId + 1;
        const newNode = { id: activeNodeId, label: newTitle, type: newType, content: newContent, image: activeImageValue || undefined };
        globalGraphData.nodes.push(newNode);
        nodesDataset.add(getVisNode(newNode));
    } else {
        const nodeIndex = globalGraphData.nodes.findIndex(n => n.id === activeNodeId);
        const nodeData = globalGraphData.nodes[nodeIndex];
        nodeData.label = newTitle;
        nodeData.type = newType;
        nodeData.content = newContent;
        nodeData.image = activeImageValue || undefined;
        nodesDataset.update(getVisNode(nodeData));

        const connectionInputs = document.querySelectorAll('#edit-connections-list input');
        connectionInputs.forEach(input => {
            const edgeId = input.dataset.edgeId;
            const newLabel = input.value;
            const edgeIndex = globalGraphData.edges.findIndex(e => e.id == edgeId);
            if (edgeIndex > -1) {
                globalGraphData.edges[edgeIndex].label = newLabel;
                edgesDataset.update({ id: edgeId, label: newLabel });
            }
        });
    }

    stagedConnections.forEach(conn => {
        const duplicate = globalGraphData.edges.some(
            e => (e.from === activeNodeId && e.to === conn.node.id) ||
                 (e.from === conn.node.id && e.to === activeNodeId)
        );
        if (duplicate) return;
        const newEdge = { id: 'edge-' + Date.now() + Math.random(), from: activeNodeId, to: conn.node.id, label: conn.label || '' };
        globalGraphData.edges.push(newEdge);
        edgesDataset.add(newEdge);
    });

    socket.emit('save-graph', globalGraphData);
    stagedConnections = [];
    
    updateNodeSizes();
    updateUIElements();
    openReadMode(activeNodeId);
}

function deleteNode() {
    if (currentNodeId === null) return;
    if (!confirm("Are you sure you want to delete this node and all of its connections?")) return;

    globalGraphData.nodes = globalGraphData.nodes.filter(n => n.id !== currentNodeId);
    const edgesToRemove = globalGraphData.edges.filter(e => e.from === currentNodeId || e.to === currentNodeId);
    edgesToRemove.forEach(edge => edgesDataset.remove(edge.id));
    globalGraphData.edges = globalGraphData.edges.filter(e => e.from !== currentNodeId && e.to !== currentNodeId);
    nodesDataset.remove(currentNodeId);

    socket.emit('save-graph', globalGraphData);
    updateNodeSizes();
    renderSidebar();
    closePanel();
}

// ── Image helpers ─────────────────────────────────────────────────────────────

function switchImgTab(tab) {
    document.getElementById('img-url-section').style.display = tab === 'url' ? 'block' : 'none';
    document.getElementById('img-file-section').style.display = tab === 'file' ? 'block' : 'none';
    document.getElementById('tab-url').classList.toggle('active', tab === 'url');
    document.getElementById('tab-file').classList.toggle('active', tab === 'file');
}

function setImagePreview(url) {
    activeImageValue = url || '';
    const wrapper = document.getElementById('img-preview-wrapper');
    if (url) {
        document.getElementById('img-preview').src = url;
        wrapper.style.display = 'flex';
    } else {
        wrapper.style.display = 'none';
    }
}

function previewImageFromUrl() {
    const url = document.getElementById('edit-image-url').value.trim();
    setImagePreview(url || null);
}

function uploadImageFile(input) {
    if (!input.files || !input.files[0]) return;
    const formData = new FormData();
    formData.append('image', input.files[0]);
    fetch('/upload', { method: 'POST', body: formData })
        .then(r => r.json())
        .then(data => {
            if (data.url) {
                document.getElementById('edit-image-url').value = data.url;
                setImagePreview(data.url);
            } else {
                alert(data.error || 'Upload failed');
            }
        })
        .catch(() => alert('Upload failed — make sure the server is running and multer is installed.'));
}

function clearImage() {
    document.getElementById('edit-image-url').value = '';
    document.getElementById('edit-image-file').value = '';
    setImagePreview(null);
}

// ── Region geometry ───────────────────────────────────────────────────────────

// Circle tightly fits current member positions. Bond edges keep members
// clustered so radius stays small regardless of nodeDistance.
function getDynamicRegionInfo(area) {
    if (!area.nodeIds || area.nodeIds.length === 0 || !network) return null;
    const positions = network.getPositions(area.nodeIds);
    const pts = Object.values(positions);
    if (pts.length === 0) return null;
    const cx = pts.reduce((s, p) => s + p.x, 0) / pts.length;
    const cy = pts.reduce((s, p) => s + p.y, 0) / pts.length;
    const furthest = pts.length > 1
        ? Math.max(...pts.map(p => Math.sqrt((p.x - cx) ** 2 + (p.y - cy) ** 2)))
        : 0;
    const radius = furthest + 90;
    return { cx, cy, radius };
}

// Invisible bond edges between every pair of members pull them together,
// overriding nodeDistance repulsion to keep the cluster tight.
// These exist only in edgesDataset — never saved to data.json.
function updateRegionBonds() {
    if (!edgesDataset) return;
    if (_regionBondIds.length) {
        edgesDataset.remove(_regionBondIds);
        _regionBondIds = [];
    }
    (globalGraphData.areas || []).forEach(area => {
        const ids = area.nodeIds || [];
        for (let i = 0; i < ids.length; i++) {
            for (let j = i + 1; j < ids.length; j++) {
                const id = `_bond_${area.id}_${ids[i]}_${ids[j]}`;
                edgesDataset.add({ id, from: ids[i], to: ids[j], hidden: true, length: 80, label: '', selectable: false });
                _regionBondIds.push(id);
            }
        }
    });
}

// Lore edges keep variable (natural) spring length — no fixed override.
function applyRegionEdgeLengths() {
    if (!edgesDataset) return;
    const updates = globalGraphData.edges.map(e => ({ id: e.id, length: undefined }));
    if (updates.length) edgesDataset.update(updates);
}

function saveNodePositions() {
    if (!network) return;
    let changed = false;
    globalGraphData.nodes.forEach(node => {
        try {
            const pos = network.getPosition(node.id);
            if (pos && (node.x !== pos.x || node.y !== pos.y)) {
                node.x = pos.x; node.y = pos.y; changed = true;
            }
        } catch (e) {}
    });
    if (changed) socket.emit('save-graph', globalGraphData);
}

// Kick any non-member found inside a region circle to just outside,
// then pin it with fixed:true so physics can't spring it back in.
// No debounce needed — fixed nodes don't re-trigger physics loops.
function kickNonMembersOut() {
    const areas = globalGraphData.areas || [];
    if (!areas.length || !network) return;
    const pinnedIds = [];
    areas.forEach(area => {
        const info = getDynamicRegionInfo(area);
        if (!info) return;
        const { cx, cy, radius } = info;
        globalGraphData.nodes.forEach(node => {
            if (area.nodeIds.includes(node.id)) return;
            const pos = network.getPosition(node.id);
            if (!pos) return;
            const dx = pos.x - cx, dy = pos.y - cy;
            if (Math.sqrt(dx * dx + dy * dy) < radius) {
                const angle = Math.atan2(dy || 0.001, dx || 0.001);
                network.moveNode(node.id,
                    cx + Math.cos(angle) * (radius + 60),
                    cy + Math.sin(angle) * (radius + 60));
                pinnedIds.push(node.id);
            }
        });
    });
    if (pinnedIds.length) {
        nodesDataset.update(pinnedIds.map(id => ({ id, fixed: true })));
    }
}

// ── Area rendering ────────────────────────────────────────────────────────────

function drawAreas(ctx) {
    if (!globalGraphData.areas || !globalGraphData.areas.length || !network) return;
    globalGraphData.areas.forEach(area => {
        const info = getDynamicRegionInfo(area);
        if (!info) return;
        const { cx, cy, radius } = info;
        const color = area.color || '#3498db';
        ctx.save();
        ctx.beginPath();
        ctx.arc(cx, cy, radius, 0, Math.PI * 2);
        ctx.fillStyle = hexToRgba(color, 0.13);
        ctx.fill();
        ctx.strokeStyle = hexToRgba(color, 0.6);
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.fillStyle = color;
        ctx.font = 'bold 13px Segoe UI, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(area.label, cx, cy - radius + 20);
        ctx.restore();
    });
}

function hexToRgba(hex, alpha) {
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    return `rgba(${r},${g},${b},${alpha})`;
}

// ── Area manager UI ───────────────────────────────────────────────────────────

function openAreaModal() {
    globalGraphData.areas = globalGraphData.areas || [];
    showAreaList();
    document.getElementById('area-modal').style.display = 'flex';
}

function closeAreaModal() {
    document.getElementById('area-modal').style.display = 'none';
}

function showAreaList() {
    renderAreaList();
    document.getElementById('area-list-view').style.display = 'block';
    document.getElementById('area-edit-view').style.display = 'none';
}

function renderAreaList() {
    const list = document.getElementById('area-list');
    list.innerHTML = '';
    const areas = globalGraphData.areas || [];

    if (areas.length === 0) {
        list.innerHTML = '<li style="color:#666; padding: 12px 0; list-style:none; font-size:0.9em;">No areas defined yet.</li>';
        return;
    }

    areas.forEach(area => {
        const li = document.createElement('li');
        li.className = 'area-list-item';

        const swatch = document.createElement('span');
        swatch.className = 'area-swatch';
        swatch.style.backgroundColor = area.color;

        const name = document.createElement('span');
        name.className = 'area-name';
        name.innerText = `${area.label}  (${area.nodeIds.length})`;

        const editBtn = document.createElement('button');
        editBtn.innerText = 'Edit';
        editBtn.className = 'area-action-btn';
        editBtn.onclick = () => openEditArea(area.id);

        const delBtn = document.createElement('button');
        delBtn.innerText = 'Del';
        delBtn.className = 'area-action-btn del-area-btn';
        delBtn.onclick = () => deleteArea(area.id);

        li.appendChild(swatch);
        li.appendChild(name);
        li.appendChild(editBtn);
        li.appendChild(delBtn);
        list.appendChild(li);
    });
}

function openCreateArea() {
    currentAreaId = null;
    stagedAreaNodes = [];
    document.getElementById('area-edit-header').innerText = 'Create Area';
    document.getElementById('area-name-input').value = '';
    document.getElementById('area-color-input').value = '#3498db';
    renderStagedAreaNodes();
    document.getElementById('area-list-view').style.display = 'none';
    document.getElementById('area-edit-view').style.display = 'block';
}

function openEditArea(areaId) {
    const area = (globalGraphData.areas || []).find(a => a.id === areaId);
    if (!area) return;
    currentAreaId = areaId;
    stagedAreaNodes = area.nodeIds.map(id => globalGraphData.nodes.find(n => n.id === id)).filter(Boolean);
    document.getElementById('area-edit-header').innerText = 'Edit Area';
    document.getElementById('area-name-input').value = area.label;
    document.getElementById('area-color-input').value = area.color;
    renderStagedAreaNodes();
    document.getElementById('area-list-view').style.display = 'none';
    document.getElementById('area-edit-view').style.display = 'block';
}

function autoStageAreaNode() {
    const input = document.getElementById('area-node-input');
    const targetName = input.value.trim();
    if (!targetName) return;
    const targetNode = globalGraphData.nodes.find(n => n.label.toLowerCase() === targetName.toLowerCase());
    if (targetNode && !stagedAreaNodes.find(n => n.id === targetNode.id)) {
        stagedAreaNodes.push(targetNode);
        renderStagedAreaNodes();
    }
    input.value = '';
}

function renderStagedAreaNodes() {
    const list = document.getElementById('staged-area-nodes-list');
    list.innerHTML = '';
    stagedAreaNodes.forEach((node, i) => {
        const li = document.createElement('li');
        li.className = 'staged-area-node';
        li.innerText = node.label;
        const btn = document.createElement('button');
        btn.innerText = 'X';
        btn.className = 'remove-stage-btn';
        btn.onclick = () => { stagedAreaNodes.splice(i, 1); renderStagedAreaNodes(); };
        li.appendChild(btn);
        list.appendChild(li);
    });
}

function saveArea() {
    const name = document.getElementById('area-name-input').value.trim();
    const color = document.getElementById('area-color-input').value;
    if (!name) return alert('Area must have a name!');

    if (currentAreaId) {
        const area = globalGraphData.areas.find(a => a.id === currentAreaId);
        area.label = name;
        area.color = color;
        area.nodeIds = stagedAreaNodes.map(n => n.id);
    } else {
        globalGraphData.areas.push({
            id: 'area-' + Date.now(),
            label: name,
            color: color,
            nodeIds: stagedAreaNodes.map(n => n.id)
        });
    }

    socket.emit('save-graph', globalGraphData);
    updateAreaFilter();
    updateRegionBonds();
    applyRegionEdgeLengths();
    showAreaList();
}

function deleteArea(areaId) {
    if (!confirm('Delete this area?')) return;
    globalGraphData.areas = globalGraphData.areas.filter(a => a.id !== areaId);
    socket.emit('save-graph', globalGraphData);
    updateAreaFilter();
    updateRegionBonds();
    applyRegionEdgeLengths();
    network.redraw();
    renderAreaList();
}

function updateAreaFilter() {
    const select = document.getElementById('sidebar-area-filter');
    const current = select.value;
    select.innerHTML = '<option value="All">All Areas</option>';
    (globalGraphData.areas || []).forEach(area => {
        const opt = document.createElement('option');
        opt.value = area.id;
        opt.innerText = area.label;
        select.appendChild(opt);
    });
    if ([...select.options].some(o => o.value === current)) select.value = current;
}

// ── Node region panel ─────────────────────────────────────────────────────────

function renderReadRegions(nodeId) {
    const list = document.getElementById('read-regions-list');
    list.innerHTML = '';
    const nodeRegions = (globalGraphData.areas || []).filter(a => a.nodeIds.includes(nodeId));
    if (nodeRegions.length === 0) {
        list.innerHTML = '<span style="color:#555; font-size:0.85em;">None</span>';
        return;
    }
    nodeRegions.forEach(area => {
        const tag = document.createElement('span');
        tag.style.cssText = `display:inline-block; background:${area.color}22; border:1px solid ${area.color}88; color:${area.color}; padding:3px 10px; border-radius:12px; font-size:0.8em; margin:2px 4px 2px 0;`;
        tag.innerText = area.label;
        list.appendChild(tag);
    });
}

function renderEditRegions(nodeId) {
    const list = document.getElementById('edit-regions-list');
    list.innerHTML = '';
    const areas = globalGraphData.areas || [];
    if (areas.length === 0) {
        list.innerHTML = '<span style="color:#555; font-size:0.85em;">No regions defined yet.</span>';
        return;
    }
    areas.forEach(area => {
        const isMember = nodeId !== null && area.nodeIds.includes(nodeId);
        const row = document.createElement('div');
        row.style.cssText = 'display:flex; align-items:center; gap:8px; margin-bottom:6px;';

        const swatch = document.createElement('span');
        swatch.style.cssText = `width:11px; height:11px; border-radius:50%; background:${area.color}; flex-shrink:0; border:2px solid ${area.color}88;`;

        const lbl = document.createElement('span');
        lbl.innerText = area.label;
        lbl.style.cssText = 'flex-grow:1; font-size:0.88em; color:#ccc;';

        const btn = document.createElement('button');
        btn.innerText = isMember ? 'Remove' : 'Add';
        btn.style.cssText = `margin:0; padding:3px 12px; font-size:0.75em; font-weight:bold; border-radius:4px; background:${isMember ? '#8b0000' : '#1a5276'};`;
        btn.onclick = () => toggleNodeRegion(nodeId, area.id);

        row.appendChild(swatch); row.appendChild(lbl); row.appendChild(btn);
        list.appendChild(row);
    });
}

function toggleNodeRegion(nodeId, areaId) {
    const area = (globalGraphData.areas || []).find(a => a.id === areaId);
    if (!area) return;
    const idx = area.nodeIds.indexOf(nodeId);
    if (idx > -1) area.nodeIds.splice(idx, 1);
    else area.nodeIds.push(nodeId);
    socket.emit('save-graph', globalGraphData);
    updateAreaFilter();
    updateRegionBonds();
    applyRegionEdgeLengths();
    network.redraw();
    renderEditRegions(nodeId);
}

initGraph();