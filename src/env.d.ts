/// <reference types="vite/client" />

declare const __APP_VERSION__: string

/** iOS Safari のホーム画面アプリ判定（非標準） */
interface Navigator {
  readonly standalone?: boolean
}
