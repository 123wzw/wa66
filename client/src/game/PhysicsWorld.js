const GRAVITY = -9.8;
const ARENA_RADIUS = 30;
const MAX_SNAPSHOTS = 60;
const DEFAULT_INTERPOLATION_DELAY = 100;

export const POWERUP_INFO = {
  TRIPLE_BALL: { name: '三倍弹丸', color: 0xff6b6b, icon: '⚡' },
  SHIELD: { name: '护盾', color: 0x4ecdc4, icon: '🛡' },
  BOUNCE: { name: '弹跳加速', color: 0xffe66d, icon: '🔄' },
  EXPLOSIVE: { name: '爆炸弹丸', color: 0xff8c42, icon: '💥' }
};

export class PhysicsWorld {
  constructor() {
    this.balls = new Map();
    this.blocks = new Map();
    this.powerups = new Map();
    this.playerEffects = new Map();
    
    this.snapshots = [];
    this.interpolatedBalls = new Map();
    this.interpolatedBlocks = new Map();
    this.interpolatedPowerups = new Map();
    
    this.serverTimeOffset = 0;
    this.latestTick = 0;
    
    this.INTERPOLATION_DELAY = DEFAULT_INTERPOLATION_DELAY;
    
    this.pendingSpawns = [];
    
    this.replayMode = false;
    this.replayData = null;
    this.replayTime = 0;
    this.replayStartTime = 0;
    
    this.gameEnded = false;
    this.winnerId = null;
    
    this.onGameEndCallback = null;
  }

  initializeArena(players) {
    this.blocks.clear();
    this.balls.clear();
    this.powerups.clear();
    this.playerEffects.clear();
    
    this.snapshots = [];
    this.interpolatedBalls.clear();
    this.interpolatedBlocks.clear();
    this.interpolatedPowerups.clear();
    
    this.latestTick = 0;
    this.replayMode = false;
    this.replayData = null;
    this.gameEnded = false;
    this.winnerId = null;
    
    players.forEach((player, playerIndex) => {
      this.playerEffects.set(player.id, {
        activeEffects: [],
        hasShield: false
      });
      
      const angle = (playerIndex / players.length) * Math.PI * 2;
      const towerAngle = angle + Math.PI;
      const towerRadius = ARENA_RADIUS - 10;
      
      const towerX = Math.cos(towerAngle) * towerRadius;
      const towerZ = Math.sin(towerAngle) * towerRadius;
      
      this.createTower(towerX, towerZ, playerIndex);
    });
    
    this.blocks.forEach((block, id) => {
      this.interpolatedBlocks.set(id, {
        position: { ...block.position },
        rotation: { ...block.rotation }
      });
    });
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
        
        this.blocks.set(blockId, {
          id: blockId,
          position: { x: blockX, y, z },
          rotation: { x: 0, y: 0, z: 0 },
          velocity: { x: 0, y: 0, z: 0 },
          size: { x: blockSize, y: blockSize, z: blockSize },
          ownerIndex,
          destroyed: false
        });
      }
    }
  }

  addBall(ballId, position, velocity, playerId) {
    const ball = {
      id: ballId,
      position: { ...position },
      velocity: { ...velocity },
      radius: 0.5,
      playerId,
      isLocal: true,
      spawnTime: performance.now()
    };
    this.balls.set(ballId, ball);
    this.pendingSpawns.push({ ballId, position, velocity, playerId });
    return ball;
  }

  addSnapshot(snapshot, serverTimestamp) {
    if (this.replayMode) return;
    
    const snapshotData = {
      tick: snapshot.tick,
      timestamp: serverTimestamp,
      balls: new Map(),
      blocks: new Map(),
      powerups: new Map(),
      effects: new Map(),
      destroyed: new Set(snapshot.destroyed || []),
      gameEnded: snapshot.ge || false,
      winnerId: snapshot.wi || null
    };

    (snapshot.b || []).forEach(b => {
      snapshotData.balls.set(b.id, {
        id: b.id,
        position: b.p,
        velocity: b.v,
        playerId: b.pid
      });
    });

    (snapshot.k || []).forEach(b => {
      snapshotData.blocks.set(b.id, {
        id: b.id,
        position: b.p,
        rotation: b.r,
        velocity: b.v,
        ownerIndex: b.oi
      });
    });

    (snapshot.p || []).forEach(p => {
      snapshotData.powerups.set(p.id, {
        id: p.id,
        type: p.t,
        position: p.p
      });
    });

    (snapshot.e || []).forEach(e => {
      snapshotData.effects.set(e.pid, {
        effects: (e.e || []).map(ef => ({
          type: ef.t,
          remaining: ef.r
        })),
        hasShield: e.s || false
      });
    });

    this.snapshots.push(snapshotData);
    
    while (this.snapshots.length > MAX_SNAPSHOTS) {
      this.snapshots.shift();
    }

    if (snapshotData.gameEnded && !this.gameEnded) {
      this.gameEnded = true;
      this.winnerId = snapshotData.winnerId;
      if (this.onGameEndCallback) {
        this.onGameEndCallback(this.winnerId);
      }
    }
  }

  setServerTimeOffset(offset) {
    this.serverTimeOffset = offset;
  }

  getPlayerEffects(playerId) {
    return this.playerEffects.get(playerId) || { activeEffects: [], hasShield: false };
  }

  getAllInterpolatedBalls() {
    return Array.from(this.interpolatedBalls.values());
  }

  getAllInterpolatedBlocks() {
    return Array.from(this.interpolatedBlocks.values());
  }

  getAllInterpolatedPowerups() {
    return Array.from(this.interpolatedPowerups.values());
  }

  updateInterpolation() {
    if (this.replayMode) {
      this.updateReplay();
      return;
    }
    
    const now = performance.now();
    const renderTime = now - this.INTERPOLATION_DELAY;
    
    if (this.snapshots.length < 2) {
      this.balls.forEach((ball, id) => {
        const interp = this.interpolatedBalls.get(id);
        if (interp) {
          interp.position = { ...ball.position };
        } else {
          this.interpolatedBalls.set(id, {
            id: ball.id,
            position: { ...ball.position },
            playerId: ball.playerId
          });
        }
      });
      return;
    }

    let prevIndex = 0;
    let nextIndex = this.snapshots.length - 1;
    
    for (let i = 0; i < this.snapshots.length - 1; i++) {
      if (this.snapshots[i].timestamp <= renderTime && 
          this.snapshots[i + 1].timestamp >= renderTime) {
        prevIndex = i;
        nextIndex = i + 1;
        break;
      }
    }

    const prev = this.snapshots[prevIndex];
    const next = this.snapshots[nextIndex];
    const alpha = next.timestamp !== prev.timestamp 
      ? (renderTime - prev.timestamp) / (next.timestamp - prev.timestamp) 
      : 0;

    this.interpolateBalls(prev, next, Math.max(0, Math.min(1, alpha)));
    this.interpolateBlocks(prev, next, Math.max(0, Math.min(1, alpha)));
    this.interpolatePowerups(prev, next, Math.max(0, Math.min(1, alpha)));
    this.updateEffectsFromSnapshot(next);
    
    this.latestTick = next.tick;
  }

  interpolateBalls(prev, next, alpha) {
    const allBallIds = new Set([
      ...prev.balls.keys(),
      ...next.balls.keys(),
      ...this.balls.keys()
    ]);

    const interpolated = new Map();

    allBallIds.forEach(id => {
      const prevBall = prev.balls.get(id);
      const nextBall = next.balls.get(id);
      const localBall = this.balls.get(id);

      if (nextBall) {
        if (prevBall) {
          interpolated.set(id, {
            id,
            position: {
              x: prevBall.position.x + (nextBall.position.x - prevBall.position.x) * alpha,
              y: prevBall.position.y + (nextBall.position.y - prevBall.position.y) * alpha,
              z: prevBall.position.z + (nextBall.position.z - prevBall.position.z) * alpha
            },
            playerId: nextBall.playerId
          });
        } else {
          interpolated.set(id, {
            id,
            position: { ...nextBall.position },
            playerId: nextBall.playerId
          });
        }
        
        if (localBall && localBall.isLocal) {
          const dist = Math.sqrt(
            (nextBall.position.x - localBall.position.x) ** 2 +
            (nextBall.position.y - localBall.position.y) ** 2 +
            (nextBall.position.z - localBall.position.z) ** 2
          );
          
          if (dist > 3.0) {
            localBall.position = { ...nextBall.position };
            localBall.velocity = { ...nextBall.velocity };
          } else if (dist > 0.1) {
            const blend = 0.15;
            localBall.position.x += (nextBall.position.x - localBall.position.x) * blend;
            localBall.position.y += (nextBall.position.y - localBall.position.y) * blend;
            localBall.position.z += (nextBall.position.z - localBall.position.z) * blend;
          }
        }
      } else if (localBall && localBall.isLocal) {
        interpolated.set(id, {
          id,
          position: { ...localBall.position },
          playerId: localBall.playerId
        });
      }
    });

    this.interpolatedBalls = interpolated;
  }

  interpolateBlocks(prev, next, alpha) {
    const allBlockIds = new Set([
      ...prev.blocks.keys(),
      ...next.blocks.keys()
    ]);

    const interpolated = new Map();

    allBlockIds.forEach(id => {
      const prevBlock = prev.blocks.get(id);
      const nextBlock = next.blocks.get(id);

      if (nextBlock && !next.destroyed.has(id)) {
        if (prevBlock && !prev.destroyed.has(id)) {
          interpolated.set(id, {
            id,
            position: {
              x: prevBlock.position.x + (nextBlock.position.x - prevBlock.position.x) * alpha,
              y: prevBlock.position.y + (nextBlock.position.y - prevBlock.position.y) * alpha,
              z: prevBlock.position.z + (nextBlock.position.z - prevBlock.position.z) * alpha
            },
            rotation: {
              x: prevBlock.rotation.x + (nextBlock.rotation.x - prevBlock.rotation.x) * alpha,
              y: prevBlock.rotation.y + (nextBlock.rotation.y - prevBlock.rotation.y) * alpha,
              z: prevBlock.rotation.z + (nextBlock.rotation.z - prevBlock.rotation.z) * alpha
            },
            ownerIndex: nextBlock.ownerIndex
          });
        } else {
          interpolated.set(id, {
            id,
            position: { ...nextBlock.position },
            rotation: { ...nextBlock.rotation },
            ownerIndex: nextBlock.ownerIndex
          });
        }
      }
    });

    this.interpolatedBlocks = interpolated;
  }

  interpolatePowerups(prev, next, alpha) {
    const allPowerupIds = new Set([
      ...prev.powerups.keys(),
      ...next.powerups.keys()
    ]);

    const interpolated = new Map();

    allPowerupIds.forEach(id => {
      const prevP = prev.powerups.get(id);
      const nextP = next.powerups.get(id);

      if (nextP) {
        if (prevP) {
          interpolated.set(id, {
            id,
            type: nextP.type,
            position: {
              x: prevP.position.x + (nextP.position.x - prevP.position.x) * alpha,
              y: prevP.position.y + (nextP.position.y - prevP.position.y) * alpha + Math.sin(performance.now() / 500) * 0.1,
              z: prevP.position.z + (nextP.position.z - prevP.position.z) * alpha
            }
          });
        } else {
          interpolated.set(id, {
            id,
            type: nextP.type,
            position: {
              ...nextP.position,
              y: nextP.position.y + Math.sin(performance.now() / 500) * 0.1
            }
          });
        }
      }
    });

    this.interpolatedPowerups = interpolated;
  }

  updateEffectsFromSnapshot(snapshot) {
    snapshot.effects.forEach((eff, pid) => {
      this.playerEffects.set(pid, {
        activeEffects: eff.effects || [],
        hasShield: eff.hasShield || false
      });
    });
  }

  stepPhysics(dt) {
    if (this.replayMode) return;
    
    this.balls.forEach((ball, id) => {
      if (!ball.isLocal) return;
      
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
    });
  }

  getBallState(ballId) {
    return this.balls.get(ballId);
  }

  getBlockState(blockId) {
    return this.blocks.get(blockId);
  }

  getAllBalls() {
    return Array.from(this.balls.values());
  }

  getAllBlocks() {
    return Array.from(this.blocks.values());
  }

  removeBall(ballId) {
    this.balls.delete(ballId);
    this.interpolatedBalls.delete(ballId);
  }

  removePowerup(powerupId) {
    this.powerups.delete(powerupId);
    this.interpolatedPowerups.delete(powerupId);
  }

  startReplay(replayData) {
    this.replayMode = true;
    this.replayData = replayData;
    this.replayTime = 0;
    this.replayStartTime = performance.now();
    this.interpolatedBalls.clear();
    this.interpolatedBlocks.clear();
    this.interpolatedPowerups.clear();
  }

  stopReplay() {
    this.replayMode = false;
    this.replayData = null;
  }

  updateReplay() {
    if (!this.replayData || !this.replayData.frames || this.replayData.frames.length < 2) return;
    
    const elapsed = performance.now() - this.replayStartTime;
    const totalDuration = this.replayData.frames[this.replayData.frames.length - 1].ts - 
                          this.replayData.frames[0].ts;
    
    this.replayTime = Math.min(elapsed, totalDuration);
    
    const renderTs = this.replayData.frames[0].ts + this.replayTime;
    
    let prevFrame = this.replayData.frames[0];
    let nextFrame = this.replayData.frames[this.replayData.frames.length - 1];
    
    for (let i = 0; i < this.replayData.frames.length - 1; i++) {
      if (this.replayData.frames[i].ts <= renderTs && 
          this.replayData.frames[i + 1].ts >= renderTs) {
        prevFrame = this.replayData.frames[i];
        nextFrame = this.replayData.frames[i + 1];
        break;
      }
    }

    const alpha = nextFrame.ts !== prevFrame.ts
      ? (renderTs - prevFrame.ts) / (nextFrame.ts - prevFrame.ts)
      : 0;

    const prev = {
      balls: new Map(),
      blocks: new Map(),
      powerups: new Map(),
      destroyed: new Set()
    };
    const next = {
      balls: new Map(),
      blocks: new Map(),
      powerups: new Map(),
      destroyed: new Set()
    };

    (prevFrame.b || []).forEach(b => {
      prev.balls.set(b.id, {
        id: b.id,
        position: b.p,
        velocity: b.v,
        playerId: b.pid
      });
    });
    (nextFrame.b || []).forEach(b => {
      next.balls.set(b.id, {
        id: b.id,
        position: b.p,
        velocity: b.v,
        playerId: b.pid
      });
    });

    (prevFrame.k || []).forEach(b => {
      prev.blocks.set(b.id, {
        id: b.id,
        position: b.p,
        rotation: b.r,
        ownerIndex: b.oi
      });
    });
    (nextFrame.k || []).forEach(b => {
      next.blocks.set(b.id, {
        id: b.id,
        position: b.p,
        rotation: b.r,
        ownerIndex: b.oi
      });
    });

    (prevFrame.p || []).forEach(p => {
      prev.powerups.set(p.id, { id: p.id, type: p.t, position: p.p });
    });
    (nextFrame.p || []).forEach(p => {
      next.powerups.set(p.id, { id: p.id, type: p.t, position: p.p });
    });

    this.interpolateBalls(prev, next, alpha);
    this.interpolateBlocks(prev, next, alpha);
    this.interpolatePowerups(prev, next, alpha);
  }

  isReplayFinished() {
    if (!this.replayData || !this.replayData.frames || this.replayData.frames.length < 2) {
      return true;
    }
    const elapsed = performance.now() - this.replayStartTime;
    const totalDuration = this.replayData.frames[this.replayData.frames.length - 1].ts - 
                          this.replayData.frames[0].ts;
    return elapsed >= totalDuration;
  }

  getReplayProgress() {
    if (!this.replayData || !this.replayData.frames || this.replayData.frames.length < 2) {
      return 1;
    }
    const elapsed = performance.now() - this.replayStartTime;
    const totalDuration = this.replayData.frames[this.replayData.frames.length - 1].ts - 
                          this.replayData.frames[0].ts;
    return Math.min(1, elapsed / totalDuration);
  }

  setOnGameEnd(callback) {
    this.onGameEndCallback = callback;
  }

  update(deltaTime) {
    this.stepPhysics(deltaTime);
    this.updateInterpolation();
  }
}
