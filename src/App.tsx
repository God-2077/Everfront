import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import {
  Activity,
  MousePointer2,
  Scan,
  ChevronUp,
  ArrowUpRight,
  Route,
  Undo2,
  Fuel,
  Users,
  Map as MapIcon,
  Network,
  AlertTriangle,
  Boxes,
  Check,
  ChevronRight,
  CircleHelp,
  CloudFog,
  CloudLightning,
  CloudRain,
  Crosshair,
  Eye,
  EyeOff,
  Focus,
  Fullscreen,
  Github,
  Hand,
  LocateFixed,
  Maximize,
  Minimize,
  Minus,
  Moon,
  MoveUpRight,
  Navigation,
  PackagePlus,
  Pause,
  Plane,
  PlaneLanding,
  PlaneTakeoff,
  Play,
  Plus,
  Radar,
  Radio,
  RotateCcw,
  RotateCw,
  Settings2,
  Shield,
  Siren,
  Snowflake,
  Sun,
  TowerControl,
  Truck,
  Wrench,
  X,
  type LucideIcon,
} from 'lucide-react'
import { command } from 'virtual:airfield'
import type { EventLine, Mission, Order, Panel, UnitType, World } from './model'

type Kind = 'air' | 'ground' | 'building'
const unitIcons: Record<UnitType, LucideIcon> = {
  air: Plane,
  ground: Shield,
  building: TowerControl,
  crew: Truck,
  enemy: Radar,
}
const panels = {
  radar: ['雷达覆盖', Radar],
  roster: ['基地编制', Boxes],
  raid: ['创建来袭', Siren],
  order: ['请求增援', PackagePlus],
  settings: ['沙盘设置', Settings2],
  log: ['基地动态', Radio],
  guide: ['观察指南', CircleHelp],
  region: ['基地调度', Network],
} as const
const orderNames = { air: '空中增援', ground: '地面增援' }
const kindNames = { air: '空中部队', ground: '地面部队', building: '基地设施' }
const eventIcon = { air: PlaneTakeoff, warn: AlertTriangle, ok: Check, info: Radio, repair: Wrench }
const weatherIcon: Record<string, LucideIcon> = { rain: CloudRain, fog: CloudFog, storm: CloudLightning }
const weatherNames: Record<string, string> = {
  clear: '晴朗',
  rain: '降雨',
  storm: '雷暴',
  fog: '浓雾',
  auto: '自动变化',
}
const seasons: Record<string, string> = { spring: '春季', summer: '夏季', autumn: '秋季', winter: '冬季' }

export function RepositoryLink() {
  return (
    <a
      className="repo-link"
      href="https://github.com/God-2077/everfront"
      target="_blank"
      rel="noopener noreferrer"
    >
      <Github size={16} aria-hidden="true" />
      Everfront · GitHub
      <ArrowUpRight size={14} aria-hidden="true" />
    </a>
  )
}
export function Brand() {
  return (
    <div className="brand">
      <img src="./mark.svg" alt="" />
      <b>EVERFRONT</b>
    </div>
  )
}
function IconButton({
  icon: Icon,
  label,
  click,
  on = false,
  extra = '',
}: {
  icon: LucideIcon
  label: string
  click: () => void
  on?: boolean
  extra?: string
}) {
  return (
    <button
      type="button"
      className={'icon ' + extra + (on ? ' on' : '')}
      aria-label={label}
      title={label}
      onClick={click}
    >
      <Icon />
    </button>
  )
}
const cmd = (action: string, arg?: number | string, value?: number | string | boolean) => () =>
  command(action, arg, value)

function RateInput({ w }: { w: World }) {
  const [draft, setDraft] = useState<string | null>(null)
  return (
    <label
      className={'rateInput' + (![1, 2, 5, 20].includes(w.speed) && !w.paused ? ' custom' : '')}
      title="自定义倍速，支持 0.1 至 40"
    >
      <input
        aria-label="自定义倍速"
        type="number"
        inputMode="decimal"
        min="0.1"
        max="40"
        step="0.1"
        value={draft ?? w.speed}
        onFocus={(e) => e.target.select()}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur()
          if (e.key === 'Escape') {
            e.currentTarget.value = String(w.speed)
            e.currentTarget.blur()
          }
        }}
        onBlur={(e) => {
          const v = e.currentTarget.valueAsNumber
          if (draft !== null && Number.isFinite(v) && v >= 0.1 && v <= 40 && v !== w.speed)
            command('speed', v)
          setDraft(null)
        }}
      />
      ×
    </label>
  )
}
function Clock({ w, open }: { w: World; open: () => void }) {
  const snow = w.settings.season === 'winter' && ['storm', 'rain'].includes(w.weather)
  const Weather = snow ? Snowflake : weatherIcon[w.weather] || (w.night ? Moon : Sun)
  return (
    <div className="clock panel">
      <button className="clockRead" onClick={open} title="设置天气与光照">
        <Weather className="sun" size={22} />
        <div>
          <strong>{w.clock}</strong>
          <small>
            {seasons[w.settings.season]} · {snow ? '降雪' : weatherNames[w.weather]}
          </small>
        </div>
      </button>
      <span className="sep" />
      <button
        className={'pause ' + (w.paused ? 'playing' : '')}
        aria-label={w.paused ? '继续' : '暂停'}
        title="暂停或继续（空格）"
        onClick={cmd('pause')}
      >
        {w.paused ? <Play size={17} fill="currentColor" /> : <Pause size={16} fill="currentColor" />}
      </button>
      {[1, 2, 5, 20].map((n) => (
        <button
          key={n}
          className={'speed ' + (n === w.speed && !w.paused ? 'active' : '')}
          aria-pressed={n === w.speed && !w.paused}
          onClick={cmd('speed', n)}
        >
          {n}×
        </button>
      ))}
      <RateInput w={w} />
    </div>
  )
}

function Summary({ w, show }: { w: World; show: (k: Kind) => void }) {
  const summary = [
    ['air', w.aircraft, w.total, w.airborne + ' 在空'],
    [
      'ground',
      w.ground,
      w.groundTotal,
      w.groundTotal === w.ground ? '就绪' : w.groundTotal - w.ground + ' 损失',
    ],
    ['building', w.facilities - w.damaged, w.facilities, w.damaged ? w.damaged + ' 抢修' : '正常'],
  ] as const
  return (
    <section className="summary panel">
      <button className="heading" onClick={() => show('air')}>
        <Activity size={16} />
        全域态势
        <ChevronRight size={15} />
      </button>
      {summary.map(([k, n, total, status]) => {
        const Icon = unitIcons[k]
        return (
          <button key={k} onClick={() => show(k)} className={'stat ' + k} aria-label={kindNames[k]}>
            <Icon />
            <span>{kindNames[k]}</span>
            <strong className={n < total ? 'warn' : ''}>
              {n}
              <i>/{total}</i>
            </strong>
            <small className={n < total && k !== 'air' ? 'warn' : ''}>{status}</small>
          </button>
        )
      })}
      {w.runway && (
        <div className="warning">
          <Wrench size={14} />
          跑道 {w.runway} 抢修中
        </div>
      )}
    </section>
  )
}
function LogLines({ events }: { events: EventLine[] }) {
  return (
    <div className="lines">
      {events.map((e) => {
        const Icon = eventIcon[e.tone]
        return (
          <div className="line" key={e.id}>
            <time>{e.time}</time>
            <Icon className={e.tone} />
            <span>{e.text}</span>
          </div>
        )
      })}
    </div>
  )
}

function ActionBar({ w, toggle, panel }: { w: World; toggle: (p: Panel) => void; panel: Panel }) {
  const actions = [
    [PlaneTakeoff, '全部起飞', cmd('launch'), !w.flying, 'launch'],
    [
      PlaneLanding,
      w.recall ? '恢复调度' : '全部返航',
      cmd(w.recall ? 'cancelRecall' : 'recover'),
      !w.recall &&
        !w.list.some((u) => u.recover || (u.type === 'air' && !u.launch && u.status !== '地勤检修')),
      'recover',
    ],
    [PackagePlus, '请求增援', () => toggle('order'), false, 'order'],
    [Siren, '创建来袭', () => toggle('raid'), false, 'raid'],
  ] as const
  return (
    <nav className="actions panel" aria-label="干预指令">
      {actions.map(([Icon, label, click, disabled, key], i) => (
        <button
          key={key}
          disabled={disabled}
          className={key + (key === panel ? ' chosen' : '')}
          title={label + '（' + (i + 1) + '）'}
          onClick={click}
        >
          <Icon />
          <span>{label}</span>
          <kbd aria-hidden="true">{i + 1}</kbd>
        </button>
      ))}
    </nav>
  )
}
function Roster({
  w,
  tab,
  select,
  close,
}: {
  w: World
  tab: Kind
  select: (k: Kind) => void
  close: () => void
}) {
  const [scope, setScope] = useState(-1)
  const sorted = w.list
    .filter((u) => scope < 0 || u.base === scope)
    .filter((u) => (tab === 'ground' ? ['ground', 'crew'].includes(u.type) : u.type === tab))
    .sort(
      (a, b) =>
        Number(!!b.air) - Number(!!a.air) ||
        (a.hp ?? 100) - (b.hp ?? 100) ||
        Number(!!b.lost) - Number(!!a.lost),
    )
  return (
    <>
      <div className="segments">
        {(['air', 'ground', 'building'] as const).map((k) => (
          <button key={k} className={tab === k ? 'selected' : ''} onClick={() => select(k)}>
            {kindNames[k]}
          </button>
        ))}
      </div>
      <div className="segments stations">
        <button className={scope < 0 ? 'selected' : ''} onClick={() => setScope(-1)}>
          全域
        </button>
        {w.bases.map((b, i) => (
          <button key={i} className={scope === i ? 'selected' : ''} onClick={() => setScope(i)}>
            {b.name}
          </button>
        ))}
      </div>
      <p className="hint">点选单位跟随，按 Esc 回到所属基地。</p>
      {sorted.map((u) => {
        const Icon = unitIcons[u.type]
        return (
          <button
            key={u.id}
            className={'rosterRow ' + u.type}
            onClick={() => {
              command('focus', u.id)
              close()
            }}
          >
            <Icon />
            <b>
              {u.name}
              <small>{u.sub}</small>
            </b>
            <span className={u.lost ? 'warn' : u.air ? 'air' : ''}>
              {u.status} {u.hp !== undefined && u.hp + '%'}
            </span>
            <Crosshair />
          </button>
        )
      })}
      {tab === 'air' &&
        scope < 0 &&
        w.losses.map((cs) => (
          <div key={cs} className="rosterRow warn">
            <Plane />
            {cs}
            <span>等待增援</span>
          </div>
        ))}
    </>
  )
}
function Resources({ u }: { u: World['list'][number] }) {
  const a = u.resources
  if (!a) return null
  return (
    <div className="loadInfo">
      <div>
        <span>
          完整度 <b>{a.health}%</b>
        </span>
        {a.tank > 0 && (
          <span className={a.fuel < a.tank * 0.3 ? 'warn' : ''}>
            燃油{' '}
            <b>
              {a.fuel}/{a.tank}
            </b>
          </span>
        )}
        {!!a.maxBombs && (
          <span>
            炸弹{' '}
            <b>
              {a.bombs}/{a.maxBombs}
            </b>
          </span>
        )}
        {a.maxArcs > 0 && (
          <span>
            导弹{' '}
            <b>
              {a.arcs}/{a.maxArcs}
            </b>
          </span>
        )}
        {a.maxRounds > 0 && (
          <span>
            {a.maxRounds < 50 ? '炮弹' : '曳光弹'}{' '}
            <b>
              {a.rounds}/{a.maxRounds}
            </b>
          </span>
        )}
        {a.capacity > 0 && (
          <span>
            储备{' '}
            <b>
              {a.stock}/{a.capacity}
            </b>
          </span>
        )}
      </div>
      {a.job && (
        <div className="working">
          <progress max={100} value={a.job.pct} />
          {a.job.pct}% {a.job.eta != null ? ' · 约 ' + a.job.eta + ' 秒' : ''}
        </div>
      )}
    </div>
  )
}
function RadarPanel({ w }: { w: World }) {
  const o = w.radar
  return (
    <>
      <label className="option">
        显示雷达覆盖
        <input
          type="checkbox"
          checked={o.show}
          onChange={(e) => command('radar', 'show', e.target.checked)}
        />
      </label>
      <div className="segments">
        {[
          ['all', '双方'],
          ['friendly', '我方'],
          ['enemy', '敌方'],
        ].map(([v, l]) => (
          <button key={v} className={o.side === v ? 'selected' : ''} onClick={cmd('radar', 'side', v)}>
            {l}
          </button>
        ))}
      </div>
      <label className="option">
        所属基地
        <select
          aria-label="所属基地"
          value={o.base}
          onChange={(e) => command('radar', 'base', e.target.value)}
        >
          <option value="all">全部基地</option>
          {w.bases.map((b, i) => (
            <option key={i} value={i}>
              {b.name}
            </option>
          ))}
        </select>
      </label>
      <h3>覆盖来源</h3>
      {(
        [
          ['radar', '基地雷达站', 'ok'],
          ['e3', '空中预警机', 'gold'],
          ['air', '其他在空飞机', 'air'],
          ['ground', '地面车辆', 'air'],
        ] as const
      ).map(([k, name, color]) => (
        <label className="option" key={k}>
          <span className={color}>{name}</span>
          <input type="checkbox" checked={o[k]} onChange={(e) => command('radar', k, e.target.checked)} />
        </label>
      ))}
      <p className="hint">
        红色表示敌方。敌方按来袭目标基地筛选。切到全域地图可查看覆盖全貌，仰视时暂时隐藏图层。
      </p>
      <button className="primary" onClick={cmd(w.wide ? 'overview' : 'wide')}>
        <MapIcon />
        {w.wide ? '回到基地' : '查看全域地图'}
      </button>
    </>
  )
}
const actions = [
  ['move', '移动', ArrowUpRight],
  ['patrol', '巡逻', Route],
  ['intercept', '拦截', Scan],
  ['chase', '追击', Crosshair],
  ['retreat', '撤退', Undo2],
  ['return', '返航', PlaneLanding],
  ['repair', '维修', Wrench],
  ['supply', '补给', Fuel],
  ['auto', '自主', RotateCcw],
] as const
function Commands({ w }: { w: World }) {
  const u = w.list.find((m) => m.id === w.chosen[0])
  const ask = w.pending === 'move' || w.pending === 'patrol'
  return (
    <div className="commands panel">
      <div className="controlHead">
        <Users size={16} />
        <strong>
          {w.mode === 'air' ? '空中' : '地面'}控制 · {w.chosen.length}
        </strong>
        {u && (
          <button
            onClick={() => {
              command('mode', 'observe')
              command('focus', u.id)
            }}
          >
            {u.name} · {u.status}
          </button>
        )}
        <IconButton icon={X} label="退出控制" click={cmd('mode', 'observe')} />
      </div>
      {u && (
        <>
          <Resources u={u} />
          <div className="orderGrid">
            {actions
              .filter(([id]) => w.list.some((m) => m.actions?.includes(id)))
              .map(([id, label, Icon]) => (
                <button key={id} aria-pressed={w.pending === id} onClick={cmd('direct', id)}>
                  <Icon size={16} />
                  {id === 'return' && w.mode === 'ground' ? '回场' : label}
                </button>
              ))}
          </div>
        </>
      )}
      <div className="instruction">
        {w.pending ? (
          <>
            {ask
              ? '点击地图指定位置'
              : w.pending === 'intercept' && w.mode === 'air'
                ? '点选对方单位 · 我方至少两架'
                : '点选对方单位'}
            {w.pending === 'patrol' && (
              <select
                aria-label="巡逻半径"
                value={w.radius}
                onChange={(e) => command('radius', +e.target.value)}
              >
                {[60, 180, 600, 1600].map((n) => (
                  <option key={n} value={n}>
                    半径 {n}
                  </option>
                ))}
              </select>
            )}
            <button onClick={cmd('direct', 'cancel')}>取消</button>
          </>
        ) : (
          '点击或拖框选择 · Shift 多选 · Alt 拖动地图'
        )}
      </div>
    </div>
  )
}
function Follow({ w }: { w: World }) {
  const u = w.list.find((v) => v.id === w.focus)
  if (!u) return null
  const Icon = unitIcons[u.type]
  return (
    <div className="follow panel">
      <Icon className={u.type} />
      <div>
        <b>
          {u.name} <i>{u.sub}</i>
        </b>
        <small>
          {u.status}
          {u.air ? ' · 高度 ' + u.height + ' m' : ''}
          {!u.resources && u.hp != null ? ' · 完好度 ' + Math.round(u.hp) + '%' : ''}
          {u.resources?.wing && u.kind === 'ground' ? ' · 编队 ' + u.resources.wing : ''}
        </small>
        <Resources u={u} />
      </div>
      {u.kind === 'air' && (
        <IconButton
          label={w.fixed ? '自由视角 (F)' : '固定跟随 (F)'}
          icon={LocateFixed}
          on={w.fixed}
          click={cmd('fixed')}
        />
      )}
      {u.kind === 'ground' && (
        <IconButton label="仰视天空 (V)" icon={ChevronUp} on={w.elevation < 0} click={cmd('sky')} />
      )}
      {u.kind && !u.lost && <IconButton label="控制单位" icon={MousePointer2} click={cmd('mode', u.kind)} />}
      {u.status === '等待抢修' && (
        <button className="mini" onClick={cmd('repair', u.id)}>
          优先修复
        </button>
      )}
      {(u.launch || u.recover) && (
        <button className="mini" onClick={cmd('single', u.id)}>
          {u.launch ? '起飞' : '返航'}
        </button>
      )}
      <IconButton label="退出跟随并返回全景" icon={X} click={cmd('overview')} />
    </div>
  )
}
function Options({ w }: { w: World }) {
  const o = w.settings
  const [reset, setReset] = useState(false)
  function choice(
    key: 'season' | 'weather' | 'light' | 'quality' | 'distance',
    name: string,
    data: Record<string, string>,
  ) {
    return (
      <label className="option">
        {name}
        <select aria-label={name} value={o[key]} onChange={(e) => command('option', key, e.target.value)}>
          {Object.entries(data).map(([v, label]) => (
            <option key={v} value={v}>
              {label}
            </option>
          ))}
        </select>
      </label>
    )
  }
  function toggle(key: 'autoSupply' | 'autoFlight' | 'shadows' | 'bloom' | 'labels', name: string) {
    return (
      <label className="option">
        {name}
        <input type="checkbox" checked={o[key]} onChange={(e) => command('option', key, e.target.checked)} />
      </label>
    )
  }
  return (
    <>
      <div className="rateOption">
        模拟倍速 <RateInput w={w} />
      </div>
      <p className="hint">支持 0.1 至 40 倍。1× 时，现实 2 秒经过 1 模拟秒。</p>
      <h3>敌方威胁</h3>
      <div className="segments pressure">
        {['关闭', '间歇', '频繁', '持续', '强袭', '围攻', '全面进攻'].map((s, i) => (
          <button
            key={s}
            className={o.pressure === i ? 'selected' : ''}
            onClick={cmd('option', 'pressure', i)}
          >
            {s}
          </button>
        ))}
      </div>
      <p className="hint">
        {
          [
            '只在手动创建来袭时出现敌人。',
            '日常巡逻为主，约每 2 至 3 模拟分钟开始一次来袭，等上一波结束后再出动。',
            '来袭间隔缩短到约 1 模拟分钟。',
            '大型编队每 12 至 21 模拟秒入境，最多同时四波。',
            '每 10 至 15 秒一波，约 30 辆车与空中编队同行，最多六波。',
            '每 7 至 10 秒一波，多基地同时遇袭，最多九波。',
            '每 4 至 6 秒一波，最多十四波。五座基地都可能沦陷，恢复运作需要外援抵达。',
          ][o.pressure]
        }
      </p>
      {toggle('autoFlight', '自主飞行调度')}
      {toggle('autoSupply', '自动请求增援')}
      <h3>环境</h3>
      {choice('season', '季节', seasons)}
      {choice('weather', '天气', { auto: '自动变化', ...weatherNames })}
      {choice('light', '光照', { cycle: '昼夜循环', '8': '清晨', '12': '正午', '17': '傍晚', '22': '夜间' })}
      <h3>画面</h3>
      {toggle('labels', '单位标记')}
      {toggle('shadows', '动态阴影')}
      {toggle('bloom', '灯光辉光')}
      {choice('distance', '渲染距离', { normal: '标准', far: '远', ultra: '极远' })}
      {choice('quality', '渲染精度', { auto: '自适应', high: '高清', ultra: '超清', low: '流畅' })}
      <p className="hint">距离越远，拉远镜头时越晚切换到地图。超清会提高画面采样率。</p>
      <p className="perf">
        {w.backend} · {w.fps} FPS · {w.calls} 次绘制
      </p>
      <h3>本地存档 · 第 {w.saveVersion} 版</h3>
      <p className="hint">
        {w.saveBlocked
          ? '旧档已保留，本局暂停保存。重置沙盘将删除旧档。'
          : '自动保存基地编制、战损和任务进度，刷新后继续运行。'}
      </p>
      {reset ? (
        <div className="confirm">
          <p>清除当前沙盘存档并重新开始？</p>
          <button onClick={() => setReset(false)}>取消</button>
          <button className="warn" onClick={cmd('reset')}>
            确认重置
          </button>
        </div>
      ) : (
        <button className="reset" onClick={() => setReset(true)}>
          <RotateCcw size={15} />
          重置沙盘
        </button>
      )}
      <RepositoryLink />
    </>
  )
}
function etaText(s: number) {
  return Number.isFinite(s) ? Math.max(1, Math.ceil(s)) + 's' : '等待抢修'
}
function Stations({ w }: { w: World }) {
  return (
    <div className="segments stations">
      {w.bases.map((b, i) => (
        <button key={i} className={i === w.selected ? 'selected' : ''} onClick={cmd('base', i)}>
          {b.name}
        </button>
      ))}
    </div>
  )
}
function RegionPanel({ w, close, supply }: { w: World; close: () => void; supply: () => void }) {
  const b = w.bases[w.selected]
  const broken = w.roads.filter((r) => r.health < 2)
  return (
    <>
      <h3>区域指挥 · {w.bases[w.commandBase]?.name ?? '后备指挥部'}</h3>
      <div className="baseList">
        {w.bases.map((v, i) => (
          <button key={i} className={w.selected === i ? 'here' : ''} onClick={cmd('base', i)}>
            <strong>0{i + 1}</strong>
            <b>
              {v.name}
              <small>{i ? '分基地' : '主基地'}</small>
            </b>
            <span>
              <Plane />
              {v.air} <Truck />
              {v.groundCount}
            </span>
            <em className={v.level >= 2 ? 'warn' : ''}>{v.levelName}</em>
          </button>
        ))}
      </div>
      <h3>{b.name} · 后勤保障</h3>
      <div className="depots">
        {b.depots.map((p) => (
          <div key={p.name}>
            {p.name}
            <strong className={p.hp < 100 ? 'warn' : 'ok'}>{p.hp}%</strong>
          </div>
        ))}
      </div>
      <p className="hint">
        燃油 {b.fuel} · 弹药 {b.ammo} · 保障车 {b.staff} 辆<br />
        待检修 {b.repairs} · 待补给 {b.supplies} · 控制度 {b.control}%
      </p>
      {b.occupied && (
        <p className="warn">
          {b.recovery} · 已到 {b.relief}，需 4 个外援单位
        </p>
      )}
      <h3>{b.name} · 最低战备</h3>
      <div className="segments levels">
        {['自主', '戒备', '警戒', '紧急', '危急', '总动员'].map((n, i) => (
          <button key={i} className={b.floor === i ? 'selected' : ''} onClick={cmd('level', w.selected, i)}>
            {n}
          </button>
        ))}
      </div>
      <p className="hint">
        当前{b.levelName} · {b.wings} 支编队，{b.airborne} 架在空，{b.standby} 架快速待命。地面{b.ground}
        ，预备防空车 {b.reserves} 辆，工程车 {b.engineers} 辆。
        <br />
        <span className={b.radar < 100 ? 'warn' : 'ok'}>雷达站 {b.radar}%</span> · 预警机在空 {b.watch} 架 ·
        自行高射炮车 {b.flak} 辆
      </p>
      <div className="targetDetail">
        {b.level === 5 ? (
          '全部可用飞机出动，其他基地协同支援'
        ) : (
          <>
            计划 {b.groups + (w.selected === 0 ? 1 : 0)} 支 × {b.size} 架 · 待命 {b.ready} 架<br />每{' '}
            {b.interval} 秒可出动 · 约 {b.rotation} 秒轮换
          </>
        )}
        <br />
        {b.open ? '跑道可用' : '跑道停用'} · {b.trapped} 架受阻 · {b.supporting} 架跨站支援
        <br />
        响应 {b.assigned} 架（会合中 {b.forming}） · 本站保留 {b.unassigned} 架
      </div>
      <button className="primary" onClick={supply}>
        <PackagePlus size={19} />
        调入部队或申请外援
      </button>
      <h3>在途任务 · {w.orders.length}</h3>
      {w.orders.length === 0 && <p className="hint">当前没有在途任务</p>}
      {w.orders.map((o) => (
        <div key={o.id} className="routeTask">
          <b>
            {o.from < 0 ? '统筹外援' : w.bases[o.from].name} → {w.bases[o.base].name}{' '}
            <small>
              {o.kind === 'air' ? '飞机' : '车辆'} {o.arrived}/{o.total} 已到
            </small>
          </b>
          <p>
            {o.via === 'plane'
              ? '运输机 · '
              : o.via === 'heli'
                ? '运输直升机 · '
                : o.via === 'cross'
                  ? '越野调动 · '
                  : ''}
            {o.batch ? '批次 ' + o.batch + ' · ' : ''}预计 {etaText(o.seconds)} · 途中损失 {o.lost}
          </p>
          {o.members
            .map((id) => w.list.find((u) => u.id === 'u' + id))
            .map(
              (u) =>
                u && (
                  <button
                    key={u.id}
                    onClick={() => {
                      command('focus', u.id)
                      close()
                    }}
                  >
                    {u.name}
                    <small>{u.status}</small>
                    <Crosshair size={14} />
                  </button>
                ),
            )}
        </div>
      ))}
      <h3>
        路段 · {w.roads.length - broken.length} / {w.roads.length} 畅通
      </h3>
      {broken.map((r) => (
        <button
          className="roadRow"
          key={r.id}
          onClick={() => {
            command('focus', r.id)
            close()
          }}
        >
          <Wrench size={15} />
          {r.name}
          <small>
            {r.health ? '50% 限速' : '0% 越野'} · {r.job ? '抢修中' : '待修'}
          </small>
        </button>
      ))}
      <p className="hint">外部增援累计途中损失 {w.transitLoss} 个单位</p>
    </>
  )
}
function Intervention({ w, raid, close }: { w: World; raid: boolean; close: () => void }) {
  const [type, setType] = useState<Mission>(raid ? 'mixed' : w.room.air ? 'air' : 'ground')
  const [scale, setScale] = useState(raid ? 2 : 3)
  const [source, setSource] = useState(-1)
  const [via, setVia] = useState('auto')
  const [air, setAir] = useState('4')
  const [ground, setGround] = useState('3')
  const [side, setSide] = useState('auto')
  const [formation, setFormation] = useState('auto')
  const [objective, setObjective] = useState('auto')
  const valid = (v: string, max: number) => Number.isInteger(+v) && +v > 0 && +v <= max
  const [custom, setCustom] = useState(false)
  const [escort, setEscort] = useState(true)
  const [mix, setMix] = useState<Record<string, number>>({ f16: 4, guard: 2, flak: 1 })
  const aTypes = {
    f16: '战斗机',
    f15: '重型战斗机',
    f35: '多用途机',
    f22: '高速战斗机',
    a10: '攻击机',
    bomber: '轰炸机',
    e3: '预警机',
  }
  const gTypes = { guard: '守备坦克', flak: '高射炮车', shield: '防空车', truck: '运输车' }
  const roles = Object.entries({ ...(type === 'ground' ? {} : aTypes), ...(type === 'air' ? {} : gTypes) })
  const sum = (types: Record<string, string>) => Object.keys(types).reduce((n, k) => n + (mix[k] || 0), 0)
  const planes = type === 'ground' ? 0 : custom ? sum(aTypes) : +air
  const cars = type === 'air' ? 0 : custom ? sum(gTypes) : +ground
  const maxAir = Math.min(w.roomRed.air, 120),
    maxGround = Math.min(w.roomRed.ground, 120)
  const invalid =
    raid &&
    ((type !== 'ground' && !valid(String(planes), maxAir)) ||
      (type !== 'air' && !valid(String(cars), maxGround)) ||
      (custom && roles.some(([k]) => (mix[k] || 0) < 0 || !Number.isInteger(mix[k] || 0))))
  const from = source === w.selected || (source === -1 && w.selected !== 0) ? -2 : source
  const base = w.bases[w.selected]
  const choices = raid
    ? ([
        ['air', '空中袭扰', Plane],
        ['ground', '地面来袭', Truck],
        ['mixed', '联合来袭', Radar],
      ] as const)
    : ([
        ['air', '空中增援', Plane],
        ['ground', '地面增援', Truck],
        ['mixed', '联合增援', Radar],
      ] as const)
  const k: Order = type === 'ground' ? 'ground' : 'air'
  const journey = type === 'mixed' || from === -2 ? 'auto' : !raid && type === 'ground' ? via : 'road'
  const flyingCargo = journey === 'plane' || journey === 'heli'
  const transport = !flyingCargo || from < 0 ? null : w.bases[from].lift[journey === 'plane' ? 0 : 1]
  const capacity = !flyingCargo || from < 0 ? Infinity : !transport ? 0 : journey === 'heli' ? 2 : 3
  const free = (key: Order) =>
    from < 0 ? base.room[key] : Math.min(w.bases[from].available[key], base.transferRoom[key], capacity)
  const room = raid ? 3 : Math.min(24, type === 'mixed' ? Math.min(free('ground'), free('air')) : free(k))
  const value = Math.min(scale, room)
  return (
    <>
      <h3>{raid ? '事件区域' : '接收基地'}</h3>
      <Stations w={w} />
      {!raid && (
        <>
          <h3>部队来源</h3>
          <div className="segments">
            <button onClick={() => setSource(-2)} className={from === -2 ? 'selected' : ''}>
              统筹
            </button>
            {w.selected === 0 && (
              <button onClick={() => setSource(-1)} className={from === -1 ? 'selected' : ''}>
                外部
              </button>
            )}
            {w.bases.map(
              (b, i) =>
                i !== w.selected && (
                  <button key={i} className={from === i ? 'selected' : ''} onClick={() => setSource(i)}>
                    {b.name}
                  </button>
                ),
            )}
          </div>
        </>
      )}
      <h3>{raid ? '来袭类型' : '选择部队'}</h3>
      <div className="segments choices">
        {choices.map(([key, label, Icon]) => (
          <button
            key={key}
            className={type === key ? 'selected' : ''}
            onClick={() => {
              setType(key)
              if (key === 'ground' && objective === 'patrol') setObjective('auto')
            }}
          >
            <Icon size={22} />
            {label}
          </button>
        ))}
      </div>
      {!raid && from !== -2 && type === 'ground' && (
        <>
          <h3>运输方式</h3>
          <div className="segments via">
            {(from < 0 ? ['auto', 'road', 'plane', 'heli'] : ['auto', 'road', 'cross', 'plane', 'heli']).map(
              (mode) => (
                <button key={mode} className={mode === via ? 'selected' : ''} onClick={() => setVia(mode)}>
                  {
                    { auto: '自动', road: '车队', cross: '越野直达', plane: '运输机', heli: '运输直升机' }[
                      mode
                    ]
                  }
                </button>
              ),
            )}
          </div>
          {journey === 'cross' && (
            <p className="hint">直接驶向目标基地，不受路况影响，速度约为完好道路的六成。</p>
          )}
          {flyingCargo && from >= 0 && (
            <p className="hint">
              {transport
                ? (w.list.find((u) => u.id === 'u' + transport)?.name ?? '运输队') +
                  ' 最多接运 ' +
                  capacity +
                  (journey === 'plane' ? ' 辆，目标跑道全毁时可改降公路。' : ' 辆，装卸需可用跑道。')
                : '当前没有空闲运力，可等待返场或改用地面车队。'}
            </p>
          )}
        </>
      )}
      <h3>{raid ? '编队规模' : from < 0 ? '增援数量' : '调动数量'}</h3>
      <div className="segments">
        {(raid ? [1, 2, 3] : [1, 2, 3, 6, 12, 24]).map((k) => (
          <button
            key={k}
            disabled={k > room}
            className={
              value === k &&
              (!raid || ((type === 'ground' || +air === k * 2) && (type === 'air' || +ground === k + 1)))
                ? 'selected'
                : ''
            }
            onClick={() => {
              setScale(k)
              if (raid) {
                setCustom(false)
                setAir(String(k * 2))
                setGround(String(k + 1))
              }
            }}
          >
            {raid
              ? ['小型', '中型', '大型'][k - 1]
              : (type === 'mixed' ? '各' : '') + k + (type === 'mixed' ? '' : type === 'air' ? ' 架' : ' 辆')}
          </button>
        ))}
      </div>
      {raid ? (
        <>
          <div className="segments stations">
            <button className={!custom ? 'selected' : ''} onClick={() => setCustom(false)}>
              自动搭配
            </button>
            <button className={custom ? 'selected' : ''} onClick={() => setCustom(true)}>
              自定义组成
            </button>
          </div>
          {custom ? (
            <div className="raidCounts mix">
              {roles.map(([key, title]) => (
                <label key={key}>
                  {title}
                  <input
                    type="number"
                    min="0"
                    max="120"
                    value={mix[key] ?? ''}
                    placeholder="0"
                    onChange={(e) => setMix({ ...mix, [key]: +e.target.value })}
                  />
                </label>
              ))}
            </div>
          ) : (
            <div className="raidCounts">
              {type !== 'ground' && (
                <label>
                  飞机数量
                  <input
                    type="number"
                    min="1"
                    max={maxAir}
                    value={air}
                    onChange={(e) => setAir(e.target.value)}
                  />
                </label>
              )}
              {type !== 'air' && (
                <label>
                  车辆数量
                  <input
                    type="number"
                    min="1"
                    max={maxGround}
                    value={ground}
                    onChange={(e) => setGround(e.target.value)}
                  />
                </label>
              )}
            </div>
          )}
          <p className={invalid ? 'hint warn' : 'hint'} aria-live="polite">
            已选 {planes} 架、{cars} 辆 · 本次可建 {maxAir} 架、{maxGround} 辆<br />
            全域剩余 {w.roomRed.air} 架、{w.roomRed.ground} 辆
          </p>
          {type === 'mixed' && (
            <label className="option">
              派飞机伴随车队
              <input type="checkbox" checked={escort} onChange={(e) => setEscort(e.target.checked)} />
            </label>
          )}
          <label className="option">
            来袭任务
            <select aria-label="来袭任务" value={objective} onChange={(e) => setObjective(e.target.value)}>
              <option value="auto">自主行动</option>
              <option value="base">袭击基地</option>
              {type !== 'ground' && <option value="patrol">随机干扰巡逻</option>}
              <option value="road">破坏道路</option>
              <option value="column">袭击地面部队</option>
            </select>
          </label>
          <div className="entryOptions">
            <label className="option">
              入境方位
              <select value={side} onChange={(e) => setSide(e.target.value)}>
                <option value="auto">随机</option>
                <option value="north">北侧</option>
                <option value="east">东侧</option>
                <option value="south">南侧</option>
                <option value="west">西侧</option>
              </select>
            </label>
            {type !== 'ground' && (
              <label className="option">
                空中编队
                <select
                  value={formation}
                  disabled={planes < 2}
                  onChange={(e) => setFormation(e.target.value)}
                >
                  <option value="auto">自主</option>
                  <option value="one">合编</option>
                  <option value="split">分队</option>
                </select>
              </label>
            )}
          </div>
          <p className={'hint' + (invalid ? ' warn' : '')}>
            {invalid
              ? '请检查编队数量。每类至少 1 个单位，须为整数且不能超出剩余额度。'
              : base.name + '区域 · ' + (objective === 'auto' ? '随局势调整任务。' : '优先执行所选任务。')}
          </p>
        </>
      ) : (
        <>
          <p className="hint">
            {from === -2
              ? '由区域指挥部按可调兵力分批调入，保留各站防御力量。区域不足时统一申请外援。'
              : type === 'mixed'
                ? '飞机与车辆按相同数量分批出动。'
                : from >= 0
                  ? '调动现有部队，保留单位编号，全域兵力不变。'
                  : type === 'air'
                    ? '外部飞机从边界进场，抵达后优先补损。'
                    : '外援从边界进入。自动运输优先空运，超出运力的车辆由公路接续。'}
          </p>
          <div className="orderInfo">
            {room
              ? from >= 0
                ? '跨站调入 · ' + w.bases[from].name
                : from === -2
                  ? '区域联合调配'
                  : journey === 'auto' || flyingCargo
                    ? '运输分批到达'
                    : '预计 ' + etaText(base.eta[k] + (value - 1) * (k === 'air' ? 0.5 : 0.15))
              : w.orders.some((o) => o.base === w.selected && o.kind === type)
                ? '该类部队正在途中'
                : from >= 0
                  ? '暂无可调兵力或空位'
                  : '已满编'}
            <span>
              可{from >= 0 ? '调入' : '补充'} {room}
            </span>
          </div>
        </>
      )}
      <button
        className={'primary ' + (raid ? 'red' : '')}
        disabled={value === 0 || invalid}
        onClick={() => {
          if (raid)
            command('raid', type, {
              size: value,
              objective,
              side,
              formation: type === 'ground' || planes < 2 ? 'auto' : formation,
              air: planes,
              ground: cars,
              escort,
              mix: custom ? Object.fromEntries(roles.map(([k]) => [k, mix[k] || 0])) : undefined,
            })
          else command('transfer', type, { from, count: value, via: journey })
          close()
        }}
      >
        {raid ? <Siren /> : <PackagePlus />}
        {raid ? '发起来袭' : from < 0 ? '确认增援' : '确认调动'}
      </button>
      {w.paused && <p className="hint">当前已暂停，继续后推进任务。</p>}
    </>
  )
}
function Guide() {
  return (
    <div className="guide">
      <h3>自由观察</h3>
      <p>
        <Hand />
        左键拖动平移，右键拖动旋转和俯仰。滚轮缩放。触屏可双指缩放和旋转。
      </p>
      <p>
        <LocateFixed />按 M 切换全域地图，点击基地切换驻地，点选飞机或车队跟随，Esc 回到所在基地。
      </p>
      <p>
        <MousePointer2 />
        右侧选择空中或地面控制。左键框选，Shift 追加，Alt
        拖动地图。选择移动或巡逻后点击地图，追击或拦截时点选对方。自主可取消命令。正在运输或作业的单位会先完成工作。
      </p>
      <p>
        <LocateFixed />按 F 切换空中固定跟随，V 仰视天空，R 打开雷达面板。仰视时按 V 回到俯视。
      </p>
      <h3>自主值勤</h3>
      <p>
        <Radio />按 B
        查看基地战备和调动。虚线标出后续巡逻航段，蓝色为友机，黄色为车队，红色为来袭。空格暂停，H 隐藏界面。
      </p>
      <p>
        <Plane />
        点击顶部来袭提示可查看响应编队。每队 2 至 24
        架，至少两架会合后开始拦截，交战时可分散行动。点击蓝色编队行跟随领队。增援途中也能加入编队，短暂交战后继续赶往原基地。
        点击基地调度可查看雷达站状态和在空预警机。
      </p>
      <p>
        <Wrench />
        道路变黄代表减速，变红时可低速越野。工程队会前往抢修。调动保留原单位，只有外部增援能补充战损。
      </p>
      <p>
        <PackagePlus />按 1 至 4 快速干预。增援倒计时使用模拟秒，时钟以每模拟秒 8 秒的速度推进昼夜。
      </p>
      <RepositoryLink />
    </div>
  )
}
function Drawer({
  panel,
  close,
  children,
}: {
  panel: NonNullable<Panel>
  close: () => void
  children: ReactNode
}) {
  const [name, Icon] = panels[panel]
  return (
    <aside role="dialog" aria-label={name} className={'drawer panel ' + panel}>
      <div className="drawerHead">
        <Icon size={19} />
        <h2>{name}</h2>
        <IconButton label="关闭面板" icon={X} click={close} />
      </div>
      <div className="inside">{children}</div>
    </aside>
  )
}

export function App({ w }: { w: World }) {
  const [panel, setPanel] = useState<Panel>(null)
  const [tab, setTab] = useState<Kind>('air')
  const [keepSave, setKeepSave] = useState(false)
  const [full, setFull] = useState(false)
  const close = () => setPanel(null)
  const toggle = (p: Panel) => setPanel((old) => (old === p ? null : p))
  const show = (k: Kind) => {
    setTab(k)
    setPanel('roster')
  }
  useEffect(() => {
    const listener = () => setFull(!!document.fullscreenElement)
    document.addEventListener('fullscreenchange', listener)
    return () => document.removeEventListener('fullscreenchange', listener)
  }, [])
  useEffect(() => {
    const keydown = (e: KeyboardEvent) => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return
      if (e.target instanceof HTMLSelectElement || e.target instanceof HTMLInputElement) return
      if (e.code === 'Escape') {
        if (w.hidden) command('hud')
        else if (panel) close()
        else if (w.pending) command('direct', 'cancel')
        else if (w.mode !== 'observe') command('mode', 'observe')
        else command('overview')
      }
      if (e.code === 'KeyH') {
        close()
        command('hud')
      }
      if (
        e.code === 'Space' &&
        !(e.target instanceof HTMLButtonElement && e.target.matches(':focus-visible'))
      ) {
        e.preventDefault()
        command('pause')
      }
      if (w.hidden) return
      if (e.code === 'KeyM') {
        close()
        command(w.wide ? 'overview' : 'wide')
      }
      if (e.code === 'KeyR') toggle('radar')
      if (e.code === 'KeyF') command('fixed')
      if (e.code === 'KeyV') command('sky')
      if (e.code === 'KeyB') toggle('region')
      if (e.code === 'Digit1' && w.flying) command('launch')
      if (e.code === 'Digit2') command(w.recall ? 'cancelRecall' : 'recover')
      if (e.code === 'Digit3') toggle('order')
      if (e.code === 'Digit4') toggle('raid')
      if (e.code === 'KeyQ') command('rotate', -15)
      if (e.code === 'KeyE') command('rotate', 15)
    }
    window.addEventListener('keydown', keydown)
    return () => window.removeEventListener('keydown', keydown)
  }, [w.hidden, w.recall, w.flying, w.wide, w.pending, w.mode, panel])
  const fullscreen = async () => {
    if (document.fullscreenElement) await document.exitFullscreen()
    else await document.documentElement.requestFullscreen()
  }
  if (w.hidden) return <IconButton label="显示界面 (H)" icon={Eye} click={cmd('hud')} extra="panel showUi" />
  return (
    <main className={w.wide ? 'hud wide' : 'hud'}>
      <div className="identity panel">
        <Brand />
        <span className="sep" />
        <div className="baseName">
          {w.bases[w.selected].name}
          {w.selected ? '分基地' : '主基地'} · {w.bases[w.selected].levelName}
          <small className={w.raid ? 'warn' : ''}>
            <i />
            {w.paused
              ? '模拟暂停'
              : w.raid
                ? '正在交战'
                : w.recall
                  ? '全体返航'
                  : w.settings.autoFlight
                    ? '自主运行'
                    : '手动调度'}
          </small>
        </div>
      </div>
      <Clock w={w} open={() => toggle('settings')} />
      <div className="utilities panel">
        <IconButton label="观察指南" icon={CircleHelp} on={panel === 'guide'} click={() => toggle('guide')} />
        <IconButton
          label="隐藏界面 (H)"
          icon={EyeOff}
          click={() => {
            close()
            command('hud')
          }}
        />
        <IconButton label={full ? '退出全屏' : '全屏'} icon={full ? Minimize : Maximize} click={fullscreen} />
        <IconButton
          label="沙盘设置"
          icon={Settings2}
          on={panel === 'settings'}
          click={() => toggle('settings')}
        />
      </div>
      <Summary w={w} show={show} />
      <div className="alerts">
        {w.raid && (
          <button className="alert" onClick={() => toggle('log')}>
            <Siren size={17} />
            {w.groups.length > 1 ? w.groups.length + ' 支来袭编队' : w.raid} · {w.threats} 个目标
            <span>{w.raidTime ? w.raidTime + 's' : '撤离'}</span>
          </button>
        )}
        {w.orders.slice(0, 2).map((o) => (
          <button className="inbound" key={o.id} onClick={() => toggle('region')}>
            <PackagePlus size={16} />
            {w.bases[o.base].name} ·{' '}
            {o.from < 0
              ? o.transport
                ? '外部空运'
                : orderNames[o.kind]
              : o.via === 'cross'
                ? '越野调动'
                : o.via
                  ? '空运调动'
                  : '跨站调动'}{' '}
            × {o.count}
            <span>{etaText(o.seconds)}</span>
          </button>
        ))}
        {w.paused && (
          <button className="halt" onClick={cmd('pause')}>
            <Play size={14} />
            已暂停 · 继续
          </button>
        )}
      </div>
      <div className="camera">
        <button
          className="compass"
          title="向北对齐"
          aria-label="向北对齐"
          onClick={cmd('rotate', 90 - w.cameraAngle)}
        >
          <span style={{ transform: 'rotate(' + (90 - w.cameraAngle) + 'deg)' }}>
            <i>N</i>
            <svg width="20" height="28" viewBox="0 0 20 28">
              <path fill="var(--gold)" d="M10 0 18 21 10 17 2 21Z" />
              <path fill="#a3acaa" d="m10 20 7 4-7 4-7-4z" />
            </svg>
          </span>
        </button>
        <div className="vertical panel tools">
          <IconButton
            label="雷达覆盖 (R)"
            icon={Radar}
            on={panel === 'radar' || w.radar.show}
            click={() => toggle('radar')}
          />
          <IconButton
            label="空中控制"
            icon={Plane}
            on={w.mode === 'air'}
            click={cmd('mode', w.mode === 'air' ? 'observe' : 'air')}
          />
          <IconButton
            label="地面控制"
            icon={Truck}
            on={w.mode === 'ground'}
            click={cmd('mode', w.mode === 'ground' ? 'observe' : 'ground')}
          />
        </div>
        <div className="vertical panel">
          <IconButton label="放大" icon={Plus} click={cmd('zoom', 1.3)} />
          <IconButton label="缩小" icon={Minus} click={cmd('zoom', 1 / 1.3)} />
          <IconButton label="旋转视角" icon={RotateCw} click={cmd('rotate', 30)} />
          <IconButton label="返回全景 (Esc)" icon={Focus} click={cmd('overview')} />
        </div>
      </div>
      <div className="map panel">
        <div className="mapTools">
          <button className={w.wide ? 'chosen' : ''} onClick={cmd(w.wide ? 'overview' : 'wide')}>
            <MapIcon size={15} />
            {w.wide ? '回到基地' : '全域地图'}
          </button>
          <button className={panel === 'region' ? 'chosen' : ''} onClick={() => toggle('region')}>
            <Network size={15} />
            基地调度
          </button>
        </div>
        <canvas
          id="map"
          width="500"
          height="350"
          aria-label="小地图，点击跳转"
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect()
            command('map', (e.clientX - r.x) / r.width, (e.clientY - r.y) / r.height)
          }}
        />
        <span>
          <Navigation size={12} fill="currentColor" />N
        </span>
        <IconButton label="地图全景" icon={Fullscreen} click={cmd('wide')} />
      </div>
      <section className="logBox panel">
        <button className="heading" onClick={() => toggle('log')}>
          <Radio size={16} />
          基地动态
          <MoveUpRight size={15} />
        </button>
        <LogLines events={w.events.slice(0, 3)} />
      </section>
      <div className="mobileTools panel">
        <IconButton icon={MapIcon} label="全域地图" click={cmd(w.wide ? 'overview' : 'wide')} />
        <IconButton icon={Network} label="基地调度" click={() => toggle('region')} />
        <IconButton icon={Boxes} label="基地编制" click={() => toggle('roster')} />
        <IconButton icon={Radio} label="基地动态" click={() => toggle('log')} />
      </div>
      {w.mode === 'observe' ? <Follow w={w} /> : <Commands w={w} />}
      {w.toast && (
        <div role="status" key={w.toast.id} className={'toast panel ' + w.toast.tone}>
          {w.toast.text}
        </div>
      )}
      <ActionBar w={w} panel={panel} toggle={toggle} />
      {panel && (
        <Drawer key={panel} panel={panel} close={close}>
          {panel === 'roster' && <Roster w={w} tab={tab} select={setTab} close={close} />}
          {panel === 'log' && (
            <>
              {w.groups.map((g) => (
                <div key={g.id} className="incident">
                  <button
                    className="roadRow"
                    disabled={!g.focus}
                    onClick={() => {
                      if (g.focus) command('focus', g.focus)
                      close()
                    }}
                  >
                    <Crosshair size={16} />
                    {w.bases[g.base].name} · {g.title} × {g.count}
                    <small>{g.phase}</small>
                  </button>
                  <div className="reportLine">
                    {g.side}侧进入 · {g.split ? '分队 · ' : ''}
                    {g.source}
                  </div>
                  {g.response.map((team) => (
                    <button
                      key={team.id}
                      className="roadRow responseRow"
                      onClick={() => {
                        command('focus', team.focus)
                        close()
                      }}
                    >
                      <Plane size={15} />
                      {team.title} · {team.id}
                      <small>
                        {team.engaged
                          ? team.engaged + ' 架交战中'
                          : team.active === team.count
                            ? team.count + ' 架已会合'
                            : '会合 ' + team.active + ' / ' + team.count}
                      </small>
                    </button>
                  ))}
                </div>
              ))}
              <LogLines events={w.events} />
            </>
          )}
          {panel === 'settings' && <Options w={w} />}
          {panel === 'radar' && <RadarPanel w={w} />}
          {panel === 'guide' && <Guide />}
          {panel === 'region' && <RegionPanel w={w} close={close} supply={() => setPanel('order')} />}
          {(panel === 'order' || panel === 'raid') && (
            <Intervention w={w} raid={panel === 'raid'} close={close} />
          )}
        </Drawer>
      )}
      {w.saveBlocked && !keepSave && (
        <dialog open className="saveConflict" aria-label="存档版本不兼容">
          <h3>旧存档无法载入</h3>
          <p>
            当前沙盘使用第 {w.saveVersion}{' '}
            版存档。检测到旧版或受损数据，已暂停自动保存。删除后将开始新沙盘，此操作无法撤销。
          </p>
          <button onClick={() => setKeepSave(true)}>保留旧档，临时游玩</button>
          <button className="primary red" onClick={() => command('reset')}>
            删除旧档并重新开始
          </button>
        </dialog>
      )}
    </main>
  )
}
