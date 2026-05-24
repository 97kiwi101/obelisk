const express = require('express');
const fs = require('fs');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const dataFilePath = path.join(__dirname, 'public', 'data.json');
const uploadsDir = path.join(__dirname, 'public', 'uploads');
if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir, { recursive: true });

app.use(express.static('public'));

// Image upload endpoint — requires: npm install multer
try {
    const multer = require('multer');
    const storage = multer.diskStorage({
        destination: (req, file, cb) => cb(null, uploadsDir),
        filename: (req, file, cb) => cb(null, Date.now() + path.extname(file.originalname))
    });
    const upload = multer({ storage, limits: { fileSize: 5 * 1024 * 1024 } });
    app.post('/upload', upload.single('image'), (req, res) => {
        if (!req.file) return res.status(400).json({ error: 'No file received' });
        res.json({ url: '/uploads/' + req.file.filename });
    });
} catch (e) {
    app.post('/upload', (req, res) => res.status(503).json({ error: 'Run: npm install multer' }));
}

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