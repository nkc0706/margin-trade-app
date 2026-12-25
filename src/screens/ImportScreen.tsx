import { useEffect, useMemo, useState } from 'react'
import { describeError } from '../data/errors.ts'
import { CHOICE_KEYS, CHOICE_TITLE } from '../domain/choices.ts'
import type { TradeBundle } from '../domain/types.ts'
import type { HistoryField } from '../io/historyTable.ts'
import { historyFieldLabel } from '../io/historyTable.ts'
import { cellText, findHeaderRow, findHistorySheet, readChoiceSheet } from '../io/excelHeaders.ts'
import type { ImportRow } from '../io/excelImport.ts'
import {
  choicesFromSheet, commitImport, diagnose, excursionFromHeader, guessExcursion, hasExcursion, hasNegativeCost, IMPORT_FIELDS, initialMapping,
  planImport, readSpreadsheet, REQUIRED_FIELDS, templateOf,
} from '../io/excelImport.ts'
import type { ColumnMapping, ImportOptions } from '../io/importRow.ts'
import type { SheetData } from '../io/xlsxReader.ts'
import { columnName } from '../io/xlsxWriter.ts'
import { db, environment, useAppData } from '../ui/AppData.tsx'
import { Button, Card, Checkbox, Fold, Notice, row, Rows, Segmented, SelectField } from '../ui/components.tsx'
import { ConfirmSheet, showToast } from '../ui/dialogs.tsx'
import { FilePicker } from '../ui/FilePicker.tsx'
import { navigate } from '../ui/router.ts'
import { useSubmit } from '../ui/useSubmit.ts'

const UNMAPPED = ''
const EXAMPLES = 30

const INITIAL_OPTIONS: ImportOptions = { missingSide: 'infer', excursion: null, negativeCost: null }

interface Workbook {
  fileName: string
  sheets: SheetData[]
}

export function ImportScreen() {
  const [workbook, setWorkbook] = useState<Workbook | null>(null)
  const { busy, error, run } = useSubmit()

  const open = (file: File) => {
    setWorkbook(null)
    void run(async () => setWorkbook({ fileName: file.name, sheets: readSpreadsheet(file.name, new Uint8Array(await file.arrayBuffer())) }))
  }

  return (
    <div className="stack">
      <Card title="ファイルを選ぶ">
        <div className="stack">
          <p className="body-text">信用取引記録のExcel（.xlsx）またはCSVを選びます。内容を確認するまで、データは追加されません。元のファイルも変更しません。</p>
          <FilePicker
            accept=".xlsx,.xlsm,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
            label="ファイルを選択"
            disabled={busy}
            onPick={open}
          />
          {error && (
            <Notice tone="danger" title="読み込めないファイルです" live>
              {error}
            </Notice>
          )}
        </div>
      </Card>
      {workbook && <WorkbookImport key={workbook.fileName} workbook={workbook} />}
    </div>
  )
}

function Diagnosis({ sheets }: { sheets: SheetData[] }) {
  const results = useMemo(() => diagnose(sheets), [sheets])
  const errors = results.reduce((total, s) => total + s.errors.length, 0)
  const uncalculated = results.reduce((total, s) => total + s.uncalculated, 0)
  return (
    <Card title="ブックの診断">
      <div className="stack">
        <Notice tone={errors + uncalculated > 0 ? 'warn' : 'success'}>
          {errors + uncalculated > 0
            ? `数式エラーが${errors}か所${uncalculated > 0 ? `、未計算の数式が${uncalculated}か所` : ''}あります。数式は取り込まず、損益やRはアプリで計算し直します。`
            : '数式エラーはありません。損益やRはアプリで計算し直します。'}
        </Notice>
        <Rows items={results.map((s) => [s.name, `${s.rows}行・数式${s.formulas}・エラー${s.errors.length}`] as const)} />
        {errors > 0 && (
          <Fold title="エラーのある数式を見る">
            <ul className="stack-tight">
              {results.flatMap((s) =>
                s.errors.slice(0, EXAMPLES).map((e) => (
                  <li key={`${s.name}${e.address}`} className="caption">
                    <strong>
                      {s.name}!{e.address}
                    </strong>{' '}
                    {e.error}
                    {e.formula && <span className="pre-line"> ={e.formula}</span>}
                  </li>
                )),
              )}
            </ul>
          </Fold>
        )}
      </div>
    </Card>
  )
}

function WorkbookImport({ workbook: { fileName, sheets } }: { workbook: Workbook }) {
  const { views, settings } = useAppData()
  const [sheetIndex, setSheetIndex] = useState(() => findHistorySheet(sheets))
  const sheet = sheets[sheetIndex]!
  const headerRow = useMemo(() => findHeaderRow(sheet)?.row ?? null, [sheet])
  const existing = useMemo(() => views.map((v): TradeBundle => ({ trade: v.trade, exits: v.exits.map((e) => e.exit) })), [views])
  return (
    <>
      <Diagnosis sheets={sheets} />
      <Card title="取り込むシート">
        <div className="stack">
          {sheets.length > 1 && (
            <SelectField label="シート" value={String(sheetIndex)} onChange={(value) => setSheetIndex(Number(value))}>
              {sheets.map((s, i) => (
                <option key={s.name} value={i}>
                  {s.name}
                </option>
              ))}
            </SelectField>
          )}
          {headerRow === null ? (
            <Notice tone="danger">見出しの行を見つけられません。「銘柄コード」「エントリー価格」「損切り価格」「株数」などの見出しがあるシートを選んでください。</Notice>
          ) : (
            <p className="body-text">{headerRow + 1}行目を見出しとして読み取りました。</p>
          )}
        </div>
      </Card>
      {headerRow !== null && <SheetImport key={sheetIndex} {...{ fileName, sheets, sheet, headerRow, settings, existing }} />}
    </>
  )
}

interface SheetImportProps extends Workbook {
  sheet: SheetData
  headerRow: number
  settings: ReturnType<typeof useAppData>['settings']
  existing: TradeBundle[]
}

function SheetImport({ fileName, sheets, sheet, headerRow, settings, existing }: SheetImportProps) {
  const [mapping, setMapping] = useState<ColumnMapping>(() => initialMapping(sheet, headerRow))
  const [options, setOptions] = useState<ImportOptions>(() => ({ ...INITIAL_OPTIONS, excursion: excursionFromHeader(sheet, headerRow, mapping) }))
  const [useTemplate, setUseTemplate] = useState(true)
  const [useChoices, setUseChoices] = useState(true)
  const [plan, setPlan] = useState<{ request: object; rows: ImportRow[]; error: string | null } | null>(null)
  const [confirming, setConfirming] = useState(false)
  const submission = useSubmit()

  const source = useMemo(() => ({ fileName, sheet, headerRow, mapping }), [fileName, sheet, headerRow, mapping])
  const choices = useMemo(() => readChoiceSheet(sheets), [sheets])
  const choiceKeys = CHOICE_KEYS.filter((key) => choices[key])
  const nextChoices = useMemo(
    () => (useChoices && choiceKeys.length > 0 ? choicesFromSheet(settings.choices, choices) : settings.choices),
    [useChoices, choiceKeys.length, settings.choices, choices],
  )
  const undecidedRules = nextChoices === settings.choices ? [] : nextChoices.rule.filter((c) => c.ok === null).map((c) => c.label)

  const request = useMemo(
    () => ({ source, options, context: { settings: { ...settings, choices: nextChoices }, existing, environment } }),
    [source, options, settings, nextChoices, existing],
  )
  useEffect(() => {
    let active = true
    const show = (rows: ImportRow[], error: string | null) => active && setPlan({ request, rows, error })
    planImport(request.source, request.options, request.context).then(
      (rows) => show(rows, null),
      (reason: unknown) => show([], describeError(reason)),
    )
    return () => {
      active = false
    }
  }, [request])
  /** 条件を変えた直後に、変える前の読み取り方で取り込んでしまわないよう、今の条件の結果が出るまでは null にする */
  const rows = plan?.request === request ? plan.rows : null

  const headers = sheet.rows[headerRow]!.map(cellText)
  const assign = (field: HistoryField, value: string) => {
    const column = value === UNMAPPED ? undefined : Number(value)
    // 1つの列を2つの項目に割り当てられないようにする
    const next = Object.fromEntries(Object.entries(mapping).filter(([key, current]) => key !== field && current !== column)) as ColumnMapping
    setMapping(column === undefined ? next : { ...next, [field]: column })
  }
  const columnSelect = (field: HistoryField) => (
    <SelectField
      key={field}
      label={field === 'pnl' ? '実現損益（照合のみ）' : historyFieldLabel(field)}
      value={mapping[field] === undefined ? UNMAPPED : String(mapping[field])}
      onChange={(value) => assign(field, value)}
      error={mapping[field] === undefined && REQUIRED_FIELDS.includes(field) ? '列を選んでください' : undefined}
    >
      <option value={UNMAPPED}>なし</option>
      {headers.map((header, i) => (
        <option key={i} value={i}>
          {columnName(i)}列 {header || '（見出しなし）'}
        </option>
      ))}
    </SelectField>
  )

  const optional = IMPORT_FIELDS.filter((f) => !REQUIRED_FIELDS.includes(f))
  const assigned = optional.filter((f) => mapping[f] !== undefined).length
  const missingRequired = REQUIRED_FIELDS.some((f) => mapping[f] === undefined)
  const guess = guessExcursion(source)
  const negativeCost = hasNegativeCost(source)
  const needsExcursion = options.excursion === null && hasExcursion(source)
  /** 値の意味を選ぶまでは、正しい行も含めて取り込ませない（一部の行だけが先に入るのを防ぐ） */
  const undecided = needsExcursion || (options.negativeCost === null && negativeCost)
  const count = (status: ImportRow['status']) => rows?.filter((r) => r.status === status).length ?? 0
  const ready = count('ready')
  const problems = rows?.filter((r) => r.status === 'error') ?? []
  const noted = rows?.filter((r) => r.status === 'ready' && r.notes.length > 0) ?? []

  const commit = async () => {
    if (!rows) return
    const done = await submission.run(async () => {
      const imported = await commitImport(db, environment, rows, {
        choices: nextChoices,
        excelTemplate: useTemplate ? templateOf(source) : settings.excelTemplate,
      })
      showToast(`${imported}件の取引を取り込みました`)
    })
    if (done) navigate('/history')
  }

  return (
    <>
      <Card title="列の割り当て">
        <div className="fields">
          <p className="body-text">見出しから自動で割り当てました。違っていれば選び直してください。</p>
          {REQUIRED_FIELDS.map(columnSelect)}
          <Fold title={`そのほかの項目（${assigned}項目を割り当て済み）`}>
            <div className="fields">{optional.map(columnSelect)}</div>
          </Fold>
        </div>
      </Card>

      <Card title="読み取り方">
        <div className="fields">
          <Segmented
            label={mapping.side === undefined ? '売買区分の列がありません' : '売買区分が空欄の行'}
            columns={1}
            compact
            options={[
              { value: 'infer', label: '損切りが下なら買建、上なら売建' },
              { value: 'long', label: 'すべて買建' },
              { value: 'short', label: 'すべて売建' },
            ]}
            value={options.missingSide}
            onChange={(missingSide) => missingSide !== '' && setOptions({ ...options, missingSide })}
          />
          {(mapping.mfe !== undefined || mapping.mae !== undefined) && (
            <Segmented
              label="MFE・MAEの列に入っている値"
              compact
              options={[
                { value: 'price', label: '株価' },
                { value: 'amount', label: '金額' },
                { value: 'skip', label: '取り込まない' },
              ]}
              value={options.excursion ?? ''}
              onChange={(excursion) => excursion !== '' && setOptions({ ...options, excursion })}
              error={needsExcursion ? '選んでください' : undefined}
              hint="マイナスの金額は大きさとして取り込み、R換算で二重にマイナスを付けません"
            />
          )}
          {options.excursion === null && guess && (
            <p className="caption">値の大きさから見ると「{guess === 'price' ? '株価' : '金額'}」のようです。</p>
          )}
          {negativeCost && (
            <Segmented
              label="マイナスで書かれたコスト"
              compact
              options={[
                { value: 'expense', label: '支払い' },
                { value: 'income', label: '受取' },
              ]}
              value={options.negativeCost ?? ''}
              onChange={(negativeCost) => negativeCost !== '' && setOptions({ ...options, negativeCost })}
              error={options.negativeCost === null ? '選んでください' : undefined}
            />
          )}
          <Checkbox checked={useTemplate} onChange={setUseTemplate}>
            Excelに書き出すときも、このファイルの列の並びを使う
          </Checkbox>
          {choiceKeys.length > 0 && (
            <Checkbox checked={useChoices} onChange={setUseChoices}>
              「選択肢」シートの内容をアプリでも使う（{choiceKeys.map((key) => CHOICE_TITLE[key]).join('・')}）
            </Checkbox>
          )}
          {undecidedRules.length > 0 && (
            <Notice tone="warn">
              ルール遵守の「{undecidedRules.join('」「')}」は、遵守か違反か判断できません。取り込んだ後、設定の「評価の選択肢を編集」で指定してください。
            </Notice>
          )}
        </div>
      </Card>

      <Card title="確認">
        <div className="stack">
          <Rows
            items={[
              ['取り込める取引', `${ready}件`],
              ['登録済み（取り込まない）', `${count('duplicate')}件`],
              row('エラー（取り込まない）', <span className={problems.length > 0 ? 'loss' : undefined}>{problems.length}件</span>),
            ]}
          />
          {problems.length > 0 && (
            <Fold title={`エラーの行（${problems.length}件）`} defaultOpen={problems.length <= 5}>
              <RowList rows={problems} />
            </Fold>
          )}
          {noted.length > 0 && (
            <Fold title={`確認が必要な行（${noted.length}件）`}>
              <RowList rows={noted} />
            </Fold>
          )}
          {ready > 0 && (
            <Fold title={`取り込む取引（${ready}件）`}>
              <RowList rows={rows!.filter((r) => r.status === 'ready')} hideNotes />
            </Fold>
          )}
          {problems.length > 0 && <p className="caption">エラーの行は、Excelで直してからもう一度取り込めます。取り込み済みの行は重複しません。</p>}
          {undecided && <Notice tone="warn">「読み取り方」で未選択の項目を選ぶと、取り込めるようになります。</Notice>}
          {plan?.error && (
            <Notice tone="danger" title="内容を確認できませんでした">
              {plan.error}
            </Notice>
          )}
          <Button
            variant="primary"
            large
            block
            disabled={ready === 0 || missingRequired || undecided}
            onClick={() => {
              submission.clearError()
              setConfirming(true)
            }}
          >
            {rows === null ? '内容を確認しています…' : `${ready}件を取り込む`}
          </Button>
        </div>
      </Card>

      {confirming && (
        <ConfirmSheet
          title={`${ready}件の取引を取り込みますか？`}
          confirmLabel="取り込む"
          busy={submission.busy || rows === null}
          error={submission.error}
          onConfirm={() => void commit()}
          onCancel={() => setConfirming(false)}
        >
          <p className="body-text">今ある取引は変わりません。直前の状態を「復元ポイント」として保存するので、後から元に戻せます。</p>
          {problems.length > 0 && <Notice tone="warn">エラーのある{problems.length}件は取り込みません。</Notice>}
        </ConfirmSheet>
      )}
    </>
  )
}

function RowList({ rows, hideNotes }: { rows: ImportRow[]; hideNotes?: boolean }) {
  return (
    <ul className="stack-tight">
      {rows.slice(0, EXAMPLES).map((row) => (
        <li key={row.rowNumber}>
          <strong>{row.rowNumber}行目</strong> {row.label}
          {row.errors.map((text) => (
            <p key={text} className="caption loss">
              {text}
            </p>
          ))}
          {!hideNotes &&
            row.notes.map((text) => (
              <p key={text} className="caption">
                {text}
              </p>
            ))}
        </li>
      ))}
      {rows.length > EXAMPLES && <li className="caption">ほか{rows.length - EXAMPLES}件</li>}
    </ul>
  )
}
