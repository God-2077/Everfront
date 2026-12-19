import { createRoot } from 'react-dom/client'
import { start } from 'virtual:airfield'
import { App, Brand, RepositoryLink } from './App'
import '@fontsource/chakra-petch/latin-700-italic.css'
import '@fontsource/chakra-petch/latin-600.css'
import './style.css'

const root = createRoot(document.getElementById('root')!)
function Loading({ error = false }) {
  return (
    <main className="loading">
      <Brand />
      {error ? (
        <>
          <p>三维场景未能启动，请确认浏览器已开启硬件加速。</p>
          <button className="primary" onClick={() => location.assign('?gl=webgl2&warm=0')}>
            使用 WebGL 2 重试
          </button>
          <RepositoryLink />
        </>
      ) : (
        <>
          <div className="track" />
          <p>正在准备基地与飞行编队</p>
        </>
      )}
    </main>
  )
}
root.render(<Loading />)
start((world) => root.render(<App w={world} />)).catch((error) => {
  console.error(error)
  root.render(<Loading error />)
})
