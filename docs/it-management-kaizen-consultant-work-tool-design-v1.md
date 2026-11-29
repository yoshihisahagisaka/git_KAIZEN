# IT経営KAIZEN Consultant Work Tool — 基本・詳細設計 v1 (実装候補)

2026-11-29 / ACTIVE DESIGN DRAFT
Parent: 改善パターンライブラリ設計 v0.6 (PR #174, 4be80e693c9437b0dba2a7cdee00bec6a3e111d5)
Implementation base: atlib-sales-tools #144 381fa3f8585d1577a48f93601455521e72b94410
Canonical 17/73/74/75/77/78 を継承。Product Ownerの今回の実装指示に基づく。個別標準文言・費用は未承認。Production/DB実環境への変更承認ではない。

## 基本設計
目的: IT経営改善の分析・設計・計画作成を支援するConsultant Work Tool。AIは任意、判断は人。既存Sales Tools内。事実・顧客Decision・Actor neutrality・既存のReview Stateを維持する。
業務フロー: 無料診断→収集候補→調査範囲・開始Decision→収集と確認→改善テーマ提示→3×6パターン/その他の選択→標準文・参考費用展開/編集→着手時期選択→シナリオ差分/計画・投資確認→成果物→顧客Decision。
画面: 準備（既存）/テーマ一覧・詳細（関連Evidence, GAP, 原因仮説を参照）/改善設計（領域×視点、その他、編集、費用、4択）/計画プレビュー（年度ごとの取り組み、投資、到達状態）/既存成果物/簡易マスタ管理。1案件1ワークスペース。別サービス/全自動分析/18セル強制/AI生成必須/複雑な承認ワークフローは対象外。
標準3年、早期着手は初年度に含める。後年は再Decision。実施時期は着手、契約開始月・完了ではない。
顧客出力: 共通前提を1回、差異のみ比較。年度固有の取り組み、投資対象/金額、到達状態と次の判断。未確認・重要リスクを保持。内部判断ポイントは顧客出力へそのまま入れない。

## Fit/Gap (確認済ソース)
- server.ts: /admin 静的配信・ /api/admin をスタッフ認証で保護。既存Assessment handoff router は /api/admin/it-management-kaizen/assessment-source-handoffs。
- adminPaidAssessmentSourceHandoff.ts (93c563e1): GET/POST preparation、POST handoff、GET latest。既存の開始・選択を利用。
- paidAssessmentPreparationSelectionRepo.ts (39bcb399): version、selection_hash、handoffId、作成者、出典。既存版/Eligibilityチェックを継承。
- Preparation/GAP/RootCause/ACT/Scenario は既存ドメイン。topic は自由文字列であり、収集情報から12対象の自動判定は未実装。テーマ候補は明示的な収集対象の対応表と人の確認を起点とする。自由記述の推測でFACT化しない。
- ActOptionCandidate (38106837) は area、lenses、future、gapIds、rootCauseHypothesisIds、description、why、expectedChange、assumptions、dependencies、risks、actorCandidates を保持。既存検証を維持。パターンの選択だけで根拠審査をPASSにしない。
- ScenarioPlan (25ed2fea) は年別purpose/activities/optionIds/expectedChange/verificationApproach/prerequisites/risks/reassessmentTrigger/openQuestions/costを要求。新入力を参照型にし、既存出力契約に適合させる境界アダプターを後続実装。
- InvestmentComparison (8c4eada6) はScenario単位、範囲/null、明示的Evidence、一定36か月のみ総額算出。ACT単位費用は新規入力。単純に月額×36しない。実際の期間・税・共通費・見積根拠を確認。
- D1/D2/D3/C4を再利用。内部と顧客出力の分離、文言集約、最終Office描画は後続。
- adminMarketRates / MarketRateRepo (91779b23/3eff6973): スタッフ認証下のGET/POST/PUT、範囲検証、無効化を再利用する設計参考。別用途のmarket_ratesに混在させない。既存認証はstaff session、編集権限は既存権限Fit/Gapを要する。
- #128 Security NO-GO、#129 R6 runtime least privilegeは独立ゲート。新DB権限・migrationはR6と調整。公開・本番変更なし。

## 詳細設計
1. Master: stable patternId + revision、targetKey、area/lenses、標準顧客文言（title, description, expectedChange, verification, conditions, risks）、investmentTargets、社内guidance、active。参考費用は初期/月額範囲またはnull、算定条件、税区分、出典/版。未承認額はnull。パターンと費用は論理区別、同じ編集画面。初期24候補はカタログから取り込む。12対象の候補は探索用、網羅必須でない。
2. Master persistence: 同一Sales Tools DBで版付きレコードを管理する案。新規revision追加と現行版切替をtransaction、expectedRevisionで競合防止、権限・変更者・日時。既存案件から参照される版を削除しない。簡易画面は一覧/追加/編集/無効化。初期コードは版付きseedとpure domainから開始、DB/API/管理画面は権限・migrationの詳細確認後に実装。特定のテーブル名/role付与は未承認。
3. Theme: targetKey + 顧客固有名称 + 既存GAP/Evidence参照。システムが明示的な収集対象対応から候補を提示、人が確認。未分類は手動。「その他」自由入力。テーマはFACTの代替ではない。
4. Draft: 選択時に標準文と参考費用を複製。master更新で既存案を変えない。その他は空欄。編集中の上書きなし。標準文からwhy/根拠/顧客判断を生成しない。人が編集・確定後に既存ACT検証へ渡す。
5. Placement: シナリオ採用ACT idと着手時期 EARLY/YEAR_1/YEAR_2/YEAR_3。EARLYはyear 1内の小区分。未配置を自動割当せず表示。採否と時期は別。複製は参照IDと配置をコピー、内容の意図しない上書きなし。初期は選択ボックス。年別テーマ/到達状態は人の入力。計画のグループ化は決定論的。
6. Cost: 参考費用は概算入力補助、Evidenceなしの金額を確定/納品数値にしない。0とnullを区別。費用発生月/期間・共通費の確認は別。シナリオ/年度集計は重複排除、未知があれば完全総額はnull、既知部分は明示。初期のコードでは金額確定・集計の既存契約変更は行わない。
7. API/UI: 既存スタッフ認証、案件アクセス・Eligibility、サーバー入力検証、保存時revision照合、エラー時入力保持。XSS対策(textContent)、CSRF/既存admin gate維持、公開静的経路への漏えい防止。データ永続化・権限は既存R6要件に整合。
8. Tests: seed ID/領域/視点/必須文言、選択/自由入力、snapshot不変、版重複、無効候補、費用範囲/null/0、早期着手と1年目、複数シナリオ独立、未配置/未知/重複拒否、入力非破壊、既存ACT根拠審査、DB競合・権限、ブラウザ操作、Word/PPTX実描画・実務ケース。実行できたものと未実施を区別。

## 実装順序
W1: マスタseed・選択展開・自由入力・テーマ候補の表示用参照・年度配置のpure domainとunit tests。
W2: 既存保存/権限/R6に整合したマスタ永続化、簡易管理画面、案件ワークスペース接続。
W3: ACT審査・Scenario・費用・年度計画への接続、既存レンダラーの重複解消。
W4: 実務ケースによる統合、PG16/ブラウザ・Office実描画、セキュリティ・公開判断。
W1から順次実装する。未検証の内容を全工程完成としない。
