const GRAVITY = -9.8;
const FIXED_DT = 1 / 60;
const ARENA_RADIUS = 30;
const MAX_STATE_HISTORY = 120;
const REPLAY_DURATION = 30000;
const POWERUP_SPAWN_INTERVAL = 10000;
const POWERUP_TYPES = ['TRIPLE_BALL', 'SHIELD', 'BOUNCE', 'EXPLOSIVE'];

class PhysicsEngine {
  constructor() {
    this.bodies = new Map();
    this.blocks = [];
    this.powerups = new Map();
    this.playerEffects = new Map();
    
    this.lastUpdate = performance.now();
    this.tickRate = 60;
    this.tickCount = 0;
    this.stateHistory = [];
    
    this.replayBuffer = [];
    this.lastPowerupSpawn = 0;
    
    this.gameEnded = false;
    this.winnerId = null;
    
    this.tickInterval = setInterval(() => this.tick(), 1000 / this.tickRate);
  }

  initializeArena(players) {
    this.blocks = [];
    this.bodies.clear();
    this.powerups.clear();
    this.playerEffects.clear();
    this.stateHistory = [];
    this.replayBuffer = [];
    this.tickCount = 0;
    this.gameEnded = false;
    this.winnerId = null;
    this.lastPowerupSpawn = 0;
    
    players.forEach((player, playerIndex) => {
      this.playerEffects.set(player.id, {
        activeEffects: [],
        shield: false
      });
      
      const angle = (playerIndex / players.length) * Math.PI * 2;
      const towerAngle = angle + Math.PI;
      const towerRadius = ARENA_RADIUS - 10;
      
      const towerX = Math.cos(towerAngle) * towerRadius;
      const towerZ = Math.sin(towerAngle) * towerRadius;
      
      this.createTower(towerX, towerZ, playerIndex);
    });
    
    this.saveState();
    this.saveReplayFrame();
  }

  createTower(x, z, ownerIndex) {
    const blockSize = 1.5;
    const layers = 5;
    const blocksPerLayer = 3;
    
    for (let layer = 0; layer < layers; layer++) {
      const y = layer * blockSize + blockSize / 2;
      const offset = (layer % 2 === 0) ? 0 : blockSize / 2;
      
      for (let i = 0; i < blocksPerLayer; i++) {
        const blockX = x + (i - Math.floor(blocksPerLayer / 2)) * blockSize + offset;
        const blockId = `block_${ownerIndex}_${layer}_${i}`;
        
        this.blocks.push({
          id: blockId,
          position: { x: blockX, y, z },
          rotation: { x: 0, y: 0, z: 0 },
          velocity: { x: 0, y: 0, z: 0 },
          angularVelocity: { x: 0, y: 0, z: 0 },
          size: { x: blockSize, y: blockSize, z: blockSize },
          ownerIndex,
          destroyed: false,
          mass: 1
        });
      }
    }
  }

  spawnPowerup() {
    const angle = Math.random() * Math.PI * 2;
    const radius = ARENA_RADIUS * 0.4 + Math.random() * ARENA_RADIUS * 0.4;
    const x = Math.cos(angle) * radius;
    const z = Math.sin(angle) * radius;
    
    const type = POWERUP_TYPES[Math.floor(Math.random() * POWERUP_TYPES.length)];
    const powerupId = `powerup_${this.tickCount}_${Math.random().toString(36).substr(2, 9)}`;
    
    const powerup = {
      id: powerupId,
      type,
      position: { x, y: 1, z },
      spawnTick: this.tickCount,
      lifetime: 30000
    };
    
    this.powerups.set(powerupId, powerup);
    return powerup;
  }

  pickupPowerup(playerId, powerupId) {
    const powerup = this.powerups.get(powerupId);
    if (!powerup) return null;
    
    const effects = this.playerEffects.get(playerId);
    if (!effects) return null;
    
    const appliedEffect = {
      type: powerup.type,
      startTime: performance.now(),
      duration: this.getEffectDuration(powerup.type)
    };
    
    if (powerup.type === 'SHIELD') {
      effects.shield = true;
    }
    
    effects.activeEffects.push(appliedEffect);
    this.powerups.delete(powerupId);
    
    return {
      powerupId,
      type: powerup.type,
      playerId,
      duration: appliedEffect.duration
    };
  }

  getEffectDuration(type) {
    switch (type) {
      case 'TRIPLE_BALL': return 15000;
      case 'SHIELD': return 20000;
      case 'BOUNCE': return 12000;
      case 'EXPLOSIVE': return 15000;
      default: return 10000;
    }
  }

  updatePlayerEffects() {
    const now = performance.now();
    
    this.playerEffects.forEach((effects, playerId) => {
      effects.activeEffects = effects.activeEffects.filter(effect => {
        const expired = now - effect.startTime >= effect.duration;
        
        if (expired && effect.type === 'SHIELD') {
          effects.shield = false;
        }
        
        return !expired;
      });
    });
  }

  hasEffect(playerId, effectType) {
    const effects = this.playerEffects.get(playerId);
    if (!effects) return false;
    return effects.activeEffects.some(e => e.type === effectType);
  }

  addBall(ballId, position, velocity, playerId) {
    const effects = this.playerEffects.get(playerId);
    let finalVelocity = { ...velocity };
    let explosive = false;
    
    if (effects) {
      if (this.hasEffect(playerId, 'BOUNCE')) {
        finalVelocity = {
          x: velocity.x * 1.3,
          y: velocity.y * 1.2,
          z: velocity.z * 1.3
        };
      }
      explosive = this.hasEffect(playerId, 'EXPLOSIVE');
    }
    
    const ball = {
      id: ballId,
      type: 'ball',
      position: { ...position },
      velocity: finalVelocity,
      radius: 0.5,
      playerId,
      mass: 0.5,
      spawnTick: this.tickCount,
      explosive
    };
    this.bodies.set(ballId, ball);
    
    if (this.hasEffect(playerId, 'TRIPLE_BALL')) {
      for (let i = 0; i < 2; i++) {
        const angleOffset = (i === 0 ? 0.3 : -0.3);
        const cos = Math.cos(angleOffset);
        const sin = Math.sin(angleOffset);
        const extraVel = {
          x: velocity.x * cos - velocity.z * sin,
          y: velocity.y,
          z: velocity.x * sin + velocity.z * cos
        };
        const extraBall = {
          id: `${ballId}_extra_${i}`,
          type: 'ball',
          position: { ...position },
          velocity: extraVel,
          radius: 0.5,
          playerId,
          mass: 0.5,
          spawnTick: this.tickCount,
          explosive
        };
        this.bodies.set(extraBall.id, extraBall);
      }
    }
    
    return ball;
  }

  tick() {
    const now = performance.now();
    const dt = Math.min((now - this.lastUpdate) / 1000, 0.1);
    this.lastUpdate = now;
    this.tickCount++;

    this.updatePlayerEffects();
    
    if (!this.gameEnded && now - this.lastPowerupSpawn > POWERUP_SPAWN_INTERVAL) {
      if (this.powerups.size < 3) {
        this.spawnPowerup();
        this.lastPowerupSpawn = now;
      }
    }
    
    this.bodies.forEach((body, id) => {
      if (body.type === 'ball') {
        this.updateBall(body, dt);
        this.checkBallCollisions(body);
      }
    });

    this.blocks.forEach(block => {
      if (!block.destroyed) {
        this.updateBlock(block, dt);
      }
    });

    this.cleanupBodies();
    this.saveState();
    this.saveReplayFrame();
    
    if (!this.gameEnded) {
      this.checkGameEnd();
    }
  }

  saveReplayFrame() {
    const now = performance.now();
    const startTime = now - REPLAY_DURATION;
    
    const balls = [];
    this.bodies.forEach((body, id) => {
      if (body.type === 'ball') {
        balls.push({
          id: body.id,
          p: { ...body.position },
          v: { ...body.velocity },
          pid: body.playerId
        });
      }
    });

    const blocks = this.blocks.filter(b => !b.destroyed).map(b => ({
      id: b.id,
      p: { ...b.position },
      r: { ...b.rotation },
      oi: b.ownerIndex
    }));
    
    const powerups = [];
    this.powerups.forEach(p => {
      powerups.push({
        id: p.id,
        t: p.type,
        p: { ...p.position }
      });
    });

    const effects = [];
    this.playerEffects.forEach((eff, pid) => {
      effects.push({
        pid,
        e: eff.activeEffects.map(ae => ({ t: ae.type, r: Math.max(0, 1 - (now - ae.startTime) / ae.duration) })),
        s: eff.shield
      });
    });

    const frame = {
      t: this.tickCount,
      ts: now,
      b: balls,
      k: blocks,
      p: powerups,
      e: effects
    };

    this.replayBuffer.push(frame);
    
    while (this.replayBuffer.length > 0 && this.replayBuffer[0].ts < startTime) {
      this.replayBuffer.shift();
    }
  }

  getReplayData() {
    return {
      frames: [...this.replayBuffer],
      duration: REPLAY_DURATION,
      winnerId: this.winnerId
    };
  }

  checkGameEnd() {
    const playerBlockCounts = {};
    
    this.blocks.forEach(block => {
      if (!block.destroyed) {
        if (!playerBlockCounts[block.ownerIndex]) {
          playerBlockCounts[block.ownerIndex] = 0;
        }
        playerBlockCounts[block.ownerIndex]++;
      }
    });
    
    const playersWithBlocks = Object.keys(playerBlockCounts).length;
    
    if (playersWithBlocks <= 1 && this.blocks.length > 0) {
      this.gameEnded = true;
      const winnerIndex = playersWithBlocks === 1 ? parseInt(Object.keys(playerBlockCounts)[0]) : -1;
      
      if (winnerIndex >= 0) {
        return winnerIndex;
      }
    }
    
    return -1;
  }

  saveState() {
    const balls = [];
    this.bodies.forEach((body, id) => {
      if (body.type === 'ball') {
        balls.push({
          id: body.id,
          position: { ...body.position },
          velocity: { ...body.velocity },
          playerId: body.playerId
        });
      }
    });

    const blocks = this.blocks.filter(b => !b.destroyed).map(b => ({
      id: b.id,
      position: { ...b.position },
      rotation: { ...b.rotation },
      velocity: { ...b.velocity },
      ownerIndex: b.ownerIndex
    }));
    
    const powerups = [];
    this.powerups.forEach(p => {
      powerups.push({
        id: p.id,
        type: p.type,
        position: { ...p.position }
      });
    });
    
    const effects = [];
    this.playerEffects.forEach((eff, pid) => {
      effects.push({
        playerId: pid,
        effects: eff.activeEffects.map(ae => ({
          type: ae.type,
          remaining: Math.max(0, ae.duration - (performance.now() - ae.startTime))
        })),
        hasShield: eff.shield
      });
    });

    const destroyedBlocks = this.blocks.filter(b => b.destroyed).map(b => b.id);

    const state = {
      tick: this.tickCount,
      timestamp: performance.now(),
      balls,
      blocks,
      powerups,
      effects,
      destroyedBlocks,
      gameEnded: this.gameEnded,
      winnerId: this.winnerId
    };

    this.stateHistory.push(state);
    
    if (this.stateHistory.length > MAX_STATE_HISTORY) {
      this.stateHistory.shift();
    }
  }

  getStateAtTick(tick) {
    return this.stateHistory.find(s => s.tick === tick) || null;
  }

  getLatestState() {
    return this.stateHistory.length > 0 
      ? this.stateHistory[this.stateHistory.length - 1] 
      : null;
  }

  updateBall(ball, dt) {
    ball.velocity.y += GRAVITY * dt;
    ball.position.x += ball.velocity.x * dt;
    ball.position.y += ball.velocity.y * dt;
    ball.position.z += ball.velocity.z * dt;

    if (ball.position.y < ball.radius) {
      ball.position.y = ball.radius;
      ball.velocity.y *= -0.6;
      ball.velocity.x *= 0.9;
      ball.velocity.z *= 0.9;
    }

    const distFromCenter = Math.sqrt(
      ball.position.x ** 2 + ball.position.z ** 2
    );
    
    if (distFromCenter > ARENA_RADIUS - ball.radius) {
      const angle = Math.atan2(ball.position.z, ball.position.x);
      ball.position.x = Math.cos(angle) * (ARENA_RADIUS - ball.radius);
      ball.position.z = Math.sin(angle) * (ARENA_RADIUS - ball.radius);
      
      const normal = { x: -Math.cos(angle), y: 0, z: -Math.sin(angle) };
      const dot = ball.velocity.x * normal.x + ball.velocity.z * normal.z;
      ball.velocity.x -= 2 * dot * normal.x * 0.6;
      ball.velocity.z -= 2 * dot * normal.z * 0.6;
    }
  }

  updateBlock(block, dt) {
    if (block.velocity.y !== 0 || block.position.y > block.size.y / 2) {
      block.velocity.y += GRAVITY * dt;
      block.position.y += block.velocity.y * dt;
      
      if (block.position.y < block.size.y / 2) {
        block.position.y = block.size.y / 2;
        block.velocity.y = 0;
      }
    }
  }

  checkBallCollisions(ball) {
    this.blocks.forEach(block => {
      if (block.destroyed) return;
      
      if (this.checkBoxSphereCollision(block, ball)) {
        if (ball.explosive) {
          this.blocks.forEach(otherBlock => {
            if (!otherBlock.destroyed) {
              const dist = Math.sqrt(
                (otherBlock.position.x - ball.position.x) ** 2 +
                (otherBlock.position.y - ball.position.y) ** 2 +
                (otherBlock.position.z - ball.position.z) ** 2
              );
              if (dist < 5) {
                otherBlock.destroyed = true;
              }
            }
          });
        } else {
          block.destroyed = true;
        }
        
        const speed = Math.sqrt(
          ball.velocity.x ** 2 + 
          ball.velocity.y ** 2 + 
          ball.velocity.z ** 2
        );
        
        if (speed > 2) {
          const impact = {
            x: ball.velocity.x * 0.5,
            y: ball.velocity.y * 0.3,
            z: ball.velocity.z * 0.5
          };
          
          this.blocks.forEach(otherBlock => {
            if (!otherBlock.destroyed && otherBlock !== block) {
              const dist = Math.sqrt(
                (otherBlock.position.x - block.position.x) ** 2 +
                (otherBlock.position.y - block.position.y) ** 2 +
                (otherBlock.position.z - block.position.z) ** 2
              );
              
              if (dist < 3) {
                const force = (3 - dist) / 3;
                otherBlock.velocity.x += impact.x * force;
                otherBlock.velocity.y += Math.abs(impact.y) * force;
                otherBlock.velocity.z += impact.z * force;
              }
            }
          });
        }
      }
    });
  }

  checkBoxSphereCollision(box, sphere) {
    const halfSize = {
      x: box.size.x / 2,
      y: box.size.y / 2,
      z: box.size.z / 2
    };

    const closest = {
      x: Math.max(box.position.x - halfSize.x, Math.min(sphere.position.x, box.position.x + halfSize.x)),
      y: Math.max(box.position.y - halfSize.y, Math.min(sphere.position.y, box.position.y + halfSize.y)),
      z: Math.max(box.position.z - halfSize.z, Math.min(sphere.position.z, box.position.z + halfSize.z))
    };

    const distance = Math.sqrt(
      (sphere.position.x - closest.x) ** 2 +
      (sphere.position.y - closest.y) ** 2 +
      (sphere.position.z - closest.z) ** 2
    );

    return distance < sphere.radius;
  }

  cleanupBodies() {
    const toRemove = [];
    
    this.bodies.forEach((body, id) => {
      if (body.type === 'ball') {
        const speed = Math.sqrt(
          body.velocity.x ** 2 + 
          body.velocity.y ** 2 + 
          body.velocity.z ** 2
        );
        
        if (speed < 0.1 && body.position.y < body.radius + 0.1) {
          toRemove.push(id);
        }
        
        if (body.position.y < -10) {
          toRemove.push(id);
        }
      }
    });

    toRemove.forEach(id => this.bodies.delete(id));
    
    const now = performance.now();
    this.powerups.forEach((powerup, id) => {
      if (now - powerup.spawnTick * (1000 / 60) > powerup.lifetime) {
        this.powerups.delete(id);
      }
    });
  }

  getState() {
    const latest = this.getLatestState();
    if (!latest) {
      return {
        tick: this.tickCount,
        timestamp: performance.now(),
        balls: [],
        blocks: [],
        powerups: [],
        effects: [],
        destroyedBlocks: []
      };
    }
    return { ...latest };
  }

  getStateForSync() {
    const latest = this.getLatestState();
    if (!latest) return null;
    
    return {
      tick: latest.tick,
      timestamp: latest.timestamp,
      balls: latest.balls.map(b => ({
        id: b.id,
        p: b.position,
        v: b.velocity,
        pid: b.playerId
      })),
      blocks: latest.blocks.map(b => ({
        id: b.id,
        p: b.position,
        r: b.rotation,
        v: b.velocity,
        oi: b.ownerIndex
      })),
      powerups: latest.powerups.map(p => ({
        id: p.id,
        t: p.type,
        p: p.position
      })),
      effects: latest.effects.map(e => ({
        pid: e.playerId,
        e: e.effects.map(ef => ({ t: ef.type, r: ef.remaining })),
        s: e.hasShield
      })),
      destroyed: latest.destroyedBlocks,
      gameEnded: latest.gameEnded,
      winnerId: latest.winnerId
    };
  }

  calculateScores(players) {
    const scores = {};
    
    players.forEach((player, index) => {
      const remainingBlocks = this.blocks.filter(
        b => !b.destroyed && b.ownerIndex === index
      );
      
      const totalBlocks = this.blocks.filter(b => b.ownerIndex === index).length;
      const destroyed = totalBlocks - remainingBlocks.length;
      scores[player.id] = destroyed * 10;
    });

    return scores;
  }

  destroy() {
    if (this.tickInterval) {
      clearInterval(this.tickInterval);
    }
  }
}

module.exports = PhysicsEngine;
