import { Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { updateSettings } from '../data/settings.ts'
import type { ChoiceKey, ChoiceLists } from '../domain/choices.ts'
import { CHOICE_KEYS, CHOICE_TITLE, DEFAULT_CHOICES } from '../domain/choices.ts'
import { db, useAppData } from '../ui/AppData.tsx'
import { Button, Card, Notice } from '../ui/components.tsx'
import { showToast } from '../ui/dialogs.tsx'
import { goBack } from '../ui/router.ts'
import { useSubmit } from '../ui/useSubmit.ts'

/** 空欄や重複があれば、直してもらう内容 */
function findProblem(lists: ChoiceLists): string | null {
  for (const key of CHOICE_KEYS) {
    const labels = lists[key].map((c) => c.label.trim())
    if (labels.length === 0) return `${CHOICE_TITLE[key]}の選択肢が1つもありません。`
    if (labels.includes('')) return `${CHOICE_TITLE[key]}に空欄の選択肢があります。`
    if (new Set(labels).size !== labels.length) return `${CHOICE_TITLE[key]}に同じ選択肢が2つあります。`
  }
  return null
}

export function ChoicesScreen() {
  const { settings } = useAppData()
  const [lists, setLists] = useState(settings.choices)
  const { busy, error, run } = useSubmit()
  const problem = findProblem(lists)

  const change = (key: ChoiceKey, index: number, patch: Partial<ChoiceLists[ChoiceKey][number]>) =>
    setLists({ ...lists, [key]: lists[key].map((c, i) => (i === index ? { ...c, ...patch } : c)) })

  const save = async () => {
    const saved = await run(async () => {
      const trimmed = Object.fromEntries(CHOICE_KEYS.map((key) => [key, lists[key].map((c) => ({ ...c, label: c.label.trim() }))]))
      await updateSettings(db, { choices: trimmed as ChoiceLists })
    })
    if (!saved) return
    showToast('選択肢を保存しました')
    goBack('/settings')
  }

  return (
    <div className="stack">
      <Notice>変更はこれからの入力に使われます。登録済みの決済の評価や、ルール遵守率は変わりません。</Notice>
      {CHOICE_KEYS.map((key) => (
        <Card key={key} title={CHOICE_TITLE[key]}>
          <div className="stack-tight">
            {lists[key].map((choice, index) => (
              <div key={index} className="stack-tight">
                <div style={{ display: 'flex', gap: 8 }}>
                  <input
                    className="input"
                    aria-label={`${CHOICE_TITLE[key]}の選択肢${index + 1}`}
                    maxLength={30}
                    value={choice.label}
                    onChange={(event) => change(key, index, { label: event.target.value })}
                  />
                  <Button
                    variant="plain-danger"
                    aria-label={`「${choice.label}」を削除`}
                    onClick={() => setLists({ ...lists, [key]: lists[key].filter((_, i) => i !== index) })}
                  >
                    <Trash2 size={20} aria-hidden />
                  </Button>
                </div>
                {key === 'rule' && (
                  <select
                    className="input"
                    aria-label={`「${choice.label}」の遵守率での扱い`}
                    value={String(choice.ok)}
                    onChange={(event) => change(key, index, { ok: event.target.value === 'null' ? null : event.target.value === 'true' })}
                  >
                    <option value="true">遵守として数える</option>
                    <option value="false">遵守として数えない</option>
                    <option value="null">遵守率の計算に含めない</option>
                  </select>
                )}
              </div>
            ))}
            <Button variant="plain" onClick={() => setLists({ ...lists, [key]: [...lists[key], { label: '', ok: null }] })}>
              <Plus size={18} aria-hidden />
              選択肢を追加
            </Button>
          </div>
        </Card>
      ))}
      {(problem ?? error) && (
        <Notice tone="danger" live>
          {problem ?? error}
        </Notice>
      )}
      <Button variant="primary" large block disabled={busy || problem !== null} onClick={() => void save()}>
        選択肢を保存
      </Button>
      <Button variant="plain" onClick={() => setLists(DEFAULT_CHOICES)}>
        初期の選択肢に戻す
      </Button>
    </div>
  )
}
