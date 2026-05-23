const express = require('express');
const fs = require('fs');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const dataFilePath = path.join(__dirname, 'public', 'data.json');

// Serve the HTML, CSS, and JS files from the 'public' folder
app.use(express.static('public'));

// When a browser connects to the website
io.on('connection', (socket) => {
    console.log('A user connected to the Daggerheart database.');

    // 1. Instantly send them the current graph data
    fs.readFile(dataFilePath, 'utf8', (err, data) => {
        if (!err && data) {
            socket.emit('graph-update', JSON.parse(data));
        }
    });

    // 2. Listen for when a user hits "Save" or "Delete"
    socket.on('save-graph', (updatedData) => {
        // Overwrite the data.json file
        fs.writeFile(dataFilePath, JSON.stringify(updatedData, null, 2), (err) => {
            if (err) console.error("Error saving to JSON:", err);
        });

        // Instantly broadcast the new data to EVERYONE else who is connected
        socket.broadcast.emit('graph-update', updatedData);
    });

    socket.on('disconnect', () => {
        console.log('A user disconnected.');
    });
});

server.listen(3000, () => {
    console.log('Server is running! Open your browser to http://localhost:3000');
});