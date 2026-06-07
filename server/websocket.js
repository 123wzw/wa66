const { WebSocketServer } = require('ws');
const { v4: uuidv4 } = require('uuid');

class WebSocketManager {
  constructor(server, roomManager, redisStore) {
    this.wss = new WebSocketServer({ server });
    this.roomManager = roomManager;
    this.redisStore = redisStore;
    this.clients = new Map();
    this.stateSyncIntervals = new Map();
    
    this.wss.on('connection', (ws) => this.handleConnection(ws));
    
    console.log('WebSocket server initialized');
  }

  handleConnection(ws) {
    const playerId = uuidv4();
    console.log(`Player connected: ${playerId}`);
    
    this.clients.set(playerId, {
      ws,
      playerId,
      roomId: null,
      playerName: `Player_${playerId.substring(0, 4)}`
    });

    this.send(ws, {
      type: 'connected',
      playerId,
      playerName: this.clients.get(playerId).playerName
    });

    ws.on('message', (data) => this.handleMessage(playerId, data));
    ws.on('close', () => this.handleDisconnect(playerId));
    ws.on('error', (error) => {
      console.error(`WebSocket error for player ${playerId}:`, error);
      this.handleDisconnect(playerId);
    });
  }

  handleMessage(playerId, data) {
    try {
      const message = JSON.parse(data.toString());
      const client = this.clients.get(playerId);
      
      if (!client) return;

      switch (message.type) {
        case 'setName':
          this.handleSetName(playerId, message.name);
          break;
        case 'createRoom':
          this.handleCreateRoom(playerId, message.isPrivate);
          break;
        case 'joinRoom':
          this.handleJoinRoom(playerId, message.roomId);
          break;
        case 'leaveRoom':
          this.handleLeaveRoom(playerId);
          break;
        case 'getRooms':
          this.handleGetRooms(playerId);
          break;
        case 'playerReady':
          this.handlePlayerReady(playerId, message.ready);
          break;
        case 'startGame':
          this.handleStartGame(playerId);
          break;
        case 'shoot':
          this.handleShoot(playerId, message.position, message.velocity);
          break;
        case 'input':
          this.handleInput(playerId, message);
          break;
        case 'chat':
          this.handleChat(playerId, message.message);
          break;
        case 'pickupPowerup':
          this.handlePickupPowerup(playerId, message.powerupId);
          break;
        case 'requestReplay':
          this.handleRequestReplay(playerId);
          break;
        default:
          console.warn(`Unknown message type: ${message.type}`);
      }
    } catch (error) {
      console.error('Error handling message:', error);
    }
  }

  async handleSetName(playerId, name) {
    const client = this.clients.get(playerId);
    if (client) {
      client.playerName = name || `Player_${playerId.substring(0, 4)}`;
      
      if (client.roomId) {
        const room = await this.roomManager.getRoom(client.roomId);
        if (room) {
          const player = room.players.find(p => p.id === playerId);
          if (player) {
            player.name = client.playerName;
            await this.roomManager.redisStore.saveRoom(room.id, room);
            this.broadcastToRoom(room.id, {
              type: 'roomUpdate',
              room
            });
          }
        }
      }
    }
  }

  async handleCreateRoom(playerId, isPrivate = false) {
    const client = this.clients.get(playerId);
    if (!client) return;

    try {
      if (client.roomId) {
        await this.handleLeaveRoom(playerId);
      }

      const room = await this.roomManager.createRoom(
        playerId,
        client.playerName,
        isPrivate
      );
      
      client.roomId = room.id;
      
      this.send(client.ws, {
        type: 'roomCreated',
        room
      });
      
      this.broadcastToRoom(room.id, {
        type: 'playerJoined',
        room,
        player: room.players[0]
      });

      this.startStateSync(room.id);
    } catch (error) {
      this.send(client.ws, {
        type: 'error',
        message: error.message
      });
    }
  }

  async handleJoinRoom(playerId, roomId) {
    const client = this.clients.get(playerId);
    if (!client) return;

    try {
      if (client.roomId) {
        await this.handleLeaveRoom(playerId);
      }

      const room = await this.roomManager.joinRoom(
        roomId,
        playerId,
        client.playerName
      );
      
      client.roomId = room.id;
      
      this.send(client.ws, {
        type: 'roomJoined',
        room
      });
      
      this.broadcastToRoom(room.id, {
        type: 'playerJoined',
        room,
        player: room.players[room.players.length - 1]
      });

      this.startStateSync(room.id);
    } catch (error) {
      this.send(client.ws, {
        type: 'error',
        message: error.message
      });
    }
  }

  async handleLeaveRoom(playerId) {
    const client = this.clients.get(playerId);
    if (!client || !client.roomId) return;

    const roomId = client.roomId;
    
    await this.roomManager.leaveRoom(roomId, playerId);
    client.roomId = null;
    
    this.send(client.ws, {
      type: 'roomLeft'
    });
    
    this.broadcastToRoom(roomId, {
      type: 'playerLeft',
      playerId
    });

    const room = await this.roomManager.getRoom(roomId);
    if (room && room.players.length > 0) {
      this.broadcastToRoom(roomId, {
        type: 'roomUpdate',
        room
      });
    } else {
      this.stopStateSync(roomId);
    }
  }

  async handleGetRooms(playerId) {
    const client = this.clients.get(playerId);
    if (!client) return;

    const rooms = await this.roomManager.getPublicRooms();
    this.send(client.ws, {
      type: 'roomsList',
      rooms
    });
  }

  async handlePlayerReady(playerId, ready) {
    const client = this.clients.get(playerId);
    if (!client || !client.roomId) return;

    const room = await this.roomManager.updatePlayerReady(
      client.roomId,
      playerId,
      ready
    );

    if (room) {
      this.broadcastToRoom(room.id, {
        type: 'roomUpdate',
        room
      });
    }
  }

  async handleStartGame(playerId) {
    const client = this.clients.get(playerId);
    if (!client || !client.roomId) return;

    try {
      const room = await this.roomManager.getRoom(client.roomId);
      if (!room || !room.players.find(p => p.id === playerId)?.isHost) {
        throw new Error('Only host can start game');
      }

      const updatedRoom = await this.roomManager.startGame(client.roomId);
      
      this.broadcastToRoom(updatedRoom.id, {
        type: 'gameStarted',
        room: updatedRoom
      });
    } catch (error) {
      this.send(client.ws, {
        type: 'error',
        message: error.message
      });
    }
  }

  handleShoot(playerId, position, velocity) {
    const client = this.clients.get(playerId);
    if (!client || !client.roomId) return;

    const physics = this.roomManager.getPhysicsEngine(client.roomId);
    if (!physics) return;

    const ballId = uuidv4();
    physics.addBall(ballId, position, velocity, playerId);

    this.broadcastToRoom(client.roomId, {
      type: 'ballSpawned',
      ballId,
      position,
      velocity,
      playerId
    });
  }

  handleInput(playerId, input) {
    const client = this.clients.get(playerId);
    if (!client || !client.roomId) return;

    this.broadcastToRoom(client.roomId, {
      type: 'playerInput',
      playerId,
      input
    }, playerId);
  }

  handleChat(playerId, message) {
    const client = this.clients.get(playerId);
    if (!client || !client.roomId) return;

    this.broadcastToRoom(client.roomId, {
      type: 'chat',
      playerId,
      playerName: client.playerName,
      message,
      timestamp: Date.now()
    });
  }

  handlePickupPowerup(playerId, powerupId) {
    const client = this.clients.get(playerId);
    if (!client || !client.roomId) return;

    const physics = this.roomManager.getPhysicsEngine(client.roomId);
    if (!physics) return;

    const result = physics.pickupPowerup(playerId, powerupId);
    if (result) {
      this.broadcastToRoom(client.roomId, {
        type: 'powerupPickedUp',
        powerupId: result.powerupId,
        type: result.type,
        playerId: result.playerId,
        duration: result.duration
      });
    }
  }

  async handleRequestReplay(playerId) {
    const client = this.clients.get(playerId);
    if (!client || !client.roomId) return;

    const physics = this.roomManager.getPhysicsEngine(client.roomId);
    if (!physics) return;

    const replayData = physics.getReplayData();
    this.send(client.ws, {
      type: 'replayData',
      ...replayData
    });
  }

  async handleDisconnect(playerId) {
    console.log(`Player disconnected: ${playerId}`);
    
    const client = this.clients.get(playerId);
    if (client && client.roomId) {
      await this.handleLeaveRoom(playerId);
    }
    
    this.clients.delete(playerId);
  }

  startStateSync(roomId) {
    if (this.stateSyncIntervals.has(roomId)) return;

    let gameEndedNotified = false;
    
    const interval = setInterval(async () => {
      const physics = this.roomManager.getPhysicsEngine(roomId);
      const room = await this.roomManager.getRoom(roomId);
      
      if (!physics || !room) {
        this.stopStateSync(roomId);
        return;
      }

      const state = physics.getStateForSync();
      const scores = physics.calculateScores(room.players);

      if (state) {
        this.broadcastToRoom(roomId, {
          type: 's',
          t: state.tick,
          ts: state.timestamp,
          b: state.balls,
          k: state.blocks,
          p: state.powerups,
          e: state.effects,
          d: state.destroyed,
          sc: scores,
          ge: state.gameEnded,
          wi: state.winnerId
        });
        
        if (state.gameEnded && !gameEndedNotified) {
          gameEndedNotified = true;
          this.broadcastToRoom(roomId, {
            type: 'gameEnded',
            winnerId: state.winnerId,
            scores
          });
        }
      }
    }, 1000 / 30);

    this.stateSyncIntervals.set(roomId, interval);
  }

  stopStateSync(roomId) {
    const interval = this.stateSyncIntervals.get(roomId);
    if (interval) {
      clearInterval(interval);
      this.stateSyncIntervals.delete(roomId);
    }
  }

  broadcastToRoom(roomId, message, excludePlayerId = null) {
    const messageStr = JSON.stringify(message);
    
    this.clients.forEach((client) => {
      if (client.roomId === roomId && client.playerId !== excludePlayerId) {
        if (client.ws.readyState === 1) {
          client.ws.send(messageStr);
        }
      }
    });
  }

  send(ws, message) {
    if (ws.readyState === 1) {
      ws.send(JSON.stringify(message));
    }
  }
}

module.exports = WebSocketManager;
