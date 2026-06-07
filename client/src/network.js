class NetworkManager {
  constructor() {
    this.ws = null;
    this.playerId = null;
    this.playerName = null;
    this.roomId = null;
    this.room = null;
    this.listeners = new Map();
    this.reconnectAttempts = 0;
    this.maxReconnectAttempts = 5;
    this.simulatedLatency = 0;
    this.packetLossRate = 0;
    this.messageQueue = [];
  }

  setSimulatedLatency(ms) {
    this.simulatedLatency = Math.max(0, ms);
    console.log(`Simulated latency set to ${this.simulatedLatency}ms`);
  }

  setPacketLossRate(rate) {
    this.packetLossRate = Math.max(0, Math.min(1, rate));
    console.log(`Packet loss rate set to ${this.packetLossRate * 100}%`);
  }

  connect() {
    return new Promise((resolve, reject) => {
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${protocol}//${window.location.host}`;
      
      this.ws = new WebSocket(wsUrl);

      this.ws.onopen = () => {
        console.log('Connected to server');
        this.reconnectAttempts = 0;
        this.emit('connected');
      };

      this.ws.onmessage = (event) => {
        try {
          const message = JSON.parse(event.data);
          
          if (this.simulatedLatency > 0) {
            const delay = this.simulatedLatency + (Math.random() - 0.5) * this.simulatedLatency * 0.4;
            setTimeout(() => {
              if (Math.random() >= this.packetLossRate) {
                this.handleMessage(message);
              }
            }, delay);
          } else {
            this.handleMessage(message);
          }
        } catch (error) {
          console.error('Error parsing message:', error);
        }
      };

      this.ws.onerror = (error) => {
        console.error('WebSocket error:', error);
        reject(error);
      };

      this.ws.onclose = () => {
        console.log('Disconnected from server');
        this.emit('disconnected');
        this.attemptReconnect();
      };
    });
  }

  attemptReconnect() {
    if (this.reconnectAttempts < this.maxReconnectAttempts) {
      this.reconnectAttempts++;
      console.log(`Reconnecting... (${this.reconnectAttempts}/${this.maxReconnectAttempts})`);
      setTimeout(() => this.connect(), 2000 * this.reconnectAttempts);
    }
  }

  handleMessage(message) {
    switch (message.type) {
      case 'connected':
        this.playerId = message.playerId;
        this.playerName = message.playerName;
        this.emit('connected', message);
        break;
      case 'roomCreated':
        this.room = message.room;
        this.roomId = message.room.id;
        this.emit('roomCreated', message.room);
        break;
      case 'roomJoined':
        this.room = message.room;
        this.roomId = message.room.id;
        this.emit('roomJoined', message.room);
        break;
      case 'roomLeft':
        this.room = null;
        this.roomId = null;
        this.emit('roomLeft');
        break;
      case 'roomUpdate':
        this.room = message.room;
        this.emit('roomUpdate', message.room);
        break;
      case 'playerJoined':
        this.room = message.room;
        this.emit('playerJoined', message.player, message.room);
        break;
      case 'playerLeft':
        if (this.room) {
          this.room.players = this.room.players.filter(p => p.id !== message.playerId);
        }
        this.emit('playerLeft', message.playerId);
        break;
      case 'roomsList':
        this.emit('roomsList', message.rooms);
        break;
      case 'gameStarted':
        this.room = message.room;
        this.emit('gameStarted', message.room);
        break;
      case 'stateUpdate':
        this.emit('stateUpdate', message.state, message.scores, message.serverTime);
        break;
      case 's':
        const state = {
          tick: message.t,
          timestamp: message.ts,
          balls: message.b ? message.b.map(x => ({
            id: x.id,
            position: x.p,
            velocity: x.v,
            playerId: x.pid
          })) : [],
          blocks: message.k ? message.k.map(x => ({
            id: x.id,
            position: x.p,
            rotation: x.r,
            velocity: x.v,
            ownerIndex: x.oi
          })) : [],
          powerups: message.p ? message.p.map(x => ({
            id: x.id,
            type: x.t,
            position: x.p
          })) : [],
          effects: message.e ? message.e.map(x => ({
            playerId: x.pid,
            effects: x.e ? x.e.map(ef => ({
              type: ef.t,
              remaining: ef.r
            })) : [],
            hasShield: x.s
          })) : [],
          destroyedBlocks: message.d || [],
          gameEnded: message.ge || false,
          winnerId: message.wi || null
        };
        this.emit('snapshot', state, message.sc, message.ts);
        break;
      case 'ballSpawned':
        this.emit('ballSpawned', message);
        break;
      case 'powerupPickedUp':
        this.emit('powerupPickedUp', message);
        break;
      case 'gameEnded':
        this.emit('gameEnded', message);
        break;
      case 'replayData':
        this.emit('replayData', message);
        break;
      case 'playerInput':
        this.emit('playerInput', message.playerId, message.input);
        break;
      case 'chat':
        this.emit('chat', message);
        break;
      case 'error':
        this.emit('error', message.message);
        break;
      default:
        console.warn('Unknown message type:', message.type);
    }
  }

  send(message) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      if (this.simulatedLatency > 0) {
        const delay = this.simulatedLatency + (Math.random() - 0.5) * this.simulatedLatency * 0.4;
        setTimeout(() => {
          if (Math.random() >= this.packetLossRate) {
            this.ws.send(JSON.stringify(message));
          }
        }, delay);
      } else {
        this.ws.send(JSON.stringify(message));
      }
    }
  }

  setName(name) {
    this.playerName = name;
    this.send({ type: 'setName', name });
  }

  createRoom(isPrivate = false) {
    this.send({ type: 'createRoom', isPrivate });
  }

  joinRoom(roomId) {
    this.send({ type: 'joinRoom', roomId: roomId.toUpperCase() });
  }

  leaveRoom() {
    this.send({ type: 'leaveRoom' });
  }

  getRooms() {
    this.send({ type: 'getRooms' });
  }

  setReady(ready) {
    this.send({ type: 'playerReady', ready });
  }

  startGame() {
    this.send({ type: 'startGame' });
  }

  shoot(position, velocity) {
    this.send({ type: 'shoot', position, velocity });
  }

  sendInput(input) {
    this.send({ type: 'input', input });
  }

  sendChat(message) {
    this.send({ type: 'chat', message });
  }

  requestReplay() {
    this.send({ type: 'requestReplay' });
  }

  on(event, callback) {
    if (!this.listeners.has(event)) {
      this.listeners.set(event, []);
    }
    this.listeners.get(event).push(callback);
  }

  off(event, callback) {
    if (this.listeners.has(event)) {
      const callbacks = this.listeners.get(event);
      const index = callbacks.indexOf(callback);
      if (index > -1) {
        callbacks.splice(index, 1);
      }
    }
  }

  emit(event, ...args) {
    if (this.listeners.has(event)) {
      this.listeners.get(event).forEach(callback => {
        try {
          callback(...args);
        } catch (error) {
          console.error(`Error in ${event} listener:`, error);
        }
      });
    }
  }
}

export const network = new NetworkManager();
