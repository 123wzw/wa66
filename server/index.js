const express = require('express');
const http = require('http');
const cors = require('cors');
const path = require('path');
const WebSocketManager = require('./websocket');
const RoomManager = require('./roomManager');
const RedisStore = require('./redisStore');

const app = express();
const server = http.createServer(app);

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, '../client/dist')));

const PORT = process.env.PORT || 3000;

async function startServer() {
  try {
    const redisStore = new RedisStore();
    await redisStore.connect();
    
    const roomManager = new RoomManager(redisStore);
    const wsManager = new WebSocketManager(server, roomManager, redisStore);
    
    app.get('/api/rooms', async (req, res) => {
      const rooms = await roomManager.getPublicRooms();
      res.json(rooms);
    });

    app.get('*', (req, res) => {
      res.sendFile(path.join(__dirname, '../client/dist/index.html'));
    });

    server.listen(PORT, () => {
      console.log(`Server running on port ${PORT}`);
      console.log(`WebSocket server ready`);
    });
  } catch (error) {
    console.error('Failed to start server:', error);
    process.exit(1);
  }
}

startServer();
