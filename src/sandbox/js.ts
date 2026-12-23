import { getQuickJS, shouldInterruptAfterDeadline } from 'quickjs-emscripten'

export interface RunResult {
  ok: boolean
  output: string
  error?: string
}

/** Runs JS in QuickJS compiled to WASM: no DOM, no network, hard CPU deadline, memory cap. */
export async function runJs(code: string, timeoutMs = 1500): Promise<RunResult> {
  const QuickJS = await getQuickJS()
  const runtime = QuickJS.newRuntime()
  runtime.setMemoryLimit(32 * 1024 * 1024)
  runtime.setMaxStackSize(512 * 1024)
  runtime.setInterruptHandler(shouldInterruptAfterDeadline(Date.now() + timeoutMs))
  const vm = runtime.newContext()
  const lines: string[] = []
  try {
    const log = vm.newFunction('log', (...args) => {
      lines.push(
        args
          .map((a) => {
            const v = vm.dump(a)
            return typeof v === 'string' ? v : JSON.stringify(v)
          })
          .join(' '),
      )
    })
    const consoleObj = vm.newObject()
    vm.setProp(consoleObj, 'log', log)
    vm.setProp(vm.global, 'console', consoleObj)
    log.dispose()
    consoleObj.dispose()

    const result = vm.evalCode(code, 'snippet.js')
    if (result.error) {
      const err = vm.dump(result.error)
      result.error.dispose()
      const message = typeof err === 'object' && err ? `${err.name}: ${err.message}` : String(err)
      return { ok: false, output: lines.join('\n'), error: /interrupted/i.test(message) ? 'Timed out (possible infinite loop)' : message }
    }
    result.value.dispose()
    return { ok: true, output: lines.join('\n') }
  } finally {
    vm.dispose()
    runtime.dispose()
  }
}
