const { v4: uuidv4 } = require('uuid');
const PhysicsEngine = require('./physicsEngine');

const MAX_PLAYERS_PER_ROOM = 4;
const ARENA_RADIUS = 30;

class RoomManager {
  constructor(redisStore) {
    this.redisStore = redisStore;
    this.rooms = new Map();
    this.physicsEngines = new Map();
  }

  generateRoomId() {
    return Math.random().toString(36).substring(2, 8).toUpperCase();
  }

  getPlayerPosition(playerIndex) {
    const angle = (playerIndex / MAX_PLAYERS_PER_ROOM) * Math.PI * 2;
    return {
      x: Math.cos(angle) * (ARENA_RADIUS - 5),
      y: 0,
      z: Math.sin(angle) * (ARENA_RADIUS - 5)
    };
  }

  async createRoom(playerId, playerName, isPrivate = false) {
    const roomId = this.generateRoomId();
    
    const position = this.getPlayerPosition(0);
    
    const room = {
      id: roomId,
      name: `${playerName}'s Room`,
      isPrivate,
      players: [{
        id: playerId,
        name: playerName,
        position,
        rotation: { x: 0, y: Math.atan2(-position.x, -position.z), z: 0 },
        score: 0,
        isHost: true,
        ready: false
      }],
      gameState: 'waiting',
      maxPlayers: MAX_PLAYERS_PER_ROOM,
      createdAt: Date.now()
    };

    this.rooms.set(roomId, room);
    this.physicsEngines.set(roomId, new PhysicsEngine());
    
    await this.redisStore.saveRoom(roomId, room);
    await this.redisStore.setPlayerRoom(playerId, roomId);
    
    return room;
  }

  async joinRoom(roomId, playerId, playerName) {
    let room = this.rooms.get(roomId) || await this.redisStore.getRoom(roomId);
    
    if (!room) {
      throw new Error('Room not found');
    }

    if (room.players.length >= room.maxPlayers) {
      throw new Error('Room is full');
    }

    if (room.players.find(p => p.id === playerId)) {
      return room;
    }

    const position = this.getPlayerPosition(room.players.length);
    
    const newPlayer = {
      id: playerId,
      name: playerName,
      position,
      rotation: { x: 0, y: Math.atan2(-position.x, -position.z), z: 0 },
      score: 0,
      isHost: false,
      ready: false
    };

    room.players.push(newPlayer);
    
    this.rooms.set(roomId, room);
    await this.redisStore.saveRoom(roomId, room);
    await this.redisStore.setPlayerRoom(playerId, roomId);
    
    return room;
  }

  async leaveRoom(roomId, playerId) {
    let room = this.rooms.get(roomId) || await this.redisStore.getRoom(roomId);
    
    if (!room) return;

    room.players = room.players.filter(p => p.id !== playerId);
    await this.redisStore.clearPlayerRoom(playerId);

    if (room.players.length === 0) {
      this.rooms.delete(roomId);
      this.physicsEngines.delete(roomId);
      await this.redisStore.deleteRoom(roomId);
    } else {
      const leavingPlayer = room.players.find(p => p.id === playerId);
      if (leavingPlayer?.isHost && room.players.length > 0) {
        room.players[0].isHost = true;
      }
      this.rooms.set(roomId, room);
      await this.redisStore.saveRoom(roomId, room);
    }

    return room;
  }

  async getRoom(roomId) {
    return this.rooms.get(roomId) || await this.redisStore.getRoom(roomId);
  }

  async getPublicRooms() {
    const allRooms = await this.redisStore.getAllRooms();
    const inMemoryRooms = Array.from(this.rooms.values());
    
    const roomMap = new Map();
    
    for (const room of inMemoryRooms) {
      if (!room.isPrivate && room.gameState === 'waiting') {
        roomMap.set(room.id, room);
      }
    }
    
    for (const room of allRooms) {
      if (!room.isPrivate && room.gameState === 'waiting' && !roomMap.has(room.id)) {
        roomMap.set(room.id, room);
      }
    }
    
    return Array.from(roomMap.values()).map(room => ({
      id: room.id,
      name: room.name,
      playerCount: room.players.length,
      maxPlayers: room.maxPlayers
    }));
  }

  getPhysicsEngine(roomId) {
    return this.physicsEngines.get(roomId);
  }

  async updatePlayerReady(roomId, playerId, ready) {
    const room = this.rooms.get(roomId);
    if (!room) return;

    const player = room.players.find(p => p.id === playerId);
    if (player) {
      player.ready = ready;
      await this.redisStore.saveRoom(roomId, room);
    }
    
    return room;
  }

  async startGame(roomId) {
    const room = this.rooms.get(roomId);
    if (!room) return;

    const allReady = room.players.every(p => p.ready);
    if (!allReady || room.players.length < 2) {
      throw new Error('Not enough players ready');
    }

    room.gameState = 'playing';
    const physics = this.physicsEngines.get(roomId);
    if (physics) {
      physics.initializeArena(room.players);
    }
    
    await this.redisStore.saveRoom(roomId, room);
    return room;
  }
}

module.exports = RoomManager;
