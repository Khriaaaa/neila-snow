# 来源与取舍（SOURCES）

本仓库里的每一段雪代码，都能追溯到 Neila 项目（lego 模块体系 + 主站静态页）里的具体位置。
行号对应抽取当天的线上文件版本（2026-12-26 通过只读 SSH `md5sum` 核对，线上 `modules/snow/` 4 文件与 `public/index.html` 均与本地镜像完全一致）；Neila 完整站点源码不在本仓库内（只带了原样模块 `original/modules/snow/` 以便对照）。

## 1. 主包：`modules/snow`（lego 模块）→ 本仓库 `original/` 与 `src/`

| 源文件 | 行数 | 说明 |
| --- | --- | --- |
| `modules/snow/client.js` | 417 | 全部核心逻辑：季节门、三层像素雪花、卡片雪盖、点击塌雪、❄/✧ 开关按钮、rAF+60ms 双调度、MutationObserver、30s 季节轮询 |
| `modules/snow/style.css` | 23 | `#xm-snowfall`（z-index 99996）、`#xm-snow-btn`、`#xm-snow-btn-row` |
| `modules/snow/manifest.json` | 7 | lego 模块声明（css/js/i18n） |
| `modules/snow/i18n.json` | 10 | `snowOnLabel` / `snowOffLabel`（zh/fr key 一致） |
| `modules/snow/client.js.bak-pxsnow-1798142027` | 391 | 本地镜像里的旧备份文件，**不打包**（线上另有 `client.js.bak-local-*` 备份，也一律不打包） |

`client.js` 内关键位置（下面全部是**起始行号 L**，对应上述 417 行的线上文件，md5 `152dc616c95e307a439a0e04bcf88d5d`；可用 `rg -n 'function (inSeason|isDark|makeFlake|sizeCapCv|genProfile|paintCapCanvas|attach|scanDom|drawDrops|drawFlakes|tick|schedule|startLoop|stopLoop|ensureBtn|start|dispose)' modules/snow/client.js` 复核）：

- `inSeason()`（巴黎时区 12/24–12/26 判断）：L14
- `isOff()` / `setOff()` + `neila_snow_off`：L23 / L24
- `useFr()`（`neila_lang` → `documentElement.lang` → `navigator.language`）：L25；`labelText()`（中法按钮文案，内联、未走 `api.t`）：L33
- `isDark()`（`dataset.theme` night/paper → `prefers-color-scheme` 回退）：L47
- `makeSpriteMatrix` / `buildSprites`（dot / star5 / flake7 + 4 个 90° 预旋转 sprite）：L56 / L81
- `makeFlake` / `resize`（层速度 16–88 px/s、视口面积 24–105 片）：L99 / L111
- `sizeCapCv` / `genProfile` / `paintCapCanvas`（2–3 个高斯簇、max 10、2px 台阶量化、3 层色带、浅色冰凌）：L129 / L141 / L155
- `attach`（`.xm-cap-cv`、`overflow` 含 hidden/scroll/auto → `top:0px`，否则 `top:-13px`、`z-index:6`）：L197
- `scanDom`（`querySelectorAll('.lumicard, .rcard, .it')`）：L216
- `drawDrops`（`h` 以 `dt*0.28` 回积；chunks 重力 720；dust 终端速度 55；sparks `#ffd66b`）：L223
- 点击塌雪 `pointerdown` 监听（capture + passive，命中 `r.top-14 … r.top+(outsideTop?4:12)`，`mH<2.2` 不触发，`shakeUntil=now+220`，8 chunks / 28 dust / 5 sparks，上限 320 / 600）：L275
- `drawFlakes`（首两行 `fctx.imageSmoothingEnabled = false;` 在 L304、`fctx.clearRect(0, 0, W, H);` 在 L305；风速 `sin(now*0.00025)*10`、正弦摆动、整数对齐 `drawImage`）：L303
- `tick` / `schedule` / `startLoop` / `stopLoop`（rAF + 60ms setTimeout 兜底）：L326 / L337 / L342 / L349
- `ensureBtn`（`#xm-snow-btn`，宿主回退 `#rose-egg-row` → `#sealwrite-root` 下建 `#xm-snow-btn-row` → `document.body`；`neila:lang` 刷新）：L360
- `start()` / `dispose()` / 30s `setInterval`：L388 / L405 / L415

`src/snow.js` 就是上面这份代码的 standalone 提取版，物理/绘制/数值未改。差异共 6 处，都写在 `src/snow.js` 顶部注释里：

1. `LEGO.define('snow', { mount(api) { … } })` 外壳 → UMD，暴露 `window.NeilaSnow = { version, mount(options) }`，`mount()` 返回句柄 `{ start, stop, toggle, setOff, isOff, isRunning, destroy }`。
2. `pointerdown` / `neila:lang` / `resize` 监听改为命名函数（`onPointerDown` / `onLang` / `resize`），`destroy()` 能真正 `removeEventListener`（原版 `pointerdown` 是匿名函数，挂上就摘不掉）。
3. 新增可选 `options`：`forceSeason`、`selectors`、`buttonHost`、`showButton`、`labels`；全部缺省时行为与原版一致。
4. 30s 季节轮询的 `setInterval` id 被保存，`destroy()` 时 `clearInterval`。
5. 轮询到「非季节」时用内部 `teardown()` 卸载（原版此处调 `dispose()`，会置 `disposed = true` 且之后不再启动；独立版把「暂离季节卸载」与「永久销毁 `destroy()`」拆开，方便句柄在页面不重载时再次 `start()`）。
6. `ensureBtn()` 在 `#sealwrite-root` 分支下复用已有的 `#xm-snow-btn-row`（原版每次新建；独立版支持反复 `teardown()`/`start()`，复用可避免留下多个同名空容器）。

核心绘制与交互代码（含 `drawFlakes` 的 `imageSmoothingEnabled = false` 与 `clearRect`，原版 L304–305）与原版逐行一致。

`src/snow.css` = `style.css` 原规则一字未改，只补了 z-index 关系注释与一条 `.xm-cap-cv { display:block }`（JS 内联已设，无视觉变化）。

## 2. 第二处雪：主站天气卡片天空画布的 `snow` 天气粒子 → `extras/weather-snow.html`

来源：`public/index.html`（1562 行）。这是「天气实况 = 雪」的天气图标/粒子，不是全站圣诞落雪。

| 位置 | 内容 |
| --- | --- |
| `public/index.html:91` / `:96` | 两张天气卡片 `#h-me .fx` / `#h-her .fx` 的 2D canvas |
| `public/index.html:206` | `snow:` 天气图标 path（雪花的 3 条主轴线 + 6 根小叉） |
| `public/index.html:228` | `const WI={clear:'sun',…,snow:'snow',…}` 图标映射 |
| `public/index.html:274` | `const WA={…,snow:[.4,-.05],…}` 天气「权重/偏移」参数表 |
| `public/index.html:276` | `grp()` 温度分组：`c<80||c==85||c==86 → 'snow'` |
| `public/index.html:331` | `fxInit()`：为两张卡片建 `FX[s]` 并起 `fxLoop` |
| `public/index.html:332` | `fxBuild(f)`：`n={rain:60,storm:130,snow:70}[f.g]` |
| `public/index.html:333` | snow 粒子字面量：`{x,y,r:.6+q*1.6,v:10+q*38,ph:r()*6.3}` |
| `public/index.html:341` | `fxDraw` 的 `if(g==='snow'){…}` 分支：`arc(r*1.9)` α.12 光晕 + `arc(r)` α.85，`sin(now/1200+ph)*14` 横摆，`y>H+4 → y=-4` 重生 |
| `public/index.html:356` | `fxLoop` 起始行：`dt=min(.05,…)` 并 `requestAnimationFrame`（同时驱动 WebGL 天空与 2D `.fx` 层，只复刻雪粒子时直接用单个 rAF 即可） |
| `public/js/i18n.js:10` / `:13` | `w_snow: '雪'` / `'Neige'` 天气文案 |

`extras/weather-snow.html` 只搬了 **2D** 部分（`fxBuild` 的 snow 粒子 + `fxDraw` 的 snow 分支，参数原样），背景用一段 2D 夜空/月亮渐变顶替。
原实现的天空底色、日月、闪电、流星等走的是 WebGL 天空画布（`glInit/glDraw`）与 `body(h)` 计算，跟「雪」无关，因此没有搬；页面里已注明。

## 3. 未纳入核心的两处（说明原因）

### 3.1 `modules/xmas-egg/tree.html` 的字符雪

（`tree.html` 共 295 行，是 MIT 许可的 ASCII 圣诞树项目改编版。）

- `tree.html:41`：`const CX=45,TOP=19,BASE=49,GROUND=52;`（`GROUND` = 雪线所在行）
- `tree.html:54`：`function hash(x,y){…}` 伪随机哈希（`ground()` 里铺雪地字符时用）
- `tree.html:97-98`：`const FLAKES=[];{const r=rng(2027);` + `for(let i=0;i<420;i++)FLAKES.push({x0:r()*COLS,y0:r()*(GROUND+3),v:2+r()*3.5,…})` —— 420 个字符雪点
- `tree.html:118-121`：`ground()`：按 `GROUND + sin 起伏` 画 `'~'` 雪线，下面用 `hash(x,y)` 铺 `'.'` / `':'` 雪地字符
- `tree.html:122-126`：`function snow(T,front)`：遍历 `FLAKES`，前景画 `'*'`（大雪点）/ `'+'`，背景画 `'.'`，按亮度参数调用 `put(x,y,ch,…)`
- `tree.html:282` / `:284`：渲染主函数里先 `ground(); snow(T,false);` → 画树与礼物 → `snow(T,true);`

这是 **ASCII 圣诞树动画** 的一部分（字符网格 + 调色板 `put(x,y,ch,r,g,b)` 渲染），雪只是其中一个网格绘制步骤，脱离字符网格/调色板就没有独立意义。**不放进核心**，只在本文记录行号；想复刻字符雪可直接参考 `tree.html` 里 `ground()` 与 `snow(T,front)` 这 9 行（MIT）。

### 3.2 `modules/xmas-egg/i18n.json` 的 `xmPet2` 雪台词（圣诞维护页小宠物气泡）

- `modules/xmas-egg/i18n.json:19`：zh `"xmPet2": "雪下得好大呀"`
- `modules/xmas-egg/i18n.json:43`：fr `"xmPet2": "Il neige, c’est joli"`

这句**确实在被引用**：`modules/xmas-egg/client.js:142` 中，圣诞维护页盖屏（`#xm-maint`，`rootEl.querySelector('.xm-maint-in')` 文字块下方巡逻的像素小宠物）的 100ms 定时循环里有：
`t('xmPet' + (1 + Math.floor(Math.random() * 7)))` —— 当气泡当前未显示、且距上次说话超过 `3200 + Math.random() * 4500` ms（约 3.2–7.7 秒）时，从 `xmPet1`~`xmPet7` 这 7 句里**随机抽一句**显示，气泡停留 3200ms。`xmPet2` 就是其中随机出现的 1/7 雪台词。

**不纳入核心包的原因**：它不是雪渲染/积雪逻辑，而是 xmas-egg 维护页小宠物的 7 句台词池成员（还受同文件 `t()` 文案函数、像素宠物引擎实例与维护盖屏生命周期约束），与 `modules/snow` 没有任何代码耦合。这里把 zh/fr 原句、出处行号和触发条件完整登记，想单独拿这句做彩蛋可直接摘用。

## 4. 打包时的排除项

- `modules/snow/client.js.bak-pxsnow-<ts>`（备份文件）
- `data/`、`config.json`、store、日志等运行时数据（隐私红线）
- 线上站点其它模块（atelier / chatroom / games …），与雪无关
- `public/index.html` 里除天气雪以外的整页逻辑（含 WebGL 天空、卡片内容）——demo 的卡片文案是**自编中性示例**，不来自该页
