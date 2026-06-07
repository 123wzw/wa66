import { GameEngine } from './game/GameEngine.js';
import { network } from './network.js';
import { POWERUP_INFO } from './game/PhysicsWorld.js';

class GameApp {
  constructor() {
    this.gameEngine = null;
    this.currentRoom = null;
    this.isReady = false;
    this.replayData = null;
    this.replayInterval = null;
    
    this.init();
  }

  init() {
    const container = document.getElementById('game-container');
    this.gameEngine = new GameEngine(container);
    
    this.setupUI();
    this.setupNetworkListeners();
    this.setupGameCallbacks();
    this.connectToServer();
  }

  setupUI() {
    document.getElementById('btn-create-room').addEventListener('click', () => this.createRoom());
    document.getElementById('btn-list-rooms').addEventListener('click', () => this.showRoomsList());
    document.getElementById('btn-join-room').addEventListener('click', () => this.joinRoom());
    document.getElementById('btn-back-to-menu').addEventListener('click', () => this.showMainMenu());
    document.getElementById('btn-ready').addEventListener('click', () => this.toggleReady());
    document.getElementById('btn-start-game').addEventListener('click', () => this.startGame());
    document.getElementById('btn-leave-room').addEventListener('click', () => this.leaveRoom());
    
    document.getElementById('btn-watch-replay').addEventListener('click', () => this.startReplay());
    document.getElementById('btn-back-to-lobby').addEventListener('click', () => this.backToLobby());
    document.getElementById('btn-exit-replay').addEventListener('click', () => this.exitReplay());
    
    const nameInput = document.getElementById('player-name');
    nameInput.addEventListener('change', (e) => {
      if (e.target.value.trim()) {
        network.setName(e.target.value.trim());
      }
    });
    
    this.setupDebugPanel();
  }

  setupGameCallbacks() {
    this.gameEngine.setOnEffectsUpdate((effects) => {
      this.updatePowerupsHUD(effects);
    });
    
    this.gameEngine.setOnGameEnd((winnerId, scores) => {
      this.showGameEnd(winnerId, scores);
    });
    
    this.gameEngine.setReplayDataCallback((data) => {
      this.replayData = data;
    });
  }

  setupDebugPanel() {
    const debugPanel = document.getElementById('debug-panel');
    const debugToggle = document.getElementById('debug-toggle');
    const latencySlider = document.getElementById('latency-slider');
    const latencyValue = document.getElementById('latency-value');
    const packetlossSlider = document.getElementById('packetloss-slider');
    const packetlossValue = document.getElementById('packetloss-value');
    const interpSlider = document.getElementById('interp-slider');
    const interpValue = document.getElementById('interp-value');

    debugToggle.addEventListener('click', () => {
      debugPanel.classList.toggle('collapsed');
    });

    latencySlider.addEventListener('input', (e) => {
      const value = parseInt(e.target.value);
      latencyValue.textContent = value;
      network.setSimulatedLatency(value);
    });

    packetlossSlider.addEventListener('input', (e) => {
      const value = parseInt(e.target.value);
      packetlossValue.textContent = value;
      network.setPacketLossRate(value / 100);
    });

    interpSlider.addEventListener('input', (e) => {
      const value = parseInt(e.target.value);
      interpValue.textContent = value;
      if (this.gameEngine && this.gameEngine.physicsWorld) {
        this.gameEngine.physicsWorld.INTERPOLATION_DELAY = value;
      }
    });
  }

  setupNetworkListeners() {
    network.on('connected', (data) => {
      document.getElementById('connection-status').textContent = '已连接到服务器';
      document.getElementById('connection-status').classList.add('connected');
      
      if (data.playerName) {
        document.getElementById('player-name').value = data.playerName;
      }
    });

    network.on('disconnected', () => {
      document.getElementById('connection-status').textContent = '连接断开，正在重连...';
      document.getElementById('connection-status').classList.remove('connected');
      document.getElementById('connection-status').classList.add('error');
    });

    network.on('roomCreated', (room) => {
      this.currentRoom = room;
      this.showRoom(room);
    });

    network.on('roomJoined', (room) => {
      this.currentRoom = room;
      this.showRoom(room);
    });

    network.on('roomLeft', () => {
      this.currentRoom = null;
      this.isReady = false;
      this.showMainMenu();
    });

    network.on('roomUpdate', (room) => {
      this.currentRoom = room;
      this.updateRoomUI(room);
    });

    network.on('playerJoined', (player, room) => {
      this.currentRoom = room;
      this.updateRoomUI(room);
      this.showMessage(`${player.name} 加入了房间`);
    });

    network.on('playerLeft', (playerId) => {
      if (this.currentRoom) {
        this.currentRoom.players = this.currentRoom.players.filter(p => p.id !== playerId);
        this.updateRoomUI(this.currentRoom);
      }
    });

    network.on('roomsList', (rooms) => {
      this.updateRoomsList(rooms);
    });

    network.on('gameStarted', (room) => {
      this.currentRoom = room;
      this.startGameUI(room);
    });

    network.on('stateUpdate', (state, scores) => {
      this.updateScoreboard(scores);
    });

    network.on('gameEnded', (data) => {
      this.showGameEnd(data.winnerId, data.scores);
    });

    network.on('replayData', (data) => {
      this.replayData = data;
    });

    network.on('error', (message) => {
      this.showError(message);
    });
  }

  updatePowerupsHUD(effects) {
    const container = document.getElementById('powerups-hud');
    container.innerHTML = '';
    
    if (!effects || !effects.activeEffects) return;
    
    effects.activeEffects.forEach(effect => {
      const info = POWERUP_INFO[effect.type];
      if (!info) return;
      
      const item = document.createElement('div');
      item.className = 'powerup-hud-item';
      item.style.background = `rgba(${this.hexToRgb(info.color)}, 0.3)`;
      item.style.borderColor = `#${info.color.toString(16).padStart(6, '0')}`;
      
      const remainingPercent = typeof effect.remaining === 'number' 
        ? effect.remaining * 100 
        : 100;
      
      item.innerHTML = `
        <span>${info.icon}</span>
        <div class="cooldown">
          <div class="cooldown-fill" style="width: ${remainingPercent}%"></div>
        </div>
      `;
      
      container.appendChild(item);
    });
  }

  hexToRgb(hex) {
    const r = (hex >> 16) & 255;
    const g = (hex >> 8) & 255;
    const b = hex & 255;
    return `${r}, ${g}, ${b}`;
  }

  showGameEnd(winnerId, scores) {
    const titleEl = document.getElementById('game-result-title');
    const scoresEl = document.getElementById('final-scores');
    
    const winner = this.currentRoom?.players.find(p => p.id === winnerId);
    
    if (winnerId === network.playerId) {
      titleEl.textContent = '🎉 你赢了！';
    } else if (winner) {
      titleEl.textContent = `🏆 ${winner.name} 获胜！`;
    } else {
      titleEl.textContent = '游戏结束';
    }
    
    scoresEl.innerHTML = '';
    const sortedPlayers = [...(this.currentRoom?.players || [])].sort((a, b) => 
      (scores[b.id] || 0) - (scores[a.id] || 0)
    );
    
    sortedPlayers.forEach((player, index) => {
      const score = scores[player.id] || 0;
      const isWinner = player.id === winnerId;
      
      const item = document.createElement('div');
      item.className = `final-score-item ${isWinner ? 'winner' : ''}`;
      item.innerHTML = `
        <span class="player-name">${index + 1}. ${player.name}</span>
        <span class="player-score">${score} 分</span>
      `;
      scoresEl.appendChild(item);
    });
    
    document.getElementById('game-end-screen').classList.add('active');
  }

  startReplay() {
    if (!this.replayData) {
      this.showError('回放数据尚未准备好');
      return;
    }
    
    document.getElementById('game-end-screen').classList.remove('active');
    document.getElementById('game-hud').classList.remove('active');
    document.getElementById('replay-controls').classList.add('active');
    
    this.gameEngine.startReplay(this.replayData);
    
    if (this.replayInterval) {
      clearInterval(this.replayInterval);
    }
    
    this.replayInterval = setInterval(() => {
      const progress = this.gameEngine.physicsWorld.getReplayProgress();
      const progressBar = document.getElementById('replay-progress-bar');
      if (progressBar) {
        progressBar.style.width = `${progress * 100}%`;
      }
      
      if (this.gameEngine.physicsWorld.isReplayFinished()) {
        this.exitReplay();
      }
    }, 100);
  }

  exitReplay() {
    if (this.replayInterval) {
      clearInterval(this.replayInterval);
      this.replayInterval = null;
    }
    
    this.gameEngine.stopReplay();
    
    document.getElementById('replay-controls').classList.remove('active');
    document.getElementById('game-hud').classList.add('active');
    document.getElementById('game-end-screen').classList.add('active');
    
    const progressBar = document.getElementById('replay-progress-bar');
    if (progressBar) {
      progressBar.style.width = '0%';
    }
  }

  backToLobby() {
    document.getElementById('game-end-screen').classList.remove('active');
    document.getElementById('game-hud').classList.remove('active');
    this.showRoom(this.currentRoom);
  }

  async connectToServer() {
    try {
      await network.connect();
    } catch (error) {
      document.getElementById('connection-status').textContent = '连接失败，请刷新页面重试';
      document.getElementById('connection-status').classList.add('error');
    }
  }

  createRoom() {
    const nameInput = document.getElementById('player-name');
    const name = nameInput.value.trim();
    if (name) {
      network.setName(name);
    }
    network.createRoom(false);
  }

  showRoomsList() {
    network.getRooms();
    this.showScreen('room-lobby');
  }

  updateRoomsList(rooms) {
    const container = document.getElementById('rooms-list');
    container.innerHTML = '';
    
    if (rooms.length === 0) {
      container.innerHTML = '<div style="color: #888; text-align: center; padding: 20px;">暂无可用房间</div>';
      return;
    }
    
    rooms.forEach(room => {
      const item = document.createElement('div');
      item.className = 'room-item';
      item.innerHTML = `
        <div class="room-info">
          <div class="room-name">${room.name}</div>
          <div class="room-id">ID: ${room.id}</div>
        </div>
        <div class="room-players">${room.playerCount}/${room.maxPlayers}</div>
      `;
      item.addEventListener('click', () => {
        network.joinRoom(room.id);
      });
      container.appendChild(item);
    });
  }

  joinRoom() {
    const roomIdInput = document.getElementById('room-id-input');
    const roomId = roomIdInput.value.trim();
    if (roomId) {
      const nameInput = document.getElementById('player-name');
      const name = nameInput.value.trim();
      if (name) {
        network.setName(name);
      }
      network.joinRoom(roomId);
    }
  }

  showRoom(room) {
    document.getElementById('room-id-display').textContent = room.id;
    this.updateRoomUI(room);
    this.showScreen('game-room');
  }

  updateRoomUI(room) {
    const container = document.getElementById('players-list');
    container.innerHTML = '';
    
    const myPlayer = room.players.find(p => p.id === network.playerId);
    const isHost = myPlayer?.isHost;
    
    room.players.forEach(player => {
      const item = document.createElement('div');
      item.className = 'player-item';
      item.innerHTML = `
        <div class="player-name">
          ${player.name}
          ${player.isHost ? '<span class="player-host">(房主)</span>' : ''}
        </div>
        <div class="player-status ${player.ready ? 'ready' : 'not-ready'}">
          ${player.ready ? '已准备' : '未准备'}
        </div>
      `;
      container.appendChild(item);
    });
    
    const startBtn = document.getElementById('btn-start-game');
    if (isHost) {
      startBtn.style.display = 'block';
      const allReady = room.players.every(p => p.ready);
      const enoughPlayers = room.players.length >= 2;
      startBtn.disabled = !allReady || !enoughPlayers;
    } else {
      startBtn.style.display = 'none';
    }
    
    const readyBtn = document.getElementById('btn-ready');
    this.isReady = myPlayer?.ready || false;
    readyBtn.textContent = this.isReady ? '取消准备' : '准备';
  }

  toggleReady() {
    this.isReady = !this.isReady;
    network.setReady(this.isReady);
  }

  startGame() {
    network.startGame();
  }

  startGameUI(room) {
    document.querySelectorAll('.menu-screen').forEach(screen => {
      screen.classList.remove('active');
    });
    document.getElementById('game-hud').classList.add('active');
    this.gameEngine.startGame(room);
    this.gameEngine.setScoreboardCallback((scores) => this.updateScoreboard(scores));
    this.updateScoreboard({});
    this.updatePowerupsHUD({ activeEffects: [] });
  }

  updateScoreboard(scores) {
    if (!this.currentRoom) return;
    
    const container = document.getElementById('scoreboard');
    container.innerHTML = '';
    
    this.currentRoom.players.forEach(player => {
      const score = scores[player.id] || 0;
      const item = document.createElement('div');
      item.className = 'score-item';
      item.innerHTML = `
        <div class="name">${player.name}</div>
        <div class="score">${score}</div>
      `;
      container.appendChild(item);
    });
  }

  leaveRoom() {
    network.leaveRoom();
    document.getElementById('game-hud').classList.remove('active');
    document.getElementById('game-end-screen').classList.remove('active');
    document.querySelectorAll('.menu-screen').forEach(screen => {
      screen.classList.remove('active');
    });
    document.getElementById('main-menu').classList.add('active');
  }

  showMainMenu() {
    this.showScreen('main-menu');
  }

  showScreen(screenId) {
    document.querySelectorAll('.menu-screen').forEach(screen => {
      screen.classList.remove('active');
    });
    document.getElementById(screenId).classList.add('active');
  }

  showMessage(text) {
    console.log(text);
  }

  showError(message) {
    const errorEl = document.getElementById('error-message');
    errorEl.textContent = message;
    errorEl.classList.add('show');
    
    setTimeout(() => {
      errorEl.classList.remove('show');
    }, 3000);
  }
}

window.addEventListener('DOMContentLoaded', () => {
  new GameApp();
});
