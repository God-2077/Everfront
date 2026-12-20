import { data, loadList } from './content/maps'
import { createRoot } from 'react-dom/client'
import { Brand, RepositoryLink } from './Brand'
import { Menu } from './Menu'
import type { MapEntry } from './model'
import { prepare } from './content/browser.js'
import { readGraphics } from './session'
import '@fontsource/chakra-petch/latin-700-italic.css'
import '@fontsource/chakra-petch/latin-600.css'
import './style.css'
import './menu.css'

const root = createRoot(document.getElementById('root')!)
const test = import.meta.env.DEV && new URLSearchParams(location.search).has('test')
let restart: string | null = null
try {
  restart = sessionStorage.getItem('everfront.restart')
  sessionStorage.removeItem('everfront.restart')
} catch {
  /* A blocked storage area is reported on save. */
}

function Loading({ text, error, graphics }: { text: string; error?: boolean; graphics?: boolean }) {
  return (
    <main className="loading">
      <Brand />
      {!error && <div className="track" />}
      <p role={error ? 'alert' : 'status'}>{text}</p>
      {error && (
        <>
          {graphics && (
            <button className="primary" onClick={() => location.replace('?gl=webgl2&warm=0#maps')}>
              使用 WebGL 2 重试
            </button>
          )}
          <button
            className="primary"
            onClick={() => {
              history.replaceState(null, '', '#maps')
              location.reload()
            }}
          >
            返回地图列表
          </button>
          <RepositoryLink />
        </>
      )}
    </main>
  )
}

async function enter(entry: MapEntry, fresh: boolean) {
  const { id, revision, name } = entry
  root.render(<Loading text={'正在读取 ' + name} />)
  try {
    const [map, scenario, assets] = await Promise.all([
      data('maps/' + id),
      data('scenarios/' + id),
      data('assets'),
    ])
    prepare(map, scenario, assets, { id, revision, fresh, graphics: readGraphics() })
  } catch (error) {
    root.render(<Menu initial="maps" selected={id} error={String(error)} enter={enter} />)
    return
  }
  root.render(<Loading text={'正在准备 ' + name + ' 的基地与飞行编队'} />)
  try {
    const [{ start }, { App }] = await Promise.all([import('virtual:airfield'), import('./App')])
    await start((world) => root.render(<App w={world} />))
    document.title = 'Everfront · ' + name
  } catch (error) {
    console.error(error)
    root.render(
      <Loading
        error
        graphics
        text={'启动失败 · ' + (error instanceof Error ? error.message : String(error))}
      />,
    )
  }
}

const onList = location.hash === '#maps'
history.replaceState(null, '', location.pathname + location.search)
if (test || restart) {
  const id = restart ?? new URLSearchParams(location.search).get('map') ?? 'songling'
  loadList()
    .then((maps) => {
      const map = maps.find((m) => m.id === id)
      if (!map) throw Error('地图不存在')
      return enter(map, !!restart)
    })
    .catch((error) => root.render(<Loading text={String(error)} error />))
} else {
  root.render(<Menu initial={onList ? 'maps' : 'home'} enter={enter} />)
}
