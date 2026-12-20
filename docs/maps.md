# 制作内置地图

以 [三角战区](../public/data/maps/triangle.json) 和它的 [开局配置](../public/data/scenarios/triangle.json) 为样例。两张内置地图共用 [资源库](../public/data/assets.json)。新增地图可以沿用已有类型和机场布局，无需改动游戏入口。

## 添加一张地图

1. 选取唯一标识，例如 `delta`。仅使用小写英文字母、数字和连字符。复制样例为 `public/data/maps/delta.json`，将 `id` 改成 `delta`，将 `revision` 设为 1。
2. 复制开局配置为 `public/data/scenarios/delta.json`，把 `map` 改为 `delta`，为每座机场配置一个 `bases` 条目。
3. 在 [地图清单](../public/data/maps/index.json) 中登记名称、简介、标识和修订号。预览沿用地图的边界和机场坐标，主机场排第一。每条内部道路写成 `[from, ...via, to]`，按原顺序省略外援道路。选图界面只读取清单，确认进入后再加载完整数据。
4. 运行 `pnpm test tests/maps.spec.js` 和 `pnpm build`。打开 `pnpm dev` 输出的地址，选择新地图，检查起降、外援和存档恢复。无渲染模拟可通过环境变量 `EVERFRONT_MAP` 选择地图，默认值为 `songling`。现有测试中有专门针对松岭规模和位置的断言。

## 地图与机场

- 平面坐标为 `[x, z]`，东和南为正，高度为 `y`。原点在战区中心，`bounds` 表示两个方向的半宽。机场中心 `at`、外援入口 `entry`、道路折点 `via` 和航点 `zones` 使用战区坐标。机场大门 `gate` 和机场布局内的位置相对于机场中心。`perimeter` 按西、东、北、南的顺序给出围栏相对机场中心的位置，也用于植被避让。
- `primary` 指向主机场。每个机场通过 `layout` 选择一套布局，通过 `tours` 指定由航点下标组成的巡逻路线。数组下标从 0 开始。
- `roads` 连接机场大门，全网需连通。每座机场各有一条从自身到 `outside` 的道路，对应战区边界上的 `entry`。道路在平面上相交不会生成路口。
- `strips` 中的 `w` 为跑道半长，`lane` 为平行滑行道的 z 坐标，`connector` 为连接道的 x 坐标。`stands[].s` 指向跑道，`heli` 区分直升机位。现有调度按东西向跑道运行。精细主停机坪 `detail` 沿用双跑道布局，前两条跑道共用滑行道。调整它们时要同步检查道面和等待点。
- `sites` 与跑道在同一套布局内使用唯一标识。设施名称仅用于显示。布局被多座机场引用时，修改会作用于所有引用方。只改一座机场时，可先复制布局并更换引用。
- `pads` 为编制车辆驻位，带 `post` 的防空车位放在前面。`bays` 为独立保障车位。移动或新增设施后需要实测滑行、车辆绕障和维修通路，加载校验不能证明通路畅通。
- `paving` 和 `drives` 分别定义铺装矩形和机场内部道路，每项为 `[x0, z0, x1, z1]`。`repairX` 是抢修车从西侧绕行的 x 坐标。`skyLights` 指定探照灯位置。`view` 按顺序设置镜头中心相对机场的 x 和 z 偏移、缩放、方位角。

### 三角战区的布局

地图半宽为 `[9000, 6300]`，长和宽都是松岭的一半。[全图](triangle-region.jpg) 中的三座机场分别使用自己的布局。

| 机场 | 布局 | 跑道 | 固定翼机位 | 直升机位 | 车位 | 保障位 |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| [河湾](triangle.jpg) | `river` | 3 | 48 | 6 | 29 | 9 |
| [北岚](beilan.jpg) | `ridge` | 1 | 12 | 4 | 17 | 3 |
| [东泽](dongze.jpg) | `lake` | 2 | 28 | 4 | 27 | 6 |

为滑行道预留净空时，也要检查开局空置的车位。例如河湾东侧连接道位于 x 为 94 的位置，靠近它的预备车位即使最初闲置，也可能在补员后挡住运输机。[地图回归测试](../tests/maps.spec.js) 检查车位和保障位与滑行路径的间距，并验证东泽关闭一条跑道后的改降和归位。

## 资源与开局配置

资源库以类型标识为键。`type` 区分设施、地面车辆和飞机，`model` 指向已有模型，`capabilities` 列出能力。多个类型可以复用同一个模型，例如工程车和维修保障车。新增模型构造方法或新的行为仍需在引擎或模拟中实现。

开局配置通过 `field` 引用机场。当前支持 `side` 为 `blue` 的机场。`units` 中的 `type` 引用资源，`slot` 指向对应机位或车位。保障车 `staff` 与保障位一一对应。开局巡逻 `patrol` 通过机位引用已部署飞机，初始位置是战区坐标。物资初值不能超过本站容量。

## 版本和进度

`version` 表示文件格式，当前为 1。`revision` 表示地图与存档的兼容性。移动机场、改变道路拓扑、重排机位或更换设施标识等使已有进度无法正确恢复的改动，应同时提高地图及清单的修订号。更新默认开局配置后，选择「重新开始」才能体验新部署。继续游戏优先恢复原有进度。

三角战区缩小并重排机场后使用修订号 2。修订号 1 的存档无法直接迁入。选择「保留旧档，临时游玩」时不会写入新进度。确认重新开始只会覆盖三角战区。松岭战区仍使用修订号 1，保留原有兼容的 v5 存档。

## 复测三角战区

运行以下 PowerShell 命令，分别检查集体起降、集中来袭、持续运行及读档后的空运和机库检修。最后恢复原来的环境变量，避免影响专门使用松岭战区的其他测试。

```powershell
$previousMap = $env:EVERFRONT_MAP
try {
  $env:EVERFRONT_MAP = 'triangle'
  node tests/airfield-load.mjs
  pnpm test:soak 886
  pnpm test tests/hangar.spec.js tests/dispatch.spec.js -g 'simultaneous fixed-wing|collects real vehicles'
} finally {
  $env:EVERFRONT_MAP = $previousMap
}
```

参见 [术语](../GLOSSARY.md) 和 [架构决策](adr/0001-map-content.md)。
