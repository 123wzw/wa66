import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { PhysicsWorld, POWERUP_INFO } from './PhysicsWorld.js';
import { network } from '../network.js';

const ARENA_RADIUS = 30;
const PLAYER_COLORS = [0xe94560, 0x4CAF50, 0x2196F3, 0xFFC107];

export class GameEngine {
  constructor(container) {
    this.container = container;
    this.physicsWorld = new PhysicsWorld();
    
    this.scene = null;
    this.camera = null;
    this.renderer = null;
    this.controls = null;
    
    this.ballMeshes = new Map();
    this.blockMeshes = new Map();
    this.powerupMeshes = new Map();
    this.slingshots = new Map();
    this.otherPlayers = new Map();
    this.playerShields = new Map();
    
    this.isDragging = false;
    this.dragStart = null;
    this.dragCurrent = null;
    this.currentBall = null;
    this.slingshotGroup = null;
    this.trajectoryPoints = [];
    
    this.playerIndex = 0;
    this.players = [];
    this.gameStarted = false;
    
    this.raycaster = new THREE.Raycaster();
    this.mouse = new THREE.Vector2();
    
    this.clock = new THREE.Clock();
    this.lastTime = 0;
    
    this.serverTimeOffset = 0;
    
    this.onGameEndCallback = null;
    this.onEffectsUpdateCallback = null;
    
    this.init();
  }

  init() {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x1a1a2e);
    this.scene.fog = new THREE.Fog(0x1a1a2e, 40, 80);

    this.camera = new THREE.PerspectiveCamera(
      60,
      window.innerWidth / window.innerHeight,
      0.1,
      1000
    );
    this.camera.position.set(0, 25, 40);

    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.container.appendChild(this.renderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.05;
    this.controls.maxPolarAngle = Math.PI / 2.1;
    this.controls.minDistance = 15;
    this.controls.maxDistance = 60;

    this.setupLights();
    this.createArena();
    this.setupEventListeners();
    this.setupNetworkListeners();
    
    this.animate();
  }

  setupLights() {
    const ambientLight = new THREE.AmbientLight(0xffffff, 0.4);
    this.scene.add(ambientLight);

    const directionalLight = new THREE.DirectionalLight(0xffffff, 0.8);
    directionalLight.position.set(20, 40, 20);
    directionalLight.castShadow = true;
    directionalLight.shadow.mapSize.width = 2048;
    directionalLight.shadow.mapSize.height = 2048;
    directionalLight.shadow.camera.near = 0.5;
    directionalLight.shadow.camera.far = 100;
    directionalLight.shadow.camera.left = -50;
    directionalLight.shadow.camera.right = 50;
    directionalLight.shadow.camera.top = 50;
    directionalLight.shadow.camera.bottom = -50;
    this.scene.add(directionalLight);

    const fillLight = new THREE.DirectionalLight(0x4a90d9, 0.3);
    fillLight.position.set(-20, 20, -20);
    this.scene.add(fillLight);
  }

  createArena() {
    const groundGeometry = new THREE.CircleGeometry(ARENA_RADIUS, 64);
    const groundMaterial = new THREE.MeshStandardMaterial({
      color: 0x2d5a27,
      roughness: 0.8
    });
    const ground = new THREE.Mesh(groundGeometry, groundMaterial);
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    this.scene.add(ground);

    const wallGeometry = new THREE.TorusGeometry(ARENA_RADIUS, 0.5, 16, 64);
    const wallMaterial = new THREE.MeshStandardMaterial({
      color: 0x4a4a4a,
      roughness: 0.7
    });
    const wall = new THREE.Mesh(wallGeometry, wallMaterial);
    wall.rotation.x = Math.PI / 2;
    wall.position.y = 0.5;
    wall.receiveShadow = true;
    wall.castShadow = true;
    this.scene.add(wall);

    const gridHelper = new THREE.GridHelper(ARENA_RADIUS * 2, 30, 0x3a3a3a, 0x2a2a2a);
    gridHelper.position.y = 0.01;
    this.scene.add(gridHelper);
  }

  setupEventListeners() {
    window.addEventListener('resize', () => this.onWindowResize());
    
    this.renderer.domElement.addEventListener('mousedown', (e) => this.onMouseDown(e));
    this.renderer.domElement.addEventListener('mousemove', (e) => this.onMouseMove(e));
    this.renderer.domElement.addEventListener('mouseup', (e) => this.onMouseUp(e));
    
    this.renderer.domElement.addEventListener('touchstart', (e) => this.onTouchStart(e));
    this.renderer.domElement.addEventListener('touchmove', (e) => this.onTouchMove(e));
    this.renderer.domElement.addEventListener('touchend', (e) => this.onTouchEnd(e));
  }

  setupNetworkListeners() {
    network.on('snapshot', (state, scores, serverTime) => {
      this.serverTimeOffset = performance.now() - state.timestamp;
      this.physicsWorld.setServerTimeOffset(this.serverTimeOffset);
      this.physicsWorld.addSnapshot(state, state.timestamp);
      if (scores && this.scoreboardCallback) {
        this.scoreboardCallback(scores);
      }
      this.updateDebugStats(state);
      this.updateEffectsUI();
    });

    network.on('stateUpdate', (state, scores, serverTime) => {
      this.serverTimeOffset = Date.now() - serverTime;
      this.syncState(state);
    });

    network.on('ballSpawned', (data) => {
      if (data.playerId !== network.playerId) {
        this.addBall(data.ballId, data.position, data.velocity, data.playerId);
      }
    });
    
    network.on('powerupPickedUp', (data) => {
      this.physicsWorld.removePowerup(data.powerupId);
      const mesh = this.powerupMeshes.get(data.powerupId);
      if (mesh) {
        this.scene.remove(mesh);
        this.powerupMeshes.delete(data.powerupId);
      }
    });
    
    network.on('gameEnded', (data) => {
      if (this.onGameEndCallback) {
        this.onGameEndCallback(data.winnerId, data.scores);
      }
    });
    
    network.on('replayData', (data) => {
      if (this.replayDataCallback) {
        this.replayDataCallback(data);
      }
    });
    
    this.physicsWorld.setOnGameEnd((winnerId) => {
      network.requestReplay();
    });
  }

  startGame(room) {
    this.gameStarted = true;
    this.players = room.players;
    this.playerIndex = room.players.findIndex(p => p.id === network.playerId);
    
    this.physicsWorld.initializeArena(room.players);
    this.createBlocks();
    this.createSlingshots(room.players);
    this.createPlayerSlingshot();
    
    const playerPos = room.players[this.playerIndex].position;
    this.camera.position.set(
      playerPos.x * 0.5,
      20,
      playerPos.z * 0.5 + 20
    );
    this.controls.target.set(0, 5, 0);
    this.controls.update();
  }

  createBlocks() {
    const blocks = this.physicsWorld.getAllBlocks();
    
    blocks.forEach(block => {
      const geometry = new THREE.BoxGeometry(
        block.size.x,
        block.size.y,
        block.size.z
      );
      
      const color = PLAYER_COLORS[block.ownerIndex % PLAYER_COLORS.length];
      const material = new THREE.MeshStandardMaterial({
        color,
        roughness: 0.6,
        metalness: 0.1
      });
      
      const mesh = new THREE.Mesh(geometry, material);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.position.set(block.position.x, block.position.y, block.position.z);
      mesh.userData = { blockId: block.id };
      
      this.scene.add(mesh);
      this.blockMeshes.set(block.id, mesh);
    });
  }

  createSlingshots(players) {
    players.forEach((player, index) => {
      if (index === this.playerIndex) return;
      
      const slingshot = this.createSlingshotMesh(
        PLAYER_COLORS[index % PLAYER_COLORS.length]
      );
      slingshot.position.set(
        player.position.x,
        player.position.y,
        player.position.z
      );
      slingshot.rotation.y = player.rotation.y;
      
      this.scene.add(slingshot);
      this.slingshots.set(player.id, slingshot);
    });
  }

  createPlayerSlingshot() {
    const player = this.players[this.playerIndex];
    const color = PLAYER_COLORS[this.playerIndex % PLAYER_COLORS.length];
    
    this.slingshotGroup = new THREE.Group();
    
    const slingshot = this.createSlingshotMesh(color);
    this.slingshotGroup.add(slingshot);
    
    const ballGeometry = new THREE.SphereGeometry(0.5, 32, 32);
    const ballMaterial = new THREE.MeshStandardMaterial({
      color: 0xff5722,
      roughness: 0.3,
      metalness: 0.5
    });
    this.currentBall = new THREE.Mesh(ballGeometry, ballMaterial);
    this.currentBall.castShadow = true;
    this.currentBall.position.set(0, 1.5, -2);
    this.slingshotGroup.add(this.currentBall);
    
    this.trajectoryPoints = [];
    for (let i = 0; i < 30; i++) {
      const point = new THREE.Mesh(
        new THREE.SphereGeometry(0.1, 8, 8),
        new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.5 })
      );
      point.visible = false;
      this.scene.add(point);
      this.trajectoryPoints.push(point);
    }
    
    this.slingshotGroup.position.set(
      player.position.x,
      player.position.y,
      player.position.z
    );
    this.slingshotGroup.rotation.y = player.rotation.y;
    
    this.scene.add(this.slingshotGroup);
  }

  createSlingshotMesh(color) {
    const group = new THREE.Group();
    
    const poleGeometry = new THREE.CylinderGeometry(0.1, 0.15, 3, 8);
    const poleMaterial = new THREE.MeshStandardMaterial({
      color: 0x8B4513,
      roughness: 0.8
    });
    
    const leftPole = new THREE.Mesh(poleGeometry, poleMaterial);
    leftPole.position.set(-0.8, 1.5, -1.5);
    leftPole.castShadow = true;
    group.add(leftPole);
    
    const rightPole = new THREE.Mesh(poleGeometry, poleMaterial);
    rightPole.position.set(0.8, 1.5, -1.5);
    rightPole.castShadow = true;
    group.add(rightPole);
    
    const topGeometry = new THREE.CylinderGeometry(0.1, 0.1, 1.8, 8);
    const top = new THREE.Mesh(topGeometry, poleMaterial);
    top.rotation.z = Math.PI / 2;
    top.position.set(0, 3, -1.5);
    top.castShadow = true;
    group.add(top);
    
    const baseGeometry = new THREE.CylinderGeometry(0.5, 0.8, 0.3, 16);
    const baseMaterial = new THREE.MeshStandardMaterial({ color });
    const base = new THREE.Mesh(baseGeometry, baseMaterial);
    base.position.y = 0.15;
    base.castShadow = true;
    group.add(base);
    
    const cupGeometry = new THREE.TorusGeometry(0.4, 0.05, 8, 16);
    const cupMaterial = new THREE.MeshStandardMaterial({
      color: 0x654321,
      roughness: 0.9
    });
    const cup = new THREE.Mesh(cupGeometry, cupMaterial);
    cup.position.set(0, 1.5, -2);
    cup.rotation.y = Math.PI / 2;
    group.add(cup);
    
    return group;
  }

  addBall(ballId, position, velocity, playerId) {
    this.physicsWorld.addBall(ballId, position, velocity, playerId);
    
    const playerIndex = this.players.findIndex(p => p.id === playerId);
    const color = PLAYER_COLORS[playerIndex % PLAYER_COLORS.length];
    
    const geometry = new THREE.SphereGeometry(0.5, 32, 32);
    const material = new THREE.MeshStandardMaterial({
      color,
      roughness: 0.3,
      metalness: 0.5,
      emissive: color,
      emissiveIntensity: 0.2
    });
    
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = true;
    mesh.position.set(position.x, position.y, position.z);
    
    this.scene.add(mesh);
    this.ballMeshes.set(ballId, mesh);
  }

  syncState(state) {
    if (!this.gameStarted) return;
    
    state.balls.forEach(serverBall => {
      if (!this.ballMeshes.has(serverBall.id)) {
        this.addBall(
          serverBall.id,
          serverBall.position,
          serverBall.velocity,
          serverBall.playerId
        );
      } else {
        this.physicsWorld.correctBallState(
          serverBall.id,
          serverBall.position,
          serverBall.velocity,
          Date.now() - this.serverTimeOffset
        );
      }
    });
    
    state.blocks.forEach(serverBlock => {
      const mesh = this.blockMeshes.get(serverBlock.id);
      if (mesh) {
        this.physicsWorld.correctBlockState(
          serverBlock.id,
          serverBlock.position,
          serverBlock.rotation
        );
      }
    });
    
    state.destroyedBlocks.forEach(blockId => {
      const mesh = this.blockMeshes.get(blockId);
      if (mesh) {
        this.scene.remove(mesh);
        this.blockMeshes.delete(blockId);
        this.physicsWorld.removeBlock(blockId);
      }
    });
    
    const ballIds = new Set(state.balls.map(b => b.id));
    this.ballMeshes.forEach((mesh, id) => {
      if (!ballIds.has(id)) {
        this.scene.remove(mesh);
        this.ballMeshes.delete(id);
        this.physicsWorld.removeBall(id);
      }
    });
  }

  onMouseDown(event) {
    if (!this.gameStarted) return;
    
    this.mouse.x = (event.clientX / window.innerWidth) * 2 - 1;
    this.mouse.y = -(event.clientY / window.innerHeight) * 2 + 1;
    
    this.raycaster.setFromCamera(this.mouse, this.camera);
    
    if (this.currentBall) {
      const intersects = this.raycaster.intersectObject(this.currentBall);
      if (intersects.length > 0) {
        this.isDragging = true;
        this.controls.enabled = false;
        this.dragStart = new THREE.Vector2(event.clientX, event.clientY);
        this.dragCurrent = this.dragStart.clone();
      }
    }
  }

  onMouseMove(event) {
    if (!this.isDragging) return;
    
    this.dragCurrent = new THREE.Vector2(event.clientX, event.clientY);
    this.updateAim();
  }

  onMouseUp(event) {
    if (this.isDragging) {
      this.isDragging = false;
      this.controls.enabled = true;
      this.releaseBall();
    }
  }

  onTouchStart(event) {
    if (event.touches.length === 1) {
      const touch = event.touches[0];
      this.onMouseDown({ clientX: touch.clientX, clientY: touch.clientY });
    }
  }

  onTouchMove(event) {
    if (event.touches.length === 1 && this.isDragging) {
      event.preventDefault();
      const touch = event.touches[0];
      this.onMouseMove({ clientX: touch.clientX, clientY: touch.clientY });
    }
  }

  onTouchEnd(event) {
    if (this.isDragging) {
      this.onMouseUp({});
    }
  }

  updateAim() {
    if (!this.isDragging || !this.currentBall) return;
    
    const dragDelta = new THREE.Vector2().subVectors(this.dragStart, this.dragCurrent);
    const maxDrag = 200;
    const dragDistance = Math.min(dragDelta.length(), maxDrag);
    const dragFactor = dragDistance / maxDrag;
    
    const localOffset = new THREE.Vector3(
      dragDelta.x * 0.01,
      1.5 + dragDelta.y * 0.005,
      -2 - dragFactor * 3
    );
    
    this.currentBall.position.copy(localOffset);
    
    this.updateTrajectory(localOffset, dragFactor);
  }

  updateTrajectory(ballPosition, power) {
    const worldPos = new THREE.Vector3();
    this.currentBall.getWorldPosition(worldPos);
    
    const direction = new THREE.Vector3(0, 0, 1);
    direction.applyQuaternion(this.slingshotGroup.quaternion);
    
    const velocity = direction.multiplyScalar(power * 25);
    velocity.y += 1 + power * 5;
    
    let pos = worldPos.clone();
    let vel = velocity.clone();
    const dt = 0.05;
    
    for (let i = 0; i < this.trajectoryPoints.length; i++) {
      vel.y += -9.8 * dt;
      pos.add(vel.clone().multiplyScalar(dt));
      
      this.trajectoryPoints[i].position.copy(pos);
      this.trajectoryPoints[i].visible = pos.y > 0;
      this.trajectoryPoints[i].material.opacity = 0.5 * (1 - i / this.trajectoryPoints.length);
    }
  }

  releaseBall() {
    if (!this.currentBall) return;
    
    this.trajectoryPoints.forEach(p => p.visible = false);
    
    const dragDelta = new THREE.Vector2().subVectors(this.dragStart, this.dragCurrent);
    const maxDrag = 200;
    const dragDistance = Math.min(dragDelta.length(), maxDrag);
    const dragFactor = dragDistance / maxDrag;
    
    const worldPos = new THREE.Vector3();
    this.currentBall.getWorldPosition(worldPos);
    
    const direction = new THREE.Vector3(0, 0, 1);
    direction.applyQuaternion(this.slingshotGroup.quaternion);
    
    const velocity = direction.multiplyScalar(dragFactor * 25);
    velocity.y += 1 + dragFactor * 5;
    
    const ballId = `local_${Date.now()}`;
    this.addBall(ballId, {
      x: worldPos.x,
      y: worldPos.y,
      z: worldPos.z
    }, {
      x: velocity.x,
      y: velocity.y,
      z: velocity.z
    }, network.playerId);
    
    network.shoot(
      { x: worldPos.x, y: worldPos.y, z: worldPos.z },
      { x: velocity.x, y: velocity.y, z: velocity.z }
    );
    
    this.currentBall.position.set(0, 1.5, -2);
  }

  onWindowResize() {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
  }

  animate() {
    requestAnimationFrame(() => this.animate());
    
    const dt = Math.min(this.clock.getDelta(), 0.1);
    
    if (this.gameStarted) {
      this.physicsWorld.update(dt);
      
      const balls = this.physicsWorld.getAllInterpolatedBalls();
      balls.forEach(ball => {
        let mesh = this.ballMeshes.get(ball.id);
        if (!mesh) {
          mesh = this.createBallMesh(ball.id, ball.playerId);
        }
        mesh.position.set(ball.position.x, ball.position.y, ball.position.z);
      });
      
      const blocks = this.physicsWorld.getAllInterpolatedBlocks();
      blocks.forEach(block => {
        let mesh = this.blockMeshes.get(block.id);
        if (!mesh) {
          mesh = this.createBlockMesh(block.id, block.ownerIndex);
        }
        mesh.position.set(block.position.x, block.position.y, block.position.z);
        mesh.rotation.set(block.rotation.x, block.rotation.y, block.rotation.z);
      });
      
      const powerups = this.physicsWorld.getAllInterpolatedPowerups();
      powerups.forEach(powerup => {
        let mesh = this.powerupMeshes.get(powerup.id);
        if (!mesh) {
          mesh = this.createPowerupMesh(powerup.id, powerup.type);
        }
        mesh.position.set(powerup.position.x, powerup.position.y, powerup.position.z);
        mesh.rotation.y += 0.02;
      });
      
      this.updatePlayerShields();
      this.cleanupMissingMeshes();
    }
    
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }

  cleanupMissingMeshes() {
    const validBallIds = new Set(this.physicsWorld.getAllBalls().map(b => b.id));
    this.ballMeshes.forEach((mesh, id) => {
      if (!validBallIds.has(id)) {
        this.scene.remove(mesh);
        this.ballMeshes.delete(id);
      }
    });
    
    const validBlockIds = new Set(this.physicsWorld.getAllBlocks().map(b => b.id));
    this.blockMeshes.forEach((mesh, id) => {
      if (!validBlockIds.has(id)) {
        this.scene.remove(mesh);
        this.blockMeshes.delete(id);
      }
    });
  }

  setScoreboardCallback(callback) {
    this.scoreboardCallback = callback;
  }

  updateDebugStats(state) {
    const snapshotCount = document.getElementById('snapshot-count');
    const latestTick = document.getElementById('latest-tick');
    
    if (snapshotCount) {
      snapshotCount.textContent = this.physicsWorld.snapshots.length;
    }
    if (latestTick) {
      latestTick.textContent = state.tick;
    }
  }

  createPowerupMesh(powerupId, type) {
    const info = POWERUP_INFO[type] || { color: 0xffffff, name: 'Unknown' };
    
    const group = new THREE.Group();
    
    const geometry = new THREE.OctahedronGeometry(0.8, 0);
    const material = new THREE.MeshStandardMaterial({
      color: info.color,
      emissive: info.color,
      emissiveIntensity: 0.3,
      roughness: 0.3,
      metalness: 0.7
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = true;
    group.add(mesh);
    
    const ringGeometry = new THREE.TorusGeometry(1.2, 0.05, 8, 32);
    const ringMaterial = new THREE.MeshBasicMaterial({
      color: info.color,
      transparent: true,
      opacity: 0.5
    });
    const ring = new THREE.Mesh(ringGeometry, ringMaterial);
    ring.rotation.x = Math.PI / 2;
    group.add(ring);
    
    group.userData = { powerupId, type, isPowerup: true };
    this.scene.add(group);
    this.powerupMeshes.set(powerupId, group);
    
    return group;
  }

  createBallMesh(ballId, playerId) {
    const playerIndex = this.players.findIndex(p => p.id === playerId);
    const color = playerIndex >= 0 
      ? PLAYER_COLORS[playerIndex % PLAYER_COLORS.length] 
      : 0xff5722;
    
    const geometry = new THREE.SphereGeometry(0.5, 32, 32);
    const material = new THREE.MeshStandardMaterial({
      color,
      roughness: 0.3,
      metalness: 0.5
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = true;
    mesh.userData = { ballId };
    
    this.scene.add(mesh);
    this.ballMeshes.set(ballId, mesh);
    
    return mesh;
  }

  createBlockMesh(blockId, ownerIndex) {
    const block = this.physicsWorld.getBlockState(blockId);
    if (!block) return null;
    
    const geometry = new THREE.BoxGeometry(
      block.size.x,
      block.size.y,
      block.size.z
    );
    const material = new THREE.MeshStandardMaterial({
      color: PLAYER_COLORS[ownerIndex % PLAYER_COLORS.length],
      roughness: 0.6,
      metalness: 0.1
    });
    
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData = { blockId };
    
    this.scene.add(mesh);
    this.blockMeshes.set(blockId, mesh);
    
    return mesh;
  }

  updatePlayerShields() {
    this.players.forEach((player, index) => {
      const effects = this.physicsWorld.getPlayerEffects(player.id);
      let shield = this.playerShields.get(player.id);
      
      if (effects.hasShield) {
        if (!shield) {
          const shieldGeo = new THREE.SphereGeometry(2, 32, 32);
          const shieldMat = new THREE.MeshBasicMaterial({
            color: 0x4ecdc4,
            transparent: true,
            opacity: 0.2,
            side: THREE.DoubleSide
          });
          shield = new THREE.Mesh(shieldGeo, shieldMat);
          
          const playerPos = player.position;
          shield.position.set(playerPos.x, playerPos.y + 2, playerPos.z);
          
          this.scene.add(shield);
          this.playerShields.set(player.id, shield);
        }
        
        const pulse = 1 + Math.sin(performance.now() / 300) * 0.1;
        shield.scale.setScalar(pulse);
      } else if (shield) {
        this.scene.remove(shield);
        this.playerShields.delete(player.id);
      }
    });
  }

  updateEffectsUI() {
    if (this.onEffectsUpdateCallback) {
      const myEffects = this.physicsWorld.getPlayerEffects(network.playerId);
      this.onEffectsUpdateCallback(myEffects);
    }
  }

  onMouseDown(e) {
    if (this.physicsWorld.replayMode) return;
    
    this.mouse.x = (e.clientX / window.innerWidth) * 2 - 1;
    this.mouse.y = -(e.clientY / window.innerHeight) * 2 + 1;
    
    this.raycaster.setFromCamera(this.mouse, this.camera);
    
    const powerupObjects = Array.from(this.powerupMeshes.values());
    const intersects = this.raycaster.intersectObjects(powerupObjects, true);
    
    if (intersects.length > 0) {
      let obj = intersects[0].object;
      while (obj && !obj.userData.isPowerup) {
        obj = obj.parent;
      }
      if (obj && obj.userData.isPowerup) {
        this.pickupPowerup(obj.userData.powerupId);
        return;
      }
    }
    
    this.isDragging = true;
    this.dragStart = new THREE.Vector2(e.clientX, e.clientY);
    this.dragCurrent = this.dragStart.clone();
  }

  pickupPowerup(powerupId) {
    network.send({
      type: 'pickupPowerup',
      powerupId
    });
  }

  startReplay(replayData) {
    this.ballMeshes.forEach(mesh => this.scene.remove(mesh));
    this.blockMeshes.forEach(mesh => this.scene.remove(mesh));
    this.powerupMeshes.forEach(mesh => this.scene.remove(mesh));
    this.ballMeshes.clear();
    this.blockMeshes.clear();
    this.powerupMeshes.clear();
    
    this.physicsWorld.startReplay(replayData);
  }

  stopReplay() {
    this.physicsWorld.stopReplay();
  }

  setOnGameEnd(callback) {
    this.onGameEndCallback = callback;
  }

  setReplayDataCallback(callback) {
    this.replayDataCallback = callback;
  }

  setOnEffectsUpdate(callback) {
    this.onEffectsUpdateCallback = callback;
  }

  destroy() {
    this.renderer.dispose();
    this.container.removeChild(this.renderer.domElement);
  }
}
