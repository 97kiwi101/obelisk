let nodesDataset = new vis.DataSet([]);
let edgesDataset = new vis.DataSet([]);
let network;
let globalGraphData = { nodes: [], edges: [] };
let currentNodeId = null; 
let stagedConnections = []; 

const socket = io();

socket.on('graph-update', (serverData) => {
    globalGraphData = serverData;
    globalGraphData.edges.forEach((edge, index) => {
        if (!edge.id) edge.id = 'edge-' + index;
    });
    nodesDataset.clear();
    edgesDataset.clear();
    nodesDataset.add(globalGraphData.nodes);
    edgesDataset.add(globalGraphData.edges);

    updateNodeSizes();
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
            repulsion: { nodeDistance: 350, springLength: 120, centralGravity: 0.05, springConstant: 0.08 },
            stabilization: { enabled: true, iterations: 300, fit: true }
        }
    };

    network = new vis.Network(container, data, options);
    network.on("click", function (params) {
        if (params.nodes.length > 0) openReadMode(params.nodes[0]);
        else closePanel();
    });
}

function updateNodeSizes() {
    const updates = [];
    globalGraphData.nodes.forEach(node => {
        const connectionCount = globalGraphData.edges.filter(e => e.from === node.id || e.to === node.id).length;
        updates.push({ id: node.id, size: 10 + (connectionCount * 5) });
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
    renderSidebar();
}

function renderSidebar() {
    const sidebarList = document.getElementById('node-list');
    const searchInput = document.getElementById('sidebar-search').value.toLowerCase();
    const filterType = document.getElementById('sidebar-filter').value;
    const sortMode = document.getElementById('sidebar-sort').value;

    sidebarList.innerHTML = '';

    let displayNodes = globalGraphData.nodes.filter(node => {
        const matchesSearch = node.label.toLowerCase().includes(searchInput);
        const matchesType = filterType === "All" || node.type === filterType;
        return matchesSearch && matchesType;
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
        li.innerHTML = `<span>${node.label}</span> <span class="list-type-tag">${node.type}</span>`;
        li.onclick = () => openReadMode(node.id); 
        sidebarList.appendChild(li);
    });
}

function openReadMode(nodeId) {
    currentNodeId = nodeId;
    const clickedNode = globalGraphData.nodes.find(n => n.id === nodeId);
    if (!clickedNode) return;
    
    network.focus(nodeId, { scale: 1.5, animation: { duration: 500, easingFunction: "easeInOutQuad" } });

    document.getElementById('panel-title').innerText = clickedNode.label;
    document.getElementById('panel-type').innerText = clickedNode.type;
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
                const directionText = edge.from === nodeId ? `To: ${targetNode.label}` : `From: ${targetNode.label}`;
                const li = document.createElement('li');
                li.innerText = `${directionText} (${edge.label || 'Connected'})`;
                li.onclick = () => openReadMode(targetId);
                readConnectionsList.appendChild(li);
            }
        });
    }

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
    
    stagedConnections = []; 
    renderStagedConnections();
    populateConnectionsList();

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
        const alreadyStaged = stagedConnections.find(n => n.id === targetNode.id);
        const isSelf = targetNode.id === currentNodeId;

        if (!alreadyStaged && !isSelf) {
            stagedConnections.push(targetNode);
            renderStagedConnections(); 
        }
        input.value = ""; 
    }
}

function renderStagedConnections() {
    const list = document.getElementById('staged-connections-list');
    list.innerHTML = '';
    stagedConnections.forEach((node, index) => {
        const li = document.createElement('li');
        li.innerText = `+ Connect to ${node.label}`;
        
        const removeBtn = document.createElement('button');
        removeBtn.innerText = 'X';
        removeBtn.className = 'remove-stage-btn';
        removeBtn.onclick = () => {
            stagedConnections.splice(index, 1);
            renderStagedConnections();
        };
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
        const directionText = edge.from === currentNodeId ? `To ${targetName}` : `From ${targetName}`;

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
        const newNode = { id: activeNodeId, label: newTitle, type: newType, content: newContent };
        globalGraphData.nodes.push(newNode); 
        nodesDataset.add(newNode); 
    } else {
        const nodeIndex = globalGraphData.nodes.findIndex(n => n.id === activeNodeId);
        globalGraphData.nodes[nodeIndex].label = newTitle;
        globalGraphData.nodes[nodeIndex].type = newType;
        globalGraphData.nodes[nodeIndex].content = newContent;
        nodesDataset.update({ id: activeNodeId, label: newTitle }); 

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

    stagedConnections.forEach(targetNode => {
        const newEdge = { id: 'edge-' + Date.now() + Math.random(), from: activeNodeId, to: targetNode.id, label: "Connected to" };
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

initGraph();