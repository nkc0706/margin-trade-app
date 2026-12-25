import { inputToJst } from '../domain/dates.ts'
import { D } from '../domain/numbers.ts'
import type { JstDateTime } from '../domain/types.ts'

/** Excelの日付（1899/12/30を0とする日数）と日本時間の変換。表示がそのまま日本時間になるように扱う */

const EPOCH_MS = Date.UTC(1899, 11, 30)
const DAY_MS = 86_400_000
const DAY_SECONDS = 86_400

export const toSerial = (value: JstDateTime): number => D(Date.parse(`${value.slice(0, 19)}Z`) - EPOCH_MS).div(DAY_MS).toNumber()

/** 表示形式が日付でない数値も含めて、日付とみなしてよい範囲（2000年〜2099年） */
const isPlausible = (serial: number) => serial >= 36_526 && serial < 73_051

/** 秒単位に丸めて変換する。日付として扱えない値なら null */
export function fromSerial(serial: number): JstDateTime | null {
  if (!isPlausible(serial)) return null
  return inputToJst(new Date(EPOCH_MS + Math.round(serial * DAY_SECONDS) * 1000).toISOString().slice(0, 19))
}

/** 時刻の部分だけを HH:mm:ss で返す。負の値は時刻ではないので null */
export function timeOfSerial(serial: number): string | null {
  if (serial < 0) return null
  const seconds = Math.round((serial % 1) * DAY_SECONDS) % DAY_SECONDS
  return new Date(seconds * 1000).toISOString().slice(11, 19)
}
