// 初回描画前にテーマを確定させる（CSPでインラインスクリプトを禁止しているため別ファイル）
;(function () {
  var saved = null
  try {
    saved = localStorage.getItem('mtm:theme')
  } catch (e) {
    /* 保存領域が使えない場合は端末設定に従う */
  }
  var dark = saved === 'dark' || (saved !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches)
  document.documentElement.dataset.theme = dark ? 'dark' : 'light'
})()
