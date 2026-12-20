import { useEffect, useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  ChevronRight,
  CircleAlert,
  MapPin,
  Plane,
  PlaneTakeoff,
  RotateCcw,
  Settings2,
} from 'lucide-react'
import { Brand, RepositoryLink } from './Brand'
import { loadList } from './content/maps'
import type { Graphics, MapEntry } from './model'
import { graphicsDefaults, readGraphics, readProgress, saveGraphics } from './session'

type Screen = 'home' | 'maps' | 'settings'
interface MenuProps {
  initial: Screen
  selected?: string
  error?: string
  enter: (map: MapEntry, fresh: boolean) => void
}

function Chart({ preview }: { preview: MapEntry['preview'] }) {
  const {
    bounds: [xMax, zMax],
    fields,
    roads,
  } = preview
  function project(point: string | [number, number]) {
    const [x, z] = typeof point === 'string' ? fields.find((f) => f.id === point)!.at : point
    return [320 + (309 * x) / xMax, 190 + (170 * z) / zMax]
  }
  return (
    <svg
      className="zone-chart"
      viewBox="0 0 640 380"
      role="img"
      aria-label={'机场分布 · ' + fields.map((f) => f.name).join('、')}
    >
      <defs>
        <pattern id="chart-grid" width="40" height="40" patternUnits="userSpaceOnUse" y="10">
          <path d="M40 0H0V40" fill="none" stroke="#b6d4cb" opacity=".12" />
          <path d="M37 40h3v-3M0 3V0h3" fill="none" stroke="#b6d4cb" opacity=".38" />
        </pattern>
      </defs>
      <rect width="640" height="380" fill="url(#chart-grid)" />
      <g stroke="#a6c3b6" fill="none" opacity=".16">
        {[50, 100, 150, 200].map((r) => (
          <circle key={r} cx="320" cy="190" r={r} strokeDasharray="4 5" />
        ))}
        <path d="M0 190h640M320 0v380" />
      </g>
      <g fill="none" stroke="#adcec8" strokeWidth="2" strokeLinejoin="round">
        {roads.map((line, i) => (
          <polyline key={i} points={line.map((p) => project(p).join(',')).join(' ')} />
        ))}
      </g>
      {fields.map((f, i) => {
        const [x, z] = project(f.at)
        return (
          <g key={f.id} transform={'translate(' + x + ' ' + z + ')'} color={i ? '#b7eaff' : '#ffcf59'}>
            <circle r="26" fill="currentColor" opacity=".1" />
            <circle r="16" stroke="currentColor" fill="#11292d" />
            <Plane x="-9" y="-9" size={18} />
            <text
              y={z < 65 ? 41 : -27}
              fill="currentColor"
              textAnchor="middle"
              stroke="#14292b"
              strokeWidth={6}
              paintOrder="stroke"
              fontSize="17"
              fontWeight="bold"
            >
              {f.name}
            </text>
          </g>
        )
      })}
      <path d="M601 45l7-19 7 19-7-4z" fill="#c1d5d5" />
      <text x="608" y="21" fill="#c1d5d5" textAnchor="middle" fontSize="12">
        N
      </text>
    </svg>
  )
}

function DisplayOptions() {
  const [options, setOptions] = useState<Graphics>(() => ({ ...graphicsDefaults, ...readGraphics() }))
  const [failed, setFailed] = useState(false)
  function update(key: keyof Graphics, value: string | boolean) {
    setOptions({ ...options, [key]: value })
    setFailed(!saveGraphics(key, value))
  }
  return (
    <section className="launch-settings">
      <h1>画面设置</h1>
      <label>
        渲染精度
        <select value={options.quality} onChange={(e) => update('quality', e.target.value)}>
          <option value="auto">自适应</option>
          <option value="low">流畅</option>
          <option value="high">高清</option>
          <option value="ultra">超清</option>
        </select>
      </label>
      <label>
        渲染距离
        <select value={options.distance} onChange={(e) => update('distance', e.target.value)}>
          <option value="normal">标准</option>
          <option value="far">远</option>
          <option value="ultra">极远</option>
        </select>
      </label>
      <label>
        动态阴影
        <input
          type="checkbox"
          checked={options.shadows}
          onChange={(e) => update('shadows', e.target.checked)}
        />
      </label>
      <label>
        灯光辉光
        <input type="checkbox" checked={options.bloom} onChange={(e) => update('bloom', e.target.checked)} />
      </label>
      {failed && <p role="alert">当前浏览器无法保存设置</p>}
    </section>
  )
}

export function Menu({ initial, selected, error, enter }: MenuProps) {
  const [screen, setScreen] = useState(initial)
  const [maps, setMaps] = useState<MapEntry[]>([])
  const [current, setCurrent] = useState(selected)
  const [problem, setProblem] = useState(error)
  const [confirm, setConfirm] = useState(false)
  const [retry, setRetry] = useState(0)
  const active = maps.find((m) => m.id === current) ?? maps[0]
  const progress = active && readProgress(active.id)
  const home = screen === 'home'

  function back() {
    if (confirm) return setConfirm(false)
    setScreen('home')
    setProblem(undefined)
  }
  useEffect(() => {
    function escape(e: KeyboardEvent) {
      if (e.key === 'Escape') back()
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [confirm])
  useEffect(() => {
    if (screen !== 'maps' || maps.length) return
    let cancelled = false
    loadList()
      .then((items) => {
        if (!cancelled) setMaps(items)
      })
      .catch((err) => {
        if (!cancelled) setProblem(String(err))
      })
    return () => {
      cancelled = true
    }
  }, [screen, retry, maps.length])

  return (
    <main className="game-menu" data-screen={screen}>
      <header>
        {home ? (
          <span className="launch-eyebrow">
            <img src="./mark.svg" alt="" />
            空军基地沙盘
          </span>
        ) : (
          <button onClick={back}>
            <ArrowLeft size={18} />
            {confirm ? '取消重开' : '主菜单'}
          </button>
        )}
        {!home && <Brand />}
      </header>
      {home && (
        <section className="launch-title">
          <h1>EVERFRONT</h1>
          <div className="launch-rule" />
          <button className="launch-action" onClick={() => setScreen('maps')}>
            <PlaneTakeoff size={21} />
            开始游戏
            <ArrowRight size={20} />
          </button>
          <button className="launch-secondary" onClick={() => setScreen('settings')}>
            <Settings2 size={20} />
            设置
            <ChevronRight size={18} />
          </button>
        </section>
      )}
      {screen === 'settings' && <DisplayOptions />}
      {screen === 'maps' && (
        <section className="launch-picker">
          <div className="zone-list">
            <h1>选择地图</h1>
            {maps.map((map, i) => (
              <button
                key={map.id}
                aria-pressed={active === map}
                onClick={() => {
                  setCurrent(map.id)
                  setProblem(undefined)
                  setConfirm(false)
                }}
              >
                <span className="zone-number">{String(i + 1).padStart(2, '0')}</span>
                <span>
                  {map.name}
                  <small>
                    {map.preview.fields.length} 座机场 · {readProgress(map.id) ?? '未开始'}
                  </small>
                </span>
                <ChevronRight size={19} />
              </button>
            ))}
            {!active &&
              (problem ? (
                <>
                  <p role="alert">{problem}</p>
                  <button
                    onClick={() => {
                      setProblem(undefined)
                      setRetry(retry + 1)
                    }}
                  >
                    重新加载
                  </button>
                </>
              ) : (
                <p role="status">正在读取地图清单…</p>
              ))}
          </div>
          {active && (
            <article className="zone-preview" key={active.id}>
              <Chart preview={active.preview} />
              <div className="zone-info">
                <h2>{active.name}</h2>
                <p>{active.description}</p>
                {problem && (
                  <p role="alert">
                    <CircleAlert size={16} />
                    {problem}
                  </p>
                )}
                {confirm ? (
                  <>
                    <p role="alert">重新开始将覆盖{active.name}的进度，其他地图不受影响。</p>
                    <div className="zone-actions">
                      <button onClick={() => setConfirm(false)} autoFocus>
                        取消
                      </button>
                      <button className="launch-action" onClick={() => enter(active, true)}>
                        确认重新开始
                      </button>
                    </div>
                  </>
                ) : (
                  <div className="zone-actions">
                    {progress && (
                      <button onClick={() => setConfirm(true)}>
                        <RotateCcw size={15} />
                        重新开始
                      </button>
                    )}
                    <button className="launch-action" onClick={() => enter(active, false)}>
                      {problem ? '重新加载' : progress ? '继续游戏' : '开始游戏'}
                      <ArrowRight size={18} />
                    </button>
                  </div>
                )}
              </div>
            </article>
          )}
        </section>
      )}
      {home && (
        <footer>
          <RepositoryLink />
          <span>
            <MapPin size={15} /> 松岭机场 <i /> 17:00
          </span>
        </footer>
      )}
    </main>
  )
}
