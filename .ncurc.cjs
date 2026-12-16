// 共有の依存チェックは、出力のどこかに「すべて一致」とあれば更新なしと判定する。
// package.json の catalog: という参照を除き、版を書いた pnpm-workspace.yaml だけを調べさせる。
// ルートの packageManager は、共有の依存チェックが別に調べる
module.exports = {
  workspaces: true,
  root: false,
  filter: (_name, versions) => versions.length > 0,
};
