/** 決済時の評価に使う選択肢の種類 */
export type ChoiceKey = 'outcome' | 'basis' | 'retry' | 'rule'

export interface Choice {
  label: string
  /** ルール遵守の選択肢だけが持つ。true=遵守として数える / false=数えない / null=遵守率の集計対象外 */
  ok: boolean | null
}

export type ChoiceLists = Record<ChoiceKey, Choice[]>

export const CHOICE_KEYS: ChoiceKey[] = ['outcome', 'basis', 'retry', 'rule']

export const CHOICE_TITLE: Record<ChoiceKey, string> = {
  outcome: '予想結果',
  basis: '根拠評価',
  retry: '再試行判断',
  rule: 'ルール遵守',
}

const plain = (...labels: string[]): Choice[] => labels.map((label) => ({ label, ok: null }))

export const DEFAULT_CHOICES: ChoiceLists = {
  outcome: plain('的中', '一部的中', '不的中', '判定不能'),
  basis: plain('有効', '一部有効', '無効', '判定不能'),
  retry: plain('再試行する', '条件付きで再試行', '再試行しない'),
  rule: [
    { label: '遵守', ok: true },
    { label: '一部逸脱', ok: false },
    { label: '違反', ok: false },
  ],
}

const FOLLOWED = /^(遵守|順守|守った|守れた|遵守した|はい|有|あり|ok|yes|y|true|1|[○〇◯◎✓✔])$/i
const BROKEN = /^(違反|不遵守|未遵守|非遵守|逸脱|一部逸脱|一部違反|一部遵守|守れなかった|守らなかった|いいえ|無|なし|ng|no|n|false|0|[×✕✖xX△▲])$/

/** Excelなどの外部データに書かれた「ルール遵守」の文言から遵守/違反を判定する。判断できなければ null */
export function guessRuleOk(label: string): boolean | null {
  const text = label.normalize('NFKC').trim()
  if (FOLLOWED.test(text)) return true
  if (BROKEN.test(text.toLowerCase())) return false
  return null
}

export function ruleOkOf(label: string, choices: ChoiceLists): boolean | null {
  if (label === '') return null
  const choice = choices.rule.find((c) => c.label === label)
  return choice ? choice.ok : guessRuleOk(label)
}
