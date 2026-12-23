// Classic worker: Pyodide in its own thread so an infinite loop can be killed with worker.terminate().
const base = new URL('pyodide/', self.location.href).href
importScripts(base + 'pyodide.js')

const ready = loadPyodide({ indexURL: base })
ready.then(() => postMessage({ type: 'ready' })).catch((e) => postMessage({ type: 'fatal', error: String(e) }))

onmessage = async (e) => {
  const { id, code } = e.data
  const py = await ready
  const out = []
  py.setStdout({ batched: (s) => out.push(s) })
  py.setStderr({ batched: (s) => out.push(s) })
  const globals = py.globals.get('dict')() // fresh namespace per run
  try {
    await py.runPythonAsync(code, { globals })
    postMessage({ type: 'result', id, ok: true, output: out.join('\n') })
  } catch (err) {
    postMessage({ type: 'result', id, ok: false, output: out.join('\n'), error: String(err && err.message ? err.message : err).split('\n').slice(-2).join(' ') })
  } finally {
    globals.destroy()
  }
}
