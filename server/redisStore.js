const { createClient } = require('redis');

class RedisStore {
  constructor() {
    this.client = null;
  }

  async connect() {
    this.client = createClient({
      url: process.env.REDIS_URL || 'redis://localhost:6379'
    });
    
    this.client.on('error', (err) => console.error('Redis Client Error:', err));
    
    await this.client.connect();
    console.log('Connected to Redis');
  }

  async disconnect() {
    if (this.client) {
      await this.client.disconnect();
    }
  }

  async getRoom(roomId) {
    const data = await this.client.get(`room:${roomId}`);
    return data ? JSON.parse(data) : null;
  }

  async saveRoom(roomId, roomData) {
    await this.client.setEx(`room:${roomId}`, 3600, JSON.stringify(roomData));
  }

  async deleteRoom(roomId) {
    await this.client.del(`room:${roomId}`);
  }

  async getAllRooms() {
    const keys = await this.client.keys('room:*');
    const rooms = [];
    for (const key of keys) {
      const data = await this.client.get(key);
      if (data) {
        rooms.push(JSON.parse(data));
      }
    }
    return rooms;
  }

  async getPlayer(playerId) {
    const data = await this.client.get(`player:${playerId}`);
    return data ? JSON.parse(data) : null;
  }

  async savePlayer(playerId, playerData) {
    await this.client.setEx(`player:${playerId}`, 3600, JSON.stringify(playerData));
  }

  async deletePlayer(playerId) {
    await this.client.del(`player:${playerId}`);
  }

  async setPlayerRoom(playerId, roomId) {
    await this.client.set(`player:${playerId}:room`, roomId, { EX: 3600 });
  }

  async getPlayerRoom(playerId) {
    return await this.client.get(`player:${playerId}:room`);
  }

  async clearPlayerRoom(playerId) {
    await this.client.del(`player:${playerId}:room`);
  }
}

module.exports = RedisStore;
