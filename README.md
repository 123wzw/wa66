# 3D 弹射多人对战游戏

类似愤怒的小鸟的 3D 多人在线弹射游戏，使用 Three.js 渲染，支持最多 4 人实时对战。

## 技术栈

### 后端
- **Node.js + Express** - Web 服务器
- **WebSocket (ws)** - 实时通信
- **Redis** - 房间和玩家数据存储
- **权威物理引擎** - 服务器端物理模拟

### 前端
- **Three.js** - 3D 渲染引擎
- **Vite** - 构建工具
- **客户端物理预测** - 本地模拟 + 服务器矫正
- **OrbitControls** - 相机控制

## 游戏特性

- 🎮 **3D 环形竞技场** - 每个玩家在环形场地拥有一个弹弓
- 🎯 **弹弓拖拽发射** - 鼠标/触摸拖拽瞄准，松开发射
- 🏗️ **积木塔** - 每个玩家对面有一个积木塔，击倒对方得分
- 👥 **多人对战** - 最多 4 人同时游戏
- 📡 **实时同步** - WebSocket 实时同步游戏状态
- ⚡ **客户端预测** - 本地预测 + 服务器权威矫正
- 🏠 **房间系统** - 创建/加入房间，房间列表浏览

## 项目结构

```
wa66/
├── server/                    # 后端服务器
│   ├── index.js              # 服务器入口
│   ├── websocket.js          # WebSocket 管理器
│   ├── roomManager.js        # 房间管理
│   ├── redisStore.js         # Redis 数据存储
│   └── physicsEngine.js      # 服务器物理引擎
├── client/                    # 前端游戏
│   ├── index.html            # HTML 入口
│   ├── package.json          # 前端依赖
│   ├── vite.config.js        # Vite 配置
│   └── src/
│       ├── main.js           # 前端入口
│       ├── network.js        # 网络通信
│       ├── style.css         # 样式
│       └── game/
│           ├── GameEngine.js # 游戏引擎
│           └── PhysicsWorld.js # 客户端物理
└── package.json              # 后端依赖
```

## 安装和运行

### 前置要求
- Node.js (v16+)
- Redis 服务器 (本地或远程)

### 1. 安装后端依赖

```bash
cd wa66
npm install
```

### 2. 安装前端依赖

```bash
cd client
npm install
```

### 3. 启动 Redis

确保 Redis 服务器正在运行：

```bash
# Windows: 启动 Redis 服务
# 或使用 Docker:
docker run -p 6379:6379 redis
```

### 4. 启动后端服务器

```bash
cd wa66
npm start
```

服务器将在 `http://localhost:3000` 启动。

### 5. 开发模式运行前端

```bash
cd client
npm run dev
```

前端开发服务器将在 `http://localhost:5173` 启动。

### 6. 构建生产版本

```bash
cd client
npm run build
```

构建后的文件在 `client/dist` 目录，后端服务器会自动提供这些静态文件。

## 游戏操作

1. **输入玩家名称** - 在主菜单输入你的名字
2. **创建/加入房间** - 点击"创建房间"或输入房间ID加入
3. **准备游戏** - 点击"准备"按钮，房主可以开始游戏
4. **发射小球** - 在游戏中用鼠标拖拽弹弓上的小球，瞄准后松开发射
5. **击倒积木塔** - 击倒对面玩家的积木塔获得分数
6. **相机控制** - 鼠标右键拖拽旋转视角，滚轮缩放

## 游戏规则

- 每个玩家有一个积木塔在自己对面
- 击倒其他玩家的积木块获得分数
- 每击倒一个积木块得 10 分
- 游戏实时显示所有玩家分数
- 可以无限发射小球

## 网络同步机制

### 服务器权威
- 服务器运行权威物理模拟
- 30Hz 频率广播游戏状态
- 所有碰撞和得分由服务器计算

### 客户端预测
- 客户端本地预测小球运动轨迹
- 接收服务器状态后进行差值矫正
- 预测误差超过阈值时强制同步

## 开发说明

### 后端扩展
- 在 `server/physicsEngine.js` 中可以调整物理参数
- 在 `server/roomManager.js` 中修改房间规则
- 在 `server/websocket.js` 中添加新的消息类型

### 前端扩展
- 在 `client/src/game/GameEngine.js` 中添加新的游戏元素
- 在 `client/src/game/PhysicsWorld.js` 中调整物理参数
- 在 `client/src/main.js` 中添加新的 UI 界面

## 许可证

MIT
